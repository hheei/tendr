// @ts-check
// The sidebar: three tabs (hosts with their spaces, files, changes) and the buttons at its foot.
// What is chosen here opens on the right: a space in the terminal, a file or a diff in viewer.js.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  appHome, checking, exec, hc, layout, nextCommand,
  readTextFile, run, setShared, shared, spaces, theme, updates, window,
  writeTextFile,
} from "herdr";
import { ChangesList } from "./changes.js";
import { closeFiles, initFiles, renderFiles } from "./files.js";
import { shortPath } from "./lib/folder.js";
import { openPointerPopup, toggleWindow } from "./lib/popup.js";
import { SKILLSHARE_OVERLAY_KEY } from "./skillshare/index.js";

export const MACHINE_ORDER_KEY = "tendr.spaces.machineOrder";
export const LOCAL_MACHINE_KEY = "__local__";
const SIDEBAR_ID = "sidebar";
const DEFAULT_SIDEBAR_WIDTH = 268;
const EXPANDED_MIN_WIDTH = 160;
const SIDEBAR_TRANSPARENT = /** @type {import("gpui-kit").Color} */ ("#00000000");

const TABS = [
  { id: "hosts", label: "Hosts", icon: "mods/workspace-chrome/server.svg" },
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
  // 28px rail + workspace-row's 6px left padding + 6px right gap = uniform 6px spacing on both sides.
  return 28;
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

/** Convert machine name (null for local) to stable persistence key. */
export function machineKey(machine) {
  return machine ? String(machine) : LOCAL_MACHINE_KEY;
}

/** Order discovered machine keys by saved custom order, appending new hosts alphabetically (local first if unsaved). */
export function orderMachineKeys(discovered, savedOrder) {
  const unique = [...new Set(discovered)];
  const saved = Array.isArray(savedOrder) ? savedOrder.filter((k) => unique.includes(k)) : [];
  const rest = unique
    .filter((k) => !saved.includes(k))
    .sort((a, b) => {
      if (a === LOCAL_MACHINE_KEY) return -1;
      if (b === LOCAL_MACHINE_KEY) return 1;
      return a.localeCompare(b);
    });
  return [...saved, ...rest];
}

/** Move `fromKey` to `toKey`'s position in a key array. */
export function reorderMachineKeys(keys, fromKey, toKey) {
  const list = [...keys];
  const from = list.indexOf(fromKey);
  const to = list.indexOf(toKey);
  if (from < 0 || to < 0 || from === to) return list;
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  return list;
}

/** Return machine keys and spaces flattened in the exact GUI sidebar order. */
export function orderedSpaces(sp, coreMachines, savedOrder) {
  const list = sp ?? [];
  const discovered = [
    LOCAL_MACHINE_KEY,
    ...list.map((s) => machineKey(s.machine)),
    ...(coreMachines ?? []).map((m) => machineKey(m.name)),
  ];
  const machineKeys = orderMachineKeys(discovered, savedOrder);
  const ordered = machineKeys.flatMap((mKey) => list.filter((s) => machineKey(s.machine) === mKey));
  return { machineKeys, spaces: ordered };
}

function mapGlobalSpaceBinding(binding) {
  if (typeof binding === "string") {
    if (binding === "space.next" || binding === "project.next") return "tendr.space.next";
    if (binding === "space.prev" || binding === "project.prev") return "tendr.space.prev";
    const m = /^(?:space|project)\.select:([1-9]\d*)$/.exec(binding);
    if (m) return `tendr.space.select:${m[1]}`;
    return null;
  }
  if (binding && typeof binding === "object" && !Array.isArray(binding)) {
    const cmd = binding.command;
    if (cmd === "space.next" || cmd === "project.next") return "tendr.space.next";
    if (cmd === "space.prev" || cmd === "project.prev") return "tendr.space.prev";
    if ((cmd === "space.select" || cmd === "project.select") && binding.args?.id == null) {
      const idx = binding.args?.index;
      if (Number.isInteger(idx) && idx >= 1) return `tendr.space.select:${idx}`;
    }
  }
  return null;
}

function isManagedTendrSpaceAction(action) {
  return typeof action === "string" && (
    action === "tendr.space.next"
    || action === "tendr.space.prev"
    || /^tendr\.space\.select:[1-9]\d*$/.test(action)
  );
}

/**
 * Mirror global space-navigation bindings (default or user-customized) into `layout:tendr`
 * so `space.select` / `space.next` / `space.prev` follow the GUI order when tendr is active.
 */
export function syncLayoutTendrKeys(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { changed: false, text: rawText };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { changed: false, text: rawText };
  }
  const globalMap = parsed.global && typeof parsed.global === "object" && !Array.isArray(parsed.global)
    ? parsed.global
    : {};
  const desired = new Map();
  for (const [keyCombo, binding] of Object.entries(globalMap)) {
    const mapped = mapGlobalSpaceBinding(binding);
    if (mapped) desired.set(keyCombo, mapped);
  }

  const hasSection = Object.prototype.hasOwnProperty.call(parsed, "layout:tendr");
  const existing = hasSection && parsed["layout:tendr"] && typeof parsed["layout:tendr"] === "object" && !Array.isArray(parsed["layout:tendr"])
    ? parsed["layout:tendr"]
    : {};
  const next = { ...existing };

  for (const [keyCombo, action] of Object.entries(next)) {
    if (isManagedTendrSpaceAction(action) && desired.get(keyCombo) !== action) {
      delete next[keyCombo];
    }
  }
  for (const [keyCombo, action] of desired.entries()) {
    if (!(keyCombo in next)) {
      next[keyCombo] = action;
    }
  }

  const existingKeys = Object.keys(existing);
  const nextKeys = Object.keys(next);
  const sameSection = (hasSection === (nextKeys.length > 0))
    && existingKeys.length === nextKeys.length
    && existingKeys.every((k) => next[k] === existing[k]);
  if (sameSection) return { changed: false, text: rawText };

  if (nextKeys.length === 0) delete parsed["layout:tendr"];
  else parsed["layout:tendr"] = next;
  return { changed: true, text: `${JSON.stringify(parsed, null, 2)}\n` };
}

