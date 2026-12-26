// @ts-check
// Chat View session lifecycle: gateway/SSH connection, workspace & inbox sync,
// Codex fallback discovery, transcript streaming, draft persistence, and background detector.
import { focused, panes, spaces, hc, shared, setShared } from "herdr";
import {
  createMoshiHookBackend,
  flattenInboxAgents,
  flattenWorkspaceAgents,
  getAgentCapabilities,
  mergeAgentSessions,
  normalizeChatSource,
  pickHerdrCoreMux,
  resolveWorkspaceAgent,
  stripMachinePrefix,
} from "./chat-backend.js";
import {
  applyTranscriptFrame,
  createEmptyTranscriptState,
  reconcileLocalEchoes,
} from "./chat-model.js";
import { CHAT_ACTION_KEY, CHAT_DETECTED_KEY } from "./chat-overlays.js";

const CHAT_DRAFTS_KEY = "tendr.chat.drafts";

/** @param {string} key @param {any} fallback */
export function readChatStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

/** @param {string} key @param {any} value */
export function writeChatStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

/** @param {any} view */
export function chatState(view) {
  return view.chat;
}

/**
 * Resolve a Herdr machine name (`judy`) to its SSH target via `hc machine ls --json`.
 * @param {Record<string, string>} cache
 * @param {string} machine
 */
export async function resolveMachineSshTarget(cache, machine) {
  if (cache[machine]) return cache[machine];
  try {
    const res = await hc(["machine", "ls", "--json"]);
    if (res?.code === 0 && res.stdout) {
      const parsed = JSON.parse(res.stdout);
      for (const m of parsed?.machines ?? []) {
        if (m?.name && m?.target) cache[m.name] = String(m.target);
      }
    }
  } catch {}
  return cache[machine] ?? machine;
}

/**
 * Create the structured state object owned by a Chat View instance.
 * @param {{ backend?: any, composer: any, questionOtherInput: any, findInput: any }} deps
 */
export function createChatState(deps) {
  const prevAction = /** @type {any} */ (shared(CHAT_ACTION_KEY));
  return {
    customBackend: deps.backend ?? null,
    backend: deps.backend ?? createMoshiHookBackend(),
    connectedHost: /** @type {string | null | undefined} */ (undefined),
    resolvedSshHost: /** @type {string | null} */ (null),
    machineTargets: /** @type {Record<string, string>} */ ({}),
    muxId: "hc",
    gatewaySeq: 0,
    gatewayStatus: "connecting",
    gatewayVersion: /** @type {string | null} */ (null),
    gatewayError: /** @type {string | null} */ (null),
    connectingGateway: false,
    eventsStream: /** @type {any} */ (null),
    transcriptStream: /** @type {any} */ (null),
    transcriptSeq: 0,
    subscribedKey: /** @type {string | null} */ (null),
    subscribedPaneId: /** @type {string | null} */ (null),
    subscribedHadNoSession: false,
    workspaceSessions: /** @type {any[]} */ ([]),
    inboxSessions: /** @type {any[]} */ ([]),
    fallbackSessions: /** @type {Record<string, { sessionId: string, title?: string }>} */ ({}),
    probingCodexFallback: false,
    lastCodexProbeAt: 0,
    lastCodexProbeKey: "",
    lastPromptSentAt: 0,
    sessions: /** @type {any[]} */ ([]),
    pinnedSessionKey: /** @type {string | null} */ (null),
    lastActionSeq: typeof prevAction?.seq === "number" ? prevAction.seq : 0,
    hoveredNavIdx: /** @type {number | "load-older" | null} */ (null),
    findOpen: false,
    findQuery: "",
    focusedPromptId: /** @type {string | null} */ (null),
    jumpStartTurnId: /** @type {string | null} */ (null),
    feedScrollY: 0,
    feedViewportH: 0,
    feedColZeroY: /** @type {number | null} */ (null),
    feedContentH: 0,
    turnHeights: /** @type {Map<string, number>} */ (new Map()),
    visibleTurnIds: /** @type {string[]} */ ([]),
    feedScrollEpoch: 0,
    liveAgentPaneId: /** @type {string | null} */ (null),
    activeSubagentId: /** @type {string | null} */ (null),
    approvalExpanded: false,
    rewindPromptId: /** @type {string | null} */ (null),
    transcript: createEmptyTranscriptState(),
    agentStatus: /** @type {any} */ (null),
    sessionOptions: /** @type {any} */ (null),
    localEchoes: /** @type {any[]} */ ([]),
    expandOverrides: /** @type {Map<string, boolean>} */ (new Map()),
    drafts: readChatStorage(CHAT_DRAFTS_KEY, {}),
    draftSessionKey: /** @type {string | null} */ (null),
    suggestions: /** @type {any[]} */ ([]),
    suggestionTrigger: /** @type {any} */ (null),
    suggestionSeq: 0,
    attachments: /** @type {Array<{ path: string, name: string }>} */ ([]),
    pickingFile: false,
    attaching: false,
    composer: deps.composer,
    questionOtherInput: deps.questionOtherInput,
    findInput: deps.findInput,
    questionSelections: /** @type {Record<number, Set<number>>} */ ({}),
    sending: false,
    interrupting: false,
    actionBusy: false,
    actionError: /** @type {string | null} */ (null),
    demoMode: false,
    demo: /** @type {any} */ (null),
  };
}

