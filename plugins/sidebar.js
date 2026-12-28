// @ts-check
// The sidebar: three tabs (spaces, files, changes) and the buttons at its foot.
// What is chosen here opens on the right: a space in the terminal, a file or a diff in viewer.js.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  exec, layout, run, setShared, shared, spaces, theme, updates, window,
} from "herdr";
import { ChangesList } from "./changes.js";
import { closeFiles, initFiles, renderFiles } from "./files.js";
import { toggleWindow } from "./lib/popup.js";
import { TEXT, button, dot, iconButton } from "./lib/ui.js";
import { SKILLSHARE_OVERLAY_KEY } from "./skillshare/index.js";
import { Spaces } from "./spaces.js";

const SIDEBAR_ID = "sidebar";
const DEFAULT_SIDEBAR_WIDTH = 268;
const EXPANDED_MIN_WIDTH = 160;

const SEARCH = "mods/workspace-chrome/search.svg";

const TABS = [
  { id: "spaces", label: "Spaces", icon: "mods/workspace-chrome/server.svg" },
  { id: "files", label: "Files", icon: "mods/workspace-chrome/folder.svg" },
  { id: "changes", label: "Changes", icon: "mods/workspace-chrome/git-compare.svg" },
];

function findSidebarNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findSidebarNode(child, id);
    if (found) return found;
  }
  return null;
}

export function sidebarWidth() {
  const node = findSidebarNode(/** @type {any} */ (layout()), SIDEBAR_ID);
  if (!node || node.hidden) return 0;
  return typeof node.size?.px === "number" ? node.size.px : DEFAULT_SIDEBAR_WIDTH;
}

export function isSidebarFolded() {
  const node = findSidebarNode(/** @type {any} */ (layout()), SIDEBAR_ID);
  if (!node) return false;
  if (node.hidden) return true;
  return typeof node.size?.px === "number" && node.size.px < EXPANDED_MIN_WIDTH;
}

function railWidth() {
  // 32px rail (Herdr's Spaces draws cells that wide) + workspace-row's 6px left padding + 6px right gap = uniform 6px spacing on both sides.
  return 32;
}

function widthKey() {
  return JSON.stringify(["sidebar.width", shared("layout") || "tendr"]);
}

export function toggleSidebar() {
  const node = findSidebarNode(/** @type {any} */ (layout()), SIDEBAR_ID);
  if (!node) return;
  const w = typeof node.size?.px === "number" ? node.size.px : DEFAULT_SIDEBAR_WIDTH;
  if (node.hidden || w < EXPANDED_MIN_WIDTH) {
    const saved = shared(widthKey());
    const restore = typeof saved === "number" && saved >= EXPANDED_MIN_WIDTH ? saved : DEFAULT_SIDEBAR_WIDTH;
    run("layout.resize", { id: SIDEBAR_ID, px: restore });
    if (node.hidden) run("layout.show", { id: SIDEBAR_ID });
    return;
  }
  setShared(widthKey(), w);
  run("layout.resize", { id: SIDEBAR_ID, px: railWidth() });
}

function searchPaletteBox(t, mac) {
  return button(t, "tendr-sidebar-search", div().flex_1().min_w(0).truncate().child("Search or run"), () => run("app.palette"), {
    icon: SEARCH, color: t.muted,
  }).flex_1().child(div().flex_none().text_size(TEXT.tiny).text_color(t.dim).child(mac ? "⌘⇧P" : "Ctrl⇧P"));
}

