import {
  hookArgs, toggleArgs, failure, parseJSON, lastLine, flag, CONFLICTS, ABORT, RESOLVE, PREVIEW, METADATA_STAGES, METADATA_WRITE,
  mergeMetadata, parseStages, parsePreview, diffSides,
} from "./model.js";

const isMetadata = (f) => f === ".metadata.json" || f.endsWith("/.metadata.json");
const lines = (r) => String(r.stdout ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
const BOTH_WAYS = ["push", "--pull", "-m", "Update skills from Herdr"];
const done = (text) => ({ kind: "done", text });
const warn = (text) => ({ kind: "warn", text });
const error = (text) => ({ kind: "error", text });
const outcome = (r, ok, what) => (r.code === 0 ? done(ok) : error(failure(r, what)));
const keptLocalWarnings = (stdout) => {
  const j = parseJSON(stdout);
  if (!j || typeof j !== "object") return [];
  const list = [
    ...(Array.isArray(j.warnings) ? j.warnings : []),
    ...(Array.isArray(j.sync?.warnings) ? j.sync.warnings : []),
    ...((Array.isArray(j.details) ? j.details : []).flatMap((d) => (Array.isArray(d?.warnings) ? d.warnings : []))),
  ]
    .filter((w) => typeof w === "string" && /kept local|--force/i.test(w))
    .map((w) => w.replace(/\s*\(sync --force[^)]*\)\s*$/i, "").trim());
  return [...new Set(list)];
};

export async function operate(req, io) {
  const op = OPS[req.op];
  return op ? op(req, io, req.on ?? null) : { kind: null };
}

const at = (req, scope) => ({ on: req.on ?? null, cwd: scope === "project" ? req.project : null });

