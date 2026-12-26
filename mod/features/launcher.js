// @ts-check
// Shared external editor launcher & "Open in <editor>" menu used by pane header, Files panel, and SFTP.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  theme, window, focused, spaces, exec, shared, setShared,
  notify, closeOverlay,
} from "herdr";
import { openPointerPopup } from "./popup.js";

export const LAST_ACTION_KEY = "tendr.launcher.last-action";
export const EDITOR_ACTIONS = /** @type {const} */ (["vscode", "zed", "finder"]);
export const ICON = {
  vscode: "mods/tendr/icons/vscode.svg",
  zed: "mods/tendr/icons/zed.svg",
  finder: "mods/tendr/icons/finder.svg",
};

export function editorLabel(action) {
  if (action === "zed") return "Zed";
  if (action === "finder") return window()?.platform === "macos" ? "Finder" : "File Manager";
  return "VS Code";
}

export function editorMenuLabel(action) {
  return `Open in ${editorLabel(action)}`;
}

export function lastAction() {
  const saved = shared(LAST_ACTION_KEY);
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
export async function openInExternal(action, { path, machine = null, isDir = false }) {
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

export async function openAction(action, pane) {
  const t = target(pane);
  if (!t) {
    notify({ title: "No active directory", body: "Focus a terminal in a Space.", level: "warning" });
    return;
  }
  // The remembered choice is what the user chose, even when launching fails.
  setShared(LAST_ACTION_KEY, action);
  await openExternalTarget(action, { path: t.cwd, machine: t.machine, isDir: true }, "Cannot open project");
}

export function openEditorMenu(targetInfo = null, event = null) {
  const menuProps = targetInfo
    ? {
      view: "launcher-menu",
      path: targetInfo.path,
      machine: targetInfo.machine ?? null,
      isDir: Boolean(targetInfo.isDir),
    }
    : { view: "launcher-menu" };
  openPointerPopup({
    mod: "tendr",
    width: 192,
    height: 122,
    props: menuProps,
  }, event);
}

export function editorMenuRows(t, { idPrefix = "action", height = 34, iconSize = 17, gap = 10, rounded = 7, onSelect }) {
  return EDITOR_ACTIONS.map((action) =>
    h_flex().id(`${idPrefix}-${action}`).h(height).gap(gap).px(10)
      .items_center().rounded(rounded)
      .text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((e, cx) => onSelect(action, e, cx))
      .child(svg(ICON[action]).size(iconSize).flex_none())
      .child(div().text_size(12.5).child(editorMenuLabel(action))));
}

export function launcherButton(t, pane) {
  const action = lastAction();
  return div().id(pane ? `tendr-launcher-${pane.pane}` : "tendr-launcher-button")
    .p(3).rounded(4).flex_none()
    .flex().items_center().justify_center()
    .text_color(t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, context) => context.stop_propagation())
    .on_mouse_down("right", (e, context) => {
      context.stop_propagation();
      openEditorMenu(null, e);
    })
    .on_click((_e, context) => {
      context.stop_propagation();
      // Async work belongs to a Herdr-managed task, not the UI render cycle.
      context.spawn(async () => { await openAction(action, pane); });
    })
    .child(svg(ICON[action]).size(14));
}

export function renderLauncherMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  return v_flex().id("tendr-launcher-menu").w_full().p(5)
    .gap(2).bg(t.popover)
    .children(editorMenuRows(t, {
      idPrefix: "action",
      onSelect: (action) => {
        if (p.path) {
          void openExternalTarget(action, {
            path: p.path,
            machine: p.machine ?? null,
            isDir: Boolean(p.isDir),
          });
          closeOverlay(p.overlay);
          return;
        }
        closeOverlay(p.overlay);
        // Context menu changes the default; only a later left click launches.
        setShared(LAST_ACTION_KEY, action);
      },
    }));
}
