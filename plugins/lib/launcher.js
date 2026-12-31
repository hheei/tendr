// @ts-check
import {
  theme, window, focused, spaces, exec,
  notify, closeOverlay, openOverlay, shared, setShared,
} from "herdr";
import { baseName } from "./hosts.js";
import { openInOvito, ovitoReads } from "./ovito.js";
import { openPointerPopup } from "./popup.js";
import { chosenEditor } from "./prefs.js";
import { iconButton, menu, menuHeight, menuRow, stop } from "./ui.js";

export const FILE_OPENER_KEY = "tendr.file-opener";

export const ICON = {
  preview: "mods/tendr/icons/eye.svg",
  vscode: "mods/tendr/icons/vscode.svg",
  zed: "mods/tendr/icons/zed.svg",
  finder: "mods/tendr/icons/finder.svg",
  ovito: "mods/tendr/icons/ovito.svg",
};

export function chosenFileOpener() {
  const saved = shared(FILE_OPENER_KEY);
  return saved === "vscode" || saved === "zed" || saved === "finder" ? saved : "preview";
}

function editorLabel(action) {
  if (action === "preview") return "Preview";
  if (action === "zed") return "Zed";
  if (action === "finder") return window()?.platform === "macos" ? "Finder" : "File Manager";
  return "VS Code";
}

export function editorMenuLabel(action) {
  return `Open in ${editorLabel(action)}`;
}

function parentDir(filePath) {
  const clean = String(filePath || "").replace(/[\\/]+$/, "");
  const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return idx <= 0 ? "/" : clean.slice(0, idx);
}

function target(pane) {
  const list = spaces();
  if (pane) {
    const s = list.find((sp) => (sp.tabs ?? []).some((t) => t.id === pane.tab))
      ?? list.find((sp) => sp.active);
    const cwd = pane.cwd || s?.folder;
    return cwd ? { cwd, machine: s?.machine ?? null } : null;
  }
  const f = focused();
  const s = list.find((space) => space.id === f.space);
  const cwd = f.cwd || s?.folder;
  return cwd ? { cwd, machine: s?.machine ?? null } : null;
}

async function openInExternal(action, { path, machine = null, isDir = false }) {
  const platform = window()?.platform;
  if (action === "finder") {
    if (machine) {
      notify({
        title: isDir ? "Remote folder" : "Remote file",
        body: "A remote path is not a local folder. Mount it locally or use VS Code Remote SSH.",
        level: "warning",
      });
      return false;
    }
    let opener;
    let args;
    if (isDir) {
      opener = platform === "macos" ? "open"
        : platform === "windows" ? "explorer.exe"
        : "xdg-open";
      args = [path];
    } else if (platform === "macos") {
      opener = "open";
      args = ["-R", path];
    } else if (platform === "windows") {
      opener = "explorer.exe";
      args = [`/select,${path}`];
    } else {
      opener = "xdg-open";
      args = [parentDir(path)];
    }
    const result = await exec(opener, args);
    if (result.code !== 0) throw new Error(result.stderr || `${opener} exited with ${result.code}`);
    return true;
  }
  if (action === "zed") {
    const targetArg = machine
      ? `ssh://${machine}${path.startsWith("/") ? path : `/${path}`}`
      : path;
    const result = await exec("zed", [targetArg]);
    if (result.code !== 0) throw new Error(result.stderr || `zed exited with ${result.code}`);
    return true;
  }
  const args = machine ? ["--remote", `ssh-remote+${machine}`, path] : [path];
  const result = await exec("code", args);
  if (result.code !== 0) throw new Error(result.stderr || `code exited with ${result.code}`);
  return true;
}

export async function openExternalTarget(action, t, errorTitle = `Cannot open in ${editorLabel(action)}`) {
  try {
    return await openInExternal(action, t);
  } catch (error) {
    notify({ title: errorTitle, body: String(error), level: "error" });
    return false;
  }
}

async function openProject(action, pane) {
  const t = target(pane);
  if (!t) {
    notify({ title: "No active directory", body: "Focus a terminal in a Space.", level: "warning" });
    return;
  }
  await openExternalTarget(action, { path: t.cwd, machine: t.machine, isDir: true }, "Cannot open project");
}

export function openEditorMenu({ path, machine, isDir }, event) {
  openPointerPopup({
    mod: "tendr",
    width: 192,
    height: menuHeight(hasOvitoRow({ path, isDir }) ? 2 : 1),
    props: { view: "launcher-menu", path, machine, isDir },
  }, event);
}

export const hasOvitoRow = ({ path, isDir = false }) => !isDir && ovitoReads(baseName(path));

/** The button above a preview: opens the file in OVITO if that reads it, else in the chosen app, which is then on the
 *  right-click menu. @param {any} t @param {import("../preview/index.js").PreviewFile} file */