/**
 * Always-mounted detector hosted by `tabs` so `pane.js` knows whether moshi-hook has
 * detected a live agent session for each terminal BEFORE Chat View is ever opened.
 * @param {any} view
 * @param {any} cx
 * @param {{ backend?: any }} [opts]
 */
export function initChatDetector(view, cx, opts = {}) {
  view.chatDetector = {
    customBackend: opts.backend ?? null,
    machineTargets: /** @type {Record<string, string>} */ ({}),
    host: /** @type {string | null | undefined} */ (undefined),
    seq: 0,
    stream: null,
    offline: false,
  };
  if (!cx?.spawn) return;
  syncChatDetector(view, cx);
  cx.timer?.every?.(6000, (tickCx) => {
    const d = view.chatDetector;
    if (d?.offline) {
      d.host = undefined;
      syncChatDetector(view, tickCx);
    }
  });
}

/**
 * Safely synchronize the detector to the active space's machine (never calls cx.notify() synchronously).
 * @param {any} view
 * @param {any} cx
 */
export function syncChatDetector(view, cx) {
  const d = view?.chatDetector;
  if (!d || !cx?.spawn) return;
  const space = spaces().find((s) => s.active);
  const wantHost = space?.machine ?? null;
  if (d.host === wantHost) return;
  d.host = wantHost;
  d.offline = false;
  const seq = ++d.seq;

  cx.spawn(async () => {
    if (d.stream) {
      const prev = d.stream;
      d.stream = null;
      try { await prev.close(); } catch {}
    }
    if (d.seq !== seq) return;

    const sshHost = wantHost ? await resolveMachineSshTarget(d.machineTargets, wantHost) : null;
    if (d.seq !== seq) return;
    const backend = d.customBackend ?? createMoshiHookBackend({ sshHost });

    let muxId = "hc";
    if (typeof backend.fetchMuxes === "function") {
      try {
        const muxes = await backend.fetchMuxes();
        if (d.seq !== seq) return;
        muxId = pickHerdrCoreMux(muxes);
      } catch {}
    }

    let wsSessions = [];
    let inboxSessions = [];
    let lastInboxRefresh = 0;
    const publish = (status, error = null) => {
      if (d.seq !== seq) return;
      setShared(CHAT_DETECTED_KEY, {
        host: wantHost,
        sshHost,
        mux: muxId,
        status,
        error,
        sessions: mergeAgentSessions(wsSessions, inboxSessions),
      });
    };
    const maybeRefreshInbox = () => {
      if (typeof backend.fetchInbox !== "function") return;
      const now = Date.now();
      if (now - lastInboxRefresh < 4000) return;
      lastInboxRefresh = now;
      backend.fetchInbox()
        .then((res) => {
          if (d.seq !== seq || !res) return;
          inboxSessions = flattenInboxAgents(res);
          publish("connected");
        })
        .catch(() => {});
    };

    try {
      const stream = await backend.openEventsStream(
        (frame) => {
          if (d.seq !== seq) return;
          if (frame.workspaces) {
            wsSessions = flattenWorkspaceAgents(frame.workspaces);
            publish("connected");
            if (wsSessions.some((s) => !s.sessionId)) maybeRefreshInbox();
          }
        },
        (err) => {
          if (d.seq !== seq) return;
          d.stream = null;
          d.offline = true;
          publish("offline", err);
        },
      );
      if (d.seq !== seq) {
        await stream.close();
        return;
      }
      d.stream = stream;
      await stream.watch({ workspaces: true, mux: muxId });

      const [wsRes, inboxRes] = await Promise.all([
        typeof backend.fetchWorkspaces === "function" ? backend.fetchWorkspaces(muxId).catch(() => null) : Promise.resolve(null),
        typeof backend.fetchInbox === "function" ? backend.fetchInbox().catch(() => null) : Promise.resolve(null),
      ]);
      if (d.seq !== seq) return;
      if (wsRes) wsSessions = flattenWorkspaceAgents(wsRes);
      if (inboxRes) inboxSessions = flattenInboxAgents(inboxRes);
      publish("connected");
    } catch (err) {
      if (d.seq !== seq) return;
      d.offline = true;
      publish("offline", String(err?.message ?? err));
    }
  });
}

