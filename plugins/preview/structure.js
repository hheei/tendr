// @ts-check
// Atoms: Tendr's Scene3D draws them, turns, moves and zooms (src/scene3d.rs); here are the file, how atoms
// look, the list of views, and the slider of a trajectory.
import { div, svg } from "gpui-kit";
import { Slider, SliderIndicator, SliderState, SliderThumb, SliderTrack, h_flex, v_flex } from "gpui-base";
import { closeOverlay, theme } from "herdr";
import { Scene3D, Scene3DState } from "gpui-component";
import { readTextHead } from "../lib/hosts.js";
import { openPointerPopup } from "../lib/popup.js";
import { getTendrPrefs, setTendrPrefs } from "../lib/prefs.js";
import { PreviewError } from "./error.js";
import { STYLES, readModel, sceneOf, splitFrames, structureKind } from "./structure-model.js";

const MOST_TEXT = 8_000_000; // bytes; exec gives 8 MiB at most
const MOST_CUBE_TEXT = 512 * 1024; // the atoms come first, then millions of numbers
const MOST_ATOMS = 5000; // more are not read in the time Herdr gives
const NAMES = /** @type {const} */ ([["top", "Top"], ["bottom", "Bottom"], ["front", "Front"], ["back", "Back"], ["left", "Left"], ["right", "Right"]]);
const LOOKS = /** @type {const} */ ([["spheres", "Spheres (OVITO)"], ["sticks", "Ball and stick"]]);
/** A color of the theme, without its opacity. @param {string} name @param {string} other @returns {`#${string}`} */
const plain = (name, other) => /** @type {`#${string}`} */ (/^#[0-9a-f]{6}/i.exec(/** @type {Record<string, string>} */ (theme())[name])?.[0] ?? other);

/** @type {import("./index.js").Previewer} */
export const structurePreviewer = {
  id: "structure",
  label: "3D",
  matches: (file) => structureKind(file.name) !== null,
  hasSource: () => true,
  startsAsSource: true,
  async open(file, { onClose }) {
    const kind = /** @type {string} */ (structureKind(file.name));
    const most = kind === "cube" ? MOST_CUBE_TEXT : MOST_TEXT;
    const text = await readTextHead(file.host, file.path, most);
    if (text === null) throw new PreviewError("This file is no longer available");
    const cut = text.length >= most * 0.98; // a few characters may take more than a byte
    if (cut && kind !== "cube" && kind !== "xyz" && kind !== "lammpstrj") throw new PreviewError("Too large to show in 3D");
    const frames = splitFrames(kind, text, cut);
    const steps = /** @type {Map<number, import("./structure-model.js").Model>} */ (new Map()); // those read so far; smaller than their text
    const scene = Scene3DState();
    onClose(() => scene.release());
    const below = frames.length > 1 ? 52 : 0; // kept free for the timeline
    let step = 0, shown = ""; // and how it was shown
    const looks = (/** @type {number} */ next) => [next, getTendrPrefs().structureStyle, plain("dim", "#888888")].join();
    /** @param {number} next */
    const show = (next) => {
      const style = STYLES[getTendrPrefs().structureStyle], as = looks(next);
      let read = steps.get(next);
      if (!read || (style.bond && !read.bonds)) try {
        if (!frames[next]) throw new Error("no atoms");
        // Herdr would stop the reading of far too many without a word; here an atom is a line.
        if (/^(?:xyz|lammpstrj|gro|pdb)$/.test(kind) && frames[next].split("\n", 2 * MOST_ATOMS).length === 2 * MOST_ATOMS) throw new PreviewError("Too many atoms to show here");
        read = readModel(kind, frames[next], style.bond > 0);
      } catch (e) {
        if (e instanceof PreviewError) throw e;
        throw new PreviewError("No structure could be read from this file");
      }
      if (read.elems.length > MOST_ATOMS) throw new PreviewError(`${read.elems.length} atoms are too many to show here`);
      steps.set(next, read);
      scene.set({ ...sceneOf(read, style, parseInt(plain("dim", "#888888").slice(1), 16)), below });
      step = next;
      shown = as;
    };
    show(0);

    let width = 0;
    let choosing = false; // the list of views is open
    const timeline = frames.length > 1 ? SliderState.new({ min: 1, max: frames.length, step: 1, value: 1 }) : null;
    let wanted = 0, going = false;
    /** Shows a step, as the style and the theme are now; while one is being read, only the last one asked for comes next. */
    const go = (next, cx) => {
      wanted = next;
      if (going || shown === looks(wanted)) return;
      going = true;
      cx.spawn(async (later) => {
        while (shown !== looks(wanted)) {
          // Not at once: it may be drawing, which has 50 ms, and the steps on the way would never be seen.
          await later.sleep(1);
          const to = wanted;
          try { show(to); } catch { // stays on the step it shows
            if (to === step) shown = looks(to);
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

    const viewMenu = (t) => {
      const row = (id, label, act, on = scene.view() === id) => div().id(`structure-view-${id}`).h(26).px(8).flex().items_center().rounded(5)
        .text_size(12).text_color(on ? t.foreground : t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { choosing = false; act(); cx.notify(); }).child(label);
      const name = NAMES.find(([id]) => id === scene.view())?.[1] ?? "Ortho";
      return v_flex().id("structure-views").absolute().left(8).top(8).items_start()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(h_flex().id("structure-view").h(24).pl(8).pr(5).gap(3).items_center().rounded(6).cursor_pointer()
          .text_size(12).text_color(t.muted).when(choosing, (el) => el.bg(t.hover))
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { choosing = !choosing; cx.notify(); })
          .child(name)
          .child(svg("mods/tendr/icons/chevron-down.svg").size(12)))
        .when(choosing, (el) => el.child(v_flex().mt(4).w(140).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).shadow_lg()
          .children(NAMES.map(([id, label]) => row(id, label, () => scene.look(id))))
          .child(div().h(1).my(4).bg(t.border))
          .child(row("start", "Reset", () => scene.look("start"), false))));
    };

    const timelineBar = (t) => {
      const wide = Math.min(480, width - 24);
      const button = (id, icon, act) => div().id(`structure-${id}`).size(24).flex_none().flex().items_center().justify_center().rounded(12)
        .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => act(cx)).child(svg(`mods/tendr/icons/${icon}.svg`).size(14));
      return div().absolute().left((width - wide) / 2).bottom(14).w(wide)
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
      menu: (e) => openPointerPopup({ mod: "tendr", width: 176, height: 78, props: { view: "structure-menu" } }, e),
      render(cx) {
        const t = /** @type {Record<string, any>} */ (theme());
        if (shown !== looks(wanted)) go(wanted, cx); // the style was changed in the menu, or the theme
        const close = (_e, cx) => {
          cx.stop_propagation();
          if (choosing) { choosing = false; cx.notify(); }
        };
        return div().id("structure-scene").relative().size_full().rounded_b(10).bg(plain("popover", "#ffffff")).min_h(0).overflow_hidden()
          .on_size_change((next, cx) => { width = next.width; cx.notify(); })
          .on_mouse_down("left", close).on_mouse_down("right", close).on_mouse_down("middle", close)
          .child(new Scene3D(scene).size_full().on_leave_view((cx) => cx.notify()))
          .child(div().absolute().right(14).top(12).text_size(11.5).text_color(t.dim).child(`${steps.get(step)?.elems.length} atoms`))
          .when(timeline !== null && width > 24, (el) => el.child(timelineBar(t)))
          .child(viewMenu(t));
      },
    };
  },
};

/** The right-click menu of the 3D button: how atoms are drawn, here and in every structure opened later. */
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
