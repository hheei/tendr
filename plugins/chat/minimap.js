// @ts-check
// Right-edge turn minimap modeled after T3 Code & Gemini:
// - Idle ticks are uniform width (MINIMAP_BASE_WIDTH); ONLY hover expands a smooth cosine wave packet.
// - Tick color reflects actual viewport visibility (all meaningfully visible turns colored; tiny edge slivers ignored).
// - Scroll tracking self-calibrates against GPUI's prepaint element bounds on every wheel event so it never drifts.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

export const MINIMAP_BASE_WIDTH = 10;
export const MINIMAP_PEAK_WIDTH = 26;
export const MINIMAP_WAVE_RADIUS = 3;

/**
 * Resolve minimap tick color & opacity matching T3 Code / Gemini:
 * - Active (in viewport): strongest contrast (`t.foreground`, opacity 1.0, monochrome — never accent blue).
 * - Hovered (not active): medium contrast (`t.foreground`, opacity 0.55) so it stays softer than the active bar.
 * - Idle & wave neighbors: uniform faint muted tone (`t.muted`, opacity 0.35).
 * @param {Record<string, import("gpui-kit").Color>} t
 * @param {{ inView: boolean, isHovered: boolean, loaded: boolean }} state
 * @returns {{ color: import("gpui-kit").Color, opacity: number }}
 */
export function computeMinimapTickStyle(t, state) {
  if (state.inView) return { color: t.foreground, opacity: 1 };
  if (state.isHovered) return { color: t.foreground, opacity: 0.55 };
  return {
    color: state.loaded ? t.muted : t.border,
    opacity: state.loaded ? 0.35 : 0.25,
  };
}

/**
 * Compute tick width in px: uniform `MINIMAP_BASE_WIDTH` when idle; cosine wave packet centered on `hoveredIdx`.
 * Never varies width by viewport active state.
 * @param {number} index
 * @param {number} hoveredIdx
 * @returns {number}
 */
export function computeMinimapTickWidth(index, hoveredIdx) {
  if (hoveredIdx < 0) return MINIMAP_BASE_WIDTH;
  const dist = Math.abs(index - hoveredIdx);
  if (dist > MINIMAP_WAVE_RADIUS) return MINIMAP_BASE_WIDTH;
  const wave = 0.5 * (1 + Math.cos((Math.PI * dist) / (MINIMAP_WAVE_RADIUS + 0.6)));
  return Math.round(MINIMAP_BASE_WIDTH + (MINIMAP_PEAK_WIDTH - MINIMAP_BASE_WIDTH) * wave);
}

/**
 * Compute all turn section IDs meaningfully visible in `[scrollY, scrollY + viewportH]`.
 * Ignores tiny trailing slivers at viewport edges (e.g. footer padding of the previous turn when at the bottom),
 * while still coloring every turn that is genuinely visible on screen simultaneously.
 * @param {Array<{ id: string, items?: any[] }>} sections
 * @param {Map<string, number> | Record<string, number>} turnHeights
 * @param {number} scrollY
 * @param {number} viewportH
 * @param {{ topPadding?: number, gap?: number, fallbackHeight?: number, contentHeight?: number }} [opts]
 * @returns {string[]}
 */
