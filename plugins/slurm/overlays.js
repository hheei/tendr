// @ts-check
import { closeOverlay, setShared, theme } from "herdr";
import { menu, menuRow } from "../lib/ui.js";

export const SLURM_HOST_MENU_ACTION_KEY = "tendr.slurm.hostMenuAction";

/** @param {{ overlay?: string, host?: string | null }} p */
export function renderSlurmHostMenu(p) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const host = p?.host ?? null;
  const pick = (action) => {
    setShared(SLURM_HOST_MENU_ACTION_KEY, { action, host, seq: Date.now() });
    if (p?.overlay) closeOverlay(p.overlay);
  };
  return menu(t, "slurm-host-menu", [
    menuRow(t, "slurm-hm-refresh", "Refresh", () => pick("refresh"), { icon: "mods/tendr/icons/refresh.svg" }),
    menuRow(t, "slurm-hm-remove", "Remove cluster", () => pick("remove"), { icon: "mods/tendr/icons/trash.svg", color: t.ansi1 }),
  ]);
}
