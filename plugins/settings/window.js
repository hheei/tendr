// @ts-check
// Tendr's Settings window: Herdr's own (defaults/frame/settings) with
// another look and other pages. build.rs puts the two together as frame/settings:
//   main.js          export default tendrSettings(Herdr's Settings)
//   herdr.js         defaults/frame/settings/main.js
//   tendr/settings/  this folder, with the two files of plugins/ it imports beside it
// What Herdr's window keeps doing: reading and saving settings.json, scrolling, focus, the
// machines and alerts pages, the font list and the options of other layouts.
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Popup } from "gpui-base";
import { updates } from "herdr";
import { SERVER_ICON, coreReady, pages } from "./pages.js";

const NONE = "#00000000";
const chrome = (name) => `mods/workspace-chrome/${name}.svg`;
/** A picture of this folder, as build.rs places it. */
const own = (name) => `frame/settings/tendr/settings/icons/${name}.svg`;

// Pages that take the place of one of Herdr's keep its id, so its links open them.
// `find` is what the search looks through beside the title.
export const PAGES = [
  { id: "server", title: "Server", icon: "server", find: "herdr-core hc version restart terminals logout" },
  null,
  { id: "updates", title: "General", icon: "general",
    find: "version about release update what's new github" },
  { id: "machines", title: "Machines", icon: "machines",
    find: "remote host ssh herd device add" },
  null,
  { id: "look", title: "Interface", icon: "interface",
    find: "appearance color scheme auto light dark glass classic style font zoom size pane dimming gap focus border buttons header git branch layout" },
  { id: "themes", title: "Themes", icon: "themes",
    find: "color light dark" },
  null,
  { id: "terminal", title: "Terminal", icon: "terminal",
    find: "font size weight line height cell width scroll speed option key alt keyboard" },
  { id: "files", title: "Files & SFTP", icon: "files",
    find: "open in editor vs code zed finder follow terminal color names folder counts" },
  { id: "chat", title: "Chat", icon: "chat",
    find: "tool calls thinking text width" },
  { id: "alerts", title: "Notifications", icon: "notifications",
    find: "alerts sounds play system" },
];
/** Herdr's sections without a page of their own here. */
const MOVED = { keyboard: "terminal", privacy: "updates" };
const HERDRS = ["updates", "machines", "look", "alerts"];

export function pagesFor(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return PAGES;
  return PAGES.filter((page) => page && words.every((word) => `${page.title} ${page.find}`.toLowerCase().includes(word)));
}

/** `#rrggbb`, part of the way to another. */
function mix(from, to, part) {
  const [a, b] = [from, to].map((color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)));
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * part).toString(16).padStart(2, "0")).join("");
}

/** A dark theme's surfaces: the page is darker than the list beside it, and little stands out from it. */
function darkSurfaces(base, ink) {
  const canvas = mix(base, "#000000", 0.22);
  const tint = (part) => mix(canvas, ink, part);
  return {
    rail: base, canvas, card: tint(0.03),
    navActive: mix(base, ink, 0.05), navHover: mix(base, ink, 0.03), field: mix(base, ink, 0.075),
    control: tint(0.095), controlHover: tint(0.14), chosen: tint(0.2), switchOff: tint(0.125), switchOffHover: tint(0.17),
    border: tint(0.13), subtleBorder: tint(0.08), rowHover: tint(0.085),
  };
}