export function computeVisibleTurnIds(sections, turnHeights, scrollY, viewportH, opts = {}) {
  const list = Array.isArray(sections) ? sections : [];
  if (list.length === 0) return [];
  const topPad = opts.topPadding ?? 14;
  const gap = opts.gap ?? 10;
  const fallbackH = opts.fallbackHeight ?? 140;
  const getH = (id) => {
    const v = typeof turnHeights?.get === "function" ? turnHeights.get(id) : turnHeights?.[id];
    return typeof v === "number" && v > 0 ? v : fallbackH;
  };

  const viewH = typeof viewportH === "number" && viewportH > 0 ? viewportH : 0;
  if (viewH <= 0) {
    const firstTurn = list.find((s) => s.id !== "__preamble__");
    return firstTurn ? [firstTurn.id] : [];
  }

  let measuredSum = topPad * 2;
  for (let i = 0; i < list.length; i += 1) {
    measuredSum += getH(list[i].id);
    if (i > 0) measuredSum += gap;
  }
  const totalH = typeof opts.contentHeight === "number" && opts.contentHeight > 0
    ? Math.max(measuredSum, opts.contentHeight + topPad * 2)
    : measuredSum;
  const maxScroll = Math.max(0, totalH - viewH);
  const clampedY = Math.max(0, Math.min(maxScroll, Number.isFinite(scrollY) ? scrollY : 0));
  const viewTop = clampedY;
  const viewBottom = clampedY + viewH;

  /** @type {string[]} */
  const visible = [];
  let bestId = null;
  let bestOverlap = -1;
  let cursor = topPad;

  for (let i = 0; i < list.length; i += 1) {
    const sec = list[i];
    const h = getH(sec.id);
    const secTop = cursor;
    const secBottom = cursor + h;
    cursor = secBottom + gap;
    if (sec.id === "__preamble__") continue;

    const overlap = Math.min(secBottom, viewBottom) - Math.max(secTop, viewTop);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestId = sec.id;
    }

    // Color every turn whose prompt sits inside the viewport.
    // Trailing reply lines from an earlier turn whose prompt is off-screen above do NOT color that earlier turn.
    if (secTop >= viewTop - 8 && secTop <= viewBottom - 20) {
      visible.push(sec.id);
    }
  }

  // When scrolled inside the middle of a single long reply (no prompt on screen), color the turn filling the viewport.
  if (visible.length === 0 && bestId) visible.push(bestId);
  return visible;
}

/**
 * Recompute visible turns and notify GPUI only when the active turn set actually changed.
 * @param {any} st
 * @param {Array<{ id: string }>} visibleSections
 * @param {any} cx
 */
export function syncMinimapViewport(st, visibleSections, cx) {
  const next = computeVisibleTurnIds(visibleSections, st.turnHeights, st.feedScrollY, st.feedViewportH, {
    contentHeight: st.feedContentH,
  });
  const prev = st.visibleTurnIds;
  if (next.length !== prev.length || next.some((id, i) => id !== prev[i])) {
    st.visibleTurnIds = next;
    cx?.notify?.();
  }
}

/**
 * Update scroll position from a wheel event on `#chat-feed-col`, self-calibrating against GPUI's
 * real prepaint bounds when available so trackpad momentum and line-height scaling never drift.
 * @param {any} st
 * @param {Array<{ id: string }>} visibleSections
 * @param {any} event
 * @param {any} cx
 */
export function handleFeedScrollWheel(st, visibleSections, event, cx) {
  const dy = typeof event?.delta?.y === "number"
    ? event.delta.y
    : (typeof event?.delta_lines?.y === "number" ? event.delta_lines.y * 20 : 0);
  const topPad = 14;
  if (typeof event?.bounds?.height === "number" && event.bounds.height > 0) {
    st.feedContentH = event.bounds.height;
  }

  let totalH = topPad * 2;
  for (let i = 0; i < visibleSections.length; i += 1) {
    const h = st.turnHeights.get(visibleSections[i].id) ?? 140;
    totalH += h + (i > 0 ? 10 : 0);
  }
  if (st.feedContentH > 0) totalH = Math.max(totalH, st.feedContentH + topPad * 2);
  const maxScroll = Math.max(0, totalH - (st.feedViewportH || 0));

  let baseScrollY = st.feedScrollY;
  if (typeof event?.bounds?.y === "number") {
    if (st.feedColZeroY == null) {
      st.feedColZeroY = event.bounds.y + st.feedScrollY;
    }
    baseScrollY = Math.max(0, st.feedColZeroY - event.bounds.y);
  }

  const nextY = Math.max(0, Math.min(maxScroll, baseScrollY - dy));
  if (Math.abs(nextY - st.feedScrollY) >= 0.5 || baseScrollY !== st.feedScrollY) {
    st.feedScrollY = nextY;
    if (st.focusedPromptId && Math.abs(dy) >= 2) st.focusedPromptId = null;
    syncMinimapViewport(st, visibleSections, cx);
  }
}

