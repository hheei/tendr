// @ts-check
import { div, image, svg } from "gpui-kit";
import { InputState, Popup, h_flex, v_flex } from "gpui-base";
import { closeOverlay, notify, props, setShared, settings, shared, theme, window } from "herdr";
import { SLURM_OVERLAY_KEY } from "../lib/keys.js";
import { hostLabel } from "../lib/hosts.js";
import { openPointerPopup } from "../lib/popup.js";
import { dualSurfaces } from "../lib/surfaces.js";
import {
  RADIUS, TEXT, button, dot, field, floating, iconButton, menuHeight, menuRow, navRow, sectionAction, segments,
  separatedRows, spinner, stop, surfaceCard, surfaceGroup, tag, windowFrame, windowLights,
} from "../lib/ui.js";
import {
  filterJobs, filterModules, formatGresModel, formatMemMb, formatTres,
  sortJobs, sortModules, sortPartitions, stateColor, summarizeJobs,
} from "./model.js";
import {
  discoverCandidateHosts, fetchClusterModules, fetchClusterSnapshot,
} from "./ops.js";
import { SLURM_DIRTY_KEY, closeSlurmDialog, initSlurmDialog, openSlurmJobDialog, renderSlurmDialog } from "./dialog.js";
import {
  closeSlurmModuleDialog, initSlurmModuleDialog, openSlurmModuleDialog, renderSlurmModuleDialog,
} from "./module-dialog.js";
import { SLURM_HOST_MENU_ACTION_KEY } from "./overlays.js";

export {
  SLURM_OVERLAY_KEY,
  initSlurmDialog, renderSlurmDialog, closeSlurmDialog,
  initSlurmModuleDialog, renderSlurmModuleDialog, closeSlurmModuleDialog,
};

const SLURM_STATE_KEY = "tendr.slurm.state";
const ALL_CLUSTERS = "__all__";
const POLL_MS = 15_000;
const PARTITIONS_TTL_MS = 60_000;
const MAX_REFRESH_CONCURRENCY = 2;
const MODULES_PAGE_STEP = 150;

const mono = () => String(settings()?.font_family || "Menlo");
const navIcon = (name, size = 20) => image(`mods/tendr/icons/skillshare/${name}.svg`).size(size).flex_none();

function makeClusterRecord(host) {
  return {
    host,
    version: "",
    user: "",
    jobs: /** @type {import("./model.js").SlurmJob[]} */ ([]),
    partitions: /** @type {import("./model.js").SlurmPartition[]} */ ([]),
    history: /** @type {import("./model.js").SlurmHistoryJob[] | null} */ (null),
    modules: /** @type {import("./model.js").SlurmModule[] | null} */ (null),
    modulesVersion: "",
    modulesLoading: false,
    modulesAt: 0,
    modulesError: /** @type {string | null} */ (null),
    loading: false,
    loadedAt: 0,
    partsAt: 0,
    failCount: 0,
    nextPollAt: 0,
    error: /** @type {string | null} */ (null),
  };
}

function saveState(view) {
  setShared(SLURM_STATE_KEY, {
    clusters: view.clusterHosts,
    selectedCluster: view.selectedCluster,
    tab: view.tab,
    mine: view.mine,
    jobSort: view.jobSort,
    partSort: view.partSort,
    modSort: view.modSort,
  });
}

function targetHosts(view) {
  if (view.selectedCluster !== ALL_CLUSTERS && view.clusterHosts.includes(view.selectedCluster)) {
    return [view.selectedCluster];
  }
  return [...view.clusterHosts];
}

function jobsFor(view, hosts, stateFilter = view.stateFilter) {
  /** @type {import("./model.js").SlurmJob[]} */
  const all = [];
  for (const h of hosts) {
    const rec = view.clusters.get(h);
    if (rec?.jobs?.length) all.push(...rec.jobs);
  }
  return filterJobs(all, view.query, stateFilter);
}

function partitionsFor(view, hosts, partFilter = view.partFilter) {
  /** @type {import("./model.js").SlurmPartition[]} */
  const all = [];
  for (const h of hosts) {
    const rec = view.clusters.get(h);
    if (rec?.partitions?.length) all.push(...rec.partitions);
  }
  const q = String(view.query ?? "").trim().toLowerCase();
  return all.filter((p) => {
    if (partFilter === "free" && p.nodesIdle <= 0 && p.nodesMixed <= 0) return false;
    if (partFilter === "gpu" && !p.gres) return false;
    if (!q) return true;
    return `${p.host ?? "local"} ${p.partition} ${p.gres} ${p.avail} ${p.memoryPerNode}`.toLowerCase().includes(q);
  });
}

function historyFor(view, hosts) {
  /** @type {import("./model.js").SlurmHistoryJob[]} */
  const all = [];
  for (const h of hosts) {
    const rec = view.clusters.get(h);
    if (rec?.history?.length) all.push(...rec.history);
  }
  const q = String(view.query ?? "").trim().toLowerCase();
  if (!q) return all;
  return all.filter((j) => `${j.host ?? "local"} ${j.id} ${j.name} ${j.partition} ${j.state} ${j.workDir}`.toLowerCase().includes(q));
}

function modulesFor(view, hosts, modFilter = view.moduleFilter) {
  /** @type {import("./model.js").SlurmModule[]} */
  const all = [];
  for (const h of hosts) {
    const rec = view.clusters.get(h);
    if (rec?.modules?.length) all.push(...rec.modules);
  }
  return filterModules(all, view.query, modFilter);
}

function refreshModules(view, hosts, cx, { force = false } = {}) {
  if (view.closed || !hosts.length) return;
  const eligible = hosts.filter((host) => {
    let rec = view.clusters.get(host);
    if (!rec) {
      rec = makeClusterRecord(host);
      view.clusters.set(host, rec);
    }
    if (rec.modulesLoading) return false;
    if (!force && rec.modulesAt > 0) return false;
    return true;
  });
  if (!eligible.length) return;
  for (const host of eligible) view.clusters.get(host).modulesLoading = true;
  cx.notify();
  let idx = 0;
  const worker = async (context) => {
    while (idx < eligible.length && !view.closed) {
      const host = eligible[idx++];
      const rec = view.clusters.get(host);
      try {
        const res = await fetchClusterModules(host);
        if (view.closed) return;
        if (res.missing) {
          rec.modules = [];
          rec.modulesVersion = "";
          rec.modulesError = "Environment Modules not found on host";
          rec.modulesAt = Date.now();
        } else {
          rec.modules = res.modules;
          rec.modulesVersion = res.version;
          rec.modulesError = null;
          rec.modulesAt = Date.now();
        }
      } catch (err) {
        if (view.closed) return;
        rec.modulesError = String(/** @type {any} */ (err)?.message ?? err);
      } finally {
        rec.modulesLoading = false;
        if (!view.closed) context.notify();
      }
    }
  };
  cx.spawn(async (context) => {
    const n = Math.min(MAX_REFRESH_CONCURRENCY, eligible.length);
    await Promise.all(Array.from({ length: n }, () => worker(context)));
  });
}

