// @ts-check

const joinAbs = (base, rel) => `${String(base || "/").replace(/\/+$/, "")}/${String(rel || "").replace(/^\/+/, "")}`;

/**
 * @typedef {{
 *   key: string,
 *   id: string,
 *   arrayJobId: string | null,
 *   arrayTaskId: string | null,
 *   host: string | null,
 *   partition: string,
 *   name: string,
 *   user: string,
 *   stateCode: string,
 *   state: string,
 *   timeUsed: string,
 *   timeLimit: string,
 *   nodes: number,
 *   cpus: number,
 *   tres: string,
 *   gpuSummary: string,
 *   nodeList: string,
 *   reason: string,
 *   workDir: string,
 *   stdOut: string,
 *   stdErr: string,
 *   submitTime: string,
 *   startTime: string,
 *   endTime: string,
 * }} SlurmJob
 *
 * @typedef {{
 *   host: string | null,
 *   partition: string,
 *   isDefault: boolean,
 *   avail: string,
 *   timeLimit: string,
 *   nodesTotal: number,
 *   nodesAlloc: number,
 *   nodesIdle: number,
 *   nodesMixed: number,
 *   nodesDown: number,
 *   userUsedNodes: number,
 *   groupUsedNodes: number,
 *   runningJobs: number,
 *   pendingJobs: number,
 *   pendingNodes: number,
 *   idleCpusTotal: number | null,
 *   idleCpusMaxPerNode: number | null,
 *   mixedNodeCapacity: Array<{ cores: number, nodes: number }>,
 *   cpusPerNode: string,
 *   gpusPerNode: string,
 *   gpuKind: string,
 *   gpuTotal: number,
 *   gpuAlloc: number,
 *   gpuFree: number,
 *   memoryPerNode: string,
 *   freeMemMaxMb: number,
 *   cpusAlloc: number,
 *   cpusIdle: number,
 *   cpusOther: number,
 *   cpusTotal: number,
 *   memMb: number,
 *   gres: string,
 *   utilRatio: number,
 * }} SlurmPartition
 *
 * @typedef {{
 *   key: string,
 *   id: string,
 *   host: string | null,
 *   name: string,
 *   partition: string,
 *   state: string,
 *   elapsed: string,
 *   cpus: string,
 *   tres: string,
 *   exitCode: string,
 *   workDir: string,
 * }} SlurmHistoryJob
 *
 * @typedef {{
 *   key: string,
 *   host: string | null,
 *   fullName: string,
 *   name: string,
 *   version: string,
 *   root: string,
 *   rootLabel: string,
 *   isDefault: boolean,
 *   isPersonal: boolean,
 * }} SlurmModule
 *
 * @typedef {{
 *   filePath: string,
 *   whatis: string[],
 *   conflicts: string[],
 *   prereqs: string[],
 *   raw: string,
 * }} SlurmModuleDetail
 */

export const SLURM_PATH_PROLOGUE = [
  'PATH="/opt/gridview/slurm/bin:/usr/local/slurm/bin:/opt/slurm/bin:/usr/local/bin:/usr/bin:$PATH"',
  'if ! command -v squeue >/dev/null 2>&1; then',
  '  [ -f /etc/profile ] && . /etc/profile >/dev/null 2>&1 || true',
  'fi',
  'export PATH',
].join("\n");

export const MODULES_INIT_PROLOGUE = [
  'export MODULES_PAGER=cat PAGER=cat',
  'for _mf in /etc/profile.d/modules.sh /etc/profile.d/lmod.sh /etc/profile.d/z00_lmod.sh /usr/share/Modules/init/sh /usr/share/lmod/lmod/init/sh /opt/ohpc/admin/lmod/lmod/init/sh; do',
  '  [ -f "$_mf" ] && . "$_mf" >/dev/null 2>&1 && break',
  'done',
  'if ! type module >/dev/null 2>&1; then',
  '  [ -f /etc/profile ] && . /etc/profile >/dev/null 2>&1 || true',
  'fi',
  'if [ -r /etc/profile ]; then',
  '  for _mp in $(sed -n \'s/.*MODULEPATH=\\([^[:space:]#;]*\\).*/\\1/p\' /etc/profile 2>/dev/null | tr \':;"\\047\' \'\\n\'); do',
  '    case "$_mp" in',
  '      /*) [ -d "$_mp" ] && case ":${MODULEPATH:-}:" in *":$_mp:"*) ;; *) MODULEPATH="${MODULEPATH:+${MODULEPATH}:}$_mp" ;; esac ;;',
  '    esac',
  '  done',
  'fi',
  'for _md in "$HOME/modulefiles" "$HOME/privatemodules" "$HOME/.privatemodules"; do',
  '  if [ -d "$_md" ]; then',
  '    case ":${MODULEPATH:-}:" in',
  '      *":$_md:"*) ;;',
  '      *) MODULEPATH="$_md${MODULEPATH:+:${MODULEPATH}}" ;;',
  '    esac',
  '  fi',
  'done',
  '[ -n "${MODULEPATH:-}" ] && export MODULEPATH',
].join("\n");

