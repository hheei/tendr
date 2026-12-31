// @ts-check
import { div, svg } from "gpui-kit";
import { InputState, Popup, h_flex, v_flex } from "gpui-base";
import { closeOverlay, notify, openOverlay, props, setShared, settings, theme, window } from "herdr";
import { baseName, hostLabel, parentPath } from "../lib/hosts.js";
import { openFileOpenerButton } from "../lib/launcher.js";
import {
  CLEAR, RADIUS, TEXT, button, dot, field, floating, iconButton, menuRow, row, sectionAction, spinner, stop, windowFrame, windowLights,
} from "../lib/ui.js";
import {
  expandSlurmPath, formatBytes, formatSlurmDuration, formatTres,
  parseJobGres, parsePartitionGres, parseSlurmDuration, stateColor,
} from "./model.js";
import {
  cancelJob, fetchJobDetailAndFiles, fetchJobLogIncremental, holdOrReleaseJob, updateJob,
} from "./ops.js";

export const SLURM_DIRTY_KEY = "tendr.slurm.dirty";

const POLL_MS = 5000;
const MAX_LOG_CHARS = 128_000;
const STATE_TO_CODE = {
  RUNNING: "R",
  PENDING: "PD",
  COMPLETING: "CG",
  COMPLETED: "CD",
  CONFIGURING: "CF",
  FAILED: "F",
  TIMEOUT: "TO",
  CANCELLED: "CA",
  OUT_OF_MEMORY: "OOM",
};
const mono = () => String(settings()?.font_family || "Menlo");

/** @param {import("./model.js").SlurmJob} job @param {import("./model.js").SlurmPartition[]} [partitions] */
export function openSlurmJobDialog(job, partitions = []) {
  return openOverlay({
    mod: "tendr",
    kind: "window",
    native: true,
    key: `tendr-slurm-job:${job.host ?? "local"}:${job.id}`,
    title: job.name ? `${job.name} (${job.id})` : `Job ${job.id}`,
    traffic_light_y: 14,
    width: 820,
    height: 580,
    props: { view: "slurm-dialog", job, partitions },
  });
}

function markHostDirty(host) {
  setShared(SLURM_DIRTY_KEY, { host: host ?? null, seq: Date.now() });
}

function resolvedBuiltinPath(view, which) {
  const job = view.job;
  if (!job) return "";
  const kv = view.detail ?? {};
  if (which === "stdout") return expandSlurmPath(job.stdOut || kv.StdOut || "", job);
  if (which === "stderr") return expandSlurmPath(job.stdErr || kv.StdErr || "", job);
  if (which === "script") {
    const cmd = kv.Command || "";
    return cmd && cmd !== "(null)" && cmd.startsWith("/") ? cmd.split(/\s+/)[0] : "";
  }
  return "";
}

function loadDetail(view, cx) {
  const job = view.job;
  if (!job || view.closed) return;
  const seq = ++view.detailSeq;
  view.detailLoading = true;
  cx.notify();
  const stdPath = expandSlurmPath(job.stdOut || "", job);
  const logDir = stdPath ? parentPath(stdPath) : "";
  const wantParts = !view.partitions?.length;
  cx.spawn(async (context) => {
    try {
      const { detail, files, partitions } = await fetchJobDetailAndFiles(job.host, job.id, {
        workDir: job.workDir,
        logDir,
        includePartitions: wantParts,
      });
      if (view.closed || view.detailSeq !== seq) return;
      view.detail = detail;
      view.extraFiles = files;
      if (partitions?.length) view.partitions = partitions;
      if (detail.TimeLimit && detail.TimeLimit !== "N/A") {
        view.job.timeLimit = detail.TimeLimit;
        if (view.focusedField !== "time") {
          view.timeInput.set_value(detail.TimeLimit);
        }
      }
      if (detail.Partition && detail.Partition !== "N/A") {
        view.job.partition = detail.Partition;
      }
      if (detail.NumNodes) {
        const n = Number(String(detail.NumNodes).split("-")[0]) || 0;
        if (n > 0) {
          view.job.nodes = n;
          view.origNodes = String(n);
          if (view.focusedField !== "nodes") view.nodesInput.set_value(view.origNodes);
        }
      }
      if (detail.NumCPUs) {
        const c = Number(String(detail.NumCPUs).split("-")[0]) || 0;
        if (c > 0) {
          view.job.cpus = c;
          view.origCpus = String(c);
          if (view.focusedField !== "cpus") view.cpusInput.set_value(view.origCpus);
        }
      }
      const parsedGres = parseJobGres(view.job, detail);
      view.origGpu = parsedGres ? String(parsedGres.count) : "0";
      view.origGresKind = parsedGres?.kind ?? "";
      if (view.focusedField !== "gpu") view.gpuInput.set_value(view.origGpu);
      if (detail.JobState) {
        view.job.state = detail.JobState;
        const nextCode = STATE_TO_CODE[detail.JobState.toUpperCase()];
        if (nextCode) view.job.stateCode = nextCode;
      }
      view.detailError = null;
    } catch (err) {
      if (view.closed || view.detailSeq !== seq) return;
      view.detailError = String(/** @type {any} */ (err)?.message ?? err);
    } finally {
      if (!view.closed && view.detailSeq === seq) {
        view.detailLoading = false;
        context.notify();
      }
    }
  });
}

