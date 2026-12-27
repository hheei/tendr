// @ts-check
// A preview in a dialog of its own (props.view "preview"), with Save on Cmd/Ctrl+S and "Open in <editor>".
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, theme } from "herdr";
import { hostLabel } from "../lib/hosts.js";
import { ICON, chosenEditor, editorMenuLabel, hasOvitoRow, openEditorMenu, openExternalTarget } from "../lib/launcher.js";
import { openInOvito } from "../lib/ovito.js";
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
  const editor = chosenEditor();
  const ovito = hasOvitoRow({ path });
  const close = () => closeOverlay(p.overlay);
  const editorButton = div()
    .id("preview-open-editor")
    .size(24).flex_none().flex().items_center().justify_center()
    .rounded(5).text_color(t.muted).cursor_pointer()
    .tooltip(ovito ? `Open in OVITO (right-click: ${editorMenuLabel(editor)})` : editorMenuLabel(editor))
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, context) => context.stop_propagation())
    .when(ovito, (el) => el.on_mouse_down("right", (e, context) => {
      context.stop_propagation();
      openEditorMenu({ path, machine: host, isDir: false }, e);
    }))
    .on_click((_e, context) => {
      context.stop_propagation();
      context.spawn(async () => {
        if (ovito) await openInOvito(preview.file);
        else await openExternalTarget(editor, { path, machine: host, isDir: false });
      });
    })
    .child(svg(ICON[ovito ? "ovito" : editor]).size(14));

  return v_flex()
    .id("tendr-preview")
    .size_full().min_h(0).rounded(11).overflow_hidden()
    .border_1().border_color(t.border).shadow_lg()
    .bg(t.popover).text_color(t.foreground)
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
    .child(h_flex()
      .id("preview-header")
      .h(40).flex_none().px(14).gap(8).items_center()
      .rounded_t(10).bg(t.popover).border_b(1).border_color(t.border)
      .when(Boolean(preview.body?.dirty), (el) => el.child(div().id("preview-dirty").size(7).rounded(4).flex_none().bg(t.accent)))
      .child(div().font_semibold().text_size(13).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
        .child(`${hostLabel(host)}:${path}`))
      .child(editorButton)
      .child(div()
        .id("preview-close")
        .size(24).flex_none().flex().items_center().justify_center()
        .rounded(5).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(close)
        .child("×")))
    .child(renderPreview(preview, cx));
}