export const SQUEUE_FORMAT = [
  "JobArrayID:|",
  "Partition:|",
  "Name:|",
  "UserName:|",
  "StateCompact:|",
  "State:|",
  "TimeUsed:|",
  "TimeLimit:|",
  "NumNodes:|",
  "NumCPUs:|",
  "tres-alloc:|",
  "NodeList:|",
  "Reason:|",
  "WorkDir:|",
  "StdOut:|",
  "StdErr:|",
  "SubmitTime:|",
  "StartTime:|",
  "EndTime:",
].join(",");

export const SINFO_FORMAT = "Partition:|,Available:|,StateCompact:|,Nodes:|,CPUs:|,Gres:|,GresUsed:|,Time:|,Memory:|,CPUsState:|,FreeMem:";
export const SINFO_FALLBACK_FORMAT = "%P|%a|%t|%D|%c|%G|%l|%m|%C";

const cleanField = (v) => {
  const s = String(v ?? "").trim();
  return !s || s === "(null)" || s === "N/A" || s === "None" ? "" : s;
};

/** @param {string} tres @returns {string} */
export function formatTres(tres) {
  const s = cleanField(tres);
  if (!s) return "";
  const parts = [];
  let gpus = "";
  let mem = "";
  for (const seg of s.split(",")) {
    const [k, rawVal] = seg.split("=");
    if (!k || !rawVal) continue;
    if (k === "cpu") parts.push(`${rawVal}c`);
    else if (k === "mem") mem = rawVal;
    else if (k.startsWith("gres/")) {
      const kind = k.slice("gres/".length).split(":")[0];
      if (!gpus) gpus = `${rawVal} ${kind}`;
    }
  }
  if (mem) parts.push(mem);
  if (gpus) parts.push(gpus);
  return parts.join(", ");
}

/** @param {string} tres @returns {string} */
export function gpuFromTres(tres) {
  const s = cleanField(tres);
  if (!s) return "";
  for (const seg of s.split(",")) {
    const [k, rawVal] = seg.split("=");
    if (!k || !rawVal) continue;
    if (k.startsWith("gres/")) {
      const label = k.slice("gres/".length).split(":")[0];
      return `${rawVal} ${label}`;
    }
  }
  return "";
}

/** @param {string} stdout @param {string | null} host @returns {SlurmJob[]} */
export function parseSqueueOutput(stdout, host) {
  /** @type {SlurmJob[]} */
  const out = [];
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("JOBID|")) continue;
    const cols = line.split("|");
    if (cols.length < 12) continue;
    const id = cols[0].trim();
    if (!id) continue;
    const arrayMatch = /^(\d+)_(.+)$/.exec(id);
    const tres = cleanField(cols[10]);
    out.push({
      key: `${host ?? "local"}:${id}`,
      id,
      arrayJobId: arrayMatch ? arrayMatch[1] : null,
      arrayTaskId: arrayMatch ? arrayMatch[2] : null,
      host,
      partition: cleanField(cols[1]),
      name: cleanField(cols[2]) || id,
      user: cleanField(cols[3]),
      stateCode: cleanField(cols[4]) || cleanField(cols[5]).slice(0, 2).toUpperCase(),
      state: cleanField(cols[5]) || cleanField(cols[4]),
      timeUsed: cleanField(cols[6]) || "0:00",
      timeLimit: cleanField(cols[7]),
      nodes: Number(cols[8]) || 0,
      cpus: Number(cols[9]) || 0,
      tres,
      gpuSummary: gpuFromTres(tres),
      nodeList: cleanField(cols[11]),
      reason: cleanField(cols[12]),
      workDir: cleanField(cols[13]),
      stdOut: cleanField(cols[14]),
      stdErr: cleanField(cols[15]),
      submitTime: cleanField(cols[16]),
      startTime: cleanField(cols[17]),
      endTime: cleanField(cols[18]),
    });
  }
  return out;
}

