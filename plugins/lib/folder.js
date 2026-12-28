// @ts-check
// The folder of the focused terminal, which Files, Changes and the footer follow.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, panes, spaces } from "herdr";
import { TEXT } from "./ui.js";

/** Where the focused terminal is; `space` is the active space's id. */
export function terminalFolder() {
  const space = spaces().find((s) => s.active);
  const f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null
    ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null)
    : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}

/** The end of a path, as much as says which folder it is. */
export function shortPath(path) {
  const home = String(path ?? "").replace(/^(\/home|\/Users)\/[^/]+(?=\/|$)/, "~");
  const parts = home.split(/[\\/]/).filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-2).join("/")}` : home;
}

/** The dim line above a list of the sidebar: which host and folder it is of. */
export function folderLine(t, more = []) {
  const { cwd, on } = terminalFolder();
  return h_flex().h(26).flex_none().px(8).gap(6).items_center()
    .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(t.dim)
      .child([on, shortPath(cwd), ...more].filter(Boolean).join(" · ")));
}
