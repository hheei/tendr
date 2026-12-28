// @ts-check
// Dual-host SFTP file browser panel. Copies run in transfer.js.
// Host A is fixed to the active Space's host (clicking its badge toggles following focused terminal cwd).
// Host B can switch to any known SSH host, and opens where it was last.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Popup, ScrollHandle, Scrollbar } from "gpui-base";
import {
  spaces, panes, focused, theme, closeOverlay, shared, setShared, props, notify, pickFolder, home,
} from "herdr";
import { hasOvitoRow } from "../lib/launcher.js";
import { hostIcon } from "../lib/host-icons.js";
import { baseName, hostLabel, joinPath, normalizePath, parentPath } from "../lib/hosts.js";
import { openPreviewDialog } from "../preview/dialog.js";
import {
  archiveItem, discoverHosts, hostKey, listDirectory, orderHosts,
  pathBreadcrumbs, renameItem, reorderHostKeys, resolveHostHome, resolveHostPath,
} from "./ops.js";
import {
  PAD, ROW, cancel, chooseInBox, clearSelection, isSelected, marqueeBox, move, press, release, rowPastEdge, select, selectAll, step, visibleEntries,
} from "./pointer.js";
import { cancelCopy, followCopy, runCopy } from "./transfer.js";
import { formatFileSize, lsColorForEntry } from "./icons.js";
import { getTendrPrefs } from "../lib/prefs.js";
import {
  ITEM_ACTION_KEY,
  getHostPrefs, saveHostPrefs, showHiddenFor,
} from "./overlays.js";
import { openPointerPopup } from "../lib/popup.js";
import {
  CLEAR, RADIUS, TEXT, button, dot, field, floating, iconButton, menuHeight, menuRow, row, stop, tint, windowFrame,
} from "../lib/ui.js";

const MAX_HISTORY = 30;
export const SFTP_OVERLAY_KEY = "tendr.sftpOverlay";
// The running copy, so that a panel opened again finds it: { src, dst, names, kept, work }.
const SFTP_COPY_KEY = "tendr.sftpCopy";
// Where Host B was last: { host, root }.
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
    scroll: ScrollHandle.new(),
    pathInput: InputState.new({ placeholder: "Enter path (supports ~, $VAR)…" }),
    seq: 0,
  };
}

function pushHistory(p, prev) {
  if (!prev || prev === p.root) return;
  p.history.push(prev);
  if (p.history.length > MAX_HISTORY) p.history.shift();
}

/** The button came up over `targetDir` in a list: what was dragged there from the other one is copied. */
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
  view.active = "a"; // the list the keyboard is in
  view.renaming = null;
  view.renameInput = InputState.new({ placeholder: "New name" });
  view.press = null;
  view.drag = null;
  view.dropTarget = null;
  /** The copy in the floating bar: running, asking or failed. */
  view.copy = null;
  /** @type {Map<string, { total: number, nonHidden: number }>} */
  view.dirCounts = new Map();
  // Baseline seq counter to any persisted shared() value so reloading the mod
  // never replays a stale item-action command from shared.json.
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
      job.route === "relay" ? "via Local" : "",
    ].filter(Boolean).join(" · "),
  ];
}

const CLOSE = "mods/pane/close.svg";
const tendrIcon = (name) => `mods/tendr/icons/${name}.svg`;

function renderCopyBar(view, t, bar) {
  const job = view.copy;
  const [text, detail] = copyStatus(job);
  const share = job.state === "copying" && job.total ? Math.min(1, job.done / job.total) : null;
  return bar
    .child(dot(job.state === "failed" ? t.blocked : job.state === "asking" ? t.ansi3 : t.accent).ml(8).mr(4))
    .child(h_flex().id("sftp-copy-status").min_w(0).pr(4).gap(8).items_center()
      .when(job.state === "failed", (el) => el.tooltip(job.error))
      .child(div().min_w(0).truncate().text_color(t.foreground).child(text))
      .when(Boolean(detail), (el) => el.child(div().min_w(0).truncate().text_color(t.muted).child(detail))))
    .when(share !== null, (b) => b.child(
      div().id("sftp-copy-progress").w(72).h(3).mr(4).flex_none().rounded_full().overflow_hidden().bg(t.selected)
        .child(div().h(3).w(Math.round(72 * share)).rounded_full().bg(t.accent))))
    .when(job.state === "asking", (b) => b
      .child(button(t, "sftp-copy-replace", "Replace", (context) => answerCopy(view, "replace", context)))
      .child(button(t, "sftp-copy-keep", "Keep those", (context) => answerCopy(view, "keep", context))))
    .when(job.state === "failed", (b) => b
      .child(button(t, "sftp-copy-retry", "Continue", (context) => startCopies(view, [job, ...job.next], context)))
      .child(iconButton(t, "sftp-copy-cancel", CLOSE, "Close", (context) => stopCopy(view, context))))
    .when(job.state !== "failed" && !job.stopping, (b) => b
      .child(button(t, "sftp-copy-cancel", "Cancel", (context) => stopCopy(view, context))));
}

