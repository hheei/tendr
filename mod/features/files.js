// @ts-check
// Herdr's built-in files panel mod, cloned into tendr with right-click "Open in <editor>" support.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props } from "herdr";
import { openEditorMenu } from "./launcher.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const FILES_SCANS = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function filesRepoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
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
      const next = /** @type {any} */ ({});
      next.task = cx.spawn(async (taskCx) => {
        await taskCx.sleep(25); // Let both listeners for a watch batch join before starting Git.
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
      });
      FILES_SCANS.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function filesLocation() {
  const space = spaces().find((s) => s.active);
  const f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null
    ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null)
    : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}

const filesKey = () => JSON.stringify(filesLocation());
const filesUnder = (root, relPath) => `${root.endsWith("/") ? root : root + "/"}${relPath}`;
const FILES_LANG = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
};
const FILES_PER_FOLDER = 500;
const FILES_TOTAL = 5000;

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
  if (entries.length > FILES_PER_FOLDER || used + entries.length > FILES_TOTAL) view.limited = true;
}

function showFilesPreview(view, path, cx) {
  view.code?.release();
  view.code = null;
  view.file = path;
  view.fileError = null;
  if (!path || !cx) return;
  const context = view.context;
  const root = view.root;
  const on = view.on;
  cx.spawn(async (previewCx) => {
    try {
      const text = await readTextFile(filesUnder(root, path), { on });
      if (view.file !== path || !filesCurrent(view, context)) return;
      if (text === null) { view.fileError = "This file is no longer available"; return; }
      if (text.includes("\0")) { view.fileError = "Binary file · no text preview"; return; }
      const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
      const ext = path.includes(".") ? path.split(".").pop() : "txt";
      view.code = EditorState.new({
        language: FILES_LANG[ext] ?? ext,
        readonly: true,
        value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
        syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
      });
    } catch {
      if (view.file === path && filesCurrent(view, context)) {
        view.fileError = "Cannot preview this file (binary, too large, or unreadable)";
      }
    } finally {
      previewCx.notify();
    }
  });
}

function refreshFiles(view, cx) {
  const { cwd, on } = filesLocation();
  const next = filesKey();
  const visiting = next !== view.context?.key;
  if (visiting) {
    if (view.context) {
      view.saved.set(view.context.key, { folders: view.folders, file: view.file });
      view.context.watch?.pending?.cancel();
    }
    const saved = view.saved.get(next);
    view.context = { key: next, cwd, on, dirtyAt: 0 };
    view.root = cwd;
    view.on = on;
    view.entries = new Map();
    view.folders = new Set(saved?.folders);
    view.pending = new Set();
    view.marks = {};
    showFilesPreview(view, null, null);
    view.error = null;
    view.limited = false;
    view.loading = false;
    if (saved?.file) showFilesPreview(view, saved.file, cx);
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
        const scan = await filesRepoStatus(root, on, request, loadCx, () => view.context === context);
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
  if (!active || view.loading) return;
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
  } else {
    view.folders.add(path);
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

function renderFilesRows(view, prefix, depth, out, t) {
  if (out.length >= FILES_TOTAL || depth > 40) return out;
  for (const entry of view.entries.get(prefix) ?? []) {
    if (out.length >= FILES_TOTAL) break;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absPath = filesUnder(view.root, path);
    const open = view.folders.has(path);
    const mark = view.marks[absPath];
    out.push(
      h_flex()
        .id(`file-${path}`)
        .h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => (entry.dir ? toggleFilesFolder(view, path, cx) : showFilesPreview(view, path, cx)))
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
          div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark),
        )),
    );
    if (entry.dir && open) renderFilesRows(view, path, depth + 1, out, t);
  }
  return out;
}

export function initFiles(view, cx) {
  view.saved = new Map();
  view.entries = new Map();
  view.folders = new Set();
  view.pending = new Set();
  view.marks = {};
  refreshFiles(view, cx);
  cx.timer.every(500, (timerCx) => refreshFilesIfDue(view, timerCx));
}

export function closeFiles(view) {
  view.context?.watch?.pending?.cancel();
  view.code?.release();
  view.code = null;
}

export function renderFiles(view, cx) {
  if (filesKey() !== view.context?.key) refreshFiles(view, cx);
  else refreshFilesIfDue(view, cx);
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const font = view.code ? settings() : null;
  const bare = props()?.bare === true;
  return v_flex()
    .id("files")
    .size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
    .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
    .child(
      h_flex()
        .h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, (el) => el.text_size(12.5))
        .when(!bare, (el) => el.border_b(1).border_color(t.border))
        .when(Boolean(view.file), (el) => el.child(
          div()
            .id("files-back").w(20).cursor_pointer().text_color(t.muted)
            .on_click((_e, clickCx) => { showFilesPreview(view, null, null); clickCx.notify(); })
            .child("←"),
        ))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(
          div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim)
            .child(view.file ?? view.root?.split(/[\\/]/).pop() ?? ""),
        ),
    )
    .when(!view.file, (el) => el.child(
      v_flex()
        .id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6)
        .children(renderFilesRows(view, "", 0, [], t))
        .when(Boolean(view.error) || !view.entries.get("")?.length, (emptyEl) => emptyEl.child(
          div().p(8).text_size(12).text_color(t.dim)
            .child(view.error || (view.loading ? "Loading files…" : view.root ? "No files" : "No folder")),
        ))
        .when(Boolean(view.limited), (limEl) => limEl.child(
          div().p(8).text_size(11).text_color(t.dim)
            .child("File list limited to 500 entries per folder and 5,000 total"),
        )),
    ))
    .when(Boolean(view.file), (el) => el.child(
      view.code
        ? Editor.new(view.code).font_family(String(font.font_family)).text_size(Number(font.font_size)).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(view.fileError || "Loading file…"),
    ));
}
