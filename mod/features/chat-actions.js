// @ts-check
// Chat View command & I/O controller: terminal surface switching, unified key/slash-command
// transport (handling Pi's argument autocomplete), composer submission, file attach/drop,
// composer suggestions, approvals, plans, questions, rewind, and interrupt.
import { panes, hc, exec, run, window } from "herdr";
import { baseName, shQuote, SSH_MUX_ARGS } from "./sftp-ops.js";
import { createLocalEcho, detectComposerTrigger } from "./chat-model.js";
import {
  activeFocusTarget,
  chatState,
  clearDraftForCurrentSession,
  currentChatResolution,
  probeCodexFallback,
  resolveMachineSshTarget,
} from "./chat-session.js";

/**
 * Switch the main canvas back to the terminal surface and focus the matching pane if it exists.
 * Avoids calling `pane.focus` with fake demo IDs or unprefixed `hc` terminal IDs.
 * @param {string | null | undefined} terminalOrPaneId
 * @param {string | null | undefined} [host]
 * @param {boolean} [demoMode]
 */
export function switchToTerminalSurface(terminalOrPaneId, host = null, demoMode = false) {
  run("layout.select", { stack: "main-surface", child: "main" });
  if (demoMode || !terminalOrPaneId) return;
  const want = String(terminalOrPaneId);
  const qualified = host && !want.includes("/") ? `${host}/${want}` : want;
  const list = panes() ?? [];
  const matched = list.find((p) => (
    p.pane === want
    || p.terminal === want
    || p.terminal === qualified
    || (!want.includes("/") && typeof p.terminal === "string" && p.terminal.endsWith(`/${want}`))
  ));
  if (matched?.pane) run("pane.focus", { pane: matched.pane });
}

const HC_KEY_MAP = {
  Escape: "escape",
  Enter: "enter",
  "C-u": "ctrl+u",
  "C-c": "ctrl+c",
};

/**
 * Unified key sender for a live agent session: uses moshi-hook `/v1/keys` when session-bound,
 * falling back to `hc keys <addr>` for fallback-bound or unbound panes.
 * @param {any} st
 * @param {any} session
 * @param {string[]} keys
 */
export async function sendSessionKeys(st, session, keys) {
  if (!session || !Array.isArray(keys) || keys.length === 0) return;
  if (session.sessionId && !session.paneBoundByFallback && typeof st.backend?.sendKeys === "function") {
    await st.backend.sendKeys({
      source: session.source,
      sessionId: session.sessionId,
      keys,
    });
    return;
  }
  if (session.paneId) {
    const addr = st.connectedHost ? `${st.connectedHost}/${session.paneId}` : session.paneId;
    const mapped = keys.map((k) => HC_KEY_MAP[k] ?? k.toLowerCase());
    await hc(["keys", addr, ...mapped]);
  }
}

/** @param {any} view @param {any} cx */
export function refreshComposerSuggestions(view, cx) {
  const st = chatState(view);
  const text = st.composer.value();
  const trigger = detectComposerTrigger(text);
  st.suggestionTrigger = trigger;
  if (!trigger) {
    st.suggestions = [];
    return;
  }
  const { session } = currentChatResolution(view);
  if (!session || !session.sessionId) return;

  if (st.demoMode && st.demo) {
    const demoCatalog = {
      commands: [
        { name: "compact", description: "Compact conversation context", prefix: "/" },
        { name: "clear", description: "Start a fresh conversation", prefix: "/" },
        { name: "model", description: "Switch model", prefix: "/" },
        { name: "review", description: "Review pending diff", prefix: "/" },
        { name: "rewind", description: "Rewind to earlier turn", prefix: "/" },
      ],
      files: [
        { name: "tendr.json", description: "Static layout definition", prefix: "@" },
        { name: "mod/features/chat.js", description: "Main Chat View shell", prefix: "@" },
        { name: "mod/features/chat-cards.js", description: "Tool & diff cards", prefix: "@" },
      ],
      skills: [
        { name: "herdr-mod", description: "Herdr mod patterns", prefix: "$" },
      ],
    };
    const src = (st.demo.suggestions?.[trigger.kind] ?? demoCatalog[trigger.kind]) || [];
    const q = trigger.query.toLowerCase();
    st.suggestions = src.filter((item) => item.name.toLowerCase().includes(q)).slice(0, 8);
    return;
  }

  if (typeof st.backend?.fetchSuggestions !== "function") return;
  const reqSeq = ++st.suggestionSeq;
  cx.spawn(async (cx) => {
    try {
      const items = await st.backend.fetchSuggestions({
        source: session.source,
        sessionId: session.sessionId,
        kind: trigger.kind,
        query: trigger.query,
        limit: 12,
      });
      if (st.suggestionSeq !== reqSeq) return;
      st.suggestions = items;
      cx.notify();
    } catch {
      if (st.suggestionSeq === reqSeq) {
        st.suggestions = [];
        cx.notify();
      }
    }
  });
}

