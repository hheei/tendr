export * from "./scripts.js";
export * from "./project-model.js";
import { driftFrom, targetDrift, matchesFilter } from "./project-model.js";

export const KINDS = [["skills", "Skills"], ["agents", "Agents"], ["mcp", "MCP"], ["plugins", "Plugins"], ["hooks", "Hooks"], ["extras", "Extras"]];
export const SCOPES = [["all", "All"], ["project", "Project"], ["global", "Global"]];

export function mergeMetadata(base, ours, theirs) {
  const parse = (text) => { const j = String(text ?? "").trim() ? JSON.parse(text) : {}; j.entries ??= {}; return j; };
  const b = parse(base), o = parse(ours), th = parse(theirs);
  const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
  const same = (x, y) => canon(x ?? null) === canon(y ?? null);
  const at = (e) => Date.parse(e?.installed_at ?? "") || 0;
  const merged = th;
  for (const [name, mine] of Object.entries(o.entries)) {
    const old = b.entries[name], remote = th.entries[name];
    if (same(mine, old)) continue;
    if (same(remote, old) || remote == null || at(mine) > at(remote)) merged.entries[name] = mine;
  }
  for (const name of Object.keys(th.entries)) {
    if (!(name in o.entries) && b.entries[name] != null && same(th.entries[name], b.entries[name])) delete merged.entries[name];
  }
  const cloneKey = (u) => {
    u = String(u ?? "").trim().replace(/\.git$/, "").replace(/\/$/, "");
    const at = u.indexOf("@");
    if (at > 0 && !u.includes("://")) u = u.slice(at + 1).replace(":", "/");
    return u.replace(/^https?:\/\//, "").toLowerCase();
  };
  for (const mine of o.source_baselines ?? []) {
    merged.source_baselines ??= [];
    const have = merged.source_baselines.find((x) => cloneKey(x.repo_url) === cloneKey(mine.repo_url) && (x.branch ?? "") === (mine.branch ?? ""));
    if (have) have.skills = [...new Set([...have.skills, ...mine.skills])].sort();
    else merged.source_baselines.push(mine);
  }
  return JSON.stringify(merged, null, 2) + "\n";
}

export function parseStages(text) {
  const out = ["", "", ""];
  let cur = -1;
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/^@@stage ([123])$/);
    if (m) { cur = Number(m[1]) - 1; continue; }
    if (cur >= 0) out[cur] += `${line}\n`;
  }
  return out;
}

export const flag = (scope) => (scope === "project" ? "-p" : "-g");

export function parseJSON(text, fallback = null) {
  try { return JSON.parse(text); } catch { return fallback; }
}

export function lastLine(text) {
  return String(text ?? "").replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n").filter((l) => l.trim()).pop()?.trim() ?? "";
}

export function failure(r, what) {
  const j = parseJSON(r?.stdout ?? "");
  return j?.error || lastLine(r?.stderr) || lastLine(r?.stdout) || `${what} exited with ${r?.code}`;
}

export function parseGitStatus(text) {
  const lines = String(text ?? "").split("\n");
  if (lines[0]?.trim() === "norepo") return { repo: false };
  if (!lines.some((l) => l.startsWith("## "))) return null;
  const out = { repo: true, top: null, branch: null, upstream: null, ahead: 0, behind: 0, files: [] };
  for (const line of lines) {
    if (line.startsWith("top ")) out.top = line.slice(4);
    else if (line.startsWith("## ")) {
      const m = line.slice(3).match(/^(?:No commits yet on )?(\S+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/);
      if (m) {
        out.branch = m[1]; out.upstream = m[2] ?? null;
        const a = m[3]?.match(/ahead (\d+)/), b = m[3]?.match(/behind (\d+)/);
        out.ahead = a ? Number(a[1]) : 0; out.behind = b ? Number(b[1]) : 0;
      }
    } else if (line.length > 3) out.files.push({ code: line.slice(0, 2).trim() || "?", path: line.slice(3) });
  }
  return out;
}

export function sourceLine(git) {
  if (!git) return { text: "Source · checking…", warn: false };
  if (git.error) return { text: "Source · could not be read", warn: true };
  if (!git.repo) return { text: "Source · not a git repository", warn: false };
  const parts = [];
  if (git.files.length) parts.push(`${git.files.length} uncommitted`);
  if (git.ahead) parts.push(`↑${git.ahead}`);
  if (git.behind) parts.push(`↓${git.behind}`);
  if (!git.upstream) parts.push("no remote");
  return { text: `Source · ${parts.length ? parts.join(" · ") : "up to date"}`, warn: Boolean(git.files.length || git.behind) };
}

export function targetList(raw, scope = "all", items = []) {
  const by = new Map();
  let known = false;
  const scopes = [];
  for (const s of Object.keys(raw ?? {})) {
    if (scope !== "all" && s !== scope) continue;
    if (raw[s]?.diff?.targets) known = true;
    const unknown = raw[s]?.pending?.includes("diff") || raw[s]?.errors?.diff;
    for (const x of targetDrift(raw[s]?.diff)) {
      const n = unknown ? 0 : x.n;
      by.set(x.name, (by.get(x.name) ?? 0) + n);
      if (n && !scopes.includes(s)) scopes.push(s);
    }
    for (const name of raw[s]?.targets ?? []) if (!by.has(name)) by.set(name, 0);
  }
  for (const i of items) {
    if (!(scope === "all" || i.scope === scope) || i.notice || !waitsForSync(i) || !["mcp", "plugins", "hooks", "extras"].includes(i.kind)) continue;
    for (const name of new Set(previewTargets(i).filter((r) => r.warn).map((r) => r.name))) if (by.has(name)) by.set(name, by.get(name) + 1);
  }
  return { known, scopes, list: [...by].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)) };
}

