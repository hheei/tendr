// @ts-check
// Pure Chat View state reducer, local-echo reconciliation, tool grouping, mini-diff & checklist extraction,
// prompt outline/search helpers, and rich sample session matching Moshi Desktop's UX.

/**
 * @typedef {{
 *   messages: any[],
 *   etags: Record<string, string>,
 *   hasMore: boolean,
 *   status: string,
 *   error: string | null,
 *   modelName: string | null,
 *   subagents: any[],
 *   shells: any[],
 *   taskCatalog: any | null,
 *   prompts: Array<{ id: string, text: string, createdAt?: number }>,
 *   rev: number,
 * }} TranscriptState
 */

/** @typedef {"compact" | "all" | "errors" | "zen"} ToolDensity */

/** @returns {TranscriptState} */
export function createEmptyTranscriptState() {
  return {
    messages: [],
    etags: {},
    hasMore: false,
    status: "idle",
    error: null,
    modelName: null,
    subagents: [],
    shells: [],
    taskCatalog: null,
    prompts: [],
    rev: 0,
  };
}

/**
 * Apply one `/v2/transcripts` server frame (`snapshot`, `resumed`, `patch`, `older`, `error`)
 * immutably onto `TranscriptState`.
 * @param {TranscriptState} prev
 * @param {any} frame
 * @returns {TranscriptState}
 */
export function applyTranscriptFrame(prev, frame) {
  if (!frame || typeof frame !== "object") return prev;
  const rev = typeof frame.rev === "number" ? frame.rev : prev.rev;

  if (frame.type === "snapshot") {
    const msgs = Array.isArray(frame.messages) ? frame.messages.slice() : [];
    /** @type {Record<string, string>} */
    const etags = {};
    if (Array.isArray(frame.etags)) {
      for (let i = 0; i < msgs.length; i++) {
        if (msgs[i]?.id && frame.etags[i]) etags[msgs[i].id] = frame.etags[i];
      }
    }
    return {
      messages: msgs,
      etags,
      hasMore: Boolean(frame.hasMore),
      status: frame.status ?? "live",
      error: frame.error ?? null,
      modelName: frame.modelName || null,
      subagents: Array.isArray(frame.subagents) ? frame.subagents : [],
      shells: Array.isArray(frame.shells) ? frame.shells : [],
      taskCatalog: frame.taskCatalog ?? null,
      prompts: Array.isArray(frame.prompts) ? frame.prompts : prev.prompts,
      rev,
    };
  }

  if (frame.type === "older") {
    const older = Array.isArray(frame.messages) ? frame.messages : [];
    const seen = new Set(prev.messages.map((m) => m.id));
    const prepended = older.filter((m) => m?.id && !seen.has(m.id));
    const etags = { ...prev.etags };
    if (Array.isArray(frame.etags)) {
      for (let i = 0; i < older.length; i++) {
        if (older[i]?.id && frame.etags[i]) etags[older[i].id] = frame.etags[i];
      }
    }
    return {
      ...prev,
      messages: [...prepended, ...prev.messages],
      etags,
      hasMore: Boolean(frame.hasMore),
      rev,
    };
  }

  if (frame.type === "patch" || frame.type === "resumed") {
    let list = prev.messages.slice();
    const etags = { ...prev.etags };

    if (Array.isArray(frame.remove) && frame.remove.length > 0) {
      const removed = new Set(frame.remove);
      list = list.filter((m) => !removed.has(m.id));
      for (const id of removed) delete etags[id];
    }

    if (Array.isArray(frame.upsert)) {
      for (const item of frame.upsert) {
        const msg = item?.message;
        if (!msg?.id) continue;
        const existingIdx = list.findIndex((m) => m.id === msg.id);
        if (existingIdx >= 0) list.splice(existingIdx, 1);

        if (item.after == null) {
          list.unshift(msg);
        } else {
          const anchorIdx = list.findIndex((m) => m.id === item.after);
          if (anchorIdx >= 0) list.splice(anchorIdx + 1, 0, msg);
          else list.push(msg);
        }
        if (item.etag) etags[msg.id] = item.etag;
      }
    }

    return {
      ...prev,
      messages: list,
      etags,
      hasMore: frame.type === "resumed" ? Boolean(frame.hasMore) : prev.hasMore,
      status: frame.status ?? prev.status,
      error: frame.error !== undefined ? frame.error : (frame.status === "live" ? null : prev.error),
      modelName: frame.modelName === "" ? null : (frame.modelName ?? prev.modelName),
      subagents: Array.isArray(frame.subagents) ? frame.subagents : prev.subagents,
      shells: Array.isArray(frame.shells) ? frame.shells : prev.shells,
      taskCatalog: frame.taskCatalog !== undefined ? frame.taskCatalog : prev.taskCatalog,
      prompts: Array.isArray(frame.prompts) ? frame.prompts : prev.prompts,
      rev,
    };
  }

  if (frame.type === "error") {
    return { ...prev, status: "error", error: String(frame.error || "Stream error"), rev };
  }

  return prev;
}