/** Dispatch `space.select:<N>` / `space.next` / `space.prev` against GUI-ordered spaces. */
export function executeSpaceCommand(cmd, view) {
  const { spaces: ordered } = orderedSpaces(
    spaces() ?? [],
    view?.coreMachines ?? [],
    shared(MACHINE_ORDER_KEY) ?? null,
  );
  if (ordered.length === 0) return false;
  if (cmd === "space.next" || cmd === "space.prev") {
    const idx = ordered.findIndex((s) => s.active);
    const targetIdx = idx < 0
      ? 0
      : (cmd === "space.next" ? (idx + 1) % ordered.length : (idx + ordered.length - 1) % ordered.length);
    run("space.select", { id: ordered[targetIdx].id });
    return true;
  }
  if (typeof cmd === "string" && cmd.startsWith("space.select:")) {
    const n = Number(cmd.slice("space.select:".length));
    if (Number.isInteger(n) && n >= 1 && n <= ordered.length) {
      run("space.select", { id: ordered[n - 1].id });
    }
    return true;
  }
  return false;
}

/** The color a space was given in its menu. @returns {import("gpui-kit").Color | null} */
function spaceColor(t, id) {
  const token = shared("space.colors")?.[id];
  return token ? /** @type {import("gpui-kit").Color} */ (t[token] ?? token) : null;
}

function searchPaletteBox(t, mac) {
  return h_flex()
    .id("tendr-sidebar-search")
    .flex_1().h(26).px(8).gap(6).items_center().rounded(7).cursor_pointer()
    .bg(t.raised).border_1().border_color(t.border)
    .text_size(12).text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => run("app.palette"))
    .child(svg("mods/workspace-chrome/search.svg").size(12).flex_none().text_color(t.dim))
    .child(div().flex_1().min_w(0).truncate().child("Search or run"))
    .child(div().flex_none().text_size(10.5).text_color(t.dim).child(mac ? "⌘⇧P" : "Ctrl⇧P"));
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
      .child(
        div()
          .id("tendr-rail-search")
          .size(28).flex().items_center().justify_center().rounded(7).cursor_pointer()
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Search or run")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => run("app.palette"))
          .child(svg("mods/workspace-chrome/search.svg").size(14)),
      );
  }
  return h_flex()
    .id("tendr-sidebar-top")
    .size_full().items_center()
    .child(searchPaletteBox(t, mac));
}

