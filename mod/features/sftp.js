// @ts-check
// Dual-host SFTP / SCP file browser panel.
// Host A is fixed to the active Space's host (clicking its badge toggles following focused terminal cwd).
// Host B defaults to local and can switch to any known SSH host.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar } from "gpui-base";
import {
  spaces, panes, focused, theme, openOverlay, shared, notify, pickFolder, home,
} from "herdr";
import {
  archiveItem, baseName, discoverHosts, joinPath, listDirectory, orderHosts,
  parentPath, pathBreadcrumbs, renameItem, resolveHostHome, resolveHostPath, transferItem,
} from "./sftp-ops.js";
import {
  HOST_PICK_KEY, ITEM_ACTION_KEY, SFTP_TRANSPARENT,
  getHostPrefs, hostLabel, openHostContextMenu, showHiddenFor,
} from "./sftp-overlays.js";

const DRAG_DELAY_MS = 180;
const MAX_HISTORY = 30;
const stopProp = (_e, context) => context.stop_propagation();

function activeSpaceLocation() {
  const space = spaces().find((s) => s.active);
  const f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const host = f?.pane === null
    ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null)
    : space?.machine ?? null;
  const cwd = pane?.cwd || f?.cwd || space?.folder || home();
  return { host, cwd };
}

function makePaneState(slot, host, root) {
  return {
    slot,
    host,
    root,
    follow: slot === "a",
    lastFollowedCwd: root,
    history: /** @type {string[]} */ ([]),
    crumbsExpanded: false,
    entries: [],
    loading: false,
    error: null,
    editingPath: false,
    pathHovered: false,
    pathInput: InputState.new({ placeholder: "Enter path (supports ~, $VAR)…" }),
    seq: 0,
  };
}

function pushHistory(p, prev) {
  if (!prev || prev === p.root) return;
  p.history.push(prev);
  if (p.history.length > MAX_HISTORY) p.history.shift();
}

function clearSelection(view, slot) {
  if (!slot || view.selection.slot === slot) {
    view.selection = { slot: null, names: new Set(), anchor: null };
  }
}

function isSelected(view, slot, name) {
  return view.selection.slot === slot && view.selection.names.has(name);
}

function visibleEntries(p) {
  return showHiddenFor(p.slot) ? p.entries : p.entries.filter((e) => !e.name.startsWith("."));
}

/** macOS-style selection: plain click, Cmd/Ctrl toggle, Shift contiguous range from anchor. */
function updateSelection(view, slot, entryName, modifiers) {
  const shift = Boolean(modifiers?.shift);
  const toggle = Boolean(modifiers?.platform || modifiers?.control);
  const sel = view.selection;
  const shown = visibleEntries(view.panes[slot]);

  if (shift && sel.slot === slot && sel.anchor) {
    const aIdx = shown.findIndex((e) => e.name === sel.anchor);
    const bIdx = shown.findIndex((e) => e.name === entryName);
    if (aIdx >= 0 && bIdx >= 0) {
      const lo = Math.min(aIdx, bIdx);
      const hi = Math.max(aIdx, bIdx);
      const next = toggle ? new Set(sel.names) : new Set();
      for (let i = lo; i <= hi; i++) next.add(shown[i].name);
      view.selection = { slot, names: next, anchor: sel.anchor };
      return;
    }
  }
  if (toggle && sel.slot === slot) {
    const next = new Set(sel.names);
    if (next.has(entryName)) {
      next.delete(entryName);
      view.selection = { slot: next.size ? slot : null, names: next, anchor: sel.anchor === entryName ? null : sel.anchor };
    } else {
      next.add(entryName);
      view.selection = { slot, names: next, anchor: entryName };
    }
    return;
  }
  view.selection = { slot, names: new Set([entryName]), anchor: entryName };
}

function resetDrag(view) {
  const drag = view.drag ?? view.pendingDrag;
  const wasDragging = Boolean(view.drag);
  view.pendingDrag = null;
  view.drag = null;
  view.dropTarget = null;
  return { drag, wasDragging };
}

function finishDrag(view, slot, targetDir, cx) {
  const { drag, wasDragging } = resetDrag(view);
  if (drag && drag.from !== slot) {
    runTransfer(view, drag.host, drag.paths, view.panes[slot].host, targetDir, slot, cx);
    return;
  }
  if (wasDragging) cx.notify();
}