/** @param {string} text */
export function normalizeEchoKey(text) {
  return String(text || "").trim().replace(/\s+/g, " ");
}

/** @param {string} text @param {number} [now] */
export function createLocalEcho(text, now = Date.now()) {
  return {
    id: `local-echo:${now}:${Math.random().toString(36).slice(2, 7)}`,
    kind: "user-text",
    text,
    createdAt: now,
    localEcho: true,
    sendState: "sending",
  };
}

/**
 * Drop optimistic local echoes once a matching server `user-text` arrives or expires.
 * @param {any[]} echoes
 * @param {any[]} serverMessages
 * @param {number} [now]
 */
export function reconcileLocalEchoes(echoes, serverMessages, now = Date.now()) {
  if (!echoes.length) return echoes;
  const recentUsers = serverMessages
    .filter((m) => m?.kind === "user-text")
    .slice(-12)
    .map((m) => normalizeEchoKey(m.text ?? m.displayText ?? ""));
  return echoes.filter((e) => {
    if (now - (e.createdAt ?? 0) > 60_000) return false;
    return !recentUsers.includes(normalizeEchoKey(e.text));
  });
}

const FILE_TOOL_RE = /^(read|read_file|view_file|edit|edit_file|multiedit|write|write_file|create|create_file|apply_patch|glob|grep|find_by_name|grep_search|ls|list_dir|notebookedit)$/i;
const SHELL_TOOL_RE = /^(bash|shell|exec_command|run_command|execute|terminal|local_shell)$/i;
const TASK_TOOL_RE = /^(todowrite|taskcreate|taskupdate|update_plan)$/i;

/** @param {any} msg */
export function toolNameOf(msg) {
  return String(msg?.tool?.name ?? msg?.toolName ?? msg?.name ?? "Tool");
}

/** @param {any} msg */
export function toolInputOf(msg) {
  return msg?.tool?.input ?? msg?.input ?? {};
}

/** @param {any} msg */
export function toolResultOf(msg) {
  return msg?.tool?.result ?? msg?.result ?? null;
}

/** @param {any} msg @returns {"running" | "error" | "done"} */
export function toolStateOf(msg) {
  const st = String(msg?.tool?.state ?? msg?.state ?? "").toLowerCase();
  if (msg?.tool?.isError || msg?.isError || st === "error" || st === "failed") return "error";
  if (st === "running" || st === "pending" || st === "in_progress") return "running";
  return "done";
}

/** @param {any} msg */
export function toolCategoryOf(msg) {
  const name = toolNameOf(msg);
  if (TASK_TOOL_RE.test(name)) return "task";
  if (FILE_TOOL_RE.test(name)) return "file";
  if (SHELL_TOOL_RE.test(name)) return "shell";
  return "other";
}

