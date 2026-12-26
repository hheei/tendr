// @ts-check
// Dual-host SFTP file browser panel. Copies run in transfer.js.
// Host A is fixed to the active Space's host (clicking its badge toggles following focused terminal cwd).
// Host B defaults to local and can switch to any known SSH host.
import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup, Scrollbar } from "gpui-base";
import {
  spaces, panes, focused, theme, closeOverlay, shared, setShared, props, notify, pickFolder, home,
} from "herdr";
import { hasOvitoRow } from "../../lib/launcher.js";
import { baseName, hostLabel, joinPath, normalizePath, parentPath } from "../../lib/hosts.js";
import { openPreviewDialog } from "../../preview/dialog.js";
import {
  archiveItem, discoverHosts, hostKey, listDirectory, orderHosts,
  pathBreadcrumbs, renameItem, reorderHostKeys, resolveHostHome, resolveHostPath,
} from "./ops.js";
import { cancelCopy, followCopy, runCopy } from "./transfer.js";
import { formatFileSize, lsColorForEntry, resolveEntryIcon } from "./icons.js";
import { getTendrPrefs } from "../../lib/prefs.js";
import {
  ITEM_ACTION_KEY, SFTP_TRANSPARENT,
  getHostPrefs, saveHostPrefs, showHiddenFor,
} from "./overlays.js";
import { openPointerPopup } from "../../lib/popup.js";

const DRAG_DELAY_MS = 180;
const MAX_HISTORY = 30;
const stopProp = (_e, context) => context.stop_propagation();
export const SFTP_OVERLAY_KEY = "tendr.sftpOverlay";
// The running copy, so that a panel opened again finds it: { src, dst, names, kept, work }.
const SFTP_COPY_KEY = "tendr.sftpCopy";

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
    followSynced: true,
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
  const overlayId = /** @type {any} */ (props())?.overlay ?? null;
  view.overlayId = overlayId;
  if (overlayId) setShared(SFTP_OVERLAY_KEY, overlayId);
  view.handle = cx.focus_handle();
  view.panes = {
    a: makePaneState("a", loc.host, loc.cwd),
    b: makePaneState("b", null, home()),
  };
  view.hosts = [null];
  view.hostMenuOpen = false;
  view.hostFilter = "";
  view.hostFilterInput = InputState.new({ placeholder: "Filter hosts…" });
  view.hostFilterInput.on("change", (_e, context) => {
    view.hostFilter = view.hostFilterInput.value();
    context.notify();
  });
  view.hoveredHost = null;
  view.pressedHost = null;
  view.dragOverHost = null;
  view.hoveredRow = null;
  view.selection = { slot: null, names: new Set(), anchor: null };
  view.renaming = null;
  view.renameInput = InputState.new({ placeholder: "New name" });
  view.pendingDrag = null;
  view.drag = null;
  view.dropTarget = null;
  /** The copy in the floating bar: running, asking or failed. */
  view.copy = null;
  /** @type {Map<string, { total: number, nonHidden: number }>} */
  view.dirCounts = new Map();
  // Baseline seq counter to any persisted shared() value so reloading the mod
  // never replays a stale item-action command from shared.json.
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
  refreshPane(view, "b", cx, { notifyNow: false });
  const left = /** @type {any} */ (shared(SFTP_COPY_KEY));
  if (left?.work) startCopies(view, [{ ...left }], cx, followCopy);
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
      recordDirCount(view, nextHost, nextRoot, entries);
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
      recordDirCount(view, p.host, p.root, entries);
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
    openPreviewDialog({ host: p.host, path: abs, name: entry.name });
  }
}

const copyRunning = (view) => Boolean(view.copy) && !["asking", "failed"].includes(view.copy.state);

function runTransfer(view, srcHost, srcPaths, dstHost, dstDir, dstSlot, cx) {
  if (!srcPaths.length || copyRunning(view)) return;
  // Files dropped from the system can come from several folders; each folder is one copy.
  const byFolder = new Map();
  for (const path of srcPaths) {
    const dir = parentPath(path);
    byFolder.set(dir, [...(byFolder.get(dir) ?? []), baseName(path)]);
  }
  startCopies(view, [...byFolder].map(([dir, names]) => ({
    src: { host: srcHost, dir }, dst: { host: dstHost, dir: normalizePath(dstDir) }, names, dstSlot,
  })), cx);
}

