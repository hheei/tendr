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

/** @param {any} raw @returns {TendrPrefs} */
export function normalizeTendrPrefs(raw) {
  return {
    paneControls: raw?.paneControls === "hover" ? "hover" : "focused",
    unfocusedHeaderTint: typeof raw?.unfocusedHeaderTint === "boolean"
      ? raw.unfocusedHeaderTint
      : DEFAULT_TENDR_PREFS.unfocusedHeaderTint,
    showBranch: typeof raw?.showBranch === "boolean"
      ? raw.showBranch
      : DEFAULT_TENDR_PREFS.showBranch,
    sftpFollowTerminal: typeof raw?.sftpFollowTerminal === "boolean"
      ? raw.sftpFollowTerminal
      : DEFAULT_TENDR_PREFS.sftpFollowTerminal,
    sftpColorNames: typeof raw?.sftpColorNames === "boolean"
      ? raw.sftpColorNames
      : DEFAULT_TENDR_PREFS.sftpColorNames,
    sftpDirCounts: typeof raw?.sftpDirCounts === "boolean"
      ? raw.sftpDirCounts
      : DEFAULT_TENDR_PREFS.sftpDirCounts,
    structureStyle: raw?.structureStyle === "sticks" ? "sticks" : DEFAULT_TENDR_PREFS.structureStyle,
  };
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
