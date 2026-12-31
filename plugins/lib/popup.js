// @ts-check
import { closeOverlay, openOverlay, setShared } from "herdr";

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
  if (open) {
    closeOverlay(String(open));
    setShared(key, null);
  } else {
    setShared(key, openOverlay({ mod: "tendr", kind: "window", key: `tendr-${view}`, width, height, props: { view } }));
  }
}
