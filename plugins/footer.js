// @ts-check
// The full-width bar at the bottom of the window.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, keys, run, spaces, theme, updates, window } from "herdr";
import { openPointerPopup } from "./lib/popup.js";

function formatPaletteHint() {
  const mac = window()?.platform === "macos";
  const allKeys = typeof keys === "function" ? (keys() ?? []) : [];
  const binding = allKeys.find((k) => k.section === "global" && k.action === "app.palette");
  const raw = binding?.keys;
  if (!raw) return mac ? "⌘⇧P commands" : "Ctrl⇧P commands";
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", secondary: "⌘", cmd: "⌘", ctrl: "⌃" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", secondary: "Ctrl", cmd: "Super", ctrl: "Ctrl" };
  const parts = String(raw).split(/\s+/)[0].split("-").filter(Boolean);
  const formatted = parts.map((p) => labels[p.toLowerCase()] ?? p.toUpperCase()).join(mac ? "" : " ");
  return formatted ? `${formatted}  commands` : "commands";
}

/** Unified full-width bottom footer: host switcher, git branch, agents status, Settings, and palette. */
export function renderFooter() {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const space = spaces().find((s) => s.active);
  const machine = space?.machine ?? null;
  const label = machine ?? "This computer";
  const agentList = typeof agents === "function" ? (agents() ?? []) : [];
  const needs = agentList.filter((a) => a.status === "blocked").length;
  const stop = (_e, cx) => cx.stop_propagation();
  const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
  const iconBtn = (id, glyph, tip, onClick) => h_flex()
    .id(id).size(24).flex_none().items_center().justify_center().rounded(6)
    .text_color(t.dim)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer().tooltip(tip)
    .on_mouse_down("left", stop)
    .on_click(onClick)
    .child(glyph);

  const openMachines = () => openPointerPopup({
    mod: "sheet-side",
    width: 220,
    height: 320,
    props: { menu: "machines" },
  });
  const u = /** @type {any} */ (typeof updates === "function" ? updates() : null);
  const hasUpdate = Boolean(u?.app?.ready || (u?.app?.available && !(u?.mode === "auto" && u?.app?.downloading)));

  const nativeSettingsBtn = iconBtn("sheet-settings", icon("settings", 14), "Settings", () => run("app.settings"))
    .relative()
    .when(hasUpdate, (el) => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)));

  return h_flex()
    .id("tendr-footer")
    .size_full().px(6).gap(14).items_center().bg(t.canvas)
    .text_size(11.8).text_color(t.muted)
    .child(
      h_flex()
        .id("sheet-machines")
        .h(22).px(7).gap(6).flex_none().items_center().rounded(6)
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .cursor_pointer()
        .tooltip("Switch or manage machines")
        .on_mouse_down("left", stop)
        .on_click(openMachines)
        .child(icon(machine ? "server" : "monitor", 13))
        .child(div().max_w(160).truncate().child(label))
        .child(icon("chevron-down", 11)),
    )
    .when(Boolean(space?.branch), (el) => el.child(
      h_flex().gap(5).flex_none().items_center().text_color(t.muted)
        .child(icon("branch", 12.5))
        .child(div().max_w(150).truncate().child(space.branch)),
    ))
    .child(
      h_flex().gap(6).flex_none().items_center().text_color(t.muted)
        .child(div().size(6).rounded_full().bg(needs > 0 ? t.blocked : t.dim))
        .child(`${agentList.length} ${agentList.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, (rowEl) => rowEl.child(
          div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`),
        )),
    )
    .child(div().flex_1())
    .child(
      h_flex().gap(3).flex_none().items_center()
        .child(nativeSettingsBtn)
        .child(
          div()
            .id("palette")
            .h(22).px(7).ml(4).flex().items_center().rounded(6)
            .text_color(t.dim).cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", stop)
            .on_click(() => run("app.palette"))
            .child(formatPaletteHint()),
        ),
    );
}
