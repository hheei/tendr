import { NOT_RUN, GIT_STATUS, PROJECT, DETECTED_PROJECTS_SCRIPT, SKILL_DESCRIPTIONS_SCRIPT, READ_SKILL, READ_EXTRA, READ_FILE } from "./scripts.js";
import { statusFields, driftFrom, targetDrift } from "./project-model.js";
import { parseJSON, failure, flag, parseGitStatus, splitFrontmatter, mcpServer } from "./model.js";

const scopesOf = (project) => (project ? ["project", "global"] : ["global"]);
const at = (on, project, scope) => ({ on, cwd: scope === "project" ? project : null });

export async function findProject({ sh }, on, folders) {
  const r = await sh(`for d in "$@"; do [ -n "$d" ] || continue; ${PROJECT.replace(/\$1/g, "$d")} && exit 0; done; true`, folders, on);
  return r.stdout.trim() || null;
}

export async function loadProjects({ run }, on, fallback = []) {
  try {
    const r = await run(["project", "list", "--json", "-g"], { on });
    if (r.code !== 0) return fallback;
    const j = parseJSON(r.stdout);
    return Array.isArray(j?.projects) ? j.projects : fallback;
  } catch {
    return fallback;
  }
}

export async function loadDetectedProjects({ sh }, on, fallback = []) {
  try {
    const r = await sh(DETECTED_PROJECTS_SCRIPT, [], on);
    if (r.code !== 0) return fallback;
    const j = parseJSON(r.stdout);
    return Array.isArray(j) ? j : fallback;
  } catch {
    return fallback;
  }
}
export const loadT3Projects = loadDetectedProjects;

export async function loadSkillDescriptions({ sh }, on, sourcePath = "", fallback = {}) {
  try {
    const r = await sh(SKILL_DESCRIPTIONS_SCRIPT, [sourcePath || ""], on);
    if (r.code !== 0) return fallback;
    const j = parseJSON(r.stdout);
    return j && typeof j === "object" && !Array.isArray(j) ? j : fallback;
  } catch {
    return fallback;
  }
}

export async function loadResources(io, on, project, network, progress = (_snapshot) => {}, previous = {}) {
  const commands = { list: ["list", "--all"], diff: ["diff"], mcp: ["mcp", "list"], plugins: ["plugin", "list"], hooks: ["hooks", "list"], extras: ["extras", "list"], memory: ["extras", "memory", "list"], status: ["status"] };
  const raw = {};
  for (const scope of scopesOf(project)) raw[scope] = { ...previous[scope], pending: Object.keys(commands), errors: {}, took: {}, error: null, root: scope === "project" ? project : null };
  let git = null, version = null;
  const snapshot = () => ({ raw: Object.fromEntries(Object.entries(raw).map(([scope, one]) => [scope, { ...one, pending: [...one.pending], errors: { ...one.errors }, took: { ...one.took } }])), git, version,
    error: Object.entries(raw).flatMap(([scope, one]) => Object.entries(one.errors).map(([name, message]) => `${scope} ${name}: ${message}`)).join("\n") || null });
  const publish = () => progress(snapshot());
  publish();
  await Promise.all(scopesOf(project).flatMap((scope) => Object.entries(commands).map(async ([name, args]) => {
    const one = raw[scope], start = Date.now(), opt = at(on, project, scope);
    let status;
    try {
      const r = await (name === "status" ? io.run([...args, "--json", flag(scope)], opt) : io.job([...args, "--json", flag(scope)], opt));
      const value = parseJSON(r.stdout);
      if (r.code !== 0 || value == null || (name === "list" && !Array.isArray(value))) throw new Error(failure(r, `skillshare ${args.join(" ")}`));
      if (name === "status") {
        status = value;
        Object.assign(one, statusFields(value));
        if (scope === "global") version = value.version ?? null;
      } else one[name] = value;
    } catch (e) {
      one.errors[name] = String(e?.message ?? e);
      if (name === "list") one.error = one.errors[name];
    } finally {
      one.pending = one.pending.filter((key) => key !== name);
      one.took[name] = (Date.now() - start) / 1000;
      publish();
    }
    if (name === "status" && scope === "global") {
      try {
        if (one.errors.status) git = { error: one.errors.status };
        else if (!status?.source?.path) git = { repo: false };
        else {
          const r = await io.sh(GIT_STATUS, [status.source.path, network ? "fetch" : ""], on);
          git = r.code === 0 ? parseGitStatus(r.stdout) : { error: failure(r, "git status") };
        }
      } catch (e) { git = { error: String(e?.message ?? e) }; }
      publish();
    }
  })));
  return snapshot();
}

