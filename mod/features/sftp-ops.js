// @ts-check
// Pure helpers and SSH/SCP transport operations for the SFTP panel.
import { exec, home, machines, readTextFile, writeTextFile } from "herdr";

const PER_FOLDER = 500;
const LIST_SCRIPT = [
  'dir=$1; shift',
  'test -d "$dir" || exit 1',
  'n=0',
  'for p in "$dir"/* "$dir"/.[!.]* "$dir"/..?*; do',
  '  [ -e "$p" ] || [ -L "$p" ] || continue',
  '  name=${p##*/}',
  '  [ "$name" = .git ] && continue',
  '  if [ -L "$p" ]; then',
  '    if [ ! -e "$p" ]; then kind=or',
  '    elif [ -d "$p" ]; then kind=ld',
  '    elif [ -f "$p" ]; then kind=lf; set -- "$@" "$p"',
  '    else kind=lo; fi',
  '  elif [ -d "$p" ]; then kind=d',
  '  elif [ -f "$p" ]; then',
  '    set -- "$@" "$p"',
  '    if [ -x "$p" ]; then kind=x; else kind=f; fi',
  '  else kind=o; fi',
  '  printf "%s\\0%s\\0" "$kind" "$name"',
  '  n=$((n+1)); [ "$n" -ge 500 ] && break',
  'done',
  'printf "S\\0"',
  'if [ "$#" -gt 0 ]; then',
  '  if stat -Lc %s /dev/null >/dev/null 2>&1; then stat -Lc %s -- "$@" 2>/dev/null || true',
  '  elif stat -Lf %z /dev/null >/dev/null 2>&1; then stat -Lf %z -- "$@" 2>/dev/null || true',
  '  fi',
  'fi',
].join("\n");

// Reuse a single multiplexed SSH connection per host (5 min idle timeout) across ssh & scp.
export const SSH_MUX_ARGS = [
  "-o", "BatchMode=yes",
  "-o", "ConnectTimeout=6",
  "-o", "ControlMaster=auto",
  "-o", "ControlPersist=300",
  "-o", "ControlPath=/tmp/tendr-ssh-%C",
  "-o", "ServerAliveInterval=15",
  "-o", "ServerAliveCountMax=3",
];

/** POSIX single-quote escaping for remote shell arguments. */
export function shQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

