// @ts-check
// Atoms: turn by dragging, move with Shift or the right button, zoom with the wheel or a pinch.
// Herdr has no 3D, so the atoms are pictures of balls laid over each other, the farthest first.
import { Background, PathBuilder, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, theme } from "herdr";
import { readTextHead } from "../lib/hosts.js";
import { getTendrPrefs } from "../lib/prefs.js";
import { PreviewError } from "./error.js";
import { scratchName } from "./scratch.js";
import { VIEWS, ballSvg, project, readModel, splitFrames, structureKind, turn } from "./structure-model.js";

const MOST_TEXT = 4 * 1024 * 1024;
const MOST_CUBE_TEXT = 512 * 1024; // the atoms come first, then millions of numbers
const MOST_ATOMS = 8000; // more turn too slowly
const MOST_LINES_MOVING = 700; // more bonds are left out while the pointer drags

/** @type {import("./index.js").Previewer} */
export const structurePreviewer = {
  id: "structure",
  label: "3D",
  matches: (file) => structureKind(file.name) !== null,
  hasSource: () => true,
  startsAsSource: () => !getTendrPrefs().structures3d,
  async open(file, { onClose }) {
    const kind = /** @type {string} */ (structureKind(file.name));
    const most = kind === "cube" ? MOST_CUBE_TEXT : MOST_TEXT;
    const text = await readTextHead(file.host, file.path, most);
    if (text === null) throw new PreviewError("This file is no longer available");
    const cut = text.length >= most * 0.9;
    if (cut && kind !== "cube" && kind !== "xyz" && kind !== "lammpstrj") throw new PreviewError("Too large to show in 3D");
    const frames = splitFrames(kind, text, cut);
    const place = await scratchName(onClose);
    const balls = new Map(); // element -> path for image()
    let step = 0, model = null;

    /** @param {number} next */
    const show = async (next) => {
      let read;
      try {
        if (!frames[next]) throw new Error("no atoms");
        read = readModel(kind, frames[next]);
      } catch {
        throw new PreviewError("No structure could be read from this file");
      }
      if (read.atoms.length > MOST_ATOMS) throw new PreviewError(`${read.atoms.length} atoms are too many to show here`);
      const fresh = [...new Set(read.atoms.map((a) => a.elem))].filter((e) => !balls.has(e));
      if (fresh.length) {
        const names = fresh.map((_e, i) => `-${balls.size + i}.svg`);
        await exec("sh", ["-c", 'while [ $# -gt 0 ]; do printf %s "$2" >"$1"; shift 2; done', "balls",
          ...fresh.flatMap((e, i) => [place.full + names[i], ballSvg(e)])]);
        fresh.forEach((e, i) => balls.set(e, place.shown + names[i]));
      }
      model = read;
      step = next;
    };
    await show(0);

    let view = VIEWS.start, zoom = 1, moved = { x: 0, y: 0 }, size = { width: 0, height: 0 };
    let drag = /** @type {{ x: number, y: number, moves: boolean } | null} */ (null);
    const look = (next, cx) => { view = next; zoom = 1; moved = { x: 0, y: 0 }; cx.notify(); };
    const zoomBy = (factor, at, cx) => {
      const next = Math.min(40, Math.max(0.2, zoom * factor));
      // What is under the pointer stays there.
      const px = (at?.x ?? size.width / 2) - size.width / 2, py = (at?.y ?? size.height / 2) - size.height / 2;
      moved = { x: px - (px - moved.x) * next / zoom, y: py - (py - moved.y) * next / zoom };
      zoom = next;
      cx.notify();
    };
    const grab = (moves) => (e, cx) => {
      cx.stop_propagation();
      if (e.click_count === 2) return look(VIEWS.start, cx);
      drag = { x: e.position.x, y: e.position.y, moves: moves || Boolean(e.modifiers?.shift) };
      cx.notify();
    };
    const drop = (_e, cx) => { if (drag) { drag = null; cx.notify(); } };
    const go = (by, cx) => cx.spawn(async (later) => {
      try { await show((step + by + frames.length) % frames.length); } catch { /* stays on the step it shows */ }
      later.notify();
    });

    const scene = (t) => {
      const { width, height } = size;
      if (!width || !height) return [];
      const scale = 0.47 * Math.min(width, height) / model.reach * zoom;
      const line = (item, thick, color) => div().absolute().left(0).top(0).size_full()
        .child(globalThis.window.paint_path(PathBuilder.stroke(thick).move_to(item.x, item.y).line_to(item.x2, item.y2).build(), Background.solid(color)).size_full());
      return project(model, {
        view, scale, x: width / 2 + moved.x, y: height / 2 + moved.y, width, height,
        bonds: !drag || model.bonds.length <= MOST_LINES_MOVING,
      }).map((item) => {
        if (item.kind === "atom") return image(balls.get(item.elem)).absolute().left(item.x - item.r).top(item.y - item.r).w(2 * item.r).h(2 * item.r);
        return item.kind === "bond" ? line(item, Math.max(1.5, 0.2 * scale), t.muted) : line(item, 1, t.dim);
      });
    };

    return {
      render() {
        const t = /** @type {Record<string, any>} */ (theme());
        const button = (id, label, act) => div().id(`structure-${id}`).h(22).px(7).flex().items_center().rounded(5)
          .text_size(11.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => act(cx)).child(label);
        return v_flex().size_full().min_h(0)
          .child(div().id("structure-scene").relative().flex_1().min_h(0).overflow_hidden()
            .on_size_change((next, cx) => { size = next; cx.notify(); })
            .on_mouse_down("left", grab(false))
            .on_mouse_down("right", grab(true))
            .on_mouse_down("middle", grab(true))
            .on_mouse_up("left", drop).on_mouse_up("right", drop).on_mouse_up("middle", drop)
            .on_window_mouse_move((e, cx) => {
              if (!drag) return;
              if (!e.pressed_button) return drop(e, cx); // let go outside
              const dx = e.position.x - drag.x, dy = e.position.y - drag.y;
              if (drag.moves) moved = { x: moved.x + dx, y: moved.y + dy };
              else view = turn(view, dx * 0.01, dy * 0.01);
              drag = { ...drag, x: e.position.x, y: e.position.y };
              cx.notify();
            })
            .on_scroll_wheel((e, cx) => { cx.stop_propagation(); zoomBy(Math.exp(e.delta.y * 0.004), e.local_position, cx); })
            .on_pinch((e, cx) => { cx.stop_propagation(); zoomBy(1 + e.delta, e.local_position, cx); })
            .children(scene(t)))
          .child(h_flex().h(30).flex_none().px(8).gap(2).items_center().border_t(1).border_color(t.border)
            .children(/** @type {const} */ (["x", "y", "z"]).map((axis) => button(axis, axis, (cx) => look(VIEWS[axis], cx))))
            .child(button("reset", "Reset", (cx) => look(VIEWS.start, cx)))
            .child(div().flex_1())
            .when(frames.length > 1, (el) => el
              .child(button("back", "‹", (cx) => go(-1, cx)))
              .child(div().text_size(11.5).text_color(t.muted).child(`${step + 1} / ${frames.length}${cut ? "+" : ""}`))
              .child(button("next", "›", (cx) => go(1, cx))))
            .child(div().px(6).text_size(11.5).text_color(t.dim).child(`${model.atoms.length} atoms`)));
      },
    };
  },
};
