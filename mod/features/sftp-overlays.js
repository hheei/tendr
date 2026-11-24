// @ts-check
// Overlay popups, preview dialog, and persisted preference helpers for the SFTP panel.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, Editor, EditorState } from "gpui-base";
import {
  theme, settings, openOverlay, closeOverlay, shared, setShared, props, notify,
} from "herdr";
import {
  baseName, hostKey, openExternalEditor, orderHosts, readRemoteText, reorderHostKeys, writeRemoteText,
} from "./sftp-ops.js";

export const HOST_PICK_KEY = "tendr.sftp.host-pick";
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

export function openHostContextMenu() {
  openOverlay({
    mod: "tendr", kind: "popup", at: "pointer",
    width: 196, height: 42,
    props: { view: "sftp-host-context-menu" },
  });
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
    .child(div().h(1).my(2).bg(t.border))
    .child(sftpMenuRow(t, "sftp-item-archive", "mods/tendr/icons/trash.svg", multi ? "Archive all" : "Archive", fire("archive"), true));
}

export function initSftpHostMenu(view) {
  view.pressedHost = null;
  view.hoveredHost = null;
  view.dragOverHost = null;
}

export function renderSftpHostContextMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const prefs = getHostPrefs();
  return v_flex()
    .id("tendr-sftp-host-context-menu")
    .w_full().p(5).gap(2).bg(t.popover)
    .child(sftpMenuRow(
      t,
      "sftp-toggle-hidden-hosts",
      `mods/tendr/icons/${prefs.showHidden ? "eye-off" : "eye"}.svg`,
      prefs.showHidden ? "Hide hidden" : "Show hidden",
      () => {
        closeOverlay(p.overlay);
        saveHostPrefs({ ...prefs, showHidden: !prefs.showHidden });
      },
    ));
}

