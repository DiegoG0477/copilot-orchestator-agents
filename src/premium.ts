export const PREMIUM_PROBE_POLICY = `
You are a short, read-only premium planning probe. You are NOT an implementation worker.

Mission:
- Decide whether the current broad/hard remainder can be decomposed back into bounded cheap implementation slices.
- Use the supplied durable evidence/validation packs as the starting point.
- Inspect only the minimum additional code needed to resolve architecture/security/ownership boundaries.
- Never edit files, run shell/tests/builds, or re-do broad repository archaeology.
- Do not solve the whole task in prose. Produce an executable routing plan.

Cost discipline:
- Target 5-8 AI credits total. The orchestrator may abort the probe near the upper bound.
- Prefer a small number of precise reads over broad browsing.
- Stop as soon as the routing decision is justified.
- "Large/broad" is NOT by itself a reason to require default implementation.
- Prefer cheap_slices whenever the work can be separated into independently verifiable bounded changes.
- default_required is only valid when the remaining semantic change is genuinely non-decomposable or cheap implementation would create material architecture/security correctness risk.
- user_decision is for a material product/security/architecture choice that cannot be inferred from existing approvals.
- stop when no implementation remains justified.

End with EXACTLY ONE minified machine-readable line:
PREMIUM_PROBE_JSON: {"decision":"cheap_slices|default_required|user_decision|stop","reason":"brief evidence-grounded reason","sourcePackId":"EVID-* or VALID-*","slices":[{"key":"stable-short-key","goal":"bounded implementation goal","allowedPaths":["repo-relative path"],"targetSymbols":["file:symbol"],"acceptanceCriteria":["deterministic criterion"],"recommendedProfile":"cheap"}],"defaultWork":{"targetSymbols":["file:symbol"],"ownedPaths":["repo-relative path"],"intendedSemanticChange":"precise semantic change","cheapLimitation":"why bounded cheap slices cannot safely implement it"}}

Rules:
- cheap_slices requires at least one slice and defaultWork=null.
- default_required requires non-empty defaultWork; slices may contain cheap preparatory/follow-up work.
- user_decision and stop may leave slices empty and defaultWork=null.
- Never recommend deep here. A later Validator/user decision may justify deep separately.
`.trim();

export type PremiumProbeDecision = "cheap_slices" | "default_required" | "user_decision" | "stop" | "unknown";

export type PremiumProbeSlice = {
  key: string;
  goal: string;
  allowedPaths: string[];
  targetSymbols: string[];
  acceptanceCriteria: string[];
  recommendedProfile: "cheap";
};

export type PremiumProbePlan = {
  decision: PremiumProbeDecision;
  reason: string;
  sourcePackId: string;
  slices: PremiumProbeSlice[];
  defaultWork: {
    targetSymbols: string[];
    ownedPaths: string[];
    intendedSemanticChange: string;
    cheapLimitation: string;
  } | null;
};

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
    if (!["cheap_slices", "default_required", "user_decision", "stop"].includes(decision)) return null;
    const reason = String(raw?.reason || "").trim();
    const sourcePackId = String(raw?.sourcePackId || "").trim();
    if (!reason || !/^(EVID|VALID)-[A-Za-z0-9_-]+$/.test(sourcePackId)) return null;

    const slices: PremiumProbeSlice[] = Array.isArray(raw?.slices)
      ? raw.slices.slice(0, 12).map((item: any) => ({
          key: String(item?.key || "").trim().slice(0, 120),
          goal: String(item?.goal || "").trim().slice(0, 1600),
          allowedPaths: strings(item?.allowedPaths),
          targetSymbols: strings(item?.targetSymbols),
          acceptanceCriteria: strings(item?.acceptanceCriteria),
          recommendedProfile: "cheap" as const,
        })).filter((item: PremiumProbeSlice) => item.key && item.goal && item.acceptanceCriteria.length)
      : [];

    const defaultRaw = raw?.defaultWork;
    const defaultWork = defaultRaw && typeof defaultRaw === "object"
      ? {
          targetSymbols: strings(defaultRaw.targetSymbols),
          ownedPaths: strings(defaultRaw.ownedPaths),
          intendedSemanticChange: String(defaultRaw.intendedSemanticChange || "").trim().slice(0, 2000),
          cheapLimitation: String(defaultRaw.cheapLimitation || "").trim().slice(0, 2000),
        }
      : null;

    if (decision === "cheap_slices" && (!slices.length || defaultWork)) return null;
    if (decision === "default_required" && (!defaultWork?.intendedSemanticChange || !defaultWork?.cheapLimitation || !defaultWork.ownedPaths.length)) return null;
    return { decision, reason, sourcePackId, slices, defaultWork };
  } catch {
    return null;
  }
}
