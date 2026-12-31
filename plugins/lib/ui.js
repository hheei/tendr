// @ts-check
import { div, svg } from "gpui-kit";
import { Input, h_flex, v_flex } from "gpui-base";
import { renderToggle } from "./toggle.js";

/** @typedef {import("gpui-kit").Color} Color */
/** @typedef {(cx: any) => void} Act */

export const RADIUS = { mark: 4, control: 7, card: 10, window: 11 };
export const TEXT = { title: 15, body: 13, small: 12, tiny: 11 };
export const CLEAR = /** @type {Color} */ ("#00000000");
const LINE = 28;
const MENU_LINE = 26;

export const stop = (_e, cx) => cx.stop_propagation();

/** The color, thin enough to lie under text. @param {string} color @param {string} [share] @returns {Color} */
export const tint = (color, share = "24") => /** @type {Color} */ (`${color.slice(0, 7)}${share}`);

/** A press on it is not one on what is behind it. @param {any} el @param {Act} click */
const pressed = (el, click) => el.role("button").cursor_pointer().on_mouse_down("left", stop)
  .on_click((_e, cx) => { cx.stop_propagation(); click(cx); })
  .on_key_down((e, cx) => { if (e.key === "enter" || e.key === "space") { cx.stop_propagation(); click(cx); } });

/** @param {any} t @param {any} el @param {boolean} on @param {Color} color */
const quiet = (t, el, on, color) => el.bg(on ? t.selected : CLEAR).text_color(on ? t.foreground : color)
  .when(!on, (it) => it.hover((s) => s.bg(t.hover).text_color(t.foreground)));

const glyph = (icon, size) => typeof icon === "string" && icon.endsWith(".svg") ? svg(icon).size(size).flex_none() : icon;

/** `size`: 28, 24 in a header, 20 in a line. `icon`: the path of an svg, or an element.
 * @param {any} t @param {string} id @param {any} icon @param {string | null} tip @param {Act} click
 * @param {{ on?: boolean, size?: 28 | 24 | 20, color?: Color, disabled?: boolean }} [look] */
export function iconButton(t, id, icon, tip, click, { on = false, size = 28, color = t.muted, disabled = false } = {}) {
  const el = div().id(id).size(size).flex_none().flex().items_center().justify_center()
    .rounded(size === 20 ? RADIUS.mark : RADIUS.control)
    .when(Boolean(tip), (it) => it.accessibility_label(tip).tooltip(tip))
    .child(glyph(icon, size === 28 ? 15 : size === 24 ? 14 : 12));
  if (disabled) return el.bg(CLEAR).text_color(t.dim).opacity(0.5);
  return pressed(quiet(t, el, on, color), click);
}

/** `kind`: "primary" for the one thing to do, "secondary" beside it, "quiet" without a face of its own.
 * @param {any} t @param {string} id @param {any} label @param {Act} click
 * @param {{ kind?: "primary" | "secondary" | "quiet", icon?: any, small?: boolean, on?: boolean, disabled?: boolean, color?: Color, pill?: boolean }} [look] */
