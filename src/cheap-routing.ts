import type { ModelProfilesFile } from './models.js';
import { DIFFICULTY_DIMENSIONS } from './cheap-assessment.js';

export const CHEAP_POLICY_VERSION = '2026-10-10.8';
export type CheapVariant = 'configured' | 'bounded' | 'coupled';
const variants = ['bounded', 'coupled'] as const;
const validVariants: string[] = ['configured', ...variants];
// Tiers are capability contracts. The model behind each tier is configured
// outside this policy (cheapVariants in models.json) and may change at any time.
// observedModels is provenance only: the models that produced the historical samples.
const observedModels = {bounded: 'mai-code-1.1-flash', coupled: 'gemini-3.8-flash'} as const;
function variantModel(config: ModelProfilesFile, variant: typeof variants[number]): string | null {
  const value = config.cheapVariants?.[variant]?.model;
  return typeof value === 'string' && value.trim() ? value : null;
}
export type CheapRoutingDecision = {
  policyVersion: string;
  requestedVariant: CheapVariant;
  resolvedModel: string;
  basis: 'configured' | 'explicit_variant' | 'explicit_model_override';
  reason: string;
};

function verified(config: ModelProfilesFile, model: string): boolean {
  // Preserve Legacy's existing mechanical-only MAI policy. A raw catalog entry
  // does not override preset exclusions or a missing discovery attestation.
  if(/^mai-/i.test(model) && (config.modelPreset??'current')==='current')return false;
  if(/(?:^|[-_/])(kimi|qwen|deepseek|glm|minimax|ernie|hunyuan|doubao)(?:[-_/]|$)/i.test(model))return false;
  return !(Array.isArray(config.excludedModels)&&config.excludedModels.includes(model)) &&
    Array.isArray(config.discovery?.catalog) && config.discovery.catalog.some(entry => entry?.id === model);
}

export function cheapFamilyRecommendations(config: ModelProfilesFile | null) {
  const rows: Array<{family: string; tier: CheapVariant; evidence: string; scope: string}> = [
    {family:'small-verifiable-change',tier:'bounded',evidence:'benchmark-boundaries: observed 2/2 quality in both tiers; lower bounded worker cost.',scope:'Single-pass scoped change with an independent oracle; not proof of statistical equivalence.'},
    {family:'exact-json-transformation',tier:'bounded',evidence:'cheap-selection: observed 2/2 quality in both tiers; lower bounded worker cost.',scope:'Same prescribed transformation and oracle. Use the mechanical role when no autonomous design is needed.'},
    {family:'shared-policy-evolution',tier:'bounded',evidence:'0GHZYj: observed 2/2 code quality in both tiers; lower bounded worker cost.',scope:'Shared validation and 10000-row invariant, single pass. Initial MCP closure failures and recoveries remain separate.'},
    {family:'sqlite-state-original',tier:'coupled',evidence:'CyTXhj: bounded 1/2 after independent binding-overflow audit; coupled 2/2.',scope:'Initial implementation of these rollback/transaction invariants, not all SQLite work.'},
    {family:'uniform-reference-composition',tier:'coupled',evidence:'benchmark-uniform: bounded 0/2 complete layouts within deadline; coupled 2/2 layouts.',scope:'Reference composition only: both initial coupled results later exposed SSR defects. Require independent hydration and persistence checks where applicable.'},
    {family:'sqlite-driver-recovery',tier:'configured',evidence:'CDhXT3: both tiers repaired code; initial closure differences mix worker omissions and Validator/MCP friction.',scope:'No independently established general code-quality advantage; keep candidate and attribute the actual failure.'},
    {family:'persisted-preference-hydration',tier:'configured',evidence:'09Plik/EoEuOU: bounded preserved observed writes in 2/2; first coupled repairs did not. Guided coupled repairs later passed.',scope:'Counterexample to mutable-state implies coupled. Protocol revisions and guided repairs prevent a calibrated prospective rule.'},
    {family:'lease-fencing',tier:'configured',evidence:'Us62F8 (Agy, 1 pair): both tiers passed the oracle and closed; coupled 3.24 vs bounded 1.30 worker credits. Earlier Codex attempt X5HbYB/bounded was blocked by the supervisor account limit, not by the tier.',scope:'Single pair, single client. Insufficient for a tier recommendation.'},
  ];
  const mappingMatchesObserved = Boolean(config && variants.every(k => variantModel(config, k) === observedModels[k]));
  return rows.map(row => {
    const model = row.tier === 'configured' ? config?.profiles.cheap?.model : (config ? variantModel(config, row.tier) : null);
    const available = Boolean(config && model && verified(config, model) &&
      (!config.profiles.cheap?.pinned || config.profiles.cheap.model === model));
    return {family:row.family, tier:row.tier, recommendation:row.tier, available,
      observedUnder:{...observedModels}, currentMappingMatchesObserved:mappingMatchesObserved,
      evidence:row.evidence, scope:row.scope,
      confidence:'limited-retrospective-sample', automaticSelection:false};
  });
}

