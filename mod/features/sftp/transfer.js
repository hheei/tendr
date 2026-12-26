// @ts-check
// Copies files and folders between any two hosts with one tar stream (ported from myrex).
// Files are written under their final names. What a cut copy left behind is found by comparing both
// sides, so running the same copy again continues it. File contents are never staged on this computer.
//
// Herdr's exec has no stdin, gives output only at the end and stops after 10 minutes, and a view's
// calls hang for ever once it closes. So the whole copy is one detached sh script here; the panel only
// reads its small log. A panel opened later picks it up again (followCopy).
import { exec, writeTextFile } from "herdr";
import { SSH_MUX_ARGS, joinPath, runHostShell, shQuote } from "../../lib/hosts.js";

// Files from this size on go as plain bytes, one by one, so that a cut one can continue where it
// stopped. The rest goes in one tar stream, and at most one file of it has to be sent again.
const LARGE = 32 * 1024 * 1024;
const LONG = 600_000; // the longest exec Herdr allows

// When bsdtar's input is cut it still gives the unfinished file its full size (padded with zeros) and
// its final time, so it looks complete. (Its folder may keep a default mode.) The receiver then sets this time on the last files written,
// which means "not to be trusted": 1980-01-02 03:17:11 UTC.
const SUSPECT = 315631031, SUSPECT_TOUCH = "198001020317.11";

// MANIFEST <dir> <names...>: everything below the names that exist, as kind|mode|size|mtime|path \1
// link target \0, and "end" last: Herdr cuts output at 8 MiB without saying so.
const MANIFEST = `cd -- "$1" || exit 1
shift
command -v tar >/dev/null || { echo "tar is not installed" >&2; exit 1; }
s=$(printf "\\001")
for n do shift; if [ -e "$n" ] || [ -L "$n" ]; then set -- "$@" "$n"; fi; done
if [ $# -gt 0 ]; then
  if find . -maxdepth 0 -printf "" 2>/dev/null; then
    find "$@" -printf "%y|%m|%s|%T@|%p$s%l\\0" || exit 1
  else
    find "$@" -exec stat -f "%HT|%Lp|%z|%m|%N$s%Y" {} + | tr "\\n" "\\0"
  fi
fi
printf "end\\0"`;
const KINDS = { f: "file", d: "dir", l: "link", "Regular File": "file", Directory: "dir", "Symbolic Link": "link" };

const CHECKSUMS = `cd -- "$1" || exit 1
shift
while [ $# -gt 0 ]; do head -c "$1" "$2" | cksum || exit 1; shift 2; done`;

const TX = `cd -- "$1" || exit 1
if [ "$2" = plain ]; then
  COPYFILE_DISABLE=1; export COPYFILE_DISABLE
  if tar --version 2>/dev/null | grep -q bsdtar; then x=--no-xattrs; fi
fi
exec tar --no-recursion $x -cf - --null -T -`;
// $2 and on: the names being copied. Nothing outside them is ever touched.
// With bsdtar it runs in a process group of its own and ignores hangups: when a connection is lost, some
// SSH servers kill the command's group a moment later, before the time is set.
const RX = `cd -- "$1" || exit 1
shift
tar --version 2>/dev/null | grep -q bsdtar || exec tar --no-same-owner -xpvf - 2>&1
trap "" HUP
set -m
{ tar --no-same-owner -xpvf - 2>&1; rc=$?
  [ $rc = 0 ] || find "$@" -type f -exec stat -f "%c %N" {} + 2>/dev/null | sort -rn |
    while read -r t f; do [ "\${m:=$t}" -le $((t + 1)) ] || break; TZ=UTC0 touch -t ${SUSPECT_TOUCH} "$f"; done
  exit $rc
} <&0 &
exec 2>/dev/null # or bash reports how the job ended, which hides the real error
wait $!`;
const TX_REST = 'cd -- "$1" && exec tail -c "+$2" -- "$3"';
const RX_NEW = 'cd -- "$1" && rm -f -- "$2" && cat >"$2" && chmod "$3" "$2" && TZ=UTC0 touch -t "$4" "$2"';
const RX_REST = 'cd -- "$1" && cat >>"$2" && chmod "$3" "$2" && TZ=UTC0 touch -t "$4" "$2"';
const DIR_TIMES = 'cd -- "$1" && TZ=UTC0 xargs -0 -n 2 touch -t';
const WHO = 'uname -a; id -u; ls -di -- "$1"'; // which machine, user and folder a path really is

