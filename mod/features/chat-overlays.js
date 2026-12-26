// @ts-check
// Floating pointer popup menus & shared state keys for Chat View.
// Visual grammar matches tendr's SFTP/launcher popups and Herdr's native context menu:
// h(30), px(10), gap(9), rounded(6), 14px SVG icons, crisp borders & exact fit heights.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { closeOverlay, shared, setShared, theme } from "herdr";
import { getAgentCapabilities } from "./chat-backend.js";
import { formatDurationMs } from "./chat-model.js";
import { openPointerPopup } from "./popup.js";

export const CHAT_DETECTED_KEY = "tendr.chat.detected";
export const CHAT_ACTION_KEY = "tendr.chat.action";

/** @param {number} rows @param {number} [dividers] */
function popupHeight(rows, dividers = 0) {
  return 10 + Math.max(1, rows) * 32 + dividers * 9;
}

/** @param {string} type @param {any} [payload] */
export function dispatchChatAction(type, payload = null) {
  const prev = /** @type {any} */ (shared(CHAT_ACTION_KEY));
  const seq = (typeof prev?.seq === "number" ? prev.seq : 0) + 1;
  setShared(CHAT_ACTION_KEY, { seq, type, payload });
}

/** @param {{ sessionId?: string | null, demoMode?: boolean, findOpen?: boolean }} ctx @param {any} [event] */
export function openChatMenuOverlay(ctx, event) {
  const topRows = 1 + (ctx.sessionId ? 1 : 0);
  const bottomRows = (!ctx.demoMode ? 1 : 0) + 1;
  openPointerPopup({
    mod: "tendr",
    width: 212,
    height: popupHeight(topRows + bottomRows, 1),
    props: { view: "chat-menu", ...ctx },
  }, event);
}

/** @param {{ sessions: any[], activeKey: string | null, pinnedKey: string | null, host: string | null }} ctx @param {any} [event] */
export function openChatSessionOverlay(ctx, event) {
  const count = Math.min(8, Math.max(0, ctx.sessions?.length ?? 0));
  openPointerPopup({
    mod: "tendr",
    width: 268,
    height: Math.min(312, popupHeight(1 + count, count > 0 ? 1 : 0)),
    props: { view: "chat-session-menu", ...ctx },
  }, event);
}

/** @param {{ subagents: any[], shells: any[], activeSubagentId: string | null, canStopShell?: boolean }} ctx @param {any} [event] */
export function openChatActivityOverlay(ctx, event) {
  const subCount = ctx.subagents?.length ?? 0;
  const shellCount = ctx.shells?.length ?? 0;
  const backCount = ctx.activeSubagentId ? 1 : 0;
  const dividers = (backCount > 0 && (subCount + shellCount) > 0 ? 1 : 0) + (subCount > 0 && shellCount > 0 ? 1 : 0);
  openPointerPopup({
    mod: "tendr",
    width: 280,
    height: Math.min(340, popupHeight(backCount + subCount + shellCount, dividers)),
    props: { view: "chat-activity-menu", ...ctx },
  }, event);
}

/** @param {{ text: string, msgId?: string | null, canRewind?: boolean }} ctx @param {any} [event] */
export function openChatMessageMenuOverlay(ctx, event) {
  const rows = 3 + (ctx.canRewind ? 1 : 0);
  openPointerPopup({
    mod: "tendr",
    width: 196,
    height: popupHeight(rows, 1),
    props: { view: "chat-msg-menu", ...ctx },
  }, event);
}

/**
 * Open T3 Code–style two-column Model + Thinking Level picker popup (no harness switcher).
 * @param {{
 *   source: string,
 *   harnessLabel: string,
 *   harnessIcon?: string | null,
 *   harnessTint?: boolean,
 *   currentModel: string | null,
 *   currentEffort: string | null,
 *   models: any[],
 *   modelApply?: any,
 *   demoMode?: boolean,
 * }} ctx
 * @param {any} [event]
 */
export function openChatModelOverlay(ctx, event) {
  openPointerPopup({
    mod: "tendr",
    width: 444,
    height: 316,
    props: { view: "chat-model-menu", ...ctx },
  }, event);
}

/** @param {any} view */
export function initChatModelOverlay(view) {
  const input = InputState.new({ placeholder: "Search models…" });
  view.chatModelQuery = "";
  view.chatModelInput = input;
  input.on("change", (_e, cx) => {
    view.chatModelQuery = input.value();
    cx.notify();
  });
  try { input.focus?.(); } catch {}
}

/** @param {any} view */
export function closeChatModelOverlay(view) {
  try { view?.chatModelInput?.release?.(); } catch {}
  if (view) view.chatModelInput = null;
}

