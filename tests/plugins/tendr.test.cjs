const strict = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const assert = { ...strict, deepEqual: (actual, expected, message) => strict.deepEqual(structuredClone(actual), expected, message) };

const root = path.join(__dirname, "../..");
const modDir = path.join(root, "plugins");

function stripImportsExports(file) {
  return fs.readFileSync(file, "utf8")
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];\s*$/gm, "")
    .replace(/^export\s*\{[^}]*\}(?:\s*from\s+["'][^"']+["'])?;\s*$/gm, "")
    .replace(/^export default /gm, "")
    .replace(/^export /gm, "");
}

function node(kind = "div") {
  const handlers = {};
  const state = { kind, kids: [], handlers, methods: [], icon: null, nodeId: null, tip: undefined };
  let proxy;
  proxy = new Proxy(state, {
    get(target, name) {
      if (name in target) return target[name];
      if (name === "on_click" || name === "on_mouse_down" || name === "on_mouse_up" || name === "on_hover" || name === "on_drop" || name === "on_key_down" || name === "on_mouse_down_out" || name === "on_size_change" || name === "on_window_mouse_move" || name === "on_mouse_move" || name === "on_scroll_wheel") {
        return (...args) => { handlers[name + (args.length === 2 ? ":" + args[0] : "")] = args.at(-1); return proxy; };
      }
      if (name === "size") return (value) => { target.side = value; return proxy; };
      if (name === "tooltip") return (value) => { target.tip = value; return proxy; };
      if (name === "bg") return (value) => { target.bgColor = value; target.methods.push("bg"); return proxy; };
      if (name === "id") return (value) => { target.nodeId = value; return proxy; };
      if (name === "when") return (condition, callback) => (condition ? callback(proxy) : proxy);
      if (name === "child" || name === "content") return (child) => { target.kids.push(child); return proxy; };
      if (name === "children") return (children) => { target.kids.push(...children); return proxy; };
      return () => { target.methods.push(String(name)); return proxy; };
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
    focus() { calls.push(["input-focus"]); },
    emit(event, cx) { listeners[event]?.({}, cx); },
  };
}

const calls = [];
const preferences = {};
const stored = new Map();
let inRender = false;
const cx = {
  stop_propagation() {},
  notify() {
    if (inRender) throw new Error("cx.notify() is not allowed during the 'render' phase");
  },
  write_to_clipboard(text) { calls.push(["clipboard", text]); },
  focus_handle() { return { focus() { calls.push(["focus"]); } }; },
  timer: { every() {} },
  sleep: () => new Promise((resolve) => setImmediate(resolve)),
  spawn(cb) {
    let done = false;
    const running = cb(cx);
    calls.push(running);
    Promise.resolve(running).finally(() => { done = true; });
    return { is_done: () => done };
  },
};
function safeRender(view) {
  inRender = true;
  try { return view.render(cx); }
  finally { inRender = false; }
}
const layoutTree = JSON.parse(fs.readFileSync(path.join(root, "defaults/layouts/tendr.json"), "utf8"));
const findLayout = (n, id) => n?.id === id ? n : (n?.children || []).map((c) => findLayout(c, id)).find(Boolean) || null;
const panel = findLayout(layoutTree, "panel");
const mainSurface = findLayout(layoutTree, "main-surface");

const state = {
  focused: { space: "s1", cwd: "/home/user/focused-other" },
  spaces: [{ id: "s1", name: "x", folder: "/home/user", machine: null, active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }],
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

const editors = [];
const box = {
  View: class {},
  newViewCx: cx,
  div: () => node("div"), h_flex: () => node("h_flex"), v_flex: () => node("v_flex"),
  image: (src) => { const n = node("image"); n.src = src; return n; },
  svg: (icon) => { const n = node(); n.icon = icon; return n; },
  Scrollbar: { vertical: () => node() },
  v_virtual_list: (id, count, _height, _keyFn, renderFn) => {
    const n = node("v_virtual_list");
    n.nodeId = id;
    if (typeof renderFn === "function" && count > 0) n.kids.push(...renderFn({ start: 0, end: count }));
    return n;
  },
  Popup: {
    new: (id, trigger) => {
      const n = node("Popup");
      n.nodeId = id;
      n.kids.push(trigger);
      return n;
    },
  },
  InputState: { new: () => makeInputState() },
  Input: { new: () => node() },
  TextareaState: {
    new: (opts) => {
      const st = makeInputState();
      st.set_value(opts?.value ?? "");
      return { ...st, set_auto_grow() {}, set_soft_wrap() {}, release() {} };
    },
  },
  Textarea: { new: () => node() },
  TextView: {
    markdown: (id, md) => { const n = node(); n.nodeId = id; n.markdown = md; return n; },
    html: (id, html) => { const n = node(); n.nodeId = id; n.html = html; return n; },
  },
  WebSocket: { connect: async () => { throw new Error("mock offline"); } },
  fetch: async () => { throw new Error("mock offline"); },
  EditorState: {
    new: (opts) => {
      const st = makeInputState();
      st.set_value(opts?.value ?? "");
      const editor = { ...st, opts, released: false, release() { editor.released = true; } };
      editors.push(editor);
      return editor;
    },
  },
  Editor: { new: () => node() },
  theme: () => ({ chrome: "#111111", background: "#181818", border: "#ffffff18", input: "#ffffff24", surface: "#1c1c1c", muted: "#aaaaaa", dim: "#888888", hover: "#333333", foreground: "#eeeeee", popover: "#111111", raised: "#222222", selected: "#444444", accent: "#0099ff", working: "#00aaff", blocked: "#ff5555", done: "#00cc66", ansi1: "#ff5555", ansi2: "#00cc66", ansi3: "#ffaa00", ansi4: "#0099ff", ansi5: "#cc66ff", ansi6: "#00cccc" }),
  hc: async (args) => {
    calls.push(["hc", args]);
    if (args?.[0] === "server") return { code: 0, stdout: JSON.stringify({ uptime_ms: 7_300_000, live: 3, keeps_running_after_logout: null }), stderr: "" };
    if (args?.[0] === "machine" && args?.[1] === "ls") {
      return { code: 0, stdout: JSON.stringify({ machines: [{ name: "judy", target: "chlo@judy.lan" }] }), stderr: "" };
    }
    return { code: 0, stdout: "{}", stderr: "" };
  },
  window: Object.assign(() => ({ platform: state.platform, titlebar: "none", fullscreen: false }), { viewport_size: () => ({ width: 1100, height: 750 }) }),
  home: () => "/home/user",
  appHome: () => "/home/user/.config/herdr-app",
  focused: () => state.focused,
  spaces: () => state.spaces,
  machines: () => state.machines,
  panes: () => state.panes,
  agents: () => [],
  checking: () => state.checking ?? true,
  nextCommand: () => new Promise(() => {}),
  setAgentOrder: () => {},
  keys: () => [{ section: "global", action: "app.palette", keys: "secondary-shift-p" }],
  layouts: () => ["main", "tendr"],
  fonts: () => ["Geist"],
  telemetry: () => null,
  unavailableLayoutOptions: () => ({}),
  ScrollHandle: { new: () => ({ release() {}, scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }), viewport_size: () => ({ width: 400, height: 600 }) }) },
  VirtualListScrollHandle: { new: () => ({ release() {}, scroll_to_item() {}, scroll_to_bottom() {}, offset: () => ({ x: 0, y: 0 }), content_size: () => ({ width: 400, height: 600 }), viewport_size: () => ({ width: 400, height: 600 }) }) },
  updates: () => ({ app: {}, core: {}, mode: "auto" }),
  themes: () => [
    { name: "abyssal-trench", light: false, colors: { background: "#06101a", foreground: "#dce6ee", terminal_foreground: "#b8cdd9", accent: "#4a90c9", ansi1: "#e26a6a", ansi2: "#52c79a", ansi3: "#d4b25e", ansi5: "#9179c9" } },
    { name: "alpine-milk", light: true, colors: { background: "#f7f8fa", foreground: "#1b1e23", terminal_foreground: "#2c313a", accent: "#3b82f6", ansi1: "#dc2626", ansi2: "#16a34a", ansi3: "#d97706", ansi5: "#9333ea" } },
    { name: "tendr-abyss", light: false, colors: { background: "#0b141d", foreground: "#dce6ee", terminal_foreground: "#d0dde6", accent: "#5c9ee6", ansi1: "#e46e72", ansi2: "#54c99b", ansi3: "#d9b763", ansi5: "#9b82d4" } },
  ],
  settings: () => ({ zoom: state.zoom ?? 1, font_family: "JetBrains Mono", theme_dark: "abyssal-trench", theme_light: "alpine-milk" }),
  pickFolder: async () => "/tmp/downloads",
  readTextFile: async (p) => {
    if (p === `${box.appHome()}/mods/skillshare/mod.json`) return state.skillshareManifest;
    if (p.endsWith("/.ssh/config")) return state.sshConfig;
    if (p.endsWith("/settings.json")) return state.settingsJson ?? "{}";
    if (p.endsWith("/tendr-chat.json")) return state.chatConfigJson ?? null;
    if (p.endsWith("/keys.json")) return state.keysJson ?? null;
    return "hello\n";
  },
  writeTextFile: async (p, text, expected) => {
    calls.push(["writeTextFile", p, text, expected]);
    if (p.endsWith("/settings.json")) state.settingsJson = text;
    if (p.endsWith("/tendr-chat.json")) state.chatConfigJson = text;
    if (p.endsWith("/keys.json")) state.keysJson = text;
    return null;
  },
  run: (action, args) => {
    calls.push(["run", action, args]);
    if (action === "layout.toggle") {
      const target = findLayout(layoutTree, args.id);
      target.hidden = !target.hidden;
    }
    if (action === "layout.select") {
      mainSurface.active = args.child;
    }
    if (action === "layout.show" || action === "layout.hide") {
      findLayout(layoutTree, args.id).hidden = action === "layout.hide";
    }
  },
  layout: () => layoutTree,
  layoutOptions: () => {
    try {
      return JSON.parse(state.settingsJson || "{}")?.layouts?.tendr ?? {};
    } catch {
      return {};
    }
  },
  exec: async (...args) => {
    calls.push(args);
    if (args[0] === "sh" && args[1][1]?.includes("command -v skillshare")) {
      state.skillshareProbes.push(args[2].on);
      return { code: state.skillshareHosts.includes(args[2].on) ? 0 : 1 };
    }
    if (args[0] === "sh" && args[1]?.[2] === "files") {
      return { code: 0, stdout: "d\x00src\x00f\x00README.md\x00", stderr: "" };
    }
    if (args[0] === "git" && state.git) {
      const answer = Object.keys(state.git).find((word) => args[1].some((arg) => arg.includes(word) && !arg.includes("=")));
      return { code: 0, stdout: state.git[answer] ?? "", stderr: "" };
    }
    if (args[0] === "git" && args[1]?.[0] === "rev-parse") {
      return { code: 1, stdout: "", stderr: "" };
    }
    if (args[0] === "sh" && args[1]?.[2] === "sftp") {
      return { code: 0, stdout: "d\x00docs\x00f\x00.env\x00f\x00notes.txt\x00S\x0024\n4300\n", stderr: "" };
    }
    if (args[0] === "sh" && args[1]?.[2] === "sftp-env") {
      return { code: 0, stdout: "HOME\x00/home/chlo\x00WORK\x00/data/work\x00", stderr: "" };
    }
    if (args[0] === "ssh" && args[1]?.at(-1)?.includes("sftp-env")) {
      return { code: 0, stdout: "HOME\x00/Users/me\x00WORK\x00/srv/work\x00", stderr: "@exit 0\n" };
    }
    if (args[0] === "ssh" && args[1]?.at(-1)?.includes("sftp")) {
      return { code: 0, stdout: "f\x00remote.log\x00S\x0015360\n", stderr: "@exit 0\n" };
    }
    if (args[1]?.[2] === "read-head") return { code: 0, stdout: state.text ?? "hello\n", stderr: "" };
    if (args[0] === "od") return { code: 0, stdout: state.head, stderr: "" };
    if (args[0] === "ssh" || args[1]?.[2] === "sftp-save" || ["bring", "to-file"].includes(args[1]?.[2])) return { code: 0, stdout: "", stderr: "@exit 0\n" };
    return { code: 0, stdout: "", stderr: "" };
  },
  shared: (k) => preferences[k],
  setShared: (k, v) => { preferences[k] = v; },
  notify: (n) => { calls.push(["notify", n]); },
  openOverlay: (spec) => { calls.push(["overlay", spec]); return "overlay-1"; },
  closeOverlay: (id) => { calls.push(["close", id]); },
  watchFolder: () => {
    let resolveWatch;
    const p = new Promise((resolve) => { resolveWatch = resolve; });
    p.cancel = () => resolveWatch([]);
    return p;
  },
  props: () => state.props,
  localStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) },
  initSkillshare: () => {},
  renderSkillshare: () => node("skillshare"),
  closeSkillshare: () => {},
  initSkillshareDialog: () => {},
  renderSkillshareDialog: () => node("skillshare-dialog"),
  closeSkillshareDialog: () => {},
};

const bundle = [
  "lib/keys.js",
  "lib/lazy.js",
  "lib/snapshot.js",
  "lib/surfaces.js",
  "lib/toggle.js",
  "lib/ui.js",
  "lib/prefs.js",
  "lib/popup.js",
  "lib/hosts.js",
  "lib/ovito.js",
  "lib/launcher.js",
  "preview/error.js",
  "preview/scratch.js",
  "preview/media.js",
  "preview/elements.js",
  "preview/structure-kind.js",
  "preview/structure-model.js",
  "preview/structure.js",
  "preview/text.js",
  "preview/index.js",
  "preview/dialog.js",
  "lib/folder.js",
  "lib/opened.js",
  "files.js",
  "changes.js",
  "viewer.js",
  "pane.js",
  "sftp/ops.js",
  "sftp/transfer.js",
  "sftp/icons.js",
  "sftp/overlays.js",
  "sftp/pointer.js",
  "sftp/host-picker.js",
  "sftp/pane-view.js",
  "sftp/index.js",
  "chat/config.js",
  "chat/backend.js",
  "chat/model.js",
  "chat/overlays.js",
  "chat/cards.js",
  "chat/minimap.js",
  "chat/session.js",
  "chat/actions.js",
  "chat/index.js",
  "settings/pages.js",
  "settings/window.js",
  "lib/host-icons.js",
  "host-icon.js",
  "spaces.js",
  "sidebar.js",
  "tabs.js",
  "main.js",
].map((rel) => stripImportsExports(path.join(modDir, rel))).join("\n");

const parsers = `const { conversionMatrix3, parsers } = (() => {
${fs.readFileSync(path.join(modDir, "vendor/3dmol-parsers.js"), "utf8").replace(/^export \{[\s\S]*?\};?\s*$/m, "return { conversionMatrix3, parsers };")}
})();\n`;

const herdrSettings = `const HerdrSettings = (() => {
${["ui", "store", "pages/look", "pages/keyboard", "pages/herd", "pages/alerts", "pages/updates", "pages/privacy", "main"]
    .map((name) => stripImportsExports(path.join(root, `defaults/frame/settings/${name}.js`))).join("\n")}
return Settings; })();\n`;

const herdrMods = ["Changes", "Spaces"].map((name) => `const Herdr${name} = (() => {
const View = class { constructor(props) { this.init(props, newViewCx); } };
${stripImportsExports(path.join(root, `defaults/mods/${name.toLowerCase()}/main.js`))}
return ${name}; })();\n`).join("");

const lazyRegister = `
registerLazyModule("preview/structure-model", { STYLES, readModel, sceneOf, splitFrames });
registerLazyModule("chat/session", { initChatDetector, syncChatDetector, closeChatDetector });
registerLazyModule("sftp/index", { initSftp, renderSftp, closeSftp });
registerLazyModule("sftp/overlays", { renderSftpDirMenu, renderSftpItemMenu });
registerLazyModule("skillshare/index", { initSkillshare, renderSkillshare, closeSkillshare, initSkillshareDialog, renderSkillshareDialog, closeSkillshareDialog });
registerLazyModule("chat/index", { initChat, renderChat, closeChat });
registerLazyModule("chat/overlays", { initChatModelOverlay, closeChatModelOverlay, renderChatMenuOverlay, renderChatSessionOverlay, renderChatActivityOverlay, renderChatMessageMenuOverlay, renderChatModelOverlay });
`;

vm.runInNewContext(parsers + herdrSettings + herdrMods + bundle + lazyRegister + "\nthis.Settings = tendrSettings(HerdrSettings); this.pagesFor = pagesFor;\nthis.Tendr = Tendr; this.PREVIEWERS = PREVIEWERS; this.perfApi = { dualSurfaces, lazyEntry, registerLazyModule }; this.sftpOps = { parseSshConfigHosts, normalizePath, parentPath, pathBreadcrumbs, extractPathVars, expandPathWithEnv, orderHosts, reorderHostKeys, parseListOutput, formatFileSize, lsColorForEntry }; this.settingsApi = { getTendrPrefs, setTendrPrefs }; this.sidebarApi = { orderMachineKeys, reorderMachineKeys, orderedSpaces, syncLayoutTendrKeys, executeSpaceCommand, MACHINE_ORDER_KEY, LOCAL_MACHINE_KEY }; this.chatApi = { DEFAULT_CHAT_CONFIG, normalizeChatConfig, getChatConfig, normalizeChatSource, getAgentCapabilities, stripMachinePrefix, hostBridgePrefix, pickHerdrCoreMux, flattenWorkspaceAgents, flattenInboxAgents, mergeAgentSessions, resolveWorkspaceAgent, extractCodexPaneThreadTitle, parseCodexSessionIndex, matchCodexSessionFromIndex, parseCodexRolloutMeta, matchCodexRolloutForPane, parsePiModelsConfig, parseCodexCatalogConfig, applyTranscriptFrame, createEmptyTranscriptState, createSampleChatSession, groupChatItems, groupFeedByTurns, MINIMAP_BASE_WIDTH, computeMinimapTickWidth, computeMinimapTickStyle, computeVisibleTurnIds, extractToolDiff, findLatestDiffCardId, detectComposerTrigger, findChatMatches, buildTurnNavItems, createLocalEcho, reconcileLocalEchoes, thinkingLevelBars, sortEffortChoices, formatToolResultText, tint, CHAT_DETECTED_KEY, initChat, renderChat, closeChat };", box);

