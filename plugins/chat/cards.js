// @ts-check
// Flat, low-noise Chat message & action components (no nested box-in-box clutter).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { getAgentCapabilities } from "./backend.js";
import { openChatMessageMenuOverlay } from "./overlays.js";
import { RADIUS, TEXT, button, dot, field, iconButton, spinner, stop, tint } from "../lib/ui.js";
import {
  extractTaskChecklist,
  extractToolDiff,
  formatDurationMs,
  formatShortTime,
  toolInputOf,
  toolNameOf,
  toolResultOf,
  toolStateOf,
  toolTargetSummary,
} from "./model.js";

/** @typedef {Record<string, import("gpui-kit").Color>} ChatTheme */

/** @param {ChatTheme} t @param {"running" | "error" | "done"} state */
export const chatStatusDot = (t, state) => state === "running" ? spinner(t.working) : dot(state === "error" ? t.blocked : t.done);

/** Whether a card is open. */
const fold = (t, open) => svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim);

/**
 * Unwrap MCP / Pi tool content-block arrays (`[{ type: "text", text: "..." }]`) into readable text.
 * @param {any} result
 * @returns {string}
 */
export function formatToolResultText(result) {
  if (result == null) return "";
  const unwrapBlocks = (arr) => {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    if (!arr.every((item) => item && typeof item === "object" && typeof item.text === "string")) return null;
    return arr.map((item) => item.text).join("\n").trim();
  };
  if (typeof result === "string") {
    const trimmed = result.trim();
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const unwrapped = unwrapBlocks(JSON.parse(trimmed));
        if (unwrapped != null) return unwrapped;
      } catch {}
    }
    return trimmed;
  }
  const direct = unwrapBlocks(result);
  if (direct != null) return direct;
  if (typeof result === "object" && Array.isArray(result.content)) {
    const nested = unwrapBlocks(result.content);
    if (nested != null) return nested;
  }
  return JSON.stringify(result, null, 2);
}

