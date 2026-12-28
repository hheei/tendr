// @ts-check
// "Open in <editor>" for the pane header, Files and SFTP. The app is chosen only in Settings → Tendr;
// files with atoms open in OVITO, with the chosen app as the other choice.
import {
  theme, window, focused, spaces, exec,
  notify, closeOverlay,
} from "herdr";
import { baseName } from "./hosts.js";
import { openInOvito, ovitoReads } from "./ovito.js";
import { openPointerPopup } from "./popup.js";
import { chosenEditor } from "./prefs.js";
import { iconButton, menu, menuHeight, menuRow, stop } from "./ui.js";

export const ICON = {
  vscode: "mods/tendr/icons/vscode.svg",
  zed: "mods/tendr/icons/zed.svg",
  finder: "mods/tendr/icons/finder.svg",
  ovito: "mods/tendr/icons/ovito.svg",
};

function editorLabel(action) {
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

/** Open a local or remote file/folder in VS Code, Zed, or (local only) Finder/file manager. */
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

/** The "Open in" menu of a file or folder. */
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

/** One "Open in <chosen app>" menu row for a file or folder; it closes its menu. */
export function editorMenuRow(t, { path, machine = null, isDir = false, id, overlay }) {
  const action = chosenEditor();
  return appRow(t, action, editorMenuLabel(action), () => { void openExternalTarget(action, { path, machine, isDir }); }, id, overlay);
}

/** For the files `hasOvitoRow` is true of. It goes first, as the app they open in by default. */
export function ovitoMenuRow(t, { path, machine = null, id, overlay }) {
  return appRow(t, "ovito", "Open in OVITO", () => { void openInOvito({ host: machine, path }); }, id, overlay);
}

/** @param {any} t @param {string} app @param {string} label @param {() => void} open @param {string} id @param {string} overlay */
const appRow = (t, app, label, open, id, overlay) => menuRow(t, id, label, () => { open(); closeOverlay(overlay); }, { icon: ICON[app] });

export function launcherButton(t, pane) {
  const action = chosenEditor();
  // Async work belongs to a Herdr-managed task, not the UI render cycle.
  return iconButton(t, `tendr-launcher-${pane.pane}`, ICON[action], null, (cx) => { cx.spawn(async () => { await openProject(action, pane); }); },
    { size: 20, color: t.dim });
}

export function renderLauncherMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  return menu(t, "tendr-launcher-menu", [
    ...(hasOvitoRow(p) ? [ovitoMenuRow(t, { ...p, id: "launcher-ovito" })] : []),
    editorMenuRow(t, { ...p, id: "launcher-open" }),
  ]);
}
