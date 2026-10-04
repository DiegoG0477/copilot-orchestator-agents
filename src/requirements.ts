import type { DeferralAuthority, RequirementItem } from "./intelligence.js";
import { assertBlocker } from "./intelligence.js";
import { loadTask, loadSprint, decisionIsCurrent } from "./state.js";
import { loadArtifact } from "./artifacts.js";

export function validateRequirements(items: RequirementItem[]) {
  const ids = new Set<string>();
  for (const item of items) {
    if (!item.id?.trim() || ids.has(item.id) || !item.text?.trim() || !["USER_MESSAGE", "USER_PROVIDED_SPEC", "RESOLVED_DECISION", "DERIVED"].includes(item.authority) || !["active", "superseded", "deferred"].includes(item.status)) throw new Error("REQUIREMENT_ITEMS_INVALID: unique id, text, authority and status required");
    if (item.authority === "USER_PROVIDED_SPEC" && !item.sourceArtifactId && !item.sourceLocation) throw new Error("REQUIREMENT_ITEMS_INVALID: specification provenance required");
    if(item.status === "deferred" && !item.deferralAuthority)throw new Error("PLAN_INVALID_UNAUTHORIZED_DEFERRAL: deferred requirement needs authority");
    ids.add(item.id);
  }
}
export async function assertDeferralAuthority(workspace: string | undefined, task: any, authority?: DeferralAuthority) {
  if (!authority) throw new Error("PLAN_INVALID_UNAUTHORIZED_DEFERRAL: a reason is not authority");
  if (authority.type === "USER_DECISION") {
    const decision = (await loadSprint(workspace))?.pendingDecisions?.find(d=>d.id===authority.decisionId);
    if (!decision || !decisionIsCurrent(decision,task) || decision.status!=="resolved" || !decision.freshUserReplyConfirmed || decision.resolutionCode!=="authorize_deferral") throw new Error("PLAN_INVALID_UNAUTHORIZED_DEFERRAL: current explicit user deferral decision required");
  } else if (authority.type === "TASK_SPLIT") {
    const successor=await loadTask(workspace,authority.successorTaskId);
    if (!successor || successor.id===task.id || successor.status==="cancelled") throw new Error("PLAN_INVALID_UNAUTHORIZED_DEFERRAL: durable successor task required");
  } else if (authority.type === "EXTERNAL_BLOCKER") {
    const artifact=await loadArtifact(workspace,authority.evidenceId);
    if(artifact.kind!=="BLOCKER_PACK" || artifact.metadata.taskId!==task.id || artifact.metadata.requirementVersion!==(task.requirementVersion||1) || artifact.payload.confidence!=="confirmed") throw new Error("PLAN_INVALID_UNAUTHORIZED_DEFERRAL: current confirmed external blocker required");
    assertBlocker(artifact.payload);
  } else throw new Error("PLAN_INVALID_UNAUTHORIZED_DEFERRAL: unknown authority");
}
export async function assertCoverageDeferrals(workspace: string | undefined, task: any, rows: any[]) {
  for(const row of rows) if(row.disposition==="deferred" || row.status==="deferred") await assertDeferralAuthority(workspace,task,row.deferralAuthority);
}