/** @param {string} p */
export function shortToolPath(p) {
  const s = String(p || "");
  if (!s) return "";
  const parts = s.split("/").filter(Boolean);
  return parts.length <= 3 ? s : `…/${parts.slice(-3).join("/")}`;
}

/** @param {any} msg */
export function toolTargetSummary(msg) {
  const input = toolInputOf(msg);
  if (typeof input === "string") return input.split("\n")[0].slice(0, 90);
  if (!input || typeof input !== "object") return "";
  const pathVal = input.file_path ?? input.path ?? input.file ?? input.target_file ?? input.pattern;
  if (pathVal) return shortToolPath(String(pathVal));
  const cmdVal = input.command ?? input.cmd ?? input.CommandLine ?? input.code;
  if (cmdVal) return String(cmdVal).split("\n").find((l) => l.trim())?.trim().slice(0, 100) ?? "";
  const query = input.query ?? input.url ?? input.description ?? input.prompt;
  if (query) return String(query).split("\n")[0].slice(0, 90);
  return "";
}

/**
 * Extract compact +/- diff lines from Edit / Write / apply_patch tool calls.
 * @param {any} msg
 * @returns {Array<{ kind: "add" | "del" | "ctx", text: string }>}
 */
export function extractToolDiff(msg) {
  const input = toolInputOf(msg);
  if (!input || typeof input !== "object") return [];
  /** @type {Array<{ kind: "add" | "del" | "ctx", text: string }>} */
  const lines = [];

  if (typeof input.old_string === "string" || typeof input.new_string === "string") {
    for (const l of String(input.old_string || "").split("\n").slice(0, 16)) {
      if (l !== "" || input.old_string) lines.push({ kind: "del", text: l });
    }
    for (const l of String(input.new_string || "").split("\n").slice(0, 16)) {
      if (l !== "" || input.new_string) lines.push({ kind: "add", text: l });
    }
    return lines;
  }

  const patch = input.patch ?? input.diff ?? input.raw_patch;
  if (typeof patch === "string" && patch.trim()) {
    for (const raw of patch.split("\n").slice(0, 32)) {
      if (raw.startsWith("+++") || raw.startsWith("---")) continue;
      if (raw.startsWith("+")) lines.push({ kind: "add", text: raw.slice(1) });
      else if (raw.startsWith("-")) lines.push({ kind: "del", text: raw.slice(1) });
      else if (raw.startsWith("@@") || raw.startsWith(" ")) lines.push({ kind: "ctx", text: raw });
    }
    return lines;
  }

  return lines;
}

/** @param {any[]} calls */
export function computeDiffStats(calls) {
  let additions = 0;
  let deletions = 0;
  for (const call of calls) {
    for (const line of extractToolDiff(call)) {
      if (line.kind === "add") additions += 1;
      else if (line.kind === "del") deletions += 1;
    }
  }
  return { additions, deletions };
}

/**
 * Extract checklist entries from TodoWrite / TaskCreate / TaskUpdate / update_plan tool calls
 * (falling back to Claude's `taskCatalog` when available).
 * @param {any} msg
 * @param {any} [taskCatalog]
 * @returns {Array<{ label: string, status: "completed" | "in_progress" | "pending" | "skipped" }>}
 */
export function extractTaskChecklist(msg, taskCatalog) {
  const input = toolInputOf(msg);
  const rawList = Array.isArray(input?.todos)
    ? input.todos
    : Array.isArray(input?.plan)
      ? input.plan
      : Array.isArray(taskCatalog?.entries)
        ? taskCatalog.entries
        : [];
  return rawList.map((entry) => {
    const rawSt = String(entry?.status ?? "pending").toLowerCase();
    /** @type {"completed" | "in_progress" | "pending" | "skipped"} */
    const status = rawSt === "completed" || rawSt === "done"
      ? "completed"
      : rawSt === "in_progress" || rawSt === "active"
        ? "in_progress"
        : rawSt === "skipped" || rawSt === "cancelled"
          ? "skipped"
          : "pending";
    const label = String(entry?.subject ?? entry?.step ?? entry?.content ?? entry?.title ?? entry?.description ?? "Task");
    return { label, status };
  });
}

