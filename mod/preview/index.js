// @ts-check
// Showing a file, for every panel that has files. A panel calls openPreview / renderPreview /
// closePreview and never looks at file types; what a type needs is in its previewer.
import { div } from "gpui-kit";
import { notify, theme } from "herdr";
import { PreviewError } from "./error.js";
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
 *   release: () => void,
 *   dirty?: boolean,
 *   save?: () => Promise<void>,
 * }} PreviewBody
 * `render` fills its box. `release` frees what `open` made. A previewer that edits keeps `dirty`
 * up to date and has `save`; the others leave both out.
 *
 * @typedef {{
 *   id: string,
 *   matches: (file: PreviewFile) => boolean,
 *   open: (file: PreviewFile, options: PreviewOptions) => Promise<PreviewBody>,
 * }} Previewer
 * `open` reads the file, and throws a PreviewError to tell the user why it cannot be shown.
 *
 * @typedef {{
 *   file: PreviewFile, body: PreviewBody | null, error: string | null, saving: boolean, closed: boolean,
 * }} Preview
 */

// The first that matches shows the file, so special ones go before text, which takes everything.
/** @type {Previewer[]} */
export const PREVIEWERS = [textPreviewer];

/** Starts reading `file`; render the result right away, it says so while it loads.
 * @param {PreviewFile} file @param {PreviewOptions} options @param {any} cx @returns {Preview} */
export function openPreview(file, options, cx) {
  /** @type {Preview} */
  const preview = { file, body: null, error: null, saving: false, closed: false };
  cx.spawn(async (context) => {
    try {
      const body = await PREVIEWERS.find((p) => p.matches(file)).open(file, options);
      // Closed, or another file chosen, while this one was read.
      if (preview.closed) body.release();
      else preview.body = body;
    } catch (err) {
      preview.error = err instanceof PreviewError ? err.message : "Cannot preview this file (binary, too large, or unreadable)";
    }
    if (!preview.closed) context.notify();
  });
  return preview;
}

/** @param {Preview} preview */
export function renderPreview(preview) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  return div().flex_1().min_h(0).child(preview.body
    ? preview.body.render()
    : div().p(14).text_size(12.5).text_color(t.dim).child(preview.error || "Loading file…"));
}

/** @param {Preview | null | undefined} preview */
export function closePreview(preview) {
  if (!preview || preview.closed) return;
  preview.closed = true;
  preview.body?.release();
  preview.body = null;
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
