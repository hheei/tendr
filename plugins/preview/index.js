// @ts-check
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify, theme } from "herdr";
import { RADIUS, TEXT, segments } from "../lib/ui.js";
import { PreviewError } from "./error.js";
import { mediaPreviewer } from "./media.js";
import { structurePreviewer } from "./structure.js";
import { textPreviewer } from "./text.js";

/**
 * @typedef {{ host: string | null, path: string, name: string }} PreviewFile
 * `host` as in lib/hosts.js; `path` is absolute there.
 *
 * @typedef {{ editable?: boolean, fontSize?: number }} PreviewOptions
 * What the panel allows; without `fontSize`, the one of the user's settings.
 *
 * What a previewer makes of one file.
 * @typedef {{
 *   render: (cx: any) => any,
 *   menu?: (event: any) => void,
 *   dirty?: boolean,
 *   save?: () => Promise<void>,
 * }} PreviewBody
 * `render` fills its box. `menu` opens choices of its own, on a right click on the button that names it. A previewer that edits keeps `dirty` up to date and has `save`; the others
 * leave both out.
 *
 * @typedef {{
 *   id: string,
 *   label?: string,
 *   matches: (file: PreviewFile) => boolean,
 *   hasSource?: (file: PreviewFile) => boolean,
 *   startsAsSource?: boolean,
 *   open: (file: PreviewFile, options: PreviewOptions & { onClose: (free: () => void) => void }) => Promise<PreviewBody>,
 * }} Previewer
 * `open` reads the file, and throws a PreviewError to tell the user why it cannot be shown. What it
 * makes it hands to `onClose` to be freed, which also works when the user closes while it still reads.
 * `hasSource`: the file is text too. The user can then switch between `label` and the text, and gets the
 * text when `open` throws, or first when `startsAsSource`.
 *
 * @typedef {{
 *   file: PreviewFile, options: PreviewOptions, as: Previewer, body: PreviewBody | null, error: string | null, saving: boolean, closed: boolean, free: (() => void)[],
 * }} Preview
 */

/** @type {Previewer[]} */
export const PREVIEWERS = [structurePreviewer, mediaPreviewer, textPreviewer];

/** Starts reading `file`; render the result right away, it says so while it loads.
 * @param {PreviewFile} file @param {PreviewOptions} options @param {any} cx @returns {Preview} */
export function openPreview(file, options, cx) {
  const first = PREVIEWERS.find((p) => p.matches(file));
  /** @type {Preview} */
  const preview = { file, options, as: first, body: null, error: null, saving: false, closed: false, free: [] };
  load(preview, first.hasSource?.(file) && first.startsAsSource ? textPreviewer : first, cx);
  return preview;
}

/** @param {Preview} preview @param {Previewer} as @param {any} cx
 *  @param {{ why?: string | null, asked?: boolean }} [from] `why` it is not shown in its own look; `asked`: the user switched to it */
function load(preview, as, cx, { why, asked } = {}) {
  const { file, options } = preview;
  unload(preview);
  preview.as = as;
  const free = preview.free;
  const current = () => !preview.closed && preview.free === free;
  const onClose = (release) => { if (current()) free.push(release); else release(); };
  cx.spawn(async (context) => {
    try {
      const body = await as.open(file, { ...options, onClose });
      if (current()) preview.body = body;
    } catch (err) {
      if (!current()) return;
      const reason = err instanceof PreviewError ? err.message : null;
      if (as !== textPreviewer && as.hasSource?.(file)) {
        if (asked) notify({ title: `Cannot show this as ${as.label}`, body: reason ?? "The file could not be read", level: "warning" });
        load(preview, textPreviewer, context, { why: reason });
        return context.notify();
      }
      preview.error = why ?? reason ?? "Cannot preview this file (binary, too large, or unreadable)";
    }
    if (current()) context.notify();
  });
}

/** @param {Preview} preview */
function unload(preview) {
  const { free } = preview;
  preview.body = null;
  preview.error = null;
  preview.free = [];
  for (const release of free) release();
}

/** @param {Preview} preview @param {any} cx */
export function renderPreview(preview, cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  return v_flex().flex_1().min_h(0)
    .children(renderBar(preview, t))
    .child(div().flex_1().min_h(0).child(preview.body
      ? preview.body.render(cx)
      : div().p(14).text_size(TEXT.small).text_color(t.dim).child(preview.error || "Loading file…")));
}

function renderBar(preview, t) {
  const { file } = preview;
  const special = PREVIEWERS.find((p) => p.matches(file));
  if (!special?.hasSource?.(file)) return [];
  const active = preview.as === textPreviewer ? "text" : special.id;
  const switchTo = (next, cx) => {
    if (next === active) return;
    if (preview.body?.dirty) return notify({ title: "Unsaved changes", body: "Save the text first.", level: "warning" });
    load(preview, next === "text" ? textPreviewer : special, cx, { asked: true });
    cx.notify();
  };
  return [h_flex().id("preview-bar").h(36).flex_none().px(8).gap(6).items_center().border_b(1).border_color(t.border)
    .child(segments(t, "preview-mode", [["text", "Text"], [special.id, special.label]], active, switchTo, { pill: true })
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); preview.body?.menu?.(e); }))
    .when(Boolean(preview.body?.menu), (el) => el.child(
      div().id("preview-style").role("button").accessibility_label("Display style").tooltip("Display style")
        .size(24).flex_none().flex().items_center().justify_center().rounded(RADIUS.control).cursor_pointer()
        .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); preview.body?.menu?.(e); })
        .child(svg("mods/workspace-chrome/settings.svg").size(13).flex_none()),
    ))];
}

/** @param {Preview | null | undefined} preview */
export function closePreview(preview) {
  if (!preview || preview.closed) return;
  preview.closed = true;
  unload(preview);
}

/** @param {Preview} preview @param {any} cx @param {() => void} [onSaved] */
export function savePreview(preview, cx, onSaved) {
  const { body } = preview;
  if (!body?.save || !body.dirty || preview.saving) return;
  preview.saving = true;
  cx.spawn(async (context) => {
    let ok = false;
    try {
      await body.save();
      ok = true;
    } catch (err) {
      notify({ title: "Save failed", body: String(err), level: "error" });
    }
    preview.saving = false;
    if (ok && onSaved) onSaved();
    else if (!preview.closed) context.notify();
  });
}
