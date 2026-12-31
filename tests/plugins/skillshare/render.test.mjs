import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compileFunction } from "node:vm";
import { BUSY } from "../../../plugins/skillshare/channel.js";
import { buildItems, previewTargets } from "../../../plugins/skillshare/model.js";

function element() {
  const node = { nodes: [], style: {} };
  const el = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "child" || key === "content") node.nodes.push(args[0]);
      else if (key === "children") node.nodes.push(...args[0]);
      else if (key === "when") { if (args[0]) args[1](el); }
      else if (key === "id") node.id = args[0];
      else if (key === "spin") node.spinning = true;
      else if (key === "on_click") node.click = args[0];
      else if (key === "on_mouse_down" && args[0] === "right") node.rightClick = args[1];
      else if (key === "on_key_down") node.keyDown = args[0];
      else if (key === "bg" || key === "rounded" || key === "border_1" || key === "border_color") node.style[key] = args.length ? args[0] : true;
      return el;
    };
  } });
  return el;
}
const flatten = (node) => typeof node === "object" && node ? [node, ...node.nodes.flatMap(flatten)] : [];
const label = (node) => node.nodes.map((child) => typeof child === "object" ? label(child) : child).join(" ");

const colors = new Proxy({}, { get: (_t, key) => (key === "background" ? "#171a21" : key === "foreground" ? "#eef1f6" : "#888888") });
const gpui = {
  "gpui-kit": { View: class {}, div: element, image: element, svg: element },
  "gpui-base": {
    v_flex: element,
    h_flex: element,
    Popup: { new: (id, trigger) => { const p = element(); p.id(id); if (trigger) p.child(trigger); return p; } },
    InputState: { new: () => ({ on() {}, value: () => "", set_value() {}, focus() {} }) },
    Input: { new: element },
    TextView: {},
    HoverCard: {},
  },
};
const IMPORT = /import\s*\{([^}]+)\}\s*from\s*"([^"]+)";/g;
const isUiModule = (url) => /\/plugins\/(lib\/(ui|toggle|popup)\.js|skillshare\/(shared-ui|detail|dialogs)\.js|skillshare\/views\/[^/]+\.js)$/.test(url.pathname);

async function resolveImports(url, source, env, cache) {
  const bindings = {};
  for (const [, names, specifier] of source.matchAll(IMPORT)) {
    let exports;
    if (gpui[specifier]) exports = gpui[specifier];
    else if (specifier === "herdr") exports = env.herdr;
    else if (specifier === "../preview/index.js") exports = env.preview;
    else {
      const target = new URL(specifier, url);
      exports = isUiModule(target) ? await loadUiModule(target, env, cache) : await import(target);
    }
    for (const name of names.split(",").map((name) => name.trim()).filter(Boolean)) {
      const [key, alias = key] = name.split(/\s+as\s+/);
      bindings[alias] = exports[key];
    }
  }
  return bindings;
}

async function loadUiModule(url, env, cache) {
  const key = url.href;
  if (cache.has(key)) return cache.get(key);
  const source = await readFile(url, "utf8");
  const bindings = await resolveImports(url, source, env, cache);
  for (const [k, v] of Object.entries(env.overrides ?? {})) {
    if (k in bindings) bindings[k] = v;
  }
  const names = [...source.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
  const body = `${source.replace(IMPORT, "").replace(/^export /gm, "")}\nreturn { ${names.join(", ")} };`;
  const exports = compileFunction(body, Object.keys(bindings))(...Object.values(bindings));
  cache.set(key, exports);
  return exports;
}

async function panel(dialogProps = {}, overrides = {}) {
  const shared = new Map();
  const herdr = Object.fromEntries(["exec", "hc", "run", "spaces", "agents", "focused", "machines", "setShared", "theme", "layout", "notify", "openOverlay", "closeOverlay", "nextCommand", "readTextFile", "knownAgents", "props"].map((key) => [key, () => {}]));
  herdr.shared = (key) => shared.get(key);
  herdr.settings = () => ({});
  herdr.theme = () => colors;
  herdr.props = () => dialogProps;
  Object.assign(herdr, overrides);
  const env = {
    herdr,
    overrides,
    preview: {
      openPreview: (file) => ({ file, closed: false }),
      renderPreview: (prev) => element().id(`file-preview-${prev.file.name}`).child(`Preview:${prev.file.name}`),
      closePreview: (prev) => { if (prev) prev.closed = true; },
    },
  };
  const cache = new Map();
  const url = new URL("../../../plugins/skillshare/index.js", import.meta.url);
  const source = await readFile(url, "utf8");
  const bindings = await resolveImports(url, source, env, cache);
  const body = source
    .replace(IMPORT, "")
    .replace(/^export \{ SKILLSHARE_OVERLAY_KEY \};/m, "")
    .replace(/export function initSkillshare[\s\S]*$/, "")
    .replace("export default class", "class")
    + "\nreturn Skillshare;";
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
  const text = label(view.renderPreview(colors, { item, targets: [{ name: "codex", text: "sync status unknown", warn: false }] }, () => {}));
  assert.doesNotMatch(text, /in sync|In sync/);
  assert.match(text, /unknown|unconfirmed/);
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
  assert.match(overview, /Need a look/);
  assert.doesNotMatch(overview, /Hooks need a look|Waiting to sync|Everything is in sync/i);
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
    assert.match(overview, /Sync status unconfirmed 1/);
    assert.match(overview, /gone/);
  }
});