function loadArtifact(view, filePath, cx, { incremental = false } = {}) {
  const job = view.job;
  if (!job || !filePath || view.closed) return;
  if (incremental && view.fileLoading) return;
  const seq = ++view.fileSeq;
  if (!incremental) {
    view.fileLoading = true;
    view.fileError = null;
    cx.notify();
  } else {
    view.fileLoading = true;
  }
  const prevSize = incremental && view.fileContent?.path === filePath ? view.fileContent.size : -1;
  const prevMtime = incremental && view.fileContent?.path === filePath ? view.fileContent.mtime : "";
  cx.spawn(async (context) => {
    try {
      const res = await fetchJobLogIncremental(job.host, filePath, { prevSize, prevMtime });
      if (view.closed || view.fileSeq !== seq) return;
      if (res.mode === "unchanged") {
        view.fileLoading = false;
        return;
      }
      if (res.mode === "append" && view.fileContent?.path === filePath) {
        const joined = `${view.fileContent.text}${res.text}`;
        const clipped = joined.length > MAX_LOG_CHARS ? joined.slice(-MAX_LOG_CHARS) : joined;
        view.fileContent = { ...res, text: clipped };
      } else {
        view.fileContent = res;
      }
    } catch (err) {
      if (view.closed || view.fileSeq !== seq) return;
      view.fileError = String(/** @type {any} */ (err)?.message ?? err);
    } finally {
      if (!view.closed && view.fileSeq === seq) {
        view.fileLoading = false;
        context.notify();
      }
    }
  });
}

function selectArtifact(view, path, cx) {
  if (!path || view.activeFilePath === path) {
    view.activeFilePath = null;
    view.fileContent = null;
    view.fileError = null;
    cx.notify();
    return;
  }
  view.activeFilePath = path;
  view.fileContent = null;
  view.fileError = null;
  loadArtifact(view, path, cx, { incremental: false });
}