const copyLabel = (job) => (job.names.length === 1 ? job.names[0] : `${job.names.length} items`);

// Runs copies one after the other. One that asks or fails keeps the rest waiting in job.next.
function startCopies(view, jobs, cx, work = runCopy) {
  const [job, ...next] = jobs;
  Object.assign(job, { next, state: "checking", error: null, cancelled: false, stopping: false, done: job.done ?? 0, total: job.total ?? 0, speed: null });
  view.copy = job;
  cx.spawn(async (context) => {
    const changed = () => {
      const now = Date.now();
      if (job.state !== "copying") job.mark = null;
      else if (!job.mark) job.mark = { at: now, done: job.done };
      else if (now - job.mark.at >= 2000) {
        job.speed = (job.done - job.mark.done) / ((now - job.mark.at) / 1000);
        job.mark = { at: now, done: job.done };
      }
      const { src, dst, names, kept } = job;
      const saved = job.work ? { src, dst, names, kept, work: job.work } : null;
      if (JSON.stringify(shared(SFTP_COPY_KEY) ?? null) !== JSON.stringify(saved)) setShared(SFTP_COPY_KEY, saved);
      context.notify();
    };
    changed();
    let result = "failed";
    try {
      result = await work(job, { sleep: (ms) => context.sleep(ms), changed });
    } catch (err) {
      job.error = String(/** @type {any} */ (err)?.message ?? err);
    }
    changed();
    if (view.copy !== job) return;
    job.state = result;
    for (const slot of ["a", "b"]) {
      const p = view.panes[slot];
      if (result !== "asking" && p.host === job.dst.host && p.root === job.dst.dir) refreshPane(view, slot, context);
    }
    if (result === "done") {
      const skipped = job.skipped ? ` (${job.skipped} sockets, pipes or devices left out)` : "";
      const kept = job.kept?.length ? ` (${job.kept.length} kept as they were)` : "";
      notify({ title: "Copy complete", body: `${copyLabel(job)} → ${hostLabel(job.dst.host)}:${job.dst.dir}${kept}${skipped}`, level: "success" });
    }
    if (result === "failed") notify({ title: "Copy failed", body: job.error, level: "error" });
    if (result === "done" && job.next.length) { startCopies(view, job.next, context); return; }
    if (result === "done" || result === "cancelled") view.copy = null;
    context.notify();
  });
}

function answerCopy(view, existing, cx) {
  const job = view.copy;
  startCopies(view, [Object.assign(job, { existing }), ...job.next], cx);
}

function stopCopy(view, cx) {
  const job = view.copy;
  if (!copyRunning(view)) { view.copy = null; cx.notify(); return; }
  job.stopping = true;
  cx.notify();
  cx.spawn(() => cancelCopy(job));
}

/** What the bar says about a copy: the main text, and quieter details. */
function copyStatus(job) {
  const label = copyLabel(job);
  const to = hostLabel(job.dst.host);
  if (job.stopping) return [`Stopping ${label}…`];
  if (job.state === "checking") return [`Comparing ${label}…`];
  if (job.state === "verifying") return [`Checking ${label}…`];
  if (job.state === "asking") return [job.differ === 1 ? "1 file is different" : `${job.differ} files are different`, `in ${to}:${job.dst.dir}`];
  if (job.state === "failed") return ["Copy stopped", job.error];
  return [
    `Copying ${label} to ${to}`,
    [
      job.total ? `${formatFileSize(job.done)} of ${formatFileSize(job.total)}` : "",
      job.speed ? `${formatFileSize(Math.round(job.speed))}/s` : "",
      job.route === "relay" ? "through this computer" : "",
    ].filter(Boolean).join(" · "),
  ];
}

function barButton(t, id, onClick) {
  return h_flex()
    .id(id)
    .h(26).px(10).gap(7).flex_none().items_center().rounded(6).cursor_pointer()
    .bg(t.hover).text_color(t.foreground).text_size(12).font_medium()
    .hover((s) => s.bg(t.selected))
    .on_mouse_down("left", stopProp)
    .on_click((_e, context) => { context.stop_propagation(); onClick(context); });
}