function refreshHosts(view, hosts, cx, { includeHistory = false, forcePartitions = false, background = false } = {}) {
  if (view.closed || !hosts.length) return;
  const now = Date.now();
  const eligible = hosts.filter((host) => {
    let rec = view.clusters.get(host);
    if (!rec) {
      rec = makeClusterRecord(host);
      view.clusters.set(host, rec);
    }
    if (rec.loading) return false;
    if (background && rec.nextPollAt > now) return false;
    return true;
  });
  if (!eligible.length) return;
  const mine = view.mine;
  for (const host of eligible) view.clusters.get(host).loading = true;
  cx.notify();
  let idx = 0;
  const worker = async (context) => {
    while (idx < eligible.length && !view.closed) {
      const host = eligible[idx++];
      const rec = view.clusters.get(host);
      const wantParts = forcePartitions || view.tab === "partitions" || !rec.partsAt || (Date.now() - rec.partsAt >= PARTITIONS_TTL_MS);
      try {
        const snap = await fetchClusterSnapshot(host, { mine, includePartitions: wantParts, includeHistory });
        if (view.closed) return;
        if (snap.missing) {
          rec.error = "Slurm not found on host";
          rec.jobs = [];
          rec.partitions = [];
          rec.failCount += 1;
          rec.nextPollAt = Date.now() + Math.min(120_000, POLL_MS * (2 ** Math.min(3, rec.failCount)));
        } else {
          rec.version = snap.version;
          rec.user = snap.user;
          rec.jobs = snap.jobs;
          if (snap.partitions !== null) {
            rec.partitions = snap.partitions;
            rec.partsAt = Date.now();
          }
          if (snap.history !== null) rec.history = snap.history;
          rec.error = null;
          rec.failCount = 0;
          rec.nextPollAt = 0;
          rec.loadedAt = Date.now();
        }
      } catch (err) {
        if (view.closed) return;
        rec.error = String(/** @type {any} */ (err)?.message ?? err);
        rec.failCount += 1;
        rec.nextPollAt = Date.now() + Math.min(120_000, POLL_MS * (2 ** Math.min(3, rec.failCount)));
      } finally {
        rec.loading = false;
        if (!view.closed) context.notify();
      }
    }
  };
  cx.spawn(async (context) => {
    const n = Math.min(MAX_REFRESH_CONCURRENCY, eligible.length);
    await Promise.all(Array.from({ length: n }, () => worker(context)));
  });
}

function loadCandidateHosts(view, cx) {
  if (view.candidatesLoading || view.closed) return;
  view.candidatesLoading = true;
  cx.notify();
  cx.spawn(async (context) => {
    try {
      const list = await discoverCandidateHosts();
      if (view.closed) return;
      view.candidateHosts = list;
    } catch {
      if (!view.closed) view.candidateHosts = [null];
    } finally {
      view.candidatesLoading = false;
      if (!view.closed) context.notify();
    }
  });
}

function addCluster(view, rawHost, cx) {
  const host = rawHost === null || rawHost === "" ? null : String(rawHost).trim();
  if (rawHost !== null && !host) return;
  view.addMenuOpen = false;
  view.addHostQuery = "";
  view.addHostInput?.set_value?.("");
  view.handle.focus();
  if (!view.clusterHosts.includes(host)) {
    view.clusterHosts = [...view.clusterHosts, host].sort((a, b) => (a === null ? -1 : b === null ? 1 : String(a).localeCompare(String(b))));
    if (!view.clusters.has(host)) view.clusters.set(host, makeClusterRecord(host));
    saveState(view);
  }
  refreshHosts(view, [host], cx, { includeHistory: view.tab === "jobs" && view.stateFilter === "history", forcePartitions: true });
  if (view.tab === "modules") refreshModules(view, [host], cx);
  cx.notify();
}

function removeCluster(view, host, cx) {
  view.clusterHosts = view.clusterHosts.filter((h) => h !== host);
  view.clusters.delete(host);
  if (view.selectedCluster === host) view.selectedCluster = ALL_CLUSTERS;
  saveState(view);
  cx.notify();
}

function selectCluster(view, nextCluster, cx) {
  if (view.query) {
    view.query = "";
    view.filterInput?.set_value?.("");
  }
  view.modulesLimit = MODULES_PAGE_STEP;
  view.selectedCluster = nextCluster;
  saveState(view);
  refreshHosts(view, targetHosts(view), cx, { includeHistory: view.tab === "jobs" && view.stateFilter === "history" });
  if (view.tab === "modules") refreshModules(view, targetHosts(view), cx);
}

export function initSlurm(view, cx) {
  const overlayId = /** @type {any} */ (props())?.overlay ?? null;
  view.overlayId = overlayId;
  if (overlayId) setShared(SLURM_OVERLAY_KEY, overlayId);
  view.closed = false;
  view.overClose = false;
  view.handle = cx.focus_handle();
  view.handle.focus();

  const saved = /** @type {{ clusters?: (string | null)[], selectedCluster?: string | null, tab?: string, mine?: boolean, jobSort?: { key: string, dir: "asc" | "desc" }, partSort?: { key: string, dir: "asc" | "desc" }, modSort?: { key: string, dir: "asc" | "desc" } } | undefined} */ (shared(SLURM_STATE_KEY));
  view.clusterHosts = Array.isArray(saved?.clusters) ? [...saved.clusters] : [];
  view.selectedCluster = saved?.selectedCluster !== undefined ? saved.selectedCluster : ALL_CLUSTERS;
  if (view.selectedCluster !== ALL_CLUSTERS && !view.clusterHosts.includes(view.selectedCluster)) {
    view.selectedCluster = ALL_CLUSTERS;
  }
  const savedTab = saved?.tab ?? "";
  view.tab = savedTab === "partitions" || savedTab === "modules" ? savedTab : "jobs";
  view.stateFilter = savedTab === "history" ? "history" : "all";
  view.partFilter = /** @type {"all" | "free" | "gpu"} */ ("all");
  view.moduleFilter = /** @type {"all" | "default" | "personal"} */ ("all");
  view.modulesLimit = MODULES_PAGE_STEP;
  view.mine = typeof saved?.mine === "boolean" ? saved.mine : true;
  view.jobSort = saved?.jobSort?.key ? saved.jobSort : { key: "submitTime", dir: "desc" };
  view.partSort = saved?.partSort?.key ? saved.partSort : { key: "nodes", dir: "desc" };
  view.modSort = saved?.modSort?.key ? saved.modSort : { key: "module", dir: "asc" };
  view.query = "";
  view.filterFocused = false;
  view.addMenuOpen = false;
  view.overAddBtn = false;
  view.candidateHosts = /** @type {(string | null)[] | null} */ (null);
  view.candidatesLoading = false;
  view.addHostQuery = "";
  view.clusters = new Map(view.clusterHosts.map((h) => [h, makeClusterRecord(h)]));

  view.filterInput = InputState.new({ placeholder: "Filter…" });
  view.filterInput.on("change", (_e, context) => {
    view.query = view.filterInput.value();
    view.modulesLimit = MODULES_PAGE_STEP;
    context.notify();
  });
  view.filterInput.on("focus", (_e, context) => { view.filterFocused = true; context.notify(); });
  view.filterInput.on("blur", (_e, context) => { view.filterFocused = false; context.notify(); });

  view.addHostInput = InputState.new({ placeholder: "Host alias…" });
  view.addHostInput.on("change", (_e, context) => {
    view.addHostQuery = view.addHostInput.value();
    context.notify();
  });
  view.addHostInput.on("submit", (_e, context) => {
    const typed = view.addHostInput.value().trim();
    if (typed) addCluster(view, typed, context);
  });

  view.lastDirtySeq = Number(/** @type {any} */ (shared(SLURM_DIRTY_KEY))?.seq) || 0;
  view.lastMenuSeq = Number(/** @type {any} */ (shared(SLURM_HOST_MENU_ACTION_KEY))?.seq) || 0;

  if (view.clusterHosts.length) {
    refreshHosts(view, targetHosts(view), cx, { includeHistory: view.tab === "jobs" && view.stateFilter === "history", forcePartitions: true });
    if (view.tab === "modules") refreshModules(view, targetHosts(view), cx);
  }

  cx.timer.every(POLL_MS, (context) => {
    if (view.closed || window()?.active === false) return;
    const hosts = targetHosts(view);
    if (hosts.length) refreshHosts(view, hosts, context, { includeHistory: false, background: true });
  });
}