function promoteDragIfCrossPane(view, targetSlot) {
  if (view.pendingDrag && view.pendingDrag.from !== targetSlot) {
    view.drag = view.pendingDrag;
    view.pendingDrag = null;
  }
}

export function initSftp(view, cx) {
  const loc = activeSpaceLocation();
  view.handle = cx.focus_handle();
  view.panes = {
    a: makePaneState("a", loc.host, loc.cwd),
    b: makePaneState("b", null, home()),
  };
  view.showB = false;
  view.hosts = [null];
  view.hoveredRow = null;
  view.selection = { slot: null, names: new Set(), anchor: null };
  view.renaming = null;
  view.renameInput = InputState.new({ placeholder: "New name" });
  view.pendingDrag = null;
  view.drag = null;
  view.dropTarget = null;
  view.busy = null;
  // Baseline seq counters to any persisted shared() values so reloading the mod
  // never replays a stale host-pick or item-action command from shared.json.
  view.lastHostPickSeq = Number(/** @type {any} */ (shared(HOST_PICK_KEY))?.seq) || 0;
  view.lastItemActionSeq = Number(/** @type {any} */ (shared(ITEM_ACTION_KEY))?.seq) || 0;

  // Promote pendingDrag -> drag after a short hold delay so normal clicks never flicker.
  cx.timer.every(60, (context) => {
    if (!view.pendingDrag || view.drag) return;
    if (Date.now() - view.pendingDrag.at >= DRAG_DELAY_MS) {
      view.drag = view.pendingDrag;
      view.pendingDrag = null;
      context.notify();
    }
  });

  view.renameInput.on("submit", (_e, context) => {
    const target = view.renaming;
    if (!target) return;
    const nextName = view.renameInput.value().trim();
    view.renaming = null;
    view.handle.focus();
    if (!nextName || nextName === target.name) {
      context.notify();
      return;
    }
    const pane = view.panes[target.slot];
    context.notify();
    context.spawn(async (c) => {
      try {
        await renameItem(pane.host, pane.root, target.name, nextName);
        if (view.selection.slot === target.slot && view.selection.names.has(target.name)) {
          view.selection.names.delete(target.name);
          view.selection.names.add(nextName);
          if (view.selection.anchor === target.name) view.selection.anchor = nextName;
        }
        refreshPane(view, target.slot, c);
      } catch (err) {
        notify({ title: "Rename failed", body: String(err), level: "error" });
        c.notify();
      }
    });
  });
  view.renameInput.on("blur", (_e, context) => {
    if (view.renaming) { view.renaming = null; context.notify(); }
  });

  for (const slot of ["a", "b"]) {
    const p = view.panes[slot];
    p.pathInput.on("submit", (_e, context) => {
      const next = p.pathInput.value().trim();
      p.editingPath = false;
      view.handle.focus();
      if (next) navigatePane(view, slot, next, context);
      else context.notify();
    });
    p.pathInput.on("blur", (_e, context) => {
      if (p.editingPath) { p.editingPath = false; context.notify(); }
    });
  }

  loadHosts(view, cx);
  refreshPane(view, "a", cx, { notifyNow: false });
}

function loadHosts(view, cx) {
  cx.spawn(async (context) => {
    view.hosts = await discoverHosts();
    context.notify();
  });
}

function navigatePane(view, slot, rawPath, cx, { recordHistory = true, notifyNow = true } = {}) {
  const p = view.panes[slot];
  clearSelection(view, slot);
  p.crumbsExpanded = false;
  const seq = ++p.seq;
  p.loading = true;
  p.error = null;
  if (notifyNow) cx.notify();
  cx.spawn(async (context) => {
    try {
      const resolved = await resolveHostPath(p.host, rawPath, p.root || "/");
      if (p.seq !== seq) return;
      const prev = p.root;
      p.root = resolved;
      if (recordHistory) pushHistory(p, prev);
      p.entries = [];
      refreshPane(view, slot, context);
    } catch (err) {
      if (p.seq === seq) {
        p.error = String(err);
        p.loading = false;
        context.notify();
      }
    }
  });
}

function goBack(view, slot, cx) {
  const prev = view.panes[slot].history.pop();
  if (prev) navigatePane(view, slot, prev, cx, { recordHistory: false });
}