export async function loadChecks(io, on, project) {
  const out = {};
  for (const scope of scopesOf(project)) {
    const opt = at(on, project, scope), f = flag(scope);
    const [check, checkAgents] = await Promise.all([io.job(["check", "--json", f], opt), io.job(["check", "agents", "--json", f], opt)]);
    out[scope] = { check: parseJSON(check.stdout), checkAgents: parseJSON(checkAgents.stdout) };
  }
  return out;
}

export async function loadMachine(io, on) {
  const ran = (r) => { if (r.code === NOT_RUN) throw new Error(r.stderr); return r; };
  const [host, doctor, diff, status] = await Promise.all([
    on ? Promise.resolve({ stdout: on }) : io.sh("hostname -s"),
    io.job(["doctor", "--json", "-g"], { on }).then(ran), io.run(["diff", "--json", "-g"], { on }).then(ran), io.run(["status", "--json", "-g"], { on }).then(ran),
  ]);
  const missing = status.code === 127;
  if (status.code !== 0 && !missing) throw new Error(failure(status, "skillshare status"));
  const st = parseJSON(status.stdout), d = parseJSON(doctor.stdout), df = parseJSON(diff.stdout);
  const git = st?.source?.path ? parseGitStatus(ran(await io.sh(GIT_STATUS, [st.source.path], on)).stdout) : null;
  return {
    on, label: on ?? (host.stdout.trim() || "Local"), here: !on, missing,
    version: d?.version?.current ?? st?.version ?? null, latest: d?.version?.latest ?? null, update: Boolean(d?.version?.update_available),
    doctor: d?.summary ?? null, targets: (st?.targets ?? []).filter((x) => x.skills_enabled !== false).length,
    drift: driftFrom(df).size, pending: targetDrift(df).filter((x) => x.n), git,
  };
}

export async function loadPreview(io, on, project, item, mcpPath) {
  if (item.kind === "mcp") return { server: mcpPath ? mcpServer((await io.sh(READ_FILE, [mcpPath], on)).stdout, item.name) : null };
  if (item.kind === "extras") {
    if (item.sourceMissing) return { gone: `${item.file ? `${item.dir}/${item.file}` : item.dir} is missing. Create it, or remove the extra.` };
    if (item.extra !== "folder") return { files: [item.file], file: item.file, dir: item.dir, ...(await loadFile(io, on, item.dir, item.file)) };
    const r = await io.sh(READ_EXTRA, [item.dir], on), cut = r.stdout.indexOf("@@\n");
    if (cut < 0) return { error: `${item.dir} could not be read.` };
    const listed = r.stdout.slice(0, cut).split("\n").filter(Boolean), text = r.stdout.slice(cut + 3);
    const files = listed.slice(0, 40), more = listed.length > 40;
    if (text && !files.includes("SKILL.md")) { files.unshift("SKILL.md"); files.length = Math.min(files.length, 40); }
    if (!files.length) return { error: `${item.dir} has no files to show.` };
    if (files.includes("SKILL.md")) return { files, more, file: "SKILL.md", dir: item.dir, ...splitFrontmatter(text) };
    return { files, more, file: files[0], dir: item.dir, ...(await loadFile(io, on, item.dir, files[0])) };
  }
  const st = parseJSON((await io.run(["status", "--json", flag(item.scope)], at(on, project, item.scope))).stdout);
  const base = item.kind === "agents" ? st?.agents?.source : st?.source?.path;
  if (!base) return { error: "skillshare did not say where this source is." };
  if (item.kind === "agents") {
    const r = await io.sh(READ_FILE, [`${base}/${item.rel}.md`], on);
    return r.stdout ? { files: [`${item.label}.md`], dir: null, ...splitFrontmatter(r.stdout) } : { error: `${item.rel}.md could not be read.` };
  }
  const dir = `${base}/${item.rel}`, r = await io.sh(READ_SKILL, [dir], on);
  const cut = r.stdout.indexOf("@@\n");
  if (r.code !== 0 || cut < 0) return { error: `${dir} could not be read.` };
  const files = r.stdout.slice(0, cut).split("\n").filter(Boolean), text = r.stdout.slice(cut + 3);
  if (text && !files.includes("SKILL.md")) files.unshift("SKILL.md");
  return { files, dir, ...splitFrontmatter(text) };
}

export async function loadFile(io, on, dir, file) {
  const text = (await io.sh(READ_FILE, [`${dir}/${file}`], on)).stdout;
  return /\.md$/i.test(file) ? splitFrontmatter(text) : { meta: [], body: text, plain: true };
}
