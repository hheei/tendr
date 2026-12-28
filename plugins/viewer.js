// @ts-check
// The panel on the right (props.view "viewer"): the file or the diff chosen in the sidebar.
// It is there only while the active space has something open; tabs.js shows and hides it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { Diff } from "./changes.js";
import { baseName, joinPath, parentPath } from "./lib/hosts.js";
import { openFileButton } from "./lib/launcher.js";
import { open, opened } from "./lib/opened.js";
import { TEXT, iconButton } from "./lib/ui.js";
import { closePreview, openPreview, renderPreview } from "./preview/index.js";

export function initViewer(view) {
  view.diff = new Diff();
}

export function closeViewer(view) {
  closePreview(view.preview);
  view.preview = null;
}

export function renderViewer(view, cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const item = opened();
  const { diff } = view;
  const key = JSON.stringify(item);
  if (key !== view.shows) {
    view.shows = key;
    closeViewer(view);
    if (item?.kind === "file") view.preview = openPreview({ host: item.host, path: item.path, name: baseName(item.path) }, {}, cx);
    diff.show(item?.kind === "diff" ? item.path : null, cx);
  }
  if (!item) return div();

  const file = diff.shown ? diff.file() : null;
  const target = view.preview?.file
    ?? (file && file.status !== "D" ? { host: item.host, path: joinPath(diff.root, item.path), name: baseName(item.path) } : null);
  return v_flex().id("viewer").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT.body)
    .child(h_flex().h(30).flex_none().pl(14).pr(6).gap(8).items_center()
      .child(div().max_w(260).flex_none().truncate().font_medium().child(baseName(item.path)))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(t.dim)
        .child(item.path.includes("/") ? parentPath(item.path).slice(item.kind === "diff" ? 1 : 0) : ""))
      .children(diff.shown ? diff.counts(t, file) : [])
      .children(target ? [openFileButton(t, target)] : [])
      .child(iconButton(t, "viewer-close", "mods/pane/close.svg", "Close", () => open(null), { size: 24 })))
    .child(view.preview ? renderPreview(view.preview, cx) : diff.renderDiff(t, cx));
}