export function closeSlurm(view) {
  view.closed = true;
  if (view?.overlayId && shared(SLURM_OVERLAY_KEY) === view.overlayId) {
    setShared(SLURM_OVERLAY_KEY, null);
  }
}

function formatStateLabel(code, full) {
  const map = { R: "Running", PD: "Pending", CG: "Completing", CD: "Completed", CF: "Configuring", F: "Failed", TO: "Timeout", CA: "Cancelled", OOM: "OOM" };
  if (map[code]) return map[code];
  const raw = String(full || code || "Unknown");
  return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
}

function renderJobRow(job, showHost, t, s, partitions) {
  const sc = stateColor(job.stateCode, t);
  const resText = job.gpuSummary ? `${job.cpus}c ${job.gpuSummary}` : job.cpus ? `${job.cpus}c` : `${job.nodes}n`;
  const where = job.nodeList || (job.reason ? `(${job.reason})` : "—");
  return h_flex()
    .id(`slurm-job-${job.key}`)
    .h(36).px(12).gap(8).items_center().cursor_pointer()
    .hover((st) => st.bg(s.rowHover))
    .on_mouse_down("left", stop)
    .on_click(() => openSlurmJobDialog(job, partitions))
    .child(h_flex().w(78).flex_none().gap(6).items_center()
      .child(dot(sc, 6))
      .child(div().truncate().text_size(TEXT.tiny).font_medium().text_color(sc).child(formatStateLabel(job.stateCode, job.state))))
    .when(showHost, (el) => el.child(div().w(62).flex_none().truncate().text_size(TEXT.tiny).text_color(t.muted).child(hostLabel(job.host))))
    .child(div().w(104).flex_none().truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(job.id))
    .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).font_medium().text_color(t.foreground).child(job.name))
    .child(div().w(94).flex_none().truncate().text_size(TEXT.tiny).text_color(t.muted).child(job.partition || "—"))
    .child(div().w(84).flex_none().truncate().text_size(TEXT.tiny).text_color(job.gpuSummary ? t.accent : t.muted).child(resText))
    .child(div().w(70).flex_none().truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(job.timeUsed))
    .child(div().w(98).flex_none().truncate().text_size(TEXT.tiny).text_color(job.nodeList ? t.dim : t.ansi3).child(where));
}

function toggleSort(view, fieldName, key, defaultKey, defaultDir, cx) {
  const cur = view[fieldName];
  if (cur.key === key) {
    if (key !== defaultKey && cur.dir === "asc") {
      view[fieldName] = { key: defaultKey, dir: defaultDir };
    } else {
      view[fieldName] = { key, dir: cur.dir === "desc" ? "asc" : "desc" };
    }
  } else {
    const startDesc = key === "submitTime" || key === "time" || key === "resources" || key === "id" || key === "cpus" || key === "nodes" || key === "mem" || key === "limit" || key === "gres";
    view[fieldName] = { key, dir: startDesc ? "desc" : "asc" };
  }
  saveState(view);
  cx.notify();
}

function sortHeaderCell(t, id, label, active, dir, onClick) {
  return h_flex().id(id).role("button").gap(3).items_center().cursor_pointer()
    .text_color(active ? t.foreground : t.muted)
    .hover((st) => st.text_color(t.foreground))
    .on_mouse_down("left", stop)
    .on_click((_e, cx) => onClick(cx))
    .child(div().truncate().child(label))
    .when(active, (el) => el.child(svg(`mods/tendr/icons/chevron-${dir === "asc" ? "up" : "down"}.svg`).size(10).flex_none().text_color(t.foreground)));
}

function renderJobsTable(view, jobs, showHost, emptyText, t, s) {
  if (!jobs.length) {
    return div().px(24).py(16).text_size(TEXT.small).text_color(t.muted).child(emptyText);
  }
  const sorted = sortJobs(jobs, view.jobSort.key, view.jobSort.dir);
  const col = (key, label, width) => {
    const el = sortHeaderCell(t, `slurm-sort-${key}`, label, view.jobSort.key === key, view.jobSort.dir, (cx) => {
      toggleSort(view, "jobSort", key, "submitTime", "desc", cx);
    });
    return width ? el.w(width).flex_none() : el.flex_1().min_w(0);
  };
  const hdr = h_flex().h(34).px(12).gap(8).items_center().text_size(TEXT.tiny).font_medium()
    .child(col("status", "Status", 78))
    .when(showHost, (el) => el.child(col("cluster", "Cluster", 62)))
    .child(col("id", "Job ID", 104))
    .child(col("name", "Name", 0))
    .child(col("partition", "Partition", 94))
    .child(col("resources", "Resources", 84))
    .child(col("time", "Time", 70))
    .child(col("node", "Node / Reason", 98));
  const rows = sorted.map((j) => renderJobRow(j, showHost, t, s, view.clusters.get(j.host)?.partitions ?? []));
  return v_flex().px(24).pt(4).pb(24)
    .child(surfaceCard(s, separatedRows(s, [hdr, ...rows]), "slurm-jobs-card"));
}

