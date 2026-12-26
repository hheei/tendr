// @ts-check
// Talking to a host: running a shell script there, reading and writing its text files, POSIX paths.
// A host is null (this computer), a Herdr machine's name, or an alias from ~/.ssh/config.
import { exec, machines, readTextFile, writeTextFile } from "herdr";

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

function isHerdrMachine(host) {
  return Boolean(host) && machines().some((m) => m.name === host && m.layout !== "unavailable");
}

// Some SSH servers do not pass on exit codes (Tailscale's on macOS always says 0), so the far side also
// writes its code as the last line of stderr.
const REPORT = 's=$1; t=$2; shift 2; sh -c "$s" "$t" "$@"; echo "@exit $?" >&2';

const remoteCommand = (script, tag, args) => `sh -c ${[REPORT, tag, script, tag, ...args].map(shQuote).join(" ")}`;

function remoteResult(host, r) {
  const m = /(?:^|\n)@exit (\d+)\s*$/.exec(r.stderr || "");
  if (m) return { ...r, code: r.code || Number(m[1]), stderr: r.stderr.slice(0, m.index) };
  return r.code !== 0 ? r : { ...r, code: 255, stderr: `${r.stderr || ""}\nThe connection to ${host} was closed` };
}

/** Run a POSIX sh -c snippet locally, on a Herdr machine, or over multiplexed SSH. */
export async function runHostShell(host, script, tag, args = [], { timeout = undefined } = {}) {
  if (!host || isHerdrMachine(host)) {
    return exec("sh", ["-c", script, tag, ...args], { on: host ?? null, timeout });
  }
  return remoteResult(host, await exec("ssh", [...SSH_MUX_ARGS, "--", host, remoteCommand(script, tag, args)], { timeout }));
}

/** Throws what the command said when it failed. */
export function checkResult(r, fallback) {
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || fallback).trim());
}

/** Read a text file on local, Herdr machine, or SSH host (bounded to 400 KB). */
export async function readRemoteText(host, filePath) {
  if (!host || isHerdrMachine(host)) {
    return readTextFile(filePath, { on: host ?? null });
  }
  const r = await runHostShell(host, 'head -c 400001 "$1"', "sftp-read", [filePath]);
  return r.code === 0 ? r.stdout : null;
}

/** The first `bytes` of a text file of any size; null when it cannot be read. */
export async function readTextHead(host, filePath, bytes) {
  const r = await runHostShell(host, 'head -c "$2" <"$1"', "read-head", [filePath, String(bytes)], { timeout: 60_000 });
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
    const r = await exec("sh", ["-c",
      'd=$1; cmd=$2; shift 2; n() { wc -c <"$1" | tr -d " "; }; cat "$d/old" "$d/new" | ssh "$@" "$cmd $(n "$d/old") $(n "$d/new")"',
      "sftp-save", tmp, remoteCommand(SAVE, "sftp-save", [filePath]), ...SSH_MUX_ARGS, "--", host]);
    checkResult(remoteResult(host, r), "Failed to save remote file");
  } finally {
    await exec("rm", ["-rf", tmp]).catch(() => {});
  }
}

/** Like runHostShell, but what the script prints, whatever the bytes, goes to the file `dest` on this computer. */
export async function runToFile(host, dest, script, tag, args = [], { timeout = undefined } = {}) {
  const command = host
    ? ["ssh", ...SSH_MUX_ARGS, "--", host, remoteCommand(script, tag, args)]
    : ["sh", "-c", script, tag, ...args];
  const r = await exec("sh", ["-c", 'd=$1; shift; exec "$@" >"$d"', "to-file", dest, ...command], { timeout });
  return host ? remoteResult(host, r) : r;
}

// SEND <file> <most bytes>
const SEND = `[ -f "$1" ] || exit 3
[ -r "$1" ] || exit 5
[ "$(($(wc -c <"$1")))" -le "$2" ] || exit 4`;

/** Puts a file at `dest` on this computer: a link when it is here already, else a copy. Its code is 3 when
 *  the file is missing, 4 when it has over `limit` bytes, 5 when it may not be read. */
export function bringFile(host, filePath, dest, limit) {
  const args = [filePath, String(limit)];
  return host
    ? runToFile(host, dest, `${SEND}\ncat <"$1"`, "bring", args, { timeout: 120_000 })
    : exec("sh", ["-c", `${SEND}\nln -s "$1" "$3"`, "bring", ...args, dest]);
}

export function hostLabel(host) {
  return host ?? "local";
}
