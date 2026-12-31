// @ts-nocheck
import { View, div, svg } from "gpui-kit";
import { Popup, v_flex, h_flex, InputState } from "gpui-base";
import {
  exec, spaces, agents, focused, machines, shared, setShared, theme, window, notify,
  closeOverlay, nextCommand, readTextFile, knownAgents, props as blockProps,
} from "herdr";
import { SKILLSHARE_OVERLAY_KEY } from "../lib/keys.js";
import { NOT_RUN, DETECTED_SOURCES } from "./scripts.js";
import {
  SCOPES, parseJSON, sourceLine, buildItems, shownRows, endedRequests, afterRead, afterChecks,
  rowState, previewTargets, eligibleTargets, targetList, needsLook, filterItems, counts, resourceProgress,
} from "./model.js";
import {
  statusFields, opPolicy, applyOptimisticState,
  matchRegisteredProject, summarizeRegisteredProject, unregisteredDetectedProjects,
  overviewMatrix, projectHarnessNames, globalSkillsView, skillAssignments,
  skillMetaOf, projectLibrarySkills, globalLibrarySkills,
} from "./project-model.js";
import { createRunner, withShell } from "./jobs.js";
import { createChannel } from "./channel.js";
import { operate } from "./operations.js";
import { findProject, loadProjects, loadDetectedProjects, loadSkillDescriptions, loadResources, loadChecks, loadMachine } from "./loader.js";
import { dualSurfaces } from "../lib/surfaces.js";
import { openPointerPopup } from "../lib/popup.js";
import {
  RADIUS, TEXT, button, dot, floating, iconButton, menuHeight, menuRow, navRow, row, segments, spinner, stop, tint,
  toolbarCapsule, windowFrame, windowLights,
} from "../lib/ui.js";
import {
  TALL, mono, setKnownPrograms, glyphPath, icon, navIcon, openDialog, line, plural,
} from "./shared-ui.js";
import { createDetailMethods } from "./detail.js";
import { createDialogMethods } from "./dialogs.js";
import { createOverviewMethods } from "./views/overview.js";
import { createGlobalMethods } from "./views/global.js";
import { createLibraryMethods } from "./views/library.js";
import { createProjectMethods } from "./views/projects.js";
import { createMachineMethods } from "./views/machines.js";

export { SKILLSHARE_OVERLAY_KEY };

const RECENT = "skillshare.recent.v1";
const IN_SYNC_VIEW = "skillshare.inSyncView.v1";
const SKILLSHARE_STATE_KEY = "tendr.skillshare.state";
const VALID_VIEWS = new Set(["overview", "global", "library", "machines", "projects"]);
const POLL = 60000, FULL_POLL = 5 * 60 * 1000, CHECK_EVERY = 10 * 60 * 1000, MACHINES_POLL = 60000, NOTICE_MS = 4000, PROBLEM_MS = 8000;
const hostKey = (on) => on ?? "";
const HOST_STATES = new Map();
const noticeTtl = (n) => (n.kind === "warn" || n.kind === "error" ? PROBLEM_MS : NOTICE_MS);
const expired = (n) => Date.now() - n.at > noticeTtl(n);
const PATHS = 'unset CDPATH; PATH="$HOME/.local/bin:$HOME/go/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH';

const shell = withShell((command, args, on) => exec(command, args, { on }));
const runner = createRunner({
  exec: (script, args, on) => shell(["-c", `${PATHS}\n${script}`, "skillshare-panel", ...args], on)
    .catch((e) => ({ code: NOT_RUN, stdout: "", stderr: String(e.message ?? e) })),
  readText: (path, on) => readTextFile(path, { on }),
});
const { sh } = runner;

const channel = createChannel({ get: (k) => shared(k), set: (k, v) => setShared(k, v) });
const request = (op) => channel.request(op);

const machineIO = (cx, { lock, session } = {}) => {
  const held = lock !== undefined, touch = () => { if (held) channel.touch(lock); };
  const io = session ?? runner.session();
  return {
    sh: (...a) => { touch(); return io.sh(...a); },
    run: (...a) => { touch(); return io.run(...a); },
    job: (args, opt) => { touch(); return io.job(args, { ...opt, sleep: (ms) => { touch(); return cx.sleep(ms); } }); },
  };
};

const later = (cx, fn) => cx.spawn(async (cx) => { await cx.sleep(0); return fn(cx); });

const activeSpace = () => spaces().find((s) => s.active) ?? null;

function memo(fn) {
  let prev = null, value;
  return (...args) => {
    if (prev && prev.length === args.length && prev.every((v, i) => v === args[i])) return value;
    prev = args;
    value = fn(...args);
    return value;
  };
}

export default class Skillshare extends View {
  init(p, cx) {
    const bp = p ?? blockProps() ?? {};
    this.role = bp.role ?? "panel";
    this.overlayId = bp.overlay ?? blockProps()?.overlay ?? null;
    this.closed = false;
    this.handle = cx.focus_handle();
    cx.spawn(async (cx) => { try { setKnownPrograms(await knownAgents()); cx.notify(); } catch {} });
    if (this.role !== "panel") return this.initDialog(cx);
    if (this.overlayId) setShared(SKILLSHARE_OVERLAY_KEY, this.overlayId);

    const saved = shared(SKILLSHARE_STATE_KEY);
    const hasSaved = Boolean(saved && typeof saved === "object");
    this.selectedHost = hasSaved && "host" in saved ? (saved.host ?? null) : (activeSpace()?.machine ?? null);
    this.view = hasSaved && VALID_VIEWS.has(saved.view) ? saved.view : "overview";
    this.savedProject = hasSaved && typeof saved.project === "string" ? saved.project : null;
    this.knownCapableHosts = Array.isArray(saved?.capableHosts) ? saved.capableHosts : null;
    this.hostMenuOpen = false;
    this.overHostButton = false;
    this.scope = "all";
    this.kind = "skills";
    this.globalHarness = "all";
    this.query = "";
    this.expanded = new Set();
    this.pending = [];
    this.ioSession = runner.session();
    this.shownNotice = null;
    this.nextRequest = channel.listen();
    this.lastAgent = null;
    this.machines = {};
    this.machinesAt = 0;
    this.version = null;
    this.token = 0;
    this.ctx = null;
    this.statusWakeToken = 0;
    this.statusWakeAt = 0;
    this.resetContextState();
    if (!hasSaved) this.persistPosition();

    this.filter = InputState.new({ placeholder: "Filter skills…" });
    this.filter.on("change", (_e, cx) => { this.query = this.filter.value(); cx.notify(); });

    const hidden = () => Boolean(this.closed);
    cx.timer.every(POLL, (cx) => {
      if (hidden() || window()?.active === false) return;
      if (this.busyAt(this.ctx?.on) || this.hostState(this.ctx?.on).queue.length) return;
      const fullDue = !this.loadedAt || Date.now() - this.loadedAt >= FULL_POLL;
      if (!fullDue && !this.project) this.refreshLight(cx);
      else this.refresh(cx, false);
    });
    cx.timer.every(MACHINES_POLL, (cx) => { if (this.view === "machines" && !hidden() && window()?.active !== false) this.loadMachines(cx); });
    cx.spawn(async (cx) => { for (;;) { if ((await nextCommand()) === "focus") this.handle.focus(); cx.notify(); } });
    later(cx, (cx) => { if (!hidden() && !this.machinesAt && !this.machinesLoading) this.loadMachines(cx); });
  }

