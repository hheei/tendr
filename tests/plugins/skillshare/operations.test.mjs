import { test } from "node:test";
import assert from "node:assert/strict";
import { operate } from "../../../plugins/skillshare/operations.js";
import { CONFLICTS, PREVIEW, RESOLVE, ABORT, METADATA_STAGES, METADATA_WRITE } from "../../../plugins/skillshare/model.js";

function machine({ jobs = {}, scripts = {} } = {}) {
  const calls = [];
  const ok = { code: 0, stdout: "", stderr: "" };
  const take = (table, key) => {
    const v = table[key];
    return { ...ok, ...(Array.isArray(v) ? v.shift() : v) };
  };
  const io = {
    job: async (args) => { calls.push(args.join(" ")); return take(jobs, args.join(" ")); },
    run: async (args) => { calls.push(args.join(" ")); return take(jobs, args.join(" ")); },
    sh: async (script, args) => { calls.push(script); return take(scripts, script); },
    step: () => {},
  };
  return { io, calls };
}
const CONFLICT = { code: 1, stderr: "Pull stopped: both changed the same files" };
const UNMERGED = 'cd "$1" && git -c core.quotePath=false diff --name-only --diff-filter=U';

test("an update the audit blocks names the skill", async () => {
  const { io } = machine({ jobs: { "update figlens --json -g": { code: 1, stdout: JSON.stringify({ items: [{ name: "figlens", status: "security_blocked" }] }) } } });
  const r = await operate({ op: "update", updates: [{ kind: "skills", scope: "global", name: "figlens", label: "figlens" }] }, io);
  assert.deepEqual(r, { kind: "error", text: "Audit blocked figlens. Ask an agent to audit it before updating." });
});

test("an update that fails as a whole says why", async () => {
  const { io } = machine({ jobs: { "update figlens --json -g": { code: 1, stdout: JSON.stringify({ error: "no valid skills to update" }) } } });
  const r = await operate({ op: "update", updates: [{ kind: "skills", scope: "global", name: "figlens", label: "figlens" }] }, io);
  assert.deepEqual(r, { kind: "error", text: "no valid skills to update" });
});

test("an uninstall that fails says why", async () => {
  const error = "1 agent(s) failed to uninstall: tutor: permission denied";
  const { io } = machine({ jobs: { "uninstall agents tutor --json -g": { code: 1, stdout: JSON.stringify({ removed: [], failed: ["tutor"], error }) } } });
  const r = await operate({ op: "uninstall", item: { kind: "agents", scope: "global", rel: "tutor", label: "tutor" } }, io);
  assert.deepEqual(r, { kind: "error", text: error });
});

test("a project uninstall asks for JSON", async () => {
  const { io, calls } = machine({ jobs: { "uninstall a -p --force --json": { stdout: JSON.stringify({ removed: ["a"], failed: [] }) } } });
  const r = await operate({ op: "uninstall", project: "/p", item: { kind: "skills", scope: "project", rel: "a", label: "a" } }, io);
  assert.deepEqual([r.kind, calls], ["done", ["uninstall a -p --force --json"]]);
});

test("a failed sync of one scope leaves the next unsynced", async () => {
  const { io, calls } = machine({ jobs: { "sync --all --json -p": { code: 1, stderr: "hook conflict" } } });
  await operate({ op: "sync", scopes: ["project", "global"], project: "/p" }, io);
  assert.deepEqual(calls, ["sync --all --json -p"]);
});

test("a pull both sides changed undoes the merge and asks about each file", async () => {
  const { io, calls } = machine({
    jobs: { pull: CONFLICT },
    scripts: { [CONFLICTS]: { stdout: "skills/a/SKILL.md\n" }, [PREVIEW]: { stdout: "@@local skills/a/SKILL.md\nmine\n@@remote skills/a/SKILL.md\ntheirs\n" } },
  });
  const r = await operate({ op: "pull", repo: "/src" }, io);
  assert.deepEqual([r.kind, r.conflict.files, r.conflict.push, calls.includes(ABORT)], ["warn", ["skills/a/SKILL.md"], false, true]);
});

test("a pull where only skill records conflict merges them and syncs", async () => {
  const stages = '@@stage 1\n{"entries":{}}\n@@stage 2\n{"entries":{"a":{"source":"x"}}}\n@@stage 3\n{"entries":{"b":{"source":"y"}}}\n';
  const { io, calls } = machine({
    jobs: { pull: CONFLICT },
    scripts: { [CONFLICTS]: { stdout: ".metadata.json\n" }, [UNMERGED]: { stdout: ".metadata.json\n" }, [METADATA_STAGES]: { stdout: stages } },
  });
  const r = await operate({ op: "pull", repo: "/src" }, io);
  assert.deepEqual([r.kind, calls.filter((c) => c === METADATA_WRITE || c === RESOLVE || c.startsWith("sync"))], ["done", [METADATA_WRITE, RESOLVE, "sync --all --json -g"]]);
});

