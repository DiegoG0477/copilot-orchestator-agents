import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, open, readlink, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { latestCurrentPackForTask, loadSprint, loadTask } from "./state.js";
import { assertWriteAllowed, taskCapabilitySource, type WorkerCapabilities } from "./capabilities.js";
const exec = promisify(execFile);
export type BlobSnapshot = Record<string, { hash: string; type: string; mode: number }>;
export type CaptureMetrics = { wallMs: number; files: number; hashedFiles: number; reusedHashes: number; hashedBytes: number };
const hashCache = new Map<string, { stamp: string; hash: string }>();
const stamp = (s: any) => [s.dev,s.ino,s.size,s.mode,s.nlink,s.mtimeNs,s.ctimeNs].join(":");
export async function captureWorktree(repo: string, options: { reuseHashes?: boolean; metrics?: CaptureMetrics; allowHardlinks?: boolean } = {}): Promise<BlobSnapshot> {
  const reuseHashes = options.reuseHashes && process.env.ORCHESTRATOR_REUSE_WORKTREE_HASHES !== "0";
  const started = performance.now(), metrics: CaptureMetrics = { wallMs:0, files:0, hashedFiles:0, reusedHashes:0, hashedBytes:0 };
  const root = await realpath(repo);
  const { stdout } = await exec("git", ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { maxBuffer: 32 * 1024 * 1024 });
  const result: BlobSnapshot = Object.create(null);
  for (const name of [...new Set(stdout.split("\0").filter(Boolean))]) {
    if (/(?:^|\/)(?:\.git|\.orchestrator|\.sandbox-downloads)(?:\/|$)/.test(name)) continue;
    const file = path.resolve(root, name); if (!file.startsWith(root + path.sep)) throw new Error("Unsafe worktree path");
    try {
      const stat = await lstat(file, { bigint:true });
      metrics.files++;
      if (stat.isSymbolicLink()) { result[name] = { hash: createHash("sha256").update(await readlink(file)).digest("hex"), type: "symlink", mode: Number(stat.mode) }; continue; }
      if (!stat.isFile()) { result[name] = { hash: "non-regular", type: "other", mode: Number(stat.mode) }; continue; }
      if ((await realpath(file)) !== file || (!options.allowHardlinks && stat.nlink !== 1n)) throw new Error("Unsafe worktree file alias");
      const cacheKey = root+":"+name, signature = stamp(stat), cached = reuseHashes ? hashCache.get(cacheKey) : null;
      if (cached?.stamp === signature) {
        result[name] = { hash:cached.hash, type:"file", mode:Number(stat.mode) }; metrics.reusedHashes++; continue;
      }
      const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        if (stamp(await fd.stat({bigint:true})) !== signature) throw new Error("WORKTREE_SNAPSHOT_CHANGED: inode changed during capture; retry inspection");
        const h = createHash("sha256");
        for await (const chunk of fd.createReadStream({ autoClose:false })) { h.update(chunk); metrics.hashedBytes += Buffer.byteLength(chunk); }
        if (stamp(await fd.stat({bigint:true})) !== signature) throw new Error("WORKTREE_SNAPSHOT_CHANGED: bytes changed during capture; retry inspection");
        const hash = h.digest("hex"); result[name] = { hash, type:"file", mode:Number(stat.mode) }; metrics.hashedFiles++;
        if(reuseHashes) { if(hashCache.size >= 65536) hashCache.delete(hashCache.keys().next().value!); hashCache.set(cacheKey,{stamp:signature,hash}); }
      } finally { await fd.close(); }
    } catch(e: any) { if (e.code !== "ENOENT") throw e; }
  }
  metrics.wallMs=performance.now()-started; if(options.metrics) Object.assign(options.metrics,metrics);
  return result;
}
export function blobDelta(before: BlobSnapshot, after: BlobSnapshot) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(f => JSON.stringify(before[f]) !== JSON.stringify(after[f]));
}
async function durableProgress(workspace: string | undefined, task: any) {
  const validation = await latestCurrentPackForTask(workspace, "VALID", task);
  const criteria = validation?.finalCoverage?.requirementVersion === (task.requirementVersion || 1) ? validation!.finalCoverage.criteria.filter((c: any) => c.status === "pass").map((c: any) => c.criterionId ?? createHash("sha256").update(String(c.criterion)).digest("hex")) : [];
  const evidence = await latestCurrentPackForTask(workspace, "EVID", task);
  const decisions = (await loadSprint(workspace))?.pendingDecisions?.filter(d => d.status === "resolved" && d.taskId === task.id && (d.requirementVersion ?? 1) === (task.requirementVersion || 1)).map(d => d.id) ?? [];
  return { criteria, evidenceId: evidence?.id ?? null, decisions };
}
const pending = new Map<string, { task: any; before: BlobSnapshot; after?: BlobSnapshot; state: Awaited<ReturnType<typeof durableProgress>>; captureMetrics: CaptureMetrics[]; caps: WorkerCapabilities }>();
const key = (workspace: string | undefined, sessionId: string) => `${workspace ?? ""}:${sessionId}`;
export async function beginRunProgress(workspace: string | undefined, worker: any) {
  if (!worker?.taskId) return;
  const loaded = await loadTask(workspace, worker.taskId); if (!loaded?.repo) return;
  const {loadShadow}=await import('./shadow.js');const shadow=await loadShadow(workspace,worker.sessionId);
  const task=shadow?{...loaded,repo:shadow.root}:loaded;
  const caps = await taskCapabilitySource(workspace, task.id, worker.role ?? "implementation", worker.allowedPaths ?? [], worker.sessionId)();
  if(shadow)caps.sandboxMode=shadow.role==='implementation'||shadow.role==='writer'?'implementation':shadow.role==='validator'?'validator':'readonly';
  const metrics = {} as CaptureMetrics;
  pending.set(key(workspace, worker.sessionId), { task, caps, before: await captureWorktree(task.repo!,{reuseHashes:true,metrics}), state: await durableProgress(workspace, task), captureMetrics:[metrics] });
}
export async function finishRunProgress(workspace: string | undefined, sessionId: string) {
  const item = pending.get(key(workspace, sessionId)); if (!item || item.after) return;
  const metrics = {} as CaptureMetrics;
  item.after = await captureWorktree(item.task.repo,{reuseHashes:true,metrics}); item.captureMetrics.push(metrics);
  const changes = blobDelta(item.before, item.after);
  for (const f of changes) {
    if(item.caps.sandboxMode==='implementation'||item.caps.sandboxMode==='validator')continue;
    const op = !item.before[f] ? "create" : !item.after[f] ? "delete" : "replace";
    try { assertWriteAllowed(item.task.repo, f, item.caps, op); }
    catch(e) { throw new Error(`WORKER_POSTCONDITION_FAILED: unexpected change to ${f}; preserve files, investigate concurrent edits. ${e instanceof Error ? e.message : e}`); }
  }
}
export async function completeRunProgress(workspace: string | undefined, run: Record<string, any>) {
  if (!String(run.kind).startsWith("worker.") || !run.sessionId) return null;
  const id = key(workspace, run.sessionId), item = pending.get(id); if (!item) return null;
  pending.delete(id);
  if (!item.after) { const metrics = {} as CaptureMetrics; item.after=await captureWorktree(item.task.repo,{reuseHashes:true,metrics}); item.captureMetrics.push(metrics); }
  const after = item.after, task = await loadTask(workspace, item.task.id);
  const state = task && (task.requirementVersion || 1) === (item.task.requirementVersion || 1) ? await durableProgress(workspace, task) : item.state;
  return { captureMetrics:item.captureMetrics, hashReuseContract:"unchanged dev/inode/size/mode/nlink/mtimeNs/ctimeNs; full capture for Git recovery", requirementVersion: item.task.requirementVersion || 1, changedBlobCountDelta: blobDelta(item.before, after).length, changedFilesDelta: blobDelta(item.before, after), criteriaClosedInWindow: state.criteria.filter((c: string) => !item.state.criteria.includes(c)).length, newEvidenceDelta: state.evidenceId && state.evidenceId !== item.state.evidenceId ? 1 : 0, newDecisionDelta: state.decisions.filter(d => !item.state.decisions.includes(d)).length, coverage: "observed-turn-boundaries", attribution: "changes during worker turn; concurrent host edits are preserved and may be included" };
}