export function cheapRoutingPolicy(config: ModelProfilesFile | null) {
  const configured = config?.profiles.cheap;
  return {
    version: CHEAP_POLICY_VERSION, mode: 'explicit-selection', defaultModel: configured?.model ?? null,
    pinned: configured?.pinned === true,
    variants: Object.fromEntries(variants.map(name => {
      const model=config ? variantModel(config,name) : null;
      return [name,{model,available:Boolean(config && model && verified(config,model) && (!configured?.pinned || configured.model===model))}];
    })),
    // Decide in order; the first matching rule wins. Infrastructure, quota, MCP and
    // oracle failures never change the tier.
    decisionRule: [
      {when:'Intent, scope or authority is ambiguous or unknown', choose:'configured', note:'Gather authority or divide verifiable units first; do not choose a tier to resolve ambiguity.'},
      {when:'Well-specified, localized or interdependent work whose oracle is independently checkable, including shared state and integration points that the spec states', choose:'bounded', note:'Default tier. Calibration (55 pairs): bounded matched coupled quality and was cheaper and usually faster, including on coupled-looking tasks.'},
      {when:'Session evidence that bounded repeatedly delivers mediocre results, gets stuck, or loses the thread with the tools on this scenario', choose:'coupled', note:'Explicit escalation only. Cite the observed failures (count, tools, quality) in cheapVariantReason; task features alone do not justify coupled.'},
      {when:'Anything else', choose:'configured'},
    ],
    // Capabilities belong to the tier, not to a model. Any model mapped to a tier
    // must be judged against these contracts; the mapping is configured elsewhere.
    tiers: {
      bounded: {
        capabilities: 'Efficient execution of a well-specified, localized change against an executable oracle.',
        limits: 'Quality and time degrade when many passes accumulate on work it does not fit (ambiguity, unfixed oracle, integration points). Judge by passes, time and result against coupled on comparable work, not by pass count alone.',
      },
      coupled: {
        capabilities: 'Keeps multi-component invariants and state-preservation constraints across iterations.',
        limits: 'Higher worker cost. Explicit escalation after observed bounded failures in the session (cite them); not a default for coupled-looking tasks: calibration found no quality gain in 55 pairs.',
      },
      mechanical: 'Existing role for exact transformations with a clear oracle; no autonomous design.',
    },
    decisionDimensions: ['scope boundedness and independent acceptance oracle', 'ambiguity and conflicting authority', 'context dependencies', 'cross-component or cross-repository coordination', 'tool protocol and path precision', 'reference interpretation and coupled constraints', 'expected number of iterations'],
    familyRecommendations: cheapFamilyRecommendations(config),
    prospectiveAssessment: {
      dimensions: [...DIFFICULTY_DIMENSIONS], values:'integer 0..3 or null for unknown; every dimension explicit',
      weights:'Equal descriptive weights by default; alternatives must be frozen before execution, never presented as calibrated.',
      interval:'Unknown contributes 0 to the lower bound and 3 to the upper bound; no point score when any dimension is unknown.',
      use:'Difficulty informs inspection and verification. Tier choice comes from the decisionRule and comparable paired evidence, not difficulty alone.',
      thresholds:null, automaticSelection:false, automaticEscalation:false,
      unmeasured:'Retain configured; difficulty is not a fallback tier selector.',
      protocol:'scripts/cheap-pair-protocol.mjs: freeze initial/revised assessments, actual input hashes, exact models/client and arm order before execution; compare both independently checked arms. Shadow logging alone cannot establish counterfactual outcomes.',
      sampling:'Start with at least five distinct tasks per family as a sampling target, not a power or calibration guarantee. Keep guided recoveries separate; group by family and protocol.',
    },
    assessmentContract: 'Apply decisionRule in order and state the matched rule in cheapVariantReason with concrete task facts. Choose by task demands, never language or framework alone. Name the evidence case: observed equal checked outcomes | limited observed advantage | analogy | unmeasured. Equal outcomes in a small sample do not prove equivalence. Unmeasured work retains configured. Difficulty scores are not probabilities or tier selectors. Git authority and deterministic preservation are operational controls, not reasons to choose a tier. Provider, quota, MCP, harness and oracle failures are not tier incapacity. A selected tier is a supervisor choice, not server-attested classification. The server does not enforce iteration limits; the supervisor must respect them.',
    examples: {
      prescribedTransformation: 'mechanical role for an exact authorized edit with a clear oracle; no autonomous redesign.',
      wellSpecifiedImplementation: 'bounded when the task is well-specified, localized and independently checkable, and expected to converge in few passes.',
      coupledInvariants: 'coupled when the task must preserve transactions, persisted state or cross-component contracts.',
      integrationOrAmbiguous: 'coupled when integration points or an unfixed oracle make extra passes likely; configured after gathering authority when intent is ambiguous.',
    },
    limitations: 'Provisional: few samples per family and client; repeated recoveries are not independent whole-task repetitions. The observedUnder models are provenance; a changed mapping does not change tier recommendations, but evidence should be re-measured after material mapping changes. Exclude provider, protocol and harness failures from tier attribution. Unclassified work retains configured.',
    measuredFamilies: [
      {family:'shared-policy-evolution',sample:'0GHZYj',independentQuality:{bounded:'2/2',coupled:'2/2'},workerWorkflowMeanCredits:{bounded:1.8130975,coupled:7.26264775},closure:'Both tiers initially hit the same MCP parser; three preserved closures recovered separately, without source changes. Recovery costs excluded from these original means.'},
      {family:'sqlite-state-original',sample:'CyTXhj',independentQuality:{bounded:'1/2 after additional binding-failure audit',coupled:'2/2'},workerWorkflowMeanCredits:{bounded:2.21789775,coupled:5.487836}},
      {family:'sqlite-driver-recovery',sample:'CDhXT3',independentQuality:'Both tiers repaired code in isolated candidates; integration/protocol separately assessed',durableClosure:{bounded:'0/2 initially: one missing Git/hypothesis and one Validator prose rejection',coupled:'2/2'},workerWorkflowMeanCredits:{bounded:1.327377,coupled:5.70678525}},
      {family:'persisted-preference-hydration',sample:'09Plik plus EoEuOU',independentQuality:{bounded:'2/2 preserve observed writes under StrictMode',coupled:'2/2 initial repairs still temporarily write defaults; guided recovery2/2 preserves observed writes and closes publication, measured separately'},comparisonLimit:'Focused state-restoration correctness only; different protocol revisions, no universal React or visual-model recommendation'},
      {family:'lease-fencing',sample:'Us62F8 (Agy)',independentQuality:{bounded:'pass, closed',coupled:'pass, closed'},workerCredits:{bounded:1.30034,coupled:3.2355690000000004},comparisonLimit:'One pair, one client; not a recommendation basis'},
    ],
    evidence: ['ref/benchmark-boundaries-2026-10-10.json', 'ref/benchmark-uniform-2026-10-10.json', 'ref/benchmark-cheap-selection-2026-10-10.json', 'ref/benchmark-python-state-2026-10-10.json','ref/benchmark-pending-closure-2026-10-10.json'],
    usage: { profile: 'cheap', parameters: { cheapVariant: 'bounded|coupled|configured', cheapVariantReason: '<matched decisionRule and concrete task facts>' } },
    continuity: 'Only selects the first lane. Existing lanes keep their model/candidate; no automatic replacement, budget increase or expensive-tier authorization.',
  };
}

