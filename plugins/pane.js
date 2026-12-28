// @ts-check
// Herdr's built-in pane header mod, cloned with a hover project launcher button left of the pane controls.
import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, spaces, props, run, shared, theme, home } from "herdr";
import { launcherButton } from "./lib/launcher.js";
import { CHAT_DETECTED_KEY } from "./chat/overlays.js";
import { resolveWorkspaceAgent } from "./chat/backend.js";
import { getTendrPrefs } from "./lib/prefs.js";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

/** Derive readable header colors when a TUI program paints its own background. */
function programInk(base, background) {
  const rgb = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
  const linear = (ch) => {
    const s = ch / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const ink = (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? 0 : 255;
  const mix = (w) => /** @type {import("gpui-kit").Color} */ ("#" + rgb.map((ch) =>
    Math.round(ch + (ink - ch) * w).toString(16).padStart(2, "0")
  ).join(""));
  const foreground = mix(1);
  /** @type {Record<string, import("gpui-kit").Color>} */
  const out = {
    ...base, foreground, muted: mix(0.68), dim: mix(0.55), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
  return out;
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
  const base = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const all = panes();
  const p = /** @type {import("herdr").PaneInfo & { name?: string | null, program_background?: string | null }} */ (all.find((item) => item.pane === props()?.pane));
  if (!p) return div();
  const programBg = p.program_background;
  const t = programBg ? programInk(base, programBg) : base;
  const tabPaneCount = all.filter((item) => item.tab === p.tab).length;
  const prefs = getTendrPrefs();
  const unfocusedSplit = !p.focused && !p.zoomed && tabPaneCount > 1;
  const unfocusedTint = /** @type {import("gpui-kit").Color} */ (`${String(t.foreground).slice(0, 7)}0b`);
  const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
  const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "shell";
  const pic = icon(p.program, 14, p.focused ? t.foreground : t.dim);
  const st = p.status;
  const pane = p.pane;
  const space = spaces().find((s) => s.active);
  const detected = /** @type {any} */ (shared(CHAT_DETECTED_KEY));
  const detectedMatch = p.program?.agent && detected?.status === "connected" && (detected.host ?? null) === (space?.machine ?? null)
    ? resolveWorkspaceAgent(detected.sessions ?? [], {
      machine: space?.machine ?? null,
      terminal: p.terminal,
      pane: p.pane,
      tab: p.tab,
      cwd: p.cwd,
      app: p.app ?? p.program?.key ?? null,
    })
    : null;
  const canOpenChat = Boolean(detectedMatch);
  const showControls = Boolean(view.hovered || (prefs.paneControls === "focused" && p.focused));
  return h_flex()
    .id(`pane-head-${pane}`)
    .size_full()
    .px(10)
    .gap(8)
    .items_center()
    .when(unfocusedSplit && prefs.unfocusedHeaderTint && !programBg, (el) => el.rounded_t(10).bg(unfocusedTint))
    .text_size(12)
    .on_hover((hovered, cx) => { view.hovered = hovered; cx.notify(); })
    .on_click(() => run("pane.focus", { pane }))
    .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused || programBg ? 1 : 0.55).child(pic)))
    .child(div().flex_none().truncate().max_w(260).font_medium().text_color(unfocusedSplit ? t.muted : t.foreground).child(name))
    .when(Boolean(p.zoomed), (el) => el.child(
      h_flex()
        .id(`ph-zoomed-${pane}`)
        .flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(/** @type {import("gpui-kit").Color} */ (`${t.accent}24`))
        .text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover((s) => s.bg(/** @type {import("gpui-kit").Color} */ (`${t.accent}38`)))
        .tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${tabPaneCount} panes`),
    ))
    .child(div().flex_1().truncate().text_color(t.dim).child(prefs.showBranch && p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)))
    .when(st === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
    .when(st === "blocked", (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(/** @type {import("gpui-kit").Color} */ (`${t.blocked}26`)).text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
    .when(st === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
    .when(canOpenChat, (el) => el.child(
      h_flex()
        .id(`ph-chat-${pane}`)
        .px(7)
        .h(20)
        .gap(4)
        .flex_none()
        .items_center()
        .rounded(5)
        .text_size(11)
        .text_color(t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("pane.focus", { pane });
          run("layout.select", { stack: "main-surface", child: "chat-surface" });
        })
        .child(svg("mods/tendr/icons/chat.svg").size(12))
        .child("Chat"),
    ))
    .when(showControls, (el) => el
      .child(launcherButton(t, p))
      .child(button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
      .child(button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
      .child(button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
      .child(button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
}