function barClose(t, id, tooltip, onClick) {
  return div()
    .id(id)
    .size(26).flex_none().flex().items_center().justify_center()
    .rounded(6).cursor_pointer().text_color(t.dim)
    .tooltip(tooltip)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", stopProp)
    .on_click((_e, context) => { context.stop_propagation(); onClick(context); })
    .child(svg("mods/pane/close.svg").size(12));
}

function renderSelectionBar(view, t, bar) {
  const from = view.selection.slot;
  const to = from === "a" ? "b" : "a";
  const dst = view.panes[to];
  // The arrow is on the side the files go to.
  const arrow = svg(`mods/tendr/icons/arrow-${to === "a" ? "left" : "right"}.svg`).size(13).flex_none().text_color(t.accent);
  const button = barButton(t, "sftp-transfer-btn", (context) => {
    const src = view.panes[from];
    const paths = Array.from(view.selection.names).map((n) => joinPath(src.root, n));
    clearSelection(view, from);
    runTransfer(view, src.host, paths, dst.host, dst.root, to, context);
  });
  return bar
    .child(barClose(t, "sftp-clear-sel", "Clear selection", (context) => { clearSelection(view); context.notify(); }))
    .child(div().flex_none().pr(6).text_size(12).text_color(t.muted).child(`${view.selection.names.size} selected`))
    .child(button
      .when(to === "a", (b) => b.child(arrow))
      .child(`Copy to ${hostLabel(dst.host)}`)
      .when(to === "b", (b) => b.child(arrow)));
}

function renderCopyBar(view, t, bar) {
  const job = view.copy;
  const [text, detail] = copyStatus(job);
  const share = job.state === "copying" && job.total ? Math.min(1, job.done / job.total) : null;
  const dot = job.state === "failed" ? t.blocked : job.state === "asking" ? t.ansi3 : t.accent;
  return bar
    .child(div().size(6).ml(8).mr(4).rounded_full().flex_none().bg(dot))
    .child(h_flex().id("sftp-copy-status").min_w(0).pr(4).gap(8).items_center().text_size(12)
      .when(job.state === "failed", (el) => el.tooltip(job.error))
      .child(div().min_w(0).truncate().text_color(t.foreground).child(text))
      .when(Boolean(detail), (el) => el.child(div().min_w(0).truncate().text_color(t.muted).child(detail))))
    .when(share !== null, (b) => b.child(
      div().id("sftp-copy-progress").w(72).h(3).mr(4).flex_none().rounded_full().overflow_hidden().bg(t.selected)
        .child(div().h(3).w(Math.round(72 * share)).rounded_full().bg(t.accent))))
    .when(job.state === "asking", (b) => b
      .child(barButton(t, "sftp-copy-replace", (context) => answerCopy(view, "replace", context)).child("Replace"))
      .child(barButton(t, "sftp-copy-keep", (context) => answerCopy(view, "keep", context)).child("Keep those")))
    .when(job.state === "failed", (b) => b
      .child(barButton(t, "sftp-copy-retry", (context) => startCopies(view, [job, ...job.next], context)).child("Continue")))
    .when(job.state === "failed", (b) => b
      .child(barClose(t, "sftp-copy-cancel", "Close", (context) => stopCopy(view, context))))
    .when(job.state !== "failed" && !job.stopping, (b) => b
      .child(barButton(t, "sftp-copy-cancel", (context) => stopCopy(view, context)).child("Cancel")));
}

