// @ts-check
// Flat, low-noise Chat message & action components (no nested box-in-box clutter).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, TextView, Input } from "gpui-base";
import { getAgentCapabilities } from "./chat-backend.js";
import { openChatMessageMenuOverlay } from "./chat-overlays.js";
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
} from "./chat-model.js";

/** @typedef {Record<string, import("gpui-kit").Color>} ChatTheme */

const CARD_STOP = (_e, cx) => cx.stop_propagation();

/**
 * Safely apply a 2-digit hex alpha suffix to any `#rgb`, `#rrggbb`, or `#rrggbbaa` color.
 * @param {import("gpui-kit").Color} hex
 * @param {string} alpha
 * @returns {import("gpui-kit").Color}
 */
export function chatAlpha(hex, alpha) {
  const s = String(hex || "#888888").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return /** @type {import("gpui-kit").Color} */ (`${s}${alpha}`);
  if (/^#[0-9a-fA-F]{8}$/.test(s)) return /** @type {import("gpui-kit").Color} */ (`${s.slice(0, 7)}${alpha}`);
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return /** @type {import("gpui-kit").Color} */ (`#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}${alpha}`);
  }
  return /** @type {import("gpui-kit").Color} */ ("#88888833");
}

/** @param {ChatTheme} t @param {string} id @param {string} label @param {any} onClick @param {{ active?: boolean, tone?: import("gpui-kit").Color, solid?: boolean, ghost?: boolean, disabled?: boolean }} [opts] */
export function chatPill(t, id, label, onClick, opts = {}) {
  const bg = opts.solid && opts.tone
    ? opts.tone
    : opts.ghost
      ? (opts.active ? t.selected : t.chrome)
      : opts.tone
        ? chatAlpha(opts.tone, "1c")
        : (opts.active ? t.selected : t.raised);
  const fg = opts.solid
    ? (t.background ?? t.foreground)
    : (opts.tone ?? (opts.active ? t.foreground : t.muted));
  const el = div()
    .id(id)
    .px(8)
    .py(3)
    .rounded(6)
    .flex_none()
    .bg(bg)
    .text_size(11.5)
    .font_medium()
    .text_color(fg)
    .cursor_pointer()
    .hover((s) => s.bg(opts.solid && opts.tone ? opts.tone : t.hover).text_color(opts.solid ? fg : t.foreground))
    .on_mouse_down("left", CARD_STOP)
    .on_click((e, cx) => {
      cx.stop_propagation();
      if (!opts.disabled) onClick(e, cx);
    })
    .child(label);
  return opts.ghost ? el : el.border(1).border_color(opts.tone ? chatAlpha(opts.tone, "55") : t.border);
}

/** @param {ChatTheme} t @param {string} id @param {string} iconPath @param {string} tip @param {any} onClick */
function chatIconBtn(t, id, iconPath, tip, onClick) {
  return h_flex()
    .id(id)
    .size(24)
    .rounded(6)
    .flex_none()
    .items_center()
    .justify_center()
    .text_color(t.dim)
    .tooltip(tip)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", CARD_STOP)
    .on_click((e, cx) => {
      cx.stop_propagation();
      onClick(e, cx);
    })
    .child(svg(iconPath).size(13.5));
}