/** Normalize a POSIX path (handles ~, trailing slashes, and ..). */
export function normalizePath(input, fallbackHome = "/") {
  const raw = String(input ?? "").trim();
  if (!raw || raw === "~") return fallbackHome;
  const expanded = raw.startsWith("~/")
    ? `${fallbackHome.replace(/\/+$/, "")}/${raw.slice(2)}`
    : raw;
  const parts = [];
  for (const seg of expanded.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return "/" + parts.join("/");
}

export function parentPath(dir) {
  const clean = normalizePath(dir);
  if (clean === "/") return "/";
  const idx = clean.lastIndexOf("/");
  return idx <= 0 ? "/" : clean.slice(0, idx);
}

export function joinPath(base, name) {
  const b = String(base || "/").replace(/\/+$/, "");
  return b ? `${b}/${name}` : `/${name}`;
}

export function baseName(filePath) {
  const clean = String(filePath || "").replace(/\/+$/, "");
  const idx = clean.lastIndexOf("/");
  return idx < 0 ? clean : clean.slice(idx + 1);
}

/** Split a POSIX path into clickable breadcrumb segments: [{ label, path }]. */
export function pathBreadcrumbs(dirPath) {
  const clean = normalizePath(dirPath);
  const crumbs = [{ label: "/", path: "/" }];
  if (clean === "/") return crumbs;
  let acc = "";
  for (const part of clean.slice(1).split("/")) {
    acc += `/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

/** Parse concrete Host aliases and Include paths from an SSH config file. */
export function parseSshConfigHosts(text) {
  const found = [];
  const seen = new Set();
  for (const line of String(text || "").split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "").trim();
    const match = /^Host\s+(.+)$/i.exec(clean);
    if (!match) continue;
    for (const token of match[1].trim().split(/\s+/)) {
      if (!token || /[*?!]/.test(token) || seen.has(token)) continue;
      seen.add(token);
      found.push(token);
    }
  }
  return found;
}

function parseSshConfigIncludes(text, userHome) {
  const paths = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "").trim();
    const match = /^Include\s+(.+)$/i.exec(clean);
    if (!match) continue;
    for (const raw of match[1].trim().split(/\s+/)) {
      if (!raw || /[*?]/.test(raw)) continue;
      const resolved = raw.startsWith("~/") ? `${userHome}/${raw.slice(2)}`
        : raw.startsWith("/") ? raw
        : `${userHome}/.ssh/${raw}`;
      paths.push(resolved);
    }
  }
  return paths;
}

export const LOCAL_HOST_KEY = "__local__";

export function hostKey(host) {
  return host ?? LOCAL_HOST_KEY;
}

/** Order and optionally filter discovered hosts using saved order & hidden sets. */
export function orderHosts(discovered, order = [], hidden = [], showHidden = false) {
  const hiddenSet = new Set(Array.isArray(hidden) ? hidden : []);
  const byKey = new Map();
  for (const h of discovered) byKey.set(hostKey(h), h);
  /** @type {(string | null)[]} */
  const ordered = [];
  const seen = new Set();
  for (const k of Array.isArray(order) ? order : []) {
    if (byKey.has(k) && !seen.has(k)) {
      seen.add(k);
      ordered.push(byKey.get(k));
    }
  }
  for (const h of discovered) {
    const k = hostKey(h);
    if (!seen.has(k)) {
      seen.add(k);
      ordered.push(h);
    }
  }
  if (showHidden) return ordered;
  return ordered.filter((h) => h === null || !hiddenSet.has(hostKey(h)));
}

/** Move `fromKey` to `toKey`'s position in a host key list. */
export function reorderHostKeys(keys, fromKey, toKey) {
  const list = [...keys];
  const fromIdx = list.indexOf(fromKey);
  const toIdx = list.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return list;
  const [moved] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, moved);
  return list;
}

/** Collect all known hosts: local (null) + Herdr machines + ~/.ssh/config (+ Includes). */
export async function discoverHosts() {
  const seen = new Set();
  /** @type {(string | null)[]} */
  const list = [null];
  for (const m of machines()) {
    if (m?.name && !seen.has(m.name)) {
      seen.add(m.name);
      list.push(m.name);
    }
  }
  const addFrom = (text) => {
    for (const h of parseSshConfigHosts(text)) {
      if (!seen.has(h)) {
        seen.add(h);
        list.push(h);
      }
    }
  };
  try {
    const userHome = home();
    const cfg = await readTextFile(`${userHome}/.ssh/config`);
    if (cfg) {
      addFrom(cfg);
      for (const inc of parseSshConfigIncludes(cfg, userHome)) {
        const incText = await readTextFile(inc).catch(() => null);
        if (incText) addFrom(incText);
      }
    }
  } catch {}
  return list;
}

const PATH_VAR_RE = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g;

function isHerdrMachine(host) {
  return Boolean(host) && machines().some((m) => m.name === host && m.layout !== "unavailable");
}

// Some SSH servers do not pass on exit codes (Tailscale's on macOS always says 0), so the far side also
// writes its code as the last line of stderr.
const REPORT = 's=$1; t=$2; shift 2; sh -c "$s" "$t" "$@"; echo "@exit $?" >&2';

/** Run a POSIX sh -c snippet locally, on a Herdr machine, or over multiplexed SSH. */
export async function runHostShell(host, script, tag, args = [], { timeout = undefined } = {}) {
  if (!host || isHerdrMachine(host)) {
    return exec("sh", ["-c", script, tag, ...args], { on: host ?? null, timeout });
  }
  const remoteCmd = `sh -c ${[REPORT, tag, script, tag, ...args].map(shQuote).join(" ")}`;
  const r = await exec("ssh", [...SSH_MUX_ARGS, "--", host, remoteCmd], { timeout });
  const m = /(?:^|\n)@exit (\d+)\s*$/.exec(r.stderr || "");
  if (m) return { ...r, code: r.code || Number(m[1]), stderr: r.stderr.slice(0, m.index) };
  return r.code !== 0 ? r : { ...r, code: 255, stderr: `${r.stderr || ""}\nThe connection to ${host} was closed` };
}

function checkResult(r, fallback) {
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || fallback).trim());
}

function validateEntryName(name, errorMessage) {
  const clean = String(name ?? "").trim();
  if (!clean || clean === "." || clean === ".." || clean.includes("/")) {
    throw new Error(errorMessage);
  }
  return clean;
}

/** Extract referenced environment variable names ($VAR or ${VAR}) from a path string. */
export function extractPathVars(input) {
  const names = new Set();
  for (const m of String(input ?? "").matchAll(PATH_VAR_RE)) {
    names.add(m[1] || m[2]);
  }
  return [...names];
}

/** Expand ~ and $VAR / ${VAR} using a pre-resolved env map. */
export function expandPathWithEnv(input, env, fallbackHome = "/") {
  const raw = String(input ?? "").trim();
  const homeDir = env.HOME || fallbackHome;
  const replaced = raw.replace(PATH_VAR_RE, (full, a, b) => {
    const key = a || b;
    return Object.prototype.hasOwnProperty.call(env, key) && env[key] !== "" ? env[key] : full;
  });
  return normalizePath(replaced, homeDir);
}

/** Query specific env variable values on a host (local, Herdr machine, or SSH host). */
async function readHostEnv(host, varNames) {
  if (!varNames.length) return {};
  const script = 'for k in "$@"; do eval "v=\\${$k-}"; printf "%s\\0%s\\0" "$k" "$v"; done';
  const r = await runHostShell(host, script, "sftp-env", varNames).catch(() => null);
  /** @type {Record<string, string>} */
  const env = {};
  if (r?.code === 0 && r.stdout) {
    const fields = r.stdout.split("\0");
    for (let i = 0; i + 1 < fields.length; i += 2) {
      env[fields[i]] = fields[i + 1];
    }
  }
  return env;
}

/** Resolve the home directory of a host (local or remote). */
export async function resolveHostHome(host) {
  if (!host) return home();
  const env = await readHostEnv(host, ["HOME"]);
  if (!env.HOME) throw new Error(`Cannot connect to ${host}`);
  return env.HOME;
}

/** Resolve a user-entered path (supporting ~ and $VAR / ${VAR}) on the target host. */
export async function resolveHostPath(host, rawPath, currentRoot = "/") {
  const raw = String(rawPath ?? "").trim();
  const vars = extractPathVars(raw);
  const needsHome = raw === "~" || raw.startsWith("~/") || vars.includes("HOME");
  if (!needsHome && !vars.length) {
    return normalizePath(raw, currentRoot);
  }
  const toQuery = needsHome && !vars.includes("HOME") ? ["HOME", ...vars] : vars;
  const env = await readHostEnv(host, toQuery);
  if (!host && !env.HOME) env.HOME = home();
  return expandPathWithEnv(raw, env, env.HOME || currentRoot || "/");
}

/** Parse NUL-delimited LIST_SCRIPT output into sorted directory entries with ls metadata and sizes. */
export function parseListOutput(stdout) {
  const fields = String(stdout || "").split("\0");
  /** @type {{ name: string, kind: string, dir: boolean, link: boolean, broken: boolean, exec: boolean, size: number | null }[]} */
  const out = [];
  /** @type {number[]} */
  const fileIndices = [];
  let sizeBlock = "";
  let i = 0;
  while (i < fields.length) {
    const kind = fields[i];
    if (kind === "S") {
      sizeBlock = fields[i + 1] || "";
      break;
    }
    if (i + 1 >= fields.length) break;
    const name = fields[i + 1];
    if (name) {
      const dir = kind === "d" || kind === "ld";
      const link = kind === "ld" || kind === "lf" || kind === "lo" || kind === "or";
      const broken = kind === "or";
      const exec = kind === "x";
      if (kind === "f" || kind === "x" || kind === "lf") fileIndices.push(out.length);
      out.push({ name, kind, dir, link, broken, exec, size: null });
    }
    i += 2;
  }
  if (sizeBlock && fileIndices.length) {
    const rawSizes = sizeBlock.trim().split(/\r?\n/).filter(Boolean);
    if (rawSizes.length === fileIndices.length) {
      const parsed = rawSizes.map((s) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN));
      if (parsed.every((n) => Number.isFinite(n))) {
        for (let k = 0; k < fileIndices.length; k++) {
          out[fileIndices[k]].size = parsed[k];
        }
      }
    }
  }
  return out
    .slice(0, PER_FOLDER)
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

/** List entries in a directory on local (host=null), Herdr machine, or SSH host. */
export async function listDirectory(host, dirPath) {
  const r = await runHostShell(host, LIST_SCRIPT, "sftp", [dirPath]);
  checkResult(r, "Cannot list directory");
  return parseListOutput(r.stdout);
}

/** Read a text file on local, Herdr machine, or SSH host (bounded to 400 KB). */
export async function readRemoteText(host, filePath) {
  if (!host || isHerdrMachine(host)) {
    return readTextFile(filePath, { on: host ?? null });
  }
  const r = await runHostShell(host, 'head -c 400001 "$1"', "sftp-read", [filePath]);
  return r.code === 0 ? r.stdout : null;
}

// SAVE <file> <size of the text it had> <size of the new text>, both on stdin. Writes only over the text it
// had, into the same file, so that its mode, owner and links stay.
const SAVE = `t=$(mktemp) || exit 1; trap 'rm -f "$t"' EXIT
cat >"$t"
[ "$(wc -c <"$t")" -eq $(($2 + $3)) ] || { echo "The connection was cut; nothing was saved" >&2; exit 1; }
head -c "$2" "$t" | cmp -s - "$1" || { echo "The file changed on the host while you edited it. Open it again before saving." >&2; exit 1; }
tail -c "+$(($2 + 1))" "$t" >"$1" || { head -c "$2" "$t" >"$1"; echo "The host could not write the file" >&2; exit 1; }`;

/** Write UTF-8 text to a local or remote file, only if it still holds `expected`. */
export async function writeRemoteText(host, filePath, text, expected) {
  if (!host) {
    await writeTextFile(filePath, text, expected);
    return;
  }
  // exec has no stdin, so ssh reads both texts from a file here.
  const dir = await exec("mktemp", ["-d", "/tmp/tendr-edit.XXXXXX"]);
  checkResult(dir, "Cannot make a temporary folder");
  const tmp = dir.stdout.trim();
  try {
    await writeTextFile(`${tmp}/old`, expected, null);
    await writeTextFile(`${tmp}/new`, text, null);
    const remote = `sh -c ${[REPORT, "sftp-save", SAVE, "sftp-save", filePath].map(shQuote).join(" ")}`;
    const r = await exec("sh", ["-c",
      'd=$1; cmd=$2; shift 2; n() { wc -c <"$1" | tr -d " "; }; cat "$d/old" "$d/new" | ssh "$@" "$cmd $(n "$d/old") $(n "$d/new")"',
      "sftp-save", tmp, remote, ...SSH_MUX_ARGS, "--", host]);
    const m = /(?:^|\n)@exit (\d+)\s*$/.exec(r.stderr || "");
    checkResult({ code: r.code || (m ? Number(m[1]) : 255), stdout: "", stderr: m ? r.stderr.slice(0, m.index) : r.stderr }, "Failed to save remote file");
  } finally {
    await exec("rm", ["-rf", tmp]).catch(() => {});
  }
}

/** Rename a file or folder in place (refuses to overwrite an existing target). */
export async function renameItem(host, dirPath, oldName, newName) {
  const clean = validateEntryName(newName, "Invalid file name");
  const src = joinPath(dirPath, oldName);
  const dst = joinPath(dirPath, clean);
  const script = 'if [ -e "$2" ] || [ -L "$2" ]; then echo "Target already exists" >&2; exit 1; fi; mv -- "$1" "$2"';
  checkResult(await runHostShell(host, script, "sftp-mv", [src, dst]), "Rename failed");
}

/** Move a file or folder into ~/.Trash on the given host (creates ~/.Trash if missing). */
export async function archiveItem(host, dirPath, name) {
  const clean = validateEntryName(name, "Invalid target name");
  const target = joinPath(dirPath, clean);
  if (target === "/") throw new Error("Refusing to archive /");
  const script = 't="$HOME/.Trash"; mkdir -p "$t"; if [ "$1" = "/" ] || [ "$1" = "$HOME" ] || [ "$1" = "$t" ]; then echo "Refusing to archive protected path" >&2; exit 1; fi; base=$(basename -- "$1"); dst="$t/$base"; if [ -e "$dst" ] || [ -L "$dst" ]; then dst="$t/$base.$(date +%s)"; fi; mv -- "$1" "$dst"';
  checkResult(await runHostShell(host, script, "sftp-archive", [target]), "Archive failed");
}
