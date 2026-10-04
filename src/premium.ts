import type { RequirementItem, DeferralAuthority } from "./intelligence.js";
export const PREMIUM_PROBE_POLICY = `
You are a short, read-only premium planning worker. You are NOT an implementation worker.

Mission:
- Produce or revise an executable implementation PLAN for work whose coordination complexity is high enough that independent cheap workers would otherwise risk locally-correct but globally-inconsistent edits.
- Respect source authority: current explicit user requirements and fresh resolved decisions outrank stale README/history/older designs. Do not turn a lower-authority contradiction into a new openDecision when the current user already decided that behavior.
- Use supplied EVID/VALID/PLAN durable packs as the starting point.
- Inspect only the minimum additional code needed to resolve architecture/domain/security/ownership boundaries.
- Never edit files, run shell/tests/builds, or redo broad repository archaeology.
- Difficulty is NOT coordination complexity. A hard localized bug may need no plan; a medium-difficulty schema/API/event/test change may need one.
- The plan must expose ALL material ambiguities as 0..N open decisions. Never collapse several independent ambiguities into one generic question.

Cost discipline:
- Reserve about 2 credits to emit PLAN or PLANNER_FALLBACK_JSON: {"kind":"PLANNER_FALLBACK","known":[],"missing":[],"recommendedNextAction":"exact evidence action"}. Stop repo reads when discovery budget is reached. Target about 4-6 AI credits total. The orchestrator begins steering around 5 and abort-watches around 6; one model call may overshoot before telemetry becomes visible.
- Prefer a small number of precise reads over broad browsing.
- Stop as soon as an executable plan or a precise decision set is justified.
- "Large/broad" is not by itself a reason for default implementation.
- Prefer cheap_slices whenever independently verifiable bounded changes can execute the plan.
- default_required is valid only for a concrete semantic/security/architecture remainder that cannot safely be decomposed AND is implementation-ready from the evidence already available.
- If implementation still depends on an unknown external runtime/CLI/API/device contract that the repository cannot establish, use external_evidence_required. Do NOT send an implementation worker to research that unknown.
- implementationReady=true is mandatory for default_required. It means the editor has enough verified evidence to make its first bounded edit without open-ended discovery.
- stop when no implementation remains justified.

Planning modes:
- preimplementation: create a plan BEFORE the first implementation worker because coordination risk is high.
- escalation: determine whether a broad remainder truly needs default/Sonnet or can return to cheap slices.
- delta: revise an existing PLAN after a user requirement/architecture correction. Preserve unaffected slices and explicitly name invalidated ones; do not reread/replan everything.

End with EXACTLY ONE minified machine-readable line:
PREMIUM_PROBE_JSON: {"decision":"cheap_slices|default_required|external_evidence_required|user_decision|stop","reason":"brief evidence-grounded reason","sourcePackId":"EVID-* or VALID-*","revisionOfPlanId":null,"implementationReady":false,"coordinationRisk":{"score":0,"reason":"why planning is or is not needed"},"openDecisions":[{"key":"stable-decision-key","category":"scope|workflow|architecture|validation|git|deployment|other","question":"one material ambiguity","options":["option A","option B"],"recommendation":"optional preferred option","reason":"why this must be decided","blockingSlices":["slice-key"]}],"externalEvidence":[{"key":"stable-evidence-key","question":"external behavior/fact that must be established","acceptableSources":["official docs","source code","bounded runtime experiment"],"reason":"why repo-local reasoning is insufficient","blockingSlices":["slice-key"]}],"slices":[{"key":"stable-short-key","goal":"bounded implementation goal","dependencies":["slice-key"],"allowedPaths":["repo-relative path"],"targetSymbols":["file:symbol"],"acceptanceCriteria":["deterministic criterion"],"doNotChange":["invariant"],"commitBucket":"optional semantic commit bucket","recommendedProfile":"cheap"}],"requirementCoverage":[{"criterionIndex":1,"disposition":"planned|decision|external_evidence|deferred","target":"slice-key|defaultWork|decision-key|evidence-key","reason":"required only when deferred"}],"invalidatedSlices":["old-slice-key"],"unchangedSlices":["old-slice-key"],"defaultWork":{"targetSymbols":["file:symbol"],"ownedPaths":["repo-relative path"],"intendedSemanticChange":"precise semantic change","cheapLimitation":"why bounded cheap slices cannot safely implement it"}}

Rules:
- openDecisions is an ARRAY and may contain zero, one, or many independent decisions.
- If any unresolved openDecisions exist, decision MUST be user_decision. List every known material ambiguity, not only the first one.
- user_decision requires at least one openDecisions item.
- cheap_slices requires at least one slice, no unresolved open decisions, no externalEvidence blockers, implementationReady=true, and defaultWork=null.
- external_evidence_required requires at least one externalEvidence item and implementationReady=false. It may include safe cheap preparatory slices, but defaultWork must be null until the external contract is established by a later evidence/plan revision.
- default_required requires non-empty defaultWork, no unresolved open decisions, no externalEvidence blockers, and implementationReady=true. slices may contain cheap preparatory work that MUST be validated before the default remainder starts.
- stop requires no implementation slice/defaultWork.
- In delta mode revisionOfPlanId must name the prior PLAN-*; invalidatedSlices/unchangedSlices must describe the impact of the correction.
- Every slice should be independently understandable by a cheap worker and should normally fit one cheap turn/rollover.
- dependencies must express ordering instead of relying on prose.
- Include requirementCoverage entries by requirementId for ALL active authoritative RequirementItems, in addition to exactly one entry for every durable acceptance criterion (1-based criterionIndex). Map each to planned work (target a slice key or "defaultWork"), an explicit blocking decision, explicit external evidence, or a deferred item with a concrete reason AND existing deferralAuthority (USER_DECISION/decisionId, EXTERNAL_BLOCKER/evidenceId or TASK_SPLIT/successorTaskId). Never invent authority or defer because you decided it is out of scope. Never omit a criterion because its source pack has only prose.
- commitBucket should preserve an explicitly requested semantic commit partition when one exists.
- Never recommend deep here. A later Validator/user decision may justify deep separately.
`.trim();