export function initSlurmDialog(view, cx) {
  const p = /** @type {{ job?: import("./model.js").SlurmJob, partitions?: import("./model.js").SlurmPartition[], overlay?: string }} */ (props() ?? {});
  view.job = p.job ? { ...p.job } : null;
  view.partitions = Array.isArray(p.partitions) ? [...p.partitions] : [];
  view.overlayId = p.overlay ?? null;
  view.closed = false;
  view.overClose = false;
  view.handle = cx.focus_handle();
  view.handle.focus();

  view.activeFilePath = null;
  view.liveTail = true;
  view.detailSeq = 0;
  view.detailLoading = false;
  view.detailError = null;
  view.detail = null;
  view.extraFiles = /** @type {string[]} */ ([]);
  view.fileSeq = 0;
  view.fileLoading = false;
  view.fileError = null;
  view.fileContent = null;

  view.confirmCancel = false;
  view.cancelling = false;
  view.holding = false;
  view.saving = false;
  view.savingField = null;
  view.focusedField = null;
  view.reverting = false;
  view.partMenuOpen = false;
  view.overPartTrigger = false;
  view.origNodes = view.job?.nodes ? String(view.job.nodes) : "";
  view.origCpus = view.job?.cpus ? String(view.job.cpus) : "";
  const initGres = parseJobGres(view.job, null);
  view.origGpu = initGres ? String(initGres.count) : "0";
  view.origGresKind = initGres?.kind ?? "";

  const makeInput = (name, placeholder, initial, onCommit) => {
    const inp = InputState.new({ placeholder });
    if (initial !== "") inp.set_value(initial);
    inp.on("focus", (_e, context) => {
      view.focusedField = name;
      context.notify();
    });
    inp.on("blur", (_e, context) => {
      if (view.focusedField === name) view.focusedField = null;
      const rev = view.reverting;
      view.reverting = false;
      if (rev) {
        context.notify();
        return;
      }
      onCommit(inp.value().trim(), context);
      context.notify();
    });
    inp.on("submit", (_e, context) => {
      const val = inp.value().trim();
      view.reverting = true;
      inp.blur();
      view.handle.focus();
      view.reverting = false;
      onCommit(val, context);
    });
    return inp;
  };
  view.timeInput = makeInput("time", "D-HH:MM:SS", view.job?.timeLimit || "", (v, c) => commitTimeLimit(view, v, c));
  view.nodesInput = makeInput("nodes", "1", view.origNodes, (v, c) => commitNodes(view, v, c));
  view.cpusInput = makeInput("cpus", "1", view.origCpus, (v, c) => commitCpus(view, v, c));
  view.gpuInput = makeInput("gpu", "0", view.origGpu, (v, c) => commitGpu(view, v, c));

  if (view.job) loadDetail(view, cx);

  cx.timer.every(POLL_MS, (context) => {
    if (view.closed || !view.liveTail || window()?.active === false || !view.job || !view.activeFilePath) return;
    if (view.activeFilePath === resolvedBuiltinPath(view, "script")) return;
    if (view.job.stateCode === "R" || view.job.stateCode === "CG") {
      loadArtifact(view, view.activeFilePath, context, { incremental: true });
    }
  });
}

export function closeSlurmDialog(view) {
  view.closed = true;
}

function activePartitionGres(view, partName = view.job?.partition || "") {
  const part = (view.partitions ?? []).find((p) => p.partition === partName);
  return parsePartitionGres(part?.gres || "");
}

function blurInputs(view, { revert = false } = {}) {
  if (revert) {
    view.reverting = true;
    view.timeInput?.set_value(view.job?.timeLimit || "");
    view.nodesInput?.set_value(view.origNodes || "");
    view.cpusInput?.set_value(view.origCpus || "");
    view.gpuInput?.set_value(view.origGpu || "0");
  }
  view.timeInput?.blur();
  view.nodesInput?.blur();
  view.cpusInput?.blur();
  view.gpuInput?.blur();
  view.focusedField = null;
  if (revert) view.reverting = false;
}

function applyPatch(view, fieldKey, patch, cx) {
  const job = view.job;
  if (!job || view.saving) return;
  if (!patch.timeLimit && !patch.partition && !patch.nodes && !patch.cpus && !patch.gres) return;
  view.saving = true;
  view.savingField = fieldKey;
  view.partMenuOpen = false;
  cx.notify();
  cx.spawn(async (c) => {
    try {
      await updateJob(job.host, job.id, patch);
      if (view.closed) return;
      const changes = [];
      if (patch.partition) {
        view.job.partition = patch.partition;
        changes.push(`Partition → ${patch.partition}`);
      }
      if (patch.nodes) {
        view.job.nodes = patch.nodes;
        view.origNodes = String(patch.nodes);
        view.nodesInput.set_value(view.origNodes);
        changes.push(`Nodes → ${patch.nodes}`);
      }
      if (patch.cpus) {
        view.job.cpus = patch.cpus;
        view.origCpus = String(patch.cpus);
        view.cpusInput.set_value(view.origCpus);
        changes.push(`CPUs → ${patch.cpus}`);
      }
      if (patch.gres) {
        const nextCount = patch.gres === "none" ? "0" : patch.gres.split(":").pop() || "0";
        view.origGpu = nextCount;
        view.origGresKind = patch.gres === "none" ? "" : patch.gres.split(":")[0];
        view.gpuInput.set_value(nextCount);
        changes.push(`GRES → ${patch.gres}`);
      }
      if (patch.timeLimit) {
        view.job.timeLimit = patch.timeLimit;
        view.timeInput.set_value(patch.timeLimit);
        changes.push(`TimeLimit → ${patch.timeLimit}`);
      }
      markHostDirty(job.host);
      notify({ title: "Slurm", body: `${job.name} (${job.id}): ${changes.join(", ")}`, level: "success", timeout: 2200 });
      loadDetail(view, c);
    } catch (err) {
      if (!view.closed) {
        view.timeInput.set_value(view.job.timeLimit || "");
        view.nodesInput.set_value(view.origNodes || "");
        view.cpusInput.set_value(view.origCpus || "");
        view.gpuInput.set_value(view.origGpu || "0");
      }
      notify({ title: "Job update failed", body: String(/** @type {any} */ (err)?.message ?? err), level: "error" });
    } finally {
      view.saving = false;
      view.savingField = null;
      if (!view.closed) c.notify();
    }
  });
}