function switchPaneHost(view, slot, nextHost, cx, { notifyNow = true } = {}) {
  if (slot === "a") return; // Host A is fixed to the active Space's host.
  const p = view.panes[slot];
  const seq = ++p.seq;
  p.host = nextHost;
  p.history = [];
  p.crumbsExpanded = false;
  clearSelection(view, slot);
  p.entries = [];
  p.error = null;
  p.loading = true;
  if (notifyNow) cx.notify();
  cx.spawn(async (context) => {
    try {
      const nextRoot = await resolveHostHome(nextHost);
      if (p.seq !== seq) return;
      p.root = nextRoot;
      const entries = await listDirectory(nextHost, nextRoot);
      if (p.seq !== seq) return;
      p.entries = entries;
      p.error = null;
    } catch (err) {
      if (p.seq === seq) p.error = String(err);
    } finally {
      if (p.seq === seq) {
        p.loading = false;
        context.notify();
      }
    }
  });
}

function refreshPane(view, slot, cx, { notifyNow = true } = {}) {
  const p = view.panes[slot];
  if (!p.root) return;
  const seq = ++p.seq;
  p.loading = true;
  p.error = null;
  if (notifyNow) cx.notify();
  cx.spawn(async (context) => {
    try {
      const entries = await listDirectory(p.host, p.root);
      if (p.seq !== seq) return;
      p.entries = entries;
      p.error = null;
    } catch (err) {
      if (p.seq === seq) p.error = String(err);
    } finally {
      if (p.seq === seq) {
        p.loading = false;
        context.notify();
      }
    }
  });
}

function openEntry(view, slot, entry, cx, { notifyNow = true } = {}) {
  const p = view.panes[slot];
  const abs = joinPath(p.root, entry.name);
  if (entry.dir) {
    navigatePane(view, slot, abs, cx, { notifyNow });
  } else {
    openOverlay({
      mod: "tendr", kind: "dialog", width: 760, height: 560,
      props: { view: "sftp-preview", host: p.host, path: abs, name: entry.name },
    });
  }
}

function runTransfer(view, srcHost, srcPaths, dstHost, dstDir, dstSlot, cx, { notifyNow = true } = {}) {
  if (!srcPaths.length || view.busy) return;
  const label = srcPaths.length === 1 ? baseName(srcPaths[0]) : `${srcPaths.length} items`;
  view.busy = `Copying ${label} → ${hostLabel(dstHost)}…`;
  if (notifyNow) cx.notify();
  cx.spawn(async (context) => {
    try {
      for (const sp of srcPaths) {
        await transferItem(srcHost, sp, dstHost, dstDir);
      }
      notify({
        title: "Transfer complete",
        body: `${label} → ${hostLabel(dstHost)}:${dstDir}`,
        level: "info",
      });
      if (dstSlot) refreshPane(view, dstSlot, context);
    } catch (err) {
      notify({ title: "Transfer failed", body: String(err), level: "error" });
    } finally {
      view.busy = null;
      context.notify();
    }
  });
}

function downloadItems(view, slot, absPaths, cx) {
  const srcPane = view.panes[slot];
  cx.spawn(async (context) => {
    const dest = await pickFolder({ prompt: "Download here" });
    if (!dest) return;
    runTransfer(view, srcPane.host, absPaths, null, dest, null, context);
  });
}

function archiveEntries(view, slot, names, cx) {
  const p = view.panes[slot];
  for (const name of names) {
    if (view.selection.slot === slot) view.selection.names.delete(name);
  }
  cx.spawn(async (context) => {
    try {
      for (const name of names) {
        await archiveItem(p.host, p.root, name);
      }
      refreshPane(view, slot, context);
    } catch (err) {
      notify({ title: "Archive failed", body: String(err), level: "error" });
      context.notify();
    }
  });
}

function openDirMenu(slot) {
  openOverlay({
    mod: "tendr", kind: "popup", at: "pointer",
    width: 196, height: 42,
    props: { view: "sftp-dir-menu", slot, showHidden: showHiddenFor(slot) },
  });
}

