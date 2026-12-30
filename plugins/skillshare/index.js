// @ts-nocheck
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, HoverCard } from "gpui-base";
import {
  exec, spaces, agents, focused, machines, shared, setShared, theme,
  closeOverlay, nextCommand, readTextFile, knownAgents, props as blockProps,
} from "herdr";
import { NOT_RUN, DETECTED_SOURCES } from "./scripts.js";
import {
  KINDS, SCOPES,
  parseJSON, sourceLine, buildItems, shownRows, endedRequests, afterRead, afterChecks,
  rowState, previewTargets, eligibleTargets, targetList, waitsForSync, needsLook, syncScopes,
  overviewAnswer, resourceProgress, remoteLine, waitingNames, mapLanes, needsBothWays,
  filterItems, groupItems, sourceGroups, counts, newerVersion, ago,
} from "./model.js";
import {
  statusFields, opPolicy, applyOptimisticState,
  matchRegisteredProject, summarizeRegisteredProject, unregisteredDetectedProjects,
  overviewMatrix, projectHarnessNames, globalSkillsView, skillAssignments, nextProjectSkillFilter,
  skillMetaOf, projectLibrarySkills, globalLibrarySkills, sortHarnesses,
} from "./project-model.js";
import { createRunner, withShell } from "./jobs.js";
import { createChannel } from "./channel.js";
import { operate } from "./operations.js";
import { findProject, loadProjects, loadDetectedProjects, loadSkillDescriptions, loadResources, loadChecks, loadMachine } from "./loader.js";
import { dualSurfaces } from "../lib/surfaces.js";
import { openPointerPopup } from "../lib/popup.js";
import {
  RADIUS, TEXT, CLEAR, button, dot, field, floating, iconButton, menuHeight, row, segments, spinner, stop, tag, tint, toggle,
  separatedRows, surfaceCard, surfaceGroup, sectionAction, toolbarCapsule, capsuleItem, windowFrame,
} from "../lib/ui.js";
import {
  TALL, PULSE, MAP_INSET, mono, setKnownPrograms, agentIcon, glyphPath, icon, navIcon,
  syncLine, bone, mapLane, openDialog, line, skeleton, note, plural,
} from "./shared-ui.js";
import { createDetailMethods } from "./detail.js";
import { createDialogMethods } from "./dialogs.js";

export const SKILLSHARE_OVERLAY_KEY = "tendr.skillshareOverlay";
const RECENT = "skillshare.recent.v1";
const IN_SYNC_VIEW = "skillshare.inSyncView.v1";
const POLL = 20000, CHECK_EVERY = 10 * 60 * 1000, MACHINES_POLL = 60000, NOTICE_MS = 4000, PROBLEM_MS = 8000;
const expired = (n) => Date.now() - n.at > (n.kind === "warn" || n.kind === "error" ? PROBLEM_MS : NOTICE_MS);
const PATHS = 'PATH="$HOME/.local/bin:$HOME/go/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH';

const shell = withShell((command, args, on) => exec(command, args, { on }));
const runner = createRunner({
  exec: (script, args, on) => shell(["-c", `${PATHS}\n${script}`, "skillshare-panel", ...args], on)
    .catch((e) => ({ code: NOT_RUN, stdout: "", stderr: String(e.message ?? e) })),
  readText: (path, on) => readTextFile(path, { on }),
});
const { sh } = runner;

const channel = createChannel({ get: (k) => shared(k), set: (k, v) => setShared(k, v) });
const request = (op) => channel.request(op);