  scheduleStatusWake(cx, targetAt) {
    if (this.closed || !cx?.spawn || !targetAt) return;
    if (this.statusWakeAt && this.statusWakeAt <= targetAt) return;
    const delay = Math.max(50, targetAt - Date.now());
    const token = ++this.statusWakeToken;
    this.statusWakeAt = targetAt;
    cx.spawn(async (wakeCx) => {
      await wakeCx.sleep(delay);
      if (this.closed || this.statusWakeToken !== token) return;
      this.statusWakeAt = 0;
      const n = channel.notice();
      if (n && this.noticeExpired(n) && this.shownNotice !== n.at) this.shownNotice = n.at;
      if (this.copiedNoticeText && Date.now() - this.copiedNoticeAt >= 1500) this.copiedNoticeText = null;
      wakeCx.notify();
    });
  }

  resetContextState() {
    this.snapshotRaw = {};
    this.snapshotProjects = [];
    this.raw = {};
    this.items = [];
    this.loadedAt = 0;
    this.readSeq = 0;
    this.appliedReadSeq = 0;
    this.projectKnown = false;
    this.checks = {};
    this.checkKey = null;
    this.git = null;
    this.project = null;
    this.projects = [];
    this.detectedProjects = [];
    this.descriptions = {};
    this.matchedProject = null;
    this.selectedProject = null;
    this.selectedDetected = null;
    this.copiedNoticeText = null;
    this.copiedNoticeAt = 0;
    this.hoveringNotice = false;
    this.noticeHoldUntil = 0;
    this.skillOrder = new Map();
    this.hoveredDetected = null;
    this.loading = false;
    this.lightLoading = false;
    this.refreshQueued = false;
    this.refreshQueuedNetwork = false;
    this.error = null;
    this.initSelectors();
  }

  hostState(on = this.ctx?.on ?? null) {
    const key = hostKey(on);
    let st = HOST_STATES.get(key);
    if (!st) {
      st = { queue: [], stopped: null, forceSync: null, checkedAt: 0 };
      HOST_STATES.set(key, st);
    }
    return st;
  }

  clearSearch() {
    if (!this.query) return;
    this.query = "";
    this.filter?.set_value?.("");
  }

  persistPosition() {
    setShared(SKILLSHARE_STATE_KEY, {
      host: this.selectedHost ?? null,
      view: this.view ?? "overview",
      project: this.selectedProject ?? this.savedProject ?? null,
      ...(Array.isArray(this.knownCapableHosts) ? { capableHosts: this.knownCapableHosts } : {}),
    });
  }

  selectHost(nextOn, cx) {
    const target = nextOn ?? null;
    this.hostMenuOpen = false;
    this.overHostButton = false;
    if (target === (this.selectedHost ?? null)) {
      cx.notify();
      return;
    }
    this.selectedHost = target;
    this.savedProject = null;
    this.selectedProject = null;
    this.selectedDetected = null;
    this.clearSearch();
    this.skillOrder?.clear();
    this.persistPosition();
    cx.notify();
  }

  availableHosts() {
    const machineList = machines() ?? [];
    const machineMap = new Map(machineList.map((m) => [m.name, m]));
    const probed = Object.values(this.machines ?? {});
    const probedCapable = probed
      .filter((m) => !m.checking && !m.unavailable && !m.missing && !m.error)
      .map((m) => m.on ?? null);
    const hasLocal = probedCapable.includes(null)
      || (this.selectedHost ?? null) === null
      || (!this.machinesAt && Array.isArray(this.knownCapableHosts) && this.knownCapableHosts.includes(""));
    const remotes = new Set();
    for (const on of probedCapable) {
      if (on) remotes.add(on);
    }
    if (!this.machinesAt && Array.isArray(this.knownCapableHosts)) {
      for (const key of this.knownCapableHosts) {
        if (!key) continue;
        const p = this.machines?.[key];
        if (p && (p.unavailable || p.missing || p.error)) continue;
        if (machineMap.get(key)?.layout === "unavailable") continue;
        remotes.add(key);
      }
    }
    if (this.selectedHost) remotes.add(this.selectedHost);
    const sorted = [...remotes].filter((on) => {
      if (on === this.selectedHost) return true;
      if (machineMap.get(on)?.layout === "unavailable") return false;
      const p = this.machines?.[on];
      return !(p && (p.unavailable || p.missing || p.error));
    }).sort((a, b) => a.localeCompare(b));
    return hasLocal ? [null, ...sorted] : sorted;
  }

  navigateTo(view, cx, { project = undefined, detected = null, globalHarness = undefined, resetMachines = false } = {}) {
    this.clearSearch();
    this.skillOrder?.clear();
    this.hostMenuOpen = false;
    this.selectedDetected = detected;
    if (project !== undefined) {
      this.selectedProject = project;
      this.savedProject = project;
    }
    if (globalHarness !== undefined) this.globalHarness = globalHarness;
    if (resetMachines) this.machinesAt = 0;
    this.view = view;
    this.persistPosition();
    cx.notify();
  }

  recomputeDisplay() {
    const on = this.ctx?.on ?? null;
    let state = {
      raw: this.snapshotRaw ?? this.raw ?? {},
      projects: this.snapshotProjects ?? this.projects ?? [],
    };
    const active = (this.pending ?? []).filter((r) => !r.ended && (r.on ?? null) === on);
    const queued = this.hostState(on).queue;
    for (const req of [...active, ...queued]) {
      state = applyOptimisticState(state, req);
    }
    this.raw = state.raw;
    this.projects = state.projects;
  }

  initSelectors() {
    this._selectProjectData = memo((g, items, ps, detectedRaw, matchedName) => {
      const list = [...ps].sort((a, b) => {
        if (a.name === matchedName) return -1;
        if (b.name === matchedName) return 1;
        if (Boolean(a.missing) !== Boolean(b.missing)) return a.missing ? 1 : -1;
        return String(a.name ?? "").localeCompare(String(b.name ?? ""));
      });
      const summaries = new Map(list.map((p) => [p.name, summarizeRegisteredProject(p, g, items)]));
      const detected = unregisteredDetectedProjects(detectedRaw, ps);
      const availableHarnesses = projectHarnessNames(g, ps);
      return { list, summaries, detected, availableHarnesses };
    });
    this._selectOverview = memo((g, items, ps, matchedName) => overviewMatrix(g, items, ps, matchedName));
    this._selectGlobalBase = memo((g, items, ps, gh) => {
      const gv = globalSkillsView(g, items, ps, gh);
      const kc = counts(filterItems(gv.items, { scope: "global", kind: null, query: "" }));
      return { gv, kc };
    });
    this._selectGlobalSkills = memo((g, items, ps, query, descs) => globalLibrarySkills(g, items, ps, query, descs));
    this._selectProjectSkills = memo((selected, g, items, query, descs) => projectLibrarySkills(selected, g, items, query, descs));
  }

