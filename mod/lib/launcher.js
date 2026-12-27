// @ts-check
// "Open in <editor>" for the pane header, Files panel and SFTP. The app is chosen only in Tendr Settings;
// files with atoms open in OVITO, with the chosen app as the other choice.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  theme, window, focused, spaces, exec, shared,
  notify, closeOverlay,
} from "herdr";
import { baseName } from "./hosts.js";
import { openInOvito, ovitoReads } from "./ovito.js";
import { openPointerPopup } from "./popup.js";

export const EDITOR_KEY = "tendr.launcher.last-action";
const EDITOR_ACTIONS = /** @type {const} */ (["vscode", "zed", "finder"]);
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

/** The app chosen in Tendr Settings. */
export function chosenEditor() {
  const saved = shared(EDITOR_KEY);
  return typeof saved === "string" && EDITOR_ACTIONS.includes(/** @type {any} */ (saved)) ? saved : "vscode";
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
    height: hasOvitoRow({ path, isDir }) ? 80 : 46,
    props: { view: "launcher-menu", path, machine, isDir },
  }, event);
}

export const hasOvitoRow = ({ path, isDir = false }) => !isDir && ovitoReads(baseName(path));

/** The button above a preview: opens the file in OVITO if that reads it, else in the chosen app, which is then on the
 *  right-click menu. @param {any} t @param {import("../preview/index.js").PreviewFile} file */
export function openFileButton(t, { host, path, name }) {
  const editor = chosenEditor();
  const ovito = hasOvitoRow({ path });
  return div()
    .id("preview-open-editor")
    .size(24).flex_none().flex().items_center().justify_center()
    .rounded(5).text_color(t.muted).cursor_pointer()
    .tooltip(ovito ? `Open in OVITO (right-click: ${editorMenuLabel(editor)})` : editorMenuLabel(editor))
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(ovito, (el) => el.on_mouse_down("right", (e, cx) => {
      cx.stop_propagation();
      openEditorMenu({ path, machine: host, isDir: false }, e);
    }))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      cx.spawn(async () => {
        if (ovito) await openInOvito({ host, path, name });
        else await openExternalTarget(editor, { path, machine: host, isDir: false });
      });
    })
    .child(svg(ICON[ovito ? "ovito" : editor]).size(14));
}

/** One "Open in <chosen app>" menu row for a file or folder; it closes its menu. */
export function editorMenuRow(t, { path, machine = null, isDir = false, ...look }) {
  const action = chosenEditor();
  return appRow(t, action, editorMenuLabel(action), () => { void openExternalTarget(action, { path, machine, isDir }); }, look);
}

/** For the files `hasOvitoRow` is true of. It goes first, as the app they open in by default. */
export function ovitoMenuRow(t, { path, machine = null, ...look }) {
  return appRow(t, "ovito", "Open in OVITO", () => { void openInOvito({ host: machine, path }); }, look);
}

/** @param {any} t @param {string} icon @param {string} label @param {() => void} open @param {any} look */
function appRow(t, icon, label, open, { id, overlay, height = 34, iconSize = 17, gap = 10, rounded = 7 }) {
  return h_flex().id(id).h(height).gap(gap).px(10)
    .items_center().rounded(rounded)
    .text_color(t.foreground).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click(() => {
      open();
      closeOverlay(overlay);
    })
    .child(svg(ICON[icon]).size(iconSize).flex_none())
    .child(div().text_size(12.5).child(label));
}

export function launcherButton(t, pane) {
  const action = chosenEditor();
  return div().id(pane ? `tendr-launcher-${pane.pane}` : "tendr-launcher-button")
    .p(3).rounded(4).flex_none()
    .flex().items_center().justify_center()
    .text_color(t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, context) => context.stop_propagation())
    .on_click((_e, context) => {
      context.stop_propagation();
      // Async work belongs to a Herdr-managed task, not the UI render cycle.
      context.spawn(async () => { await openProject(action, pane); });
    })
    .child(svg(ICON[action]).size(14));
}

export function renderLauncherMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  return v_flex().id("tendr-launcher-menu").w_full().p(5).bg(t.popover)
    .when(hasOvitoRow(p), (el) => el.child(ovitoMenuRow(t, { ...p, id: "launcher-ovito" })))
    .child(editorMenuRow(t, { ...p, id: "launcher-open" }));
}