function commitTimeLimit(view, raw, cx) {
  const job = view.job;
  if (!job) return;
  const val = String(raw ?? "").trim();
  if (!val) {
    view.timeInput.set_value(job.timeLimit || "");
    return;
  }
  if (val === (job.timeLimit || "")) return;
  applyPatch(view, "time", { timeLimit: val }, cx);
}

function commitNodes(view, raw, cx) {
  if (!view.job || view.job.stateCode !== "PD") return;
  const val = String(raw ?? "").trim();
  if (val === view.origNodes) return;
  if (!/^[1-9]\d*$/.test(val)) {
    view.nodesInput.set_value(view.origNodes || "");
    notify({ title: "Invalid Nodes", body: "Nodes must be a positive integer.", level: "error" });
    return;
  }
  applyPatch(view, "resources", { nodes: Number(val) }, cx);
}

function commitCpus(view, raw, cx) {
  if (!view.job || view.job.stateCode !== "PD") return;
  const val = String(raw ?? "").trim();
  if (val === view.origCpus) return;
  if (!/^[1-9]\d*$/.test(val)) {
    view.cpusInput.set_value(view.origCpus || "");
    notify({ title: "Invalid CPUs", body: "CPUs must be a positive integer.", level: "error" });
    return;
  }
  applyPatch(view, "resources", { cpus: Number(val) }, cx);
}

function commitGpu(view, raw, cx) {
  if (!view.job || view.job.stateCode !== "PD") return;
  const val = String(raw ?? "").trim();
  if (val === view.origGpu) return;
  if (!/^\d+$/.test(val)) {
    view.gpuInput.set_value(view.origGpu || "0");
    notify({ title: "Invalid GPU count", body: "GPU count must be a non-negative integer.", level: "error" });
    return;
  }
  const count = Number(val);
  const partGres = activePartitionGres(view);
  const kind = partGres?.kind || view.origGresKind || "gpu";
  applyPatch(view, "resources", { gres: count === 0 ? "none" : `${kind}:${count}` }, cx);
}

