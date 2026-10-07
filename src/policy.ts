import { latestCurrentPackForTask } from "./state.js";
import { latestValidationPackForTask } from "./state.js";
import { stopBlocks, failureHistory, repairGovernor } from "./failures.js";

export async function enforceImplementationGovernor(workspace: string | undefined, task: any, planId?: string | null, sliceKey?: string | null, exactRebaseFixPackAuthorized=false) {
  if (["completed", "completed_with_deferred_validation", "cancelled"].includes(task.status)) throw new Error(`Task ${task.id} is ${task.status}.`);
  if (task.planRevisionRequired && !exactRebaseFixPackAuthorized) throw new Error("PLAN revision required before implementation.");
  if (task.planningRequired && !exactRebaseFixPackAuthorized && !await latestCurrentPackForTask(workspace, "PLAN", task)) throw new Error("PLAN required for this task before implementation; refresh evidence and delta planning.");
  const validation = await latestCurrentPackForTask(workspace, "VALID", task.id);
  if (!validation || (validation.requirementVersion && validation.requirementVersion !== (task.requirementVersion || 1))) return;
  const differentSlice = planId && sliceKey && validation.planId === planId && validation.planSliceKey && validation.planSliceKey !== sliceKey;
  if (!exactRebaseFixPackAuthorized && validation.recommendedAction === "stop" && stopBlocks(validation, planId, sliceKey)) throw new Error(`VALID ${validation.id} stops this scope; no implementation continuation is permitted.`);
  if (!differentSlice) {
    const governor = repairGovernor((await failureHistory(workspace, task.id)).filter(f => (f.requirementVersion ?? 1) === (task.requirementVersion || 1)));
    if (governor.blocked) throw new Error(`REPAIR_LOOP_BLOCKED: ${governor.same} same / ${governor.related} related failures. Run sparse ${governor.route} diagnosis before another FIX_PACK. Fingerprint=${governor.fingerprint}`);
  }
}
