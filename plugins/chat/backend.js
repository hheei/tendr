// @ts-check
// Chat backend interface + Moshi Hook (127.0.0.1:24543) adapter.
// Supports both local Herdr Core (mux=hc) and remote Herdr machines via moshi-hook's
// built-in SSH bridge (/hosts/<sshTarget>/...).
// First-class support is scoped to claude, codex, pi, and antigravity (agy).
import { WebSocket } from "websocket";

export const MOSHI_GATEWAY_HOST = "127.0.0.1:24543";
export const MOSHI_HTTP_BASE = `http://${MOSHI_GATEWAY_HOST}`;
export const MOSHI_WS_BASE = `ws://${MOSHI_GATEWAY_HOST}`;

/** @typedef {"claude" | "codex" | "pi" | "antigravity" | string} ChatSource */

/**
 * @typedef {{
 *   source: ChatSource,
 *   label: string,
 *   tier: "primary" | "generic",
 *   approvals: boolean,
 *   questions: boolean,
 *   plans: boolean,
 *   subagents: boolean,
 *   shells: boolean,
 *   rewind: boolean,
 *   skillPrefix: string,
 * }} AgentCapability
 */

/** @type {Record<string, AgentCapability>} */
export const AGENT_CAPABILITIES = {
  claude: {
    source: "claude",
    label: "Claude Code",
    tier: "primary",
    approvals: true,
    questions: true,
    plans: true,
    subagents: true,
    shells: true,
    rewind: true,
    skillPrefix: "/",
  },
  codex: {
    source: "codex",
    label: "Codex",
    tier: "primary",
    approvals: true,
    questions: true,
    plans: true,
    subagents: false,
    shells: false,
    rewind: false,
    skillPrefix: "$",
  },
  pi: {
    source: "pi",
    label: "Pi",
    tier: "primary",
    approvals: true,
    questions: true,
    plans: true,
    subagents: true,
    shells: false,
    rewind: false,
    skillPrefix: "/",
  },
  antigravity: {
    source: "antigravity",
    label: "Antigravity",
    tier: "primary",
    approvals: true,
    questions: false,
    plans: false,
    subagents: true,
    shells: false,
    rewind: false,
    skillPrefix: "/",
  },
};

const CHAT_SOURCE_ALIASES = {
  "claude": "claude",
  "claude-code": "claude",
  "codex": "codex",
  "code": "codex",
  "pi": "pi",
  "agy": "antigravity",
  "antigravity": "antigravity",
};

/** @param {string | null | undefined} raw @returns {string} */
export function normalizeChatSource(raw) {
  const key = String(raw || "").trim().toLowerCase();
  return CHAT_SOURCE_ALIASES[key] ?? key;
}

/** @param {string | null | undefined} raw @returns {AgentCapability} */
export function getAgentCapabilities(raw) {
  const source = normalizeChatSource(raw);
  if (AGENT_CAPABILITIES[source]) return AGENT_CAPABILITIES[source];
  return {
    source: source || "agent",
    label: source ? source.toUpperCase() : "Agent",
    tier: "generic",
    approvals: false,
    questions: false,
    plans: false,
    subagents: false,
    shells: false,
    rewind: false,
    skillPrefix: "/",
  };
}

/**
 * Strip Herdr's `<machine>/` prefix from a remote terminal or pane id (`judy/t7` -> `t7`).
 * @param {string | null | undefined} id
 * @param {string | null | undefined} machine
 * @returns {string | null}
 */
export function stripMachinePrefix(id, machine) {
  if (!id) return null;
  const s = String(id);
  if (machine && s.startsWith(`${machine}/`)) return s.slice(machine.length + 1);
  const slash = s.indexOf("/");
  if (slash > 0 && !s.startsWith("/")) return s.slice(slash + 1);
  return s;
}

/**
 * Build moshi-hook path prefix for local (`""`) or SSH-bridged remote (`"/hosts/<sshHost>"`).
 * @param {string | null | undefined} sshHost
 */
