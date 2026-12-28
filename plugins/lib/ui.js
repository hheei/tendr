// @ts-check
// What every view of Tendr is drawn with: one set of corners, text sizes, buttons, rows, menus and windows.
// A view uses these and makes none of its own; tests/plugins/all.sh refuses other corners, text sizes and input boxes.
// Settings is the exception: it is built from Herdr's own set.
import { div, svg } from "gpui-kit";
import { Input, h_flex, v_flex } from "gpui-base";

/** @typedef {import("gpui-kit").Color} Color */
/** @typedef {(cx: any) => void} Act */

/** Things in a line, what is pressed or typed in, what floats or groups, and windows (as Herdr's panes). Dots are round. */
export const RADIUS = { mark: 4, control: 7, card: 10, window: 11 };
export const TEXT = { title: 15, body: 13, small: 12, tiny: 11 };
export const CLEAR = /** @type {Color} */ ("#00000000");
const LINE = 28; // rows and controls; the small ones, in a header or a line, are 24
const MENU_LINE = 26; // as Herdr's menus, which open next to these

export const stop = (_e, cx) => cx.stop_propagation();

/** The color, thin enough to lie under text. @param {string} color @param {string} [share] @returns {Color} */
export const tint = (color, share = "24") => /** @type {Color} */ (`${color.slice(0, 7)}${share}`);

/** A press on it is not one on what is behind it. @param {any} el @param {Act} click */
const pressed = (el, click) => el.cursor_pointer().on_mouse_down("left", stop)
  .on_click((_e, cx) => { cx.stop_propagation(); click(cx); });

/** @param {any} t @param {any} el @param {boolean} on @param {Color} color */
const quiet = (t, el, on, color) => el.bg(on ? t.selected : CLEAR).text_color(on ? t.foreground : color)
  .when(!on, (it) => it.hover((s) => s.bg(t.hover).text_color(t.foreground)));

/** The path of an svg, or what is drawn as it is. */
const glyph = (icon, size) => typeof icon === "string" && icon.endsWith(".svg") ? svg(icon).size(size).flex_none() : icon;

/** `size`: 28, 24 in a header, 20 in a line. `icon`: the path of an svg, or an element.
 * @param {any} t @param {string} id @param {any} icon @param {string | null} tip @param {Act} click
 * @param {{ on?: boolean, size?: 28 | 24 | 20, color?: Color }} [look] */
export function iconButton(t, id, icon, tip, click, { on = false, size = 28, color = t.muted } = {}) {
  const el = div().id(id).size(size).flex_none().flex().items_center().justify_center()
    .rounded(size === 20 ? RADIUS.mark : RADIUS.control).child(glyph(icon, size === 28 ? 15 : size === 24 ? 14 : 12));
  return pressed(quiet(t, el, on, color), click).when(Boolean(tip), (it) => it.tooltip(tip));
}

/** `kind`: "primary" for the one thing to do, "secondary" beside it, "quiet" without a face of its own.
 * @param {any} t @param {string} id @param {any} label @param {Act} click
 * @param {{ kind?: "primary" | "secondary" | "quiet", icon?: any, small?: boolean, on?: boolean, disabled?: boolean, color?: Color }} [look] */
export function button(t, id, label, click, { kind = "secondary", icon, small = false, on = false, disabled = false, color } = {}) {
  const el = h_flex().id(id).h(small ? 24 : LINE).px(small ? 8 : 10).gap(6).flex_none().items_center().justify_center()
    .rounded(RADIUS.control).text_size(TEXT.small).when(kind === "primary", (it) => it.font_medium())
    .children(icon ? [glyph(icon, small ? 12 : 14)] : []).child(label);
  if (disabled) return el.bg(kind === "quiet" ? CLEAR : t.raised).text_color(t.dim);
  if (kind === "quiet") return pressed(quiet(t, el, on, color ?? t.muted), click);
  return pressed(kind === "primary"
    ? el.bg(t.picked).text_color(t.foreground).hover((s) => s.opacity(0.88))
    : el.bg(on ? t.selected : t.raised).border_1().border_color(on ? t.accent : t.border).text_color(color ?? t.foreground).hover((s) => s.bg(t.hover)), click);
}

/** A line of a list; the caller adds what is in it and what a click does. @param {any} t @param {string} id @param {boolean} [on] */
export function row(t, id, on = false) {
  return h_flex().id(id).h(LINE).flex_none().px(8).gap(8).items_center().rounded(RADIUS.control).cursor_pointer()
    .when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover)));
}

/** @param {any} t @param {string} id @param {any[]} rows */
export function menu(t, id, rows) {
  return v_flex().id(id).w_full().p(5).bg(t.popover).text_size(TEXT.body).text_color(t.foreground).children(rows);
}

