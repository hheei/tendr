// @ts-check
// Tendr Plugin Settings floating window — styled to match Herdr's native Settings UI.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import {
  agents, appHome, closeOverlay, keys, layout, layoutOptions, notify, openOverlay, props, readTextFile,
  run, setShared, shared, spaces, theme, updates, window, writeTextFile,
} from "herdr";
import { getTendrPrefs, setTendrPrefs } from "../lib/prefs.js";
import { EDITOR_KEY, chosenEditor } from "../lib/launcher.js";
import { getChatConfig, loadChatConfig, setChatConfig } from "./chat/config.js";
import { openPointerPopup } from "../lib/popup.js";

export const SETTINGS_OVERLAY_KEY = "tendr.settingsOverlay";
const TRANSPARENT = /** @type {import("gpui-kit").Color} */ ("#00000000");

const SECTIONS = [
  { id: "panes", title: "Panes", icon: "mods/tendr/icons/layout.svg" },
  { id: "sftp", title: "SFTP", icon: "mods/tendr/icons/sftp.svg" },
  { id: "chat", title: "Chat", icon: "mods/tendr/icons/chat.svg" },
];

function settingsFilePath() {
  return `${appHome()}/settings.json`;
}

function chatConfigPath() {
  return `${appHome()}/tendr-chat.json`;
}

async function loadPersonSettings(view) {
  try {
    view.raw = await readTextFile(settingsFilePath());
    const parsed = view.raw ? JSON.parse(view.raw) : {};
    view.broken = !parsed || typeof parsed !== "object" || Array.isArray(parsed);
    view.person = view.broken ? {} : parsed;
  } catch {
    view.person = {};
    view.broken = true;
  }
}

async function savePersonSettings(view, edit) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let next;
    try {
      await loadPersonSettings(view);
      if (view.broken) return { title: "settings.json has errors: fix it first" };
      next = JSON.parse(JSON.stringify(view.person));
      edit(next);
    } catch (e) {
      return { title: "Cannot read settings.json", body: String(e?.message ?? e) };
    }
    try {
      await writeTextFile(settingsFilePath(), JSON.stringify(next, null, 2) + "\n", view.raw);
      view.person = next;
      view.raw = JSON.stringify(next, null, 2) + "\n";
      return null;
    } catch (e) {
      lastErr = e;
    }
  }
  return { title: "Not saved to settings.json", body: String(lastErr?.message ?? lastErr) };
}

function changePerson(view, edit, cx) {
  cx.spawn(async (context) => {
    const failed = await savePersonSettings(view, edit);
    if (failed) notify({ ...failed, level: "error" });
    context.notify();
  });
}

function changeLayoutOption(view, key, value, cx) {
  const layoutName = /** @type {string} */ (shared("layout") || "tendr");
  const prevAll = view.person?.layouts && typeof view.person.layouts === "object" && !Array.isArray(view.person.layouts)
    ? view.person.layouts
    : {};
  const prevLayout = prevAll[layoutName] && typeof prevAll[layoutName] === "object" && !Array.isArray(prevAll[layoutName])
    ? prevAll[layoutName]
    : {};
  view.person = { ...view.person, layouts: { ...prevAll, [layoutName]: { ...prevLayout, [key]: value } } };
  cx.notify();
  changePerson(view, (p) => {
    const all = p.layouts && typeof p.layouts === "object" && !Array.isArray(p.layouts) ? p.layouts : {};
    const cur = all[layoutName] && typeof all[layoutName] === "object" && !Array.isArray(all[layoutName])
      ? all[layoutName]
      : {};
    p.layouts = { ...all, [layoutName]: { ...cur, [key]: value } };
  }, cx);
}

function persistChatConfig(patch, cx) {
  const next = setChatConfig(patch);
  cx.spawn(async (context) => {
    try {
      const prev = await readTextFile(chatConfigPath()).catch(() => null);
      await writeTextFile(chatConfigPath(), JSON.stringify(next, null, 2) + "\n", prev);
    } catch (e) {
      notify({ title: "Cannot save tendr-chat.json", body: String(e?.message ?? e), level: "error" });
    }
    context.notify();
  });
}

export function initSettings(view, cx) {
  const p = /** @type {any} */ (props()) || {};
  view.overlayId = p.overlay ?? null;
  if (view.overlayId) setShared(SETTINGS_OVERLAY_KEY, view.overlayId);
  view.section = SECTIONS.some((s) => s.id === p.section) ? p.section : "panes";
  view.person = {};
  view.raw = null;
  view.broken = false;
  view.handle = cx.focus_handle();
  view.handle.focus();
  cx.spawn(async (context) => {
    await loadPersonSettings(view);
    await loadChatConfig();
    context.notify();
  });
}

