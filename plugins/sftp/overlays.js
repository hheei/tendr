// @ts-check
import { theme, closeOverlay, shared, setShared } from "herdr";
import { editorMenuRow, hasOvitoRow, ovitoMenuRow } from "../lib/launcher.js";
import { menu, menuLine, menuRow } from "../lib/ui.js";

export const HOST_PREFS_KEY = "tendr.sftp.host-prefs";
export const SHOW_HIDDEN_KEY = "tendr.sftp.show-hidden";
export const ITEM_ACTION_KEY = "tendr.sftp.item-action";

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
  return raw?.[slot] === true;
}

export function toggleShowHidden(slot) {
  const raw = /** @type {Record<string, boolean> | undefined} */ (shared(SHOW_HIDDEN_KEY));
  setShared(SHOW_HIDDEN_KEY, { ...raw, [slot]: !raw?.[slot] });
}

export function renderSftpDirMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const showHidden = showHiddenFor(p.slot);
  return menu(t, "tendr-sftp-dir-menu", [menuRow(t, "sftp-toggle-dotfiles", showHidden ? "Hide dotfiles" : "Show dotfiles", () => {
    closeOverlay(p.overlay);
    toggleShowHidden(p.slot);
  }, { icon: `mods/tendr/icons/${showHidden ? "eye-off" : "eye"}.svg` })]);
}

export function renderSftpItemMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const names = Array.isArray(p.names) && p.names.length ? p.names : [p.name];
  const multi = names.length > 1;
  const item = (action, icon, label, color) => menuRow(t, `sftp-item-${action}`, label, () => {
    closeOverlay(p.overlay);
    setShared(ITEM_ACTION_KEY, {
      slot: p.slot,
      ...("host" in p ? { host: p.host } : {}),
      ...("root" in p ? { root: p.root } : {}),
      name: p.name,
      names,
      dir: Boolean(p.dir),
      action,
      seq: Date.now(),
    });
  }, { icon, color });
  const open = { overlay: p.overlay, path: p.path, machine: p.host ?? null, isDir: Boolean(p.dir) };
  return menu(t, "tendr-sftp-item-menu", [
    ...(multi ? [] : [
      item("open", p.dir ? "mods/files/folder.svg" : "mods/tendr/icons/eye.svg", "Open"),
      item("rename", "mods/tendr/icons/pencil.svg", "Rename"),
    ]),
    item("copy", "mods/tendr/icons/copy.svg", "Copy across"),
    item("download", "mods/tendr/icons/download.svg", multi ? "Download all" : "Download"),
    ...(multi || !p.path ? [] : [
      menuLine(t),
      ...(hasOvitoRow(open) ? [ovitoMenuRow(t, { ...open, id: "sftp-item-ovito" })] : []),
      editorMenuRow(t, { ...open, id: "sftp-item-editor" }),
    ]),
    menuLine(t),
    item("archive", "mods/tendr/icons/trash.svg", multi ? "Archive all" : "Archive", t.ansi1),
  ]);
}