/** `icon`: the path of an svg, or an element. `on`: the one now chosen. `note`: dim words at its end.
 * @param {any} t @param {string} id @param {string} label @param {Act} click
 * @param {{ icon?: any, on?: boolean, note?: string, color?: Color }} [look] */
export function menuRow(t, id, label, click, { icon, on = false, note, color } = {}) {
  return pressed(h_flex().id(id).h(MENU_LINE).flex_none().px(8).gap(9).items_center().rounded(RADIUS.control).hover((s) => s.bg(t.picked)), click).text_color(color ?? t.foreground)
    .children(icon ? [typeof icon === "string" ? glyph(icon, 14).text_color(color ?? t.muted) : icon] : [])
    .child(div().flex_1().min_w(0).truncate().child(label))
    .children(note ? [div().flex_none().text_size(TEXT.tiny).text_color(t.dim).child(note)] : [])
    .children(on ? [glyph("mods/workspace-chrome/check.svg", 13).text_color(t.accent)] : []);
}

export const menuLine = (t) => div().h(1).my(4).flex_none().bg(t.border);

/** For openPointerPopup. */
export const menuHeight = (rows, lines = 0) => 12 + rows * MENU_LINE + lines * 9;

/** One of a few. @param {any} t @param {string} id @param {readonly (readonly [string, any])[]} choices @param {string} now
 *  @param {(id: string, cx: any) => void} pick */
export function segments(t, id, choices, now, pick) {
  return h_flex().h(LINE).flex_none().p(2).gap(2).items_center().rounded(RADIUS.control).bg(t.hover).text_size(TEXT.small)
    .children(choices.map(([value, label]) => pressed(h_flex().id(`${id}-${value}`).h_full().px(9).gap(5).items_center().rounded(RADIUS.control - 2)
      .bg(value === now ? t.background : CLEAR).text_color(value === now ? t.foreground : t.muted), (cx) => pick(value, cx)).child(label)));
}

/** A box to type in. @param {any} t @param {string} id @param {any} input @param {{ icon?: string, small?: boolean, on?: boolean }} [look] */
export function field(t, id, input, { icon, small = false, on = false } = {}) {
  return h_flex().id(id).h(small ? 24 : LINE).min_w(0).px(8).gap(6).items_center().cursor_text()
    .rounded(RADIUS.control).border_1().border_color(on ? t.accent : CLEAR).bg(t.hover)
    .on_mouse_down("left", stop)
    .children(icon ? [glyph(icon, 12).text_color(t.dim)] : [])
    .child(Input.new(input).flex_1().min_w(0).h_full().text_size(TEXT.small).text_color(t.foreground));
}

/** A word or two that stand out. @param {string} color @param {any} label */
export function tag(color, label) {
  return h_flex().h(18).px(6).gap(4).flex_none().items_center().rounded(RADIUS.mark).bg(tint(color))
    .text_size(TEXT.tiny).font_medium().text_color(/** @type {Color} */ (color)).child(label);
}

/** @param {Color} color */
export const dot = (color, size = 6, hollow = false) => div().size(size).flex_none().rounded_full()
  .when(hollow, (el) => el.border(1.5).border_color(color)).when(!hollow, (el) => el.bg(color));

/** @param {Color} color */
export const spinner = (color, size = 12) => svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().text_color(color).spin(900);

/** How a program stands: at work, waiting for the user, or done. @param {any} t @param {string | null | undefined} status */
export const statusMark = (t, status) => status === "working" ? [spinner(t.working)]
  : status === "blocked" || status === "done" ? [dot(t[status])] : [];

/** @param {any} t @param {boolean} on */
export function checkbox(t, on) {
  return div().size(15).flex_none().flex().items_center().justify_center().rounded(RADIUS.mark).border_1()
    .border_color(on ? t.solid : t.input).bg(on ? t.solid : t.background)
    .children(on ? [svg("mods/workspace-chrome/check.svg").size(10).text_color(t.solid_foreground)] : []);
}

/** What floats over a view: a bar or a list. @param {any} t @param {any} el */
export const floating = (t, el) => el.rounded(RADIUS.card).border_1().border_color(t.border).bg(t.popover).shadow_lg()
  .on_mouse_down("left", stop);

/** A window or dialog of Tendr's; windowBar goes on top. @param {any} t @param {string} id */
export function windowFrame(t, id) {
  return v_flex().id(id).relative().size_full().min_h(0).rounded(RADIUS.window).overflow_hidden()
    .border_1().border_color(t.border).shadow_lg().bg(t.popover).text_color(t.foreground).text_size(TEXT.body);
}

/** @param {any} t @param {any[]} children @param {[string, Act] | null} [close] the id and what the × does */
export function windowBar(t, children, close) {
  return h_flex().h(36).flex_none().pl(14).pr(6).gap(8).items_center().children(children)
    .children(close ? [iconButton(t, close[0], "mods/pane/close.svg", "Close", close[1], { size: 24 })] : []);
}
