// @ts-check
// The pages of Tendr's Settings window, mixed into it by window.js: `this` is that window.
// Settings.json's keys are Herdr's; `this.change` saves them.
import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, hc, layout, layoutOptions, layouts, machines, notify, readTextFile, run, setShared, settings, shared, themes, updates, window, writeTextFile } from "herdr";
import { EDITOR_KEY, chosenEditor, getTendrPrefs, setTendrPrefs } from "../lib/prefs.js";
import { getChatConfig, setChatConfig } from "../chat/config.js";

const RELEASES = "https://github.com/hheei/tendr/releases";
export const SERVER_ICON = "frame/settings/tendr/settings/icons/server.png";
/** Themes a page shows before "All". */
const FEW = 5;

const page = (...groups) => v_flex().w_full().gap(30).children(groups);
const picture = (name) => image(`frame/settings/tendr/settings/icons/${name}.svg`).w_full().h(55);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** Whether this computer's core answers. */
export const coreReady = () => machines().some((machine) => machine.name === null && machine.layout === "ready");

/** @param {number} ms */
export function lasting(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  const [count, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 1440 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / 1440), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function saveChat(patch, cx) {
  const next = setChatConfig(patch);
  cx.spawn(async () => {
    const path = `${appHome()}/tendr-chat.json`;
    try {
      const before = await readTextFile(path).catch(() => null);
      await writeTextFile(path, JSON.stringify(next, null, 2) + "\n", before);
    } catch (e) {
      notify({ title: "Cannot save tendr-chat.json", body: String(e?.message ?? e), level: "error" });
    }
  });
  cx.notify();
}

export const pages = {
  // ---- parts of these pages

  pref(t, key, title, about) {
    return this.row(t, title, about, this.toggle(t, `tendr-${key}`, getTendrPrefs()[key], (_e, cx) => {
      setTendrPrefs({ [key]: !getTendrPrefs()[key] });
      cx.notify();
    }));
  },

  choice(t, id, title, about, options, current, save) {
    return this.row(t, title, about, this.segmented(t, `tendr-${id}`, options, current, (value, cx) => {
      save(value, cx);
      cx.notify();
    }));
  },

  /** One of Tendr's layout options, saved as Herdr's own rows save them. */
  layoutOption(t, key, { kind, label, choices }) {
    const control = `layout:tendr:${key}`;
    const value = layoutOptions()[key];
    const save = (next, cx) => this.change((p) => {
      p.layouts = { ...p.layouts, tendr: { ...p.layouts?.tendr, [key]: next } };
    }, cx, control);
    return this.row(t, label, null, kind === "switch"
      ? this.toggle(t, `st-opt-${key}`, value, (_e, cx) => save(!value, cx))
      : this.segmented(t, `st-opt-${key}`, choices.map((c) => [c.value, c.label]), value, save), control);
  },

  async readCore() {
    try {
      const status = JSON.parse((await hc(["server", "status", "--json"])).stdout);
      this.core = { ...status, since: Date.now() - status.uptime_ms };
    } catch { this.core = null; }
  },

  /** Its programs keep running, and the window connects again by itself. */
  restartCore(cx) {
    this.restarting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const done = await hc(["server", "restart"]);
        if (done.code !== 0) throw new Error(done.stderr.trim());
      } catch (e) {
        notify({ title: "Cannot restart the server", body: String(e?.message ?? e), level: "error" });
      }
      await this.readCore();
      this.restarting = false;
      cx.notify();
    });
  },

  // ---- pages, by the id in window.js

  server(t) {
    const { version, ready, managed, updating, error } = updates().core;
    const core = this.core;
    const value = (text) => div().text_size(13).text_color(t.muted).child(text);
    const state = this.restarting ? "Restarting" : !coreReady() ? "Reconnecting" : core ? `Running for ${lasting(Date.now() - core.since)}` : "Running";
    return page(
      this.card(t, [h_flex().w_full().p(12).gap(10).items_center()
        .child(image(SERVER_ICON).size(32).flex_none())
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(13).font_semibold().text_color(t.foreground).child("herdr-core"))
          .child(div().text_size(11.5).text_color(t.muted).child(state)))
        .child(this.button(t, "tendr-core-restart", "Restart", this.restarting ? null : (_e, cx) => this.restartCore(cx))
          .tooltip("Programs keep running"))]),
      this.group(t, "Version", [
        this.row(t, "Installed", managed ? `Managed by ${managed}` : null, value(version ?? "—")),
        ...(ready && !managed ? [this.row(t, `${ready} is available`, error, this.button(t, "st-core-update", updating ? "Updating" : "Update",
          updating ? null : () => run("app.update_core"), "primary"))] : []),
      ]),
      ...(core ? [this.group(t, "Terminals", [
        this.row(t, "Running", null, value(`${core.live}`)),
        ...(typeof core.keeps_running_after_logout === "boolean"
          ? [this.row(t, "Keep running after logout", null, value(core.keeps_running_after_logout ? "Yes" : "No"))] : []),
      ])] : []),
    );
  },

  updates(t) {
    const u = updates();
    // Only a build that updates itself has more to say.
    if (u.checks) return super.updates(t);
    const version = (title, value) => this.row(t, title, null, div().text_size(13).text_color(t.muted).child(value ?? "—"));
    return page(this.group(t, "About", [
      version("Tendr", u.app.version),
      this.more(t, "tendr-releases", "Releases on GitHub", null, "", (_e, cx) => cx.open_url(RELEASES)),
      this.more(t, "st-whats-new", "What's new", null, "", () => run("app.whats_new")),
    ]));
  },

  look(t, cx) {
    const prefs = getTendrPrefs();
    const { zoom, ui_font_family } = /** @type {any} */ (settings());
    const name = shared("layout") ?? "main";
    const { glass, ...options } = name === "tendr" ? /** @type {any} */ (layout())?.options ?? {} : {};
    const appearance = this.person.appearance ?? null;

    const scheme = (value, label) => this.tile(t, `st-ap-${label}`, label, appearance === value, picture(label.toLowerCase()),
      (_e, cx) => this.change((p) => {
        if (value === null) delete p.appearance;
        else p.appearance = value;
      }, cx, "appearance"));
    const style = (on, label, name) => this.tile(t, `st-glass-${label}`, label, layoutOptions().glass === on, picture(name),
      (_e, cx) => this.change((p) => {
        p.layouts = { ...p.layouts, tendr: { ...p.layouts?.tendr, glass: on } };
      }, cx, "appearance"));
    const tiles = (title, ...els) => v_flex().gap(6)
      .child(div().pl(4).text_size(12).text_color(t.muted).child(title))
      .child(h_flex().gap(10).children(els));
    const looks = h_flex().w_full().px(10).py(12).gap(18).flex_wrap()
      .child(tiles("Color scheme",
        scheme(null, "Auto"), scheme("light", "Light"), scheme("dark", "Dark")))
      .when(Boolean(glass) && window()?.platform === "macos", (el) => el
        .child(div().w(1).h(96).bg(t.subtleBorder))
        .child(tiles("Interface style", style(false, "Classic", "dark"), style(true, "Glass", "glass"))));
    const zoomed = Math.round(zoom * 100);
    const shown = this.unfolded === "layouts";

    // The pictures of layouts that bring one.
    const names = layouts();
    if (names.join("\n") !== this.previewsOf) this.loadPreviews(names, cx);

    return page(
      this.group(t, "Appearance", [
        looks,
        ...(this.settingsErrors?.appearance ? [div().px(14).py(8).child(this.notice(t, this.settingsErrors.appearance))] : []),
        this.row(t, "Interface font", null, this.fontButton(t, "ui_font", this.person.ui_font ?? ui_font_family, "Geist"), "ui_font"),
        this.row(t, "Zoom", null, h_flex().gap(10).items_center()
          .when(zoomed !== 100, (el) => el.child(this.button(t, "st-zoom-reset", "Reset", () => run("app.zoom_reset"))))
          .child(this.stepper(t, "st-zoom", `${zoomed}%`, () => run("app.zoom_out"), () => run("app.zoom_in")))),
      ]),
      ...(name === "tendr" ? [this.group(t, "Panes", [
        ...Object.entries(options).map(([key, option]) => this.layoutOption(t, key, option)),
        this.choice(t, "pane-controls", "Pane buttons", "Split, zoom and close", [
          ["focused", "Focused"], ["hover", "Hover only"],
        ], prefs.paneControls, (value) => setTendrPrefs({ paneControls: value })),
        this.pref(t, "unfocusedHeaderTint", "Lighter unfocused header"),
        this.pref(t, "showBranch", "Show Git branch"),
      ])] : []),
      this.group(t, "Layout", [
        this.more(t, "st-layouts", "Layout", null, this.layoutTitle(name), (_e, cx) => this.unfold("layouts", cx), shown),
        ...(shown ? [h_flex().w_full().px(10).py(12).gap(10).flex_wrap().children(names.map((other) => {
          const title = this.layoutTitle(other);
          return this.tile(t, `st-l-${other}`, title, other === name, this.layoutThumbnail(t, other, 58),
            () => run("layout.switch", { name: other }), 104);
        }))] : []),
        ...[name === "tendr" ? null : this.layoutOptionRows(t)].filter(Boolean),
      ]),
    );
  },

  themes(t) {
    const { theme_light, theme_dark } = settings();
    const group = (light) => {
      const title = light ? "Light" : "Dark";
      const current = light ? theme_light : theme_dark;
      // A theme named like a layout (themes/win98.json) is that layout's own.
      const all = themes().filter((x) => Boolean(x.light) === light && (x.name === shared("layout") || !layouts().includes(x.name)));
      const open = this.unfolded === title;
      const chosen = all.find((x) => x.name === current);
      const few = all.slice(0, FEW);
      if (chosen && !few.includes(chosen)) few.splice(0, FEW, chosen, ...all.slice(0, FEW - 1));
      const tile = ({ name, colors: c }) => {
        const label = name.replace(/[-_]+/g, " ").replace(/(^|\s)\p{L}/gu, (initial) => initial.toUpperCase());
        const line = (width) => div().h(4).w(width).rounded(2).bg(c.terminal_foreground);
        return this.tile(t, `st-t-${name}`, label, name === current,
          v_flex().w_full().h(58).p(9).gap(5).rounded(9).border_1().border_color(t.subtleBorder).bg(c.background)
            .child(line(52)).child(line(34).opacity(0.5))
            .child(h_flex().pt(3).gap(4).children([c.accent, c.ansi1, c.ansi2, c.ansi3, c.ansi5]
              .map((color) => div().size(7).rounded_full().bg(color)))),
          (_e, cx) => {
            run("app.theme", { name });
            cx.notify();
          }, 112);
      };
      return this.group(t, title, [
        h_flex().w_full().px(10).py(12).gap(8).flex_wrap().children((open ? all : few).map(tile)),
        this.more(t, `st-themes-${title}`, open ? "Show fewer" : `All ${title.toLowerCase()} themes`, null, `${all.length}`,
          (_e, cx) => this.unfold(title, cx), open),
      ]);
    };
    return page(group(false), group(true));
  },

  terminal(t) {
    const now = settings();
    const p = this.person;
    // Numbers come back from the host as 32-bit floats.
    const same = (a, b) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-4 : a === b);
    const about = (value, used) => (same(value, used) ? null : "This layout overrides your saved value.");
    const number = (key, title, usual, by, low, high, percent) => {
      const value = p[key] ?? usual;
      const step = (d) => (_e, cx) => this.change((q) => {
        q[key] = clamp(Math.round(((q[key] ?? usual) + d) / by) * by, low, high);
        q[key] = Math.round(q[key] * 100) / 100;
      }, cx, key);
      return this.row(t, title, about(value, now[key]),
        this.stepper(t, `st-${key}`, percent ? `${Math.round(value * 100)}%` : `${Math.round(value)}`, step(-by), step(by)), key);
    };
    const font = p.font ?? "JetBrains Mono";
    return page(
      this.group(t, "Text", [
        this.row(t, "Font", about(font, now.font_family), this.fontButton(t, "font", font, "JetBrains Mono"), "font"),
        number("font_size", "Size", 14, 1, 8, 32),
        number("font_weight", "Weight", 500, 100, 100, 900),
        number("terminal_line_height", "Line height", 1, 0.1, 0.8, 2, true),
        number("terminal_cell_width", "Cell width", 1, 0.05, 0.8, 2, true),
      ]),
      this.group(t, "Input", [
        ...(window()?.platform === "macos" ? [this.row(t, "Option key", "For terminal shortcuts, or to type accents and special characters",
          this.choices(t, "option", [
            ["auto", "Automatic"], ["on", "Alt"], ["off", "Types characters"], ["left", "Left is Alt"], ["right", "Right is Alt"],
          ], p.option_as_alt ?? "auto", (value, cx) => this.change((q) => { q.option_as_alt = value; }, cx, "option")), "option")] : []),
        number("terminal_scroll_speed", "Scroll speed", 1, 0.1, 0.1, 5, true),
      ]),
    );
  },

  files(t) {
    return page(
      this.group(t, "Open in", [
        this.choice(t, "open-in", "Editor", "Behind every “Open in” button", [
          ["vscode", "VS Code"], ["zed", "Zed"], ["finder", "Finder"],
        ], chosenEditor(), (value) => setShared(EDITOR_KEY, value)),
      ]),
      this.group(t, "SFTP", [
        this.pref(t, "sftpFollowTerminal", "Follow focused terminal", "Host A goes to its folder"),
        this.pref(t, "sftpColorNames", "Color file names"),
        this.pref(t, "sftpDirCounts", "Visited folder counts"),
      ]),
    );
  },

  chat(t) {
    const chat = getChatConfig();
    return page(this.group(t, "Chat", [
      this.choice(t, "chat-density", "Tool calls", null, [
        ["compact", "Compact"], ["all", "All"], ["errors", "Errors"], ["zen", "Zen"],
      ], chat.toolDensity, (value, cx) => saveChat({ toolDensity: value }, cx)),
      this.choice(t, "chat-width", "Text width", null, [
        [680, "Narrow"], [780, "Default"], [920, "Wide"],
      ], chat.readingMaxWidth, (value, cx) => saveChat({ readingMaxWidth: value }, cx)),
      this.row(t, "Expand thinking", "Show the agent's reasoning from the start",
        this.toggle(t, "tendr-chat-thinking", chat.expandThinking,
          (_e, cx) => saveChat({ expandThinking: !getChatConfig().expandThinking }, cx))),
    ]));
  },
};