async function drain() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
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

function collectText(rootNode, out = []) {
  if (typeof rootNode === "string") { out.push(rootNode); return out; }
  if (!rootNode || typeof rootNode !== "object") return out;
  for (const child of rootNode.kids || []) collectText(child, out);
  return out;
}

const plain = (v) => JSON.parse(JSON.stringify(v));

async function main() {
  assert.deepEqual(findLayout(layoutTree, "tabs").content, { mod: "tendr", props: { view: "tabs" } });
  assert.deepEqual(findLayout(layoutTree, "main").content.pane.header.content, { mod: "tendr", props: { view: "pane" } });
  assert.equal(findLayout(layoutTree, "main").content.pane.veil, 0.25, "unfocused panes use veil dimming");
  assert.ok(layoutTree.options?.pane_veil && layoutTree.options?.pane_gap && layoutTree.options?.pane_focus, "tendr.json declares layout options");
  const themeDir = path.join(root, "themes");
  const themeFiles = fs.readdirSync(themeDir).filter((f) => f.endsWith(".json"));
  assert.ok(themeFiles.length >= 42, `expected 42+ themes, got ${themeFiles.length}`);
  const hex6 = /^#[0-9a-fA-F]{6}$/;
  const hex6or8 = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
  const allowedKeys = new Set(["background", "foreground", "selection", "cursor", "ansi", "colors"]);
  for (const tf of themeFiles) {
    const obj = JSON.parse(fs.readFileSync(path.join(themeDir, tf), "utf8"));
    for (const k of Object.keys(obj)) assert.ok(allowedKeys.has(k), `${tf}: unknown key ${k}`);
    assert.match(obj.background, hex6, `${tf}: background`);
    assert.match(obj.foreground, hex6, `${tf}: foreground`);
    assert.match(obj.selection, hex6, `${tf}: selection`);
    if (obj.cursor) assert.match(obj.cursor, hex6, `${tf}: cursor`);
    assert.equal(obj.ansi.length, 16, `${tf}: 16 ansi colors`);
    for (const c of obj.ansi) assert.match(c, hex6, `${tf}: ansi hex`);
    for (const [ck, cv] of Object.entries(obj.colors || {})) assert.match(cv, hex6or8, `${tf}: colors.${ck}`);
  }
  assert.deepEqual(findLayout(layoutTree, "sidebar-body").content, { mod: "tendr", props: { view: "sidebar" } });
  assert.deepEqual(panel.content, { mod: "tendr", props: { view: "viewer" } });
  assert.equal(panel.hidden, true, "nothing is open at first");
  assert.deepEqual([panel.radius, panel.border.color], [11, "input"], "panel has the panes' corners and edge");
  assert.deepEqual(mainSurface.children.map((c) => c.id), ["main", "chat-surface"]);
  assert.deepEqual(findLayout(layoutTree, "chat-surface").content, { mod: "tendr", props: { view: "chat" } });

  const paneMod = new box.Tendr();
  paneMod.init({ view: "pane", pane: "p1", terminal: "term-1" });
  const unhovered = paneMod.render(cx);
  assert.equal(findById(unhovered, "ph-r-p1"), null, "unfocused pane hides split buttons until hover");
  assert.equal(findById(unhovered, "tendr-launcher-p1"), null, "unfocused pane hides launcher until hover");
  state.panes[0].focused = true;
  state.panes[0].branch = "main";
  const focusedIdle = paneMod.render(cx);
  assert.ok(findById(focusedIdle, "ph-r-p1"), "focused pane keeps controls visible at rest");
  assert.ok(findById(focusedIdle, "tendr-launcher-p1"), "focused pane keeps launcher visible at rest");
  assert.ok(collectText(focusedIdle).join(" ").includes("main"), "pane header renders git branch");
  state.panes[0].focused = false;
  state.panes[0].branch = null;
  state.panes.push({ ...state.panes[0], pane: "p2", terminal: "term-2", focused: true });
  const splitUnfocused = paneMod.render(cx);
  assert.equal(findById(splitUnfocused, "ph-r-p1"), null, "split unfocused pane hides controls at rest");
  assert.equal(splitUnfocused.bgColor, "#eeeeee0b", "split unfocused pane gets subtle lifted header tint");
  state.panes.pop();
  unhovered.handlers.on_hover(true, cx);
  const header = paneMod.render(cx);
  const [first, second] = header.kids.at(-1).kids;
  assert.deepEqual([first.nodeId, second.nodeId], ["tendr-launcher-p1", "ph-r-p1"], "launcher sits to the left of split/zoom/close buttons");
  let button = first;
  assert.equal(button.kids[0].icon, "mods/tendr/icons/vscode.svg");
  button.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "code" && x[1][0] === "/home/user/project with spaces"),
    "uses this pane's own cwd rather than focused()");

  assert.equal(button.handlers["on_mouse_down:right"], undefined, "no quick setting on the pane launcher");
  const settingsWindow = new box.Settings();
  settingsWindow.init({}, cx);
  const settingsTree = (section = "files") => {
    settingsWindow.selectSection(section, cx);
    return safeRender(settingsWindow);
  };
  const chooseEditor = async (label) => {
    calls.length = 0;
    findById(settingsTree(), `tendr-open-in-${label}`).handlers.on_click(null, cx);
    await drain();
    assert.equal(calls.some((x) => ["code", "zed", "xdg-open"].includes(x?.[0])), false, "choosing does not launch");
  };
  await chooseEditor("Zed");
  assert.equal(preferences["tendr.launcher.last-action"], "zed");

  state.props = { view: "pane", pane: "p1", terminal: "term-1" };
  button = findById(paneMod.render(cx), "tendr-launcher-p1");
  assert.equal(button.kids[0].icon, "mods/tendr/icons/zed.svg");
  calls.length = 0;
  button.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "zed" && x[1][0] === "/home/user/project with spaces"));

  await chooseEditor("Finder");
  button = findById(paneMod.render(cx), "tendr-launcher-p1");
  assert.equal(button.kids[0].icon, "mods/tendr/icons/finder.svg");
  calls.length = 0;
  button.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "xdg-open"));

  calls.length = 0;
  state.spaces = [{ id: "s1", name: "x", folder: "/home/user", machine: "gpu-server", active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }];
  button.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "notify" && x[1].title === "Remote folder"));

  calls.length = 0;
  await chooseEditor("Zed");
  findById(paneMod.render(cx), "tendr-launcher-p1").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "zed"
    && x[1][0] === "ssh://gpu-server/home/user/project with spaces"));

  calls.length = 0;
  await chooseEditor("VS Code");
  findById(paneMod.render(cx), "tendr-launcher-p1").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "code"
    && x[1][0] === "--remote" && x[1][1] === "ssh-remote+gpu-server"));

  calls.length = 0;
  state.props = { view: "tabs" };
  state.spaces = [{ id: "local", name: "x", machine: null, active: true, tabs: [] }];
  const tabsMod = new box.Tendr();
  tabsMod.init(state.props, cx);
  const tabsTree = safeRender(tabsMod);
  const tabScrollIdx = tabsTree.kids.findIndex((k) => k?.nodeId === "tab-scroll");
  assert.ok(tabScrollIdx >= 0 && tabsTree.kids[tabScrollIdx + 1].nodeId === "tab-new", "+ button sits directly right of tab-scroll");
  assert.deepEqual(tabsTree.kids.map((k) => k?.nodeId).filter((id) => id?.startsWith("panel-")), ["panel-slurm", "panel-sftp"]);
  findById(tabsTree, "panel-slurm").handlers.on_click(null, cx);
  const slurmWindow = calls.find((c) => c[0] === "overlay")[1];
  assert.deepEqual(plain(slurmWindow), {
    mod: "tendr", kind: "window", native: true, key: "tendr-slurm", title: "Slurm", traffic_light_y: 17, width: 960, height: 620, props: { view: "slurm" },
  });
  assert.equal(preferences["tendr.slurmOverlay"], "overlay-1");
  findById(safeRender(tabsMod), "panel-slurm").handlers.on_click(null, cx);
  assert.equal(preferences["tendr.slurmOverlay"], "overlay-1", "second click raises native Slurm window without clearing handle");
  assert.equal(calls.filter((c) => c[0] === "overlay" && c[1].key === "tendr-slurm").length, 2);
  preferences["tendr.slurmOverlay"] = null;
  calls.length = 0;
  findById(tabsTree, "panel-sftp").handlers.on_click(null, cx);
  const sftpWindow = calls.find((c) => c[0] === "overlay")[1];
  assert.deepEqual(plain(sftpWindow), {
    mod: "tendr", kind: "window", native: true, key: "tendr-sftp", title: "SFTP", traffic_light_y: 14, width: 860, height: 560, props: { view: "sftp" },
  });
  assert.equal(preferences["tendr.sftpOverlay"], "overlay-1");
  findById(safeRender(tabsMod), "panel-sftp").handlers.on_click(null, cx);
  assert.equal(preferences["tendr.sftpOverlay"], "overlay-1", "second click raises native Sftp window without clearing handle");
  assert.equal(calls.filter((c) => c[0] === "overlay" && c[1].key === "tendr-sftp").length, 2);
  preferences["tendr.sftpOverlay"] = null;

  const sidebarToggle = findById(tabsTree, "tendr-sidebar-toggle");
  assert.ok(sidebarToggle, "unified sidebar toggle renders at left of tab bar");
  const sidebarNode = (function findSidebar(n) {
    if (n?.id === "sidebar") return n;
    for (const c of n?.children ?? []) { const f = findSidebar(c); if (f) return f; }
    return null;
  })(layoutTree);
  const origSidebarSize = sidebarNode.size;

  assert.deepEqual(
    Array.from(box.sidebarApi.orderMachineKeys(["judy", "__local__", "ileqm"], ["judy"])),
    ["judy", "__local__", "ileqm"],
  );
  assert.deepEqual(
    Array.from(box.sidebarApi.reorderMachineKeys(["__local__", "ileqm", "judy"], "judy", "__local__")),
    ["judy", "__local__", "ileqm"],
  );
  let callMark;
  const prevSpaces = state.spaces;
  state.spaces = [
    { id: "s-local", name: "Downloads", folder: "/Users/me/Downloads", machine: null, active: false, status: "idle", tabs: [] },
    { id: "s-ileqm", name: "00_zero_field", folder: "/data/zf", machine: "ileqm", active: false, status: "idle", tabs: [] },
    { id: "s-judy", name: "pkuepe", folder: "/data/pk", machine: "judy", active: true, status: "idle", tabs: [] },
  ];
  state.props = { view: "sidebar" };
  const sidebarMod = new box.Tendr();
  sidebarMod.init({ view: "sidebar" }, cx);
  sidebarNode.size = { px: 76 };
  const railTree = sidebarMod.render(cx);
  assert.equal(collectText(findById(railTree, "space-s-local"))[0], "1", "the rail counts as the shortcuts do");
  assert.equal(collectText(findById(railTree, "space-s-ileqm"))[0], "2", "the rail counts as the shortcuts do");
  assert.equal(collectText(findById(railTree, "space-s-judy"))[0], "3", "the rail counts as the shortcuts do");
  sidebarNode.size = origSidebarSize;
  const expandedSidebarTree = sidebarMod.render(cx);
  findById(expandedSidebarTree, "machine-judy").handlers["on_mouse_down:left"](null, cx);
  findById(expandedSidebarTree, "machine-local").handlers.on_mouse_move(null, cx);
  findById(expandedSidebarTree, "machine-local").handlers["on_mouse_up:left"](null, cx);
  assert.deepEqual(Array.from(preferences[box.sidebarApi.MACHINE_ORDER_KEY]), ["judy", "__local__", "ileqm"], "dragging machine header persists custom order");

  const prevPanes = state.panes;
  state.spaces[2].tabs = [{ id: "j1", name: "1", active: true }, { id: "j2", name: "build", named: true }];
  state.panes = [{ pane: "p9", tab: "j1", title: "\u2733 Fix the relaxation", program: { name: "Claude Code", agent: true, icon: "icons/claude.svg" } },
    { pane: "p10", tab: "j3", title: "zsh", cwd: "/home/chlo/work", program: { name: "zsh", shell: true } }];
  state.spaces[1].tabs = [{ id: "i1", name: "1", active: true }]; 
  state.spaces[2].tabs.push({ id: "j3", name: "3" });
  sidebarMod.spaces.machines = [{ name: "judy", state: "connected" }, { name: "sccpu", state: "needs_login" }];
  const spacesTree = findById(sidebarMod.render(cx), "tendr-spaces");
  assert.deepEqual(Array.from(collectText(spacesTree)),
    ["judy", "pkuepe", "Claude Code", "Fix the relaxation", "build", "", "zsh", "~/work", "Local", "Downloads", "ileqm", "00_zero_field", "Terminal", "", "sccpu"]);
  findById(spacesTree, "space-tab-j2").handlers.on_click(null, cx);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["run", "tab.select", { id: "j2" }]);
  sidebarMod.spaces.machines = [];
  state.panes = prevPanes;

  findById(sidebarMod.render(cx), "machine-judy").handlers["on_mouse_down:right"]({ position: { x: 40, y: 90 } }, cx);
  state.props = { ...calls.at(-1)[1].props, overlay: "o1" };
  findById(new box.Tendr().render(cx), "host-change-icon").handlers.on_click(null, cx);
  const pickerSpec = calls.findLast((c) => c[0] === "overlay")[1];
  assert.deepEqual(JSON.parse(JSON.stringify(pickerSpec.at)), { x: 40, y: 90 });
  state.props = pickerSpec.props;
  const picker = new box.Tendr();
  picker.init(state.props, cx);
  picker.search.set_value("penguin");
  picker.tab = "emoji";
  findById(picker.render(cx), "host-icon-🐧").handlers.on_click(null, cx);
  state.props = { view: "sidebar" };
  assert.ok(collectText(findById(sidebarMod.render(cx), "machine-judy")).includes("🐧"));
  state.props = pickerSpec.props;
  picker.tab = "icon";
  picker.search.set_value("server");
  findById(picker.render(cx), "host-icon-server").handlers.on_click(null, cx);
  findById(picker.render(cx), "host-icon-color-#2c6fd1").handlers.on_click(null, cx);
  assert.deepEqual(JSON.parse(JSON.stringify(preferences["tendr.hostIcons"])), { judy: { kind: "icon", value: "server", color: "#2c6fd1" } });
  findById(picker.render(cx), "host-icon-reset").handlers.on_click(null, cx);
  assert.deepEqual(JSON.parse(JSON.stringify(preferences["tendr.hostIcons"])), {});
  state.props = { view: "sidebar" };

  state.spaces = [
    { id: "s-local", name: "Downloads", machine: null, active: false, tabs: [] },
    { id: "s-ileqm", name: "lmxu", machine: "ileqm", active: false, tabs: [] },
    { id: "s-judy", name: "cp2k", machine: "judy", active: true, tabs: [] },
    { id: "s-sccpu", name: "run0005", machine: "sccpu", active: false, tabs: [] },
  ];
  preferences[box.sidebarApi.MACHINE_ORDER_KEY] = ["__local__", "judy", "ileqm", "sccpu"];
  const guiOrdered = box.sidebarApi.orderedSpaces(state.spaces, [], preferences[box.sidebarApi.MACHINE_ORDER_KEY]);
  assert.deepEqual(Array.from(guiOrdered.spaces.map((s) => s.id)), ["s-local", "s-judy", "s-ileqm", "s-sccpu"]);
  callMark = calls.length;
  assert.equal(box.sidebarApi.executeSpaceCommand("space.select:2", sidebarMod.spaces), true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(callMark).find((c) => c[0] === "run" && c[1] === "space.select"))), ["run", "space.select", { id: "s-judy" }], "space.select:2 picks GUI #2 (judy), not raw #2 (ileqm)");
  callMark = calls.length;
  assert.equal(box.sidebarApi.executeSpaceCommand("space.next", sidebarMod.spaces), true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(callMark).find((c) => c[0] === "run" && c[1] === "space.select"))), ["run", "space.select", { id: "s-ileqm" }], "space.next advances from judy to ileqm in GUI order");
  callMark = calls.length;
  assert.equal(box.sidebarApi.executeSpaceCommand("space.prev", sidebarMod.spaces), true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(callMark).find((c) => c[0] === "run" && c[1] === "space.select"))), ["run", "space.select", { id: "s-local" }], "space.prev steps back from judy to __local__ in GUI order");

  state.skillshareProbes = [];
  const guiSpaces = state.spaces;
  const skillsButton = () => findById(safeRender(sidebarMod), "sidebar-skills");
  const onMachine = async (machine) => {
    state.spaces = [{ id: `on-${machine}`, name: "x", active: true, machine, tabs: [] }];
    safeRender(sidebarMod);
    await drain();
  };
  await onMachine("ileqm");
  assert.ok(skillsButton(), "Skills button is available on any machine");
  await onMachine("new-workstation");
  skillsButton().handlers.on_click(null, cx);
  assert.deepEqual(state.skillshareProbes, [], "no per-space skillshare SSH probes needed");
  assert.equal(calls.findLast((c) => c[0] === "overlay")[1].props.view, "skillshare");
  skillsButton().handlers.on_click(null, cx);
  assert.equal(preferences["tendr.skillshareOverlay"], "overlay-1", "a second click raises the native Skills window");
  preferences["tendr.skillshareOverlay"] = null;
  for (const [id, action] of [["sidebar-add-host", "mod.open"], ["sidebar-settings", "app.settings"]]) {
    findById(safeRender(sidebarMod), id).handlers.on_click(null, cx);
    assert.equal(calls.at(-1)[1], action);
  }
  state.spaces = guiSpaces;

  const customKeysRaw = JSON.stringify({
    global: {
      "ctrl-1": "space.select:1",
      "alt-2": { command: "space.select", args: { index: 2 } },
      "cmd-alt-]": "space.next",
      "ctrl-shift-pageup": "space.prev",
      "ctrl-t": "tab.new",
    },
    "layout:tendr": {
      "alt-9": "tendr.space.select:9",
      "alt-5": "tab.new",
    },
  }, null, 2);
  const synced = box.sidebarApi.syncLayoutTendrKeys(customKeysRaw);
  assert.equal(synced.changed, true);
  const syncedJson = JSON.parse(synced.text);
  assert.deepEqual(syncedJson["layout:tendr"], {
    "alt-5": "tab.new",
    "ctrl-1": "tendr.space.select:1",
    "alt-2": "tendr.space.select:2",
    "cmd-alt-]": "tendr.space.next",
    "ctrl-shift-pageup": "tendr.space.prev",
  }, "mirrors custom global bindings, removes stale tendr.space.* entries, and keeps user's non-space overrides");
  assert.equal(box.sidebarApi.syncLayoutTendrKeys(synced.text).changed, false, "syncLayoutTendrKeys is idempotent");

  state.keysJson = JSON.stringify({ global: { "alt-1": "space.select:1", "ctrl-shift-pagedown": "space.next" } });
  state.checking = false;
  sidebarMod.init({ view: "sidebar" }, cx);
  await Promise.resolve();
  await Promise.resolve();
  await drain();
  state.checking = true;
  assert.deepEqual(JSON.parse(state.keysJson)["layout:tendr"], {
    "alt-1": "tendr.space.select:1",
    "ctrl-shift-pagedown": "tendr.space.next",
  });
  state.keysJson = null;

  delete preferences[box.sidebarApi.MACHINE_ORDER_KEY];
  state.spaces = prevSpaces;

  const toggleSetting = (id, section) => findById(settingsTree(section), id).handlers.on_click(null, cx);
  toggleSetting("tendr-sftpFollowTerminal");
  assert.equal(box.settingsApi.getTendrPrefs().sftpFollowTerminal, false);
  toggleSetting("tendr-sftpFollowTerminal");
  assert.equal(box.settingsApi.getTendrPrefs().sftpFollowTerminal, true);
  toggleSetting("tendr-chat-density-All", "chat");
  await drain();
  assert.equal(preferences["tendr.chat.config"]?.toolDensity, "all", "an open chat hears of it through shared()");
  toggleSetting("tendr-chat-density-Compact", "chat");
  await drain();
  preferences.layout = "tendr";
  state.settingsJson = JSON.stringify({ sounds: { enabled: true }, layouts: { tendr: { pane_gap: "4" } } });
  toggleSetting("st-opt-pane_veil-Strong", "look");
  await drain();
  toggleSetting("st-ap-Light", "look");
  await drain();
  toggleSetting("st-font_weight-plus", "terminal");
  await drain();
  assert.deepEqual(JSON.parse(state.settingsJson), {
    sounds: { enabled: true }, appearance: "light", font_weight: 600, layouts: { tendr: { pane_gap: "4", pane_veil: "strong" } },
  });
  state.settingsJson = undefined;
  for (const [asked, title] of Object.entries({
    updates: "General", machines: "Machines", look: "Interface", themes: "Themes", terminal: "Terminal", files: "Files & SFTP",
    chat: "Chat", alerts: "Notifications", keyboard: "Terminal", privacy: "General", unknown: "Interface",
  })) assert.equal(collectText(findById(settingsTree(asked), "st-header"))[0], title, asked);
  settingsTree("server");
  await drain();
  const machinesBefore = state.machines;
  state.machines = [{ name: null, layout: "ready" }];
  const serverPage = safeRender(settingsWindow);
  assert.ok(collectText(serverPage).includes("Running for 2 hours"));
  calls.length = 0;
  findById(serverPage, "tendr-core-restart").handlers.on_click(null, cx);
  assert.ok(collectText(safeRender(settingsWindow)).includes("Restarting"));
  await drain();
  assert.deepEqual(plain(calls.filter((c) => c[0] === "hc").map((c) => c[1][1])), ["restart", "status"]);
  state.machines = [{ name: null, layout: "unavailable" }];
  assert.ok(collectText(safeRender(settingsWindow)).includes("Reconnecting"));
  state.machines = machinesBefore;
  assert.deepEqual(box.pagesFor("line height").map((page) => page.id), ["terminal"]);
  const saved = (file) => [...new Set(fs.readFileSync(path.join(root, file), "utf8").match(/"(terminal_\w+|(ui_)?font(_\w+)?)"/g))].sort();
  assert.deepEqual(saved("defaults/frame/settings/pages/look.js"), saved("plugins/settings/pages.js"), "every setting of Herdr's Look page");

  calls.length = 0;
  state.props = { view: "sftp", overlay: "sftp-win-1" };
  const sftpWin = new box.Tendr();
  sftpWin.init({ view: "sftp", overlay: "sftp-win-1" }, cx);
  assert.equal(preferences["tendr.sftpOverlay"], "sftp-win-1");
  const sftpWinTree = sftpWin.render(cx);
  const sftpCloseBtn = findById(sftpWinTree, "sftp-close");
  assert.ok(sftpCloseBtn, "floating Sftp window renders close button");
  sftpCloseBtn.handlers.on_click(null, cx);
  assert.ok(calls.some((c) => c[0] === "close" && c[1] === "sftp-win-1"));
  assert.equal(preferences["tendr.sftpOverlay"], null);

  assert.deepEqual(Array.from(box.sftpOps.parseSshConfigHosts(state.sshConfig)), ["judy", "mac-mini"]);
  assert.deepEqual(Array.from(box.sftpOps.extractPathVars("$HOME/${WORK}/sub")), ["HOME", "WORK"]);
  assert.equal(box.sftpOps.expandPathWithEnv("$WORK/../logs", { HOME: "/home/chlo", WORK: "/data/work" }), "/data/logs");
  assert.equal(box.sftpOps.normalizePath("~/docs/../src/", "/home/chlo"), "/home/chlo/src");
  assert.deepEqual(
    JSON.parse(JSON.stringify(box.sftpOps.pathBreadcrumbs("/home/chlo"))),
    [{ label: "/", path: "/" }, { label: "home", path: "/home" }, { label: "chlo", path: "/home/chlo" }]
  );
  assert.equal(box.sftpOps.parentPath("/home/chlo/src"), "/home/chlo");
  assert.equal(box.sftpOps.formatFileSize(0), "0 B");
  assert.equal(box.sftpOps.formatFileSize(512), "512 B");
  assert.equal(box.sftpOps.formatFileSize(1024), "1 K");
  assert.equal(box.sftpOps.formatFileSize(4300), "4.2 K");
  assert.equal(box.sftpOps.formatFileSize(131072), "128 K");
  assert.equal(box.sftpOps.formatFileSize(1887436), "1.8 M");
  assert.equal(box.sftpOps.formatFileSize(null), "");
  const parsedList = box.sftpOps.parseListOutput("d\x00docs\x00x\x00run.sh\x00or\x00broken-link\x00lf\x00link.md\x00f\x00a.md\x00S\x002048\n128\n512\n");
  assert.deepEqual(
    JSON.parse(JSON.stringify(parsedList)),
    [
      { name: "docs", kind: "d", dir: true, link: false, broken: false, exec: false, size: null },
      { name: "a.md", kind: "f", dir: false, link: false, broken: false, exec: false, size: 512 },
      { name: "broken-link", kind: "or", dir: false, link: true, broken: true, exec: false, size: null },
      { name: "link.md", kind: "lf", dir: false, link: true, broken: false, exec: false, size: 128 },
      { name: "run.sh", kind: "x", dir: false, link: false, broken: false, exec: true, size: 2048 },
    ],
    "parseListOutput tracks ls metadata (dir/link/broken/exec) and attaches sizes to regular/symlinked files"
  );
  assert.equal(box.sftpOps.parseListOutput("f\x00a.txt\x00f\x00b.txt\x00S\x0010\n")[0].size, null, "size mismatch falls back safely to null");
  const th = box.theme();
  assert.equal(box.sftpOps.lsColorForEntry({ name: "docs", kind: "d", dir: true }, th), th.ansi4, "LS_COLORS: dirs are blue");
  assert.equal(box.sftpOps.lsColorForEntry({ name: "run.sh", kind: "x", exec: true }, th), th.ansi2, "LS_COLORS: executables are green");
  assert.equal(box.sftpOps.lsColorForEntry({ name: "cur", kind: "ld", dir: true, link: true }, th), th.ansi6, "LS_COLORS: symlinks are cyan");
  assert.equal(box.sftpOps.lsColorForEntry({ name: "bad", kind: "or", link: true, broken: true }, th), th.ansi1, "LS_COLORS: broken symlinks are red");
  assert.equal(box.sftpOps.lsColorForEntry({ name: "pkg.tar.gz", kind: "f" }, th), th.ansi1, "LS_COLORS: archives are red");
  assert.equal(box.sftpOps.lsColorForEntry({ name: "shot.png", kind: "f" }, th), th.ansi5, "LS_COLORS: images are magenta");
  assert.equal(box.sftpOps.lsColorForEntry({ name: "song.mp3", kind: "f" }, th), th.ansi6, "LS_COLORS: audio is cyan");
  assert.equal(box.sftpOps.lsColorForEntry({ name: "README.md", kind: "f" }, th), th.foreground, "LS_COLORS: normal files use foreground");

  calls.length = 0;
  state.spaces = [{ id: "s1", name: "x", folder: "/home/chlo", machine: "judy", active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }];
  state.props = { view: "sftp" };
  const sftpMod = new box.Tendr();
  sftpMod.init({ view: "sftp" }, cx);
  await drain();
  const sftpTree1 = sftpMod.render(cx);
  assert.ok(findById(sftpTree1, "sftp-pane-a"), "Host A pane renders");
  assert.ok(findById(sftpTree1, "sftp-pane-b"), "Host B starts open side-by-side by default");
  assert.equal(findById(sftpTree1, "sftp-floating-bar"), null, "Floating transfer pill stays hidden when idle");
  const localNotesRow = findById(sftpTree1, "sftp-b-notes.txt");
  const localDocsRow = findById(sftpTree1, "sftp-b-docs");
  assert.equal(findById(sftpTree1, "sftp-item-b-notes.txt").kids[0].icon, "mods/files/file.svg");
  assert.equal(findById(sftpTree1, "sftp-item-b-docs").kids[0].icon, "mods/files/folder.svg");
  assert.ok(collectText(localNotesRow).includes("4.2 K"), "file row displays Yazi-style compact size");
  assert.ok(!collectText(localDocsRow).includes("dir"), "folder row drops redundant dir label");
  assert.ok(!collectText(localNotesRow).includes("txt\0"), "file row drops redundant ext tag");
  assert.equal(findById(sftpTree1, "sftp-expand-b"), null, "no bottom placeholder in dual-pane mode");
  assert.equal(findById(sftpTree1, "sftp-toggle-b"), null, "Single pane toggle button is removed (always dual-pane)");
  assert.equal(findById(sftpTree1, "sftp-refresh").tip, "Refresh", "Refresh button has tooltip");

  assert.equal(findById(sftpTree1, "sftp-home-a"), null, "home button hidden until path hover");
  assert.equal(findById(sftpTree1, "sftp-up-a"), null, "parent button hidden until path hover");
  findById(sftpTree1, "sftp-path-a").handlers.on_hover(true, cx);
  const pathNavBox = findById(sftpMod.render(cx), "sftp-path-nav-a");
  const homeIdx = pathNavBox.kids.findIndex((k) => k?.nodeId === "sftp-home-a");
  const upIdx = pathNavBox.kids.findIndex((k) => k?.nodeId === "sftp-up-a");
  assert.ok(homeIdx >= 0 && upIdx > homeIdx, "Home button sits to the left of Parent button inside stable path nav box");

  calls.length = 0;
  findById(sftpMod.render(cx), "sftp-path-a").handlers.on_click(null, cx);
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "input-focus"), "clicking path bar immediately focuses input");
  const editingTree = sftpMod.render(cx);
  assert.ok(findById(editingTree, "sftp-path-input-a"), "clicking path opens text input");
  sftpMod.panes.a.pathInput.set_value("$WORK/logs");
  sftpMod.panes.a.pathInput.emit("submit", cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/data/work/logs", "$WORK expanded on remote host");
  assert.equal(sftpMod.panes.a.editingPath, false, "submit closes input");
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "focus"), "submit releases focus to panel");

  const rootCrumb = findById(sftpMod.render(cx), "sftp-crumb-a-0");
  assert.equal(rootCrumb.handlers.on_click, undefined, 'root "/" crumb is not clickable');
  const dataCrumb = findById(sftpMod.render(cx), "sftp-crumb-a-1");
  assert.ok(dataCrumb, "breadcrumb segment renders for /data");
  dataCrumb.handlers.on_click(null, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/data", "clicking breadcrumb jumps to that path");

  findById(sftpMod.render(cx), "sftp-path-a").handlers.on_hover(true, cx);
  const backBtn = findById(sftpMod.render(cx), "sftp-back-a");
  assert.ok(backBtn, "Back button appears on path hover when history is non-empty");
  backBtn.handlers.on_click(null, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/data/work/logs", "Back returns to previous directory");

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
  findById(expandedBar, "sftp-crumb-a-2").handlers.on_click(null, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/a/b", "clicking expanded inline segment navigates directly");

  findById(sftpMod.render(cx), "sftp-path-a").handlers.on_hover(true, cx);
  findById(sftpMod.render(cx), "sftp-home-a").handlers.on_click(null, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/home/chlo", "Home shortcut jumps to host home");

  preferences["tendr.sftp.show-hidden"] = { a: true };
  findById(sftpMod.render(cx), "sftp-a-docs").handlers["on_mouse_down:left"]({ position: { x: 0, y: 0 }, click_count: 1 }, cx);
  assert.deepEqual([...sftpMod.selection.names], ["docs"]);
  findById(sftpMod.render(cx), "sftp-a-notes.txt").handlers["on_mouse_down:left"]({ position: { x: 0, y: 0 }, click_count: 1, modifiers: { shift: true } }, cx);
  assert.deepEqual([...sftpMod.selection.names], ["docs", ".env", "notes.txt"], "Shift+click selects contiguous range from anchor");
  findById(sftpMod.render(cx), "sftp-a-.env").handlers["on_mouse_down:left"]({ position: { x: 0, y: 0 }, click_count: 1, modifiers: { platform: true } }, cx);
  assert.deepEqual([...sftpMod.selection.names], ["docs", "notes.txt"], "Cmd+click toggles individual item out");
  assert.equal(sftpMod.panes.a.root, "/home/chlo", "single/modifier clicks do not enter folder");

  findById(sftpMod.render(cx), "sftp-a-docs").handlers["on_mouse_down:left"]({ position: { x: 0, y: 0 }, click_count: 2 }, cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/home/chlo/docs", "double clicking row enters folder");

  calls.length = 0;
  delete preferences["tendr.sftp.show-hidden"];
  assert.equal(findById(sftpMod.render(cx), "sftp-a-.env"), null, "dotfiles hidden initially");
  findById(sftpMod.render(cx), "sftp-space-a-notes.txt").handlers["on_mouse_down:right"](null, cx);
  const dirOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "sftp-dir-menu");
  assert.ok(dirOverlay, "right-clicking space after name opens sftp-dir-menu");
  state.props = { view: "sftp-dir-menu", slot: "a", showHidden: false, overlay: "overlay-dir" };
  findById(sftpMod.render(cx), "sftp-toggle-dotfiles").handlers.on_click(null, cx);
  state.props = { view: "sftp" };
  assert.ok(findById(sftpMod.render(cx), "sftp-a-.env"), "Show dotfiles shows them");
  assert.deepEqual(plain(preferences["tendr.sftp.show-hidden"]), { a: true }, "kept for that side only");

  calls.length = 0;
  findById(sftpMod.render(cx), "sftp-space-a-notes.txt").handlers["on_mouse_down:right"]({ position: { x: 310, y: 420 } }, cx);
  const dirMenuAtCursor = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "sftp-dir-menu");
  assert.ok(dirMenuAtCursor, "right-clicking trailing space opens sftp-dir-menu");
  assert.deepEqual({ x: dirMenuAtCursor[1].at?.x, y: dirMenuAtCursor[1].at?.y }, { x: 310, y: 420 }, "sftp-dir-menu uses explicit mouse coordinates (bypasses occluded root pointer)");

  calls.length = 0;
  findById(sftpMod.render(cx), "sftp-item-a-notes.txt").handlers["on_mouse_down:right"]({ position: { x: 245, y: 388 } }, cx);
  const itemOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "sftp-item-menu");
  assert.ok(itemOverlay, "right-clicking item core opens sftp-item-menu without needing focus first");
  assert.deepEqual({ x: itemOverlay[1].at?.x, y: itemOverlay[1].at?.y }, { x: 245, y: 388 }, "sftp-item-menu uses explicit mouse coordinates (bypasses occluded root pointer)");
  assert.equal(itemOverlay[1].props.path, "/home/chlo/docs/notes.txt", "sftp-item-menu receives full item path");
  preferences["tendr.launcher.last-action"] = "zed";
  state.props = { ...itemOverlay[1].props, overlay: "overlay-item" };
  const itemMenu = sftpMod.render(cx);
  assert.ok(findById(itemMenu, "sftp-item-open"));
  assert.ok(findById(itemMenu, "sftp-item-rename"));
  assert.ok(findById(itemMenu, "sftp-item-download"));
  assert.deepEqual(collectText(itemMenu).filter((x) => x.startsWith("Open in")), ["Open in Zed"], "only the app chosen in Settings is offered");
  assert.ok(findById(itemMenu, "sftp-item-archive"));
  calls.length = 0;
  findById(itemMenu, "sftp-item-editor").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "zed" && x[1][0] === "ssh://judy/home/chlo/docs/notes.txt"),
    "sftp-item-menu Open in Zed launches zed on the remote item path");
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "close" && x[1] === "overlay-item"));
  findById(itemMenu, "sftp-item-archive").handlers.on_click(null, cx);
  state.props = { view: "sftp" };
  sftpMod.panes.a.root = "/tmp/auto-follow-moved";
  calls.length = 0;
  sftpMod.render(cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "sh" && x[1]?.[2] === "sftp-archive" && x[1][3] === "/home/chlo/docs/notes.txt"),
    "Archive keeps snapshotted host/root even if pane A navigates away mid-action");
  sftpMod.panes.a.root = "/home/chlo/docs";

  const fileRow = findById(sftpMod.render(cx), "sftp-a-notes.txt");
  assert.equal(findById(fileRow, "sftp-preview-a-notes.txt"), null, "eye hidden until hover");
  fileRow.handlers.on_hover(true, cx);
  const hoveredTree = sftpMod.render(cx);
  const eyeBtn = findById(hoveredTree, "sftp-preview-a-notes.txt");
  assert.ok(eyeBtn, "eye button appears on file hover");
  assert.ok(findById(hoveredTree, "sftp-dl-a-notes.txt"), "download button appears on file hover");
  calls.length = 0;
  eyeBtn.handlers.on_click(null, cx);
  const previewOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "preview");
  assert.ok(previewOverlay && previewOverlay[1].kind === "window" && previewOverlay[1].native === true, "eye opens native preview window");

  findById(hoveredTree, "sftp-a-docs").handlers.on_hover(true, cx);
  const hoveredFolderTree = sftpMod.render(cx);
  assert.equal(findById(hoveredFolderTree, "sftp-ul-a-docs"), null, "no upload button on folder hover");
  assert.ok(findById(hoveredFolderTree, "sftp-dl-a-docs"), "download button appears on folder hover");

  assert.equal(box.settingsApi.getTendrPrefs().sftpFollowTerminal, true, "Host A follows terminal cwd by default");
  const hostABadge = findById(sftpMod.render(cx), "sftp-host-a");
  assert.equal(typeof hostABadge.handlers.on_click, "function", "Host A badge toggles Follow/Pin directly");
  assert.ok(findById(sftpMod.render(cx), "sftp-pane-header-b"), "Host B paneHeader has stable explicit id so Popup anchor never resets");
  hostABadge.handlers.on_click(null, cx);
  assert.equal(box.settingsApi.getTendrPrefs().sftpFollowTerminal, false, "clicking Host A pins pane A");
  state.focused = { space: "s1", cwd: "/tmp/after-cd" };
  sftpMod.render(cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/home/chlo/docs", "unfollowed Host A ignores terminal cd");
  sftpMod.renaming = { slot: "a", name: "notes.txt", host: sftpMod.panes.a.host, root: sftpMod.panes.a.root };
  box.settingsApi.setTendrPrefs({ sftpFollowTerminal: true });
  sftpMod.render(cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/home/chlo/docs", "Auto-Follow pauses while renaming");
  sftpMod.renaming = null;
  sftpMod.render(cx);
  await drain();
  assert.equal(sftpMod.panes.a.root, "/tmp/after-cd", "resuming after interaction snaps live to focused terminal cwd");

  const dualTree = sftpMod.render(cx);
  assert.ok(findById(dualTree, "sftp-pane-b"), "Host B renders side-by-side by default");
  assert.equal(sftpMod.panes.b.host, null, "Host B defaults to local");
  calls.length = 0;
  findById(dualTree, "sftp-host-b").handlers.on_click(null, cx);
  assert.equal(calls.some((x) => x[0] === "overlay"), false, "Host B uses inline anchored Popup instead of detached openOverlay");
  assert.deepEqual(
    Array.from(box.sftpOps.orderHosts([null, "judy", "mac-mini"], ["mac-mini", "__local__"], ["judy"], false)),
    ["mac-mini", null]
  );
  assert.deepEqual(
    Array.from(box.sftpOps.reorderHostKeys(["__local__", "judy", "mac-mini"], "mac-mini", "judy")),
    ["__local__", "mac-mini", "judy"]
  );
  const hmTree1 = sftpMod.render(cx);
  assert.ok(findById(hmTree1, "tendr-sftp-host-menu"), "anchored host dropdown renders");
  assert.ok(findById(hmTree1, "sftp-host-scroll"), "host dropdown uses scrollable container");

  findById(hmTree1, "sftp-host-b").handlers.on_hover(true, cx);
  findById(hmTree1, "tendr-sftp-host-menu").handlers.on_mouse_down_out(null, cx);
  assert.equal(sftpMod.hostMenuOpen, true, "a press on its button leaves closing to the click");
  findById(hmTree1, "sftp-host-b").handlers.on_click(null, cx);
  assert.equal(sftpMod.hostMenuOpen, false);
  findById(sftpMod.render(cx), "sftp-host-b").handlers.on_click(null, cx);
  findById(sftpMod.render(cx), "sftp-host-b").handlers.on_hover(false, cx);

  findById(hmTree1, "sftp-pick-host-2").handlers["on_mouse_down:left"](null, cx);
  findById(hmTree1, "sftp-pick-host-1").handlers["on_mouse_up:left"](null, cx);
  assert.deepEqual(Array.from(preferences["tendr.sftp.host-prefs"].order), ["__local__", "mac-mini", "judy"]);

  const hmTree2 = sftpMod.render(cx);
  findById(hmTree2, "sftp-pick-host-2").handlers.on_hover(true, cx);
  const hideBtn = findById(sftpMod.render(cx), "sftp-hide-host-judy");
  assert.ok(hideBtn, "hovering host shows hide button");
  hideBtn.handlers.on_click(null, cx);
  assert.deepEqual(Array.from(preferences["tendr.sftp.host-prefs"].hidden), ["judy"]);
  assert.equal(findById(sftpMod.render(cx), "sftp-pick-host-2"), null, "hidden host disappears from list");

  findById(sftpMod.render(cx), "sftp-toggle-hidden-hosts").handlers.on_click(null, cx);
  assert.equal(preferences["tendr.sftp.host-prefs"].showHidden, true, "Show hidden toggled on");
  assert.ok(findById(sftpMod.render(cx), "sftp-pick-host-2"), "hidden host visible again when Show hidden is on");

  const hmTree3 = sftpMod.render(cx);
  findById(hmTree3, "sftp-pick-host-1").handlers["on_mouse_down:left"](null, cx);
  findById(hmTree3, "sftp-pick-host-1").handlers["on_mouse_up:left"](null, cx);
  await drain();
  assert.equal(sftpMod.hostMenuOpen, false, "picking host closes dropdown");
  assert.equal(sftpMod.panes.b.host, "mac-mini", "Host B switched cleanly");
  assert.equal(sftpMod.panes.b.root, "/Users/me", "switched Host B resolved remote HOME");
  assert.equal(sftpMod.panes.b.loading, false, "loading finished cleanly");
  const reopened = new box.Tendr();
  reopened.init({ view: "sftp" }, cx);
  assert.deepEqual([reopened.panes.b.host, reopened.panes.b.root], ["mac-mini", "/Users/me"], "Host B opens where it was last");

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

  const copies = [];
  const engine = (job, { changed }) => new Promise((resolve, reject) => copies.push({ job, changed, resolve, reject }));
  vm.runInContext("runCopy = globalThis.testEngine; followCopy = globalThis.testEngine;", Object.assign(box, { testEngine: engine }));
  const settle = async () => { for (let i = 0; i < 20; i++) await null; };
  const barText = () => collectText(findById(sftpMod.render(cx), "sftp-copy-status")).join(" | ");
  const press = (id) => findById(sftpMod.render(cx), id).handlers.on_click({}, cx);

  {
    const names = plain(sftpMod.panes.a.entries.map((x) => x.name));
    const chosen = () => [...sftpMod.selection.names];
    const down = (name, { x = 100, y = 10, ...e } = {}) => {
      const el = findById(sftpMod.render(cx), name === null ? "sftp-drop-a" : `sftp-a-${name}`);
      el.handlers["on_mouse_down:left"]({ click_count: 1, position: { x, y }, local_position: { x, y: name === null ? y : 10 }, ...e }, cx);
    };
    const moveTo = (x, y, pressed_button = "left") =>
      sftpMod.render(cx).handlers.on_window_mouse_move({ position: { x, y }, local_position: { x, y }, pressed_button }, cx);
    const up = (id) => findById(sftpMod.render(cx), id).handlers["on_mouse_up:left"](null, cx);
    const key = (key, modifiers = {}) => sftpMod.render(cx).handlers.on_key_down({ key, modifiers }, cx);
    const [first, second] = names;
    assert.ok(second, "the list has two files to choose from");

    const below = 28 * names.length;
    down(null, { y: below + 100 });
    moveTo(60, below + 50);
    assert.deepEqual(chosen(), [], "a box that has not reached the list chooses nothing");
    assert.ok(findById(sftpMod.render(cx), "sftp-marquee"), "and is drawn");
    moveTo(60, below - 10);
    assert.deepEqual(chosen(), names.slice(-1), "it chooses the rows it touches");
    moveTo(100, 10);
    assert.deepEqual(chosen(), names, "from below the list upwards, everything passed is chosen");
    state.zoom = 2;
    down(null, { x: 200, y: 2 * (below + 100) });
    moveTo(120, 2 * (below - 10));
    assert.deepEqual(chosen(), names.slice(-1), "and the same ones when Tendr is zoomed");
    const { left, top } = box.marqueeBox(sftpMod, "a");
    assert.deepEqual([left, top], [59, below - 11], "with its corner at the pointer, inside the frame's border");
    delete state.zoom;
    moveTo(100, 10, null);
    assert.equal(sftpMod.press, null, "a button let go outside the window ends it");
    down(second);
    up(`sftp-a-${second}`);
    assert.deepEqual(chosen(), [second], "a click on one of several leaves that one");

    key("escape");
    down(first);
    moveTo(102, 12);
    assert.equal(sftpMod.drag ?? sftpMod.press.marquee, false, "a shaking hand is still a click");
    moveTo(100, 38);
    assert.deepEqual([sftpMod.drag, chosen()], [null, [first, second]], "from the empty part of a row a box is drawn");
    moveTo(100, 10);
    assert.deepEqual(chosen(), [first], "and back gives them up again");
    up("sftp-drop-a");

    key("escape");
    findById(sftpMod.render(cx), `sftp-item-a-${first}`).handlers["on_mouse_down:left"](null, cx);
    down(first);
    moveTo(100, 38);
    assert.deepEqual(plain(sftpMod.drag.names), [first], "from a name, every direction drags");
    assert.deepEqual(Array.from(collectText(findById(sftpMod.render(cx), "sftp-dragged"))), [first]);
    key("escape");
    assert.equal(sftpMod.drag, null, "Escape gives up a drag");

    key("a", { platform: true });
    assert.deepEqual(chosen(), names);
    key("escape");
    key("down");
    key("down", { shift: true });
    assert.deepEqual(chosen(), [first, second]);
    key("up");
    assert.deepEqual(chosen(), [first]);
    key("enter");
    assert.equal(sftpMod.renaming.name, first, "Enter renames");
    key("a", { platform: true });
    assert.deepEqual(chosen(), [first], "an input keeps its keys");
    key("escape");
    key("escape");

    key("left");
    await settle();
    assert.equal(sftpMod.panes.a.root, "/tmp", "left goes out of the folder");
    assert.deepEqual(chosen(), ["after-cd"], "and chooses it");
    sftpMod.panes.a.entries = [{ name: "after-cd", dir: true, size: 0 }];
    key("right");
    await settle();
    assert.equal(sftpMod.panes.a.root, "/tmp/after-cd", "right goes back in");

    calls.length = 0;
    findById(sftpMod.render(cx), "sftp-item-a-notes.txt").handlers["on_mouse_down:left"](null, cx);
    down("notes.txt");
    moveTo(300, 10);
    const over = (id, hovered) => findById(sftpMod.render(cx), id).handlers.on_hover(hovered, cx);
    const into = () => box.dropTarget(sftpMod)?.dir;
    const { entries } = sftpMod.panes.b;
    sftpMod.panes.b.entries = [{ name: "sub", dir: true, size: 0 }, { name: "file", dir: false, size: 1 }];
    over("sftp-drop-b", true);
    over("sftp-b-sub", true);
    assert.equal(into(), "/Users/me/sub", "over a folder, into it");
    over("sftp-b-sub", false);
    assert.equal(into(), "/Users/me", "off it again, into the folder shown");
    over("sftp-b-file", true);
    over("sftp-b-file", false);
    assert.equal(into(), "/Users/me", "also from a file to the blank below");
    over("sftp-drop-b", false);
    assert.equal(into(), undefined, "and nowhere once outside");
    sftpMod.panes.b.entries = entries;
    up("sftp-drop-b");
  }
  await settle();
  assert.equal(copies.length, 1, "dropping on Host B starts one copy");
  let { job, changed, resolve } = copies[0];
  assert.deepEqual(plain([job.src, job.names, job.dst]),
    [{ host: "judy", dir: "/tmp/after-cd" }, ["notes.txt"], { host: "mac-mini", dir: "/Users/me" }]);
  Object.assign(job, { state: "copying", done: 512, total: 1024, route: "relay", work: { dir: "/tmp/job" } });
  changed();
  assert.match(barText(), /^Copying notes\.txt to mac-mini \| 512 B of 1 K · via Local$/);
  assert.ok(findById(sftpMod.render(cx), "sftp-copy-progress"), "progress bar while copying");
  assert.equal(preferences["tendr.sftpCopy"].work.dir, "/tmp/job", "the running copy is remembered for the next panel");
  findById(sftpMod.render(cx), "sftp-drop-b").handlers.on_drop({ paths: ["/tmp/x"] }, cx);
  await settle();
  assert.equal(copies.length, 1, "no second copy while one runs");

  Object.assign(job, { work: null, differ: 2 });
  resolve("asking");
  await settle();
  assert.match(barText(), /^2 files are different \| in mac-mini:\/Users\/me$/);
  assert.equal(preferences["tendr.sftpCopy"], null, "a copy that is not running is not remembered");
  press("sftp-copy-keep");
  await settle();
  assert.equal(copies[1].job.existing, "keep");

  copies[1].reject(new Error("connection lost"));
  await settle();
  assert.match(barText(), /^Copy stopped \| connection lost$/);
  press("sftp-copy-retry");
  await settle();
  assert.equal(copies[2].job, job, "Continue takes the same copy");
  press("sftp-copy-cancel");
  await settle();
  assert.equal(job.cancelled, true, "Cancel reaches the engine");
  assert.match(barText(), /Stopping/);
  copies[2].resolve("cancelled");
  await settle();
  assert.equal(findById(sftpMod.render(cx), "sftp-copy-status"), null, "the bar goes away after cancelling");

  preferences["tendr.sftp.item-action"] = { slot: "b", name: "a.txt", names: ["a.txt", "b.txt"], action: "copy", seq: Date.now() };
  safeRender(sftpMod);
  await cx.sleep(0);
  await settle();
  const across = copies.pop();
  assert.deepEqual(plain([across.job.src, across.job.names, across.job.dst]),
    [{ host: "mac-mini", dir: "/Users/me" }, ["a.txt", "b.txt"], { host: "judy", dir: "/tmp/after-cd" }]);
  across.resolve("done");
  await settle();

  findById(sftpMod.render(cx), "sftp-drop-a").handlers.on_drop({ paths: ["/tmp/one.txt", "/tmp/two.txt", "/srv/three.txt"] }, cx);
  await settle();
  assert.equal(copies.length, 4);
  assert.deepEqual(plain([copies[3].job.src, copies[3].job.names, copies[3].job.dst]),
    [{ host: null, dir: "/tmp" }, ["one.txt", "two.txt"], { host: "judy", dir: "/tmp/after-cd" }]);
  copies[3].resolve("done");
  await settle();
  assert.deepEqual(plain([copies[4].job.src.dir, copies[4].job.names]), ["/srv", ["three.txt"]]);
  copies[4].resolve("done");
  await settle();
  assert.equal(sftpMod.copy, null);

  preferences["tendr.sftpCopy"] = { src: { host: null, dir: "/a" }, dst: { host: "judy", dir: "/b" }, names: ["big"], work: { dir: "/tmp/job2" } };
  const secondPanel = new box.Tendr();
  secondPanel.init({ view: "sftp" }, cx);
  await settle();
  assert.equal(copies[5].job.work.dir, "/tmp/job2");
  copies[5].job.work = null;
  copies[5].resolve("done");
  await settle();
  assert.equal(preferences["tendr.sftpCopy"], null);

  calls.length = 0;
  preferences["tendr.sftp.item-action"] = { slot: "a", name: "old-archived-file", dir: false, action: "archive", seq: Date.now() };
  const reloadedSftp = new box.Tendr();
  reloadedSftp.init({ view: "sftp" }, cx);
  reloadedSftp.render(cx);
  await drain();
  assert.equal(calls.some((x) => Array.isArray(x) && x[0] === "sh" && x[1]?.[2] === "sftp-archive"), false,
    "reloading SFTP must not replay stale persisted archive action");

  calls.length = 0;
  state.props = { view: "preview", host: null, path: "/home/user/notes.txt", name: "notes.txt", overlay: "ov-prev" };
  const localPreview = new box.Tendr();
  localPreview.init(state.props, cx);
  await drain();
  assert.equal(editors.at(-1).opts.readonly, false, "normal file opens editable");
  assert.equal(findById(localPreview.render(cx), "preview-dirty"), null, "dirty dot hidden when clean");
  editors.at(-1).set_value("hello updated\n");
  editors.at(-1).emit("change", cx);
  assert.equal(localPreview.preview.body.dirty, true, "editing marks preview dirty");
  const dirtyTree = localPreview.render(cx);
  assert.ok(findById(dirtyTree, "preview-dirty"), "dirty dot visible left of filename when modified");
  assert.equal(findById(dirtyTree, "preview-save"), null, "no Save button rendered");
  dirtyTree.handlers.on_key_down({ key: "s", modifiers: { platform: true } }, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "writeTextFile" && x[1] === "/home/user/notes.txt" && x[2] === "hello updated\n" && x[3] === "hello\n"),
    "Cmd+S writes local file with optimistic expected text");
  assert.equal(localPreview.preview.body.dirty, false, "saving clears dirty state");

  calls.length = 0;
  state.props = { view: "preview", host: "judy", path: "/srv/app.js", name: "app.js", overlay: "ov-prev-r" };
  const remotePreview = new box.Tendr();
  remotePreview.init(state.props, cx);
  await drain();
  editors.at(-1).set_value("console.log(1);\n");
  editors.at(-1).emit("change", cx);
  const remoteTree = remotePreview.render(cx);
  remoteTree.handlers.on_key_down({ key: "s", modifiers: { control: true } }, cx);
  await drain();
  assert.ok(calls.some((x) => x[0] === "writeTextFile" && x[2] === "console.log(1);\n"), "remote save hands over the new text");
  assert.ok(calls.some((x) => x[0] === "sh" && x[1][2] === "sftp-save" && x[1].includes("judy")), "remote save goes through one ssh command");
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "rm" && x[1][0] === "-rf"),
    "remote save removes its temp files");
  assert.equal(remotePreview.preview.body.dirty, false, "remote save clears dirty state");
  preferences["tendr.launcher.last-action"] = "vscode";
  const editorBtn = findById(remotePreview.render(cx), "preview-open-editor");
  assert.equal(editorBtn.kids[0].icon, "mods/tendr/icons/vscode.svg", "preview editor aligns with shell launcher (VS Code)");
  editorBtn.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "code" && x[1][1] === "ssh-remote+judy" && x[1][2] === "/srv/app.js"),
    "left-clicking editor button opens remote file in VS Code");
  calls.length = 0;
  assert.equal(editorBtn.handlers["on_mouse_down:right"], undefined, "no quick setting on the preview button");
  preferences["tendr.launcher.last-action"] = "zed";
  const zedBtn = findById(remotePreview.render(cx), "preview-open-editor");
  assert.equal(zedBtn.kids[0].icon, "mods/tendr/icons/zed.svg", "button icon updates to Zed");
  zedBtn.handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "zed" && x[1][0] === "ssh://judy/srv/app.js"),
    "left-clicking switched editor button opens remote file in Zed");

  state.spaces = [{ id: "s1", name: "x", folder: "/home/user/project", machine: null, active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }];
  state.panes = [{ pane: "p1", tab: "t1", terminal: "term-1", cwd: "/home/user/project", focused: true }];
  state.focused = { space: "s1", pane: "p1", cwd: "/home/user/project", terminal: "term-1" };
  state.props = { view: "sidebar" };
  stored.set("sidebar.tab", "files");
  preferences["tendr.launcher.last-action"] = "zed";
  const filesMod = new box.Tendr();
  filesMod.init(state.props, cx);
  safeRender(filesMod);
  await drain();
  const filesTree = filesMod.render(cx);
  const readmeRow = findById(filesTree, "file-README.md");
  const srcRow = findById(filesTree, "file-src");
  assert.ok(readmeRow && srcRow, "files panel renders listed files and folders");

  calls.length = 0;
  readmeRow.handlers["on_mouse_down:right"]({ position: { x: 640, y: 215 } }, cx);
  const filesMenuOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "launcher-menu");
  assert.ok(filesMenuOverlay, "right-clicking a file opens shared launcher-menu overlay");
  assert.deepEqual({ x: filesMenuOverlay[1].at?.x, y: filesMenuOverlay[1].at?.y }, { x: 640, y: 215 }, "files panel popup follows mouse coordinates");
  assert.deepEqual(filesMenuOverlay[1].props, {
    view: "launcher-menu",
    path: "/home/user/project/README.md",
    machine: null,
    isDir: false,
  });

  state.props = { ...filesMenuOverlay[1].props, overlay: "overlay-files-1" };
  const filesMenu = filesMod.render(cx);
  calls.length = 0;
  assert.deepEqual(collectText(filesMenu), ["Open in Zed"], "only the app chosen in Settings is offered");
  findById(filesMenu, "launcher-open").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "zed" && x[1][0] === "/home/user/project/README.md"),
    "clicking Open in Zed on a file launches zed with that file path");
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "close" && x[1] === "overlay-files-1"));
  assert.equal(preferences["tendr.launcher.last-action"], "zed", "launching never changes the setting");

  calls.length = 0;
  preferences["tendr.launcher.last-action"] = "finder";
  findById(filesMod.render(cx), "launcher-open").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "xdg-open" && x[1][0] === "/home/user/project"),
    "clicking Open in File Manager on a local file opens its parent folder on Linux");

  calls.length = 0;
  srcRow.handlers["on_mouse_down:right"](null, cx);
  const dirMenuOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "launcher-menu");
  assert.equal(dirMenuOverlay[1].props.isDir, true, "right-clicking a folder marks isDir:true");
  state.props = { ...dirMenuOverlay[1].props, overlay: "overlay-files-dir" };
  calls.length = 0;
  findById(filesMod.render(cx), "launcher-open").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "xdg-open" && x[1][0] === "/home/user/project/src"),
    "clicking Open in File Manager on a local folder opens that folder");

  {
    const made = [];
    let finish = null;
    box.PREVIEWERS.unshift({
      id: "fake",
      matches: (file) => file.name.endsWith(".fake"),
      open: async (file, options) => {
        const body = { file, options: plain(options), released: 0, render: () => { const n = node("fake"); n.nodeId = "fake-body"; return n; } };
        made.push(body);
        options.onClose(() => { body.released += 1; });
        if (file.name === "slow.fake") await new Promise((resolve) => { finish = resolve; });
        return body;
      },
    });
    const at = (view, mod) => { state.props = { view }; return safeRender(mod); };
    const viewer = new box.Tendr();
    viewer.init({ view: "viewer" }, cx);
    const entries = filesMod.files.entries.get("");
    entries.push(...["a.fake", "slow.fake", "notes.txt", "w.xyz"].map((name) => ({ name, dir: false })));
    filesMod.files.treeVersion += 1;
    const pick = async (id) => {
      findById(at("sidebar", filesMod), id).handlers.on_click(null, cx);
      at("tabs", tabsMod);
      at("viewer", viewer);
      await drain();
    };
    await pick("file-a.fake");
    assert.ok(findById(at("viewer", viewer), "fake-body"), "a click on a file shows it on the right");
    assert.equal(panel.hidden, false);
    assert.equal(findById(at("sidebar", filesMod), "file-a.fake").bgColor, box.theme().selected);
    assert.deepEqual(plain(made[0].file), { host: null, path: "/home/user/project/a.fake", name: "a.fake" });
    assert.ok(!made[0].options.editable, "Files only reads");
    const home = state.spaces;
    state.spaces = [{ ...home[0], active: false }, { id: "s2", name: "x", folder: "/srv", machine: null, active: true, tabs: [] }];
    at("tabs", tabsMod);
    assert.equal(panel.hidden, true, "another space has its own choice");
    state.spaces = home;
    at("tabs", tabsMod);
    assert.equal(panel.hidden, false, "and this one is back with it");
    findById(at("viewer", viewer), "viewer-close").handlers.on_click(null, cx);
    at("tabs", tabsMod);
    at("viewer", viewer);
    assert.deepEqual([panel.hidden, made[0].released], [true, 1], "× closes the panel and releases the preview");
    await pick("file-w.xyz");
    calls.length = 0;
    findById(at("viewer", viewer), "preview-open-editor").handlers.on_click(null, cx);
    await drain();
    assert.ok(calls.some((x) => JSON.stringify(x).includes("ovito") && JSON.stringify(x).includes("/home/user/project/w.xyz")), "Files opens a structure in OVITO too");
    await pick("file-slow.fake");
    await pick("file-notes.txt");
    assert.equal(made[1].released, 1, "a preview left while loading is released at once");
    finish();
    await drain();
    assert.equal(findById(at("viewer", viewer), "fake-body"), null, "and does not show up later");
    assert.equal(editors.at(-1).opts.readonly, true, "text falls through to the text previewer, read-only in Files");

    state.git = {
      "rev-parse": "/home/user/project\n",
      status: " M src/a.js\0?? new.txt\0",
      numstat: "2\t1\tsrc/a.js\0",
      diff: "diff --git a/src/a.js b/src/a.js\n@@ -1,2 +1,3 @@\n one\n-two\n+2\n+3\n",
    };
    findById(at("sidebar", filesMod), "sidebar-tab-changes").handlers.on_click(null, cx);
    at("sidebar", filesMod);
    await drain();
    assert.ok(findById(at("sidebar", filesMod), "change-new.txt"));
    assert.ok(!calls.some((x) => x[0] === "git" && x[1].includes("--no-ext-diff")), "no diff is read before a file is chosen");
    await pick("change-src/a.js");
    const diff = at("viewer", viewer);
    assert.equal(editors.at(-1).released, true, "the diff takes the place of the file");
    assert.ok(findById(diff, "diff-x") && ["a.js", "src", "+2", "−1"].every((text) => collectText(diff).includes(text)));
    assert.deepEqual(plain(viewer.diff.rows.map((row) => row.kind + row.text)), ["@@@ -1,2 +1,3 @@", " one", "-two", "+2", "+3"]);
    const { changes } = filesMod;
    changes.message = "fix";
    for (let i = 0; i < 4; i++) {
      at("sidebar", filesMod);
      await drain();
    }
    calls.length = 0;
    findById(at("sidebar", filesMod), "commit").handlers.on_click(null, cx);
    await drain();
    assert.deepEqual(plain(calls.filter((x) => x[0] === "git" && ["add", "commit"].includes(x[1][0])).map((x) => x[1])), [["add", "-A"], ["commit", "-m", "fix"]]);
    at("tabs", tabsMod);
    assert.equal(panel.hidden, true, "a commit closes the diff it took");
    for (const hidden of [false, true]) {
      findById(at("sidebar", filesMod), "change-src/a.js").handlers.on_click(null, cx);
      at("tabs", tabsMod);
      assert.equal(panel.hidden, hidden, "a click on a row opens it, a second one closes it");
    }
    state.git = null;
    viewer.close();

    state.props = { view: "preview", host: "judy", path: "/srv/b.fake", name: "b.fake", overlay: "ov-fake" };
    const dialog = new box.Tendr();
    dialog.init(state.props, cx);
    assert.ok(collectText(dialog.render(cx)).includes("Loading file…"));
    await drain();
    assert.ok(findById(dialog.render(cx), "fake-body"), "the dialog SFTP opens shows the same previewer");
    assert.equal(made[2].file.host, "judy");
    dialog.render(cx).handlers.on_key_down({ key: "s", modifiers: { platform: true } }, cx);
    dialog.close();
    assert.equal(made[2].released, 1, "closing the dialog releases the preview");
    box.PREVIEWERS.shift();

    const picture = async (host, name) => {
      calls.length = 0;
      state.props = { view: "preview", host, path: `/srv/${name}`, name, overlay: "ov-pic" };
      const view = new box.Tendr();
      view.init(state.props, cx);
      await drain();
      return view;
    };
    const imageIn = (n) => (n?.kind === "image" ? n : (n?.kids ?? []).map(imageIn).find(Boolean));
    const ran = (tag) => calls.find((x) => x[0] === "sh" && x[1]?.includes(tag));
    state.head = " 89 50 4e 47 0d 0a 1a 0a 00 00 00 0d\n";
    const here = await picture(null, "a.PNG");
    const shown = imageIn(here.render(cx)).src;
    assert.match(shown, /^layouts\/\.tendr-preview\/[\w-]+\.PNG$/, "the picture is drawn from a folder Herdr can read and watches");
    const full = `/home/user/.config/herdr-app/${shown}`;
    assert.equal(ran("bring")[1].at(-1), full, "a file on this computer is linked there");
    here.close();
    assert.ok(full.startsWith(ran("preview-free")[1].at(-1)), "and removed when the preview closes");
    const there = await picture("judy", "b.jpg");
    assert.ok(ran("to-file")[1].includes("judy"), "one on another host is fetched over ssh");
    assert.ok(ran("to-file")[1].at(-1).includes("libwebp"), "made smaller there first");
    await picture("judy", "b.svg");
    assert.ok(!ran("to-file")[1].at(-1).includes("libwebp"), "a drawing is sent as it is");
    assert.notEqual(imageIn(there.render(cx)).src, shown, "under a name of its own");
    state.head = " 47 49 46 38 39 61\n";
    const still = await picture("judy", "c.mp4");
    assert.ok(ran("to-file")[1].includes("judy") && ran("to-file")[1].at(-1).includes("ffmpeg"), "a video becomes a picture on its own host");
    assert.ok(imageIn(still.render(cx)));
    state.head = " 89 50 4e 47\n";
    const pdf = "d.pdf", quick = () => calls.find((x) => x[0] === "qlmanage");
    await picture(null, pdf);
    assert.equal(quick(), undefined, "Quick Look is asked on macOS only");
    const knownWindow = box.window;
    box.window = () => null;
    assert.ok((await picture(null, "early.txt")).preview.body, "files open before Herdr has told about its window");
    box.window = knownWindow;
    state.platform = "macos";
    assert.match(imageIn((await picture(null, pdf)).render(cx)).src, /\.pdf\.png$/, "and its picture is the one shown");
    assert.ok(quick());
    state.platform = "linux";
    state.head = " 76 65 72 73 69 6f 6e 20 68 74 74 70\n";
    const pointer = await picture(null, "lfs.png");
    assert.ok(collectText(pointer.render(cx)).includes("This file cannot be shown as a picture"), "a file that only has the name of a picture says so");
    assert.equal(imageIn(pointer.render(cx)), undefined);

    const scenes = [];
    box.Scene3DState = () => {
      const s = { set: (shown) => { s.shown = shown; }, look: (id) => { s.name = id; }, view: () => s.name ?? null, release: () => { s.released = true; } };
      scenes.push(s);
      return s;
    };
    box.Scene3D = function () { return node("scene3d"); };
    const sliders = [];
    box.SliderState = { new: (o) => { const s = { o, at: o.value, set_value: (v) => { s.at = v; }, on: (_n, f) => { s.change = f; }, release: () => { s.released = true; } }; sliders.push(s); return s; } };
    for (const part of ["Slider", "SliderTrack", "SliderIndicator", "SliderThumb"]) box[part] = { new: () => node(part) };
    const on = (view, id, event = "on_click", e = null) => findById(view.render(cx), id).handlers[event](e, cx);
    const shows = (view, text) => collectText(view.render(cx)).includes(text);
    const modeActive = (view) => view.preview.as.id === "text" ? "Text" : view.preview.as.label;
    const switchMode = async (view, id) => { on(view, `preview-mode-${id}`); await drain(); };
    state.text = "3\nstep\nO 0 0 0\nH .76 .59 0\nH -.76 .59 0\n".repeat(9);
    const atoms = await picture("judy", "w.xyz");
    const scene = () => findById(atoms.render(cx), "structure-scene");
    assert.deepEqual([modeActive(atoms), scene(), findById(atoms.render(cx), "preview-style")], ["Text", null, null], "a structure opens as text without 3D style button");
    atoms.preview.body.dirty = true;
    calls.length = 0;
    atoms.render(cx).handlers.on_key_down({ key: "escape", modifiers: {} }, cx);
    assert.equal(calls.some((x) => x[0] === "close"), false, "Escape with unsaved edits does not silently close preview");
    assert.ok(findById(atoms.render(cx), "preview-unsaved-bar"), "shows unsaved changes confirmation bar");
    on(atoms, "preview-cancel-close");
    assert.equal(findById(atoms.render(cx), "preview-unsaved-bar"), null, "Cancel dismisses unsaved confirmation bar");
    atoms.preview.body.dirty = false;
    await switchMode(atoms, "structure");
    assert.equal(modeActive(atoms), "3D");
    assert.ok(findById(atoms.render(cx), "preview-style"), "3D mode reveals dedicated display style button");
    scene().handlers.on_size_change({ width: 400, height: 300 }, cx);
    const count = () => { atoms.render(cx); const { balls, rods } = scenes[0].shown; return [balls.at.length / 3, rods.color.length]; };
    assert.deepEqual(count(), [3, 0], "three atoms, as in OVITO without bonds");

    calls.length = 0;
    on(atoms, "preview-style", "on_mouse_down:left", { position: { x: 10, y: 10 } });
    const kept = state.props;
    state.props = { ...calls.find((x) => x[0] === "overlay")[1].props, overlay: "ov-style" };
    const styles = new box.Tendr();
    styles.init(state.props, cx);
    assert.deepEqual(collectText(styles.render(cx)), ["Spheres (OVITO)", "Ball and stick"]);
    on(styles, "structure-style-sticks");
    state.props = kept;
    const { sleep } = cx;
    let wake;
    cx.sleep = () => new Promise((done) => { wake = done; });
    count();
    for (let i = 0; i < 20; i++) await null;
    assert.deepEqual(count(), [3, 0], "the bonds are not looked for while it draws, which has 50 ms");
    cx.sleep = sleep;
    wake();
    await drain();
    assert.deepEqual(count(), [3, 4], "but right after");

    on(atoms, "structure-next");
    await drain();
    assert.deepEqual([shows(atoms, "2 / 9"), sliders[0].at, count()], [true, 2, [3, 4]]);
    for (const v of [4, 5, 8]) sliders[0].change(v, cx);
    await drain();
    assert.ok(shows(atoms, "8 / 9"), "dragging the slider ends on the last step asked for");

    on(atoms, "structure-view");
    on(atoms, "structure-view-top");
    assert.deepEqual([scenes[0].name, shows(atoms, "Top"), shows(atoms, "Reset")], ["top", true, false]);
    scenes[0].name = null;
    assert.ok(shows(atoms, "Ortho"));

    calls.length = 0;
    on(atoms, "preview-open-editor");
    await drain();
    assert.equal(ran("ovito")[1].at(-1), "sftp://judy/srv/w.xyz", "OVITO fetches a remote file itself");
    on(atoms, "preview-open-editor", "on_mouse_down:right", { position: { x: 5, y: 6 } });
    assert.equal(calls.find((x) => x[0] === "overlay")[1].props.view, "launcher-menu", "the chosen app is on its right-click menu");
    calls.length = 0;
    await switchMode(atoms, "text");
    assert.ok(scenes[0].released && sliders[0].released, "what 3D needed is freed");
    assert.deepEqual([modeActive(atoms), editors.at(-1).opts.readonly], ["Text", false]);
    atoms.preview.body.dirty = true;
    await switchMode(atoms, "structure");
    assert.equal(modeActive(atoms), "Text", "unsaved text is not thrown away");

    state.text = "not a structure\n";
    const broken = await picture("judy", "POSCAR");
    await switchMode(broken, "structure");
    assert.ok(modeActive(broken) === "Text" && calls.some((x) => x[0] === "notify"), "and it says why");
    const drawing = await picture(null, "logo.svg");
    assert.deepEqual([modeActive(drawing), Boolean(imageIn(drawing.render(cx)))], ["Picture", true]);
    await switchMode(drawing, "text");
    assert.equal(modeActive(drawing), "Text");
    assert.equal(findById((await picture("judy", "notes.txt")).render(cx), "preview-bar"), null, "other files have no bar");
    state.platform = "macos";
    calls.length = 0;
    state.props = { view: "launcher-menu", path: "/tmp/水 #1.cif", machine: "judy", isDir: false, overlay: "ov-menu" };
    const menu = new box.Tendr();
    menu.init(state.props, cx);
    assert.deepEqual(collectText(menu.render(cx)), ["Open in OVITO", "Open in Finder"]);
    findById(menu.render(cx), "launcher-ovito").handlers.on_click(null, cx);
    await drain();
    assert.deepEqual(plain(calls.find((x) => x[0] === "open")[1]), ["-n", "-a", "Ovito", "--args", "sftp://judy/tmp/%E6%B0%B4%20%231.cif"]);
    state.props = { ...state.props, path: "/tmp/a.md" };
    assert.equal(findById(menu.render(cx), "launcher-ovito"), null);
    state.platform = "linux";
  }

  state.spaces = [{ id: "s2", name: "x", folder: "/srv/app", machine: "gpu-server", active: true, tabs: [{ id: "t2", name: "tb2", active: true }] }];
  state.panes = [{ pane: "p2", tab: "t2", terminal: "gpu-server/t2", cwd: "/srv/app", focused: true }];
  state.focused = { space: "s2", pane: "p2", cwd: "/srv/app", terminal: "gpu-server/t2" };
  state.props = { view: "sidebar" };
  findById(safeRender(filesMod), "sidebar-tab-files").handlers.on_click(null, cx);
  filesMod.render(cx);
  await drain();
  const remoteFilesTree = filesMod.render(cx);
  calls.length = 0;
  findById(remoteFilesTree, "file-README.md").handlers["on_mouse_down:right"](null, cx);
  const remoteMenuOverlay = calls.find((x) => x[0] === "overlay" && x[1].props?.view === "launcher-menu");
  assert.equal(remoteMenuOverlay[1].props.machine, "gpu-server");
  state.props = { ...remoteMenuOverlay[1].props, overlay: "overlay-files-remote" };
  calls.length = 0;
  preferences["tendr.launcher.last-action"] = "vscode";
  findById(filesMod.render(cx), "launcher-open").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "code" && x[1][1] === "ssh-remote+gpu-server" && x[1][2] === "/srv/app/README.md"),
    "remote file Open in VS Code uses ssh-remote+<machine>");
  calls.length = 0;
  preferences["tendr.launcher.last-action"] = "finder";
  findById(filesMod.render(cx), "launcher-open").handlers.on_click(null, cx);
  await drain();
  assert.ok(calls.some((x) => Array.isArray(x) && x[0] === "notify" && x[1].title === "Remote file"),
    "remote file Open in File Manager warns user");
  await filesMod.close();

  function walkJsFiles(dir, out = []) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walkJsFiles(full, out);
      else if (ent.isFile() && ent.name.endsWith(".js")) out.push(full);
    }
    return out;
  }
  for (const [dir, above] of [["lib", /from "\.\.\//], ["preview", /from "\.\.\/(?!lib\/|vendor\/)/]]) {
    for (const file of walkJsFiles(path.join(modDir, dir))) {
      assert.doesNotMatch(fs.readFileSync(file, "utf8"), above, `${path.relative(root, file)} imports from a layer above it`);
    }
  }
  const popupBoundary = path.join(modDir, "lib/popup.js");
  for (const jsFile of walkJsFiles(modDir)) {
    if (jsFile === popupBoundary) continue;
    const src = fs.readFileSync(jsFile, "utf8");
    assert.equal(/kind\s*:\s*["']popup["']/.test(src), false,
      `${path.relative(root, jsFile)} must use openPointerPopup() from lib/popup.js instead of raw kind:"popup"`);
    assert.equal(/at\s*:\s*["']pointer["']/.test(src), false,
      `${path.relative(root, jsFile)} must not hardcode at:"pointer"; forward the mouse event to openPointerPopup()`);
  }

  const chatApi = box.chatApi;
  assert.equal(chatApi.tint("#ffffff18", "66"), "#ffffff66", "the new share takes the place of the old");
  assert.equal(chatApi.stripMachinePrefix("judy/t7", "judy"), "t7");
  assert.equal(chatApi.hostBridgePrefix("chlo@judy.lan"), "/hosts/chlo%40judy.lan");
  assert.equal(chatApi.hostBridgePrefix(null), "");
  assert.equal(chatApi.pickHerdrCoreMux({ muxes: [{ id: "herdr:default", kind: "herdr", running: true }, { id: "hc", kind: "hc", running: true }] }), "hc");
  assert.equal(chatApi.normalizeChatSource("agy"), "antigravity");
  assert.equal(chatApi.normalizeChatSource("code"), "codex");
  assert.equal(chatApi.normalizeChatSource("claude-code"), "claude");
  assert.equal(chatApi.getAgentCapabilities("claude").tier, "primary");
  assert.equal(chatApi.getAgentCapabilities("agy").approvals, true);
  assert.equal(chatApi.getAgentCapabilities("agy").questions, false);
  assert.equal(chatApi.getAgentCapabilities("unknown-agent").tier, "generic");

  const wsTree = {
    groups: [{
      id: "g1", name: "herdr-mods",
      children: [{
        id: "tab-1",
        panes: [
          { id: "t7", agent: "claude", agentSession: "sess-1", title: "Fix chat", model: "opus", agentStatus: "idle", cwd: "/repo" },
          { id: "t8", agent: "agy", agentSession: "sess-2", title: "Review PR", cwd: "/other" },
        ],
      }],
    }],
  };
  const flatAgents = chatApi.flattenWorkspaceAgents(wsTree);
  assert.equal(flatAgents.length, 2);
  assert.equal(chatApi.resolveWorkspaceAgent(flatAgents, { terminal: "t7" }).sessionId, "sess-1");
  assert.equal(chatApi.resolveWorkspaceAgent(flatAgents, { machine: "judy", terminal: "judy/t7" }).sessionId, "sess-1",
    "matches remote Herdr terminal judy/t7 against bare remote pane id t7");
  assert.equal(chatApi.resolveWorkspaceAgent(flatAgents, { cwd: "/other", app: "antigravity" }).sessionId, "sess-2");

  const tabSessionTree = {
    groups: [{
      name: "scratch",
      children: [{
        id: "tb-codex",
        agent: "codex",
        sessionId: "019d-tab-session",
        cwd: "/home/chlo/scratch",
        panes: [{ id: "t4x", agent: "codex" }],
      }],
    }],
  };
  const tabFlat = chatApi.flattenWorkspaceAgents(tabSessionTree);
  assert.equal(chatApi.resolveWorkspaceAgent(tabFlat, { machine: "judy", terminal: "judy/t4x" }).sessionId, "019d-tab-session",
    "single-pane tab propagates sessionId onto pane t4x");

  const pendingWs = chatApi.flattenWorkspaceAgents({
    groups: [{
      name: "scratch",
      children: [{ id: "tb1", cwd: "/scratch", panes: [{ id: "t4x", agent: "codex", cwd: "/scratch" }] }],
    }],
  });
  const inboxReadySamePane = chatApi.flattenInboxAgents({
    items: [{ source: "codex", sessionId: "019d-inbox-codex", paneId: "t4x", cwd: "/scratch", title: "Codex work" }],
  });
  const mergedCodex = chatApi.mergeAgentSessions(pendingWs, inboxReadySamePane);
  assert.equal(mergedCodex.length, 1, "inbox session with matching paneId upgrades hook-pending workspace entry in place");
  assert.equal(chatApi.resolveWorkspaceAgent(mergedCodex, { machine: "judy", terminal: "judy/t4x", cwd: "/scratch", app: "codex" }).sessionId, "019d-inbox-codex");
  const inboxOtherPane = chatApi.flattenInboxAgents({
    items: [{ source: "codex", sessionId: "019d-older-session", cwd: "/scratch", title: "Older work" }],
  });
  const mergedIsolated = chatApi.mergeAgentSessions(pendingWs, inboxOtherPane);
  assert.equal(mergedIsolated.length, 2, "cwd-only inbox session stays separate from fresh pending pane");
  assert.equal(
    chatApi.resolveWorkspaceAgent(mergedIsolated, { machine: "judy", terminal: "judy/t4x", tab: "tb1", cwd: "/scratch", app: "codex" }).sessionId,
    "",
    "focused fresh pane keeps its own pending entry rather than hijacking older same-cwd session",
  );

  assert.equal(chatApi.extractCodexPaneThreadTitle("Respond to greeting | scratch", "/home/chlo/Documents/scratch"), "Respond to greeting");
  assert.equal(chatApi.extractCodexPaneThreadTitle("scratch", "/home/chlo/Documents/scratch"), "");
  const parsedIdx = chatApi.parseCodexSessionIndex([
    JSON.stringify({ id: "old-id", thread_name: "Other", updated_at: "2026-12-06T12:00:00Z" }),
    JSON.stringify({ id: "01a24eeb-56b7-7242-87a7-febab44cbdac", thread_name: "Respond to greeting", updated_at: "2026-12-07T05:19:17Z" }),
  ].join("\n"));
  assert.equal(
    chatApi.matchCodexSessionFromIndex(parsedIdx, { title: "Respond to greeting | scratch", cwd: "/home/chlo/Documents/scratch" }).sessionId,
    "01a24eeb-56b7-7242-87a7-febab44cbdac",
    "matches unbound Codex pane by exact thread title in session_index.jsonl",
  );
  const rolloutMeta = chatApi.parseCodexRolloutMeta(JSON.stringify({
    type: "session_meta",
    payload: { id: "01a24eeb-56b7-7242-87a7-febab44cbdac", cwd: "/home/chlo/Documents/scratch", timestamp: "2026-12-07T05:12:55Z" },
  }));
  assert.equal(rolloutMeta.id, "01a24eeb-56b7-7242-87a7-febab44cbdac");
  assert.equal(
    chatApi.matchCodexRolloutForPane(
      [{ id: "01a24eeb-56b7-7242-87a7-febab44cbdac", cwd: "/home/chlo/Documents/scratch", mtimeMs: 1796620757382 }],
      { cwd: "/home/chlo/Documents/scratch", statusChangedAt: 1796620757.442 },
    ).sessionId,
    "01a24eeb-56b7-7242-87a7-febab44cbdac",
    "matches fresh unbound Codex rollout by cwd and statusChangedAt proximity",
  );
  assert.equal(
    chatApi.matchCodexRolloutForPane(
      [{ id: "stale-yesterday", cwd: "/home/chlo/Documents/scratch", mtimeMs: 1796500000000 }],
      { cwd: "/home/chlo/Documents/scratch", statusChangedAt: 1796620757.442 },
    ),
    null,
    "never attaches a stale yesterday rollout to a fresh untouched Codex pane",
  );

  let ts = chatApi.createEmptyTranscriptState();
  ts = chatApi.applyTranscriptFrame(ts, {
    type: "snapshot", rev: 1, status: "live", hasMore: true, modelName: "opus",
    messages: [{ id: "m1", kind: "user-text", text: "hi" }],
    etags: ["e1"],
  });
  ts = chatApi.applyTranscriptFrame(ts, {
    type: "patch", rev: 2,
    upsert: [{ after: "m1", message: { id: "m2", kind: "agent-text", text: "hello" }, etag: "e2" }],
  });
  ts = chatApi.applyTranscriptFrame(ts, {
    type: "older", rev: 3, hasMore: false,
    messages: [{ id: "m0", kind: "user-text", text: "earlier" }],
    etags: ["e0"],
  });
  assert.deepEqual(Array.from(ts.messages, (m) => m.id), ["m0", "m1", "m2"]);
  assert.equal(ts.hasMore, false);
  const echo = chatApi.createLocalEcho("hi");
  assert.equal(chatApi.reconcileLocalEchoes([echo], ts.messages).length, 0, "matching user-text drops local echo");

  const rawTools = [
    { id: "r1", kind: "tool-call", tool: { name: "Read", state: "done", input: { file_path: "a.js" } } },
    { id: "r2", kind: "tool-call", tool: { name: "Edit", state: "done", input: { file_path: "a.js", old_string: "a", new_string: "b" } } },
    { id: "b1", kind: "tool-call", tool: { name: "Bash", state: "done", input: { command: "echo 1" } } },
    { id: "b2", kind: "tool-call", tool: { name: "Bash", state: "error", input: { command: "false" } } },
  ];
  assert.deepEqual(Array.from(chatApi.groupChatItems(rawTools, "compact"), (x) => x.kind), ["file-group", "bash-group"]);
  assert.equal(chatApi.groupChatItems(rawTools, "all").length, 4);
  assert.equal(chatApi.groupChatItems(rawTools, "zen").length, 1, "zen keeps failed/running tool calls");
  assert.deepEqual(JSON.parse(JSON.stringify(chatApi.extractToolDiff(rawTools[1]))), [{ kind: "del", text: "a" }, { kind: "add", text: "b" }]);

  assert.deepEqual(JSON.parse(JSON.stringify(chatApi.detectComposerTrigger("/comp"))), { kind: "commands", prefix: "/", query: "comp", start: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(chatApi.detectComposerTrigger("edit @tendr"))), { kind: "files", prefix: "@", query: "tendr", start: 5 });

  state.props = { view: "tabs" };
  const tabBarForChat = new box.Tendr();
  tabBarForChat.init(state.props, cx);
  const tabTree = safeRender(tabBarForChat);
  assert.equal(findById(tabTree, "surface-toggle"), null, "Term|Chat switch must not be in tab bar");

  state.spaces = [{ id: "s1", name: "x", folder: "/repo", machine: "judy", active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }];
  state.panes = [{
    pane: "p1", terminal: "judy/t7", tab: "t1", title: "claude", cwd: "/repo", branch: "main",
    status: "idle", app: "claude-code", program: { key: "claude", name: "Claude Code", shell: false, agent: true, icon: null, tint: false },
    focused: true, zoomed: false, movable: true,
  }];
  state.props = { view: "pane", pane: "p1", terminal: "judy/t7" };
  preferences[chatApi.CHAT_DETECTED_KEY] = { host: "judy", status: "offline", sessions: [] };
  const paneNoDetect = new box.Tendr();
  paneNoDetect.init(state.props, cx);
  assert.equal(findById(safeRender(paneNoDetect), "ph-chat-p1"), null, "hides Chat button when moshi-hook has not detected session");

  preferences[chatApi.CHAT_DETECTED_KEY] = { host: "judy", status: "connected", sessions: pendingWs };
  state.panes = [{ pane: "p1", tab: "tb1", terminal: "judy/t4x", cwd: "/scratch", app: "codex", program: { name: "Codex", key: "codex", agent: true } }];
  const paneFreshCodex = new box.Tendr();
  paneFreshCodex.init(state.props, cx);
  assert.ok(findById(safeRender(paneFreshCodex), "ph-chat-p1"), "shows Chat button for brand-new Codex pane before first prompt");

  state.panes = [{ pane: "p1", tab: "t1", terminal: "judy/t7", cwd: "/repo", app: "claude", program: { name: "Claude", key: "claude", agent: true } }];
  preferences[chatApi.CHAT_DETECTED_KEY] = { host: "judy", status: "connected", sessions: flatAgents };
  const paneWithDetect = safeRender(paneNoDetect);
  const phChatBtn = findById(paneWithDetect, "ph-chat-p1");
  assert.ok(phChatBtn, "shows Chat button at top-right of pane header once moshi-hook detects live session");
  phChatBtn.handlers.on_click(null, cx);
  assert.equal(mainSurface.active, "chat-surface", "clicking pane Chat button flips main-surface to chat-surface");

  state.spaces = [{ id: "s0", name: "x", folder: "/a", machine: "ileqm", active: true, tabs: [{ id: "t0", name: "tb1", active: true }] }];
  state.props = { view: "chat" };
  const chatView = new box.Tendr();
  chatView.init(state.props, cx);
  await drain();
  safeRender(chatView);
  assert.equal(chatView.chat.connectedHost, "ileqm");
  state.spaces = [{ id: "s1", name: "x", folder: "/repo", machine: "judy", active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }];
  const offlineTree = safeRender(chatView);
  assert.equal(chatView.chat.connectedHost, "judy", "switching active space immediately retargets host from ileqm to judy without render crash");

  const demoBtn = findById(offlineTree, "chat-empty-demo");
  assert.ok(demoBtn, "offline state offers Preview Demo button");
  demoBtn.handlers.on_click(null, cx);
  const demoTree = safeRender(chatView);
  assert.ok(findById(demoTree, "chat-switch-term"), "top-right Term button present in Chat View header");
  assert.ok(findById(demoTree, "chat-more-btn"), "quiet ⋯ popup trigger present in Chat View header");
  assert.equal(findById(demoTree, "chat-more-menu"), null, "⋯ menu is never rendered inline shifting layout");
  assert.ok(findById(demoTree, "chat-minimap-rail"), "renders right-edge prompt minimap rail");
  assert.equal(findById(demoTree, "chat-toc-panel"), null, "no layout-shifting TOC side drawer");
  const chatFeedNode = findById(demoTree, "chat-feed");
  assert.ok(chatFeedNode.methods.includes("overflow_y_scroll"), "chat-feed scrolls vertically without native scrollbar");
  assert.ok(!chatFeedNode.methods.includes("overflow_y_scrollbar"), "no double scrollbar on chat-feed");
  assert.ok(findById(demoTree, "card-demo-todo"), "renders TodoWrite checklist card");
  assert.ok(findById(demoTree, "card-file-group:demo-t1:2"), "consecutive Read+Edit collapse into a file-group card");
  assert.ok(findById(demoTree, "diff-demo-t2-0"), "newest diff card is auto-expanded by default");
  assert.ok(findById(demoTree, "chat-approval-bar"), "sample approval bar renders above composer");

  findById(demoTree, "hdr-demo-t3").handlers.on_click(null, cx);
  const bashOpenTree = safeRender(chatView);
  const bashBody = findById(bashOpenTree, "tool-body-demo-t3");
  assert.ok(bashBody, "expanding Bash tool renders tool-body-demo-t3");
  assert.equal(bashBody.kind, "v_flex", "Bash tool body stays v_flex (never replaced by h_flex)");
  assert.ok(findById(bashBody, "tool-cmd-demo-t3"), "Bash command row is a child of v_flex body");
  assert.ok(findById(bashBody, "tool-out-demo-t3"), "Bash output block is a separate vertical child of v_flex body");

  chatView.chat.actionError = "simulated error";
  const errDockTree = safeRender(chatView);
  assert.ok(findById(errDockTree, "chat-action-error"), "actionError banner renders inside dock");
  assert.ok(findById(errDockTree, "chat-approval-bar"), "actionError does not replace v_flex dock or hide approval bar");
  chatView.chat.actionError = null;

  const firstTick = findById(demoTree, "minimap-tick-demo-u1");
  assert.ok(firstTick, "renders tick for first user turn");
  firstTick.handlers.on_hover(true, cx);
  const hoverTree = safeRender(chatView);
  assert.ok(findById(hoverTree, "chat-nav-preview"), "hovering tick shows floating preview card");
  assert.ok(findById(hoverTree, "chat-nav-preview-title"), "floating preview card shows prompt title");
  assert.ok(findById(hoverTree, "chat-nav-preview-snippet"), "floating preview card shows assistant reply snippet");
  firstTick.handlers.on_hover(false, cx);
  assert.equal(findById(safeRender(chatView), "chat-nav-preview"), null, "leaving tick hides floating preview card");

  calls.length = 0;
  findById(demoTree, "chat-more-btn").handlers.on_click(null, cx);
  assert.ok(calls.some((c) => c[0] === "overlay" && c[1].kind === "popup" && c[1].at === "pointer" && c[1].props?.view === "chat-menu"),
    "clicking ⋯ opens floating pointer popup overlay");
  findById(demoTree, "chat-activity-pill").handlers.on_click(null, cx);
  assert.ok(calls.some((c) => c[0] === "overlay" && c[1].kind === "popup" && c[1].at === "pointer" && c[1].props?.view === "chat-activity-menu"),
    "clicking Agents opens floating pointer popup overlay");

  assert.equal(chatApi.thinkingLevelBars("low"), 1);
  assert.equal(chatApi.thinkingLevelBars("medium"), 2);
  assert.equal(chatApi.thinkingLevelBars("high"), 3);
  assert.equal(chatApi.thinkingLevelBars("xhigh"), 4);
  assert.equal(chatApi.thinkingLevelBars("max"), 4);
  assert.equal(chatApi.thinkingLevelBars(null), null);
  assert.equal(chatApi.normalizeChatConfig({ toolDensity: "zen", expandThinking: true }).toolDensity, "zen");
  assert.equal(chatApi.normalizeChatConfig({ toolDensity: "invalid" }).toolDensity, "compact");

  state.props = { view: "chat-menu", overlay: "ov-cm", sessionId: "demo-session-8f42a1", demoMode: true, findOpen: false };
  const cmTree = safeRender(new box.Tendr());
  assert.equal(findById(cmTree, "cm-density-compact"), null, "tool density lives in config file, not popup menu");
  assert.equal(findById(cmTree, "cm-thinking"), null, "thinking expand default lives in config file, not popup menu");
  findById(cmTree, "cm-find").handlers.on_click(null, cx);
  state.props = { view: "chat" };
  assert.ok(findById(safeRender(chatView), "chat-find-bar"), "selecting Find in chat-menu popup opens find bar");

  assert.ok(findById(findById(demoTree, "chat-header"), "chat-ctx-gauge"), "remaining context bar lives in top chat-header");
  assert.equal(findById(findById(demoTree, "chat-composer-card"), "chat-ctx-gauge"), null, "context bar is not duplicated inside composer");
  assert.ok(findById(demoTree, "chat-attach-btn"), "composer includes paperclip file upload button");
  assert.ok(findById(demoTree, "chat-model-badge"), "composer renders T3-style harness + model + thinking badge");
  assert.ok(findById(demoTree, "chat-thinking-bars"), "composer renders 4-bar thinking level indicator");

  const piParsed = chatApi.parsePiModelsConfig(
    JSON.stringify({
      providers: {
        or: { models: [{ id: "gpt-6.1-terra", name: "GPT-6.1 Terra", reasoning: true, thinkingLevelMap: { low: "low", medium: "medium", high: "high", off: null } }, { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", reasoning: true }] },
        oc: { models: [{ id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", reasoning: false }] },
      },
    }),
    JSON.stringify({ enabledModels: ["oc/deepseek-v4.1-flash", "or/gpt-6.1-terra"] }),
  );
  assert.equal(piParsed.length, 3, "parses all Pi provider models");
  assert.equal(piParsed[0].id, "oc/deepseek-v4.1-flash", "enabledModels ordering puts preferred models first");
  assert.equal(piParsed[1].options[0].choices.length, 3, "maps non-null thinkingLevelMap entries to effort choices");

  const codexParsed = chatApi.parseCodexCatalogConfig(JSON.stringify({
    models: [{ slug: "gpt-6.1-terra", display_name: "GPT-6.1 Terra", default_reasoning_level: "medium", supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }] }],
  }));
  assert.equal(codexParsed.length, 1);
  assert.equal(codexParsed[0].id, "gpt-6.1-terra");
  assert.equal(codexParsed[0].options[0].choices.length, 2);

  assert.ok(findById(demoTree, "copy-a-demo-a2") && findById(demoTree, "reply-a-demo-a2"),
    "agent reply footer has Copy and Reply SVG icon buttons");
  assert.equal(findById(demoTree, "cite-a-demo-a2"), null,
    "Cite is in right-click menu only, not an inline agent footer button");
  assert.ok(findById(demoTree, "copy-u-demo-u1") && findById(demoTree, "link-u-demo-u1"),
    "user prompt footer has Copy and Copy prompt link SVG icon buttons");
  findById(demoTree, "reply-a-demo-a2").handlers.on_click(null, cx);
  assert.ok(chatView.chat.composer.value().startsWith("> "), "clicking Reply inserts quoted excerpt into composer");
  chatView.chat.composer.set_value("");

  findById(demoTree, "minimap-tick-demo-u2").handlers.on_click(null, cx);
  const jumpedTree = safeRender(chatView);
  assert.equal(chatView.chat.jumpStartTurnId, "demo-u2", "clicking second tick anchors viewport at second turn");
  assert.ok(findById(jumpedTree, "chat-show-earlier-turns"), "jumping mid-chat offers Show earlier turns pill");
  assert.equal(findById(jumpedTree, "turn-demo-u1"), null, "earlier turns collapse above jump target so target lands at top");
  assert.ok(findById(jumpedTree, "turn-demo-u2"), "jumped turn renders at top of viewport");
  findById(jumpedTree, "chat-show-earlier-turns").handlers.on_click(null, cx);
  const restoredTree = safeRender(chatView);
  assert.ok(findById(restoredTree, "turn-demo-u1"), "clicking Show earlier turns restores full feed");
  assert.equal(findById(restoredTree, "turn-demo-u1").handlers.on_hover, undefined, "turn sections do NOT track mouse hover for minimap");
  findById(restoredTree, "turn-demo-u1").handlers.on_size_change({ width: 700, height: 220 }, cx);
  findById(restoredTree, "turn-demo-u2").handlers.on_size_change({ width: 700, height: 180 }, cx);
  const feedWrap = findById(restoredTree, "chat-feed-2") || findById(restoredTree, "chat-feed-1") || findById(restoredTree, "chat-feed");
  feedWrap.handlers.on_size_change({ width: 800, height: 500 }, cx);
  assert.deepEqual([...chatView.chat.visibleTurnIds], ["demo-u1", "demo-u2"], "viewport reports both visible turns simultaneously");

  chatView.chat.demo.transcript.messages.push({ id: "demo-th-only", kind: "agent-text", isThinking: true, text: "**Inspecting scheduler settings**", createdAt: Date.now() });
  const thTree = safeRender(chatView);
  assert.ok(findById(thTree, "btn-think:demo-th-only"), "thinking-only agent-text renders as collapsible Thinking block");
  assert.equal(findById(thTree, "md-demo-th-only"), null, "thinking-only agent-text does NOT render as plain markdown reply");
  assert.equal(findById(thTree, "msg-actions-demo-th-only"), null, "thinking-only agent-text does NOT render Copy/Reply footer");
  chatView.chat.demo.transcript.messages.pop();

  calls.length = 0;
  findById(demoTree, "chat-model-badge").handlers.on_click(null, cx);
  const modelOvCall = calls.find((c) => c[0] === "overlay" && c[1].props?.view === "chat-model-menu");
  assert.ok(modelOvCall, "clicking model badge opens floating chat-model-menu popup");
  state.props = { ...modelOvCall[1].props, overlay: "ov-model" };
  const modelPickerView = new box.Tendr();
  modelPickerView.init(state.props, cx);
  const modelPickerTree = safeRender(modelPickerView);
  assert.ok(findById(modelPickerTree, "chat-model-search"), "model picker includes search bar");
  assert.ok(findById(modelPickerTree, "chat-effort-col"), "model picker includes right-hand Thinking Level column");
  findById(modelPickerTree, "cmm-effort-max").handlers.on_click(null, cx);
  state.props = { view: "chat" };
  safeRender(chatView);
  assert.equal(chatView.chat.demo.sessionOptions.current.effort, "max", "picking effort updates thinking level live");

  calls.length = 0;
  findById(demoTree, "msg-bubble-demo-u1").handlers["on_mouse_down:right"](null, cx);
  assert.ok(calls.some((c) => c[0] === "overlay" && c[1].kind === "popup" && c[1].at === "pointer" && c[1].props?.view === "chat-msg-menu"),
    "right-clicking message opens floating chat-msg-menu popup");
  state.props = { view: "chat-msg-menu", overlay: "ov-msg", text: "hello world", msgId: "demo-u1", canRewind: true };
  const msgMenuTree = safeRender(new box.Tendr());
  assert.ok(findById(msgMenuTree, "cmm-copy") && findById(msgMenuTree, "cmm-cite") && findById(msgMenuTree, "cmm-rewind") && findById(msgMenuTree, "cmm-find"),
    "message context menu renders Copy, Cite, Rewind, and Find rows");
  state.props = { view: "chat" };

  findById(demoTree, "chat-approval-summary").handlers.on_click(null, cx);
  assert.ok(findById(safeRender(chatView), "chat-approval-detail"), "clicking approval bar expands full command detail");
  chatView.chat.composer.set_value("/");
  chatView.chat.composer.emit("change", cx);
  assert.ok(findById(safeRender(chatView), "chat-suggestions"), "typing / in composer opens slash suggestions automatically");
  findById(demoTree, "rewind-u-demo-u2").handlers.on_click(null, cx);
  assert.ok(findById(safeRender(chatView), "rewind-confirm-demo-u2"), "clicking Rewind opens Conversation / Code & chat bar");
  findById(safeRender(chatView), "chat-approve-btn").handlers.on_click(null, cx);
  assert.equal(findById(safeRender(chatView), "chat-approval-bar"), null, "approving in sample mode clears approval bar");
  chatView.chat.composer.set_value("test message");
  findById(safeRender(chatView), "chat-send-btn").handlers.on_click(null, cx);
  assert.ok(chatView.chat.demo.transcript.messages.some((m) => m.kind === "user-text" && m.text === "test message"),
    "sending in sample mode appends user message");
  await chatView.close();

  const mockCalls = [];
  let emitEvents = null;
  let emitTranscript = null;
  const mockBackend = {
    name: "mock-moshi",
    openEventsStream: async (onFrame) => {
      emitEvents = onFrame;
      return { watch: async (spec) => mockCalls.push(["watch", spec]), close: async () => mockCalls.push(["ev-close"]) };
    },
    openTranscriptStream: async (spec, onFrame) => {
      mockCalls.push(["transcript-open", spec]);
      emitTranscript = onFrame;
      return { loadOlder: async () => {}, reset: async () => {}, close: async () => mockCalls.push(["tr-close"]) };
    },
    sendPrompt: async (req) => { mockCalls.push(["sendPrompt", req]); return { ok: true }; },
    sendKeys: async (req) => { mockCalls.push(["sendKeys", req]); return { ok: true }; },
    answerApproval: async (req) => { mockCalls.push(["answerApproval", req]); return { ok: true }; },
    answerQuestion: async (req) => { mockCalls.push(["answerQuestion", req]); return { ok: true }; },
    answerPlan: async (req) => { mockCalls.push(["answerPlan", req]); return { ok: true }; },
  };
  state.spaces = [{ id: "s1", name: "x", folder: "/repo", machine: null, active: true, tabs: [{ id: "t1", name: "tb1", active: true }] }];
  state.focused = { space: "s1", pane: "p1", terminal: "t7", cwd: "/repo" };
  const liveChat = new box.Tendr();
  liveChat.init({ view: "chat", backend: mockBackend }, cx);
  await drain();
  emitEvents({ gateway: { version: "0.4.76" }, workspaces: wsTree });
  await drain();
  emitTranscript({
    type: "snapshot", rev: 1, status: "live", hasMore: false, modelName: "opus",
    messages: [{ id: "u1", kind: "user-text", text: "ping" }, { id: "a1", kind: "agent-text", text: "pong" }],
    etags: ["e1", "e2"],
  });
  emitEvents({
    agentStatus: {
      source: "claude", session: "sess-1", status: "blocked",
      pendingApproval: { actionId: "act-9", title: "Bash", message: "ls -la" },
    },
  });
  const liveTree = liveChat.render(cx);
  assert.ok(findById(liveTree, "md-a1"), "renders agent markdown message from /v2/transcripts");
  assert.ok(findById(liveTree, "chat-approve-btn"), "renders live pendingApproval bar from /events");
  findById(liveTree, "chat-approve-btn").handlers.on_click(null, cx);
  liveChat.chat.composer.set_value("hello live");
  findById(liveTree, "chat-send-btn").handlers.on_click(null, cx);
  await drain();
  assert.ok(mockCalls.some((c) => c[0] === "watch" && c[1].mux === "hc"), "watches Herdr Core (mux: hc) explicitly");
  assert.ok(mockCalls.some((c) => c[0] === "answerApproval" && c[1].actionId === "act-9" && c[1].decision === "approve"));
  assert.ok(mockCalls.some((c) => c[0] === "sendPrompt" && c[1].sessionId === "sess-1" && c[1].text === "hello live"));
  await chatApi.closeChat(liveChat);

  mockCalls.length = 0;
  state.spaces = [{ id: "s1", name: "x", folder: "/scratch", machine: null, active: true, tabs: [{ id: "tb1", name: "1", active: true }] }];
  state.panes = [{ pane: "p1", tab: "tb1", terminal: "t4x", cwd: "/scratch", app: "codex", program: { name: "Codex", key: "codex", agent: true } }];
  state.focused = { space: "s1", pane: "p1", terminal: "t4x", cwd: "/scratch" };
  const freshCodexChat = new box.Tendr();
  freshCodexChat.init({ view: "chat", backend: mockBackend }, cx);
  await drain();
  emitEvents({
    gateway: { version: "0.4.76" },
    workspaces: {
      kind: "hc",
      groups: [{ id: "sp1", label: "scratch", children: [{ id: "tb1", agent: "codex", panes: [{ id: "t4x", agent: "codex", cwd: "/scratch", label: "scratch" }] }] }],
    },
  });
  await drain();
  const freshTree = safeRender(freshCodexChat);
  assert.ok(findById(freshTree, "chat-composer-card"), "brand-new Codex pane opens directly into Chat View composer");
  assert.ok(findById(freshTree, "chat-empty-live"), "brand-new Codex pane shows clean new-conversation prompt");
  assert.equal(mockCalls.filter((c) => c[0] === "transcript-open").length, 0, "does not open /v2/transcripts before sessionId exists");
  freshCodexChat.chat.composer.set_value("hello codex");
  findById(freshTree, "chat-send-btn").handlers.on_click(null, cx);
  await drain();
  assert.ok(mockCalls.some((c) => c[0] === "sendPrompt" && c[1].source === "codex" && !c[1].sessionId && c[1].paneId === "t4x" && c[1].text === "hello codex"),
    "sends pane-addressed /v1/prompt for brand-new Codex session");
  assert.equal(freshCodexChat.chat.localEchoes.length, 1, "local echo shows immediately for first Codex prompt");
  assert.equal(freshCodexChat.chat.localEchoes[0].sendState, "sent", "marks local echo sent once POST /v1/prompt succeeds");
  const sentFreshTree = safeRender(freshCodexChat);
  const echoId = freshCodexChat.chat.localEchoes[0].id;
  const echoBubble = findById(sentFreshTree, `msg-bubble-${echoId}`);
  const echoMeta = findById(sentFreshTree, `msg-meta-${echoId}`);
  assert.ok(echoBubble && echoMeta, "renders bubble and outside meta row separately");
  assert.equal(findById(echoBubble, `msg-meta-${echoId}`), null, "Sending/meta row sits outside the bubble, never inside");
  assert.ok(!echoBubble.methods.includes("border"), "local echo bubble has no loud accent border");
  assert.ok(findById(sentFreshTree, "chat-hook-wait-note"), "shows quiet hook-binding note when prompt sent without sessionId");
  emitEvents({
    workspaces: {
      kind: "hc",
      groups: [{ id: "sp1", label: "scratch", children: [{ id: "tb1", agent: "codex", sessionId: "019d-live", panes: [{ id: "t4x", agent: "codex", sessionId: "019d-live", cwd: "/scratch" }] }] }],
    },
  });
  await drain();
  assert.equal(freshCodexChat.chat.localEchoes.length, 1, "preserves local echo while upgrading fresh pane to real sessionId");
  assert.ok(mockCalls.some((c) => c[0] === "transcript-open" && c[1].source === "codex" && c[1].sessionId === "019d-live"),
    "automatically subscribes /v2/transcripts once sessionId lands");
  await chatApi.closeChat(freshCodexChat);

  mockCalls.length = 0;
  const fallbackBackend = {
    ...mockBackend,
    resolveCodexFallbackSession: async (pane) => (
      pane.title === "Respond to greeting | scratch"
        ? { sessionId: "01a24eeb-56b7-7242-87a7-febab44cbdac", title: "Respond to greeting" }
        : null
    ),
  };
  const unboundCodexChat = new box.Tendr();
  unboundCodexChat.init({ view: "chat", backend: fallbackBackend }, cx);
  await drain();
  emitEvents({
    gateway: { version: "0.4.76" },
    workspaces: {
      kind: "hc",
      groups: [{
        id: "sp1",
        label: "scratch",
        children: [{
          id: "tb1",
          agent: "codex",
          panes: [{ id: "t4x", agent: "codex", cwd: "/scratch", label: "Respond to greeting | scratch", statusChangedAt: 1796620757.442 }],
        }],
      }],
    },
  });
  await drain();
  assert.ok(
    mockCalls.some((c) => c[0] === "transcript-open" && c[1].source === "codex" && c[1].sessionId === "01a24eeb-56b7-7242-87a7-febab44cbdac"),
    "fallback resolver opens /v2/transcripts even when codex app-server runs outside hc",
  );
  const unboundTree = safeRender(unboundCodexChat);
  unboundCodexChat.chat.composer.set_value("follow up");
  findById(unboundTree, "chat-send-btn").handlers.on_click(null, cx);
  await drain();
  assert.ok(
    mockCalls.some((c) => c[0] === "sendPrompt" && c[1].paneBoundByFallback === true && c[1].paneId === "t4x" && c[1].text === "follow up"),
    "follow-up prompt on fallback-bound Codex still targets pane t4x cleanly",
  );
  await chatApi.closeChat(unboundCodexChat);

  const sortedEfforts = chatApi.sortEffortChoices([
    { value: "high", label: "High" },
    { value: "low", label: "Low" },
    { value: "max", label: "Max" },
    { value: "medium", label: "Medium" },
    { value: "xhigh", label: "Extra" },
  ]);
  assert.deepEqual(
    sortedEfforts.map((c) => c.value),
    ["low", "medium", "high", "xhigh", "max"],
    "sorts thinking levels in logical ascending intensity order",
  );
  assert.equal(
    chatApi.formatToolResultText(JSON.stringify([
      { type: "text", text: "Script completed" },
      { type: "text", text: "ok: 42" },
    ])),
    "Script completed\nok: 42",
    "unwraps JSON-stringified MCP/codemode content-block arrays",
  );
  assert.equal(
    chatApi.formatToolResultText({ content: [{ type: "text", text: "hello" }] }),
    "hello",
    "unwraps object content-block arrays",
  );

  calls.length = 0;
  state.spaces = [{ id: "judy/sp1", folder: "/scratch", machine: "judy", active: true, tabs: [{ id: "judy/tb1", name: "1", active: true }] }];
  state.panes = [{ pane: "judy/p5f", tab: "judy/tb1", terminal: "judy/t4x", cwd: "/scratch", app: "pi", program: { name: "Pi", key: "pi", agent: true } }];
  state.focused = { space: "judy/sp1", pane: "judy/p5f", terminal: "judy/t4x", cwd: "/scratch" };
  const termSwitchChat = new box.Tendr();
  termSwitchChat.init({ view: "chat", backend: mockBackend }, cx);
  await drain();
  emitEvents({
    gateway: { version: "0.4.76" },
    workspaces: {
      kind: "hc",
      groups: [{ id: "sp1", label: "scratch", children: [{ id: "tb1", agent: "pi", sessionId: "pi-1", panes: [{ id: "t4x", agent: "pi", sessionId: "pi-1", cwd: "/scratch" }] }] }],
    },
  });
  await drain();
  const tsTree = safeRender(termSwitchChat);
  findById(tsTree, "chat-switch-term").handlers.on_click(null, cx);
  assert.ok(
    calls.some((c) => c[0] === "run" && c[1] === "pane.focus" && c[2]?.pane === "judy/p5f"),
    "Term button resolves host-prefixed judy/t4x to real Herdr pane id",
  );
  calls.length = 0;
  termSwitchChat.chat.demoMode = true;
  termSwitchChat.chat.demo = chatApi.createSampleChatSession();
  const tsDemoTree = safeRender(termSwitchChat);
  findById(tsDemoTree, "chat-switch-term").handlers.on_click(null, cx);
  assert.ok(
    !calls.some((c) => c[0] === "run" && c[1] === "pane.focus"),
    "Demo mode Term switch skips pane.focus so no fake pane toast appears",
  );
  await chatApi.closeChat(termSwitchChat);

  mockCalls.length = 0;
  state.spaces = [{ id: "judy/sp1", folder: "/scratch", machine: "judy", active: true, tabs: [{ id: "judy/tb1", name: "1", active: true }] }];
  state.panes = [{ pane: "judy/p5f", tab: "judy/tb1", terminal: "judy/t4x", cwd: "/scratch", app: "pi", program: { name: "Pi", key: "pi", agent: true } }];
  state.focused = { space: "judy/sp1", pane: "judy/p5f", terminal: "judy/t4x", cwd: "/scratch" };
  const escChat = new box.Tendr();
  escChat.init({ view: "chat", backend: mockBackend }, cx);
  await drain();
  emitEvents({
    gateway: { version: "0.4.76" },
    workspaces: {
      kind: "hc",
      groups: [{ id: "sp1", label: "scratch", children: [{ id: "tb1", agent: "pi", sessionId: "pi-1", panes: [{ id: "t4x", agent: "pi", sessionId: "pi-1", cwd: "/scratch" }] }] }],
    },
  });
  await drain();
  escChat.chat.sessionOptions = { current: { model: "GPT-6.1 Terra", effort: "medium" }, models: [] };
  box.setShared("tendr.chat.action", { seq: 901, type: "select-effort", payload: { effort: "high" } });
  safeRender(escChat);
  await drain();
  const escIdx = mockCalls.findIndex((c) => c[0] === "sendKeys" && c[1].source === "pi" && c[1].sessionId === "pi-1" && c[1].keys?.[0] === "Escape");
  const promptIdx = mockCalls.findIndex((c) => c[0] === "sendPrompt" && c[1].text === "/thinking high");
  const confirmIdx = mockCalls.findIndex((c, i) => i > promptIdx && c[0] === "sendKeys" && c[1].source === "pi" && c[1].sessionId === "pi-1" && c[1].keys?.[0] === "Enter");
  assert.ok(escIdx >= 0 && promptIdx > escIdx, "sends Escape + C-u with real source/sessionId before /thinking");
  assert.ok(confirmIdx > promptIdx, "sends follow-up Enter for Pi slash command with args so argument autocomplete never traps it");
  assert.equal(escChat.chat.sessionOptions.current.effort, "high", "optimistically updates thinking level in composer");

  state.spaces = [{ id: "s1", name: "x", folder: "/Downloads", machine: null, active: true, tabs: [{ id: "tb1", name: "1", active: true }] }];
  state.panes = [{ pane: "p1", tab: "tb1", terminal: "t1z", cwd: "/Downloads", app: "pi", program: { name: "Pi", key: "pi", agent: true } }];
  state.focused = { space: "s1", pane: "p1", terminal: "t1z", cwd: "/Downloads" };
  safeRender(escChat);
  await drain();
  emitEvents({ gateway: { version: "0.4.76" }, workspaces: { kind: "hc", groups: [] }, inbox: { items: [] } });
  await drain();
  const dropTree = safeRender(escChat);
  assert.equal(typeof dropTree.handlers.on_drop, "function", "#chat-root wires native OS file drop");
  dropTree.handlers.on_drop({ paths: ["/Users/supercgor/Desktop/spec.pdf"] }, cx);
  await drain();
  assert.equal(escChat.chat.attaching, false, "local attach never leaves spinner running");
  assert.ok(escChat.chat.attachments.some((a) => a.path === "/Users/supercgor/Desktop/spec.pdf"), "dropped file appears as attachment");

  const freshPiChat = new box.Tendr();
  freshPiChat.init({ view: "chat", backend: mockBackend }, cx);
  await drain();
  emitEvents({
    gateway: { version: "0.4.76" },
    workspaces: {
      kind: "hc",
      groups: [{ id: "sp1", label: "Downloads", children: [{ id: "tb1", panes: [{ id: "t1z", cwd: "/Downloads", label: "π - Downloads" }] }] }],
    },
    inbox: {
      items: [{ source: "pi", sessionId: "old-disabled-1315", paneId: "t0old", cwd: "/Downloads", title: "hi" }],
    },
  });
  await drain();
  const freshPiTree = safeRender(freshPiChat);
  assert.ok(findById(freshPiTree, "chat-empty-live"), "brand-new Pi pane opens a clean new conversation");
  assert.notEqual(freshPiChat.chat.subscribedKey, "local::pi:old-disabled-1315::", "must never hijack old inbox session by cwd");

  calls.length = 0;
  mainSurface.active = "chat-surface";
  freshPiChat.chat.composer.set_value("/quit");
  findById(freshPiTree, "chat-send-btn").handlers.on_click(null, cx);
  await drain();
  assert.equal(mainSurface.active, "main", "sending /quit automatically switches back to Term view");
  await chatApi.closeChat(freshPiChat);
  await chatApi.closeChat(escChat);

  state.panes = [{ pane: "p-shell", tab: "tb1", terminal: "t99", cwd: "/Downloads", app: "zsh", program: { name: "zsh", key: "zsh", agent: false } }];
  state.focused = { space: "s1", pane: "p-shell", terminal: "t99", cwd: "/Downloads" };
  const emptyChat = new box.Tendr();
  emptyChat.init({ view: "chat", backend: mockBackend }, cx);
  await drain();
  emitEvents({ gateway: { version: "0.4.76" }, workspaces: { kind: "hc", groups: [] }, inbox: { items: [] } });
  await drain();
  const cleanEmptyTree = safeRender(emptyChat);
  const emptyText = collectText(cleanEmptyTree).join(" ");
  assert.ok(!emptyText.includes("127.0.0.1:24543") && !emptyText.includes("mux=hc"), "empty state hides internal gateway URL/mux plumbing");
  assert.equal(findById(cleanEmptyTree, "chat-empty-error"), null, "no error log box when connected cleanly");
  emptyChat.chat.gatewayStatus = "offline";
  emptyChat.chat.gatewayError = "ECONNREFUSED";
  const errEmptyTree = safeRender(emptyChat);
  assert.ok(findById(errEmptyTree, "chat-empty-error"), "shows honest error-log box when error exists");
  assert.ok(collectText(findById(errEmptyTree, "chat-empty-error")).join(" ").includes("ECONNREFUSED"));
  await chatApi.closeChat(emptyChat);

  const mmTheme = { foreground: "#ffffff", muted: "#888888", border: "#444444", accent: "#0088ff" };
  const sActive = chatApi.computeMinimapTickStyle(mmTheme, { inView: true, isHovered: false, loaded: true });
  const sHover = chatApi.computeMinimapTickStyle(mmTheme, { inView: false, isHovered: true, loaded: true });
  const sIdle = chatApi.computeMinimapTickStyle(mmTheme, { inView: false, isHovered: false, loaded: true });
  assert.equal(sActive.color, "#ffffff", "active tick is monochrome foreground (never accent blue)");
  assert.ok(sActive.opacity > sHover.opacity && sHover.opacity > sIdle.opacity, "intensity hierarchy: active > hovered > idle");
  assert.equal(chatApi.computeMinimapTickWidth(0, -1), chatApi.MINIMAP_BASE_WIDTH, "idle ticks stay uniform base width");
  assert.equal(chatApi.computeMinimapTickWidth(2, -1), chatApi.MINIMAP_BASE_WIDTH, "idle active ticks are never stretched");
  assert.ok(
    chatApi.computeMinimapTickWidth(2, 2) > chatApi.computeMinimapTickWidth(1, 2)
      && chatApi.computeMinimapTickWidth(1, 2) > chatApi.computeMinimapTickWidth(0, 2)
      && chatApi.computeMinimapTickWidth(6, 2) === chatApi.MINIMAP_BASE_WIDTH,
    "hover produces smooth symmetric cosine wave packet decaying to base width",
  );
  const visBoth = chatApi.computeVisibleTurnIds(
    [{ id: "t1" }, { id: "t2" }, { id: "t3" }],
    new Map([["t1", 200], ["t2", 200], ["t3", 400]]),
    0,
    380,
  );
  assert.deepEqual([...visBoth], ["t1", "t2"], "colors both visible turns when Turn 1 and Turn 2 both fit in viewport");
  const visFoot = chatApi.computeVisibleTurnIds(
    [{ id: "t1" }, { id: "t2" }, { id: "t3" }],
    new Map([["t1", 900], ["t2", 700], ["t3", 550]]),
    1500,
    700,
  );
  assert.deepEqual([...visFoot], ["t3"], "at conversation foot, trailing reply lines of Turn 2 (prompt off-screen) never color Turn 2 — ONLY Turn 3 is colored");
  const visMidLong = chatApi.computeVisibleTurnIds(
    [{ id: "t1" }, { id: "t2" }],
    new Map([["t1", 1800], ["t2", 500]]),
    600,
    550,
  );
  assert.deepEqual([...visMidLong], ["t1"], "when reading the middle of a tall reply with no prompts on screen, falls back to the turn filling the viewport");

  const demoCheck = new box.Tendr();
  demoCheck.init({ view: "chat", backend: mockBackend }, cx);
  demoCheck.chat.demoMode = true;
  demoCheck.chat.demo = chatApi.createSampleChatSession();
  const dc1 = safeRender(demoCheck);
  const thinkHdr = findById(dc1, "btn-think:demo-a1");
  assert.ok(thinkHdr, "thinking header row has dedicated toggle id");
  assert.ok(JSON.stringify(thinkHdr).includes("mods/tendr/icons/brain.svg"), "uses brain.svg prefix");
  const thinkHdrCollapsedText = collectText(thinkHdr).join(" ");
  assert.ok(!thinkHdrCollapsedText.includes("Thinking"), "does not display 'Thinking' present-continuous text");
  assert.ok(!thinkHdrCollapsedText.includes("▸") && !thinkHdrCollapsedText.includes("▾"), "thinking row shows no right triangle");
  thinkHdr.handlers.on_click(null, cx);
  const dc2 = safeRender(demoCheck);
  const thinkHdrExpandedText = collectText(findById(dc2, "btn-think:demo-a1")).join(" ");
  assert.ok(thinkHdrExpandedText.includes("Thought"), "expanded header shows 'Thought'");
  assert.ok(!thinkHdrExpandedText.includes("▸") && !thinkHdrExpandedText.includes("▾"), "expanded thought row shows no right triangle");
  const thinkBody = findById(dc2, "think-body-demo-a1");
  assert.ok(thinkBody && !thinkBody.handlers.on_click, "expanded thought body is separate from toggle on_click");
  assert.equal(typeof thinkBody.handlers["on_mouse_down:left"], "function", "expanded thought body stops mouse_down propagation");
  const diffBody = findById(dc2, "tool-body-demo-t2");
  assert.ok(diffBody && typeof diffBody.handlers["on_mouse_down:left"] === "function", "expanded tool body stops mouse_down propagation");
  assert.ok(findById(dc2, "tv-diff-demo-t2-0"), "diff lines use selectable TextView.html");
  await chatApi.closeChat(demoCheck);

  const s1 = box.perfApi.dualSurfaces({ background: "#181818", foreground: "#eeeeee" });
  const s2 = box.perfApi.dualSurfaces({ background: "#181818", foreground: "#eeeeee" });
  assert.equal(s1, s2, "dualSurfaces memoizes identical theme colors");

  {
    let resolveLoad;
    let initCalls = 0, closeCalls = 0, failInit = true;
    const fakeKey = "test/lazy-lifecycle";
    const entry = box.perfApi.lazyEntry("fake", fakeKey, () => new Promise((r) => { resolveLoad = r; }), {
      init: () => { initCalls += 1; if (failInit) throw new Error("boom"); },
      close: () => { closeCalls += 1; },
      render: () => node("fake-ready"),
    });
    const earlyCloseView = {};
    entry.init(earlyCloseView, {}, cx);
    assert.ok(findById(entry.render(earlyCloseView, {}, cx), "lazy-loading-fake"), "shows loading indicator before async module resolves");
    entry.close(earlyCloseView);
    const mod = { ok: true };
    box.perfApi.registerLazyModule(fakeKey, mod);
    resolveLoad(mod);
    await drain();
    assert.equal(initCalls, 0, "closing before load resolves skips init");
    assert.equal(closeCalls, 0, "closing before ready skips close");

    const errView = {};
    entry.init(errView, {}, cx);
    const errTree = entry.render(errView, {}, cx);
    assert.ok(findById(errTree, "lazy-error-fake"), "init failure renders error state");
    assert.equal(closeCalls, 1, "init failure cleans up partial resources immediately");
    entry.close(errView);
    assert.equal(closeCalls, 1, "closing an already-errored view does not double-close");

    failInit = false;
    const retryView = {};
    entry.init(retryView, {}, cx);
    assert.equal(entry.render(retryView, {}, cx).kind, "fake-ready", "ready view delegates to render");
    entry.close(retryView);
    assert.equal(closeCalls, 2, "closing a ready view invokes feature close");
  }

  const origPanes = box.panes;
  let panesCalls = 0;
  box.panes = () => { panesCalls += 1; return origPanes(); };
  try {
    state.spaces = [
      { id: "sp1", name: "a", folder: "/a", machine: null, active: true, tabs: Array.from({ length: 6 }, (_, i) => ({ id: `tb${i}`, name: `tb${i}`, active: i === 0 })) },
      { id: "sp2", name: "b", folder: "/b", machine: null, active: false, tabs: Array.from({ length: 4 }, (_, i) => ({ id: `tc${i}`, name: `tc${i}`, active: i === 0 })) },
    ];
    state.panes = [
      ...Array.from({ length: 6 }, (_, i) => ({ pane: `p${i}`, tab: `tb${i}`, terminal: `t${i}`, cwd: "/a", program: { name: "zsh", shell: true, agent: false } })),
      ...Array.from({ length: 4 }, (_, i) => ({ pane: `q${i}`, tab: `tc${i}`, terminal: `u${i}`, cwd: "/b", program: { name: "zsh", shell: true, agent: false } })),
    ];
    state.props = { view: "tabs" };
    const perfTabs = new box.Tendr();
    perfTabs.init(state.props, cx);
    panesCalls = 0;
    safeRender(perfTabs);
    assert.equal(panesCalls, 1, "tabs render calls panes() once regardless of tab count");
    assert.equal(perfTabs.chatDetectorMod, null, "tabs skips chatDetector when no agent pane exists");

    state.props = { view: "sidebar" };
    stored.set("sidebar.tab", "spaces");
    const perfSide = new box.Tendr();
    perfSide.init(state.props, cx);
    panesCalls = 0;
    safeRender(perfSide);
    assert.equal(panesCalls, 1, "spaces sidebar render calls panes() once across all spaces and tabs");
  } finally {
    box.panes = origPanes;
  }

  for (const name of ["vscode", "zed", "finder", "sftp", "chat", "brain", "paperclip", "arrow-up", "arrow-left", "copy", "reply", "quote", "link", "eye", "eye-off", "download", "refresh", "spaces", "home", "pencil", "trash"]) {
    const file = path.join(modDir, "icons", `${name}.svg`);
    const svg = fs.readFileSync(file, "utf8");
    assert.match(svg, /width="\d+"/);
    assert.match(svg, /height="\d+"/);
    assert.match(svg, /currentColor/);
  }
  console.log("PASS: unified tendr mod (layout routing, pane header + launcher, tabs + Sftp panel, SFTP ops/UI/drag-drop, SVGs).");
}

process.exitCode = 1;
main().then(() => { process.exitCode = 0; }, (err) => { console.error(err); });
