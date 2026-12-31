// @ts-check
import { div } from "gpui-kit";
import { InputState, VirtualListScrollHandle } from "gpui-base";
import {
  spaces, panes, focused, theme, closeOverlay, shared, setShared, props, notify, pickFolder, home, window,
} from "herdr";
import { SFTP_OVERLAY_KEY } from "../lib/keys.js";
import { hasOvitoRow } from "../lib/launcher.js";
import { baseName, hostLabel, joinPath, normalizePath, parentPath } from "../lib/hosts.js";
import { openPreviewDialog } from "../preview/dialog.js";
import {
  archiveItem, discoverHosts, hostKey, listDirectory, renameItem, resolveHostHome, resolveHostPath,
} from "./ops.js";
import {
  ROW, cancel, chooseInBox, clearSelection, isSelected, move, release, rowPastEdge, select, selectAll, step, visibleEntries,
} from "./pointer.js";
import { cancelCopy, followCopy, runCopy } from "./transfer.js";
import { getTendrPrefs } from "../lib/prefs.js";
import { ITEM_ACTION_KEY, showHiddenFor } from "./overlays.js";
import { openPointerPopup } from "../lib/popup.js";
import { iconButton, menuHeight, windowFrame } from "../lib/ui.js";
import { SFTP_CLOSE_ICON, sftpCopyLabel, sftpIcon } from "./icons.js";
import { closeHostDropdown } from "./host-picker.js";
import { renderActionBar, renderDragged, renderHostPane } from "./pane-view.js";

export { SFTP_OVERLAY_KEY };

const MAX_HISTORY = 30;
const MAX_DIR_COUNTS = 256;
const SFTP_COPY_KEY = "tendr.sftpCopy";
const SFTP_RIGHT_KEY = "tendr.sftpRight";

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
    scroll: VirtualListScrollHandle.new(),
    pathInput: InputState.new({ placeholder: "Enter path (supports ~, $VAR)…" }),
    seq: 0,
  };
}

function pushHistory(p, prev) {
  if (!prev || prev === p.root) return;
  p.history.push(prev);
  if (p.history.length > MAX_HISTORY) p.history.shift();
}

function finishDrag(view, slot, targetDir, cx) {
  const drag = release(view);
  if (drag && drag.from !== slot) runTransfer(view, drag.host, drag.paths, view.panes[slot].host, targetDir, slot, cx);
  else cx.notify();
}