/** @param {string} pattern @param {SlurmJob} job @returns {string} */
export function expandSlurmPath(pattern, job) {
  const raw = cleanField(pattern);
  if (!raw || raw === "/dev/null") return "";
  if (job.arrayTaskId && /^\[/.test(job.arrayTaskId)) return "";
  const baseId = job.arrayJobId ?? job.id;
  const taskId = job.arrayTaskId ?? "0";
  const firstNode = job.nodeList ? job.nodeList.split(/[,\[]/)[0] : "";
  const expanded = raw
    .replace(/%%/g, "\0")
    .replace(/%A/g, baseId)
    .replace(/%a/g, taskId)
    .replace(/%J/g, job.id)
    .replace(/%j/g, job.id)
    .replace(/%x/g, job.name)
    .replace(/%u/g, job.user)
    .replace(/%N/g, firstNode)
    .replace(/\0/g, "%");
  if (expanded.startsWith("/")) return expanded;
  return job.workDir ? joinAbs(job.workDir, expanded) : expanded;
}

/** @param {string} stdout @returns {Map<string, number>} */
export function parsePartitionUsage(stdout) {
  /** @type {Map<string, number>} */
  const usage = new Map();
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const sep = line.indexOf("|");
    if (sep < 0) continue;
    const part = line.slice(0, sep).trim().replace(/\*$/, "");
    const count = Number(line.slice(sep + 1).trim());
    if (!part || !Number.isFinite(count) || count <= 0) continue;
    usage.set(part, (usage.get(part) ?? 0) + count);
  }
  return usage;
}

function mergeDetailValue(current, raw) {
  const val = cleanField(raw).replace(/\+$/, "");
  if (!val) return current;
  if (!current || current === "N/A") return val;
  return current === val ? current : "mixed";
}

function formatNodeMemory(raw) {
  const s = cleanField(raw).replace(/\+$/, "");
  if (!s) return "";
  const m = /^([\d.]+)\s*([KMGT]?B?)?$/i.exec(s);
  if (!m) return s;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return "";
  const unit = (m[2] || "M").toUpperCase();
  const mb = unit.startsWith("K") ? num / 1000 : unit.startsWith("G") ? num * 1000 : unit.startsWith("T") ? num * 1_000_000 : num;
  if (mb >= 1000) return `${(mb / 1000).toFixed(1).replace(/\.0$/, "")}G`;
  return `${mb.toFixed(1).replace(/\.0$/, "")}M`;
}

function normalizeNodeState(raw) {
  const s = cleanField(raw).toLowerCase().replace(/[*~#$@!+-]+$/, "");
  if (s === "allocated" || s === "alloc") return "alloc";
  if (s === "mixed" || s === "mix") return "mix";
  if (s === "idle") return "idle";
  return "unavailable";
}

/** @param {string} stdout @returns {Map<string, { runningJobs: number, pendingJobs: number, pendingNodes: number }>} */
export function parsePartitionQueue(stdout) {
  /** @type {Map<string, { runningJobs: number, pendingJobs: number, pendingNodes: number }>} */
  const map = new Map();
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split("|");
    if (cols.length < 3) continue;
    const state = cols[1].trim().toUpperCase();
    const nodes = Number(cols[2].trim()) || 0;
    for (const rawPart of cols[0].split(",")) {
      const part = rawPart.trim().replace(/\*$/, "");
      if (!part) continue;
      const cur = map.get(part) ?? { runningJobs: 0, pendingJobs: 0, pendingNodes: 0 };
      if (state === "R" || state === "CG") cur.runningJobs += 1;
      else if (state === "PD") {
        cur.pendingJobs += 1;
        cur.pendingNodes += nodes;
      }
      map.set(part, cur);
    }
  }
  return map;
}

function countGresByKind(raw, kind) {
  const s = cleanField(raw);
  if (!s || !kind) return 0;
  let total = 0;
  for (const entryRaw of s.split(",")) {
    const entry = entryRaw.replace(/\(.*?\)/g, "").trim();
    if (!entry) continue;
    const parts = entry.split(":").filter(Boolean);
    if (!parts.length || parts[0].toLowerCase() !== kind) continue;
    const last = parts[parts.length - 1];
    if (/^\d+$/.test(last)) total += Number(last);
  }
  return total;
}

/** @param {string} gres @returns {string} */
export function formatGresModel(gres) {
  const s = cleanField(gres);
  if (!s) return "";
  const parsed = parsePartitionGres(s);
  if (!parsed) return s;
  const first = s.split(",")[0].replace(/\(.*?\)/g, "").trim();
  const parts = first.split(":").filter(Boolean);
  if (parts.length >= 3) return `${parsed.maxPerNode}× ${parts[1]}`;
  return `${parsed.maxPerNode}× ${parsed.label}`;
}

/** @param {string} stdout @param {string | null} host @param {{ userUsage?: Map<string, number>, groupUsage?: Map<string, number>, queueStats?: Map<string, { runningJobs: number, pendingJobs: number, pendingNodes: number }> }} [usage] @returns {SlurmPartition[]} */
export function parseSinfoOutput(stdout, host, { userUsage, groupUsage, queueStats } = {}) {
  /** @type {Map<string, { part: SlurmPartition, maxCpusPerNode: number, mixedIdleCpus: number[] }>} */
  const map = new Map();
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("PARTITION|")) continue;
    const cols = line.split("|");
    if (cols.length < 6) continue;
    const rawPart = cols[0].trim();
    if (!rawPart) continue;
    const isDefault = rawPart.endsWith("*");
    const partition = isDefault ? rawPart.slice(0, -1) : rawPart;
    const isExtendedFmt = cols.length >= 11;
    const isNodeFmt = cols.length >= 9;
    const avail = cleanField(cols[1]) || "up";
    const nodeStateRaw = isNodeFmt ? cols[2] : cols[4];
    const nodes = Number(cols[3]) || 1;
    const cpusPerNodeRaw = isNodeFmt ? cols[4] : "";
    const gresRaw = isNodeFmt ? cols[5] : cols[7];
    const gresUsedRaw = isExtendedFmt ? cols[6] : "";
    const timeLimitRaw = isExtendedFmt ? cols[7] : isNodeFmt ? cols[6] : cols[2];
    const memRaw = isExtendedFmt ? cols[8] : isNodeFmt ? cols[7] : cols[6];
    const cpuSpec = isExtendedFmt ? cols[9] : isNodeFmt ? cols[8] : cols[5];
    const freeMemRaw = isExtendedFmt ? cols[10] : "";
    const [ca = 0, ci = 0, co = 0, ct = 0] = String(cpuSpec ?? "").split("/").map((n) => Number(n) || 0);
    const memMb = Number(String(memRaw ?? "").replace(/[^0-9.]/g, "")) || 0;
    const freeMemMb = Number(String(freeMemRaw ?? "").replace(/[^0-9.]/g, "")) || 0;
    const gres = cleanField(gresRaw);
    const state = normalizeNodeState(nodeStateRaw);

    let bucket = map.get(partition);
    if (!bucket) {
      bucket = {
        part: {
          host,
          partition,
          isDefault,
          avail,
          timeLimit: "",
          nodesTotal: 0,
          nodesAlloc: 0,
          nodesIdle: 0,
          nodesMixed: 0,
          nodesDown: 0,
          userUsedNodes: 0,
          groupUsedNodes: 0,
          runningJobs: 0,
          pendingJobs: 0,
          pendingNodes: 0,
          idleCpusTotal: null,
          idleCpusMaxPerNode: null,
          mixedNodeCapacity: [],
          cpusPerNode: "N/A",
          gpusPerNode: "",
          gpuKind: "",
          gpuTotal: 0,
          gpuAlloc: 0,
          gpuFree: 0,
          memoryPerNode: "N/A",
          freeMemMaxMb: 0,
          cpusAlloc: 0,
          cpusIdle: 0,
          cpusOther: 0,
          cpusTotal: 0,
          memMb: 0,
          gres: "",
          utilRatio: 0,
        },
        maxCpusPerNode: 0,
        mixedIdleCpus: [],
      };
      map.set(partition, bucket);
    }
    const existing = bucket.part;
    existing.nodesTotal += nodes;
    if (state === "alloc") existing.nodesAlloc += nodes;
    else if (state === "mix") {
      existing.nodesAlloc += nodes;
      existing.nodesMixed += nodes;
    } else if (state === "idle") existing.nodesIdle += nodes;
    else existing.nodesDown += nodes;

    existing.cpusAlloc += ca;
    existing.cpusIdle += ci;
    existing.cpusOther += co;
    existing.cpusTotal += ct;

    const cpn = Number(String(cpusPerNodeRaw ?? "").replace(/\+$/, "")) || (nodes === 1 && ct > 0 ? ct : 0);
    if (cpn > bucket.maxCpusPerNode) bucket.maxCpusPerNode = cpn;
    existing.cpusPerNode = mergeDetailValue(existing.cpusPerNode, cpusPerNodeRaw || (cpn ? String(cpn) : ""));
    existing.gpusPerNode = mergeDetailValue(existing.gpusPerNode, gres);
    existing.timeLimit = mergeDetailValue(existing.timeLimit, timeLimitRaw);
    if (existing.memoryPerNode === "N/A") {
      const formattedMem = formatNodeMemory(memRaw);
      if (formattedMem) existing.memoryPerNode = formattedMem;
    }
    if (!existing.gres && gres) existing.gres = gres;
    if (memMb > existing.memMb) existing.memMb = memMb;
    if (state !== "unavailable" && freeMemMb > existing.freeMemMaxMb) existing.freeMemMaxMb = freeMemMb;

    const parsedGres = parsePartitionGres(gres);
    if (parsedGres) {
      if (!existing.gpuKind) existing.gpuKind = parsedGres.kind;
      const nodeGpuTotal = parsedGres.maxPerNode * nodes;
      existing.gpuTotal += nodeGpuTotal;
      if (isExtendedFmt) {
        const used = Math.min(nodeGpuTotal, countGresByKind(gresUsedRaw, parsedGres.kind));
        existing.gpuAlloc += used;
        if (state !== "unavailable") existing.gpuFree += Math.max(0, nodeGpuTotal - used);
      } else if (state === "idle") {
        existing.gpuFree += nodeGpuTotal;
      } else if (state === "alloc") {
        existing.gpuAlloc += nodeGpuTotal;
      }
    }

    if (nodes === 1 && String(cpuSpec ?? "").includes("/")) {
      if (existing.idleCpusTotal === null) {
        existing.idleCpusTotal = 0;
        existing.idleCpusMaxPerNode = 0;
      }
      if (state === "idle" || state === "mix") {
        existing.idleCpusTotal += ci;
        if (ci > (existing.idleCpusMaxPerNode ?? 0)) existing.idleCpusMaxPerNode = ci;
      }
      if (state === "mix") bucket.mixedIdleCpus.push(ci);
    }
  }

  /** @type {SlurmPartition[]} */
  const list = [];
  for (const { part, maxCpusPerNode, mixedIdleCpus } of map.values()) {
    part.utilRatio = part.cpusTotal > 0 ? Math.min(1, part.cpusAlloc / part.cpusTotal) : 0;
    part.userUsedNodes = Math.min(userUsage?.get(part.partition) ?? 0, part.nodesAlloc);
    part.groupUsedNodes = Math.min(groupUsage?.get(part.partition) ?? 0, part.nodesAlloc);
    const q = queueStats?.get(part.partition);
    if (q) {
      part.runningJobs = q.runningJobs;
      part.pendingJobs = q.pendingJobs;
      part.pendingNodes = q.pendingNodes;
    }
    if (mixedIdleCpus.length > 0 && maxCpusPerNode > 4) {
      for (let cores = 4; cores < maxCpusPerNode; cores *= 2) {
        const count = mixedIdleCpus.filter((idle) => idle >= cores).length;
        part.mixedNodeCapacity.push({ cores, nodes: count });
      }
    }
    list.push(part);
  }
  return list.sort((a, b) => (b.nodesTotal - a.nodesTotal) || (b.nodesIdle - a.nodesIdle) || a.partition.localeCompare(b.partition));
}