  stableOrder(bucket, rows) {
    if (!this.skillOrder) this.skillOrder = new Map();
    if (!this.loadedAt || !rows.length) return rows;
    let order = this.skillOrder.get(bucket);
    if (!order) {
      order = new Map(rows.map((r, i) => [r.item.key, i]));
      this.skillOrder.set(bucket, order);
      return rows;
    }
    return [...rows].sort((a, b) => {
      const ia = order.get(a.item.key), ib = order.get(b.item.key);
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return Number(b.enabled) - Number(a.enabled) || a.item.label.localeCompare(b.item.label);
    });
  }

  close() {
    this.closed = true;
    this.statusWakeToken = (this.statusWakeToken ?? 0) + 1;
    this.releaseFilePreview();
    if (this.overlayId && shared(SKILLSHARE_OVERLAY_KEY) === this.overlayId) {
      setShared(SKILLSHARE_OVERLAY_KEY, null);
    }
  }

  context() {
    const on = this.selectedHost !== undefined ? this.selectedHost : (this.ctx?.on ?? activeSpace()?.machine ?? null);
    const space = activeSpace();
    if (space && (space.machine ?? null) === on) {
      const f = focused();
      const cwd = f?.space === space.id && f?.cwd ? f.cwd : null;
      return { on, folder: cwd ?? space.folder ?? "", spaceFolder: space.folder ?? "", space: space.id, spaceName: space.name };
    }
    return { on, folder: "", spaceFolder: "", space: null, spaceName: "" };
  }

  syncProjectSelection(projects, folder, spaceFolder) {
    const matched = this.project ? null : matchRegisteredProject(projects, [folder, spaceFolder]);
    this.matchedProject = matched;
    if (this.selectedProject && !projects.some((item) => item.name === this.selectedProject)) this.selectedProject = null;
    if (!this.selectedProject && this.savedProject && projects.some((item) => item.name === this.savedProject)) {
      this.selectedProject = this.savedProject;
    }
    if (!this.selectedProject && projects.length) this.selectedProject = matched?.name ?? projects[0]?.name ?? null;
    this.savedProject = this.selectedProject;
  }