/** @param {any} view @param {any} item @param {any} cx */
export function applyComposerSuggestion(view, item, cx) {
  const st = chatState(view);
  const trigger = st.suggestionTrigger;
  const raw = st.composer.value();
  const token = `${item.prefix ?? trigger?.prefix ?? ""}${item.name} `;
  const next = trigger ? raw.slice(0, trigger.start) + token : raw + token;
  st.composer.set_value(next);
  st.suggestions = [];
  st.suggestionTrigger = null;
  cx.notify();
}

/**
 * Attach one or more local file paths to the composer.
 * Only shows the upload spinner (`st.attaching`) when actually uploading across hosts via `scp`.
 * @param {any} view
 * @param {string[]} paths
 * @param {string | null} wantHost
 * @param {any} cx
 */
export async function attachChatFilePaths(view, paths, wantHost, cx) {
  const st = chatState(view);
  const cleanPaths = (Array.isArray(paths) ? paths : []).map((p) => String(p || "").trim()).filter(Boolean);
  if (cleanPaths.length === 0) return;

  const needsRemoteUpload = Boolean(wantHost && !st.demoMode);
  if (needsRemoteUpload) {
    if (st.attaching) return;
    st.attaching = true;
    st.actionError = null;
    cx.notify();
  } else {
    st.actionError = null;
  }

  try {
    let sshTarget = null;
    let remoteHome = "";
    if (needsRemoteUpload) {
      sshTarget = st.resolvedSshHost || await resolveMachineSshTarget(st.machineTargets, wantHost);
      const mk = await exec("ssh", [...SSH_MUX_ARGS, sshTarget, 'mkdir -p ~/.moshi/uploads && printf %s "$HOME"']);
      if (mk?.code !== 0) throw new Error(mk?.stderr || "ssh mkdir failed");
      remoteHome = String(mk.stdout || "").trim().replace(/\/+$/, "");
    }

    for (const picked of cleanPaths) {
      const name = baseName(picked) || "file";
      let targetPath = picked;
      if (needsRemoteUpload && sshTarget) {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const safeName = name.replace(/[^\w.\-+@]/g, "_");
        const remoteAbs = remoteHome
          ? `${remoteHome}/.moshi/uploads/${stamp}-${safeName}`
          : `~/.moshi/uploads/${stamp}-${safeName}`;
        const cp = await exec("scp", [...SSH_MUX_ARGS, "--", picked, `${sshTarget}:${shQuote(remoteAbs)}`]);
        if (cp?.code !== 0) throw new Error(cp?.stderr || "scp upload failed");
        targetPath = remoteAbs;
      }
      if (!st.attachments.some((a) => a.path === targetPath)) {
        st.attachments = [...st.attachments, { path: targetPath, name }];
      }
    }
  } catch (err) {
    st.actionError = `Attach failed: ${err?.message ?? err}`;
  } finally {
    if (needsRemoteUpload) st.attaching = false;
    cx.notify();
  }
}

