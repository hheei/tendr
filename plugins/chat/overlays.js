// @ts-check
// Floating pointer popup menus & shared state keys for Chat View.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { closeOverlay, shared, setShared, theme } from "herdr";
import { getAgentCapabilities } from "./backend.js";
import { formatDurationMs } from "./model.js";
import { openPointerPopup } from "../lib/popup.js";
import { TEXT, button, dot, field, menu, menuHeight, menuLine, menuRow } from "../lib/ui.js";

export const CHAT_DETECTED_KEY = "tendr.chat.detected";
export const CHAT_ACTION_KEY = "tendr.chat.action";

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
    height: menuHeight(topRows + bottomRows, 1),
    props: { view: "chat-menu", ...ctx },
  }, event);
}

/** @param {{ sessions: any[], activeKey: string | null, pinnedKey: string | null, host: string | null }} ctx @param {any} [event] */
export function openChatSessionOverlay(ctx, event) {
  const count = Math.min(8, Math.max(0, ctx.sessions?.length ?? 0));
  openPointerPopup({
    mod: "tendr",
    width: 268,
    height: Math.min(312, menuHeight(1 + count, count > 0 ? 1 : 0)),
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
    height: Math.min(340, menuHeight(backCount + subCount + shellCount, dividers)),
    props: { view: "chat-activity-menu", ...ctx },
  }, event);
}