export function selectCheapVariant(config: ModelProfilesFile, input: { cheapVariant?: CheapVariant; cheapVariantReason?: string; explicitModel?: string }): { model: string; cheapRouting: CheapRoutingDecision } {
  const configured = config.profiles.cheap;
  const requestedVariant = input.cheapVariant ?? 'configured';
  if (!validVariants.includes(requestedVariant)) throw Error('CHEAP_VARIANT_INVALID: use configured, bounded or coupled; provider names are not variants');
  if (!configured?.model) throw Error('CHEAP_VARIANT_UNAVAILABLE: cheap profile is not configured');
  if (input.explicitModel) return { model: configured.model, cheapRouting: { policyVersion: CHEAP_POLICY_VERSION, requestedVariant, resolvedModel: input.explicitModel, basis: 'explicit_model_override', reason: 'Explicit model takes precedence; existing explicit-model authorization rules still apply.' } };
  if (requestedVariant === 'configured') return { model: configured.model, cheapRouting: { policyVersion: CHEAP_POLICY_VERSION, requestedVariant, resolvedModel: configured.model, basis: 'configured', reason: 'Retain the configured cheap model; no inferred classification or silent fallback.' } };
  if (!input.cheapVariantReason?.trim()) throw Error('CHEAP_VARIANT_REASON_REQUIRED: provide cheapVariantReason with concrete task facts, not a general model preference');
  const model = variantModel(config, requestedVariant);
  if (!model) throw Error('CHEAP_VARIANT_UNAVAILABLE: no model mapping for '+requestedVariant+'; run configure-models or configure cheapVariants explicitly');
  if (configured.pinned && configured.model !== model) throw Error('CHEAP_VARIANT_PINNED: configured cheap model is pinned; variant cannot override it');
  if (!verified(config, model)) throw Error('CHEAP_VARIANT_UNAVAILABLE: exact model lacks eligible discovery/canary evidence in this configuration; rerun configure-models, never fabricate availability');
  return { model, cheapRouting: { policyVersion: CHEAP_POLICY_VERSION, requestedVariant, resolvedModel: model, basis: 'explicit_variant', reason: input.cheapVariantReason.trim().slice(0,1000) } };
}