test("resolving after the remote moved asks again instead of guessing", async () => {
  const { io, calls } = machine({
    scripts: { [CONFLICTS]: { stdout: "skills/a/SKILL.md\nskills/b/SKILL.md\n" }, [PREVIEW]: { stdout: "" } },
  });
  const r = await operate({ op: "resolve", repo: "/src", push: true, choices: { "skills/a/SKILL.md": "local" } }, io);
  assert.deepEqual([r.kind, r.conflict?.files, calls.includes(RESOLVE)], ["warn", ["skills/a/SKILL.md", "skills/b/SKILL.md"], false]);
});

const listed = (...rows) => ({ stdout: JSON.stringify(rows) });

test("disabling a skill says the next sync removes it", async () => {
  const { io, calls } = machine({ jobs: { "list --all --json -g": listed({ name: "archify", kind: "skill", relPath: "archify", disabled: true }) } });
  const r = await operate({ op: "toggle", action: "disable", item: { kind: "skills", scope: "global", path: "archify", label: "archify", disabled: false } }, io);
  assert.deepEqual([r, calls], [{ kind: "done", text: "Disabled archify. The next sync removes it from your targets." }, ["disable archify -g", "list --all --json -g"]]);
});

test("a toggle another pattern blocks says which file decides", async () => {
  const why = "could not enable drafts/idea: still disabled: another rule in .skillignore or .skillignore.local matches it — remove that rule to enable it";
  const { io, calls } = machine({ jobs: { "enable drafts/idea -g": { code: 1, stdout: `\n✗ ${why}\n` } } });
  const r = await operate({ op: "toggle", action: "enable", item: { kind: "skills", scope: "global", path: "drafts/idea", label: "idea", disabled: true } }, io);
  assert.deepEqual([r, calls], [{ kind: "error", text: why }, ["enable drafts/idea -g"]]);
});

test("with an older skillshare, a skill another pattern keeps disabled is not reported as enabled", async () => {
  const { io } = machine({ jobs: { "list --all --json -g": listed({ name: "idea", kind: "skill", relPath: "drafts/idea", disabled: true }) } });
  const r = await operate({ op: "toggle", action: "enable", item: { kind: "skills", scope: "global", path: "drafts/idea", label: "idea", disabled: true } }, io);
  assert.deepEqual(r, { kind: "error", text: "idea is still disabled: another pattern in .skillignore or .skillignore.local decides it. Edit that file." });
});

test("with an older skillshare, an agent another pattern keeps enabled is not reported as disabled", async () => {
  const { io } = machine({ jobs: { "list --all --json -p": listed({ name: "tutor.md", kind: "agent", relPath: "tutor.md" }) } });
  const r = await operate({ op: "toggle", action: "disable", project: "/w", item: { kind: "agents", scope: "project", path: "tutor.md", label: "tutor", disabled: false } }, io);
  assert.deepEqual(r, { kind: "error", text: "tutor is still enabled: another pattern in .agentignore or .agentignore.local decides it. Edit that file." });
});

test("projectSync runs skillshare project sync for a registered project", async () => {
  const calls = [];
  const io = {
    step: () => {},
    job: async (args, opt) => { calls.push({ args, opt }); return { code: 0, stdout: "{}", stderr: "" }; },
  };
  const res = await operate({ op: "projectSync", on: "judy", projectName: "cupc" }, io);
  assert.equal(res.kind, "done");
  assert.deepEqual(calls[0].args, ["project", "sync", "cupc", "--json", "-g"]);
  assert.equal(calls[0].opt.on, "judy");
});

test("projectAdd defaults to agents only and excludes all skills so import does not softlink everything", async () => {
  const calls = [];
  const io = {
    step: () => {},
    run: async (args, opt) => { calls.push({ args, opt }); return { code: 0, stdout: '{"project":{"name":"herdr-mods"}}', stderr: "" }; },
  };
  const res = await operate({ op: "projectAdd", on: "judy", path: "/u/herdr-mods", title: "herdr-mods" }, io);
  assert.equal(res.kind, "done");
  assert.equal(res.projectName, "herdr-mods");
  assert.deepEqual(calls[0].args, ["project", "add", "/u/herdr-mods", "--target", "agents", "--skills-exclude", "*", "--machine-local", "--json", "-g"]);
  assert.equal(calls[0].opt.on, "judy");
});

