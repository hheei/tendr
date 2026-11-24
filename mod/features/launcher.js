// @ts-check
// Project launcher feature: open a pane's cwd (or space folder) in VS Code or local file manager.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  theme, window, focused, spaces, exec, shared, setShared,
  notify, openOverlay, closeOverlay,
} from "herdr";

export const LAST_ACTION_KEY = "tendr.launcher.last-action";
const ACTIONS = ["vscode", "zed", "finder"];
export const ICON = {
  vscode: "mods/tendr/icons/vscode.svg",
  zed: "mods/tendr/icons/zed.svg",
  finder: "mods/tendr/icons/finder.svg",
};

export function lastAction() {
  const saved = shared(LAST_ACTION_KEY);
  return typeof saved === "string" && ACTIONS.includes(saved) ? saved : "vscode";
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

async function launch(action, t) {
  const platform = window().platform;
  if (action === "finder") {
    if (t.machine) {
      notify({
        title: "Remote folder",
        body: "A remote path is not a local folder. Mount it locally or use VS Code Remote SSH.",
        level: "warning",
      });
      return;
    }
    const opener = platform === "macos" ? "open"
      : platform === "windows" ? "explorer.exe"
      : "xdg-open";
    const result = await exec(opener, [t.cwd]);
    if (result.code !== 0) throw new Error(result.stderr || `${opener} exited with ${result.code}`);
    return;
  }
  if (action === "zed") {
    const targetArg = t.machine
      ? `ssh://${t.machine}${t.cwd.startsWith("/") ? t.cwd : `/${t.cwd}`}`
      : t.cwd;
    const result = await exec("zed", [targetArg]);
    if (result.code !== 0) throw new Error(result.stderr || `zed exited with ${result.code}`);
    return;
  }
  const args = t.machine ? ["--remote", `ssh-remote+${t.machine}`, t.cwd] : [t.cwd];
  const result = await exec("code", args);
  if (result.code !== 0) throw new Error(result.stderr || `code exited with ${result.code}`);
}

export async function openAction(action, pane) {
  const t = target(pane);
  if (!t) {
    notify({ title: "No active directory", body: "Focus a terminal in a Space.", level: "warning" });
    return;
  }
  // The remembered choice is what the user chose, even when launching fails.
  setShared(LAST_ACTION_KEY, action);
  try {
    await launch(action, t);
  } catch (error) {
    notify({ title: "Cannot open project", body: String(error), level: "error" });
  }
}

export function launcherButton(t, pane) {
  const action = lastAction();
  return div().id(pane ? `tendr-launcher-${pane.pane}` : "tendr-launcher-button")
    .p(3).rounded(4).flex_none()
    .flex().items_center().justify_center()
    .text_color(t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, context) => context.stop_propagation())
    .on_mouse_down("right", (_e, context) => {
      context.stop_propagation();
      openOverlay({
        mod: "tendr", kind: "popup", at: "pointer",
        width: 192, height: 122, props: { view: "launcher-menu" },
      });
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
  const row = (action, label) =>
    h_flex().id(`action-${action}`).h(34).gap(10).px(10)
      .items_center().rounded(7)
      .text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        closeOverlay(p.overlay);
        // Context menu changes the default; only a later left click launches.
        setShared(LAST_ACTION_KEY, action);
      })
      .child(svg(ICON[action]).size(17).flex_none())
      .child(div().text_size(12.5).child(label));
  return v_flex().id("tendr-launcher-menu").w_full().p(5)
    .gap(2).bg(t.popover)
    .children([
      row("vscode", "Open in VS Code"),
      row("zed", "Open in Zed"),
      row("finder", window().platform === "macos" ? "Open in Finder" : "Open in File Manager"),
    ]);
}