const inner = (script, args) => `sh -c ${shQuote(script)} sh ${args.map((a) => shQuote(a)).join(" ")}`;
// The copy has connections of its own. A shared one behind a jump host dies as soon as the exec that
// opened it returns, because Herdr then ends the jump host's process too. The first value of an ssh
// option counts, so this turns sharing off.
const onHost = (host, script, args) => host
  ? `ssh -o ControlPath=none ${SSH_MUX_ARGS.map(shQuote).join(" ")} -- ${shQuote(host)} ${shQuote(inner(script, args))}`
  : inner(script, args);
// From one remote host to another, which has its own SSH settings and none of ours.
const fromRemote = (t, script, args) =>
  `ssh -T -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -p ${t.port} -l ${shQuote(t.user)} -- ${shQuote(t.hostname)} ${shQuote(inner(script, args))}`;

const sideName = (side) => side.host ?? "this computer";

async function runOn(side, script, args, timeout = LONG) {
  const r = await runHostShell(side.host, script, "sftp-copy", args, { timeout });
  if (r.code !== 0) {
    const said = String(r.stderr || "").trim().split("\n").at(-1);
    throw new Error(`${sideName(side)}: ${said || `exit status ${r.code}`}`);
  }
  return r.stdout;
}

/** Everything below `names` on one side: a list in find's order, and the same by path. */
async function manifest(side, names) {
  const records = (await runOn(side, MANIFEST, [side.dir, ...names])).split("\0");
  if (records.pop() !== "" || records.pop() !== "end") throw new Error("Too many files at once; copy the folders inside one by one");
  const list = [], index = new Map();
  let skipped = 0;
  for (const rec of records) {
    const m = /^([^|]*)\|(\d+)\|(\d+)\|(-?\d+)[.\d]*\|([^\x01]*)\x01([\s\S]*)$/.exec(rec);
    if (!m || m[5].includes("\n")) throw new Error("A file name has a line break, which is not supported");
    if (m[5].includes("\ufffd")) throw new Error(`A file name is not valid UTF-8: ${m[5].slice(2)}`);
    const kind = KINDS[m[1]];
    if (!kind) { skipped++; continue; } // sockets, pipes and devices
    const e = { kind, mode: m[2], size: Number(m[3]), mtime: Number(m[4]), path: m[5], target: m[6] };
    list.push(e);
    index.set(e.path, e);
  }
  return { list, index, skipped };
}

// Splits items into groups whose arguments fit in one command line.
function groups(items, text) {
  const out = [[]];
  let size = 0;
  for (const it of items) {
    const n = text(it).length + 20;
    if (size + n > 30000) { out.push([]); size = 0; }
    out.at(-1).push(it);
    size += n;
  }
  return out.filter((g) => g.length);
}

// Checksums of the first `size` bytes of each file, in order.
async function checksums(side, items) {
  const sums = [];
  for (const group of groups(items, (it) => it.entry.path)) {
    const out = await runOn(side, CHECKSUMS, [side.dir, ...group.flatMap((it) => [String(it.size), it.entry.path])]);
    sums.push(...out.trim().split("\n"));
  }
  if (sums.length !== items.length) throw new Error("Could not compare the files that are already there");
  return sums;
}

/** What is left to do: files to send, files to continue, and files that differ and need a yes. */
export async function planCopy(src, dst, names) {
  const [from, to] = await Promise.all([manifest(src, names), manifest(dst, names)]);
  if (!from.list.length) throw new Error("Nothing to copy: the source is gone");
  const p = { all: from.list, skipped: from.skipped, send: [], large: [], rest: [], differ: [], total: 0, have: 0 };
  const maybe = [];
  for (const e of from.list) {
    const d = to.index.get(e.path);
    if (e.kind === "file") p.total += e.size;
    if (!d) addNew(p, e);
    else if (d.kind !== e.kind) throw new Error(`${e.path.slice(2)} is a ${d.kind} at the destination and a ${e.kind} here`);
    else if (e.kind === "link") { if (d.target !== e.target) p.differ.push(e); }
    else if (e.kind === "file") {
      if (d.size === e.size && d.mtime === e.mtime) p.have += e.size;
      else if (d.size === 0) addNew(p, e);
      else if (d.size <= e.size) maybe.push({ size: d.size, entry: e, there: d });
      else p.differ.push(e);
    }
  }
  if (maybe.length) {
    const [a, b] = await Promise.all([checksums(src, maybe), checksums(dst, maybe)]);
    maybe.forEach((it, i) => {
      if (a[i] === b[i]) { p.rest.push(it); p.have += it.size; }
      else if (it.there.mtime === SUSPECT) addNew(p, it.entry);
      else p.differ.push(it.entry);
    });
  }
  return p;
}