function openItemMenu(view, slot, entry) {
  const multi = isSelected(view, slot, entry.name) && view.selection.names.size > 1;
  const names = multi ? [...view.selection.names] : [entry.name];
  openOverlay({
    mod: "tendr", kind: "popup", at: "pointer",
    width: 184, height: multi ? 84 : 146,
    props: { view: "sftp-item-menu", slot, name: entry.name, names, dir: entry.dir },
  });
}

function syncHostPick(view, cx) {
  const pick = /** @type {{ slot?: string, host?: string | null, seq?: number } | undefined} */ (shared(HOST_PICK_KEY));
  if (!pick || !pick.seq || pick.seq <= view.lastHostPickSeq) return;
  view.lastHostPickSeq = pick.seq;
  if (pick.slot === "b") {
    switchPaneHost(view, "b", pick.host ?? null, cx, { notifyNow: false });
  }
}

function syncItemAction(view, cx) {
  const act = /** @type {{ slot?: string, name?: string, names?: string[], dir?: boolean, action?: string, seq?: number } | undefined} */ (shared(ITEM_ACTION_KEY));
  if (!act || !act.seq || act.seq <= view.lastItemActionSeq) return;
  view.lastItemActionSeq = act.seq;
  if ((act.slot !== "a" && act.slot !== "b") || !act.name) return;
  const slot = act.slot;
  const p = view.panes[slot];
  const names = Array.isArray(act.names) && act.names.length ? act.names : [act.name];
  const entry = p.entries.find((e) => e.name === act.name) ?? { name: act.name, dir: Boolean(act.dir) };
  if (act.action === "open") {
    openEntry(view, slot, entry, cx, { notifyNow: false });
  } else if (act.action === "rename") {
    view.renaming = { slot, name: entry.name };
    view.renameInput.set_value(entry.name);
  } else if (act.action === "download") {
    downloadItems(view, slot, names.map((n) => joinPath(p.root, n)), cx);
  } else if (act.action === "archive") {
    archiveEntries(view, slot, names, cx);
  }
}

function syncAutoFollow(view, cx) {
  const a = view.panes.a;
  const loc = activeSpaceLocation();
  // Host A is fixed to the active Space's host.
  if (loc.host !== a.host) {
    a.host = loc.host;
    a.root = loc.cwd;
    a.lastFollowedCwd = loc.cwd;
    a.history = [];
    a.crumbsExpanded = false;
    a.entries = [];
    clearSelection(view, "a");
    refreshPane(view, "a", cx, { notifyNow: false });
    return;
  }
  // When follow is enabled, track focused terminal pane switches and `cd` changes.
  if (a.follow && loc.cwd && loc.cwd !== a.lastFollowedCwd) {
    a.lastFollowedCwd = loc.cwd;
    if (loc.cwd !== a.root) {
      const prev = a.root;
      a.root = loc.cwd;
      pushHistory(a, prev);
      a.crumbsExpanded = false;
      a.entries = [];
      clearSelection(view, "a");
      refreshPane(view, "a", cx, { notifyNow: false });
    }
  }
}

function iconAction(t, id, iconName, tip, onClick) {
  return div()
    .id(id)
    .size(22).flex_none().flex().items_center().justify_center()
    .rounded(4).text_color(t.muted).cursor_pointer()
    .tooltip(tip)
    .hover((s) => s.bg(t.raised).text_color(t.foreground))
    .on_mouse_down("left", stopProp)
    .on_mouse_up("left", stopProp)
    .on_click((_e, context) => {
      context.stop_propagation();
      onClick(context);
    })
    .child(svg(`mods/tendr/icons/${iconName}.svg`).size(13));
}

function pathBarButton(t, id, tip, child, onClick) {
  return div()
    .id(id)
    .size(18).flex_none().flex().items_center().justify_center()
    .rounded(4).text_size(11.5).text_color(t.muted).cursor_pointer()
    .tooltip(tip)
    .hover((s) => s.bg(t.raised).text_color(t.foreground))
    .on_mouse_down("left", stopProp)
    .on_click((_e, context) => {
      context.stop_propagation();
      onClick(context);
    })
    .child(child);
}

function headerIconButton(t, id, iconName, tip, active, onClick) {
  return div()
    .id(id)
    .size(24).flex_none().flex().items_center().justify_center()
    .rounded(5).cursor_pointer()
    .bg(active ? t.selected : t.background)
    .text_color(active ? t.foreground : t.muted)
    .tooltip(tip)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", stopProp)
    .on_click(onClick)
    .child(svg(`mods/tendr/icons/${iconName}.svg`).size(13));
}

