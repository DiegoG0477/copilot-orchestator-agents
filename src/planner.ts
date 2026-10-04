export function plannerEnvelope(input: { target: number; ceiling: number; externalEvidenceCount: number; openDecisionsKnown: boolean; deltaScopeSmall: boolean; compact: boolean }) {
  const reserve = 2;
  const relaxed = input.externalEvidenceCount === 0 && input.openDecisionsKnown && input.deltaScopeSmall && input.compact;
  const ceiling = input.ceiling;
  return { ceiling, plannerAbortWatchCredits: ceiling, reserve, discoveryCeiling: Math.max(0.5, Math.min(input.target, ceiling - reserve)), maxDiscoveryCalls: relaxed ? 4 : 3, maxDiscoveryTools: relaxed ? 8 : 6, relaxed };
}
export function plannerFallback(sourcePackId: string, requirementVersion: number, error: string, evidence: any, priorPlan: any) {
  return { kind: "PLANNER_FALLBACK", sourcePackId, requirementVersion, implementationReady: false,
    known: evidence ? [evidence.id] : [], missing: [error], recommendedNextAction: "inspect_existing_evidence",
    decision: "bounded_failure", reason: error, decisions: evidence?.decisionFallback?.decisions ?? priorPlan?.plan?.openDecisions ?? [],
    externalEvidence: evidence?.decisionFallback?.externalEvidence ?? priorPlan?.plan?.externalEvidence ?? [],
    preservedPlanId: priorPlan?.id ?? null, permittedTransitions: ["inspect_existing_evidence", "resolve_known_decisions", "gather_exact_missing_evidence"],
    forbiddenTransitions: ["automatic_default_implementation", "repeat_same_planner_envelope"] };
}

export function parsePlannerFallback(content: string): {known:string[];missing:string[];recommendedNextAction:string} | null {
  const line=content.match(/^PLANNER_FALLBACK_JSON:\s*(\{.*\})\s*$/m);
  if(!line)return null;
  try {
    const value=JSON.parse(line[1]);
    const bounded=(items:any)=>Array.isArray(items) && items.length<=40 && items.every(x=>typeof x==="string" && x.trim() && x.length<=2000);
    if(value.kind!=="PLANNER_FALLBACK" || !bounded(value.known) || !bounded(value.missing) || typeof value.recommendedNextAction!=="string" || !value.recommendedNextAction.trim() || value.recommendedNextAction.length>2000)return null;
    return {known:value.known,missing:value.missing,recommendedNextAction:value.recommendedNextAction};
  }catch{return null;}
}

export function pendingPlanSliceValidation(task: any, planPack: any, workers: any[]) {
  if (!task || !planPack || task.planRevisionRequired || Number(planPack.requirementVersion || 0) !== Number(task.requirementVersion || 1)) return null;
  const slices = Array.isArray(planPack.plan?.slices) ? planPack.plan.slices : [];
  const completed = Array.isArray(task.completedPlanSlices) ? task.completedPlanSlices : [];
  const latest = [...workers]
    .filter((worker) => worker.role === "implementation" && worker.taskId === task.id && worker.planId === planPack.id &&
      worker.planSliceKey && slices.some((slice: any) => slice.key === worker.planSliceKey))
    .sort((a, b) => Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || ""))[0];
  if (!latest || latest.status === "running" || latest.status === "failed" ||
      completed.some((item: any) => item.planId === planPack.id && item.sliceKey === latest.planSliceKey)) return null;
  return latest;
}
