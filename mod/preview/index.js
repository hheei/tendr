// @ts-check
// Showing a file, for every panel that has files. A panel calls openPreview / renderPreview /
// closePreview and never looks at file types; what a type needs is in its previewer.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify, theme } from "herdr";
import { ICON } from "../lib/launcher.js";
import { openInOvito, ovitoReads } from "../lib/ovito.js";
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
 *   render: () => any,
 *   dirty?: boolean,
 *   save?: () => Promise<void>,
 * }} PreviewBody
 * `render` fills its box. A previewer that edits keeps `dirty` up to date and has `save`; the others
 * leave both out.
 *
 * @typedef {{
 *   id: string,
 *   label?: string,
 *   matches: (file: PreviewFile) => boolean,
 *   hasSource?: (file: PreviewFile) => boolean,
 *   startsAsSource?: () => boolean,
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

// The first that matches shows the file, so special ones go before text, which takes everything.
/** @type {Previewer[]} */
export const PREVIEWERS = [structurePreviewer, mediaPreviewer, textPreviewer];

/** Starts reading `file`; render the result right away, it says so while it loads.
 * @param {PreviewFile} file @param {PreviewOptions} options @param {any} cx @returns {Preview} */
export function openPreview(file, options, cx) {
  const first = PREVIEWERS.find((p) => p.matches(file));
  /** @type {Preview} */
  const preview = { file, options, as: first, body: null, error: null, saving: false, closed: false, free: [] };
  load(preview, first.hasSource?.(file) && first.startsAsSource?.() ? textPreviewer : first, cx);
  return preview;
}

/** @param {Preview} preview @param {Previewer} as @param {any} cx */
function load(preview, as, cx) {
  const { file, options } = preview;
  unload(preview);
  preview.as = as;
  const free = preview.free; // a new list for each load, so it also tells whether this one still counts
  const current = () => !preview.closed && preview.free === free;
  const onClose = (release) => { if (current()) free.push(release); else release(); };
  cx.spawn(async (context) => {
    try {
      const body = await as.open(file, { ...options, onClose });
      if (current()) preview.body = body;
    } catch (err) {
      if (!current()) return;
      if (as !== textPreviewer && as.hasSource?.(file)) return load(preview, textPreviewer, context);
      preview.error = err instanceof PreviewError ? err.message : "Cannot preview this file (binary, too large, or unreadable)";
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

/** @param {Preview} preview */
export function renderPreview(preview) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  return v_flex().flex_1().min_h(0)
    .children(renderBar(preview, t))
    .child(div().flex_1().min_h(0).child(preview.body
      ? preview.body.render()
      : div().p(14).text_size(12.5).text_color(t.dim).child(preview.error || "Loading file…")));
}

/** Other ways to see the file, for those that have any. */
function renderBar(preview, t) {
  const { file } = preview;
  const special = PREVIEWERS.find((p) => p.matches(file));
  const inOvito = ovitoReads(file.name);
  if (!special?.hasSource?.(file) && !inOvito) return [];
  const choice = (as, label) => {
    const on = preview.as === as;
    return div().id(`preview-as-${as.id}`).h(20).px(8).flex().items_center().rounded(5).text_size(11.5).cursor_pointer()
      .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.hover)).hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => {
        if (on) return;
        if (preview.body?.dirty) return notify({ title: "Unsaved changes", body: "Save the text first.", level: "warning" });
        load(preview, as, cx);
        cx.notify();
      })
      .child(label);
  };
  return [h_flex().id("preview-bar").h(30).flex_none().px(8).gap(2).items_center().border_b(1).border_color(t.border)
    .when(Boolean(special?.hasSource?.(file)), (el) => el
      .child(choice(special, special.label))
      .child(choice(textPreviewer, "Text")))
    .child(div().flex_1())
    .when(inOvito, (el) => el.child(h_flex().id("preview-ovito").h(20).px(7).gap(5).items_center().rounded(5)
      .text_size(11.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => { void openInOvito(file); })
      .child(svg(ICON.ovito).size(13).flex_none())
      .child("Open in OVITO")))];
}

/** @param {Preview | null | undefined} preview */
export function closePreview(preview) {
  if (!preview || preview.closed) return;
  preview.closed = true;
  unload(preview);
}

/** @param {Preview} preview @param {any} cx */
export function savePreview(preview, cx) {
  const { body } = preview;
  if (!body?.save || !body.dirty || preview.saving) return;
  preview.saving = true;
  cx.spawn(async (context) => {
    try {
      await body.save();
    } catch (err) {
      notify({ title: "Save failed", body: String(err), level: "error" });
    }
    preview.saving = false;
    if (!preview.closed) context.notify();
  });
}