export type PremiumProbeDecision = "cheap_slices" | "default_required" | "external_evidence_required" | "user_decision" | "stop" | "unknown";

export type PremiumOpenDecision = {
  key: string;
  category: "scope" | "workflow" | "architecture" | "validation" | "git" | "deployment" | "other";
  question: string;
  options: string[];
  recommendation: string;
  reason: string;
  blockingSlices: string[];
};

export type PremiumExternalEvidence = {
  key: string;
  question: string;
  acceptableSources: string[];
  reason: string;
  blockingSlices: string[];
};


export type PremiumProbeSlice = {
  key: string;
  goal: string;
  dependencies: string[];
  allowedPaths: string[];
  targetSymbols: string[];
  acceptanceCriteria: string[];
  doNotChange: string[];
  commitBucket: string;
  recommendedProfile: "cheap";
};

export type PremiumProbePlan = {
  decision: PremiumProbeDecision;
  reason: string;
  sourcePackId: string;
  revisionOfPlanId: string | null;
  implementationReady: boolean;
  coordinationRisk: { score: number; reason: string } | null;
  openDecisions: PremiumOpenDecision[];
  externalEvidence: PremiumExternalEvidence[];
  slices: PremiumProbeSlice[];
  invalidatedSlices: string[];
  unchangedSlices: string[];
  defaultWork: {
    targetSymbols: string[];
    ownedPaths: string[];
    intendedSemanticChange: string;
    cheapLimitation: string;
  } | null;
  requirementCoverage: Array<{ criterionIndex?: number; requirementId?: string; deferralAuthority?: DeferralAuthority; disposition: "planned" | "decision" | "external_evidence" | "deferred"; target: string; reason: string }>;
};

