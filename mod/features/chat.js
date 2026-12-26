// @ts-check
// Main-canvas Chat View shell for tendr.
// Composes dedicated modules for session lifecycle (chat-session.js), command/IO actions (chat-actions.js),
// viewport/minimap geometry (chat-minimap.js), feed cards (chat-cards.js), and pointer popups (chat-overlays.js).
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, InputState, Input } from "gpui-base";
import { panes, shared, theme, notify } from "herdr";
import { getChatConfig, loadChatConfig } from "./chat-config.js";
import { getAgentCapabilities, stripMachinePrefix } from "./chat-backend.js";
import {
  buildTurnNavItems,
  createSampleChatSession,
  findChatMatches,
  findLatestDiffCardId,
  groupChatItems,
  groupFeedByTurns,
  thinkingLevelBars,
} from "./chat-model.js";
import {
  CHAT_ACTION_KEY,
  openChatActivityOverlay,
  openChatMenuOverlay,
  openChatModelOverlay,
  openChatSessionOverlay,
} from "./chat-overlays.js";
import { chatAlpha, chatPill, renderChatActionDock, renderChatFeedItem } from "./chat-cards.js";
import {
  computeVisibleTurnIds,
  handleFeedScrollWheel,
  renderChatMinimap,
  syncMinimapViewport,
} from "./chat-minimap.js";
import {
  activeFocusTarget,
  chatState,
  closeChat,
  closeChatDetector,
  connectChatGateway,
  createChatState,
  currentChatResolution,
  initChatDetector,
  probeCodexFallback,
  syncChatDetector,
  syncChatSubscriptions,
  syncDraftForSession,
} from "./chat-session.js";
import {
  applyComposerSuggestion,
  applyModelOrEffortChange,
  attachChatFilePaths,
  handleApprovalAction,
  handlePlanAction,
  handleQuestionSubmit,
  handleRewindAction,
  handleStopTurn,
  insertQuotedIntoComposer,
  pickAndAttachChatFile,
  refreshComposerSuggestions,
  submitChatComposer,
  switchToTerminalSurface,
} from "./chat-actions.js";

export { initChatDetector, syncChatDetector, closeChatDetector, closeChat };

/** Consume one-shot actions dispatched from floating pointer popups (zero layout shift). */
function consumePopupAction(view, wantHost, cx) {
  const st = chatState(view);
  const action = /** @type {any} */ (shared(CHAT_ACTION_KEY));
  if (!action || typeof action.seq !== "number" || action.seq <= st.lastActionSeq) return;
  st.lastActionSeq = action.seq;

  if (action.type === "toggle-find") {
    st.findOpen = !st.findOpen;
    st.feedColZeroY = null;
    if (!st.findOpen) { st.findQuery = ""; st.findInput.set_value(""); }
    else st.findInput.focus?.();
  } else if (action.type === "copy-session" && action.payload) {
    try { cx.write_to_clipboard(String(action.payload)); } catch {}
    notify({ title: "Copied session id", body: String(action.payload), level: "info", timeout: 1800 });
  } else if (action.type === "copy-text" && action.payload != null) {
    const val = String(action.payload);
    try { cx.write_to_clipboard(val); } catch {}
    notify({ title: "Copied", body: val.slice(0, 80), level: "info", timeout: 1800 });
  } else if (action.type === "cite-text" && action.payload != null) {
    insertQuotedIntoComposer(view, String(action.payload), null);
  } else if (action.type === "open-rewind" && action.payload) {
    st.rewindPromptId = st.rewindPromptId === action.payload ? null : String(action.payload);
  } else if (action.type === "select-model") {
    applyModelOrEffortChange(view, "model", action.payload, cx);
  } else if (action.type === "select-effort") {
    applyModelOrEffortChange(view, "effort", action.payload, cx);
  } else if (action.type === "reconnect") {
    st.connectedHost = undefined;
    connectChatGateway(view, wantHost, cx);
  } else if (action.type === "toggle-demo") {
    if (st.demoMode) {
      st.demoMode = false;
      st.demo = null;
      st.subscribedKey = null;
      st.connectedHost = undefined;
      st.expandOverrides.clear();
      connectChatGateway(view, wantHost, cx);
    } else {
      st.demoMode = true;
      st.demo = createSampleChatSession();
      st.actionError = null;
      st.expandOverrides.clear();
      syncDraftForSession(view, st.demo.session.key);
    }
  } else if (action.type === "select-session") {
    st.pinnedSessionKey = action.payload ?? null;
    st.activeSubagentId = null;
  } else if (action.type === "select-subagent") {
    st.activeSubagentId = action.payload ?? null;
  } else if (action.type === "stop-shell" && action.payload) {
    const { session } = currentChatResolution(view);
    if (st.demoMode && st.demo) {
      const sh = st.demo.transcript.shells.find((s) => s.taskId === action.payload);
      if (sh) sh.status = "killed";
    } else if (session && st.backend?.stopBackgroundShell) {
      cx.spawn(async (c) => {
        try {
          await st.backend.stopBackgroundShell({ source: session.source, sessionId: session.sessionId, taskId: action.payload });
        } catch (err) {
          st.actionError = `Stop shell failed: ${err?.message ?? err}`;
          c.notify();
        }
      });
    }
  }
}