async function fetchCoreMachines(view, cx) {
  try {
    const result = await hc(["machine", "ls", "--json"]);
    if (result?.code === 0) {
      const parsed = JSON.parse(result.stdout || "{}");
      view.coreMachines = (parsed.machines ?? []).filter((m) => !m.temporary);
      cx.notify();
    }
  } catch {
    // Ignore transient hc lookup errors.
  }
}

async function syncTendrSpaceKeybindings() {
  try {
    const path = `${appHome()}/keys.json`;
    const raw = await readTextFile(path);
    if (raw == null) return;
    const { changed, text } = syncLayoutTendrKeys(raw);
    if (changed) await writeTextFile(path, text, raw);
  } catch {
    // Ignore transient keymap read/write errors (e.g. concurrent user edit).
  }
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
  view.tab = TABS.find((tab) => tab.id === localStorage.getItem("sidebar.tab"))?.id ?? "hosts";
  view.files = initFiles(cx);
  view.changes = new ChangesList();
  view.skillshareHosts = new Set();
  if (shared(SKILLSHARE_OVERLAY_KEY)) setShared(SKILLSHARE_OVERLAY_KEY, null);
  view.coreMachines = [];
  view.foldedMachines = new Set();
  view.dragMachine = null;
  view.dragOverMachine = null;
  view.dragSpace = null;
  view.dragOverSpace = null;
  try {
    const saved = JSON.parse(localStorage.getItem("machines.folded") ?? "[]");
    if (Array.isArray(saved)) view.foldedMachines = new Set(saved);
  } catch {
    // Ignore corrupt localStorage entry.
  }
  if (!checking()) {
    syncTendrSpaceKeybindings();
    fetchCoreMachines(view, cx);
    cx.timer.every(15000, (context) => {
      if (window()?.visible) fetchCoreMachines(view, context);
    });
    cx.spawn(async (context) => {
      try {
        for (;;) {
          const cmd = await nextCommand();
          if (!cmd) break;
          if (executeSpaceCommand(cmd, view)) context.notify();
        }
      } catch {
        // Mod copy closed or command stream ended.
      }
    });
  }
}

export function closeSidebar(view) {
  closeFiles(view.files);
}

function saveFoldedMachines(view) {
  try {
    localStorage.setItem("machines.folded", JSON.stringify([...view.foldedMachines]));
  } catch {
    // Ignore storage write errors.
  }
}

function clearSidebarDrag(view) {
  const had = Boolean(view.dragMachine || view.dragSpace);
  view.dragMachine = null;
  view.dragOverMachine = null;
  view.dragSpace = null;
  view.dragOverSpace = null;
  return had;
}

function openSpaceMenu(spaceId, event) {
  openPointerPopup({
    mod: "sheet-side",
    width: 216,
    height: 260,
    props: { menu: "space", space: spaceId },
  }, event);
}

function renderStatusBadge(t, status) {
  if (status === "working") {
    return svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900);
  }
  if (status === "blocked" || status === "done") {
    return div().size(6).rounded_full().flex_none().bg(t[status]);
  }
  return null;
}