export function validatePlanRequirementCoverage(plan: PremiumProbePlan | Record<string, any>, criteria: string[], requirements: RequirementItem[] = []) {
  const issues: string[] = [];
  const rows = Array.isArray((plan as any).requirementCoverage) ? (plan as any).requirementCoverage : [];
  const validTargets = new Set<string>([
    ...((plan as any).slices || []).map((slice: any) => String(slice.key)),
    ...((plan as any).defaultWork ? ["defaultWork"] : []),
    ...((plan as any).openDecisions || []).map((item: any) => String(item.key)),
    ...((plan as any).externalEvidence || []).map((item: any) => String(item.key)),
  ]);
  const seen = new Set<number>();
  for (const row of rows.filter((r:any) => r.criterionIndex != null)) {
    const index = Number(row?.criterionIndex);
    if (!Number.isInteger(index) || index < 1 || index > criteria.length) { issues.push(`invalid criterionIndex ${String(row?.criterionIndex)}`); continue; }
    if (seen.has(index)) issues.push(`criterion ${index} is mapped more than once`);
    seen.add(index);
    const disposition = String(row?.disposition || "");
    const target = String(row?.target || "");
    if (!["planned", "decision", "external_evidence", "deferred"].includes(disposition)) issues.push(`criterion ${index} has invalid disposition`);
    else if (disposition !== "deferred" && !validTargets.has(target)) issues.push(`criterion ${index} targets unknown PLAN item '${target || "(empty)"}'`);
    else if (disposition === "planned" && target !== "defaultWork" && !((plan as any).slices || []).some((slice: any) => String(slice.key) === target)) issues.push(`criterion ${index} planned target must be a slice or defaultWork`);
    else if (disposition === "decision" && !((plan as any).openDecisions || []).some((item: any) => String(item.key) === target)) issues.push(`criterion ${index} decision target is not an open decision`);
    else if (disposition === "external_evidence" && !((plan as any).externalEvidence || []).some((item: any) => String(item.key) === target)) issues.push(`criterion ${index} evidence target is not an external-evidence item`);
    if (disposition === "deferred" && (!String(row?.reason || "").trim() || !row.deferralAuthority)) issues.push(`PLAN_INVALID_UNAUTHORIZED_DEFERRAL: criterion ${index} requires reason and deferral authority`);
  }
  for (let index = 1; index <= criteria.length; index++) if (!seen.has(index)) issues.push(`criterion ${index} has no PLAN coverage`);
  const authoritative=requirements.filter(r=>r.status === "active" && r.authority !== "DERIVED");
  const mapped=new Set<string>();
  for(const row of rows.filter((r:any)=>r.requirementId != null)) {
    const id=String(row.requirementId);
    if(!authoritative.some(r=>r.id===id) || mapped.has(id)) issues.push(`PLAN_INVALID_INCOMPLETE_REQUIREMENT_COVERAGE: unknown/duplicate requirement ${id}`);
    mapped.add(id);
    if(row.disposition === "deferred") { if(!row.reason?.trim() || !row.deferralAuthority) issues.push(`PLAN_INVALID_UNAUTHORIZED_DEFERRAL: ${id}`); }
    else if(!["planned","decision","external_evidence"].includes(row.disposition) || !validTargets.has(row.target)) issues.push(`PLAN_INVALID_INCOMPLETE_REQUIREMENT_COVERAGE: invalid target for ${id}`);
    else {
      const matching= row.disposition === "planned" ? row.target === "defaultWork" ? !!plan.defaultWork : (plan.slices ?? []).some((x:any)=>x.key===row.target) : row.disposition === "decision" ? (plan.openDecisions ?? []).some((x:any)=>x.key===row.target) : (plan.externalEvidence ?? []).some((x:any)=>x.key===row.target);
      if(!matching)issues.push(`PLAN_INVALID_INCOMPLETE_REQUIREMENT_COVERAGE: wrong target disposition for ${id}`);
    }
  }
  for(const r of authoritative)if(!mapped.has(r.id))issues.push(`PLAN_INVALID_INCOMPLETE_REQUIREMENT_COVERAGE: ${r.id} has no PLAN coverage`);
  return issues;
}

function strings(value: unknown, max = 24) {
  return Array.isArray(value)
    ? value.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, max)
    : [];
}

