// @ts-check
// Unified Tendr sidebar: drag-reorderable machines & spaces (expanded + folded rail)
// and naturally flowing agents section without fixed 50/50 split or mismatched expand buttons.
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  agents, appHome, checking, hc, layout, nextCommand, panes,
  readTextFile, run, setAgentOrder, setShared, shared, spaces, theme, window,
  writeTextFile,
} from "herdr";
import { openPointerPopup } from "../lib/popup.js";

export const MACHINE_ORDER_KEY = "tendr.spaces.machineOrder";
export const LOCAL_MACHINE_KEY = "__local__";
const SIDEBAR_ID = "sidebar";
const DEFAULT_SIDEBAR_WIDTH = 268;
const EXPANDED_MIN_WIDTH = 160;
const SIDEBAR_TRANSPARENT = /** @type {import("gpui-kit").Color} */ ("#00000000");

const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
const EMOJI_RE = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
const AGENT_RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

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

/** Extract clean avatar glyph (leading emoji or uppercase alphanumeric initial) for folded rail badges. */
export function spaceGlyph(name) {
  const raw = String(name || "").trim();
  if (!raw) return "?";
  const emoji = EMOJI_RE.exec(raw)?.[0];
  if (emoji) return emoji;
  const stripped = raw.replace(/^[^a-zA-Z0-9\p{L}]+/u, "");
  const chars = [...(stripped || raw)];
  return (chars[0] || "?").toUpperCase();
}

/** Strip leading emoji from display label when emoji is already shown as the badge. */
function spaceDisplayName(name) {
  const raw = String(name || "");
  const emoji = EMOJI_RE.exec(raw)?.[0];
  if (!emoji) return raw;
  const rest = raw.slice(emoji.length).trimStart();
  return rest || raw;
}

/** @returns {import("gpui-kit").Color} */
function resolveSpaceColor(t, id, colors, idx) {
  const token = colors[id] ?? PALETTE[idx % PALETTE.length];
  if (typeof token === "string" && /^#[0-9a-f]{6}$/i.test(token)) {
    return /** @type {import("gpui-kit").Color} */ (token);
  }
  return /** @type {import("gpui-kit").Color} */ (String(t[token] ?? t.ansi6 ?? "#5c9ee6"));
}

