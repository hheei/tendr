// @ts-check
import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, theme, window, shared, setShared, layout, settings } from "herdr";
import { SFTP_OVERLAY_KEY, SLURM_OVERLAY_KEY } from "./lib/keys.js";
import { loadLazyModule, peekLazyModule } from "./lib/lazy.js";
import { findLayoutNode, indexPanesByTab, primaryTabPane } from "./lib/snapshot.js";
import { isSidebarFolded, toggleSidebar } from "./sidebar.js";
import { openPointerPopup, toggleWindow } from "./lib/popup.js";
import { opened } from "./lib/opened.js";
import { button, iconButton, row, statusMark } from "./lib/ui.js";

function ensureChatDetector(view, cx, space, allPanes) {
  if (view.chatDetectorMod) {
    view.chatDetectorMod.syncChatDetector(view, cx, space);
    return;
  }
  if (view.chatDetectorLoading || view.closed) return;
  if (!allPanes.some((p) => p.program?.agent)) return;
  const cached = peekLazyModule("chat/session");
  if (cached) {
    view.chatDetectorMod = cached;
    cached.initChatDetector(view, cx);
    return;
  }
  if (!cx?.spawn) return;
  view.chatDetectorLoading = true;
  cx.spawn(async (loadCx) => {
    try {
      const mod = await loadLazyModule("chat/session", () => import("./chat/session.js"));
      if (view.closed) return;
      view.chatDetectorMod = mod;
      mod.initChatDetector(view, loadCx);
    } finally {
      view.chatDetectorLoading = false;
    }
  });
}

export function initTabs(view, _cx) {
  view.drag = null;
  view.hoveredTab = null;
  view.closed = false;
  view.chatDetectorMod = null;
  view.chatDetectorLoading = false;
  if (shared(SFTP_OVERLAY_KEY)) setShared(SFTP_OVERLAY_KEY, null);
  if (shared(SLURM_OVERLAY_KEY)) setShared(SLURM_OVERLAY_KEY, null);
}

export async function closeTabs(view) {
  view.closed = true;
  if (view.chatDetectorMod) await view.chatDetectorMod.closeChatDetector(view);
}

