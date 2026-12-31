// @ts-check
import { runHostShell } from "../lib/hosts.js";
import { discoverHosts } from "../sftp/ops.js";
import {
  MODULES_INIT_PROLOGUE, SINFO_FALLBACK_FORMAT, SINFO_FORMAT, SLURM_PATH_PROLOGUE, SQUEUE_FORMAT,
  parseModuleAvailOutput, parseModuleShowOutput, parsePartitionQueue, parsePartitionUsage,
  parseSacctOutput, parseScontrolJob, parseSinfoOutput, parseSqueueOutput,
} from "./model.js";

const MARK_VER = "===TENDR_SLURM_VER===";
const MARK_USER = "===TENDR_SLURM_USER===";
const MARK_SQUEUE = "===TENDR_SLURM_SQUEUE===";
const MARK_SINFO = "===TENDR_SLURM_SINFO===";
const MARK_USER_USAGE = "===TENDR_SLURM_USER_USAGE===";
const MARK_GRP_USAGE = "===TENDR_SLURM_GRP_USAGE===";
const MARK_PART_QUEUE = "===TENDR_SLURM_PART_QUEUE===";
const MARK_SACCT = "===TENDR_SLURM_SACCT===";

const PROBE_SCRIPT = [
  SLURM_PATH_PROLOGUE,
  'command -v squeue >/dev/null 2>&1 || exit 127',
  'squeue --version 2>/dev/null | head -n 1',
  'whoami 2>/dev/null || id -un 2>/dev/null || true',
].join("\n");

const SNAPSHOT_SCRIPT = [
  SLURM_PATH_PROLOGUE,
  'command -v squeue >/dev/null 2>&1 || exit 127',
  'mine=$1; want_sinfo=$2; want_hist=$3; fmt=$4; sinfo_fmt=$5; sinfo_fb=$6',
  `printf '%s\\n' '${MARK_VER}'`,
  'squeue --version 2>/dev/null | head -n 1',
  `printf '%s\\n' '${MARK_USER}'`,
  'u=$(whoami 2>/dev/null || id -un 2>/dev/null || echo "$USER")',
  'printf "%s\\n" "$u"',
  `printf '%s\\n' '${MARK_SQUEUE}'`,
  'if [ "$mine" = "1" ] && [ -n "$u" ]; then',
  '  squeue -h -u "$u" --Format="$fmt" 2>/dev/null || true',
  'else',
  '  squeue -h --Format="$fmt" 2>/dev/null || true',
  'fi',
  'if [ "$want_sinfo" = "1" ]; then',
  `  printf '%s\\n' '${MARK_SINFO}'`,
  '  sinfo --Node --noheader --Format="$sinfo_fmt" 2>/dev/null || sinfo --Node --noheader --format="$sinfo_fb" 2>/dev/null || true',
  `  printf '%s\\n' '${MARK_USER_USAGE}'`,
  '  if [ -n "$u" ]; then',
  '    squeue --noheader --states=RUNNING -u "$u" --format="%P|%D" 2>/dev/null || true',
  '  fi',
  `  printf '%s\\n' '${MARK_GRP_USAGE}'`,
  '  grp=$(id -gn 2>/dev/null || true)',
  '  if [ -n "$grp" ]; then',
  '    squeue --noheader --states=RUNNING --accounts="$grp" --format="%P|%D" 2>/dev/null || true',
  '  fi',
  `  printf '%s\\n' '${MARK_PART_QUEUE}'`,
  '  squeue --noheader --format="%P|%t|%D" 2>/dev/null || true',
  'fi',
  'if [ "$want_hist" = "1" ]; then',
  `  printf '%s\\n' '${MARK_SACCT}'`,
  '  since=$(date -d "24 hours ago" +%Y-%m-%dT%H:%M:%S 2>/dev/null || date -v-24H +%Y-%m-%dT%H:%M:%S 2>/dev/null || date +%Y-%m-%d)',
  '  if [ "$mine" = "1" ] && [ -n "$u" ]; then',
  '    sacct -u "$u" -X -n -P -S "$since" -o JobID,JobName,Partition,State,Elapsed,AllocCPUS,AllocTRES,ExitCode,WorkDir 2>/dev/null | tail -n 120 || true',
  '  else',
  '    sacct -X -n -P -S "$since" -o JobID,JobName,Partition,State,Elapsed,AllocCPUS,AllocTRES,ExitCode,WorkDir 2>/dev/null | tail -n 120 || true',
  '  fi',
  'fi',
].join("\n");