/** @param {any} view @param {any} cx @param {{ backend?: any }} [opts] */
export function initChat(view, cx, opts = {}) {
  const composer = TextareaState.new({ placeholder: "Message agent…", rows: 2 });
  composer.set_auto_grow?.(2, 6);
  composer.set_soft_wrap?.(true);

  const questionOtherInput = InputState.new({ placeholder: "Or type your own answer" });
  const findInput = InputState.new({ placeholder: "Find in chat…" });

  view.chat = createChatState({ backend: opts.backend, composer, questionOtherInput, findInput });

  composer.on("change", (_e, c) => {
    refreshComposerSuggestions(view, c);
    c.notify();
  });
  composer.on("submit", (_e, c) => submitChatComposer(view, c));
  findInput.on("change", (_e, c) => {
    view.chat.findQuery = findInput.value();
    c.notify();
  });

  if (cx?.spawn) {
    cx.spawn(async (c) => {
      await loadChatConfig();
      c.notify();
    });
    const host = activeFocusTarget(view).machine ?? null;
    connectChatGateway(view, host, cx);
    cx.timer?.every?.(5000, (tickCx) => {
      const st = view.chat;
      if (st && !st.demoMode && st.gatewayStatus === "offline" && !st.connectingGateway) {
        st.connectedHost = undefined;
        connectChatGateway(view, activeFocusTarget(view).machine ?? null, tickCx);
      }
    });
  }
}

