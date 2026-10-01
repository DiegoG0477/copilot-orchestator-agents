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
export async function captureWorktree(repo: string): Promise<BlobSnapshot> {
  const root = await realpath(repo);
  const { stdout } = await exec("git", ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { maxBuffer: 32 * 1024 * 1024 });
  const result: BlobSnapshot = {};
  for (const name of [...new Set(stdout.split("\0").filter(Boolean))]) {
    if (/(?:^|\/)(?:\.git|\.orchestrator)(?:\/|$)/.test(name)) continue;
    const file = path.resolve(root, name); if (!file.startsWith(root + path.sep)) throw new Error("Unsafe worktree path");
    try {
      const stat = await lstat(file);
      if (stat.isSymbolicLink()) { result[name] = { hash: createHash("sha256").update(await readlink(file)).digest("hex"), type: "symlink", mode: stat.mode }; continue; }
      if (!stat.isFile()) { result[name] = { hash: "non-regular", type: "other", mode: stat.mode }; continue; }
      if ((await realpath(file)) !== file || stat.nlink !== 1) throw new Error("Unsafe worktree file alias");
      const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { const h = createHash("sha256"); for await (const chunk of fd.createReadStream({ autoClose: false })) h.update(chunk); result[name] = { hash: h.digest("hex"), type: "file", mode: stat.mode }; } finally { await fd.close(); }
    } catch(e: any) { if (e.code !== "ENOENT") throw e; }
  }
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
const pending = new Map<string, { task: any; before: BlobSnapshot; after?: BlobSnapshot; state: Awaited<ReturnType<typeof durableProgress>>; caps: WorkerCapabilities }>();
const key = (workspace: string | undefined, sessionId: string) => `${workspace ?? ""}:${sessionId}`;
export async function beginRunProgress(workspace: string | undefined, worker: any) {
  if (!worker?.taskId) return;
  const task = await loadTask(workspace, worker.taskId); if (!task?.repo) return;
  const caps = await taskCapabilitySource(workspace, task.id, worker.role ?? "implementation", worker.allowedPaths ?? [], worker.sessionId)();
  pending.set(key(workspace, worker.sessionId), { task, caps, before: await captureWorktree(task.repo), state: await durableProgress(workspace, task) });
}
export async function finishRunProgress(workspace: string | undefined, sessionId: string) {
  const item = pending.get(key(workspace, sessionId)); if (!item || item.after) return;
  item.after = await captureWorktree(item.task.repo);
  const changes = blobDelta(item.before, item.after);
  for (const f of changes) {
    const op = !item.before[f] ? "create" : !item.after[f] ? "delete" : "replace";
    try { assertWriteAllowed(item.task.repo, f, item.caps, op); }
    catch(e) { throw new Error(`WORKER_POSTCONDITION_FAILED: unexpected change to ${f}; preserve files, investigate concurrent edits. ${e instanceof Error ? e.message : e}`); }
  }
}
export async function completeRunProgress(workspace: string | undefined, run: Record<string, any>) {
  if (!String(run.kind).startsWith("worker.") || !run.sessionId) return null;
  const id = key(workspace, run.sessionId), item = pending.get(id); if (!item) return null;
  pending.delete(id);
  const after = item.after ?? await captureWorktree(item.task.repo), task = await loadTask(workspace, item.task.id);
  const state = task && (task.requirementVersion || 1) === (item.task.requirementVersion || 1) ? await durableProgress(workspace, task) : item.state;
  return { requirementVersion: item.task.requirementVersion || 1, changedBlobCountDelta: blobDelta(item.before, after).length, changedFilesDelta: blobDelta(item.before, after), criteriaClosedInWindow: state.criteria.filter((c: string) => !item.state.criteria.includes(c)).length, newEvidenceDelta: state.evidenceId && state.evidenceId !== item.state.evidenceId ? 1 : 0, newDecisionDelta: state.decisions.filter(d => !item.state.decisions.includes(d)).length, coverage: "observed-turn-boundaries", attribution: "changes during worker turn; concurrent host edits are preserved and may be included" };
}
