export function plannerEnvelope(input: { target: number; ceiling: number; externalEvidenceCount: number; openDecisionsKnown: boolean; deltaScopeSmall: boolean; compact: boolean }) {
  const reserve = 1.5;
  const relaxed = input.externalEvidenceCount === 0 && input.openDecisionsKnown && input.deltaScopeSmall && input.compact;
  const ceiling = input.ceiling + (relaxed ? 1 : 0);
  return { ceiling, reserve, discoveryCeiling: Math.max(0.5, Math.min(input.target, ceiling - reserve)), maxDiscoveryCalls: relaxed ? 4 : 3, maxDiscoveryTools: relaxed ? 8 : 6, relaxed };
}
export function plannerFallback(sourcePackId: string, requirementVersion: number, error: string, evidence: any, priorPlan: any) {
  return { kind: "PLANNER_FALLBACK", sourcePackId, requirementVersion, implementationReady: false,
    decision: "bounded_failure", reason: error, decisions: evidence?.decisionFallback?.decisions ?? priorPlan?.plan?.openDecisions ?? [],
    externalEvidence: evidence?.decisionFallback?.externalEvidence ?? priorPlan?.plan?.externalEvidence ?? [],
    preservedPlanId: priorPlan?.id ?? null, permittedTransitions: ["inspect_existing_evidence", "resolve_known_decisions", "gather_exact_missing_evidence"],
    forbiddenTransitions: ["automatic_default_implementation", "repeat_same_planner_envelope"] };
}
