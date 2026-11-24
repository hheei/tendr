// Headless behavior checks for the unified tendr mod (pane header + launcher, launcher-menu, tabs).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.join(__dirname, "..");
const modDir = path.join(root, "mod");

// Load the static ESM modules into one VM context with mocked Herdr/GPUI globals.
function stripImportsExports(file) {
  return fs.readFileSync(file, "utf8")
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];\s*$/gm, "")
    .replace(/^export default /gm, "")
    .replace(/^export /gm, "");
}

function node() {
  const handlers = {};
  const state = { kids: [], handlers, icon: null, nodeId: null };
  let proxy;
  proxy = new Proxy(state, {
    get(target, name) {
      if (name in target) return target[name];
      if (name === "on_click" || name === "on_mouse_down" || name === "on_mouse_up" || name === "on_hover") {
        return (...args) => { handlers[name + (args.length === 2 ? ":" + args[0] : "")] = args.at(-1); return proxy; };
      }
      if (name === "id") return (value) => { target.nodeId = value; return proxy; };
      if (name === "when") return (condition, callback) => { if (condition) callback(proxy); return proxy; };
      if (name === "child") return (child) => { target.kids.push(child); return proxy; };
      if (name === "children") return (children) => { target.kids.push(...children); return proxy; };
      return () => proxy;
    },
  });
  return proxy;
}

const calls = [];
const preferences = {};
const stored = new Map();
const cx = {
  stop_propagation() {},
  notify() {},
  spawn(cb) { calls.push(Promise.resolve().then(() => cb(cx))); },
};
const layoutTree = JSON.parse(fs.readFileSync(path.join(root, "tendr.json"), "utf8"));
const findLayout = (n, id) => n?.id === id ? n : (n?.children || []).map((c) => findLayout(c, id)).find(Boolean) || null;
const panel = findLayout(layoutTree, "panel");
const panelBody = findLayout(layoutTree, "panel-body");

const state = {
  focused: { space: "s1", cwd: "/home/user/focused-other" },
  spaces: [{ id: "s1", folder: "/home/user", machine: null, active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }],
  panes: [{
    pane: "p1",
    terminal: "term-1",
    tab: "t1",
    title: "zsh",
    cwd: "/home/user/project with spaces",
    branch: null,
    status: null,
    app: null,
    program: { name: "zsh", shell: true, agent: false, icon: null, tint: false },
    focused: false,
    zoomed: false,
    movable: true,
  }],
  platform: "linux",
  props: { view: "pane", pane: "p1", terminal: "term-1" },
};

const box = {
  View: class {},
  div: node, h_flex: node, v_flex: node,
  image: node,
  svg: (icon) => { const n = node(); n.icon = icon; return n; },
  theme: () => ({ chrome: "#111", background: "#181818", border: "#333", muted: "#aaa", dim: "#888", hover: "#333", foreground: "#eee", popover: "#111", raised: "#222", selected: "#444", working: "#0af", blocked: "#f55", done: "#0c6" }),
  window: () => ({ platform: state.platform, titlebar: "none", fullscreen: false }),
  home: () => "/home/user",
  focused: () => state.focused,
  spaces: () => state.spaces,
  panes: () => state.panes,
  settings: () => ({ zoom: 1 }),
  run: (action, args) => {
    calls.push(["run", action, args]);
    if (action === "layout.select") panelBody.active = args.child;
    if (action === "layout.show") panel.hidden = false;
    if (action === "layout.hide") panel.hidden = true;
  },
  layout: () => layoutTree,
  exec: async (...args) => { calls.push(args); return { code: 0, stdout: "", stderr: "" }; },
  shared: (k) => k === "workspace.panels" ? ["files", "changes"] : preferences[k],
  setShared: (k, v) => { preferences[k] = v; },
  notify: (n) => { calls.push(["notify", n]); },
  openOverlay: (spec) => { calls.push(["overlay", spec]); return "overlay-1"; },
  closeOverlay: (id) => { calls.push(["close", id]); },
  props: () => state.props,
  localStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) },
};

const bundle = [
  "features/launcher.js",
  "features/pane.js",
  "features/tabs.js",
  "main.js",
].map((rel) => stripImportsExports(path.join(modDir, rel))).join("\n");

vm.runInNewContext(bundle + "\nthis.Tendr = Tendr;", box);

async function drain() {
  for (let i = 0; i < 5; i++) {
    await Promise.all(calls.filter((x) => x && typeof x.then === "function"));
  }
}

function findById(rootNode, id) {
  if (!rootNode || typeof rootNode !== "object") return null;
  if (rootNode.nodeId === id) return rootNode;
  for (const child of rootNode.kids || []) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}

