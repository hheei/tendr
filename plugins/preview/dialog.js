// @ts-check
// A preview in a dialog of its own (props.view "preview"), with Save on Cmd/Ctrl+S and "Open in <editor>".
import { div } from "gpui-kit";
import { closeOverlay, openOverlay, props, theme } from "herdr";
import { hostLabel } from "../lib/hosts.js";
import { openFileButton } from "../lib/launcher.js";
import { TEXT, dot, windowBar, windowFrame } from "../lib/ui.js";
import { closePreview, openPreview, renderPreview, savePreview } from "./index.js";

/** @param {import("./index.js").PreviewFile} file */
export function openPreviewDialog(file) {
  return openOverlay({
    mod: "tendr", kind: "dialog", frame: "none", width: 760, height: 560,
    props: { view: "preview", ...file },
  });
}

export function initPreviewDialog(view, cx) {
  const { host = null, path, name } = props();
  view.handle = cx.focus_handle();
  view.handle.focus();
  view.preview = openPreview({ host, path, name }, { editable: true, fontSize: 12 }, cx);
}

export function closePreviewDialog(view) {
  closePreview(view.preview);
}

export function renderPreviewDialog(view, p, cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const { preview } = view;
  const { host, path, name } = preview.file;
  const close = () => closeOverlay(p.overlay);

  return windowFrame(t, "tendr-preview")
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key === "escape") {
        context.stop_propagation();
        close();
      } else if ((e.key === "s" || e.key === "S") && (e.modifiers?.platform || e.modifiers?.control)) {
        context.stop_propagation();
        savePreview(preview, context);
      }
    })
    .child(windowBar(t, [
      ...(preview.body?.dirty ? [dot(t.accent).id("preview-dirty")] : []),
      div().flex_none().font_semibold().child(name),
      div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(t.dim).child(`${hostLabel(host)}:${path}`),
      openFileButton(t, preview.file),
    ], ["preview-close", close]).id("preview-header").border_b(1).border_color(t.border))
    .child(renderPreview(preview, cx));
}