const INCREMENTAL_TAIL_SCRIPT = [
  'path=$1; prev_size=$2; prev_mtime=$3; init_bytes=$4; delta_bytes=$5',
  '[ -n "$path" ] || exit 2',
  '[ -f "$path" ] || exit 3',
  '[ -r "$path" ] || exit 4',
  'meta=$(stat -Lc "%s %Y" -- "$path" 2>/dev/null || stat -Lf "%z %m" -- "$path" 2>/dev/null || true)',
  'size=${meta%% *}; mtime=${meta#* }',
  'case "$size" in ""|*[!0-9]*) size=$(wc -c < "$path" | tr -d " "); mtime=0 ;; esac',
  'if [ "$prev_size" -ge 0 ] 2>/dev/null && [ "$size" -eq "$prev_size" ] && [ "$mtime" = "$prev_mtime" ]; then',
  '  printf "UNCHANGED %s %s\\n" "$size" "$mtime"',
  '  exit 0',
  'fi',
  'if [ "$prev_size" -ge 0 ] 2>/dev/null && [ "$size" -gt "$prev_size" ]; then',
  '  diff=$((size - prev_size))',
  '  if [ "$diff" -le "$delta_bytes" ]; then',
  '    printf "APPEND %s %s\\n" "$size" "$mtime"',
  '    tail -c "+$((prev_size + 1))" -- "$path" 2>/dev/null | head -c "$delta_bytes"',
  '    exit 0',
  '  fi',
  'fi',
  'printf "FULL %s %s\\n" "$size" "$mtime"',
  'tail -c "$init_bytes" -- "$path" 2>/dev/null',
].join("\n");

const MARK_FILES = "===TENDR_SLURM_FILES===";
const MARK_PARTS = "===TENDR_SLURM_PARTS===";

const DETAIL_AND_FILES_SCRIPT = [
  SLURM_PATH_PROLOGUE,
  'job_id=$1; work_dir=$2; log_dir=$3; want_parts=$4; sinfo_fmt=$5',
  'scontrol show job "$job_id" -o 2>&1 || true',
  `printf '\\n%s\\n' '${MARK_FILES}'`,
  'list_dir() {',
  '  d=$1; lim=$2; pat=$3',
  '  [ -d "$d" ] || return 0',
  '  n=0',
  '  for f in $(ls -1t "$d" 2>/dev/null); do',
  '    p="$d/$f"',
  '    [ -f "$p" ] || continue',
  '    case "$f" in',
  '      *.out|*.err|*.log|*.slurm|slurm-*)',
  '        if [ -z "$pat" ] || printf "%s" "$f" | grep -Fq -- "$pat"; then',
  '          printf "%s\\n" "$p"',
  '          n=$((n + 1)); [ "$n" -ge "$lim" ] && break',
  '        fi ;;',
  '    esac',
  '  done',
  '}',
  'if [ -n "$work_dir" ] && [ -d "$work_dir" ]; then list_dir "$work_dir" 8 ""; fi',
  'if [ -n "$log_dir" ] && [ -d "$log_dir" ] && [ "$log_dir" != "$work_dir" ]; then list_dir "$log_dir" 4 "$job_id"; fi',
  'if [ "$want_parts" = "1" ]; then',
  `  printf '\\n%s\\n' '${MARK_PARTS}'`,
  '  sinfo --Node --noheader --Format="$sinfo_fmt" 2>/dev/null || true',
  'fi',
].join("\n");