/** @param {any} view */
export async function closeChatDetector(view) {
  const d = view?.chatDetector;
  if (!d) return;
  d.seq += 1;
  if (d.stream) {
    const prev = d.stream;
    d.stream = null;
    try { await prev.close(); } catch {}
  }
}

/**
 * Overlay fallback-discovered Codex session IDs onto unbound workspace panes.
 * Native moshi-hook session bindings always win when present.
 * @param {any} st
 * @param {any[]} sessions
 */
function applyFallbackSessions(st, sessions) {
  const map = st.fallbackSessions;
  if (!map) return sessions;
  return sessions.map((s) => {
    if (s.sessionId || !s.paneId) return s;
    const fb = map[s.paneId];
    if (!fb?.sessionId) return s;
    return {
      ...s,
      key: `${s.source}:${fb.sessionId}`,
      sessionId: fb.sessionId,
      title: fb.title || s.title,
      paneBoundByFallback: true,
    };
  });
}

/** @param {any} view */
export function activeFocusTarget(view) {
  const f = focused();
  const space = spaces().find((s) => s.active);
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const machine = f?.pane === null
    ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null)
    : space?.machine ?? null;
  return {
    machine,
    terminal: f?.terminal ?? pane?.terminal ?? null,
    pane: f?.pane ?? pane?.pane ?? null,
    tab: f?.tab ?? pane?.tab ?? null,
    cwd: pane?.cwd ?? f?.cwd ?? space?.folder ?? null,
    app: pane?.app ?? pane?.program?.key ?? null,
    pinnedKey: view.chat.pinnedSessionKey,
  };
}

/** @param {any} view */
export function currentChatResolution(view) {
  const st = chatState(view);
  if (st.demoMode && st.demo) return { session: st.demo.session };

  if (st.pinnedSessionKey) {
    const found = st.sessions.find((s) => s.key === st.pinnedSessionKey);
    if (found) return { session: found };
  }
  const target = activeFocusTarget(view);
  const matched = resolveWorkspaceAgent(st.sessions, target);
  if (matched) return { session: matched };

  // When Herdr sees an agent process running in the focused terminal (e.g. a brand-new Pi/Codex
  // session before its first prompt creates a hook sessionId), synthesize a fresh pane-scoped
  // session rather than attaching an unrelated older conversation from inbox.
  if (target.terminal) {
    const activePane = target.pane ? (panes() ?? []).find((p) => p.pane === target.pane) : null;
    if (st.gatewayStatus === "connected" && activePane?.program?.agent) {
      const bareTerm = stripMachinePrefix(target.terminal, target.machine);
      const src = normalizeChatSource(target.app ?? activePane.program.key ?? activePane.program.name);
      if (bareTerm && src) {
        return {
          session: {
            key: `${src}:pane:${bareTerm}`,
            source: src,
            sessionId: null,
            paneId: bareTerm,
            tabId: target.tab ? stripMachinePrefix(target.tab, target.machine) : null,
            placeKey: null,
            groupName: "",
            title: String(activePane.program.name || getAgentCapabilities(src).label),
            model: null,
            status: "idle",
            contextRemaining: null,
            cwd: target.cwd ?? null,
            branch: null,
            statusChangedAt: null,
          },
        };
      }
    }
    return { session: null };
  }

  const readySessions = st.sessions.filter((s) => Boolean(s.sessionId));
  if (readySessions.length === 1) return { session: readySessions[0] };
  if (st.sessions.length === 1) return { session: st.sessions[0] };
  return { session: null };
}