/** Escape plain text for `TextView.html(...)` so code/diff/output stays literal and drag-selectable. */
function escapeHtmlText(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Render literal single- or multi-line selectable text using GPUI's native `TextView.html`.
 * @param {string} id
 * @param {string} text
 * @param {{ block?: boolean }} [opts]
 */
function selectableText(id, text, opts = {}) {
  const escaped = escapeHtmlText(text);
  const html = opts.block
    ? `<pre>${escaped}</pre>`
    : `<span>${escaped.replace(/\n/g, "<br/>")}</span>`;
  return TextView.html(id, html).scrollable(false).selectable(true);
}

/**
 * Flat interior body for an expanded tool call — NO nested bordered containers.
 * Content is natively drag-selectable and stops left mouse-down propagation so selection never collapses the card.
 * @param {ChatTheme} t
 * @param {any} msg
 * @param {{ onCopyText: (text: string, cx: any) => void }} actions
 */
function renderToolBody(t, msg, actions) {
  const diff = extractToolDiff(msg);
  const input = toolInputOf(msg);
  const result = toolResultOf(msg);
  const state = toolStateOf(msg);
  const name = toolNameOf(msg);
  const isReadLike = /^(read|read_file|view_file|glob|grep|ls|list_dir)$/i.test(name);
  const cmdStr = typeof input === "object" && input ? (input.command ?? input.cmd ?? null) : null;
  const codeStr = !cmdStr && typeof input === "object" && input && typeof input.code === "string" ? input.code.trim() : null;
  const resultText = formatToolResultText(result);

  // Keep diffs clean: show diff lines directly; only show result text on error or when there is no diff.
  const showResult = Boolean(resultText) && (state === "error" || (diff.length === 0 && !isReadLike));
  const showReadSummary = isReadLike && Boolean(resultText) && state !== "error";

  return v_flex()
    .id(`tool-body-${msg.id}`)
    .w_full()
    .gap(6)
    .pt(6)
    .pl(13)
    .border_t(1)
    .border_color(tint(t.border, "66"))
    .on_mouse_down("left", stop)
    .when(Boolean(cmdStr || codeStr), (el) => {
      const displaySnippet = cmdStr ? `$ ${cmdStr}` : String(codeStr).slice(0, 600);
      const copyPayload = String(cmdStr || codeStr);
      return el.child(
        h_flex()
          .id(`tool-cmd-${msg.id}`)
          .w_full()
          .gap(8)
          .items_start()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_size(TEXT.small)
              .text_color(t.muted)
              .child(selectableText(`tv-cmd-${msg.id}`, displaySnippet)),
          )
          .child(
            iconButton(t, `copy-cmd-${msg.id}`, "mods/tendr/icons/copy.svg", "Copy", (cx) => actions.onCopyText(copyPayload, cx), { size: 20, color: t.dim }),
          ),
      );
    })
    .when(diff.length > 0, (el) => el.child(
      v_flex()
        .w_full()
        .gap(1)
        .py(2)
        .text_size(TEXT.small)
        .children(diff.map((line, idx) => h_flex()
          .id(`diff-${msg.id}-${idx}`)
          .px(6)
          .py(1)
          .gap(6)
          .rounded(RADIUS.mark)
          .bg(line.kind === "add" ? tint(t.done, "18") : line.kind === "del" ? tint(t.blocked, "18") : t.surface)
          .child(div().w(10).flex_none().text_color(line.kind === "add" ? t.done : line.kind === "del" ? t.blocked : t.dim)
            .child(line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_color(line.kind === "add" ? t.done : line.kind === "del" ? t.blocked : t.muted)
              .child(selectableText(`tv-diff-${msg.id}-${idx}`, line.text)),
          ))),
    ))
    .when(showReadSummary, (el) => el.child(
      div()
        .w_full()
        .text_size(TEXT.tiny)
        .text_color(t.dim)
        .child(selectableText(`tv-read-${msg.id}`, resultText.split("\n")[0].slice(0, 140))),
    ))
    .when(showResult, (el) => el.child(
      div()
        .id(`tool-out-${msg.id}`)
        .w_full()
        .px(9)
        .py(6)
        .rounded(RADIUS.control)
        .bg(t.background)
        .text_size(TEXT.tiny)
        .text_color(state === "error" ? t.blocked : t.muted)
        .child(selectableText(`tv-out-${msg.id}`, resultText.slice(0, 1200))),
    ));
}

/**
 * Render one grouped feed item inside the centered reading column.
 * @param {any} view
 * @param {ChatTheme} t
 * @param {any} item
 * @param {{
 *   isHighlighted: boolean,
 *   isLatestDiff: boolean,
 *   expandThinking: boolean,
 *   sessionRef?: string,
 *   caps: ReturnType<typeof getAgentCapabilities>,
 *   taskCatalog: any,
 *   onCopyText: (text: string, cx: any) => void,
 *   onReplyText: (text: string, cx: any) => void,
 *   onCiteText: (text: string, cx: any) => void,
 *   onRewind: (msg: any, restore: "conversation" | "code-and-conversation", cx: any) => void,
 * }} ctx
 */
export function renderChatFeedItem(view, t, item, ctx) {
  const st = view.chat;
  const isCardOpen = (key, defaultOpen = false) => (
    st.expandOverrides.has(key) ? st.expandOverrides.get(key) : defaultOpen
  );
  const toggleCard = (key, defaultOpen = false) => (_e, cx) => {
    st.expandOverrides.set(key, !isCardOpen(key, defaultOpen));
    cx.notify();
  };

  if (item.kind === "user-text") {
    const body = String(item.displayText ?? item.text ?? "");
    const isShellCmd = body.startsWith("!") && body.length > 1;
    const rewindOpen = st.rewindPromptId === item.id;
    const isSending = Boolean(item.localEcho && item.sendState !== "sent");
    const timeLabel = formatShortTime(item.createdAt);
    return v_flex()
      .id(`msg-${item.id}`)
      .w_full()
      .items_end()
      .gap(4)
      .child(
        div()
          .id(`msg-bubble-${item.id}`)
          .max_w("82%")
          .px(12)
          .py(8)
          .rounded(RADIUS.card)
          .bg(t.raised)
          .when(isSending, (el) => el.opacity(0.72))
          .when(ctx.isHighlighted, (el) => el.border(1).border_color(t.accent))
          .text_size(TEXT.body)
          .text_color(t.foreground)
          .on_mouse_down("right", (e, cx) => {
            cx.stop_propagation();
            openChatMessageMenuOverlay({
              text: body,
              msgId: item.id,
              canRewind: Boolean(!item.localEcho && ctx.caps.rewind && !st.activeSubagentId),
            }, e);
          })
          .child(body),
      )
      .child(
        h_flex()
          .id(`msg-meta-${item.id}`)
          .px(2)
          .gap(4)
          .items_center()
          .justify_end()
          .text_size(TEXT.tiny)
          .text_color(t.dim)
          .when(isSending, (row) => row.child("Sending…"))
          .when(!isSending && Boolean(timeLabel), (row) => row.child(div().mr(2).child(timeLabel)))
          .when(!item.localEcho, (row) => row
            .child(iconButton(t, `copy-u-${item.id}`, "mods/tendr/icons/copy.svg", "Copy prompt", (cx) => ctx.onCopyText(body, cx), { size: 24, color: t.dim }))
            .child(iconButton(t, `link-u-${item.id}`, "mods/tendr/icons/link.svg", "Copy prompt link", (cx) => {
              const ref = ctx.sessionRef ? `${ctx.sessionRef}#${item.id}` : item.id;
              ctx.onCopyText(ref, cx);
            }, { size: 24, color: t.dim })))
          .when(!item.localEcho && ctx.caps.rewind && !st.activeSubagentId, (row) => row.child(
            iconButton(t, `rewind-u-${item.id}`, "mods/tendr/icons/refresh.svg", "Rewind to here", (cx) => {
              st.rewindPromptId = rewindOpen ? null : item.id;
              cx.notify();
            }, { size: 24, color: t.dim, on: rewindOpen }),
          )),
      )
      .when(rewindOpen, (el) => el.child(
        h_flex()
          .id(`rewind-confirm-${item.id}`)
          .px(8)
          .py(4)
          .rounded(RADIUS.control)
          .bg(t.surface)
          .gap(8)
          .items_center()
          .child(div().text_size(TEXT.tiny).text_color(t.muted).child("Rewind:"))
          .child(button(t, `rw-conv-${item.id}`, "Conversation", (cx) => ctx.onRewind(item, "conversation", cx), { small: true }))
          .child(button(t, `rw-code-${item.id}`, "Code & chat", (cx) => ctx.onRewind(item, "code-and-conversation", cx), { small: true, color: t.blocked }))
          .child(button(t, `rw-cancel-${item.id}`, "Cancel", (cx) => { st.rewindPromptId = null; cx.notify(); }, { kind: "quiet", small: true })),
      ));
  }

  if (item.kind === "agent-text") {
    // In /v2/transcripts, thinking-only frames arrive as `{ kind: "agent-text", isThinking: true, text: "..." }`.
    const isThinkingOnly = Boolean(item.isThinking && !item.thinking);
    const thinkingText = isThinkingOnly ? String(item.text ?? "") : String(item.thinking ?? "");
    const replyText = isThinkingOnly ? "" : String(item.text ?? "");
    const thinkingPreview = thinkingText
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean)
      ?.replace(/^\*\*|\*\*$/g, "")
      .trim() ?? "";
    const thinkKey = `think:${item.id}`;
    const thinkOpen = isCardOpen(thinkKey, ctx.expandThinking);
    return v_flex()
      .id(`msg-${item.id}`)
      .w_full()
      .gap(6)
      .when(ctx.isHighlighted, (el) => el.pl(8).border_l(2).border_color(t.accent))
      .when(Boolean(thinkingText), (el) => el.child(
        v_flex()
          .id(`think-wrap-${item.id}`)
          .pl(10)
          .py(2)
          .border_l(2)
          .border_color(t.border)
          .gap(4)
          .child(
            h_flex()
              .id(`btn-${thinkKey}`)
              .gap(6)
              .items_center()
              .cursor_pointer()
              .text_size(TEXT.small)
              .text_color(t.dim)
              .hover((s) => s.text_color(t.muted))
              .on_click(toggleCard(thinkKey, ctx.expandThinking))
              .child(svg("mods/tendr/icons/brain.svg").size(13).flex_none().text_color(t.dim))
              .when(thinkOpen, (row) => row.child("Thought"))
              .when(!thinkOpen, (row) => row.child(
                div().flex_1().min_w(0).truncate().child(thinkingPreview || "Thought"),
              )),
          )
          .when(thinkOpen, (box) => box.child(
            div()
              .id(`think-body-${item.id}`)
              .w_full()
              .text_size(TEXT.small)
              .text_color(t.muted)
              .on_mouse_down("left", stop)
              .child(TextView.markdown(`md-think-${item.id}`, thinkingText).selectable(true)),
          )),
      ))
      .when(Boolean(replyText), (el) => el.child(
        v_flex()
          .w_full()
          .gap(3)
          .child(
            div()
              .id(`msg-reply-${item.id}`)
              .w_full()
              .text_size(TEXT.body)
              .text_color(t.foreground)
              .on_mouse_down("right", (e, cx) => {
                cx.stop_propagation();
                openChatMessageMenuOverlay({ text: replyText, msgId: item.id, canRewind: false }, e);
              })
              .child(TextView.markdown(`md-${item.id}`, replyText).selectable(true)),
          )
          .child(
            h_flex()
              .id(`msg-actions-${item.id}`)
              .gap(4)
              .items_center()
              .text_size(TEXT.tiny)
              .text_color(t.dim)
              .child(iconButton(t, `copy-a-${item.id}`, "mods/tendr/icons/copy.svg", "Copy response", (cx) => ctx.onCopyText(replyText, cx), { size: 24, color: t.dim }))
              .child(iconButton(t, `reply-a-${item.id}`, "mods/tendr/icons/reply.svg", "Reply to this response", (cx) => ctx.onReplyText(replyText, cx), { size: 24, color: t.dim }))
              .when(Boolean(formatShortTime(item.createdAt)), (row) => row.child(
                div().ml(4).child(formatShortTime(item.createdAt)),
              )),
          ),
      ));
  }

  if (item.kind === "task-card") {
    const entries = extractTaskChecklist(item, ctx.taskCatalog);
    const doneCount = entries.filter((e) => e.status === "completed").length;
    const open = isCardOpen(item.id, true);
    return v_flex()
      .id(`card-${item.id}`)
      .w_full()
      .pl(10)
      .py(3)
      .border_l(2)
      .border_color(ctx.isHighlighted ? t.accent : t.border)
      .gap(4)
      .child(
        h_flex()
          .id(`hdr-${item.id}`)
          .gap(6)
          .items_center()
          .cursor_pointer()
          .on_click(toggleCard(item.id, true))
          .child(div().text_size(TEXT.small).font_medium().text_color(t.muted).child(`Tasks · ${doneCount}/${entries.length}`))
          .child(fold(t, open)),
      )
      .when(open && entries.length > 0, (el) => el.child(
        v_flex()
          .gap(3)
          .children(entries.map((entry, idx) => {
            const mark = entry.status === "completed" ? "✓" : entry.status === "in_progress" ? "◐" : entry.status === "skipped" ? "⊘" : "○";
            const color = entry.status === "completed" ? t.done : entry.status === "in_progress" ? t.working : t.dim;
            return h_flex()
              .id(`task-${item.id}-${idx}`)
              .gap(7)
              .items_center()
              .text_size(TEXT.small)
              .child(div().w(13).flex_none().text_color(color).child(mark))
              .child(div().flex_1().text_color(entry.status === "completed" ? t.dim : t.foreground)
                .child(entry.status === "skipped" ? `${entry.label} (skipped)` : entry.label));
          })),
      ));
  }

  if (item.kind === "file-group" || item.kind === "bash-group") {
    const defaultOpen = item.kind === "file-group" && ctx.isLatestDiff;
    const open = isCardOpen(item.id, defaultOpen);
    const label = item.kind === "file-group"
      ? `${item.calls.length} files`
      : `${item.calls.length} commands`;
    const preview = item.calls.map((c) => `${toolNameOf(c)} ${toolTargetSummary(c)}`.trim()).join(" · ");
    const hasDiffStats = (item.additions ?? 0) > 0 || (item.deletions ?? 0) > 0;
    return v_flex()
      .id(`card-${item.id}`)
      .w_full()
      .px(10)
      .py(7)
      .rounded(RADIUS.card)
      .bg(t.surface)
      .border(1)
      .border_color(ctx.isHighlighted ? t.accent : (item.state === "error" ? tint(t.blocked, "66") : t.border))
      .gap(6)
      .child(
        h_flex()
          .id(`hdr-${item.id}`)
          .gap(7)
          .items_center()
          .cursor_pointer()
          .on_click(toggleCard(item.id, defaultOpen))
          .child(chatStatusDot(t, item.state))
          .child(div().text_size(TEXT.small).font_medium().text_color(t.foreground).child(label))
          .child(div().flex_1().truncate().text_size(TEXT.tiny).text_color(t.dim).child(preview))
          .when(hasDiffStats, (row) => row
            .child(div().text_size(TEXT.tiny).text_color(t.done).child(`+${item.additions}`))
            .child(div().text_size(TEXT.tiny).text_color(t.blocked).child(`-${item.deletions}`)))
          .child(fold(t, open)),
      )
      .when(open, (el) => el.child(
        v_flex()
          .gap(6)
          .pt(6)
          .border_t(1)
          .border_color(t.border)
          .on_mouse_down("left", stop)
          .children(item.calls.map((call) => v_flex()
            .id(`sub-${call.id}`)
            .gap(3)
            .child(
              h_flex()
                .gap(7)
                .items_center()
                .text_size(TEXT.small)
                .child(chatStatusDot(t, toolStateOf(call)))
                .child(div().flex_none().font_medium().text_color(t.muted).child(toolNameOf(call)))
                .child(div().flex_1().min_w(0).text_color(t.foreground).child(selectableText(`tv-sub-${call.id}`, toolTargetSummary(call)))),
            )
            .child(renderToolBody(t, call, { onCopyText: ctx.onCopyText })))),
      ));
  }

  if (item.kind === "tool-call") {
    const defaultOpen = ctx.isLatestDiff;
    const open = isCardOpen(item.id, defaultOpen);
    const state = toolStateOf(item);
    return v_flex()
      .id(`card-${item.id}`)
      .w_full()
      .px(10)
      .py(6)
      .rounded(RADIUS.card)
      .bg(t.surface)
      .border(1)
      .border_color(ctx.isHighlighted ? t.accent : (state === "error" ? tint(t.blocked, "66") : t.border))
      .gap(5)
      .child(
        h_flex()
          .id(`hdr-${item.id}`)
          .gap(7)
          .items_center()
          .cursor_pointer()
          .on_click(toggleCard(item.id, defaultOpen))
          .child(chatStatusDot(t, state))
          .child(div().text_size(TEXT.small).font_medium().text_color(t.muted).child(toolNameOf(item)))
          .child(div().flex_1().truncate().text_size(TEXT.small).text_color(t.foreground).child(toolTargetSummary(item)))
          .child(fold(t, open)),
      )
      .when(open, (el) => el.child(renderToolBody(t, item, { onCopyText: ctx.onCopyText })));
  }

  if (item.kind === "task-notification") {
    const summary = String(item.summary ?? item.text ?? "Background task update");
    return h_flex()
      .id(`msg-${item.id}`)
      .pl(10)
      .py(2)
      .border_l(2)
      .border_color(t.accent)
      .text_size(TEXT.small)
      .text_color(t.muted)
      .child(summary);
  }

  if (item.kind === "turn-marker") {
    const raw = String(item.marker ?? item.text ?? "");
    const label = raw === "interrupted"
      ? "— interrupted —"
      : raw === "compacted"
        ? "— conversation compacted —"
        : raw;
    return h_flex()
      .id(`msg-${item.id}`)
      .w_full()
      .py(4)
      .gap(10)
      .items_center()
      .child(div().flex_1().h(1).bg(t.border))
      .child(div().text_size(TEXT.tiny).text_color(t.dim).child(label))
      .child(div().flex_1().h(1).bg(t.border));
  }

  if (item.kind === "turn-footer") {
    const dur = formatDurationMs(item.durationMs);
    const parts = [];
    if (dur) parts.push(`Brewed for ${dur}`);
    if (item.recap) parts.push(item.recap);
    return div()
      .id(`msg-${item.id}`)
      .text_size(TEXT.tiny)
      .text_color(t.dim)
      .child(parts.join(" · ") || "Turn completed");
  }

  return div();
}

