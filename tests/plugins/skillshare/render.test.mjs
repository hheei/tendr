import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compileFunction } from "node:vm";
import { BUSY } from "../../../plugins/skillshare/channel.js";
import { buildItems, previewTargets } from "../../../plugins/skillshare/model.js";

// Render the actual view against a tiny UI tree, without starting Herdr or any CLI.
function element() {
  const node = { nodes: [] };
  const el = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "child") node.nodes.push(args[0]);
      else if (key === "children") node.nodes.push(...args[0]);
      else if (key === "when") { if (args[0]) args[1](el); }
      else if (key === "id") node.id = args[0];
      else if (key === "spin") node.spinning = true;
      else if (key === "on_click") node.click = args[0];
        else if (key === "on_key_down") node.keyDown = args[0];
      return el;
    };
  } });
  return el;
}
const flatten = (node) => typeof node === "object" && node ? [node, ...node.nodes.flatMap(flatten)] : [];
const label = (node) => node.nodes.map((child) => typeof child === "object" ? label(child) : child).join(" ");

const colors = new Proxy({}, { get: () => "#888888" });
const gpui = {
  "gpui-kit": { View: class {}, div: element, image: element, svg: element },
  "gpui-base": { v_flex: element, h_flex: element, InputState: {}, Input: { new: element }, TextView: {}, HoverCard: {} },
};
const IMPORT = /import\s*\{([^}]+)\}\s*from\s*"([^"]+)";/g;