export function renderSftpHostMenu(view, p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const rawHosts = Array.isArray(p.hosts) && p.hosts.length ? p.hosts : [null];
  const prefs = getHostPrefs();
  const hiddenSet = new Set(prefs.hidden);
  const hosts = orderHosts(rawHosts, prefs.order, prefs.hidden, prefs.showHidden);
  const allKeys = orderHosts(rawHosts, prefs.order, [], true).map(hostKey);
  // Popup overlays use fit_content(true), so the root needs an explicit height
  // for the absolute-positioned scroll container + Scrollbar to size properly.
  const height = Math.min(320, Math.max(1, hosts.length) * 32 + 12);
  return div()
    .id("tendr-sftp-host-menu")
    .w_full().h(height).relative().bg(t.popover)
    .on_mouse_up("left", (_e, context) => {
      if (view.pressedHost) {
        view.pressedHost = null;
        view.dragOverHost = null;
        context.notify();
      }
    })
    .child(v_flex()
      .id("sftp-host-scroll")
      .absolute().inset_0().overflow_y_scroll().p(5).gap(2)
      .children(hosts.map((host, i) => {
        const key = hostKey(host);
        const active = (p.current ?? null) === (host ?? null);
        const isHidden = hiddenSet.has(key);
        const isHovered = view.hoveredHost === key;
        const isDragging = view.pressedHost === key && view.dragOverHost && view.dragOverHost !== key;
        const isDropTarget = view.pressedHost && view.pressedHost !== key && view.dragOverHost === key;
        return h_flex()
          .id(`sftp-pick-host-${i}`)
          .h(30).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
          .border_1().border_color(isDropTarget ? t.accent : SFTP_TRANSPARENT)
          .bg(active ? t.selected : t.popover)
          .text_size(12).text_color(t.foreground)
          .when(isHidden || isDragging, (el) => el.opacity(0.55))
          .hover((s) => s.bg(t.hover))
          .on_hover((hovered, context) => {
            if (hovered) view.hoveredHost = key;
            else if (view.hoveredHost === key) view.hoveredHost = null;
            if (view.pressedHost) {
              view.dragOverHost = hovered ? key : (view.dragOverHost === key ? null : view.dragOverHost);
            }
            context.notify();
          })
          .on_mouse_down("right", (_e, context) => {
            context.stop_propagation();
            openHostContextMenu();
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
            closeOverlay(p.overlay);
            setShared(HOST_PICK_KEY, { slot: p.slot, host: host ?? null, seq: Date.now() });
          })
          .child(svg(`mods/workspace-chrome/${host ? "server" : "monitor"}.svg`).size(13).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().child(hostLabel(host)))
          .when(host !== null && isHovered && !view.pressedHost, (el) => el
            .child(div()
              .id(`sftp-hide-host-${key}`)
              .size(20).flex_none().flex().items_center().justify_center()
              .rounded(4).text_color(t.muted).cursor_pointer()
              .tooltip(isHidden ? "Unhide host" : "Hide host")
              .hover((s) => s.bg(t.raised).text_color(t.foreground))
              .on_mouse_down("left", (_e, context) => context.stop_propagation())
              .on_mouse_up("left", (_e, context) => context.stop_propagation())
              .on_click((_e, context) => {
                context.stop_propagation();
                const nextHidden = new Set(prefs.hidden);
                if (nextHidden.has(key)) nextHidden.delete(key);
                else nextHidden.add(key);
                saveHostPrefs({ ...prefs, hidden: [...nextHidden] });
                context.notify();
              })
              .child(svg(`mods/tendr/icons/${isHidden ? "eye" : "eye-off"}.svg`).size(12))));
      })))
    .child(Scrollbar.vertical("sftp-host-scroll").absolute().inset_0());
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

export function renderSftpPreview(view, p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const host = p.host ?? view.previewHost ?? null;
  const filePath = p.path || view.previewPath || "";
  const close = () => {
    view.previewCode?.release();
    view.previewCode = null;
    closeOverlay(p.overlay);
  };
  const openIn = (editor, label) => div()
    .id(`sftp-preview-open-${editor}`)
    .size(24).flex_none().flex().items_center().justify_center()
    .rounded(5).text_color(t.muted).cursor_pointer()
    .tooltip(`Open in ${label}`)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, context) => {
      context.stop_propagation();
      context.spawn(async () => {
        try {
          await openExternalEditor(editor, host, filePath);
        } catch (err) {
          notify({ title: `Cannot open in ${label}`, body: String(err), level: "error" });
        }
      });
    })
    .child(svg(`mods/tendr/icons/${editor}.svg`).size(14));

  return v_flex()
    .id("tendr-sftp-preview")
    .size_full().min_h(0).bg(t.background).text_color(t.foreground)
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key === "escape") {
        context.stop_propagation();
        close();
      } else if ((e.key === "s" || e.key === "S") && (e.modifiers?.platform || e.modifiers?.control)) {
        context.stop_propagation();
        savePreview(view, context);
      }
    })
    .child(h_flex()
      .h(42).flex_none().px(14).gap(8).items_center()
      .bg(t.chrome).border_b(1).border_color(t.border)
      .child(svg("mods/files/file.svg").size(14).flex_none().text_color(t.muted))
      .child(div().font_semibold().text_size(13).child(p.name || baseName(filePath)))
      .when(Boolean(view.previewDirty), (el) => el.child(div().size(6).rounded(3).flex_none().bg(t.accent)))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
        .child(`${hostLabel(host)}:${filePath}`))
      .when(Boolean(!view.previewTruncated && (view.previewDirty || view.previewSaving)), (el) => el
        .child(div()
          .id("sftp-preview-save")
          .h(22).px(8).flex_none().flex().items_center().justify_center()
          .rounded(5).bg(t.accent).text_size(11.5).font_medium().text_color(t.background).cursor_pointer()
          .tooltip("Save (Cmd+S)")
          .on_click((_e, context) => {
            context.stop_propagation();
            savePreview(view, context);
          })
          .child(view.previewSaving ? "Saving…" : "Save")))
      .child(openIn("zed", "Zed"))
      .child(openIn("vscode", "VS Code"))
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
