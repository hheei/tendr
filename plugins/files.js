// @ts-check
import { div, svg } from "gpui-kit";
import { Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { exec, watchFolder, settings, window } from "herdr";
import { folderLine, terminalFolder } from "./lib/folder.js";
import { openEditorMenu } from "./lib/launcher.js";
import { isOpened, toggleOpened } from "./lib/opened.js";
import { TEXT, row } from "./lib/ui.js";

const FILES_SCANS = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();
const FILES_ROW_HEIGHT = 28;
const FILES_SAVED_LIMIT = 24;

async function filesRepoStatus(view, root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]);
  const now = Date.now();
  for (const [k, scan] of FILES_SCANS) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) FILES_SCANS.delete(k);
  }
  while (current()) {
    let scan = FILES_SCANS.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      let finish;
      const done = new Promise((resolve) => { finish = resolve; });
      const next = /** @type {any} */ ({ repo, done, finish });
      view.ownedScans?.add(next);
      next.task = cx.spawn(async (taskCx) => {
        try {
          await taskCx.sleep(25);
          if (!allowInactive && window()?.active === false) return;
          next.started = Date.now();
          try {
            next.status = await exec(
              "git",
              ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"],
              { cwd: root, on },
            );
          } catch (error) {
            next.error = error;
          } finally {
            const finished = Date.now();
            const duration = finished - next.started;
            const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
            next.watchAt = finished + delay;
            next.pollAt = finished + Math.max(10000, delay);
            if (next.status?.code !== 0 && FILES_SCANS.get(repo) === next) FILES_SCANS.delete(repo);
          }
        } finally {
          view.ownedScans?.delete(next);
          finish();
        }
      });
      FILES_SCANS.set(repo, next);
      scan = next;
    }
    if (scan.done && !scan.pollAt && !scan.task.is_done()) await scan.done;
    if (!current()) return null;
    if (!scan.pollAt) continue;
    return scan;
  }
  return null;
}

const filesKey = () => JSON.stringify(terminalFolder());
const filesUnder = (root, relPath) => `${root.endsWith("/") ? root : root + "/"}${relPath}`;
const FILES_PER_FOLDER = 500;
const FILES_TOTAL = 5000;

function rememberFolders(view, key, folders) {
  view.saved.delete(key);
  view.saved.set(key, folders);
  while (view.saved.size > FILES_SAVED_LIMIT) {
    const oldest = view.saved.keys().next().value;
    if (oldest === undefined) break;
    view.saved.delete(oldest);
  }
}

function scheduleFilesPoll(view, cx) {
  if (view.closed || !view.shown || view.pollTimerScheduled || !cx?.spawn) return;
  const context = view.context;
  if (!context) return;
  const now = Date.now();
  const due = context.dirtyAt ? Math.min(context.watchAt ?? now + 1000, context.pollAt ?? now + 10000) : (context.pollAt ?? now + 10000);
  const delay = Math.max(500, Math.min(10000, due - now));
  const token = ++view.pollToken;
  view.pollTimerScheduled = true;
  cx.spawn(async (pollCx) => {
    await pollCx.sleep(delay);
    if (view.closed || view.pollToken !== token) return;
    view.pollTimerScheduled = false;
    refreshFilesIfDue(view, pollCx);
    scheduleFilesPoll(view, pollCx);
  });
}

async function listFilesDirectory(path, on) {
  const windowsDirectory = async () => {
    const r = await exec(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '"
          + path.replace(/['‘’‚‛]/g, "$&$&") + "'",
      ],
      { on },
    );
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try {
    r = await exec("sh", ["-c", script, "files", path], { on });
  } catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0");
  const out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  }
  return out;
}

function filesCurrent(view, context) {
  return view.context === context && filesKey() === context.key;
}

function filesWatch(view, root, context, cx) {
  if (context.on || context.watch?.root === root) return;
  context.watch?.pending?.cancel();
  const watch = { root, pending: null };
  context.watch = watch;
  cx.spawn(async (watchCx) => {
    try {
      while (view.context === context && context.watch === watch) {
        watch.pending = watchFolder(root);
        const paths = await watch.pending;
        if (paths.length && context.watch === watch && filesCurrent(view, context)) {
          context.dirtyAt = Date.now() + 1;
          refreshFilesIfDue(view, watchCx);
        }
      }
    } catch {
      if (context.watch === watch) context.watch = null;
    }
  });
}

async function loadFilesFolder(view, path, context) {
  const { on, cwd: root } = context;
  const entries = await listFilesDirectory(path ? filesUnder(root, path) : root, on);
  if (!filesCurrent(view, context) || (path && !view.folders.has(path))) return;
  const used = [...view.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
  view.entries.set(
    path,
    entries
      .slice(0, Math.max(0, Math.min(FILES_PER_FOLDER, FILES_TOTAL - used)))
      .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)),
  );
  view.treeVersion = (view.treeVersion ?? 0) + 1;
  if (entries.length > FILES_PER_FOLDER || used + entries.length > FILES_TOTAL) view.limited = true;
}