async function main() {
  // 1. Static layout points tabs and pane header at tendr, and keeps status/files/changes native.
  assert.deepEqual(findLayout(layoutTree, "tabs").content, { mod: "tendr", props: { view: "tabs" } });
  assert.deepEqual(findLayout(layoutTree, "main").content.pane.header.content, { mod: "tendr", props: { view: "pane" } });
  assert.deepEqual(findLayout(layoutTree, "status").content, { mod: "workspace-status" });
  assert.deepEqual(panelBody.children.map((c) => c.content.mod), ["files", "changes"]);

  // 2. Pane header view: launcher button appears on hover, left of the split/zoom/close buttons, and uses the pane's own cwd
  const paneMod = new box.Tendr();
  paneMod.init({ view: "pane", pane: "p1", terminal: "term-1" });
  const unhovered = paneMod.render(cx);
  assert.equal(findById(unhovered, "ph-r-p1"), null, "split buttons only appear on hover");
  assert.equal(findById(unhovered, "tendr-launcher-p1"), null, "launcher button only appears on hover");
  unhovered.handlers.on_hover(true, cx);
  const header = paneMod.render(cx);
  const launcherIdx = header.kids.findIndex((k) => k?.nodeId === "tendr-launcher-p1");
  const splitIdx = header.kids.findIndex((k) => k?.nodeId === "ph-r-p1");
  assert.ok(launcherIdx >= 0 && splitIdx > launcherIdx, "launcher sits to the left of split/zoom/close buttons");
  let button = header.kids[launcherIdx];
  assert.equal(button.kids[0].icon, "mods/tendr/icons/vscode.svg");
  button.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "code" && x[1][0] === "/home/user/project with spaces"),
    "uses this pane's own cwd rather than focused()");

  // Right click opens launcher-menu overlay on tendr
  calls.length = 0;
  button.handlers["on_mouse_down:right"](null, cx);
  assert.equal(calls[0][0], "overlay");
  assert.equal(calls[0][1].mod, "tendr");
  assert.equal(calls[0][1].props.view, "launcher-menu");

  // Launcher menu switches preference without launching (vscode, zed, finder)
  state.props = { view: "launcher-menu", overlay: "overlay-1" };
  const menu = paneMod.render(cx);
  assert.equal(menu.kids.length, 3);
  menu.kids[1].handlers.on_click(null, cx); // Open in Zed
  await drain();
  assert.equal(preferences["tendr.launcher.last-action"], "zed");
  assert.equal(calls.some((x) => Array.isArray(x) && x[0] === "zed"), false);

  state.props = { view: "pane", pane: "p1", terminal: "term-1" };
  button = findById(paneMod.render(cx), "tendr-launcher-p1");
  assert.equal(button.kids[0].icon, "mods/tendr/icons/zed.svg");
  calls.length = 0;
  button.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "zed" && x[1][0] === "/home/user/project with spaces"));

  // Switch to Finder
  calls.length = 0;
  state.props = { view: "launcher-menu", overlay: "overlay-1b" };
  paneMod.render(cx).kids[2].handlers.on_click(null, cx);
  await drain();
  assert.equal(preferences["tendr.launcher.last-action"], "finder");
  assert.equal(calls.some((x) => Array.isArray(x) && x[0] === "xdg-open"), false);

  state.props = { view: "pane", pane: "p1", terminal: "term-1" };
  button = findById(paneMod.render(cx), "tendr-launcher-p1");
  assert.equal(button.kids[0].icon, "mods/tendr/icons/finder.svg");
  calls.length = 0;
  button.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "xdg-open"));

  // Remote workspace guards local file manager, allows Zed Remote SSH and VS Code Remote SSH
  calls.length = 0;
  state.spaces = [{ id: "s1", folder: "/home/user", machine: "gpu-server", active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }];
  button.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "notify" && x[1].title === "Remote folder"));

  calls.length = 0;
  state.props = { view: "launcher-menu", overlay: "overlay-2a" };
  paneMod.render(cx).kids[1].handlers.on_click(null, cx); // Zed remote
  state.props = { view: "pane", pane: "p1", terminal: "term-1" };
  findById(paneMod.render(cx), "tendr-launcher-p1").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "zed"
    && x[1][0] === "ssh://gpu-server/home/user/project with spaces"));

  calls.length = 0;
  state.props = { view: "launcher-menu", overlay: "overlay-2" };
  paneMod.render(cx).kids[0].handlers.on_click(null, cx);
  state.props = { view: "pane", pane: "p1", terminal: "term-1" };
  findById(paneMod.render(cx), "tendr-launcher-p1").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "code"
    && x[1][0] === "--remote" && x[1][1] === "ssh-remote+gpu-server"));

  // 3. Tabs view + Files/Changes panel toggle
  calls.length = 0;
  state.props = { view: "tabs" };
  const tabsMod = new box.Tendr();
  tabsMod.init({ view: "tabs" });
  const tabsTree = tabsMod.render(cx);
  const filesBtn = findById(tabsTree, "panel-files");
  assert.ok(filesBtn, "Files panel button renders in tabs view");
  assert.ok(findById(tabsTree, "panel-changes"), "Changes panel button renders in tabs view");
  filesBtn.handlers.on_click(null, cx);
  assert.equal(panel.hidden, false);
  assert.equal(panelBody.active, "files");
  tabsMod.render(cx);
  assert.equal(JSON.parse(stored.get("panels")).s1, "files");
  findById(tabsMod.render(cx), "panel-files").handlers.on_click(null, cx);
  assert.equal(panel.hidden, true);

  // 4. Owned SVG assets have explicit dimensions and currentColor
  for (const name of ["vscode", "zed", "finder"]) {
    const file = path.join(modDir, "icons", `${name}.svg`);
    const svg = fs.readFileSync(file, "utf8");
    assert.match(svg, /width="\d+"/);
    assert.match(svg, /height="\d+"/);
    assert.match(svg, /currentColor/);
  }
  console.log("PASS: unified tendr mod (layout routing, pane header + launcher, launcher-menu, tabs + panels, SVGs).");
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
