// @ts-check
import { openOverlay, setShared } from "herdr";

const WINDOW_TITLES = { sftp: "SFTP", skillshare: "Skills", slurm: "Slurm" };

/**
 * Extract window-relative popup coordinates from a GPUI pointer event.
 * Falls back to `"pointer"` only when no coordinates exist (e.g. `ClickEvent`).
 * @param {any} [event]
 * @returns {"pointer" | { x: number, y: number }}
 */
export function pointerAt(event) {
  const pos = event?.position;
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
    return { x: pos.x, y: pos.y };
  }
  return "pointer";
}

/**
 * Open a pointer-anchored popup overlay.
 * Always forward the originating `MouseButtonEvent` (`e`) from `on_mouse_down` / `on_mouse_up`
 * so popups triggered inside occluded floating windows (SFTP, dialogs, etc.) open at the cursor.
 * @param {Omit<import("herdr").OverlaySpec, "kind" | "at">} spec
 * @param {any} [event]
 */
export function openPointerPopup(spec, event) {
  return openOverlay({
    ...spec,
    kind: "popup",
    at: pointerAt(event),
  });
}

/**
 * Opens a floating window of Tendr's, or closes the open one.
 * @param {"sftp" | "skillshare" | "slurm"} view
 * @param {string} key the shared() key that has its overlay id while it is open
 * @param {unknown} open that id
 * @param {number} height
 * @param {number} [width]
 */
export function toggleWindow(view, key, open, height, width = 860) {
  const id = openOverlay({
    mod: "tendr",
    kind: "window",
    native: true,
    key: `tendr-${view}`,
    title: WINDOW_TITLES[view] ?? view,
    traffic_light_y: view === "sftp" ? 14 : 17,
    width,
    height,
    props: { view },
  });
  if (!open) setShared(key, id);
}