function addNew(p, e) {
  (e.kind === "file" && e.size >= LARGE ? p.large : p.send).push(e);
}

// How the source can log in to the destination itself, or null. It must be the same machine, user and
// folder this computer sees, not another one with the same address.
async function directTarget(src, dst) {
  try {
    const seen = await runOn(dst, WHO, [dst.dir], 20_000);
    const r = await exec("ssh", ["-G", "--", dst.host], { timeout: 10_000 });
    const t = {};
    for (const line of r.stdout.split("\n")) {
      const m = /^(user|hostname|port) (.+)$/.exec(line.trim());
      if (m) t[m[1]] ??= m[2];
    }
    if (!t.user || !/^\d+$/.test(t.port ?? "") || !t.hostname || t.hostname.startsWith("-")) return null;
    return (await runOn(src, fromRemote(t, WHO, [dst.dir]), [], 20_000)) === seen ? t : null;
  } catch { return null; }
}

const utcStamp = (seconds) => {
  const [d, t] = new Date(seconds * 1000).toISOString().split("T");
  return `${d.replace(/-/g, "")}${t.slice(0, 2)}${t.slice(3, 5)}.${t.slice(6, 8)}`;
};

// sender | receiver. sh has no portable pipefail, so both exit codes are looked at. "@ok" in the log is
// the result: some SSH servers do not pass on exit codes.
const pipeline = (tx, rx) => `exec 4>&1; c=$({ { ${tx}; echo "t$?" >&3; } | { ${rx} >&4; echo "r$?" >&3; }; } 3>&1)
[ "$(echo $c)" = "t0 r0" ] || [ "$(echo $c)" = "r0 t0" ] || exit 1
printf "\\n@ok\\n"`;

/** The script of a copy, and what it reads: { script, list, times }. */
export function copyScript(src, dst, names, p, target) {
  const same = src.host === dst.host;
  const atSource = Boolean(src.host) && (same || Boolean(target));
  const step = (tx, txArgs, rx, rxArgs, input) => {
    const send = atSource ? inner(tx, txArgs) : onHost(src.host, tx, txArgs);
    const receive = target ? fromRemote(target, rx, rxArgs) : same ? inner(rx, rxArgs) : onHost(dst.host, rx, rxArgs);
    const both = pipeline(send, receive);
    // The far side says which process group to end when the copy is cancelled.
    const cmd = atSource ? onHost(src.host, `echo "@pg $(ps -o pgid= -p $$)"; ${both}`, []) : `( ${both}\n)`;
    return `${cmd} <${input}\ntail -n 3 "$d/log" | grep -q "^@ok$" || exit 1\n`;
  };
  let script = 'd=$1; LC_ALL=C.UTF-8; export LC_ALL\n';
  if (p.send.length) script += step(TX, [src.dir, same ? "full" : "plain"], RX, [dst.dir, ...names], '"$d/list"');
  const single = [...p.rest, ...p.large.map((entry) => ({ size: 0, entry, fresh: true }))];
  single.forEach((it, i) => {
    const e = it.entry;
    script += `echo "@file ${i}"\n` + step(TX_REST, [src.dir, String(it.size + 1), e.path],
      it.fresh ? RX_NEW : RX_REST, [dst.dir, e.path, e.mode, utcStamp(e.mtime)], "/dev/null");
  });
  // Adding a file changed its folder's time. Put it back.
  const touched = new Set(p.large.map((e) => e.path.slice(0, e.path.lastIndexOf("/"))));
  const times = p.all.filter((e) => e.kind === "dir" && touched.has(e.path)).flatMap((e) => [utcStamp(e.mtime), e.path]);
  if (times.length) script += `${onHost(dst.host, DIR_TIMES, [dst.dir])} <"$d/times"\n`;
  const nul = (list) => list.map((s) => `${s}\0`).join("");
  return { script: `${script}exit 0\n`, list: nul(p.send.map((e) => e.path)), times: nul(times), single };
}

const local = async (script, args = [], timeout = 30_000) => {
  const r = await exec("sh", ["-c", script, "sftp-job", ...args], { timeout });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Could not run sh");
  return r.stdout;
};

