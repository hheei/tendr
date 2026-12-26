// @ts-check
// Overlay popups, preview dialog, and persisted preference helpers for the SFTP panel.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Popup } from "gpui-base";
import {
  theme, settings, closeOverlay, shared, setShared, props, notify,
} from "herdr";
import {
  baseName, readRemoteText, writeRemoteText,
} from "./sftp-ops.js";
import {
  ICON, LAST_ACTION_KEY, editorLabel, editorMenuRows, lastAction, openExternalTarget,
} from "./launcher.js";

export const HOST_PREFS_KEY = "tendr.sftp.host-prefs";
export const SHOW_HIDDEN_KEY = "tendr.sftp.show-hidden";
export const ITEM_ACTION_KEY = "tendr.sftp.item-action";
export const SFTP_TRANSPARENT = /** @type {import("gpui-kit").Color} */ ("#00000000");

const PREVIEW_MAX_CHARS = 400000;
const PREVIEW_LANG = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
};

export function hostLabel(host) {
  return host ?? "local";
}

export function getHostPrefs() {
  const raw = /** @type {{ order?: string[], hidden?: string[], showHidden?: boolean } | undefined} */ (shared(HOST_PREFS_KEY));
  return {
    order: Array.isArray(raw?.order) ? raw.order : [],
    hidden: Array.isArray(raw?.hidden) ? raw.hidden : [],
    showHidden: Boolean(raw?.showHidden),
  };
}

export function saveHostPrefs(next) {
  setShared(HOST_PREFS_KEY, {
    order: next.order,
    hidden: next.hidden,
    showHidden: Boolean(next.showHidden),
  });
}

export function showHiddenFor(slot) {
  const raw = /** @type {Record<string, boolean> | undefined} */ (shared(SHOW_HIDDEN_KEY));
  return raw?.[slot] !== false;
}

export function toggleShowHidden(slot) {
  const raw = /** @type {Record<string, boolean> | undefined} */ (shared(SHOW_HIDDEN_KEY));
  const next = { a: raw?.a !== false, b: raw?.b !== false };
  next[slot] = !next[slot];
  setShared(SHOW_HIDDEN_KEY, next);
}

function sftpMenuRow(t, id, iconPath, label, onClick, danger = false) {
  return h_flex()
    .id(id)
    .h(30).px(10).gap(9).items_center().rounded(6).cursor_pointer()
    .text_size(12.5).text_color(danger ? t.ansi1 : t.foreground)
    .hover((s) => s.bg(t.hover))
    .on_click(onClick)
    .child(svg(iconPath).size(14).flex_none().text_color(danger ? t.ansi1 : t.muted))
    .child(div().flex_1().child(label));
}

export function renderSftpDirMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const showHidden = showHiddenFor(p.slot);
  return v_flex()
    .id("tendr-sftp-dir-menu")
    .w_full().p(5).gap(2).bg(t.popover)
    .child(sftpMenuRow(
      t,
      "sftp-toggle-dotfiles",
      `mods/tendr/icons/${showHidden ? "eye-off" : "eye"}.svg`,
      showHidden ? "Hide dotfiles" : "Show dotfiles",
      () => {
        closeOverlay(p.overlay);
        toggleShowHidden(p.slot);
      },
    ));
}

export function renderSftpItemMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const names = Array.isArray(p.names) && p.names.length ? p.names : [p.name];
  const multi = names.length > 1;
  const fire = (action) => () => {
    closeOverlay(p.overlay);
    setShared(ITEM_ACTION_KEY, { slot: p.slot, name: p.name, names, dir: Boolean(p.dir), action, seq: Date.now() });
  };
  return v_flex()
    .id("tendr-sftp-item-menu")
    .w_full().p(5).gap(2).bg(t.popover)
    .when(!multi, (el) => el
      .child(sftpMenuRow(t, "sftp-item-open", p.dir ? "mods/files/folder.svg" : "mods/tendr/icons/eye.svg", "Open", fire("open")))
      .child(sftpMenuRow(t, "sftp-item-rename", "mods/tendr/icons/pencil.svg", "Rename", fire("rename"))))
    .child(sftpMenuRow(t, "sftp-item-download", "mods/tendr/icons/download.svg", multi ? "Download all" : "Download", fire("download")))
    .when(!multi && Boolean(p.path), (el) => el
      .child(div().h(1).my(2).bg(t.border))
      .children(editorMenuRows(t, {
        idPrefix: "sftp-item-editor",
        height: 30,
        iconSize: 14,
        gap: 9,
        rounded: 6,
        onSelect: (action) => {
          void openExternalTarget(action, {
            path: p.path,
            machine: p.host ?? null,
            isDir: Boolean(p.dir),
          });
          closeOverlay(p.overlay);
        },
      })))
    .child(div().h(1).my(2).bg(t.border))
    .child(sftpMenuRow(t, "sftp-item-archive", "mods/tendr/icons/trash.svg", multi ? "Archive all" : "Archive", fire("archive"), true));
}

function savePreview(view, cx) {
  if (!view.previewCode || view.previewTruncated || view.previewSaving || !view.previewDirty) return;
  const nextText = view.previewCode.value();
  view.previewSaving = true;
  cx.notify();
  cx.spawn(async (context) => {
    try {
      await writeRemoteText(view.previewHost, view.previewPath, nextText, view.previewSavedText);
      view.previewSavedText = nextText;
      view.previewDirty = view.previewCode ? view.previewCode.value() !== nextText : false;
    } catch (err) {
      notify({ title: "Save failed", body: String(err), level: "error" });
    } finally {
      view.previewSaving = false;
      context.notify();
    }
  });
}