export const waitsForSync = (i) => (i.notice ? Boolean(i.pending) : i.state === "sync" || i.state === "missing");
export const needsLook = (i) => Boolean(i.notice) || i.state === "broken";

export function syncScopes(items, raw, scope = "all") {
  const shown = (s) => scope === "all" || s === scope;
  const out = new Set(items.filter((i) => shown(i.scope) && waitsForSync(i)).map((i) => i.scope));
  for (const s of targetList(raw, scope).scopes) out.add(s);
  if (!out.size) for (const s of Object.keys(raw ?? {})) if (shown(s)) out.add(s);
  return [...out].sort();
}

export function mapLanes(targets, max = 6) {
  const pending = targets.filter((x) => x.n), fine = targets.filter((x) => !x.n);
  const slots = fine.length ? max - 1 : max;
  const rows = (pending.length <= slots ? pending : pending.slice(0, slots - 1)).map((x) => ({ name: x.name, n: x.n, wait: true }));
  if (pending.length > rows.length) rows.push({ more: pending.length - rows.length, wait: true, rest: pending.slice(rows.length) });
  const room = max - rows.length, named = fine.length <= room ? fine : fine.slice(0, room - 1);
  rows.push(...named.map((x) => ({ name: x.name, n: 0, wait: false })));
  if (fine.length > named.length) rows.push({ more: fine.length - named.length, wait: false, rest: fine.slice(named.length) });
  return rows;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const andMore = (list) => (list.length <= 2 ? list.map((x) => x.name).join(" and ") : `${list[0].name}, ${list[1].name} and ${list.length - 2} more`);

export function overviewAnswer({ loading, failed, error, moving, reading = [], incomplete = false, pending = 0, lag = [], total = 0, targets = 0, broken = 0 }) {
  if (loading) return { kind: "loading", headline: "Reading skillshare", sub: "one moment" };
  if (failed) return { kind: "failed", headline: "skillshare could not be read", sub: error ?? "" };
  if (moving) return { kind: "moving", headline: lag.length ? `Syncing ${plural(lag.length, "target")}` : "Syncing", sub: lag.length ? andMore(lag) : "every target" };
  if (reading.length) return { kind: "loading", headline: "Reading skillshare", sub: `Still reading ${reading.join(", ")} · other resources are available` };
  if (incomplete) return { kind: "failed", headline: "Some sync states are unconfirmed", sub: "Available resources are shown below" };
  if (pending || lag.length) {
    return { kind: "waiting", headline: lag.length ? `${plural(lag.length, "target")} need${lag.length === 1 ? "s" : ""} a sync` : `${plural(pending, "resource")} to sync`,
      sub: pending ? `${plural(pending, "resource")} waiting${lag.length ? ` for ${andMore(lag)}` : ""}` : `waiting on ${andMore(lag)}` };
  }
  if (broken) return { kind: "look", headline: `${plural(broken, "extra")} need${broken === 1 ? "s" : ""} a look`, sub: broken === 1 ? "its source is missing, so a sync can't fix it" : "their sources are missing, so a sync can't fix them" };
  return { kind: "ok", headline: "Everything is in sync", sub: `${plural(total, "resource")} · ${plural(targets, "target")}` };
}

export function resourceProgress(raw, scope = "all") {
  const pending = new Set(), errors = [], unknown = new Set();
  let available = false, incomplete = false;
  const kinds = { list: ["skills", "agents"], mcp: ["mcp"], plugins: ["plugins"], hooks: ["hooks"], extras: ["extras"], memory: [] };
  for (const [s, one] of Object.entries(raw)) {
    if (scope !== "all" && scope !== s) continue;
    available ||= Object.keys(kinds).some((key) => one[key] != null);
    for (const key of one.pending ?? []) { pending.add(key); incomplete ||= key !== "memory"; }
    for (const [key, message] of Object.entries(one.errors ?? {})) { errors.push(`${s} ${key}: ${message}`); incomplete ||= key !== "memory"; }
    for (const [key, names] of Object.entries(kinds)) if ((one.pending ?? []).includes(key) || one.errors?.[key]) for (const name of names) unknown.add(name);
  }
  return { pending: [...pending], errors, unknown, available, incomplete };
}

export function remoteLine(git) {
  const dirty = git?.files?.length ?? 0;
  return [git?.behind ? `↓${git.behind} behind` : null, dirty ? `${dirty} uncommitted` : null, git?.ahead ? `↑${git.ahead} to push` : null].filter(Boolean).join(" · ") || "up to date";
}
export const waitingNames = (waits, max = 3) => waits.slice(0, max).map((x) => `${x.name} ${x.n}`).join(" · ") + (waits.length > max ? ` · +${waits.length - max} more` : "");

export const needsBothWays = (git) => Boolean((git?.files?.length || git?.ahead) && git?.upstream);

const shortSource = (s) => String(s ?? "").replace(/^https?:\/\//, "").replace(/\.git(\/|$)/, "$1").replace(/\/$/, "");

export function buildItems(scope, raw) {
  const items = [];
  const drift = driftFrom(raw.diff);
  const checks = new Map();
  for (const s of raw.check?.skills ?? []) checks.set(`skills:${s.name}`, s);
  for (const s of Array.isArray(raw.checkAgents) ? raw.checkAgents : []) checks.set(`agents:${s.name}`, s);
  const behind = new Map((raw.check?.tracked_repos ?? []).map((r) => [r.name, r]));

  for (const s of Array.isArray(raw.list) ? raw.list : []) {
    const kind = s.kind === "agent" ? "agents" : "skills";
    const flat = kind === "agents" ? s.name.replace(/\.md$/, "") : s.name;
    const rel = String(s.relPath ?? s.name).replace(/\.md$/, "");
    const check = checks.get(`${kind}:${rel}`) ?? checks.get(`${kind}:${flat}`);
    const repo = s.repoName ? behind.get(s.repoName) : null;
    const d = drift.get(`${kind}:${flat}`);
    const item = {
      key: `${scope}:${kind}:${flat}`, kind, scope, name: flat, label: rel.split("/").pop(), rel, path: String(s.relPath ?? s.name),
      src: shortSource(check?.source ?? s.source) || (s.repoName ? `tracked repo ${s.repoName}` : rel.includes("/") ? rel : "local"),
      disabled: Boolean(s.disabled), version: check?.version ?? null, state: "ok", repo: s.repoName || null,
    };
    if (item.disabled) item.state = "off";
    else if (check?.status === "update_available" || repo?.status === "behind") {
      item.state = "update"; item.behind = repo?.behind ?? 0; item.update = repo ? repo.name : rel;
    } else if (d) { item.state = d.action === "add" ? "missing" : "sync"; item.reason = d.reason; item.targets = d.targets; }
    items.push(item);
  }

  const mcp = new Map();
  for (const c of raw.mcp?.changes ?? []) {
    const m = mcp.get(c.name) ?? { targets: [], pending: [] };
    m.targets.push(c.target);
    if (c.action && c.action !== "unchanged") m.pending.push(`${c.target}: ${c.action}`);
    mcp.set(c.name, m);
  }
  for (const [name, m] of mcp) {
    items.push({ key: `${scope}:mcp:${name}`, kind: "mcp", scope, name, label: name, src: "MCP server",
      state: m.pending.length ? "sync" : "ok", reason: m.pending.join(", "), targets: m.targets });
  }

  for (const [name, p] of Object.entries(raw.plugins?.packages ?? {})) {
    const bindings = Object.values(p.bindings ?? {});
    const pending = Object.entries(p.bindings ?? {}).filter(([, b]) => b.pending || b.sync === false).map(([t]) => t);
    items.push({ key: `${scope}:plugins:${name}`, kind: "plugins", scope, name, label: name,
      src: shortSource(p.source ?? bindings[0]?.id ?? "") || "plugin", version: p.version ?? bindings[0]?.version ?? null,
      state: pending.length ? "sync" : bindings.length ? "ok" : "missing", reason: pending.length ? `pending in ${pending.join(", ")}` : "", targets: Object.keys(p.bindings ?? {}) });
  }
  const hooks = new Map();
  const status = (id, root = "") => {
    const item = { key: `${scope}:hooks:status:${id}`, kind: "hooks", scope, root, name: "Hook status", label: "Hook status", targets: [], changes: [], declared: false, notice: true, pending: false };
    hooks.set(item.key, item);
    return item;
  };
  const hook = (root, name) => {
    const key = `${scope}:hooks:${root ? root + "/" : ""}${name}`;
    if (!hooks.has(key)) hooks.set(key, { key, kind: "hooks", scope, root, name, label: name, targets: [], changes: [], declared: false });
    return hooks.get(key);
  };
  for (const [root, source] of [["", raw.hooks?.source], ...Object.entries(raw.hooks?.source?.projects ?? {})]) {
    for (const [name, entry] of Object.entries(source?.entries ?? {})) {
      Object.assign(hook(root, name), { declared: true, disabled: entry.enabled === false, description: entry.description, targets: Object.keys(entry.bindings ?? {}) });
    }
  }
  for (const [index, c] of (raw.hooks?.plan?.changes ?? []).entries()) {
    const item = c.name ? hook(c.root ?? "", c.name) : status(index, c.root ?? "");
    if (c.target && !item.targets.includes(c.target)) item.targets.push(c.target);
    item.changes.push(c);
  }
  for (const c of raw.hooks?.plan?.changes ?? []) {
    if (!c.name && !c.target && c.action === "conflict") {
      for (const row of hooks.values()) if (!row.notice && row.root === (c.root ?? "")) row.changes.push(c);
    }
  }
  const error = raw.hooks?.error || raw.hooks?.previewError;
  if (error && Array.isArray(raw.list)) status("error");
  for (const [index, warning] of (raw.hooks?.plan?.warnings ?? []).entries()) status(`warning:${index}`).warnings = [warning];
  const changeLine = (c) => [[c.target, c.action].filter(Boolean).join(": "),
    ...new Set([c.message, c.inactiveReason].filter(Boolean))].join(" · ");
  for (const item of hooks.values()) {
    item.src = item.targets.join(", ") || "no agents";
    const pending = item.changes.filter((c) => !["unchanged", "inactive"].includes(c.action));
    item.lines = error ? (item.notice ? [error] : []) : [...item.changes.map(changeLine), ...(item.warnings ?? [])];
    item.diagnostic = Boolean(item.changes.some((c) => c.action === "inactive" || c.inactiveReason));
    const summary = pending.length ? item.changes.filter((c) => c.action !== "unchanged" || c.inactiveReason) : item.changes;
    item.reason = item.notice ? item.lines.join("; ") : summary.map(changeLine).join("; ");
    if (item.notice) {
      item.pending = item.changes.some((c) => ["add", "update", "remove", "adopt", "release"].includes(c.action));
      item.blocker = Boolean(error || item.changes.some((c) => c.action === "conflict"));
    }
    item.state = !raw.hooks?.plan ? "unknown" : pending.length ? "sync" : item.disabled ? "off" : "ok";
    items.push(item);
  }
  const windows = [raw.root, ...(raw.targetPaths ?? []).map((t) => t.path)].some((p) => /^[a-z]:|\\/i.test(String(p ?? "")));
  const segments = (path) => (windows ? String(path ?? "").toLowerCase() : String(path ?? "")).split(/[\\/]+/).filter((s) => s && s !== ".");
  const root = raw.root ? segments(raw.root) : null;
  const homes = (raw.targetPaths ?? []).map((t) => ({ name: t.name, dir: segments(t.path).slice(0, -1) })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const owner = (path) => {
    const abs = /^([a-z]:)?[\\/]/i.test(path);
    if (!abs && !root) return path;
    const p = abs ? segments(path) : [...root, ...segments(path)];
    let best = null;
    for (const { name, dir } of homes) {
      if (dir.length && dir.length <= p.length && dir.every((s, i) => s === p[i]) && dir.length > (best?.n ?? 0)) best = { name, n: dir.length };
    }
    return best?.name ?? path;
  };
  for (const e of Array.isArray(raw.extras) ? raw.extras : []) {
    const rows = (e.targets ?? []).map((x) => {
      const how = [x.mode, x.as && `as ${x.as}`].filter(Boolean).join(" ");
      return { name: owner(x.path), warn: !["synced", "no source"].includes(x.status), text: x.status === "synced" ? how || "in sync" : [x.status, how].filter(Boolean).join(" · ") };
    });
    const sourceMissing = e.source_exists === false, gone = sourceMissing || (e.targets ?? []).some((x) => x.status === "no source");
    items.push({ key: `${scope}:extras:${e.name}`, kind: "extras", extra: e.file ? "file" : "folder", scope, name: e.name, label: e.name,
      file: e.file, dir: e.source_dir, rows, sourceMissing, src: gone ? "source missing" : `${e.file || plural(e.file_count ?? 0, "file")} · ${plural(rows.length, "target")}`,
      state: gone ? "broken" : rows.some((r) => r.warn) ? "sync" : "ok" });
  }
  for (const n of raw.memory?.notes ?? []) {
    items.push({ key: `${scope}:extras:memory/${n.path}`, kind: "extras", extra: "note", scope, name: n.path, label: n.path,
      file: n.path, dir: raw.memory.root, rows: [], src: "memory note", state: "note" });
  }
  if (raw.pending || raw.errors) {
    for (const item of items) {
      const keys = item.kind === "skills" || item.kind === "agents" ? ["list", "diff", "status"] : [item.kind];
      if (!item.notice && item.state !== "off" && item.state !== "note" && keys.some((key) => raw.pending?.includes(key) || raw.errors?.[key])) {
        item.cachedState = item.state;
        item.state = "unknown";
      }
    }
  }
  return items;
}

export function hookArgs(item, action) {
  if (item.kind !== "hooks" || !item.declared || item.root || !["enable", "disable", "remove"].includes(action)) return null;
  if ((action === "enable" && !item.disabled) || (action === "disable" && item.disabled)) return null;
  return ["hooks", action, item.name, item.scope === "project" ? "-p" : "-g"];
}

export function toggleArgs(item, action) {
  if (!["skills", "agents"].includes(item.kind) || !item.path) return null;
  if (action !== (item.disabled ? "enable" : "disable")) return null;
  return [action, item.path, ...(item.kind === "agents" ? ["--kind", "agent"] : []), flag(item.scope)];
}

export function optimistic(items, req, project = req.project) {
  const ours = (i) => i.scope !== "project" || (req.project ?? null) === (project ?? null);
  const one = (change) => items.flatMap((i) => (i.key === req.item?.key && ours(i) ? change(i) : [i]));
  const doing = (text, hit) => items.map((i) => (ours(i) && hit(i) ? { ...i, doing: text } : i));
  const able = (i) => [{ ...i, disabled: req.action === "disable", state: req.action === "disable" ? "off" : "ok" }];
  if (req.op === "toggle") return one(able);
  if (req.op === "hook") return one(req.action === "remove" ? () => [] : able);
  if (req.op === "uninstall") return one(() => []);
  if (req.op === "update") return doing(req._queued ? "queued" : "updating", (i) => i.state === "update" && (req.updates ?? []).some((u) => u.kind === i.kind && u.scope === i.scope && (u.all || u.name === i.update)));
  if (req.op === "sync") return doing("syncing", (i) => !i.notice && waitsForSync(i) && (req.scopes ?? []).includes(i.scope) && (i.kind !== "plugins" || req.plugins));
  if (req.op === "projectSync") return doing("syncing", (i) => !i.notice && waitsForSync(i) && i.scope === "global" && (req.targets ?? []).some((t) => (i.targets ?? []).includes(t)));
  if (req.op === "refresh" && req.added?.length) {
    const fresh = req.added.filter((a) => ours(a) && !items.some((i) => i.kind === "skills" && i.scope === a.scope && i.label === a.name));
    return [...items, ...fresh.map((a) => ({ key: `${a.scope}:skills:${a.name}`, kind: "skills", scope: a.scope, name: a.name, label: a.name, rel: a.name, path: a.name, src: shortSource(a.source) || "local", disabled: false, version: null, state: "ok", repo: null }))];
  }
  return items;
}

export const shownRows = (read, pending, on, project) => pending.filter((r) => (r.on ?? null) === (on ?? null)).reduce((items, r) => optimistic(items, r, project), read);
export const endedRequests = (pending) => pending.filter((r) => r.ended);
export function afterRead(pending, ended, checking) {
  const late = checking ? ended.filter((r) => r.op === "update") : [];
  return { pending: pending.filter((r) => !ended.includes(r) || late.includes(r)), late };
}
export const afterChecks = (pending, late) => pending.filter((r) => !late.includes(r));

export function rowState(item, showScope) {
  const pre = showScope ? `${item.scope} · ` : "";
  if (item.notice) return item.scope;
  if (item.doing) return `${pre}${item.doing}…`;
  const state = { update: "update available", missing: "new", sync: "changed", unknown: "sync status unknown" }[item.state];
  if (state) return pre + state;
  if (item.state === "off") return `${pre}disabled`;
  if (item.diagnostic) return `${pre}inactive on an agent`;
  if (item.kind === "mcp" || item.kind === "hooks") { const n = item.targets?.length ?? 0; return `${pre}${n} ${item.kind === "mcp" ? "target" : "agent"}${n === 1 ? "" : "s"}`; }
  const src = sourceLabel(item).label;
  return `${pre}${src}${item.version && item.kind === "plugins" ? ` · ${item.version}` : ""}`;
}

export function eligibleTargets(item, one) {
  const base = item.kind === "agents" ? one?.agentTargets ?? [] : one?.skillTargets?.length ? one.skillTargets : (one?.diff?.targets ?? []).map((x) => x.name);
  const filters = item.kind === "skills" ? one?.targetFilters : null;
  const matched = filters ? base.filter((name) => !filters[name] || matchesFilter(item.name, filters[name])) : base;
  return [...new Set([...matched, ...(item.state === "off" ? [] : item.targets ?? [])])].sort();
}

export function previewTargets(item, names = []) {
  let rows;
  if (item.kind === "extras") rows = [...item.rows];
  else if (item.kind === "hooks") {
    const by = new Map((item.targets ?? []).map((n) => [n, { name: n, text: "in sync", warn: false }]));
    for (const c of item.changes ?? []) if (c.target) by.set(c.target, { name: c.target, text: c.action === "unchanged" ? "in sync" : c.action, warn: !["unchanged", "inactive"].includes(c.action) });
    rows = [...by.values()];
  } else if (item.kind === "mcp" || item.kind === "plugins") {
    const waits = new Map(String(item.reason ?? "").replace(/^pending in /, "").split(", ").filter(Boolean).map((x) => { const [n, a] = x.split(": "); return [n, a ?? "pending"]; }));
    rows = (item.targets ?? []).map((n) => ({ name: n, text: waits.get(n) ?? "in sync", warn: waits.has(n) }));
  } else {
    const waits = new Set(item.targets ?? []);
    rows = names.map((n) => ({ name: n, text: item.state === "off" ? "disabled" : waits.has(n) ? "needs sync" : "in sync", warn: item.state !== "off" && waits.has(n) }));
  }
  if (item.state === "unknown") rows = rows.map((row) => ({ ...row, text: "sync status unknown", warn: false }));
  return rows.sort((a, b) => Number(b.warn) - Number(a.warn) || a.name.localeCompare(b.name));
}

export function splitFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text ?? ""));
  if (!m) return { meta: [], body: String(text ?? "") };
  const meta = [];
  for (const line of m[1].split(/\r?\n/)) {
    const top = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (top) meta.push({ key: top[1], value: /^[>|][+-]?$/.test(top[2]) ? "" : top[2].replace(/^(["'])(.*)\1$/, "$2") });
    else if (meta.length && /^\s+\S/.test(line)) { const last = meta[meta.length - 1]; last.value = `${last.value} ${line.trim().replace(/^- /, "")}`.trim(); }
  }
  return { meta, body: String(text ?? "").slice(m[0].length) };
}

const SECRET = /^(env|headers|bearerToken)$/, MASK = "••••••••";
export function mcpServer(text, name) {
  const lines = String(text ?? "").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#"));
  const depth = (l) => l.match(/^ */)[0].length, bare = (k) => k.trim().replace(/^(["'])(.*)\1$/, "$2");
  let start = -1, child = null;
  for (let at = 0; at < lines.length && start < 0; at++) {
    if (!/^\s*servers:\s*$/.test(lines[at])) continue;
    child = null;
    for (let j = at + 1; j < lines.length && depth(lines[j]) > depth(lines[at]); j++) {
      child ??= depth(lines[j]);
      if (depth(lines[j]) === child && bare(lines[j].replace(/:\s*$/, "")) === name) { start = j; break; }
    }
  }
  if (start < 0) return null;
  const rows = [];
  let field = null;
  for (let j = start + 1; j < lines.length && depth(lines[j]) > child; j++) {
    field ??= depth(lines[j]);
    const s = lines[j].trim(), last = rows[rows.length - 1];
    if (depth(lines[j]) === field) {
      const m = /^([^:]+):\s*(.*)$/.exec(s);
      if (m) rows.push({ key: bare(m[1]), secret: SECRET.test(bare(m[1])), parts: m[2] ? [SECRET.test(bare(m[1])) ? MASK : m[2].replace(/^\[(.*)\]$/, "$1")] : [], inner: null });
    } else if (last) {
      last.inner ??= depth(lines[j]);
      if (depth(lines[j]) !== last.inner) continue;
      last.parts.push(last.secret ? `${bare(s.replace(/^- /, "").split(":")[0])} = ${MASK}` : bare(s.replace(/^- /, "")));
    }
  }
  return rows.map((r) => ({ key: r.key, value: r.parts.join(r.secret ? ", " : " ") }));
}

export function filterItems(items, { scope, kind, query }) {
  const q = String(query ?? "").trim().toLowerCase();
  return items.filter((i) => (scope === "all" || i.scope === scope) && (!kind || i.kind === kind)
    && (!q || i.name.toLowerCase().includes(q) || i.src.toLowerCase().includes(q)
      || (i.kind === "hooks" && `${i.root ?? ""} ${i.reason ?? ""}`.toLowerCase().includes(q))));
}

export function groupItems(items) {
  const by = (s) => items.filter((i) => !i.notice && s.includes(i.state)).sort((a, b) => a.label.localeCompare(b.label));
  return { update: by(["update"]), sync: by(["sync", "missing"]), ok: by(["ok", "off"]), notes: by(["note"]) };
}

function sourceLabel(item) {
  if (item.repo) return { label: item.repo, repo: true };
  const m = /^([^/\s]+\.[^/\s]+)\/([^/]+)\/([^/]+)/.exec(item.src);
  if (!m) return { label: item.src, repo: false };
  return { label: m[1] === "github.com" ? `${m[2]}/${m[3]}` : `${m[1]}/${m[2]}/${m[3]}`, repo: true };
}

export function sourceGroups(items) {
  const by = new Map();
  for (const i of items) {
    const { label, repo } = sourceLabel(i);
    if (!by.has(label)) by.set(label, { repo, list: [] });
    by.get(label).list.push(i);
  }
  const byLabel = (a, b) => a.label.localeCompare(b.label);
  const groups = [], rows = [];
  for (const [label, { repo, list }] of by) {
    if (list.length > 1) groups.push({ key: `source:${label}`, label, repo, items: list.sort(byLabel) });
    else rows.push(list[0]);
  }
  return { groups: groups.sort(byLabel), rows: rows.sort(byLabel) };
}

export function counts(items) {
  const c = { all: 0, project: 0, global: 0, skills: 0, agents: 0, mcp: 0, plugins: 0, hooks: 0, extras: 0 };
  for (const i of items) { if (!i.notice && i.state !== "note") { c.all++; c[i.scope]++; c[i.kind]++; } }
  return c;
}

export function cloneUrl(source) {
  const s = String(source ?? "").trim().replace(/\/$/, "");
  if (!s) return null;
  if (/^(git@|ssh:\/\/|file:\/\/|\/|~)/.test(s)) return { url: s, single: false };
  let rest = s.replace(/^https?:\/\//, "");
  if (/^[\w.-]+\/[\w.-]+$/.test(rest)) rest = `github.com/${rest}`;
  const parts = rest.split("/");
  if (parts.length < 3) return null;
  const repo = parts.slice(0, 3).join("/").replace(/\.git$/, "");
  const single = parts.length > 3 && !(parts[3] === "tree" && parts.length <= 5);
  const onBranch = ["tree", "blob"].includes(parts[3]);
  const path = !single ? "" : (onBranch ? parts.slice(5) : parts.slice(3)).join("/");
  return { url: `https://${repo}.git`, single, path, branch: onBranch && parts[4] ? parts[4] : "" };
}

export function installResult(r) {
  const j = parseJSON(r.stdout), done = j?.skills ?? [], failed = j?.failed ?? [], skipped = j?.skipped ?? [];
  if (j?.error) return { done: null, error: j.error };
  if (r.code !== 0) {
    const details = [done.length ? `Installed: ${done.join(", ")}.` : "", failed.length ? `Failed: ${failed.join(", ")}.` : "", lastLine(r.stderr)].filter(Boolean);
    details.push(`skillshare install exited with ${r.code}.`);
    return { done: null, error: details.join(" ") };
  }
  if (failed.length) return { done: null, error: `Installed ${done.length} skill(s); ${failed.join(", ")} failed. The install's own audit can stop one.` };
  if (skipped.length) return { done: null, error: `Installed ${done.length} skill(s); ${skipped.join(", ")} already installed and left as is.` };
  if (!j) return { done: null, error: failure(r, "skillshare install returned no JSON") };
  return { done, error: null };
}

export function newerVersion(a, b) {
  const n = (v) => String(v ?? "").replace(/^v/, "").split(".").map((x) => parseInt(x, 10) || 0);
  const x = n(a), y = n(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? a : b;
  return a;
}

export function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export function auditMessage(item) {
  const flag = item.scope === "project" ? " -p" : " -g";
  const kind = item.kind === "agents" ? "agents " : "";
  return `Audit the ${item.kind === "agents" ? "agent" : "skill"} "${item.name}": run \`skillshare audit ${kind}${item.name}${flag} --json\` and \`skillshare diff${flag}\`. Summarize what changed and any findings, then wait for me.`;
}

export function parseDiscover(text) {
  const lines = String(text ?? "").trim().split("\n");
  const dir = lines[0]?.startsWith("@dir ") ? lines.shift().slice(5) : null;
  const j = parseJSON(lines.join("\n"));
  const fail = (error) => ({ dir, choices: [], error });
  if (j?.error) return fail(j.error);
  if (!Array.isArray(j?.planned)) return fail("Upgrade skillshare on this machine: this CLI does not provide an install plan.");
  const names = new Set();
  for (const skill of j.planned) {
    if (!skill.name || !skill.path) return fail("The CLI returned an incomplete install plan.");
    const key = skill.name.toLowerCase();
    if (names.has(key)) return fail(`Ambiguous install name: ${skill.name}. Use an explicit skill URL instead.`);
    names.add(key);
  }
  return { dir, choices: j.planned, error: null };
}

const SEVERITY = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"];

export function parseAudit(text, dir) {
  const prefix = dir ? `${dir}/r/` : null;
  const findings = [], blocked = [];
  let read = 0;
  for (const part of String(text ?? "").split(/^@@ /m).slice(1)) {
    const nl = part.indexOf("\n");
    const folder = part.slice(0, nl).trim();
    const j = parseJSON(part.slice(nl + 1));
    if (!j?.results) continue;
    read++;
    for (const r of j.results) {
      if (!r.isBlocked) continue;
      const skill = folder === "." ? "." : folder.split("/").pop();
      blocked.push(skill);
      for (const f of r.findings ?? []) {
        const file = prefix && String(f.file ?? "").startsWith(prefix) ? f.file.slice(prefix.length) : f.file;
        findings.push({ skill, severity: f.severity, pattern: f.pattern, file, line: f.line, snippet: f.snippet ?? f.message ?? "" });
      }
    }
  }
  findings.sort((a, b) => SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity));
  return { unknown: read === 0, blocked, findings };
}

export function parsePreview(text) {
  const out = {};
  let cur = null;
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/^@@(local|remote) (.+)$/);
    if (m) { cur = { path: m[2], side: m[1] }; (out[m[2]] ??= { local: [], remote: [] })[m[1]] = []; continue; }
    if (!cur) continue;
    const side = out[cur.path];
    if (line === "@@gone") side[cur.side] = null;
    else if (side[cur.side]) side[cur.side].push(line);
  }
  for (const v of Object.values(out)) for (const k of ["local", "remote"]) if (v[k]) v[k] = v[k].join("\n").replace(/\n$/, "");
  return out;
}

export function diffSides(a, b, context = 2) {
  const x = a == null ? [] : String(a).split("\n"), y = b == null ? [] : String(b).split("\n");
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const markX = new Array(n).fill(true), markY = new Array(m).fill(true);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (x[i] === y[j]) { markX[i++] = false; markY[j++] = false; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  const fold = (lines, marks) => {
    const keep = marks.map((_, i) => marks.slice(Math.max(0, i - context), i + context + 1).some(Boolean));
    const out = [];
    lines.forEach((text, i) => {
      if (keep[i]) out.push({ text, mark: marks[i] });
      else if (out.at(-1)?.gap !== true) out.push({ text: "…", gap: true });
    });
    return out;
  };
  const differ = Math.max(markX.filter(Boolean).length, markY.filter(Boolean).length);
  return { local: a == null ? null : fold(x, markX), remote: b == null ? null : fold(y, markY), differ };
}
