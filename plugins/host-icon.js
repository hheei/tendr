// @ts-check
// The icon of a computer in the Spaces tab: its system's, or one picked by right-click › Change icon.
import { div, image, svg } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, closeOverlay, exec, notify, pickFiles, setShared, shared, theme } from "herdr";
import { HOST_EMOJI, HOST_ICONS } from "./lib/host-icons.js";
import { openPointerPopup, pointerAt } from "./lib/popup.js";

/** { [machine key]: { kind?: "icon" | "emoji" | "image", value?, color? } } */
export const HOST_ICON_KEY = "tendr.hostIcons";
const ICON_FOLDER = "host-icons"; // in the app's folder, the only place pictures are drawn from
const ICON_TABS = [["icon", "Icons"], ["emoji", "Emoji"], ["image", "Image"]];
/** @type {(`#${string}` | null)[]} */
const ICON_COLORS = [null, "#c9403a", "#cf5f1f", "#b07a1a", "#3a8550", "#2c6fd1", "#7a55c1", "#c04676", "#657080"];
const NO_COLOR = /** @type {import("gpui-kit").Color} */ ("#00000000");

const chosen = (key) => /** @type {any} */ (shared(HOST_ICON_KEY))?.[key] ?? {};

/** Changes what is chosen for a computer; null goes back to its system's icon. */
export function chooseHostIcon(key, change) {
  const { [key]: old = {}, ...rest } = /** @type {any} */ (shared(HOST_ICON_KEY) ?? {});
  const next = change && { ...old, ...change };
  if (old.kind === "image" && old.value !== next?.value) void exec("rm", ["-f", `${appHome()}/${old.value}`]).catch(() => null);
  setShared(HOST_ICON_KEY, next ? { ...rest, [key]: next } : rest);
}

/** @param {any} t @param {string} key @param {string} system the svg shown when none is picked */
export function hostIcon(t, key, system) {
  const { kind, value, color } = chosen(key);
  if (kind === "emoji") return div().w(15).flex_none().flex().justify_center().text_size(13).child(value);
  if (kind === "image") return image(value).size(15).flex_none().rounded(3);
  return svg(kind === "icon" ? `mods/tendr/icons/host/${value}.svg` : system).size(15).flex_none().text_color(color ?? t.foreground);
}

export function openHostMenu(key, event) {
  openPointerPopup({ mod: "tendr", width: 160, height: 44, props: { view: "host-menu", key, at: pointerAt(event) } }, event);
}

export function renderHostMenu({ key, at, overlay }) {
  const t = /** @type {any} */ (theme());
  return v_flex().id("tendr-host-menu").w_full().p(5).bg(t.popover).child(
    h_flex().id("host-change-icon").h(32).gap(9).px(9).items_center().rounded(7).cursor_pointer()
      .text_size(12.5).text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_click(() => {
        closeOverlay(overlay);
        openPointerPopup({ mod: "tendr", width: 292, height: 340, props: { view: "host-icon", key } }, { position: at });
      })
      .child(svg("mods/tendr/icons/host/palette.svg").size(14).flex_none().text_color(t.muted))
      .child("Change icon"),
  );
}

export function initHostIcon(view, { key }) {
  view.tab = chosen(key).kind ?? "icon";
  view.search = InputState.new({ placeholder: "Search" });
  view.search.on("change", (_e, cx) => cx.notify());
}

async function pickImage(key) {
  try {
    const [from] = await pickFiles({ prompt: "Use" }) ?? [];
    if (!from) return;
    const ending = /\.(png|jpe?g|gif|webp|svg|bmp)$/i.exec(from)?.[0];
    if (!ending) throw new Error("Choose a PNG, JPEG, GIF, WebP, BMP or SVG file.");
    const value = `${ICON_FOLDER}/${Date.now()}${ending.toLowerCase()}`; // a new name: pictures are cached by it
    await exec("mkdir", ["-p", `${appHome()}/${ICON_FOLDER}`]);
    const copied = await exec("cp", [from, `${appHome()}/${value}`]);
    if (copied.code !== 0) throw new Error(copied.stderr);
    chooseHostIcon(key, { kind: "image", value });
  } catch (error) {
    notify({ title: "Cannot use this picture", body: String(/** @type {any} */ (error)?.message ?? error), level: "error" });
  }
}