  refresh(cx, network) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.loading) {
      this.refreshQueued = true;
      if (network) this.refreshQueuedNetwork = true;
      return;
    }
    this.loading = true;
    const token = this.token, seq = ++this.readSeq, ended = endedRequests(this.pending);
    const hs = this.hostState(ctx.on);
    cx.spawn(async (cx) => {
      try {
        const { on, folder, spaceFolder } = ctx;
        const io = machineIO(cx, { session: this.ioSession });
        const [project, projects, detectedProjects, descriptions] = await Promise.all([
          findProject(io, on, [folder, spaceFolder]),
          loadProjects(io, on, null),
          loadDetectedProjects(io, on, null),
          loadSkillDescriptions(io, on, this.snapshotRaw?.global?.sourcePath ?? this.raw?.global?.sourcePath ?? "", null),
        ]);
        if (token !== this.token || seq < this.appliedReadSeq) return;
        const nextProjects = projects ?? this.snapshotProjects ?? [];
        const refreshing = this.loadedAt && this.project === project;
        this.project = project;
        if (projects !== null) this.snapshotProjects = projects;
        if (detectedProjects !== null) this.detectedProjects = detectedProjects;
        if (descriptions !== null) this.descriptions = descriptions;
        this.projectKnown = true;
        this.syncProjectSelection(nextProjects, folder, spaceFolder);
        const wantCheck = network || Date.now() - hs.checkedAt > CHECK_EVERY || this.checkKey !== `${on}:${project}`;
        const res = await loadResources(io, on, project, network, (partial) => {
          if (token !== this.token || refreshing || seq < this.appliedReadSeq) return;
          this.snapshotRaw = partial.raw; this.git = partial.git; this.version = partial.version ?? this.version; this.error = null;
          this.recomputeDisplay();
          this.rebuild(); cx.notify();
        }, refreshing ? (this.snapshotRaw ?? this.raw) : {});
        if (token !== this.token || seq < this.appliedReadSeq) return;
        this.appliedReadSeq = seq;
        this.snapshotRaw = res.raw; this.git = res.git; this.version = res.version ?? this.version; this.error = null;
        const { pending, late } = afterRead(this.pending, ended, wantCheck);
        this.pending = pending;
        this.recomputeDisplay();
        this.rebuild(); this.loadedAt = Date.now();
        cx.notify();
        if (wantCheck) {
          this.checkKey = `${on}:${project}`; hs.checkedAt = Date.now();
          const checks = await loadChecks(io, on, project);
          if (token !== this.token) return;
          this.checks = checks; this.pending = afterChecks(this.pending, late);
          this.recomputeDisplay();
          this.rebuild(); cx.notify();
        }
      } catch (e) {
        if (token !== this.token) return;
        this.error = String(e?.message ?? e);
        this.pending = afterRead(this.pending, ended, false).pending;
        this.recomputeDisplay();
        this.rebuild(); cx.notify();
      } finally {
        if (token === this.token) {
          this.loading = false;
          const queued = this.refreshQueued;
          const queuedNet = this.refreshQueuedNetwork;
          this.refreshQueued = false;
          this.refreshQueuedNetwork = false;
          if (queued || endedRequests(this.pending).length) this.refresh(cx, queuedNet);
        }
      }
    });
  }

  rebuild() {
    const read = Object.entries(this.raw).flatMap(([scope, r]) => buildItems(scope, { ...r, ...(this.checks[scope] ?? {}) }));
    const queued = this.hostState(this.ctx?.on).queue.map((q) => ({ ...q, _queued: true }));
    this.items = shownRows(read, [...this.pending, ...queued], this.ctx?.on, this.project);
  }

  refreshLight(cx) {
    const ctx = this.ctx;
    if (!ctx || this.loading || this.lightLoading) return;
    this.lightLoading = true;
    const token = this.token, seq = ++this.readSeq;
    const { on, folder, spaceFolder } = ctx;
    cx.spawn(async (cx) => {
      try {
        const io = machineIO(cx, { session: this.ioSession });
        const [projects, statusRes, diffRes] = await Promise.all([
          loadProjects(io, on, null),
          io.run(["status", "--json", "-g"], { on }),
          io.run(["diff", "--json", "-g"], { on }),
        ]);
        if (token !== this.token || seq < this.appliedReadSeq) return;
        if (this.hostState(on).queue.length || this.busyAt(on)) return;
        this.appliedReadSeq = seq;
        if (projects !== null) {
          this.snapshotProjects = projects;
          this.syncProjectSelection(projects, folder, spaceFolder);
        }
        const st = parseJSON(statusRes.stdout);
        const df = parseJSON(diffRes.stdout);
        const baseRaw = this.snapshotRaw ?? this.raw;
        if (baseRaw?.global) {
          const nextGlobal = { ...baseRaw.global };
          const fields = statusRes.code === 0 ? statusFields(st, nextGlobal.sourcePath) : null;
          if (fields) Object.assign(nextGlobal, fields);
          if (diffRes.code === 0 && df) nextGlobal.diff = df;
          this.snapshotRaw = { ...baseRaw, global: nextGlobal };
        }
        this.pending = afterRead(this.pending, endedRequests(this.pending), false).pending;
        this.recomputeDisplay();
        this.rebuild();
        cx.notify();
      } catch {
        if (token === this.token) this.refresh(cx, false);
      } finally {
        if (token === this.token) this.lightLoading = false;
      }
    });
  }

  busyAt(on) { return channel.busyAt(on); }

  blockingBusyAt(on) {
    if (!this.busyAt(on)) return false;
    const active = this.activeOpAt(on);
    if (!active) return true;
    const p = opPolicy(active.op);
    return !(p.quietBusy || (p.light && !p.phase));
  }

  activeOpAt(on) {
    return this.pending.find((r) => !r.ended && (r.on ?? null) === (on ?? null)) ?? null;
  }

  queueLightOp(req) {
    const queue = this.hostState(req.on).queue;
    if (req.op === "update" && req.updates?.length === 1 && !req.updates[0].all) {
      const u = req.updates[0];
      const same = (r) => r.op === "update" && (r.updates ?? []).some((x) => x.kind === u.kind && x.scope === u.scope && (x.all || x.name === u.name));
      if (this.pending.some((r) => !r.ended && (r.on ?? null) === (req.on ?? null) && same(r)) || queue.some(same)) return;
    }
    const keyFn = opPolicy(req.op).coalesce;
    if (keyFn) {
      const key = keyFn(req);
      const idx = queue.findIndex((q) => opPolicy(q.op).coalesce?.(q) === key);
      if (idx >= 0) { queue[idx] = req; return; }
    }
    queue.push(req);
  }

  enqueueOrRun(req, cx) {
    const policy = opPolicy(req.op);
    if ((policy.light || policy.queueable) && channel.busyAt(req.on)) {
      this.queueLightOp(req);
      this.recomputeDisplay();
      this.rebuild();
      cx.notify();
      return;
    }
    this.perform(req, cx);
  }

  perform(req, cx) {
    if (req.op === "show") {
      this.view = "library"; this.kind = "skills";
      if (this.project) this.scope = req.scope;
      this.filter.set_value(req.name); this.query = req.name; this.hostState(this.ctx?.on).checkedAt = 0;
      if (!this.busyAt(this.ctx?.on)) this.refresh(cx, false);
      cx.notify(); return;
    }
    const policy = opPolicy(req.op);
    if (!channel.claim(req.on, "Working…")) {
      if (policy.light || policy.queueable) {
        this.queueLightOp(req);
        this.recomputeDisplay();
        this.rebuild();
        cx.notify(); return;
      }
      if (req.op !== "refresh") notify({ title: "Skills", body: "skillshare is busy on that machine; try again when it finishes", level: "warning" });
      return;
    }
    this.pending.push(req);
    this.recomputeDisplay();
    this.rebuild();
    cx.notify();
    const drop = () => {
      this.pending = this.pending.filter((r) => r !== req);
      if (!this.closed) {
        this.recomputeDisplay();
        this.rebuild();
      }
    };
    cx.spawn(async (opCx) => {
      const step = (text) => { channel.step(req.on, text); if (!this.closed) opCx.notify(); };
      const hs = this.hostState(req.on);
      try {
        const res = await operate(req, { ...machineIO(opCx, { lock: req.on, session: this.ioSession }), step });
        const sameHost = !this.closed && (req.on ?? null) === (this.ctx?.on ?? null);
        if (res.conflict !== undefined) {
          hs.stopped = res.conflict;
          if (res.conflict && sameHost) this.openConflict();
        }
        if (res.overlay && sameHost) openDialog({ width: 620, height: 520, props: { role: "text", ...res.overlay } });
        if (res.machines) this.machinesAt = 0;
        if (sameHost) {
          if (res.projectName) { this.selectedDetected = null; this.selectedProject = res.projectName; }
          if (res.removedProject && this.selectedProject === res.removedProject) this.selectedProject = null;
        }
        hs.forceSync = res.forceSync ?? null;
        if (res.kind === "warn" || res.kind === "error") {
          if (res.forceSync || res.conflict) channel.say(res.kind, res.text);
          else notify({ title: "Skills", body: res.text, level: res.kind === "error" ? "error" : "warning" });
        } else if (res.kind === "done") {
          channel.clearNotice();
        }
        if (res.kind === "error") drop();
      } catch (e) { drop(); throw e; } finally {
        req.ended = true;
        if (policy.resetChecks) hs.checkedAt = 0;
        channel.release(req.on);
        const nextQueued = hs.queue.shift();
        if (nextQueued) {
          this.perform(nextQueued, opCx);
        } else if (!this.closed && (req.on ?? null) === (this.ctx?.on ?? null)) {
          if (policy.light) this.refreshLight(opCx);
          else this.refresh(opCx, false);
        }
        if (!this.closed && this.view === "machines") this.loadMachines(opCx);
        if (!this.closed) opCx.notify();
      }
    }, { owner: null });
  }

  loadMachines(cx) {
    if (this.machinesLoading) return;
    this.machinesLoading = true;
    cx.spawn(async (cx) => {
      try {
        const machineList = machines();
        const machineMap = new Map(machineList.map((m) => [m.name, m]));
        const names = new Set([...machineList.map((m) => m.name), ...spaces().map((sp) => sp.machine)].filter(Boolean));
        const list = [null, ...[...names].sort()];
        for (const k of Object.keys(this.machines)) if (k && !names.has(k)) delete this.machines[k];
        const io = machineIO(cx, { session: this.ioSession });
        await Promise.all(list.map(async (on) => {
          const key = on ?? "";
          const unavailable = on && machineMap.get(on)?.layout === "unavailable";
          if (unavailable) { this.machines[key] = { on, label: on, unavailable: true }; cx.notify(); return; }
          if (!this.machines[key]) this.machines[key] = { on, label: on ?? "Local", here: !on, checking: true };
          try {
            this.machines[key] = await loadMachine(io, on);
          } catch (e) {
            const msg = String(e?.message ?? e);
            const unreachable = Boolean(on) && /can't reach|unreachable|not connected|connection (refused|closed|reset|timed out)|offline|unavailable/i.test(msg);
            this.machines[key] = unreachable
              ? { on, label: on, unavailable: true }
              : { on, label: on ?? "Local", here: !on, error: msg };
          }
          cx.notify();
        }));
        this.machinesAt = Date.now();
        this.knownCapableHosts = Object.values(this.machines)
          .filter((m) => !m.checking && !m.unavailable && !m.missing && !m.error)
          .map((m) => m.on ?? "");
        this.persistPosition();
      } finally { this.machinesLoading = false; cx.notify(); }
    });
  }

  projectData() {
    if (!this._selectProjectData) this.initSelectors();
    return this._selectProjectData(this.raw?.global, this.items, this.projects ?? [], this.detectedProjects ?? [], this.matchedProject?.name ?? null);
  }

  overviewData() {
    if (this.project) return null;
    if (!this._selectOverview) this.initSelectors();
    return this._selectOverview(this.raw?.global, this.items, this.projects ?? [], this.matchedProject?.name ?? null);
  }

  receiver() {
    const list = agents();
    const a = list.find((x) => x.focused);
    if (a) { this.lastAgent = a.address; return a; }
    return list.find((x) => x.address === this.lastAgent) ?? null;
  }

  render(cx) {
    if (this.role !== "panel") return this.renderDialog(cx);
    const t = theme();
    const overlayId = blockProps()?.overlay ?? this.overlayId ?? null;
    if (overlayId) this.overlayId = overlayId;

    const ctx = this.context();
    const prev = this.ctx;
    const hostChanged = Boolean(ctx) !== Boolean(prev) || (ctx && prev && ctx.on !== prev.on);
    const folderChanged = Boolean(ctx && prev && !hostChanged && (ctx.folder !== prev.folder || ctx.spaceFolder !== prev.spaceFolder));
    if (hostChanged) {
      this.ctx = ctx; this.token++;
      this.resetContextState();
      if (ctx) later(cx, (cx) => this.refresh(cx, false));
    } else if (folderChanged) {
      this.ctx = ctx;
      this.syncProjectSelection(this.projects ?? [], ctx.folder, ctx.spaceFolder);
      if (this.project) {
        const token = this.token;
        later(cx, async (checkCx) => {
          const nextProject = await findProject(machineIO(checkCx, { session: this.ioSession }), ctx.on, [ctx.folder, ctx.spaceFolder]);
          if (token === this.token && nextProject !== this.project) this.refresh(checkCx, false);
        });
      }
    }
    const req = this.nextRequest();
    if (req) later(cx, (cx) => this.perform(req, cx));
    else if (ctx && this.hostState(ctx.on).queue.length && !this.busyAt(ctx.on)) {
      later(cx, (cx) => {
        const next = this.hostState(ctx.on).queue.shift();
        if (next) this.perform(next, cx);
      });
    }
    if (this.view === "machines" && !this.machinesAt && !this.machinesLoading) later(cx, (cx) => this.loadMachines(cx));
    this.receiver();

    const s = dualSurfaces(t);
    const hostLabel = ctx ? (ctx.on ?? this.machines?.[""]?.label ?? "Local") : null;
    const closeWindow = (context) => {
      context?.stop_propagation?.();
      this.close();
      if (overlayId) closeOverlay(overlayId);
    };
    const refreshNow = (context) => {
      this.skillOrder?.clear();
      this.refresh(context, true);
      if (this.view === "machines") { this.machinesAt = 0; this.loadMachines(context); }
    };
    const projData = this.projectData();
    const mx = this.overviewData();
    const waitingTargets = targetList(this.raw, this.project ? this.scope : "global", this.items).list.filter((x) => x.n).length;
    const libraryCount = this.items.filter((i) => i.scope === "global" && i.kind === "skills").length;
    const globalCount = mx?.global?.skillCount ?? libraryCount;
    const machinesAttention = Object.values(this.machines).some((m) => !m.missing && !m.unavailable && !m.checking && !m.error && (m.git?.behind || m.drift > 0));
    const nav = this.renderNav(t, s, ctx, {
      overlayId, closeWindow, hostLabel, waitingTargets, globalCount, libraryCount, machinesAttention, projData,
    });
    const pageBody = this.view === "machines"
      ? this.renderMachines(t, s, refreshNow)
      : this.view === "global"
        ? this.renderGlobal(t, ctx, s, refreshNow)
        : this.view === "projects"
          ? this.renderProjects(t, ctx, s, refreshNow)
          : this.view === "library"
            ? this.renderLibrary(t, ctx, s, refreshNow)
            : this.renderOverview(t, ctx, s, refreshNow);

    const statusEl = this.renderStatus(t, s, cx);
    return windowFrame(t, "skillshare")
      .track_focus(this.handle)
      .on_key_down((e, context) => {
        if (e.key !== "escape") return;
        if (this.hostMenuOpen) {
          this.hostMenuOpen = false;
          context.stop_propagation();
          context.notify();
          return;
        }
        if (this.query) {
          this.query = "";
          this.filter?.set_value?.("");
          context.stop_propagation();
          context.notify();
          return;
        }
        if (overlayId) closeWindow(context);
      })
      .child(h_flex().flex_1().min_h(0).min_w(0).w_full().items_stretch()
        .child(nav)
        .child(v_flex().id("skillshare-content").relative().flex_1().min_w(0).h_full().min_h(0).bg(s.canvas)
          .child(pageBody)
          .when(Boolean(statusEl), (el) => el.child(statusEl))));
  }

  renderHostMenu(t, ctx) {
    const current = ctx?.on ?? this.selectedHost ?? null;
    const hosts = this.availableHosts();
    return floating(t, v_flex().id("skillshare-host-menu").w(184).mt(4).p(5))
      .on_mouse_down_out((_e, cx) => {
        if (this.overHostButton) return;
        this.hostMenuOpen = false;
        cx.notify();
      })
      .children(hosts.map((on, idx) => {
        const label = on ?? this.machines?.[""]?.label ?? "Local";
        const key = on ?? "local";
        return menuRow(t, `skillshare-pick-host-${idx}-${key}`, label, (cx) => this.selectHost(on, cx), {
          on: current === on,
        });
      }))
      .when(Boolean(this.machinesLoading && !this.machinesAt), (el) => el.child(
        h_flex().id("skillshare-host-checking").h(24).px(8).gap(6).items_center()
          .text_size(TEXT.tiny).text_color(t.dim)
          .child(spinner(t.dim, 10)).child("Checking machines…"),
      ));
  }

  renderNav(t, s, ctx, { overlayId, closeWindow, hostLabel, waitingTargets, globalCount, libraryCount, machinesAttention, projData }) {
    const { list, summaries, detected } = projData;
    const matchedName = this.matchedProject?.name ?? null;
    const selectedName = (list.find((p) => p.name === this.selectedProject) ?? list[0])?.name ?? null;
    const hostMeta = hostLabel || "Local";
    const topChrome = overlayId
      ? h_flex().id("skillshare-header").h(46).flex_none().pl(16).pr(10).gap(8).items_center()
        .child(windowLights(t, "skillshare-close", Boolean(this.overClose), (hovered, cx) => {
          this.overClose = hovered; cx.notify();
        }, closeWindow, {
          size: 13, gap: 8, emptyBg: s.field, emptyBorder: s.border, label: "Close Skills",
          native: Boolean(blockProps()?.native && window()?.platform === "macos"),
        }))
      : h_flex().id("skillshare-header").h(46).flex_none().px(14).gap(8).items_center()
        .child(div().flex_none().text_size(TEXT.body).font_semibold().text_color(t.foreground).child("Skills"));

    const busy = ctx ? this.blockingBusyAt(ctx.on) : false;
    const progress = resourceProgress(this.raw, this.project ? this.scope : "global");
    const unconfirmed = Boolean(this.error || progress.errors.length || progress.incomplete);
    const overviewSub = busy ? "Syncing…" : waitingTargets > 0 ? `${plural(waitingTargets, "target")} to sync` : unconfirmed ? "Unconfirmed" : this.loadedAt ? "In sync" : "Checking…";
    const hostPicker = Popup.new(
      "skillshare-host-popup",
      h_flex().id("skillshare-host").role("button").h(22).max_w(86).px(7).gap(3).flex_none().items_center()
        .rounded_full().cursor_pointer()
        .bg(this.hostMenuOpen ? s.field : s.rowHover)
        .border_1().border_color(this.hostMenuOpen ? t.accent : s.subtleBorder)
        .text_size(TEXT.tiny).text_color(this.hostMenuOpen ? t.foreground : t.muted)
        .hover((st) => st.bg(s.field).text_color(t.foreground))
        .tooltip("Switch machine")
        .on_hover((hovered) => { this.overHostButton = hovered; })
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.hostMenuOpen = !this.hostMenuOpen;
          if (this.hostMenuOpen && !this.machinesAt && !this.machinesLoading) this.loadMachines(cx);
          cx.notify();
        })
        .child(div().min_w(0).truncate().child(hostMeta))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(10).flex_none().text_color(t.dim)),
    ).when(Boolean(this.hostMenuOpen), (el) => el.content(this.renderHostMenu(t, ctx)));

    const overviewRow = h_flex().id("nav-overview").role("button").aria_selected(this.view === "overview").h(44).flex_none().px(8).gap(8).items_center().rounded(RADIUS.control).cursor_pointer()
      .when(this.view === "overview", (el) => el.bg(s.navActive))
      .when(this.view !== "overview", (el) => el.hover((st) => st.bg(s.navHover)))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => this.navigateTo("overview", cx))
      .child(navIcon(waitingTargets > 0 || unconfirmed ? "nav-overview-warn" : "nav-overview-ok", 26))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(TEXT.body).line_height("16px").font_medium().text_color(t.foreground).child("Overview"))
        .child(div().truncate().text_size(TEXT.tiny).line_height("14px").text_color(waitingTargets > 0 || unconfirmed ? t.blocked : t.muted).child(overviewSub)))
      .child(hostPicker);

    const navItem = (id, label, iconName, active, onClick, right = null, muted = false, extra = null) =>
      navRow(t, s, id, label, navIcon(iconName, 20), active, onClick, { right, muted, extra });

    const projectItems = list.map((p) => {
      const sum = summaries.get(p.name);
      const isActive = this.view === "projects" && !this.selectedDetected && selectedName === p.name;
      const right = h_flex().flex_none().gap(5).items_center()
        .when(sum.drift > 0, (el) => el.child(dot(t.blocked)))
        .child(div().text_size(TEXT.tiny).text_color(sum.drift > 0 ? t.blocked : t.muted).child(String(sum.skills.length)));
      return navItem(`proj-${p.name}`, p.name, p.missing ? "nav-project-missing" : "nav-project", isActive,
        (_e, cx) => this.navigateTo("projects", cx, { project: p.name }),
        right, Boolean(p.missing), p.name === matchedName ? dot(t.accent) : null)
        .on_mouse_down("right", (e, cx) => {
          cx.stop_propagation();
          openPointerPopup({
            mod: "tendr", width: 170, height: menuHeight(p.missing ? 1 : 2),
            props: { view: "skillshare-dialog", role: "projectMenu", on: ctx?.on ?? null, projectName: p.name, shared: p.origin === "shared", missing: Boolean(p.missing), path: p.root || p.path || "" },
          }, e);
        });
    });

    const activeReq = this.activeOpAt(ctx?.on);
    const addTargets = this.defaultProjectTargets();
    const detectedItems = detected.map((d, idx) => {
      const addingThis = Boolean(busy) && activeReq?.op === "projectAdd" && activeReq?.path === d.path;
      const hovered = this.hoveredDetected === d.path;
      const isSelected = this.view === "projects" && this.selectedDetected === d.path;
      const addOne = () => { request({ op: "projectAdd", on: ctx?.on ?? null, path: d.path, title: d.title, targets: addTargets }); };
      const srcLabel = DETECTED_SOURCES[d.source]?.label ?? "";
      return h_flex().id(`det-${idx}`).h(28).flex_none().px(8).gap(6).items_center().rounded(RADIUS.control).cursor_pointer()
        .when(isSelected, (el) => el.bg(s.navActive))
        .when(!isSelected, (el) => el.hover((st) => st.bg(s.navHover)))
        .tooltip(d.path)
        .on_hover((isOver, cx) => {
          if (isOver && this.hoveredDetected !== d.path) { this.hoveredDetected = d.path; cx.notify(); }
          else if (!isOver && this.hoveredDetected === d.path) { this.hoveredDetected = null; cx.notify(); }
        })
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { this.selectedDetected = d.path; this.view = "projects"; cx.notify(); })
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small)
          .text_color(isSelected ? t.foreground : t.muted)
          .when(isSelected, (el) => el.font_semibold())
          .child(d.title))
        .children(addingThis
          ? [spinner(t.muted)]
          : (hovered || isSelected) && !busy
            ? [iconButton(t, `det-add-${idx}`, glyphPath("plus"), "Add", addOne, { size: 20 })]
            : srcLabel
              ? [div().flex_none().text_size(TEXT.tiny).text_color(t.dim).child(srcLabel)]
              : []);
    });

    const footer = this.renderFooter(t, s, ctx);
    return v_flex().id("skillshare-nav").w(212).flex_none().h_full().min_h(0).bg(s.rail).border_r(1).border_color(s.subtleBorder)
      .child(topChrome)
      .child(v_flex().id("skillshare-nav-scroll").flex_1().min_h(0).px(10).pt(4).pb(10).gap(2).overflow_y_scrollbar()
        .child(overviewRow)
        .child(div().h(10).flex_none())
        .child(navItem("nav-global", "Global", "nav-global", this.view === "global",
          (_e, cx) => this.navigateTo("global", cx, { globalHarness: "all" }),
          div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(String(globalCount))))
        .child(navItem("nav-library", "Library", "nav-library", this.view === "library",
          (_e, cx) => this.navigateTo("library", cx),
          div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(String(libraryCount))))
        .child(navItem("nav-machines", "Machines", "nav-machines", this.view === "machines",
          (_e, cx) => this.navigateTo("machines", cx, { resetMachines: true }),
          machinesAttention ? dot(t.blocked) : null))
        .child(div().h(12).flex_none())
        .child(div().px(8).pb(4).text_size(TEXT.tiny).font_semibold().text_color(t.muted).child("Projects"))
        .children(projectItems.length ? projectItems : [div().px(8).py(4).text_size(TEXT.tiny).text_color(t.dim).child("No projects yet")])
        .when(detectedItems.length > 0, (el) => el
          .child(div().h(10).flex_none())
          .child(div().px(8).pb(4).text_size(TEXT.tiny).font_semibold().text_color(t.muted).child("Detected"))
          .children(detectedItems)))
      .when(Boolean(footer), (el) => el.child(footer));
  }

  pageHeader(t, title, { sub = null, badges = [], right = [], capsule = [], s = dualSurfaces(t), refreshNow = null } = {}) {
    const bar = toolbarCapsule(s, capsule.filter(Boolean));
    return h_flex().id("skillshare-page-header").h(50).flex_none().px(24).gap(8).items_center()
      .child(div().min_w(0).truncate().text_size(TEXT.title).font_semibold().text_color(t.foreground).child(title))
      .children(badges.filter(Boolean))
      .when(Boolean(sub), (el) => el.child(div().min_w(0).truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(sub)))
      .when(Boolean(refreshNow), (el) => el.child(iconButton(
        t,
        "skillshare-refresh",
        this.loading ? spinner(t.muted, 13) : "mods/tendr/icons/refresh.svg",
        "Refresh",
        refreshNow,
        { size: 24 },
      )))
      .child(div().flex_1())
      .children(right.filter(Boolean))
      .when(Boolean(bar), (el) => el.child(bar));
  }

  activeRegisteredProject() {
    if (this.project) return null;
    const list = this.projects ?? [];
    if (this.selectedProject) return list.find((p) => p.name === this.selectedProject) ?? null;
    return this.matchedProject ?? null;
  }

  defaultProjectTargets() {
    return ["agents"];
  }

  scopeSwitch(t) {
    if (!this.project && !this.activeRegisteredProject()) return div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(this.projectKnown ? "Global" : "");
    return segments(t, "scope", SCOPES, this.scope, (k, cx) => { this.scope = k; cx.notify(); }, { pill: true });
  }

  skillDesc(item) {
    return skillMetaOf(this.descriptions, item).description || rowState(item, false);
  }

  itemMark(t, item) {
    const color = needsLook(item) || item.diagnostic ? t.blocked : { update: t.accent, sync: t.blocked, missing: t.ansi1, off: t.muted }[item.state] ?? null;
    return color ? dot(color, 6, item.state === "missing" || item.state === "off") : null;
  }

  readFirstRow(t, item, ctx, keyPrefix = "rf") {
    return line(t, `row-${keyPrefix}:${item.key}`, this.itemMark(t, item), item.label, this.skillDesc(item),
      () => this.openPreview(item, ctx), null, item.state === "off");
  }

  row(t, item, showScope, ctx) {
    const canUpdate = item.state === "update" && (item.kind === "skills" || item.kind === "agents");
    const updating = item.doing === "updating" || item.doing === "queued";
    const update = canUpdate
      ? updating
        ? button(t, `update-${item.key}`, item.doing === "queued" ? "Queued" : "Updating…", () => {}, { small: true, icon: spinner(t.muted, 11), disabled: true })
        : button(t, `update-${item.key}`, "Update", (_cx) => {
          this.enqueueOrRun({ op: "update", on: ctx.on, project: this.project, updates: [{ kind: item.kind, scope: item.scope, name: item.update, label: item.label }] }, _cx);
        }, { small: true })
      : null;
    const subItem = updating ? { ...item, doing: null } : item;
    return line(t, `row-${item.key}`, this.itemMark(t, item), item.notice ? item.reason || item.label : item.label,
      [item.notice ? null : item.root, rowState(subItem, showScope)].filter(Boolean).join(" · "), () => this.openPreview(item, ctx), update, item.state === "off");
  }

  openPreview(item, ctx) {
    try {
      const a = this.receiver();
      const meta = skillMetaOf(this.descriptions, item);
      const assignments = item.kind === "skills" && item.scope === "global"
        ? skillAssignments(item.name, this.raw?.global, this.projects ?? [])
        : null;
      openDialog({
        width: 820, height: 580,
        props: {
          role: "preview", item, on: ctx.on, project: this.project,
          targets: previewTargets(item, eligibleTargets(item, this.raw[item.scope])),
          assignments, description: meta.description, version: meta.version,
          mcpPath: this.raw[item.scope]?.mcp?.sourcePath ?? null,
          busy: Boolean(this.busyAt(ctx.on)),
          agent: a ? { address: a.address, name: a.program?.name ?? "the agent" } : null,
        },
      });
    } catch (e) { notify({ title: "Skills", body: `Preview could not open: ${e?.message ?? e}`, level: "error" }); }
  }

  updateAll(items, ctx, cx = null) {
    const seen = new Set(), updates = [];
    for (const i of items) {
      const k = `${i.kind}:${i.scope}`;
      if (i.kind !== "skills" && i.kind !== "agents") continue;
      if (!seen.has(k)) { seen.add(k); updates.push({ kind: i.kind, scope: i.scope, all: true }); }
    }
    const req = { op: "update", on: ctx.on, project: this.project, updates };
    if (cx) this.enqueueOrRun(req, cx);
    else request(req);
  }

  openInstall(ctx, opts = {}) {
    const a = this.receiver();
    const librarySkills = this.items
      .filter((i) => i.scope === "global" && i.kind === "skills")
      .map((i) => ({ name: i.name, label: i.label, src: i.src, desc: skillMetaOf(this.descriptions, i).description }))
      .sort((x, y) => x.label.localeCompare(y.label));
    openDialog({
      width: 520, height: 520,
      props: {
        role: "install", on: ctx.on, project: this.project,
        scope: this.project && this.scope !== "global" ? "project" : "global",
        dest: opts.dest ?? null, librarySkills,
        targetFilters: this.raw?.global?.targetFilters ?? {},
        agent: a ? { address: a.address, name: a.program?.name ?? "the agent" } : null,
        existing: Object.fromEntries(["project", "global"].map((sc) => [sc, this.items.filter((i) => i.scope === sc && i.kind === "skills").map((i) => i.label)])),
      },
    });
  }

  noticeExpired(n) {
    if (this.hoveringNotice) return false;
    if (n?.kind === "warn" && this.hostState().forceSync) return false;
    if (this.noticeHoldUntil && Date.now() < this.noticeHoldUntil) return false;
    return expired(n);
  }

  renderStatus(t, s = dualSurfaces(t), cx = null) {
    const bar = this.statusBar(t, s, cx);
    if (!bar) return null;
    return div().id("status").absolute().bottom(12).left(24).right(24).child(bar);
  }

  noticeCard(t, s, text, accent, actions = []) {
    const copied = Boolean(this.copiedNoticeText === text && Date.now() - this.copiedNoticeAt < 2000);
    const borderCol = tint(copied ? t.ansi2 : accent, "44");
    return h_flex().id("notice").h(38).px(14).gap(10).items_center().rounded(RADIUS.card)
      .bg(s.card).border_1().border_color(borderCol).shadow_lg()
      .cursor_pointer().hover((st) => st.bg(s.rowHover))
      .transition("opacity", { duration: 140, easing: "ease-out" })
      .on_hover((hovered, hoverCx) => {
        this.hoveringNotice = Boolean(hovered);
        if (!hovered) {
          this.noticeHoldUntil = Date.now() + 2500;
          this.scheduleStatusWake(hoverCx, this.noticeHoldUntil + 50);
        }
        hoverCx.notify();
      })
      .on_mouse_down("left", stop)
      .on_click((_e, clickCx) => {
        try { clickCx.write_to_clipboard(text); } catch {}
        this.copiedNoticeText = text;
        this.copiedNoticeAt = Date.now();
        this.scheduleStatusWake(clickCx, this.copiedNoticeAt + 1500);
        clickCx.notify();
      })
      .child(icon(copied ? "check" : "alert", 14, copied ? t.ansi2 : accent))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(copied ? t.ansi2 : t.foreground).child(copied ? "Copied" : text))
      .children(actions.filter(Boolean));
  }

  statusBar(t, s = dualSurfaces(t), cx = null) {
    const n = channel.notice(), busy = channel.busyText();
    const activeOps = this.pending.filter((r) => !r.ended);
    const onlyQuietOp = activeOps.length > 0 && activeOps.every((r) => {
      const p = opPolicy(r.op);
      return p.quietBusy || (p.light && !p.phase);
    });
    if (busy && !onlyQuietOp) {
      return h_flex().id("status-busy").h(38).px(14).gap(9).items_center().rounded(RADIUS.card)
        .bg(s.card).border_1().border_color(s.border).shadow_lg()
        .text_size(TEXT.small).text_color(t.muted)
        .child(spinner(t.muted, 13))
        .child(div().flex_1().min_w(0).truncate().child(busy));
    }
    const hs = this.hostState();
    if (!n || this.noticeExpired(n) || (n.kind !== "warn" && n.kind !== "error")) {
      if (hs.stopped) {
        return this.noticeCard(t, s, "Pull stopped · same files changed", t.ansi1, [
          button(t, "review", "Review conflicts", () => this.openConflict(), { small: true, pill: true }),
        ]);
      }
      return null;
    }
    const force = n.kind === "warn" ? hs.forceSync : null;
    if (!this.hoveringNotice && !force && cx) {
      const expireAt = Math.max(n.at + noticeTtl(n), this.noticeHoldUntil || 0);
      this.scheduleStatusWake(cx, expireAt + 50);
    }
    const clearNotice = () => {
      hs.forceSync = null;
      this.hoveringNotice = false;
      this.noticeHoldUntil = 0;
    };
    return this.noticeCard(t, s, n.text, n.kind === "error" ? t.ansi1 : t.blocked, [
      force ? button(t, "force-sync", "Force sync", () => { clearNotice(); request(force); }, { small: true, pill: true }) : null,
      iconButton(t, "notice-x", glyphPath("close"), "Dismiss", () => { clearNotice(); this.copiedNoticeText = null; channel.clearNotice(); }, { size: 20 }),
    ]);
  }

  openConflict() {
    const c = this.hostState().stopped;
    if (!c) return;
    openDialog({
      modal: true, width: 820, height: Math.min(760, 300 + c.files.length * 260),
      props: { role: "conflict", on: c.on, repo: c.repo, files: c.files, previews: c.previews, push: c.push },
    });
  }

  syncBoth() {
    const ctx = this.ctx;
    openDialog({ width: 460, height: 360, props: { role: "syncboth", on: ctx?.on ?? null, repo: this.git?.top ?? null, git: this.git } });
  }

  renderFooter(t, s = dualSurfaces(t), ctx = null) {
    if (!this.git?.repo && !this.git?.error) return null;
    const ln = sourceLine(this.git);
    const color = ln.warn ? t.blocked : t.muted;
    return h_flex().h(38).flex_none().px(8).gap(6).items_center().border_t(1).border_color(s.subtleBorder)
      .child(row(t, "source").flex_1().min_w(0).text_size(TEXT.tiny).text_color(color).on_mouse_down("left", stop)
        .on_click(() => openDialog({ width: 480, height: 520, props: { role: "source", on: ctx?.on ?? null, git: this.git } }))
        .child(icon("git", 13, color)).child(div().min_w(0).truncate().child(ln.text)))
      .children([this.git?.repo && this.git.upstream
        ? (this.busyAt(this.ctx?.on) ? iconButton(t, "both", glyphPath("both"), "Working…", () => {}, { size: 22 })
          : iconButton(t, "both", glyphPath("both"), "Sync both ways", () => this.syncBoth(), { size: 22 }))
        : null].filter(Boolean));
  }
}

Object.assign(
  Skillshare.prototype,
  createDetailMethods({ machineIO, request }),
  createDialogMethods({ channel, machineIO, sh, request, RECENT }),
  createOverviewMethods({ channel, request }),
  createGlobalMethods({ request }),
  createLibraryMethods({ request, IN_SYNC_VIEW }),
  createProjectMethods({ request }),
  createMachineMethods({ channel, request }),
);

export function initSkillshare(view, cx) {
  const inst = new Skillshare();
  view._skillshare = inst;
  inst.init({ role: "panel", ...(blockProps() || {}) }, cx);
}

export function renderSkillshare(view, cx) {
  if (!view._skillshare) initSkillshare(view, cx);
  return view._skillshare.render(cx);
}

export function closeSkillshare(view) {
  view._skillshare?.close();
}

export function initSkillshareDialog(view, cx) {
  const inst = new Skillshare();
  view._skillshare = inst;
  inst.init(blockProps() || {}, cx);
}

export function renderSkillshareDialog(view, cx) {
  if (!view._skillshare) initSkillshareDialog(view, cx);
  return view._skillshare.render(cx);
}

export function closeSkillshareDialog(view) {
  view._skillshare?.close();
}
