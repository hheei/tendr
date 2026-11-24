// Headless behavior checks for the unified tendr mod (pane header + launcher, tabs, sftp).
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
      if (name === "on_click" || name === "on_mouse_down" || name === "on_mouse_up" || name === "on_hover" || name === "on_drop" || name === "on_key_down" || name === "on_mouse_down_out") {
        return (...args) => { handlers[name + (args.length === 2 ? ":" + args[0] : "")] = args.at(-1); return proxy; };
      }
      if (name === "tooltip") return (value) => { target.tip = value; return proxy; };
      if (name === "id") return (value) => { target.nodeId = value; return proxy; };
      if (name === "when") return (condition, callback) => { if (condition) callback(proxy); return proxy; };
      if (name === "child") return (child) => { target.kids.push(child); return proxy; };
      if (name === "children") return (children) => { target.kids.push(...children); return proxy; };
      return () => proxy;
    },
  });
  return proxy;
}

function makeInputState() {
  let val = "";
  const listeners = {};
  return {
    on(event, fn) { listeners[event] = fn; },
    value() { return val; },
    set_value(v) { val = v; },
    emit(event, cx) { listeners[event]?.({}, cx); },
  };
}

const calls = [];
const preferences = {};
const stored = new Map();
const cx = {
  stop_propagation() {},
  notify() {},
  focus_handle() { return { focus() { calls.push(["focus"]); } }; },
  timer: { every() {} },
  spawn(cb) { calls.push(Promise.resolve().then(() => cb(cx))); },
};
const layoutTree = JSON.parse(fs.readFileSync(path.join(root, "tendr.json"), "utf8"));
const findLayout = (n, id) => n?.id === id ? n : (n?.children || []).map((c) => findLayout(c, id)).find(Boolean) || null;
const panel = findLayout(layoutTree, "panel");
const panelBody = findLayout(layoutTree, "panel-body");

const state = {
  focused: { space: "s1", cwd: "/home/user/focused-other" },
  spaces: [{ id: "s1", folder: "/home/user", machine: null, active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }],
  machines: [{ name: "judy", layout: "ready" }],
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
  sshConfig: "Host *\n  AddKeysToAgent yes\nHost judy\n  HostName 10.0.0.1\nHost mac-mini\n  HostName 10.0.0.2\n",
};

const box = {
  View: class {},
  div: node, h_flex: node, v_flex: node,
  image: node,
  svg: (icon) => { const n = node(); n.icon = icon; return n; },
  Scrollbar: { vertical: () => node() },
  InputState: { new: () => makeInputState() },
  Input: { new: () => node() },
  EditorState: {
    new: (opts) => {
      const st = makeInputState();
      st.set_value(opts?.value ?? "");
      return { ...st, opts, release() {} };
    },
  },
  Editor: { new: () => node() },
  theme: () => ({ chrome: "#111", background: "#181818", border: "#333", muted: "#aaa", dim: "#888", hover: "#333", foreground: "#eee", popover: "#111", raised: "#222", selected: "#444", accent: "#09f", working: "#0af", blocked: "#f55", done: "#0c6", ansi1: "#f55", ansi2: "#0c6", ansi3: "#fa0", ansi4: "#09f", ansi5: "#c6f", ansi6: "#0cc" }),
  window: () => ({ platform: state.platform, titlebar: "none", fullscreen: false }),
  home: () => "/home/user",
  focused: () => state.focused,
  spaces: () => state.spaces,
  machines: () => state.machines,
  panes: () => state.panes,
  settings: () => ({ zoom: 1, font_family: "JetBrains Mono" }),
  pickFolder: async () => "/tmp/downloads",
  readTextFile: async (p) => p.endsWith("/.ssh/config") ? state.sshConfig : "hello\n",
  writeTextFile: async (p, text, expected) => { calls.push(["writeTextFile", p, text, expected]); return null; },
  run: (action, args) => {
    calls.push(["run", action, args]);
    if (action === "layout.select") panelBody.active = args.child;
    if (action === "layout.show") panel.hidden = false;
    if (action === "layout.hide") panel.hidden = true;
  },
  layout: () => layoutTree,
  exec: async (...args) => {
    calls.push(args);
    if (args[0] === "sh" && args[1]?.[2] === "sftp") {
      return { code: 0, stdout: "d\0docs\0f\0.env\0f\0notes.txt\0", stderr: "" };
    }
    if (args[0] === "sh" && args[1]?.[2] === "sftp-env") {
      return { code: 0, stdout: "HOME\0/home/chlo\0WORK\0/data/work\0", stderr: "" };
    }
    if (args[0] === "ssh" && args[1]?.at(-1)?.includes("sftp-env")) {
      return { code: 0, stdout: "HOME\0/Users/me\0WORK\0/srv/work\0", stderr: "" };
    }
    if (args[0] === "ssh" && args[1]?.at(-1)?.includes("sftp")) {
      return { code: 0, stdout: "f\0remote.log\0", stderr: "" };
    }
    return { code: 0, stdout: "", stderr: "" };
  },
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
  "features/sftp-ops.js",
  "features/sftp-overlays.js",
  "features/sftp.js",
  "main.js",
].map((rel) => stripImportsExports(path.join(modDir, rel))).join("\n");