/** The controls of lib/ui.js, drawn with the same tiny elements. */
async function controls(url) {
  const source = await readFile(url, "utf8");
  const names = [...source.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
  const bound = { ...gpui["gpui-kit"], ...gpui["gpui-base"] };
  return compileFunction(`${source.replace(IMPORT, "").replace(/^export /gm, "")}\nreturn { ${names} };`, Object.keys(bound))(...Object.values(bound));
}

async function panel(dialogProps = {}, overrides = {}) {
  const shared = new Map();
  const url = new URL("../../../plugins/skillshare/index.js", import.meta.url);
  const source = await readFile(url, "utf8"), bindings = {};
  const imports = [...source.matchAll(IMPORT)];
  for (const [, names, specifier] of imports) {
    let exports;
    if (gpui[specifier]) exports = gpui[specifier];
    else if (specifier === "../lib/ui.js") exports = await controls(new URL(specifier, url));
    else if (specifier === "herdr") {
      exports = Object.fromEntries(["exec", "hc", "run", "spaces", "agents", "focused", "machines", "setShared", "theme", "layout", "openOverlay", "closeOverlay", "nextCommand", "readTextFile", "knownAgents", "props"].map((key) => [key, () => {}]));
      exports.shared = (key) => shared.get(key);
      exports.settings = () => ({});
      exports.theme = () => colors;
      exports.props = () => dialogProps;
    } else exports = await import(new URL(specifier, url));
    for (const name of names.split(",").map((name) => name.trim()).filter(Boolean)) {
      const [key, alias = key] = name.split(/\s+as\s+/);
      bindings[alias] = exports[key];
    }
  }
  const body = source.replace(IMPORT, "").replace(/^export const SKILLSHARE_OVERLAY_KEY/m, "const SKILLSHARE_OVERLAY_KEY").replace(/export function initSkillshare[\s\S]*$/, "").replace("export default class", "return class");
  Object.assign(bindings, overrides);
  const Panel = compileFunction(body, Object.keys(bindings))(...Object.values(bindings));
  const view = new Panel();
  view.pending = [];
  view.machines = { mini: { on: "mini", label: "mini", version: "0.30.4", latest: "0.30.5", update: true, targets: 4, git: { repo: true, upstream: "origin/main", files: [], ahead: 0, behind: 0 } } };
  Object.assign(view, { raw: {}, items: [], ctx: { on: "mini" }, project: null, scope: "global", kind: "plugins", query: "", checks: {}, loadedAt: 0 });
  return { view, shared };
}

test("partial overview and library show available data without zero plugins or a sync verdict", async () => {
  const { view } = await panel();
  view.raw = { global: { list: [], diff: { targets: [{ name: "codex", items: [] }] }, pending: ["plugins"], errors: {} } };
  const overview = view.renderOverview(colors, view.ctx), text = label(overview);
  assert.match(text, /Still reading plugins/);
  assert.doesNotMatch(text, /Everything is in sync/);
  assert.match(label(flatten(overview).find((node) => node.id === "have-plugins")), /…/);
  assert.match(text, /unconfirmed/);
  const library = view.renderLibrary(colors, view.ctx);
  assert.match(label(library), /Plugins …/);
  assert.match(label(library), /inventory is not confirmed/);
  assert.doesNotMatch(label(library), /No plugins here yet/);
});

test("cached positive drift is unconfirmed while its refresh is pending or failed", async () => {
  const { view } = await panel();
  for (const state of [{ pending: ["diff"], errors: {} }, { pending: [], errors: { diff: "offline" } }]) {
    view.raw = { global: { list: [], diff: { targets: [{ name: "codex", items: [{ name: "old", is_sync: true }] }] }, ...state } };
    const text = label(view.renderOverview(colors, view.ctx));
    assert.doesNotMatch(text, /target needs a sync|to sync/);
    assert.match(text, /unconfirmed/);
  }
});

test("Overview keeps previously actionable rows visible during pending or failed refreshes", async () => {
  const { view } = await panel();
  view.loadedAt = 1;
  for (const state of [{ pending: ["diff"], errors: {} }, { pending: [], errors: { diff: "offline" } }]) {
    view.raw = { global: { list: [{ name: "cached-skill" }], diff: { targets: [{ name: "codex", items: [{ name: "cached-skill", kind: "skill", action: "modify", is_sync: true }] }] }, ...state } };
    view.rebuild();
    const text = label(view.renderOverview(colors, view.ctx));
    assert.match(text, /cached-skill/);
    assert.match(text, /sync status unknown/);
    assert.doesNotMatch(text, /WAITING TO SYNC/);
  }
});

test("a background refresh keeps the grouped library until the next complete snapshot", async () => {
  const list = [{ name: "one", repoName: "_repo" }, { name: "two", repoName: "_repo" }];
  const previous = { global: { list, pending: [], errors: {} } };
  const frames = [];
  const { view } = await panel({}, {
    findProject: async () => null,
    loadChecks: async () => ({}),
    loadResources: async (_io, _on, _project, _network, progress) => {
      progress({ raw: { global: { list, pending: ["list", "diff"], errors: {} } } });
      progress({ raw: { global: { list: [], pending: ["diff"], errors: {} } } });
      return { raw: { global: { list: [{ name: "replacement" }], pending: [], errors: {} } } };
    },
  });
  Object.assign(view, { raw: previous, loadedAt: 1, kind: "skills", expanded: new Set() });
  view.rebuild();
  const library = () => label(view.renderLibrary(colors, view.ctx));
  const before = library();
  assert.match(before, /IN SYNC · 2.*_repo/);
  const tasks = [], cx = { spawn: (fn) => tasks.push(fn(cx)), notify: () => frames.push(library()) };
  view.refresh(cx, false);
  await Promise.all(tasks);
  assert.match(library(), /IN SYNC · 1.*replacement/);
  assert.ok(frames.every((frame) => frame === before || frame === library()), frames.join("\n"));
});

test("another scope's failure never overrides an empty successful selected scope", async () => {
  const raw = { global: { list: [], pending: [], errors: {} }, project: { pending: [], errors: { plugins: "offline" } } };
  const { view } = await panel({}, { findProject: async () => "/work/app", loadChecks: async () => ({}),
    loadResources: async (_io, _on, _project, _network, progress) => {
      const res = { raw, git: { repo: false }, error: "project plugins: offline" };
      progress(res);
      return res;
    } });
  const tasks = [], cx = { spawn: (fn) => tasks.push(fn(cx)), notify: () => {} };
  view.refresh(cx, false);
  await Promise.all(tasks);
  assert.match(label(view.renderOverview(colors, view.ctx)), /Everything is in sync/);
  assert.match(label(view.renderLibrary(colors, view.ctx)), /No plugins here yet/);
  assert.doesNotMatch(label(view.renderOverview(colors, view.ctx)), /offline|could not be read/);
});

test("unknown plugin previews never claim synchronization in About or Targets", async () => {
  const { view } = await panel();
  const item = { kind: "plugins", state: "unknown", label: "cached", scope: "global", targets: ["codex"], src: "test" };
  for (const pane of ["main", "targets"]) {
    view.pane = pane;
    const text = label(view.renderPreview(colors, { item, targets: [{ name: "codex", text: "sync status unknown", warn: false }] }, () => {}));
    assert.doesNotMatch(text, /in sync|In sync/);
    assert.match(text, /unknown|unconfirmed/);
  }
});

test("Source dialog preserves read errors instead of reporting a non-repository", async () => {
  const { view } = await panel({ role: "source", git: { error: "offline" } });
  const text = label(view.dialogBody(colors));
  assert.match(text, /offline/);
  assert.doesNotMatch(text, /not in a git repository/);
});

test("pull spins only its own button while upgrade is disabled", async () => {
  const { view, shared } = await panel();
  shared.set(BUSY, { mini: { text: "Pulling on mini…", at: Date.now() } });
  view.pending = [{ op: "pullsync", on: "mini" }];
  const nodes = flatten(view.renderMachines(colors));
  const pull = nodes.find((node) => node.id === "ps-mini"), update = nodes.find((node) => node.id === "up-mini");
  assert.ok(flatten(pull).some((node) => node.spinning === true));
  assert.ok(!flatten(update).some((node) => node.spinning === true));
  assert.equal("click" in update, false);
});

test("machine upgrade spins only its update button and disables pull without a spinner", async () => {
  const { view, shared } = await panel();
  shared.set(BUSY, { mini: { text: "Updating skillshare on mini…", at: Date.now() } });
  view.pending = [{ op: "upgrade", on: "mini" }];
  const nodes = flatten(view.renderMachines(colors));
  const update = nodes.find((node) => node.id === "up-mini");
  const pull = nodes.find((node) => node.id === "ps-mini");
  assert.ok(flatten(update).some((node) => node.spinning === true), "update owns the spinner");
  assert.ok(!flatten(pull).some((node) => node.spinning === true), "pull must not imply it is running");
  assert.equal(label(pull), "Pull and sync");
  assert.equal("click" in update, false);
  assert.equal("click" in pull, false);
});

test("an extra whose source is missing needs a look on Overview and in Library, and never waits for a sync", async () => {
  const { view } = await panel();
  view.kind = "extras";
  view.raw = { global: { list: [], diff: { targets: [] }, targets: ["claude"], pending: [], errors: {},
    extras: [{ name: "gone", source_dir: "/src/gone", file_count: 0, targets: [{ path: "/home/me/.claude/rules", mode: "merge", status: "no source" }] }] } };
  view.rebuild();
  const overview = label(view.renderOverview(colors, view.ctx));
  assert.match(overview, /NEED A LOOK/);
  assert.doesNotMatch(overview, /HOOKS NEED A LOOK|WAITING TO SYNC|Everything is in sync/);
  assert.match(overview, /1 extra needs a look/);
  assert.match(overview, /gone/);
  const library = label(view.renderLibrary(colors, view.ctx));
  assert.match(library, /NEED A LOOK · 1/);
  assert.match(library, /source missing/);
  assert.doesNotMatch(library, /IN SYNC|NEEDS SYNC/);
});

test("an extra whose source is missing stays on Overview while extras are read again, and when that read fails", async () => {
  const { view } = await panel();
  const extras = [{ name: "gone", source_dir: "/src/gone", file_count: 0, targets: [{ path: "/home/me/.claude/rules", mode: "merge", status: "no source" }] }];
  for (const read of [{ pending: ["extras"], errors: {} }, { pending: [], errors: { extras: "extras list failed" } }]) {
    view.raw = { global: { list: [], diff: { targets: [] }, targets: ["claude"], extras, ...read } };
    view.rebuild();
    const overview = label(view.renderOverview(colors, view.ctx));
    assert.match(overview, /SYNC STATUS UNCONFIRMED · 1/);
    assert.match(overview, /gone/);
  }
});

test("the preview of an extra whose source is missing says so in every tab, with nothing to retry", async () => {
  const { view } = await panel({ role: "preview" });
  const [item] = buildItems("global", { extras: [{ name: "gone", source_dir: "/src/gone", source_exists: false, file_count: 0, targets: [{ path: "/home/me/.claude/rules", mode: "merge", status: "no source" }] }] });
  view.doc = { gone: "/src/gone is missing. Create it, or remove the extra." };
  view.pane = "main";
  const main = label(view.renderPreview(colors, { item, targets: previewTargets(item) }, () => {}));
  assert.match(main, /Source missing/);
  assert.match(main, /The source is missing/);
  assert.match(main, /\/src\/gone is missing/);
  assert.doesNotMatch(main, /could not be read|Try again/);
  view.pane = "targets";
  const targets = label(view.renderPreview(colors, { item, targets: previewTargets(item) }, () => {}));
  assert.match(targets, /Source missing, so a sync can't send it/);
  assert.doesNotMatch(targets, /In sync with/);
});

test("memory notes are listed apart from the extras, without a sync state or a count", async () => {
  const { view } = await panel();
  view.kind = "extras";
  view.raw = { global: { list: [], diff: { targets: [] }, targets: ["claude"], pending: ["memory"], errors: {},
    extras: [{ name: "memory", source_dir: "/src/memory", source_exists: true, file_count: 2, targets: [] }],
    memory: { root: "/src/memory", notes: [{ path: "INDEX.md" }, { path: "LEARNED.md" }] } } };
  view.rebuild();
  const library = label(view.renderLibrary(colors, view.ctx));
  assert.match(library, /Extras 1/);
  assert.match(library, /IN SYNC · 1/);
  assert.match(library, /MEMORY NOTES · 2/);
  assert.match(library, /LEARNED\.md/);
  assert.doesNotMatch(library, /sync status unknown/);
});

test("an extra's preview shows its frontmatter above the document, and highlights the file it shows", async () => {
  const { view } = await panel({ role: "preview" }, { TextView: { markdown: element },
    loadPreview: async () => ({ files: ["SKILL.md", "rules.md"], file: "rules.md", dir: "/src/rules", meta: [{ key: "paths", value: "src/**" }], body: "Body" }) });
  const item = { kind: "extras", extra: "folder", key: "global:extras:rules", label: "rules", scope: "global", state: "ok", rows: [], dir: "/src/rules" };
  const cx = { spawn: (fn) => fn(cx), notify: () => {} };
  await view.loadDoc(cx);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(view.file, "rules.md");
  view.pane = "main";
  const text = label(view.renderPreview(colors, { item, targets: [] }, () => {}));
  assert.match(text, /paths/);
  assert.match(text, /src\/\*\*/);
});

test("Machines hides hosts where skillshare is not found", async () => {
  const { view } = await panel();
  view.machines = {
    "": { on: null, label: "mac", here: true, version: "0.38.6", targets: 7, drift: 0 },
    ileqm: { on: "ileqm", label: "ileqm", here: false, missing: true },
    judy: { on: "judy", label: "judy", here: false, version: "0.38.6", targets: 13, drift: 0 },
  };
  const shown = label(view.renderMachines(colors));
  assert.match(shown, /mac/);
  assert.match(shown, /judy/);
  assert.doesNotMatch(shown, /ileqm|skillshare not found/);

  view.machines = { ileqm: { on: "ileqm", label: "ileqm", here: false, missing: true } };
  const empty = label(view.renderMachines(colors));
  assert.match(empty, /No machines with skillshare found\./);
  assert.doesNotMatch(empty, /ileqm/);
});

test("Overview matrix, Global tab, and Projects tab render cleanly with descriptions and hover controls", async () => {
  const { view } = await panel();
  const cupc = {
    name: "cupc", origin: "shared", path: "/home/u/cupc", root: "~/cupc", targets: ["agents", "claude"],
    skills: { include: ["atoms-skill"], exclude: [] }, agents: null, gitExcludeOn: false, missing: false,
    groups: [
      { target: "cupc@agents", tools: ["agents"], skillsPath: "/home/u/cupc/.agents/skills" },
      { target: "cupc@claude", tools: ["claude"], skillsPath: "/home/u/cupc/.claude/skills" },
    ],
  };
  view.projects = [cupc];
  view.matchedProject = cupc;
  view.selectedProject = "cupc";
  view.kind = "skills";
  view.projectKnown = true;
  view.loadedAt = 1;
  view.descriptions = { "atoms-skill": "Atomistic structure tools", "mt-pty": "Persistent SSH shell panes" };
  view.raw = {
    global: {
      targets: ["agents", "claude", "antigravity", "cupc@agents", "cupc@claude"],
      skillTargets: ["agents", "claude", "antigravity", "cupc@agents", "cupc@claude"],
      targetFilters: {
        agents: { include: ["mt-pty"], exclude: [] },
        claude: { include: ["mt-pty"], exclude: [] },
        antigravity: { include: ["mt-pty"], exclude: [] },
        "cupc@agents": { include: ["atoms-skill"], exclude: [] },
        "cupc@claude": { include: ["atoms-skill"], exclude: [] },
      },
      list: [{ name: "mt-pty", kind: "skill", relPath: "mt-pty" }, { name: "atoms-skill", kind: "skill", relPath: "atoms-skill" }],
      diff: { targets: [{ name: "agents", items: [] }, { name: "claude", items: [] }, { name: "antigravity", items: [] }, { name: "cupc@agents", items: [] }, { name: "cupc@claude", items: [] }] },
      pending: [], errors: {},
    },
  };
  view.rebuild();

  const ovText = label(view.renderOverview(colors, view.ctx));
  assert.match(ovText, /Scope.*Skills.*agents.*claude.*antigravity/);
  assert.match(ovText, /Global/);
  assert.match(ovText, /cupc/);

  const globalText = label(view.renderGlobal(colors, view.ctx));
  assert.match(globalText, /mt-pty/);
  assert.match(globalText, /Persistent SSH shell panes/);
  assert.doesNotMatch(globalText, /atoms-skill/);

  const projText = label(view.renderProjects(colors, view.ctx));
  assert.match(projText, /Projects/);
  assert.match(projText, /cupc/);
  assert.match(projText, /atoms-skill/);
  assert.match(projText, /Atomistic structure tools/);
  assert.doesNotMatch(projText, /mt-pty/);
});

test("Floating window chrome names its host, Tendr-style T3 sidebar, and Esc closes cleanly", async () => {
  const closed = [];
  const { view } = await panel({ role: "panel", overlay: "ov-ss" }, {
    closeOverlay: (id) => closed.push(id),
    spaces: () => [{ id: "s1", active: true, machine: "judy", folder: "/home/u/cupc" }],
    agents: () => [],
  });
  view.role = "panel";
  view.overlayId = "ov-ss";
  view.ctxKey = "judy|/home/u/cupc|/home/u/cupc";
  view.view = "projects";
  view.projectKnown = true;
  view.loadedAt = 1;
  view.version = "0.38.6";
  view.nextRequest = () => null;
  view.projects = [{
    name: "cupc", origin: "shared", path: "/home/u/cupc", root: "~/cupc", targets: ["agents", "claude"],
    skills: { include: ["atoms-skill"], exclude: [] }, agents: null, groups: [],
  }];
  view.t3Projects = [
    { title: "cupc", path: "/home/u/cupc" },
    { title: "herdr-mods", path: "/home/u/code/herdr-mods" },
  ];
  view.raw = { global: { targets: ["agents", "claude"], list: [], diff: { targets: [] }, pending: [], errors: {} } };
  view.rebuild();

  const root = view.render({ spawn: () => {}, notify: () => {} });
  const text = label(root);
  assert.match(text, /Skills/);
  assert.match(text, /Overview Global Projects Library Machines/);
  assert.match(text, /Detected in T3/);
  assert.match(text, /herdr-mods/);
  assert.ok(flatten(root).find((n) => n.id === "skillshare-host"), "header names its host");
  assert.ok(flatten(root).find((n) => n.id === "skillshare-refresh"), "header has refresh button");
  assert.ok(flatten(root).find((n) => n.id === "skillshare-close"), "header has close button");

  root.keyDown({ key: "escape" }, { stop_propagation: () => {}, notify: () => {} });
  assert.deepEqual(closed, ["ov-ss"]);
  assert.equal(view.closed, true);
  assert.deepEqual(view.defaultProjectTargets(), ["agents"]);
});

test("Removing a skill optimistically updates state and transfers hover to the next row", async () => {
  const { view } = await panel();
  const cupc = {
    name: "cupc", origin: "local", path: "/home/u/cupc", root: "~/cupc", targets: ["agents"],
    skills: { include: ["alpha", "beta"], exclude: [] }, agents: null, groups: [{ target: "cupc@agents", tools: ["agents"], skillsPath: "/home/u/cupc/.agents/skills" }],
  };
  view.projects = [cupc];
  view.selectedProject = "cupc";
  view.projectKnown = true;
  view.loadedAt = 1;
  view.raw = {
    global: {
      targets: ["agents", "cupc@agents"],
      skillTargets: ["agents", "cupc@agents"],
      list: [{ name: "alpha", kind: "skill", relPath: "alpha" }, { name: "beta", kind: "skill", relPath: "beta" }],
      diff: { targets: [{ name: "cupc@agents", items: [] }] },
      pending: [], errors: {},
    },
  };
  view.rebuild();
  view.hoveredRow = "p:cupc:global:skills:alpha";
  const queued = [];
  view.enqueueOrRun = (req) => { view.applyOptimistic(req); queued.push(req); };
  const tree = view.renderProjects(colors, view.ctx);
  const rmBtn = flatten(tree).find((n) => n.id === "rm-p:cupc:global:skills:alpha");
  assert.ok(rmBtn, "hovering alpha reveals remove button");
  rmBtn.click({}, { stop_propagation: () => {}, notify: () => {} });
  assert.equal(view.hoveredRow, "p:cupc:global:skills:beta", "hover transfers immediately to the row sliding up");
  assert.deepEqual(view.projects[0].skills.include, ["beta"], "optimistic update removes alpha immediately");
  assert.equal(queued.length, 1);
  assert.deepEqual(queued[0].include, ["beta"]);
});