/** @param {any} view @param {string | null} nextKey */
export function syncDraftForSession(view, nextKey) {
  const st = chatState(view);
  if (st.draftSessionKey === nextKey) return;
  if (st.draftSessionKey) {
    const currentText = st.composer.value();
    if (currentText) st.drafts[st.draftSessionKey] = currentText;
    else delete st.drafts[st.draftSessionKey];
    writeChatStorage(CHAT_DRAFTS_KEY, st.drafts);
  }
  st.draftSessionKey = nextKey;
  st.composer.set_value(nextKey ? (st.drafts[nextKey] ?? "") : "");
}

/** @param {any} view */
export function clearDraftForCurrentSession(view) {
  const st = chatState(view);
  if (!st.draftSessionKey) return;
  delete st.drafts[st.draftSessionKey];
  writeChatStorage(CHAT_DRAFTS_KEY, st.drafts);
}

/** @param {any} view */
export async function stopTranscriptStream(view) {
  const st = chatState(view);
  st.transcriptSeq += 1;
  if (st.transcriptStream) {
    const prev = st.transcriptStream;
    st.transcriptStream = null;
    try { await prev.close(); } catch {}
  }
}

/** @param {any} view */
export async function stopEventsStream(view) {
  const st = chatState(view);
  st.gatewaySeq += 1;
  st.connectingGateway = false;
  if (st.eventsStream) {
    const ev = st.eventsStream;
    st.eventsStream = null;
    try { await ev.close(); } catch {}
  }
}

/**
 * Asynchronously resolve an unbound Codex pane's session ID (e.g. when `codex app-server`
 * runs outside `hc`) via moshi-hook's `/v1/files/*` API. Never calls `cx.notify()` synchronously.
 * @param {any} view
 * @param {any} cx
 * @param {{ force?: boolean }} [opts]
 */
export function probeCodexFallback(view, cx, opts = {}) {
  const st = chatState(view);
  if (st.demoMode || typeof st.backend?.resolveCodexFallbackSession !== "function") return;
  const { session } = currentChatResolution(view);
  if (!session || session.sessionId || session.source !== "codex" || !session.paneId) return;
  const now = Date.now();
  const probeKey = `${session.paneId}|${session.title || ""}`;
  if (!opts.force && (st.probingCodexFallback || (st.lastCodexProbeKey === probeKey && now - st.lastCodexProbeAt < 1500))) return;
  st.probingCodexFallback = true;
  st.lastCodexProbeAt = now;
  st.lastCodexProbeKey = probeKey;
  const seq = st.gatewaySeq;
  const paneSnapshot = { ...session };

  cx.spawn(async (cx) => {
    try {
      const found = await st.backend.resolveCodexFallbackSession(paneSnapshot, {
        minActivityMs: st.lastPromptSentAt,
      });
      if (st.gatewaySeq !== seq || st.demoMode) return;
      if (found?.sessionId) {
        st.fallbackSessions[paneSnapshot.paneId] = {
          sessionId: found.sessionId,
          title: found.title || paneSnapshot.title,
        };
        st.sessions = applyFallbackSessions(st, mergeAgentSessions(st.workspaceSessions, st.inboxSessions));
        const next = currentChatResolution(view).session;
        syncChatSubscriptions(view, next, cx);
        cx.notify();
      }
    } catch {} finally {
      if (st.gatewaySeq === seq) st.probingCodexFallback = false;
    }
  });
}

/**
 * Subscribe to `/v2/transcripts` and `/events` agent watch for `session`.
 * Never calls `cx.notify()` synchronously so it is safe to trigger from `renderChat`.
 * @param {any} view @param {any} session @param {any} cx
 */