export function closeSettings(view) {
  const overlayId = /** @type {any} */ (props())?.overlay ?? view.overlayId ?? null;
  if (overlayId && shared(SETTINGS_OVERLAY_KEY) === overlayId) {
    setShared(SETTINGS_OVERLAY_KEY, null);
  }
}

// --- Native Herdr Settings UI primitives ------------------------------------

function heading(t, text, count) {
  return h_flex()
    .items_center().gap(6).px(2).pb(8)
    .text_size(13).font_semibold().text_color(t.foreground)
    .child(text)
    .when(count !== undefined, (el) => el.child(div().text_color(t.muted).font_medium().child(String(count))));
}

function caption(t, text) {
  return div().px(2).pt(8).text_size(12).line_height("17px").text_color(t.muted).child(text);
}

function rows(t, list) {
  return v_flex().w_full().children(list.map((r, i) => (i ? r.border_t(1).border_color(t.border) : r)));
}

function card(t, list) {
  return rows(t, list).rounded(11).border_1().border_color(t.border).bg(t.surface);
}

function group(t, title, list, note, count) {
  return v_flex().w_full()
    .child(heading(t, title, count))
    .child(card(t, list))
    .when(Boolean(note), (el) => el.child(caption(t, note)));
}

function row(t, title, about, control) {
  return h_flex()
    .w_full().min_h(52).px(16).py(12).gap(12).items_center().flex_wrap()
    .child(
      v_flex()
        .flex_grow(1).flex_basis(140).min_w(0).gap(3)
        .child(div().text_size(13.5).text_color(t.foreground).child(title))
        .when(Boolean(about), (el) => el.child(div().text_size(12).line_height("17px").text_color(t.muted).child(about))),
    )
    .child(div().flex_none().max_w_full().child(control));
}

function toggle(t, id, on, onClick) {
  return div()
    .id(id)
    .w(36).h(20).rounded(10).p(2).cursor_pointer()
    .bg(on ? t.accent : t.hover)
    .flex()
    .when(on, (el) => el.justify_end())
    .on_click(onClick)
    .child(div().w(16).h(16).rounded(8).bg(on ? t.accent_foreground : t.muted));
}

