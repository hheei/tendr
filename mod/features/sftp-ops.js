// @ts-check
// Pure helpers and SSH/SCP transport operations for the SFTP panel.
import { exec, home, machines, readTextFile, writeTextFile } from "herdr";

const PER_FOLDER = 500;
const LIST_SCRIPT = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';

// Reuse a single multiplexed SSH connection per host (5 min idle timeout) across ssh & scp.
export const SSH_MUX_ARGS = [
  "-o", "BatchMode=yes",
  "-o", "ConnectTimeout=6",
  "-o", "ControlMaster=auto",
  "-o", "ControlPersist=300",
  "-o", "ControlPath=/tmp/tendr-ssh-%C",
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

/** Run a POSIX sh -c snippet locally, on a Herdr machine, or over multiplexed SSH. */
function runHostShell(host, script, tag, args = []) {
  if (!host || isHerdrMachine(host)) {
    return exec("sh", ["-c", script, tag, ...args], { on: host ?? null });
  }
  const quoted = args.map(shQuote).join(" ");
  const remoteCmd = `sh -c ${shQuote(script)} ${tag}${quoted ? ` ${quoted}` : ""}`;
  return exec("ssh", [...SSH_MUX_ARGS, host, remoteCmd]);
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

/** List entries in a directory on local (host=null), Herdr machine, or SSH host. */
export async function listDirectory(host, dirPath) {
  const r = await runHostShell(host, LIST_SCRIPT, "sftp", [dirPath]);
  checkResult(r, "Cannot list directory");
  const fields = r.stdout.split("\0");
  /** @type {{ name: string, dir: boolean }[]} */
  const out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  }
  return out
    .slice(0, PER_FOLDER)
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

/** Read a text file on local, Herdr machine, or SSH host (bounded to 400 KB). */
export async function readRemoteText(host, filePath) {
  if (!host || isHerdrMachine(host)) {
    return readTextFile(filePath, { on: host ?? null });
  }
  const r = await exec("ssh", [...SSH_MUX_ARGS, host, `head -c 400001 ${shQuote(filePath)}`]);
  return r.code === 0 ? r.stdout : null;
}

/** Write UTF-8 text to a local or remote file (local uses atomic optimistic writeTextFile). */
export async function writeRemoteText(host, filePath, text, expected = null) {
  if (!host) {
    await writeTextFile(filePath, text, expected);
    return;
  }
  const tmpPath = `/tmp/tendr-edit-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`;
  await writeTextFile(tmpPath, text, null);
  try {
    checkResult(
      await exec("scp", [...SSH_MUX_ARGS, tmpPath, `${host}:${filePath}`]),
      "Failed to save remote file",
    );
  } finally {
    await exec("rm", ["-f", tmpPath]).catch(() => {});
  }
}

/** Open a local or remote file in Zed or VS Code. */
export async function openExternalEditor(editor, host, filePath) {
  if (editor === "zed") {
    const targetArg = host
      ? `ssh://${host}${filePath.startsWith("/") ? filePath : `/${filePath}`}`
      : filePath;
    checkResult(await exec("zed", [targetArg]), "zed exited with error");
    return;
  }
  const args = host ? ["--remote", `ssh-remote+${host}`, filePath] : [filePath];
  checkResult(await exec("code", args), "code exited with error");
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

/** Build the command + args to copy a file or directory between any two hosts using cp / scp. */
export function buildTransferCommand(srcHost, srcPath, dstHost, dstDir) {
  const cleanDst = String(dstDir || "/").replace(/\/+$/, "") || "/";
  if (!srcHost && !dstHost) {
    return { cmd: "cp", args: ["-R", srcPath, `${cleanDst}/`] };
  }
  // OpenSSH 9+ scp uses SFTP by default and does not pass remote paths through a shell,
  // so wrapping paths in single quotes makes the quotes literal characters.
  const formatRemote = (h, p) => `${h}:${p}`;
  const scpFlags = ["-r", "-p", ...SSH_MUX_ARGS];
  if (!srcHost && dstHost) {
    return { cmd: "scp", args: [...scpFlags, srcPath, formatRemote(dstHost, `${cleanDst}/`)] };
  }
  if (srcHost && !dstHost) {
    return { cmd: "scp", args: [...scpFlags, formatRemote(srcHost, srcPath), `${cleanDst}/`] };
  }
  if (srcHost === dstHost) {
    return {
      cmd: "ssh",
      args: [
        ...SSH_MUX_ARGS, srcHost,
        `cp -R ${shQuote(srcPath)} ${shQuote(`${cleanDst}/`)}`,
      ],
    };
  }
  // Cross-host transfer via local relay (scp -3 supports files & folders natively).
  return {
    cmd: "scp",
    args: ["-3", ...scpFlags, formatRemote(srcHost, srcPath), formatRemote(dstHost, `${cleanDst}/`)],
  };
}

/** Execute a file/directory transfer between srcHost and dstHost. */
export async function transferItem(srcHost, srcPath, dstHost, dstDir) {
  const { cmd, args } = buildTransferCommand(srcHost, srcPath, dstHost, dstDir);
  checkResult(await exec(cmd, args), `${cmd} exited with error`);
}