export function renderTabs(view, cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const allSpaces = spaces();
  const space = allSpaces.find((p) => p.active);
  const allPanes = panes();
  ensureChatDetector(view, cx, space, allPanes);
  const panesByTab = indexPanesByTab(allPanes);
  const shown = space?.tabs ?? [];
  const item = (c, i) => {
    const program = primaryTabPane(panesByTab, c.id)?.program;
    const name = /^tb\d+$/.test(c.name) ? program?.name ?? "Terminal" : c.name;
    const showClose = Boolean(c.active || view.hoveredTab === c.id);
    const dragOver = view.drag && view.drag.overId === c.id && view.drag.id !== c.id;
    return row(t, `tab-${c.id}`, c.active).relative().px(10).font_medium()
      .text_color(c.active ? t.foreground : t.muted)
      .when(c.active, (el) => el.bg(t.background))
      .when(Boolean(dragOver), (el) => {
        const bar = div().id(`tab-insert-${c.id}`).absolute().top(3).bottom(3).w(2).bg(t.accent);
        return el.child(view.drag.fromIndex < i ? bar.right(0) : bar.left(0));
      })
      .on_hover((hovered, hoverCx) => {
        if (hovered && view.hoveredTab !== c.id) { view.hoveredTab = c.id; hoverCx.notify(); }
        else if (!hovered && view.hoveredTab === c.id) { view.hoveredTab = null; hoverCx.notify(); }
      })
      .on_mouse_down("left", (e, downCx) => {
        downCx.stop_propagation();
        view.drag = { id: c.id, overId: c.id, fromIndex: i };
        if (e.click_count === 2) run("tab.rename", { id: c.id });
      })
      .on_mouse_move((_e, moveCx) => {
        if (!view.drag || view.drag.overId === c.id) return;
        view.drag.overId = c.id;
        moveCx.notify();
      })
      .on_mouse_up("left", (_e, upCx) => {
        const fromId = view.drag?.id ?? null;
        view.drag = null;
        if (fromId !== null && fromId !== c.id) run("tab.move", { id: fromId, index: space.tabs.findIndex((x) => x.id === c.id) + 1 });
        else run("tab.select", { id: c.id });
        upCx.notify();
      })
      .on_mouse_down("right", (e, rightCx) => { rightCx.stop_propagation(); openPointerPopup({ mod: "menu", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }, e); })
      .when(Boolean(program?.icon), (el) => el.child(div().flex_none().opacity(c.active ? 0.9 : 0.65)
        .child(program.tint ? svg(program.icon).size(14).text_color(c.active ? t.foreground : t.muted) : image(program.icon).size(14))))
      .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
      .children(statusMark(t, c.status))
      .child(div().id(`close-slot-${c.id}`).size(20).mr(-4).flex_none().flex().items_center().justify_center()
        .opacity(showClose ? 1 : 0).transition("opacity", { duration: 100, easing: "ease-out" })
        .when(showClose, (el) => el.child(iconButton(t, `close-${c.id}`, "mods/pane/close.svg", null, () => run("tab.close", { id: c.id }), { size: 20, color: t.dim }))));
  };
  const root = /** @type {any} */ (layout());
  const sidebar = findLayoutNode(root, "sidebar");
  const w = window();
  const sidebarOccupied = sidebar?.hidden ? 0 : (sidebar?.size?.px ?? 0) + 12;
  const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
    ? Math.max(0, (root.traffic_lights[0] + 64) / Number(settings().zoom) - sidebarOccupied)
    : 0;
  const panel = findLayoutNode(root, "panel"), wanted = Boolean(opened());
  if (panel && Boolean(panel.hidden) === wanted) run(wanted ? "layout.show" : "layout.hide", { id: "panel" });
  const sftpOpen = shared(SFTP_OVERLAY_KEY);
  const slurmOpen = shared(SLURM_OVERLAY_KEY);
  const windows = w?.platform === "windows";
  return h_flex().size_full().min_w(0).pl(lightsPadding).gap(4).items_center()
    .on_mouse_up("left", () => { view.drag = null; })
    .on_window_mouse_move((e, moveCx) => {
      if (e.pressed_button === "left" || !view.drag) return;
      view.drag = null;
      moveCx.notify();
    })
    .on_scroll_wheel((e) => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
    .child(iconButton(t, "tendr-sidebar-toggle", "mods/workspace-chrome/sidebar.svg", isSidebarFolded(root) ? "Expand sidebar" : "Fold sidebar", toggleSidebar).mr(4))
    .child(h_flex().id("tab-scroll").flex_initial().min_w(0).h_full().items_center().gap(4).overflow_x_scroll().children(shown.map(item)))
    .child(iconButton(t, "tab-new", "mods/workspace-chrome/plus.svg", null, () => openPointerPopup({ mod: "new-menu", width: 250, height: 512 })))
    .child(div().flex_1())
    .child(button(t, "panel-slurm", "Slurm", () => toggleWindow("slurm", SLURM_OVERLAY_KEY, slurmOpen, 620, 960), { kind: "quiet", icon: "mods/tendr/icons/slurm.svg", on: Boolean(slurmOpen) }))
    .child(button(t, "panel-sftp", "Sftp", () => toggleWindow("sftp", SFTP_OVERLAY_KEY, sftpOpen, 560), { kind: "quiet", icon: "mods/tendr/icons/sftp.svg", on: Boolean(sftpOpen) }))
    .when(w?.buttons, (el) => el
      .child(iconButton(t, "minimize", windows ? svg("mods/tabs/win-min.svg").size(16) : "−", null, () => run("window.minimize")))
      .child(iconButton(t, "maximize", windows ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", null, () => run("window.maximize")))
      .child(iconButton(t, "close-window", windows ? svg("mods/tabs/win-close.svg").size(16) : "mods/pane/close.svg", null, () => run("window.close"))));
}
