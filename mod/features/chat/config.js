// @ts-check
// Static Chat View configuration with optional user override from `~/.config/herdr-app/tendr-chat.json`.
// Tool visibility and display defaults live in config rather than cluttering popup menus.
import { home, readTextFile, setShared, shared } from "herdr";

export const CHAT_CONFIG_KEY = "tendr.chat.config";

/**
 * @typedef {{
 *   toolDensity: "compact" | "all" | "errors" | "zen",
 *   expandThinking: boolean,
 *   readingMaxWidth: number,
 *   navMaxTicks: number,
 * }} ChatConfig
 */

/** @type {ChatConfig} */
export const DEFAULT_CHAT_CONFIG = {
  toolDensity: "compact",
  expandThinking: false,
  readingMaxWidth: 780,
  navMaxTicks: 28,
};

/** @type {ChatConfig | null} */
let cachedConfig = null;
let loadedOnce = false;

/** @param {any} raw @returns {ChatConfig} */
export function normalizeChatConfig(raw) {
  const density = raw?.toolDensity;
  return {
    toolDensity: (density === "compact" || density === "all" || density === "errors" || density === "zen")
      ? density
      : DEFAULT_CHAT_CONFIG.toolDensity,
    expandThinking: typeof raw?.expandThinking === "boolean"
      ? raw.expandThinking
      : DEFAULT_CHAT_CONFIG.expandThinking,
    readingMaxWidth: typeof raw?.readingMaxWidth === "number" && raw.readingMaxWidth >= 480 && raw.readingMaxWidth <= 1200
      ? raw.readingMaxWidth
      : DEFAULT_CHAT_CONFIG.readingMaxWidth,
    navMaxTicks: typeof raw?.navMaxTicks === "number" && raw.navMaxTicks >= 6 && raw.navMaxTicks <= 60
      ? raw.navMaxTicks
      : DEFAULT_CHAT_CONFIG.navMaxTicks,
  };
}

/** Return the active Chat View configuration (sync, safe inside render). */
export function getChatConfig() {
  const live = typeof shared === "function" ? shared(CHAT_CONFIG_KEY) : null;
  if (live && typeof live === "object") return normalizeChatConfig(live);
  return cachedConfig ?? DEFAULT_CHAT_CONFIG;
}

/** Update the cached Chat View configuration and broadcast via shared() so Chat View refreshes live. */
export function setChatConfig(patch) {
  cachedConfig = normalizeChatConfig({ ...getChatConfig(), ...patch });
  loadedOnce = true;
  if (typeof setShared === "function") setShared(CHAT_CONFIG_KEY, cachedConfig);
  return cachedConfig;
}

/** Load optional `~/.config/herdr-app/tendr-chat.json` once asynchronously. */
export async function loadChatConfig() {
  if (loadedOnce) return getChatConfig();
  loadedOnce = true;
  try {
    const h = home?.();
    if (!h || typeof readTextFile !== "function") return getChatConfig();
    const raw = await readTextFile(`${h}/.config/herdr-app/tendr-chat.json`);
    if (raw) {
      cachedConfig = normalizeChatConfig(JSON.parse(raw));
      if (typeof setShared === "function") setShared(CHAT_CONFIG_KEY, cachedConfig);
    }
  } catch {
    // Missing or invalid user file -> silently keep defaults.
  }
  return getChatConfig();
}