function renderPartitionCard(view, p, showHost, t, s) {
  const hasCapacity = p.nodesIdle > 0 || p.nodesMixed > 0;
  const pct = Math.round(p.utilRatio * 100);
  const barColor = pct >= 90 ? t.ansi3 : t.accent;
  const statusColor = p.avail !== "up" ? t.ansi1 : hasCapacity ? t.ansi2 : t.ansi3;
  const metric = (label, value, color) => v_flex().flex_1().min_w(0).items_center().gap(1)
    .child(div().text_size(TEXT.tiny).text_color(t.dim).child(label))
    .child(div().font_family(mono()).text_size(TEXT.small).font_semibold().text_color(color).child(String(value)));
  const gpuLabel = p.gpuKind ? p.gpuKind.toUpperCase() : "GPU";
  const gpuPct = p.gpuTotal > 0 ? Math.round((p.gpuAlloc / p.gpuTotal) * 100) : 0;
  const gpuModel = p.gpusPerNode ? formatGresModel(p.gpusPerNode) : "";
  const fullAllocNodes = Math.max(0, p.nodesAlloc - p.nodesMixed);
  const specCell = (label, value, { accent = false, tip = null } = {}) => v_flex().flex_1().min_w(0).gap(1)
    .child(div().text_size(TEXT.tiny).text_color(t.dim).child(label))
    .child(div().min_w(0).truncate().font_family(mono()).text_size(TEXT.tiny).text_color(accent ? t.accent : t.foreground)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(value));

  const openPartJobs = (c) => {
    view.selectedCluster = p.host;
    view.tab = "jobs";
    view.stateFilter = "all";
    view.query = p.partition;
    view.filterInput.set_value(p.partition);
    saveState(view);
    c.notify();
  };

  return surfaceCard(s, [
    v_flex().p(14).gap(10).when(!hasCapacity, (el) => el.opacity(0.78))
      .child(v_flex().gap(4)
        .child(h_flex().gap(6).items_center()
          .child(dot(statusColor, 6))
          .child(div().min_w(0).truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(p.partition))
          .when(showHost, (el) => el.child(h_flex().h(18).px(6).flex_none().items_center().rounded(RADIUS.mark).bg(s.field)
            .text_size(TEXT.tiny).text_color(t.muted).child(hostLabel(p.host))))
          .when(p.isDefault, (el) => el.child(tag(t.accent, "default")))
          .when(p.avail !== "up", (el) => el.child(tag(t.ansi1, p.avail)))
          .child(div().flex_1())
          .child(div().flex_none().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(p.timeLimit || "—")))
        .child(h_flex().gap(10).items_center()
          .when(p.runningJobs > 0, (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.muted).child(`${p.runningJobs} running`)))
          .when(p.pendingJobs > 0, (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.ansi3).child(`${p.pendingJobs} queued`)))
          .when(p.runningJobs === 0 && p.pendingJobs === 0, (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.dim).child("Idle")))
          .when(p.nodesDown > 0, (el) => el.child(div().flex_none().text_size(TEXT.tiny).text_color(t.ansi1).child(`${p.nodesDown} down`)))
          .child(div().flex_1())
          .when(p.runningJobs > 0 || p.pendingJobs > 0, (el) => el.child(sectionAction(t, `slurm-part-jobs-${p.host ?? "local"}-${p.partition}`, "Jobs →", openPartJobs, { color: t.muted })))))
      .child(v_flex().gap(6)
        .child(h_flex().rounded(RADIUS.control).bg(s.field).px(6).py(7).gap(4)
          .child(metric("Used", p.userUsedNodes, p.userUsedNodes > 0 ? t.accent : t.muted))
          .child(metric("Grp", p.groupUsedNodes, p.groupUsedNodes > 0 ? t.foreground : t.muted))
          .child(metric("Free", p.nodesIdle, p.nodesIdle > 0 ? t.ansi2 : t.dim))
          .child(metric("Mix", p.nodesMixed, p.nodesMixed > 0 ? t.ansi3 : t.dim))
          .child(metric("Total", p.nodesTotal, t.muted)))
        .when(p.nodesTotal > 0, (el) => el.child(h_flex().w_full().h(4).gap(1).rounded_full().overflow_hidden().bg(t.selected)
          .when(p.nodesIdle > 0, (b) => b.child(div().h(4).flex_grow(p.nodesIdle).flex_basis(0).min_w(3).bg(t.ansi2)))
          .when(p.nodesMixed > 0, (b) => b.child(div().h(4).flex_grow(p.nodesMixed).flex_basis(0).min_w(3).bg(t.ansi3)))
          .when(fullAllocNodes > 0, (b) => b.child(div().h(4).flex_grow(fullAllocNodes).flex_basis(0).min_w(3).bg(t.accent)))
          .when(p.nodesDown > 0, (b) => b.child(div().h(4).flex_grow(p.nodesDown).flex_basis(0).min_w(3).bg(t.ansi1))))))
      .child(v_flex().gap(5)
        .child(h_flex().gap(8).items_center()
          .child(div().w(62).flex_none().text_size(TEXT.tiny).text_color(t.muted).child("CPUs"))
          .child(div().flex_1().min_w(0).truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.foreground)
            .child(`${p.cpusAlloc}/${p.cpusTotal}`))
          .child(div().w(56).h(4).flex_none().rounded_full().overflow_hidden().bg(t.selected)
            .child(div().id(`slurm-util-${p.host ?? "local"}-${p.partition}`).h(4).w(Math.round(56 * p.utilRatio)).rounded_full().bg(barColor)
              .transition("width", { duration: 140, easing: "ease-out" })))
          .child(div().w(28).flex_none().text_right().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(`${pct}%`)))
        .child(h_flex().gap(8).items_center()
          .child(div().w(62).flex_none().text_size(TEXT.tiny).text_color(t.muted).child("Idle CPUs"))
          .child(h_flex().flex_1().min_w(0).gap(8).items_center().font_family(mono()).text_size(TEXT.tiny)
            .child(div().text_color(p.idleCpusTotal ? t.foreground : t.dim).child(p.idleCpusTotal !== null ? String(p.idleCpusTotal) : String(p.cpusIdle)))
            .when(p.idleCpusMaxPerNode !== null, (el) => el.child(div().truncate().text_color(t.dim).child(`max ${p.idleCpusMaxPerNode}/n`)))))
        .when(p.gpuTotal > 0, (el) => el.child(h_flex().gap(8).items_center()
          .child(div().w(62).flex_none().text_size(TEXT.tiny).text_color(t.muted).child(`${gpuLabel}s`))
          .child(div().flex_1().min_w(0).truncate().font_family(mono()).text_size(TEXT.tiny)
            .text_color(p.gpuFree > 0 ? t.ansi2 : t.ansi3)
            .child(`${p.gpuFree}/${p.gpuTotal} free`))
          .child(div().w(56).h(4).flex_none().rounded_full().overflow_hidden().bg(t.selected)
            .child(div().id(`slurm-gutil-${p.host ?? "local"}-${p.partition}`).h(4).w(Math.round(56 * (p.gpuAlloc / Math.max(1, p.gpuTotal)))).rounded_full()
              .bg(p.gpuFree > 0 ? t.ansi2 : t.ansi3)
              .transition("width", { duration: 140, easing: "ease-out" })))
          .child(div().w(28).flex_none().text_right().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(`${gpuPct}%`)))))
      .when(p.mixedNodeCapacity.length > 0, (el) => el.child(h_flex().gap(6).items_center().flex_wrap()
        .child(div().w(62).flex_none().text_size(TEXT.tiny).text_color(t.muted).child("Mix ≥"))
        .children(p.mixedNodeCapacity.map((item) => h_flex().h(20).px(6).gap(4).items_center().rounded(RADIUS.mark)
          .bg(item.nodes > 0 ? s.field : s.card)
          .border_1().border_color(item.nodes > 0 ? s.border : s.subtleBorder)
          .font_family(mono()).text_size(TEXT.tiny)
          .child(div().text_color(t.dim).child(`${item.cores}c`))
          .child(div().font_semibold().text_color(item.nodes > 0 ? t.foreground : t.dim).child(String(item.nodes)))))))
      .child(h_flex().pt(8).border_t(1).border_color(s.border).gap(10).items_start()
        .child(specCell("CPU/node", p.cpusPerNode || "—"))
        .child(specCell("Mem/node", p.memoryPerNode || "—"))
        .when(p.freeMemMaxMb > 0, (el) => el.child(specCell("Free RAM", formatMemMb(p.freeMemMaxMb))))
        .when(Boolean(gpuModel), (el) => el.child(specCell(`${gpuLabel}/node`, gpuModel, { accent: true, tip: p.gpusPerNode })))),
  ], `slurm-part-card-${p.host ?? "local"}-${p.partition}`).flex_1().min_w(0);
}

