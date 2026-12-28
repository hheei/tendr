// @ts-check
// Choosing and dragging files as in Finder: what a press, a move and the arrow keys do to the two lists.
// Nothing is drawn here. view.selection is { slot, names, anchor, lead }: `anchor` is where a range starts
// and `lead` its other end. view.press lasts from the button going down to it coming up; view.drag while
// files are being dragged.
import { settings } from "herdr";
import { joinPath } from "../lib/hosts.js";
import { showHiddenFor } from "./overlays.js";

export const ROW = 28;
export const PAD = 6; // beside the rows
const SLACK = 4; // pixels a hand may shake in a click
const EDGE = 8; // this near the edge of a list, choosing scrolls it

/** Events tell pixels of the window; everything drawn, and what a list has scrolled, is before the zoom. */
function unzoomed(point) {
  const zoom = Number(settings()?.zoom) || 1;
  return { x: (point?.x ?? 0) / zoom, y: (point?.y ?? 0) / zoom };
}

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
export function press(view, slot, name, event, onText = false) {
  const { shift, platform, control } = event.modifiers ?? {};
  const toggle = Boolean(platform || control), was = name !== null && isSelected(view, slot, name);
  const { scroll } = view.panes[slot], at = unzoomed(event.local_position), start = unzoomed(event.position);
  const row = visibleEntries(view.panes[slot]).findIndex((e) => e.name === name);
  const before = view.selection.slot === slot ? [...view.selection.names] : [];
  view.active = slot;
  view.press = {
    slot, name, was, onText, toggle, extend: Boolean(shift), before, marquee: false,
    x: start.x, y: start.y, dx: 0, dy: 0,
    // Where in the list it was, scrolled or not. The event tells it from the row, or from the frame around the list.
    from: name === null ? { x: at.x - 1, y: at.y - 1 + scroll.offset().y } : { x: at.x + PAD, y: at.y + row * ROW },
    scrolled: scroll.offset().y,
  };
  if (name === null) {
    if (!toggle && !shift) clearSelection(view);
  } else if (shift) selectRange(view, slot, name);
  else if (toggle) {
    const others = before.filter((n) => n !== name);
    select(view, slot, was ? others : [...others, name], was ? null : name);
  } else if (!was) select(view, slot, [name], name);
}

/** The box drawn around what is being chosen, as it lies on the list now; null when there is none. */
export function marqueeBox(view, slot) {
  const p = view.press;
  if (!p?.marquee || p.slot !== slot) return null;
  const scrolled = view.panes[slot].scroll.offset().y;
  const x = p.from.x + p.dx, y = p.from.y + p.dy + scrolled - p.scrolled;
  return {
    left: Math.min(p.from.x, x), top: Math.min(p.from.y, y) - scrolled,
    width: Math.abs(x - p.from.x), height: Math.abs(y - p.from.y),
  };
}

/** Chooses the rows the box touches: added to those before with Shift, turned over with Cmd or Ctrl. */
export function chooseInBox(view) {
  const p = view.press, box = marqueeBox(view, p.slot);
  const top = box.top + view.panes[p.slot].scroll.offset().y;
  const list = visibleEntries(view.panes[p.slot]).map((e) => e.name);
  const inside = list.slice(Math.max(0, Math.floor(top / ROW)), Math.max(0, Math.floor((top + box.height) / ROW) + 1));
  const names = p.toggle ? [...p.before.filter((n) => !inside.includes(n)), ...inside.filter((n) => !p.before.includes(n))]
    : p.extend ? [...new Set([...p.before, ...inside])] : inside;
  if (p.dy < 0) select(view, p.slot, names, inside.at(-1), inside[0]);
  else select(view, p.slot, names, inside[0], inside.at(-1));
}

/** The row to bring into view while the box is pulled over the upper or lower edge of the list; null inside it. */
export function rowPastEdge(view) {
  const p = view.press;
  if (!p?.marquee) return null;
  const { scroll } = view.panes[p.slot], scrolled = scroll.offset().y, height = scroll.viewport_size().height;
  const y = p.from.y - p.scrolled + p.dy;
  const last = visibleEntries(view.panes[p.slot]).length - 1;
  if (y < EDGE && scrolled > 0) return Math.max(0, Math.ceil(scrolled / ROW) - 1);
  if (y > height - EDGE && scrolled + height < (last + 1) * ROW) return Math.min(last, Math.floor((scrolled + height) / ROW));
  return null;
}

/** The pointer moved. True when there is something new to draw. */
export function move(view, event) {
  if (view.press && event.pressed_button !== "left") return cancel(view);
  const at = unzoomed(event.local_position), now = unzoomed(event.position); // in the window drawn, and in Tendr's
  if (view.drag) { view.drag.at = at; return true; }
  const p = view.press;
  if (!p) return false;
  p.dx = now.x - p.x;
  p.dy = now.y - p.y;
  if (!p.marquee) {
    if (Math.max(Math.abs(p.dx), Math.abs(p.dy)) < SLACK) return false;
    // What was chosen before, and any icon, name or size, is dragged; anywhere else a box is drawn.
    if (p.name !== null && isSelected(view, p.slot, p.name) && (p.onText || p.was)) {
      const { host, root } = view.panes[p.slot], names = [...view.selection.names];
      view.drag = { from: p.slot, names, host, paths: names.map((n) => joinPath(root, n)), at };
      return true;
    }
    p.marquee = true;
  }
  chooseInBox(view);
  return true;
}

/** The folder the dragged files would go into: the one under the pointer, or the one the other side shows. */
export function dropTarget(view) {
  const slot = view.overPane;
  if (!view.drag || !slot || slot === view.drag.from) return null;
  const { root, entries } = view.panes[slot], over = view.hoveredRow;
  const folder = over?.slot === slot && entries.some((e) => e.dir && e.name === over.name);
  return { slot, dir: folder ? joinPath(root, over.name) : root };
}

/** The button came up. Gives what was being dragged. */
export function release(view) {
  const { press: p, drag } = view;
  // A click on one of several leaves that one; it could not at the press, which may start a drag of them all.
  if (p && !drag && !p.marquee && p.was && !p.toggle && !p.extend) select(view, p.slot, [p.name], p.name);
  cancel(view);
  return drag;
}

/** Ends a drag or a marquee without doing anything. True when there was one. */
export function cancel(view) {
  const busy = Boolean(view.drag || view.press?.marquee);
  view.press = view.drag = null;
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