function hexAlpha(hex, alphaHex) {
  const base = String(hex || "#888888").slice(0, 7);
  return /** @type {import("gpui-kit").Color} */ (`${base}${alphaHex}`);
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

export function initSidebar(view, cx) {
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

function renderAgentsSection(t, folded) {
  const allAgents = agents() ?? [];
  const grouped = shared("agents.sort") === "grouped";
  const ordered = [...allAgents].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    if (!grouped) {
      const diff = (AGENT_RANK[b.status] ?? 0) - (AGENT_RANK[a.status] ?? 0);
      if (diff !== 0) return diff;
    }
    return (b.seq ?? 0) - (a.seq ?? 0);
  });
  if (typeof setAgentOrder === "function") {
    setAgentOrder(ordered.map((a) => a.address));
  }

  if (folded) {
    if (ordered.length === 0) return null;
    return v_flex()
      .id("tendr-rail-agents")
      .w_full().pt(6).mt(6).gap(4).items_center()
      .child(div().w(20).h(1).mb(2).bg(t.border))
      .children(ordered.map((a) => {
        const pic = a.program?.icon
          ? (a.program.tint
            ? svg(a.program.icon).size(15).flex_none().text_color(a.focused ? t.foreground : t.muted)
            : image(a.program.icon).size(15).flex_none())
          : div().text_size(11).font_medium().text_color(a.focused ? t.foreground : t.muted).child("A");
        const st = renderStatusBadge(t, a.status);
        return h_flex()
          .id(`agent-${a.address}`)
          .size(28).items_center().justify_center()
          .rounded(7).cursor_pointer()
          .bg(a.focused ? t.selected : SIDEBAR_TRANSPARENT)
          .hover((s) => s.bg(t.hover))
          .tooltip(`${a.space_name ?? ""}${a.tab_name ? ` · ${a.tab_name}` : ""}`)
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(
            div().relative().flex().items_center().justify_center()
              .child(pic)
              .when(Boolean(st), (el) => el.child(div().absolute().top(-3).right(-4).child(st))),
          );
      }));
  }

  const needs = ordered.filter((a) => a.status === "blocked").length;
  const sortBtn = div()
    .id("tendr-agent-sort")
    .size(22).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
    .text_color(t.dim)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(`Sort agents: ${grouped ? "Grouped by space" : "Priority"}`)
    .on_click(() => openPointerPopup({ mod: "agents", width: 200, height: 140, props: { sortMenu: true } }))
    .child(svg(`mods/workspace-chrome/${grouped ? "layers" : "clock"}.svg`).size(13));

  return v_flex()
    .id("tendr-agents-section")
    .w_full().pt(8).mt(6).gap(2)
    .border_t(1).border_color(t.border)
    .child(
      h_flex().h(26).px(8).gap(6).items_center().text_size(11.5).font_medium().text_color(t.dim)
        .child("Agents")
        .when(ordered.length > 0, (el) => el.child(div().text_color(t.dim).opacity(0.8).child(String(ordered.length))))
        .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`${needs} needs you`)))
        .child(div().flex_1())
        .child(sortBtn),
    )
    .when(ordered.length === 0, (el) => el.child(
      div().px(8).py(4).text_size(11.5).text_color(t.dim).opacity(0.75)
        .child("No active agents"),
    ))
    .children(ordered.map((a) => {
      const pic = a.program?.icon
        ? (a.program.tint
          ? svg(a.program.icon).size(14).flex_none().text_color(a.focused ? t.foreground : t.muted)
          : image(a.program.icon).size(14).flex_none())
        : null;
      const st = renderStatusBadge(t, a.status);
      return h_flex()
        .id(`agent-${a.address}`)
        .h(28).px(8).gap(7).items_center().rounded(7).cursor_pointer()
        .bg(a.focused ? t.selected : SIDEBAR_TRANSPARENT)
        .hover((s) => s.bg(t.hover))
        .tooltip([a.space_name, a.tab_name].filter(Boolean).join(" · "))
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), (el) => el.child(pic))
        .child(
          div().flex_1().min_w(0).truncate().text_size(12.5)
            .text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground)
            .child(a.space_name || a.tab_name || a.program?.name || "agent"),
        )
        .when(a.status === "blocked", (el) => el.child(
          div().px(5).h(17).flex().items_center().rounded(4)
            .bg(hexAlpha(t.blocked, "26")).text_size(10).font_semibold().text_color(t.blocked)
            .child("Needs you"),
        ))
        .when(a.status !== "blocked" && Boolean(st), (el) => el.child(st));
    }));
}