/**
 * Aggregate normalized messages into Moshi-style UI feed items:
 * - consecutive file calls collapse into `file-group` (with +/- diff stats)
 * - consecutive shell calls collapse into `bash-group`
 * - task/todo tools become `task-card` checklists
 * - supports 4 visibility densities: "compact" | "all" | "errors" | "zen"
 * @param {any[]} messages
 * @param {ToolDensity} [density]
 */
export function groupChatItems(messages, density = "compact") {
  /** @type {any[]} */
  const items = [];
  let i = 0;

  while (i < messages.length) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") { i++; continue; }

    if (msg.kind !== "tool-call") {
      if (density === "zen" && (msg.kind === "task-notification" || msg.kind === "turn-footer")) {
        i++;
        continue;
      }
      items.push(msg);
      i++;
      continue;
    }

    const cat = toolCategoryOf(msg);
    const st = toolStateOf(msg);

    if (density === "zen" || density === "errors") {
      // Keep running or failed tool calls so active work and errors stay visible.
      if (st === "done") { i++; continue; }
    }

    if (cat === "task") {
      items.push({ ...msg, kind: "task-card", state: st });
      i++;
      continue;
    }

    if (density === "compact" && (cat === "file" || cat === "shell")) {
      const run = [msg];
      let j = i + 1;
      while (j < messages.length && messages[j]?.kind === "tool-call" && toolCategoryOf(messages[j]) === cat) {
        run.push(messages[j]);
        j++;
      }
      if (run.length > 1) {
        const states = run.map(toolStateOf);
        const state = states.includes("running") ? "running" : states.includes("error") ? "error" : "done";
        const stats = cat === "file" ? computeDiffStats(run) : { additions: 0, deletions: 0 };
        items.push({
          id: `${cat}-group:${run[0].id}:${run.length}`,
          kind: cat === "file" ? "file-group" : "bash-group",
          state,
          calls: run,
          additions: stats.additions,
          deletions: stats.deletions,
          createdAt: run[0].createdAt,
        });
        i = j;
        continue;
      }
    }

    items.push(msg);
    i++;
  }

  return items;
}

/**
 * Moshi Desktop rule: only the newest diff-bearing card defaults to open;
 * older ones stay folded unless the user clicked to open them.
 * @param {any[]} items
 * @returns {string | null}
 */
export function findLatestDiffCardId(items) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "file-group" && (it.additions > 0 || it.deletions > 0)) return it.id;
    if (it.kind === "tool-call" && extractToolDiff(it).length > 0) return it.id;
  }
  return null;
}

