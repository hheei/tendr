// @ts-check
// The SFTP panel's popup menus and what it remembers between openings.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, closeOverlay, shared, setShared } from "herdr";
import { editorMenuRow, hasOvitoRow, ovitoMenuRow } from "../../lib/launcher.js";

export const HOST_PREFS_KEY = "tendr.sftp.host-prefs";
export const SHOW_HIDDEN_KEY = "tendr.sftp.show-hidden";
export const ITEM_ACTION_KEY = "tendr.sftp.item-action";
export const SFTP_TRANSPARENT = /** @type {import("gpui-kit").Color} */ ("#00000000");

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
  const open = {
    overlay: p.overlay, path: p.path, machine: p.host ?? null, isDir: Boolean(p.dir),
    height: 30, iconSize: 14, gap: 9, rounded: 6,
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
      .child(editorMenuRow(t, { ...open, id: "sftp-item-editor" })))
    .when(!multi && Boolean(p.path) && hasOvitoRow(open), (el) => el.child(ovitoMenuRow(t, { ...open, id: "sftp-item-ovito" })))
    .child(div().h(1).my(2).bg(t.border))
    .child(sftpMenuRow(t, "sftp-item-archive", "mods/tendr/icons/trash.svg", multi ? "Archive all" : "Archive", fire("archive"), true));
}