function renderRows(view, slot, t) {
  const p = view.panes[slot];
  const list = visibleEntries(p);
  const dragBg = /** @type {import("gpui-kit").Color} */ (`${t.accent}28`);
  const dropBg = /** @type {import("gpui-kit").Color} */ (`${t.accent}18`);

  return list.map((entry, idx) => {
    const abs = joinPath(p.root, entry.name);
    const isHovered = view.hoveredRow?.slot === slot && view.hoveredRow?.name === entry.name;
    const selected = isSelected(view, slot, entry.name);
    const prevSelected = idx > 0 && isSelected(view, slot, list[idx - 1].name);
    const nextSelected = idx + 1 < list.length && isSelected(view, slot, list[idx + 1].name);
    const topRadius = selected ? (prevSelected ? 0 : 9) : 6;
    const bottomRadius = selected ? (nextSelected ? 0 : 9) : 6;
    const isRenaming = Boolean(view.renaming?.slot === slot && view.renaming?.name === entry.name);
    const isDraggingSelf = Boolean(view.drag && view.drag.from === slot && view.drag.names.includes(entry.name));
    const isDropHere = Boolean(
      view.drag && view.drag.from !== slot && entry.dir
      && view.dropTarget?.slot === slot && view.dropTarget?.dir === abs
    );
    const showHoverActions = isHovered && !isRenaming && !view.drag;

    const itemCore = isRenaming
      ? div()
        .id(`sftp-rename-input-${slot}-${entry.name}`)
        .flex_1().min_w(0).h(22).px(5).flex().items_center()
        .rounded(4).bg(t.background).border_1().border_color(t.accent)
        .on_mouse_down("left", stopProp)
        .on_mouse_up("left", stopProp)
        .on_mouse_down_out((_e, context) => {
          if (view.renaming) {
            view.renaming = null;
            view.handle.focus();
            context.notify();
          }
        })
        .child(Input.new(view.renameInput).h_full().text_size(12).text_color(t.foreground))
      : h_flex()
        .id(`sftp-item-${slot}-${entry.name}`)
        .h_full().gap(7).min_w(0).items_center()
        .on_mouse_down("right", (_e, context) => {
          context.stop_propagation();
          openItemMenu(view, slot, entry);
        })
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(isDraggingSelf ? t.accent : t.muted))
        .child(div().min_w(0).truncate().child(entry.name))
        .when(isDraggingSelf, (el) => el.child(div().text_size(10).text_color(t.accent)
          .child(view.drag.names.length > 1 ? `↗${view.drag.names.length}` : "↗")));

    return h_flex()
      .id(`sftp-${slot}-${entry.name}`)
      // Always reserve 1px border so toggling selection/drag/drop never shifts text by 1px.
      .h(28).flex_none().px(8).gap(4)
      .items_center().rounded_t(topRadius).rounded_b(bottomRadius).cursor_pointer()
      .border_1().border_color(isDraggingSelf || isDropHere ? t.accent : SFTP_TRANSPARENT)
      .when(selected && !isDraggingSelf && !isDropHere, (el) => el.bg(t.selected))
      .when(isDraggingSelf, (el) => el.bg(dragBg).text_color(t.accent).opacity(0.75))
      .when(isDropHere, (el) => el.bg(dropBg))
      .hover((s) => s.bg(t.hover))
      .on_hover((hovered, context) => {
        if (hovered) view.hoveredRow = { slot, name: entry.name };
        else if (view.hoveredRow?.slot === slot && view.hoveredRow?.name === entry.name) {
          view.hoveredRow = null;
        }
        promoteDragIfCrossPane(view, slot);
        if (view.drag && view.drag.from !== slot) {
          const dir = entry.dir ? abs : p.root;
          if (hovered) view.dropTarget = { slot, dir };
          else if (view.dropTarget?.slot === slot && view.dropTarget?.dir === dir) {
            view.dropTarget = null;
          }
        }
        context.notify();
      })
      .on_mouse_down("left", (e, context) => {
        context.stop_propagation();
        if (isRenaming) return;
        if ((e?.click_count ?? 1) >= 2) {
          resetDrag(view);
          openEntry(view, slot, entry, context);
          return;
        }
        const mods = e?.modifiers;
        const plain = !mods?.shift && !mods?.platform && !mods?.control;
        const keepMulti = plain && isSelected(view, slot, entry.name) && view.selection.names.size > 1;
        if (!keepMulti) updateSelection(view, slot, entry.name, mods);
        if (view.showB && plain) {
          const dragNames = isSelected(view, slot, entry.name) && view.selection.names.size > 0
            ? [...view.selection.names]
            : [entry.name];
          view.pendingDrag = {
            from: slot,
            names: dragNames,
            paths: dragNames.map((n) => joinPath(p.root, n)),
            host: p.host,
            at: Date.now(),
          };
        }
        context.notify();
      })
      .on_mouse_up("left", (_e, context) => {
        if (!isRenaming) finishDrag(view, slot, entry.dir ? abs : p.root, context);
      })
      .on_drop((e, context) => {
        if (!e?.paths?.length) return;
        runTransfer(view, null, e.paths, p.host, entry.dir ? abs : p.root, slot, context);
      })
      .child(itemCore)
      .when(!isRenaming, (el) => el.child(div()
        .id(`sftp-space-${slot}-${entry.name}`)
        .flex_1().h_full().min_w(8)
        .on_mouse_down("right", (_e, context) => {
          context.stop_propagation();
          openDirMenu(slot);
        })))
      .when(showHoverActions && !entry.dir, (el) => el
        .child(iconAction(t, `sftp-preview-${slot}-${entry.name}`, "eye", "Preview", (context) => {
          openEntry(view, slot, entry, context);
        })))
      .when(showHoverActions, (el) => el
        .child(iconAction(t, `sftp-dl-${slot}-${entry.name}`, "download", "Download", (context) => {
          downloadItems(view, slot, [abs], context);
        })));
  });
}