test("the preview of an extra whose source is missing says so with nothing to retry", async () => {
  const { view } = await panel({ role: "preview" });
  const [item] = buildItems("global", { extras: [{ name: "gone", source_dir: "/src/gone", source_exists: false, file_count: 0, targets: [{ path: "/home/me/.claude/rules", mode: "merge", status: "no source" }] }] });
  view.doc = { gone: "/src/gone is missing. Create it, or remove the extra." };
  const text = label(view.renderPreview(colors, { item, targets: previewTargets(item) }, () => {}));
  assert.match(text, /Source missing/);
  assert.match(text, /The source is missing/);
  assert.match(text, /\/src\/gone is missing/);
  assert.match(text, /Source missing, so a sync can't send it/);
  assert.doesNotMatch(text, /could not be read|Try again|In sync with/);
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
  const { view } = await panel({ role: "preview", item: { kind: "extras", extra: "folder" } }, { TextView: { markdown: element },
    loadPreview: async () => ({ files: ["SKILL.md", "rules.md"], file: "rules.md", dir: "/src/rules", meta: [{ key: "paths", value: "src/**" }], body: "Body" }) });
  const item = { kind: "extras", extra: "folder", key: "global:extras:rules", label: "rules", scope: "global", state: "ok", rows: [], dir: "/src/rules" };
  const cx = { spawn: (fn) => fn(cx), notify: () => {} };
  await view.loadDoc(cx);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(view.file, "rules.md");
  const text = label(view.renderPreview(colors, { item, targets: [] }, () => {}));
  assert.match(text, /paths/);
  assert.match(text, /src\/\*\*/);
});

test("Machines hides hosts where skillshare is not found or unreachable, and uses Sync when source has no git", async () => {
  const { view } = await panel();
  view.machines = {
    "": { on: null, label: "mac", here: true, version: "0.38.10", targets: 7, drift: 0, git: { repo: true, upstream: "origin/main" } },
    ileqm: { on: "ileqm", label: "ileqm", here: false, missing: true },
    sccpu: { on: "sccpu", label: "sccpu", here: false, unavailable: true },
    judy: { on: "judy", label: "judy", here: false, version: "0.38.10", targets: 16, drift: 4, git: { repo: false } },
  };
  const tree = view.renderMachines(colors);
  const shown = label(tree);
  assert.match(shown, /mac/);
  assert.match(shown, /judy/);
  assert.doesNotMatch(shown, /ileqm|sccpu|skillshare not found|can't reach/);
  const nodes = flatten(tree);
  const macBtn = nodes.find((n) => n.id === "ps-mac");
  const judyBtn = nodes.find((n) => n.id === "ps-judy");
  assert.equal(label(macBtn), "Pull and sync");
  assert.equal(label(judyBtn), "Sync");

  view.machines = { ileqm: { on: "ileqm", label: "ileqm", here: false, missing: true }, sccpu: { on: "sccpu", label: "sccpu", here: false, unavailable: true } };
  const empty = label(view.renderMachines(colors));
  assert.match(empty, /No machines with skillshare found\./);
  assert.doesNotMatch(empty, /ileqm|sccpu/);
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

  const ovTree = view.renderOverview(colors, view.ctx);
  const ovText = label(ovTree);
  assert.match(ovText, /Global.*1 skill/);
  assert.match(ovText, /Projects.*Name.*Skills/);
  assert.match(ovText, /cupc/);
  const ovNodes = flatten(ovTree);
  for (const h of ["agents", "claude", "antigravity"]) {
    assert.ok(ovNodes.find((n) => n.id === `ov-gh-${h}`), `Overview Global grid has ${h} cell`);
  }
  for (const h of ["agents", "claude", "codex"]) {
    assert.ok(ovNodes.find((n) => n.id === `mx-h-${h}`), `Overview Projects header has ${h} icon column`);
  }
  assert.equal(ovNodes.find((n) => n.id === "mx-h-antigravity"), undefined, "Projects matrix excludes global-only antigravity");

  const globalTree = view.renderGlobal(colors, view.ctx);
  const globalText = label(globalTree);
  assert.match(globalText, /mt-pty/);
  assert.match(globalText, /Persistent SSH shell panes/);
  assert.match(globalText, /atoms-skill/, "Global lists full Library skills enabled-first");
  assert.ok(globalText.indexOf("mt-pty") < globalText.indexOf("atoms-skill"), "enabled Global skills appear before disabled skills");
  const globalNodes = flatten(globalTree);
  assert.ok(globalNodes.find((n) => n.id === "gtog-global:skills:mt-pty"), "Global has unified toggle");
  assert.ok(globalNodes.find((n) => n.id === "gh-global:skills:mt-pty-claude"), "Global has per-skill harness icon");

  const projTree = view.renderProjects(colors, view.ctx, undefined, () => {});
  const projText = label(projTree);
  assert.match(projText, /cupc/);
  assert.match(projText, /atoms-skill/);
  assert.match(projText, /Atomistic structure tools/);
  assert.match(projText, /mt-pty/, "Projects lists full Library including disabled skills");
  assert.ok(projText.indexOf("atoms-skill") < projText.indexOf("mt-pty"), "enabled skills appear before disabled skills");
  const projNodes = flatten(projTree);
  assert.ok(projNodes.find((n) => n.id === "ptog-cupc-global:skills:atoms-skill"), "has unified toggle switch");
  assert.ok(projNodes.find((n) => n.id === "ph-cupc-agents"), "has project-level agents harness chip");
  assert.ok(projNodes.find((n) => n.id === "ph-cupc-codex"), "has project-level codex harness chip");
  assert.equal(projNodes.find((n) => n.id === "ph-cupc-global:skills:atoms-skill-agents"), undefined, "does not duplicate harness toggles on each skill row");
  assert.equal(projNodes.find((n) => n.id === "parchive-cupc"), undefined, "delete moved out of project header into sidebar context menu");
  assert.ok(projNodes.find((n) => n.id === "padd-cupc"), "has Add action on Skills section");
  assert.ok(projNodes.find((n) => n.id === "psync-cupc"), "has Sync action beside Add");
  assert.ok(projNodes.find((n) => n.id === "skillshare-refresh"), "has Refresh button beside Sync");
});

test("Floating window chrome names its host, Settings-twin left rail, and Esc closes cleanly", async () => {
  const closed = [];
  const { view } = await panel({ role: "panel", overlay: "ov-ss" }, {
    closeOverlay: (id) => closed.push(id),
    spaces: () => [{ id: "s1", active: true, machine: "judy", folder: "/home/u/cupc" }],
    agents: () => [],
  });
  view.role = "panel";
  view.overlayId = "ov-ss";
  view.ctx = { on: "judy", folder: "/home/u/cupc", spaceFolder: "/home/u/cupc", space: "s1", spaceName: "cupc" };
  view.view = "projects";
  view.projectKnown = true;
  view.loadedAt = 1;
  view.version = "0.38.6";
  view.nextRequest = () => null;
  view.projects = [{
    name: "cupc", origin: "shared", path: "/home/u/cupc", root: "~/cupc", targets: ["agents", "claude"],
    skills: { include: ["atoms-skill"], exclude: [] }, agents: null, groups: [],
  }];
  view.detectedProjects = [
    { title: "cupc", path: "/home/u/cupc", source: "kettu" },
    { title: "simat", path: "/home/u/code/simat", source: "kettu" },
    { title: "herdr-mods", path: "/home/u/code/herdr-mods", source: "t3" },
  ];
  view.raw = { global: { targets: ["agents", "claude"], list: [], diff: { targets: [] }, pending: [], errors: {} } };
  view.rebuild();

  const root = view.render({ spawn: () => {}, notify: () => {} });
  const text = label(root);
  assert.match(text, /Overview.*Global.*Library.*Machines.*Projects/);
  assert.match(text, /Detected/);
  assert.match(text, /simat.*Kettu/);
  assert.match(text, /herdr-mods.*T3/);
  const nodes = flatten(root);
  const nav = nodes.find((n) => n.id === "skillshare-nav");
  const content = nodes.find((n) => n.id === "skillshare-content");
  assert.ok(nav, "has Settings-twin left navigation rail");
  assert.ok(content && nav.style.bg !== content.style.bg, "dual-surface rail and canvas differ");
  const projCupc = nodes.find((n) => n.id === "proj-cupc");
  assert.ok(projCupc, "lists project directly in left navigation rail");
  assert.equal(typeof projCupc.rightClick, "function", "sidebar project row supports right-click context menu");
  const hostNode = nodes.find((n) => n.id === "skillshare-host");
  const overviewNode = nodes.find((n) => n.id === "nav-overview");
  const headerNode = nodes.find((n) => n.id === "skillshare-header");
  assert.ok(hostNode, "host switcher exists");
  assert.ok(flatten(overviewNode).some((n) => n.id === "skillshare-host"), "host switcher lives inside Overview card");
  assert.equal(flatten(headerNode).some((n) => n.id === "skillshare-host"), false, "host label removed from top traffic-light bar");
  assert.equal(label(hostNode).trim(), "judy", "host pill shows host only without skillshare CLI version");
  assert.ok(nodes.find((n) => n.id === "skillshare-refresh"), "header has refresh button");
  assert.ok(nodes.find((n) => n.id === "skillshare-close"), "header has close button");

  root.keyDown({ key: "escape" }, { stop_propagation: () => {}, notify: () => {} });
  assert.deepEqual(closed, ["ov-ss"]);
  assert.equal(view.closed, true);
  assert.deepEqual(view.defaultProjectTargets(), ["agents"]);
});

test("Projects unified toggle and harness icon update project skills and harnesses independently", async () => {
  const { view } = await panel();
  const cupc = {
    name: "cupc", origin: "local", path: "/home/u/cupc", root: "~/cupc", targets: ["agents"],
    skills: { include: ["alpha"], exclude: [] }, agents: null, groups: [{ target: "cupc@agents", tools: ["agents"], skillsPath: "/home/u/cupc/.agents/skills" }],
  };
  view.projects = [cupc];
  view.snapshotProjects = [structuredClone(cupc)];
  view.selectedProject = "cupc";
  view.projectKnown = true;
  view.loadedAt = 1;
  view.raw = {
    global: {
      targets: ["agents", "claude", "cupc@agents"],
      skillTargets: ["agents", "claude", "cupc@agents"],
      list: [{ name: "alpha", kind: "skill", relPath: "alpha" }, { name: "beta", kind: "skill", relPath: "beta" }],
      diff: { targets: [{ name: "cupc@agents", items: [] }] },
      pending: [], errors: {},
    },
  };
  view.snapshotRaw = structuredClone(view.raw);
  view.rebuild();
  const queued = [];
  view.enqueueOrRun = (req) => {
    queued.push(req);
    view.pending = [...queued];
    view.recomputeDisplay();
  };
  const tree = view.renderProjects(colors, view.ctx);
  const nodes = flatten(tree);
  const togAlpha = nodes.find((n) => n.id === "ptog-cupc-global:skills:alpha");
  assert.ok(togAlpha, "unified toggle exists");
  togAlpha.click({}, { stop_propagation: () => {}, notify: () => {} });
  assert.deepEqual(view.projects[0].skills.include, []);
  assert.deepEqual(view.projects[0].skills.exclude, ["*"]);
  assert.deepEqual(view.projects[0].targets, ["agents"]);
  const afterToggleOff = label(view.renderProjects(colors, view.ctx));
  assert.ok(afterToggleOff.indexOf("alpha") < afterToggleOff.indexOf("beta"), "toggling a skill keeps list order stable without jumping");
  const togBeta = nodes.find((n) => n.id === "ptog-cupc-global:skills:beta");
  togBeta.click({}, { stop_propagation: () => {}, notify: () => {} });
  assert.deepEqual(view.projects[0].skills.include, ["beta"]);
  const afterToggleOn = label(view.renderProjects(colors, view.ctx));
  assert.ok(afterToggleOn.indexOf("alpha") < afterToggleOn.indexOf("beta"), "toggling another skill keeps list order stable until leaving/refreshing");
  const claudeChip = nodes.find((n) => n.id === "ph-cupc-claude");
  assert.ok(claudeChip, "project-level claude harness chip exists");
  claudeChip.click({}, { stop_propagation: () => {}, notify: () => {} });
  assert.deepEqual(view.projects[0].targets, ["agents", "claude"]);
  assert.deepEqual(view.projects[0].skills.include, ["beta"]);
  const orgBtn = nodes.find((n) => n.id === "porg-cupc");
  const gitBtn = nodes.find((n) => n.id === "pgit-cupc");
  assert.ok(orgBtn && gitBtn, "has Shared/Local cloud icon and Git exclude icon toggles in project header");
  orgBtn.click({}, { stop_propagation: () => {}, notify: () => {} });
  assert.equal(view.projects[0].origin, "shared");
  gitBtn.click({}, { stop_propagation: () => {}, notify: () => {} });
  assert.equal(view.projects[0].gitExcludeOn, true);
  assert.equal(queued.length, 5);
  view.skillOrder.clear();
  const afterRefresh = label(view.renderProjects(colors, view.ctx));
  assert.ok(afterRefresh.indexOf("beta") < afterRefresh.indexOf("alpha"), "clearing order snapshot re-sorts enabled skills first");
});

test("Skill detail dialog opens to Overview + Apply with Files-style tree and instant file preview", async () => {
  const item = { kind: "skills", scope: "global", key: "global:skills:atoms-skill", name: "atoms-skill", label: "atoms-skill", rel: "atoms-skill", src: "_repo", state: "ok" };
  const assignments = {
    globalHarnesses: [
      { name: "agents", enabled: true, viaGlob: false, exact: true, emptyExcluded: false, lastInclude: false },
      { name: "claude", enabled: false, viaGlob: false, exact: false, emptyExcluded: false, lastInclude: false },
    ],
    projects: [
      { name: "cupc", tools: ["agents", "claude"], enabled: true, exact: true, viaGlob: false, include: ["atoms-skill"], exclude: [], missing: false },
      { name: "scratch", tools: ["agents"], enabled: false, exact: false, viaGlob: false, include: [], exclude: ["*"], missing: false },
    ],
  };
  const props = { role: "preview", item, on: "judy", targets: [], assignments, description: "Atomistic structure tools", version: "v1.0" };
  const { view } = await panel(props, { TextView: { markdown: element } });
  view.file = null;
  view.previewFolders = new Set();
  view.doc = {
    dir: "/src/atoms-skill",
    files: ["SKILL.md", "scripts/convert.py"],
    meta: [{ key: "name", value: "atoms-skill" }, { key: "description", value: "Atomistic structure tools" }, { key: "version", value: "v1.0" }],
    body: "# Atoms Skill",
  };
  const cx = { stop_propagation: () => {}, notify: () => {}, spawn: (fn) => fn(cx) };

  const overviewTree = view.renderPreview(colors, props, () => {}, cx);
  const overviewText = label(overviewTree);
  assert.doesNotMatch(overviewText, /Document.*Targets.*Details/);
  assert.match(overviewText, /Overview/);
  assert.match(overviewText, /Atomistic structure tools/);
  assert.match(overviewText, /GLOBAL HARNESSES/);
  assert.match(overviewText, /PROJECTS/);
  assert.match(overviewText, /cupc/);
  assert.match(overviewText, /scratch/);

  const dirBtn = flatten(overviewTree).find((n) => n.id === "pdir-scripts");
  assert.ok(dirBtn, "scripts folder row in tree");
  dirBtn.click({}, cx);
  assert.equal(view.previewFolders.has("scripts"), true);
  const expandedTree = view.renderPreview(colors, props, () => {}, cx);
  const pyRow = flatten(expandedTree).find((n) => n.id === "file-scripts/convert.py");
  assert.ok(pyRow, "convert.py visible after expanding scripts/");
  pyRow.click({}, cx);
  assert.equal(view.file, "scripts/convert.py");
  const fileTree = view.renderPreview(colors, props, () => {}, cx);
  assert.match(label(fileTree), /Preview:convert\.py/);

  const pyRowAgain = flatten(fileTree).find((n) => n.id === "file-scripts/convert.py");
  pyRowAgain.click({}, cx);
  assert.equal(view.file, null);
  assert.equal(view.filePreview, null);

  const overviewNodes = flatten(view.renderPreview(colors, props, () => {}, cx));
  assert.ok(overviewNodes.find((n) => n.id === "asg-ph-cupc-claude"), "shows project configured harnesses read-only");
  const scratchToggle = overviewNodes.find((n) => n.id === "asg-ptog-scratch");
  assert.ok(scratchToggle, "project toggle in Overview");
  scratchToggle.click({}, cx);
  assert.equal(view.assignProjects.has("scratch"), true);
  assert.match(label(view.renderPreview(colors, props, () => {}, cx)), /Apply & Sync/);
});

test("Missing projects show Archive view instead of skill list, and clicking Detected shows project info unless + is clicked", async () => {
  const requests = [];
  const { view } = await panel({}, {
    spaces: () => [{ id: "s1", active: true, machine: "judy", folder: "/home/u/cupc" }],
    agents: () => [],
    machines: () => [],
    setShared: (k, v) => { if (k === "skillshare.request.v1" && v) requests.push(v); },
  });
  view.role = "panel";
  view.ctx = { on: "judy", folder: "/home/u/cupc", spaceFolder: "/home/u/cupc", space: "s1", spaceName: "cupc" };
  view.view = "projects";
  view.projectKnown = true;
  view.loadedAt = 1;
  view.nextRequest = () => null;
  view.projects = [
    { name: "cp2k", origin: "local", path: "/home/u/.local/share/cp2k", root: "/home/u/.local/share/cp2k", targets: ["agents"], skills: { include: [], exclude: ["*"] }, missing: true, groups: [] },
  ];
  view.selectedProject = "cp2k";
  view.detectedProjects = [
    { title: "cp2k", path: "/home/u/code/cp2k", source: "kettu" },
  ];
  view.raw = { global: { targets: ["agents"], list: [{ name: "alpha", kind: "skill", relPath: "alpha" }], diff: { targets: [] }, pending: [], errors: {} } };
  view.rebuild();

  const cx = { spawn: () => {}, notify: () => {}, stop_propagation: () => {} };
  const missingRoot = view.render(cx);
  const missingNodes = flatten(missingRoot);
  assert.ok(missingNodes.find((n) => n.id === "missing-project-page"), "renders dedicated missing project view");
  assert.equal(missingNodes.find((n) => n.id === "skill-filter"), undefined, "does not render skills filter for missing project");
  const archiveBtn = missingNodes.find((n) => n.id === "parchive-cp2k");
  assert.ok(archiveBtn, "shows Archive button for missing project");
  archiveBtn.click({}, cx);
  assert.equal(requests.at(-1)?.op, "projectRemove");
  assert.equal(requests.at(-1)?.projectName, "cp2k");

  requests.length = 0;
  const detRow = missingNodes.find((n) => n.id === "det-0");
  assert.ok(detRow, "Detected row exists in rail");
  detRow.click({}, cx);
  assert.equal(requests.length, 0, "clicking Detected row does not immediately register project");
  assert.equal(view.selectedDetected, "/home/u/code/cp2k");

  const detRoot = view.render(cx);
  const detNodes = flatten(detRoot);
  const detText = label(detRoot);
  assert.ok(detNodes.find((n) => n.id === "detected-project-page"), "renders Detected project info view");
  assert.match(detText, /\/home\/u\/code\/cp2k/);
  assert.match(detText, /Kettu/);

  const plusBtn = detNodes.find((n) => n.id === "det-add-0");
  assert.ok(plusBtn, "shows + button on selected Detected row");
  plusBtn.click({}, cx);
  assert.equal(requests.length, 1, "clicking + registers the detected project");
  assert.equal(requests[0].op, "projectAdd");
  assert.equal(requests[0].path, "/home/u/code/cp2k");
});

test("Status bar hides routine success notices and renders wrapped warn card with Force sync", async () => {
  const store = new Map();
  const { view } = await panel({}, {
    shared: (k) => store.get(k),
    setShared: (k, v) => store.set(k, v),
  });
  store.set("skillshare.notice.v1", { kind: "done", text: "Updated harnesses on cupc", at: Date.now() });
  assert.equal(view.renderStatus(colors), null, "does not render bottom banner for routine success");

  store.set("skillshare.notice.v1", { kind: "warn", text: "cupc@agents: kept local: atoms-skill, lammps-lookup, ppafm-skill, research-log", at: Date.now() });
  view.hostState().forceSync = { op: "sync", on: "judy", project: null, scopes: ["global"], force: true };
  const bar = view.renderStatus(colors);
  assert.ok(bar, "renders inset card for warn notice");
  assert.match(label(bar), /atoms-skill, lammps-lookup, ppafm-skill, research-log/);
  assert.ok(flatten(bar).find((n) => n.id === "force-sync"), "includes Force sync button");

  const copied = [];
  const noticeCard = flatten(bar).find((n) => n.id === "notice");
  noticeCard.click({}, { write_to_clipboard: (s) => copied.push(s), notify: () => {} });
  assert.deepEqual(copied, ["cupc@agents: kept local: atoms-skill, lammps-lookup, ppafm-skill, research-log"]);
  assert.match(label(view.renderStatus(colors)), /Copied/);

  store.set("skillshare.notice.v1", { kind: "warn", text: "old warning", at: Date.now() - 60000 });
  view.hoveringNotice = true;
  assert.ok(view.renderStatus(colors), "hovering keeps an expired notice visible");
  view.hoveringNotice = false;
  view.noticeHoldUntil = 0;
  assert.ok(view.renderStatus(colors), "actionable Force sync warning persists until acted on or dismissed");
  view.hostState().forceSync = null;
  assert.equal(view.renderStatus(colors), null, "plain expired notice disappears after hover ends");
});

test("Project header includes Copy mode toggle beside Shared/Local and Git exclude", async () => {
  const queued = [];
  const { view } = await panel();
  view.ctx = { on: "judy", folder: "/home/u/agents-mono", spaceFolder: "/home/u/agents-mono" };
  view.loadedAt = Date.now();
  view.snapshotProjects = [
    { name: "agents-mono", root: "/home/u/agents-mono", origin: "local", gitExcludeOn: true, targets: ["agents", "claude"], skills: { mode: "", include: ["no-comments"], exclude: [] } },
  ];
  view.projects = view.snapshotProjects;
  view.selectedProject = "agents-mono";
  view.enqueueOrRun = (req, cx) => {
    queued.push(req);
    view.pending = [req];
    view.recomputeDisplay();
    cx?.notify?.();
  };
  const cx = { stop_propagation: () => {}, notify: () => {} };
  const page1 = view.renderProjects(colors, view.ctx);
  const nodes1 = flatten(page1);
  const modeBtn = nodes1.find((n) => n.id === "pmode-agents-mono");
  assert.ok(modeBtn, "renders Copy mode toggle button in project header");
  modeBtn.click({}, cx);
  assert.deepEqual(queued[0], { op: "projectEditSkillsMode", on: "judy", projectName: "agents-mono", mode: "copy" });
  assert.equal(view.projects[0].skills.mode, "copy", "optimistically marks project skills.mode as copy");

  const modeBtn2 = flatten(view.renderProjects(colors, view.ctx)).find((n) => n.id === "pmode-agents-mono");
  modeBtn2.click({}, cx);
  assert.deepEqual(queued[1], { op: "projectEditSkillsMode", on: "judy", projectName: "agents-mono", mode: "" });
  assert.equal(view.projects[0].skills.mode, "", "toggling again resets project skills.mode to inherit merge");
});

test("Skillshare recomputeDisplay derives from snapshot + pending/hostQueue and preserves queue across context resets", async () => {
  const { view } = await panel();
  view.ctx = { on: "judy", folder: "/a", spaceFolder: "/a" };
  view.snapshotRaw = { global: { targetFilters: {} } };
  view.snapshotProjects = [
    { name: "agents-mono", root: "/a", origin: "local", gitExcludeOn: true, targets: ["agents"], skills: { mode: "", include: [], exclude: [] } },
  ];
  const op = { op: "projectEditSkillsMode", on: "judy", projectName: "agents-mono", mode: "copy" };
  view.pending = [op];
  view.recomputeDisplay();
  assert.equal(view.projects[0].skills.mode, "copy", "pending op overlays canonical snapshot");

  view.pending = [];
  view.recomputeDisplay();
  assert.equal(view.projects[0].skills.mode, "", "dropping failed op cleanly rolls back to canonical snapshot");

  view.queueLightOp(op);
  view.resetContextState();
  assert.equal(view.hostState("judy").queue.length, 1, "host-scoped HostState queue survives workspace context switch");
  view.hostState("judy").queue.length = 0;
});

test("Skillshare changing terminal cwd on same host preserves loaded Global and Projects state", async () => {
  let cwd = "/home/u/cupc";
  const { view } = await panel({}, {
    spaces: () => [{ id: "s1", active: true, machine: "judy", folder: "/home/u/cupc" }],
    focused: () => ({ space: "s1", cwd }),
    agents: () => [],
  });
  view.role = "panel";
  view.ctx = { on: "judy", folder: "/home/u/cupc", spaceFolder: "/home/u/cupc", space: "s1" };
  view.loadedAt = 12345;
  view.projectKnown = true;
  view.nextRequest = () => null;
  view.snapshotProjects = [{ name: "cupc", root: "/home/u/cupc", path: "/home/u/cupc", origin: "local", targets: ["agents"], skills: { include: [], exclude: [] }, groups: [] }];
  view.projects = view.snapshotProjects;
  view.selectedProject = "cupc";
  const cx = { spawn: () => {}, notify: () => {} };
  cwd = "/home/u/cupc/src";
  view.render(cx);
  assert.equal(view.loadedAt, 12345, "changing cwd on the same host does not wipe loaded snapshot");
  assert.equal(view.selectedProject, "cupc", "changing cwd on the same host preserves selected project");
});

test("Skillshare host picker switches machines and remembers last host and view independent of terminal machine", async () => {
  const store = new Map();
  let activeMachine = "judy";
  const herdrEnv = {
    spaces: () => [{ id: "s1", active: true, machine: activeMachine, folder: "/home/u/cupc" }],
    machines: () => [{ name: "judy", layout: "ready" }, { name: "workstation", layout: "ready" }, { name: "offline", layout: "unavailable" }],
    agents: () => [],
    shared: (k) => store.get(k),
    setShared: (k, v) => store.set(k, v),
  };
  const cx = {
    focus_handle: () => ({ focus() {} }),
    timer: { every() {} },
    spawn: () => {},
    notify: () => {},
    stop_propagation: () => {},
  };
  const { view } = await panel({ role: "panel", overlay: "ov-ss" }, herdrEnv);
  view.init({ role: "panel", overlay: "ov-ss" }, cx);
  view.nextRequest = () => null;
  view.machines = {
    "": { on: null, label: "Local", here: true },
    judy: { on: "judy", label: "judy" },
    workstation: { on: "workstation", label: "workstation", missing: true },
    offline: { on: "offline", label: "offline", unavailable: true },
  };
  view.machinesAt = Date.now();

  const tree1 = view.render(cx);
  const hostBtn = flatten(tree1).find((n) => n.id === "skillshare-host");
  assert.ok(hostBtn, "host switcher button renders inside Overview");
  assert.equal(label(hostBtn).trim(), "judy", "initial host comes from active space when no saved state exists");
  hostBtn.click({}, cx);
  const tree2 = view.render(cx);
  const menu = flatten(tree2).find((n) => n.id === "skillshare-host-menu");
  assert.ok(menu, "clicking host switcher opens machine dropdown");
  const menuText = label(menu);
  assert.match(menuText, /Local/);
  assert.match(menuText, /judy/);
  assert.doesNotMatch(menuText, /workstation/, "machines without skillshare are excluded from host switcher");
  assert.doesNotMatch(menuText, /offline/, "unavailable machines are excluded from host switcher");

  const pickLocal = flatten(menu).find((n) => n.id === "skillshare-pick-host-0-local");
  assert.ok(pickLocal, "Local entry exists in host dropdown");
  pickLocal.click({}, cx);
  assert.equal(view.selectedHost, null, "picking Local switches selectedHost to null");
  assert.equal(view.hostMenuOpen, false, "picking a host closes dropdown");
  view.navigateTo("projects", cx, { project: "scratch" });

  activeMachine = "sccpu";
  view.render(cx);
  assert.equal(view.ctx.on, null, "switching terminal machine does not hijack Skillshare host");

  const { view: reopened } = await panel({ role: "panel", overlay: "ov-ss2" }, herdrEnv);
  store.set("tendr.skillshare.state", { ...store.get("tendr.skillshare.state"), capableHosts: ["", "judy"] });
  reopened.init({ role: "panel", overlay: "ov-ss2" }, cx);
  assert.equal(reopened.selectedHost, null, "reopening remembers last selected host even when terminal is on sccpu");
  assert.equal(reopened.view, "projects", "reopening remembers last visited view");
  assert.equal(reopened.savedProject, "scratch", "reopening remembers last selected project");
  assert.deepEqual(reopened.availableHosts(), [null, "judy"], "unprobed host picker shows cached skillshare-capable hosts without flashing unprobed machines");
});

test("Skill updates stay non-blocking, show inline button progress without subtitle churn or bottom busy bar, and route plain errors to global notify", async () => {
  const store = new Map();
  const toasts = [];
  const { view } = await panel({}, {
    spaces: () => [{ id: "s1", active: true, machine: "judy", folder: "/home/u/cupc" }],
    agents: () => [],
    shared: (k) => store.get(k),
    setShared: (k, v) => store.set(k, v),
    notify: (n) => toasts.push(n),
  });
  const cx = {
    focus_handle: () => ({ focus() {} }),
    timer: { every() {} },
    spawn: () => {},
    notify: () => {},
    stop_propagation: () => {},
  };
  view.init({ role: "panel", overlay: "ov-ss" }, cx);
  view.ctx = { on: "judy", folder: "/home/u/cupc", spaceFolder: "/home/u/cupc", space: "s1" };
  view.loadedAt = 1;
  view.raw = {
    global: {
      targets: ["agents"],
      list: [
        { name: "deja-history", kind: "skill", relPath: "deja-history", source: "github.com/a/b" },
        { name: "deja-search", kind: "skill", relPath: "deja-search", source: "github.com/a/b" },
        { name: "skillshare", kind: "skill", relPath: "skillshare", source: "github.com/a/b" },
      ],
      diff: { targets: [] },
      pending: [],
      errors: {},
    },
  };
  view.snapshotRaw = view.raw;
  view.checks = {
    global: {
      check: {
        skills: [
          { name: "deja-history", status: "update_available" },
          { name: "deja-search", status: "update_available" },
          { name: "skillshare", status: "update_available" },
        ],
      },
    },
  };
  view.rebuild();

  const row1Before = view.row(colors, view.items[0], false, view.ctx);
  const btn1 = flatten(row1Before).find((n) => n.id === "update-global:skills:deja-history");
  assert.ok(btn1, "first skill has Update button");
  btn1.click({}, cx);
  assert.equal(view.renderStatus(colors), null, "skill update does not pop up bottom busy bar inside Skillshare window");

  const row1Active = view.row(colors, view.items.find((i) => i.name === "deja-history"), false, view.ctx);
  const row1Text = label(row1Active);
  assert.match(label(flatten(row1Active).find((n) => n.id === "update-global:skills:deja-history")), /Updating…/, "progress shows inside the update button");
  assert.doesNotMatch(row1Text, /updating…/, "subtitle under skill name is not replaced with updating…");

  const row2Still = view.row(colors, view.items.find((i) => i.name === "deja-search"), false, view.ctx);
  const btn2 = flatten(row2Still).find((n) => n.id === "update-global:skills:deja-search");
  assert.ok(btn2 && typeof btn2.click === "function", "other skills keep clickable Update button while one is updating");
  btn2.click({}, cx);

  const row2Queued = view.row(colors, view.items.find((i) => i.name === "deja-search"), false, view.ctx);
  assert.match(label(flatten(row2Queued).find((n) => n.id === "update-global:skills:deja-search")), /Queued/, "queued skill shows Queued right in its button");
  assert.equal(view.hostState("judy").queue.length, 1, "second update queued cleanly on host without busy warning");
  assert.equal(toasts.length, 0, "no spurious toast on queued update");

  view.perform({ op: "sync", on: "judy", project: null, scopes: ["global"] }, cx);
  assert.equal(toasts.length, 1, "busy non-queueable warning routes to Tendr root bottom-right notify()");
  assert.equal(toasts[0].level, "warning");
  view.hostState("judy").queue.length = 0;
});