function segmented(t, id, options, current, select) {
  return h_flex()
    .p(2).gap(2).rounded(8).border_1().border_color(t.border).bg(t.background)
    .children(
      options.map(([value, label], idx) =>
        div()
          .id(`${id}-${idx}`)
          .px(11).py(4).rounded(6).text_size(12.5).cursor_pointer()
          .when(current === value, (el) => el.bg(t.raised).text_color(t.foreground).border_1().border_color(t.border))
          .when(current !== value, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
          .on_click((_e, context) => select(value, context))
          .child(label),
      ),
    );
}

// --- Section Renderers ------------------------------------------------------

function readLayoutOpt(view, key, fallback) {
  const layoutName = /** @type {string} */ (shared("layout") || "tendr");
  const optimistic = view.person?.layouts?.[layoutName]?.[key];
  if (optimistic !== undefined) return optimistic;
  const active = /** @type {Record<string, any>} */ (typeof layoutOptions === "function" ? layoutOptions() : null);
  if (active && Object.hasOwn(active, key)) return active[key];
  const decl = /** @type {any} */ (layout())?.options?.[key];
  return decl?.default ?? fallback;
}

function renderPanesSection(view, t) {
  const prefs = getTendrPrefs();
  const veil = readLayoutOpt(view, "pane_veil", "medium");
  const gap = readLayoutOpt(view, "pane_gap", "6");
  const focusBorder = readLayoutOpt(view, "pane_focus", "off");
  const launcher = chosenEditor();

  return v_flex().w_full().gap(24)
    .child(group(t, "Split Panes", [
      row(
        t,
        "Inactive pane dimming",
        "Fade unfocused panes when a tab is split so the active pane stands out.",
        segmented(t, "ts-veil", [
          ["off", "Off"],
          ["subtle", "Subtle"],
          ["medium", "Medium"],
          ["strong", "Strong"],
        ], veil, (val, context) => changeLayoutOption(view, "pane_veil", val, context)),
      ),
      row(
        t,
        "Pane gap",
        "Space between split terminal cards.",
        segmented(t, "ts-gap", [
          ["0", "0"],
          ["4", "4"],
          ["6", "6"],
          ["10", "10"],
        ], gap, (val, context) => changeLayoutOption(view, "pane_gap", val, context)),
      ),
      row(
        t,
        "Focus border",
        "Border drawn around the active split pane.",
        segmented(t, "ts-focus", [
          ["off", "Off"],
          ["subtle", "Subtle"],
          ["accent", "Accent"],
        ], focusBorder, (val, context) => changeLayoutOption(view, "pane_focus", val, context)),
      ),
    ], "Saved under layouts.tendr in settings.json and mirrored in Herdr's Settings → Look."))
    .child(group(t, "Pane Header", [
      row(
        t,
        "Action icons",
        "Show split, zoom, and close icons subtly on the focused pane (Rex-style) or only on header hover.",
        segmented(t, "ts-pane-ctrl", [
          ["focused", "Focused + Hover"],
          ["hover", "Hover only"],
        ], prefs.paneControls, (val, context) => {
          setTendrPrefs({ paneControls: val });
          context.notify();
        }),
      ),
      row(
        t,
        "Lighter unfocused header",
        "Subtly lift unfocused split pane headers to separate them from the focused pane.",
        toggle(t, "ts-unfocused-tint", prefs.unfocusedHeaderTint, (_e, context) => {
          setTendrPrefs({ unfocusedHeaderTint: !prefs.unfocusedHeaderTint });
          context.notify();
        }),
      ),
      row(
        t,
        "Show Git branch",
        "Append the active branch next to the working directory in the pane header.",
        toggle(t, "ts-branch", prefs.showBranch, (_e, context) => {
          setTendrPrefs({ showBranch: !prefs.showBranch });
          context.notify();
        }),
      ),
      row(
        t,
        "Open in",
        "The app used by every “Open in” button and menu: pane headers, Files, and SFTP.",
        segmented(t, "ts-launcher", [
          ["vscode", "VS Code"],
          ["zed", "Zed"],
          ["finder", "Finder"],
        ], launcher, (val, context) => {
          setShared(EDITOR_KEY, val);
          context.notify();
        }),
      ),
    ]));
}

function renderSftpSection(t) {
  const prefs = getTendrPrefs();
  return v_flex().w_full().gap(24)
    .child(group(t, "Navigation", [
      row(
        t,
        "Follow focused terminal",
        "Automatically navigate Host A when the focused terminal changes working directory.",
        toggle(t, "ts-sftp-follow", prefs.sftpFollowTerminal, (_e, context) => {
          setTendrPrefs({ sftpFollowTerminal: !prefs.sftpFollowTerminal });
          context.notify();
        }),
      ),
    ]))
    .child(group(t, "File List", [
      row(
        t,
        "ls --color filenames",
        "Color directories, executables, symlinks, archives, and media using your theme's ANSI palette.",
        toggle(t, "ts-sftp-ls", prefs.sftpLsColors, (_e, context) => {
          setTendrPrefs({ sftpLsColors: !prefs.sftpLsColors });
          context.notify();
        }),
      ),
      row(
        t,
        "Visited folder counts",
        "Show cached entry counts on previously opened folders (Yazi-style, zero extra SSH calls).",
        toggle(t, "ts-sftp-counts", prefs.sftpDirCounts, (_e, context) => {
          setTendrPrefs({ sftpDirCounts: !prefs.sftpDirCounts });
          context.notify();
        }),
      ),
    ]))
    .child(group(t, "Previews", [
      row(
        t,
        "Open structures in 3D",
        "Show POSCAR, XYZ, CIF and the like as atoms you can turn right away. Off: as text first. The button above the preview switches.",
        toggle(t, "ts-structures-3d", prefs.structures3d, (_e, context) => {
          setTendrPrefs({ structures3d: !prefs.structures3d });
          context.notify();
        }),
      ),
    ]));
}

function renderChatSection(t) {
  const cfg = getChatConfig();
  return v_flex().w_full().gap(24)
    .child(group(t, "Chat View", [
      row(
        t,
        "Tool density",
        "How much tool call detail appears in the Chat View transcript.",
        segmented(t, "ts-chat-density", [
          ["compact", "Compact"],
          ["all", "All"],
          ["errors", "Errors"],
          ["zen", "Zen"],
        ], cfg.toolDensity, (val, context) => persistChatConfig({ toolDensity: val }, context)),
      ),
      row(
        t,
        "Expand thinking by default",
        "Keep agent reasoning blocks open automatically instead of collapsed.",
        toggle(t, "ts-chat-think", cfg.expandThinking, (_e, context) => {
          persistChatConfig({ expandThinking: !cfg.expandThinking }, context);
        }),
      ),
      row(
        t,
        "Reading column width",
        "Maximum text column width inside Chat View.",
        segmented(t, "ts-chat-width", [
          [680, "Narrow"],
          [780, "Default"],
          [920, "Wide"],
        ], cfg.readingMaxWidth, (val, context) => persistChatConfig({ readingMaxWidth: val }, context)),
      ),
    ], "Saved to ~/.config/herdr-app/tendr-chat.json."));
}

export function toggleTendrSettings() {
  const existing = /** @type {string | null} */ (shared(SETTINGS_OVERLAY_KEY) ?? null);
  if (existing) {
    closeOverlay(existing);
    setShared(SETTINGS_OVERLAY_KEY, null);
    return;
  }
  const id = openOverlay({
    mod: "tendr",
    kind: "dialog",
    key: "tendr-settings",
    width: 880,
    height: 580,
    props: { view: "settings" },
  });
  setShared(SETTINGS_OVERLAY_KEY, id);
}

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

/** Unified full-width bottom footer: host switcher, git branch, agents status, Settings, Tendr Settings, and palette. */
export function renderFooter() {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const space = spaces().find((s) => s.active);
  const machine = space?.machine ?? null;
  const label = machine ?? "This computer";
  const agentList = typeof agents === "function" ? (agents() ?? []) : [];
  const needs = agentList.filter((a) => a.status === "blocked").length;
  const stop = (_e, cx) => cx.stop_propagation();
  const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
  const iconBtn = (id, glyph, tip, onClick, active = false) => h_flex()
    .id(id).size(24).flex_none().items_center().justify_center().rounded(6)
    .bg(active ? t.selected : TRANSPARENT)
    .text_color(active ? t.foreground : t.dim)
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
  const tendrOn = Boolean(shared(SETTINGS_OVERLAY_KEY));

  const nativeSettingsBtn = iconBtn("sheet-settings", icon("settings", 14), "Settings", () => run("app.settings"))
    .relative()
    .when(hasUpdate, (el) => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)));
  const tendrSettingsBtn = iconBtn(
    "panel-settings",
    svg("mods/tendr/icons/plugin-settings.svg").size(14).flex_none(),
    "Tendr Settings",
    toggleTendrSettings,
    tendrOn,
  );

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
        .child(tendrSettingsBtn)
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

