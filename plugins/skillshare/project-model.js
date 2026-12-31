// @ts-check

/** @typedef {{ title: string, path: string, source?: string, sources?: string[] }} DetectedProject */
/** @typedef {{ include?: string[], exclude?: string[] }} FilterSpec */
/** @typedef {{ global: Set<string>, projects: Set<string>, projectTargets: Map<string, Set<string>> }} AssignmentDraft */
/** @typedef {{ light?: boolean, queueable?: boolean, quietBusy?: boolean, resetChecks?: boolean, phase?: string, coalesce?: (req: any) => string | null }} OpPolicy */

export function driftFrom(diff) {
  const out = new Map();
  for (const t of diff?.targets ?? []) {
    for (const item of t.items ?? []) {
      if (!item.is_sync) continue;
      const kind = item.kind === "agent" ? "agents" : "skills";
      const key = `${kind}:${item.name.replace(/\.md$/, "")}`;
      const was = out.get(key);
      out.set(key, {
        action: was?.action === "modify" ? "modify" : item.action,
        reason: was?.reason ?? item.reason,
        targets: [...(was?.targets ?? []), t.name],
      });
    }
  }
  return out;
}

export function targetDrift(diff) {
  return (diff?.targets ?? [])
    .map((t) => ({ name: t.name, n: (t.items ?? []).filter((i) => i.is_sync).length }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

const GLOB_CACHE = new Map();
const hasGlobMeta = (p) => p.includes("*") || p.includes("?") || p.includes("[");

export function globMatch(pattern, text) {
  const p = String(pattern ?? ""), s = String(text ?? "");
  if (p === "*") return !s.includes("/");
  if (!hasGlobMeta(p)) return p === s;
  let rx = GLOB_CACHE.get(p);
  if (rx === undefined) {
    let re = "^";
    for (let i = 0; i < p.length; i++) {
      const ch = p[i];
      if (ch === "*") re += "[^/]*";
      else if (ch === "?") re += "[^/]";
      else if (ch === "[") {
        let j = i + 1;
        if (j < p.length && (p[j] === "!" || p[j] === "^")) j++;
        if (j < p.length && p[j] === "]") j++;
        while (j < p.length && p[j] !== "]") j++;
        if (j < p.length) {
          let cls = p.slice(i + 1, j);
          if (cls.startsWith("!")) cls = "^" + cls.slice(1);
          re += `[${cls}]`;
          i = j;
        } else re += "\\[";
      } else if ("\\^$+?.()|{}".includes(ch)) re += "\\" + ch;
      else re += ch;
    }
    re += "$";
    try { rx = new RegExp(re); } catch { rx = null; }
    if (GLOB_CACHE.size >= 512) GLOB_CACHE.clear();
    GLOB_CACHE.set(p, rx);
  }
  return rx ? rx.test(s) : p === s;
}

/** @param {string} name @param {FilterSpec | null | undefined} filter */
export function matchesFilter(name, filter) {
  if (!filter) return false;
  const inc = filter.include;
  const exc = filter.exclude;
  if (inc && inc.length) {
    let ok = false;
    for (let i = 0; i < inc.length; i++) {
      if (globMatch(inc[i], name)) { ok = true; break; }
    }
    if (!ok) return false;
  }
  if (exc && exc.length) {
    for (let i = 0; i < exc.length; i++) {
      if (globMatch(exc[i], name)) return false;
    }
  }
  return true;
}

const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

export function statusFields(status, fallbackSourcePath = null) {
  if (!status || typeof status !== "object") return null;
  const names = (list) => (list ?? []).map((x) => x.name).filter(Boolean);
  return {
    sourcePath: status.source?.path ?? fallbackSourcePath ?? null,
    targets: names(status.targets),
    targetPaths: (status.targets ?? []).map((x) => ({ name: x.name, path: x.path })),
    skillTargets: names((status.targets ?? []).filter((x) => x.skills_enabled !== false)),
    agentTargets: names(status.agents?.targets),
    targetFilters: Object.fromEntries(
      (status.targets ?? [])
        .filter((x) => x.name && ((x.include?.length) || (x.exclude?.length)))
        .map((x) => [x.name, { include: x.include ?? [], exclude: x.exclude ?? [] }]),
    ),
  };
}

/** Centralized operation policy: refresh weight, check invalidation, queue coalescing, and UI phase.
 * @type {Record<string, OpPolicy>} */
export const OP_POLICY = {
  projectAdd: { light: true, phase: "sync" },
  projectRemove: { light: true, phase: "sync" },
  projectEditSkills: { light: true, coalesce: (r) => `projectEditSkills:${r.on ?? ""}:${r.projectName}` },
  projectEditTargets: { light: true, coalesce: (r) => `projectEditTargets:${r.on ?? ""}:${r.projectName}` },
  projectEditGitExclude: { light: true, coalesce: (r) => `projectEditGitExclude:${r.on ?? ""}:${r.projectName}` },
  projectEditSkillsMode: { light: true, coalesce: (r) => `projectEditSkillsMode:${r.on ?? ""}:${r.projectName}` },
  projectSetOrigin: { light: true, coalesce: (r) => `projectSetOrigin:${r.on ?? ""}:${r.projectName}` },
  projectSync: { light: true, phase: "sync" },
  globalEditSkills: { light: true },
  applyAssignments: { light: true, phase: "sync" },
  sync: { phase: "sync" },
  pull: { resetChecks: true, phase: "pull" },
  pullsync: { phase: "pull" },
  syncboth: { resetChecks: true, phase: "pull" },
  resolve: { resetChecks: true, phase: "pull" },
  upgrade: { phase: "upgrade" },
  update: { queueable: true, quietBusy: true, resetChecks: true },
  uninstall: { resetChecks: true },
  refresh: { resetChecks: true },
};

/** @param {string} op @returns {OpPolicy} */
export const opPolicy = (op) => OP_POLICY[op] ?? {};

export function matchRegisteredProject(projects, folders = []) {
  const list = Array.isArray(projects) ? projects : [];
  const candidates = (Array.isArray(folders) ? folders : []).map(normPath).filter(Boolean);
  let best = null, bestLen = -1;
  for (const folder of candidates) {
    for (const p of list) {
      for (const base of [normPath(p?.path), normPath(p?.root)].filter(Boolean)) {
        if (folder === base || folder.startsWith(`${base}/`)) {
          if (base.length > bestLen) { best = p; bestLen = base.length; }
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function projectTargetNames(project) {
  return [...new Set((project?.groups ?? []).map((g) => g.target).filter(Boolean))];
}

function sliceRawForTargets(globalRaw, targetSet, project = null) {
  if (!globalRaw) return null;
  const diff = globalRaw.diff ? { ...globalRaw.diff, targets: (globalRaw.diff.targets ?? []).filter((t) => targetSet.has(t.name)) } : globalRaw.diff;
  const targetPaths = (globalRaw.targetPaths ?? []).filter((t) => targetSet.has(t.name));
  const targetFilters = globalRaw.targetFilters
    ? Object.fromEntries(Object.entries(globalRaw.targetFilters).filter(([name]) => targetSet.has(name)))
    : undefined;
  if (!project) {
    const targets = (globalRaw.targets ?? []).filter((name) => targetSet.has(name));
    const skillTargets = (globalRaw.skillTargets ?? []).filter((name) => targetSet.has(name));
    const agentTargets = (globalRaw.agentTargets ?? []).filter((name) => targetSet.has(name));
    return { ...globalRaw, diff, targets, skillTargets, agentTargets, targetPaths, ...(targetFilters ? { targetFilters } : {}) };
  }
  const skillTargets = (project.groups ?? []).filter((g) => g.skillsPath && project.skills != null).map((g) => g.target);
  const agentTargets = (project.groups ?? []).filter((g) => g.agentsPath && project.agents != null).map((g) => g.target);
  const targets = [...new Set([...skillTargets, ...agentTargets, ...targetSet])];
  const keepKeys = new Set(["list", "diff", "status"]);
  const pending = (globalRaw.pending ?? []).filter((k) => keepKeys.has(k));
  const errors = Object.fromEntries(Object.entries(globalRaw.errors ?? {}).filter(([k]) => keepKeys.has(k)));
  return {
    ...globalRaw,
    diff,
    targets,
    skillTargets,
    agentTargets,
    targetPaths,
    ...(targetFilters ? { targetFilters } : {}),
    mcp: null,
    plugins: null,
    hooks: null,
    extras: null,
    memory: null,
    pending,
    errors,
  };
}

function retargetItemDrift(item, driftMap) {
  if (item.kind !== "skills" && item.kind !== "agents") return item;
  if (item.state === "off" || item.state === "update" || item.state === "unknown" || item.doing) return item;
  const d = driftMap.get(`${item.kind}:${item.name}`);
  if (d) return { ...item, state: d.action === "add" ? "missing" : "sync", reason: d.reason, targets: d.targets };
  if (item.state === "sync" || item.state === "missing") return { ...item, state: "ok", reason: "", targets: [] };
  return item;
}

export function registeredProjectView({ registeredProject, scope = "all", raw = {}, items = [], projects = [] }) {
  if (!registeredProject || scope === "all") return { raw, items, effectiveScope: "global" };
  const globalRaw = /** @type {any} */ (raw).global;
  if (scope === "project") {
    const targetSet = new Set(projectTargetNames(registeredProject));
    const slicedRaw = sliceRawForTargets(globalRaw, targetSet, registeredProject);
    const driftMap = driftFrom(slicedRaw?.diff);
    const filtered = items
      .filter((i) => {
        if (i.scope !== "global") return false;
        if (i.kind === "skills") return matchesFilter(i.name, registeredProject.skills);
        if (i.kind === "agents") return matchesFilter(i.name, registeredProject.agents);
        if (i.kind === "hooks") return Boolean(i.root && normPath(i.root) === normPath(registeredProject.path));
        return false;
      })
      .map((i) => retargetItemDrift(i, driftMap));
    return { raw: slicedRaw ? { global: slicedRaw } : {}, items: filtered, effectiveScope: "global" };
  }
  const allProjTargets = new Set((projects ?? []).flatMap((p) => projectTargetNames(p)));
  const globalTargets = (globalRaw?.targets ?? []).filter((name) => !allProjTargets.has(name));
  const globalTargetSet = new Set(globalTargets);
  const slicedRaw = sliceRawForTargets(globalRaw, globalTargetSet, null);
  const driftMap = driftFrom(slicedRaw?.diff);
  const filters = globalRaw?.targetFilters ?? null;
  const globalSkillTargets = (globalRaw?.skillTargets ?? []).filter((name) => !allProjTargets.has(name));
  const filterSkills = Boolean(filters && globalSkillTargets.length && globalSkillTargets.every((name) => Boolean(filters[name])));
  const filtered = items
    .filter((i) => {
      if (i.scope !== "global") return false;
      if (i.kind === "skills" && filterSkills) return globalSkillTargets.some((name) => matchesFilter(i.name, filters[name]));
      return true;
    })
    .map((i) => retargetItemDrift(i, driftMap));
  return { raw: slicedRaw ? { global: slicedRaw } : {}, items: filtered, effectiveScope: "global" };
}

export function summarizeRegisteredProject(project, globalRaw, globalItems = []) {
  const targetNames = projectTargetNames(project);
  const targetSet = new Set(targetNames);
  const skills = (globalItems ?? []).filter((i) => i.scope === "global" && i.kind === "skills" && matchesFilter(i.name, project?.skills));
  const agents = (globalItems ?? []).filter((i) => i.scope === "global" && i.kind === "agents" && matchesFilter(i.name, project?.agents));
  const projDiff = globalRaw?.diff ? { targets: (globalRaw.diff.targets ?? []).filter((t) => targetSet.has(t.name)) } : null;
  const waits = targetDrift(projDiff).filter((x) => x.n);
  const drift = driftFrom(projDiff).size;
  return {
    targetNames,
    tools: project?.targets ?? [],
    skills,
    agents,
    waits,
    drift,
    missing: Boolean(project?.missing),
  };
}

/** Detected external projects (Kettu / T3 Code) not yet registered in Skillshare global `projects:`.
 * @param {DetectedProject[]} [detectedProjects] @param {any[]} [registeredProjects] @returns {DetectedProject[]} */
export function unregisteredDetectedProjects(detectedProjects = [], registeredProjects = []) {
  const registered = new Set();
  for (const p of registeredProjects ?? []) {
    for (const candidate of [normPath(p?.path), normPath(p?.root)].filter(Boolean)) registered.add(candidate);
  }
  const seen = new Set();
  /** @type {DetectedProject[]} */
  const out = [];
  for (const item of detectedProjects ?? []) {
    const p = normPath(item?.path);
    if (!p || registered.has(p) || seen.has(p)) continue;
    seen.add(p);
    /** @type {DetectedProject} */
    const entry = { title: String(item.title || p.split("/").pop() || p), path: p };
    if (item.source) entry.source = String(item.source);
    if (Array.isArray(item.sources) && item.sources.length) entry.sources = item.sources.map(String);
    out.push(entry);
  }
  return out;
}
export const unregisteredT3Projects = unregisteredDetectedProjects;

export const HARNESS_ORDER = ["agents", "universal", "claude", "codex", "antigravity"];
export const PROJECT_EXCLUDED_HARNESSES = new Set(["antigravity"]);
export const PROJECT_REQUIRED_HARNESSES = ["codex"];
export const PROJECT_DEFAULT_HARNESSES = ["agents", "claude"];

export const sortHarnesses = (list) => [...new Set(list)].sort((a, b) => {
  const ia = HARNESS_ORDER.indexOf(a), ib = HARNESS_ORDER.indexOf(b);
  if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
  return String(a).localeCompare(String(b));
});

export function globalHarnessNames(rawGlobal, projects = []) {
  const projTargets = new Set((projects ?? []).flatMap((p) => projectTargetNames(p)));
  return sortHarnesses((rawGlobal?.targets ?? []).filter((name) => !projTargets.has(name) && !String(name).includes("@")));
}

export function projectHarnessNames(rawGlobal, projects = [], extraGlobalNames = null) {
  const globals = extraGlobalNames ?? globalHarnessNames(rawGlobal, projects);
  const base = globals.length
    ? globals.filter((h) => !PROJECT_EXCLUDED_HARNESSES.has(h))
    : PROJECT_DEFAULT_HARNESSES;
  return sortHarnesses([
    ...base,
    ...PROJECT_REQUIRED_HARNESSES,
    ...(projects ?? []).flatMap((p) => p?.targets ?? p?.tools ?? []),
  ]);
}

export function overviewMatrix(rawGlobal, globalItems = [], projects = [], matchedName = null) {
  const globalHarnesses = globalHarnessNames(rawGlobal, projects);
  const projectHarnesses = (projects ?? []).length ? projectHarnessNames(rawGlobal, projects, globalHarnesses) : [];
  const diffByTarget = new Map(targetDrift(rawGlobal?.diff).map((x) => [x.name, x.n]));
  const filters = rawGlobal?.targetFilters ?? null;
  const globalSkills = (globalItems ?? []).filter((i) => i.scope === "global" && i.kind === "skills");
  const filterGlobal = Boolean(filters && globalHarnesses.length && globalHarnesses.every((h) => Boolean(filters[h])));
  const globalSkillCount = filterGlobal
    ? globalSkills.filter((i) => globalHarnesses.some((h) => matchesFilter(i.name, filters[h]))).length
    : globalSkills.length;
  const global = globalHarnesses.length || globalSkillCount ? {
    id: "__global__",
    kind: "global",
    name: "Global",
    skillCount: globalSkillCount,
    harnesses: globalHarnesses,
    cells: Object.fromEntries(globalHarnesses.map((h) => [h, {
      enabled: true,
      wait: diffByTarget.get(h) ?? 0,
      count: filters?.[h] ? globalSkills.filter((i) => matchesFilter(i.name, filters[h])).length : globalSkills.length,
    }])),
  } : null;
  const sortedProjects = [...(projects ?? [])].sort((a, b) => {
    if (a.name === matchedName) return -1;
    if (b.name === matchedName) return 1;
    if (Boolean(a.missing) !== Boolean(b.missing)) return a.missing ? 1 : -1;
    return String(a.name ?? "").localeCompare(String(b.name ?? ""));
  });
  const projectRows = [];
  for (const p of sortedProjects) {
    const sum = summarizeRegisteredProject(p, rawGlobal, globalItems);
    const tools = new Set(p.targets ?? []);
    const groupByTool = new Map();
    for (const g of p.groups ?? []) {
      for (const tool of g.tools ?? []) groupByTool.set(tool, g.target);
    }
    const cells = Object.fromEntries(projectHarnesses.map((h) => {
      const targetName = groupByTool.get(h) ?? `${p.name}@${h}`;
      return [h, { enabled: tools.has(h), wait: diffByTarget.get(targetName) ?? 0 }];
    }));
    projectRows.push({
      id: p.name,
      kind: "project",
      name: p.name,
      origin: p.origin,
      current: p.name === matchedName,
      missing: Boolean(p.missing),
      skillCount: p.skills == null ? 0 : sum.skills.length,
      cells,
    });
  }
  return { global, projectHarnesses, projects: projectRows };
}

export function globalSkillsView(rawGlobal, globalItems = [], projects = [], harness = "all") {
  const harnesses = globalHarnessNames(rawGlobal, projects);
  const activeHarnesses = harness !== "all" && harnesses.includes(harness) ? [harness] : harnesses;
  const targetSet = new Set(activeHarnesses);
  const slicedRaw = sliceRawForTargets(rawGlobal, targetSet, null);
  const driftMap = driftFrom(slicedRaw?.diff);
  const filters = rawGlobal?.targetFilters ?? null;
  const filterSkills = Boolean(filters && activeHarnesses.length && activeHarnesses.every((h) => Boolean(filters[h])));
  const items = (globalItems ?? [])
    .filter((i) => {
      if (i.scope !== "global") return false;
      if (i.kind === "skills" && filterSkills) return activeHarnesses.some((h) => matchesFilter(i.name, filters[h]));
      return true;
    })
    .map((i) => retargetItemDrift(i, driftMap));
  return { harnesses, activeHarnesses, items, raw: slicedRaw ? { global: slicedRaw } : {} };
}

export function skillAssignments(itemName, rawGlobal, projects = []) {
  const harnesses = globalHarnessNames(rawGlobal, projects);
  const filters = rawGlobal?.targetFilters ?? {};
  const globalHarnesses = harnesses.map((name) => {
    const f = filters[name];
    if (!f) return { name, enabled: true, viaGlob: false, exact: false, emptyExcluded: false, lastInclude: false };
    const inc = f.include ?? [];
    const exc = f.exclude ?? [];
    const enabled = matchesFilter(itemName, f);
    const exact = inc.includes(itemName);
    const viaGlob = enabled && !exact && inc.length > 0;
    const emptyExcluded = inc.length === 0 && exc.includes("*");
    const lastInclude = exact && inc.length === 1 && !exc.includes("*");
    return { name, enabled, viaGlob, exact, emptyExcluded, lastInclude };
  });
  const projectList = [...(projects ?? [])]
    .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")))
    .map((p) => {
      const inc = p.skills?.include ?? [];
      const exc = p.skills?.exclude ?? [];
      const enabled = p.skills != null && matchesFilter(itemName, p.skills);
      const exact = inc.includes(itemName);
      const viaGlob = enabled && !exact && inc.length > 0;
      return { name: p.name, tools: p.targets ?? [], enabled, exact, viaGlob, include: inc, exclude: exc, missing: Boolean(p.missing) };
    });
  const projectHarnesses = projectHarnessNames(rawGlobal, projects, harnesses);
  return { globalHarnesses, projects: projectList, projectHarnesses };
}

export function nextProjectSkillFilter(project, { add = [], remove = [] }) {
  const curInc = [...(project?.skills?.include ?? [])];
  const curExc = [...(project?.skills?.exclude ?? [])];
  let include = [...curInc];
  let exclude = [...curExc];
  if (add.length > 0) {
    if (exclude.includes("*") && include.length === 0) {
      exclude = exclude.filter((x) => x !== "*");
      for (const name of add) {
        exclude = exclude.filter((x) => x !== name);
        if (!include.includes(name)) include.push(name);
      }
    } else {
      for (const name of add) {
        exclude = exclude.filter((x) => x !== name);
        if (include.length > 0 && !include.includes(name)) include.push(name);
        else if (include.length === 0 && curInc.length === 0 && !curExc.length) {
          include.push(name);
        }
      }
    }
  }
  for (const name of remove) {
    if (include.includes(name)) include = include.filter((x) => x !== name);
    else if (!exclude.includes(name) && !exclude.includes("*")) exclude.push(name);
  }
  if (curInc.length > 0 && include.length === 0 && !exclude.includes("*")) {
    exclude = ["*"];
  }
  return { include, exclude };
}

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

/** @param {any} assignments @param {AssignmentDraft | null | undefined} draft */
export function hasAssignmentChanges(assignments, draft) {
  if (!assignments || !draft?.global || !draft?.projects) return false;
  if ((assignments.globalHarnesses ?? []).some((h) => h.enabled !== draft.global.has(h.name))) return true;
  if ((assignments.projects ?? []).some((pr) => pr.enabled !== draft.projects.has(pr.name))) return true;
  return (assignments.projects ?? []).some((pr) => {
    const want = draft.projectTargets?.get(pr.name);
    return want ? !sameSet(want, new Set(pr.tools ?? [])) : false;
  });
}

/** @param {any} assignments @param {AssignmentDraft} draft @param {string} skillName @param {{ on?: string | null, project?: string | null }} [ctx] */
export function planAssignmentChanges(assignments, draft, skillName, { on = null, project = null } = {}) {
  if (!hasAssignmentChanges(assignments, draft)) return null;
  const globalAdd = [], globalRemove = [], clearExcludeStar = [], addExcludeStar = [], projectEdits = [], projectTargetEdits = [];
  for (const h of assignments.globalHarnesses ?? []) {
    const want = draft.global.has(h.name);
    if (want && !h.enabled) {
      globalAdd.push(h.name);
      if (h.emptyExcluded) clearExcludeStar.push(h.name);
    } else if (!want && h.enabled) {
      globalRemove.push({ name: h.name, viaGlob: h.viaGlob });
      if (h.lastInclude) addExcludeStar.push(h.name);
    }
  }
  for (const pr of assignments.projects ?? []) {
    const want = draft.projects.has(pr.name);
    if (want !== pr.enabled) {
      const next = nextProjectSkillFilter({ skills: { include: pr.include, exclude: pr.exclude } }, want ? { add: [skillName] } : { remove: [skillName] });
      projectEdits.push({ projectName: pr.name, include: next.include, exclude: next.exclude });
    }
    const wantTargets = draft.projectTargets?.get(pr.name);
    if (wantTargets && wantTargets.size > 0 && !sameSet(wantTargets, new Set(pr.tools ?? []))) {
      projectTargetEdits.push({ projectName: pr.name, targets: sortHarnesses([...wantTargets]) });
    }
  }
  return {
    op: "applyAssignments",
    on,
    project,
    skillName,
    globalAdd,
    globalRemove,
    clearExcludeStar,
    addExcludeStar,
    projectEdits,
    projectTargetEdits,
  };
}

export function applyOptimisticState({ raw, projects }, req) {
  let nextRaw = raw;
  let nextProjects = projects ?? [];
  const patchTargetFilter = (name, fn) => {
    if (!nextRaw?.global) return;
    const filters = { ...(nextRaw.global.targetFilters ?? {}) };
    const cur = filters[name] ?? { include: [], exclude: [] };
    filters[name] = fn({ include: [...(cur.include ?? [])], exclude: [...(cur.exclude ?? [])] });
    nextRaw = { ...nextRaw, global: { ...nextRaw.global, targetFilters: filters } };
  };
  if (req.op === "projectRemove") {
    nextProjects = nextProjects.filter((p) => p.name !== req.projectName);
  }
  if (req.op === "projectEditSkills") {
    nextProjects = nextProjects.map((p) => (p.name === req.projectName
      ? { ...p, skills: { ...(p.skills ?? {}), include: [...(req.include ?? [])], exclude: [...(req.exclude ?? [])] } }
      : p));
  } else if (req.op === "projectEditTargets") {
    nextProjects = nextProjects.map((p) => (p.name === req.projectName ? { ...p, targets: [...(req.targets ?? [])] } : p));
  } else if (req.op === "projectEditGitExclude") {
    nextProjects = nextProjects.map((p) => (p.name === req.projectName ? { ...p, gitExclude: Boolean(req.gitExclude), gitExcludeOn: Boolean(req.gitExclude) } : p));
  } else if (req.op === "projectEditSkillsMode") {
    nextProjects = nextProjects.map((p) => (p.name === req.projectName
      ? { ...p, skills: { ...(p.skills ?? {}), mode: req.mode || "" } }
      : p));
  } else if (req.op === "projectSetOrigin") {
    nextProjects = nextProjects.map((p) => (p.name === req.projectName ? { ...p, origin: req.shared ? "shared" : "local" } : p));
  } else if (req.op === "globalEditSkills") {
    const clearStar = new Set(req.clearExcludeStar ?? []);
    const addStar = new Set(req.addExcludeStar ?? []);
    for (const target of req.targets ?? []) {
      patchTargetFilter(target, ({ include, exclude }) => {
        if (clearStar.has(target) && (req.add ?? []).length) exclude = exclude.filter((x) => x !== "*");
        for (const name of req.add ?? []) {
          exclude = exclude.filter((x) => x !== name);
          if (!include.includes(name)) include.push(name);
        }
        for (const entry of req.remove ?? []) {
          const skill = typeof entry === "string" ? entry : entry.name;
          if (typeof entry === "object" && entry.viaGlob) {
            if (!exclude.includes(skill)) exclude.push(skill);
          } else {
            include = include.filter((x) => x !== skill);
          }
        }
        if (addStar.has(target) && !exclude.includes("*")) exclude.push("*");
        return { include, exclude };
      });
    }
  } else if (req.op === "applyAssignments") {
    const skill = req.skillName;
    const clearStar = new Set(req.clearExcludeStar ?? []);
    const addStar = new Set(req.addExcludeStar ?? []);
    for (const h of req.globalAdd ?? []) {
      patchTargetFilter(h, ({ include, exclude }) => {
        if (clearStar.has(h)) exclude = exclude.filter((x) => x !== "*");
        exclude = exclude.filter((x) => x !== skill);
        if (!include.includes(skill)) include.push(skill);
        return { include, exclude };
      });
    }
    for (const h of req.globalRemove ?? []) {
      const name = typeof h === "string" ? h : h.name;
      const viaGlob = typeof h === "object" && h.viaGlob;
      patchTargetFilter(name, ({ include, exclude }) => {
        if (viaGlob) { if (!exclude.includes(skill)) exclude.push(skill); }
        else include = include.filter((x) => x !== skill);
        if (addStar.has(name) && !exclude.includes("*")) exclude.push("*");
        return { include, exclude };
      });
    }
    if ((req.projectEdits ?? []).length || (req.projectTargetEdits ?? []).length) {
      const byName = new Map((req.projectEdits ?? []).map((pe) => [pe.projectName, pe]));
      const targetsByName = new Map((req.projectTargetEdits ?? []).map((te) => [te.projectName, te.targets]));
      nextProjects = nextProjects.map((p) => {
        const pe = byName.get(p.name);
        const te = targetsByName.get(p.name);
        if (!pe && !te) return p;
        return {
          ...p,
          ...(pe ? { skills: { ...(p.skills ?? {}), include: [...(pe.include ?? [])], exclude: [...(pe.exclude ?? [])] } } : {}),
          ...(te ? { targets: [...te] } : {}),
        };
      });
    }
  }
  return { raw: nextRaw, projects: nextProjects };
}

export function skillMetaOf(descriptions, item) {
  const raw = descriptions?.[item?.rel] ?? descriptions?.[item?.path] ?? null;
  if (typeof raw === "string") return { description: raw, version: item?.version ?? "" };
  return {
    description: String(raw?.description ?? ""),
    version: String(raw?.version || item?.version || ""),
  };
}

export function projectLibrarySkills(project, rawGlobal, globalItems = [], query = "", descriptions = {}) {
  const targetSet = new Set(projectTargetNames(project));
  const slicedRaw = sliceRawForTargets(rawGlobal, targetSet, project);
  const driftMap = driftFrom(slicedRaw?.diff);
  const q = String(query ?? "").trim().toLowerCase();
  const rows = [];
  for (const rawItem of globalItems ?? []) {
    if (rawItem.scope !== "global" || rawItem.kind !== "skills") continue;
    const item = retargetItemDrift(rawItem, driftMap);
    const meta = skillMetaOf(descriptions, item);
    if (q) {
      const hay = `${item.name} ${item.label} ${item.src} ${meta.description}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const enabled = project?.skills != null && matchesFilter(item.name, project.skills);
    rows.push({ item, enabled, description: meta.description, version: meta.version });
  }
  rows.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.item.label.localeCompare(b.item.label));
  return rows;
}

export function globalLibrarySkills(rawGlobal, globalItems = [], projects = [], query = "", descriptions = {}) {
  const harnesses = globalHarnessNames(rawGlobal, projects);
  const targetSet = new Set(harnesses);
  const slicedRaw = sliceRawForTargets(rawGlobal, targetSet, null);
  const driftMap = driftFrom(slicedRaw?.diff);
  const filters = rawGlobal?.targetFilters ?? {};
  const q = String(query ?? "").trim().toLowerCase();
  const rows = [];
  for (const rawItem of globalItems ?? []) {
    if (rawItem.scope !== "global" || rawItem.kind !== "skills") continue;
    const item = retargetItemDrift(rawItem, driftMap);
    const meta = skillMetaOf(descriptions, item);
    if (q) {
      const hay = `${item.name} ${item.label} ${item.src} ${meta.description}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const activeHarnesses = harnesses.filter((h) => !filters[h] || matchesFilter(item.name, filters[h]));
    rows.push({
      item,
      enabled: activeHarnesses.length > 0,
      activeSet: new Set(activeHarnesses),
      description: meta.description,
      version: meta.version,
    });
  }
  rows.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.item.label.localeCompare(b.item.label));
  return { harnesses, rows, raw: slicedRaw ? { global: slicedRaw } : {} };
}

export function buildFileTree(files = []) {
  const root = { dirs: new Map(), files: [] };
  for (const raw of files ?? []) {
    const rel = String(raw ?? "").replace(/^\/+/, "");
    if (!rel) continue;
    const parts = rel.split("/").filter(Boolean);
    if (!parts.length) continue;
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i];
      const path = parts.slice(0, i + 1).join("/");
      if (!cur.dirs.has(name)) cur.dirs.set(name, { name, path, dirs: new Map(), files: [] });
      cur = cur.dirs.get(name);
    }
    cur.files.push({ name: parts[parts.length - 1], path: rel });
  }
  const walk = (node) => [
    ...[...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name)).map((d) => ({ kind: "dir", name: d.name, path: d.path, children: walk(d) })),
    ...[...node.files].sort((a, b) => a.name.localeCompare(b.name)).map((f) => ({ kind: "file", name: f.name, path: f.path })),
  ];
  return walk(root);
}