/** Render the single-row top Chat header. */
function renderChatHeader(t, opts) {
  const { st, session, status, caps, wantHost, ctxPct, ctxTone, activityCount, runningActivityCount, readySessions, subagents, shells, focus } = opts;
  const ctxBarW = 48;
  const ctxFillW = ctxPct == null ? 0 : Math.max(ctxPct > 0 ? 4 : 0, Math.round((ctxBarW * ctxPct) / 100));

  return h_flex()
    .id("chat-header")
    .w_full()
    .h(36)
    .px(12)
    .gap(8)
    .items_center()
    .bg(t.background)
    .border_b(1)
    .border_color(t.border)
    .child(
      h_flex()
        .id("chat-session-title")
        .flex_1()
        .min_w(0)
        .gap(7)
        .items_center()
        .cursor_pointer()
        .on_click(() => {
          if (st.demoMode) return;
          openChatSessionOverlay({
            sessions: readySessions,
            activeKey: session?.key ?? null,
            pinnedKey: st.pinnedSessionKey,
            host: wantHost,
          });
        })
        .when(Boolean(session), (row) => row
          .child(div().size(7).rounded(4).flex_none().bg(
            status?.status === "blocked" ? t.blocked : status?.status === "working" ? t.working : t.done,
          ))
          .child(div().flex_none().text_size(12).font_semibold().text_color(t.foreground).child(caps.label))
          .child(div().flex_1().truncate().text_size(12).text_color(t.muted).child(session.title))
          .when(Boolean(wantHost && !st.demoMode), (r) => r.child(
            div().text_size(10.5).text_color(t.dim).child(wantHost),
          )))
        .when(!session, (row) => row
          .child(svg("mods/tendr/icons/chat.svg").size(14).flex_none().text_color(t.dim))
          .child(div().text_size(12).font_medium().text_color(t.muted).child(wantHost ? `Chat · ${wantHost}` : "Chat"))),
    )
    .when(Boolean(session) && ctxPct != null, (el) => el.child(
      h_flex()
        .id("chat-ctx-gauge")
        .flex_none()
        .gap(6)
        .items_center()
        .tooltip(`${ctxPct}% context left`)
        .child(
          div()
            .w(ctxBarW)
            .h(4)
            .rounded(99)
            .bg(chatAlpha(t.muted, "30"))
            .child(div().w(ctxFillW).h(4).rounded(99).bg(ctxTone)),
        )
        .child(div().text_size(11.5).font_medium().text_color(ctxTone).child(`${ctxPct}%`)),
    ))
    .when(activityCount > 0, (el) => el.child(
      div()
        .id("chat-activity-pill")
        .px(7)
        .py(3)
        .rounded(5)
        .flex_none()
        .text_size(11.5)
        .text_color(runningActivityCount > 0 ? t.working : t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .cursor_pointer()
        .on_click(() => openChatActivityOverlay({
          subagents,
          shells,
          activeSubagentId: st.activeSubagentId,
          canStopShell: Boolean(caps?.shells),
        }))
        .child(runningActivityCount > 0 ? `Agents ${runningActivityCount}/${activityCount}` : `Agents ${activityCount}`),
    ))
    .child(
      div()
        .id("chat-switch-term")
        .px(8)
        .py(3)
        .rounded(5)
        .flex_none()
        .text_size(11.5)
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .cursor_pointer()
        .on_click(() => switchToTerminalSurface(session?.paneId ?? focus.terminal, wantHost, st.demoMode))
        .child("Term"),
    )
    .child(
      div()
        .id("chat-more-btn")
        .px(7)
        .py(2)
        .rounded(5)
        .flex_none()
        .text_size(13)
        .text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .cursor_pointer()
        .on_click(() => openChatMenuOverlay({
          sessionId: session?.sessionId ?? null,
          demoMode: st.demoMode,
          findOpen: st.findOpen,
        }))
        .child("⋯"),
    );
}

/** Render the inline Find bar when toggled open. */
function renderChatFindBar(t, st, searchHits) {
  if (!st.findOpen) return null;
  return h_flex()
    .id("chat-find-bar")
    .w_full()
    .px(12)
    .py(6)
    .gap(8)
    .items_center()
    .bg(t.surface)
    .border_b(1)
    .border_color(t.border)
    .child(
      h_flex()
        .w(260)
        .h(26)
        .px(8)
        .items_center()
        .rounded(6)
        .bg(t.background)
        .border(1)
        .border_color(t.border)
        .child(Input.new(st.findInput).w_full().h_full().text_size(12).text_color(t.foreground)),
    )
    .child(div().text_size(11).text_color(t.dim).child(
      st.findQuery ? `${searchHits.length} match${searchHits.length === 1 ? "" : "es"}` : "",
    ))
    .child(div().flex_1())
    .child(div().id("chat-find-close").text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, ctxCx) => {
      st.findOpen = false;
      st.feedColZeroY = null;
      st.findQuery = "";
      st.findInput.set_value("");
      ctxCx.notify();
    }).child("Close"));
}

/** Render clean empty/offline view (no internal URL/mux leaks; honest error-log box only on error). */
function renderChatEmptyScreen(view, t, header, wantHost, readySessions) {
  const st = chatState(view);
  const title = st.gatewayStatus === "offline"
    ? "Agent bridge disconnected"
    : st.gatewayStatus === "connecting"
      ? "Connecting…"
      : "No active agent in this terminal";
  const detail = st.gatewayStatus === "offline"
    ? "Could not reach the agent service. Retry or switch to Term."
    : st.gatewayStatus === "connecting"
      ? "Checking for an active agent session…"
      : "Start Claude Code, Codex, Pi, or Antigravity in Term.";
  const errorLog = [st.gatewayError, st.actionError].filter(Boolean).join("\n").trim();

  return v_flex()
    .id("chat-root")
    .size_full()
    .bg(t.background)
    .child(header)
    .child(
      v_flex()
        .flex_1()
        .items_center()
        .justify_center()
        .p(24)
        .gap(10)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child(title))
        .child(div().max_w(440).text_size(12).text_color(t.muted).child(detail))
        .when(Boolean(errorLog), (el) => el.child(
          v_flex()
            .id("chat-empty-error")
            .w_full()
            .max_w(440)
            .px(10)
            .py(8)
            .gap(4)
            .rounded(8)
            .bg(t.surface)
            .border(1)
            .border_color(chatAlpha(t.blocked, "55"))
            .child(div().text_size(10.5).font_semibold().text_color(t.blocked).child("Error log"))
            .child(div().text_size(11.5).text_color(t.muted).child(errorLog)),
        ))
        .when(readySessions.length > 0, (el) => el.child(
          v_flex()
            .w_full()
            .max_w(400)
            .mt(4)
            .p(4)
            .gap(2)
            .rounded(8)
            .bg(t.surface)
            .children(readySessions.map((s) => h_flex()
              .id(`chat-empty-pick-${s.key}`)
              .px(8).py(6).rounded(6).gap(8).items_center()
              .hover((r) => r.bg(t.hover)).cursor_pointer()
              .on_click((_e, ctxCx) => { st.pinnedSessionKey = s.key; ctxCx.notify(); })
              .child(div().text_size(11).font_semibold().text_color(t.accent).child(getAgentCapabilities(s.source).label))
              .child(div().flex_1().truncate().text_size(12).text_color(t.foreground).child(s.title))
              .when(Boolean(s.paneId), (r) => r.child(div().text_size(10.5).text_color(t.dim).child(s.paneId))))),
        ))
        .child(
          h_flex()
            .mt(4)
            .gap(8)
            .child(chatPill(t, "chat-empty-retry", "Retry", (_e, ctxCx) => {
              st.connectedHost = undefined;
              connectChatGateway(view, wantHost, ctxCx);
            }))
            .child(chatPill(t, "chat-empty-demo", "Preview Demo", (_e, ctxCx) => {
              st.demoMode = true;
              st.demo = createSampleChatSession();
              st.actionError = null;
              st.expandOverrides.clear();
              syncDraftForSession(view, st.demo.session.key);
              ctxCx.notify();
            }, { tone: t.accent })),
        ),
    );
}