/** Pick a local file via the OS file dialog (no spinner while choosing; spinner only during cross-host upload). */
export async function pickAndAttachChatFile(view, wantHost, cx) {
  const st = chatState(view);
  if (st.pickingFile || st.attaching) return;
  st.pickingFile = true;
  st.actionError = null;
  let picked = "";
  try {
    const plat = window?.()?.platform ?? "linux";
    if (plat === "macos") {
      const res = await exec("osascript", ["-e", 'POSIX path of (choose file with prompt "Attach file to chat")']);
      if (res?.code === 0) picked = String(res.stdout || "").trim();
    } else {
      let res = await exec("zenity", ["--file-selection", "--title=Attach file to chat"]).catch(() => null);
      if (!res || res.code !== 0) {
        res = await exec("kdialog", ["--getopenfilename", "."]).catch(() => null);
      }
      if (res?.code === 0) picked = String(res.stdout || "").trim();
    }
  } catch (err) {
    st.actionError = `Attach failed: ${err?.message ?? err}`;
    cx.notify();
  } finally {
    st.pickingFile = false;
  }
  if (picked) {
    await attachChatFilePaths(view, [picked], wantHost, cx);
  }
}

/** @param {any} view @param {any} cx */
export function submitChatComposer(view, cx) {
  const st = chatState(view);
  const rawText = st.composer.value().trim();
  const attachedPaths = st.attachments.map((a) => a.path);
  const text = attachedPaths.length > 0
    ? (rawText ? `${attachedPaths.join("\n")}\n\n${rawText}` : attachedPaths.join("\n"))
    : rawText;
  if (!text || st.sending) return;
  const { session } = currentChatResolution(view);
  if (!session) return;

  const status = st.demoMode ? st.demo.agentStatus : st.agentStatus;
  if (status?.pendingPrompt?.kind === "question") {
    st.actionError = "Answer the active question card first (or Stop to cancel it).";
    cx.notify();
    return;
  }

  st.actionError = null;
  st.suggestions = [];
  st.suggestionTrigger = null;
  st.attachments = [];
  st.jumpStartTurnId = null;
  st.focusedPromptId = null;
  st.composer.set_value("");
  clearDraftForCurrentSession(view);

  const isExitCommand = attachedPaths.length === 0 && /^\/(quit|exit)(\s|$)/i.test(rawText);
  if (st.demoMode && st.demo) {
    if (isExitCommand) {
      switchToTerminalSurface(null, null, true);
      return;
    }
    const now = Date.now();
    const id = `demo-u-${now}`;
    st.demo.transcript.messages = [
      ...st.demo.transcript.messages,
      { id, kind: "user-text", text, createdAt: now },
      {
        id: `demo-a-${now}`,
        kind: "agent-text",
        text: `已收到訊息：「${text}」。\n\nLive 模式下會直接透過 \`POST /v1/prompt\` 送回底層終端的 Agent Session。`,
        createdAt: now + 100,
      },
    ];
    st.demo.transcript.prompts = [...st.demo.transcript.prompts, { id, text }];
    cx.notify();
    return;
  }

  st.sending = true;
  st.lastPromptSentAt = Date.now();
  const echo = isExitCommand ? null : createLocalEcho(text);
  if (echo) st.localEchoes = [...st.localEchoes, echo];
  if (isExitCommand) st.liveAgentPaneId = null;
  cx.notify();

  const focus = activeFocusTarget(view);
  const needsPiArgConfirmEnter = session.source === "pi" && /^\/\S+\s+\S/.test(rawText);
  cx.spawn(async (cx) => {
    try {
      await st.backend.sendPrompt({
        source: session.source,
        sessionId: session.sessionId || null,
        paneId: session.paneId ?? null,
        tabId: session.tabId ?? null,
        mux: st.muxId,
        paneBoundByFallback: Boolean(session.paneBoundByFallback),
        text,
      });
      // Pi opens an argument-autocomplete popup on slash commands with args (`/thinking high`),
      // so moshi-hook's single Enter only applies autocomplete; send a follow-up Enter to submit.
      if (needsPiArgConfirmEnter) {
        if (typeof cx.sleep === "function") await cx.sleep(120);
        try { await sendSessionKeys(st, session, ["Enter"]); } catch {}
      }
      if (isExitCommand) {
        switchToTerminalSurface(session.paneId ?? focus.pane, focus.machine, false);
        return;
      }
      if (echo) {
        st.localEchoes = st.localEchoes.map((e) => (e.id === echo.id ? { ...e, sendState: "sent" } : e));
      }
      if (!session.sessionId && session.source === "codex" && typeof st.backend?.resolveCodexFallbackSession === "function") {
        const seq = st.gatewaySeq;
        cx.spawn(async (retryCx) => {
          for (const delay of [1200, 2500, 4000]) {
            if (typeof retryCx.sleep === "function") await retryCx.sleep(delay);
            if (st.gatewaySeq !== seq || st.demoMode) return;
            const cur = currentChatResolution(view).session;
            if (!cur || cur.sessionId) return;
            probeCodexFallback(view, retryCx, { force: true });
          }
        });
      }
    } catch (err) {
      if (echo) st.localEchoes = st.localEchoes.filter((e) => e.id !== echo.id);
      st.composer.set_value(text);
      st.actionError = `Send failed: ${err?.message ?? err}`;
    } finally {
      st.sending = false;
      cx.notify();
    }
  });
}

