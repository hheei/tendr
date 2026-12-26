// @ts-check
// Herdr's built-in tabs mod (Apache-2.0), cloned as the tab bar view.
import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, spaces, panes, run, openOverlay, closeOverlay, theme, window, shared, setShared, layout, settings } from "herdr";
import { initChatDetector, syncChatDetector } from "./chat/index.js";
import { SFTP_OVERLAY_KEY } from "./sftp/index.js";
import { SKILLSHARE_OVERLAY_KEY } from "./skillshare/index.js";
import { SETTINGS_OVERLAY_KEY } from "./settings.js";
import { isSidebarFolded, toggleSidebar } from "./sidebar.js";
import { openPointerPopup } from "../lib/popup.js";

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
  view.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
  if (shared(SFTP_OVERLAY_KEY)) setShared(SFTP_OVERLAY_KEY, null);
  if (shared(SKILLSHARE_OVERLAY_KEY)) setShared(SKILLSHARE_OVERLAY_KEY, null);
  if (shared(SETTINGS_OVERLAY_KEY)) setShared(SETTINGS_OVERLAY_KEY, null);
  initChatDetector(view, cx);
  view.skillshareHosts = new Set();
}

// Skillshare UI is built into tendr, but its CLI runs on the active space's machine.
function syncSkillshare(view, space, cx) {
  const on = space?.machine;
  // Recheck on entry, retaining the last result while the probe runs.
  if (!space) view.skillshareCheck = null;
  else if (view.skillshareCheck?.on !== on) {
    const check = { on };
    view.skillshareCheck = check;
    cx.spawn(async (context) => {
      const script = 'PATH="$HOME/.local/bin:$HOME/go/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; command -v skillshare';
      const result = await exec("sh", ["-c", script], { on, timeout: 5000 }).catch(() => null);
      if (view.skillshareCheck !== check) return;
      if (result?.code === 0) view.skillshareHosts.add(on);
      else view.skillshareHosts.delete(on);
      context.notify();
    });
  }
  return view.skillshareHosts.has(on);
}

// The side panel is remembered per space: switching shows that space's choice
// (closed if it never had one), and opening or closing it records it.
function syncPanel(view, space, panel, body, enabled) {
  if (!space || !panel) return;
  const now = panel.hidden ? null : body?.active ?? null;
  if (space.id !== view.space) {
    const first = view.space === undefined;
    view.space = space.id; view.pending = null;
    if (!(first && !(space.id in view.panels))) {
      const stored = view.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
      if (want !== now) {
        view.pending = { want, until: Date.now() + 1000 };
        if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
        else run("layout.hide", { id: "panel" });
        return;
      }
    }
  }
  // Until the restore lands (or something else won), the old state isn't a choice.
  if (view.pending) {
    if (view.pending.want !== now && Date.now() < view.pending.until) return;
    view.pending = null;
  }
  if (view.panels[space.id] === now) return;
  view.panels[space.id] = now;
  localStorage.setItem("panels", JSON.stringify(view.panels));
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
  const panel = find(root, "panel"), body = find(root, "panel-body");
  const panels = /** @type {string[] | undefined} */ (shared("workspace.panels"));
  const enabled = [...(panels ?? ["files", "changes"])];
  syncPanel(view, space, panel, body, enabled);
  const toolButton = (id, label, icon, on, action) =>
    h_flex().id(`panel-${id}`).h(28).px(9).gap(5).flex_none().items_center().rounded(7).cursor_pointer()
      .text_size(12).bg(on ? t.background : TAB_TRANSPARENT).text_color(on ? t.foreground : t.muted)
      .when(on, el => el.font_medium())
      .when(!on, el => el.hover(s => s.bg(t.hover).text_color(t.foreground)))
      .on_mouse_down("left", stop)
      .on_click(action).child(svg(icon).size(14)).child(label);
  const panelButton = (id, label, icon) => {
    const on = panel && !panel.hidden && body?.active === id;
    return toolButton(id, label, icon, on, () => {
      if (on) run("layout.hide", { id: "panel" });
      else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
    });
  };
  const showSkills = syncSkillshare(view, space, cx);
  const skillsOverlayId = /** @type {string | null} */ (shared(SKILLSHARE_OVERLAY_KEY) ?? null);
  const skillsButton = toolButton("skills", "Skills", "mods/tendr/icons/skillshare/mark.svg", Boolean(skillsOverlayId), () => {
    if (skillsOverlayId) {
      closeOverlay(skillsOverlayId);
      setShared(SKILLSHARE_OVERLAY_KEY, null);
    } else {
      const id = openOverlay({
        mod: "tendr",
        kind: "window",
        key: "tendr-skillshare",
        frame: "none",
        width: 860,
        height: 580,
        props: { view: "skillshare" },
      });
      setShared(SKILLSHARE_OVERLAY_KEY, id);
    }
  });
  const sftpOverlayId = /** @type {string | null} */ (shared(SFTP_OVERLAY_KEY) ?? null);
  const sftpButton = toolButton("sftp", "Sftp", "mods/tendr/icons/sftp.svg", Boolean(sftpOverlayId), () => {
    if (sftpOverlayId) {
      closeOverlay(sftpOverlayId);
      setShared(SFTP_OVERLAY_KEY, null);
    } else {
      const id = openOverlay({
        mod: "tendr",
        kind: "window",
        key: "tendr-sftp",
        frame: "none",
        width: 860,
        height: 560,
        props: { view: "sftp" },
      });
      setShared(SFTP_OVERLAY_KEY, id);
    }
  });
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
  return h_flex().size_full().min_w(0).pl(lightsPadding).gap(4).items_center().bg(t.canvas)
    .on_mouse_up("left", () => { view.pressed = null; })
    .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
    .child(sidebarToggleBtn)
    .child(h_flex().id("tab-scroll").flex_initial().min_w(0).h_full().items_center().gap(4).overflow_x_scroll().children(shown.map(item)))
    .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(14), () => openPointerPopup({ mod: "new-menu", width: 250, height: 512 })))
    .child(div().flex_1())
    .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
    .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
    .child(sftpButton)
    .when(showSkills, el => el.child(skillsButton))
    .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
      .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
      .child(button("close-window", w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
}
