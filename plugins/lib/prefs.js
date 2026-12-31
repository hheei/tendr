// @ts-check
import { shared, setShared } from "herdr";

export const TENDR_PREFS_KEY = "tendr.prefs";

/**
 * @typedef {{
 *   paneControls: "focused" | "hover",
 *   unfocusedHeaderTint: boolean,
 *   showBranch: boolean,
 *   sftpFollowTerminal: boolean,
 *   sftpColorNames: boolean,
 *   sftpDirCounts: boolean,
 *   structureStyle: "sticks" | "spheres",
 * }} TendrPrefs
 */

/** @type {TendrPrefs} */
export const DEFAULT_TENDR_PREFS = {
  paneControls: "focused",
  unfocusedHeaderTint: true,
  showBranch: true,
  sftpFollowTerminal: true,
  sftpColorNames: false,
  sftpDirCounts: true,
  structureStyle: "spheres",
};

const BOOL_PREF_KEYS = /** @type {const} */ ([
  "unfocusedHeaderTint", "showBranch", "sftpFollowTerminal", "sftpColorNames", "sftpDirCounts",
]);

/** @param {any} raw @returns {TendrPrefs} */
export function normalizeTendrPrefs(raw) {
  /** @type {any} */
  const out = {
    paneControls: raw?.paneControls === "hover" ? "hover" : "focused",
    structureStyle: raw?.structureStyle === "sticks" ? "sticks" : DEFAULT_TENDR_PREFS.structureStyle,
  };
  for (const key of BOOL_PREF_KEYS) {
    out[key] = typeof raw?.[key] === "boolean" ? raw[key] : DEFAULT_TENDR_PREFS[key];
  }
  return out;
}

export function getTendrPrefs() {
  return normalizeTendrPrefs(shared(TENDR_PREFS_KEY));
}

export function setTendrPrefs(patch) {
  const next = normalizeTendrPrefs({ ...getTendrPrefs(), ...patch });
  setShared(TENDR_PREFS_KEY, next);
  return next;
}

export const EDITOR_KEY = "tendr.launcher.last-action";

export function chosenEditor() {
  const saved = shared(EDITOR_KEY);
  return saved === "zed" || saved === "finder" ? saved : "vscode";
}