export function syncChatSubscriptions(view, session, cx) {
  const st = chatState(view);
  if (st.demoMode) return;
  const nextKey = session ? `${st.connectedHost ?? "local"}::${session.key}::${st.activeSubagentId ?? ""}` : null;
  if (nextKey === st.subscribedKey) return;
  const upgradingSamePane = Boolean(
    session?.sessionId
    && session?.paneId
    && st.subscribedPaneId === session.paneId
    && st.subscribedHadNoSession,
  );
  st.subscribedKey = nextKey;
  st.subscribedPaneId = session?.paneId ?? null;
  st.subscribedHadNoSession = Boolean(session && !session.sessionId);
  st.actionError = null;
  st.interrupting = false;
  st.approvalExpanded = false;
  st.rewindPromptId = null;
  st.focusedPromptId = null;
  st.jumpStartTurnId = null;
  st.feedScrollY = 0;
  st.feedColZeroY = null;
  st.feedContentH = 0;
  st.turnHeights.clear();
  st.visibleTurnIds = [];
  st.feedScrollEpoch += 1;
  st.suggestions = [];
  st.suggestionTrigger = null;
  st.questionSelections = {};
  st.questionOtherInput.set_value("");
  st.expandOverrides.clear();
  if (!upgradingSamePane) st.localEchoes = [];
  syncDraftForSession(view, session?.key ?? null);

  cx.spawn(async (cx) => {
    await stopTranscriptStream(view);
    if (!session || !session.sessionId) {
      st.transcript = session
        ? { ...createEmptyTranscriptState(), status: "live" }
        : createEmptyTranscriptState();
      st.agentStatus = null;
      st.sessionOptions = null;
      cx.notify();
      return;
    }

    const seq = st.transcriptSeq;
    const backend = st.backend;
    st.transcript = { ...createEmptyTranscriptState(), status: "connecting" };
    st.agentStatus = null;
    st.sessionOptions = null;
    cx.notify();

    if (st.eventsStream) {
      try {
        await st.eventsStream.watch({
          workspaces: true,
          mux: st.muxId,
          agent: { source: session.source, session: session.sessionId },
        });
      } catch {}
    }

    if (typeof backend.fetchSessionOptions === "function") {
      backend.fetchSessionOptions({ source: session.source, sessionId: session.sessionId })
        .then((opts) => {
          if (st.transcriptSeq === seq && !st.demoMode) {
            st.sessionOptions = opts;
            cx.notify();
          }
        })
        .catch(() => {});
    }

    try {
      const stream = await backend.openTranscriptStream(
        {
          source: session.source,
          sessionId: session.sessionId,
          agentId: st.activeSubagentId,
          limit: 50,
        },
        (frame) => {
          if (st.transcriptSeq !== seq || st.demoMode) return;
          st.transcript = applyTranscriptFrame(st.transcript, frame);
          st.localEchoes = reconcileLocalEchoes(st.localEchoes, st.transcript.messages);
          cx.notify();
        },
        (err) => {
          if (st.transcriptSeq !== seq || st.demoMode) return;
          st.transcriptStream = null;
          if (err) {
            st.transcript = { ...st.transcript, status: "error", error: err };
            st.subscribedKey = null;
          }
          cx.notify();
        },
      );
      if (st.transcriptSeq !== seq) {
        await stream.close();
        return;
      }
      st.transcriptStream = stream;
    } catch (err) {
      if (st.transcriptSeq !== seq) return;
      st.transcript = { ...st.transcript, status: "error", error: String(err?.message ?? err) };
      st.subscribedKey = null;
      cx.notify();
    }
  });
}

/**
 * Connect (or switch) to the moshi-hook gateway for `machine`.
 * NEVER calls `cx.notify()` synchronously — all notifications happen inside `cx.spawn`.
 * @param {any} view @param {string | null} machine @param {any} cx
 */
