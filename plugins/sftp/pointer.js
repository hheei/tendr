// @ts-check
// Choosing and dragging files as in Finder: what a press, a move and the arrow keys do to the two lists.
// Nothing is drawn here. view.selection is { slot, names, anchor, lead }: `anchor` is where a range starts
// and `lead` its other end. view.press lasts from the button going down to it coming up; view.drag while
// files are being dragged.
import { joinPath } from "../lib/hosts.js";
import { showHiddenFor } from "./overlays.js";

export const ROW = 28;
const SLACK = 4; // pixels a hand may shake in a click

export function visibleEntries(p) {
  return showHiddenFor(p.slot) ? p.entries : p.entries.filter((e) => !e.name.startsWith("."));
}

export function isSelected(view, slot, name) {
  return view.selection.slot === slot && view.selection.names.has(name);
}

export function select(view, slot, names, anchor = null, lead = anchor) {
  view.selection = { slot: names.length ? slot : null, names: new Set(names), anchor, lead };
}

export function clearSelection(view, slot = view.selection.slot) {
  if (view.selection.slot === slot) select(view, null, []);
}

export function selectAll(view, slot) {
  const names = visibleEntries(view.panes[slot]).map((e) => e.name);
  select(view, slot, names, names[0], names.at(-1));
}

/** From the anchor to `name`, both included. */
function selectRange(view, slot, name) {
  const names = visibleEntries(view.panes[slot]).map((e) => e.name);
  const { anchor } = view.selection;
  const [a, b] = [names.indexOf(anchor), names.indexOf(name)].sort((x, y) => x - y);
  if (view.selection.slot !== slot || a < 0) select(view, slot, [name], name);
  else select(view, slot, names.slice(a, b + 1), anchor, name);
}

/** The button went down in a list: on a row, or beside them (`name` null). `onText` is on its icon, name or size. */
export function press(view, slot, name, event, { onText = false, scrolled = 0 } = {}) {
  const { shift, platform, control } = event.modifiers ?? {};
  const toggle = Boolean(platform || control), was = name !== null && isSelected(view, slot, name);
  const list = visibleEntries(view.panes[slot]);
  view.active = slot;
  view.press = {
    slot, name, was, onText, toggle: toggle || Boolean(shift), scrolled, marquee: false,
    x: event.position.x, y: event.position.y,
    // Where in the list it was, in rows; beside the rows is below them.
    row: name === null ? list.length : list.findIndex((e) => e.name === name) + (event.local_position?.y ?? 0) / ROW,
    kept: [],
  };
  if (name === null) {
    if (!view.press.toggle) clearSelection(view);
  } else if (shift) selectRange(view, slot, name);
  else if (toggle) {
    const others = view.selection.slot === slot ? [...view.selection.names].filter((n) => n !== name) : [];
    select(view, slot, was ? others : [...others, name], was ? null : name);
  } else if (!was) select(view, slot, [name], name);
  if (view.press.toggle && view.selection.slot === slot) view.press.kept = [...view.selection.names];
}

/** The pointer moved. True when there is something new to draw. `at` is where it is in the window drawn. */
export function move(view, event, at, scrolled) {
  if (view.press && event.pressed_button !== "left") return cancel(view);
  if (view.drag) { view.drag.at = at; return true; }
  const p = view.press;
  if (!p) return false;
  const dx = event.position.x - p.x, dy = event.position.y - p.y;
  if (!p.marquee) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SLACK) return false;
    // From the empty part of a row that was not chosen, sideways drags it and up or down chooses more.
    if (p.name !== null && isSelected(view, p.slot, p.name) && (p.onText || p.was || Math.abs(dx) > Math.abs(dy))) {
      const { host, root } = view.panes[p.slot], names = [...view.selection.names];
      view.drag = { from: p.slot, names, host, paths: names.map((n) => joinPath(root, n)), at };
      return true;
    }
    p.marquee = true;
  }
  const list = visibleEntries(view.panes[p.slot]).map((e) => e.name);
  const now = p.row + (dy + scrolled - p.scrolled) / ROW;
  const inside = list.slice(Math.max(0, Math.floor(Math.min(p.row, now))), Math.max(0, Math.floor(Math.max(p.row, now)) + 1));
  const names = [...new Set([...p.kept, ...inside])];
  if (view.selection.names.size === names.length && names.every((n) => isSelected(view, p.slot, n))) return false;
  select(view, p.slot, names, now < p.row ? inside.at(-1) : inside[0], now < p.row ? inside[0] : inside.at(-1));
  return true;
}

/** The button came up. Gives what was being dragged. */
export function release(view) {
  const { press: p, drag } = view;
  // A click on one of several leaves that one; it could not at the press, which may start a drag of them all.
  if (p && !drag && !p.marquee && p.was && !p.toggle) select(view, p.slot, [p.name], p.name);
  cancel(view);
  return drag;
}

/** Ends a drag or a marquee without doing anything. True when there was one. */
export function cancel(view) {
  const busy = Boolean(view.drag || view.press?.marquee);
  view.press = view.drag = view.dropTarget = null;
  return busy;
}

/** Up (-1) or down (1) from where the selection ends; gives the row it is on now. */
export function step(view, slot, by, extend) {
  const list = visibleEntries(view.panes[slot]).map((e) => e.name);
  if (!list.length) return null;
  const at = view.selection.slot === slot ? list.indexOf(view.selection.lead) : -1;
  const next = at < 0 ? (by > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + by));
  if (extend && at >= 0) selectRange(view, slot, list[next]);
  else select(view, slot, [list[next]], list[next]);
  return next;
}