export function openFileButton(t, { host, path, name }) {
  const editor = chosenEditor();
  const ovito = hasOvitoRow({ path });
  const tip = ovito ? `Open in OVITO (right-click: ${editorMenuLabel(editor)})` : editorMenuLabel(editor);
  return iconButton(t, "preview-open-editor", ICON[ovito ? "ovito" : editor], tip, (cx) => {
    cx.spawn(async () => {
      if (ovito) await openInOvito({ host, path, name });
      else await openExternalTarget(editor, { path, machine: host, isDir: false });
    });
  }, { size: 24 }).when(ovito, (el) => el.on_mouse_down("right", (e, cx) => {
    stop(e, cx);
    openEditorMenu({ path, machine: host, isDir: false }, e);
  }));
}

export function editorMenuRow(t, { path, machine = null, isDir = false, id, overlay }) {
  const action = chosenEditor();
  return appRow(t, action, editorMenuLabel(action), () => { void openExternalTarget(action, { path, machine, isDir }); }, id, overlay);
}

export function ovitoMenuRow(t, { path, machine = null, id, overlay }) {
  return appRow(t, "ovito", "Open in OVITO", () => { void openInOvito({ host: machine, path }); }, id, overlay);
}

/** @param {any} t @param {string} app @param {string} label @param {() => void} open @param {string} id @param {string} overlay */
const appRow = (t, app, label, open, id, overlay) => menuRow(t, id, label, () => { open(); closeOverlay(overlay); }, { icon: ICON[app] });

export function launcherButton(t, pane) {
  const action = chosenEditor();
  return iconButton(t, `tendr-launcher-${pane.pane}`, ICON[action], null, (cx) => { cx.spawn(async () => { await openProject(action, pane); }); },
    { size: 20, color: t.dim });
}

function openPreviewOverlay({ host, path, name }) {
  const fileName = name || baseName(path);
  return openOverlay({
    mod: "tendr",
    kind: "window",
    native: true,
    confirm_close: true,
    key: `tendr-preview:${host ?? "local"}:${path}`,
    title: fileName || "Preview",
    traffic_light_y: 12,
    width: 760,
    height: 560,
    props: { view: "preview", host: host ?? null, path, name: fileName },
  });
}

function openWithFileOpener(action, { host, path, name }, cx) {
  if (action === "preview") {
    openPreviewOverlay({ host, path, name });
    return;
  }
  if (action === "ovito") {
    if (cx?.spawn) cx.spawn(async () => { await openInOvito({ host, path, name }); });
    else void openInOvito({ host, path, name });
    return;
  }
  if (cx?.spawn) cx.spawn(async () => { await openExternalTarget(action, { path, machine: host ?? null, isDir: false }); });
  else void openExternalTarget(action, { path, machine: host ?? null, isDir: false });
}

/** @param {any} t @param {{ id: string, host?: string | null, path: string, name?: string, size?: 28 | 24 | 20 }} opts */
export function openFileOpenerButton(t, { id, host = null, path, name, size = 24 }) {
  const action = chosenFileOpener();
  const label = editorLabel(action);
  const fileName = name || baseName(path);
  return iconButton(t, id, ICON[action], label, (cx) => {
    openWithFileOpener(action, { host, path, name: fileName }, cx);
  }, { size }).on_mouse_down("right", (e, cx) => {
    stop(e, cx);
    const hasOvito = hasOvitoRow({ path, isDir: false });
    const count = 3 + (host ? 0 : 1) + (hasOvito ? 1 : 0);
    openPointerPopup({
      mod: "tendr",
      width: 192,
      height: menuHeight(count),
      props: { view: "launcher-menu", mode: "file-opener", path, machine: host, name: fileName, isDir: false },
    }, e);
  });
}

export function renderLauncherMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  if (p?.mode === "file-opener") {
    const cur = chosenFileOpener();
    const host = p.machine ?? null;
    const pick = (action, persist = true) => (cx) => {
      if (persist) setShared(FILE_OPENER_KEY, action);
      if (p.overlay) closeOverlay(p.overlay);
      openWithFileOpener(action, { host, path: p.path, name: p.name }, cx);
    };
    const rows = [
      menuRow(t, "launcher-fo-preview", "Preview", pick("preview"), { icon: ICON.preview, on: cur === "preview" }),
      menuRow(t, "launcher-fo-vscode", "VS Code", pick("vscode"), { icon: ICON.vscode, on: cur === "vscode" }),
      menuRow(t, "launcher-fo-zed", "Zed", pick("zed"), { icon: ICON.zed, on: cur === "zed" }),
      ...(!host ? [menuRow(t, "launcher-fo-finder", editorLabel("finder"), pick("finder"), { icon: ICON.finder, on: cur === "finder" })] : []),
      ...(hasOvitoRow(p) ? [menuRow(t, "launcher-fo-ovito", "OVITO", pick("ovito", false), { icon: ICON.ovito })] : []),
    ];
    return menu(t, "tendr-launcher-menu", rows);
  }
  return menu(t, "tendr-launcher-menu", [
    ...(hasOvitoRow(p) ? [ovitoMenuRow(t, { ...p, id: "launcher-ovito" })] : []),
    editorMenuRow(t, { ...p, id: "launcher-open" }),
  ]);
}