/** Top header strip of the sidebar (drag region for macOS traffic lights; search pill on Linux/Win). */
export function renderSidebarTop() {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const w = window();
  const mac = w?.platform === "macos";
  const hasLights = mac && !w?.fullscreen && w?.titlebar === "none";
  const folded = isSidebarFolded();

  if (hasLights) {
    // Keep the top 40px strip unobstructed for macOS traffic lights (window_drag handled by layout block).
    return div().id("tendr-sidebar-top").size_full();
  }
  if (folded) {
    return h_flex()
      .id("tendr-sidebar-top")
      .size_full().items_center().justify_center()
      .child(iconButton(t, "tendr-rail-search", SEARCH, "Search or run", () => run("app.palette")));
  }
  return h_flex()
    .id("tendr-sidebar-top")
    .size_full().items_center()
    .child(searchPaletteBox(t, mac));
}

// Skillshare UI is built into tendr, but its CLI runs on the active space's machine.
function hasSkillshare(view, cx) {
  const space = spaces().find((s) => s.active);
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

export function initSidebar(view, cx) {
  view.tab = TABS.find((tab) => tab.id === localStorage.getItem("sidebar.tab"))?.id ?? "spaces";
  view.spaces = new Spaces();
  view.files = initFiles(cx);
  view.changes = new ChangesList();
  view.skillshareHosts = new Set();
  if (shared(SKILLSHARE_OVERLAY_KEY)) setShared(SKILLSHARE_OVERLAY_KEY, null);
}

export function closeSidebar(view) {
  closeFiles(view.files);
}

function renderTabButtons(view, t, folded) {
  return TABS.map(({ id, label, icon }) => iconButton(t, `sidebar-tab-${id}`, icon, label, (cx) => {
    view.tab = id;
    localStorage.setItem("sidebar.tab", id);
    if (folded) toggleSidebar();
    cx.notify();
  }, { on: !folded && view.tab === id }));
}

function renderFoot(view, t, folded, cx) {
  const { app, mode } = updates();
  const hasUpdate = Boolean(app?.ready || (app?.available && !(mode === "auto" && app?.downloading)));
  const skillsOpen = shared(SKILLSHARE_OVERLAY_KEY);
  return (folded ? v_flex().gap(4).pt(4) : h_flex().h(36).gap(2)).flex_none().items_center()
    .border_t(1).border_color(t.border)
    .child(iconButton(t, "sidebar-add-host", "mods/workspace-chrome/plus.svg", "Add host", () => run("mod.open", { name: "machine-add" })))
    .when(hasSkillshare(view, cx), (el) => el.child(iconButton(t, "sidebar-skills", "mods/tendr/icons/skillshare/mark.svg", "Skills",
      () => toggleWindow("skillshare", SKILLSHARE_OVERLAY_KEY, skillsOpen, 580), { on: Boolean(skillsOpen) })))
    .when(!folded, (el) => el.child(div().flex_1()))
    .child(iconButton(t, "sidebar-settings", "mods/workspace-chrome/settings.svg", "Settings", () => run("app.settings"))
      .relative().when(hasUpdate, (el) => el.child(dot(t.accent, 5).absolute().top(4).right(4))));
}

export function renderSidebar(view, cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const w = window();
  const mac = w?.platform === "macos";
  const folded = isSidebarFolded();
  view.files.shown = !folded && view.tab === "files";
  view.changes.shown = !folded && view.tab === "changes";
  const tabs = renderTabButtons(view, t, folded);
  return v_flex()
    .id("tendr-sidebar")
    .size_full().min_h(0).text_size(TEXT.body).text_color(t.foreground)
    // On macOS the strip above has the traffic lights in place of the search box.
    .when(mac && !folded && !w?.fullscreen, (el) => el.child(
      h_flex().flex_none().pb(6).child(searchPaletteBox(t, mac)),
    ))
    .child(folded
      ? v_flex().flex_none().gap(4).pb(6).mb(6).items_center().border_b(1).border_color(t.border).children(tabs)
      : h_flex().flex_none().gap(2).pb(6).items_center().children(tabs))
    .child(view.files.shown ? renderFiles(view.files, t, cx)
      : view.changes.shown ? view.changes.renderList(t, cx)
      : view.spaces.renderList(folded, cx))
    .child(renderFoot(view, t, folded, cx));
}