function refreshFiles(view, cx) {
  const { cwd, on } = terminalFolder();
  const next = filesKey();
  const visiting = next !== view.context?.key;
  if (visiting) {
    if (view.context) {
      rememberFolders(view, view.context.key, view.folders);
      view.context.watch?.pending?.cancel();
    }
    const saved = view.saved.get(next);
    view.context = { key: next, cwd, on, dirtyAt: 0 };
    view.root = cwd;
    view.on = on;
    view.entries = new Map();
    view.folders = new Set(saved);
    view.treeVersion = (view.treeVersion ?? 0) + 1;
    view.pending = new Set();
    view.marks = {};
    view.error = null;
    view.limited = false;
    view.loading = false;
  }
  const context = view.context;
  const now = Date.now();
  if (!cwd) {
    context.catchUp = false;
    context.dirtyAt = 0;
    context.pollAt = now + 10000;
    return;
  }
  if (view.loading) return;
  if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
  const request = {
    after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
    visiting,
    urgent: visiting || context.catchUp,
    allowInactive: visiting,
  };
  context.catchUp = false;
  context.pollAt = context.watchAt = now + 10000;
  view.loading = true;
  view.limited = false;
  cx.spawn(async (loadCx) => {
    try {
      filesWatch(view, cwd, context, loadCx);
      const dirtyAtListing = context.dirtyAt;
      for (const path of ["", ...view.folders]) {
        if (!filesCurrent(view, context)) return;
        await loadFilesFolder(view, path, context);
      }
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
      if (!filesCurrent(view, context)) return;
      const marks = {};
      let covered = dirtyAtListing;
      if (top?.code === 0) {
        const root = top.stdout.trim();
        const scan = await filesRepoStatus(view, root, on, request, loadCx, () => view.context === context);
        if (!scan || !filesCurrent(view, context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        covered = Math.min(dirtyAtListing, started);
        if (request.urgent && request.after > started) context.catchUp = true;
        if (status?.code === 0) {
          for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, FILES_TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[filesUnder(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        }
      } else {
        context.watchAt = Date.now();
      }
      if (!filesCurrent(view, context)) return;
      if (context.dirtyAt <= covered) context.dirtyAt = 0;
      view.marks = marks;
      view.error = null;
    } catch (e) {
      if (filesCurrent(view, context)) view.error = String(e);
    } finally {
      if (view.context === context) view.loading = false;
      scheduleFilesPoll(view, loadCx);
      loadCx.notify();
    }
  });
}

function refreshFilesIfDue(view, cx) {
  const active = window()?.active !== false;
  const context = view.context;
  const refocused = active && view.windowActive === false;
  view.windowActive = active;
  if (!context) return;
  if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
  if (!active || !view.shown || view.loading) return;
  const now = Date.now();
  if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) {
    refreshFiles(view, cx);
  }
}

function toggleFilesFolder(view, path, cx) {
  if (view.folders.has(path)) {
    for (const folder of [...view.folders]) {
      if (folder === path || folder.startsWith(path + "/")) {
        view.folders.delete(folder);
        view.entries.delete(folder);
      }
    }
    view.treeVersion = (view.treeVersion ?? 0) + 1;
  } else {
    view.folders.add(path);
    view.treeVersion = (view.treeVersion ?? 0) + 1;
    if (!view.entries.has(path) && !view.pending.has(path)) {
      const context = view.context;
      view.pending.add(path);
      cx.spawn(async (loadCx) => {
        try {
          await loadFilesFolder(view, path, context);
        } catch (e) {
          if (filesCurrent(view, context)) view.error = String(e);
        } finally {
          if (view.context === context) view.pending.delete(path);
          loadCx.notify();
        }
      });
    }
  }
  cx.notify();
}

function collectFilesRows(view, prefix, depth, out) {
  if (out.length >= FILES_TOTAL || depth > 40) return out;
  for (const entry of view.entries.get(prefix) ?? []) {
    if (out.length >= FILES_TOTAL) break;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absPath = filesUnder(view.root, path);
    const open = view.folders.has(path);
    out.push({ entry, path, absPath, depth, open });
    if (entry.dir && open) collectFilesRows(view, path, depth + 1, out);
  }
  return out;
}

function renderFileRow(view, item, t) {
  const { entry, path, absPath, depth, open } = item;
  const mark = view.marks[absPath];
  const openedItem = /** @type {const} */ ({ kind: "file", host: view.on ?? null, path: absPath });
  return row(t, `file-${path}`, !entry.dir && isOpened(openedItem))
    .w_full().pl(8 + depth * 14)
    .drag_paths([absPath], { on: view.on ?? null })
    .on_click((_e, cx) => (entry.dir ? toggleFilesFolder(view, path, cx) : toggleOpened(openedItem)))
    .on_mouse_down("right", (e, cx) => {
      cx.stop_propagation();
      openEditorMenu({ path: absPath, machine: view.on ?? null, isDir: entry.dir }, e);
    })
    .child(entry.dir
      ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim)
      : div().w(12).flex_none())
    .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
    .child(div().flex_1().min_w(0).truncate().child(entry.name))
    .when(Boolean(mark), (el) => el.child(
      div().text_size(TEXT.tiny).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.ansi3).child(mark),
    ));
}

function filesCacheKey(view) {
  let key = `${view.treeVersion ?? 0}:${view.root ?? ""}:${view.folders.size}:${view.entries.size}`;
  for (const [dir, list] of view.entries) key += `|${dir}:${list.length}`;
  return key;
}

function flatFilesRows(view) {
  const key = filesCacheKey(view);
  if (view._flatCache?.key === key && view._flatCache.entries === view.entries && view._flatCache.folders === view.folders) {
    return view._flatCache.rows;
  }
  const rows = collectFilesRows(view, "", 0, []);
  view._flatCache = { key, entries: view.entries, folders: view.folders, rows };
  return rows;
}

export function initFiles(_cx) {
  return {
    shown: false,
    closed: false,
    pollToken: 0,
    pollTimerScheduled: false,
    treeVersion: 0,
    ownedScans: new Set(),
    saved: new Map(),
    entries: new Map(),
    folders: new Set(),
    pending: new Set(),
    marks: {},
  };
}

export function closeFiles(view) {
  view.closed = true;
  view.pollToken += 1;
  view.context?.watch?.pending?.cancel();
  for (const scan of view.ownedScans ?? []) {
    if (FILES_SCANS.get(scan.repo) === scan) FILES_SCANS.delete(scan.repo);
    scan.finish?.();
  }
  view.ownedScans?.clear();
}

export function renderFiles(view, t, cx) {
  if (filesKey() !== view.context?.key) refreshFiles(view, cx);
  else refreshFilesIfDue(view, cx);
  scheduleFilesPoll(view, cx);
  const rows = flatFilesRows(view);
  const empty = view.error || (view.loading ? "Loading files…" : view.root ? "No files" : "No folder");
  return v_flex()
    .id("files")
    .flex_1().min_h(0).w_full()
    .child(folderLine(t))
    .child(rows.length
      ? div().id("files-tree").flex_1().min_h(0).relative()
        .child(v_virtual_list("files-list", rows.length, FILES_ROW_HEIGHT, (i) => rows[i].path,
          (range) => rows.slice(range.start, range.end).map((item) => renderFileRow(view, item, t))).size_full())
        .child(Scrollbar.vertical("files-list").viewport_from_layout().absolute().inset_0())
      : div().id("files-tree").flex_1().min_h(0).px(8).py(4).text_size(TEXT.small).text_color(t.dim).child(empty))
    .when(Boolean(view.limited), (limEl) => limEl.child(
      div().flex_none().p(8).text_size(TEXT.tiny).text_color(t.dim)
        .child("File list limited to 500 entries per folder and 5,000 total"),
    ));
}
