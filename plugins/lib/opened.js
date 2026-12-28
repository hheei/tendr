// @ts-check
// Which file or diff the panel on the right shows, kept for each space. The sidebar sets it, viewer.js shows it.
import { setShared, shared, spaces } from "herdr";

/**
 * A `file` has its absolute path, a `diff` the path in its repository.
 * @typedef {{ kind: "file" | "diff", host: string | null, path: string }} Opened
 */
const OPENED = "tendr.opened"; // { [space id]: Opened }

/** What the active space has open. @returns {Opened | null} */
export function opened() {
  const space = spaces().find((s) => s.active);
  return (space && shared(OPENED)?.[space.id]) ?? null;
}

/** @param {Opened} item */
export const isOpened = ({ kind, host, path }) => {
  const now = opened();
  return now?.kind === kind && now.host === host && now.path === path;
};

/** Shows it in the active space, or closes the panel. @param {Opened | null} item */
export function open(item) {
  const list = spaces();
  const active = list.find((s) => s.active);
  if (!active) return;
  const rest = Object.entries(shared(OPENED) ?? {}).filter(([id]) => id !== active.id && list.some((s) => s.id === id));
  setShared(OPENED, Object.fromEntries(item ? [...rest, [active.id, item]] : rest));
}

/** A click on a row of the sidebar: the one that is open closes. @param {Opened} item */
export const toggleOpened = (item) => open(isOpened(item) ? null : item);