/** @param {any} view @param {"approve" | "deny"} decision @param {any} cx */
export function handleApprovalAction(view, decision, cx) {
  const st = chatState(view);
  const { session } = currentChatResolution(view);
  const status = st.demoMode ? st.demo?.agentStatus : st.agentStatus;
  const approval = status?.pendingApproval;
  if (!session || !approval || st.actionBusy) return;

  if (st.demoMode && st.demo) {
    st.approvalExpanded = false;
    st.demo.agentStatus = { ...st.demo.agentStatus, status: "idle", ephemeral: null, pendingApproval: null };
    st.demo.session = { ...st.demo.session, status: "idle" };
    st.demo.transcript.messages = [
      ...st.demo.transcript.messages,
      {
        id: `demo-m-${Date.now()}`,
        kind: "turn-marker",
        marker: decision === "approve" ? `Approved · ${approval.message}` : `Denied · ${approval.message}`,
        createdAt: Date.now(),
      },
    ];
    cx.notify();
    return;
  }

  st.actionBusy = true;
  st.actionError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      await st.backend.answerApproval({
        source: session.source,
        sessionId: session.sessionId,
        actionId: approval.actionId,
        decision,
      });
      st.approvalExpanded = false;
    } catch (err) {
      st.actionError = `Approval failed: ${err?.message ?? err}`;
    } finally {
      st.actionBusy = false;
      cx.notify();
    }
  });
}

/** @param {any} view @param {number} optionIndex @param {any} cx */
export function handlePlanAction(view, optionIndex, cx) {
  const st = chatState(view);
  const { session } = currentChatResolution(view);
  const status = st.demoMode ? st.demo?.agentStatus : st.agentStatus;
  const menu = status?.planMenu;
  if (!session || !menu || st.actionBusy) return;

  st.actionBusy = true;
  st.actionError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      await st.backend.answerPlan({
        source: session.source,
        sessionId: session.sessionId,
        toolUseId: status?.pendingPrompt?.toolUseId ?? undefined,
        prompt: {
          title: menu.title,
          plan: status?.pendingPrompt?.plan ?? "",
          options: menu.options ?? [],
          optionIndex,
        },
      });
    } catch (err) {
      st.actionError = `Plan action failed: ${err?.message ?? err}`;
    } finally {
      st.actionBusy = false;
      cx.notify();
    }
  });
}