/** Render the sleek rounded bottom composer card. */
function renderChatComposerCard(view, t, opts) {
  const { st, session, caps, activePane, wantHost, modelName, effortName, thinkingBars, catalogModels, sessionOpts, handleFileDrop } = opts;
  const hasDraft = Boolean(st.composer.value().trim()) || st.attachments.length > 0;
  const modelLabel = modelName || caps.label;
  const badgeTooltip = [caps.label, modelName, effortName ? `thinking: ${effortName}` : null].filter(Boolean).join(" · ");
  const renderHarnessIcon = (size, color) => {
    const prog = activePane?.program;
    if (prog?.icon) {
      return prog.tint
        ? svg(prog.icon).size(size).flex_none().text_color(color)
        : image(prog.icon).w(size).h(size).flex_none();
    }
    return svg("mods/tendr/icons/chat.svg").size(size).flex_none().text_color(color);
  };

  return v_flex()
    .id("chat-composer-card")
    .w_full()
    .px(14)
    .pt(12)
    .pb(10)
    .gap(8)
    .rounded(16)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .shadow_sm()
    .on_drop(handleFileDrop)
    .when(st.attachments.length > 0, (card) => card.child(
      h_flex()
        .id("chat-attachments-row")
        .w_full()
        .flex_wrap()
        .gap(6)
        .children(st.attachments.map((att, idx) => h_flex()
          .id(`chat-att-${idx}`)
          .h(24)
          .px(8)
          .gap(5)
          .rounded(6)
          .items_center()
          .bg(t.raised)
          .border(1)
          .border_color(t.border)
          .child(svg("mods/workspace-chrome/file-text.svg").size(12).flex_none().text_color(t.muted))
          .child(div().max_w(180).truncate().text_size(11.5).text_color(t.foreground).child(att.name))
          .child(
            div()
              .id(`chat-att-rm-${idx}`)
              .text_size(12)
              .text_color(t.dim)
              .hover((s) => s.text_color(t.foreground))
              .cursor_pointer()
              .on_click((_e, ctxCx) => {
                st.attachments = st.attachments.filter((_, i) => i !== idx);
                ctxCx.notify();
              })
              .child("×"),
          ))),
    ))
    .child(
      div()
        .w_full()
        .min_h(36)
        .child(Textarea.new(st.composer).w_full().text_size(13.5).text_color(t.foreground)),
    )
    .child(
      h_flex()
        .w_full()
        .h(28)
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .id("chat-attach-btn")
            .size(28)
            .rounded(8)
            .flex_none()
            .items_center()
            .justify_center()
            .text_color(t.muted)
            .tooltip(st.attaching ? "Uploading file…" : "Attach file")
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .cursor_pointer()
            .on_mouse_down("left", (_e, c) => c.stop_propagation())
            .on_click((_e, ctxCx) => {
              ctxCx.spawn((c) => pickAndAttachChatFile(view, wantHost, c));
            })
            .child(
              st.attaching
                ? svg("mods/workspace-chrome/spinner.svg").size(14).text_color(t.working).spin(900)
                : svg("mods/tendr/icons/paperclip.svg").size(15),
            ),
        )
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(
              h_flex()
                .id("chat-model-badge")
                .h(28)
                .px(9)
                .gap(7)
                .rounded(14)
                .flex_none()
                .items_center()
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .tooltip(badgeTooltip)
                .on_mouse_down("left", (_e, c) => c.stop_propagation())
                .on_click((_e, c) => {
                  c.stop_propagation();
                  openChatModelOverlay({
                    source: session.source,
                    harnessLabel: caps.label,
                    harnessIcon: activePane?.program?.icon ?? null,
                    harnessTint: Boolean(activePane?.program?.tint),
                    currentModel: modelName,
                    currentEffort: effortName,
                    models: catalogModels,
                    modelApply: sessionOpts?.modelApply ?? null,
                    demoMode: st.demoMode,
                  });
                })
                .child(renderHarnessIcon(15, t.muted))
                .child(div().id("chat-model-name").flex_none().text_size(12.5).font_medium().text_color(t.foreground).child(modelLabel))
                .when(thinkingBars != null, (badge) => badge.child(
                  h_flex()
                    .id("chat-thinking-bars")
                    .flex_none()
                    .gap(2)
                    .items_end()
                    .h(13)
                    .children([4, 7, 10, 13].map((barH, idx) => div()
                      .flex_none()
                      .w(2.5)
                      .h(barH)
                      .rounded(1)
                      .bg(idx < thinkingBars ? t.foreground : chatAlpha(t.muted, "48")))),
                )),
            )
            .child(
              h_flex()
                .id("chat-send-btn")
                .size(28)
                .rounded(14)
                .flex_none()
                .items_center()
                .justify_center()
                .cursor_pointer()
                .bg(hasDraft ? t.accent : t.raised)
                .when(!hasDraft, (b) => b.border(1).border_color(t.border))
                .when(st.sending, (b) => b.opacity(0.75))
                .tooltip("Send message")
                .on_mouse_down("left", (_e, c) => c.stop_propagation())
                .on_click((_e, ctxCx) => submitChatComposer(view, ctxCx))
                .child(
                  st.sending
                    ? svg("mods/workspace-chrome/spinner.svg").size(14).text_color(t.background).spin(900)
                    : svg("mods/tendr/icons/arrow-up.svg").size(14).text_color(hasDraft ? t.background : t.dim),
                ),
            ),
        ),
    );
}