/** @param {ChatTheme} t @param {"running" | "error" | "done"} state */
export function chatStatusDot(t, state) {
  if (state === "running") {
    return svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900);
  }
  return div().size(6).rounded(3).flex_none().bg(state === "error" ? t.blocked : t.done);
}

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
    .border_color(chatAlpha(t.border, "66"))
    .on_mouse_down("left", CARD_STOP)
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
              .text_size(11.5)
              .text_color(t.muted)
              .child(selectableText(`tv-cmd-${msg.id}`, displaySnippet)),
          )
          .child(
            div()
              .id(`copy-cmd-${msg.id}`)
              .flex_none()
              .px(5)
              .py(1)
              .rounded(4)
              .text_size(10.5)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down("left", CARD_STOP)
              .on_click((_e, cx) => {
                cx.stop_propagation();
                actions.onCopyText(copyPayload, cx);
              })
              .child("Copy"),
          ),
      );
    })
    .when(diff.length > 0, (el) => el.child(
      v_flex()
        .w_full()
        .gap(1)
        .py(2)
        .text_size(11.5)
        .children(diff.map((line, idx) => h_flex()
          .id(`diff-${msg.id}-${idx}`)
          .px(6)
          .py(1)
          .gap(6)
          .rounded(3)
          .bg(line.kind === "add" ? chatAlpha(t.done, "18") : line.kind === "del" ? chatAlpha(t.blocked, "18") : t.surface)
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
        .text_size(11)
        .text_color(t.dim)
        .child(selectableText(`tv-read-${msg.id}`, resultText.split("\n")[0].slice(0, 140))),
    ))
    .when(showResult, (el) => el.child(
      div()
        .id(`tool-out-${msg.id}`)
        .w_full()
        .px(9)
        .py(6)
        .rounded(6)
        .bg(t.background)
        .text_size(11)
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
          .rounded(12)
          .bg(isShellCmd ? t.chrome : t.raised)
          .when(isSending, (el) => el.opacity(0.72))
          .when(ctx.isHighlighted, (el) => el.border(1).border_color(t.accent))
          .text_size(13)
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
          .text_size(11)
          .text_color(t.dim)
          .when(isSending, (row) => row.child("Sending…"))
          .when(!isSending && Boolean(timeLabel), (row) => row.child(div().mr(2).child(timeLabel)))
          .when(!item.localEcho, (row) => row
            .child(chatIconBtn(t, `copy-u-${item.id}`, "mods/tendr/icons/copy.svg", "Copy prompt", (_e, cx) => ctx.onCopyText(body, cx)))
            .child(chatIconBtn(t, `link-u-${item.id}`, "mods/tendr/icons/link.svg", "Copy prompt link", (_e, cx) => {
              const ref = ctx.sessionRef ? `${ctx.sessionRef}#${item.id}` : item.id;
              ctx.onCopyText(ref, cx);
            })))
          .when(!item.localEcho && ctx.caps.rewind && !st.activeSubagentId, (row) => row.child(
            chatIconBtn(t, `rewind-u-${item.id}`, "mods/tendr/icons/refresh.svg", "Rewind to here", (_e, cx) => {
              st.rewindPromptId = rewindOpen ? null : item.id;
              cx.notify();
            }),
          )),
      )
      .when(rewindOpen, (el) => el.child(
        h_flex()
          .id(`rewind-confirm-${item.id}`)
          .px(8)
          .py(4)
          .rounded(6)
          .bg(t.surface)
          .gap(8)
          .items_center()
          .child(div().text_size(11).text_color(t.muted).child("Rewind:"))
          .child(chatPill(t, `rw-conv-${item.id}`, "Conversation", (_e, cx) => ctx.onRewind(item, "conversation", cx)))
          .child(chatPill(t, `rw-code-${item.id}`, "Code & chat", (_e, cx) => ctx.onRewind(item, "code-and-conversation", cx), { tone: t.blocked }))
          .child(div().id(`rw-cancel-${item.id}`).text_size(11).text_color(t.dim).cursor_pointer().on_click((_e, cx) => { st.rewindPromptId = null; cx.notify(); }).child("Cancel")),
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
              .text_size(11.5)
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
              .text_size(11.5)
              .text_color(t.muted)
              .on_mouse_down("left", CARD_STOP)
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
              .text_size(13)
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
              .text_size(11)
              .text_color(t.dim)
              .child(chatIconBtn(t, `copy-a-${item.id}`, "mods/tendr/icons/copy.svg", "Copy response", (_e, cx) => ctx.onCopyText(replyText, cx)))
              .child(chatIconBtn(t, `reply-a-${item.id}`, "mods/tendr/icons/reply.svg", "Reply to this response", (_e, cx) => ctx.onReplyText(replyText, cx)))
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
          .child(div().text_size(11.5).font_medium().text_color(t.muted).child(`Tasks · ${doneCount}/${entries.length}`))
          .child(div().text_size(10.5).text_color(t.dim).child(open ? "▾" : "▸")),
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
              .text_size(12)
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
      .rounded(8)
      .bg(t.surface)
      .border(1)
      .border_color(ctx.isHighlighted ? t.accent : (item.state === "error" ? chatAlpha(t.blocked, "66") : t.border))
      .gap(6)
      .child(
        h_flex()
          .id(`hdr-${item.id}`)
          .gap(7)
          .items_center()
          .cursor_pointer()
          .on_click(toggleCard(item.id, defaultOpen))
          .child(chatStatusDot(t, item.state))
          .child(div().text_size(11.5).font_medium().text_color(t.foreground).child(label))
          .child(div().flex_1().truncate().text_size(11).text_color(t.dim).child(preview))
          .when(hasDiffStats, (row) => row
            .child(div().text_size(10.5).text_color(t.done).child(`+${item.additions}`))
            .child(div().text_size(10.5).text_color(t.blocked).child(`-${item.deletions}`)))
          .child(div().text_size(10.5).text_color(t.dim).child(open ? "▾" : "▸")),
      )
      .when(open, (el) => el.child(
        v_flex()
          .gap(6)
          .pt(6)
          .border_t(1)
          .border_color(t.border)
          .on_mouse_down("left", CARD_STOP)
          .children(item.calls.map((call) => v_flex()
            .id(`sub-${call.id}`)
            .gap(3)
            .child(
              h_flex()
                .gap(7)
                .items_center()
                .text_size(11.5)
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
      .rounded(8)
      .bg(t.surface)
      .border(1)
      .border_color(ctx.isHighlighted ? t.accent : (state === "error" ? chatAlpha(t.blocked, "66") : t.border))
      .gap(5)
      .child(
        h_flex()
          .id(`hdr-${item.id}`)
          .gap(7)
          .items_center()
          .cursor_pointer()
          .on_click(toggleCard(item.id, defaultOpen))
          .child(chatStatusDot(t, state))
          .child(div().text_size(11.5).font_medium().text_color(t.muted).child(toolNameOf(item)))
          .child(div().flex_1().truncate().text_size(11.5).text_color(t.foreground).child(toolTargetSummary(item)))
          .child(div().text_size(10.5).text_color(t.dim).child(open ? "▾" : "▸")),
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
      .text_size(11.5)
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
      .child(div().text_size(10.5).text_color(t.dim).child(label))
      .child(div().flex_1().h(1).bg(t.border));
  }

  if (item.kind === "turn-footer") {
    const dur = formatDurationMs(item.durationMs);
    const parts = [];
    if (dur) parts.push(`Brewed for ${dur}`);
    if (item.recap) parts.push(item.recap);
    return div()
      .id(`msg-${item.id}`)
      .text_size(10.5)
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
        .rounded(7)
        .bg(chatAlpha(t.blocked, "18"))
        .gap(8)
        .items_center()
        .child(div().flex_1().text_size(11.5).text_color(t.blocked).child(st.actionError))
        .child(div().id("chat-err-dismiss").text_size(11).text_color(t.dim).cursor_pointer().on_click((_e, cx) => { st.actionError = null; cx.notify(); }).child("Dismiss")),
    ))
    .when(Boolean(isWorking || st.interrupting), (el) => el.child(
      h_flex()
        .id("chat-working-row")
        .px(10)
        .py(6)
        .rounded(8)
        .bg(t.surface)
        .gap(8)
        .items_center()
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
        .child(div().flex_1().truncate().text_size(12).text_color(t.muted).child(workingLine))
        .child(chatPill(t, "chat-stop-btn", st.interrupting ? "Interrupting…" : "Stop", (_e, cx) => handlers.onStop(cx), {
          tone: t.blocked,
          disabled: st.actionBusy || st.interrupting,
        })),
    ))
    .when(Boolean(approval), (el) => el.child(
      v_flex()
        .id("chat-approval-bar")
        .px(10)
        .py(7)
        .rounded(8)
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
            .child(div().text_size(11.5).font_semibold().text_color(t.blocked).child(approval.title || approval.toolName || "Approval"))
            .child(div().flex_1().truncate().text_size(11.5).text_color(t.foreground).child(approval.message || ""))
            .when(caps.approvals, (row) => row
              .child(chatPill(t, "chat-approve-btn", "Approve", (_e, cx) => handlers.onApproval("approve", cx), { tone: t.done, solid: true, disabled: st.actionBusy }))
              .child(chatPill(t, "chat-deny-btn", "Deny", (_e, cx) => handlers.onApproval("deny", cx), { tone: t.blocked, disabled: st.actionBusy })))
            .when(!caps.approvals, (row) => row
              .child(chatPill(t, "chat-approval-term", "Open Term", () => handlers.onSwitchTerminal()))),
        )
        .when(Boolean(st.approvalExpanded), (el2) => el2.child(
          v_flex()
            .id("chat-approval-detail")
            .pt(5)
            .border_t(1)
            .border_color(t.border)
            .gap(3)
            .child(div().text_size(11.5).text_color(t.foreground).child(approval.message || "(no command details)"))
            .child(div().text_size(10).text_color(t.dim).child(
              caps.approvals ? "verified keys → real pane" : "answer in terminal",
            )),
        )),
    ))
    .when(Boolean(planMenu), (el) => el.child(
      v_flex()
        .id("chat-plan-card")
        .p(10)
        .rounded(8)
        .bg(t.surface)
        .border_l(2)
        .border_color(t.accent)
        .gap(6)
        .child(div().text_size(12).font_semibold().text_color(t.foreground).child(planMenu.title || "Plan approval"))
        .when(caps.plans, (box) => box.child(
          h_flex()
            .flex_wrap()
            .gap(6)
            .children((planMenu.options ?? []).map((opt, idx) =>
              chatPill(t, `chat-plan-opt-${idx}`, `${idx + 1}. ${opt}`, (_e, cx) => handlers.onPlan(idx, cx), {
                tone: idx === 0 ? t.accent : undefined,
                disabled: st.actionBusy,
              }))),
        ))
        .when(!caps.plans, (box) => box.child(
          h_flex().gap(8).items_center()
            .child(div().text_size(11.5).text_color(t.muted).child("Answer this plan in the terminal."))
            .child(chatPill(t, "chat-plan-term", "Open Term", () => handlers.onSwitchTerminal())),
        )),
    ))
    .when(Boolean(prompt), (el) => el.child(
      v_flex()
        .id("chat-question-card")
        .p(10)
        .rounded(8)
        .bg(t.surface)
        .border_l(2)
        .border_color(t.accent)
        .gap(7)
        .child(div().text_size(11.5).font_semibold().text_color(t.accent).child("Question"))
        .when(caps.questions, (box) => box
          .children((prompt.questions ?? []).map((q, qi) => {
            const selected = st.questionSelections[qi] ?? new Set();
            return v_flex()
              .id(`chat-q-${qi}`)
              .gap(5)
              .child(div().text_size(12).text_color(t.foreground).child(q.question || `Question ${qi + 1}`))
              .child(
                h_flex()
                  .flex_wrap()
                  .gap(5)
                  .children((q.options ?? []).map((opt, oi) => {
                    const label = typeof opt === "string" ? opt : (opt.label ?? String(opt));
                    const isRec = typeof q.recommendedIndex === "number" && q.recommendedIndex === oi;
                    const active = selected.has(oi);
                    return chatPill(t, `chat-q-${qi}-o-${oi}`, isRec ? `${label} ★` : label, (_e, cx) => {
                      const next = new Set(q.multiSelect ? selected : []);
                      if (active) next.delete(oi);
                      else next.add(oi);
                      st.questionSelections[qi] = next;
                      cx.notify();
                    }, { active, tone: active ? t.accent : undefined });
                  })),
              );
          }))
          .child(
            div()
              .h(28)
              .px(8)
              .rounded(6)
              .bg(t.background)
              .child(Input.new(st.questionOtherInput).size_full().text_size(12).text_color(t.foreground)),
          )
          .child(
            h_flex()
              .gap(6)
              .child(chatPill(t, "chat-q-submit", st.actionBusy ? "Answering…" : "Submit", (_e, cx) => handlers.onQuestionSubmit(cx), {
                tone: t.accent,
                solid: true,
                disabled: st.actionBusy,
              }))
              .child(chatPill(t, "chat-q-stop", "Stop", (_e, cx) => handlers.onStop(cx), { tone: t.blocked, disabled: st.actionBusy })),
          ))
        .when(!caps.questions, (box) => box.child(
          h_flex().gap(8).items_center()
            .child(div().text_size(11.5).text_color(t.muted).child(`${caps.label} questions are answered in the terminal.`))
            .child(chatPill(t, "chat-q-term", "Open Term", () => handlers.onSwitchTerminal())),
        )),
    ));
}