/** The hosts and their spaces; in the folded rail the spaces' numbers. */
function renderHosts(view, t, folded) {
  const sp = spaces() ?? [];

  const savedOrder = /** @type {string[] | null} */ (shared(MACHINE_ORDER_KEY) ?? null);
  const { machineKeys } = orderedSpaces(sp, view.coreMachines ?? [], savedOrder);
  const dragMachineFromIdx = view.dragMachine ? machineKeys.indexOf(view.dragMachine) : -1;
  const dragSpaceFromIdx = view.dragSpace ? sp.findIndex((s) => s.id === view.dragSpace) : -1;
  const dragSpaceSource = view.dragSpace ? sp.find((s) => s.id === view.dragSpace) : null;

  const commitSpaceDrop = (targetSpace, context) => {
    const fromId = view.dragSpace;
    const overId = view.dragOverSpace;
    clearSidebarDrag(view);
    if (fromId && overId === targetSpace.id && fromId !== targetSpace.id) {
      const targetIdx = sp.findIndex((s) => s.id === targetSpace.id);
      if (targetIdx >= 0) run("space.move", { id: fromId, index: targetIdx + 1 });
    } else if (fromId === targetSpace.id) {
      run("space.select", { id: targetSpace.id });
    }
    context.notify();
  };

  const renderSpaceItem = (s, idx, railNum) => {
    const isDragging = view.dragSpace === s.id && view.dragOverSpace !== s.id;
    const isDropTarget = Boolean(view.dragSpace && view.dragSpace !== s.id && view.dragOverSpace === s.id);
    const dropAfter = dragSpaceFromIdx >= 0 && dragSpaceFromIdx < idx;
    const color = spaceColor(t, s.id);
    const st = renderStatusBadge(t, s.status);

    const onDown = (_e, context) => {
      context.stop_propagation();
      view.dragMachine = null;
      view.dragOverMachine = null;
      view.dragSpace = s.id;
      view.dragOverSpace = s.id;
    };
    const onHover = (hovered, context) => {
      if (!hovered || !view.dragSpace || !dragSpaceSource) return;
      if (machineKey(dragSpaceSource.machine) !== machineKey(s.machine)) return;
      if (view.dragOverSpace !== s.id) {
        view.dragOverSpace = s.id;
        context.notify();
      }
    };
    const onUp = (_e, context) => {
      context.stop_propagation();
      commitSpaceDrop(s, context);
    };

    if (folded) {
      return h_flex()
        .id(`space-${s.id}`)
        .relative()
        .size(28).flex_none().items_center().justify_center()
        .rounded(7).cursor_pointer()
        .bg(s.active ? t.background : SIDEBAR_TRANSPARENT)
        .text_size(12.5)
        .when(s.active, (el) => el.font_medium())
        .text_color(s.active ? t.foreground : t.muted)
        .when(!s.active, (el) => el.hover((stStyle) => stStyle.bg(t.hover).text_color(t.foreground)))
        .when(isDragging, (el) => el.opacity(0.45))
        .when(isDropTarget, (el) => el.child(
          div().absolute().left(4).right(4).h(2).rounded(1).bg(t.accent)
            .when(dropAfter, (line) => line.bottom(-3))
            .when(!dropAfter, (line) => line.top(-3)),
        ))
        .tooltip([s.name, s.machine ?? "local", s.branch].filter(Boolean).join(" · "))
        .on_mouse_down("left", onDown)
        .on_hover(onHover)
        .on_mouse_up("left", onUp)
        .on_mouse_down("right", (e, context) => { context.stop_propagation(); openSpaceMenu(s.id, e); })
        .child(String(railNum))
        .when(Boolean(st), (el) => el.child(div().absolute().top(2).right(2).child(st)));
    }

    return h_flex()
      .id(`space-${s.id}`)
      .relative()
      .w_full().h(28).pl(26).pr(8).gap(7).flex_none().items_center()
      .rounded(7).cursor_pointer()
      .bg(s.active ? t.selected : SIDEBAR_TRANSPARENT)
      .when(!s.active, (el) => el.hover((stStyle) => stStyle.bg(t.hover)))
      .when(isDragging, (el) => el.opacity(0.45))
      .when(isDropTarget, (el) => el.child(
        div().absolute().left(4).right(4).h(2).rounded(1).bg(t.accent)
          .when(dropAfter, (line) => line.bottom(0))
          .when(!dropAfter, (line) => line.top(0)),
      ))
      .on_mouse_down("left", onDown)
      .on_hover(onHover)
      .on_mouse_up("left", onUp)
      .on_mouse_down("right", (e, context) => { context.stop_propagation(); openSpaceMenu(s.id, e); })
      .tooltip([s.folder, s.branch].filter(Boolean).join(" · "))
      .when(Boolean(color), (el) => el.child(div().size(7).flex_none().rounded(2).bg(color)))
      .child(div().min_w(0).truncate().text_size(13).text_color(s.active ? t.foreground : t.muted).child(s.name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(shortPath(s.folder)))
      .when(Boolean(st), (el) => el.child(st))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(s.tabs?.length ?? 0)));
  };

  let railCounter = 0;
  const groups = machineKeys.flatMap((mKey, mIdx) => {
    const isLocal = mKey === LOCAL_MACHINE_KEY;
    const machineName = isLocal ? null : mKey;
    const mine = sp.map((s, idx) => ({ s, idx })).filter(({ s }) => machineKey(s.machine) === mKey);
    const meta = isLocal ? null : (view.coreMachines ?? []).find((m) => m.name === mKey);
    const connected = isLocal || !meta || meta.state === "connected";
    const statusLabel = isLocal
      ? "connected"
      : (meta?.state ? meta.state.replace(/_/g, " ") : "connected");
    const machineTooltip = !connected && meta?.why
      ? `${statusLabel}: ${meta.why}`
      : statusLabel;
    const groupFolded = view.foldedMachines.has(mKey);
    const isDragging = view.dragMachine === mKey && view.dragOverMachine !== mKey;
    const isDropTarget = Boolean(view.dragMachine && view.dragMachine !== mKey && view.dragOverMachine === mKey);
    const dropAfter = dragMachineFromIdx >= 0 && dragMachineFromIdx < mIdx;

    if (folded) {
      if (mine.length === 0) return [];
      const hadPrev = railCounter > 0;
      const items = mine.map(({ s, idx }) => renderSpaceItem(s, idx, ++railCounter));
      return hadPrev ? [div().w(16).h(1).my(2).flex_none().bg(t.border), ...items] : items;
    }

    const onMachineDown = (_e, context) => {
      context.stop_propagation();
      view.dragSpace = null;
      view.dragOverSpace = null;
      view.dragMachine = mKey;
      view.dragOverMachine = mKey;
    };
    const onMachineHover = (hovered, context) => {
      if (!hovered || !view.dragMachine) return;
      if (view.dragOverMachine !== mKey) {
        view.dragOverMachine = mKey;
        context.notify();
      }
    };
    const onMachineUp = (_e, context) => {
      context.stop_propagation();
      const from = view.dragMachine;
      const over = view.dragOverMachine;
      clearSidebarDrag(view);
      if (from && over === mKey && from !== mKey) {
        setShared(MACHINE_ORDER_KEY, reorderMachineKeys(machineKeys, from, mKey));
      } else if (from === mKey) {
        if (groupFolded) view.foldedMachines.delete(mKey);
        else view.foldedMachines.add(mKey);
        saveFoldedMachines(view);
      }
      context.notify();
    };

    const rows = groupFolded ? [] : mine.map(({ s, idx }) => renderSpaceItem(s, idx, 0));
    const header = h_flex()
      .id(`machine-${mKey}`)
      .relative()
      .w_full().h(28).mt(mIdx > 0 ? 6 : 0).px(8).gap(7)
      .flex_none().items_center().rounded(6).cursor_pointer()
      .text_size(12.5).font_medium().text_color(connected ? t.muted : t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .when(isDragging, (el) => el.opacity(0.45))
      .when(isDropTarget, (el) => el.child(
        div().absolute().left(4).right(4).h(2).rounded(1).bg(t.accent)
          .when(dropAfter, (line) => line.bottom(0))
          .when(!dropAfter, (line) => line.top(0)),
      ))
      .on_mouse_down("left", onMachineDown)
      .on_hover(onMachineHover)
      .on_mouse_up("left", onMachineUp)
      .child(svg(`mods/workspace-chrome/${isLocal ? "monitor" : "server"}.svg`).size(13).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(isLocal ? "This computer" : mKey))
      .when(groupFolded && mine.length > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(mine.length))))
      .when(connected, (el) => el.child(
        div()
          .id(`machine-add-${mKey}`)
          .size(18).flex_none().flex().items_center().justify_center().rounded(4)
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(`New space on ${isLocal ? "this computer" : mKey}`)
          .on_mouse_down("left", (_e, context) => context.stop_propagation())
          .on_mouse_up("left", (_e, context) => context.stop_propagation())
          .on_click((_e, context) => {
            context.stop_propagation();
            run("space.new", { machine: machineName ?? "" });
          })
          .child(svg("mods/workspace-chrome/plus.svg").size(11)),
      ))
      .child(
        div()
          .id(`machine-status-${mKey}`)
          .w(14).h(20).flex_none().flex().items_center().justify_center()
          .tooltip(machineTooltip)
          .child(div().size(6).rounded_full().flex_none()
            .when(connected, (dot) => dot.bg(t.ansi2))
            .when(!connected, (dot) => dot.border_1().border_color(t.dim))),
      );

    return [header, ...rows];
  });

  return v_flex()
    .id("tendr-hosts")
    .flex_1().min_h(0).w_full()
    .gap(folded ? 4 : 1)
    .when(folded, (el) => el.items_center())
    .overflow_y_scrollbar().mode("hover")
    .on_window_mouse_move((e, context) => {
      if (e.pressed_button !== "left" && clearSidebarDrag(view)) context.notify();
    })
    .on_mouse_up("left", (_e, context) => {
      if (clearSidebarDrag(view)) context.notify();
    })
    .children(groups);
}

