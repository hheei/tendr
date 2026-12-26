// @ts-check
// Single architectural entrypoint for pointer-anchored popup overlays.
//
// Why this exists:
// Herdr's root window updates `self.pointer` via `capture_any_mouse_down`. Any
// floating `OverlayKind::Window` or `Dialog` (such as SFTP) calls `.occlude()`,
// which blocks hit-testing on the root window — leaving `self.pointer` frozen
// at whatever was last clicked on the main window (e.g. the top-right Sftp button).
// Passing explicit `at: { x, y }` from GPUI's `MouseButtonEvent.position` bypasses
// `self.pointer` completely so popups always follow the actual cursor.
import { openOverlay } from "herdr";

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