function renderPartitionCardsGrid(view, list, showHost, t, s) {
  const rows = [];
  for (let i = 0; i < list.length; i += 2) {
    const left = renderPartitionCard(view, list[i], showHost, t, s);
    const right = list[i + 1] ? renderPartitionCard(view, list[i + 1], showHost, t, s) : div().flex_1().min_w(0);
    rows.push(h_flex().w_full().gap(10).items_stretch().child(left).child(right));
  }
  return v_flex().w_full().gap(10).children(rows);
}

function renderPartitionsCards(view, hosts, list, showAll, emptyText, t, s) {
  if (!list.length) {
    return div().px(24).py(16).text_size(TEXT.small).text_color(t.muted).child(emptyText);
  }
  if (!showAll) {
    const sorted = sortPartitions(list, view.partSort.key, view.partSort.dir);
    return v_flex().px(24).pt(4).pb(24).child(renderPartitionCardsGrid(view, sorted, false, t, s));
  }
  const sections = [];
  for (const h of hosts) {
    const hostParts = sortPartitions(list.filter((p) => p.host === h), view.partSort.key, view.partSort.dir);
    if (!hostParts.length) continue;
    sections.push(surfaceGroup(s, t, hostLabel(h), String(hostParts.length), renderPartitionCardsGrid(view, hostParts, true, t, s)));
  }
  return v_flex().px(24).pt(4).pb(24).gap(18).children(sections);
}

function historyJobToSlurmJob(h) {
  const codeMap = { COMPLETED: "CD", FAILED: "F", TIMEOUT: "TO", CANCELLED: "CA", OUT_OF_MEMORY: "OOM", RUNNING: "R", PENDING: "PD" };
  const upper = String(h.state || "").toUpperCase();
  return {
    key: h.key,
    id: h.id,
    arrayJobId: /^(\d+)_/.exec(h.id)?.[1] ?? null,
    arrayTaskId: /^\d+_(.+)$/.exec(h.id)?.[1] ?? null,
    host: h.host,
    partition: h.partition,
    name: h.name,
    user: "",
    stateCode: codeMap[upper] || upper.slice(0, 2) || "CD",
    state: h.state,
    timeUsed: h.elapsed || "0:00",
    timeLimit: "",
    nodes: 1,
    cpus: Number(h.cpus) || 0,
    tres: h.tres || "",
    gpuSummary: "",
    nodeList: "",
    reason: h.exitCode ? `exit ${h.exitCode}` : "",
    workDir: h.workDir || "",
    stdOut: "",
    stdErr: "",
    submitTime: "",
    startTime: "",
    endTime: "",
  };
}

function renderHistoryList(list, showHost, emptyText, t, s) {
  if (!list.length) {
    return div().px(24).py(16).text_size(TEXT.small).text_color(t.muted).child(emptyText);
  }
  const hdr = h_flex().h(34).px(12).gap(8).items_center().text_size(TEXT.tiny).font_medium().text_color(t.muted)
    .child(div().w(78).flex_none().child("Status"))
    .when(showHost, (el) => el.child(div().w(62).flex_none().child("Cluster")))
    .child(div().w(104).flex_none().child("Job ID"))
    .child(div().flex_1().min_w(0).child("Name"))
    .child(div().w(94).flex_none().child("Partition"))
    .child(div().w(84).flex_none().child("Resources"))
    .child(div().w(70).flex_none().child("Elapsed"))
    .child(div().w(60).flex_none().child("Exit"));
  const rows = list.map((j) => {
    const sc = stateColor(j.state, t);
    const resText = formatTres(j.tres) || (j.cpus ? `${j.cpus}c` : "—");
    return h_flex().id(`slurm-hist-${j.key}`).h(36).px(12).gap(8).items_center().cursor_pointer()
      .hover((st) => st.bg(s.rowHover))
      .on_mouse_down("left", stop)
      .on_click(() => openSlurmJobDialog(historyJobToSlurmJob(j)))
      .child(h_flex().w(78).flex_none().gap(6).items_center()
        .child(dot(sc, 6))
        .child(div().truncate().text_size(TEXT.tiny).font_medium().text_color(sc).child(formatStateLabel("", j.state))))
      .when(showHost, (el) => el.child(div().w(62).flex_none().truncate().text_size(TEXT.tiny).text_color(t.muted).child(hostLabel(j.host))))
      .child(div().w(104).flex_none().truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(j.id))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).font_medium().text_color(t.foreground).child(j.name))
      .child(div().w(94).flex_none().truncate().text_size(TEXT.tiny).text_color(t.muted).child(j.partition || "—"))
      .child(div().w(84).flex_none().truncate().text_size(TEXT.tiny).text_color(t.muted).child(resText))
      .child(div().w(70).flex_none().truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(j.elapsed || "—"))
      .child(div().w(60).flex_none().truncate().font_family(mono()).text_size(TEXT.tiny).text_color(j.exitCode && j.exitCode !== "0:0" ? t.ansi1 : t.dim).child(j.exitCode || "—"));
  });
  return v_flex().px(24).pt(4).pb(24)
    .child(surfaceCard(s, separatedRows(s, [hdr, ...rows]), "slurm-history-card"));
}

