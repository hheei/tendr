// Real copies with the panel's own code, sh, tar and SSH:
//   node tests/sftp-transfer.test.mjs            this computer only
//   node tests/sftp-transfer.test.mjs HOST       also to, from and on HOST (needs sshd and key login)
// Uses only fresh temporary folders on both and removes them. With HOST this computer also poses as a
// second remote host, through an sshd that talks over a pipe and listens nowhere: "posedirect" can be
// reached from HOST (at the address in POSE_ADDRESS, or Tailscale's), "poserelay" cannot.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tendr-test.")));
const host = process.argv[2] ?? null;
const BIG = Number(process.env.BIG ?? 200e6);
const sh = (script, ...args) => execFileSync("sh", ["-c", script, "sh", ...args], { encoding: "utf8", maxBuffer: 1 << 28 });

// The modules, with Herdr's exec imitated: no stdin, its own session, group ended on return, a deadline.
fs.mkdirSync(`${T}/mod`);
const MODULES = { hosts: "lib/hosts.js", ops: "features/sftp/ops.js", transfer: "features/sftp/transfer.js" };
for (const [name, file] of Object.entries(MODULES)) {
  fs.writeFileSync(`${T}/mod/${name}.mjs`, fs.readFileSync(`${root}/mod/${file}`, "utf8")
    .replace('from "herdr"', 'from "./herdr.mjs"').replace('"../../lib/hosts.js"', '"./hosts.mjs"'));
}
fs.writeFileSync(`${T}/mod/herdr.mjs`, `export const exec = (...a) => globalThis.herdr.exec(...a);
export const readTextFile = (...a) => globalThis.herdr.readTextFile(...a);
export const writeTextFile = (...a) => globalThis.herdr.writeTextFile(...a);
export const home = () => ${JSON.stringify(os.homedir())}; export const machines = () => [];`);
let execs = 0, longest = 0;
globalThis.herdr = {
  exec: (cmd, args = [], { timeout = 30_000 } = {}) => new Promise((resolve, reject) => {
    execs++;
    for (const a of args) longest = Math.max(longest, Buffer.byteLength(a));
    const c = spawn(cmd, args, { detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PATH: `${T}/bin:${process.env.PATH}` } });
    const out = [], err = [];
    c.stdout.on("data", (d) => out.push(d)); c.stderr.on("data", (d) => err.push(d));
    const late = setTimeout(() => { try { process.kill(-c.pid, "SIGKILL"); } catch {} reject(new Error(`${cmd} took longer than ${timeout / 1000} s and was stopped`)); }, timeout);
    c.on("error", reject);
    c.on("exit", () => { try { process.kill(-c.pid, "SIGTERM"); } catch {} });
    c.on("close", (code) => { clearTimeout(late); resolve({ code: code ?? -1, stdout: Buffer.concat(out).subarray(0, 8 << 20).toString(), stderr: Buffer.concat(err).toString() }); });
  }),
  readTextFile: async (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } },
  writeTextFile: async (p, text, expected) => {
    assert.ok(Buffer.byteLength(text) <= 1 << 20, "Herdr writes at most 1 MiB");
    const now = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
    if (now !== expected) throw new Error("The file changed while saving. Reload before saving.");
    fs.writeFileSync(p, text);
  },
};
const ops = { ...await import(`${T}/mod/hosts.mjs`), ...await import(`${T}/mod/ops.mjs`) };
const { runCopy, followCopy, cancelCopy } = await import(`${T}/mod/transfer.mjs`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0, count = 0;
function check(what, got, want = true) {
  count++;
  try { assert.deepEqual(got, want); console.log(`ok   ${what}`); }
  catch (e) { failed++; console.log(`FAIL ${what}: ${e.message.slice(0, 1500)}`); }
}
const on = (h, script, ...args) => {
  if (!h) return sh(script, ...args);
  return execFileSync(`${T}/bin/ssh`, [h, `sh -c ${[script, "sh", ...args].map(ops.shQuote).join(" ")}`], { encoding: "utf8" });
};
// Kinds, modes, whole-second times, link targets and contents.
const digest = (h, dir) => on(h, `cd "$1" && find . ! -name '._*' | LC_ALL=C sort | while IFS= read -r f; do
  if stat -c %a / >/dev/null 2>&1; then m=$(stat -c '%a %Y' "$f"); else m=$(stat -f '%Lp %m' "$f"); fi
  if [ -L "$f" ]; then echo "$f -> $(readlink "$f")"; elif [ -d "$f" ]; then echo "$f $m"; else echo "$f $m $(cksum <"$f")"; fi; done`, dir);
async function copy(from, dir, names, to, todir, extra = {}, watch = () => {}) {
  const job = { src: { host: from, dir }, dst: { host: to, dir: todir }, names, ...extra };
  try { job.result = await runCopy(job, { sleep, changed: () => watch(job) }); } catch (e) { job.result = "failed"; job.error = e.message; }
  return job;
}
// Replacing a file changes its folder's time. A cut tar stream also leaves its folder with a default mode.
const timeless = (d) => d.replace(/^(\.|\.\/a b) (\d+) \d+$/gm, "$1 $2");
// The lines that differ, so a failure says which file it is about.
const unlike = (got, want) => {
  const [g, w] = [got, want].map((d) => d.trimEnd().split("\n"));
  return [...g.filter((l) => !w.includes(l)).map((l) => `+ ${l}`), ...w.filter((l) => !g.includes(l)).map((l) => `- ${l}`)];
};
const contents = (d) => d.replace(/^\. .*$/m, "");
const folder = (h, name) => { const d = `${h && !h.startsWith("pose") ? R : T}/${name}`; on(h, 'mkdir -p "$1"', d); return d; };

let R = null;
try {
  fs.mkdirSync(`${T}/bin`);
  fs.writeFileSync(`${T}/bin/ssh`, `#!/bin/sh\nexec /usr/bin/ssh -F '${T}/config' "$@"\n`, { mode: 0o755 });
  sh(`cd "$1"; mkdir -p "src/tree/a b/deep" src/tree/empty src/many; cd src/tree
    printf hello >"a b/檔.txt"; printf q >"it's \\"q\\" \\$x *"; printf d >-dash; : >zero; ln -s "a b" link; ln -s /nowhere/x broken
    i=0; while [ $i -lt 300 ]; do echo $i >"a b/deep/$i"; i=$((i+1)); done; head -c 3000000 /dev/urandom >mid.bin; chmod 750 mid.bin; chmod 600 zero
    find . -type f -exec touch -t 202501021200 {} +; touch -t 202401021200 empty
    cd ..; head -c "$2" /dev/urandom >big.bin; mkdir small; split -b 20000000 big.bin small/part
    cd many; i=0; while [ $i -lt 20000 ]; do echo "a rather long file name to make the list longer than a megabyte $i"; i=$((i+1)); done | while IFS= read -r f; do : >"$f"; done`, T, String(BIG));
  const src = `${T}/src`, want = digest(null, `${src}/tree`), big = sh('cksum <"$1"', `${src}/big.bin`);
  fs.writeFileSync(`${T}/config`, "Include ~/.ssh/config\n");

  const places = [["here", null, null]];
  if (host) {
    R = on(host, 'cd "$(mktemp -d /tmp/tendr-test.XXXXXX)" && pwd -P').trim();
    assert.match(R, /\/tendr-test\.\w{6}$/);
    sh(`cd "$1"; ssh-keygen -q -t ed25519 -N '' -f hostkey; ssh-keygen -q -t ed25519 -N '' -f key
      printf 'HostKey %s/hostkey\\nAuthorizedKeysFile %s/key.pub\\nStrictModes no\\nUsePAM no\\nPidFile none\\nLogLevel ERROR\\n' "$1" "$1" >sshd
      echo "posing $(cut -d' ' -f1,2 hostkey.pub)" >known`, T);
    const address = process.env.POSE_ADDRESS ?? sh("tailscale ip -4 | head -n 1").trim();
    fs.writeFileSync(`${T}/config`, [["posedirect", address], ["poserelay", "nohost.invalid"]].map(([name, at]) =>
      `Host ${name}\n HostName ${at}\n User ${os.userInfo().username}\n HostKeyAlias posing\n UserKnownHostsFile ${T}/known\n IdentityFile ${T}/key\n IdentitiesOnly yes\n ProxyCommand /usr/sbin/sshd -i -f ${T}/sshd\n`).join("")
      + "Match all\nInclude ~/.ssh/config\n");
    places.push(["to host", null, host], ["from host", host, null, "to host"], ["on host", host, host, "to host"],
      ["direct", host, "posedirect", "to host"], ["relay", host, "poserelay", "to host"], ["relay to host", "poserelay", host]);
  }
  const made = {};
  const place = async ([name, from, to, source]) => {
    const dir = made[name] = folder(to, name);
    const j = await copy(from, source ? made[source] : src, ["tree"], to, dir);
    check(`${name}: done${j.route ? ` (${j.route})` : ""}`, [j.result, j.error], ["done", undefined]);
    const got = digest(to, `${dir}/tree`);
    check(`${name}: identical`, unlike(got, want), []);
    if (got !== want && source) check(`${name}: its source is still as it was`, unlike(digest(from, `${made[source]}/tree`), want), []);
    if (name === "direct" || name === "relay") check(`${name}: route`, j.route, name);
  };
  const again = async (to) => {
    const at = to ? "host" : "here", dir = folder(to, "again");
    await copy(null, src, ["tree"], to, dir);
    let copied = false;
    let j = await copy(null, src, ["tree"], to, dir, {}, (x) => { copied ||= x.state === "copying"; });
    check(`${at}: the same again sends nothing`, [j.result, copied], ["done", false]);
    on(to, 'printf other-content >"$1/tree/a b/檔.txt"', dir);
    j = await copy(null, src, ["tree"], to, dir);
    check(`${at}: a different file asks`, [j.result, j.differ], ["asking", 1]);
    j = await copy(null, src, ["tree"], to, dir, { existing: "keep" });
    check(`${at}: keep`, [j.result, on(to, 'cat "$1/tree/a b/檔.txt"', dir)], ["done", "other-content"]);
    j = await copy(null, src, ["tree"], to, dir, { existing: "replace" });
    check(`${at}: replace`, [j.result, timeless(digest(to, `${dir}/tree`))], ["done", timeless(want)]);

    // The panel closes in the middle of a tar stream; a new one follows the same copy.
    let work;
    const gone = { src: { host: null, dir: src }, dst: { host: to, dir }, names: ["small"] };
    await Promise.race([runCopy(gone, { sleep: () => new Promise(() => {}), changed: () => {} }), (async () => { while (!gone.work) await sleep(50); await sleep(300); work = { ...gone.work }; })()]);
    const later = { src: gone.src, dst: gone.dst, names: gone.names, work };
    check(`${at}: a new panel picks the copy up`, await followCopy(later, { sleep, changed: () => {} }), "done");
    check(`${at}: and so does one more, after it ended`, await followCopy({ ...later, work }, { sleep, changed: () => {} }), "done");
    check(`${at}: small files identical`, digest(to, `${dir}/small`), digest(null, `${src}/small`));
    check(`${at}: the job folder is gone`, fs.existsSync(work.dir), false);

    j = await copy(null, src, ["many"], to, dir);
    check(`${at}: 20,000 files`, [j.result, j.error, on(to, 'ls "$1/many" | wc -l', dir).trim()], ["done", undefined, "20000"]);
    on(to, 'rm -rf "$1/small" "$1/many"', dir);
  };
  const interrupted = async (to) => {
    const at = to ? "host" : "here", dir = folder(to, "interrupted");
    let j;
    // Stop a large file in the middle, and continue.
    const seen = [];
    let big1 = null;
    const arrives = spawn(to ? `${T}/bin/ssh` : "sh", to ? [to, `while [ ! -s ${dir}/big.bin ]; do sleep 0.02; done`]
      : ["-c", 'while [ ! -s "$1/big.bin" ]; do sleep 0.02; done', "sh", dir], { stdio: "ignore" });
    arrives.on("exit", () => big1 && cancelCopy(big1));
    j = await copy(null, src, ["big.bin"], to, dir, {}, (x) => { big1 = x; });
    await sleep(1000);
    const size = () => Number(on(to, 'wc -c <"$1/big.bin"', dir));
    check(`${at}: the cancelled copy is not running any more`, sh('pgrep -f "$1.*big.bin" || :', T), "");
    if (size() === BIG) on(to, 'head -c "$2" "$1/big.bin" >"$1/part"; cat "$1/part" >"$1/big.bin"; rm "$1/part"', dir, String(BIG / 2));
    const part = size();
    if (part !== BIG / 2) check(`${at}: cancelled in the middle, part kept (${part} bytes)`, [j.result, part > 0 && part < BIG], ["cancelled", true]);
    else console.log(`     ${at}: too fast to cancel; cut the file by hand`);
    j = await copy(null, src, ["big.bin"], to, dir, {}, (x) => { if (x.state === "copying") seen.push(x.done); });
    check(`${at}: continued from there`, [j.result, j.total === BIG && (seen[0] ?? part) >= part, on(to, 'cksum <"$1/big.bin"', dir)], ["done", true, big]);
    check(`${at}: progress only grows`, seen.every((n, i) => !i || n >= seen[i - 1]) && (seen.at(-1) ?? 0) <= BIG);
    on(to, 'rm -rf "$1"', dir);
  };
  // Side by side, what does not depend on each other. The next part breaks connections, so it is last.
  const first = places.find(([name]) => name === "to host");
  if (first) await place(first);
  for (const to of host ? [null, host] : [null]) await interrupted(to); // needs exact timing
  await Promise.all([...places.filter((x) => x !== first).map(place), again(null), ...(host ? [again(host)] : [])]);

  if (host) {
    // The connection breaks: a cut tar stream leaves a file that only looks complete.
    // Not in one second: the receiver may still be busy with the end of the cut stream.
    const cut = async (file) => {
      const dir = folder(host, `cut${file}`);
      let work = null;
      const arrives = spawn(`${T}/bin/ssh`, [host, `while [ ! -e ${dir}/small/${file} ]; do sleep 0.02; done`], { stdio: "ignore" });
      arrives.on("exit", () => work && spawn("sh", ["-c", 'pkill -KILL -x -g "$(cat "$1/pid")" ssh', "sh", work.dir]));
      let j = await copy(null, src, ["small"], host, dir, {}, (x) => { work = x.work; });
      check(`connection lost at ${file}: says so`, [j.result, Boolean(j.error)], ["failed", true]);
      await sleep(1500);
      j = await copy(null, src, ["small"], host, dir);
      check(`connection lost at ${file}: continued without a question`, [j.result, j.error, contents(digest(host, `${dir}/small`))], ["done", undefined, contents(digest(null, `${src}/small`))]);
      on(host, 'rm -rf "$1"', dir);
    };
    const order = sh('cd "$1" && find small -type f', src).trim().split("\n").map((f) => f.slice(6));
    await Promise.all([1, 3, 5].map((i) => cut(order[i])));

    // Cancel a copy between two other hosts: the far side must stop too.
    const from = folder(host, "far"), to = folder("posedirect", "far-to");
    await copy(null, src, ["big.bin"], host, from);
    let stop, j = await copy(host, from, ["big.bin"], "posedirect", to, {}, (x) => { if (x.state === "copying" && x.done > 0 && !stop) stop = cancelCopy(x); });
    await stop; await sleep(700);
    const one = fs.statSync(`${to}/big.bin`).size; await sleep(700);
    check(`direct: cancelled and really stopped (${one} bytes)`, [j.result, fs.statSync(`${to}/big.bin`).size === one && one < BIG], ["cancelled", true]);
    j = await copy(host, from, ["big.bin"], "posedirect", to);
    check("direct: continued", [j.result, sh('cksum <"$1"', `${to}/big.bin`)], ["done", big]);

    // Failures are reported, also by servers that lose exit codes.
    const fails = async (what, f) => check(what, await f().then(() => "ok", (e) => { console.log(`     ${e.message}`); return "error"; }), "error");
    await fails("a missing folder is an error", () => ops.listDirectory(host, `${R}/nope`));
    await fails("renaming a missing file is an error", () => ops.renameItem(host, R, "nope", "b"));
    await fails("archiving a missing file is an error", () => ops.archiveItem(host, R, "nope"));
    const f = `${R}/edit 檔's.txt`;
    on(host, 'printf "one\\ntwo 檔\\n" >"$1"; chmod 640 "$1"; ln -s "$1" "$2"', f, `${R}/ln`);
    await ops.writeRemoteText(host, `${R}/ln`, "three\n檔四", "one\ntwo 檔\n");
    check("save: new text, through a link, mode kept", on(host, 'cat "$1"; [ -L "$2" ] && ls -l "$1" | cut -c1-10', f, `${R}/ln`), "three\n檔四-rw-r-----\n");
    await fails("save: refused when the file changed meanwhile", () => ops.writeRemoteText(host, f, "mine", "one\ntwo 檔\n"));
    check("save: the other change is still there", on(host, 'cat "$1"', f), "three\n檔四");
    await ops.writeRemoteText(host, f, "", "three\n檔四");
    check("save: empty text", await ops.readTextHead(host, f, 100), "");
  }
  // A file brought here to be shown: any bytes, any name, and a reason when it cannot be.
  for (const h of host ? [null, host] : [null]) {
    const dir = folder(h, "bring"), f = `${dir}/it's 圖.png`, out = `${T}/brought-${h ?? "here"}`;
    on(h, 'head -c 300000 /dev/urandom >"$1"', f);
    const got = await ops.bringFile(h, f, out, 300000);
    check(`bring from ${h ?? "here"}: identical`, [got.code, sh('cksum <"$1"', out)], [0, on(h, 'cksum <"$1"', f)]);
    const code = async (path, limit) => (await ops.bringFile(h, path, `${out}.x`, limit)).code;
    check("bring: too large, missing, a folder", [await code(f, 299999), await code(`${dir}/no`, 9), await code(dir, 9)], [4, 3, 3]);
    on(h, 'chmod 0 "$1"', f);
    check("bring: unreadable", await code(f, 300000), 5);
  }
  fs.chmodSync(`${src}/tree/mid.bin`, 0);
  const j = await copy(null, `${src}/tree`, ["mid.bin"], null, folder(null, "secret"));
  if (j.error) console.log(`     ${j.error}`);
  check("an unreadable file is an error", [j.result, /denied/i.test(j.error ?? "")], ["failed", true]);
  fs.chmodSync(`${src}/tree/mid.bin`, 0o750);
  const g = await copy(null, `${src}/tree`, ["a b"], null, `${src}/tree/a b/deep`);
  check("a folder is not copied into itself", g.result, "failed");
  check("arguments fit in a command line", longest < 128 * 1024);
} catch (e) { failed++; console.log("FAIL", e.stack); } finally {
  if (R) try { on(host, 'rm -rf "$1"', R); } catch {}
  for (const h of host ? [host, "posedirect", "poserelay"] : []) try { sh('/usr/bin/ssh -F "$1/config" -o ControlPath=/tmp/tendr-ssh-%C -O exit "$2" 2>/dev/null', T, h); } catch {}
  fs.rmSync(T, { recursive: true, force: true });
}
console.log(`${count} checks, ${failed} failed; ${execs} commands`);
process.exit(failed ? 1 : 0);