export function cheapVariantLaneConflict(config: ModelProfilesFile, worker: { model: string; cheapRouting?: CheapRoutingDecision }, input: { cheapVariant?: CheapVariant; cheapVariantReason?: string; model?: string }) {
  if(input.cheapVariant !== undefined && !validVariants.includes(input.cheapVariant))throw Error('CHEAP_VARIANT_INVALID: use configured, bounded or coupled; provider names are not variants');
  // A continuation consumes the persisted model, not today's catalog/mapping.
  // A semantic variant is resolved once. Deck rotation never remaps its existing lane.
  const sameVariant=input.cheapVariant===worker.cheapRouting?.requestedVariant;
  const selected=input.cheapVariant && input.cheapVariant!=='configured' ? variantModel(config,input.cheapVariant) : worker.model;
  const requestedModel=input.model ?? (sameVariant ? worker.model : selected);
  if(!requestedModel)throw Error('CHEAP_VARIANT_UNAVAILABLE: no model mapping; continue the preserved lane without cheapVariant');
  return requestedModel === worker.model ? null : {
    blocked: true, reason: 'cheap_variant_lane_pinned', currentModel: worker.model, requestedModel,
    guidance: 'Continue the preserved lane with no cheapVariant parameter. Model replacement is not authorized by variant selection; do not restart, discard the candidate, or manufacture a new task.',
  };
}
