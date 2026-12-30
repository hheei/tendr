// @ts-check
import { div } from "gpui-kit";
import { isLightHex, mixHex } from "./surfaces.js";

/** @typedef {import("gpui-kit").Color} Color */

/** @param {any} t @param {string} id @param {boolean} on @param {((e: any, cx: any) => void) | null} onClick
 *  @param {{ disabled?: boolean, disabledOpacity?: number, stopPropagation?: boolean, label?: string | null }} [opts] */
export function renderToggle(t, id, on, onClick, { disabled = false, disabledOpacity = 0.5, stopPropagation = false, label = null } = {}) {
  const trackOff = /** @type {Color} */ (
    t.switchOff ?? (t.background && t.foreground ? mixHex(t.background, t.foreground, isLightHex(t.background) ? 0.14 : 0.16) : t.input)
  );
  const knob = /** @type {Color} */ (on ? "#ffffff" : "#e4e7ec");
  const track = div().id(id).role("switch").aria_selected(on).relative().w(36).h(18).flex_none().rounded_full().overflow_hidden().cursor_default()
    .bg(trackOff)
    .when(on, (el) => el.justify_end())
    .when(Boolean(label), (el) => el.accessibility_label(label))
    .when(disabled || !onClick, (el) => el.opacity(disabledOpacity))
    .child(div().id(`${id}-fill`).absolute().inset_0().rounded_full().bg(t.accent)
      .opacity(on ? 1 : 0).transition("opacity", { duration: 160, easing: "ease-out" }))
    .child(div().id(`${id}-knob`).absolute().top(2).left(on ? 14 : 2).w(20).h(14).rounded_full().bg(knob)
      .transition("left", { duration: 160, easing: "ease-out" }));
  if (disabled || !onClick) return track;
  const activate = (e, cx) => {
    if (stopPropagation) cx.stop_propagation();
    onClick(e, cx);
  };
  const interactive = stopPropagation
    ? track.on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(activate)
    : track.on_click(activate);
  return interactive.on_key_down((e, cx) => {
    if (e.key === "enter" || e.key === "space") activate(e, cx);
  });
}