function renderBreadcrumbs(view, slot, p, t) {
  const all = pathBreadcrumbs(p.root || "/");
  // Collapse middle segments behind "…" unless expanded inline on the bar.
  const collapsed = all.length > 4 && !p.crumbsExpanded;
  const shown = collapsed
    ? [all[0], { label: "…", path: "__ellipsis__" }, ...all.slice(-2)]
    : all;
  const items = [];
  shown.forEach((crumb, idx) => {
    const isLast = idx === shown.length - 1;
    if (idx > 0) {
      items.push(svg("mods/files/chevron-right.svg").size(10).flex_none().text_color(t.dim));
    }
    if (crumb.path === "/") {
      items.push(div().id(`sftp-crumb-${slot}-${idx}`).px(2).py(1).flex_none().text_size(11.5).text_color(t.dim).child("/"));
      return;
    }
    if (crumb.path === "__ellipsis__") {
      items.push(
        div()
          .id(`sftp-crumb-more-${slot}`)
          .px(4).py(1).rounded(4).flex_none().cursor_pointer()
          .text_size(11.5).text_color(t.muted)
          .tooltip("Expand full path")
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_mouse_down("left", stopProp)
          .on_click((_e, context) => {
            context.stop_propagation();
            p.crumbsExpanded = true;
            context.notify();
          })
          .child("…"),
      );
      return;
    }
    items.push(
      div()
        .id(`sftp-crumb-${slot}-${idx}`)
        .px(3).py(1).rounded(4).flex_none().cursor_pointer()
        .text_size(11.5)
        .text_color(isLast ? t.foreground : t.muted)
        .when(isLast, (el) => el.font_medium())
        .hover((s) => s.bg(t.raised).text_color(t.foreground))
        .on_mouse_down("left", stopProp)
        .on_click((_e, context) => {
          context.stop_propagation();
          if (crumb.path !== p.root) navigatePane(view, slot, crumb.path, context);
        })
        .child(crumb.label),
    );
  });
  return items;
}

