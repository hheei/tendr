import { START, START_SCRIPT, ALIVE, SWEEP, JOB_MINUTES, lastLine } from "./model.js";

export function withShell(program) {
  const shells = new Map();
  const gitShell = async (on) => {
    const git = await program("git", ["--exec-path"], on).catch(() => null);
    const m = /^([A-Za-z]:\/.*)\/[^/]+\/libexec\/git-core\/?$/.exec(git?.code === 0 ? git.stdout.trim().replace(/\\/g, "/") : "");
    return m ? `${m[1]}/bin/sh.exe` : null;
  };
  return async (args, on = null) => {
    const known = shells.get(on);
    if (known) return program(known, args, on);
    const run = async (sh) => { const r = await program(sh, args, on); shells.set(on, sh); return r; };
    return run("sh").catch(async (e) => {
      const sh = await gitShell(on);
      if (!sh) throw e;
      return run(sh);
    });
  };
}

export const AT_ONCE = 4;

function perMachine(n) {
  const machines = new Map();
  return async (on, call) => {
    if (!on) return call();
    if (!machines.has(on)) machines.set(on, { running: 0, waiting: [] });
    const m = machines.get(on);
    if (m.running < n) m.running++;
    else await new Promise((go) => m.waiting.push(go));
    try { return await call(); } finally {
      const go = m.waiting.shift();
      if (go) go(); else m.running--;
    }
  };
}

export function createRunner({ exec, readText, pollMs = 500, aliveEvery = 10, budgetMs = JOB_MINUTES * 60 * 1000 }) {
  const swept = new Set();
  const calls = (slot) => {
    const read = (path, on) => slot(on, () => readText(path, on)).catch(() => null);
    const sh = (script, args = [], on = null) => slot(on, () => exec(script, args, on));
    const run = (args, { on = null, cwd = null } = {}) =>
      sh('unset CDPATH; cd "$1" 2>/dev/null || cd; shift; exec skillshare "$@"', [cwd ?? "", ...args], on);

    async function job(args, { on = null, cwd = null, script = null, sleep }) {
      if (!swept.has(on ?? "")) { swept.add(on ?? ""); sh(SWEEP, [], on); }
      const s = script ? await sh(START_SCRIPT, [cwd ?? "", script, ...args], on) : await sh(START, [cwd ?? "", ...args], on);
      const d = s.stdout.trim();
      if (s.code !== 0 || !d) return { code: s.code || 1, stdout: "", stderr: s.stderr || "Could not start skillshare" };
      const done = async (result) => { sh('rm -rf "$1"', [d], on); return result; };
      const polls = Math.ceil(budgetMs / pollMs);
      for (let i = 1; i <= polls; i++) {
        await sleep(pollMs);
        const code = await read(`${d}/code`, on);
        if (code !== null && code.trim() !== "") {
          const [stdout, stderr] = await Promise.all([read(`${d}/out`, on), read(`${d}/err`, on)]);
          return done({ code: Number(code.trim()), stdout: stdout ?? "", stderr: stderr ?? "" });
        }
        if (i % aliveEvery === 0 && (await sh(ALIVE, [d], on)).code === 1) {
          const err = await read(`${d}/err`, on);
          return done({ code: 1, stdout: "", stderr: lastLine(err) || "skillshare stopped before it finished" });
        }
      }
      return { code: 1, stdout: "", stderr: `skillshare took longer than ${JOB_MINUTES} minutes` };
    }

    return { sh, run, job };
  };
  return { ...calls(async (on, call) => call()), session: () => calls(perMachine(AT_ONCE)) };
}