export function hostBridgePrefix(sshHost) {
  const h = String(sshHost || "").trim();
  if (!h) return "";
  // moshi-hook `/hosts/<name>/` expects `user@host` or SSH alias (strip any `ssh://` scheme).
  const cleaned = h.replace(/^ssh:\/\//, "").replace(/\/.*$/, "");
  return `/hosts/${encodeURIComponent(cleaned)}`;
}

/**
 * Pick the Herdr Core (`hc`) mux id from `GET /v1/muxes` response, defaulting to `"hc"`.
 * @param {any} muxesResp
 * @returns {string}
 */
export function pickHerdrCoreMux(muxesResp) {
  const list = Array.isArray(muxesResp?.muxes) ? muxesResp.muxes : [];
  const exact = list.find((m) => m?.id === "hc" && m.running !== false);
  if (exact) return "hc";
  const anyHc = list.find((m) => m?.kind === "hc" && m.running !== false);
  if (anyHc?.id) return String(anyHc.id);
  const fallback = list.find((m) => m?.kind === "hc");
  return fallback?.id ? String(fallback.id) : "hc";
}

/**
 * Flatten moshi-hook `/v1/workspaces` (or `/events` workspaces frame) into live agent entries.
 * Includes agents even when `sessionId` is not yet stamped so UI can diagnose hook-pending panes.
 * Inherits parent tab fields onto single-pane tabs so pane-level rows never lose a tab's `sessionId`.
 * @param {any} tree
 */
export function flattenWorkspaceAgents(tree) {
  /** @type {Array<any>} */
  const out = [];
  /** @type {Map<string, any>} */
  const byKey = new Map();
  const push = (node, groupName, tabId, isPane, parent = null) => {
    if (!node || typeof node !== "object") return;
    const rawSource = node.agent ?? node.source ?? node.agentName ?? parent?.agent ?? parent?.source ?? parent?.agentName ?? null;
    const rawSession = node.agentSession ?? node.sessionId ?? node.session ?? parent?.agentSession ?? parent?.sessionId ?? parent?.session ?? null;
    if (!rawSource && !rawSession) return;
    const source = normalizeChatSource(rawSource);
    const paneId = node.paneId ?? node.terminal ?? (isPane ? node.id : null) ?? null;
    const resolvedTabId = tabId ? String(tabId) : (node.tabId ? String(node.tabId) : null);
    const sessionId = rawSession ? String(rawSession) : "";
    const key = sessionId ? `${source}:${sessionId}` : `${source}:pane:${paneId ?? resolvedTabId ?? out.length}`;
    const entry = {
      key,
      source,
      sessionId,
      paneId: paneId ? String(paneId) : null,
      tabId: resolvedTabId,
      placeKey: node.placeKey ?? parent?.placeKey ?? null,
      groupName: String(groupName || ""),
      title: String(node.title || parent?.title || node.label || node.name || (sessionId ? sessionId.slice(0, 8) : source)),
      model: node.model ?? node.modelName ?? parent?.model ?? parent?.modelName ?? null,
      status: node.agentStatus ?? node.status ?? parent?.agentStatus ?? parent?.status ?? null,
      contextRemaining: typeof node.contextRemaining === "number"
        ? node.contextRemaining
        : (typeof parent?.contextRemaining === "number" ? parent.contextRemaining : null),
      cwd: node.cwd ?? parent?.cwd ?? null,
      branch: node.branch ?? parent?.branch ?? null,
      statusChangedAt: typeof node.statusChangedAt === "number"
        ? node.statusChangedAt
        : (typeof parent?.statusChangedAt === "number" ? parent.statusChangedAt : null),
    };
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.paneId && entry.paneId) existing.paneId = entry.paneId;
      if (!existing.tabId && entry.tabId) existing.tabId = entry.tabId;
      if (!existing.placeKey && entry.placeKey) existing.placeKey = entry.placeKey;
      if (!existing.model && entry.model) existing.model = entry.model;
      if (!existing.cwd && entry.cwd) existing.cwd = entry.cwd;
      if (!existing.branch && entry.branch) existing.branch = entry.branch;
      if (existing.contextRemaining == null && entry.contextRemaining != null) existing.contextRemaining = entry.contextRemaining;
      return;
    }
    byKey.set(key, entry);
    out.push(entry);
  };

  for (const group of tree?.groups ?? []) {
    const gName = group.name ?? group.label ?? group.id ?? "";
    for (const child of group.children ?? []) {
      const tabId = child.id ?? null;
      if (Array.isArray(child.panes) && child.panes.length > 0) {
        const inheritParent = child.panes.length === 1 ? child : { cwd: child.cwd, branch: child.branch };
        for (const pane of child.panes) push(pane, gName, tabId, true, inheritParent);
      }
      push(child, gName, tabId, false, null);
    }
  }
  return out;
}

/**
 * Convert `POST /v1/agents/inbox` items into the same flat session shape (merged as fallback).
 * @param {any} inboxResp
 */
