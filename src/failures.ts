import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export type ProgressSignal = "none" | "partial" | "new-root-cause" | "criterion-closed";
export type StopScope = {
  kind: "stop_repairing_current_slice" | "stop_task" | "stop_pending_user_decision" | "stop_no_change_needed";
  planId?: string; sliceKey?: string;
};
const locks = new Map<string, Promise<unknown>>();
export async function serialized<T>(key: string, action: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(action);
  locks.set(key, current);
  try { return await current; } finally { if (locks.get(key) === current) locks.delete(key); }
}
export function parseStopScope(content: string): StopScope | null {
  const match = content.match(/^VALIDATION_STOP_JSON:\s*(\{.*\})\s*$/m);
  if (!match) return null;
  try {
    const v = JSON.parse(match[1]);
    if (!["stop_repairing_current_slice", "stop_task", "stop_pending_user_decision", "stop_no_change_needed"].includes(v.kind)) return null;
    if (v.kind === "stop_repairing_current_slice" && (!v.planId || !v.sliceKey)) return null;
    return { kind: v.kind, planId: v.planId, sliceKey: v.sliceKey };
  } catch { return null; }
}
export function stopBlocks(pack: any, planId?: string | null, sliceKey?: string | null) {
  if (pack?.recommendedAction !== "stop") return false;
  const scope = pack.stopScope;
  if (scope?.kind === "stop_task" || scope?.kind === "stop_pending_user_decision") return true;
  if (scope?.kind === "stop_repairing_current_slice") return !planId || !sliceKey || (scope.planId === planId && scope.sliceKey === sliceKey);
  // An untyped/legacy stop cannot cancel a distinct obligation in an authoritative PLAN.
  return !(planId && sliceKey && (!pack.planSliceKey || pack.planId !== planId || pack.planSliceKey !== sliceKey));
}
export function normalizeSignature(value: string) {
  return String(value).toLowerCase().replace(/0x[0-9a-f]+/g, "<hex>")
    .replace(/\b\d+(?:\.\d+)*\b/g, "<n>").replace(/\s+/g, " ").trim();
}
export function failureIdentity(f: any) {
  const family = ({ edit: "edit-failure", fixture: "test-harness", test_regression: "test-harness", infra: "infrastructure", production_regression: "product-defect", contract: "product-defect", stale_expectation: "evidence-gap" } as Record<string, string>)[f.classification] ?? "evidence-gap";
  const criteria = [...(f.criterionKeys ?? [])].sort();
  const affected = [...(f.targetSymbols ?? []), ...(f.failingChecks ?? [])].sort();
  // Model prose is diagnostic metadata, never the identity of a failure.
  const signature = normalizeSignature(f.errorSignature || f.actual || f.classification);
  const fingerprint = createHash("sha256").update(JSON.stringify([criteria, family, affected, signature])).digest("hex").slice(0, 24);
  return { fingerprint, family, criteria: criteria.length ? criteria : affected, affected, signature };
}
function ledgerPath(workspace: string | undefined, taskId: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(taskId)) throw new Error("Unsafe task id");
  return path.join(path.resolve(workspace || process.env.ORCHESTRATOR_WORKSPACE || process.cwd()), ".orchestrator", "failures", `${taskId}.json`);
}
export async function failureHistory(workspace: string | undefined, taskId: string): Promise<any[]> {
  try { return JSON.parse(await readFile(ledgerPath(workspace, taskId), "utf8")); }
  catch (e: any) { if (e.code === "ENOENT") return []; throw e; }
}
export function repairGovernor(history: any[]) {
  const latest = history.at(-1);
  if (!latest || latest.progress === "criterion-closed") return { blocked: false, route: "cheap", same: 0, related: 0 };
  let boundary = -1;
  history.forEach((x, i) => { if (x.progress === "criterion-closed" || (x.progress === "new-root-cause" && x.family === latest.family && x.criteria.some((c: string) => latest.criteria.includes(c)))) boundary = i; });
  const epoch = history.slice(boundary + (history[boundary]?.progress === "new-root-cause" ? 0 : 1));
  const same = epoch.filter(x => x.fingerprint === latest.fingerprint).length;
  const related = epoch.filter(x => x.family === latest.family && x.criteria.some((c: string) => latest.criteria.includes(c))).length;
  return { blocked: same >= 2 || related >= 3, route: related >= 3 ? "advisor" : same >= 2 ? "critic" : "cheap", same, related, fingerprint: latest.fingerprint, family: latest.family };
}
export async function recordFailure(workspace: string | undefined, taskId: string, failure: any, validationId: string, close = false, requirementVersion?: number) {
  const file = ledgerPath(workspace, taskId);
  return serialized(file, async () => {
    const history = await failureHistory(workspace, taskId);
    if (history.some(x => x.validationId === validationId)) return history.find(x => x.validationId === validationId);
    if (!failure && (!close || !history.length || (requirementVersion != null && history.at(-1).requirementVersion !== requirementVersion))) return null;
    if (!failure) {
      const record = { ...history.at(-1), validationId, progress: "criterion-closed", createdAt: new Date().toISOString() };
      history.push(record);
      await writeFile(file + ".tmp", JSON.stringify(history), "utf8"); await rename(file + ".tmp", file);
      return record;
    }
    const progress = ["none", "partial", "new-root-cause", "criterion-closed"].includes(failure.progress) ? failure.progress : "none";
    const record = { ...failureIdentity(failure), validationId, progress, requirementVersion: failure.requirementVersion ?? 1, rootCause: failure.rootCause ?? null, createdAt: new Date().toISOString() };
    if (record.progress === "criterion-closed") record.progress = "none"; // A reported failure cannot prove closure.
    // A reset requires a changed concrete root cause, not a renamed failure message.
    const priorCause = history.filter(x => x.requirementVersion === record.requirementVersion && x.family === record.family && x.criteria.some((c: string) => record.criteria.includes(c)) && x.rootCause).at(-1)?.rootCause;
    if (progress === "new-root-cause" && (!record.rootCause || (priorCause && normalizeSignature(record.rootCause) === normalizeSignature(priorCause)))) record.progress = "none";
    history.push(record);
    await mkdir(path.dirname(file), { recursive: true });
    const temp = file + ".tmp";
    await writeFile(temp, JSON.stringify(history), "utf8"); await rename(temp, file);
    return { ...record, governor: repairGovernor(history) };
  });
}