const OPS = {
  async sync(req, { job, step }) {
    const warnings = [];
    for (const scope of req.scopes) {
      step(req.label ? `${req.force ? "Force syncing" : "Syncing"} on ${req.label}…` : `${req.force ? "Force syncing" : "Syncing"} ${scope}…`);
      const args = ["sync", "--all", ...(req.force ? ["--force"] : []), "--json", flag(scope)];
      const r = await job(args, at(req, scope));
      if (r.code !== 0) return error(failure(r, "skillshare sync"));
      if (!req.force) warnings.push(...keptLocalWarnings(r.stdout));
      if (req.plugins) {
        const p = await job(["sync", "plugins", "--json", flag(scope)], at(req, scope));
        if (p.code !== 0) return error(failure(p, "skillshare sync plugins"));
      }
    }
    if (warnings.length) {
      return {
        ...warn(warnings.join(" · ")),
        forceSync: {
          op: "sync",
          on: req.on ?? null,
          project: req.project ?? null,
          scopes: req.scopes,
          plugins: Boolean(req.plugins),
          label: req.label ?? null,
          machines: Boolean(req.machines),
          force: true,
        },
        ...(req.machines ? { machines: true } : {}),
      };
    }
    const msg = req.label
      ? `Synced on ${req.label}`
      : (req.scopes.length > 1 ? "Synced project and global" : `Synced ${req.scopes[0]}`);
    return { ...done(msg), ...(req.machines ? { machines: true } : {}) };
  },

  async projectSync(req, { run, job, step }) {
    const exec = run ?? job;
    step(`Syncing ${req.projectName}…`);
    const r = await exec(["project", "sync", req.projectName, "--json", "-g"], { on: req.on ?? null });
    if (r.code !== 0) return error(failure(r, "skillshare project sync"));
    const warnings = keptLocalWarnings(r.stdout);
    if (warnings.length) {
      return {
        ...warn(warnings.join(" · ")),
        forceSync: {
          op: "sync",
          on: req.on ?? null,
          project: null,
          scopes: ["global"],
          plugins: false,
          label: req.projectName,
          force: true,
        },
      };
    }
    return done(`Synced project ${req.projectName}`);
  },

  async projectAdd(req, { run, job, step }) {
    const exec = run ?? job;
    const name = req.title || String(req.path ?? "").split("/").filter(Boolean).pop() || "project";
    const targets = req.targets?.length ? req.targets : ["agents"];
    step(`Adding ${name}…`);
    const r = await exec(["project", "add", req.path, "--target", targets.join(","), "--skills-exclude", "*", "--machine-local", "--json", "-g"], { on: req.on ?? null });
    const parsed = parseJSON(r.stdout);
    const projectName = parsed?.project?.name ?? name;
    return { ...outcome(r, `Added ${projectName} (local).`, "skillshare project add"), ...(r.code === 0 ? { projectName } : {}) };
  },

  async projectRemove(req, { run, job, step }) {
    const exec = run ?? job;
    step(`Archiving ${req.projectName}…`);
    const args = ["project", "remove", req.projectName, "--yes", "--json", "-g"];
    if (req.shared) args.push("--shared");
    const r = await exec(args, { on: req.on ?? null });
    return { ...outcome(r, `Archived ${req.projectName}.`, "skillshare project remove"), ...(r.code === 0 ? { removedProject: req.projectName } : {}) };
  },

  async projectEditSkills(req, { run, job, step }) {
    const exec = run ?? job;
    step(`Updating ${req.projectName}…`);
    const args = ["project", "edit", req.projectName];
    if (Array.isArray(req.include)) {
      if (req.include.length) for (const pat of req.include) args.push("--skills-include", pat);
      else args.push("--skills-include", "");
    }
    if (Array.isArray(req.exclude)) {
      if (req.exclude.length) for (const pat of req.exclude) args.push("--skills-exclude", pat);
      else args.push("--skills-exclude", "");
    }
    args.push("--sync", "--json", "-g");
    const r = await exec(args, { on: req.on ?? null });
    return outcome(r, `Updated ${req.projectName}`, "skillshare project edit");
  },

  async projectEditTargets(req, { run, job, step }) {
    const exec = run ?? job;
    const targets = req.targets ?? [];
    if (!targets.length) return error("Keep at least one harness enabled on the project.");
    step(`Updating harnesses on ${req.projectName}…`);
    const r = await exec(["project", "edit", req.projectName, "--target", targets.join(","), "--sync", "--json", "-g"], { on: req.on ?? null });
    return outcome(r, `Updated harnesses on ${req.projectName}`, "skillshare project edit");
  },

  async projectEditGitExclude(req, { run, job, step }) {
    const exec = run ?? job;
    step(`Updating ${req.projectName}…`);
    const flagName = req.gitExclude ? "--git-exclude" : "--no-git-exclude";
    const r = await exec(["project", "edit", req.projectName, flagName, "--json", "-g"], { on: req.on ?? null });
    return outcome(r, `Updated ${req.projectName}`, "skillshare project edit");
  },

  async projectEditSkillsMode(req, { run, job, step }) {
    const exec = run ?? job;
    step(`Updating ${req.projectName}…`);
    const mode = req.mode ? String(req.mode) : "";
    const r = await exec(["project", "edit", req.projectName, "--skills-mode", mode, "--sync", "--json", "-g"], { on: req.on ?? null });
    return outcome(r, `Updated ${req.projectName}`, "skillshare project edit");
  },

  async projectSetOrigin(req, { run, job, step }) {
    const exec = run ?? job;
    step(`Updating ${req.projectName}…`);
    const args = req.shared
      ? ["project", "share", req.projectName, "--yes", "--json", "-g"]
      : ["project", "localize", req.projectName, "--json", "-g"];
    const r = await exec(args, { on: req.on ?? null });
    return outcome(r, `Updated ${req.projectName}`, req.shared ? "skillshare project share" : "skillshare project localize");
  },

  async globalEditSkills(req, { run, job, step }) {
    const exec = run ?? job;
    const targets = req.targets ?? [];
    const add = req.add ?? [];
    const remove = req.remove ?? [];
    const clearExcludeStar = new Set(req.clearExcludeStar ?? []);
    const addExcludeStar = new Set(req.addExcludeStar ?? []);
    step("Updating Global skills…");
    for (const t of targets) {
      if (clearExcludeStar.has(t) && add.length) {
        const r = await exec(["target", t, "--remove-exclude", "*", "-g"], { on: req.on ?? null });
        if (r.code !== 0) return error(failure(r, `skillshare target ${t}`));
      }
      for (const name of add) {
        const r = await exec(["target", t, "--add-include", name, "-g"], { on: req.on ?? null });
        if (r.code !== 0) return error(failure(r, `skillshare target ${t}`));
      }
      for (const entry of remove) {
        const skill = typeof entry === "string" ? entry : entry.name;
        const flagName = typeof entry === "object" && entry.viaGlob ? "--add-exclude" : "--remove-include";
        const r = await exec(["target", t, flagName, skill, "-g"], { on: req.on ?? null });
        if (r.code !== 0) return error(failure(r, `skillshare target ${t}`));
      }
      if (addExcludeStar.has(t)) {
        const r = await exec(["target", t, "--add-exclude", "*", "-g"], { on: req.on ?? null });
        if (r.code !== 0) return error(failure(r, `skillshare target ${t}`));
      }
    }
    step("Syncing Global…");
    const sy = await exec(["sync", "--json", "-g"], { on: req.on ?? null });
    return outcome(sy, "Updated Global skills", "skillshare sync");
  },

  async applyAssignments(req, { run, job, step }) {
    const exec = run ?? job;
    const skill = req.skillName;
    const clearExcludeStar = new Set(req.clearExcludeStar ?? []);
    const addExcludeStar = new Set(req.addExcludeStar ?? []);
    step(`Updating ${req.label || skill}…`);
    for (const h of req.globalAdd ?? []) {
      if (clearExcludeStar.has(h)) {
        const c = await exec(["target", h, "--remove-exclude", "*", "-g"], { on: req.on ?? null });
        if (c.code !== 0) return error(failure(c, `skillshare target ${h}`));
      }
      const r = await exec(["target", h, "--add-include", skill, "-g"], { on: req.on ?? null });
      if (r.code !== 0) return error(failure(r, `skillshare target ${h}`));
    }
    for (const h of req.globalRemove ?? []) {
      const name = typeof h === "string" ? h : h.name;
      const flagName = typeof h === "object" && h.viaGlob ? "--add-exclude" : "--remove-include";
      const r = await exec(["target", name, flagName, skill, "-g"], { on: req.on ?? null });
      if (r.code !== 0) return error(failure(r, `skillshare target ${name}`));
      if (addExcludeStar.has(name)) {
        const e = await exec(["target", name, "--add-exclude", "*", "-g"], { on: req.on ?? null });
        if (e.code !== 0) return error(failure(e, `skillshare target ${name}`));
      }
    }
    for (const pe of req.projectEdits ?? []) {
      const args = ["project", "edit", pe.projectName];
      if (pe.include?.length) for (const pat of pe.include) args.push("--skills-include", pat);
      else args.push("--skills-include", "");
      if (pe.exclude?.length) for (const pat of pe.exclude) args.push("--skills-exclude", pat);
      else args.push("--skills-exclude", "");
      args.push("--json", "-g");
      const r = await exec(args, { on: req.on ?? null });
      if (r.code !== 0) return error(failure(r, `skillshare project edit ${pe.projectName}`));
    }
    for (const te of req.projectTargetEdits ?? []) {
      if (!te.targets?.length) continue;
      const r = await exec(["project", "edit", te.projectName, "--target", te.targets.join(","), "--json", "-g"], { on: req.on ?? null });
      if (r.code !== 0) return error(failure(r, `skillshare project edit ${te.projectName}`));
    }
    step("Syncing targets…");
    const sy = await exec(["sync", "--json", "-g"], { on: req.on ?? null });
    return outcome(sy, `Updated targets for ${req.label || skill}`, "skillshare sync");
  },

  async update(req, { job, step }) {
    let updated = 0;
    for (const u of req.updates) {
      step(u.all ? `Updating all ${u.kind === "agents" ? "agents" : "skills"} (${u.scope})…` : `Updating ${u.label}…`);
      const args = ["update", ...(u.kind === "agents" ? ["agents"] : []), ...(u.all ? ["--all"] : [u.name]), "--json", flag(u.scope)];
      const r = await job(args, at(req, u.scope));
      const j = parseJSON(r.stdout);
      const blocked = (j?.items ?? []).filter((i) => i.status === "security_blocked").map((i) => i.name);
      if (blocked.length) return error(`Audit blocked ${blocked.join(", ")}. Ask an agent to audit it before updating.`);
      if (r.code !== 0 && !j) return error(failure(r, "skillshare update"));
      const failed = [...(j?.items ?? []), ...(j?.agents ?? [])].filter((i) => i.status === "failed");
      if (failed.length) return error(`Could not update ${failed.map((i) => i.name).join(", ")}: ${failed[0].error ?? failed[0].message ?? "see skillshare update"}`);
      if (r.code !== 0 && j?.error) return error(j.error);
      updated += j?.updated ?? (j?.agents ?? []).filter((a) => a.status === "updated").length ?? 0;
    }
    return done(updated ? `Updated ${updated}. Targets get it on the next sync.` : "Already up to date");
  },

  async hook(req, { job, step }) {
    const args = hookArgs(req.item, req.action);
    if (!args) return error("This hook action is unavailable.");
    step(`Saving ${req.item.label}…`);
    const r = await job(args, at(req, req.item.scope));
    return outcome(r, "Saved. Sync applies it.", "skillshare hooks");
  },

  async toggle(req, { job, step }) {
    const it = req.item, args = toggleArgs(it, req.action);
    if (!args) return error("This action is unavailable.");
    step(`${req.action === "enable" ? "Enabling" : "Disabling"} ${it.label}…`);
    const r = await job(args, at(req, it.scope));
    if (r.code !== 0) return error(failure(r, `skillshare ${req.action}`).replace(/^✗\s*/, ""));
    const kind = it.kind === "agents" ? "agent" : "skill", want = req.action === "disable";
    const now = (parseJSON((await job(["list", "--all", "--json", flag(it.scope)], at(req, it.scope))).stdout) ?? []).find?.((x) => (x.kind ?? "skill") === kind && (x.relPath ?? x.name) === it.path);
    if (now && Boolean(now.disabled) !== want) {
      const file = kind === "agent" ? ".agentignore" : ".skillignore";
      return error(`${it.label} is still ${want ? "enabled" : "disabled"}: another pattern in ${file} or ${file}.local decides it. Edit that file.`);
    }
    return done(want ? `Disabled ${it.label}. The next sync removes it from your targets.` : `Enabled ${it.label}. The next sync sends it to your targets.`);
  },

  async uninstall(req, { job, step }) {
    const it = req.item;
    step(`Uninstalling ${it.label}…`);
    const kind = it.kind === "agents" ? ["agents"] : [];
    const args = it.scope === "project" ? ["uninstall", ...kind, it.rel, "-p", "--force", "--json"] : ["uninstall", ...kind, it.rel, "--json", "-g"];
    const r = await job(args, at(req, it.scope));
    if (r.code !== 0) return error(failure(r, "skillshare uninstall"));
    const failed = parseJSON(r.stdout)?.failed;
    if (failed?.length) return error(`Could not uninstall ${failed.join(", ")}`);
    return done(`Moved ${it.label} to the skillshare trash`);
  },

  async syncboth(req, io, on) {
    io.step("Syncing both ways…");
    const r = await io.job(BOTH_WAYS, { on });
    if (r.code === 0) return { ...done("Synced both ways: pushed, pulled and synced targets"), conflict: null };
    const stop = await stopOnConflict(r, req.repo, on, io, true);
    if (stop === "merged") {
      io.step("Pushing…");
      const p = await io.job(BOTH_WAYS, { on });
      return { ...outcome(p, "Merged skill records from both machines and synced both ways", "skillshare push"), ...(p.code === 0 ? { conflict: null } : {}) };
    }
    if (stop) return { ...warn("Pull stopped: both sides changed the same files. Nothing was pushed."), conflict: stop };
    return error(failure(r, "skillshare push --pull"));
  },

  async pull(req, io, on) {
    io.step("Pulling…");
    const r = await io.job(["pull"], { on });
    if (r.code === 0) return { ...done("Pulled and synced targets"), conflict: null };
    const stop = await stopOnConflict(r, req.repo, on, io, false);
    if (stop === "merged") {
      io.step("Syncing targets…");
      const sy = await io.job(["sync", "--all", "--json", "-g"], { on });
      return outcome(sy, "Pulled, merged skill records from both machines, and synced targets", "skillshare sync");
    }
    if (stop) return { ...warn("Pull stopped: both sides changed the same files. Nothing changed yet."), conflict: stop };
    return error(failure(r, "skillshare pull"));
  },

  async push(req, { job, step }, on) {
    step(req.commit ? "Committing and pushing…" : "Pushing…");
    return outcome(await job(["push", "-m", req.message], { on }), "Pushed to the remote", "skillshare push");
  },

  async resolve(req, io, on) {
    const { sh, job, step } = io;
    step("Applying your choices…");
    const now = lines(await sh(CONFLICTS, [req.repo], on)).filter((f) => !isMetadata(f));
    if (now.some((f) => !req.choices[f])) {
      await sh(ABORT, [req.repo], on);
      const stop = await stopOnConflict({ stdout: "conflict", stderr: "" }, req.repo, on, io, req.push);
      if (stop && stop !== "merged") return { ...warn("The remote changed since you chose. Pick again."), conflict: stop };
      return { ...error("The remote changed since you chose; nothing changed"), conflict: null };
    }
    const meta = await mergeMetadataFiles(req.repo, on, sh);
    if (meta) { await sh(ABORT, [req.repo], on); return error(meta); }
    const r = await sh(RESOLVE, [req.repo, ...Object.entries(req.choices).map(([p, side]) => `${p}=${side}`)], on);
    if (r.code !== 0) { await sh(ABORT, [req.repo], on); return error(lastLine(r.stderr) || "Could not apply the choices; nothing changed"); }
    if (!req.push) {
      step("Syncing targets…");
      const sy = await job(["sync", "--all", "--json", "-g"], { on });
      return { ...outcome(sy, "Merged your choices and synced targets. Push when you're ready.", "skillshare sync"), conflict: null };
    }
    step("Pushing…");
    const p = await job(BOTH_WAYS, { on });
    return { ...outcome(p, "Resolved and synced both ways", "skillshare push"), ...(p.code === 0 ? { conflict: null } : {}) };
  },

  async pullsync(req, { job, step }, on) {
    step(`Pulling on ${req.label}…`);
    return { ...outcome(await job(["pull"], { on }), `Pulled and synced on ${req.label}`, "skillshare pull"), machines: true };
  },

  async upgrade(req, { job, step }, on) {
    step(`Updating skillshare on ${req.label}…`);
    return { ...outcome(await job(["upgrade", "--cli", "--force"], { on }), `Updated skillshare on ${req.label}`, "skillshare upgrade"), machines: true };
  },

  async text(req, { run, step }, on) {
    step(req.busy);
    const r = await run(req.args, { on, cwd: req.cwd ?? null });
    return { kind: null, overlay: { title: req.title, text: String(r.stdout || r.stderr || "No output").replace(/\x1b\[[0-9;]*m/g, "") } };
  },
};

async function stopOnConflict(r, repo, on, { sh, step }, push) {
  if (!repo || !/both changed|merge was undone|conflict/i.test(`${r.stdout}\n${r.stderr}`)) return false;
  step("Reading conflicts…");
  const all = lines(await sh(CONFLICTS, [repo], on));
  const files = all.filter((f) => !isMetadata(f));
  if (!files.length && all.length) {
    step("Merging skill records…");
    let err = await mergeMetadataFiles(repo, on, sh);
    if (!err && (await sh(RESOLVE, [repo], on)).code !== 0) err = "Could not commit the merged skill records";
    if (err) { await sh(ABORT, [repo], on); return false; }
    return "merged";
  }
  await sh(ABORT, [repo], on);
  if (!files.length) return false;
  const shown = (l) => l && { lines: l.slice(0, 120), cut: l.length > 120 };
  const previews = Object.fromEntries(Object.entries(parsePreview((await sh(PREVIEW, [repo, ...files], on)).stdout)).map(([f, v]) => {
    const d = diffSides(v.local, v.remote);
    return [f, { differ: d.differ, local: shown(d.local), remote: shown(d.remote) }];
  }));
  return { on, repo, files, previews, push };
}

async function mergeMetadataFiles(repo, on, sh) {
  const files = lines(await sh('cd "$1" && git -c core.quotePath=false diff --name-only --diff-filter=U', [repo], on)).filter(isMetadata);
  for (const f of files) {
    let merged;
    try { merged = mergeMetadata(...parseStages((await sh(METADATA_STAGES, [repo, f], on)).stdout)); } catch (e) { return `Could not merge ${f}: ${e.message ?? e}`; }
    const w = await sh(METADATA_WRITE, [repo, f, merged], on);
    if (w.code !== 0) return `Could not write ${f}: ${lastLine(w.stderr)}`;
  }
  return null;
}