const CANCEL_SCRIPT = [
  SLURM_PATH_PROLOGUE,
  'scancel "$1" 2>&1',
].join("\n");

const UPDATE_JOB_SCRIPT = [
  SLURM_PATH_PROLOGUE,
  'job_id=$1; gres_spec=$2; shift 2',
  'if [ -n "$gres_spec" ]; then',
  '  ver=$(scontrol --version 2>/dev/null | awk \'{print $2}\' | cut -d. -f1)',
  '  if [ "${ver:-0}" -ge 22 ] 2>/dev/null; then',
  '    if [ "$gres_spec" = "none" ]; then set -- "$@" "TresPerNode=none"; else set -- "$@" "TresPerNode=gres:$gres_spec"; fi',
  '  else',
  '    set -- "$@" "Gres=$gres_spec"',
  '  fi',
  'fi',
  'scontrol update JobId="$job_id" "$@" 2>&1',
].join("\n");

const HOLD_SCRIPT = [
  SLURM_PATH_PROLOGUE,
  'scontrol "$2" "$1" 2>&1',
].join("\n");

const MARK_MOD_HOME = "===TENDR_MOD_HOME===";
const MARK_MOD_VER = "===TENDR_MOD_VER===";
const MARK_MOD_AVAIL = "===TENDR_MOD_AVAIL===";

const MODULES_AVAIL_SCRIPT = [
  MODULES_INIT_PROLOGUE,
  'type module >/dev/null 2>&1 || exit 127',
  `printf '%s\\n%s\\n' '${MARK_MOD_HOME}' "$HOME"`,
  `printf '%s\\n' '${MARK_MOD_VER}'`,
  'module --version 2>&1 | head -n 2',
  `printf '%s\\n' '${MARK_MOD_AVAIL}'`,
  'module -t avail 2>&1',
].join("\n");

const MODULE_SHOW_SCRIPT = [
  MODULES_INIT_PROLOGUE,
  'type module >/dev/null 2>&1 || exit 127',
  'module show "$1" 2>&1',
].join("\n");

function splitSections(stdout) {
  const markers = [MARK_VER, MARK_USER, MARK_SQUEUE, MARK_SINFO, MARK_USER_USAGE, MARK_GRP_USAGE, MARK_PART_QUEUE, MARK_SACCT];
  /** @type {Record<string, string>} */
  const out = {};
  let current = null;
  /** @type {string[]} */
  let buf = [];
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    if (markers.includes(line)) {
      if (current) out[current] = buf.join("\n");
      current = line;
      buf = [];
    } else if (current) {
      buf.push(line);
    }
  }
  if (current) out[current] = buf.join("\n");
  return out;
}

export async function discoverCandidateHosts() {
  return discoverHosts();
}

/** @param {string | null} host */
export async function probeSlurmHost(host) {
  try {
    const r = await runHostShell(host, PROBE_SCRIPT, "slurm-probe", [], { timeout: 10_000 });
    if (r.code === 0) {
      const [versionLine = "", userLine = ""] = String(r.stdout ?? "").split(/\r?\n/);
      return { host, available: true, missing: false, version: versionLine.trim(), user: userLine.trim(), error: null };
    }
    if (r.code === 127) {
      return { host, available: false, missing: true, version: "", user: "", error: null };
    }
    return { host, available: false, missing: false, version: "", user: "", error: (r.stderr || r.stdout || "Unreachable").trim() };
  } catch (err) {
    return { host, available: false, missing: false, version: "", user: "", error: String(/** @type {any} */ (err)?.message ?? err) };
  }
}

