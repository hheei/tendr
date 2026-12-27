// @ts-check
// Text and code: highlighted, and editable where the panel allows it. Takes any file, so it goes last.
import { Editor, EditorState } from "gpui-base";
import { settings, theme } from "herdr";
import { readTextHead, writeRemoteText } from "../lib/hosts.js";
import { PreviewError } from "./error.js";

const MAX_CHARS = 400000;
// Extensions the editor highlights under another language's name.
const LANGUAGE = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
};

/** @type {import("./index.js").Previewer} */
export const textPreviewer = {
  id: "text",
  matches: () => true,
  async open(file, { editable = false, fontSize, onClose }) {
    // No character takes more than three bytes for each of its places in a string, so a longer file shows as one.
    const text = await readTextHead(file.host, file.path, 3 * MAX_CHARS + 1);
    if (text === null) throw new PreviewError("This file is no longer available");
    if (text.includes("\0")) throw new PreviewError("Binary file · no text preview");
    const ext = file.name.includes(".") ? file.name.split(".").pop() : "txt";
    const truncated = text.length > MAX_CHARS;
    const writable = editable && !truncated;
    const t = theme();
    let saved = text;
    let code = EditorState.new({
      language: LANGUAGE[ext] ?? ext,
      readonly: !writable,
      value: truncated ? text.slice(0, MAX_CHARS) + "\n… (truncated)" : text,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
    });
    onClose(() => {
      code.release();
      code = null;
    });
    const body = {
      dirty: false,
      render() {
        const font = settings();
        return Editor.new(code)
          .font_family(String(font.font_family ?? "JetBrains Mono"))
          .text_size(fontSize ?? Number(font.font_size))
          .size_full();
      },
    };
    if (!writable) return body;
    code.on("change", (_e, cx) => {
      const dirty = code.value() !== saved;
      if (dirty === body.dirty) return;
      body.dirty = dirty;
      cx.notify();
    });
    return Object.assign(body, {
      async save() {
        const next = code.value();
        await writeRemoteText(file.host, file.path, next, saved);
        saved = next;
        // The user may have typed on, or closed the preview, while it was written.
        body.dirty = code ? code.value() !== next : false;
      },
    });
  },
};