export function connectChatGateway(view, machine, cx) {
  const st = chatState(view);
  if (st.demoMode) return;
  const hostKey = machine ?? null;
  if (st.connectedHost === hostKey && (st.connectingGateway || st.eventsStream)) return;

  st.connectedHost = hostKey;
  st.connectingGateway = true;
  st.gatewayStatus = "connecting";
  st.gatewayError = null;
  st.sessions = [];
  st.workspaceSessions = [];
  st.inboxSessions = [];
  st.fallbackSessions = {};
  st.probingCodexFallback = false;
  st.lastCodexProbeAt = 0;
  st.lastCodexProbeKey = "";
  st.lastPromptSentAt = 0;
  st.pinnedSessionKey = null;
  st.activeSubagentId = null;
  st.subscribedKey = null;

  cx.spawn(async (cx) => {
    await stopTranscriptStream(view);
    await stopEventsStream(view);
    const seq = st.gatewaySeq;

    const sshHost = hostKey ? await resolveMachineSshTarget(st.machineTargets, hostKey) : null;
    if (st.gatewaySeq !== seq || st.demoMode) return;
    st.resolvedSshHost = sshHost;
    const backend = st.customBackend ?? createMoshiHookBackend({ sshHost });
    st.backend = backend;

    let muxId = "hc";
    if (typeof backend.fetchMuxes === "function") {
      try {
        const muxes = await backend.fetchMuxes();
        if (st.gatewaySeq !== seq || st.demoMode) return;
        muxId = pickHerdrCoreMux(muxes);
      } catch {}
    }
    st.muxId = muxId;

    let lastInboxRefresh = 0;
    const maybeRefreshInbox = () => {
      if (typeof backend.fetchInbox !== "function") return;
      const now = Date.now();
      if (now - lastInboxRefresh < 4000) return;
      lastInboxRefresh = now;
      backend.fetchInbox()
        .then((res) => {
          if (st.gatewaySeq !== seq || st.demoMode || !res) return;
          st.inboxSessions = flattenInboxAgents(res);
          st.sessions = applyFallbackSessions(st, mergeAgentSessions(st.workspaceSessions, st.inboxSessions));
          setShared(CHAT_DETECTED_KEY, {
            host: hostKey, sshHost, mux: muxId, status: "connected", error: null, sessions: st.sessions,
          });
          const { session } = currentChatResolution(view);
          syncChatSubscriptions(view, session, cx);
          probeCodexFallback(view, cx);
          cx.notify();
        })
        .catch(() => {});
    };

    try {
      const stream = await backend.openEventsStream(
        (frame) => {
          if (st.gatewaySeq !== seq || st.demoMode) return;
          if (frame.gateway) {
            st.gatewayVersion = frame.gateway.version ?? null;
            st.gatewayStatus = "connected";
            st.gatewayError = null;
          }
          if (frame.workspaces) {
            st.workspaceSessions = flattenWorkspaceAgents(frame.workspaces);
            st.sessions = applyFallbackSessions(st, mergeAgentSessions(st.workspaceSessions, st.inboxSessions));
            st.gatewayStatus = "connected";
            setShared(CHAT_DETECTED_KEY, {
              host: hostKey, sshHost, mux: muxId, status: "connected", error: null, sessions: st.sessions,
            });
            if (st.sessions.some((s) => !s.sessionId)) maybeRefreshInbox();
          }
          if (frame.agentStatus) {
            const { session } = currentChatResolution(view);
            if (session && frame.agentStatus.session === session.sessionId) {
              st.agentStatus = frame.agentStatus;
              if (frame.agentStatus.status !== "working") st.interrupting = false;
            }
          }
          const { session } = currentChatResolution(view);
          syncChatSubscriptions(view, session, cx);
          probeCodexFallback(view, cx);
          cx.notify();
        },
        (err) => {
          if (st.gatewaySeq !== seq) return;
          st.eventsStream = null;
          st.connectingGateway = false;
          st.gatewayStatus = "offline";
          st.gatewayError = err;
          st.subscribedKey = null;
          cx.notify();
        },
      );
      if (st.gatewaySeq !== seq) {
        await stream.close();
        return;
      }
      st.eventsStream = stream;
      st.connectingGateway = false;
      st.gatewayStatus = "connected";
      await stream.watch({ workspaces: true, mux: muxId });

      const [wsRes, inboxRes] = await Promise.all([
        typeof backend.fetchWorkspaces === "function" ? backend.fetchWorkspaces(muxId).catch(() => null) : Promise.resolve(null),
        typeof backend.fetchInbox === "function" ? backend.fetchInbox().catch(() => null) : Promise.resolve(null),
      ]);
      if (st.gatewaySeq !== seq || st.demoMode) return;
      if (wsRes) st.workspaceSessions = flattenWorkspaceAgents(wsRes);
      if (inboxRes) st.inboxSessions = flattenInboxAgents(inboxRes);
      st.sessions = applyFallbackSessions(st, mergeAgentSessions(st.workspaceSessions, st.inboxSessions));
      setShared(CHAT_DETECTED_KEY, {
        host: hostKey, sshHost, mux: muxId, status: "connected", error: null, sessions: st.sessions,
      });
      const { session } = currentChatResolution(view);
      syncChatSubscriptions(view, session, cx);
      probeCodexFallback(view, cx);
      cx.notify();
    } catch (err) {
      if (st.gatewaySeq !== seq) return;
      st.connectingGateway = false;
      st.gatewayStatus = "offline";
      st.gatewayError = String(err?.message ?? err);
      cx.notify();
    }
  });
}

/** @param {any} view */
export async function closeChat(view) {
  const st = view?.chat;
  if (!st) return;
  if (st.draftSessionKey) {
    const val = st.composer?.value?.() ?? "";
    if (val) st.drafts[st.draftSessionKey] = val;
    writeChatStorage(CHAT_DRAFTS_KEY, st.drafts);
  }
  await stopTranscriptStream(view);
  await stopEventsStream(view);
  try { st.composer?.release?.(); } catch {}
  try { st.questionOtherInput?.release?.(); } catch {}
  try { st.findInput?.release?.(); } catch {}
}