const machineIO = (cx, { lock } = {}) => {
  const held = lock !== undefined, touch = () => { if (held) channel.touch(lock); };
  const io = runner.session();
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
    cx.spawn(async (cx) => { try { setKnownPrograms(await knownAgents()); cx.notify(); } catch {  } });
    if (this.role !== "panel") return this.initDialog(cx);
    if (this.overlayId) setShared(SKILLSHARE_OVERLAY_KEY, this.overlayId);

    this.view = "overview";
    this.scope = "all";
    this.kind = "skills";
    this.globalHarness = "all";
    this.query = "";
    this.expanded = new Set();
    this.pending = [];
    this.shownNotice = null;
    this.nextRequest = channel.listen();
    this.lastAgent = null;
    this.machines = {};
    this.machinesAt = 0;
    this.version = null;
    this.token = 0;
    this.ctxKey = null;
    this.ctx = null;
    this.resetContextState();

    this.filter = InputState.new({ placeholder: "Filter skills…" });
    this.filter.on("change", (_e, cx) => { this.query = this.filter.value(); cx.notify(); });

    const hidden = () => Boolean(this.closed);
    cx.timer.every(POLL, (cx) => {
      if (hidden()) return;
      if (!this.busyAt(this.ctx?.on)) this.refresh(cx, false);
    });
    cx.timer.every(1000, (cx) => {
      if (hidden()) return;
      const n = channel.notice();
      if (n && this.noticeExpired(n) && this.shownNotice !== n.at) { this.shownNotice = n.at; cx.notify(); }
      if (this.copiedNoticeText && Date.now() - this.copiedNoticeAt >= 1500) { this.copiedNoticeText = null; cx.notify(); }
    });
    cx.timer.every(MACHINES_POLL, (cx) => { if (this.view === "machines" && !hidden()) this.loadMachines(cx); });
    cx.spawn(async (cx) => { for (;;) { if ((await nextCommand()) === "focus") this.handle.focus(); cx.notify(); } });
  }

  resetContextState() {
    this.raw = {};
    this.items = [];
    this.loadedAt = 0;
    this.projectKnown = false;
    this.checks = {};
    this.checkKey = null;
    this.checkedAt = 0;
    this.git = null;
    this.project = null;
    this.projects = [];
    this.detectedProjects = [];
    this.descriptions = {};
    this.matchedProject = null;
    this.selectedProject = null;
    this.selectedDetected = null;
    this.forceSync = null;
    this.copiedNoticeText = null;
    this.copiedNoticeAt = 0;
    this.hoveringNotice = false;
    this.noticeHoldUntil = 0;
    this.skillOrder = new Map();
    this.hoveredRow = null;
    this.hoveredDetected = null;
    this.opQueue = [];
    this.loading = false;
    this.error = null;
    this.initSelectors();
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
    this.releaseFilePreview();
    if (this.overlayId && shared(SKILLSHARE_OVERLAY_KEY) === this.overlayId) {
      setShared(SKILLSHARE_OVERLAY_KEY, null);
    }
  }

  context() {
    const space = activeSpace();
    if (!space) return null;
    const f = focused();
    const cwd = f?.space === space.id && f?.cwd ? f.cwd : null;
    return { on: space.machine ?? null, folder: cwd ?? space.folder ?? "", spaceFolder: space.folder ?? "", space: space.id, spaceName: space.name };
  }

  refresh(cx, network) {
    const ctx = this.ctx;
    if (!ctx || this.loading) return;
    this.loading = true;
    const token = this.token, ended = endedRequests(this.pending);
    cx.spawn(async (cx) => {
      try {
        const { on, folder, spaceFolder } = ctx;
        const io = machineIO(cx);
        const [project, projects, detectedProjects, descriptions] = await Promise.all([
          findProject(io, on, [folder, spaceFolder]),
          loadProjects(io, on),
          loadDetectedProjects(io, on),
          loadSkillDescriptions(io, on, this.raw?.global?.sourcePath ?? ""),
        ]);
        if (token !== this.token) return;
        const matched = project ? null : matchRegisteredProject(projects, [folder, spaceFolder]);
        const refreshing = this.loadedAt && this.project === project;
        this.project = project;
        this.projects = projects;
        this.detectedProjects = detectedProjects;
        this.descriptions = descriptions;
        this.matchedProject = matched;
        this.projectKnown = true;
        if (this.selectedProject && !projects.some((item) => item.name === this.selectedProject)) this.selectedProject = null;
        if (!this.selectedProject && projects.length) this.selectedProject = matched?.name ?? projects[0]?.name ?? null;
        const wantCheck = network || Date.now() - this.checkedAt > CHECK_EVERY || this.checkKey !== `${on}:${project}`;
        const res = await loadResources(io, on, project, network, (partial) => {
          if (token !== this.token || refreshing) return;
          this.raw = partial.raw; this.git = partial.git; this.version = partial.version ?? this.version; this.error = null;
          this.rebuild(); cx.notify();
        }, refreshing ? this.raw : {});
        if (token !== this.token) return;
        this.raw = res.raw; this.git = res.git; this.version = res.version ?? this.version; this.error = null;
        const { pending, late } = afterRead(this.pending, ended, wantCheck);
        this.pending = pending;
        this.rebuild(); this.loadedAt = Date.now();
        cx.notify();
        if (wantCheck) {
          this.checkKey = `${on}:${project}`; this.checkedAt = Date.now();
          const checks = await loadChecks(io, on, project);
          if (token !== this.token) return;
          this.checks = checks; this.pending = afterChecks(this.pending, late);
          this.rebuild(); cx.notify();
        }
      } catch (e) {
        if (token !== this.token) return;
        this.error = String(e?.message ?? e);
        this.pending = afterRead(this.pending, ended, false).pending;
        this.rebuild(); cx.notify();
      } finally {
        if (token === this.token) this.loading = false;
        if (token === this.token && endedRequests(this.pending).length) this.refresh(cx, false);
      }
    });
  }

  rebuild() {
    const read = Object.entries(this.raw).flatMap(([scope, r]) => buildItems(scope, { ...r, ...(this.checks[scope] ?? {}) }));
    this.items = shownRows(read, this.pending, this.ctx?.on, this.project);
  }

  refreshLight(cx) {
    const ctx = this.ctx;
    if (!ctx) return;
    const token = this.token;
    const { on, folder, spaceFolder } = ctx;
    cx.spawn(async (cx) => {
      try {
        const io = machineIO(cx);
        const [projects, statusRes, diffRes] = await Promise.all([
          loadProjects(io, on),
          io.run(["status", "--json", "-g"], { on }),
          io.run(["diff", "--json", "-g"], { on }),
        ]);
        if (token !== this.token) return;
        if (this.opQueue.length || this.busyAt(on)) return;
        this.projects = projects;
        this.matchedProject = this.project ? null : matchRegisteredProject(projects, [folder, spaceFolder]);
        if (this.selectedProject && !projects.some((item) => item.name === this.selectedProject)) {
          this.selectedProject = this.matchedProject?.name ?? projects[0]?.name ?? null;
        } else if (!this.selectedProject && projects.length) {
          this.selectedProject = this.matchedProject?.name ?? projects[0]?.name ?? null;
        }
        const st = parseJSON(statusRes.stdout);
        const df = parseJSON(diffRes.stdout);
        if (this.raw?.global) {
          const nextGlobal = { ...this.raw.global };
          const fields = statusRes.code === 0 ? statusFields(st, nextGlobal.sourcePath) : null;
          if (fields) Object.assign(nextGlobal, fields);
          if (diffRes.code === 0 && df) nextGlobal.diff = df;
          this.raw = { ...this.raw, global: nextGlobal };
        }
        this.pending = afterRead(this.pending, endedRequests(this.pending), false).pending;
        this.rebuild();
        cx.notify();
      } catch {
        if (token === this.token) this.refresh(cx, false);
      }
    });
  }

  applyOptimistic(req) {
    if (!req || (req.on ?? null) !== (this.ctx?.on ?? null)) return;
    const next = applyOptimisticState({ raw: this.raw, projects: this.projects }, req);
    this.raw = next.raw;
    this.projects = next.projects;
  }

  busyAt(on) { return channel.busyAt(on); }

  activeOpAt(on) {
    return this.pending.find((r) => !r.ended && (r.on ?? null) === (on ?? null)) ?? null;
  }

  queueLightOp(req) {
    const keyFn = opPolicy(req.op).coalesce;
    if (keyFn) {
      const key = keyFn(req);
      const idx = this.opQueue.findIndex((q) => opPolicy(q.op).coalesce?.(q) === key);
      if (idx >= 0) { this.opQueue[idx] = req; return; }
    }
    this.opQueue.push(req);
  }

  enqueueOrRun(req, cx) {
    this.applyOptimistic(req);
    cx.notify();
    if (opPolicy(req.op).light && channel.busyAt(req.on)) {
      this.queueLightOp(req);
      return;
    }
    this.perform(req, cx, { optimisticDone: true });
  }

  perform(req, cx, opts = {}) {
    if (req.op === "show") {
      this.view = "library"; this.kind = "skills";
      if (this.project) this.scope = req.scope;
      this.filter.set_value(req.name); this.query = req.name; this.checkedAt = 0;
      if (!this.busyAt(this.ctx?.on)) this.refresh(cx, false);
      cx.notify(); return;
    }
    if (!opts.optimisticDone) this.applyOptimistic(req);
    const policy = opPolicy(req.op);
    if (!channel.claim(req.on, "Working…")) {
      if (policy.light) {
        this.queueLightOp(req);
        cx.notify(); return;
      }
      if (req.op !== "refresh") channel.say("warn", "skillshare is busy on that machine; try again when it finishes");
      return;
    }
    this.pending.push(req); this.rebuild(); cx.notify();
    const drop = () => { this.pending = this.pending.filter((r) => r !== req); this.rebuild(); };
    cx.spawn(async (cx) => {
      const step = (text) => { channel.step(req.on, text); cx.notify(); };
      try {
        const res = await operate(req, { ...machineIO(cx, { lock: req.on }), step });
        if (res.conflict !== undefined) { this.stopped = res.conflict; if (res.conflict) this.openConflict(); }
        if (res.overlay) openDialog({ width: 620, height: 520, props: { role: "text", ...res.overlay } });
        if (res.machines) this.machinesAt = 0;
        if (res.projectName) { this.selectedDetected = null; this.selectedProject = res.projectName; }
        if (res.removedProject && this.selectedProject === res.removedProject) this.selectedProject = null;
        this.forceSync = res.forceSync ?? null;
        if (res.kind === "warn" || res.kind === "error") channel.say(res.kind, res.text);
        else if (res.kind === "done") channel.clearNotice();
        if (res.kind === "error") drop();
      } catch (e) { drop(); throw e; } finally {
        req.ended = true;
        if (policy.resetChecks) this.checkedAt = 0;
        channel.release(req.on);
        const nextQueued = this.opQueue.shift();
        if (nextQueued) {
          this.perform(nextQueued, cx, { optimisticDone: true });
        } else if (policy.light) {
          this.refreshLight(cx);
        } else {
          this.refresh(cx, false);
        }
        if (this.view === "machines") this.loadMachines(cx);
        cx.notify();
      }
    });
  }

  loadMachines(cx) {
    if (this.machinesLoading) return;
    this.machinesLoading = true;
    cx.spawn(async (cx) => {
      try {
        const names = new Set([...machines().map((m) => m.name), ...spaces().map((sp) => sp.machine)].filter(Boolean));
        const list = [null, ...[...names].sort()];
        for (const k of Object.keys(this.machines)) if (k && !names.has(k)) delete this.machines[k];
        const io = machineIO(cx);
        await Promise.all(list.map(async (on) => {
          const key = on ?? "";
          const unavailable = on && machines().find((m) => m.name === on)?.layout === "unavailable";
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
    const a = agents().find((x) => x.focused);
    if (a) { this.lastAgent = a.address; return a; }
    return agents().find((x) => x.address === this.lastAgent) ?? null;
  }

  render(cx) {
    if (this.role !== "panel") return this.renderDialog(cx);
    const t = theme();
    const overlayId = blockProps()?.overlay ?? this.overlayId ?? null;
    if (overlayId) this.overlayId = overlayId;

    const ctx = this.context(), key = ctx ? `${ctx.on}|${ctx.folder}|${ctx.spaceFolder}` : null;
    if (key !== this.ctxKey) {
      this.ctxKey = key; this.ctx = ctx; this.token++;
      this.resetContextState();
      if (ctx) later(cx, (cx) => this.refresh(cx, false));
    }
    const req = this.nextRequest();
    if (req) later(cx, (cx) => this.perform(req, cx));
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
    const globalCount = mx?.global?.skillCount ?? this.items.filter((i) => i.scope === "global" && i.kind === "skills").length;
    const libraryCount = this.items.filter((i) => i.scope === "global" && i.kind === "skills").length;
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

    const statusEl = this.renderStatus(t, s);
    return windowFrame(t, "skillshare")
      .track_focus(this.handle)
      .on_key_down((e, context) => {
        if (e.key !== "escape") return;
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
        .child(v_flex().id("skillshare-content").flex_1().min_w(0).h_full().min_h(0).bg(s.canvas)
          .child(pageBody)
          .when(Boolean(statusEl), (el) => el.child(statusEl))));
  }

  renderNav(t, s, ctx, { overlayId, closeWindow, hostLabel, waitingTargets, globalCount, libraryCount, machinesAttention, projData }) {
    const { list, summaries, detected } = projData;
    const matchedName = this.matchedProject?.name ?? null;
    const selectedName = (list.find((p) => p.name === this.selectedProject) ?? list[0])?.name ?? null;
    const hostMeta = hostLabel || "";
    const lightDot = () => div().size(13).flex_none().rounded_full();
    const topChrome = overlayId
      ? h_flex().id("skillshare-header").h(46).flex_none().pl(16).pr(10).gap(8).items_center()
        .child(lightDot().id("skillshare-close").bg("#ec6a5e").cursor_pointer()
          .flex().items_center().justify_center()
          .on_hover((hovered, cx) => { this.overClose = hovered; cx.notify(); })
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => closeWindow(cx))
          .when(Boolean(this.overClose), (el) => el.child(svg("mods/workspace-chrome/x.svg").size(9).text_color("#000000a0"))))
        .child(lightDot().bg(s.field).border_1().border_color(s.border))
        .child(lightDot().bg(s.field).border_1().border_color(s.border))
        .child(div().flex_1())
        .child(div().id("skillshare-host").min_w(0).truncate().text_size(TEXT.tiny).text_color(t.dim).child(hostMeta || "Skills"))
      : h_flex().id("skillshare-header").h(46).flex_none().px(14).gap(8).items_center()
        .child(div().flex_none().text_size(TEXT.body).font_semibold().text_color(t.foreground).child("Skills"))
        .child(div().id("skillshare-host").flex_1().min_w(0).truncate().text_size(TEXT.tiny).text_color(t.dim).child(hostMeta));

    const busy = ctx ? this.busyAt(ctx.on) : false;
    const overviewSub = busy ? "Syncing…" : waitingTargets > 0 ? `${plural(waitingTargets, "target")} to sync` : this.loadedAt ? "All in sync" : "Checking…";
    const overviewRow = h_flex().id("nav-overview").h(44).flex_none().px(8).gap(9).items_center().rounded(RADIUS.control).cursor_pointer()
      .when(this.view === "overview", (el) => el.bg(s.navActive))
      .when(this.view !== "overview", (el) => el.hover((st) => st.bg(s.navHover)))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { this.skillOrder?.clear(); this.selectedDetected = null; this.view = "overview"; cx.notify(); })
      .child(navIcon(waitingTargets > 0 ? "nav-overview-warn" : "nav-overview-ok", 26))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(TEXT.body).line_height("16px").font_medium().text_color(t.foreground).child("Overview"))
        .child(div().truncate().text_size(TEXT.tiny).line_height("14px").text_color(waitingTargets > 0 ? t.blocked : t.muted).child(overviewSub)));

    const navItem = (id, label, iconName, active, onClick, right = null, muted = false, extra = null) => h_flex()
      .id(id).h(30).flex_none().px(8).gap(8).items_center().rounded(RADIUS.control).cursor_pointer()
      .when(active, (el) => el.bg(s.navActive))
      .when(!active, (el) => el.hover((st) => st.bg(s.navHover)))
      .on_mouse_down("left", stop)
      .on_click(onClick)
      .child(navIcon(iconName, 20))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().min_w(0).truncate().text_size(TEXT.body).text_color(muted ? t.muted : t.foreground).when(active, (el) => el.font_semibold()).child(label))
        .when(Boolean(extra), (el) => el.child(extra)))
      .when(right != null, (el) => el.child(right));

    const projectItems = list.map((p) => {
      const sum = summaries.get(p.name);
      const isActive = this.view === "projects" && !this.selectedDetected && selectedName === p.name;
      const right = h_flex().flex_none().gap(5).items_center()
        .when(sum.drift > 0, (el) => el.child(dot(t.blocked)))
        .child(div().text_size(TEXT.tiny).text_color(sum.drift > 0 ? t.blocked : t.muted).child(String(sum.skills.length)));
      return navItem(`proj-${p.name}`, p.name, p.missing ? "nav-project-missing" : "nav-project", isActive,
        (_e, cx) => { this.skillOrder?.clear(); this.selectedDetected = null; this.selectedProject = p.name; this.view = "projects"; cx.notify(); },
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
          (_e, cx) => { this.skillOrder?.clear(); this.selectedDetected = null; this.globalHarness = "all"; this.view = "global"; cx.notify(); },
          div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(String(globalCount))))
        .child(navItem("nav-library", "Library", "nav-library", this.view === "library",
          (_e, cx) => { this.skillOrder?.clear(); this.selectedDetected = null; this.view = "library"; cx.notify(); },
          div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(String(libraryCount))))
        .child(navItem("nav-machines", "Machines", "nav-machines", this.view === "machines",
          (_e, cx) => { this.skillOrder?.clear(); this.selectedDetected = null; this.view = "machines"; this.machinesAt = 0; cx.notify(); },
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
      .when(Boolean(refreshNow), (el) => el.child(iconButton(t, "skillshare-refresh", "mods/tendr/icons/refresh.svg", "Refresh", refreshNow, { size: 24 })))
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

  renderOverview(t, ctx, s = dualSurfaces(t), refreshNow = null) {
    if (!ctx) return v_flex().flex_1().p(24).child(note(t, "Open a space to see its skills."));
    const scope = this.project ? this.scope : "global", raw = this.raw, items = this.items, showScope = Boolean(this.project) && scope === "all";
    const all = filterItems(items, { scope, kind: null, query: "" }), kc = counts(all);
    const progress = resourceProgress(raw, scope);
    const loading = !this.loadedAt && !progress.available && !this.error && !progress.errors.length;
    const failed = Boolean(this.error || progress.errors.length) && !progress.available && !progress.pending.length;
    const byLabel = (a, b) => a.label.localeCompare(b.label);
    const waiting = all.filter((i) => !i.notice && (i.state === "sync" || i.state === "missing")).sort(byLabel);
    const updates = all.filter((i) => !i.notice && i.state === "update").sort(byLabel), notices = all.filter(needsLook);
    const pending = [...waiting, ...notices.filter((i) => i.pending)];
    const targets = targetList(raw, scope, items), lag = targets.list.filter((x) => x.n);
    const busy = this.busyAt(ctx.on);
    const activeOp = this.activeOpAt(ctx.on);
    const moving = Boolean(busy) && (opPolicy(activeOp?.op).phase === "sync" || /^Sync/.test(channel.textAt(ctx.on) ?? ""));
    const { kind: answer, headline, sub } = overviewAnswer({ loading, failed, error: this.error, moving, reading: progress.pending, incomplete: progress.incomplete, pending: pending.length, lag, total: kc.all, targets: targets.list.length, broken: all.filter((i) => i.state === "broken").length });
    const hot = new Set(pending.map((x) => x.kind));
    const sync = () => request({ op: "sync", on: ctx.on, project: this.project, scopes: syncScopes(items, raw, scope), plugins: waiting.some((i) => i.kind === "plugins") });
    const matrix = loading ? null : this.overviewData();
    const useMatrix = Boolean(matrix && (matrix.global || (matrix.projects.length && matrix.projectHarnesses.length)));
    const libParts = KINDS
      .filter(([k]) => !progress.unknown.has(k) && kc[k] > 0)
      .map(([k, label]) => `${kc[k]} ${label.toLowerCase()}`);
    const heroSub = useMatrix && libParts.length
      ? (answer === "ok"
        ? `${libParts.join(" · ")} in Library · ${plural(targets.list.length, "target")}`
        : [sub, `${libParts.join(" · ")} in Library`].filter(Boolean).join(" · "))
      : sub;
    const syncNeeded = (pending.length || lag.length) && !loading;
    const syncBtn = syncNeeded
      ? (busy || progress.incomplete
        ? button(t, "sync-busy", busy ? "Working…" : "Unconfirmed", null, { disabled: true, pill: true })
        : button(t, "sync-all", "Sync", sync, { kind: "primary", pill: true }))
      : null;

    const statusOrb = answer === "loading" || answer === "moving"
      ? h_flex().size(32).flex_none().justify_center().items_center().rounded_full().bg(t.raised).child(spinner(answer === "moving" ? t.blocked : t.muted, 16))
      : navIcon(answer === "ok" ? "nav-overview-ok" : "nav-overview-warn", 32);

    const statusCard = surfaceCard(s, [
      h_flex().w_full().px(14).py(12).gap(12).items_center()
        .child(statusOrb)
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(headline))
          .child(div().truncate().text_size(TEXT.small).text_color(t.muted).child(heroSub)))
        .when(Boolean(syncBtn), (el) => el.child(syncBtn)),
    ], "overview-status");

    const renderGlobalSummary = () => {
      const g = matrix.global;
      const openGlobal = (_e, cx) => {
        this.skillOrder?.clear();
        this.globalHarness = "all";
        this.view = "global";
        cx.notify();
      };
      const card = g.harnesses.length
        ? surfaceCard(s, [
          h_flex().w_full().children(g.harnesses.map((h, idx) => {
            const c = g.cells[h];
            const status = progress.incomplete
              ? div().text_size(TEXT.tiny).text_color(t.muted).child("…")
              : c?.wait > 0
                ? div().flex_none().text_size(TEXT.tiny).font_semibold().text_color(t.blocked).child(`${c.wait} to sync`)
                : icon("check", 12, t.muted);
            return h_flex().id(`ov-gh-${h}`).flex_1().min_w(0).px(12).py(11).gap(10).items_center()
              .when(idx > 0, (el) => el.border_l(1).border_color(s.border))
              .cursor_pointer().hover((st) => st.bg(s.rowHover))
              .on_mouse_down("left", stop)
              .on_click(openGlobal)
              .child(agentIcon(t, h, 18))
              .child(v_flex().flex_1().min_w(0).gap(2)
                .child(h_flex().gap(6).items_center()
                  .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).font_medium().text_color(t.foreground).child(h))
                  .child(status))
                .child(div().truncate().text_size(TEXT.tiny).text_color(t.muted).child(plural(c?.count ?? g.skillCount, "skill"))));
          })),
        ], "overview-global")
        : surfaceCard(s, [
          h_flex().h(42).px(12).gap(8).items_center().cursor_pointer().hover((st) => st.bg(s.rowHover))
            .on_mouse_down("left", stop).on_click(openGlobal)
            .child(div().text_size(TEXT.body).font_medium().text_color(t.foreground).child("Global"))
            .child(div().text_size(TEXT.small).text_color(t.muted).child(`${plural(g.skillCount, "skill")} · no targets configured`)),
        ], "overview-global");
      return surfaceGroup(s, t, "Global", plural(g.skillCount, "skill"), card);
    };

    const renderProjectsMatrix = () => {
      const colW = 56;
      const hdr = h_flex().h(34).px(12).gap(6).items_center()
        .child(div().flex_1().min_w(0).text_size(TEXT.tiny).font_medium().text_color(t.muted).child("Name"))
        .child(div().w(44).flex_none().flex().justify_end().text_size(TEXT.tiny).font_medium().text_color(t.muted).child("Skills"))
        .children(matrix.projectHarnesses.map((h) => h_flex().id(`mx-h-${h}`).w(colW).flex_none().justify_center().items_center()
          .tooltip(h)
          .child(agentIcon(t, h, 16))));
      const rows = matrix.projects.map((r) => h_flex()
        .id(`mx-${r.id}`).min_h(40).px(12).py(6).gap(6).items_center()
        .cursor_pointer().hover((st) => st.bg(s.rowHover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => {
          this.skillOrder?.clear();
          this.selectedDetected = null;
          this.selectedProject = r.name;
          this.view = "projects";
          cx.notify();
        })
        .child(h_flex().flex_1().min_w(0).gap(6).items_center()
          .child(div().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(r.missing ? t.muted : t.foreground).child(r.name))
          .when(r.current, (el) => el.child(dot(t.accent)))
          .when(Boolean(r.origin), (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(r.origin)))
          .when(Boolean(r.missing), (el) => el.child(tag(t.muted, "missing"))))
        .child(div().w(44).flex_none().flex().justify_end().text_size(TEXT.small).text_color(t.muted).child(String(r.skillCount)))
        .children(matrix.projectHarnesses.map((h) => {
          const c = r.cells[h];
          const content = !c?.enabled
            ? div().text_size(TEXT.tiny).text_color(t.dim ?? t.muted).child("—")
            : progress.incomplete
              ? div().text_size(TEXT.tiny).text_color(t.muted).child("…")
              : c.wait > 0
                ? div().text_size(TEXT.tiny).font_semibold().text_color(t.blocked).child(`${c.wait} to sync`)
                : icon("check", 13, t.muted);
          return h_flex().w(colW).flex_none().justify_center().items_center().child(content);
        })));
      return surfaceGroup(s, t, "Projects", String(matrix.projects.length), surfaceCard(s, separatedRows(s, [hdr, ...rows]), "overview-matrix"));
    };

    const header = this.pageHeader(t, "Overview", {
      s,
      right: [Boolean(this.project) ? this.scopeSwitch(t) : null],
      refreshNow,
    });

    let body;
    if (loading) body = v_flex().px(24).pb(20).gap(20).child(statusCard).child(skeleton(t, 4));
    else if (failed) body = v_flex().px(24).pb(20).gap(20).child(statusCard);
    else {
      const sections = [statusCard];
      if (!useMatrix && (progress.available || targets.known)) {
        sections.push(this.syncMap(t, targets.list, kc, moving, loading, hot, progress));
      }
      if (useMatrix && matrix.global) sections.push(renderGlobalSummary());
      if (useMatrix && matrix.projects.length && matrix.projectHarnesses.length) sections.push(renderProjectsMatrix());
      const group = (id, label, rows) => {
        if (rows.length) sections.push(surfaceGroup(s, t, label, String(rows.length), surfaceCard(s, separatedRows(s, rows), `group-${id}`)));
      };
      const unconfirmed = all.filter((i) => i.state === "unknown" && ["sync", "missing", "update", "broken"].includes(i.cachedState)).sort(byLabel);
      group("unconfirmed", "Sync status unconfirmed", unconfirmed.map((i) => this.row(t, i, showScope, ctx)));
      group("waiting", "Waiting to sync", waiting.map((i) => this.row(t, i, showScope, ctx)));
      group("update", "Update available", updates.map((i) => this.row(t, i, showScope, ctx)));
      group("notices", "Need a look", notices.map((i) => this.row(t, i, showScope, ctx)));
      const behind = Object.values(this.machines).filter((m) => !m.checking && !m.error && !m.missing && !m.unavailable && (m.git?.behind || m.drift > 0));
      group("machines", "Machines", behind.map((m) => line(t, `machine-${m.label}`, dot(t.blocked), m.label,
        [m.git?.behind ? `${m.git.behind} behind` : null, m.drift > 0 ? `${m.drift} to sync` : null].filter(Boolean).join(" · "),
        (_e, cx) => { this.view = "machines"; this.machinesAt = 0; cx.notify(); })));
      body = v_flex().px(24).pt(4).pb(24).gap(22).children(sections);
    }
    return v_flex().flex_1().min_h(0)
      .child(header)
      .children(progress.errors.map((message) => div().px(24).pb(6).child(note(t, message, t.ansi1))))
      .child(div().id("overview").flex_1().min_h(0).overflow_y_scrollbar().child(body));
  }

  skillDesc(item) {
    return skillMetaOf(this.descriptions, item).description || rowState(item, false);
  }

  readFirstRow(t, item, ctx, onRemove = null, keyPrefix = "rf", nextHoverKey = null) {
    const rk = `${keyPrefix}:${item.key}`;
    const hovered = this.hoveredRow === rk;
    const color = needsLook(item) || item.diagnostic ? t.blocked : { update: t.accent, sync: t.blocked, missing: t.ansi1, off: t.muted }[item.state] ?? null;
    const removeBtn = onRemove && hovered
      ? iconButton(t, `rm-${rk}`, glyphPath("close"), "Remove", (cx) => {
        this.hoveredRow = nextHoverKey;
        onRemove(cx);
        cx.notify();
      }, { size: 20 })
      : null;
    return row(t, `row-${rk}`).h(TALL).mx(8).gap(10)
      .on_hover((isOver, cx) => {
        if (isOver && this.hoveredRow !== rk) { this.hoveredRow = rk; cx.notify(); }
        else if (!isOver && this.hoveredRow === rk) { this.hoveredRow = null; cx.notify(); }
      })
      .on_mouse_down("left", stop).on_click(() => this.openPreview(item, ctx))
      .when(Boolean(color), (el) => el.child(dot(color, 6, item.state === "missing" || item.state === "off")))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(TEXT.body).font_medium().text_color(item.state === "off" ? t.muted : t.foreground).child(item.label))
        .child(div().truncate().text_size(TEXT.small).text_color(t.muted).child(this.skillDesc(item))))
      .children([removeBtn].filter(Boolean))
      .child(icon("chevron-right", 14, t.muted));
  }

  renderGlobal(t, ctx, s = dualSurfaces(t), refreshNow = null) {
    if (!ctx) return v_flex().flex_1().p(24).child(note(t, "Open a space to see its skills."));
    if (!this._selectGlobalBase) this.initSelectors();
    const g = this.raw?.global, ps = this.projects ?? [], gh = this.globalHarness ?? "all";
    const { gv, kc } = this._selectGlobalBase(g, this.items, ps, gh);
    const gl = this.kind === "skills" ? this._selectGlobalSkills(g, this.items, ps, this.query, this.descriptions) : null;
    const listed = this.kind === "skills" ? [] : filterItems(gv.items, { scope: "global", kind: this.kind, query: this.query }).sort((a, b) => a.label.localeCompare(b.label));
    const progress = resourceProgress(gv.raw, "global");
    const waits = gv.items.filter(waitsForSync), due = waits.length || targetList(gv.raw, "global").scopes.length;
    const sync = () => request({ op: "sync", on: ctx.on, project: null, scopes: ["global"], plugins: waits.some((i) => i.kind === "plugins") });
    const globalBusy = this.busyAt(ctx.on);
    const globalReady = Object.keys(gv.raw).length > 0 && !progress.incomplete;
    const globalSyncPrimary = Boolean(due) && globalReady && !globalBusy;
    const openGlobalImport = () => this.openInstall(ctx, {
      dest: { kind: "global", label: "Global", harnesses: gv.harnesses, activeHarnesses: gv.activeHarnesses },
    });
    const addGlobalAction = sectionAction(t, "global-import", "Add", openGlobalImport, { icon: glyphPath("plus-circle") });
    const syncGlobalAction = sectionAction(
      t,
      globalBusy ? "gsync-busy" : globalReady ? "sync-global" : "gsync-wait",
      !globalReady ? (progress.incomplete ? "Unconfirmed" : "Sync") : globalBusy ? "Working…" : "Sync",
      globalReady && !globalBusy ? sync : () => {},
      { icon: globalBusy ? spinner(t.muted) : glyphPath("sync"), color: globalSyncPrimary ? t.accent : t.muted, disabled: !globalReady || globalBusy },
    );
    const globalToolbar = h_flex().flex_none().gap(8).items_center()
      .child(addGlobalAction)
      .child(syncGlobalAction);
    const header = this.pageHeader(t, "Global", {
      s,
      right: this.kind !== "skills" ? [globalToolbar] : [],
      refreshNow,
    });
    const controls = v_flex().flex_none().px(24).pb(12).gap(10)
      .child(h_flex().gap(8).items_center()
        .child(segments(t, "gkind", KINDS.map(([k, label]) => [k, `${label} ${progress.unknown.has(k) ? "…" : kc[k]}`]), this.kind, (k, cx) => { this.kind = k; cx.notify(); }, { pill: true }))
        .child(div().flex_1()))
      .child(field(t, "skill-filter", this.filter, { icon: glyphPath("search"), pill: true, bg: s.field }));

    const filters = this.raw?.global?.targetFilters ?? {};
    const toggleGlobalTargets = (it, targets, enable, cx) => {
      if (!targets.length) return;
      if (enable) {
        const clearExcludeStar = targets.filter((h) => (filters[h]?.exclude ?? []).includes("*") && !(filters[h]?.include ?? []).length);
        this.enqueueOrRun({ op: "globalEditSkills", on: ctx.on, targets, add: [it.name], remove: [], clearExcludeStar }, cx);
      } else {
        const viaGlob = targets.some((h) => {
          const f = filters[h];
          return Boolean(f && !(f.include ?? []).includes(it.name) && (f.include ?? []).length > 0);
        });
        const addExcludeStar = targets.filter((h) => {
          const inc = filters[h]?.include ?? [];
          return inc.length === 1 && inc[0] === it.name && !(filters[h]?.exclude ?? []).includes("*");
        });
        this.enqueueOrRun({ op: "globalEditSkills", on: ctx.on, targets, add: [], remove: [{ name: it.name, viaGlob }], addExcludeStar }, cx);
      }
    };

    let list;
    if (!this.loadedAt && !progress.available && !this.error) list = v_flex().px(24).child(skeleton(t, 6));
    else if (this.kind === "skills") {
      if (!gl.rows.length) {
        list = v_flex().px(24).pb(24)
          .child(surfaceGroup(s, t, "Skills", "0 in Library", surfaceCard(s, [div().p(14).child(note(t, this.query ? "Nothing matches the filter." : "No skills in Library yet. Click Add to install one."))]), globalToolbar));
      } else {
        const orderedGlobal = this.stableOrder("global", gl.rows);
        const activeCount = orderedGlobal.filter((r) => r.enabled).length;
        const cardRows = orderedGlobal.map(({ item: it, enabled, activeSet, description, version }) => {
          const statusColor = enabled && (needsLook(it) || it.diagnostic) ? t.blocked
            : enabled ? ({ update: t.accent, sync: t.blocked, missing: t.ansi1, off: t.muted }[it.state] ?? null) : null;
          const harnessIcons = gl.harnesses.map((h) => {
            const on = activeSet.has(h);
            return div().id(`gh-${it.key}-${h}`).size(24).flex_none().flex().items_center().justify_center()
              .rounded(RADIUS.mark).cursor_pointer()
              .hover((st) => st.bg(s.rowHover))
              .tooltip(h)
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => { cx.stop_propagation(); toggleGlobalTargets(it, [h], !on, cx); })
              .child(agentIcon(t, h, 15, { active: on }));
          });
          return h_flex().id(`grow-${it.key}`).px(12).py(10).gap(12).items_center()
            .cursor_pointer().hover((st) => st.bg(s.rowHover))
            .on_mouse_down("left", stop)
            .on_click(() => this.openPreview(it, ctx))
            .child(v_flex().flex_1().min_w(0).gap(3)
              .child(h_flex().min_w(0).gap(6).items_center()
                .when(Boolean(statusColor), (el) => el.child(dot(statusColor, 6, it.state === "missing" || it.state === "off")))
                .child(div().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(enabled ? t.foreground : t.muted).child(it.label))
                .when(Boolean(version), (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.dim).child(version))))
              .child(div().text_size(TEXT.small).line_height("17px").max_h(34).overflow_hidden().text_color(enabled ? t.muted : t.dim)
                .child(description || rowState(it, false))))
            .child(h_flex().flex_none().gap(10).items_center()
              .child(h_flex().flex_none().gap(2).items_center().children(harnessIcons))
              .child(toggle(t, `gtog-${it.key}`, enabled, (cx) => {
                const targets = enabled ? [...activeSet] : gl.harnesses;
                toggleGlobalTargets(it, targets, !enabled, cx);
              })));
        });
        list = v_flex().px(24).pb(24)
          .child(surfaceGroup(s, t, "Skills", `${activeCount} active · ${orderedGlobal.length} in Library`, surfaceCard(s, separatedRows(s, cardRows), "glist-skills"), globalToolbar));
      }
    } else if (!listed.length) {
      list = v_flex().px(24).py(12).child(note(t, this.query ? "Nothing matches the filter." : `No ${KINDS.find(([k]) => k === this.kind)[1].toLowerCase()} in Global yet.`));
    } else {
      list = v_flex().px(24).pb(24).child(surfaceCard(s, separatedRows(s, listed.map((it) => this.readFirstRow(t, it, ctx, null, "g", null)))));
    }
    return v_flex().flex_1().min_h(0).child(header).child(controls)
      .child(div().id("global-list").flex_1().min_h(0).overflow_y_scrollbar().child(list));
  }

  renderLibrary(t, ctx, s = dualSurfaces(t), refreshNow = null) {
    if (!ctx) return v_flex().flex_1().p(24).child(note(t, "Open a space to see its skills."));
    const scope = this.project ? this.scope : "global", raw = this.raw, all = this.items, showScope = Boolean(this.project) && scope === "all";
    const kc = counts(filterItems(all, { scope, kind: null, query: "" }));
    const listed = filterItems(all, { scope, kind: this.kind, query: this.query });
    const groups = groupItems(listed), notices = listed.filter(needsLook), unknown = listed.filter((i) => !i.notice && i.state === "unknown");
    const live = groups.ok.filter((i) => i.state !== "off"), off = groups.ok.filter((i) => i.state === "off");

    const progress = resourceProgress(raw, scope);
    const waits = filterItems(all, { scope, kind: null, query: "" }).filter(waitsForSync), due = waits.length || targetList(raw, scope).scopes.length;
    const sync = () => request({ op: "sync", on: ctx.on, project: this.project, scopes: syncScopes(all, raw, scope), plugins: waits.some((i) => i.kind === "plugins") });
    const libBusy = this.busyAt(ctx.on);
    const libReady = Object.keys(raw).length > 0 && !progress.incomplete;
    const libSyncPrimary = Boolean(due) && libReady && !libBusy;
    const libToolbar = h_flex().flex_none().gap(8).items_center()
      .child(sectionAction(t, "install", "Add", () => this.openInstall(ctx), { icon: glyphPath("plus-circle") }))
      .child(sectionAction(
        t,
        libBusy ? "sync-busy" : libReady ? "sync-library" : "sync-wait",
        !libReady ? (progress.incomplete ? "Unconfirmed" : "Sync") : libBusy ? "Working…" : "Sync",
        libReady && !libBusy ? sync : () => {},
        { icon: libBusy ? spinner(t.muted) : glyphPath("sync"), color: libSyncPrimary ? t.accent : t.muted, disabled: !libReady || libBusy },
      ));
    const header = this.pageHeader(t, "Library", {
      s,
      right: [
        Boolean(this.project) ? this.scopeSwitch(t) : null,
        libToolbar,
      ],
      refreshNow,
    });
    const controls = v_flex().flex_none().px(24).pb(10).gap(10)
      .child(h_flex().child(segments(t, "kind", KINDS.map(([k, label]) => [k, `${label} ${progress.unknown.has(k) ? "…" : kc[k]}`]), this.kind, (k, cx) => { this.kind = k; cx.notify(); }, { pill: true })))
      .child(field(t, "skill-filter", this.filter, { icon: glyphPath("search"), pill: true, bg: s.field }));

    let list;
    if (!this.loadedAt && !progress.available && !this.error) list = skeleton(t, 6);
    else if (this.error && !all.length) {
      list = v_flex().p(16).gap(8).child(h_flex().gap(7).items_center().text_color(t.ansi1).child(icon("alert", 14, t.ansi1)).child("skillshare could not be read")).child(note(t, this.error));
    } else {
      const rows = (items) => items.map((i) => this.row(t, i, showScope, ctx));
      const sections = [...rows(unknown)];
      if (notices.length) sections.push(this.groupHeader(t, "notices", `NEED A LOOK · ${notices.length}`, t.muted, null), ...rows(notices));
      if (groups.sync.length) sections.push(this.groupHeader(t, "sync", `NEEDS SYNC · ${groups.sync.length}`, t.blocked, null), ...rows(groups.sync));
      if (groups.update.length) {
        sections.push(this.groupHeader(t, "update", `UPDATE AVAILABLE · ${groups.update.length}`, t.accent,
          groups.update.filter((i) => !i.doing).length > 1 ? button(t, "update-all", "Update all", () => this.updateAll(groups.update, ctx), { small: true }) : null), ...rows(groups.update));
      }
      const groupable = this.kind === "skills" || this.kind === "agents", bySource = groupable && shared(IN_SYNC_VIEW) !== "list";
      if (live.length) sections.push(this.groupHeader(t, "ok", `IN SYNC · ${live.length}`, t.muted, null).when(groupable, (el) => el.child(this.viewSwitch(t, bySource))));
      if (bySource) {
        const { groups: sources, rows: single } = sourceGroups(live);
        for (const g of sources) {
          const open = Boolean(this.query) || this.expanded.has(g.key);
          sections.push(this.sourceNode(t, g, open));
          if (open) sections.push(...g.items.map((i) => div().pl(16).child(this.row(t, i, showScope, ctx))));
        }
        sections.push(...rows(single));
      } else sections.push(...rows(live));
      if (off.length) sections.push(this.groupHeader(t, "off", `OFF · ${off.length}`, t.muted, null), ...rows(off));
      if (groups.notes.length) sections.push(this.groupHeader(t, "notes", `MEMORY NOTES · ${groups.notes.length}`, t.muted, null), ...rows(groups.notes));
      if (!listed.length) sections.push(div().px(18).py(14).child(note(t, progress.unknown.has(this.kind) ? "This inventory is not confirmed yet." : this.query ? "Nothing matches the filter." : `No ${KINDS.find(([k]) => k === this.kind)[1].toLowerCase()} here yet.`)));
      list = v_flex().px(10).pb(20).children(sections);
    }
    return v_flex().flex_1().min_h(0).child(header).child(controls)
      .children(progress.pending.length ? [div().px(24).py(6).child(note(t, `Still reading ${progress.pending.join(", ")}…`))] : [])
      .children(progress.errors.map((message) => div().px(24).py(6).child(note(t, message, t.ansi1))))
      .child(div().id("list").flex_1().min_h(0).overflow_y_scrollbar().child(list));
  }

  syncMap(t, targets, kc, moving, loading, hot = new Set(), progress = { unknown: new Set(), incomplete: false }) {
    const small = (text, color) => div().flex_none().text_size(TEXT.tiny).text_color(color).child(text);
    const lane = (last, ln, rest) => mapLane(t, last, t.popover, ln, rest);
    const frame = (cells, lanes) => v_flex().id("sync-map").flex_none()
      .child(h_flex().flex_none().rounded(RADIUS.card).overflow_hidden().border_1().border_color(t.border).bg(t.popover).children(cells))
      .child(div().ml(MAP_INSET).w(2).h(10).flex_none().bg(t.border)).children(lanes);
    const cell = (i, el) => el.flex_1().min_w(0).h(58).gap(3).items_center().justify_center().when(i > 0, (x) => x.border_l(1).border_color(t.border));
    if (loading) {
      return frame(KINDS.map((_k, i) => cell(i, v_flex()).child(div().w(22).h(13).rounded(RADIUS.mark).bg(t.raised)).child(div().w(36).h(8).rounded(RADIUS.mark).bg(t.raised))),
        [84, 60, 72, 66].map((w, i) => lane(i === 3, div().w(40).h(2).flex_none().bg(t.border), [dot(t.border), div().w(w).h(9).rounded(RADIUS.mark).bg(t.raised)])))
        .loop("opacity", PULSE);
    }
    const state = moving ? "flow" : "wait";
    const say = (r) => (r.wait
      ? { name: r.name ?? `+${r.more} more`, text: moving ? "syncing" : r.name ? `${r.n} to sync` : "to sync", wait: true, quiet: !r.name, rest: r.rest }
      : { name: r.name ?? plural(r.more, "other"), text: r.name ? null : "in sync", quiet: !r.name, rest: r.rest });
    const rows = mapLanes(targets).map(say);
    const cells = (r) => [dot(progress.incomplete ? t.muted : r.wait ? t.blocked : t.ansi2), r.quiet ? null : agentIcon(t, r.name, 16),
      div().flex_1().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(r.quiet ? t.muted : t.foreground).child(r.name),
      progress.incomplete ? small("unconfirmed", t.muted) : r.text ? small(r.text, r.wait ? t.blocked : t.muted) : icon("check", 13, t.muted)].filter(Boolean);
    const others = (r, el) => HoverCard.new(`map-rest-${r.wait ? "wait" : "ok"}`).anchor("top_left").open_delay(250).trigger(el)
      .content(div().pl(MAP_INSET + 54 + 9 - 13).child(floating(t, v_flex().w(220).py(6))
        .children(r.rest.map((x) => h_flex().h(28).px(12).gap(9).items_center().children(cells(say({ ...x, wait: Boolean(x.n) })))))));
    return frame(KINDS.map(([k, label], i) => cell(i, v_flex().id(`have-${k}`)).cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
      .on_mouse_down("left", stop).on_click((_e, cx) => { this.view = "library"; this.kind = k; cx.notify(); })
      .child(div().text_size(TEXT.title).font_semibold().text_color(hot.has(k) ? t.blocked : kc[k] ? t.foreground : t.muted).child(progress.unknown.has(k) ? "…" : String(kc[k])))
      .child(div().text_size(TEXT.tiny).text_color(hot.has(k) ? t.blocked : t.muted).child(label))),
    rows.map((r, i) => {
      const el = lane(i === rows.length - 1, syncLine(t, !progress.incomplete && r.wait ? state : "ok"), cells(r));
      return r.rest ? others(r, el) : el;
    }));
  }

  groupHeader(t, id, label, color, action) {
    return h_flex().id(`group-${id}`).min_h(24).px(18).pt(14).pb(4).gap(8).items_center()
      .child(div().flex_1().text_size(TEXT.tiny).font_semibold().text_color(color).child(label))
      .when(Boolean(action), (el) => el.child(this.busyAt(this.ctx?.on) ? button(t, `${id}-busy`, "Working…", null, { small: true, disabled: true }) : action));
  }

  viewSwitch(t, bySource) {
    return segments(t, "in-sync-view", [["list", "List"], ["source", "By source"]], bySource ? "source" : "list",
      (k, cx) => { setShared(IN_SYNC_VIEW, k === "list" ? "list" : null); cx.notify(); });
  }

  sourceNode(t, group, open) {
    return row(t, `src-${group.key}`).mx(8)
      .on_click((_e, cx) => { if (this.expanded.has(group.key)) this.expanded.delete(group.key); else this.expanded.add(group.key); cx.notify(); })
      .child(icon(open ? "chevron-down" : "chevron-right", 14, t.muted))
      .child(icon(group.repo ? "git" : "folder", 13, t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.body).font_medium().child(group.label))
      .child(div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(String(group.items.length)));
  }

  row(t, item, showScope, ctx) {
    const color = needsLook(item) || item.diagnostic ? t.blocked : { update: t.accent, sync: t.blocked, missing: t.ansi1, off: t.muted }[item.state] ?? null;
    const mark = color ? dot(color, 6, item.state === "missing" || item.state === "off") : null;
    const update = item.state === "update" && !item.doing && (item.kind === "skills" || item.kind === "agents") && !this.busyAt(ctx.on)
      ? button(t, `update-${item.key}`, "Update", () => { request({ op: "update", on: ctx.on, project: this.project, updates: [{ kind: item.kind, scope: item.scope, name: item.update, label: item.label }] }); }, { small: true })
      : null;
    return line(t, `row-${item.key}`, mark, item.notice ? item.reason || item.label : item.label,
      [item.notice ? null : item.root, rowState(item, showScope)].filter(Boolean).join(" · "), () => this.openPreview(item, ctx), update, item.state === "off");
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
    } catch (e) { channel.say("error", `Preview could not open: ${e?.message ?? e}`); }
  }

  updateAll(items, ctx) {
    const seen = new Set(), updates = [];
    for (const i of items) {
      const k = `${i.kind}:${i.scope}`;
      if (i.kind !== "skills" && i.kind !== "agents") continue;
      if (!seen.has(k)) { seen.add(k); updates.push({ kind: i.kind, scope: i.scope, all: true }); }
    }
    request({ op: "update", on: ctx.on, project: this.project, updates });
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

  renderDetectedProject(t, ctx, s, refreshNow, detectedProj, list, busy, activeReq) {
    const addTargets = this.defaultProjectTargets();
    const addingThis = Boolean(busy) && activeReq?.op === "projectAdd" && activeReq?.path === detectedProj.path;
    const addOne = () => request({ op: "projectAdd", on: ctx.on, path: detectedProj.path, title: detectedProj.title, targets: addTargets });
    const srcKeys = detectedProj.sources?.length ? detectedProj.sources : (detectedProj.source ? [detectedProj.source] : []);
    const srcLabels = srcKeys.map((k) => DETECTED_SOURCES[k]?.label ?? k).filter(Boolean);
    const sameName = list.find((p) => p.name === detectedProj.title) ?? null;
    const kv = (k, v, monoVal = false, color = t.foreground) => h_flex().min_h(36).px(12).gap(12).items_center()
      .child(div().w(108).flex_none().text_size(TEXT.small).text_color(t.muted).child(k))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).when(monoVal, (el) => el.font_family(mono())).text_color(color).child(v));
    const addBtn = busy
      ? button(t, "det-page-add", addingThis ? "Adding…" : "Add", null, { icon: addingThis ? spinner(t.muted) : glyphPath("plus"), disabled: true, pill: true })
      : button(t, "det-page-add", "Add", addOne, { kind: "primary", icon: glyphPath("plus"), pill: true });
    const header = this.pageHeader(t, detectedProj.title, {
      s,
      badges: [
        srcLabels.length ? tag(t.muted, srcLabels.join(" · ")) : null,
        tag(t.muted, "detected"),
      ],
      right: [addBtn],
      refreshNow,
    });
    const hero = surfaceCard(s, [
      h_flex().w_full().px(14).py(12).gap(12).items_center()
        .child(navIcon("nav-project", 32))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child("Not managed by Skillshare yet"))
          .child(div().truncate().text_size(TEXT.small).text_color(t.muted).child("Add this project to manage its skills and harnesses from Skillshare."))),
    ], "detected-hero");
    const detailRows = [
      kv("Path", detectedProj.path, true),
      srcLabels.length ? kv("Detected by", srcLabels.join(", ")) : null,
      kv("Harnesses", addTargets.join(", ")),
      kv("Storage", "Local (machine-only)", false, t.muted),
      sameName ? kv("Conflict", `Registered "${sameName.name}" at ${sameName.root || sameName.path}${sameName.missing ? " (folder missing)" : ""}`, false, t.blocked) : null,
    ].filter(Boolean);
    return v_flex().id("detected-project-page").flex_1().min_w(0).h_full().min_h(0)
      .child(header)
      .child(div().id("detected-project").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().px(24).pt(4).pb(24).gap(16)
          .child(hero)
          .child(surfaceGroup(s, t, "Details", null, surfaceCard(s, separatedRows(s, detailRows), "detected-info")))));
  }

  renderMissingProject(t, ctx, s, refreshNow, selected, sum, busy, activeReq) {
    const archivingThis = Boolean(busy) && activeReq?.op === "projectRemove" && activeReq?.projectName === selected.name;
    const archiveOne = () => request({ op: "projectRemove", on: ctx.on, projectName: selected.name, shared: selected.origin === "shared" });
    const kv = (k, v, monoVal = false, color = t.foreground) => h_flex().min_h(36).px(12).gap(12).items_center()
      .child(div().w(108).flex_none().text_size(TEXT.small).text_color(t.muted).child(k))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).when(monoVal, (el) => el.font_family(mono())).text_color(color).child(v));
    const archiveItem = capsuleItem(t, s, `parchive-${selected.name}`, {
      icon: archivingThis ? spinner(t.muted) : glyphPath("trash"),
      tip: "Archive",
      onClick: busy ? null : archiveOne,
      disabled: busy,
      color: t.ansi1,
      hoverColor: t.ansi1,
    });
    const header = this.pageHeader(t, selected.name, {
      s,
      badges: [
        tag(t.muted, selected.origin === "local" ? "local" : "shared"),
        tag(t.muted, "folder missing"),
      ],
      capsule: [archiveItem],
      refreshNow,
    });
    const hero = surfaceCard(s, [
      h_flex().w_full().px(14).py(12).gap(12).items_center()
        .child(navIcon("nav-project-missing", 32))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child("Project folder not found"))
          .child(div().truncate().text_size(TEXT.small).text_color(t.muted).child("This folder does not exist at this path on this machine."))),
    ], `pmissing-${selected.name}`);
    const detailRows = [
      kv("Path", selected.root || selected.path || "—", true),
      kv("Origin", selected.origin === "local" ? "Local (machine-only)" : "Shared (config.yaml)", false, t.muted),
      kv("Harnesses", (selected.targets ?? []).join(", ") || "None"),
      kv("Skills", sum.skills.length ? plural(sum.skills.length, "skill") : "None", false, t.muted),
    ];
    return v_flex().id("missing-project-page").flex_1().min_w(0).h_full().min_h(0)
      .child(header)
      .child(div().id("missing-project").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().px(24).pt(4).pb(24).gap(16)
          .child(hero)
          .child(surfaceGroup(s, t, "Details", null, surfaceCard(s, separatedRows(s, detailRows), `pmissing-info-${selected.name}`)))));
  }

  renderProjects(t, ctx, s = dualSurfaces(t), refreshNow = null) {
    if (!ctx) return v_flex().flex_1().p(24).child(note(t, "Open a space to see its projects."));
    if (!this._selectProjectSkills) this.initSelectors();
    const busy = this.busyAt(ctx.on);
    const activeReq = this.activeOpAt(ctx.on);
    const g = this.raw?.global;
    const { list, summaries, detected, availableHarnesses } = this.projectData();
    const detectedProj = this.selectedDetected ? detected.find((d) => d.path === this.selectedDetected) ?? null : null;
    if (detectedProj) return this.renderDetectedProject(t, ctx, s, refreshNow, detectedProj, list, busy, activeReq);
    const selected = list.find((p) => p.name === this.selectedProject) ?? list[0] ?? null;

    if (!selected) {
      const sourceNames = Object.values(DETECTED_SOURCES).map((x) => x.label).join(" or ");
      return v_flex().flex_1().min_w(0).min_h(0)
        .child(this.pageHeader(t, "Projects", { refreshNow }))
        .child(v_flex().px(24).py(12).child(note(t, !this.projectKnown && !this.loadedAt ? "Reading projects…" : `Select a project from the sidebar or add one detected from ${sourceNames}.`)));
    }

    const sum = summaries.get(selected.name);
    if (selected.missing) return this.renderMissingProject(t, ctx, s, refreshNow, selected, sum, busy, activeReq);
    const listed = this._selectProjectSkills(selected, g, this.items, this.query, this.descriptions);
    const syncingThis = Boolean(busy) && activeReq?.op === "projectSync" && activeReq?.projectName === selected.name;
    const syncOne = () => request({ op: "projectSync", on: ctx.on, projectName: selected.name, targets: sum.targetNames });
    const projectHarnesses = sortHarnesses([...availableHarnesses, ...(selected.targets ?? [])]);
    const toggleHarness = (h, cx) => {
      const currentProj = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
      const curTargets = currentProj.targets ?? [];
      const isOn = curTargets.includes(h);
      const next = isOn ? curTargets.filter((x) => x !== h) : [...curTargets, h];
      if (!next.length) return;
      this.enqueueOrRun({ op: "projectEditTargets", on: ctx.on, projectName: selected.name, targets: next }, cx);
    };
    const toggleSkill = (it, enabled, cx) => {
      const currentProj = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
      const next = nextProjectSkillFilter(currentProj, enabled ? { remove: [it.name] } : { add: [it.name] });
      this.enqueueOrRun({ op: "projectEditSkills", on: ctx.on, projectName: selected.name, include: next.include, exclude: next.exclude }, cx);
    };
    const openProjImport = () => this.openInstall(ctx, {
      dest: { kind: "project", label: selected.name, project: selected },
    });

    const syncPrimary = !selected.missing && !busy && sum.drift > 0;
    const projToolbar = h_flex().flex_none().gap(8).items_center()
      .child(sectionAction(t, `padd-${selected.name}`, "Add", openProjImport, { icon: glyphPath("plus-circle") }))
      .child(sectionAction(
        t,
        `psync-${selected.name}`,
        syncingThis ? "Syncing…" : "Sync",
        selected.missing || busy ? () => {} : syncOne,
        { icon: syncingThis ? spinner(t.muted) : glyphPath("sync"), color: syncPrimary ? t.accent : t.muted, disabled: selected.missing || busy },
      ));

    const isShared = selected.origin === "shared";
    const gitOn = Boolean(selected.gitExcludeOn);
    const toggleOrigin = (cx) => {
      const cur = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
      this.enqueueOrRun({ op: "projectSetOrigin", on: ctx.on, projectName: selected.name, shared: cur.origin !== "shared" }, cx);
    };
    const toggleGitExclude = (cx) => {
      const cur = (this.projects ?? []).find((x) => x.name === selected.name) ?? selected;
      this.enqueueOrRun({ op: "projectEditGitExclude", on: ctx.on, projectName: selected.name, gitExclude: !cur.gitExcludeOn }, cx);
    };
    const headerToggle = (id, iconPath, active, tip, onClick) => div().id(id).size(24).flex_none().flex().items_center().justify_center()
      .rounded(RADIUS.control).cursor_pointer()
      .hover((st) => st.bg(s.rowHover))
      .tooltip(tip)
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(svg(iconPath).size(14).flex_none().text_color(active ? t.foreground : t.dim));

    const header = this.pageHeader(t, selected.name, {
      s,
      badges: [
        headerToggle(`porg-${selected.name}`, "mods/tendr/icons/host/cloud.svg", isShared, isShared ? "Shared" : "Local", toggleOrigin),
        headerToggle(`pgit-${selected.name}`, glyphPath("git"), gitOn, "Git exclude", toggleGitExclude),
      ],
      refreshNow,
    });

    const harnessBar = h_flex().gap(6).items_center().flex_wrap()
      .child(div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child("Harnesses"))
      .children(projectHarnesses.map((h) => {
        const active = (selected.targets ?? []).includes(h);
        return h_flex().id(`ph-${selected.name}-${h}`).h(24).px(9).gap(5).flex_none().items_center().rounded_full()
          .border_1().border_color(active ? s.border : s.subtleBorder)
          .bg(active ? s.card : CLEAR)
          .cursor_pointer().hover((st) => st.bg(s.rowHover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => toggleHarness(h, cx))
          .child(agentIcon(t, h, 13, { active }))
          .child(div().text_size(TEXT.tiny).font_medium().text_color(active ? t.foreground : t.muted).child(h));
      }));

    const tools = v_flex().flex_none().px(24).pb(12).gap(10)
      .when(Boolean(selected.root || selected.path), (el) => el
        .child(div().truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(selected.root || selected.path || "")))
      .child(harnessBar)
      .child(field(t, "skill-filter", this.filter, { icon: glyphPath("search"), pill: true, bg: s.field }));

    let skillRows;
    if (!this.loadedAt && !listed.length && !this.error) {
      skillRows = v_flex().px(24).child(skeleton(t, 6));
    } else if (!listed.length) {
      skillRows = v_flex().px(24).pb(24)
        .child(surfaceGroup(s, t, "Skills", "0 in Library", surfaceCard(s, [div().p(14).child(note(t, this.query ? "Nothing matches the filter." : "No skills in Library yet. Click Add to install one."))]), projToolbar));
    } else {
      const orderedListed = this.stableOrder(`project:${selected.name}`, listed);
      const activeCount = orderedListed.filter((r) => r.enabled).length;
      const cardRows = orderedListed.map(({ item: it, enabled, description, version }) => {
        const statusColor = enabled && (needsLook(it) || it.diagnostic) ? t.blocked
          : enabled ? ({ update: t.accent, sync: t.blocked, missing: t.ansi1, off: t.muted }[it.state] ?? null) : null;
        return h_flex().id(`prow-${selected.name}-${it.key}`).px(12).py(10).gap(12).items_center()
          .cursor_pointer().hover((st) => st.bg(s.rowHover))
          .on_mouse_down("left", stop)
          .on_click(() => this.openPreview(it, ctx))
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(h_flex().min_w(0).gap(6).items_center()
              .when(Boolean(statusColor), (el) => el.child(dot(statusColor, 6, it.state === "missing" || it.state === "off")))
              .child(div().min_w(0).truncate().text_size(TEXT.body).font_medium().text_color(enabled ? t.foreground : t.muted).child(it.label))
              .when(Boolean(version), (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.dim).child(version))))
            .child(div().text_size(TEXT.small).line_height("17px").max_h(34).overflow_hidden().text_color(enabled ? t.muted : t.dim)
              .child(description || rowState(it, false))))
          .child(toggle(t, `ptog-${selected.name}-${it.key}`, enabled, (cx) => toggleSkill(it, enabled, cx)));
      });
      skillRows = v_flex().px(24).pb(24)
        .child(surfaceGroup(s, t, "Skills", `${activeCount} active · ${orderedListed.length} in Library`, surfaceCard(s, separatedRows(s, cardRows), `plist-${selected.name}`), projToolbar));
    }
    return v_flex().id("projects-page").flex_1().min_w(0).h_full().min_h(0)
      .child(header).child(tools)
      .child(div().id("projects").flex_1().min_h(0).overflow_y_scrollbar().child(skillRows));
  }

  renderMachines(t, s = dualSurfaces(t), refreshNow = null) {
    const all = Object.values(this.machines);
    const list = all.filter((m) => !m.missing && !m.unavailable).sort((a, b) => (a.here ? -1 : b.here ? 1 : a.label.localeCompare(b.label)));
    const latest = list.reduce((v, m) => (m.version ? (v ? newerVersion(v, m.version) : m.version) : v), null);
    const checkedText = this.machinesAt
      ? (Date.now() - this.machinesAt < 60000 ? "Checked just now" : `Checked ${ago(Date.now() - this.machinesAt)}`)
      : null;
    const header = this.pageHeader(t, "Machines", {
      s,
      right: [checkedText ? div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(checkedText) : null],
      refreshNow,
    });
    const cards = list.map((m) => {
      const newer = m.update && m.latest ? m.latest : latest && m.version && newerVersion(latest, m.version) !== m.version ? latest : null;
      const busy = this.busyAt(m.on), doing = busy ? channel.textAt(m.on) ?? "" : "";
      const active = this.activeOpAt(m.on);
      const phase = opPolicy(active?.op).phase;
      const upgrading = busy && (phase === "upgrade" || /^Updating skillshare/.test(doing));
      const pulling = busy && (phase === "pull" || /^Pull|both ways/.test(doing));
      const syncing = pulling || (busy && (phase === "sync" || /^Sync/.test(doing)));
      const syncingHere = busy && !upgrading && (syncing || phase === "pull" || phase === "sync");
      const waits = m.pending ?? [], drift = m.drift > 0, late = Boolean(m.git?.behind);
      const dirty = m.git?.files?.length ?? 0, ahead = m.git?.ahead ?? 0, local = Boolean(dirty || ahead);
      const remote = remoteLine(m.git);
      const ok = !m.missing && !m.checking && !m.error, attention = ok && (late || drift || local);
      const who = waitingNames(waits);
      const health = m.doctor?.errors ? [plural(m.doctor.errors, "error"), t.ansi1] : m.doctor?.warnings ? [plural(m.doctor.warnings, "warning"), t.muted] : null;
      const sync = () => request({ op: "sync", on: m.on, project: null, scopes: ["global"], plugins: false, label: m.label, machines: true });
      const pull = () => request({ op: "pullsync", on: m.on, label: m.label });
      const both = () => openDialog({ width: 460, height: 360, props: { role: "syncboth", on: m.on, repo: m.git?.top ?? null, git: m.git, label: m.here ? null : m.label } });
      const [act, label] = !m.git?.repo ? [sync, "Sync"] : needsBothWays(m.git) ? [both, "Sync both ways"] : [pull, "Pull and sync"];
      const kv = (k, v, color = t.foreground) => h_flex().min_h(34).px(12).gap(12).items_center()
        .child(div().w(72).flex_none().text_size(TEXT.small).text_color(t.muted).child(k))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(color).child(v));
      const rows = [
        h_flex().h(42).px(12).gap(8).items_center()
          .when(m.checking, (el) => el.child(spinner(t.muted)))
          .when(Boolean(m.error), (el) => el.child(dot(t.ansi1)))
          .when(attention, (el) => el.child(dot(t.blocked)))
          .child(div().min_w(0).truncate().text_size(TEXT.body).font_semibold().child(m.label))
          .when(m.here, (el) => el.child(tag(t.muted, "Local")))
          .child(div().flex_1())
          .child(newer ? tag(t.muted, `v${m.version} · update`) : div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(m.checking ? "checking…" : m.version ? `v${m.version}` : "")),
      ];
      if (m.error) rows.push(div().px(12).py(10).child(note(t, m.error, t.ansi1)));
      if (ok) {
        rows.push(
          kv("Source", pulling ? "pulling…" : (m.git?.repo ? remote : "no git"), late || local ? t.blocked : (m.git?.repo ? t.foreground : t.muted)),
          kv("Targets", syncing ? "syncing…" : `${plural(m.targets ?? 0, "target")} · ${drift ? `${m.drift} to sync` : "in sync"}`, drift ? t.blocked : t.foreground),
        );
        if (waits.length > 0) rows.push(kv("Waiting", who, t.muted));
        if (health) rows.push(kv("Doctor", health[0], health[1]));
        rows.push(h_flex().h(44).px(12).gap(8).items_center()
          .child(busy ? button(t, `ps-${m.label}`, syncingHere ? "Working…" : label, null, { small: true, icon: syncingHere && spinner(t.muted), disabled: true, pill: true })
            : attention ? button(t, `ps-${m.label}`, label, act, { kind: "primary", small: true, pill: true }) : button(t, `ps-${m.label}`, label, act, { small: true, pill: true }))
          .when(Boolean(newer) || upgrading, (el) => el.child(busy
            ? button(t, `up-${m.label}`, upgrading ? "Updating…" : `Update to ${String(newer).replace(/^v/, "")}`, null, { small: true, icon: upgrading && spinner(t.muted), disabled: true, pill: true })
            : button(t, `up-${m.label}`, `Update to ${String(newer).replace(/^v/, "")}`, () => openDialog({ width: 440, height: 220, props: { role: "upgrade", on: m.on, label: m.label, from: m.version, to: newer } }), { small: true, pill: true }))));
      }
      return surfaceCard(s, separatedRows(s, rows), `m-${m.label}`);
    });
    return v_flex().flex_1().min_h(0)
      .child(header)
      .child(div().id("machines").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().px(24).pt(4).pb(24).gap(16)
          .children(cards.length ? cards : all.length ? [note(t, "No machines with skillshare found.")] : [0, 1].map((i) => surfaceCard(s, [
            h_flex().h(40).px(12).gap(8).items_center().child(bone(t, i ? 84 : 132)).child(div().flex_1()).child(bone(t, 44, 8)),
            v_flex().px(12).py(8).gap(6).child(bone(t, 180, 9)).child(bone(t, 150, 9)),
            h_flex().h(42).px(12).items_center().child(div().w(104).h(24).rounded_full().bg(t.raised)),
          ]).loop("opacity", PULSE)))));
  }

  noticeExpired(n) {
    if (this.hoveringNotice) return false;
    if (this.noticeHoldUntil && Date.now() < this.noticeHoldUntil) return false;
    return expired(n);
  }

  renderStatus(t, s = dualSurfaces(t)) {
    const bar = this.statusBar(t, s);
    if (!bar) return null;
    return div().id("status").flex_none().px(24).pt(4).pb(14).child(bar);
  }

  statusBar(t, s = dualSurfaces(t)) {
    const n = channel.notice(), busy = channel.busyText();
    const quietLight = new Set(["projectEditSkills", "projectEditTargets", "projectEditGitExclude", "projectSetOrigin", "globalEditSkills"]);
    const activeOps = this.pending.filter((r) => !r.ended);
    const onlyLightToggle = activeOps.length > 0 && activeOps.every((r) => quietLight.has(r.op));
    if (busy && !onlyLightToggle) {
      return h_flex().min_h(36).px(14).py(9).gap(9).items_center().rounded(RADIUS.card)
        .bg(s.card).border_1().border_color(s.border)
        .text_size(TEXT.small).text_color(t.muted)
        .child(spinner(t.muted, 13))
        .child(div().flex_1().min_w(0).line_height("18px").child(busy));
    }
    const copyNotice = (text, cx) => {
      try { cx.write_to_clipboard(text); } catch {}
      this.copiedNoticeText = text;
      this.copiedNoticeAt = Date.now();
      cx.notify();
    };
    const isCopied = (text) => Boolean(this.copiedNoticeText === text && Date.now() - this.copiedNoticeAt < 2000);
    const onNoticeHover = (hovered, cx) => {
      this.hoveringNotice = Boolean(hovered);
      if (!hovered) this.noticeHoldUntil = Date.now() + 2500;
      cx.notify();
    };
    if (!n || this.noticeExpired(n) || (n.kind !== "warn" && n.kind !== "error")) {
      if (this.stopped) {
        const text = "Pull stopped · same files changed";
        const copied = isCopied(text);
        return h_flex().id("notice").min_h(36).px(14).py(9).gap(10).items_center().rounded(RADIUS.card)
          .bg(s.card).border_1().border_color(tint(copied ? t.ansi2 : t.ansi1, "44"))
          .cursor_pointer().hover((st) => st.bg(s.rowHover))
          .on_hover(onNoticeHover)
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => copyNotice(text, cx))
          .child(icon(copied ? "check" : "alert", 14, copied ? t.ansi2 : t.ansi1))
          .child(div().flex_1().min_w(0).text_size(TEXT.small).line_height("18px").text_color(copied ? t.ansi2 : t.foreground).child(copied ? "Copied" : text))
          .child(button(t, "review", "Review conflicts", () => this.openConflict(), { small: true, pill: true }));
      }
      return null;
    }
    const accent = n.kind === "error" ? t.ansi1 : t.blocked;
    const copied = isCopied(n.text);
    const force = n.kind === "warn" ? this.forceSync : null;
    return h_flex().id("notice").min_h(36).px(14).py(9).gap(10).items_center().rounded(RADIUS.card)
      .bg(s.card).border_1().border_color(tint(copied ? t.ansi2 : accent, "44"))
      .cursor_pointer().hover((st) => st.bg(s.rowHover))
      .on_hover(onNoticeHover)
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => copyNotice(n.text, cx))
      .child(icon(copied ? "check" : "alert", 14, copied ? t.ansi2 : accent))
      .child(div().flex_1().min_w(0).text_size(TEXT.small).line_height("18px").text_color(copied ? t.ansi2 : t.foreground).child(copied ? "Copied" : n.text))
      .when(Boolean(force), (el) => el.child(button(t, "force-sync", "Force sync", () => { const req = this.forceSync; this.forceSync = null; this.hoveringNotice = false; this.noticeHoldUntil = 0; if (req) request(req); }, { small: true, pill: true })))
      .child(iconButton(t, "notice-x", glyphPath("close"), "Dismiss", () => { this.forceSync = null; this.copiedNoticeText = null; this.hoveringNotice = false; this.noticeHoldUntil = 0; channel.clearNotice(); }, { size: 20 }));
  }

  openConflict() {
    const c = this.stopped;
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