export function renderSidebar(view, _cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const w = window();
  const mac = w?.platform === "macos";
  const folded = isSidebarFolded();
  const sp = spaces() ?? [];
  const allPanes = panes() ?? [];
  const colors = /** @type {Record<string, string>} */ (shared("space.colors") ?? {});

  const savedOrder = /** @type {string[] | null} */ (shared(MACHINE_ORDER_KEY) ?? null);
  const { machineKeys } = orderedSpaces(sp, view.coreMachines ?? [], savedOrder);
  const multiMachine = machineKeys.length > 1;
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
    const fill = resolveSpaceColor(t, s.id, colors, idx);
    const glyph = spaceGlyph(s.name);
    const isEmoji = EMOJI_RE.test(glyph);
    const displayName = spaceDisplayName(s.name);
    const isDragging = view.dragSpace === s.id && view.dragOverSpace !== s.id;
    const isDropTarget = Boolean(view.dragSpace && view.dragSpace !== s.id && view.dragOverSpace === s.id);
    const dropAfter = dragSpaceFromIdx >= 0 && dragSpaceFromIdx < idx;
    const activeTabPane = allPanes.find((p) => (s.tabs ?? []).some((tab) => tab.id === p.tab));
    const branch = s.branch || activeTabPane?.branch || null;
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
        .tooltip([s.name, s.machine ?? "local", branch].filter(Boolean).join(" · "))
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
      .w_full().h(30).px(8).gap(8).flex_none().items_center()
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
      .child(
        h_flex().w(16).flex_none().items_center().justify_center()
          .child(isEmoji ? div().text_size(13).child(glyph) : div().size(9).rounded(3).bg(fill)),
      )
      .child(
        div().flex_1().min_w(0).truncate().text_size(13)
          .text_color(s.active ? t.foreground : t.muted)
          .child(displayName),
      )
      .when(Boolean(branch && branch !== "main" && branch !== "master"), (el) => el.child(
        div().max_w(86).truncate().text_size(11).text_color(t.dim).child(branch),
      ))
      .when(Boolean(st), (el) => el.child(st));
  };

  let railCounter = 0;
  const spaceGroups = machineKeys.flatMap((mKey, mIdx) => {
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
    if (!multiMachine) return rows;

    const header = h_flex()
      .id(`machine-${mKey}`)
      .relative()
      .w_full().h(26).mt(mIdx > 0 ? 4 : 0).px(8).gap(6)
      .flex_none().items_center().rounded(6).cursor_pointer()
      .text_size(11.5).text_color(t.dim)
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
      .child(svg(`mods/workspace-chrome/${isLocal ? "monitor" : "server"}.svg`).size(12.5).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(isLocal ? "This computer" : mKey))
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
          .child(div().size(6).rounded_full().flex_none().bg(connected ? t.ansi2 : t.dim)),
      )
      .child(svg(`mods/workspace-chrome/chevron-${groupFolded ? "right" : "down"}.svg`).size(11).flex_none());

    const emptyRow = !groupFolded && mine.length === 0 && connected
      ? h_flex()
        .id(`machine-new-${mKey}`)
        .w_full().h(26).px(8).gap(7).flex_none().items_center()
        .rounded(7).cursor_pointer().text_size(12).text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: machineName ?? "" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(12))
        .child("New space there")
      : null;

    return [header, ...rows, ...(emptyRow ? [emptyRow] : [])];
  });

  const showMacSearch = mac && !folded && !w?.fullscreen;
  const newSpaceBtn = div()
    .id("tendr-new-space")
    .size(folded ? 28 : 22).flex_none().flex().items_center().justify_center()
    .rounded(6).cursor_pointer().text_color(t.dim)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip("New space")
    .on_click(() => run("space.new"))
    .child(svg("mods/workspace-chrome/plus.svg").size(folded ? 14 : 13));

  const agentsSection = renderAgentsSection(t, folded);

  return v_flex()
    .id("tendr-sidebar")
    .size_full().min_h(0)
    .on_window_mouse_move((e, context) => {
      if (e.pressed_button !== "left" && clearSidebarDrag(view)) context.notify();
    })
    .on_mouse_up("left", (_e, context) => {
      if (clearSidebarDrag(view)) context.notify();
    })
    .when(showMacSearch, (el) => el.child(
      h_flex().flex_none().pb(6).child(searchPaletteBox(t, mac)),
    ))
    .when(!folded, (el) => el.child(
      h_flex()
        .h(26).flex_none().px(8).items_center().justify_between()
        .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Spaces"))
        .child(newSpaceBtn),
    ))
    .child(
      v_flex()
        .id("tendr-sidebar-scroll")
        .flex_1().min_h(0).w_full()
        .pb(8).gap(folded ? 4 : 1)
        .when(folded, (el) => el.items_center())
        .overflow_y_scrollbar().mode("hover")
        .children(spaceGroups)
        .when(folded, (el) => el.child(div().pt(2).child(newSpaceBtn)))
        .when(Boolean(agentsSection), (el) => el.child(agentsSection)),
    );
}