function renderHostPane(view, slot, t) {
  const p = view.panes[slot];
  const scrollId = `sftp-tree-${slot}`;
  const isDropPane = Boolean(view.drag && view.drag.from !== slot && view.dropTarget?.slot === slot);
  const shownEntries = visibleEntries(p);

  const crumbStrip = h_flex()
    .id(`sftp-crumbs-${slot}`)
    .flex_1().min_w(0).h_full().items_center().gap(2)
    .when(p.crumbsExpanded, (el) => el.overflow_x_scroll())
    .when(!p.crumbsExpanded, (el) => el.overflow_hidden())
    .children(renderBreadcrumbs(view, slot, p, t));

  const pathBox = p.editingPath
    ? div()
      .id(`sftp-path-input-${slot}`)
      .flex_1().min_w(0).h(24).px(6).flex().items_center()
      .rounded(5).bg(t.background).border_1().border_color(t.accent)
      .on_mouse_down("left", stopProp)
      .on_mouse_down_out((_e, context) => {
        if (p.editingPath) {
          p.editingPath = false;
          view.handle.focus();
          context.notify();
        }
      })
      .child(Input.new(p.pathInput).h_full().text_size(11.5).text_color(t.foreground))
    : h_flex()
      .id(`sftp-path-${slot}`)
      .flex_1().min_w(0).h(24).pl(4).pr(3).gap(2).items_center()
      .rounded(5).cursor_text()
      .hover((s) => s.bg(t.hover))
      .on_hover((hovered, context) => {
        let changed = false;
        if (p.pathHovered !== hovered) {
          p.pathHovered = hovered;
          changed = true;
        }
        if (!hovered && p.crumbsExpanded) {
          p.crumbsExpanded = false;
          changed = true;
        }
        if (changed) context.notify();
      })
      .on_mouse_down_out((_e, context) => {
        if (p.crumbsExpanded) {
          p.crumbsExpanded = false;
          context.notify();
        }
      })
      .on_click((_e, context) => {
        p.editingPath = true;
        p.pathHovered = false;
        p.pathInput.set_value(p.root || "/");
        context.notify();
      })
      .child(crumbStrip)
      .when(p.pathHovered, (el) => el
        .when(p.history.length > 0, (row) => row.child(
          pathBarButton(t, `sftp-back-${slot}`, "Back", "←", (context) => goBack(view, slot, context)),
        ))
        .child(pathBarButton(
          t, `sftp-home-${slot}`, "Home directory", svg("mods/tendr/icons/home.svg").size(12),
          (context) => navigatePane(view, slot, "~", context),
        ))
        .when(Boolean(p.root && p.root !== "/"), (row) => row.child(
          pathBarButton(t, `sftp-up-${slot}`, "Parent directory", "↑", (context) => navigatePane(view, slot, parentPath(p.root), context)),
        )));

  // Host A badge toggles following focused terminal cwd; Host B badge opens SSH host picker.
  const hostBadge = slot === "a"
    ? h_flex()
      .id("sftp-host-a")
      .px(7).py(2).gap(5).items_center().rounded(5).flex_none().cursor_pointer()
      .bg(t.raised).border_1().border_color(t.border)
      .text_size(11).font_medium().text_color(t.foreground)
      .tooltip(p.follow ? "Following terminal cwd · Click to unfollow" : "Not following terminal · Click to follow")
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", stopProp)
      .on_click((_e, context) => {
        context.stop_propagation();
        p.follow = !p.follow;
        if (p.follow) {
          const loc = activeSpaceLocation();
          p.lastFollowedCwd = loc.cwd;
          if (loc.cwd && loc.cwd !== p.root) {
            navigatePane(view, "a", loc.cwd, context);
            return;
          }
        }
        context.notify();
      })
      .child(div().size(5).rounded(3).bg(p.follow ? t.accent : t.dim))
      .child(hostLabel(p.host))
    : div()
      .id("sftp-host-b")
      .px(7).py(2).rounded(5).flex_none().cursor_pointer()
      .bg(t.raised).border_1().border_color(t.border)
      .text_size(11).font_medium().text_color(t.foreground)
      .tooltip("Switch Host B")
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", stopProp)
      .on_mouse_down("right", (_e, context) => {
        context.stop_propagation();
        openHostContextMenu();
      })
      .on_click((_e, context) => {
        context.stop_propagation();
        const hosts = view.hosts.length ? view.hosts : [null];
        const prefs = getHostPrefs();
        const visibleCount = orderHosts(hosts, prefs.order, prefs.hidden, prefs.showHidden).length;
        const height = Math.min(320, Math.max(1, visibleCount) * 32 + 12);
        openOverlay({
          mod: "tendr", kind: "popup", at: "pointer",
          width: 224, height,
          props: { view: "sftp-host-menu", slot: "b", current: p.host, hosts, height },
        });
      })
      .child(hostLabel(p.host));

  const subHeader = h_flex()
    .h(34).flex_none().px(8).gap(6).items_center()
    .bg(t.chrome).border_b(1).border_color(t.border)
    .child(pathBox)
    .child(hostBadge);

  const body = div()
    .id(`sftp-drop-${slot}`)
    .flex_1().min_h(0).relative()
    .border_1().border_color(isDropPane ? t.accent : SFTP_TRANSPARENT)
    .on_hover((hovered, context) => {
      promoteDragIfCrossPane(view, slot);
      if (!view.drag || view.drag.from === slot) return;
      if (hovered && view.dropTarget?.slot !== slot) {
        view.dropTarget = { slot, dir: p.root };
        context.notify();
      }
    })
    .on_mouse_down("left", (_e, context) => {
      if (view.selection.slot === slot) {
        clearSelection(view, slot);
        context.notify();
      }
    })
    .on_mouse_down("right", (_e, context) => {
      context.stop_propagation();
      openDirMenu(slot);
    })
    .on_mouse_up("left", (_e, context) => {
      finishDrag(view, slot, p.root, context);
    })
    .on_drop((e, context) => {
      if (!e?.paths?.length) return;
      runTransfer(view, null, e.paths, p.host, p.root, slot, context);
    })
    .child(v_flex().id(scrollId).absolute().inset_0().overflow_y_scroll().p(5)
      .children(renderRows(view, slot, t))
      .when(Boolean(p.error) || !shownEntries.length, (el) =>
        el.child(div().p(8).text_size(12).text_color(t.dim)
          .child(p.error || (p.loading ? "Loading…" : "Empty directory")))))
    .child(Scrollbar.vertical(scrollId).absolute().inset_0());

  return v_flex()
    .id(`sftp-pane-${slot}`)
    .flex_1().min_h(0)
    .child(subHeader)
    .child(body);
}