test("projectEditSkills, projectEditTargets, globalEditSkills, and applyAssignments invoke fast skillshare CLI", async () => {
  const calls = [];
  const io = {
    step: () => {},
    run: async (args, opt) => { calls.push({ args, opt }); return { code: 0, stdout: "{}", stderr: "" }; },
  };
  assert.equal((await operate({ op: "projectEditSkills", on: "judy", projectName: "cupc", include: ["a", "b"], exclude: [] }, io)).kind, "done");
  assert.deepEqual(calls[0].args, ["project", "edit", "cupc", "--skills-include", "a", "--skills-include", "b", "--skills-exclude", "", "--sync", "--json", "-g"]);

  calls.length = 0;
  assert.equal((await operate({ op: "projectEditTargets", on: "judy", projectName: "cupc", targets: ["agents", "claude"] }, io)).kind, "done");
  assert.deepEqual(calls[0].args, ["project", "edit", "cupc", "--target", "agents,claude", "--sync", "--json", "-g"]);

  calls.length = 0;
  assert.equal((await operate({ op: "projectEditGitExclude", on: "judy", projectName: "cupc", gitExclude: true }, io)).kind, "done");
  assert.deepEqual(calls[0].args, ["project", "edit", "cupc", "--git-exclude", "--json", "-g"]);

  calls.length = 0;
  assert.equal((await operate({ op: "projectEditGitExclude", on: "judy", projectName: "cupc", gitExclude: false }, io)).kind, "done");
  assert.deepEqual(calls[0].args, ["project", "edit", "cupc", "--no-git-exclude", "--json", "-g"]);

  calls.length = 0;
  assert.equal((await operate({ op: "projectSetOrigin", on: "judy", projectName: "hheei-vpn", shared: true }, io)).kind, "done");
  assert.deepEqual(calls[0].args, ["project", "share", "hheei-vpn", "--yes", "--json", "-g"]);

  calls.length = 0;
  assert.equal((await operate({ op: "projectSetOrigin", on: "judy", projectName: "cupc", shared: false }, io)).kind, "done");
  assert.deepEqual(calls[0].args, ["project", "localize", "cupc", "--json", "-g"]);

  calls.length = 0;
  assert.equal((await operate({ op: "globalEditSkills", on: "judy", targets: ["agents"], add: ["s1"], remove: [{ name: "s2", viaGlob: true }], clearExcludeStar: ["agents"] }, io)).kind, "done");
  assert.deepEqual(calls.map((c) => c.args), [
    ["target", "agents", "--remove-exclude", "*", "-g"],
    ["target", "agents", "--add-include", "s1", "-g"],
    ["target", "agents", "--add-exclude", "s2", "-g"],
    ["sync", "--json", "-g"],
  ]);

  calls.length = 0;
  assert.equal((await operate({
    op: "applyAssignments", on: "judy", skillName: "atoms-skill", label: "atoms-skill",
    globalAdd: ["agents"], globalRemove: [], projectEdits: [{ projectName: "cupc", include: ["atoms-skill"], exclude: [] }],
  }, io)).kind, "done");
  assert.deepEqual(calls.map((c) => c.args), [
    ["target", "agents", "--add-include", "atoms-skill", "-g"],
    ["project", "edit", "cupc", "--skills-include", "atoms-skill", "--skills-exclude", "", "--json", "-g"],
    ["sync", "--json", "-g"],
  ]);

  calls.length = 0;
  assert.equal((await operate({ op: "projectRemove", on: "judy", projectName: "cp2k", shared: false }, io)).kind, "done");
  assert.deepEqual(calls[0].args, ["project", "remove", "cp2k", "--yes", "--json", "-g"]);

  calls.length = 0;
  assert.equal((await operate({ op: "projectRemove", on: "judy", projectName: "cupc", shared: true }, io)).kind, "done");
  assert.deepEqual(calls[0].args, ["project", "remove", "cupc", "--yes", "--json", "-g", "--shared"]);
});

test("projectSync and sync surface kept-local warnings and offer forceSync", async () => {
  const warnText = "cupc@agents: kept local: atoms-skill (sync --force replaces them)";
  const { io, calls } = machine({
    jobs: {
      "project sync cupc --json -g": { stdout: JSON.stringify({ warnings: [warnText] }) },
      "sync --all --force --json -g": { stdout: JSON.stringify({ targets: 1 }) },
    },
  });
  const res = await operate({ op: "projectSync", on: "judy", projectName: "cupc" }, io);
  assert.equal(res.kind, "warn");
  assert.equal(res.text, "cupc@agents: kept local: atoms-skill");
  assert.deepEqual(res.forceSync, {
    op: "sync", on: "judy", project: null, scopes: ["global"], plugins: false, label: "cupc", force: true,
  });
  const forced = await operate(res.forceSync, io);
  assert.equal(forced.kind, "done");
  assert.equal(calls.at(-1), "sync --all --force --json -g");
});
