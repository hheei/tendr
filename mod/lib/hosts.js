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

export function hostLabel(host) {
  return host ?? "local";
}