const OVERLAY_STOP = (_e, cx) => cx.stop_propagation();

/**
 * Consistent tendr menu row (matches `sftpMenuRow` & Herdr `menu/main.js`).
 * @param {Record<string, import("gpui-kit").Color>} t
 * @param {string} id
 * @param {string} iconPath
 * @param {string} label
 * @param {() => void} onClick
 * @param {{ active?: boolean, right?: string, danger?: boolean }} [opts]
 */
function chatMenuRow(t, id, iconPath, label, onClick, opts = {}) {
  return h_flex()
    .id(id)
    .w_full()
    .h(30)
    .px(10)
    .gap(9)
    .rounded(6)
    .items_center()
    .cursor_pointer()
    .text_size(12.5)
    .text_color(opts.danger ? t.ansi1 : t.foreground)
    .hover((s) => s.bg(t.hover))
    .on_mouse_down("left", OVERLAY_STOP)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      onClick();
    })
    .child(svg(iconPath).size(14).flex_none().text_color(opts.danger ? t.ansi1 : (opts.active ? t.accent : t.muted)))
    .child(div().flex_1().min_w(0).truncate().child(label))
    .when(Boolean(opts.right), (row) => row.child(
      div().flex_none().text_size(11).text_color(t.dim).child(opts.right),
    ))
    .when(Boolean(opts.active), (row) => row.child(
      svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.accent),
    ));
}

function menuDivider(t) {
  return div().mx(6).my(3).h(1).bg(t.border);
}

/** @param {any} p */
export function renderChatMenuOverlay(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const close = () => { if (p?.overlay) closeOverlay(p.overlay); };

  return v_flex()
    .id("chat-menu-popup")
    .w_full()
    .p(5)
    .gap(2)
    .bg(t.popover)
    .child(chatMenuRow(t, "cm-find", "mods/workspace-chrome/search.svg", p?.findOpen ? "Close find" : "Find in chat", () => {
      dispatchChatAction("toggle-find");
      close();
    }))
    .when(Boolean(p?.sessionId), (el) => el.child(chatMenuRow(t, "cm-copy-id", "mods/tendr/icons/copy.svg", "Copy session ID", () => {
      dispatchChatAction("copy-session", p.sessionId);
      close();
    })))
    .child(menuDivider(t))
    .when(!p?.demoMode, (el) => el.child(chatMenuRow(t, "cm-reconnect", "mods/tendr/icons/refresh.svg", "Reconnect", () => {
      dispatchChatAction("reconnect");
      close();
    })))
    .child(chatMenuRow(t, "cm-demo", "mods/tendr/icons/eye.svg", p?.demoMode ? "Exit demo" : "Preview demo", () => {
      dispatchChatAction("toggle-demo");
      close();
    }));
}

/** @param {any} p */
export function renderChatSessionOverlay(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const close = () => { if (p?.overlay) closeOverlay(p.overlay); };
  const sessions = Array.isArray(p?.sessions) ? p.sessions : [];

  return v_flex()
    .id("chat-session-popup")
    .w_full()
    .p(5)
    .gap(2)
    .bg(t.popover)
    .overflow_y_scroll()
    .child(chatMenuRow(t, "cs-follow", "mods/workspace-chrome/terminal.svg", "Follow focused terminal", () => {
      dispatchChatAction("select-session", null);
      close();
    }, { active: !p?.pinnedKey, right: p?.host ?? "local" }))
    .when(sessions.length > 0, (el) => el.child(menuDivider(t)))
    .children(sessions.map((s) => {
      const cap = getAgentCapabilities(s.source);
      return chatMenuRow(t, `cs-pick-${s.key}`, "mods/tendr/icons/chat.svg", `${cap.label} · ${s.title}`, () => {
        dispatchChatAction("select-session", s.key);
        close();
      }, { active: p?.activeKey === s.key, right: s.paneId || (s.sessionId ? "" : "new") });
    }));
}