/** @param {string | null} host @param {{ mine?: boolean, includePartitions?: boolean, includeHistory?: boolean }} [opts] */
export async function fetchClusterSnapshot(host, { mine = true, includePartitions = true, includeHistory = false } = {}) {
  const r = await runHostShell(
    host,
    SNAPSHOT_SCRIPT,
    "slurm-snap",
    [mine ? "1" : "0", includePartitions ? "1" : "0", includeHistory ? "1" : "0", SQUEUE_FORMAT, SINFO_FORMAT, SINFO_FALLBACK_FORMAT],
    { timeout: 20_000 },
  );
  if (r.code === 127) {
    return { host, missing: true, version: "", user: "", jobs: [], partitions: null, history: null, error: null };
  }
  if (r.code !== 0) {
    throw new Error((r.stderr || r.stdout || `Failed to query Slurm on ${host ?? "Local"}`).trim());
  }
  const sec = splitSections(r.stdout);
  const version = (sec[MARK_VER] ?? "").trim();
  const user = (sec[MARK_USER] ?? "").trim();
  return {
    host,
    missing: false,
    version,
    user,
    jobs: parseSqueueOutput(sec[MARK_SQUEUE] ?? "", host),
    partitions: includePartitions
      ? parseSinfoOutput(sec[MARK_SINFO] ?? "", host, {
        userUsage: parsePartitionUsage(sec[MARK_USER_USAGE] ?? ""),
        groupUsage: parsePartitionUsage(sec[MARK_GRP_USAGE] ?? ""),
        queueStats: parsePartitionQueue(sec[MARK_PART_QUEUE] ?? ""),
      })
      : null,
    history: includeHistory ? parseSacctOutput(sec[MARK_SACCT] ?? "", host) : null,
    error: null,
  };
}

/**
 * @param {string | null} host @param {string} filePath
 * @param {{ prevSize?: number, prevMtime?: string, initBytes?: number, deltaBytes?: number }} [opts]
 */
export async function fetchJobLogIncremental(host, filePath, { prevSize = -1, prevMtime = "", initBytes = 16384, deltaBytes = 32768 } = {}) {
  if (!filePath) return { mode: "missing", text: "", path: "", size: 0, mtime: "", missing: true, error: null };
  const r = await runHostShell(
    host,
    INCREMENTAL_TAIL_SCRIPT,
    "slurm-tail",
    [filePath, String(prevSize), String(prevMtime), String(initBytes), String(deltaBytes)],
    { timeout: 12_000 },
  );
  if (r.code === 3) return { mode: "missing", text: "", path: filePath, size: 0, mtime: "", missing: true, error: null };
  if (r.code === 4) return { mode: "error", text: "", path: filePath, size: 0, mtime: "", missing: false, error: "Log file is not readable" };
  if (r.code !== 0) return { mode: "error", text: "", path: filePath, size: 0, mtime: "", missing: false, error: (r.stderr || "Could not read log").trim() };
  const raw = r.stdout ?? "";
  const nl = raw.indexOf("\n");
  const header = nl >= 0 ? raw.slice(0, nl).trim() : raw.trim();
  const body = nl >= 0 ? raw.slice(nl + 1) : "";
  const [kind = "FULL", sizeStr = "0", mtime = ""] = header.split(/\s+/);
  const size = Number(sizeStr) || 0;
  return {
    mode: kind === "UNCHANGED" ? "unchanged" : kind === "APPEND" ? "append" : "full",
    text: body,
    path: filePath,
    size,
    mtime,
    missing: false,
    error: null,
  };
}

/** @param {string | null} host @param {string} jobId @param {{ workDir?: string, logDir?: string, includePartitions?: boolean }} [opts] */
export async function fetchJobDetailAndFiles(host, jobId, { workDir = "", logDir = "", includePartitions = false } = {}) {
  const r = await runHostShell(
    host,
    DETAIL_AND_FILES_SCRIPT,
    "slurm-detail",
    [jobId, workDir, logDir, includePartitions ? "1" : "0", SINFO_FORMAT],
    { timeout: 12_000 },
  );
  const raw = r.stdout ?? "";
  const filesIdx = raw.indexOf(MARK_FILES);
  const partsIdx = raw.indexOf(MARK_PARTS);
  const detailRaw = (filesIdx >= 0 ? raw.slice(0, filesIdx) : raw).trim();
  const filesSlice = filesIdx >= 0
    ? raw.slice(filesIdx + MARK_FILES.length, partsIdx >= 0 ? partsIdx : undefined).trim()
    : "";
  const partsRaw = partsIdx >= 0 ? raw.slice(partsIdx + MARK_PARTS.length).trim() : "";
  const detail = parseScontrolJob(detailRaw);
  const files = filesSlice ? filesSlice.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  const partitions = partsIdx >= 0 ? parseSinfoOutput(partsRaw, host) : null;
  return { detail, files, partitions };
}