/** @param {any} view @param {any} cx */
export function handleQuestionSubmit(view, cx) {
  const st = chatState(view);
  const { session } = currentChatResolution(view);
  const prompt = st.agentStatus?.pendingPrompt;
  const questions = Array.isArray(prompt?.questions) ? prompt.questions : [];
  if (!session || !questions.length || st.actionBusy) return;

  const customText = st.questionOtherInput.value().trim();
  const answers = questions.map((q, qi) => {
    const picked = Array.from(st.questionSelections[qi] ?? []);
    if (picked.length === 0 && customText && qi === questions.length - 1) {
      return { optionIndexes: [], text: customText };
    }
    return { optionIndexes: picked };
  });

  if (answers.some((a) => a.optionIndexes.length === 0 && !a.text)) {
    st.actionError = "Select at least one option for each question.";
    cx.notify();
    return;
  }

  st.actionBusy = true;
  st.actionError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      await st.backend.answerQuestion({
        source: session.source,
        sessionId: session.sessionId,
        toolUseId: prompt.toolUseId,
        questions: questions.map((q) => ({
          question: q.question,
          multiSelect: Boolean(q.multiSelect),
          options: (q.options ?? []).map((o) => (typeof o === "string" ? o : o.label ?? String(o))),
        })),
        answers,
      });
      st.questionSelections = {};
      st.questionOtherInput.set_value("");
    } catch (err) {
      st.actionError = `Submit answer failed: ${err?.message ?? err}`;
    } finally {
      st.actionBusy = false;
      cx.notify();
    }
  });
}

/** @param {any} view @param {any} cx */
export function handleStopTurn(view, cx) {
  const st = chatState(view);
  const { session } = currentChatResolution(view);
  if (!session || !session.sessionId || st.actionBusy) return;

  if (st.demoMode && st.demo) {
    st.interrupting = false;
    st.demo.agentStatus = { ...st.demo.agentStatus, status: "idle", ephemeral: null };
    st.demo.session = { ...st.demo.session, status: "idle" };
    st.demo.transcript.messages = [
      ...st.demo.transcript.messages,
      { id: `demo-int-${Date.now()}`, kind: "turn-marker", marker: "interrupted", createdAt: Date.now() },
    ];
    cx.notify();
    return;
  }

  st.interrupting = true;
  st.actionBusy = true;
  st.actionError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      await sendSessionKeys(st, session, ["Escape"]);
    } catch (err) {
      st.interrupting = false;
      st.actionError = `Stop failed: ${err?.message ?? err}`;
    } finally {
      st.actionBusy = false;
      cx.notify();
    }
  });
}

/** @param {any} view @param {any} msg @param {"conversation" | "code-and-conversation"} restore @param {any} cx */
export function handleRewindAction(view, msg, restore, cx) {
  const st = chatState(view);
  const { session } = currentChatResolution(view);
  const promptText = String(msg?.text ?? msg?.displayText ?? "");
  st.rewindPromptId = null;
  if (!session || !promptText) return;

  if (st.demoMode && st.demo) {
    const idx = st.demo.transcript.messages.findIndex((m) => m.id === msg.id);
    if (idx >= 0) {
      st.demo.transcript.messages = st.demo.transcript.messages.slice(0, idx);
      st.demo.transcript.prompts = st.demo.transcript.prompts.filter((p) => p.id !== msg.id);
      st.composer.set_value(promptText);
    }
    cx.notify();
    return;
  }

  st.actionBusy = true;
  st.actionError = null;
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      await st.backend.rewindSession({
        source: session.source,
        sessionId: session.sessionId,
        prompt: promptText,
        restore,
      });
      st.composer.set_value(promptText);
    } catch (err) {
      st.actionError = `Rewind failed: ${err?.message ?? err}`;
    } finally {
      st.actionBusy = false;
      cx.notify();
    }
  });
}

/** Insert a quoted/cited excerpt into the composer and focus it. */
export function insertQuotedIntoComposer(view, rawText, cx) {
  const st = chatState(view);
  const excerpt = String(rawText || "").trim().split("\n").slice(0, 4).map((l) => `> ${l}`).join("\n");
  if (!excerpt) return;
  const cur = st.composer.value();
  const next = cur.trim() ? `${cur.trimEnd()}\n\n${excerpt}\n\n` : `${excerpt}\n\n`;
  st.composer.set_value(next);
  st.composer.focus?.();
  cx?.notify?.();
}

/**
 * Apply a model or thinking-level change from the two-column picker popup.
 * Properly clears stuck TUI modals (`Escape` + `C-u`) and sends a follow-up `Enter` for Pi
 * slash commands with arguments (working around Pi's argument autocomplete consuming the first Enter).
 * @param {any} view
 * @param {"model" | "effort"} kind
 * @param {any} payload
 * @param {any} cx
 */