/** @param {string} stdout @param {string | null} host @returns {SlurmHistoryJob[]} */
export function parseSacctOutput(stdout, host) {
  /** @type {SlurmHistoryJob[]} */
  const out = [];
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("JobID|")) continue;
    const cols = line.split("|");
    if (cols.length < 5) continue;
    const id = cols[0].trim();
    if (!id || id.includes(".")) continue;
    out.push({
      key: `${host ?? "local"}:${id}`,
      id,
      host,
      name: cleanField(cols[1]) || id,
      partition: cleanField(cols[2]),
      state: cleanField(cols[3]).split(/\s+/)[0],
      elapsed: cleanField(cols[4]),
      cpus: cleanField(cols[5]),
      tres: cleanField(cols[6]),
      exitCode: cleanField(cols[7]),
      workDir: cleanField(cols[8]),
    });
  }
  return out.reverse();
}

/** @param {string} stdout @returns {Record<string, string>} */
export function parseScontrolJob(stdout) {
  /** @type {Record<string, string>} */
  const out = {};
  const text = String(stdout ?? "").trim();
  if (!text) return out;
  const rx = /(?:^|\s)([A-Za-z0-9_/:.-]+)=/g;
  const hits = [];
  for (let m; (m = rx.exec(text));) {
    hits.push({ key: m[1], valueStart: m.index + m[0].length, matchStart: m.index });
  }
  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].matchStart : text.length;
    out[hits[i].key] = text.slice(hits[i].valueStart, end).trim();
  }
  return out;
}

