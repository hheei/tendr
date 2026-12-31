import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  MODULES_INIT_PROLOGUE, SLURM_PATH_PROLOGUE, SINFO_FORMAT, SQUEUE_FORMAT,
  expandSlurmPath, filterJobs, filterModules, formatBytes, formatGresModel, formatMemMb, formatSlurmDuration, formatTres,
  parseJobGres, parseModuleAvailOutput, parseModuleShowOutput, parsePartitionGres, parsePartitionQueue, parsePartitionUsage,
  parseSacctOutput, parseScontrolJob, parseSinfoOutput, parseSqueueOutput,
  parseSlurmDuration, sortJobs, sortModules, sortPartitions, summarizeJobs,
} from "../../plugins/slurm/model.js";

const execFileAsync = promisify(execFile);

const SAMPLE_SQUEUE = [
  "1011672|gpuA100|a100_12h|chlo|R|RUNNING|1:32:35|12:00:00|1|8|cpu=8,mem=61600M,node=1,billing=8,gres/gpu=1|gpu4|None|/public/home/chlo|/public/home/chlo/slurm-1011672.out|N/A|2026-12-31T13:28:31|2026-12-31T13:28:31|2027-01-01T01:28:31",
  "1011583_[69-109]|normal_lmxu|pbe0_r5_400|chlo|PD|PENDING|0:00|1-00:00:00|1|32|cpu=32,mem=246400M,node=1,billing=32||Resources|/public/home/chlo/run|/public/home/chlo/run/logs/r5_%A_%a.out|/public/home/chlo/run/logs/r5_%A_%a.err|2026-12-31T11:12:44|2027-01-02T13:00:00|2027-01-03T13:00:00",
  "1011583_68|normal_lmxu|pbe0_r5_400|chlo|R|RUNNING|17:42|1-00:00:00|1|32|cpu=32,mem=246400M,node=1,billing=32|comput33|None|/public/home/chlo/run|/public/home/chlo/run/logs/r5_%A_%a.out|/public/home/chlo/run/logs/r5_%A_%a.err|2026-12-31T11:12:44|2026-12-31T14:43:24|2027-01-01T14:43:24",
].join("\n");

const SAMPLE_SINFO = [
  "dcuZ100|up|mix|1|64|dcu:HygonZ100:2|gpu:0,dcu:HygonZ100:2(IDX:0-1),mlu:0|12-00:00:00|257334|2/62/0/64|227755",
  "gpuA100|up|mix|1|32|gpu:NVIDIAA100-PCIE-40GB:4|gpu:NVIDIAA100-PCIE-40GB:3(IDX:0-2),dcu:0|12-00:00:00|257334|8/24/0/32|92040",
  "normal_lmxu*|up|alloc|1|32|(null)|gpu:0|12-00:00:00|257334|32/0/0/32|115304",
  "normal_lmxu*|up|mix|1|32|(null)|gpu:0|12-00:00:00|257334|20/12/0/32|145920",
  "normal_lmxu*|up|mix|1|32|(null)|gpu:0|12-00:00:00|257334|26/6/0/32|97368",
  "normal_lmxu*|up|idle|1|32|(null)|gpu:0|12-00:00:00|257334|0/32/0/32|240000",
].join("\n");

const SAMPLE_SACCT = [
  "1011583_1|pbe0_r5_400|normal_lmxu|COMPLETED|01:52:19|32|billing=32,cpu=32,mem=246400M,node=1|0:0|/public/home/chlo/run",
  "1011583_1.batch|batch||COMPLETED|01:52:19|32|cpu=32|0:0|/public/home/chlo/run",
  "1011583_2|pbe0_r5_400|normal_lmxu|FAILED|00:03:11|32|cpu=32|1:0|/public/home/chlo/run",
].join("\n");

test("parseSqueueOutput parses regular, array, and pending jobs with GPU TRES and path expansion", () => {
  const jobs = parseSqueueOutput(SAMPLE_SQUEUE, "ileqm");
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].id, "1011672");
  assert.equal(jobs[0].gpuSummary, "1 gpu");
  assert.equal(formatTres(jobs[0].tres), "8c, 61600M, 1 gpu");
  assert.equal(expandSlurmPath(jobs[0].stdOut, jobs[0]), "/public/home/chlo/slurm-1011672.out");
  assert.equal(expandSlurmPath(jobs[0].stdErr, jobs[0]), "");

  assert.equal(jobs[1].stateCode, "PD");
  assert.equal(jobs[1].reason, "Resources");
  assert.equal(expandSlurmPath(jobs[1].stdOut, jobs[1]), "", "pending bracket array range does not invent a concrete file path");

  assert.equal(jobs[2].arrayJobId, "1011583");
  assert.equal(jobs[2].arrayTaskId, "68");
  assert.equal(expandSlurmPath(jobs[2].stdOut, jobs[2]), "/public/home/chlo/run/logs/r5_1011583_68.out");
  assert.equal(expandSlurmPath(jobs[2].stdErr, jobs[2]), "/public/home/chlo/run/logs/r5_1011583_68.err");
  assert.equal(expandSlurmPath("slurm-%j.out", jobs[0]), "/public/home/chlo/slurm-1011672.out");

  assert.deepEqual(summarizeJobs(jobs), { total: 3, running: 2, pending: 1, other: 0, cpus: 40 });
  assert.equal(filterJobs(jobs, "gpu4", "all").length, 1);
  assert.equal(filterJobs(jobs, "", "running").length, 2);
  assert.equal(filterJobs(jobs, "", "pending").length, 1);
});