export function applyModelOrEffortChange(view, kind, payload, cx) {
  const st = chatState(view);
  const { session } = currentChatResolution(view);
  if (!session) return;

  if (st.demoMode && st.demo) {
    const cur = st.demo.sessionOptions?.current ?? {};
    if (kind === "model" && payload?.modelId) {
      st.demo.sessionOptions = { ...st.demo.sessionOptions, current: { ...cur, model: payload.modelId } };
      st.demo.session = { ...st.demo.session, model: payload.modelId };
      st.demo.agentStatus = { ...st.demo.agentStatus, modelName: payload.modelId };
    } else if (kind === "effort" && payload?.effort) {
      st.demo.sessionOptions = { ...st.demo.sessionOptions, current: { ...cur, effort: payload.effort } };
    }
    return;
  }

  const apply = payload?.apply ?? null;
  let commandText = null;
  let revealTerminal = Boolean(apply?.openTerminalOnRun);

  if (kind === "model" && payload?.modelId) {
    if (session.source === "claude" || session.source === "pi") {
      commandText = `/model ${payload.modelId}`;
      revealTerminal = false;
    } else {
      commandText = apply?.command || "/model";
      revealTerminal = true;
    }
  } else if (kind === "effort" && payload?.effort) {
    if (session.source === "claude") {
      commandText = `/effort ${payload.effort}`;
      revealTerminal = false;
    } else if (session.source === "pi") {
      commandText = `/thinking ${payload.effort}`;
      revealTerminal = false;
    } else {
      commandText = apply?.command || "/model";
      revealTerminal = true;
    }
  }
  if (!commandText) return;

  // Optimistically reflect the chosen model/effort in the composer badge while the TUI applies it.
  if (st.sessionOptions) {
    const cur = st.sessionOptions.current ?? {};
    if (kind === "model" && payload?.modelId) {
      st.sessionOptions = { ...st.sessionOptions, current: { ...cur, model: payload.label || payload.modelId } };
    } else if (kind === "effort" && payload?.effort) {
      st.sessionOptions = { ...st.sessionOptions, current: { ...cur, effort: payload.effort } };
    }
  }

  const focus = activeFocusTarget(view);
  const needsPiArgConfirmEnter = session.source === "pi" && /^\/\S+\s+\S/.test(commandText);
  cx.spawn(async (c) => {
    try {
      // 1. Dismiss any stuck TUI modal/autocomplete and clear leftover prompt text before sending.
      try {
        await sendSessionKeys(st, session, ["Escape", "C-u"]);
        if (typeof c.sleep === "function") await c.sleep(80);
      } catch {}

      // 2. Send the slash command via moshi-hook `/v1/prompt`.
      await st.backend.sendPrompt({
        source: session.source,
        sessionId: session.sessionId || null,
        paneId: session.paneId ?? null,
        tabId: session.tabId ?? null,
        mux: st.muxId,
        paneBoundByFallback: Boolean(session.paneBoundByFallback),
        text: commandText,
      });

      // 3. Pi's argument autocomplete consumes the first Enter on `/thinking <level>` and `/model <id>`,
      // leaving the command sitting in the editor; send a follow-up Enter to execute it.
      if (needsPiArgConfirmEnter) {
        if (typeof c.sleep === "function") await c.sleep(140);
        try { await sendSessionKeys(st, session, ["Enter"]); } catch {}
      }

      if (revealTerminal) switchToTerminalSurface(session.paneId, focus.machine, st.demoMode);

      if (session.sessionId && typeof st.backend?.fetchSessionOptions === "function") {
        if (typeof c.sleep === "function") await c.sleep(600);
        try {
          const refreshed = await st.backend.fetchSessionOptions({
            source: session.source,
            sessionId: session.sessionId,
            paneId: session.paneId ?? null,
            mux: st.muxId,
          });
          if (refreshed) {
            st.sessionOptions = refreshed;
            c.notify();
          }
        } catch {}
      }
    } catch (err) {
      st.actionError = `Switch failed: ${err?.message ?? err}`;
      c.notify();
    }
  });
}
