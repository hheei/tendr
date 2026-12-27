// @ts-check
// Atoms: turn by dragging, move with Shift or the right button, zoom with the wheel or a pinch. A
// trajectory has a slider. A double click on an atom makes it the one everything turns around.
// Herdr has no 3D, so the atoms are pictures of balls laid over each other, the farthest first.
import { Background, PathBuilder, div, image, svg } from "gpui-kit";
import { Slider, SliderIndicator, SliderState, SliderThumb, SliderTrack, h_flex, v_flex } from "gpui-base";
import { closeOverlay, exec, theme } from "herdr";
import { readTextHead } from "../lib/hosts.js";
import { openPointerPopup } from "../lib/popup.js";
import { getTendrPrefs, setTendrPrefs } from "../lib/prefs.js";
import { PreviewError } from "./error.js";
import { scratchName } from "./scratch.js";
import { BALLS, STYLES, THICK, VIEWS, ballFor, ballSvg, project, readModel, rod, rodLines, shade, splitFrames, structureKind, turn } from "./structure-model.js";

const MOST_TEXT = 8_000_000; // bytes; exec gives 8 MiB at most
const MOST_CUBE_TEXT = 512 * 1024; // the atoms come first, then millions of numbers
const MOST_ATOMS = 5000; // more turn too slowly, or are not even read in the time Herdr gives
const MOST_BONDS = 2400; // with more, only the atoms are drawn
// More halves of bonds than this are drawn together, in this many layers from far to near. Every element costs
// Herdr time, and it stops a render after 50 ms.
const MOST_RODS = 200, LAYERS = 24;
const FRAME = 12; // ms at least from one picture to the next: 60 a second, on a screen of 120 too
const AXES = /** @type {const} */ ([["x", "#ef4444"], ["y", "#22b455"], ["z", "#3b82f6"]]);
const NAMES = /** @type {const} */ ([["top", "Top"], ["bottom", "Bottom"], ["front", "Front"], ["back", "Back"], ["left", "Left"], ["right", "Right"]]);
const LOOKS = /** @type {const} */ ([["spheres", "Spheres (OVITO)"], ["sticks", "Ball and stick"]]);
const background = () => /** @type {`#${string}`} */ (/^#[0-9a-f]{6}/i.exec(/** @type {Record<string, string>} */ (theme()).popover)?.[0] ?? "#ffffff");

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
    const cut = text.length >= most * 0.98; // a few characters may take more than a byte
    if (cut && kind !== "cube" && kind !== "xyz" && kind !== "lammpstrj") throw new PreviewError("Too large to show in 3D");
    const frames = splitFrames(kind, text, cut);
    const place = await scratchName(onClose);
    /** The balls: for each element a path for image() for each of BALLS. */
    const balls = /** @type {Map<string, string[]>} */ (new Map());
    const makeBalls = async (elems) => {
      const files = elems.flatMap((elem, i) => BALLS.map((pixels) => ({ elem, name: `-${balls.size + i}-${pixels}.svg`, svg: ballSvg(elem, pixels) })));
      if (!files.length) return;
      await exec("sh", ["-c", 'while [ $# -gt 0 ]; do printf %s "$2" >"$1"; shift 2; done', "balls",
        ...files.flatMap(({ name, svg: text }) => [place.full + name, text])]);
      for (const elem of elems) balls.set(elem, files.filter((f) => f.elem === elem).map((f) => place.shown + f.name));
    };
    let step = 0, model = null;
    const steps = /** @type {Map<number, import("./structure-model.js").Model>} */ (new Map()); // those read so far; smaller than their text

    const wantsBonds = () => STYLES[getTendrPrefs().structureStyle].bond > 0;
    /** @param {number} next */
    const show = async (next) => {
      let read = steps.get(next);
      if (!read || (!read.bonds && wantsBonds())) try {
        if (!frames[next]) throw new Error("no atoms");
        // Herdr would stop the reading of far too many without a word; here an atom is a line.
        if (/^(?:xyz|lammpstrj|gro|pdb)$/.test(kind) && frames[next].split("\n", 2 * MOST_ATOMS).length === 2 * MOST_ATOMS) throw new PreviewError("Too many atoms to show here");
        read = readModel(kind, frames[next], wantsBonds());
      } catch (e) {
        if (e instanceof PreviewError) throw e;
        throw new PreviewError("No structure could be read from this file");
      }
      if (read.elems.length > MOST_ATOMS) throw new PreviewError(`${read.elems.length} atoms are too many to show here`);
      await makeBalls([...new Set(read.elems)].filter((e) => !balls.has(e)));
      steps.set(next, read);
      // The camera stays where the first step put it, or the others would jump about.
      model = model ? { ...read, center: model.center, reach: model.reach } : read;
      step = next;
    };
    await show(0);

    let view = VIEWS.start, zoom = 1, moved = { x: 0, y: 0 }, size = { width: 0, height: 0 };
    let choosing = false; // the list of views is open
    let drag = /** @type {{ x: number, y: number, moves: boolean, still: boolean, asked: any } | null} */ (null); // `asked`: the right click it may be
    let pivot = /** @type {import("./structure-model.js").Vec | null} */ (null); // null: the middle
    const look = (next, cx) => { if (next === VIEWS.start) pivot = null; view = next; zoom = 1; moved = { x: 0, y: 0 }; cx.notify(); };
    const below = frames.length > 1 ? 52 : 0; // kept free for the timeline
    let drawnAt = 0, took = 0; // when the last picture was made, and about how many ms that took
    let stale = false, due = false; // it does not show the last move yet; a timer will see to that
    /** Draws again, unless the last picture is too fresh: a third of the time stays free. It is the pointer that
     *  sets the beat. A timer comes late for the screen, so it is there only for the last move. */
    const redraw = (cx) => {
      stale = true;
      const wait = () => Math.max(FRAME, 1.5 * took) - (Date.now() - drawnAt);
      if (wait() <= 0) return cx.notify();
      if (due) return;
      due = true;
      cx.spawn(async (later) => {
        while (stale && wait() > 0) await later.sleep(Math.ceil(wait()));
        due = false;
        if (stale) later.notify();
      });
    };
    const zoomBy = (factor, cx) => { // the middle of the screen stays where it is
      const next = Math.min(40, Math.max(0.2, zoom * factor));
      moved = { x: moved.x * next / zoom, y: moved.y * next / zoom };
      zoom = next;
      redraw(cx);
    };
    const grab = (moves, asks = false) => (e, cx) => {
      cx.stop_propagation();
      choosing = false;
      if (e.click_count === 2 && !moves) turnAround(e.local_position);
      drag = { x: e.position.x, y: e.position.y, moves: moves || Boolean(e.modifiers?.shift), still: true, asked: asks ? e : null };
      cx.notify();
    };
    const drop = (_e, cx) => {
      if (!drag) return;
      const { asked, still } = drag;
      drag = null;
      cx.notify();
      if (asked && still) openPointerPopup({ mod: "tendr", width: 176, height: 78, props: { view: "structure-menu" } }, asked);
    };
    const timeline = frames.length > 1 ? SliderState.new({ min: 1, max: frames.length, step: 1, value: 1 }) : null;
    let wanted = 0, going = false;
    const lacksBonds = () => wantsBonds() && !model.bonds;
    /** Shows a step, with its bonds if the style has them; while one is being read, only the last one asked for comes next. */
    const go = (next, cx) => {
      wanted = next;
      if (going || (wanted === step && !lacksBonds())) return;
      going = true;
      cx.spawn(async (later) => {
        while (wanted !== step || lacksBonds()) {
          // Not at once: it may be drawing, which has 50 ms, and the steps on the way would never be seen.
          await later.sleep(1);
          const to = wanted;
          try { await show(to); } catch { // stays on the step it shows
            if (to === step) model.bonds = new Int32Array();
            else if (wanted === to) wanted = step;
          }
          later.notify();
        }
        going = false;
      });
    };
    const goBy = (by, cx) => {
      const next = (wanted + by + frames.length) % frames.length;
      timeline?.set_value(next + 1);
      go(next, cx);
    };
    if (timeline) {
      onClose(() => { timeline.release(); });
      timeline.on("change", (value, cx) => go(Math.round(Number(value)) - 1, cx));
    }

    const scaleNow = () => 0.47 * Math.min(size.width, size.height - below) / model.reach * zoom;
    const crowded = () => wantsBonds() && (model.bonds?.length ?? 0) / 2 > MOST_BONDS;
    const items = () => {
      const style = STYLES[getTendrPrefs().structureStyle];
      return project(model, {
        view, scale: scaleNow(), x: size.width / 2 + moved.x, y: (size.height - below) / 2 + moved.y, ...size, center: pivot ?? model.center,
        style: crowded() ? { ...style, bond: 0 } : style,
      });
    };
    /** The atom under the pointer becomes what everything turns around, or the middle again where there is none.
     *  Nothing moves on the screen. */
    const turnAround = (at) => {
      if (!at) return;
      const hit = items().reverse()
        .find((item) => item.kind === "atom" && Math.hypot(item.x - at.x, item.y - at.y) <= item.r);
      const from = pivot ?? model.center;
      pivot = hit?.kind === "atom" ? /** @type {import("./structure-model.js").Vec} */ ([...model.at.subarray(3 * hit.index, 3 * hit.index + 3)]) : null;
      const by = (pivot ?? model.center).map((v, i) => v - from[i]);
      const along = (axis) => scaleNow() * (axis[0] * by[0] + axis[1] * by[1] + axis[2] * by[2]);
      moved = { x: moved.x + along(view[0]), y: moved.y - along(view[1]) };
    };

    let counted = 0; // the halves of bonds on the screen, as of when the pointer took hold
    const scene = (t) => {
      const { width, height } = size;
      if (!width || !height) return [];
      const all = items(), drawn = [];
      const paint = (path, fill) => drawn.push(globalThis.window.paint_path(path.build(), fill).absolute().left(0).top(0).size_full());
      const ball = (item) => drawn.push(image(balls.get(item.elem)[ballFor(item.r)]).absolute().left(item.x - item.r).top(item.y - item.r).size(2 * item.r));
      const lines = (group, wide, fill) => {
        const path = PathBuilder.stroke(wide);
        for (const item of group) path.move_to(item.x, item.y).line_to(item.x2, item.y2);
        paint(path, fill);
      };
      const edges = (group) => lines(group, 1, Background.solid(t.dim));
      let sticks = 0, wide = 0;
      for (const item of all) if (item.kind === "stick") { sticks++; wide = item.wide; }
      // While it turns some come and go. The rest must not change their look for that.
      if (!drag || drag.still || sticks > 2 * counted + 100) counted = sticks;
      if (!sticks || (counted <= MOST_RODS && wide >= THICK)) {
        for (const item of all) {
          if (item.kind === "atom") ball(item);
          else if (item.kind === "edge") edges([item]);
          else for (const { points, angle, from, to } of rod(item, size)) {
            paint(PathBuilder.fill().add_polygon(points, true), Background.linear_gradient(angle, Background.stop(from[0], from[1]), Background.stop(to[0], to[1])));
          }
        }
      } else {
        const first = all[0].depth, thick = (all[all.length - 1].depth - first) / LAYERS || 1;
        const layers = Array.from({ length: LAYERS }, () => ({ atoms: [], cell: [], rods: new Map() }));
        for (const item of all) {
          // A bond goes with its farther atom, always. By its own place it would come before and behind it in turns.
          const depth = item.kind === "stick" ? item.under : item.depth;
          const { atoms, cell, rods } = layers[Math.max(0, Math.min(LAYERS - 1, Math.floor((depth - first) / thick)))];
          if (item.kind === "atom") atoms.push(item);
          else if (item.kind === "edge") cell.push(item);
          else if (rods.has(item.elem)) rods.get(item.elem).push(item);
          else rods.set(item.elem, [item]);
        }
        for (const { atoms, cell, rods } of layers) {
          if (cell.length) edges(cell);
          // Balls last: they hide the ends of their bonds.
          for (const [part, light] of rodLines(wide, counted)) {
            for (const [elem, group] of rods) lines(group, 2 * group[0].wide * part, Background.solid(shade(elem, light)));
          }
          atoms.forEach(ball);
        }
      }
      // All balls once, unseen: a picture that is new to Herdr would be missing for a moment while turning.
      for (const paths of balls.values()) for (const path of paths) drawn.unshift(image(path).absolute().left(0).top(0).size(1).opacity(0));
      if (pivot) {
        drawn.push(div().id("structure-pivot").absolute().left(width / 2 + moved.x - 5).top((height - below) / 2 + moved.y - 5).size(10)
          .rounded(5).border(2).border_color(t.accent).bg(t.popover));
      }
      return drawn;
    };

    /** Which way x, y and z point, in the corner. @param {any} t @param {boolean} raised above the timeline */
    const tripod = (t, raised) => {
      const middle = 38, reach = 25;
      const shape = (path, color) => div().absolute().left(0).top(0).size_full()
        .child(globalThis.window.paint_path(path.build(), Background.solid(color)).size_full());
      const arms = AXES.map(([name, color], i) => ({ name, color, x: view[0][i], y: -view[1][i], depth: view[2][i] }))
        .sort((a, b) => a.depth - b.depth);
      return div().id("structure-axes").absolute().left(6).bottom(raised ? 58 : 6).size(2 * middle)
        .children(arms.flatMap(({ name, color, x, y }) => {
          const long = Math.hypot(x, y), end = (f) => middle + f * reach;
          const parts = [];
          if (long > 0.12) { // else it points at the viewer
            const [ux, uy] = [x / long, y / long], neck = Math.max(0, long - 0.3), wide = 0.13;
            parts.push(
              shape(PathBuilder.stroke(2).move_to(middle, middle).line_to(end(ux * neck), end(uy * neck)), color),
              shape(PathBuilder.fill().move_to(end(x), end(y))
                .line_to(end(ux * neck - uy * wide), end(uy * neck + ux * wide))
                .line_to(end(ux * neck + uy * wide), end(uy * neck - ux * wide)).close(), color));
          }
          // The name goes past the tip; one that points at the viewer has its name between the others' backs.
          const others = arms.filter((a) => a.name !== name);
          const [nx, ny] = long > 0.12 ? [x, y] : [-others[0].x - others[1].x, -others[0].y - others[1].y];
          const away = (Math.max(long, 0.12) + 0.32) / Math.hypot(nx, ny);
          return [...parts, div().absolute().left(end(nx * away) - 7).top(end(ny * away) - 8).w(14).h(16)
            .flex().items_center().justify_center().text_size(11).font_semibold().text_color(color).child(name)];
        }));
    };

    const viewMenu = (t) => {
      const style = getTendrPrefs().structureStyle;
      const row = (id, label, act, on = view === VIEWS[id]) => div().id(`structure-view-${id}`).h(26).px(8).flex().items_center().rounded(5)
        .text_size(12).text_color(on ? t.foreground : t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { choosing = false; act(cx); }).child(label);
      const name = NAMES.find(([id]) => view === VIEWS[id])?.[1] ?? "Ortho";
      return v_flex().id("structure-views").absolute().left(8).top(8).items_start()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(h_flex().id("structure-view").h(24).pl(8).pr(5).gap(3).items_center().rounded(6).cursor_pointer()
          .text_size(12).text_color(t.muted).when(choosing, (el) => el.bg(t.hover))
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { choosing = !choosing; cx.notify(); })
          .child(name)
          .child(svg("mods/tendr/icons/chevron-down.svg").size(12)))
        .when(choosing, (el) => el.child(v_flex().mt(4).w(140).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).shadow_lg()
          .children(NAMES.map(([id, label]) => row(id, label, (cx) => look(VIEWS[id], cx))))
          .child(div().h(1).my(4).bg(t.border))
          .child(row("start", "Reset", (cx) => look(VIEWS.start, cx), false))
          .child(div().h(1).my(4).bg(t.border))
          .children(LOOKS.map(([id, label]) => row(id, label, (cx) => { setTendrPrefs({ structureStyle: id }); cx.notify(); }, id === style)))));
    };

    const timelineBar = (t, width) => {
      const button = (id, icon, act) => div().id(`structure-${id}`).size(24).flex_none().flex().items_center().justify_center().rounded(12)
        .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => act(cx)).child(svg(`mods/tendr/icons/${icon}.svg`).size(14));
      return div().absolute().left((size.width - width) / 2).bottom(14).w(width)
        .child(h_flex().id("structure-timeline").w_full().h(38).px(7).gap(2).items_center()
          .rounded(19).border_1().border_color(t.border).bg(t.popover).shadow_lg()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(button("back", "chevron-left", (cx) => goBy(-1, cx)))
          .child(button("next", "chevron-right", (cx) => goBy(1, cx)))
          .child(div().flex_1().min_w(0).px(10).child(Slider.new(timeline).w_full()
            .child(SliderTrack.new(timeline).flex().items_center().h(24).w_full().cursor_pointer()
              .child(SliderIndicator.new(timeline).relative().w_full().h(4).rounded(2).bg(t.border)
                .range_style((fill) => fill.rounded(2).bg(t.accent))
                .child(SliderThumb.new(timeline).size(14).rounded(7).bg(t.accent).border(2).border_color(t.popover).shadow_md().ml(-7).mt(-5))))))
          .child(div().flex_none().w(26 + 14 * String(frames.length).length).text_right().pr(8).text_size(11.5).text_color(t.muted)
            .child(`${step + 1} / ${frames.length}${cut ? "+" : ""}`)));
    };

    return {
      render(cx) {
        const t = /** @type {Record<string, any>} */ (theme());
        if (lacksBonds()) go(wanted, cx); // the style was changed, here or in the menu
        drawnAt = Date.now();
        stale = false;
        const atoms = scene(t);
        took = Date.now() - drawnAt + atoms.length * 0.007; // and what Herdr needs for each element
        const barWidth = Math.min(480, size.width - 24);
        const shown = timeline !== null && barWidth > 0;
        return div().id("structure-scene").relative().size_full().rounded_b(10).bg(background()).min_h(0).overflow_hidden()
          .on_size_change((next, cx) => { size = next; cx.notify(); })
          .on_mouse_down("left", grab(false))
          .on_mouse_down("right", grab(true, true))
          .on_mouse_down("middle", grab(true))
          .on_mouse_up("left", drop).on_mouse_up("right", drop).on_mouse_up("middle", drop)
          .on_window_mouse_move((e, cx) => {
            if (!drag) return;
            if (!e.pressed_button) return drop(e, cx); // let go outside
            const dx = e.position.x - drag.x, dy = e.position.y - drag.y;
            if (drag.still && Math.hypot(dx, dy) < 5) return; // a hand is never quite still
            if (drag.moves) moved = { x: moved.x + dx, y: moved.y + dy };
            else view = turn(view, dx * 0.01, dy * 0.01);
            drag = { ...drag, x: e.position.x, y: e.position.y, still: false };
            redraw(cx);
          })
          .on_scroll_wheel((e, cx) => { cx.stop_propagation(); zoomBy(Math.exp(e.delta.y * 0.004), cx); })
          .on_pinch((e, cx) => { cx.stop_propagation(); zoomBy(1 + e.delta, cx); })
          .children(atoms)
          .child(tripod(t, shown && size.width - barWidth < 180))
          .child(div().absolute().right(14).top(12).text_size(11.5).text_color(t.dim).child(`${model.elems.length} atoms${crowded() ? ", too many bonds to draw" : ""}`))
          .when(shown, (el) => el.child(timelineBar(t, barWidth)))
          .child(viewMenu(t));
      },
    };
  },
};

/** The right-click menu: how atoms are drawn, here and in every structure opened later. */
export function renderStructureMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const now = getTendrPrefs().structureStyle;
  const row = (id, label) => h_flex().id(`structure-style-${id}`).h(34).px(10).gap(8).items_center().rounded(7)
    .text_color(t.foreground).text_size(12.5).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_click(() => { setTendrPrefs({ structureStyle: id }); closeOverlay(p.overlay); })
    .child(div().size(7).flex_none().rounded(4).when(id === now, (el) => el.bg(t.accent)))
    .child(label);
  return v_flex().id("structure-menu").w_full().p(5).bg(t.popover)
    .children(LOOKS.map(([id, label]) => row(id, label)));
}