test("parseSinfoOutput aggregates per-node turm metrics, GPU free/alloc, FreeMem, and queue pressure", () => {
  const userUsage = parsePartitionUsage("normal_lmxu*|1\ngpuA100|1\n");
  const groupUsage = parsePartitionUsage("normal_lmxu|2\ngpuA100|1\n");
  const queueStats = parsePartitionQueue("normal_lmxu|R|1\nnormal_lmxu|PD|2\ngpuA100|R|1\n");
  const parts = parseSinfoOutput(SAMPLE_SINFO, "ileqm", { userUsage, groupUsage, queueStats });
  assert.equal(parts.length, 3);
  assert.equal(parts[0].partition, "normal_lmxu", "largest node count ranks first like turm");
  const normal = parts[0];
  assert.equal(normal.isDefault, true);
  assert.equal(normal.nodesTotal, 4);
  assert.equal(normal.nodesAlloc, 3);
  assert.equal(normal.nodesIdle, 1);
  assert.equal(normal.nodesMixed, 2);
  assert.equal(normal.userUsedNodes, 1);
  assert.equal(normal.groupUsedNodes, 2);
  assert.equal(normal.runningJobs, 1);
  assert.equal(normal.pendingJobs, 1);
  assert.equal(normal.pendingNodes, 2);
  assert.equal(normal.freeMemMaxMb, 240000);
  assert.equal(normal.idleCpusTotal, 50);
  assert.equal(normal.idleCpusMaxPerNode, 32);
  assert.deepEqual(normal.mixedNodeCapacity, [
    { cores: 4, nodes: 2 },
    { cores: 8, nodes: 1 },
    { cores: 16, nodes: 0 },
  ]);
  assert.equal(normal.cpusPerNode, "32");
  assert.equal(normal.memoryPerNode, "257.3G");
  assert.equal(normal.gpusPerNode, "");
  const gpu = parts.find((p) => p.partition === "gpuA100");
  assert.ok(gpu);
  assert.equal(gpu.gpusPerNode, "gpu:NVIDIAA100-PCIE-40GB:4");
  assert.equal(formatGresModel(gpu.gpusPerNode), "4× NVIDIAA100-PCIE-40GB");
  assert.equal(gpu.gpuTotal, 4);
  assert.equal(gpu.gpuAlloc, 3);
  assert.equal(gpu.gpuFree, 1);
  assert.equal(gpu.userUsedNodes, 1);
});

test("parseSacctOutput drops job steps and reverses to newest first; parseScontrolJob parses one-line output", () => {
  const hist = parseSacctOutput(SAMPLE_SACCT, "ileqm");
  assert.equal(hist.length, 2);
  assert.equal(hist[0].id, "1011583_2");
  assert.equal(hist[0].state, "FAILED");
  assert.equal(hist[1].id, "1011583_1");

  const kv = parseScontrolJob("JobId=1011838 ArrayJobId=1011583 ArrayTaskId=68 JobName=pbe0_r5_400 WorkDir=/public/home/chlo/run StdOut=/public/home/chlo/run/logs/r5_%A_%a.out");
  assert.equal(kv.JobId, "1011838");
  assert.equal(kv.ArrayTaskId, "68");
  assert.equal(kv.WorkDir, "/public/home/chlo/run");
  assert.equal(kv.StdOut, "/public/home/chlo/run/logs/r5_%A_%a.out");
});