/** @param {any} view @param {any} cx */
export function renderChat(view, cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const st = chatState(view);
  const cfg = getChatConfig();
  const focus = activeFocusTarget(view);
  const wantHost = focus.machine ?? null;

  consumePopupAction(view, wantHost, cx);

  if (!st.demoMode && st.connectedHost !== wantHost) {
    connectChatGateway(view, wantHost, cx);
  }

  const { session } = currentChatResolution(view);
  const focusedPane = focus.pane ? (panes() ?? []).find((p) => p.pane === focus.pane) : null;

  // Auto-return to Term when a live agent on the focused pane exits (e.g. /quit or /exit in TUI).
  if (!st.demoMode && !st.pinnedSessionKey && focus.pane) {
    if (session) {
      st.liveAgentPaneId = focus.pane;
    } else if (st.liveAgentPaneId === focus.pane && st.gatewayStatus === "connected" && !focusedPane?.program?.agent) {
      st.liveAgentPaneId = null;
      const targetPane = focus.pane;
      cx.spawn(async () => switchToTerminalSurface(targetPane, wantHost, false));
    } else if (st.liveAgentPaneId && st.liveAgentPaneId !== focus.pane) {
      st.liveAgentPaneId = null;
    }
  }

  if (!st.demoMode && st.gatewayStatus === "connected") {
    syncChatSubscriptions(view, session, cx);
    probeCodexFallback(view, cx);
  }

  const transcript = st.demoMode && st.demo ? st.demo.transcript : st.transcript;
  const status = st.demoMode && st.demo ? st.demo.agentStatus : st.agentStatus;
  const sessionOpts = st.demoMode && st.demo ? st.demo.sessionOptions : st.sessionOptions;
  const caps = session ? getAgentCapabilities(session.source) : null;
  const combined = [...(transcript.messages ?? []), ...(st.demoMode ? [] : st.localEchoes)];
  const feedItems = groupChatItems(combined, cfg.toolDensity);
  const latestDiffId = findLatestDiffCardId(feedItems);
  const turnNav = buildTurnNavItems(transcript, combined);
  const searchHits = st.findOpen && st.findQuery ? findChatMatches(feedItems, st.findQuery) : [];
  const searchHitSet = new Set(searchHits);

  const subagents = transcript.subagents ?? [];
  const shells = transcript.shells ?? [];
  const activityCount = subagents.length + shells.length;
  const runningActivityCount = subagents.filter((a) => a.status === "running").length
    + shells.filter((s) => s.status === "running").length;

  const modelName = sessionOpts?.current?.model ?? status?.modelName ?? transcript.modelName ?? session?.model ?? null;
  const catalogModels = Array.isArray(sessionOpts?.models) ? sessionOpts.models : [];
  const modelNorm = modelName ? String(modelName).toLowerCase() : "";
  const activeCatalogModel = catalogModels.find((m) => (
    String(m?.id ?? "").toLowerCase() === modelNorm
    || String(m?.rawId ?? "").toLowerCase() === modelNorm
    || String(m?.label ?? "").toLowerCase() === modelNorm
  )) ?? catalogModels[0] ?? null;
  const catalogEffortOpt = (activeCatalogModel?.options ?? []).find((o) => o?.category === "thought_level" || o?.id === "effort");
  const effortName = sessionOpts?.current?.effort ?? status?.effort ?? catalogEffortOpt?.defaultValue ?? null;
  const thinkingBars = thinkingLevelBars(effortName);
  const ctxLeft = status?.contextRemaining ?? session?.contextRemaining ?? null;
  const ctxPct = typeof ctxLeft === "number" ? Math.max(0, Math.min(100, Math.round(ctxLeft))) : null;
  const ctxTone = ctxPct == null ? t.muted : (ctxPct <= 15 ? t.blocked : ctxPct <= 30 ? t.working : t.accent);
  const readySessions = st.sessions;
  const activePane = session
    ? panes().find((p) => (
      (session.paneId && stripMachinePrefix(p.terminal, wantHost) === session.paneId)
      || (focus.pane && p.pane === focus.pane)
    ))
    : null;

  const copyText = (text, ctxCx) => {
    try { ctxCx.write_to_clipboard(text); } catch {}
    notify({ title: "Copied", body: text.slice(0, 80), level: "info", timeout: 1800 });
  };

  const header = renderChatHeader(t, {
    st, session, status, caps, wantHost, ctxPct, ctxTone,
    activityCount, runningActivityCount, readySessions, subagents, shells, focus,
  });
  const findBar = renderChatFindBar(t, st, searchHits);

  if (!session) {
    return renderChatEmptyScreen(view, t, header, wantHost, readySessions);
  }

  const handleFileDrop = (e, ctxCx) => {
    const paths = Array.isArray(e?.paths) ? e.paths : [];
    if (paths.length === 0) return;
    ctxCx.stop_propagation();
    ctxCx.spawn((c) => attachChatFilePaths(view, paths, wantHost, c));
  };

  const turnSections = groupFeedByTurns(feedItems);
  const jumpIdx = st.jumpStartTurnId ? turnSections.findIndex((sec) => sec.id === st.jumpStartTurnId) : -1;
  const hiddenEarlierCount = jumpIdx > 0 ? jumpIdx : 0;
  const visibleSections = jumpIdx > 0 ? turnSections.slice(jumpIdx) : turnSections;

  const visibleNav = turnNav.slice(-cfg.navMaxTicks);
  const computedVisibleIds = computeVisibleTurnIds(visibleSections, st.turnHeights, st.feedScrollY, st.feedViewportH, {
    contentHeight: st.feedContentH,
  });
  const visibleTurnSet = new Set(computedVisibleIds);
  if (visibleTurnSet.size === 0 && visibleNav[0]?.id) visibleTurnSet.add(visibleNav[0].id);

  const { rail: minimapRail, previewCard: navPreviewCard } = renderChatMinimap({
    t,
    visibleNav,
    visibleTurnSet,
    hoveredNavIdx: st.hoveredNavIdx,
    focusedPromptId: st.focusedPromptId,
    canLoadOlder: Boolean(transcript.hasMore && !st.demoMode),
    onHover: (idx, hovered, ctxCx) => {
      if (hovered) {
        if (st.hoveredNavIdx !== idx) {
          st.hoveredNavIdx = idx;
          ctxCx.notify();
        }
      } else if (st.hoveredNavIdx === idx) {
        st.hoveredNavIdx = null;
        ctxCx.notify();
      }
    },
    onJump: (entry, idx, ctxCx) => {
      st.hoveredNavIdx = null;
      st.focusedPromptId = entry.id;
      st.jumpStartTurnId = idx === 0 ? null : entry.id;
      st.feedScrollY = 0;
      st.feedColZeroY = null;
      st.feedScrollEpoch += 1;
      if (!entry.loaded && !st.demoMode) {
        ctxCx.spawn(async () => { try { await st.transcriptStream?.loadUntil?.(entry.id); } catch {} });
      }
      ctxCx.notify();
    },
    onLoadOlder: (ctxCx) => {
      st.jumpStartTurnId = null;
      st.feedScrollY = 0;
      st.feedColZeroY = null;
      st.feedScrollEpoch += 1;
      ctxCx.spawn(async () => { try { await st.transcriptStream?.loadOlder(50); } catch {} });
      ctxCx.notify();
    },
  });

  return v_flex()
    .id("chat-root")
    .size_full()
    .min_w(0)
    .bg(t.background)
    .on_drop(handleFileDrop)
    .child(header)
    .when(Boolean(findBar), (el) => el.child(findBar))
    .child(
      div()
        .id("chat-feed-wrap")
        .relative()
        .flex_1()
        .min_h(0)
        .w_full()
        .child(
          v_flex()
            .id(st.feedScrollEpoch > 0 ? `chat-feed-${st.feedScrollEpoch}` : "chat-feed")
            .size_full()
            .overflow_y_scroll()
            .items_center()
            .pl(24)
            .pr(44)
            .py(14)
            .on_size_change((size, ctxCx) => {
              if (typeof size?.height === "number" && Math.abs(size.height - st.feedViewportH) >= 1) {
                st.feedViewportH = size.height;
                syncMinimapViewport(st, visibleSections, ctxCx);
              }
            })
            .child(
              v_flex()
                .id("chat-feed-col")
                .w_full()
                .max_w(cfg.readingMaxWidth)
                .gap(10)
                .on_size_change((size, ctxCx) => {
                  if (typeof size?.height === "number" && Math.abs(size.height - st.feedContentH) >= 1) {
                    st.feedContentH = size.height;
                    syncMinimapViewport(st, visibleSections, ctxCx);
                  }
                })
                .on_scroll_wheel((e, ctxCx) => handleFeedScrollWheel(st, visibleSections, e, ctxCx))
                .when(hiddenEarlierCount > 0, (el) => el.child(
                  h_flex()
                    .w_full()
                    .justify_center()
                    .pb(4)
                    .child(chatPill(t, "chat-show-earlier-turns", `↑ Show ${hiddenEarlierCount} earlier turn${hiddenEarlierCount === 1 ? "" : "s"}`, (_e, ctxCx) => {
                      st.jumpStartTurnId = null;
                      st.feedScrollY = 0;
                      st.feedColZeroY = null;
                      st.feedScrollEpoch += 1;
                      ctxCx.notify();
                    }, { ghost: true })),
                ))
                .when(transcript.status === "connecting" && feedItems.length === 0, (el) => el.child(
                  h_flex().gap(7).items_center().text_size(12).text_color(t.dim)
                    .child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900))
                    .child("Catching up…"),
                ))
                .when(Boolean(transcript.error), (el) => el.child(
                  div().p(10).rounded(7).bg(chatAlpha(t.blocked, "18")).text_size(12).text_color(t.blocked)
                    .child(`Couldn't load this chat: ${transcript.error}`),
                ))
                .when(transcript.status === "live" && feedItems.length === 0 && !transcript.error, (el) => el.child(
                  v_flex()
                    .id("chat-empty-live")
                    .py(36)
                    .gap(4)
                    .items_center()
                    .child(div().text_size(13).font_medium().text_color(t.muted).child(
                      session.sessionId ? "No messages yet" : `New ${caps.label} conversation`,
                    ))
                    .when(!session.sessionId, (box) => box.child(
                      div().text_size(11.5).text_color(t.dim).child(
                        `Send a message below to start in ${session.paneId ?? "this terminal"}.`,
                      ),
                    )),
                ))
                .children(visibleSections.map((section) => v_flex()
                  .id(`turn-${section.id}`)
                  .w_full()
                  .gap(10)
                  .on_size_change((size, ctxCx) => {
                    const prev = st.turnHeights.get(section.id);
                    if (typeof size?.height === "number" && (prev == null || Math.abs(size.height - prev) >= 1)) {
                      st.turnHeights.set(section.id, size.height);
                      syncMinimapViewport(st, visibleSections, ctxCx);
                    }
                  })
                  .children(section.items.map((item) => renderChatFeedItem(view, t, item, {
                    isHighlighted: searchHitSet.has(item.id) || (st.focusedPromptId != null && st.focusedPromptId === item.id),
                    isLatestDiff: item.id === latestDiffId,
                    expandThinking: cfg.expandThinking,
                    sessionRef: `${session.source}:${session.sessionId || session.paneId || "live"}`,
                    caps,
                    taskCatalog: transcript.taskCatalog,
                    onCopyText: copyText,
                    onReplyText: (txt, ctxCx) => insertQuotedIntoComposer(view, txt, ctxCx),
                    onCiteText: (txt, ctxCx) => insertQuotedIntoComposer(view, txt, ctxCx),
                    onRewind: (msg, restore, ctxCx) => handleRewindAction(view, msg, restore, ctxCx),
                  })))))
                .when(!st.demoMode && !session.sessionId && st.localEchoes.some((e) => e.sendState === "sent"), (el) => el.child(
                  div()
                    .id("chat-hook-wait-note")
                    .pt(6)
                    .text_size(11.5)
                    .text_color(t.dim)
                    .child("Sent to terminal — attaching live transcript…"),
                )),
            ),
        )
        .when(Boolean(navPreviewCard), (el) => el.child(navPreviewCard))
        .when(Boolean(minimapRail), (el) => el.child(minimapRail)),
    )
    .child(
      v_flex()
        .id("chat-footer")
        .w_full()
        .flex_none()
        .items_center()
        .pl(24)
        .pr(44)
        .py(10)
        .bg(t.background)
        .child(
          v_flex()
            .w_full()
            .max_w(cfg.readingMaxWidth)
            .gap(8)
            .child(renderChatActionDock(view, t, session, status, {
              onStop: (ctxCx) => handleStopTurn(view, ctxCx),
              onApproval: (d, ctxCx) => handleApprovalAction(view, d, ctxCx),
              onPlan: (idx, ctxCx) => handlePlanAction(view, idx, ctxCx),
              onQuestionSubmit: (ctxCx) => handleQuestionSubmit(view, ctxCx),
              onSwitchTerminal: () => switchToTerminalSurface(session.paneId, wantHost, st.demoMode),
            }))
            .when(st.suggestions.length > 0 && !st.activeSubagentId, (el) => el.child(
              v_flex()
                .id("chat-suggestions")
                .w_full()
                .p(5)
                .gap(2)
                .rounded(10)
                .bg(t.popover)
                .border(1)
                .border_color(t.border)
                .shadow_lg()
                .children(st.suggestions.slice(0, 8).map((item, idx) => h_flex()
                  .id(`chat-sug-${idx}`)
                  .h(30)
                  .px(10)
                  .rounded(6)
                  .gap(9)
                  .items_center()
                  .hover((r) => r.bg(t.hover))
                  .cursor_pointer()
                  .on_click((_e, ctxCx) => applyComposerSuggestion(view, item, ctxCx))
                  .child(div().text_size(12).font_semibold().text_color(t.accent).child(`${item.prefix ?? ""}${item.name}`))
                  .when(Boolean(item.description), (r) => r.child(div().flex_1().truncate().text_size(11.5).text_color(t.dim).child(item.description))))),
            ))
            .when(!st.activeSubagentId, (el) => el.child(renderChatComposerCard(view, t, {
              st, session, caps, activePane, wantHost, modelName, effortName,
              thinkingBars, catalogModels, sessionOpts, handleFileDrop,
            })))
            .when(Boolean(st.activeSubagentId), (el) => el.child(
              h_flex()
                .w_full()
                .px(10)
                .py(7)
                .rounded(8)
                .bg(t.surface)
                .items_center()
                .justify_between()
                .child(div().text_size(11.5).text_color(t.muted).child("Viewing subagent transcript (read-only)"))
                .child(chatPill(t, "chat-subagent-back", "← Back to main", (_e, ctxCx) => {
                  st.activeSubagentId = null;
                  ctxCx.notify();
                }, { active: true })),
            )),
        ),
    );
}