/** @param {string | null} host @param {string} jobId */
export async function cancelJob(host, jobId) {
  const r = await runHostShell(host, CANCEL_SCRIPT, "slurm-cancel", [jobId], { timeout: 15_000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "scancel failed").trim());
}

/** @param {string | null} host @param {string} jobId @param {{ timeLimit?: string, partition?: string, nodes?: number, cpus?: number, gres?: string }} patch */
export async function updateJob(host, jobId, { timeLimit, partition, nodes, cpus, gres } = {}) {
  const specs = [];
  if (partition) specs.push(`Partition=${partition}`);
  if (timeLimit) specs.push(`TimeLimit=${timeLimit}`);
  if (Number.isInteger(nodes) && nodes > 0) specs.push(`NumNodes=${nodes}`);
  if (Number.isInteger(cpus) && cpus > 0) specs.push(`NumCPUs=${cpus}`);
  const gresSpec = String(gres ?? "").trim();
  if (!specs.length && !gresSpec) return;
  const r = await runHostShell(host, UPDATE_JOB_SCRIPT, "slurm-update", [jobId, gresSpec, ...specs], { timeout: 15_000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "scontrol update failed").trim());
}

/** @param {string | null} host @param {string} jobId @param {"hold" | "release"} action */
export async function holdOrReleaseJob(host, jobId, action) {
  const r = await runHostShell(host, HOLD_SCRIPT, "slurm-hold", [jobId, action], { timeout: 15_000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `scontrol ${action} failed`).trim());
}

/** @param {string | null} host */
export async function fetchClusterModules(host) {
  const r = await runHostShell(host, MODULES_AVAIL_SCRIPT, "slurm-modules", [], { timeout: 20_000 });
  if (r.code === 127) {
    return { host, missing: true, version: "", modules: [] };
  }
  const raw = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const homeIdx = raw.indexOf(MARK_MOD_HOME);
  const verIdx = raw.indexOf(MARK_MOD_VER);
  const availIdx = raw.indexOf(MARK_MOD_AVAIL);
  if (availIdx < 0) {
    throw new Error((r.stderr || r.stdout || `Failed to list modules on ${host ?? "Local"}`).trim());
  }
  const homeDir = homeIdx >= 0 && verIdx > homeIdx ? raw.slice(homeIdx + MARK_MOD_HOME.length, verIdx).trim() : "";
  const version = verIdx >= 0 && availIdx > verIdx ? raw.slice(verIdx + MARK_MOD_VER.length, availIdx).trim().split(/\r?\n/)[0] || "" : "";
  const availRaw = raw.slice(availIdx + MARK_MOD_AVAIL.length);
  return {
    host,
    missing: false,
    version,
    modules: parseModuleAvailOutput(availRaw, host, homeDir),
  };
}

/** @param {string | null} host @param {string} moduleName */
export async function fetchModuleShow(host, moduleName) {
  const r = await runHostShell(host, MODULE_SHOW_SCRIPT, "slurm-mod-show", [moduleName], { timeout: 12_000 });
  if (r.code === 127) throw new Error("Environment Modules not available on this host.");
  const combined = `${r.stdout ?? ""}${r.stderr ? `\n${r.stderr}` : ""}`.trim();
  if (r.code !== 0 && !combined) throw new Error(`module show ${moduleName} failed`);
  return parseModuleShowOutput(combined);
}