function renderModulesTable(view, list, showHost, emptyText, t, s) {
  if (!list.length) {
    return div().px(24).py(16).text_size(TEXT.small).text_color(t.muted).child(emptyText);
  }
  const sorted = sortModules(list, view.modSort.key, view.modSort.dir);
  const limit = view.modulesLimit || MODULES_PAGE_STEP;
  const visible = sorted.slice(0, limit);
  const remaining = sorted.length - visible.length;
  const col = (key, label, width) => {
    const el = sortHeaderCell(t, `slurm-msort-${key}`, label, view.modSort.key === key, view.modSort.dir, (cx) => {
      toggleSort(view, "modSort", key, "module", "asc", cx);
    });
    return width ? el.w(width).flex_none() : el.flex_1().min_w(0);
  };
  const hdr = h_flex().h(34).px(12).gap(8).items_center().text_size(TEXT.tiny).font_medium()
    .when(showHost, (el) => el.child(col("cluster", "Cluster", 68)))
    .child(col("module", "Module", 0))
    .child(col("source", "Source", 180))
    .child(div().w(24).flex_none());

  const rows = visible.map((m) => {
    const loadCmd = `module load ${m.fullName}`;
    return h_flex()
      .id(`slurm-mod-${m.key}`)
      .h(34).px(12).gap(8).items_center().cursor_pointer()
      .hover((st) => st.bg(s.rowHover))
      .on_mouse_down("left", stop)
      .on_click(() => openSlurmModuleDialog(m))
      .when(showHost, (el) => el.child(div().w(68).flex_none().truncate().text_size(TEXT.tiny).text_color(t.muted).child(hostLabel(m.host))))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().min_w(0).truncate().font_family(mono()).text_size(TEXT.small).text_color(t.foreground).child(m.fullName))
        .when(m.isDefault, (el) => el.child(dot(t.accent, 5))))
      .child(div().w(180).flex_none().truncate().text_size(TEXT.tiny).text_color(t.dim)
        .when(Boolean(m.root), (el) => el.tooltip(m.root))
        .child(m.rootLabel || "—"))
      .child(iconButton(t, `slurm-mod-copy-${m.key}`, "mods/tendr/icons/copy.svg", `Copy: ${loadCmd}`, (c) => {
        try { c.write_to_clipboard(loadCmd); } catch {}
        notify({ title: "Copied command", body: loadCmd, level: "info", timeout: 1800 });
      }, { size: 20, color: t.dim }));
  });

  if (remaining > 0) {
    rows.push(h_flex().id("slurm-mod-more").h(36).px(12).items_center().justify_center().cursor_pointer()
      .text_size(TEXT.small).text_color(t.accent)
      .hover((st) => st.bg(s.rowHover))
      .on_mouse_down("left", stop)
      .on_click((_e, c) => {
        view.modulesLimit = limit + MODULES_PAGE_STEP;
        c.notify();
      })
      .child(`Show more (${remaining})`));
  }

  return v_flex().px(24).pt(4).pb(24)
    .child(surfaceCard(s, separatedRows(s, [hdr, ...rows]), "slurm-modules-card"));
}