export function renderSettings(view, _cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const overlayId = /** @type {any} */ (props())?.overlay ?? view.overlayId ?? null;
  if (overlayId) view.overlayId = overlayId;

  const closeSelf = () => {
    if (overlayId) {
      setShared(SETTINGS_OVERLAY_KEY, null);
      closeOverlay(overlayId);
    }
  };

  const nav = v_flex()
    .min_h_full().p(10).gap(2)
    .child(
      h_flex().px(10).pt(6).pb(12).gap(8).items_center()
        .child(div().text_size(16).font_semibold().text_color(t.foreground).child("Tendr"))
        .child(div().px(6).py(1).rounded(5).bg(t.hover).text_size(10.5).font_medium().text_color(t.muted).child("Plugin")),
    )
    .children(
      SECTIONS.map((s) => {
        const on = s.id === view.section;
        return h_flex()
          .id(`ts-s-${s.id}`)
          .gap(10).px(10).py(7).items_center().rounded(7).cursor_pointer()
          .bg(on ? t.raised : TRANSPARENT)
          .hover((st) => st.bg(t.hover))
          .on_click((_e, context) => {
            view.section = s.id;
            view.handle.focus();
            context.notify();
          })
          .child(svg(s.icon).size(15).flex_none().text_color(on ? t.accent : t.dim))
          .child(div().flex_1().text_size(13.5).text_color(on ? t.foreground : t.muted).child(s.title));
      }),
    );

  const bodyContent = view.section === "panes"
    ? renderPanesSection(view, t)
    : view.section === "sftp"
      ? renderSftpSection(t)
      : renderChatSection(t);

  return div()
    .id("tendr-settings")
    .flex().flex_row().items_stretch()
    .size_full().min_h(0)
    .text_color(t.foreground)
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key === "escape") {
        context.stop_propagation();
        closeSelf();
      }
    })
    .child(
      div()
        .id("ts-nav")
        .flex_none().w(190).h_full().min_h(0)
        .border_r(1).border_color(t.border)
        .overflow_y_scrollbar()
        .child(nav),
    )
    .child(
      div()
        .relative().flex_1().min_w(0).h_full().min_h(0)
        .child(
          div()
            .id("ts-body")
            .size_full().overflow_y_scroll()
            .child(div().px(26).py(22).child(bodyContent)),
        )
        .child(Scrollbar.vertical("ts-body").mode("always").absolute().inset_0()),
    );
}