export function initSftp(view, cx) {
  const loc = activeSpaceLocation();
  const overlayId = /** @type {any} */ (props())?.overlay ?? null;
  view.overlayId = overlayId;
  if (overlayId) setShared(SFTP_OVERLAY_KEY, overlayId);
  view.handle = cx.focus_handle();
  const last = /** @type {{ host: string | null, root: string } | null} */ (shared(SFTP_RIGHT_KEY));
  view.panes = {
    a: makePaneState("a", loc.host, loc.cwd),
    b: makePaneState("b", last?.host ?? null, last?.root ?? home()),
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
  view.selection = { slot: null, names: new Set(), anchor: null, lead: null };
  view.active = "a";
  view.renaming = null;
  view.renameInput = InputState.new({ placeholder: "New name" });
  view.press = null;
  view.drag = null;
  view.overPane = null;
  view.copy = null;
  /** @type {Map<string, { total: number, nonHidden: number }>} */
  view.dirCounts = new Map();
  view.lastItemActionSeq = Number(/** @type {any} */ (shared(ITEM_ACTION_KEY))?.seq) || 0;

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
    const host = target.host !== undefined ? target.host : pane.host;
    const root = target.root ?? pane.root;
    context.notify();
    context.spawn(async (c) => {
      try {
        await renameItem(host, root, target.name, nextName);
        if (pane.host === host && pane.root === root) {
          if (view.selection.slot === target.slot && view.selection.names.has(target.name)) {
            view.selection.names.delete(target.name);
            view.selection.names.add(nextName);
            if (view.selection.anchor === target.name) view.selection.anchor = nextName;
          }
          refreshPane(view, target.slot, c);
        }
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

/** @param {any} view @param {"a" | "b"} slot
 *  @param {{ host?: string | null, resolve?: (host: string | null, cur: string) => Promise<string>, recordHistory?: boolean, resetHistory?: boolean, clear?: boolean, notifyNow?: boolean }} opts
 *  @param {any} cx */
function loadPane(view, slot, { host, resolve, recordHistory = false, resetHistory = false, clear = false, notifyNow = true } = {}, cx) {
  const p = view.panes[slot];
  const nextHost = host !== undefined ? host : p.host;
  if (!resolve && !p.root) return;
  const seq = ++p.seq;
  if (host !== undefined) p.host = nextHost;
  if (resetHistory) p.history = [];
  if (clear) {
    p.crumbsExpanded = false;
    clearSelection(view, slot);
    p.entries = [];
  }
  p.loading = true;
  p.error = null;
  if (notifyNow) cx.notify();
  cx.spawn(async (context) => {
    try {
      const nextRoot = resolve ? await resolve(nextHost, p.root || "/") : p.root;
      if (p.seq !== seq) return;
      if (resolve) {
        const prev = p.root;
        p.root = nextRoot;
        if (recordHistory) pushHistory(p, prev);
        p.entries = [];
      }
      const entries = await listDirectory(nextHost, nextRoot);
      if (p.seq !== seq) return;
      showEntries(view, p, entries);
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

function navigatePane(view, slot, rawPath, cx, { recordHistory = true, notifyNow = true } = {}) {
  loadPane(view, slot, { resolve: (h, cur) => resolveHostPath(h, rawPath, cur), recordHistory, clear: true, notifyNow }, cx);
}

function goBack(view, slot, cx) {
  const prev = view.panes[slot].history.pop();
  if (prev) navigatePane(view, slot, prev, cx, { recordHistory: false });
}

function switchPaneHost(view, slot, nextHost, cx, { notifyNow = true } = {}) {
  if (slot === "a") return;
  loadPane(view, slot, { host: nextHost, resolve: resolveHostHome, resetHistory: true, clear: true, notifyNow }, cx);
}

function refreshPane(view, slot, cx, { notifyNow = true } = {}) {
  loadPane(view, slot, { notifyNow }, cx);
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
  const byFolder = new Map();
  for (const path of srcPaths) {
    const dir = parentPath(path);
    byFolder.set(dir, [...(byFolder.get(dir) ?? []), baseName(path)]);
  }
  startCopies(view, [...byFolder].map(([dir, names]) => ({
    src: { host: srcHost, dir }, dst: { host: dstHost, dir: normalizePath(dstDir) }, names, dstSlot,
  })), cx);
}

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
      notify({ title: "Copy complete", body: `${sftpCopyLabel(job)} → ${hostLabel(job.dst.host)}:${job.dst.dir}${kept}${skipped}`, level: "success" });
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

function downloadItems(view, srcHost, absPaths, cx) {
  cx.spawn(async (context) => {
    const dest = await pickFolder({ prompt: "Download here" });
    if (!dest) return;
    runTransfer(view, srcHost, absPaths, null, dest, null, context);
  });
}

function archiveEntries(view, slot, location, names, cx) {
  const { host, root } = location;
  const p = view.panes[slot];
  if (p.host === host && p.root === root) {
    for (const name of names) {
      if (view.selection.slot === slot) view.selection.names.delete(name);
    }
  }
  cx.spawn(async (context) => {
    try {
      for (const name of names) {
        await archiveItem(host, root, name);
      }
      if (p.host === host && p.root === root) refreshPane(view, slot, context);
    } catch (err) {
      notify({ title: "Archive failed", body: String(err), level: "error" });
      context.notify();
    }
  });
}

function openDirMenu(slot, event) {
  openPointerPopup({
    mod: "tendr",
    width: 196, height: menuHeight(1),
    props: { view: "sftp-dir-menu", slot, showHidden: showHiddenFor(slot) },
  }, event);
}

function openItemMenu(view, slot, entry, event) {
  const p = view.panes[slot];
  const multi = isSelected(view, slot, entry.name) && view.selection.names.size > 1;
  const names = multi ? [...view.selection.names] : [entry.name];
  openPointerPopup({
    mod: "tendr",
    width: 192, height: multi ? menuHeight(3, 1) : menuHeight(hasOvitoRow({ path: entry.name, isDir: entry.dir }) ? 7 : 6, 2),
    props: {
      view: "sftp-item-menu",
      slot,
      host: p.host,
      root: p.root,
      path: joinPath(p.root, entry.name),
      name: entry.name,
      names,
      dir: entry.dir,
    },
  }, event);
}

function startRename(view, slot, name, location = { host: view.panes[slot].host, root: view.panes[slot].root }) {
  view.renaming = { slot, name, host: location.host, root: location.root };
  view.renameInput.set_value(name);
  view.renameInput.focus();
}

function syncItemAction(view, cx) {
  const act = /** @type {{ slot?: string, host?: string | null, root?: string | null, name?: string, names?: string[], dir?: boolean, action?: string, seq?: number } | undefined} */ (shared(ITEM_ACTION_KEY));
  if (!act || !act.seq || act.seq <= view.lastItemActionSeq) return;
  view.lastItemActionSeq = act.seq;
  if ((act.slot !== "a" && act.slot !== "b") || !act.name) return;
  const slot = act.slot;
  const p = view.panes[slot];
  const location = { host: act.host !== undefined ? act.host : p.host, root: act.root || p.root };
  const names = Array.isArray(act.names) && act.names.length ? act.names : [act.name];
  const entry = (p.host === location.host && p.root === location.root ? p.entries.find((e) => e.name === act.name) : null) ?? { name: act.name, dir: Boolean(act.dir) };
  if (act.action === "open") {
    const abs = joinPath(location.root, entry.name);
    if (entry.dir) {
      if (p.host === location.host) navigatePane(view, slot, abs, cx, { notifyNow: false });
    } else {
      openPreviewDialog({ host: location.host, path: abs, name: entry.name });
    }
  } else if (act.action === "rename") {
    if (p.host === location.host && p.root === location.root) startRename(view, slot, entry.name, location);
  } else if (act.action === "copy") {
    const to = slot === "a" ? "b" : "a", dst = view.panes[to];
    const dstHost = dst.host, dstRoot = dst.root;
    const paths = names.map((n) => joinPath(location.root, n));
    cx.spawn(async (context) => {
      await context.sleep(0);
      runTransfer(view, location.host, paths, dstHost, dstRoot, to, context);
    });
  } else if (act.action === "download") {
    downloadItems(view, location.host, names.map((n) => joinPath(location.root, n)), cx);
  } else if (act.action === "archive") {
    archiveEntries(view, slot, location, names, cx);
  }
}

function syncAutoFollow(view, cx) {
  const a = view.panes.a;
  if (view.renaming || view.drag || view.press?.marquee || a.editingPath || view.hostMenuOpen) return;
  const loc = activeSpaceLocation();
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

export function closeSftp(view) {
  if (view?.overlayId && shared(SFTP_OVERLAY_KEY) === view.overlayId) {
    setShared(SFTP_OVERLAY_KEY, null);
  }
  cancel(view);
  for (const p of Object.values(view.panes ?? {})) p.scroll.release();
}

function ensureRowVisible(p, row) {
  if (row === null || row < 0) return;
  const height = p.scroll.viewport_size?.()?.height ?? 0;
  if (height > 0) {
    const scrolled = p.scroll.offset?.()?.y ?? 0;
    const top = row * ROW;
    if (top >= scrolled && top + ROW <= scrolled + height) return;
  }
  p.scroll.scroll_to_item(row);
}

function showEntries(view, p, entries) {
  p.entries = entries;
  if (p.reveal) {
    const row = visibleEntries(p).findIndex((e) => e.name === p.reveal);
    if (row >= 0) ensureRowVisible(p, row);
    p.reveal = null;
  }
  const nonHidden = entries.filter((e) => !e.name.startsWith(".")).length;
  const dirKey = `${hostKey(p.host)}:${p.root}`;
  view.dirCounts.delete(dirKey);
  view.dirCounts.set(dirKey, { total: entries.length, nonHidden });
  while (view.dirCounts.size > MAX_DIR_COUNTS) {
    const oldest = view.dirCounts.keys().next().value;
    if (oldest === undefined) break;
    view.dirCounts.delete(oldest);
  }
  if (p.slot === "b") setShared(SFTP_RIGHT_KEY, { host: p.host, root: p.root });
}

function pressKey(view, e, cx) {
  if (view.hostMenuOpen || view.renaming || view.panes.a.editingPath || view.panes.b.editingPath) return;
  const slot = view.selection.slot ?? view.active, p = view.panes[slot];
  const { shift, platform, control } = e.modifiers, command = platform || control;
  const only = view.selection.names.size === 1 ? visibleEntries(p).find((entry) => isSelected(view, slot, entry.name)) : null;
  if (command && e.key === "a") selectAll(view, slot);
  else if (command) return;
  else if (e.key === "right") { if (only?.dir) openEntry(view, slot, only, cx); }
  else if (e.key === "left") {
    if (p.root === "/") return;
    p.reveal = baseName(p.root);
    navigatePane(view, slot, parentPath(p.root), cx);
    select(view, slot, [p.reveal], p.reveal);
  }
  else if (e.key === "up" || e.key === "down") {
    const row = step(view, slot, e.key === "up" ? -1 : 1, shift);
    ensureRowVisible(p, row);
  } else if (e.key === "enter") { if (only) startRename(view, slot, only.name); }
  else if (e.key === "space") { if (only && !only.dir) openEntry(view, slot, only, cx); }
  else return;
  cx.stop_propagation();
  cx.notify();
}

function scrollAtEdge(view, cx) {
  if (view.edgeScroll || rowPastEdge(view) === null) return;
  view.edgeScroll = true;
  cx.spawn(async (context) => {
    for (let row; (row = rowPastEdge(view)) !== null;) {
      ensureRowVisible(view.panes[view.press.slot], row);
      context.notify();
      await context.sleep(40);
      if (view.press?.marquee) chooseInBox(view);
      context.notify();
    }
    view.edgeScroll = false;
  });
}

const PANE_OPS = {
  answerCopy,
  downloadItems,
  finishDrag,
  goBack,
  navigatePane,
  openDirMenu,
  openEntry,
  openItemMenu,
  runTransfer,
  startCopies,
  stopCopy,
  switchPaneHost,
};

export function renderSftp(view, cx) {
  syncItemAction(view, cx);
  syncAutoFollow(view, cx);
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const overlayId = /** @type {any} */ (props())?.overlay ?? view.overlayId ?? null;
  if (overlayId) view.overlayId = overlayId;
  const isMacNative = Boolean(/** @type {any} */ (props())?.native && window()?.platform === "macos");

  const actions = [
    iconButton(t, "sftp-refresh", sftpIcon("refresh"), "Refresh", (context) => {
      loadHosts(view, context);
      refreshPane(view, "a", context);
      refreshPane(view, "b", context);
    }, { size: 24 }),
    ...(overlayId && !isMacNative ? [iconButton(t, "sftp-close", SFTP_CLOSE_ICON, "Close", () => {
      if (shared(SFTP_OVERLAY_KEY) === overlayId) setShared(SFTP_OVERLAY_KEY, null);
      closeOverlay(overlayId);
    }, { size: 24 })] : []),
  ];

  return windowFrame(t, "sftp")
    .track_focus(view.handle)
    .on_window_mouse_move((e, context) => {
      if (!move(view, e)) return;
      scrollAtEdge(view, context);
      context.notify();
    })
    .on_key_down((e, context) => {
      if (e.key !== "escape") { pressKey(view, e, context); return; }
      let changed = cancel(view);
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
      if (cancel(view)) context.notify();
    })
    .child(div()
      .id("sftp-panes")
      .flex().flex_row().items_stretch().flex_1().w_full().min_w(0).min_h(0)
      .child(renderHostPane(view, "a", t, PANE_OPS, [], isMacNative))
      .child(div().w(1).h_full().flex_none().bg(t.border))
      .child(renderHostPane(view, "b", t, PANE_OPS, actions)))
    .when(Boolean(view.copy), (el) => el.child(renderActionBar(view, t, PANE_OPS)))
    .when(Boolean(view.drag), (el) => el.child(renderDragged(view.drag, t, view)));
}