/** @param {any} p */
export function renderChatActivityOverlay(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const close = () => { if (p?.overlay) closeOverlay(p.overlay); };
  const subagents = Array.isArray(p?.subagents) ? p.subagents : [];
  const shells = Array.isArray(p?.shells) ? p.shells : [];

  return v_flex()
    .id("chat-activity-popup")
    .w_full()
    .p(5)
    .gap(2)
    .bg(t.popover)
    .overflow_y_scroll()
    .when(Boolean(p?.activeSubagentId), (el) => el
      .child(chatMenuRow(t, "ca-back-main", "mods/workspace-chrome/chevron-left.svg", "Back to main chat", () => {
        dispatchChatAction("select-subagent", null);
        close();
      }))
      .when(subagents.length + shells.length > 0, (b) => b.child(menuDivider(t))))
    .children(subagents.map((sa, idx) => chatMenuRow(
      t,
      `ca-sub-${sa.agentId ?? idx}`,
      "mods/workspace-chrome/layers.svg",
      sa.name || sa.agentType || sa.agentId || "Subagent",
      () => {
        if (sa.agentId) dispatchChatAction("select-subagent", sa.agentId);
        close();
      },
      { active: p?.activeSubagentId === sa.agentId, right: formatDurationMs(sa.durationMs) || sa.status || "" },
    )))
    .when(subagents.length > 0 && shells.length > 0, (el) => el.child(menuDivider(t)))
    .children(shells.map((sh, idx) => h_flex()
      .id(`ca-sh-${sh.taskId ?? idx}`)
      .w_full()
      .h(30)
      .px(10)
      .gap(8)
      .rounded(6)
      .items_center()
      .text_size(12)
      .child(div().size(6).rounded(3).flex_none().bg(sh.status === "failed" ? t.blocked : sh.status === "running" ? t.working : t.done))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`$ ${sh.command || sh.description || "shell"}`))
      .when(Boolean(p?.canStopShell && sh.status === "running" && sh.taskId), (row) => row.child(
        div()
          .id(`ca-sh-stop-${sh.taskId}`)
          .px(6)
          .py(2)
          .rounded(4)
          .text_size(11)
          .text_color(t.ansi1)
          .hover((s) => s.bg(t.hover))
          .cursor_pointer()
          .on_click(() => {
            dispatchChatAction("stop-shell", sh.taskId);
            close();
          })
          .child("Stop"),
      ))));
}

/** @param {any} p */
export function renderChatMessageMenuOverlay(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const close = () => { if (p?.overlay) closeOverlay(p.overlay); };

  return v_flex()
    .id("chat-msg-popup")
    .w_full()
    .p(5)
    .gap(2)
    .bg(t.popover)
    .child(chatMenuRow(t, "cmm-copy", "mods/tendr/icons/copy.svg", "Copy", () => {
      dispatchChatAction("copy-text", String(p?.text ?? ""));
      close();
    }))
    .child(chatMenuRow(t, "cmm-cite", "mods/tendr/icons/quote.svg", "Cite in composer", () => {
      dispatchChatAction("cite-text", String(p?.text ?? ""));
      close();
    }))
    .when(Boolean(p?.canRewind && p?.msgId), (el) => el.child(chatMenuRow(t, "cmm-rewind", "mods/tendr/icons/refresh.svg", "Rewind to here", () => {
      dispatchChatAction("open-rewind", p.msgId);
      close();
    })))
    .child(menuDivider(t))
    .child(chatMenuRow(t, "cmm-find", "mods/workspace-chrome/search.svg", "Find in chat", () => {
      dispatchChatAction("toggle-find");
      close();
    }));
}

const DEFAULT_EFFORT_CHOICES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra" },
];

const EFFORT_ORDER = new Map([
  ["off", 0],
  ["none", 1],
  ["minimal", 2],
  ["low", 3],
  ["medium", 4],
  ["med", 4],
  ["normal", 4],
  ["default", 4],
  ["high", 5],
  ["extra", 6],
  ["xhigh", 6],
  ["very_high", 6],
  ["max", 7],
  ["ultra", 8],
]);

/**
 * Sort reasoning/thinking effort choices in ascending intensity order (Low → Medium → High → Extra → Max).
 * @param {any[]} choices
 */
export function sortEffortChoices(choices) {
  const list = Array.isArray(choices) ? choices.slice() : [];
  return list.sort((a, b) => {
    const ka = String(a?.value ?? a ?? "").trim().toLowerCase();
    const kb = String(b?.value ?? b ?? "").trim().toLowerCase();
    const ra = EFFORT_ORDER.has(ka) ? /** @type {number} */ (EFFORT_ORDER.get(ka)) : 50;
    const rb = EFFORT_ORDER.has(kb) ? /** @type {number} */ (EFFORT_ORDER.get(kb)) : 50;
    if (ra !== rb) return ra - rb;
    return ka.localeCompare(kb);
  });
}

/**
 * T3 Code–style two-column Model & Thinking Level picker popup (models + search left, thinking levels right).
 * @param {any} view
 * @param {any} p
 */