/**
 * Render the floating right-edge turn minimap rail and hover preview card.
 * @param {{
 *   t: Record<string, import("gpui-kit").Color>,
 *   visibleNav: Array<{ id: string, title: string, snippet: string, loaded: boolean }>,
 *   visibleTurnSet: Set<string>,
 *   hoveredNavIdx: number | "load-older" | null,
 *   focusedPromptId: string | null,
 *   canLoadOlder: boolean,
 *   onHover: (idx: number | "load-older", hovered: boolean, cx: any) => void,
 *   onJump: (entry: any, idx: number, cx: any) => void,
 *   onLoadOlder: (cx: any) => void,
 * }} opts
 */
export function renderChatMinimap(opts) {
  const { t, visibleNav, visibleTurnSet, hoveredNavIdx, focusedPromptId, canLoadOlder, onHover, onJump, onLoadOlder } = opts;
  const showNavRail = visibleNav.length > 1 || canLoadOlder;
  if (!showNavRail) return { rail: null, previewCard: null };

  const hoveredTickIdx = typeof hoveredNavIdx === "number" && hoveredNavIdx < visibleNav.length
    ? hoveredNavIdx
    : -1;
  const hoveredEntry = hoveredNavIdx === "load-older"
    ? { title: "Load earlier messages", snippet: "Fetch the previous page of conversation history into this view" }
    : (hoveredTickIdx >= 0 ? visibleNav[hoveredTickIdx] : null);

  const rail = v_flex()
    .id("chat-minimap-rail")
    .absolute()
    .right(10)
    .top_0()
    .bottom_0()
    .justify_center()
    .items_end()
    .py(12)
    .when(canLoadOlder, (el) => el.child(
      h_flex()
        .id("chat-load-older")
        .w(20)
        .h(20)
        .mb(4)
        .rounded(5)
        .items_center()
        .justify_center()
        .text_size(11)
        .text_color(hoveredNavIdx === "load-older" ? t.foreground : t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .cursor_pointer()
        .on_hover((hovered, ctxCx) => onHover("load-older", hovered, ctxCx))
        .on_click((_e, ctxCx) => onLoadOlder(ctxCx))
        .child("⤒"),
    ))
    .children(visibleNav.map((entry, idx) => {
      const inView = visibleTurnSet.has(entry.id);
      const isHovered = hoveredTickIdx === idx;
      const tickW = computeMinimapTickWidth(idx, hoveredTickIdx);
      const { color: tickColor, opacity: tickOpacity } = computeMinimapTickStyle(t, {
        inView,
        isHovered,
        loaded: entry.loaded,
      });

      return h_flex()
        .id(`minimap-tick-${entry.id}`)
        .w(30)
        .h(10)
        .items_center()
        .justify_end()
        .cursor_pointer()
        .on_hover((hovered, ctxCx) => onHover(idx, hovered, ctxCx))
        .on_click((_e, ctxCx) => onJump(entry, idx, ctxCx))
        .child(
          div()
            .w(tickW)
            .h(2)
            .rounded(2)
            .opacity(tickOpacity)
            .bg(tickColor),
        );
    }));

  const previewCard = hoveredEntry
    ? v_flex()
      .id("chat-nav-preview-wrap")
      .absolute()
      .right(46)
      .top_0()
      .bottom_0()
      .justify_center()
      .child(
        v_flex()
          .id("chat-nav-preview")
          .w(320)
          .px(14)
          .py(12)
          .gap(5)
          .rounded(14)
          .bg(t.popover)
          .border(1)
          .border_color(t.border)
          .shadow_xl()
          .child(
            div()
              .id("chat-nav-preview-title")
              .text_size(13)
              .font_semibold()
              .text_color(t.foreground)
              .child(hoveredEntry.title || "Conversation turn"),
          )
          .when(Boolean(hoveredEntry.snippet), (el) => el.child(
            div()
              .id("chat-nav-preview-snippet")
              .text_size(12)
              .text_color(t.muted)
              .child(hoveredEntry.snippet),
          )),
      )
    : null;

  return { rail, previewCard };
}
