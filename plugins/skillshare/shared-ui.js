// @ts-check
import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { openOverlay, props, settings, window } from "herdr";
import { RADIUS, TEXT, dot, row, stop, tag, toggle, windowBar, windowFrame } from "../lib/ui.js";

export const TALL = 46;
export const PULSE = { from: 0.5, to: 1, period: 1200 };
export const MAP_INSET = 18;
/** @returns {string} */
export const mono = () => String(settings().font_family || "Menlo");

/** @type {any[]} */
let PROGRAMS = [];
export const setKnownPrograms = (list) => { PROGRAMS = Array.isArray(list) ? list : []; };

const OWN_MARKS = { omp: "omp-color", universal: "universal-color", agents: "universal-color", codex: "codex-color" };
const BUILTIN_MARKS = { claude: "icons/claude.svg", antigravity: "icons/antigravity.svg" };

export function agentIcon(t, name, size = 14, { active = true } = {}) {
  const raw = String(name ?? "").toLowerCase();
  const n = raw.includes("@") ? raw.split("@").pop() : raw;
  const p = PROGRAMS.find((x) => x.key === n) ?? PROGRAMS.filter((x) => n.startsWith(`${x.key}-`)).sort((a, b) => b.key.length - a.key.length)[0];
  if (OWN_MARKS[n]) {
    const path = `mods/tendr/icons/skillshare/${OWN_MARKS[n]}.svg`;
    return active
      ? image(path).w(size).h(size).flex_none()
      : svg(path).size(size).flex_none().text_color(t.dim).opacity(0.45);
  }
  const iconPath = p?.icon ?? BUILTIN_MARKS[n] ?? null;
  if (!iconPath) return svg("icons/agent.svg").size(size).flex_none().text_color(active ? t.muted : t.dim).when(!active, (el) => el.opacity(0.45));
  if (!active) return svg(iconPath).size(size).flex_none().text_color(t.dim).opacity(0.45);
  return p?.tint ? svg(iconPath).size(size).flex_none().text_color(t.foreground) : image(iconPath).w(size).h(size).flex_none();
}

export const glyphPath = (name) => `mods/tendr/icons/skillshare/${name}.svg`;
export const icon = (name, size, color) => svg(glyphPath(name)).size(size).flex_none().text_color(color);
export const navIcon = (name, size = 20) => image(glyphPath(name)).size(size).flex_none();

const FLOW = ["━━ ━━ ", " ━━ ━━", "━ ━━ ━"];
export function syncLine(t, state, grow = false) {
  if (state === "ok") return div().h(2).bg(t.border).when(grow, (el) => el.w_full()).when(!grow, (el) => el.w(40).flex_none());
  const dash = div().flex_none().font_family(mono()).text_size(TEXT.tiny).text_color(t.blocked);
  return state === "flow" ? dash.frames(FLOW, 140) : dash.loop("opacity", { from: 0.35, to: 1, period: 1800 }).child(FLOW[0]);
}

export const bone = (t, w, h = 10) => div().w(w).h(h).flex_none().rounded(RADIUS.mark).bg(t.raised);

export const mapLane = (t, last, bg, ln, rest) => h_flex().h(32).pl(MAP_INSET).gap(9).items_center()
  .child(h_flex().h_full().flex_none().items_center()
    .child(h_flex().w(14).h_full().flex_none().items_center()
      .child(v_flex().w(2).h_full().flex_none().child(div().w(2).flex_1().bg(t.border)).child(div().w(2).flex_1().bg(last ? bg : t.border)))
      .child(div().w(12).h(2).flex_none().bg(t.border)))
    .child(ln))
  .children(rest.filter(Boolean));

export const openDialog = (spec) => openOverlay({
  mod: "tendr",
  kind: "window",
  native: true,
  title: spec?.title ?? "Skills",
  traffic_light_y: 12,
  ...spec,
  props: { view: "skillshare-dialog", ...(spec.props ?? {}) },
});