const ALIVE = 'alive() { p=$(cat "$1/pid" 2>/dev/null) && kill -0 "$p" 2>/dev/null && ! ps -o stat= -p "$p" 2>/dev/null | grep -q Z; }';
// Makes the job's folder, and removes those of jobs that ended a day ago with no panel to see it.
const MAKE = `${ALIVE}
for o in "\${TMPDIR:-/tmp}"/tendr-copy.*; do
  [ -d "$o" ] && [ -n "$(find "$o" -prune -mtime +0)" ] && ! alive "$o" && rm -rf "$o"
done
mktemp -d "\${TMPDIR:-/tmp}/tendr-copy.XXXXXX"`;
// Herdr ends an exec's process group when it returns, and what carries its HC_SCOPE. The job gets a
// group of its own: setsid where it exists (Linux), or sh job control (macOS).
const START = `d=$1; for f in run list times; do cat "$d/$f".* >"$d/$f" 2>/dev/null; rm -f "$d/$f".*; done
unset HC_SCOPE; if command -v setsid >/dev/null 2>&1; then bg() { exec setsid "$@"; }; else set -m; bg() { exec "$@"; }; fi
bg sh -c 'echo $$ >"$1/pid"; sh "$1/run" "$1" >>"$1/log" 2>>"$1/err" </dev/null; echo $? >"$1/code"' job "$d" >/dev/null 2>&1 </dev/null &
i=0; while [ ! -s "$d/pid" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done; [ -s "$d/pid" ]`;
// Prints: exit code or "run" or "dead" | files tar has started | the single file it is at
// No folder: another panel followed the same copy, saw it end and cleaned up. finish() has the answer.
const LOOK = `${ALIVE}
[ -d "$1" ] || { echo "0|0|"; exit; }
cd "$1" || exit 1
if [ -s code ]; then s=$(cat code); elif alive .; then s=run; elif [ -s code ]; then s=$(cat code); else s=dead; fi
echo "$s|$(grep -c '^x\\{0,1\\} \\{0,1\\}\\./' log)|$(sed -n 's/^@file //p' log | tail -n 1)"`;
const COMPLAINT = 'cd "$1" && { grep -v "^[[:space:]]*$" err; grep -v "^@" log | grep -v "^x\\{0,1\\} \\{0,1\\}\\./" | grep -v "^[[:space:]]*$"; } 2>/dev/null | grep -v -e "Exiting with failure" -e "Error exit delayed" | tail -n 1';
// Prints the group on the source host, which has to be ended there.
const STOP = 'cd "$1" 2>/dev/null && p=$(cat pid) && { kill -s TERM -- "-$p"; sed -n "s/^@pg *//p" log | tail -n 1; } 2>/dev/null; exit 0';

function utf8Length(text) {
  let n = 0;
  for (const ch of text) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; }
  return n;
}

// Herdr writes at most 1 MiB at once, so long files are written in parts; START joins them.
async function writeParts(path, text) {
  const size = utf8Length(text) === text.length ? 900_000 : 250_000;
  for (let at = 0, i = 0; at < text.length; i++) {
    let end = Math.min(text.length, at + size);
    if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--;
    await writeTextFile(`${path}.${String(i).padStart(4, "0")}`, text.slice(at, end), null);
    at = end;
  }
}

/** Why a copy makes no sense, or null. */
export function refuseCopy(src, dst, names) {
  if (names.join(" ").length > 30000) return "Too many items at once; copy their folder instead";
  if (src.host !== dst.host) return null;
  if (src.dir === dst.dir) return "The files are already in this folder";
  const inside = names.find((n) => `${dst.dir}/`.startsWith(`${joinPath(src.dir, n)}/`));
  return inside ? "A folder cannot be copied into itself" : null;
}

/**
 * Copies job.names from job.src to job.dst ({ host, dir }). Resolves to "done", "cancelled", or "asking"
 * when job.differ files are there with other contents: run it again with job.existing = "replace" or
 * "keep". Throws when it fails; running it again continues it.
 * Sets job.state, total, done, route and work ({ dir }, while the script runs), calling changed().
 */