/** @param {SlurmJob[]} jobs */
export function summarizeJobs(jobs) {
  let running = 0, pending = 0, other = 0, cpus = 0;
  for (const j of jobs) {
    if (j.stateCode === "R" || j.stateCode === "CG") {
      running += 1;
      cpus += j.cpus || 0;
    } else if (j.stateCode === "PD" || j.stateCode === "CF") {
      pending += 1;
    } else {
      other += 1;
    }
  }
  return { total: jobs.length, running, pending, other, cpus };
}

/** @param {SlurmJob[]} jobs @param {string} query @param {"all" | "running" | "pending"} stateFilter */
export function filterJobs(jobs, query, stateFilter = "all") {
  const q = String(query ?? "").trim().toLowerCase();
  return jobs.filter((j) => {
    if (stateFilter === "running" && j.stateCode !== "R" && j.stateCode !== "CG") return false;
    if (stateFilter === "pending" && j.stateCode !== "PD" && j.stateCode !== "CF") return false;
    if (!q) return true;
    const hay = `${j.id} ${j.name} ${j.partition} ${j.user} ${j.stateCode} ${j.state} ${j.nodeList} ${j.reason} ${j.workDir} ${j.host ?? "local"}`.toLowerCase();
    return q.split(/\s+/).every((word) => hay.includes(word));
  });
}

/** @param {string} stateCode @param {Record<string, any>} t */
export function stateColor(stateCode, t) {
  const s = String(stateCode ?? "").toUpperCase();
  if (s === "R" || s === "RUNNING" || s === "COMPLETED" || s === "CD") return t.ansi2 ?? t.accent;
  if (s === "PD" || s === "PENDING" || s === "CF" || s === "CONFIGURING" || s === "CG" || s === "COMPLETING") return t.ansi3 ?? t.accent;
  if (s === "F" || s === "FAILED" || s === "TO" || s === "TIMEOUT" || s === "OOM" || s === "NF" || s === "CA" || s === "CANCELLED") return t.ansi1 ?? t.blocked;
  return t.muted;
}

/** @param {number} memMb */
export function formatMemMb(memMb) {
  if (!memMb) return "—";
  if (memMb >= 1024) return `${Math.round(memMb / 1024)}G`;
  return `${memMb}M`;
}