/** @param {string} raw @param {number} maxLen */
function cleanNavPreviewText(raw, maxLen) {
  const flat = String(raw || "")
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= maxLen) return flat;
  return `${flat.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Build turn navigation entries for the right-edge tick minimap + floating hover preview card.
 * Each turn pairs the user's prompt (`title`) with the assistant's reply preview (`snippet`).
 * @param {TranscriptState} transcript
 * @param {any[]} combinedMessages
 * @returns {Array<{ id: string, title: string, snippet: string, loaded: boolean }>}
 */
export function buildTurnNavItems(transcript, combinedMessages) {
  /** @type {Map<string, { title: string, snippet: string }>} */
  const loadedTurns = new Map();
  for (let i = 0; i < combinedMessages.length; i++) {
    const msg = combinedMessages[i];
    if (msg?.kind !== "user-text") continue;
    const title = cleanNavPreviewText(msg.displayText ?? msg.text ?? "", 110);
    let reply = "";
    let recap = "";
    let toolCount = 0;
    for (let j = i + 1; j < combinedMessages.length; j++) {
      const next = combinedMessages[j];
      if (next?.kind === "user-text") break;
      if (next?.kind === "agent-text" && next.text) {
        reply = cleanNavPreviewText(next.text, 180);
      } else if (next?.kind === "turn-footer" && next.recap && !recap) {
        recap = cleanNavPreviewText(next.recap, 180);
      } else if (next?.kind === "tool-call") {
        toolCount += 1;
      }
    }
    const snippet = reply || recap || (toolCount > 0 ? `${toolCount} tool call${toolCount === 1 ? "" : "s"}` : "");
    loadedTurns.set(msg.id, { title, snippet });
  }

  if (Array.isArray(transcript?.prompts) && transcript.prompts.length > 0) {
    return transcript.prompts.map((p) => {
      const loaded = loadedTurns.get(p.id);
      if (loaded) return { id: p.id, title: loaded.title || cleanNavPreviewText(p.text, 110), snippet: loaded.snippet, loaded: true };
      return {
        id: p.id,
        title: cleanNavPreviewText(p.text, 110),
        snippet: "Earlier turn — click to load",
        loaded: false,
      };
    });
  }

  return Array.from(loadedTurns.entries()).map(([id, info]) => ({
    id,
    title: info.title,
    snippet: info.snippet,
    loaded: true,
  }));
}

/**
 * Build prompt outline entries (id, text, loaded).
 * @param {TranscriptState} transcript
 * @param {any[]} combinedMessages
 * @returns {Array<{ id: string, text: string, loaded: boolean }>}
 */
export function buildPromptOutline(transcript, combinedMessages) {
  return buildTurnNavItems(transcript, combinedMessages).map((item) => ({
    id: item.id,
    text: item.title,
    loaded: item.loaded,
  }));
}

/**
 * Partition grouped feed items into per-turn sections so the minimap can jump cleanly
 * to any turn and track whichever turn is currently hovered/viewed.
 * @param {any[]} feedItems
 * @returns {Array<{ id: string, items: any[] }>}
 */
export function groupFeedByTurns(feedItems) {
  /** @type {Array<{ id: string, items: any[] }>} */
  const sections = [];
  for (const item of feedItems) {
    if (item?.kind === "user-text") {
      sections.push({ id: item.id, items: [item] });
    } else if (sections.length > 0) {
      sections[sections.length - 1].items.push(item);
    } else {
      sections.push({ id: "__preamble__", items: [item] });
    }
  }
  return sections;
}

/**
 * Find feed item IDs matching a case-insensitive search query.
 * @param {any[]} feedItems
 * @param {string} query
 * @returns {string[]}
 */
export function findChatMatches(feedItems, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  /** @type {string[]} */
  const hits = [];
  for (const item of feedItems) {
    let hay = "";
    if (item.kind === "user-text") hay = String(item.displayText ?? item.text ?? "");
    else if (item.kind === "agent-text") hay = `${item.thinking ?? ""}\n${item.text ?? ""}`;
    else if (item.kind === "file-group" || item.kind === "bash-group") {
      hay = (item.calls ?? []).map((c) => `${toolNameOf(c)} ${toolTargetSummary(c)}`).join(" ");
    } else if (item.kind === "tool-call" || item.kind === "task-card") {
      hay = `${toolNameOf(item)} ${toolTargetSummary(item)} ${JSON.stringify(toolResultOf(item) ?? "")}`;
    } else if (item.kind === "turn-footer") {
      hay = String(item.recap ?? "");
    }
    if (hay.toLowerCase().includes(q)) hits.push(item.id);
  }
  return hits;
}

/**
 * Detect composer trigger at the end of draft text: `/cmd`, `@file`, or `$skill`.
 * @param {string} text
 * @returns {{ kind: "commands" | "files" | "skills", prefix: string, query: string, start: number } | null}
 */
export function detectComposerTrigger(text) {
  const s = String(text || "");
  if (!s) return null;
  const slash = /^\/([^\s]*)$/.exec(s);
  if (slash) return { kind: "commands", prefix: "/", query: slash[1], start: 0 };
  const token = /(^|\s)([@$])([^\s]*)$/.exec(s);
  if (token) {
    const prefix = token[2];
    const start = token.index + token[1].length;
    return { kind: prefix === "@" ? "files" : "skills", prefix, query: token[3], start };
  }
  return null;
}

/** @param {number | null | undefined} ms */
export function formatDurationMs(ms) {
  if (typeof ms !== "number" || ms < 0) return "";
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

/** @param {number | null | undefined} tsMs */
export function formatShortTime(tsMs) {
  if (typeof tsMs !== "number" || !Number.isFinite(tsMs)) return "";
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Map a reasoning/thinking effort string (`low`, `medium`, `high`, `xhigh`, `max`, `ultra`)
 * to 0..4 lit signal bars (T3 Code composer style). Returns `null` when unknown.
 * @param {string | null | undefined} effort
 * @returns {number | null}
 */
export function thinkingLevelBars(effort) {
  const key = String(effort || "").trim().toLowerCase();
  if (!key) return null;
  if (key === "off" || key === "none" || key === "0") return 0;
  if (key === "minimal" || key === "low" || key === "1") return 1;
  if (key === "medium" || key === "med" || key === "normal" || key === "default" || key === "2") return 2;
  if (key === "high" || key === "3") return 3;
  if (key === "xhigh" || key === "very_high" || key === "max" || key === "ultra" || key === "4") return 4;
  return null;
}

/**
 * Rich built-in sample session showcasing Moshi Desktop's full Chat View UX:
 * centered reading column, thinking block, grouped file ops with auto-expanded newest mini diff,
 * bash group, checklist card, turn recap footer, prompt minimap, subagents + shells,
 * context gauge, single-line expandable approval bar, and slash/file suggestions.
 */
export function createSampleChatSession() {
  const now = Date.now();
  return {
    session: {
      key: "demo:claude-sample",
      source: "claude",
      sessionId: "demo-session-8f42a1",
      paneId: "t1",
      tabId: "tab-1",
      groupName: "herdr-mods",
      title: "Chat View surface & tool cards",
      model: "claude-opus-4",
      status: "blocked",
      contextRemaining: 68,
      cwd: "~/Documents/code/herdr-mods",
      branch: "main",
      statusChangedAt: now / 1000,
    },
    transcript: {
      messages: [
        {
          id: "demo-u1",
          kind: "user-text",
          text: "幫我把 Chat View 做成和 Moshi Desktop 一樣的主畫布雙視圖切換，不要塞在窄側邊欄裡。",
          createdAt: now - 92_000,
        },
        {
          id: "demo-a1",
          kind: "agent-text",
          isThinking: true,
          thinking: "檢查 tendr.json：把原本的 main block 包成 stack (main-surface)，讓終端與 Chat View 原位切換；右側 panel-body 保留給 Files / Changes / Sftp，形成跟 Moshi Desktop 一致的三欄工作空間。",
          text: "沒問題，我先把 `tendr.json` 的主區塊改為 `main-surface` stack，並補上 `Term | Chat` 原位切換與工具群組卡片。",
          createdAt: now - 86_000,
        },
        {
          id: "demo-todo",
          kind: "tool-call",
          tool: {
            name: "TodoWrite",
            state: "done",
            input: {
              todos: [
                { subject: "Wrap main canvas in Term / Chat stack", status: "completed" },
                { subject: "Add Prompt Minimap, Context Gauge & Activity pill", status: "completed" },
                { subject: "Verify approval bar & composer suggestions", status: "in_progress" },
              ],
            },
          },
          createdAt: now - 80_000,
        },
        {
          id: "demo-t1",
          kind: "tool-call",
          tool: {
            name: "Read",
            state: "done",
            input: { file_path: "tendr.json" },
            result: "main block located inside work-body row",
          },
          createdAt: now - 72_000,
        },
        {
          id: "demo-t2",
          kind: "tool-call",
          tool: {
            name: "Edit",
            state: "done",
            input: {
              file_path: "tendr.json",
              old_string: '            { "id": "main", "type": "block", "content": { "tab": "active" } }',
              new_string: '            { "id": "main-surface", "type": "stack", "active": "main", "children": [main, chat-surface] }',
            },
            result: "Updated tendr.json (1 hunk applied)",
          },
          createdAt: now - 62_000,
        },
        {
          id: "demo-t3",
          kind: "tool-call",
          tool: {
            name: "Bash",
            state: "done",
            input: { command: "sh tests/syntax-check.sh && node tests/tendr.test.cjs" },
            result: "  ok mod/features/chat.js\nPASS: unified tendr mod.",
          },
          createdAt: now - 48_000,
        },
        {
          id: "demo-a2",
          kind: "agent-text",
          text: "已完成主畫布雙視圖與高還原度 Chat UI：\n\n- **原位切換**：頂部 `Term | Chat` 分段開關可在原終端與聊天視圖間秒切，右側仍可同時開 `Files` / `Changes`\n- **工具與 Diff 卡片**：最新編輯卡片預設自動展開紅綠 Mini Diff，舊卡片自動折疊；支援 4 段工具密度切換\n- **導覽與控制**：右側 Prompt Minimap 刻度條、頁內搜尋、Subagents & Shells 面板、以及吸底 Approval / Plan / Question 卡片",
          createdAt: now - 30_000,
        },
        {
          id: "demo-f1",
          kind: "turn-footer",
          durationMs: 62_000,
          recap: "Switched Chat View to main canvas with Moshi Desktop UX parity",
          createdAt: now - 29_000,
        },
        {
          id: "demo-u2",
          kind: "user-text",
          text: "幫我把更新安裝到本機 Herdr 目錄並驗證。",
          createdAt: now - 12_000,
        },
      ],
      etags: {},
      hasMore: false,
      status: "live",
      error: null,
      modelName: "claude-opus-4",
      subagents: [
        { agentId: "sub-1", name: "UX Parity Audit", status: "completed", durationMs: 9400 },
        { agentId: "sub-2", name: "GPUI Layout Verifier", status: "running", durationMs: 3100 },
      ],
      shells: [
        { taskId: "sh-1", kind: "bash", command: "tsc -p jsconfig.json --watch", status: "running", outputTail: "Found 0 errors. Watching for file changes." },
      ],
      taskCatalog: null,
      prompts: [
        { id: "demo-u1", text: "幫我把 Chat View 做成和 Moshi Desktop 一樣的主畫布雙視圖切換，不要塞在窄側邊欄裡。" },
        { id: "demo-u2", text: "幫我把更新安裝到本機 Herdr 目錄並驗證。" },
      ],
      rev: 2,
    },
    agentStatus: {
      source: "claude",
      session: "demo-session-8f42a1",
      status: "blocked",
      modelName: "claude-opus-4",
      contextRemaining: 68,
      commands: [
        { name: "compact", description: "Compact the conversation" },
        { name: "clear", description: "Clear conversation history" },
        { name: "model", description: "Switch model or reasoning effort" },
      ],
      ephemeral: { type: "working", lines: ["Waiting for command approval…"] },
      pendingApproval: {
        actionId: "demo-action-1",
        title: "Bash command",
        message: "sh scripts/install.sh --yes && herdr-app check ~/.config/herdr-app/mods/tendr",
        toolName: "Bash",
      },
      pendingPrompt: null,
      planMenu: null,
    },
    sessionOptions: {
      supported: true,
      current: { model: "claude-opus-4", effort: "high" },
      models: [
        { id: "claude-opus-4", label: "Claude Opus 4", options: [{ id: "effort", choices: [{ value: "medium", label: "Medium" }, { value: "high", label: "High" }, { value: "max", label: "Max" }] }] },
        { id: "claude-sonnet-4", label: "Claude Sonnet 4", options: [] },
      ],
    },
  };
}