/** The running copy, over both panes. */
function renderActionBar(view, t) {
  const bar = floating(t, h_flex().id("sftp-floating-bar").max_w_full().h(38).px(4).gap(4).items_center().text_size(TEXT.small));
  return div()
    .absolute().bottom(12).left_0().right_0().px(14)
    .flex().justify_center()
    .child(renderCopyBar(view, t, bar));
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
      path: joinPath(p.root, entry.name),
      name: entry.name,
      names,
      dir: entry.dir,
    },
  }, event);
}

function startRename(view, slot, name) {
  view.renaming = { slot, name };
  view.renameInput.set_value(name);
  view.renameInput.focus();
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
    startRename(view, slot, entry.name);
  } else if (act.action === "copy") {
    const to = slot === "a" ? "b" : "a", dst = view.panes[to];
    const paths = names.map((n) => joinPath(p.root, n));
    cx.spawn(async (context) => {
      await context.sleep(0); // this is called while drawing, when a view must not ask to be drawn again
      runTransfer(view, p.host, paths, dst.host, dst.root, to, context);
    });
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

export function closeSftp(view) {
  if (view?.overlayId && shared(SFTP_OVERLAY_KEY) === view.overlayId) {
    setShared(SFTP_OVERLAY_KEY, null);
  }
  cancel(view);
  for (const p of Object.values(view.panes ?? {})) p.scroll.release();
}

function showEntries(view, p, entries) {
  p.entries = entries;
  if (p.reveal) {
    const row = visibleEntries(p).findIndex((e) => e.name === p.reveal);
    if (row >= 0) p.scroll.scroll_to_item(row);
    p.reveal = null;
  }
  const nonHidden = entries.filter((e) => !e.name.startsWith(".")).length;
  view.dirCounts.set(`${hostKey(p.host)}:${p.root}`, { total: entries.length, nonHidden });
  if (p.slot === "b") setShared(SFTP_RIGHT_KEY, { host: p.host, root: p.root });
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

  return list.map((entry, idx) => {
    const abs = joinPath(p.root, entry.name);
    const isHovered = view.hoveredRow?.slot === slot && view.hoveredRow?.name === entry.name;
    const selected = isSelected(view, slot, entry.name);
    const prevSelected = idx > 0 && isSelected(view, slot, list[idx - 1].name);
    const nextSelected = idx + 1 < list.length && isSelected(view, slot, list[idx + 1].name);
    // Chosen rows next to each other are one block.
    const topRadius = selected && prevSelected ? 0 : RADIUS.control;
    const bottomRadius = selected && nextSelected ? 0 : RADIUS.control;
    const isRenaming = Boolean(view.renaming?.slot === slot && view.renaming?.name === entry.name);
    const isDropHere = Boolean(
      view.drag && view.drag.from !== slot && entry.dir
      && view.dropTarget?.slot === slot && view.dropTarget?.dir === abs
    );
    const showHoverActions = isHovered && !isRenaming && !view.drag && !view.press?.marquee;

    const itemCore = isRenaming
      ? field(t, `sftp-rename-input-${slot}-${entry.name}`, view.renameInput, { small: true, on: true })
        .flex_1()
        .on_mouse_up("left", stop)
        .on_mouse_down_out((_e, context) => {
          if (view.renaming) {
            view.renaming = null;
            view.handle.focus();
            context.notify();
          }
        })
      : h_flex()
        .id(`sftp-item-${slot}-${entry.name}`)
        .h_full().gap(7).min_w(0).items_center()
        .on_mouse_down("left", () => { view.onText = true; }) // the row's own comes next
        .on_mouse_down("right", (e, context) => {
          context.stop_propagation();
          openItemMenu(view, slot, entry, e);
        })
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().min_w(0).truncate().text_color(prefs.sftpColorNames ? lsColorForEntry(entry, t) : t.foreground).child(entry.name));

    return h_flex()
      .id(`sftp-${slot}-${entry.name}`)
      .h(ROW).flex_none().px(8).gap(4)
      .items_center().rounded_t(topRadius).rounded_b(bottomRadius)
      .when(selected, (el) => el.bg(t.selected))
      .when(isDropHere, (el) => el.bg(tint(t.accent, "38")))
      .when(!selected && !view.drag && !view.press?.marquee, (el) => el.hover((s) => s.bg(t.hover)))
      .on_hover((hovered, context) => {
        if (hovered) view.hoveredRow = { slot, name: entry.name };
        else if (view.hoveredRow?.slot === slot && view.hoveredRow?.name === entry.name) {
          view.hoveredRow = null;
        }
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
        const onText = view.onText;
        view.onText = false;
        if (isRenaming) return;
        view.handle.focus();
        if (e.click_count >= 2) {
          cancel(view);
          openEntry(view, slot, entry, context);
          return;
        }
        press(view, slot, entry.name, e, onText);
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
          ? el.child(div().id(`sftp-meta-${slot}-${entry.name}`).flex_none().text_size(TEXT.tiny).text_color(t.dim)
            .on_mouse_down("left", () => { view.onText = true; }).child(meta))
          : el;
      })
      .when(showHoverActions, (el) => el.children([
        ...(entry.dir ? [] : [iconButton(t, `sftp-preview-${slot}-${entry.name}`, tendrIcon("eye"), "Preview", (context) => openEntry(view, slot, entry, context), { size: 20 })]),
        iconButton(t, `sftp-dl-${slot}-${entry.name}`, tendrIcon("download"), "Download", (context) => downloadItems(view, slot, [abs], context), { size: 20 }),
      ].map((action) => action.on_mouse_up("left", stop))));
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
      items.push(div().id(`sftp-crumb-${slot}-${idx}`).px(2).py(1).flex_none().text_size(TEXT.small).text_color(t.dim).child("/"));
      return;
    }
    if (crumb.path === "__ellipsis__") {
      items.push(
        div()
          .id(`sftp-crumb-more-${slot}`)
          .px(4).py(1).rounded(RADIUS.mark).flex_none().cursor_pointer()
          .text_size(TEXT.small).text_color(t.muted)
          .tooltip("Expand full path")
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_mouse_down("left", stop)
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
        .px(3).py(1).rounded(RADIUS.mark).flex_none().cursor_pointer()
        .text_size(TEXT.small)
        .text_color(isLast ? t.foreground : t.muted)
        .when(isLast, (el) => el.font_medium())
        .hover((s) => s.bg(t.raised).text_color(t.foreground))
        .on_mouse_down("left", stop)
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

/** One side; `actions` are at the end of its header. */
function renderHostPane(view, slot, t, actions = []) {
  const p = view.panes[slot];
  const scrollId = `sftp-tree-${slot}`;
  const isDropPane = Boolean(view.drag && view.drag.from !== slot && view.dropTarget?.slot === slot && view.dropTarget.dir === p.root);
  const shownEntries = visibleEntries(p);

  const crumbStrip = h_flex()
    .id(`sftp-crumbs-${slot}`)
    .flex_1().min_w(0).h_full().items_center().gap(2)
    .when(p.crumbsExpanded, (el) => el.overflow_x_scroll())
    .when(!p.crumbsExpanded, (el) => el.overflow_hidden())
    .children(renderBreadcrumbs(view, slot, p, t));

  const pathButton = (id, icon, tip, go) => iconButton(t, `sftp-${id}-${slot}`, tendrIcon(icon), tip, go, { size: 20 });
  const pathBox = p.editingPath
    ? field(t, `sftp-path-input-${slot}`, p.pathInput, { small: true, on: true })
      .flex_1()
      .on_mouse_down_out((_e, context) => {
        if (p.editingPath) {
          p.editingPath = false;
          view.handle.focus();
          context.notify();
        }
      })
    : h_flex()
      .id(`sftp-path-${slot}`)
      .flex_1().min_w(0).h(24).pl(4).pr(3).gap(2).items_center()
      .rounded(RADIUS.control).cursor_text()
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
        .children([
          p.history.length > 0 && pathButton("back", "arrow-left", "Back", (context) => goBack(view, slot, context)),
          pathButton("home", "home", "Home directory", (context) => navigatePane(view, slot, "~", context)),
          Boolean(p.root && p.root !== "/")
            && pathButton("up", "arrow-up", "Parent directory", (context) => navigatePane(view, slot, parentPath(p.root), context)),
        ].filter(Boolean)));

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
  const listHeight = Math.min(248, Math.max(1, hosts.length) * 31 + 10);

  return floating(t, v_flex().id("tendr-sftp-host-menu").w(224).mt(4))
    .on_mouse_down_out((_e, context) => {
      if (view.overHostButton) return; // a click there closes it; closed here already, it would open again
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
    .when(showSearch, (el) => el.child(div().p(5).border_b(1).border_color(t.border).child(field(t, "sftp-host-filter", view.hostFilterInput))))
    .child(
      v_flex()
        .id("sftp-host-scroll")
        .w_full().max_h(listHeight).overflow_y_scrollbar().p(5)
        .when(hosts.length === 0, (el) => el.child(
          div().py(10).text_center().text_size(TEXT.small).text_color(t.dim).child("No matching hosts"),
        ))
        .children(hosts.map((host, i) => {
          const key = hostKey(host);
          const active = current === (host ?? null);
          const isHidden = hiddenSet.has(key);
          const isHovered = view.hoveredHost === key;
          const isDragging = view.pressedHost === key && view.dragOverHost && view.dragOverHost !== key;
          const isDropTarget = view.pressedHost && view.pressedHost !== key && view.dragOverHost === key;
          return row(t, `sftp-pick-host-${i}`)
            .h(31).border_1().border_color(isDropTarget ? t.accent : CLEAR)
            .when(isHidden || isDragging, (el) => el.opacity(0.55))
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
            .child(hostIcon(t, host))
            .child(div().flex_1().min_w(0).truncate().child(hostLabel(host)))
            .when(active && !isHovered, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.accent)))
            .when(host !== null && isHovered && !view.pressedHost, (el) => el.child(
              iconButton(t, `sftp-hide-host-${key}`, tendrIcon(isHidden ? "eye" : "eye-off"), isHidden ? "Unhide host" : "Hide host", (context) => {
                const nextHidden = new Set(prefs.hidden);
                if (nextHidden.has(key)) nextHidden.delete(key);
                else nextHidden.add(key);
                saveHostPrefs({ ...prefs, hidden: [...nextHidden] });
                context.notify();
              }, { size: 20 }).on_mouse_up("left", stop),
            ));
        })),
    )
    .when(hiddenCount > 0 || prefs.showHidden, (el) => el.child(
      div().p(5).border_t(1).border_color(t.border).child(menuRow(t, "sftp-toggle-hidden-hosts",
        prefs.showHidden ? "Hide hidden hosts" : `Show hidden (${hiddenCount})`, (context) => {
          saveHostPrefs({ ...prefs, showHidden: !prefs.showHidden });
          context.notify();
        }, { icon: tendrIcon(prefs.showHidden ? "eye-off" : "eye") })),
    ));
}

  // Host A follows the active Space's host (follow-cwd toggle lives in Tendr Settings); Host B opens anchored host dropdown.
  const followTerminal = getTendrPrefs().sftpFollowTerminal;
  const hostBadge = slot === "a"
    ? h_flex().id("sftp-host-a").h(24).px(8).gap(6).flex_none().items_center().text_size(TEXT.small).font_medium()
      .tooltip(followTerminal
        ? "Following focused terminal cwd · Configure in Tendr Settings"
        : "Not following terminal cwd · Configure in Tendr Settings")
      .child(hostIcon(t, p.host))
      .child(hostLabel(p.host))
    : Popup.new(
      "sftp-host-b-popup",
      button(t, "sftp-host-b", hostLabel(p.host), (context) => {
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
      }, { kind: "quiet", small: true, icon: hostIcon(t, p.host), color: t.foreground })
        .font_medium()
        .tooltip("Switch Host B")
        .on_hover((hovered) => { view.overHostButton = hovered; })
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim)),
    ).when(view.hostMenuOpen, (el) => el.content(renderHostDropdown(view, t)));

  const paneHeader = h_flex()
    .id(`sftp-pane-header-${slot}`)
    .h(40).flex_none().px(8).gap(6).items_center()
    .child(hostBadge)
    .child(pathBox)
    .children(actions);

  const box = marqueeBox(view, slot);
  const body = div()
    .id(`sftp-drop-${slot}`)
    .flex_1().min_h(0).relative().overflow_hidden()
    .border_1().border_color(isDropPane ? tint(t.accent, "70") : CLEAR)
    .on_hover((hovered, context) => {
      if (!view.drag || view.drag.from === slot) return;
      if (hovered && view.dropTarget?.slot !== slot) {
        view.dropTarget = { slot, dir: p.root };
        context.notify();
      }
    })
    .on_mouse_down("left", (e, context) => {
      context.stop_propagation();
      view.handle.focus();
      press(view, slot, null, e);
      context.notify();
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
    .child(v_flex().id(scrollId).track_scroll(p.scroll).absolute().inset_0().overflow_y_scroll().px(PAD).pb(view.copy ? 56 : 10)
      .children(renderRows(view, slot, t))
      .when(Boolean(p.error) || !shownEntries.length, (el) =>
        el.child(div().p(8).text_size(TEXT.small).text_color(t.dim)
          .child(p.error || (p.loading ? "Loading…" : "Empty directory")))))
    .child(Scrollbar.vertical(scrollId).absolute().inset_0())
    .children(box ? [div().id("sftp-marquee").absolute().left(box.left).top(box.top).w(box.width).h(box.height)
      .border_1().border_color(tint(t.accent, "b0")).bg(tint(t.accent, "28"))] : []);

  return v_flex()
    .id(`sftp-pane-${slot}`)
    .flex_1().h_full().min_w(0).min_h(0)
    .child(paneHeader)
    .child(body);
}

/** The keys of Finder. An input that has the keyboard keeps them. */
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
    select(view, slot, [p.reveal], p.reveal); // the folder it came out of, so "right" goes back in
  }
  else if (e.key === "up" || e.key === "down") {
    const row = step(view, slot, e.key === "up" ? -1 : 1, shift);
    if (row !== null) p.scroll.scroll_to_item(row);
  } else if (e.key === "enter") { if (only) startRename(view, slot, only.name); }
  else if (e.key === "space") { if (only && !only.dir) openEntry(view, slot, only, cx); }
  else return;
  cx.stop_propagation();
  cx.notify();
}