vm.runInNewContext(bundle + "\nthis.Tendr = Tendr; this.sftpOps = { parseSshConfigHosts, normalizePath, parentPath, pathBreadcrumbs, buildTransferCommand, extractPathVars, expandPathWithEnv, orderHosts, reorderHostKeys };", box);

async function drain() {
  for (let i = 0; i < 8; i++) {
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
  // 1. Static layout points tabs, pane header, and sftp panel at tendr; keeps status/files/changes native.
  assert.deepEqual(findLayout(layoutTree, "tabs").content, { mod: "tendr", props: { view: "tabs" } });
  assert.deepEqual(findLayout(layoutTree, "main").content.pane.header.content, { mod: "tendr", props: { view: "pane" } });
  assert.deepEqual(findLayout(layoutTree, "status").content, { mod: "workspace-status" });
  assert.deepEqual(panelBody.children.map((c) => c.id), ["files", "changes", "sftp"]);
  assert.deepEqual(findLayout(layoutTree, "sftp").content, { mod: "tendr", props: { view: "sftp" } });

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

  // 3. Tabs view + Files/Changes/Sftp panel toggle
  calls.length = 0;
  state.props = { view: "tabs" };
  const tabsMod = new box.Tendr();
  tabsMod.init({ view: "tabs" });
  const tabsTree = tabsMod.render(cx);
  assert.ok(findById(tabsTree, "panel-files"));
  assert.ok(findById(tabsTree, "panel-changes"));
  const sftpBtn = findById(tabsTree, "panel-sftp");
  assert.ok(sftpBtn, "Sftp panel button renders beside Files and Changes");
  sftpBtn.handlers.on_click(null, cx);
  assert.equal(panel.hidden, false);
  assert.equal(panelBody.active, "sftp");
  tabsMod.render(cx);
  assert.equal(JSON.parse(stored.get("panels")).s1, "sftp");
  findById(tabsMod.render(cx), "panel-sftp").handlers.on_click(null, cx);
  assert.equal(panel.hidden, true);

  // 4. SFTP pure helpers (SSH config parsing, env var expansion, breadcrumbs, path normalization, SCP command builder)
  assert.deepEqual(Array.from(box.sftpOps.parseSshConfigHosts(state.sshConfig)), ["judy", "mac-mini"]);
  assert.deepEqual(Array.from(box.sftpOps.extractPathVars("$HOME/${WORK}/sub")), ["HOME", "WORK"]);
  assert.equal(box.sftpOps.expandPathWithEnv("$WORK/../logs", { HOME: "/home/chlo", WORK: "/data/work" }), "/data/logs");
  assert.equal(box.sftpOps.normalizePath("~/docs/../src/", "/home/chlo"), "/home/chlo/src");
  assert.deepEqual(
    JSON.parse(JSON.stringify(box.sftpOps.pathBreadcrumbs("/home/chlo"))),
    [{ label: "/", path: "/" }, { label: "home", path: "/home" }, { label: "chlo", path: "/home/chlo" }]
  );
  assert.equal(box.sftpOps.parentPath("/home/chlo/src"), "/home/chlo");
  assert.equal(box.sftpOps.buildTransferCommand(null, "/a/f", null, "/b").cmd, "cp");
  assert.deepEqual(
    Array.from(box.sftpOps.buildTransferCommand(null, "/a/f", "judy", "/dst").args.slice(-2)),
    ["/a/f", "judy:/dst/"]
  );
  assert.deepEqual(
    Array.from(box.sftpOps.buildTransferCommand("judy", "/src/f", null, "/dst").args.slice(-2)),
    ["judy:/src/f", "/dst/"]
  );
  const cross = box.sftpOps.buildTransferCommand("judy", "/src/f", "mac-mini", "/dst");
  assert.equal(cross.cmd, "scp");
  assert.equal(cross.args[0], "-3", "remote-to-remote uses scp -3");

  // 5. SFTP UI: single-host without bottom placeholder, split icon, Refresh tooltip, path hover Home+Up, var expansion, folder cd, row hover actions, preview dialog, scrollable host menu, drag/drop
  calls.length = 0;
  state.spaces = [{ id: "s1", folder: "/home/chlo", machine: "judy", active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }];
  state.props = { view: "sftp" };
  const sftpMod = new box.Tendr();
  sftpMod.init({ view: "sftp" }, cx);
  await drain();
  const sftpTree1 = sftpMod.render(cx);
  assert.ok(findById(sftpTree1, "sftp-pane-a"), "Host A pane renders");
  assert.equal(findById(sftpTree1, "sftp-pane-b"), null, "Host B starts hidden");
  assert.equal(findById(sftpTree1, "sftp-expand-b"), null, "no bottom placeholder in single-host mode");
  assert.equal(findById(sftpTree1, "sftp-refresh").tip, "Refresh", "Refresh button has tooltip");
  assert.equal(findById(sftpTree1, "sftp-toggle-b").kids[0].icon, "mods/tendr/icons/split-hosts.svg", "top toggle uses icon");

  // Path bar: Home + Parent buttons appear on hover inside path box (Home to the left of Up)
  assert.equal(findById(sftpTree1, "sftp-home-a"), null, "home button hidden until path hover");
  assert.equal(findById(sftpTree1, "sftp-up-a"), null, "parent button hidden until path hover");
  findById(sftpTree1, "sftp-path-a").handlers.on_hover(true, cx);
  const pathHoverBar = findById(sftpMod.render(cx), "sftp-path-a");
  const homeIdx = pathHoverBar.kids.findIndex((k) => k?.nodeId === "sftp-home-a");
  const upIdx = pathHoverBar.kids.findIndex((k) => k?.nodeId === "sftp-up-a");
  assert.ok(homeIdx >= 0 && upIdx > homeIdx, "Home button sits to the left of Parent button");

  // Click path to edit, submit path with $VAR resolves on host, releases focus, and navigates
  calls.length = 0;
  findById(sftpMod.render(cx), "sftp-path-a").handlers.on_click(null, cx);
  const editingTree = sftpMod.render(cx);
  assert.ok(findById(editingTree, "sftp-path-input-a"), "clicking path opens text input");
  sftpMod.panes.a.pathInput.set_value("$WORK/logs");
  sftpMod.panes.a.pathInput.emit("submit", cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/data/work/logs", "$WORK expanded on remote host");
  assert.equal(sftpMod.panes.a.editingPath, false, "submit closes input");
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "focus"), "submit releases focus to panel");

  // Breadcrumb: root "/" is NOT clickable; clicking "/data" jumps and populates Back history
  const rootCrumb = findById(sftpMod.render(cx), "sftp-crumb-a-0");
  assert.equal(rootCrumb.handlers.on_click, undefined, 'root "/" crumb is not clickable');
  const dataCrumb = findById(sftpMod.render(cx), "sftp-crumb-a-1");
  assert.ok(dataCrumb, "breadcrumb segment renders for /data");
  dataCrumb.handlers.on_click(null, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/data", "clicking breadcrumb jumps to that path");

  // Back button appears on path hover and returns to previous path (/data/work/logs)
  findById(sftpMod.render(cx), "sftp-path-a").handlers.on_hover(true, cx);
  const backBtn = findById(sftpMod.render(cx), "sftp-back-a");
  assert.ok(backBtn, "Back button appears on path hover when history is non-empty");
  backBtn.handlers.on_click(null, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/data/work/logs", "Back returns to previous directory");

  // Deep path shows "…" breadcrumb; clicking "…" expands all segments inline on the bar (scrollable)
  findById(sftpMod.render(cx), "sftp-path-a").handlers.on_click(null, cx);
  sftpMod.panes.a.pathInput.set_value("/a/b/c/d/e");
  sftpMod.panes.a.pathInput.emit("submit", cx);
  await drain();
  calls.length = 0;
  const moreCrumb = findById(sftpMod.render(cx), "sftp-crumb-more-a");
  assert.ok(moreCrumb, 'deep path shows "…" breadcrumb');
  moreCrumb.handlers.on_click(null, cx);
  assert.equal(calls.some((x) => x[0] === "overlay"), false, "… expands inline without opening a popup");
  assert.equal(sftpMod.panes.a.crumbsExpanded, true);
  const expandedBar = sftpMod.render(cx);
  assert.equal(findById(expandedBar, "sftp-crumb-more-a"), null, "… replaced by all segments");
  findById(expandedBar, "sftp-crumb-a-2").handlers.on_click(null, cx); // /a/b
  await drain();
  assert.equal(sftpMod.panes.a.root, "/a/b", "clicking expanded inline segment navigates directly");

  // Clicking Home button navigates back to host's $HOME
  findById(sftpMod.render(cx), "sftp-path-a").handlers.on_hover(true, cx);
  findById(sftpMod.render(cx), "sftp-home-a").handlers.on_click(null, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/home/chlo", "Home shortcut jumps to host home");

  // macOS-style multi-select on full row: plain click, Cmd+click toggle, Shift+click range from anchor
  findById(sftpMod.render(cx), "sftp-a-docs").handlers["on_mouse_down:left"]({ click_count: 1 }, cx);
  assert.deepEqual([...sftpMod.selection.names], ["docs"]);
  findById(sftpMod.render(cx), "sftp-a-notes.txt").handlers["on_mouse_down:left"]({ click_count: 1, modifiers: { shift: true } }, cx);
  assert.deepEqual([...sftpMod.selection.names], ["docs", ".env", "notes.txt"], "Shift+click selects contiguous range from anchor");
  findById(sftpMod.render(cx), "sftp-a-.env").handlers["on_mouse_down:left"]({ click_count: 1, modifiers: { platform: true } }, cx);
  assert.deepEqual([...sftpMod.selection.names], ["docs", "notes.txt"], "Cmd+click toggles individual item out");
  assert.equal(sftpMod.panes.a.root, "/home/chlo", "single/modifier clicks do not enter folder");

  // Double click anywhere on row enters folder
  findById(sftpMod.render(cx), "sftp-a-docs").handlers["on_mouse_down:left"]({ click_count: 2 }, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/home/chlo/docs", "double clicking row enters folder");

  // Right-click on trailing space opens dir menu (Show/Hide dotfiles); right-click on item core opens item menu regardless of focus
  calls.length = 0;
  assert.ok(findById(sftpMod.render(cx), "sftp-a-.env"), "dotfiles shown initially");
  findById(sftpMod.render(cx), "sftp-space-a-notes.txt").handlers["on_mouse_down:right"](null, cx);
  const dirOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "sftp-dir-menu");
  assert.ok(dirOverlay, "right-clicking space after name opens sftp-dir-menu");
  state.props = { view: "sftp-dir-menu", slot: "a", showHidden: true, overlay: "overlay-dir" };
  findById(sftpMod.render(cx), "sftp-toggle-dotfiles").handlers.on_click(null, cx);
  state.props = { view: "sftp" };
  assert.equal(findById(sftpMod.render(cx), "sftp-a-.env"), null, "Hide dotfiles filters dot entries");
  assert.equal(preferences["tendr.sftp.show-hidden"].a, false, "Hide dotfiles persisted in shared()");

  // Right-click directly on unfocused item core -> opens sftp-item-menu (Open, Rename, Download, Archive)
  calls.length = 0;
  findById(sftpMod.render(cx), "sftp-item-a-notes.txt").handlers["on_mouse_down:right"](null, cx);
  const itemOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "sftp-item-menu");
  assert.ok(itemOverlay, "right-clicking item core opens sftp-item-menu without needing focus first");
  state.props = { view: "sftp-item-menu", slot: "a", name: "notes.txt", dir: false, overlay: "overlay-item" };
  const itemMenu = sftpMod.render(cx);
  assert.ok(findById(itemMenu, "sftp-item-open"));
  assert.ok(findById(itemMenu, "sftp-item-rename"));
  assert.ok(findById(itemMenu, "sftp-item-download"));
  assert.ok(findById(itemMenu, "sftp-item-archive"));
  findById(itemMenu, "sftp-item-archive").handlers.on_click(null, cx);
  state.props = { view: "sftp" };
  calls.length = 0;
  sftpMod.render(cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "sh" && x[1]?.[2] === "sftp-archive" && x[1][3] === "/home/chlo/docs/notes.txt"),
    "Archive moves item into ~/.Trash");

  // Hovering a file shows eye (preview dialog) + download; hovering a folder shows download only (no upload)
  const fileRow = findById(sftpMod.render(cx), "sftp-a-notes.txt");
  assert.equal(findById(fileRow, "sftp-preview-a-notes.txt"), null, "eye hidden until hover");
  fileRow.handlers.on_hover(true, cx);
  const hoveredTree = sftpMod.render(cx);
  const eyeBtn = findById(hoveredTree, "sftp-preview-a-notes.txt");
  assert.ok(eyeBtn, "eye button appears on file hover");
  assert.ok(findById(hoveredTree, "sftp-dl-a-notes.txt"), "download button appears on file hover");
  calls.length = 0;
  eyeBtn.handlers.on_click(null, cx);
  const previewOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "sftp-preview");
  assert.ok(previewOverlay && previewOverlay[1].kind === "dialog", "eye opens preview dialog");

  findById(hoveredTree, "sftp-a-docs").handlers.on_hover(true, cx);
  const hoveredFolderTree = sftpMod.render(cx);
  assert.equal(findById(hoveredFolderTree, "sftp-ul-a-docs"), null, "no upload button on folder hover");
  assert.ok(findById(hoveredFolderTree, "sftp-dl-a-docs"), "download button appears on folder hover");

  // Host A badge toggles follow mode (does NOT open host picker); follow tracks terminal `cd`
  assert.equal(sftpMod.panes.a.follow, true, "Host A follows terminal cwd by default");
  calls.length = 0;
  findById(sftpMod.render(cx), "sftp-host-a").handlers.on_click(null, cx);
  assert.equal(sftpMod.panes.a.follow, false, "clicking Host A badge disables follow");
  assert.equal(calls.some((x) => x[0] === "overlay"), false, "Host A does not open host picker");
  state.focused = { space: "s1", cwd: "/tmp/after-cd" };
  sftpMod.render(cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/home/chlo/docs", "unfollowed Host A ignores terminal cd");
  findById(sftpMod.render(cx), "sftp-host-a").handlers.on_click(null, cx);
  await drain();
  assert.equal(sftpMod.panes.a.follow, true, "clicking Host A badge again re-enables follow");
  assert.equal(sftpMod.panes.a.root, "/tmp/after-cd", "re-enabling follow snaps to focused terminal cwd");

  // Expand Host B (defaults to local), open Host B picker, and switch Host B without notify-in-render
  findById(sftpMod.render(cx), "sftp-toggle-b").handlers.on_click(null, cx);
  await drain();
  const dualTree = sftpMod.render(cx);
  assert.ok(findById(dualTree, "sftp-pane-b"), "Host B expands into second pane");
  assert.equal(sftpMod.panes.b.host, null, "Host B defaults to local");
  calls.length = 0;
  findById(dualTree, "sftp-host-b").handlers.on_click(null, cx);
  const hostOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "sftp-host-menu");
  assert.ok(hostOverlay, "Host B badge opens sftp-host-menu");
  assert.deepEqual(Array.from(hostOverlay[1].props.hosts), [null, "judy", "mac-mini"]);
  assert.ok(hostOverlay[1].props.height > 60, "host menu passes explicit height");
  // Host menu: drag-to-reorder, hover hide button, right-click Show/Hide hidden
  assert.deepEqual(
    Array.from(box.sftpOps.orderHosts([null, "judy", "mac-mini"], ["mac-mini", "__local__"], ["judy"], false)),
    ["mac-mini", null]
  );
  assert.deepEqual(
    Array.from(box.sftpOps.reorderHostKeys(["__local__", "judy", "mac-mini"], "mac-mini", "judy")),
    ["__local__", "mac-mini", "judy"]
  );
  state.props = { view: "sftp-host-menu", slot: "b", current: null, hosts: [null, "judy", "mac-mini"], height: 108, overlay: "overlay-h" };
  const hostMenuMod = new box.Tendr();
  hostMenuMod.init({ view: "sftp-host-menu" });
  const hmTree1 = hostMenuMod.render(cx);
  assert.ok(findById(hmTree1, "sftp-host-scroll"), "host menu uses scrollable container");

  // Drag mac-mini (index 2) onto judy (index 1) -> reorders saved prefs without closing
  findById(hmTree1, "sftp-pick-host-2").handlers["on_mouse_down:left"](null, cx);
  findById(hmTree1, "sftp-pick-host-1").handlers["on_mouse_up:left"](null, cx);
  assert.deepEqual(Array.from(preferences["tendr.sftp.host-prefs"].order), ["__local__", "mac-mini", "judy"]);

  // Hover judy -> hide button appears; clicking hides judy
  const hmTree2 = hostMenuMod.render(cx);
  findById(hmTree2, "sftp-pick-host-2").handlers.on_hover(true, cx);
  const hideBtn = findById(hostMenuMod.render(cx), "sftp-hide-host-judy");
  assert.ok(hideBtn, "hovering host shows hide button");
  hideBtn.handlers.on_click(null, cx);
  assert.deepEqual(Array.from(preferences["tendr.sftp.host-prefs"].hidden), ["judy"]);
  assert.equal(findById(hostMenuMod.render(cx), "sftp-pick-host-2"), null, "hidden host disappears from list");

  // Right-click host -> opens sftp-host-context-menu with Show hidden -> brings judy back
  calls.length = 0;
  findById(hostMenuMod.render(cx), "sftp-pick-host-1").handlers["on_mouse_down:right"](null, cx);
  assert.ok(calls.some((x) => x[0] === "overlay" && x[1].props?.view === "sftp-host-context-menu"), "right-click opens host context menu");
  state.props = { view: "sftp-host-context-menu", overlay: "overlay-hc" };
  findById(hostMenuMod.render(cx), "sftp-toggle-hidden-hosts").handlers.on_click(null, cx);
  assert.equal(preferences["tendr.sftp.host-prefs"].showHidden, true, "Show hidden toggled on");
  state.props = { view: "sftp-host-menu", slot: "b", current: null, hosts: [null, "judy", "mac-mini"], height: 108, overlay: "overlay-h" };
  assert.ok(findById(hostMenuMod.render(cx), "sftp-pick-host-2"), "hidden host visible again when Show hidden is on");

  let inRender = true;
  const strictCx = {
    ...cx,
    notify() {
      if (inRender) throw new Error("cx.notify() called during render");
    },
    spawn(cb) { calls.push(Promise.resolve().then(() => cb(cx))); },
  };
  state.props = { view: "sftp" };
  preferences["tendr.sftp.host-pick"] = { slot: "b", host: "mac-mini", seq: Date.now() };
  sftpMod.render(strictCx);
  inRender = false;
  await drain();
  assert.equal(sftpMod.panes.b.host, "mac-mini", "Host B switched cleanly without notify-in-render");
  assert.equal(sftpMod.panes.b.root, "/Users/me", "switched Host B resolved remote HOME");
  assert.equal(sftpMod.panes.b.loading, false, "loading finished cleanly");

  // Rename is triggered via right-click item menu -> Rename
  calls.length = 0;
  state.props = { view: "sftp-item-menu", slot: "a", name: "notes.txt", dir: false, overlay: "overlay-ren" };
  findById(sftpMod.render(cx), "sftp-item-rename").handlers.on_click(null, cx);
  state.props = { view: "sftp" };
  assert.ok(findById(sftpMod.render(cx), "sftp-rename-input-a-notes.txt"), "right-click Rename opens inline rename input");
  sftpMod.renameInput.set_value("renamed.txt");
  sftpMod.renameInput.emit("submit", cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "sh" && x[1]?.[2] === "sftp-mv" && x[1][4] === "/tmp/after-cd/renamed.txt"),
    "submitting rename runs mv without overwrite");

  // Quick click does NOT immediately enter drag state (uses pendingDrag delay); dragging into Host B promotes and runs scp -3
  calls.length = 0;
  const dualTree2 = sftpMod.render(cx);
  findById(dualTree2, "sftp-a-notes.txt").handlers["on_mouse_down:left"]({ click_count: 1 }, cx);
  assert.equal(sftpMod.drag, null, "mouse down starts pendingDrag, not immediate visual drag");
  assert.ok(sftpMod.pendingDrag, "pendingDrag recorded");
  findById(dualTree2, "sftp-drop-b").handlers["on_mouse_up:left"](null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "scp" && x[1].includes("-3") && x[1].includes("ControlMaster=auto") && x[1].includes("judy:/tmp/after-cd/notes.txt")),
    "dragging from Host A (judy) to Host B (mac-mini) runs multiplexed scp -3");

  // OS file drop onto Host A uploads via scp
  calls.length = 0;
  findById(sftpMod.render(cx), "sftp-drop-a").handlers.on_drop({ paths: ["/tmp/local-file.txt"] }, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "scp" && x[1].includes("/tmp/local-file.txt") && x[1].includes("judy:/tmp/after-cd/")),
    "dropping OS file onto Host A uploads via scp");

  // Reloading SFTP with a stale persisted item-action in shared() must NOT replay it
  calls.length = 0;
  preferences["tendr.sftp.item-action"] = { slot: "a", name: "old-archived-file", dir: false, action: "archive", seq: Date.now() };
  const reloadedSftp = new box.Tendr();
  reloadedSftp.init({ view: "sftp" }, cx);
  reloadedSftp.render(cx);
  await drain();
  assert.equal(calls.some((x) => Array.isArray(x) && x[0] === "sh" && x[1]?.[2] === "sftp-archive"), false,
    "reloading SFTP must not replay stale persisted archive action");

  // Preview editor: editable by default, Cmd+S saves to local/remote, Zed & VS Code buttons open externally
  calls.length = 0;
  state.props = { view: "sftp-preview", host: null, path: "/home/user/notes.txt", name: "notes.txt", overlay: "ov-prev" };
  const localPreview = new box.Tendr();
  localPreview.init(state.props, cx);
  await drain();
  assert.equal(localPreview.previewCode.opts.readonly, false, "normal file opens editable");
  assert.equal(findById(localPreview.render(cx), "sftp-preview-save"), null, "save button hidden when clean");
  localPreview.previewCode.set_value("hello updated\n");
  localPreview.previewCode.emit("change", cx);
  assert.equal(localPreview.previewDirty, true, "editing marks preview dirty");
  const dirtyTree = localPreview.render(cx);
  assert.ok(findById(dirtyTree, "sftp-preview-save"), "save button visible when dirty");
  dirtyTree.handlers.on_key_down({ key: "s", modifiers: { platform: true } }, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "writeTextFile" && x[1] === "/home/user/notes.txt" && x[2] === "hello updated\n" && x[3] === "hello\n"),
    "Cmd+S writes local file with optimistic expected text");
  assert.equal(localPreview.previewDirty, false, "saving clears dirty state");

  // Remote preview: Cmd+S writes temp file + scp to remote + cleans temp file; Zed/VS Code open SSH target
  calls.length = 0;
  state.props = { view: "sftp-preview", host: "judy", path: "/srv/app.js", name: "app.js", overlay: "ov-prev-r" };
  const remotePreview = new box.Tendr();
  remotePreview.init(state.props, cx);
  await drain();
  remotePreview.previewCode.set_value("console.log(1);\n");
  remotePreview.previewCode.emit("change", cx);
  const remoteTree = remotePreview.render(cx);
  remoteTree.handlers.on_key_down({ key: "s", modifiers: { control: true } }, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "scp" && x[1].includes("judy:/srv/app.js")),
    "remote save uploads temp file via multiplexed scp");
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "rm" && x[1][0] === "-f"),
    "remote save removes local temp file");
  findById(remoteTree, "sftp-preview-open-zed").handlers.on_click(null, cx);
  findById(remoteTree, "sftp-preview-open-vscode").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "zed" && x[1][0] === "ssh://judy/srv/app.js"),
    "Zed button opens remote file via ssh://");
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "code" && x[1][1] === "ssh-remote+judy" && x[1][2] === "/srv/app.js"),
    "VS Code button opens remote file via ssh-remote+");

  // 6. Owned SVG assets have explicit dimensions and currentColor
  for (const name of ["vscode", "zed", "finder", "sftp", "eye", "eye-off", "download", "refresh", "split-hosts", "home", "pencil", "trash"]) {
    const file = path.join(modDir, "icons", `${name}.svg`);
    const svg = fs.readFileSync(file, "utf8");
    assert.match(svg, /width="\d+"/);
    assert.match(svg, /height="\d+"/);
    assert.match(svg, /currentColor/);
  }
  console.log("PASS: unified tendr mod (layout routing, pane header + launcher, tabs + Sftp panel, SFTP ops/UI/drag-drop, SVGs).");
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