export function flattenInboxAgents(inboxResp) {
  const items = Array.isArray(inboxResp?.items) ? inboxResp.items : [];
  /** @type {Array<any>} */
  const out = [];
  for (const it of items) {
    const rawSource = it?.source ?? it?.agent ?? null;
    const rawSession = it?.sessionId ?? it?.session ?? null;
    if (!rawSource || !rawSession) continue;
    const source = normalizeChatSource(rawSource);
    const sessionId = String(rawSession);
    const paneId = it.paneId ?? it.pane ?? null;
    out.push({
      key: `${source}:${sessionId}`,
      source,
      sessionId,
      paneId: paneId ? String(paneId) : null,
      tabId: it.tabId ? String(it.tabId) : null,
      placeKey: it.placeKey ? String(it.placeKey) : null,
      groupName: String(it.project || ""),
      title: String(it.title || it.project || sessionId.slice(0, 8)),
      model: it.model ?? null,
      status: it.status ?? null,
      contextRemaining: typeof it.contextRemaining === "number" ? it.contextRemaining : null,
      cwd: it.cwd ?? null,
      branch: it.branch ?? null,
      statusChangedAt: typeof it.statusChangedAt === "number" ? it.statusChangedAt : null,
      mux: it.mux ?? null,
    });
  }
  return out;
}

/**
 * Merge workspace sessions with inbox sessions.
 * Upgrades hook-pending workspace panes (no `sessionId`) in place when inbox reports a matching session
 * by `placeKey`, `paneId`, `tabId`, or `cwd` so stale pending entries never shadow real sessions.
 * @param {any[]} workspaceSessions
 * @param {any[]} inboxSessions
 */
export function mergeAgentSessions(workspaceSessions, inboxSessions) {
  /** @type {Map<string, any>} */
  const byKey = new Map();
  for (const s of workspaceSessions) byKey.set(s.key, { ...s });

  for (const s of inboxSessions) {
    const existing = byKey.get(s.key);
    if (existing) {
      if (!existing.paneId && s.paneId) existing.paneId = s.paneId;
      if (!existing.tabId && s.tabId) existing.tabId = s.tabId;
      if (!existing.placeKey && s.placeKey) existing.placeKey = s.placeKey;
      if (!existing.model && s.model) existing.model = s.model;
      if (!existing.cwd && s.cwd) existing.cwd = s.cwd;
      if (existing.contextRemaining == null && s.contextRemaining != null) existing.contextRemaining = s.contextRemaining;
      continue;
    }

    // Upgrade a hook-pending workspace entry ONLY when inbox matches the exact same pane or place.
    // Never match by cwd or tab alone, or a brand-new terminal pane in the same folder would hijack an older conversation.
    let upgradedKey = null;
    for (const [k, w] of byKey.entries()) {
      if (w.sessionId || w.source !== s.source) continue;
      const samePlace = Boolean(w.placeKey && s.placeKey && w.placeKey === s.placeKey);
      const samePane = Boolean(w.paneId && s.paneId && stripMachinePrefix(w.paneId, null) === stripMachinePrefix(s.paneId, null));
      if (samePlace || samePane) {
        upgradedKey = k;
        byKey.delete(k);
        byKey.set(s.key, {
          ...w,
          ...s,
          key: s.key,
          sessionId: s.sessionId,
          paneId: w.paneId ?? s.paneId,
          tabId: w.tabId ?? s.tabId,
          placeKey: w.placeKey ?? s.placeKey,
          cwd: w.cwd ?? s.cwd,
          groupName: w.groupName || s.groupName,
        });
        break;
      }
    }
    if (!upgradedKey) byKey.set(s.key, { ...s });
  }
  return Array.from(byKey.values());
}

/**
 * Match a Herdr focused terminal/pane to a moshi-hook workspace agent entry.
 * Always resolves ready sessions (non-empty `sessionId`) across every matcher BEFORE
 * falling back to hook-pending entries so an unstamped pane never masks a live session.
 * @param {any[]} sessions
 * @param {{ machine?: string | null, terminal?: string | null, pane?: string | null, tab?: string | null, cwd?: string | null, app?: string | null }} target
 */
export function resolveWorkspaceAgent(sessions, target) {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  const bareTerm = stripMachinePrefix(target?.terminal, target?.machine);
  const barePane = stripMachinePrefix(target?.pane, target?.machine);
  const bareTab = stripMachinePrefix(target?.tab, target?.machine);
  const src = normalizeChatSource(target?.app);

  const sameId = (candidate, needle) => {
    if (!candidate || !needle) return false;
    return candidate === needle || stripMachinePrefix(candidate, target?.machine) === needle;
  };

  const hasStrictTerminal = Boolean(bareTerm || barePane);

  /** @param {any[]} pool @param {boolean} allowLooseFallback */
  const matchPool = (pool, allowLooseFallback) => {
    if (!pool.length) return null;
    if (bareTerm) {
      const exact = pool.find((s) => sameId(s.paneId, bareTerm) || sameId(s.tabId, bareTerm));
      if (exact) return exact;
    }
    if (barePane) {
      const exactPane = pool.find((s) => sameId(s.paneId, barePane) || sameId(s.tabId, barePane));
      if (exactPane) return exactPane;
    }
    if (hasStrictTerminal) return null;
    if (bareTab) {
      const exactTab = pool.find((s) => sameId(s.tabId, bareTab));
      if (exactTab) return exactTab;
    }
    if (target?.cwd && src) {
      const byCwdSrc = pool.find((s) => s.cwd === target.cwd && s.source === src);
      if (byCwdSrc) return byCwdSrc;
    }
    if (target?.cwd) {
      const byCwd = pool.find((s) => s.cwd === target.cwd);
      if (byCwd) return byCwd;
    }
    if (allowLooseFallback && src) {
      const sameSrc = pool.filter((s) => s.source === src);
      if (sameSrc.length === 1) return sameSrc[0];
    }
    return null;
  };

  const ready = sessions.filter((s) => Boolean(s.sessionId));
  const readyHit = matchPool(ready, !hasStrictTerminal);
  if (readyHit) return readyHit;

  const pending = sessions.filter((s) => !s.sessionId);
  return matchPool(pending, false);
}

