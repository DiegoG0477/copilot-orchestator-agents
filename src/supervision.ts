import { latestCurrentPackForTask } from "./state.js";
import * as z from "zod/v4";
import { failureHistory, repairGovernor, stopBlocks } from "./failures.js";
import { compileTaskCapsule } from "./context.js";
import { listCheckpoints } from "./artifacts.js";
import { listRuns, loadTask } from "./state.js";
export const transitionSchema = z.enum(["CONTINUE", "VALIDATE", "REPAIR", "ROLLOVER", "ESCALATE_ADVISOR", "STOP"]);
export const criticSchema = z.object({ transition: transitionSchema, reasonCode: z.string().min(1), boundedNextAction: z.string().min(1) }).strict();
export const advisorSchema = z.object({ diagnosis: z.string().min(1), rootCauseHypothesis: z.string().min(1), recommendedStrategy: z.string().min(1), doNotDo: z.array(z.string()), requiredEvidence: z.array(z.string()), suggestedSeam: z.string().optional(), route: transitionSchema }).strict();
export function parseSupervision(content: string, role: "critic" | "advisor") {
  const prefix = role === "critic" ? "CRITIC_JSON" : "ADVISOR_JSON";
  const lines = content.split(/\r?\n/).filter(l => l.startsWith(prefix + ":"));
  if (lines.length !== 1) throw new Error(`Expected exactly one ${prefix}`);
  return (role === "critic" ? criticSchema : advisorSchema).parse(JSON.parse(lines[0].slice(prefix.length + 1)));
}
export function advisorPack(packet: any) {
  return { kind: "ADVISOR_PACK", taskCapsule: { ...packet.taskCapsule, role: "advisor", permittedTransitions: packet.permittedTransitions },
    changeManifest: packet.taskCapsule.changeManifest ?? null, failureHistory: packet.taskCapsule.failureHistory ?? [],
    authoritativeDecisions: packet.taskCapsule.resolvedDecisions ?? [], contradictions: packet.contradictions,
    exactQuestion: "Choose strategy; do not implement or rediscover repo", permittedTransitions: packet.permittedTransitions };
}
export function deterministicRoute(packet: any) {
  if (["completed", "completed_with_deferred_validation", "cancelled"].includes(packet.taskStatus)) return { transition: "STOP", reasonCode: "task_closed", modelCallRequired: false };
  if (packet.pendingDecisions?.length) return { transition: "STOP", reasonCode: "pending_user_decision", modelCallRequired: false };
  if (packet.destructiveActionProposed || packet.contradictions?.length || packet.blastRadiusUnexpected) return { transition: "ESCALATE_ADVISOR", reasonCode: "material_exception", modelCallRequired: true };
  if(packet.taskCapsule?.debugPack?.phase === "ARCHITECTURE_REVIEW")return {transition:"VALIDATE",reasonCode:"debug_architecture_review",diagnosisRole:"critic",modelCallRequired:true};
  if (packet.repairGovernor?.blocked) return { transition: packet.repairGovernor.route === "advisor" ? "ESCALATE_ADVISOR" : "VALIDATE", reasonCode: "repeated_failure", diagnosisRole: packet.repairGovernor.route, modelCallRequired: true };
  if (packet.stopBlocked) return { transition: "STOP", reasonCode: "validation_stop", modelCallRequired: false };
  if (packet.contextPressure >= 75 || packet.contextRoi?.action === "rollover") return { transition: "ROLLOVER", reasonCode: "context_pressure", modelCallRequired: false };
  if (["decompose", "premium_probe"].includes(packet.currentRoute)) return { transition: "ESCALATE_ADVISOR", reasonCode: "routing_exception", modelCallRequired: true };
  if (packet.contextRoi?.action === "diagnose") return { transition: "VALIDATE", reasonCode: "low_context_roi", diagnosisRole: "critic", modelCallRequired: true };
  if (packet.lastFailureFingerprint) return { transition: "REPAIR", reasonCode: "localized_failure", modelCallRequired: false };
  if (packet.changedFiles?.length) return { transition: "VALIDATE", reasonCode: "changes_need_validation", modelCallRequired: false };
  return { transition: "CONTINUE", reasonCode: "normal_slice", modelCallRequired: false };
}
export function contextRoi(runs: any[], acceptedCriteriaTotal = 0) {
  const count = (field: string) => runs.filter(r => typeof r.telemetry?.usage?.[field] === "number");
  const tokenRuns = count("inputTokens"), tokens = tokenRuns.reduce((s,r) => s + r.telemetry.usage.inputTokens, 0);
  const editRuns = runs.filter(r => r.telemetry?.tools?.byName != null);
  const edits = editRuns.reduce((s,r) => s + Number(r.telemetry.tools.byName.source_edit ?? 0) + Number(r.telemetry.tools.byName.docs_write_file ?? 0) + Number(r.telemetry.tools.byName.edit ?? 0) + Number(r.telemetry.tools.byName.apply_patch ?? 0), 0);
  const pressureRuns = runs.filter(r => typeof r.telemetry?.context?.maxUtilizationPct === "number");
  const pressure = Math.max(0, ...pressureRuns.map(r => r.telemetry.context.maxUtilizationPct));
  const creditRuns = runs.filter(r => r.telemetry?.usage?.creditsObserved !== false && (typeof r.aiCredits === "number" || typeof r.telemetry?.usage?.aiCredits === "number"));
  const credits = creditRuns.reduce((s,r) => s + Number(r.aiCredits ?? r.telemetry.usage.aiCredits),0);
  const progressRuns = runs.filter(r => r.progress?.coverage === "observed-turn-boundaries");
  const delta = (field: string) => progressRuns.reduce((s,r) => s + Number(r.progress[field] ?? 0),0);
  const criteriaClosedInWindow = delta("criteriaClosedInWindow"), changedBlobCountDelta = delta("changedBlobCountDelta"), newEvidenceDelta = delta("newEvidenceDelta"), newDecisionDelta = delta("newDecisionDelta");
  const noProgress = progressRuns.length === runs.length && runs.length > 0 && criteriaClosedInWindow + changedBlobCountDelta + newEvidenceDelta + newDecisionDelta === 0 && tokens >= 30000;
  const coverage = (n: number) => ({ observedRuns: n, totalRuns: runs.length, completeness: n === runs.length && n > 0 ? "complete" : n ? "partial" : "absent" });
  return { action: noProgress ? "diagnose" : pressure >= 75 ? "rollover" : "continue", windowRunIds: runs.map(r => r.runId), inputTokens: tokenRuns.length ? tokens : null, sourceEditCalls: editRuns.length ? edits : null, acceptedCriteria: acceptedCriteriaTotal, acceptedCriteriaTotal, criteriaClosedInWindow: progressRuns.length ? criteriaClosedInWindow : null, changedBlobCountDelta: progressRuns.length ? changedBlobCountDelta : null, newEvidenceDelta: progressRuns.length ? newEvidenceDelta : null, newDecisionDelta: progressRuns.length ? newDecisionDelta : null,
    contextTokensPerAcceptedCriterion: criteriaClosedInWindow > 0 && tokenRuns.length ? tokens / criteriaClosedInWindow : null,
    inputTokensPerSourceEdit: edits > 0 && tokenRuns.length ? tokens / edits : null,
    aiCreditsPerClosedCriterion: criteriaClosedInWindow > 0 && creditRuns.length ? credits / criteriaClosedInWindow : null,
    creditsObservedRuns: creditRuns.length, fieldCoverage: { inputTokens: coverage(tokenRuns.length), sourceEditCalls: coverage(editRuns.length), contextPressure: coverage(pressureRuns.length), aiCredits: coverage(creditRuns.length), progress: coverage(progressRuns.length) },
    telemetryCompleteness: tokenRuns.length === runs.length && creditRuns.length === runs.length && runs.length > 0 ? "complete" : runs.some(r => r.telemetry) ? "partial" : "absent", increaseBudget: false };
}
export async function supervisorPacket(workspace: string | undefined, taskId: string, sliceKey?: string, destructiveActionProposed = false) {
  const capsule = await compileTaskCapsule(workspace, taskId, "critic", sliceKey);
  const runs = (await listRuns(workspace)).filter(r => r.taskId === taskId && String(r.kind).startsWith("worker."));
  const persistedValidation = await latestCurrentPackForTask(workspace, "VALID", taskId);
  const plan = await latestCurrentPackForTask(workspace, "PLAN", taskId);
  const currentVersion = capsule.requirementVersion;
  const validation = persistedValidation && (persistedValidation.requirementVersion ?? 1) === currentVersion ? persistedValidation : null;
  const accepted = validation?.finalCoverage?.requirementVersion === currentVersion ? validation!.finalCoverage.criteria.filter((c: any) => c.status === "pass").length : 0;
  const history = (await failureHistory(workspace, taskId)).filter(f => (f.requirementVersion ?? 1) === currentVersion);
  const governor = repairGovernor(history);
  const packet = { taskId, taskStatus: capsule.status, requirementVersion: currentVersion, planId: plan?.id ?? null, planSliceKey: sliceKey ?? null,
    currentRoute: capsule.nextPermittedAction, changedFiles: capsule.changedFiles, changedSymbols: capsule.relevantSymbols,
    acceptanceState: validation?.finalCoverage?.criteria ?? [], lastFailure: history.at(-1) ?? null, lastFailureFingerprint: capsule.lastFailureFingerprint,
    repairGovernor: governor, repairChainDepth: governor.related, aiCreditsInChain: governor.related ? runs.slice(-governor.related).reduce((sum,r) => sum + Number(r.aiCredits ?? 0),0) : 0,
    contextPressure: Math.max(0, ...runs.slice(-3).map(r => Number(r.telemetry?.context?.maxUtilizationPct ?? 0))),
    contextRoi: contextRoi(runs.slice(-3), accepted), destructiveActionProposed, contradictions: capsule.contradictions ?? [], pendingDecisions: capsule.pendingDecisions,
    stopBlocked: stopBlocks(validation, plan?.id, sliceKey),
    permittedTransitions: ["completed", "completed_with_deferred_validation", "cancelled"].includes(capsule.status) || capsule.pendingDecisions.length ? ["STOP"] : governor.blocked ? ["VALIDATE", "ESCALATE_ADVISOR", "STOP"] : ["CONTINUE", "VALIDATE", "REPAIR", "ROLLOVER", "ESCALATE_ADVISOR", "STOP"],
    taskCapsule: capsule };
  packet.taskCapsule.permittedTransitions = packet.permittedTransitions;
  return { ...packet, routing: deterministicRoute(packet) };
}
export async function supervisionEligibility(workspace: string | undefined, taskId: string, role: "critic" | "advisor", packet: any) {
  const checkpoints = await listCheckpoints(workspace, taskId);
  const checkpoint = JSON.stringify([role, packet.requirementVersion, packet.lastFailure?.validationId ?? null, packet.planId, packet.planSliceKey, packet.destructiveActionProposed, packet.contradictions, packet.taskCapsule.debugPack?.artifactId??null, packet.taskCapsule.changeManifest?.patchFingerprint ?? packet.changedFiles]);
  const existing = checkpoints.find(a => a.payload.checkpoint === checkpoint);
  if (existing) return { allowed: false, reason: "checkpoint_already_reserved", existing, checkpoint };
  const invocations = checkpoints.filter(a => a.payload.role === role);
  const spent = invocations.reduce((sum,a) => sum + Number(a.payload.aiCredits ?? a.payload.targetAiCredits ?? 4),0);
  if (invocations.length >= (role === "advisor" ? 2 : 4) || spent >= (role === "advisor" ? 8 : 6)) return { allowed: false, reason: "task_invocation_cap", checkpoint };
  const triggered = packet.routing.modelCallRequired || packet.contextRoi.action === "diagnose";
  if (!triggered || (role === "advisor" && packet.routing.transition !== "ESCALATE_ADVISOR")) return { allowed: false, reason: "no_sparse_trigger", checkpoint };
  return { allowed: true, checkpoint, targetAiCredits: Math.min(role === "advisor" ? 3 : 1.5, (role === "advisor" ? 8 : 6) - spent) };
}