/** The bar over both panes: the running copy, or what can be done with the selection. */
function renderActionBar(view, t) {
  const bar = h_flex()
    .id("sftp-floating-bar")
    .max_w_full().h(36).px(4).gap(4).items_center()
    .rounded(9).bg(t.raised).border_1().border_color(t.border).shadow_lg()
    .on_mouse_down("left", stopProp);
  return div()
    .absolute().bottom(12).left_0().right_0().px(14)
    .flex().justify_center()
    .child(view.copy ? renderCopyBar(view, t, bar) : renderSelectionBar(view, t, bar));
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

function openDirMenu(slot, event) {
  openPointerPopup({
    mod: "tendr",
    width: 196, height: 42,
    props: { view: "sftp-dir-menu", slot, showHidden: showHiddenFor(slot) },
  }, event);
}

function openItemMenu(view, slot, entry, event) {
  const p = view.panes[slot];
  const multi = isSelected(view, slot, entry.name) && view.selection.names.size > 1;
  const names = multi ? [...view.selection.names] : [entry.name];
  openPointerPopup({
    mod: "tendr",
    width: 192, height: multi ? 84 : hasOvitoRow({ path: entry.name, isDir: entry.dir }) ? 217 : 185,
    props: {
      view: "sftp-item-menu",
      slot,
      host: p.host,
      path: joinPath(p.root, entry.name),
      name: entry.name,
      names,
      dir: entry.dir,
    },
  }, event);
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
    view.renameInput.focus();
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
  // When follow is enabled in Tendr Settings, track focused terminal pane switches and `cd` changes.
  const follow = getTendrPrefs().sftpFollowTerminal;
  if (follow && loc.cwd && (loc.cwd !== a.lastFollowedCwd || loc.cwd !== a.root && !a.followSynced)) {
    a.lastFollowedCwd = loc.cwd;
    a.followSynced = true;
    if (loc.cwd !== a.root) {
      const prev = a.root;
      a.root = loc.cwd;
      pushHistory(a, prev);
      a.crumbsExpanded = false;
      a.entries = [];
      clearSelection(view, "a");
      refreshPane(view, "a", cx, { notifyNow: false });
    }
  } else if (!follow) {
    a.followSynced = false;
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

export function closeSftp(view) {
  if (view?.overlayId && shared(SFTP_OVERLAY_KEY) === view.overlayId) {
    setShared(SFTP_OVERLAY_KEY, null);
  }
}

function headerIconButton(t, id, iconName, tip, active, onClick) {
  return div()
    .id(id)
    .size(24).flex_none().flex().items_center().justify_center()
    .rounded(5).cursor_pointer()
    .bg(active ? t.selected : SFTP_TRANSPARENT)
    .text_color(active ? t.foreground : t.muted)
    .tooltip(tip)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", stopProp)
    .on_click(onClick)
    .child(svg(`mods/tendr/icons/${iconName}.svg`).size(13));
}

function recordDirCount(view, host, dirPath, entries) {
  const nonHidden = entries.filter((e) => !e.name.startsWith(".")).length;
  view.dirCounts.set(`${hostKey(host)}:${dirPath}`, { total: entries.length, nonHidden });
}

function yaziLinemode(view, slot, entry, prefs) {
  const p = view.panes[slot];
  if (entry.dir) {
    if (!prefs.sftpDirCounts) return "";
    const abs = joinPath(p.root, entry.name);
    const cached = view.dirCounts.get(`${hostKey(p.host)}:${abs}`);
    if (!cached) return "";
    return String(showHiddenFor(slot) ? cached.total : cached.nonHidden);
  }
  return formatFileSize(entry.size);
}

function renderRows(view, slot, t) {
  const p = view.panes[slot];
  const prefs = getTendrPrefs();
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
        .on_mouse_down("right", (e, context) => {
          context.stop_propagation();
          openItemMenu(view, slot, entry, e);
        })
        .child(image(resolveEntryIcon(entry)).size(15).flex_none())
        .child(div().min_w(0).truncate().text_color(isDraggingSelf ? t.accent : prefs.sftpLsColors ? lsColorForEntry(entry, t) : t.foreground).child(entry.name))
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
        if (plain) {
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
        .on_mouse_down("right", (e, context) => {
          context.stop_propagation();
          openDirMenu(slot, e);
        })))
      .when(!showHoverActions && !isRenaming, (el) => {
        const meta = yaziLinemode(view, slot, entry, prefs);
        return meta
          ? el.child(div().flex_none().text_size(11).text_color(t.dim).child(meta))
          : el;
      })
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

function closeHostDropdown(view) {
  view.hostMenuOpen = false;
  view.hostFilter = "";
  view.pressedHost = null;
  view.dragOverHost = null;
  view.hoveredHost = null;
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
        p.pathInput.focus();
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

function renderHostDropdown(view, t) {
  const rawHosts = view.hosts.length ? view.hosts : [null];
  const prefs = getHostPrefs();
  const hiddenSet = new Set(prefs.hidden);
  const allOrdered = orderHosts(rawHosts, prefs.order, prefs.hidden, prefs.showHidden);
  const allKeys = orderHosts(rawHosts, prefs.order, [], true).map(hostKey);
  const q = String(view.hostFilter || "").trim().toLowerCase();
  const hosts = q ? allOrdered.filter((h) => hostLabel(h).toLowerCase().includes(q)) : allOrdered;
  const current = view.panes.b.host ?? null;
  const hiddenCount = prefs.hidden.filter((k) => allKeys.includes(k)).length;
  const showSearch = allOrdered.length > 6 || Boolean(q);
  const listHeight = Math.min(248, Math.max(1, hosts.length) * 30 + 8);

  return v_flex()
    .id("tendr-sftp-host-menu")
    .w(224).mt(4)
    .rounded(9).border_1().border_color(t.border).bg(t.popover).shadow_lg()
    .on_mouse_down("left", stopProp)
    .on_mouse_down_out((_e, context) => {
      closeHostDropdown(view);
      view.handle.focus();
      context.notify();
    })
    .on_mouse_up("left", (_e, context) => {
      if (view.pressedHost) {
        view.pressedHost = null;
        view.dragOverHost = null;
        context.notify();
      }
    })
    .on_scroll_wheel((_e, context) => context.stop_propagation())
    .when(showSearch, (el) => el.child(
      div()
        .px(8).py(7).border_b(1).border_color(t.border)
        .child(
          div()
            .id("sftp-host-filter")
            .h(26).px(8).flex().items_center()
            .rounded(6).border_1().border_color(t.border).bg(t.background)
            .child(Input.new(view.hostFilterInput).h_full().text_size(12).text_color(t.foreground)),
        ),
    ))
    .child(
      v_flex()
        .id("sftp-host-scroll")
        .w_full().max_h(listHeight).overflow_y_scrollbar().p(4).gap(2)
        .when(hosts.length === 0, (el) => el.child(
          div().py(10).text_center().text_size(12).text_color(t.dim).child("No matching hosts"),
        ))
        .children(hosts.map((host, i) => {
          const key = hostKey(host);
          const active = current === (host ?? null);
          const isHidden = hiddenSet.has(key);
          const isHovered = view.hoveredHost === key;
          const isDragging = view.pressedHost === key && view.dragOverHost && view.dragOverHost !== key;
          const isDropTarget = view.pressedHost && view.pressedHost !== key && view.dragOverHost === key;
          return h_flex()
            .id(`sftp-pick-host-${i}`)
            .h(28).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
            .border_1().border_color(isDropTarget ? t.accent : SFTP_TRANSPARENT)
            .bg(active ? t.selected : SFTP_TRANSPARENT)
            .text_size(12).text_color(active ? t.foreground : t.muted)
            .when(isHidden || isDragging, (el) => el.opacity(0.55))
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_hover((hovered, context) => {
              const prevHovered = view.hoveredHost;
              const prevDragOver = view.dragOverHost;
              if (hovered) view.hoveredHost = key;
              else if (view.hoveredHost === key) view.hoveredHost = null;
              if (view.pressedHost) {
                view.dragOverHost = hovered ? key : (view.dragOverHost === key ? null : view.dragOverHost);
              }
              if (view.hoveredHost !== prevHovered || view.dragOverHost !== prevDragOver) {
                context.notify();
              }
            })
            .on_mouse_down("left", (_e, context) => {
              context.stop_propagation();
              view.pressedHost = key;
              view.dragOverHost = key;
            })
            .on_mouse_up("left", (_e, context) => {
              context.stop_propagation();
              const from = view.pressedHost;
              view.pressedHost = null;
              view.dragOverHost = null;
              if (from && from !== key) {
                saveHostPrefs({ ...prefs, order: reorderHostKeys(allKeys, from, key) });
                context.notify();
                return;
              }
              closeHostDropdown(view);
              view.handle.focus();
              switchPaneHost(view, "b", host ?? null, context);
            })
            .child(svg(`mods/workspace-chrome/${host ? "server" : "monitor"}.svg`).size(13).flex_none().text_color(active ? t.accent : t.dim))
            .child(div().flex_1().min_w(0).truncate().child(hostLabel(host)))
            .when(active && !isHovered, (el) => el.child(div().size(5).flex_none().rounded_full().bg(t.accent)))
            .when(host !== null && isHovered && !view.pressedHost, (el) => el.child(
              div()
                .id(`sftp-hide-host-${key}`)
                .size(20).flex_none().flex().items_center().justify_center()
                .rounded(4).text_color(t.muted).cursor_pointer()
                .tooltip(isHidden ? "Unhide host" : "Hide host")
                .hover((s) => s.bg(t.raised).text_color(t.foreground))
                .on_mouse_down("left", stopProp)
                .on_mouse_up("left", stopProp)
                .on_click((_e, context) => {
                  context.stop_propagation();
                  const nextHidden = new Set(prefs.hidden);
                  if (nextHidden.has(key)) nextHidden.delete(key);
                  else nextHidden.add(key);
                  saveHostPrefs({ ...prefs, hidden: [...nextHidden] });
                  context.notify();
                })
                .child(svg(`mods/tendr/icons/${isHidden ? "eye" : "eye-off"}.svg`).size(12)),
            ));
        })),
    )
    .when(hiddenCount > 0 || prefs.showHidden, (el) => el.child(
      h_flex()
        .id("sftp-toggle-hidden-hosts")
        .h(28).px(10).gap(6).items_center().cursor_pointer()
        .border_t(1).border_color(t.border)
        .text_size(11.5).text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", stopProp)
        .on_click((_e, context) => {
          context.stop_propagation();
          saveHostPrefs({ ...prefs, showHidden: !prefs.showHidden });
          context.notify();
        })
        .child(svg(`mods/tendr/icons/${prefs.showHidden ? "eye-off" : "eye"}.svg`).size(12).flex_none())
        .child(prefs.showHidden ? "Hide hidden hosts" : `Show hidden (${hiddenCount})`),
    ));
}

  // Host A follows the active Space's host (follow-cwd toggle lives in Tendr Settings); Host B opens anchored host dropdown.
  const followTerminal = getTendrPrefs().sftpFollowTerminal;
  const hostBadge = slot === "a"
    ? h_flex()
      .id("sftp-host-a")
      .h(24).px(8).gap(6).items_center().rounded(6).flex_none()
      .bg(t.raised).border_1().border_color(t.border)
      .text_size(11.5).font_medium().text_color(t.foreground)
      .tooltip(followTerminal
        ? "Following focused terminal cwd · Configure in Tendr Settings"
        : "Not following terminal cwd · Configure in Tendr Settings")
      .child(svg(`mods/workspace-chrome/${p.host ? "server" : "monitor"}.svg`).size(12).flex_none().text_color(followTerminal ? t.accent : t.dim))
      .child(hostLabel(p.host))
    : Popup.new(
      "sftp-host-b-popup",
      h_flex()
        .id("sftp-host-b")
        .h(24).px(8).gap(6).items_center().rounded(6).flex_none().cursor_pointer()
        .bg(t.raised).border_1().border_color(view.hostMenuOpen ? t.accent : t.border)
        .text_size(11.5).font_medium().text_color(t.foreground)
        .tooltip("Switch Host B")
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", stopProp)
        .on_click((_e, context) => {
          context.stop_propagation();
          if (view.hostMenuOpen) {
            closeHostDropdown(view);
            view.handle.focus();
          } else {
            view.hostMenuOpen = true;
            view.hostFilter = "";
            view.hostFilterInput.set_value("");
            if (view.hosts.length > 6) view.hostFilterInput.focus();
          }
          context.notify();
        })
        .child(svg(`mods/workspace-chrome/${p.host ? "server" : "monitor"}.svg`).size(12).flex_none().text_color(t.muted))
        .child(hostLabel(p.host))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(11).flex_none().text_color(t.dim)),
    ).when(view.hostMenuOpen, (el) => el.content(renderHostDropdown(view, t)));

  const paneHeader = h_flex()
    .id(`sftp-pane-header-${slot}`)
    .h(36).flex_none().px(12).gap(8).items_center()
    .bg(t.popover).border_b(1).border_color(t.border)
    .on_mouse_down("left", stopProp)
    .child(hostBadge)
    .child(pathBox);

  const body = div()
    .id(`sftp-drop-${slot}`)
    .flex_1().min_h(0).relative()
    .border_1().border_color(isDropPane ? t.done : SFTP_TRANSPARENT)
    .on_hover((hovered, context) => {
      promoteDragIfCrossPane(view, slot);
      if (!view.drag || view.drag.from === slot) return;
      if (hovered && view.dropTarget?.slot !== slot) {
        view.dropTarget = { slot, dir: p.root };
        context.notify();
      }
    })
    .on_mouse_down("left", (_e, context) => {
      context.stop_propagation();
      if (view.selection.slot === slot) {
        clearSelection(view, slot);
        context.notify();
      }
    })
    .on_mouse_down("right", (e, context) => {
      context.stop_propagation();
      openDirMenu(slot, e);
    })
    .on_mouse_up("left", (_e, context) => {
      finishDrag(view, slot, p.root, context);
    })
    .on_drop((e, context) => {
      if (!e?.paths?.length) return;
      runTransfer(view, null, e.paths, p.host, p.root, slot, context);
    })
    .child(v_flex().id(scrollId).absolute().inset_0().overflow_y_scroll().px(6).pt(6).pb(view.selection.names.size > 0 || view.copy ? 56 : 10)
      .children(renderRows(view, slot, t))
      .when(Boolean(p.error) || !shownEntries.length, (el) =>
        el.child(div().p(8).text_size(12).text_color(t.dim)
          .child(p.error || (p.loading ? "Loading…" : "Empty directory")))))
    .child(Scrollbar.vertical(scrollId).absolute().inset_0());

  return v_flex()
    .id(`sftp-pane-${slot}`)
    .flex_1().h_full().min_w(0).min_h(0)
    .child(paneHeader)
    .child(body);
}

export function renderSftp(view, cx) {
  syncItemAction(view, cx);
  syncAutoFollow(view, cx);
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const overlayId = /** @type {any} */ (props())?.overlay ?? view.overlayId ?? null;
  if (overlayId) view.overlayId = overlayId;

  const showActionBar = Boolean(view.copy) || view.selection.names.size > 0;

  return v_flex()
    .id("sftp")
    .relative()
    .size_full().min_h(0).rounded(11).overflow_hidden()
    .border_1().border_color(t.border)
    .when(Boolean(overlayId), (el) => el.shadow_lg())
    .bg(t.popover)
    .text_color(t.foreground).text_size(12.5)
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key !== "escape") return;
      let changed = false;
      if (view.hostMenuOpen) {
        closeHostDropdown(view);
        changed = true;
      }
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
      if (!changed && view.selection.names.size > 0) {
        clearSelection(view);
        changed = true;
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
      .h(32).flex_none().px(12).gap(7).items_center()
      .rounded_t(10)
      .bg(t.popover)
      .child(div().size(6).rounded_full().flex_none().bg(t.done))
      .child(div().text_size(11.5).font_semibold().text_color(t.muted).child("SFTP"))
      .child(div().flex_1())
      .child(headerIconButton(t, "sftp-refresh", "refresh", "Refresh", false, (_e, context) => {
        loadHosts(view, context);
        refreshPane(view, "a", context);
        refreshPane(view, "b", context);
      }))
      .when(Boolean(overlayId), (el) => el.child(
        div()
          .id("sftp-close")
          .size(24).flex_none().flex().items_center().justify_center()
          .rounded(5).cursor_pointer()
          .bg(SFTP_TRANSPARENT).text_color(t.muted)
          .tooltip("Close Sftp")
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stopProp)
          .on_click((_e, context) => {
            context.stop_propagation();
            if (shared(SFTP_OVERLAY_KEY) === overlayId) setShared(SFTP_OVERLAY_KEY, null);
            closeOverlay(overlayId);
          })
          .child(svg("mods/pane/close.svg").size(13)),
      )))
    .child(div()
      .id("sftp-panes")
      .flex().flex_row().items_stretch().flex_1().w_full().min_w(0).min_h(0)
      .child(renderHostPane(view, "a", t))
      .child(div().w(1).h_full().flex_none().bg(t.border))
      .child(renderHostPane(view, "b", t)))
    .when(showActionBar, (el) => el.child(renderActionBar(view, t)));
}