/**
 * Sticky action dock directly above Composer (Working, Approval, Plan, Question).
 * @param {any} view
 * @param {ChatTheme} t
 * @param {any} session
 * @param {any} status
 * @param {{
 *   onStop: (cx: any) => void,
 *   onApproval: (decision: "approve" | "deny", cx: any) => void,
 *   onPlan: (optionIndex: number, cx: any) => void,
 *   onQuestionSubmit: (cx: any) => void,
 *   onSwitchTerminal: () => void,
 * }} handlers
 */
export function renderChatActionDock(view, t, session, status, handlers) {
  const st = view.chat;
  const caps = getAgentCapabilities(session.source);
  const approval = status?.pendingApproval ?? null;
  const planMenu = status?.planMenu ?? null;
  const prompt = status?.pendingPrompt?.kind === "question" ? status.pendingPrompt : null;
  const isWorking = status?.status === "working";
  const workingLine = st.interrupting
    ? "Interrupting…"
    : (status?.ephemeral?.lines?.at(-1) ?? "Working…");

  return v_flex()
    .w_full()
    .gap(6)
    .when(Boolean(st.actionError), (el) => el.child(
      h_flex()
        .id("chat-action-error")
        .w_full()
        .px(10)
        .py(6)
        .rounded(RADIUS.control)
        .bg(tint(t.blocked, "18"))
        .gap(8)
        .items_center()
        .child(div().flex_1().text_size(TEXT.small).text_color(t.blocked).child(st.actionError))
        .child(iconButton(t, "chat-err-dismiss", "mods/pane/close.svg", "Dismiss", (cx) => { st.actionError = null; cx.notify(); }, { size: 20 })),
    ))
    .when(Boolean(isWorking || st.interrupting), (el) => el.child(
      h_flex()
        .id("chat-working-row")
        .px(10)
        .py(6)
        .rounded(RADIUS.card)
        .bg(t.surface)
        .gap(8)
        .items_center()
        .child(spinner(t.working))
        .child(div().flex_1().truncate().text_size(TEXT.small).text_color(t.muted).child(workingLine))
        .child(button(t, "chat-stop-btn", st.interrupting ? "Interrupting…" : "Stop", (cx) => handlers.onStop(cx), {
          small: true,
          color: t.blocked,
          disabled: st.actionBusy || st.interrupting,
        })),
    ))
    .when(Boolean(approval), (el) => el.child(
      v_flex()
        .id("chat-approval-bar")
        .px(10)
        .py(7)
        .rounded(RADIUS.card)
        .bg(t.surface)
        .border_l(2)
        .border_color(t.blocked)
        .gap(6)
        .child(
          h_flex()
            .id("chat-approval-summary")
            .gap(8)
            .items_center()
            .cursor_pointer()
            .on_click((_e, cx) => { st.approvalExpanded = !st.approvalExpanded; cx.notify(); })
            .child(div().text_size(TEXT.small).font_semibold().text_color(t.blocked).child(approval.title || approval.toolName || "Approval"))
            .child(div().flex_1().truncate().text_size(TEXT.small).text_color(t.foreground).child(approval.message || ""))
            .when(caps.approvals, (row) => row
              .child(button(t, "chat-approve-btn", "Approve", (cx) => handlers.onApproval("approve", cx), { kind: "primary", small: true, disabled: st.actionBusy }))
              .child(button(t, "chat-deny-btn", "Deny", (cx) => handlers.onApproval("deny", cx), { small: true, color: t.blocked, disabled: st.actionBusy })))
            .when(!caps.approvals, (row) => row
              .child(button(t, "chat-approval-term", "Open Term", () => handlers.onSwitchTerminal(), { small: true }))),
        )
        .when(Boolean(st.approvalExpanded), (el2) => el2.child(
          v_flex()
            .id("chat-approval-detail")
            .pt(5)
            .border_t(1)
            .border_color(t.border)
            .gap(3)
            .child(div().text_size(TEXT.small).text_color(t.foreground).child(approval.message || "(no command details)"))
            .child(div().text_size(TEXT.tiny).text_color(t.dim).child(
              caps.approvals ? "verified keys → real pane" : "answer in terminal",
            )),
        )),
    ))
    .when(Boolean(planMenu), (el) => el.child(
      v_flex()
        .id("chat-plan-card")
        .p(10)
        .rounded(RADIUS.card)
        .bg(t.surface)
        .border_l(2)
        .border_color(t.accent)
        .gap(6)
        .child(div().text_size(TEXT.small).font_semibold().text_color(t.foreground).child(planMenu.title || "Plan approval"))
        .when(caps.plans, (box) => box.child(
          h_flex()
            .flex_wrap()
            .gap(6)
            .children((planMenu.options ?? []).map((opt, idx) =>
              button(t, `chat-plan-opt-${idx}`, `${idx + 1}. ${opt}`, (cx) => handlers.onPlan(idx, cx), {
                kind: idx === 0 ? "primary" : "secondary",
                small: true,
                disabled: st.actionBusy,
              }))),
        ))
        .when(!caps.plans, (box) => box.child(
          h_flex().gap(8).items_center()
            .child(div().text_size(TEXT.small).text_color(t.muted).child("Answer this plan in the terminal."))
            .child(button(t, "chat-plan-term", "Open Term", () => handlers.onSwitchTerminal(), { small: true })),
        )),
    ))
    .when(Boolean(prompt), (el) => el.child(
      v_flex()
        .id("chat-question-card")
        .p(10)
        .rounded(RADIUS.card)
        .bg(t.surface)
        .border_l(2)
        .border_color(t.accent)
        .gap(7)
        .child(div().text_size(TEXT.small).font_semibold().text_color(t.accent).child("Question"))
        .when(caps.questions, (box) => box
          .children((prompt.questions ?? []).map((q, qi) => {
            const selected = st.questionSelections[qi] ?? new Set();
            return v_flex()
              .id(`chat-q-${qi}`)
              .gap(5)
              .child(div().text_size(TEXT.small).text_color(t.foreground).child(q.question || `Question ${qi + 1}`))
              .child(
                h_flex()
                  .flex_wrap()
                  .gap(5)
                  .children((q.options ?? []).map((opt, oi) => {
                    const label = typeof opt === "string" ? opt : (opt.label ?? String(opt));
                    const isRec = typeof q.recommendedIndex === "number" && q.recommendedIndex === oi;
                    const active = selected.has(oi);
                    return button(t, `chat-q-${qi}-o-${oi}`, isRec ? `${label} ★` : label, (cx) => {
                      const next = new Set(q.multiSelect ? selected : []);
                      if (active) next.delete(oi);
                      else next.add(oi);
                      st.questionSelections[qi] = next;
                      cx.notify();
                    }, { small: true, on: active });
                  })),
              );
          }))
          .child(
            field(t, "chat-q-other", st.questionOtherInput),
          )
          .child(
            h_flex()
              .gap(6)
              .child(button(t, "chat-q-submit", st.actionBusy ? "Answering…" : "Submit", (cx) => handlers.onQuestionSubmit(cx), {
                kind: "primary",
                small: true,
                disabled: st.actionBusy,
              }))
              .child(button(t, "chat-q-stop", "Stop", (cx) => handlers.onStop(cx), { small: true, color: t.blocked, disabled: st.actionBusy })),
          ))
        .when(!caps.questions, (box) => box.child(
          h_flex().gap(8).items_center()
            .child(div().text_size(TEXT.small).text_color(t.muted).child(`${caps.label} questions are answered in the terminal.`))
            .child(button(t, "chat-q-term", "Open Term", () => handlers.onSwitchTerminal(), { small: true })),
        )),
    ));
}