export function renderSlurmDialog(view, p, _cx) {
  const t = /** @type {Record<string, import("gpui-kit").Color>} */ (theme());
  const job = view.job ?? p?.job;
  const overlayId = p?.overlay ?? view.overlayId ?? null;
  const close = () => {
    view.closed = true;
    if (overlayId) closeOverlay(overlayId);
  };
  const lights = windowLights(t, "slurm-dlg-close", Boolean(view.overClose), (hovered, context) => {
    view.overClose = hovered;
    context.notify();
  }, close, {
    size: 12, gap: 7, emptyBg: t.hover, emptyBorder: t.border, label: "Close",
    native: Boolean((p?.native ?? props()?.native) && window()?.platform === "macos"),
  });
  if (!job) {
    return windowFrame(t, "slurm-job-dialog")
      .child(h_flex().h(40).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border)
        .child(lights)
        .child(div().font_semibold().child("Job")))
      .child(div().p(20).text_size(TEXT.small).text_color(t.muted).child("No job selected."));
  }

  const sc = stateColor(job.stateCode, t);
  const kv = view.detail ?? {};
  const stdoutPath = resolvedBuiltinPath(view, "stdout");
  const stderrPath = resolvedBuiltinPath(view, "stderr");
  const scriptPath = resolvedBuiltinPath(view, "script");
  const seen = new Set();
  const artifactRows = [];
  const pushArt = (id, path, hint) => {
    if (!path || seen.has(path)) return;
    seen.add(path);
    artifactRows.push({ id, path, label: baseName(path) || hint, hint });
  };
  pushArt("stdout", stdoutPath, "stdout");
  pushArt("stderr", stderrPath, "stderr");
  pushArt("script", scriptPath, "job.sh");
  for (let i = 0; i < (view.extraFiles ?? []).length; i++) {
    pushArt(`extra-${i}`, view.extraFiles[i], "log");
  }

  const currentPath = view.activeFilePath || "";
  const isScript = Boolean(currentPath && currentPath === scriptPath);
  const isRunning = job.stateCode === "R" || job.stateCode === "CG";
  const isPending = job.stateCode === "PD";
  const canEditTime = isRunning || isPending;
  const isHeld = isPending && /held/i.test(job.reason || kv.Reason || "");
  const partGres = activePartitionGres(view);
  const showGpuField = Boolean(partGres || Number(view.origGpu) > 0);

  const doCancel = (context) => {
    if (view.cancelling) return;
    view.cancelling = true;
    view.confirmCancel = false;
    context.notify();
    context.spawn(async (c) => {
      try {
        await cancelJob(job.host, job.id);
        markHostDirty(job.host);
        notify({ title: "Slurm", body: `Cancelled ${job.name} (${job.id}) on ${hostLabel(job.host)}`, level: "info" });
        close();
      } catch (err) {
        notify({ title: "Cancel failed", body: String(/** @type {any} */ (err)?.message ?? err), level: "error" });
      } finally {
        view.cancelling = false;
        if (!view.closed) c.notify();
      }
    });
  };

  const doHoldToggle = (context) => {
    if (view.holding) return;
    const action = isHeld ? "release" : "hold";
    view.holding = true;
    context.notify();
    context.spawn(async (c) => {
      try {
        await holdOrReleaseJob(job.host, job.id, action);
        markHostDirty(job.host);
        notify({ title: "Slurm", body: `${action === "hold" ? "Held" : "Released"} ${job.name} (${job.id})`, level: "info" });
        loadDetail(view, c);
      } catch (err) {
        notify({ title: `scontrol ${action} failed`, body: String(/** @type {any} */ (err)?.message ?? err), level: "error" });
      } finally {
        view.holding = false;
        if (!view.closed) c.notify();
      }
    });
  };

  const fileRail = v_flex().id("slurm-dlg-files").w(204).flex_none().h_full().border_r(1).border_color(t.border).p(8).gap(2).overflow_y_scrollbar()
    .child(row(t, "slurm-file-overview", !currentPath).w_full().on_mouse_down("left", stop)
      .on_click((_e, c) => selectArtifact(view, null, c))
      .child(svg("mods/workspace-chrome/file-text.svg").size(14).flex_none().text_color(!currentPath ? t.foreground : t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(!currentPath ? t.foreground : t.muted).child("Overview")))
    .when(artifactRows.length > 0, (el) => el
      .child(div().px(8).pt(10).pb(4).text_size(TEXT.tiny).font_semibold().text_color(t.muted).child("FILES"))
      .children(artifactRows.map((art) => {
        const active = currentPath === art.path;
        return row(t, `slurm-file-${art.id}`, active).w_full().tooltip(art.path)
          .on_mouse_down("left", stop)
          .on_click((_e, c) => selectArtifact(view, art.path, c))
          .child(svg("mods/files/file.svg").size(14).flex_none().text_color(active ? t.foreground : t.muted))
          .child(div().flex_1().min_w(0).truncate().text_color(active ? t.foreground : t.muted).child(art.label));
      })));

  const card = (rows) => v_flex().flex_none().rounded(RADIUS.card).overflow_hidden().border_1().border_color(t.input).bg(t.popover)
    .children(rows.map((r, i) => h_flex().px(14).py(9).gap(14).items_start().text_size(TEXT.small)
      .when(i > 0, (el) => el.border_t(1).border_color(t.border))
      .child(div().w(96).flex_none().text_color(t.muted).child(r.key))
      .child(r.custom
        ? r.custom
        : div().flex_1().min_w(0).when(Boolean(r.mono), (el) => el.font_family(mono()).text_size(TEXT.tiny))
          .text_color(r.color ?? t.foreground).child(r.value || "—"))
      .when(Boolean(r.action), (el) => el.child(r.action))));

  let rightPane;
  if (currentPath) {
    const sizeLabel = view.fileContent && !view.fileContent.missing && view.fileContent.size >= 0
      ? formatBytes(view.fileContent.size)
      : "";
    const headerBar = h_flex().id("slurm-dlg-file-bar").h(34).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(svg("mods/files/file.svg").size(13).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.muted).child(currentPath))
      .when(Boolean(sizeLabel), (el) => el.child(div().flex_none().font_family(mono()).text_size(TEXT.tiny).text_color(t.dim).child(sizeLabel)))
      .when(isRunning && !isScript, (el) => el.child(sectionAction(t, "slurm-dlg-live", view.liveTail ? "Live" : "Paused", (c) => {
        view.liveTail = !view.liveTail;
        if (view.liveTail) loadArtifact(view, currentPath, c, { incremental: true });
        else c.notify();
      }, { color: view.liveTail ? t.ansi2 : t.muted })))
      .child(iconButton(t, "slurm-dlg-file-copy", "mods/tendr/icons/copy.svg", "Copy path", (c) => {
        try { c.write_to_clipboard(currentPath); } catch {}
        notify({ title: "Copied path", body: currentPath, level: "info", timeout: 1800 });
      }, { size: 20 }))
      .child(openFileOpenerButton(t, { id: "slurm-dlg-open-file", host: job.host, path: currentPath, name: baseName(currentPath) || `${job.id}.log`, size: 20 }))
      .child(iconButton(t, "slurm-dlg-file-refresh", view.fileLoading ? spinner(t.muted, 11) : "mods/tendr/icons/refresh.svg", "Refresh", (c) => loadArtifact(view, currentPath, c, { incremental: false }), { size: 20 }))
      .child(iconButton(t, "slurm-dlg-file-back", "mods/pane/close.svg", "Overview", (c) => selectArtifact(view, null, c), { size: 20 }));

    let body;
    if (view.fileLoading && !view.fileContent) {
      body = h_flex().p(16).gap(8).items_center().text_size(TEXT.small).text_color(t.muted).child(spinner(t.muted, 13)).child("Loading…");
    } else if (view.fileError) {
      body = div().p(16).text_size(TEXT.small).text_color(t.ansi1).child(view.fileError);
    } else if (view.fileContent?.missing) {
      body = div().p(16).text_size(TEXT.small).text_color(t.muted).child(`File not created yet: ${currentPath}`);
    } else if (view.fileContent?.error) {
      body = div().p(16).text_size(TEXT.small).text_color(t.ansi1).child(view.fileContent.error);
    } else {
      body = div().id("slurm-doc-body").flex_1().min_h(0).overflow_y_scrollbar().px(14).py(12)
        .rounded(RADIUS.card).border_1().border_color(t.border).bg(t.background)
        .font_family(mono()).text_size(TEXT.tiny).line_height("18px").text_color(t.foreground)
        .child(view.fileContent?.text || "(empty file)");
    }
    rightPane = v_flex().flex_1().min_w(0).h_full()
      .child(headerBar)
      .child(div().flex_1().min_h(0).p(12).flex().flex_col().child(body));
  } else {
    const partitionOptions = (() => {
      /** @type {Array<{ partition: string, note: string }>} */
      const opts = [];
      const seenPart = new Set();
      for (const part of view.partitions ?? []) {
        if (!part?.partition || seenPart.has(part.partition)) continue;
        seenPart.add(part.partition);
        const note = part.avail && part.avail !== "up"
          ? part.avail
          : [
            part.gres ? part.gres.split(":")[0] : "",
            part.cpusTotal ? `${part.cpusIdle}/${part.cpusTotal}c` : part.nodesTotal ? `${part.nodesIdle}/${part.nodesTotal}n` : "",
          ].filter(Boolean).join(" ");
        opts.push({ partition: part.partition, note });
      }
      if (job.partition && !seenPart.has(job.partition)) {
        opts.unshift({ partition: job.partition, note: "" });
      }
      return opts;
    })();

    const activePartition = job.partition || "";
    const partitionField = isPending && partitionOptions.length > 0
      ? h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(Popup.new(
          "slurm-part-popup",
          h_flex().id("slurm-part-trigger").role("button").h(24).min_w(132).max_w(260).px(8).gap(6).items_center().justify_between()
            .rounded(RADIUS.control).cursor_pointer()
            .bg(view.partMenuOpen ? t.selected : t.hover)
            .border_1().border_color(view.partMenuOpen ? t.accent : CLEAR)
            .text_size(TEXT.small).text_color(t.foreground)
            .hover((st) => st.bg(t.selected))
            .on_hover((hovered) => { view.overPartTrigger = hovered; })
            .on_mouse_down("left", stop)
            .on_click((_e, c) => {
              c.stop_propagation();
              if (view.saving) return;
              blurInputs(view);
              view.partMenuOpen = !view.partMenuOpen;
              c.notify();
            })
            .child(div().min_w(0).truncate().child(activePartition || "—"))
            .child(svg("mods/workspace-chrome/chevron-down.svg").size(10).flex_none().text_color(t.dim)),
        ).when(Boolean(view.partMenuOpen), (el) => el.content(
          floating(t, v_flex().id("slurm-part-menu").w(248).max_h(240).mt(4).p(5).overflow_y_scrollbar())
            .on_mouse_down_out((_e, c) => {
              if (view.overPartTrigger) return;
              view.partMenuOpen = false;
              c.notify();
            })
            .children(partitionOptions.map((opt, idx) => menuRow(
              t,
              `slurm-part-opt-${idx}-${opt.partition}`,
              opt.partition,
              (c) => {
                view.partMenuOpen = false;
                if (opt.partition === activePartition) { c.notify(); return; }
                const nextGres = activePartitionGres(view, opt.partition);
                /** @type {{ partition: string, gres?: string }} */
                const patch = { partition: opt.partition };
                if (!nextGres && Number(view.origGpu) > 0) patch.gres = "none";
                else if (nextGres && view.origGresKind && nextGres.kind !== view.origGresKind && Number(view.origGpu) > 0) {
                  patch.gres = `${nextGres.kind}:${Number(view.origGpu)}`;
                }
                applyPatch(view, "partition", patch, c);
              },
              { on: activePartition === opt.partition, note: opt.note || undefined },
            ))),
        )))
        .when(view.savingField === "partition", (el) => el.child(spinner(t.muted, 11)))
      : null;

    const gresLabel = partGres?.label || (view.origGresKind ? view.origGresKind.toUpperCase() : "GPU");
    const numField = (id, name, label, input, w) => h_flex().gap(5).items_center()
      .child(div().text_size(TEXT.tiny).text_color(t.muted).child(label))
      .child(field(t, id, input, { small: true, on: view.focusedField === name }).w(w));

    const resourcesField = isPending
      ? h_flex().flex_1().min_w(0).gap(10).items_center().flex_wrap()
        .child(numField("slurm-nodes-input", "nodes", "Nodes", view.nodesInput, 56))
        .child(numField("slurm-cpus-input", "cpus", "CPUs", view.cpusInput, 64))
        .when(showGpuField, (el) => el.child(numField("slurm-gpu-input", "gpu", gresLabel, view.gpuInput, 56)))
        .when(view.savingField === "resources", (el) => el.child(spinner(t.muted, 11)))
      : null;

    const addPreset = (label, deltaSec) => button(t, `slurm-time-add-${label}`, label, (c) => {
      if (view.saving) return;
      const curStr = view.timeInput.value().trim() || job.timeLimit || "0:00";
      const baseSec = parseSlurmDuration(curStr);
      const next = formatSlurmDuration((baseSec > 0 && baseSec < Number.MAX_SAFE_INTEGER ? baseSec : 0) + deltaSec);
      view.reverting = true;
      view.timeInput.blur();
      view.handle.focus();
      view.reverting = false;
      view.timeInput.set_value(next);
      applyPatch(view, "time", { timeLimit: next }, c);
    }, { small: true, kind: "quiet", disabled: view.saving });

    const timeLimitField = canEditTime
      ? h_flex().flex_1().min_w(0).gap(6).items_center().flex_wrap()
        .child(field(t, "slurm-time-input", view.timeInput, { small: true, on: view.focusedField === "time" }).w(132))
        .child(addPreset("+1h", 3600))
        .child(addPreset("+1d", 24 * 3600))
        .when(view.savingField === "time", (el) => el.child(spinner(t.muted, 11)))
      : null;

    const summaryRows = [
      { key: "state", value: job.state || job.stateCode, color: sc },
      { key: "partition", value: job.partition, custom: partitionField },
      { key: job.nodeList ? "node" : "reason", value: job.nodeList || job.reason },
      { key: "resources", value: formatTres(job.tres) || `${job.cpus}c`, mono: true, custom: resourcesField },
      { key: "elapsed", value: job.timeUsed, mono: true },
      { key: "time limit", value: job.timeLimit || "—", mono: true, custom: timeLimitField },
      job.workDir ? { key: "work dir", value: job.workDir, mono: true } : null,
      kv.Command && kv.Command !== "(null)" ? { key: "command", value: kv.Command, mono: true } : null,
    ].filter(Boolean);

    const extraRows = [
      kv.Account ? { key: "account", value: kv.Account } : null,
      kv.QOS ? { key: "qos", value: kv.QOS } : null,
      job.submitTime ? { key: "submitted", value: job.submitTime, mono: true } : null,
      job.startTime ? { key: "started", value: job.startTime, mono: true } : null,
      job.endTime ? { key: "ends", value: job.endTime, mono: true } : null,
    ].filter(Boolean);

    rightPane = div().id("slurm-dlg-pane").flex_1().min_w(0).h_full().overflow_y_scrollbar()
      .child(v_flex().px(22).py(18).gap(14)
        .child(card(summaryRows))
        .when(extraRows.length > 0, (el) => el.child(card(extraRows)))
        .when(view.detailLoading && !view.detail, (el) => el.child(h_flex().gap(8).items_center().text_size(TEXT.tiny).text_color(t.muted).child(spinner(t.muted, 11)).child("Loading job details…"))));
  }

  const footerLead = [
    canEditTime
      ? !view.confirmCancel
        ? button(t, "slurm-dlg-cancel", view.cancelling ? "Cancelling…" : "Cancel job", (c) => { view.confirmCancel = true; c.notify(); }, { kind: "quiet", color: t.ansi1, disabled: view.cancelling })
        : h_flex().gap(6).items_center()
          .child(button(t, "slurm-dlg-cancel-yes", "Confirm scancel", doCancel, { kind: "primary", color: t.ansi1 }))
          .child(button(t, "slurm-dlg-cancel-no", "Keep", (c) => { view.confirmCancel = false; c.notify(); }, { kind: "quiet" }))
      : null,
    isPending ? button(t, "slurm-dlg-hold", view.holding ? "Working…" : isHeld ? "Release" : "Hold", doHoldToggle, { kind: "quiet", disabled: view.holding }) : null,
    job.workDir ? button(t, "slurm-dlg-copy-dir", "Copy dir", (c) => {
      try { c.write_to_clipboard(job.workDir); } catch {}
      notify({ title: "Copied WorkDir", body: job.workDir, level: "info", timeout: 1800 });
    }, { kind: "quiet" }) : null,
  ].filter(Boolean);

  return windowFrame(t, "slurm-job-dialog")
    .track_focus(view.handle)
    .on_mouse_down("left", (_e, c) => {
      if (view.focusedField) {
        blurInputs(view);
        view.handle.focus();
        c.notify();
      }
    })
    .on_key_down((e, context) => {
      if (e.key === "escape") {
        context.stop_propagation();
        if (view.partMenuOpen) { view.partMenuOpen = false; context.notify(); }
        else if (view.focusedField) { blurInputs(view, { revert: true }); view.handle.focus(); context.notify(); }
        else if (view.confirmCancel) { view.confirmCancel = false; context.notify(); }
        else if (currentPath) selectArtifact(view, null, context);
        else close();
      } else if (e.key === "r" && !view.focusedField && !e.modifiers?.platform && !e.modifiers?.control) {
        context.stop_propagation();
        if (currentPath) loadArtifact(view, currentPath, context, { incremental: false });
        else loadDetail(view, context);
      }
    })
    .child(h_flex().id("slurm-dlg-header").h(42).flex_none().pl(14).pr(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(lights)
      .child(div().w(4).flex_none())
      .child(dot(sc, 6))
      .child(div().flex_none().max_w(320).truncate().font_semibold().child(job.name))
      .child(div().flex_none().text_size(TEXT.small).text_color(t.muted).child(hostLabel(job.host)))
      .child(div().flex_1().min_w(0).truncate().font_family(mono()).text_size(TEXT.tiny).text_color(t.dim).child(job.id)))
    .child(div().flex().flex_1().min_h(0).child(fileRail).child(rightPane))
    .when(footerLead.length > 0, (el) => el.child(h_flex().h(42).flex_none().px(10).gap(6).items_center().border_t(1).border_color(t.border)
      .children(footerLead)));
}