export function button(t, id, label, click, { kind = "secondary", icon, small = false, on = false, disabled = false, color, pill = false } = {}) {
  const el = h_flex().id(id).h(small ? 24 : LINE).px(pill ? 12 : small ? 8 : 10).gap(6).flex_none().items_center().justify_center()
    .when(pill, (it) => it.rounded_full()).when(!pill, (it) => it.rounded(RADIUS.control))
    .text_size(TEXT.small).when(kind === "primary", (it) => it.font_medium())
    .children(icon ? [glyph(icon, small ? 12 : 14)] : []).child(label);
  if (disabled) return el.bg(kind === "quiet" ? CLEAR : t.raised).text_color(t.dim);
  if (kind === "quiet") return pressed(quiet(t, el, on, color ?? t.muted), click);
  return pressed(kind === "primary"
    ? el.bg(t.picked).text_color(t.foreground).hover((s) => s.opacity(0.88))
    : el.bg(on ? t.selected : t.raised).when(!pill || on, (it) => it.border_1().border_color(on ? t.accent : t.border)).text_color(color ?? t.foreground).hover((s) => s.bg(t.hover)), click);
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

export const menuHeight = (rows, lines = 0) => 12 + rows * MENU_LINE + lines * 9;

/** One of a few. @param {any} t @param {string} id @param {readonly (readonly [string, any])[]} choices @param {string} now
 *  @param {(id: string, cx: any) => void} pick
 *  @param {{ pill?: boolean, bg?: Color, chosenBg?: Color, hoverBg?: Color, keyByLabel?: boolean }} [look] */
export function segments(t, id, choices, now, pick, { pill = false, bg, chosenBg, hoverBg, keyByLabel = false } = {}) {
  return h_flex().h(pill ? 26 : LINE).flex_none().p(2).gap(2).items_center()
    .when(pill, (it) => it.rounded_full()).when(!pill, (it) => it.rounded(RADIUS.control))
    .bg(bg ?? t.hover).text_size(TEXT.small)
    .children(choices.map(([value, label]) => {
      const chosen = value === now;
      return pressed(h_flex().id(`${id}-${keyByLabel ? label : value}`).aria_selected(chosen).h_full().px(pill ? 11 : 9).gap(5).items_center()
        .when(pill, (it) => it.rounded_full()).when(!pill, (it) => it.rounded(RADIUS.control - 2))
        .whitespace_nowrap()
        .bg(chosen ? (chosenBg ?? t.background) : CLEAR).text_color(chosen ? t.foreground : t.muted)
        .when(!chosen && Boolean(hoverBg), (it) => it.hover((s) => s.bg(hoverBg)))
        .when(pill && chosen, (it) => it.font_semibold().shadow_xs()), (cx) => pick(value, cx)).child(label);
    }));
}

/** A box to type in. @param {any} t @param {string} id @param {any} input @param {{ icon?: string, small?: boolean, on?: boolean, pill?: boolean, bg?: Color }} [look] */
export function field(t, id, input, { icon, small = false, on = false, pill = false, bg } = {}) {
  return h_flex().id(id).h(small ? 24 : LINE).min_w(0).px(pill ? 10 : 8).gap(6).items_center().cursor_text()
    .when(pill, (it) => it.rounded_full()).when(!pill, (it) => it.rounded(RADIUS.control))
    .border_1().border_color(on ? t.accent : CLEAR).bg(bg ?? t.hover)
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

/** @param {any} t @param {string} id @param {boolean} on @param {Act | null} click @param {{ disabled?: boolean }} [look] */
export function toggle(t, id, on, click, { disabled = false } = {}) {
  return renderToggle(t, id, on, click ? (_e, cx) => click(cx) : null, { disabled, stopPropagation: true });
}

/** What floats over a view: a bar or a list. @param {any} t @param {any} el */
export const floating = (t, el) => el.rounded(RADIUS.card).border_1().border_color(t.border).bg(t.popover).shadow_lg()
  .on_mouse_down("left", stop);

/** Interleave Settings-style inset dividers between card rows. @param {any} s @param {any[]} rows */
export function separatedRows(s, rows) {
  return rows.flatMap((r, i) => (i ? [div().h(1).mx(10).flex_none().bg(s.border), r] : [r]));
}

/** A borderless Settings-style surface card (soft whisper-border in light mode).
 * @param {any} s @param {any[]} children @param {string} [id] */
export function surfaceCard(s, children, id) {
  return v_flex().when(Boolean(id), (el) => el.id(id)).flex_none()
    .rounded(RADIUS.card).overflow_hidden().bg(s.card)
    .when(Boolean(s.light), (el) => el.border_1().border_color(s.subtleBorder))
    .children(children);
}

/** @param {any} s @param {any} t @param {string} title @param {string | number | null | undefined} hint @param {any} card @param {any} [action] */
export function surfaceGroup(s, t, title, hint, card, action = null) {
  return v_flex().w_full().flex_none()
    .child(h_flex().items_center().justify_between().gap(8).px(10).pb(8)
      .child(h_flex().min_w(0).gap(8).items_center()
        .child(div().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(title))
        .when(Boolean(action) && hint != null && hint !== "", (el) => el.child(div().truncate().text_size(TEXT.tiny).text_color(t.muted).child(`— ${hint}`))))
      .when(Boolean(action), (el) => el.child(action))
      .when(!action && hint != null && hint !== "", (el) => el.child(div().text_size(TEXT.tiny).text_color(t.muted).child(String(hint)))))
    .child(card);
}

/** @param {any} t @param {string} id @param {string} label @param {Act} click
 * @param {{ icon?: any, color?: Color, disabled?: boolean }} [look] */
export function sectionAction(t, id, label, click, { icon, color, disabled = false } = {}) {
  const col = color ?? t.accent;
  const el = h_flex().id(id).h(22).px(4).gap(5).flex_none().items_center().rounded(RADIUS.mark)
    .text_size(TEXT.small).font_medium().text_color(disabled ? t.dim : col)
    .children(icon ? [glyph(icon, 14)] : []).child(label);
  return disabled ? el.opacity(0.5) : pressed(el.hover((st) => st.opacity(0.72)), click);
}

/** @param {any} s @param {any[]} items */
export function toolbarCapsule(s, items) {
  const list = items.filter(Boolean);
  if (!list.length) return null;
  const sep = () => div().w(1).h(14).mx(1).flex_none().bg(s.border);
  return h_flex().h(28).flex_none().p(2).items_center().rounded_full()
    .bg(s.field).border_1().border_color(s.border)
    .children(list.flatMap((it, i) => (i ? [sep(), it] : [it])));
}

/** @param {any} t @param {any} s @param {string} id
 * @param {{ icon?: any, label?: string, tip?: string | null, onClick?: Act | null, disabled?: boolean, color?: Color, hoverColor?: Color }} opts */
export function capsuleItem(t, s, id, { icon, label, tip = null, onClick = null, disabled = false, color, hoverColor } = {}) {
  const baseColor = disabled ? t.dim : (color ?? (label ? t.foreground : t.muted));
  const el = h_flex().id(id).h(24).flex_none().items_center().justify_center().rounded_full()
    .when(Boolean(label), (it) => it.px(10).gap(5).text_size(TEXT.small).font_medium())
    .when(!label, (it) => it.w(26))
    .text_color(baseColor)
    .children(icon ? [glyph(icon, label ? 13 : 14)] : [])
    .when(Boolean(label), (it) => it.child(label))
    .when(Boolean(tip), (it) => it.tooltip(tip));
  if (disabled || !onClick) return el.opacity(0.5);
  return pressed(el.hover((st) => st.bg(s.rowHover).text_color(hoverColor ?? t.foreground)), onClick);
}

/** What fills a window or dialog of Tendr's, which the app frames; windowBar goes on top. @param {any} t @param {string} id */
export function windowFrame(t, id) {
  return v_flex().id(id).relative().size_full().min_h(0).text_color(t.foreground).text_size(TEXT.body);
}

/** @param {any} t @param {any[]} children @param {[string, Act] | null} [close] the id and what the × does */
export function windowBar(t, children, close) {
  return h_flex().h(36).flex_none().pl(14).pr(6).gap(8).items_center().children(children)
    .children(close ? [iconButton(t, close[0], "mods/pane/close.svg", "Close", close[1], { size: 24 })] : []);
}

/** Shared macOS-style traffic light dots for Settings & Skillshare chrome.
 * @param {any} t @param {string} id @param {boolean} overClose
 * @param {(hovered: boolean, cx: any) => void} onHover @param {Act} onClose
 * @param {{ size?: number, emptyBg?: Color, emptyBorder?: Color, label?: string, gap?: number, native?: boolean }} [opts] */
export function windowLights(t, id, overClose, onHover, onClose, { size = 13, emptyBg = t.hover, emptyBorder = t.border, label = "Close", gap = 8, native = false } = {}) {
  if (native) return div().w(56).h(size).flex_none();
  const light = () => div().size(size).flex_none().rounded_full();
  const empty = () => light().bg(emptyBg).border_1().border_color(emptyBorder);
  return h_flex().flex_none().gap(gap).items_center()
    .child(light().id(id).role("button").accessibility_label(label).bg("#ec6a5e").cursor_pointer()
      .flex().items_center().justify_center()
      .on_hover(onHover)
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); onClose(cx); })
      .child(svg("mods/workspace-chrome/x.svg").size(Math.max(8, size - 4)).text_color("#000000a0")
        .opacity(overClose ? 1 : 0).transition("opacity", { duration: 100, easing: "ease-out" })))
    .child(empty()).child(empty());
}

/** Shared Rex-style sidebar navigation row for Settings & Skillshare.
 * @param {any} t @param {any} s @param {string} id @param {string} label @param {any} iconEl
 * @param {boolean} active @param {(e: any, cx: any) => void} onClick
 * @param {{ h?: number, right?: any, muted?: boolean, extra?: any }} [opts] */
export function navRow(t, s, id, label, iconEl, active, onClick, { h = 30, right = null, muted = false, extra = null } = {}) {
  return h_flex().id(id).role("button").aria_selected(active).h(h).flex_none().px(8).gap(8).items_center()
    .rounded(RADIUS.control).cursor_pointer()
    .when(active, (el) => el.bg(s.navActive))
    .when(!active, (el) => el.hover((st) => st.bg(s.navHover)))
    .on_mouse_down("left", stop)
    .on_click(onClick)
    .child(iconEl)
    .child(h_flex().flex_1().min_w(0).gap(6).items_center()
      .child(div().min_w(0).truncate().text_size(TEXT.body).text_color(muted ? t.muted : t.foreground).when(active, (el) => el.font_semibold()).child(label))
      .when(Boolean(extra), (el) => el.child(extra)))
    .when(right != null, (el) => el.child(right));
}