/** @param {{ text: string, msgId?: string | null, canRewind?: boolean }} ctx @param {any} [event] */
export function openChatMessageMenuOverlay(ctx, event) {
  const rows = 3 + (ctx.canRewind ? 1 : 0);
  openPointerPopup({
    mod: "tendr",
    width: 196,
    height: menuHeight(rows, 1),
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

/** A menu row that does its work, then closes the menu. */
const actionRow = (t, p, id, icon, label, act, look = {}) => menuRow(t, id, label, () => {
  act();
  if (p?.overlay) closeOverlay(p.overlay);
}, { icon, ...look });

/** @param {any} p */
export function renderChatMenuOverlay(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  return menu(t, "chat-menu-popup", [
    actionRow(t, p, "cm-find", "mods/workspace-chrome/search.svg", p?.findOpen ? "Close find" : "Find in chat", () => dispatchChatAction("toggle-find")),
    ...(p?.sessionId ? [actionRow(t, p, "cm-copy-id", "mods/tendr/icons/copy.svg", "Copy session ID", () => dispatchChatAction("copy-session", p.sessionId))] : []),
    menuLine(t),
    ...(p?.demoMode ? [] : [actionRow(t, p, "cm-reconnect", "mods/tendr/icons/refresh.svg", "Reconnect", () => dispatchChatAction("reconnect"))]),
    actionRow(t, p, "cm-demo", "mods/tendr/icons/eye.svg", p?.demoMode ? "Exit demo" : "Preview demo", () => dispatchChatAction("toggle-demo")),
  ]);
}

/** @param {any} p */
export function renderChatSessionOverlay(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const sessions = Array.isArray(p?.sessions) ? p.sessions : [];
  return menu(t, "chat-session-popup", [
    actionRow(t, p, "cs-follow", "mods/workspace-chrome/terminal.svg", "Follow focused terminal", () => dispatchChatAction("select-session", null),
      { on: !p?.pinnedKey, note: p?.host ?? "local" }),
    ...(sessions.length ? [menuLine(t)] : []),
    ...sessions.map((s) => actionRow(t, p, `cs-pick-${s.key}`, "mods/tendr/icons/chat.svg", `${getAgentCapabilities(s.source).label} · ${s.title}`,
      () => dispatchChatAction("select-session", s.key), { on: p?.activeKey === s.key, note: s.paneId || (s.sessionId ? "" : "new") })),
  ]).overflow_y_scroll();
}

/** @param {any} p */
export function renderChatActivityOverlay(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const subagents = Array.isArray(p?.subagents) ? p.subagents : [];
  const shells = Array.isArray(p?.shells) ? p.shells : [];
  return menu(t, "chat-activity-popup", [
    ...(p?.activeSubagentId ? [
      actionRow(t, p, "ca-back-main", "mods/workspace-chrome/chevron-left.svg", "Back to main chat", () => dispatchChatAction("select-subagent", null)),
      ...(subagents.length + shells.length ? [menuLine(t)] : []),
    ] : []),
    ...subagents.map((sa, idx) => actionRow(t, p, `ca-sub-${sa.agentId ?? idx}`, "mods/workspace-chrome/layers.svg",
      sa.name || sa.agentType || sa.agentId || "Subagent", () => { if (sa.agentId) dispatchChatAction("select-subagent", sa.agentId); },
      { on: p?.activeSubagentId === sa.agentId, note: formatDurationMs(sa.durationMs) || sa.status || "" })),
    ...(subagents.length && shells.length ? [menuLine(t)] : []),
    ...shells.map((sh, idx) => h_flex().id(`ca-sh-${sh.taskId ?? idx}`).w_full().h(31).px(9).gap(9).items_center()
      .child(dot(sh.status === "failed" ? t.blocked : sh.status === "running" ? t.working : t.done).mx(4))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`$ ${sh.command || sh.description || "shell"}`))
      .children(p?.canStopShell && sh.status === "running" && sh.taskId ? [button(t, `ca-sh-stop-${sh.taskId}`, "Stop", () => {
        dispatchChatAction("stop-shell", sh.taskId);
        if (p?.overlay) closeOverlay(p.overlay);
      }, { kind: "quiet", small: true, color: t.ansi1 })] : [])),
  ]).overflow_y_scroll();
}

/** @param {any} p */
export function renderChatMessageMenuOverlay(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const text = String(p?.text ?? "");
  return menu(t, "chat-msg-popup", [
    actionRow(t, p, "cmm-copy", "mods/tendr/icons/copy.svg", "Copy", () => dispatchChatAction("copy-text", text)),
    actionRow(t, p, "cmm-cite", "mods/tendr/icons/quote.svg", "Cite in composer", () => dispatchChatAction("cite-text", text)),
    ...(p?.canRewind && p?.msgId ? [actionRow(t, p, "cmm-rewind", "mods/tendr/icons/refresh.svg", "Rewind to here", () => dispatchChatAction("open-rewind", p.msgId))] : []),
    menuLine(t),
    actionRow(t, p, "cmm-find", "mods/workspace-chrome/search.svg", "Find in chat", () => dispatchChatAction("toggle-find")),
  ]);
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

  return h_flex().id("chat-model-popup").size_full().bg(t.popover).text_size(TEXT.body).text_color(t.foreground)
    .child(v_flex().flex_1().min_w(0).h_full().p(5).gap(5)
      .children(view.chatModelInput ? [field(t, "chat-model-search", view.chatModelInput, { icon: "mods/workspace-chrome/search.svg" }).flex_none()] : [])
      .child(v_flex().id("chat-model-list").flex_1().min_h(0).overflow_y_scroll()
        .children(filteredModels.length ? filteredModels.map((m) => menuRow(t, `cmm-model-${m.id}`, m.label || m.id, () => {
          dispatchChatAction("select-model", { modelId: m.id, label: m.label || m.id, apply: p?.modelApply ?? null });
          close();
        }, { icon: renderIcon(), on: matchesCurrent(m) }).flex_none())
          : [div().px(9).py(8).text_size(TEXT.small).text_color(t.dim).child("No models available")])))
    .child(v_flex().id("chat-effort-col").w(164).flex_none().h_full().p(5).gap(5).border_l(1).border_color(t.border)
      .child(h_flex().h(28).px(9).flex_none().items_center().text_size(TEXT.small).text_color(t.dim).child("Thinking Level"))
      .child(v_flex().id("chat-effort-list").flex_1().min_h(0).overflow_y_scroll()
        .children(effortChoices.map((ch) => {
          const val = String(ch.value ?? ch).toLowerCase();
          return menuRow(t, `cmm-effort-${val}`, String(ch.label ?? ch.value ?? ch), () => {
            dispatchChatAction("select-effort", { effort: val, apply: effortOption?.apply ?? p?.modelApply ?? null });
            close();
          }, { on: currentEffort === val });
        }))));
}
