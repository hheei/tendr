// @ts-check
// Herdr's built-in tabs mod (Apache-2.0), cloned as the tab bar view.
import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, theme, window, shared, setShared, layout, settings } from "herdr";
import { initChatDetector, syncChatDetector } from "./chat/index.js";
import { SFTP_OVERLAY_KEY } from "./sftp/index.js";
import { isSidebarFolded, toggleSidebar } from "./sidebar.js";
import { openPointerPopup, toggleWindow } from "./lib/popup.js";
import { opened } from "./lib/opened.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export function initTabs(view, cx) {
  view.pressed = null;
  if (shared(SFTP_OVERLAY_KEY)) setShared(SFTP_OVERLAY_KEY, null);
  initChatDetector(view, cx);
}

const TAB_TRANSPARENT = /** @type {import("gpui-kit").Color} */ ("#00000000");

export function renderTabs(view, cx) {
  syncChatDetector(view, cx);
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const space = spaces().find(p => p.active);
  const shown = space?.tabs ?? [];
  const stop = (_e, cx) => cx.stop_propagation();
  const button = (id, label, action) => div().id(id).size(28).flex_none().flex().items_center().justify_center().rounded(7).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", stop).on_click(action).child(label);
  const item = (c, i) => {
    const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
    const name = /^tb\d+$/.test(c.name) ? program?.name ?? "Terminal" : c.name;
    return h_flex().id(`tab-${c.id}`).h(28).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.5)
      .bg(c.active ? t.background : TAB_TRANSPARENT)
      .when(c.active, el => el.font_medium())
      .text_color(c.active ? t.foreground : t.muted)
      .when(!c.active, el => el.hover(s => s.bg(t.hover).text_color(t.foreground)))
      .cursor_pointer()
      .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); view.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
      .on_mouse_up("left", () => {
        const from = view.pressed; view.pressed = null;
        if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
        else run("tab.select", { id: c.id });
      })
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); openPointerPopup({ mod: "menu", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }, e); })
      .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 0.9 : 0.65)
        .child(program.tint ? svg(program.icon).size(14).text_color(c.active ? t.foreground : t.muted) : image(program.icon).size(14))))
      .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
      .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
      .when(c.active, el => el.child(div().id(`close-${c.id}`).size(18).flex_none().flex().items_center().justify_center().rounded(4)
        .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(11))));
  };
  const root = /** @type {any} */ (layout()), sidebar = find(root, "sidebar"), w = window();
  const sidebarOccupied = sidebar?.hidden ? 0 : (sidebar?.size?.px ?? 0) + 12;
  const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
    ? Math.max(0, (root.traffic_lights[0] + 64) / Number(settings().zoom) - sidebarOccupied)
    : 0;
  const panel = find(root, "panel"), wanted = Boolean(opened());
  if (panel && Boolean(panel.hidden) === wanted) run(wanted ? "layout.show" : "layout.hide", { id: "panel" });
  const sftpOpen = shared(SFTP_OVERLAY_KEY);
  const sftpButton = h_flex().id("panel-sftp").h(28).px(9).gap(5).flex_none().items_center().rounded(7).cursor_pointer()
    .text_size(12).bg(sftpOpen ? t.background : TAB_TRANSPARENT).text_color(sftpOpen ? t.foreground : t.muted)
    .when(Boolean(sftpOpen), el => el.font_medium())
    .when(!sftpOpen, el => el.hover(s => s.bg(t.hover).text_color(t.foreground)))
    .on_mouse_down("left", stop)
    .on_click(() => toggleWindow("sftp", SFTP_OVERLAY_KEY, sftpOpen, 560))
    .child(svg("mods/tendr/icons/sftp.svg").size(14)).child("Sftp");
  const sidebarFolded = isSidebarFolded();
  const sidebarToggleBtn = div()
    .id("tendr-sidebar-toggle")
    .size(28).mr(4).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
    .bg(TAB_TRANSPARENT)
    .text_color(t.muted)
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .tooltip(sidebarFolded ? "Expand sidebar" : "Fold sidebar")
    .on_mouse_down("left", stop)
    .on_click(toggleSidebar)
    .child(svg("mods/workspace-chrome/sidebar.svg").size(14));
  return h_flex().size_full().min_w(0).pl(lightsPadding).gap(4).items_center()
    .on_mouse_up("left", () => { view.pressed = null; })
    .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
    .child(sidebarToggleBtn)
    .child(h_flex().id("tab-scroll").flex_initial().min_w(0).h_full().items_center().gap(4).overflow_x_scroll().children(shown.map(item)))
    .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(14), () => openPointerPopup({ mod: "new-menu", width: 250, height: 512 })))
    .child(div().flex_1())
    .child(sftpButton)
    .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
      .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
      .child(button("close-window", w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
}