/** Keeps scrolling for as long as the box is held over the edge of the list, also when the pointer rests. */
function scrollAtEdge(view, cx) {
  if (view.edgeScroll || rowPastEdge(view) === null) return;
  view.edgeScroll = true;
  cx.spawn(async (context) => {
    for (let row; (row = rowPastEdge(view)) !== null;) {
      view.panes[view.press.slot].scroll.scroll_to_item(row);
      context.notify();
      await context.sleep(40);
      if (view.press?.marquee) chooseInBox(view);
      context.notify();
    }
    view.edgeScroll = false;
  });
}

/** What is being dragged, beside the pointer: the first few by name, and how many when there are more than one. */
function renderDragged({ from, names, at }, t, view) {
  const folders = new Set(view.panes[from].entries.filter((e) => e.dir).map((e) => e.name));
  return v_flex().id("sftp-dragged").absolute().left(at.x + 22).top(at.y + 10).gap(3)
    .children(names.slice(0, 5).map((name) => h_flex().gap(5).items_center()
      .child(svg(`mods/files/${folders.has(name) ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
      .child(div().max_w(220).px(7).py(1).rounded_full().truncate().bg(t.accent).text_color(t.background).text_size(TEXT.small).child(name))))
    .when(names.length > 1, (el) => el.child(h_flex().absolute().left(-9).top(-9).h(16).min_w(16).px(4)
      .items_center().justify_center().rounded_full().bg(t.blocked).text_color(t.background).text_size(TEXT.tiny).child(String(names.length))));
}

export function renderSftp(view, cx) {
  syncItemAction(view, cx);
  syncAutoFollow(view, cx);
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const overlayId = /** @type {any} */ (props())?.overlay ?? view.overlayId ?? null;
  if (overlayId) view.overlayId = overlayId;

  const actions = [
    iconButton(t, "sftp-refresh", tendrIcon("refresh"), "Refresh", (context) => {
      loadHosts(view, context);
      refreshPane(view, "a", context);
      refreshPane(view, "b", context);
    }, { size: 24 }),
    ...(overlayId ? [iconButton(t, "sftp-close", CLOSE, "Close", () => {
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
      .child(renderHostPane(view, "a", t))
      .child(div().w(1).h_full().flex_none().bg(t.border))
      .child(renderHostPane(view, "b", t, actions)))
    .when(Boolean(view.copy), (el) => el.child(renderActionBar(view, t)))
    .when(Boolean(view.drag), (el) => el.child(renderDragged(view.drag, t, view)));
}
