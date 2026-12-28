// @ts-check
// The icon of a computer in the Spaces tab: its system's, or one picked by right-click › Change icon.
import { div, image, svg } from "gpui-kit";
import { InputState, h_flex, v_flex } from "gpui-base";
import { appHome, closeOverlay, exec, notify, pickFiles, setShared, shared, theme } from "herdr";
import { HOST_EMOJI, HOST_ICONS } from "./lib/host-icons.js";
import { openPointerPopup, pointerAt } from "./lib/popup.js";
import { CLEAR, RADIUS, TEXT, button, field, iconButton, menu, menuHeight, menuRow, segments } from "./lib/ui.js";

/** { [machine key]: { kind?: "icon" | "emoji" | "image", value?, color? } } */
export const HOST_ICON_KEY = "tendr.hostIcons";
const ICON_FOLDER = "host-icons"; // in the app's folder, the only place pictures are drawn from
const ICON_TABS = /** @type {const} */ ([["icon", "Icons"], ["emoji", "Emoji"], ["image", "Image"]]);
/** @type {(`#${string}` | null)[]} */
const ICON_COLORS = [null, "#c9403a", "#cf5f1f", "#b07a1a", "#3a8550", "#2c6fd1", "#7a55c1", "#c04676", "#657080"];

const EMOJI = 18; // as large as the icons beside them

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
  if (kind === "emoji") return div().w(15).flex_none().flex().justify_center().text_size(TEXT.body).child(value);
  if (kind === "image") return image(value).size(15).flex_none().rounded(RADIUS.mark);
  return svg(kind === "icon" ? `mods/tendr/icons/host/${value}.svg` : system).size(15).flex_none().text_color(color ?? t.foreground);
}

export function openHostMenu(key, event) {
  openPointerPopup({ mod: "tendr", width: 160, height: menuHeight(1), props: { view: "host-menu", key, at: pointerAt(event) } }, event);
}

export function renderHostMenu({ key, at, overlay }) {
  const t = /** @type {any} */ (theme());
  return menu(t, "tendr-host-menu", [menuRow(t, "host-change-icon", "Change icon", () => {
    closeOverlay(overlay);
    openPointerPopup({ mod: "tendr", width: 292, height: 340, props: { view: "host-icon", key } }, { position: at });
  }, { icon: "mods/tendr/icons/host/palette.svg" })]);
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
  const cell = (kind, value, child) => iconButton(t, `host-icon-${value}`, child, null, () => chooseHostIcon(key, { kind, value }), {
    on: now.kind === kind && now.value === value, color: t.foreground,
  }).size(38);
  const cells = view.tab === "icon"
    ? found(HOST_ICONS).map(([name]) => cell("icon", name, svg(`mods/tendr/icons/host/${name}.svg`).size(17).text_color(now.color ?? t.foreground)))
    : found(HOST_EMOJI).map(([emoji]) => cell("emoji", emoji, div().text_size(EMOJI).child(emoji)));
  // Any other emoji can be typed or pasted.
  if (view.tab === "emoji" && !cells.length && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(query)) {
    cells.push(cell("emoji", query, div().text_size(EMOJI).child(query)));
  }

  return v_flex().id("tendr-host-icon").w_full().h(340).bg(t.popover).text_size(TEXT.body).text_color(t.foreground)
    .child(h_flex().h(44).flex_none().px(9).items_center().justify_between().border_b(1).border_color(t.border)
      .child(segments(t, "host-icon-tab", ICON_TABS, view.tab, (id, cx) => { view.tab = id; cx.notify(); }))
      .child(button(t, "host-icon-reset", "Reset", () => chooseHostIcon(key, null), { kind: "quiet", icon: "mods/tendr/icons/refresh.svg" })))
    .when(view.tab === "image", (el) => el.child(
      v_flex().flex_1().items_center().justify_center().gap(12)
        .when(now.kind === "image", (box) => box.child(image(now.value).size(72).rounded(RADIUS.card)))
        .child(button(t, "host-icon-pick", "Choose picture…", (cx) => { cx.spawn(() => pickImage(key)); })),
    ))
    .when(view.tab !== "image", (el) => el
      .child(field(t, "host-icon-search", view.search, { icon: "mods/workspace-chrome/search.svg" }).mx(9).mt(8).mb(4).flex_none())
      .child(div().id(`host-icon-list-${view.tab}`).flex_1().min_h(0).overflow_y_scroll()
        .child(h_flex().px(9).pb(6).flex_wrap().children(cells))))
    .when(view.tab === "icon", (el) => el.child(
      h_flex().h(42).flex_none().px(12).items_center().justify_between().border_t(1).border_color(t.border)
        .children(ICON_COLORS.map((color) => (
          div().id(`host-icon-color-${color ?? "none"}`).size(24).flex().items_center().justify_center().rounded_full().cursor_pointer()
            .border_2().border_color((now.color ?? null) === color ? t.dim : CLEAR)
            .on_click(() => chooseHostIcon(key, { color }))
            .child(div().size(16).rounded_full().bg(color ?? CLEAR).when(!color, (dot) => dot.border_2().border_color(t.muted)))))),
    ));
}