/** @param {number} totalSec @returns {string} */
export function formatSlurmDuration(totalSec) {
  const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
  const days = Math.floor(sec / 86400);
  const rem = sec % 86400;
  const h = Math.floor(rem / 3600);
  const m = Math.floor((rem % 3600) / 60);
  const s = rem % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return days > 0 ? `${days}-${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** @param {number} bytes @returns {string} */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** @param {string} raw @returns {number} */
export function parseSlurmDuration(raw) {
  const s = String(raw ?? "").trim();
  if (!s || s === "N/A" || s === "INVALID") return 0;
  if (s.toUpperCase() === "UNLIMITED") return Number.MAX_SAFE_INTEGER;
  let days = 0;
  let rest = s;
  const dash = s.indexOf("-");
  if (dash >= 0) {
    days = Number(s.slice(0, dash)) || 0;
    rest = s.slice(dash + 1);
  }
  const parts = rest.split(":").map((n) => Number(n) || 0);
  if (parts.length === 3) return days * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return days * 86400 + parts[0] * 60 + parts[1];
  return days * 86400 + (parts[0] || 0);
}

/** @param {string} raw @returns {number} */
export function parseSlurmTime(raw) {
  const s = String(raw ?? "").trim();
  if (!s || s === "N/A" || s === "Unknown") return 0;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : 0;
}

function parseJobIdTuple(job) {
  const base = Number(job.arrayJobId ?? job.id.replace(/\D.*$/, "")) || 0;
  const taskMatch = /^(\d+)/.exec(String(job.arrayTaskId ?? ""));
  const task = taskMatch ? Number(taskMatch[1]) : -1;
  return [base, task];
}

function gpuCountFromTres(tres) {
  const s = cleanField(tres);
  if (!s) return 0;
  for (const seg of s.split(",")) {
    const [k, rawVal] = seg.split("=");
    if (k && k.startsWith("gres/")) return Number(rawVal) || 0;
  }
  return 0;
}

const NON_ACCEL_GRES = new Set(["tmp", "disk", "mps", "shard", "license", "bandwidth"]);

/** @param {string} gres @returns {{ kind: string, maxPerNode: number, label: string } | null} */
export function parsePartitionGres(gres) {
  const s = cleanField(gres);
  if (!s) return null;
  for (const rawEntry of s.split(",")) {
    const entry = rawEntry.replace(/\(.*?\)/g, "").trim();
    if (!entry) continue;
    const parts = entry.split(":").filter(Boolean);
    if (!parts.length) continue;
    const kind = parts[0].toLowerCase();
    if (NON_ACCEL_GRES.has(kind)) continue;
    const last = parts[parts.length - 1];
    const maxPerNode = /^\d+$/.test(last) ? Number(last) : 1;
    return { kind, maxPerNode, label: kind.toUpperCase() };
  }
  return null;
}

/** @param {SlurmJob | null | undefined} job @param {Record<string, string> | null | undefined} [detail] @returns {{ kind: string, count: number } | null} */
export function parseJobGres(job, detail = null) {
  const kv = detail ?? {};
  const perNodeRaw = cleanField(kv.TresPerNode) || cleanField(kv.Gres);
  if (perNodeRaw) {
    for (const rawEntry of perNodeRaw.split(",")) {
      const entry = rawEntry.replace(/\(.*?\)/g, "").trim();
      if (!entry) continue;
      const cleaned = entry.startsWith("gres:") || entry.startsWith("gres/") ? entry.slice(5) : entry;
      const parts = cleaned.split(":").filter(Boolean);
      if (!parts.length) continue;
      const kind = parts[0].toLowerCase();
      if (NON_ACCEL_GRES.has(kind)) continue;
      const last = parts[parts.length - 1];
      const count = /^\d+$/.test(last) ? Number(last) : 1;
      if (count > 0) return { kind, count };
    }
  }
  const tres = cleanField(kv.ReqTRES) || cleanField(job?.tres);
  if (tres) {
    const nodes = Math.max(1, Number(job?.nodes) || 1);
    for (const seg of tres.split(",")) {
      const [k, rawVal] = seg.split("=");
      if (!k || !rawVal || !k.startsWith("gres/")) continue;
      const kind = k.slice("gres/".length).split(":")[0].toLowerCase();
      if (NON_ACCEL_GRES.has(kind)) continue;
      const total = Number(rawVal) || 0;
      if (total > 0) return { kind, count: Math.max(1, Math.floor(total / nodes)) };
    }
  }
  return null;
}

const STATE_RANK = { R: 0, CG: 1, CF: 2, PD: 3, CD: 4, F: 5, TO: 6, OOM: 7, CA: 8 };

function compareNum(a, b) {
  return a === b ? 0 : a < b ? -1 : 1;
}

function compareJobIds(a, b) {
  const [ab, at] = parseJobIdTuple(a);
  const [bb, bt] = parseJobIdTuple(b);
  return compareNum(ab, bb) || compareNum(at, bt) || a.id.localeCompare(b.id);
}

/** @param {SlurmJob[]} jobs @param {string} [key] @param {"asc" | "desc"} [dir] @returns {SlurmJob[]} */
export function sortJobs(jobs, key = "submitTime", dir = "desc") {
  const sign = dir === "asc" ? 1 : -1;
  return [...jobs].sort((a, b) => {
    let cmp = 0;
    if (key === "submitTime") cmp = compareNum(parseSlurmTime(a.submitTime), parseSlurmTime(b.submitTime));
    else if (key === "status") cmp = compareNum(STATE_RANK[a.stateCode] ?? 99, STATE_RANK[b.stateCode] ?? 99) || a.stateCode.localeCompare(b.stateCode);
    else if (key === "cluster") cmp = String(a.host ?? "").localeCompare(String(b.host ?? ""));
    else if (key === "id") cmp = compareJobIds(a, b);
    else if (key === "name") cmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    else if (key === "partition") cmp = a.partition.localeCompare(b.partition, undefined, { sensitivity: "base" });
    else if (key === "resources") cmp = compareNum(gpuCountFromTres(a.tres), gpuCountFromTres(b.tres)) || compareNum(a.cpus, b.cpus) || compareNum(a.nodes, b.nodes);
    else if (key === "time") cmp = compareNum(parseSlurmDuration(a.timeUsed), parseSlurmDuration(b.timeUsed));
    else if (key === "node") cmp = (a.nodeList || a.reason).localeCompare(b.nodeList || b.reason, undefined, { sensitivity: "base" });
    if (cmp !== 0) return cmp * sign;
    const subCmp = compareNum(parseSlurmTime(b.submitTime), parseSlurmTime(a.submitTime));
    if (subCmp !== 0) return subCmp;
    return compareJobIds(b, a);
  });
}

/** @param {SlurmPartition[]} parts @param {string} [key] @param {"asc" | "desc"} [dir] @returns {SlurmPartition[]} */
export function sortPartitions(parts, key = "nodes", dir = "desc") {
  const sign = dir === "asc" ? 1 : -1;
  return [...parts].sort((a, b) => {
    let cmp = 0;
    if (key === "cluster") cmp = String(a.host ?? "").localeCompare(String(b.host ?? ""));
    else if (key === "partition") cmp = a.partition.localeCompare(b.partition, undefined, { sensitivity: "base" });
    else if (key === "avail") cmp = a.avail.localeCompare(b.avail);
    else if (key === "limit") cmp = compareNum(parseSlurmDuration(a.timeLimit), parseSlurmDuration(b.timeLimit));
    else if (key === "nodes") cmp = compareNum(a.nodesTotal, b.nodesTotal) || compareNum(a.nodesIdle, b.nodesIdle);
    else if (key === "free") cmp = compareNum(a.nodesIdle, b.nodesIdle) || compareNum(a.nodesMixed, b.nodesMixed) || compareNum(a.nodesTotal, b.nodesTotal);
    else if (key === "cpus") cmp = compareNum(a.utilRatio, b.utilRatio) || compareNum(a.cpusTotal, b.cpusTotal);
    else if (key === "mem") cmp = compareNum(a.memMb, b.memMb);
    else if (key === "gres") cmp = compareNum(Number(Boolean(a.gres)), Number(Boolean(b.gres))) || a.gres.localeCompare(b.gres);
    if (cmp !== 0) return cmp * sign;
    return compareNum(b.nodesTotal, a.nodesTotal) || compareNum(b.nodesIdle, a.nodesIdle) || a.partition.localeCompare(b.partition);
  });
}

function shortModuleRoot(root, homeDir) {
  const r = String(root ?? "").replace(/\/+$/, "");
  if (!r) return "";
  const h = String(homeDir ?? "").replace(/\/+$/, "");
  if (h && (r === h || r.startsWith(`${h}/`))) return `~${r.slice(h.length)}`;
  const segs = r.split("/").filter(Boolean);
  if (segs.length <= 2) return segs.join("/");
  const last = segs[segs.length - 1];
  const prev = segs[segs.length - 2];
  if (prev === "modulefiles" || prev === "modules") return last;
  return `${prev}/${last}`;
}

/** @param {string} stdout @param {string | null} host @param {string} [homeDir] @returns {SlurmModule[]} */
export function parseModuleAvailOutput(stdout, host, homeDir = "") {
  const cleanHome = String(homeDir ?? "").replace(/\/+$/, "");
  /** @type {SlurmModule[]} */
  const out = [];
  const seen = new Set();
  let currentRoot = "";
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^-+$/.test(line)) continue;
    if (/^(Where|Key):/i.test(line) || /^(D|L|S|E|T):/i.test(line)) continue;
    if (/^No\s+Modulefiles/i.test(line) || /^No\s+modules/i.test(line) || /^Use\s+"module/i.test(line)) continue;
    if (line.endsWith(":") && (line.startsWith("/") || line.startsWith("~"))) {
      currentRoot = line.slice(0, -1).replace(/\/+$/, "");
      continue;
    }
    if (line.endsWith("/")) continue;
    const tagMatch = /^([^\s(]+(?:\([^)]*\)[^\s(]*)*?)(\([^)]*\))?$/.exec(line);
    let fullName = line;
    let isDefault = false;
    const suffixMatch = /\((default(?::[^)]*)?|[A-Z,:\s]+|@)\)\s*$/.exec(line);
    if (suffixMatch) {
      const tag = suffixMatch[1];
      fullName = line.slice(0, suffixMatch.index).trim();
      isDefault = /(?:^|[,:\s])(?:default|D)(?:$|[,:\s])/.test(tag);
    } else if (tagMatch) {
      fullName = line;
    }
    if (!fullName || fullName.endsWith("/")) continue;
    const dedupeKey = `${currentRoot}:${fullName}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const slash = fullName.lastIndexOf("/");
    const name = slash > 0 ? fullName.slice(0, slash) : fullName;
    const version = slash > 0 ? fullName.slice(slash + 1) : "";
    const isPersonal = Boolean(
      (cleanHome && currentRoot && (currentRoot === cleanHome || currentRoot.startsWith(`${cleanHome}/`)))
      || /\/\.?privatemodules(?:\/|$)/i.test(currentRoot)
      || /\/home\/[^/]+\/modulefiles(?:\/|$)/i.test(currentRoot),
    );
    out.push({
      key: `${host ?? "local"}:${currentRoot}:${fullName}`,
      host,
      fullName,
      name,
      version,
      root: currentRoot,
      rootLabel: shortModuleRoot(currentRoot, cleanHome),
      isDefault,
      isPersonal,
    });
  }
  return out;
}