test("sortJobs defaults to submitTime desc and supports sorting by time, resources, id, and status", () => {
  const jobs = parseSqueueOutput(SAMPLE_SQUEUE, "ileqm");
  const bySubmit = sortJobs(jobs);
  assert.equal(bySubmit[0].id, "1011672", "newest submitted job (13:28) comes first by default");
  assert.equal(bySubmit[1].id, "1011583_68", "tie on submitTime breaks by higher numeric task id");

  const bySubmitAsc = sortJobs(jobs, "submitTime", "asc");
  assert.equal(bySubmitAsc[2].id, "1011672", "ascending submitTime puts newest last");

  const byTimeDesc = sortJobs(jobs, "time", "desc");
  assert.deepEqual(byTimeDesc.map((j) => j.id), ["1011672", "1011583_68", "1011583_[69-109]"]);
  assert.equal(parseSlurmDuration("1-12:00:00"), 129600);
  assert.equal(formatSlurmDuration(parseSlurmDuration("1-00:00:00") + 6 * 3600), "1-06:00:00");
  assert.equal(formatSlurmDuration(12 * 3600), "12:00:00");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(15360), "15.0 KB");

  const byResourcesDesc = sortJobs(jobs, "resources", "desc");
  assert.equal(byResourcesDesc[0].id, "1011672", "GPU job ranks above CPU-only jobs on resources desc");

  const parts = parseSinfoOutput(SAMPLE_SINFO, "ileqm");
  const byCpusDesc = sortPartitions(parts, "cpus", "desc");
  assert.equal(byCpusDesc[0].partition, "normal_lmxu");

  assert.deepEqual(parsePartitionGres("gpu:NVIDIAA100-PCIE-40GB:4"), { kind: "gpu", maxPerNode: 4, label: "GPU" });
  assert.deepEqual(parsePartitionGres("dcu:HygonZ100:2"), { kind: "dcu", maxPerNode: 2, label: "DCU" });
  assert.equal(parsePartitionGres("(null)"), null);
  assert.deepEqual(parseJobGres(jobs[0], null), { kind: "gpu", count: 1 });
  assert.equal(parseJobGres(jobs[1], null), null);
  assert.deepEqual(parseJobGres(jobs[1], { TresPerNode: "gres:dcu:2" }), { kind: "dcu", count: 2 });
});

test("parseModuleAvailOutput and parseModuleShowOutput parse Tcl Modules and Lmod output", () => {
  const sampleAvail = [
    "/public/software/modules:",
    "apps/vasp/6.6.1-cpu-vtst(default)",
    "apps/vasp/6.6.1-gpu-vtst",
    "compiler/cuda/",
    "compiler/cuda/12.4(D)",
    "",
    "/public/home/chlo/modulefiles:",
    "vasp/6.6.0-nvhpc26",
    "Where:",
    "  D:  Default Module",
  ].join("\n");
  const mods = parseModuleAvailOutput(sampleAvail, "ileqm", "/public/home/chlo");
  assert.equal(mods.length, 4);
  assert.equal(mods[0].fullName, "apps/vasp/6.6.1-cpu-vtst");
  assert.equal(mods[0].isDefault, true);
  assert.equal(mods[0].rootLabel, "software/modules");
  assert.equal(mods[2].fullName, "compiler/cuda/12.4");
  assert.equal(mods[2].isDefault, true);
  assert.equal(mods[3].isPersonal, true);
  assert.equal(mods[3].rootLabel, "~/modulefiles");
  assert.equal(filterModules(mods, "vasp", "all").length, 3);
  assert.equal(filterModules(mods, "", "default").length, 2);
  assert.equal(filterModules(mods, "", "personal").length, 1);
  assert.equal(sortModules(mods, "module", "desc")[0].fullName, "vasp/6.6.0-nvhpc26");

  const sampleShow = [
    "-------------------------------------------------------------------",
    "/public/software/modules/apps/vasp/6.6.1-cpu-vtst:",
    "",
    "module-whatis\t{VASP 6.6.1 CPU with VTST}",
    "conflict\tapps/vasp",
    "prereq\tcompiler/intel/2023.2.0",
    "prepend-path\tPATH /public/software/vasp/6.6.1/bin",
    "-------------------------------------------------------------------",
  ].join("\n");
  const detail = parseModuleShowOutput(sampleShow);
  assert.equal(detail.filePath, "/public/software/modules/apps/vasp/6.6.1-cpu-vtst");
  assert.deepEqual(detail.whatis, ["VASP 6.6.1 CPU with VTST"]);
  assert.deepEqual(detail.conflicts, ["apps/vasp"]);
  assert.deepEqual(detail.prereqs, ["compiler/intel/2023.2.0"]);
  assert.ok(MODULES_INIT_PROLOGUE.includes("/etc/profile.d/modules.sh"));
});

const liveHost = process.argv[2];
if (liveHost) {
  test(`live Slurm integration against ${liveHost}`, async () => {
    const script = [
      SLURM_PATH_PROLOGUE,
      'u=$(whoami)',
      `squeue -h -u "$u" --Format="${SQUEUE_FORMAT}"`,
      'echo "===SINFO==="',
      `sinfo --Node --noheader --Format="${SINFO_FORMAT}"`,
    ].join("\n");
    const quoted = "'" + script.replace(/'/g, "'\\''") + "'";
    const { stdout } = await execFileAsync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", liveHost, `sh -c ${quoted}`], { timeout: 20_000 });
    const [sq, si] = stdout.split("===SINFO===");
    const jobs = parseSqueueOutput(sq, liveHost);
    const parts = parseSinfoOutput(si, liveHost);
    assert.ok(parts.length > 0, `expected partitions on ${liveHost}`);
    const running = jobs.find((j) => j.stateCode === "R");
    if (running) {
      const logPath = expandSlurmPath(running.stdOut, running);
      assert.ok(logPath.startsWith("/"), `expanded log path should be absolute, got: ${logPath}`);
    }
  });
}