/** The parts every page is made of, in place of those in Herdr's ui.js. */
const parts = {
  heading(t, title, hint) {
    return h_flex().items_center().justify_between().gap(8).px(10).pb(10)
      .child(div().text_size(13).line_height("16px").font_semibold().text_color(t.foreground).child(title))
      .when(hint !== undefined, (el) => el.child(div().text_size(11.5).text_color(t.muted).child(String(hint))));
  },

  rows(t, rows) {
    const line = () => div().h(1).mx(10).bg(t.border);
    return v_flex().w_full().children(rows.flatMap((row, i) => (i ? [line(), row] : [row])));
  },

  row(t, title, about, control, errorKey) {
    return super.row(t, title, about, control, errorKey).min_h(40).px(10).py(6);
  },

  card(t, rows) {
    return this.rows(t, rows).rounded(11).bg(t.card);
  },

  button(t, id, label, onClick, kind = "secondary") {
    const el = super.button(t, id, label, onClick, kind).rounded_full().px(12);
    return kind === "secondary" ? el.border_color(NONE) : el;
  },

  toggle(t, id, on, onClick) {
    return div().id(id).role("switch").w(36).h(16).rounded_full().p(1).flex().flex_none()
      .bg(on ? t.accent : t.switchOff)
      .when(on, (el) => el.justify_end())
      .when(Boolean(onClick), (el) => el.cursor_pointer().on_click(onClick))
      .when(!onClick, (el) => el.opacity(0.55))
      .child(div().w(21).h(14).rounded_full().bg("#ffffff"));
  },

  segmented(t, id, options, current, select) {
    return h_flex().flex_none().p(2).rounded_full().bg(t.control)
      .children(options.map(([value, label]) => {
        const chosen = current === value;
        return div().id(`${id}-${label}`).role("button").px(12).h(22).flex().items_center().rounded_full()
          .whitespace_nowrap().text_size(12.5).cursor_pointer().text_color(t.foreground)
          .when(chosen, (el) => el.bg(t.chosen).font_semibold().shadow_xs())
          .when(!chosen, (el) => el.hover((s) => s.bg(t.controlHover)))
          .on_click((_e, cx) => select(value, cx)).child(label);
      }));
  },

  stepper(t, id, value, onMinus, onPlus) {
    const button = (key, label, action) => div().id(`${id}-${key}`).role("button").w(28).h(24)
      .flex().items_center().justify_center().rounded_full().cursor_pointer()
      .text_size(15).text_color(t.foreground).hover((s) => s.bg(t.controlHover))
      .on_click(action).child(label);
    return h_flex().items_center().gap(9)
      .child(div().text_size(13).text_color(t.foreground).child(value))
      .child(h_flex().rounded_full().bg(t.control).child(button("minus", "−", onMinus)).child(button("plus", "+", onPlus)));
  },

  /** What is chosen, and a list below it while `this.picking` is `id`. */
  dropdown(t, id, label, list, toggle) {
    const open = this.picking === id;
    const trigger = h_flex().id(`st-f-${id}`).role("button").max_w_full().h(26).gap(8).items_center().cursor_pointer()
      .on_hover((hovered) => { this.overPicker = hovered ? id : null; })
      .on_click(toggle ?? ((_e, cx) => {
        this.picking = open ? null : id;
        cx.notify();
      }))
      .child(div().min_w(0).truncate().text_size(13).text_color(t.foreground).child(label))
      .child(div().size(20).flex_none().rounded_full().bg(open ? t.accent : t.control)
        .flex().items_center().justify_center()
        .child(svg(own("chevrons")).size(11).text_color(open ? "#ffffff" : t.foreground)));
    return Popup.new(`st-fp-${id}`, trigger).anchor("top_right").when(open, (el) => el.content(list()));
  },

  fontButton(t, which, family, def) {
    return this.dropdown(t, which, div().font_family(family).child(family), () => this.fontList(t, which, def), (_e, cx) => {
      this.picking = this.picking === which ? null : which;
      this.filter = "";
      this.fontInput.set_value("");
      if (this.picking) this.fontInput.focus();
      else this.handle.focus();
      cx.notify();
    });
  },

  choices(t, id, options, current, select) {
    const close = (cx) => {
      this.picking = null;
      cx.notify();
    };
    return this.dropdown(t, id, options.find(([value]) => value === current)?.[1] ?? "", () =>
      v_flex().id(`st-list-${id}`).p(4).rounded(10).border_1().border_color(t.popup_edge).bg(t.popover).shadow_lg()
        .on_mouse_down_out((_e, cx) => {
          if (this.overPicker !== id) close(cx); // a click there closes it; closed here already, it would open again
        })
        .children(options.map(([value, label]) => h_flex().id(`${id}-${label}`).role("button")
          .h(28).px(8).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.rowHover))
          .on_click((_e, cx) => {
            select(value, cx);
            close(cx);
          })
          .child(svg(chrome("check")).size(13).text_color(value === current ? t.accent : NONE))
          .child(div().text_size(13).text_color(t.foreground).child(label)))));
  },

  /** A row that opens something: more rows below it, or a web page. */
  more(t, id, title, about, value, onClick, open = false) {
    return this.row(t, title, about, h_flex().gap(6).items_center()
      .child(div().text_size(13).text_color(t.muted).child(value))
      .child(svg(chrome(open ? "chevron-down" : "chevron-right")).size(13).text_color(t.muted)))
      .id(id).role("button").cursor_pointer().on_click(onClick);
  },

  /** A picture to choose by, with a ring around the chosen one. */
  tile(t, id, label, chosen, picture, onClick, width = 78) {
    return v_flex().id(id).role("button").aria_selected(chosen).accessibility_label(label).tooltip(label)
      .w(width).gap(4).items_center().cursor_pointer().on_click(onClick)
      .child(div().w_full().p(2).rounded(12).border_2().border_color(chosen ? t.accent : NONE).child(picture))
      .child(div().w_full().truncate().text_center().text_size(12)
        .text_color(chosen ? t.foreground : t.muted).when(chosen, (el) => el.font_semibold()).child(label));
  },
};