export function dialogFrame(t, id, handle, title, body, buttons, onClose, onEnter = null, o = {}) {
  const isMacNative = Boolean(props()?.native && window()?.platform === "macos");
  return windowFrame(t, id).track_focus(handle)
    .on_key_down((e, cx) => {
      if (e.key === "escape") onClose();
      else if (e.key === "enter" && onEnter) onEnter(cx);
      else return;
      cx.stop_propagation();
    })
    .child(windowBar(t, [
      isMacNative ? div().w(60).h(12).flex_none() : null,
      o.mark, o.badge ? tag(t.muted, o.badge) : null,
      div().flex_none().max_w(320).truncate().font_semibold().child(title),
      div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(t.dim).child(o.sub ?? ""),
      ...(o.tags ?? []),
    ].filter(Boolean), isMacNative ? null : [`${id}-x`, onClose]).border_b(1).border_color(t.border))
    .child(o.flush ? div().flex().flex_1().min_h(0).children(body.filter(Boolean)) : v_flex().flex_1().min_h(0).p(16).gap(12).children(body.filter(Boolean)))
    .child(h_flex().h(44).flex_none().px(8).gap(6).items_center().border_t(1).border_color(t.border)
      .children([...(o.lead ?? []), div().flex_1(), ...buttons].filter(Boolean)));
}

export function stepBar(t, at, failed = false) {
  const names = ["Source", "Choose", "Audit", "Install"], parts = [];
  names.forEach((name, i) => {
    const done = i < at, on = i === at, c = on ? (failed ? t.ansi1 : t.foreground) : done ? t.ansi2 : t.muted;
    parts.push(h_flex().flex_none().gap(6).items_center()
      .child(h_flex().size(18).flex_none().justify_center().items_center().rounded_full().border(1.5).border_color(c).text_size(TEXT.tiny).font_semibold().text_color(c)
        .child(done ? icon("check", 10, t.ansi2) : String(i + 1)))
      .child(div().text_size(TEXT.tiny).text_color(on ? c : t.muted).when(on, (el) => el.font_semibold()).child(name)));
    if (i < names.length - 1) parts.push(div().flex_1().h(2).bg(done ? t.ansi2 : t.border));
  });
  return h_flex().flex_none().gap(8).items_center().children(parts);
}

export function line(t, id, mark, name, sub, onClick, action = null, quiet = false) {
  return row(t, id).h(TALL).mx(8).gap(10).on_mouse_down("left", stop).on_click(onClick)
    .when(Boolean(mark), (el) => el.child(mark))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(div().truncate().text_size(TEXT.body).font_medium().text_color(quiet ? t.muted : t.foreground).child(name))
      .child(div().truncate().text_size(TEXT.small).text_color(t.muted).child(sub)))
    .children([action].filter(Boolean))
    .child(icon("chevron-right", 14, t.muted));
}

export function skillRow(t, s, item, { id, enabled, description, version, statusColor, trailing = null, onOpen, onToggle, toggleId }) {
  return h_flex().id(id).px(12).py(10).gap(12).items_center()
    .cursor_pointer().hover((st) => st.bg(s.rowHover))
    .on_mouse_down("left", stop)
    .on_click(onOpen)
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(h_flex().min_w(0).gap(6).items_center()
        .when(Boolean(statusColor), (el) => el.child(dot(statusColor, 6, item.state === "missing" || item.state === "off")))
        .child(div().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(enabled ? t.foreground : t.muted).child(item.label))
        .when(Boolean(version), (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.dim).child(version))))
      .child(div().text_size(TEXT.small).line_height("17px").max_h(34).overflow_hidden().text_color(enabled ? t.muted : t.dim)
        .child(description)))
    .child(h_flex().flex_none().gap(10).items_center()
      .when(Boolean(trailing), (el) => el.child(trailing))
      .child(toggle(t, toggleId, enabled, onToggle)));
}

export const skeleton = (t, n) => v_flex().pt(10).loop("opacity", PULSE)
  .children(Array.from({ length: n }, (_, i) => h_flex().h(46).mx(8).px(10).gap(10).items_center().child(dot(t.border))
    .child(v_flex().flex_1().gap(7).child(div().w([150, 110, 170, 130, 96, 140][i % 6]).h(10).rounded(RADIUS.mark).bg(t.raised)).child(div().w([210, 160, 120, 190, 150, 170][i % 6]).h(8).rounded(RADIUS.mark).bg(t.raised)))));

export const note = (t, text, color = null) => div().flex_none().text_size(TEXT.small).text_color(color ?? t.muted).child(text);
export const monoBox = (t, id, text, grow = false) => div().id(id).when(grow, (el) => el.flex_1().min_h(0)).overflow_y_scrollbar().px(12).py(10).rounded(RADIUS.card)
  .border_1().border_color(t.border).bg(t.background).font_family(mono()).text_size(TEXT.small).text_color(t.foreground).child(text);
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const warnBox = (t, text) => div().flex_none().px(12).py(10).rounded(RADIUS.card).bg(t.selected).text_size(TEXT.small).text_color(t.blocked).child(text);
export const sectionLabel = (t, text) => div().flex_none().text_size(TEXT.tiny).font_semibold().text_color(t.muted).child(text);