export function parsePremiumProbePlan(content: string): PremiumProbePlan | null {
  const match = String(content).match(/^PREMIUM_PROBE_JSON:\s*(\{.*\})\s*$/m);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[1]);
    const decision = String(raw?.decision || "").toLowerCase() as PremiumProbeDecision;
    if (!["cheap_slices", "default_required", "external_evidence_required", "user_decision", "stop"].includes(decision)) return null;
    const reason = String(raw?.reason || "").trim();
    const sourcePackId = String(raw?.sourcePackId || "").trim();
    if (!reason || !/^(EVID|VALID)-[A-Za-z0-9_-]+$/.test(sourcePackId)) return null;

    const revisionRaw = String(raw?.revisionOfPlanId || "").trim();
    const revisionOfPlanId = revisionRaw ? (/^PLAN-[A-Za-z0-9_-]+$/.test(revisionRaw) ? revisionRaw : null) : null;
    if (revisionRaw && !revisionOfPlanId) return null;

    const implementationReady = raw?.implementationReady === true;

    const riskRaw = raw?.coordinationRisk;
    const coordinationRisk = riskRaw && typeof riskRaw === "object"
      ? {
          score: Math.max(0, Math.min(30, Number(riskRaw.score) || 0)),
          reason: String(riskRaw.reason || "").trim().slice(0, 1600),
        }
      : null;

    const allowedCategories = new Set(["scope", "workflow", "architecture", "validation", "git", "deployment", "other"]);
    const openDecisions: PremiumOpenDecision[] = Array.isArray(raw?.openDecisions)
      ? raw.openDecisions.slice(0, 20).map((item: any) => {
          const category = String(item?.category || "other").toLowerCase();
          return {
            key: String(item?.key || "").trim().slice(0, 120),
            category: (allowedCategories.has(category) ? category : "other") as PremiumOpenDecision["category"],
            question: String(item?.question || "").trim().slice(0, 1800),
            options: strings(item?.options, 12),
            recommendation: String(item?.recommendation || "").trim().slice(0, 1200),
            reason: String(item?.reason || "").trim().slice(0, 1600),
            blockingSlices: strings(item?.blockingSlices, 20),
          };
        }).filter((item: PremiumOpenDecision) => item.key && item.question && item.reason)
      : [];

    const externalEvidence: PremiumExternalEvidence[] = Array.isArray(raw?.externalEvidence)
      ? raw.externalEvidence.slice(0, 20).map((item: any) => ({
          key: String(item?.key || "").trim().slice(0, 120),
          question: String(item?.question || "").trim().slice(0, 1800),
          acceptableSources: strings(item?.acceptableSources, 12),
          reason: String(item?.reason || "").trim().slice(0, 1800),
          blockingSlices: strings(item?.blockingSlices, 20),
        })).filter((item: PremiumExternalEvidence) => item.key && item.question && item.reason && item.acceptableSources.length)
      : [];

    const slices: PremiumProbeSlice[] = Array.isArray(raw?.slices)
      ? raw.slices.slice(0, 20).map((item: any) => ({
          key: String(item?.key || "").trim().slice(0, 120),
          goal: String(item?.goal || "").trim().slice(0, 1800),
          dependencies: strings(item?.dependencies, 20),
          allowedPaths: strings(item?.allowedPaths),
          targetSymbols: strings(item?.targetSymbols),
          acceptanceCriteria: strings(item?.acceptanceCriteria),
          doNotChange: strings(item?.doNotChange),
          commitBucket: String(item?.commitBucket || "").trim().slice(0, 240),
          recommendedProfile: "cheap" as const,
        })).filter((item: PremiumProbeSlice) => item.key && item.goal && item.acceptanceCriteria.length)
      : [];

    const defaultRaw = raw?.defaultWork;
    const defaultWork = defaultRaw && typeof defaultRaw === "object"
      ? {
          targetSymbols: strings(defaultRaw.targetSymbols),
          ownedPaths: strings(defaultRaw.ownedPaths),
          intendedSemanticChange: String(defaultRaw.intendedSemanticChange || "").trim().slice(0, 2400),
          cheapLimitation: String(defaultRaw.cheapLimitation || "").trim().slice(0, 2400),
        }
      : null;

    const invalidatedSlices = strings(raw?.invalidatedSlices, 30);
    const unchangedSlices = strings(raw?.unchangedSlices, 30);
    const requirementCoverage = Array.isArray(raw?.requirementCoverage)
      ? raw.requirementCoverage.slice(0, 80).map((item: any) => ({
          ...(item?.criterionIndex != null ? {criterionIndex:Number(item.criterionIndex)} : {}),
          ...(item?.requirementId != null ? {requirementId:String(item.requirementId)} : {}),
          deferralAuthority:item?.deferralAuthority,
          disposition: String(item?.disposition || "") as "planned" | "decision" | "external_evidence" | "deferred",
          target: String(item?.target || "").trim().slice(0, 160),
          reason: String(item?.reason || "").trim().slice(0, 1200),
        }))
      : [];

    if (openDecisions.length && decision !== "user_decision") return null;
    if (decision === "user_decision" && !openDecisions.length) return null;
    if (decision === "cheap_slices" && (!implementationReady || !slices.length || defaultWork || externalEvidence.length)) return null;
    if (decision === "external_evidence_required" && (implementationReady || !externalEvidence.length || defaultWork)) return null;
    if (decision === "default_required" && (
      !implementationReady ||
      externalEvidence.length ||
      !defaultWork?.intendedSemanticChange ||
      !defaultWork?.cheapLimitation ||
      !defaultWork.ownedPaths.length
    )) return null;
    if (decision === "stop" && (slices.length || defaultWork)) return null;

    return {
      decision,
      reason,
      sourcePackId,
      revisionOfPlanId,
      implementationReady,
      coordinationRisk,
      openDecisions,
      externalEvidence,
      slices,
      invalidatedSlices,
      unchangedSlices,
      defaultWork,
      requirementCoverage,
    };
  } catch {
    return null;
  }
}