/** @param {any} Herdr the class defaults/frame/settings/main.js exports */
export function tendrSettings(Herdr) {
  // Herdr's window gets its parts mixed in the same way, so `super` reaches them.
  class Settings extends Herdr {
    init(props, cx) {
      this.search = InputState.new({ placeholder: "Search Settings" });
      this.search.on("change", (_e, cx) => cx.notify());
      this.search.on("submit", (_e, cx) => {
        const first = pagesFor(this.search.value())[0];
        if (first) this.selectSection(first.id, cx);
      });
      super.init(props, cx);
    }

    selectSection(asked, cx) {
      const id = MOVED[asked] ?? (PAGES.some((page) => page?.id === asked) ? asked : "look");
      this.unfolded = null;
      if (this.search.value()) this.search.set_value("");
      if (HERDRS.includes(id)) return super.selectSection(id, cx);
      // Herdr's window leaves its page and scrolls to the top; then this page takes the place.
      if (this.section === "look") this.section = null;
      super.selectSection("look", cx);
      this.section = id;
    }

    unfold(what, cx) {
      this.unfolded = this.unfolded === what ? null : what;
      cx.notify();
    }

    colors(theme) {
      const t = super.colors(theme);
      // In a light theme Herdr's palette lifts the chosen page to the card's white.
      if (t.navActive === t.card) return { ...t, chosen: t.card, field: t.navHover };
      return { ...t, ...darkSurfaces(t.canvas, t.foreground) };
    }

    header(t, padding, detail, title, action) {
      return h_flex().id("st-header").h(50).flex_none().px(padding).gap(8).items_center()
        .on_mouse_down("left", (_e, cx) => this.focus(cx))
        .when(Boolean(detail), (el) => el.child(div().id("st-device-back").role("button").accessibility_label("Back")
          .size(24).ml(-6).flex_none().flex().items_center().justify_center().rounded_full().cursor_pointer()
          .hover((s) => s.bg(t.controlHover))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => this.popPage(cx))
          .child(svg(chrome("chevron-left")).size(14).text_color(t.foreground))))
        .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().text_color(t.foreground)
          .child(detail ? title : PAGES.find((page) => page?.id === this.section)?.title))
        .when(Boolean(action), (el) => el.child(action));
    }

    /** The Mac's window buttons. Only closing does something here, so only it has its color. */
    lights(t) {
      const light = () => div().size(14).flex_none().rounded_full();
      const empty = () => light().bg(t.control).border_1().border_color(t.border);
      return h_flex().h(50).flex_none().pl(18).gap(9).items_center()
        .on_mouse_down("left", (_e, cx) => this.focus(cx))
        .child(light().id("st-close").role("button").accessibility_label("Close Settings").bg("#ec6a5e")
          .flex().items_center().justify_center()
          .on_hover((hovered, cx) => {
            this.overClose = hovered;
            cx.notify();
          })
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => this.closeWindow())
          .when(Boolean(this.overClose), (el) => el.child(svg(chrome("x")).size(10).text_color("#000000a0"))))
        .child(empty()).child(empty());
    }

    async load() {
      await super.load();
      if (this.section === "server") await this.readCore();
    }

    /** The core this window talks to, first in the list. */
    serverRow(t) {
      const chosen = this.section === "server";
      return h_flex().id("st-server").role("button").h(44).flex_none().gap(8).px(8).items_center().rounded(8).cursor_pointer()
        .when(chosen, (el) => el.bg(t.navActive).font_semibold())
        .when(!chosen, (el) => el.hover((s) => s.bg(t.navHover)))
        .on_click((_e, cx) => this.selectSection("server", cx))
        .child(image(SERVER_ICON).size(28).flex_none())
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(13).line_height("16px").text_color(t.foreground).child("Server"))
          .child(div().text_size(11).line_height("15px").font_normal().text_color(t.muted).child(coreReady() ? "Running" : "Reconnecting")));
    }

    navigation(t, compact) {
      const u = updates();
      const waiting = Boolean(u.app.ready || (u.app.available && !(u.mode === "auto" && u.app.downloading)) || (u.core.ready && !u.core.managed));
      const item = ({ id, title, icon }) => {
        const chosen = id === this.section;
        return h_flex().id("st-s-" + id).role("button").h(30).flex_none().gap(8).px(8).items_center().rounded(8).cursor_pointer()
          .when(chosen, (el) => el.bg(t.navActive).font_semibold())
          .when(!chosen, (el) => el.hover((s) => s.bg(t.navHover)))
          .on_click((_e, cx) => this.selectSection(id, cx))
          .child(image(own(icon)).size(20).flex_none())
          .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(title))
          .when(id === "updates" && waiting, (el) => el.child(div().size(7).flex_none().rounded_full().bg(t.accent)));
      };
      const found = pagesFor(this.search.value());
      return v_flex().id("st-nav").flex_none().w(compact ? 152 : 212).h_full().min_h(0).bg(t.rail)
        .child(this.lights(t))
        .child(v_flex().flex_1().min_h(0).px(10).pt(12).pb(10).gap(12)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(h_flex().flex_none().h(28).px(10).gap(7).items_center().rounded_full().bg(t.field)
            .child(svg(chrome("search")).size(13).flex_none().text_color(t.muted))
            .child(Input.new(this.search).flex_1().h_full().text_size(13).text_color(t.foreground)))
          .child(v_flex().id("st-nav-scroll").flex_1().min_h(0).gap(2).overflow_y_scrollbar()
            .children(found.map((page) => (page?.id === "server" ? this.serverRow(t) : page ? item(page) : div().h(12).flex_none())))
            .when(!found.length, (el) => el.child(div().px(9).text_size(12).text_color(t.muted).child("No results")))));
    }
  }
  // Methods keep `super` only in the object they are written in, whose prototype is Herdr's.
  for (const part of [parts, pages]) {
    Object.setPrototypeOf(part, Herdr.prototype);
    Object.assign(Settings.prototype, part);
  }
  return Settings;
}
