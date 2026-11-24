// @ts-check
// Herdr's built-in pane header mod, cloned with a hover project launcher button left of the pane controls.
import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home } from "herdr";
import { launcherButton } from "./launcher.js";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function button(t, id, name, command, args) {
  return div()
    .id(id)
    .p(3)
    .rounded(4)
    .text_color(t.dim)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      run(command, args);
    })
    .child(svg(`mods/pane/${name}.svg`).size(14));
}

export function initPane(view) {
  view.hovered = false;
}

export function renderPane(view, _cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const p = panes().find((item) => item.pane === props()?.pane);
  if (!p) return div();
  const name = ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
  const pic = icon(p.program, 14, t.dim);
  const st = p.status;
  const pane = p.pane;
  return h_flex()
    .id(`pane-head-${pane}`)
    .size_full()
    .px(10)
    .gap(8)
    .items_center()
    .bg(t.background)
    .border_b(1)
    .border_color(t.border)
    .text_size(12)
    .on_hover((hovered, cx) => { view.hovered = hovered; cx.notify(); })
    .on_click(() => run("pane.focus", { pane }))
    .when(Boolean(pic), (el) => el.child(pic))
    .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
    .child(div().flex_1().truncate().text_color(t.dim).child(folder(p.cwd)))
    .when(st === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
    .when(st === "blocked", (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(`${t.blocked}26`).text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
    .when(st === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
    .when(view.hovered, (el) => el
      .child(launcherButton(t, p))
      .child(button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
      .child(button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
      .child(button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
      .child(button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
}