export function initSftpPreview(view, cx) {
  const p = props() || {};
  view.handle = cx.focus_handle();
  view.handle.focus();
  view.previewCode = null;
  view.previewError = null;
  view.previewLoading = true;
  view.previewDirty = false;
  view.previewSaving = false;
  view.previewEditorMenuOpen = false;
  view.previewTruncated = false;
  view.previewSavedText = null;
  const host = p.host ?? null;
  const filePath = p.path ?? "";
  const name = p.name || baseName(filePath);
  view.previewHost = host;
  view.previewPath = filePath;
  cx.spawn(async (context) => {
    try {
      const text = await readRemoteText(host, filePath);
      if (text === null) { view.previewError = "File unavailable"; return; }
      if (text.includes("\0")) { view.previewError = "Binary file · no text preview"; return; }
      const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
      const ext = name.includes(".") ? name.split(".").pop() : "txt";
      const truncated = text.length > PREVIEW_MAX_CHARS;
      view.previewTruncated = truncated;
      view.previewSavedText = text;
      view.previewCode = EditorState.new({
        language: PREVIEW_LANG[ext] ?? ext,
        readonly: truncated,
        value: truncated ? text.slice(0, PREVIEW_MAX_CHARS) + "\n… (truncated)" : text,
        font_family: String(settings().font_family ?? "JetBrains Mono"),
        font_size: 12,
        syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
      });
      if (!truncated) {
        view.previewCode.on("change", (_e, c) => {
          const dirty = view.previewCode.value() !== view.previewSavedText;
          if (dirty !== view.previewDirty) {
            view.previewDirty = dirty;
            c.notify();
          }
        });
      }
    } catch {
      view.previewError = "Cannot preview file";
    } finally {
      view.previewLoading = false;
      context.notify();
    }
  });
}

function previewEditor() {
  return lastAction();
}

export function renderSftpPreview(view, p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const host = p.host ?? view.previewHost ?? null;
  const filePath = p.path || view.previewPath || "";
  const editor = previewEditor();
  const editorName = editorLabel(editor);
  const close = () => {
    view.previewCode?.release();
    view.previewCode = null;
    closeOverlay(p.overlay);
  };
  const editorMenu = v_flex()
    .id("tendr-sftp-editor-menu")
    .w(184).mt(4).p(5).gap(2)
    .rounded(9).border_1().border_color(t.border).bg(t.popover).shadow_lg()
    .on_mouse_down("left", (_e, context) => context.stop_propagation())
    .on_mouse_down_out((_e, context) => {
      view.previewEditorMenuOpen = false;
      view.handle.focus();
      context.notify();
    })
    .children(editorMenuRows(t, {
      idPrefix: "sftp-editor",
      height: 30,
      iconSize: 14,
      gap: 9,
      rounded: 6,
      onSelect: (id, _e, context) => {
        setShared(LAST_ACTION_KEY, id);
        view.previewEditorMenuOpen = false;
        view.handle.focus();
        context.notify();
      },
    }));
  const editorButton = Popup.new(
    "sftp-preview-editor-popup",
    div()
      .id("sftp-preview-open-editor")
      .size(24).flex_none().flex().items_center().justify_center()
      .rounded(5).text_color(t.muted).cursor_pointer()
      .tooltip(`Open in ${editorName} · Right-click to switch`)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, context) => context.stop_propagation())
      .on_mouse_down("right", (_e, context) => {
        context.stop_propagation();
        view.previewEditorMenuOpen = !view.previewEditorMenuOpen;
        context.notify();
      })
      .on_click((_e, context) => {
        context.stop_propagation();
        context.spawn(async () => {
          await openExternalTarget(editor, { path: filePath, machine: host, isDir: false });
        });
      })
      .child(svg(ICON[editor] || ICON.vscode).size(14)),
  ).when(Boolean(view.previewEditorMenuOpen), (el) => el.content(editorMenu));

  return v_flex()
    .id("tendr-sftp-preview")
    .size_full().min_h(0).rounded(11).overflow_hidden()
    .border_1().border_color(t.border).shadow_lg()
    .bg(t.popover).text_color(t.foreground)
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key === "escape") {
        context.stop_propagation();
        if (view.previewEditorMenuOpen) {
          view.previewEditorMenuOpen = false;
          context.notify();
          return;
        }
        close();
      } else if ((e.key === "s" || e.key === "S") && (e.modifiers?.platform || e.modifiers?.control)) {
        context.stop_propagation();
        savePreview(view, context);
      }
    })
    .child(h_flex()
      .id("sftp-preview-header")
      .h(40).flex_none().px(14).gap(8).items_center()
      .rounded_t(10).bg(t.popover).border_b(1).border_color(t.border)
      .when(Boolean(view.previewDirty), (el) => el.child(div().id("sftp-preview-dirty").size(7).rounded(4).flex_none().bg(t.accent)))
      .child(div().font_semibold().text_size(13).child(p.name || baseName(filePath)))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
        .child(`${hostLabel(host)}:${filePath}`))
      .child(editorButton)
      .child(div()
        .id("sftp-preview-close")
        .size(24).flex_none().flex().items_center().justify_center()
        .rounded(5).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(close)
        .child("×")))
    .child(div().flex_1().min_h(0).child(
      view.previewCode
        ? Editor.new(view.previewCode).size_full()
        : div().p(16).text_size(12.5).text_color(t.dim)
          .child(view.previewError || (view.previewLoading ? "Loading file…" : ""))
    ));
}
