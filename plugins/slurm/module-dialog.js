// @ts-check
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, notify, openOverlay, props, settings, theme, window } from "herdr";
import { baseName, hostLabel } from "../lib/hosts.js";
import { openFileOpenerButton } from "../lib/launcher.js";
import {
  RADIUS, TEXT, dot, iconButton, spinner, windowFrame, windowLights,
} from "../lib/ui.js";
import { fetchModuleShow } from "./ops.js";

const mono = () => String(settings()?.font_family || "Menlo");

/** @param {import("./model.js").SlurmModule} mod */
export function openSlurmModuleDialog(mod) {
  return openOverlay({
    mod: "tendr",
    kind: "window",
    native: true,
    key: `tendr-slurm-mod:${mod.host ?? "local"}:${mod.fullName}`,
    title: mod.fullName,
    traffic_light_y: 14,
    width: 720,
    height: 520,
    props: { view: "slurm-module-dialog", mod },
  });
}

function loadModuleDetail(view, cx, { force = false } = {}) {
  const mod = view.mod;
  if (!mod || view.closed) return;
  const seq = ++view.seq;
  view.loading = true;
  view.error = null;
  cx.notify();
  cx.spawn(async (context) => {
    try {
      const detail = await fetchModuleShow(mod.host, mod.fullName, { root: mod.root || "", force });
      if (view.closed || view.seq !== seq) return;
      view.detail = detail;
    } catch (err) {
      if (view.closed || view.seq !== seq) return;
      view.error = String(/** @type {any} */ (err)?.message ?? err);
    } finally {
      if (!view.closed && view.seq === seq) {
        view.loading = false;
        context.notify();
      }
    }
  });
}

export function initSlurmModuleDialog(view, cx) {
  const p = /** @type {{ mod?: import("./model.js").SlurmModule, overlay?: string }} */ (props() ?? {});
  view.mod = p.mod ? { ...p.mod } : null;
  view.overlayId = p.overlay ?? null;
  view.closed = false;
  view.overClose = false;
  view.handle = cx.focus_handle();
  view.handle.focus();
  view.seq = 0;
  view.loading = false;
  view.error = null;
  view.detail = null;
  if (view.mod) loadModuleDetail(view, cx);
}

export function closeSlurmModuleDialog(view) {
  view.closed = true;
}

export function renderSlurmModuleDialog(view, p, _cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const mod = view.mod ?? p?.mod;
  const overlayId = p?.overlay ?? view.overlayId ?? null;
  const close = () => {
    view.closed = true;
    if (overlayId) closeOverlay(overlayId);
  };
  const lights = windowLights(t, "slurm-mod-close", Boolean(view.overClose), (hovered, context) => {
    view.overClose = hovered;
    context.notify();
  }, close, {
    size: 12, gap: 7, emptyBg: t.hover, emptyBorder: t.border, label: "Close",
    native: Boolean((p?.native ?? props()?.native) && window()?.platform === "macos"),
  });

  if (!mod) {
    return windowFrame(t, "slurm-module-dialog")
      .child(h_flex().h(40).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border)
        .child(lights)
        .child(div().font_semibold().child("Module")))
      .child(div().p(20).text_size(TEXT.small).text_color(t.muted).child("No module selected."));
  }

  const loadCmd = `module load ${mod.fullName}`;
  const detail = view.detail;
  const filePath = detail?.filePath || (mod.root ? `${mod.root.replace(/\/+$/, "")}/${mod.fullName}` : "");

  const copyText = (c, title, text) => {
    try { c.write_to_clipboard(text); } catch {}
    notify({ title, body: text, level: "info", timeout: 1800 });
  };

  const infoRows = [
    { key: "command", value: loadCmd, mono: true },
    { key: "source", value: filePath || mod.root || "—", mono: true },
    mod.isDefault ? { key: "default", value: "Yes", color: t.accent } : null,
    detail?.whatis?.length ? { key: "description", value: detail.whatis.join("; ") } : null,
    detail?.prereqs?.length ? { key: "prereq", value: detail.prereqs.join(", "), mono: true } : null,
    detail?.conflicts?.length ? { key: "conflict", value: detail.conflicts.join(", "), mono: true, color: t.ansi3 } : null,
  ].filter(Boolean);

  const card = v_flex().flex_none().rounded(RADIUS.card).overflow_hidden().border_1().border_color(t.input).bg(t.popover)
    .children(infoRows.map((r, i) => h_flex().px(14).py(9).gap(14).items_start().text_size(TEXT.small)
      .when(i > 0, (el) => el.border_t(1).border_color(t.border))
      .child(div().w(88).flex_none().text_color(t.muted).child(r.key))
      .child(div().flex_1().min_w(0).when(Boolean(r.mono), (el) => el.font_family(mono()).text_size(TEXT.tiny))
        .text_color(r.color ?? t.foreground).child(r.value || "—"))));

  let showBox;
  if (view.loading && !detail) {
    showBox = h_flex().p(14).gap(8).items_center().text_size(TEXT.small).text_color(t.muted)
      .child(spinner(t.muted, 13)).child("Loading…");
  } else if (view.error) {
    showBox = div().p(14).text_size(TEXT.small).text_color(t.ansi1).child(view.error);
  } else {
    showBox = div().id("slurm-mod-show-body").flex_1().min_h(0).overflow_y_scrollbar().px(14).py(12)
      .rounded(RADIUS.card).border_1().border_color(t.border).bg(t.background)
      .font_family(mono()).text_size(TEXT.tiny).line_height("18px").text_color(t.foreground)
      .child(detail?.raw || "(no output)");
  }

  return windowFrame(t, "slurm-module-dialog")
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key === "escape") {
        context.stop_propagation();
        close();
      } else if (e.key === "r" && !e.modifiers?.platform && !e.modifiers?.control) {
        context.stop_propagation();
        loadModuleDetail(view, context, { force: true });
      }
    })
    .child(h_flex().id("slurm-mod-dlg-header").h(42).flex_none().pl(14).pr(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(lights)
      .child(div().w(4).flex_none())
      .child(dot(mod.isDefault ? t.accent : t.muted, 6))
      .child(div().flex_none().max_w(320).truncate().font_semibold().child(mod.fullName))
      .child(div().flex_none().text_size(TEXT.small).text_color(t.muted).child(hostLabel(mod.host)))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.tiny).text_color(t.dim).child(mod.rootLabel || ""))
      .when(Boolean(filePath), (el) => el.child(iconButton(t, "slurm-mod-copy-path", "mods/tendr/icons/copy.svg", "Copy path", (c) => copyText(c, "Copied path", filePath), { size: 24 })))
      .when(Boolean(filePath), (el) => el.child(openFileOpenerButton(t, { id: "slurm-mod-open", host: mod.host, path: filePath, name: baseName(filePath) || mod.fullName, size: 24 })))
      .child(iconButton(t, "slurm-mod-refresh", view.loading ? spinner(t.muted, 11) : "mods/tendr/icons/refresh.svg", "Refresh", (c) => loadModuleDetail(view, c, { force: true }), { size: 24 })))
    .child(v_flex().flex_1().min_h(0).px(18).py(14).gap(12)
      .child(card)
      .child(div().flex_1().min_h(0).flex().flex_col().child(showBox)));
}