export function renderChatModelOverlay(view, p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const close = () => {
    try { view.chatModelInput?.release?.(); } catch {}
    if (p?.overlay) closeOverlay(p.overlay);
  };

  const currentModel = p?.currentModel ? String(p.currentModel) : null;
  const currentNorm = currentModel ? currentModel.toLowerCase() : "";
  const currentEffort = p?.currentEffort ? String(p.currentEffort).toLowerCase() : null;
  const rawModels = Array.isArray(p?.models) ? p.models : [];

  const matchesCurrent = (m) => {
    if (!currentNorm || !m) return false;
    return String(m.id ?? "").toLowerCase() === currentNorm
      || String(m.rawId ?? "").toLowerCase() === currentNorm
      || String(m.label ?? "").toLowerCase() === currentNorm;
  };

  // Ensure current custom model is visible at top only when not already represented in the catalog.
  const models = currentModel && !rawModels.some(matchesCurrent)
    ? [{ id: currentModel, rawId: currentModel, label: currentModel, options: rawModels[0]?.options ?? [] }, ...rawModels]
    : rawModels;

  const query = String(view?.chatModelQuery ?? "").trim().toLowerCase();
  const filteredModels = query
    ? models.filter((m) => `${m.label ?? ""} ${m.id ?? ""}`.toLowerCase().includes(query))
    : models;

  const activeModelObj = models.find(matchesCurrent) ?? models[0] ?? null;
  const effortOption = (activeModelObj?.options ?? []).find((o) => o?.category === "thought_level" || o?.id === "effort");
  const effortChoices = sortEffortChoices(
    Array.isArray(effortOption?.choices) && effortOption.choices.length > 0
      ? effortOption.choices
      : DEFAULT_EFFORT_CHOICES,
  );

  const renderIcon = () => {
    if (p?.harnessIcon) {
      return p.harnessTint
        ? svg(p.harnessIcon).size(14).flex_none().text_color(t.muted)
        : image(p.harnessIcon).w(14).h(14).flex_none();
    }
    return svg("mods/tendr/icons/chat.svg").size(14).flex_none().text_color(t.muted);
  };

  return h_flex()
    .id("chat-model-popup")
    .size_full()
    .bg(t.popover)
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .h_full()
        .p(6)
        .gap(5)
        .child(
          h_flex()
            .id("chat-model-search")
            .w_full()
            .h(30)
            .px(8)
            .gap(7)
            .items_center()
            .border_b(1)
            .border_color(t.border)
            .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
            .child(
              h_flex()
                .flex_1()
                .min_w(0)
                .h_full()
                .items_center()
                .child(view.chatModelInput
                  ? Input.new(view.chatModelInput).w_full().h_full().text_size(12.5).text_color(t.foreground)
                  : div().text_size(12).text_color(t.dim).child("Search models…")),
            ),
        )
        .child(
          v_flex()
            .id("chat-model-list")
            .flex_1()
            .min_h(0)
            .pb(6)
            .overflow_y_scroll()
            .gap(2)
            .when(filteredModels.length === 0, (el) => el.child(
              div().px(10).py(12).text_size(12).text_color(t.dim).child("No models available"),
            ))
            .children(filteredModels.map((m) => {
              const selected = matchesCurrent(m);
              return h_flex()
                .id(`cmm-model-${m.id}`)
                .w_full()
                .h(30)
                .px(8)
                .gap(8)
                .rounded(6)
                .items_center()
                .cursor_pointer()
                .bg(selected ? t.selected : t.popover)
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", OVERLAY_STOP)
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  dispatchChatAction("select-model", {
                    modelId: m.id,
                    label: m.label || m.id,
                    apply: p?.modelApply ?? null,
                  });
                  close();
                })
                .child(renderIcon())
                .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(m.label || m.id))
                .when(selected, (row) => row.child(
                  svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.accent),
                ));
            })),
        ),
    )
    .child(
      v_flex()
        .id("chat-effort-col")
        .w(164)
        .flex_none()
        .h_full()
        .p(6)
        .gap(5)
        .border_l(1)
        .border_color(t.border)
        .child(
          h_flex()
            .w_full()
            .h(30)
            .px(8)
            .items_center()
            .border_b(1)
            .border_color(t.border)
            .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Thinking Level")),
        )
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .overflow_y_scroll()
            .gap(2)
            .children(effortChoices.map((ch) => {
              const val = String(ch.value ?? ch).toLowerCase();
              const label = String(ch.label ?? ch.value ?? ch);
              const selected = currentEffort === val;
              return h_flex()
                .id(`cmm-effort-${val}`)
                .w_full()
                .h(30)
                .px(8)
                .rounded(6)
                .items_center()
                .justify_between()
                .cursor_pointer()
                .bg(selected ? t.selected : t.popover)
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", OVERLAY_STOP)
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  dispatchChatAction("select-effort", {
                    effort: val,
                    apply: effortOption?.apply ?? p?.modelApply ?? null,
                  });
                  close();
                })
                .child(div().text_size(12.5).text_color(t.foreground).child(label))
                .when(selected, (row) => row.child(
                  svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.accent),
                ));
            })),
        ),
    );
}