/**
 * Extract Codex thread title from a pane/terminal title like `"Respond to greeting | scratch"`.
 * Returns `""` if the title is just the folder name or generic `"codex"`.
 * @param {string | null | undefined} paneTitle
 * @param {string | null | undefined} cwd
 */
export function extractCodexPaneThreadTitle(paneTitle, cwd) {
  const raw = String(paneTitle || "").trim();
  if (!raw) return "";
  const left = raw.split(" | ")[0].trim();
  if (!left) return "";
  const lower = left.toLowerCase();
  if (lower === "codex" || lower === "openai codex") return "";
  const folder = String(cwd || "").replace(/\/+$/, "").split("/").filter(Boolean).at(-1) ?? "";
  if (folder && left === folder) return "";
  return left;
}

/**
 * Parse Codex's `~/.codex/session_index.jsonl` into unique entries ordered newest-first.
 * @param {string} jsonlText
 * @returns {Array<{ id: string, threadName: string, updatedAtMs: number }>}
 */
export function parseCodexSessionIndex(jsonlText) {
  /** @type {Map<string, { id: string, threadName: string, updatedAtMs: number }>} */
  const byId = new Map();
  const lines = String(jsonlText || "").split("\n");
  for (let i = Math.max(0, lines.length - 200); i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      const id = obj?.id ? String(obj.id) : "";
      if (!id) continue;
      const threadName = String(obj.thread_name ?? obj.threadName ?? "").trim();
      const updatedAtMs = obj.updated_at ? Date.parse(String(obj.updated_at)) : 0;
      byId.set(id, { id, threadName, updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : 0 });
    } catch {}
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

/**
 * Match an unbound Codex pane against parsed `session_index.jsonl` entries by exact thread title.
 * @param {Array<{ id: string, threadName: string, updatedAtMs: number }>} entries
 * @param {{ title?: string | null, cwd?: string | null, statusChangedAt?: number | null }} pane
 */
export function matchCodexSessionFromIndex(entries, pane) {
  const wanted = extractCodexPaneThreadTitle(pane?.title, pane?.cwd);
  if (!wanted || !Array.isArray(entries) || entries.length === 0) return null;
  const matches = entries.filter((e) => e.threadName === wanted);
  if (matches.length === 0) return null;
  if (matches.length === 1 || typeof pane?.statusChangedAt !== "number") {
    return { sessionId: matches[0].id, title: matches[0].threadName };
  }
  const targetMs = pane.statusChangedAt * 1000;
  matches.sort((a, b) => Math.abs(a.updatedAtMs - targetMs) - Math.abs(b.updatedAtMs - targetMs));
  return { sessionId: matches[0].id, title: matches[0].threadName };
}

/**
 * Parse the first `session_meta` JSONL line from a Codex rollout file.
 * @param {string} jsonlText
 * @returns {{ id: string, cwd: string | null, timestampMs: number } | null}
 */
export function parseCodexRolloutMeta(jsonlText) {
  const firstLine = String(jsonlText || "").split("\n")[0]?.trim() ?? "";
  if (!firstLine) return null;
  try {
    const row = JSON.parse(firstLine);
    const p = row?.payload ?? row;
    const id = String(p?.id ?? p?.session_id ?? "").trim();
    if (!id) return null;
    const cwd = p?.cwd ? String(p.cwd) : null;
    const ts = p?.timestamp ? Date.parse(String(p.timestamp)) : 0;
    return { id, cwd, timestampMs: Number.isFinite(ts) ? ts : 0 };
  } catch {
    return null;
  }
}

/**
 * Pick the best rollout candidate matching `pane.cwd` and recent turn activity.
 * Avoids attaching an unrelated old rollout to a brand-new untouched Codex pane.
 * @param {Array<{ id: string, cwd: string | null, mtimeMs: number }>} rollouts
 * @param {{ cwd?: string | null, statusChangedAt?: number | null }} pane
 * @param {number} [minActivityMs]
 */
export function matchCodexRolloutForPane(rollouts, pane, minActivityMs = 0) {
  if (!Array.isArray(rollouts) || rollouts.length === 0) return null;
  const sameCwd = pane?.cwd ? rollouts.filter((r) => r.cwd === pane.cwd) : rollouts;
  if (sameCwd.length === 0) return null;
  const statusMs = typeof pane?.statusChangedAt === "number" ? pane.statusChangedAt * 1000 : 0;
  const fresh = sameCwd.filter((r) => {
    const nearStatus = statusMs > 0 && Math.abs(r.mtimeMs - statusMs) <= 30_000;
    const afterPrompt = minActivityMs > 0 && r.mtimeMs >= minActivityMs - 5_000;
    return nearStatus || afterPrompt;
  });
  if (fresh.length === 0) return null;
  if (statusMs > 0) {
    fresh.sort((a, b) => Math.abs(a.mtimeMs - statusMs) - Math.abs(b.mtimeMs - statusMs));
  } else {
    fresh.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }
  return { sessionId: fresh[0].id };
}

/**
 * Parse Pi's `~/.pi/agent/models.json` + optional `settings.json` (`enabledModels`)
 * into session-options model entries `{ id, rawId, label, options }`.
 * @param {string} modelsJsonText
 * @param {string | null} [settingsJsonText]
 */
export function parsePiModelsConfig(modelsJsonText, settingsJsonText = null) {
  let parsed;
  try { parsed = JSON.parse(String(modelsJsonText || "")); } catch { return []; }
  const providers = parsed?.providers;
  if (!providers || typeof providers !== "object") return [];

  /** @type {string[]} */
  let enabledOrder = [];
  if (settingsJsonText) {
    try {
      const st = JSON.parse(settingsJsonText);
      if (Array.isArray(st?.enabledModels)) {
        enabledOrder = st.enabledModels.map((x) => String(x));
      }
    } catch {}
  }

  /** @type {Array<{ id: string, rawId: string, label: string, options: any[] }>} */
  const all = [];
  const seen = new Set();
  const levelLabels = { off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };

  for (const [prov, cfg] of Object.entries(providers)) {
    const list = Array.isArray(cfg?.models) ? cfg.models : [];
    for (const m of list) {
      if (!m?.id) continue;
      const rawId = String(m.id);
      const fullId = `${prov}/${rawId}`;
      if (seen.has(fullId)) continue;
      seen.add(fullId);

      const choices = [];
      if (m.thinkingLevelMap && typeof m.thinkingLevelMap === "object") {
        for (const [k, v] of Object.entries(m.thinkingLevelMap)) {
          if (v != null && k !== "off") {
            choices.push({ value: k, label: levelLabels[k] ?? k });
          }
        }
      }
      const options = choices.length > 0
        ? [{ id: "effort", label: "Thinking Level", category: "thought_level", type: "select", defaultValue: "medium", choices }]
        : (m.reasoning
          ? [{
            id: "effort",
            label: "Thinking Level",
            category: "thought_level",
            type: "select",
            defaultValue: "medium",
            choices: [
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
              { value: "xhigh", label: "Extra" },
            ],
          }]
          : []);

      all.push({
        id: fullId,
        rawId,
        label: String(m.name || rawId),
        options,
      });
    }
  }

  if (enabledOrder.length > 0) {
    const enabledSet = new Set(enabledOrder);
    const enabled = enabledOrder
      .map((key) => all.find((m) => m.id === key || m.rawId === key))
      .filter(Boolean);
    const rest = all.filter((m) => !enabledSet.has(m.id) && !enabledSet.has(m.rawId));
    return [...enabled, ...rest];
  }
  return all;
}

/**
 * Parse Codex's custom model catalog (`~/.codex/my-catalog.json`) into session-options model entries.
 * @param {string} catalogJsonText
 */
export function parseCodexCatalogConfig(catalogJsonText) {
  let parsed;
  try { parsed = JSON.parse(String(catalogJsonText || "")); } catch { return []; }
  const list = Array.isArray(parsed?.models) ? parsed.models : [];
  const levelLabels = { minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max", ultra: "Ultra" };
  return list
    .filter((m) => m?.slug && m.visibility !== "hidden")
    .map((m) => {
      const levels = Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : [];
      const choices = levels
        .map((l) => String(l?.effort ?? l ?? "").toLowerCase())
        .filter(Boolean)
        .map((val) => ({ value: val, label: levelLabels[val] ?? val }));
      const options = choices.length > 0
        ? [{
          id: "effort",
          label: "Thinking Level",
          category: "thought_level",
          type: "select",
          defaultValue: String(m.default_reasoning_level || "medium").toLowerCase(),
          choices,
        }]
        : [];
      return {
        id: String(m.slug),
        rawId: String(m.slug),
        label: String(m.display_name || m.slug),
        options,
      };
    });
}

/** @param {string | Uint8Array} raw @returns {any} */
function parseChatWsJson(raw) {
  try {
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** @param {string} baseUrl @param {string} path @param {Record<string, unknown>} body */
async function postChatGatewayJson(baseUrl, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  /** @type {any} */
  let payload = null;
  try { payload = await res.json(); } catch { payload = null; }
  if (!res.ok) {
    const msg = payload?.error || payload?.message || `HTTP ${res.status}`;
    const err = /** @type {any} */ (new Error(String(msg)));
    err.status = res.status;
    err.code = payload?.code ?? null;
    throw err;
  }
  return payload ?? { ok: true };
}

/** @param {string} baseUrl @param {string} path */
async function getChatGatewayJson(baseUrl, path) {
  const res = await fetch(`${baseUrl}${path}`);
  /** @type {any} */
  let payload = null;
  try { payload = await res.json(); } catch { payload = null; }
  if (!res.ok) {
    const msg = payload?.error || payload?.message || `HTTP ${res.status}`;
    throw new Error(String(msg));
  }
  return payload;
}

/**
 * Create a Moshi Hook backend instance for either the local host (`sshHost = null`)
 * or a remote machine reached via moshi-hook's `/hosts/<sshHost>/` SSH bridge.
 * @param {{ httpBase?: string, wsBase?: string, sshHost?: string | null }} [options]
 */
export function createMoshiHookBackend(options = {}) {
  const prefix = hostBridgePrefix(options.sshHost);
  const httpBase = (options.httpBase ?? MOSHI_HTTP_BASE) + prefix;
  const wsBase = (options.wsBase ?? MOSHI_WS_BASE) + prefix;
  /** @type {string | null} */
  let cachedHome = null;

  const fetchHostHome = async () => {
    if (cachedHome) return cachedHome;
    const res = await getChatGatewayJson(httpBase, "/v1/files/list?path=~");
    if (res?.home) cachedHome = String(res.home);
    return cachedHome;
  };

  const fetchFileText = async (filePath) => {
    const res = await fetch(`${httpBase}/v1/files/download?path=${encodeURIComponent(filePath)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  };

  return {
    name: options.sshHost ? `moshi-hook (${options.sshHost})` : "moshi-hook",
    sshHost: options.sshHost ?? null,

    /**
     * Resolve a Codex pane's session ID even when a shared `codex app-server` daemon
     * runs outside `hc` (so `moshi-hook codex-hook` had no `HC_TERMINAL_ID`).
     * Works locally and across `/hosts/<sshHost>/` using moshi-hook's `/v1/files/*` endpoints.
     * @param {{ title?: string | null, cwd?: string | null, statusChangedAt?: number | null }} pane
     * @param {{ minActivityMs?: number }} [opts]
     */
    async resolveCodexFallbackSession(pane, opts = {}) {
      const home = await fetchHostHome();
      if (!home) return null;

      // 1. Exact thread-title match against ~/.codex/session_index.jsonl (fast, single read)
      try {
        const indexText = await fetchFileText(`${home}/.codex/session_index.jsonl`);
        const entries = parseCodexSessionIndex(indexText);
        const byTitle = matchCodexSessionFromIndex(entries, pane);
        if (byTitle) return byTitle;
      } catch {}

      // 2. Fallback: match newest rollout JSONL in ~/.codex/sessions/YYYY/MM/DD by cwd + mtime
      const refMs = Math.max(
        typeof pane?.statusChangedAt === "number" ? pane.statusChangedAt * 1000 : 0,
        opts.minActivityMs ?? 0,
        Date.now(),
      );
      const d = new Date(refMs);
      const pad2 = (n) => String(n).padStart(2, "0");
      const dirs = Array.from(new Set([
        `${home}/.codex/sessions/${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`,
        `${home}/.codex/sessions/${d.getUTCFullYear()}/${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())}`,
      ]));
      /** @type {Array<{ path: string, mtimeMs: number }>} */
      const files = [];
      for (const dir of dirs) {
        try {
          const listing = await getChatGatewayJson(httpBase, `/v1/files/list?path=${encodeURIComponent(dir)}`);
          for (const entry of listing?.entries ?? []) {
            if (entry?.type === "file" && String(entry.name || "").endsWith(".jsonl") && entry.path) {
              files.push({ path: String(entry.path), mtimeMs: Number(entry.mtime || 0) });
            }
          }
        } catch {}
      }
      files.sort((a, b) => b.mtimeMs - a.mtimeMs);

      const statusMs = typeof pane?.statusChangedAt === "number" ? pane.statusChangedAt * 1000 : 0;
      const minMs = opts.minActivityMs ?? 0;
      const candidates = files
        .filter((f) => (statusMs > 0 && Math.abs(f.mtimeMs - statusMs) <= 30_000) || (minMs > 0 && f.mtimeMs >= minMs - 5_000))
        .slice(0, 4);

      /** @type {Array<{ id: string, cwd: string | null, mtimeMs: number }>} */
      const parsed = [];
      for (const file of candidates) {
        try {
          const text = await fetchFileText(file.path);
          const meta = parseCodexRolloutMeta(text);
          if (meta) parsed.push({ id: meta.id, cwd: meta.cwd, mtimeMs: file.mtimeMs });
        } catch {}
      }
      return matchCodexRolloutForPane(parsed, pane, minMs);
    },

    probeVersion() {
      return getChatGatewayJson(httpBase, "/v1/version");
    },

    fetchMuxes() {
      return getChatGatewayJson(httpBase, "/v1/muxes");
    },

    /** @param {string} [mux] */
    fetchWorkspaces(mux = "hc") {
      const qs = mux ? `?mux=${encodeURIComponent(mux)}` : "";
      return getChatGatewayJson(httpBase, `/v1/workspaces${qs}`);
    },

    fetchInbox() {
      return postChatGatewayJson(httpBase, "/v1/agents/inbox", { maxItems: 64 });
    },

    /** @param {{ source: string, sessionId: string, kind: "commands" | "files" | "skills", query?: string, limit?: number }} req */
    fetchComposerSuggestions(req) {
      const qs = [
        `source=${encodeURIComponent(req.source)}`,
        `session=${encodeURIComponent(req.sessionId)}`,
        `kind=${encodeURIComponent(req.kind)}`,
        `limit=${encodeURIComponent(String(req.limit ?? 15))}`,
      ];
      if (req.query) qs.push(`query=${encodeURIComponent(req.query)}`);
      return getChatGatewayJson(httpBase, `/v1/composer/suggestions?${qs.join("&")}`);
    },

    /** @param {{ source: string, sessionId: string }} req */
    async fetchSessionOptions(req) {
      const qs = `source=${encodeURIComponent(req.source)}&session=${encodeURIComponent(req.sessionId)}`;
      let base = null;
      try { base = await getChatGatewayJson(httpBase, `/v1/session/options?${qs}`); } catch { base = null; }
      const src = normalizeChatSource(req.source);
      const baseModels = Array.isArray(base?.models) ? base.models : [];

      // Enrich Pi (where moshi-hook returns empty models) or Codex (custom model_catalog_json) from host config files.
      if (src === "pi") {
        try {
          const home = await fetchHostHome();
          if (home) {
            const [modelsText, settingsText] = await Promise.all([
              fetchFileText(`${home}/.pi/agent/models.json`).catch(() => ""),
              fetchFileText(`${home}/.pi/agent/settings.json`).catch(() => ""),
            ]);
            const piModels = parsePiModelsConfig(modelsText, settingsText);
            if (piModels.length > 0) {
              return {
                ...(base ?? { source: "pi", sessionId: req.sessionId, current: {} }),
                supported: true,
                models: piModels,
              };
            }
          }
        } catch {}
      } else if (src === "codex") {
        try {
          const home = await fetchHostHome();
          if (home) {
            const catalogText = await fetchFileText(`${home}/.codex/my-catalog.json`).catch(() => "");
            const customModels = parseCodexCatalogConfig(catalogText);
            if (customModels.length > 0) {
              const seen = new Set(customModels.map((m) => m.id));
              const merged = [...customModels, ...baseModels.filter((m) => !seen.has(m?.id))];
              return {
                ...(base ?? { source: "codex", sessionId: req.sessionId, current: {} }),
                supported: true,
                models: merged,
              };
            }
          }
        } catch {}
      }
      return base;
    },

    /**
     * Open `/events` WebSocket and stream frames until closed or errored.
     * @param {(frame: any) => void} onFrame
     * @param {(err: string | null) => void} onClose
     */
    async openEventsStream(onFrame, onClose) {
      const sock = await WebSocket.connect(`${wsBase}/events`);
      let closed = false;
      const watch = async (spec) => {
        if (closed) return;
        await sock.write(JSON.stringify({ watch: spec }));
      };
      const close = async () => {
        if (closed) return;
        closed = true;
        try { await sock.close(); } catch {}
      };
      const loop = (async () => {
        try {
          while (!closed) {
            const raw = await sock.read();
            const frame = parseChatWsJson(raw);
            if (frame) onFrame(frame);
          }
          onClose(null);
        } catch (err) {
          if (!closed) {
            closed = true;
            onClose(String(err?.message ?? err));
          }
        }
      })();
      return { watch, close, done: loop };
    },

    /**
     * Open `/v2/transcripts` WebSocket for normalized chat messages.
     * @param {{ source: string, sessionId: string, agentId?: string | null, limit?: number, resumeWindow?: Array<{id: string, etag: string}> }} spec
     * @param {(frame: any) => void} onFrame
     * @param {(err: string | null) => void} onClose
     */
    async openTranscriptStream(spec, onFrame, onClose) {
      const params = [
        `session=${encodeURIComponent(spec.sessionId)}`,
        `source=${encodeURIComponent(spec.source)}`,
        `limit=${encodeURIComponent(String(spec.limit ?? 50))}`,
        "prompts=1",
      ];
      if (spec.agentId) params.push(`agent=${encodeURIComponent(spec.agentId)}`);
      const hasResume = Array.isArray(spec.resumeWindow) && spec.resumeWindow.length > 0;
      if (hasResume) params.push("resume=1");

      const sock = await WebSocket.connect(`${wsBase}/v2/transcripts?${params.join("&")}`);
      let closed = false;
      if (hasResume) {
        await sock.write(JSON.stringify({ type: "resume", window: spec.resumeWindow.slice(-2000) }));
      }
      const send = async (payload) => {
        if (closed) return;
        await sock.write(JSON.stringify(payload));
      };
      const close = async () => {
        if (closed) return;
        closed = true;
        try { await sock.close(); } catch {}
      };
      const loop = (async () => {
        try {
          while (!closed) {
            const raw = await sock.read();
            const frame = parseChatWsJson(raw);
            if (frame) onFrame(frame);
          }
          onClose(null);
        } catch (err) {
          if (!closed) {
            closed = true;
            onClose(String(err?.message ?? err));
          }
        }
      })();
      return {
        loadOlder: (limit = 50) => send({ type: "older", limit }),
        loadUntil: (messageId) => send({ type: "older", until: messageId }),
        markRewind: (messageId) => send({ type: "rewind", messageId }),
        reset: () => send({ type: "reset" }),
        close,
        done: loop,
      };
    },

    /**
     * Send a prompt to an active agent session (by `sessionId`) or a pane whose session
     * is unbound in moshi-hook (fresh Codex or shared `codex app-server` outside `hc`).
     * @param {{ source: string, sessionId?: string | null, paneId?: string | null, tabId?: string | null, mux?: string | null, paneBoundByFallback?: boolean, text: string }} req
     */
    sendPrompt(req) {
      if (req.sessionId && !req.paneBoundByFallback) {
        return postChatGatewayJson(httpBase, "/v1/prompt", {
          source: req.source,
          sessionId: req.sessionId,
          text: req.text,
        });
      }
      const qs = req.mux ? `?mux=${encodeURIComponent(req.mux)}` : "";
      /** @type {Record<string, unknown>} */
      const body = { source: req.source, text: req.text };
      if (req.paneId) body.pane = req.paneId;
      else if (req.tabId) body.tab = req.tabId;
      return postChatGatewayJson(httpBase, `/v1/prompt${qs}`, body);
    },

    /** @param {{ source: string, sessionId: string, keys: string[] }} req */
    sendKeys(req) {
      return postChatGatewayJson(httpBase, "/v1/keys", {
        source: req.source,
        sessionId: req.sessionId,
        keys: req.keys,
      });
    },

    /** @param {{ source: string, sessionId: string, actionId: string, decision: "approve" | "deny" }} req */
    answerApproval(req) {
      return postChatGatewayJson(httpBase, "/v1/approvals/answer", req);
    },

    /** @param {{ source: string, sessionId: string, toolUseId: string, questions: any[], answers: any[] }} req */
    answerQuestion(req) {
      return postChatGatewayJson(httpBase, "/v1/questions/answer", req);
    },

    /** @param {{ source: string, sessionId: string, toolUseId?: string, prompt: any }} req */
    answerPlan(req) {
      return postChatGatewayJson(httpBase, "/v1/plans/answer", req);
    },

    /** @param {{ source: string, sessionId: string, prompt: string, occurrence?: number, restore: "conversation" | "code-and-conversation" }} req */
    rewindSession(req) {
      return postChatGatewayJson(httpBase, "/v1/rewind", {
        source: req.source,
        sessionId: req.sessionId,
        prompt: req.prompt,
        occurrence: req.occurrence ?? 0,
        restore: req.restore,
      });
    },

    /** @param {{ source: string, sessionId: string, taskId: string }} req */
    stopBackgroundShell(req) {
      return postChatGatewayJson(httpBase, "/v1/shells/stop", req);
    },
  };
}