/** @param {string} stdout @returns {SlurmModuleDetail} */
export function parseModuleShowOutput(stdout) {
  const lines = String(stdout ?? "").split(/\r?\n/);
  let filePath = "";
  /** @type {string[]} */
  const whatis = [];
  /** @type {string[]} */
  const conflicts = [];
  /** @type {string[]} */
  const prereqs = [];
  const cleanQuoted = (s) => s.trim().replace(/^[{'"(]+|[}'")]+$/g, "").trim();
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^-+$/.test(line)) continue;
    if (!filePath && line.startsWith("/") && line.endsWith(":")) {
      filePath = line.slice(0, -1);
      continue;
    }
    const wiTcl = /^module-whatis\s+(.+)$/.exec(line);
    if (wiTcl) {
      const text = cleanQuoted(wiTcl[1]);
      if (text && !whatis.includes(text)) whatis.push(text);
      continue;
    }
    const wiLmod = /^whatis\((.+)\)$/.exec(line);
    if (wiLmod) {
      const text = cleanQuoted(wiLmod[1]);
      if (text && !whatis.includes(text)) whatis.push(text);
      continue;
    }
    const cf = /^conflict(?:\s+|\()(.+?)\)?$/.exec(line);
    if (cf) {
      for (const tok of cf[1].split(/[\s,]+/).map(cleanQuoted).filter(Boolean)) {
        if (!conflicts.includes(tok)) conflicts.push(tok);
      }
      continue;
    }
    const pr = /^(?:prereq|depends_on|load|module\s+load)(?:\s+|\()(.+?)\)?$/.exec(line);
    if (pr) {
      for (const tok of pr[1].split(/[\s,]+/).map(cleanQuoted).filter(Boolean)) {
        if (!prereqs.includes(tok)) prereqs.push(tok);
      }
    }
  }
  const raw = String(stdout ?? "").trim();
  return { filePath, whatis, conflicts, prereqs, raw: raw.length > 32768 ? `${raw.slice(0, 32768)}\n…` : raw };
}

/** @param {SlurmModule[]} modules @param {string} query @param {"all" | "default" | "personal"} [filter] @returns {SlurmModule[]} */
export function filterModules(modules, query, filter = "all") {
  const q = String(query ?? "").trim().toLowerCase();
  return modules.filter((m) => {
    if (filter === "default" && !m.isDefault) return false;
    if (filter === "personal" && !m.isPersonal) return false;
    if (!q) return true;
    return `${m.host ?? "local"} ${m.fullName} ${m.root} ${m.rootLabel}`.toLowerCase().includes(q);
  });
}

/** @param {SlurmModule[]} modules @param {string} [key] @param {"asc" | "desc"} [dir] @returns {SlurmModule[]} */
export function sortModules(modules, key = "module", dir = "asc") {
  const sign = dir === "asc" ? 1 : -1;
  return [...modules].sort((a, b) => {
    let cmp = 0;
    if (key === "cluster") cmp = String(a.host ?? "").localeCompare(String(b.host ?? ""));
    else if (key === "source") cmp = a.rootLabel.localeCompare(b.rootLabel, undefined, { sensitivity: "base" });
    else cmp = a.fullName.localeCompare(b.fullName, undefined, { sensitivity: "base" });
    if (cmp !== 0) return cmp * sign;
    return a.fullName.localeCompare(b.fullName, undefined, { sensitivity: "base" }) || String(a.host ?? "").localeCompare(String(b.host ?? ""));
  });
}