export function renderSftp(view, cx) {
  syncHostPick(view, cx);
  syncItemAction(view, cx);
  syncAutoFollow(view, cx);
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());

  return v_flex()
    .id("sftp")
    .size_full().min_h(0).rounded(10).overflow_hidden()
    .bg(t.background).border_1().border_color(t.border)
    .text_color(t.foreground).text_size(12.5)
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key !== "escape") return;
      let changed = false;
      if (view.renaming) {
        view.renaming = null;
        changed = true;
      }
      for (const slot of ["a", "b"]) {
        if (view.panes[slot].editingPath) {
          view.panes[slot].editingPath = false;
          changed = true;
        }
        if (view.panes[slot].crumbsExpanded) {
          view.panes[slot].crumbsExpanded = false;
          changed = true;
        }
      }
      if (changed) {
        view.handle.focus();
        context.stop_propagation();
        context.notify();
      }
    })
    .on_mouse_up("left", (_e, context) => {
      if (resetDrag(view).wasDragging) context.notify();
    })
    .child(h_flex()
      .h(42).flex_none().px(12).gap(6).items_center()
      .border_b(1).border_color(t.border)
      .child(div().font_semibold().child("Sftp"))
      .child(div().flex_1())
      .child(headerIconButton(t, "sftp-refresh", "refresh", "Refresh", false, (_e, context) => {
        loadHosts(view, context);
        refreshPane(view, "a", context);
        if (view.showB) refreshPane(view, "b", context);
      }))
      .child(headerIconButton(
        t, "sftp-toggle-b", "split-hosts",
        view.showB ? "Single host" : "Compare two hosts",
        view.showB,
        (_e, context) => {
          view.showB = !view.showB;
          if (view.showB && !view.panes.b.entries.length) refreshPane(view, "b", context);
          context.notify();
        },
      )))
    .child(renderHostPane(view, "a", t))
    .when(view.showB, (el) => el
      .child(div().h(1).flex_none().bg(t.border))
      .child(renderHostPane(view, "b", t)))
    .when(Boolean(view.busy), (el) => el
      .child(h_flex()
        .h(26).flex_none().px(10).items_center()
        .bg(t.raised).border_t(1).border_color(t.border)
        .text_size(11).text_color(t.muted)
        .child(view.busy)));
}
