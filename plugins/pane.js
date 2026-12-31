// @ts-check
import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, spaces, props, run, shared, theme, home } from "herdr";
import { launcherButton } from "./lib/launcher.js";
import { CHAT_DETECTED_KEY } from "./chat/overlays.js";
import { resolveWorkspaceAgent } from "./chat/backend.js";
import { getTendrPrefs } from "./lib/prefs.js";
import { TEXT, button, iconButton, statusMark, tag, tint } from "./lib/ui.js";

/** @type {Map<string, Record<string, import("gpui-kit").Color>>} */
const INK_CACHE = new Map();

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function programInk(base, background) {
  const key = `${base.background}:${base.foreground}:${background}`;
  const hit = INK_CACHE.get(key);
  if (hit) return hit;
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
  if (INK_CACHE.size >= 32) INK_CACHE.clear();
  INK_CACHE.set(key, out);
  return out;
}

const control = (t, id, name, command, args) => iconButton(t, id, `mods/pane/${name}.svg`, null, () => run(command, args), { size: 20, color: t.dim });

export function initPane(view) {
  view.hovered = false;
}

export function renderPane(view, _cx) {
  const base = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const paneId = props()?.pane;
  const all = panes();
  let p = null;
  for (const item of all) {
    if (item.pane === paneId) { p = item; break; }
  }
  if (!p) return div();
  const typedPane = /** @type {import("herdr").PaneInfo & { name?: string | null, program_background?: string | null }} */ (p);
  let tabPaneCount = 0;
  for (const item of all) {
    if (item.tab === typedPane.tab) tabPaneCount += 1;
  }
  const programBg = typedPane.program_background;
  const t = programBg ? programInk(base, programBg) : base;
  const prefs = getTendrPrefs();
  const unfocusedSplit = !typedPane.focused && !typedPane.zoomed && tabPaneCount > 1;
  const unfocusedTint = tint(t.foreground, "0b");
  const title = typedPane.title && typedPane.title !== typedPane.terminal && !/^t\d+$/.test(typedPane.title) ? typedPane.title : null;
  const name = typedPane.name || ((typedPane.program?.agent || typedPane.program?.shell) && typedPane.program.name) || title || typedPane.program?.name || "shell";
  const pic = icon(typedPane.program, 14, typedPane.focused ? t.foreground : t.dim);
  const st = typedPane.status;
  const pane = typedPane.pane;
  let canOpenChat = false;
  if (typedPane.program?.agent) {
    const detected = /** @type {any} */ (shared(CHAT_DETECTED_KEY));
    if (detected?.status === "connected") {
      const space = spaces().find((s) => s.active);
      if ((detected.host ?? null) === (space?.machine ?? null)) {
        canOpenChat = Boolean(resolveWorkspaceAgent(detected.sessions ?? [], {
          machine: space?.machine ?? null,
          terminal: typedPane.terminal,
          pane: typedPane.pane,
          tab: typedPane.tab,
          cwd: typedPane.cwd,
          app: typedPane.app ?? typedPane.program?.key ?? null,
        }));
      }
    }
  }
  const showControls = Boolean(view.hovered || (prefs.paneControls === "focused" && typedPane.focused));
  return h_flex()
    .id(`pane-head-${pane}`)
    .size_full()
    .px(10)
    .gap(8)
    .items_center()
    .when(unfocusedSplit && prefs.unfocusedHeaderTint && !programBg, (el) => el.bg(unfocusedTint))
    .text_size(TEXT.small)
    .on_hover((hovered, cx) => { view.hovered = hovered; cx.notify(); })
    .on_click(() => run("pane.focus", { pane }))
    .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(typedPane.focused || programBg ? 1 : 0.55).child(pic)))
    .child(div().flex_none().truncate().max_w(260).font_medium().text_color(unfocusedSplit ? t.muted : t.foreground).child(name))
    .when(Boolean(typedPane.zoomed), (el) => el.child(
      tag(t.accent, `Zoomed · ${tabPaneCount} panes`).id(`ph-zoomed-${pane}`).cursor_pointer().tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); }),
    ))
    .child(div().flex_1().truncate().text_color(t.dim).child(prefs.showBranch && typedPane.branch ? `${folder(typedPane.cwd)} · ${typedPane.branch}` : folder(typedPane.cwd)))
    .children(st === "blocked" ? [tag(t.blocked, "Needs you")] : statusMark(t, st))
    .when(canOpenChat, (el) => el.child(button(t, `ph-chat-${pane}`, "Chat", () => {
      run("pane.focus", { pane });
      run("layout.select", { stack: "main-surface", child: "chat-surface" });
    }, { kind: "quiet", small: true, icon: "mods/tendr/icons/chat.svg" })))
    .child(h_flex().id(`ph-controls-${pane}`).flex_none().gap(2).items_center()
      .opacity(showControls ? 1 : 0).transition("opacity", { duration: 100, easing: "ease-out" })
      .when(showControls, (el) => el
        .child(launcherButton(t, typedPane))
        .child(control(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(control(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(control(t, `ph-z-${pane}`, typedPane.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(control(t, `ph-x-${pane}`, "close", "pane.close", { pane }))));
}