export function renderSlurm(view, cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const s = dualSurfaces(/** @type {any} */ (t));
  const overlayId = /** @type {any} */ (props())?.overlay ?? view.overlayId ?? null;
  if (overlayId) view.overlayId = overlayId;

  const dirty = /** @type {{ host?: string | null, seq?: number } | undefined} */ (shared(SLURM_DIRTY_KEY));
  if (dirty?.seq && dirty.seq > view.lastDirtySeq) {
    view.lastDirtySeq = dirty.seq;
    const h = dirty.host ?? null;
    if (view.clusterHosts.includes(h)) {
      cx.spawn(async (c) => { await c.sleep(0); refreshHosts(view, [h], c, { includeHistory: view.tab === "jobs" && view.stateFilter === "history" }); });
    }
  }

  const menuAct = /** @type {{ action?: string, host?: string | null, seq?: number } | undefined} */ (shared(SLURM_HOST_MENU_ACTION_KEY));
  if (menuAct?.seq && menuAct.seq > view.lastMenuSeq) {
    view.lastMenuSeq = menuAct.seq;
    const h = menuAct.host ?? null;
    cx.spawn(async (c) => {
      await c.sleep(0);
      if (view.closed) return;
      if (menuAct.action === "remove") removeCluster(view, h, c);
      else if (menuAct.action === "refresh" && view.clusterHosts.includes(h)) {
        const rec = view.clusters.get(h);
        if (rec) { rec.failCount = 0; rec.nextPollAt = 0; }
        if (view.tab === "modules") refreshModules(view, [h], c, { force: true });
        else refreshHosts(view, [h], c, { includeHistory: view.tab === "jobs" && view.stateFilter === "history", forcePartitions: true });
      }
    });
  }

  const closeWindow = () => {
    closeSlurm(view);
    if (overlayId) closeOverlay(overlayId);
  };

  const hosts = targetHosts(view);
  const showAll = view.selectedCluster === ALL_CLUSTERS;
  const unfilteredJobs = jobsFor(view, hosts, "all");
  const shownJobs = jobsFor(view, hosts, view.stateFilter);
  const stateSummary = summarizeJobs(unfilteredJobs);
  const unfilteredParts = partitionsFor(view, hosts, "all");
  const shownParts = partitionsFor(view, hosts, view.partFilter);
  const partFreeCount = unfilteredParts.filter((p) => p.nodesIdle > 0 || p.nodesMixed > 0).length;
  const partGpuCount = unfilteredParts.filter((p) => Boolean(p.gres)).length;
  const shownHist = historyFor(view, hosts);
  const unfilteredMods = modulesFor(view, hosts, "all");
  const shownMods = modulesFor(view, hosts, view.moduleFilter);
  const modDefaultCount = unfilteredMods.filter((m) => m.isDefault).length;
  const modPersonalCount = unfilteredMods.filter((m) => m.isPersonal).length;
  const rawJobsCount = hosts.reduce((acc, h) => acc + (view.clusters.get(h)?.jobs?.length ?? 0), 0);
  const rawPartsCount = hosts.reduce((acc, h) => acc + (view.clusters.get(h)?.partitions?.length ?? 0), 0);
  const rawModsLoaded = hosts.some((h) => (view.clusters.get(h)?.modulesAt ?? 0) > 0);
  const rawModsCount = hosts.reduce((acc, h) => acc + (view.clusters.get(h)?.modules?.length ?? 0), 0);
  const rawHistLoaded = hosts.some((h) => view.clusters.get(h)?.history !== null);
  const rawHistCount = hosts.reduce((acc, h) => acc + (view.clusters.get(h)?.history?.length ?? 0), 0);
  const allSummary = summarizeJobs([...view.clusters.values()].flatMap((c) => c.jobs ?? []));
  const hasError = [...view.clusters.values()].some((c) => Boolean(c.error));
  const modsLoading = hosts.some((h) => view.clusters.get(h)?.modulesLoading);
  const anyLoading = view.tab === "modules" ? modsLoading : hosts.some((h) => view.clusters.get(h)?.loading);
  const singleRec = !showAll ? view.clusters.get(view.selectedCluster) : null;

  const onRefresh = (context) => {
    if (view.tab === "modules") {
      refreshModules(view, targetHosts(view), context, { force: true });
      return;
    }
    for (const h of targetHosts(view)) {
      const rec = view.clusters.get(h);
      if (rec) { rec.failCount = 0; rec.nextPollAt = 0; }
    }
    refreshHosts(view, targetHosts(view), context, { includeHistory: view.tab === "jobs" && view.stateFilter === "history", forcePartitions: true });
  };

  const openAddMenu = (context) => {
    view.addMenuOpen = !view.addMenuOpen;
    if (view.addMenuOpen) {
      view.addHostQuery = "";
      view.addHostInput.set_value("");
      if (!view.candidateHosts && !view.candidatesLoading) loadCandidateHosts(view, context);
      view.addHostInput.focus();
    } else {
      view.handle.focus();
    }
    context.notify();
  };

  const topChrome = overlayId
    ? h_flex().id("slurm-header").h(46).flex_none().pl(16).pr(10).gap(8).items_center()
      .child(windowLights(t, "slurm-close", Boolean(view.overClose), (hovered, context) => {
        view.overClose = hovered; context.notify();
      }, closeWindow, {
        size: 13, gap: 8, emptyBg: s.field, emptyBorder: s.border, label: "Close Slurm",
        native: Boolean(props()?.native && window()?.platform === "macos"),
      }))
    : h_flex().id("slurm-header").h(46).flex_none().px(14).gap(8).items_center()
      .child(div().flex_none().text_size(TEXT.body).font_semibold().text_color(t.foreground).child("Slurm"));

  const allSub = !view.clusterHosts.length
    ? "No clusters"
    : allSummary.pending > 0
      ? `${allSummary.running} running, ${allSummary.pending} pending`
      : `${allSummary.running} running`;
  const allClustersRow = h_flex().id("nav-slurm-all").role("button").aria_selected(showAll)
    .h(44).flex_none().px(8).gap(9).items_center().rounded(RADIUS.control).cursor_pointer()
    .when(showAll, (el) => el.bg(s.navActive))
    .when(!showAll, (el) => el.hover((st) => st.bg(s.navHover)))
    .on_mouse_down("left", stop)
    .on_click((_e, c) => selectCluster(view, ALL_CLUSTERS, c))
    .child(navIcon(hasError ? "nav-overview-warn" : "nav-overview-ok", 26))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(div().text_size(TEXT.body).line_height("16px").font_medium().text_color(t.foreground).child("All Clusters"))
      .child(div().truncate().text_size(TEXT.tiny).line_height("14px").text_color(hasError ? t.ansi3 : t.muted).child(allSub)));

  const clusterNavItems = view.clusterHosts.map((host) => {
    const rec = view.clusters.get(host) ?? makeClusterRecord(host);
    const active = !showAll && view.selectedCluster === host;
    const right = rec.loading && !rec.loadedAt
      ? spinner(t.muted, 11)
      : h_flex().flex_none().gap(5).items_center()
        .when(Boolean(rec.error), (el) => el.child(dot(t.ansi1, 6)))
        .child(div().text_size(TEXT.tiny).text_color(t.muted).child(String(rec.jobs.length)));
    return navRow(t, s, `nav-slurm-host-${host ?? "local"}`, hostLabel(host), navIcon("nav-machines", 20), active,
      (_e, c) => selectCluster(view, host, c), { right })
      .on_mouse_down("right", (e, rightCx) => {
        rightCx.stop_propagation();
        openPointerPopup({
          mod: "tendr",
          width: 172,
          height: menuHeight(2),
          props: { view: "slurm-host-menu", host },
        }, e);
      });
  });

  const addMenuRows = () => {
    const typed = String(view.addHostQuery ?? "").trim();
    const q = typed.toLowerCase();
    const avail = (view.candidateHosts ?? []).filter((h) => !view.clusterHosts.includes(h) && (!q || hostLabel(h).toLowerCase().includes(q)));
    const rows = [];
    if (typed && !view.clusterHosts.includes(typed) && !avail.some((h) => hostLabel(h) === typed)) {
      rows.push(menuRow(t, "slurm-add-custom", `Add "${typed}"`, (c) => addCluster(view, typed, c), { icon: "mods/workspace-chrome/plus.svg" }));
    }
    for (let i = 0; i < avail.length; i++) {
      const h = avail[i];
      rows.push(menuRow(t, `slurm-add-opt-${i}-${h ?? "local"}`, hostLabel(h), (c) => addCluster(view, h, c)));
    }
    if (!rows.length) {
      rows.push(div().px(8).py(6).text_size(TEXT.tiny).text_color(t.dim).child(view.candidatesLoading ? "Loading…" : "No hosts available"));
    }
    return floating(t, v_flex().id("slurm-add-cluster-menu").w(196).max_h(260).mt(4).p(5).gap(4))
      .on_mouse_down_out((_e, c) => {
        if (view.overAddBtn) return;
        view.addMenuOpen = false;
        view.handle.focus();
        c.notify();
      })
      .child(field(t, "slurm-add-host-input", view.addHostInput, { small: true }))
      .child(v_flex().id("slurm-add-host-list").flex_1().min_h(0).overflow_y_scrollbar().children(rows));
  };

  const addClusterPopup = Popup.new(
    "slurm-add-cluster-popup",
    iconButton(t, "slurm-add-cluster", "mods/workspace-chrome/plus.svg", "Add cluster", openAddMenu, { size: 20, on: Boolean(view.addMenuOpen) })
      .on_hover((hovered) => { view.overAddBtn = hovered; }),
  ).when(Boolean(view.addMenuOpen), (el) => el.content(addMenuRows()));

  const nav = v_flex().id("slurm-nav").w(212).flex_none().h_full().min_h(0).bg(s.rail).border_r(1).border_color(s.subtleBorder)
    .child(topChrome)
    .child(v_flex().id("slurm-nav-scroll").flex_1().min_h(0).px(10).pt(4).pb(10).gap(2).overflow_y_scrollbar()
      .child(allClustersRow)
      .child(div().h(12).flex_none())
      .child(h_flex().px(8).pb(4).items_center().justify_between()
        .child(div().text_size(TEXT.tiny).font_semibold().text_color(t.muted).child("Clusters"))
        .child(addClusterPopup))
      .children(clusterNavItems.length ? clusterNavItems : [
        div().px(8).py(4).text_size(TEXT.tiny).text_color(t.dim).child("No clusters"),
      ]));

  const pageTitle = showAll ? "All Clusters" : hostLabel(view.selectedCluster);
  const scopeAction = view.tab !== "modules" ? sectionAction(t, "slurm-scope", view.mine ? "My jobs" : "All users", (context) => {
    view.mine = !view.mine;
    saveState(view);
    onRefresh(context);
  }, { color: t.muted }) : null;

  const sortAction = view.tab === "jobs" && view.stateFilter !== "history" ? sectionAction(t, "slurm-sort-submit",
    view.jobSort.key === "submitTime"
      ? (view.jobSort.dir === "desc" ? "Submitted ↓" : "Submitted ↑")
      : "Submitted",
    (context) => {
      if (view.jobSort.key === "submitTime") {
        view.jobSort = { key: "submitTime", dir: view.jobSort.dir === "desc" ? "asc" : "desc" };
      } else {
        view.jobSort = { key: "submitTime", dir: "desc" };
      }
      saveState(view);
      context.notify();
    }, { color: view.jobSort.key === "submitTime" ? t.foreground : t.muted }) : null;

  const partSortChoices = [
    { key: "nodes", dir: "desc", label: "Nodes ↓" },
    { key: "free", dir: "desc", label: "Free ↓" },
    { key: "partition", dir: "asc", label: "Name ↑" },
  ];
  const curPartSortIdx = Math.max(0, partSortChoices.findIndex((c) => c.key === view.partSort.key));
  const partSortAction = view.tab === "partitions" ? sectionAction(t, "slurm-psort-cycle", partSortChoices[curPartSortIdx].label, (context) => {
    const next = partSortChoices[(curPartSortIdx + 1) % partSortChoices.length];
    view.partSort = { key: next.key, dir: /** @type {"asc" | "desc"} */ (next.dir) };
    saveState(view);
    context.notify();
  }, { color: t.muted }) : null;

  const header = h_flex().id("slurm-page-header").h(50).flex_none().px(24).gap(8).items_center()
    .child(div().min_w(0).truncate().text_size(TEXT.title).font_semibold().text_color(t.foreground).child(pageTitle))
    .child(iconButton(t, "slurm-refresh", anyLoading ? spinner(t.muted, 13) : "mods/tendr/icons/refresh.svg", "Refresh", onRefresh, { size: 24 }))
    .child(div().flex_1())
    .children([sortAction, partSortAction, scopeAction].filter(Boolean));

  const partFilterChoices = /** @type {Array<[string, string]>} */ ([
    ["all", `All ${unfilteredParts.length}`],
    ...(partFreeCount > 0 ? [["free", `Free ${partFreeCount}`]] : []),
    ...(partGpuCount > 0 ? [["gpu", `GPU ${partGpuCount}`]] : []),
  ]);

  const modFilterChoices = /** @type {Array<[string, string]>} */ ([
    ["all", `All ${unfilteredMods.length}`],
    ...(modDefaultCount > 0 ? [["default", `Default ${modDefaultCount}`]] : []),
    ...(modPersonalCount > 0 ? [["personal", `Personal ${modPersonalCount}`]] : []),
  ]);

  const controls = v_flex().flex_none().px(24).pb(12).gap(10)
    .child(h_flex().child(segments(t, "slurm-tab", [
      ["jobs", `Jobs ${rawJobsCount}`],
      ["partitions", `Partitions ${rawPartsCount}`],
      ["modules", rawModsLoaded ? `Modules ${rawModsCount}` : "Modules"],
    ], view.tab, (next, context) => {
      view.tab = next;
      saveState(view);
      if (next === "modules") refreshModules(view, targetHosts(view), context);
      else if (next === "jobs" && view.stateFilter === "history") refreshHosts(view, targetHosts(view), context, { includeHistory: true });
      else context.notify();
    }, { pill: true })))
    .child(h_flex().gap(10).items_center()
      .child(field(t, "slurm-filter", view.filterInput, { icon: "mods/workspace-chrome/search.svg", pill: true, bg: s.field }).flex_1())
      .when(view.tab === "jobs", (el) => el.child(segments(t, "slurm-state", [
        ["all", `All ${stateSummary.total}`],
        ["running", `Running ${stateSummary.running}`],
        ["pending", `Pending ${stateSummary.pending}`],
        ["history", rawHistLoaded ? `History ${rawHistCount}` : "History"],
      ], view.stateFilter, (next, context) => {
        view.stateFilter = next;
        if (next === "history") {
          const need = targetHosts(view).filter((h) => view.clusters.get(h)?.history === null);
          if (need.length) refreshHosts(view, need, context, { includeHistory: true });
          else context.notify();
        } else {
          context.notify();
        }
      }, { pill: true })))
      .when(view.tab === "partitions" && partFilterChoices.length > 1, (el) => el.child(segments(t, "slurm-part-filter",
        partFilterChoices,
        partFilterChoices.some(([k]) => k === view.partFilter) ? view.partFilter : "all",
        (next, context) => {
          view.partFilter = /** @type {"all" | "free" | "gpu"} */ (next);
          context.notify();
        }, { pill: true })))
      .when(view.tab === "modules" && modFilterChoices.length > 1, (el) => el.child(segments(t, "slurm-mod-filter",
        modFilterChoices,
        modFilterChoices.some(([k]) => k === view.moduleFilter) ? view.moduleFilter : "all",
        (next, context) => {
          view.moduleFilter = /** @type {"all" | "default" | "personal"} */ (next);
          view.modulesLimit = MODULES_PAGE_STEP;
          context.notify();
        }, { pill: true }))));

  const emptyJobs = singleRec?.error
    || (anyLoading ? "Loading…" : view.query || view.stateFilter !== "all" ? "No matches" : "No active jobs");
  const emptyHist = singleRec?.error
    || (anyLoading ? "Loading…" : view.query ? "No matches" : "No recent jobs");
  const emptyParts = singleRec?.error
    || (anyLoading ? "Loading…" : view.query || view.partFilter !== "all" ? "No matches" : "No partitions");
  const emptyMods = singleRec?.modulesError
    || (modsLoading ? "Loading…" : view.query || view.moduleFilter !== "all" ? "No matches" : "No modules");
  const emptyClusters = v_flex().px(24).py(24).gap(10).items_start()
    .child(div().text_size(TEXT.small).text_color(t.muted).child("No clusters added"))
    .child(button(t, "slurm-empty-add", "Add cluster", openAddMenu, { icon: "mods/workspace-chrome/plus.svg", small: true }));
  const inner = !view.clusterHosts.length
    ? emptyClusters
    : view.tab === "partitions"
      ? renderPartitionsCards(view, hosts, shownParts, showAll, emptyParts, t, s)
      : view.tab === "modules"
        ? renderModulesTable(view, shownMods, showAll, emptyMods, t, s)
        : view.stateFilter === "history"
          ? renderHistoryList(shownHist, showAll, emptyHist, t, s)
          : renderJobsTable(view, shownJobs, showAll, emptyJobs, t, s);

  return windowFrame(t, "tendr-slurm")
    .track_focus(view.handle)
    .on_key_down((e, context) => {
      if (e.key === "escape") {
        context.stop_propagation();
        if (view.addMenuOpen) { view.addMenuOpen = false; view.handle.focus(); context.notify(); }
        else if (view.query) { view.query = ""; view.filterInput.set_value(""); context.notify(); }
        else closeWindow();
      } else if (e.key === "r" && !view.addMenuOpen && !view.filterFocused && !e.modifiers?.platform && !e.modifiers?.control) {
        context.stop_propagation();
        onRefresh(context);
      }
    })
    .child(h_flex().flex_1().min_h(0).min_w(0).w_full().items_stretch()
      .child(nav)
      .child(v_flex().id("slurm-content").flex_1().min_w(0).h_full().min_h(0).bg(s.canvas)
        .child(header)
        .child(controls)
        .child(div().id("slurm-scroll").flex_1().min_h(0).overflow_y_scrollbar().child(inner))));
}