export function renderHostIcon(view, { key }) {
  const t = /** @type {any} */ (theme());
  const now = chosen(key);
  const query = view.search.value().trim().toLowerCase();
  const found = (list) => list.filter(([name, words]) => `${name} ${words}`.toLowerCase().includes(query));
  const cell = (kind, value, child) => {
    const on = now.kind === kind && now.value === value;
    return div().id(`host-icon-${value}`).size(38).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
      .bg(on ? t.selected : NO_COLOR).hover((s) => s.bg(t.hover))
      .on_click(() => chooseHostIcon(key, { kind, value }))
      .child(child);
  };
  const cells = view.tab === "icon"
    ? found(HOST_ICONS).map(([name]) => cell("icon", name, svg(`mods/tendr/icons/host/${name}.svg`).size(17).text_color(now.color ?? t.foreground)))
    : found(HOST_EMOJI).map(([emoji]) => cell("emoji", emoji, div().text_size(18).child(emoji)));
  // Any other emoji can be typed or pasted.
  if (view.tab === "emoji" && !cells.length && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(query)) {
    cells.push(cell("emoji", query, div().text_size(18).child(query)));
  }

  return v_flex().id("tendr-host-icon").w_full().h(340).bg(t.popover).text_size(12.5).text_color(t.foreground)
    .child(h_flex().h(44).flex_none().px(9).items_center().justify_between().border_b(1).border_color(t.border)
      .child(h_flex().p(2).gap(2).rounded(8).bg(t.hover).children(ICON_TABS.map(([id, label]) => (
        h_flex().id(`host-icon-tab-${id}`).h(24).px(9).items_center().rounded(6).cursor_pointer()
          .bg(view.tab === id ? t.background : NO_COLOR).text_color(view.tab === id ? t.foreground : t.muted)
          .on_click((_e, cx) => { view.tab = id; cx.notify(); })
          .child(label)))))
      .child(h_flex().id("host-icon-reset").h(26).px(8).gap(5).items_center().rounded(6).cursor_pointer()
        .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => chooseHostIcon(key, null))
        .child(svg("mods/tendr/icons/refresh.svg").size(12)).child("Reset")))
    .when(view.tab === "image", (el) => el.child(
      v_flex().flex_1().items_center().justify_center().gap(12)
        .when(now.kind === "image", (box) => box.child(image(now.value).size(72).rounded(10)))
        .child(h_flex().id("host-icon-pick").h(30).px(12).items_center().rounded(7).cursor_pointer()
          .border_1().border_color(t.border).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { cx.spawn(() => pickImage(key)); })
          .child("Choose picture…")),
    ))
    .when(view.tab !== "image", (el) => el
      .child(h_flex().h(30).mx(9).mt(8).mb(4).px(8).gap(6).flex_none().items_center().rounded(7).border_1().border_color(t.border)
        .child(svg("mods/workspace-chrome/search.svg").size(12).flex_none().text_color(t.dim))
        .child(Input.new(view.search).flex_1().min_w(0).h_full().text_size(12.5).text_color(t.foreground)))
      .child(div().id(`host-icon-list-${view.tab}`).flex_1().min_h(0).overflow_y_scroll()
        .child(h_flex().px(9).pb(6).flex_wrap().children(cells))))
    .when(view.tab === "icon", (el) => el.child(
      h_flex().h(42).flex_none().px(12).items_center().justify_between().border_t(1).border_color(t.border)
        .children(ICON_COLORS.map((color) => (
          div().id(`host-icon-color-${color ?? "none"}`).size(24).flex().items_center().justify_center().rounded_full().cursor_pointer()
            .border_2().border_color((now.color ?? null) === color ? t.dim : NO_COLOR)
            .on_click(() => chooseHostIcon(key, { color }))
            .child(div().size(16).rounded_full().bg(color ?? NO_COLOR).when(!color, (dot) => dot.border_2().border_color(t.muted)))))),
    ));
}