function iconButton(t, { id, icon, tip, on = false, click }) {
  return div()
    .id(id).relative()
    .size(28).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
    .bg(on ? t.selected : SIDEBAR_TRANSPARENT).text_color(on ? t.foreground : t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(tip)
    .on_click(click)
    .child(svg(icon).size(15));
}

function renderTabButtons(view, t, folded) {
  return TABS.map(({ id, label, icon }) => iconButton(t, {
    id: `sidebar-tab-${id}`, icon, tip: label, on: !folded && view.tab === id,
    click: (_e, context) => {
      view.tab = id;
      localStorage.setItem("sidebar.tab", id);
      if (folded) toggleSidebar();
      context.notify();
    },
  }));
}

function renderFoot(view, t, folded, cx) {
  const { app, mode } = updates();
  const hasUpdate = Boolean(app?.ready || (app?.available && !(mode === "auto" && app?.downloading)));
  const skillsOpen = shared(SKILLSHARE_OVERLAY_KEY);
  return (folded ? v_flex().gap(4).pt(4) : h_flex().h(36).gap(2)).flex_none().items_center()
    .border_t(1).border_color(t.border)
    .child(iconButton(t, {
      id: "sidebar-add-host", icon: "mods/workspace-chrome/plus.svg", tip: "Add host",
      click: () => run("mod.open", { name: "machine-add" }),
    }))
    .when(hasSkillshare(view, cx), (el) => el.child(iconButton(t, {
      id: "sidebar-skills", icon: "mods/tendr/icons/skillshare/mark.svg", tip: "Skills", on: Boolean(skillsOpen),
      click: () => toggleWindow("skillshare", SKILLSHARE_OVERLAY_KEY, skillsOpen, 580),
    })))
    .when(!folded, (el) => el.child(div().flex_1()))
    .child(iconButton(t, {
      id: "sidebar-settings", icon: "mods/workspace-chrome/settings.svg", tip: "Settings", click: () => run("app.settings"),
    }).when(hasUpdate, (el) => el.child(div().absolute().top(4).right(4).size(5).rounded_full().bg(t.accent))));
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
    .size_full().min_h(0).text_size(13).text_color(t.foreground)
    // On macOS the strip above has the traffic lights in place of the search box.
    .when(mac && !folded && !w?.fullscreen, (el) => el.child(
      h_flex().flex_none().pb(6).child(searchPaletteBox(t, mac)),
    ))
    .child(folded
      ? v_flex().flex_none().gap(4).pb(6).mb(6).items_center().border_b(1).border_color(t.border).children(tabs)
      : h_flex().flex_none().gap(2).pb(6).items_center().children(tabs))
    .child(view.files.shown ? renderFiles(view.files, t, cx)
      : view.changes.shown ? view.changes.renderList(t, cx)
      : renderHosts(view, t, folded))
    .child(renderFoot(view, t, folded, cx));
}
