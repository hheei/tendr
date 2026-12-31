// @ts-check
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, nextCommand, notify, openOverlay, props, theme, window } from "herdr";
import { hostLabel } from "../lib/hosts.js";
import { openFileButton } from "../lib/launcher.js";
import { TEXT, button, dot, tint, windowBar, windowFrame } from "../lib/ui.js";
import { closePreview, openPreview, renderPreview, savePreview } from "./index.js";

/** @param {import("./index.js").PreviewFile} file */
export function openPreviewDialog(file) {
  return openOverlay({
    mod: "tendr",
    kind: "window",
    native: true,
    confirm_close: true,
    key: `tendr-preview:${file.host ?? "local"}:${file.path}`,
    title: file.name || "Preview",
    traffic_light_y: 12,
    width: 760,
    height: 560,
    props: { view: "preview", ...file },
  });
}

export function initPreviewDialog(view, cx) {
  const { host = null, path, name, overlay = null } = props();
  view.overlayId = overlay;
  view.closed = false;
  view.handle = cx.focus_handle();
  view.handle.focus();
  view.confirmClose = false;
  view.preview = openPreview({ host, path, name }, { editable: true, fontSize: 12 }, cx);
  cx.spawn(async (c) => {
    for (;;) {
      const cmd = await nextCommand();
      if (view.closed) return;
      if (cmd === "close") requestClose(view, view.overlayId ?? props()?.overlay, c);
    }
  });
}

export function closePreviewDialog(view) {
  view.closed = true;
  closePreview(view.preview);
}

function requestClose(view, overlay, cx) {
  if (view.preview.saving) {
    notify({ title: "Saving…", body: "Wait for the save to finish before closing.", level: "info" });
    return;
  }
  if (view.preview.body?.dirty) {
    view.confirmClose = true;
    cx?.notify?.();
    return;
  }
  closeOverlay(overlay);
}

export function renderPreviewDialog(view, p, cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const { preview } = view;
  const { host, path, name } = preview.file;
  const dirty = Boolean(preview.body?.dirty);
  if (!dirty && view.confirmClose) view.confirmClose = false;
  const close = (context) => requestClose(view, p.overlay, context);
  const isMacNative = Boolean((p?.native ?? props()?.native) && window()?.platform === "macos");

  return windowFrame(t, "tendr-preview")
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key === "escape") {
        context.stop_propagation();
        if (view.confirmClose) { view.confirmClose = false; context.notify(); }
        else close(context);
      } else if ((e.key === "s" || e.key === "S") && (e.modifiers?.platform || e.modifiers?.control)) {
        context.stop_propagation();
        savePreview(preview, context);
      }
    })
    .child(windowBar(t, [
      ...(isMacNative ? [div().w(60).h(12).flex_none()] : []),
      ...(dirty ? [dot(t.accent).id("preview-dirty")] : []),
      div().flex_none().font_semibold().child(name),
      div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(t.dim).child(`${hostLabel(host)}:${path}`),
      openFileButton(t, preview.file),
    ], isMacNative ? null : ["preview-close", close]).id("preview-header").border_b(1).border_color(t.border))
    .when(Boolean(view.confirmClose && dirty), (el) => el.child(
      h_flex().id("preview-unsaved-bar").h(38).flex_none().px(12).gap(8).items_center()
        .bg(tint(t.blocked, "1c")).border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(t.foreground).child("Unsaved changes"))
        .child(button(t, "preview-save-close", preview.saving ? "Saving…" : "Save & Close", (context) => {
          savePreview(preview, context, () => closeOverlay(p.overlay));
        }, { kind: "primary", small: true, disabled: preview.saving }))
        .child(button(t, "preview-discard", "Discard", () => closeOverlay(p.overlay), { small: true, color: t.ansi1 }))
        .child(button(t, "preview-cancel-close", "Cancel", (context) => { view.confirmClose = false; context.notify(); }, { kind: "quiet", small: true })),
    ))
    .child(renderPreview(preview, cx));
}