export async function runCopy(job, { sleep, changed }) {
  const { src, dst } = job;
  const names = job.names.map((n) => `./${n}`);
  const set = (fields) => { Object.assign(job, fields); changed(); };
  const refused = refuseCopy(src, dst, job.names);
  if (refused) throw new Error(refused);
  set({ state: "checking", done: 0, total: 0, differ: 0, work: null });
  const p = await planCopy(src, dst, names);
  if (job.cancelled) return "cancelled";
  set({ total: p.total, done: p.have, skipped: p.skipped });
  if (p.differ.length && !job.existing) { set({ differ: p.differ.length, state: "asking" }); return "asking"; }
  job.kept = job.existing === "replace" ? [] : p.differ.map((e) => e.path);
  if (job.existing === "replace") for (const e of p.differ) addNew(p, e);
  if (p.send.length + p.large.length + p.rest.length > 0) {
    const target = src.host && dst.host && src.host !== dst.host ? await directTarget(src, dst) : null;
    job.route = target ? "direct" : src.host && dst.host && src.host !== dst.host ? "relay" : "";
    const made = copyScript(src, dst, names, p, target);
    const dir = (await local(MAKE)).trim();
    await writeParts(`${dir}/run`, made.script);
    await writeParts(`${dir}/list`, made.list);
    await writeParts(`${dir}/times`, made.times);
    if (job.cancelled) { await local('rm -rf "$1"', [dir]); return "cancelled"; }
    set({ state: "copying", work: { dir } });
    await local(START, [dir]);
    if (job.cancelled) await cancelCopy(job); // asked while it was starting
    await follow(job, { sleep, changed }, p, made.single);
  }
  return finish(job, changed);
}

/** Waits for a copy that an earlier panel started, and checks it. The same results as runCopy. */
export async function followCopy(job, tools) {
  Object.assign(job, { state: "copying" });
  tools.changed();
  await follow(job, tools, null, null);
  return finish(job, tools.changed);
}

async function follow(job, { sleep, changed }, p, single) {
  const dir = job.work.dir;
  // Bytes there before each file of the tar stream, and before each single file.
  const before = [job.done];
  for (const e of p?.send ?? []) before.push(before.at(-1) + (e.kind === "file" ? e.size : 0));
  const base = before.at(-1);
  const singles = [];
  let sum = base;
  for (const it of single ?? []) { singles.push(sum); sum += it.entry.size - it.size; }
  let misses = 0;
  for (;;) {
    await sleep(700);
    const seen = await local(LOOK, [dir]).catch(() => null);
    if (!seen) { if (++misses > 20) throw new Error("Lost track of the copy; copy again to continue"); continue; }
    misses = 0;
    const [state, started, at] = seen.trim().split("|");
    if (state !== "run") {
      const why = state === "0" ? "" : (await local(COMPLAINT, [dir]).catch(() => "")).trim();
      await local('rm -rf "$1"', [dir]).catch(() => {});
      job.work = null;
      if (state !== "0" && !job.cancelled) throw new Error(why || "The connection was lost");
      return;
    }
    if (!p || job.cancelled) continue;
    const it = at !== "" ? single?.[Number(at)] : null;
    const n = Number(started);
    const now = it ? it.entry : p.send[n - 1];
    let done = it ? singles[Number(at)] : before[Math.max(0, n - 1)];
    if (now?.kind === "file" && now.size > 1_000_000) {
      const r = await runHostShell(job.dst.host, 'wc -c <"$1"', "sftp-copy", [joinPath(job.dst.dir, now.path.slice(2))], { timeout: 10_000 }).catch(() => null);
      if (r?.code === 0) done += Math.max(0, Math.min(now.size, Number(r.stdout) || 0) - (it?.size ?? 0));
    }
    job.done = Math.max(job.done, done);
    changed();
  }
}

// An exit code is not enough: look again.
async function finish(job, changed) {
  if (job.cancelled) return "cancelled";
  job.state = "verifying";
  changed();
  const p = await planCopy(job.src, job.dst, job.names.map((n) => `./${n}`));
  const kept = new Set(job.kept ?? []);
  const left = p.send.length + p.large.length + p.differ.filter((e) => !kept.has(e.path)).length
    + p.rest.filter((it) => it.size < it.entry.size).length;
  if (left) throw new Error(`${left} item${left === 1 ? "" : "s"} differ after the copy; copy again to continue`);
  job.done = job.total;
  job.state = "done";
  return "done";
}

/** Stops a running copy. What has arrived stays, and copying again continues it. */
export async function cancelCopy(job) {
  job.cancelled = true;
  const work = job.work;
  if (!work) return;
  const group = (await local(STOP, [work.dir]).catch(() => "")).trim();
  if (/^\d+$/.test(group)) {
    await runHostShell(job.src.host, 'kill -s TERM -- "-$1"', "sftp-copy", [group], { timeout: 15_000 }).catch(() => {});
  }
}
