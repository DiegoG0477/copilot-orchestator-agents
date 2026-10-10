import type { ModelProfilesFile } from './models.js';
import { DIFFICULTY_DIMENSIONS } from './cheap-assessment.js';

export const CHEAP_POLICY_VERSION = '2026-10-10.6';
export type CheapVariant = 'configured' | 'bounded' | 'coupled';
const variants = ['bounded', 'coupled'] as const;
const validVariants: string[] = ['configured', ...variants];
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
  const measuredModels = {bounded: 'mai-code-1.1-flash', coupled: 'gemini-3.8-flash'};
  const identityMatches = Boolean(config && variants.every(k => variantModel(config, k) === measuredModels[k]));
  const rows: Array<{family: string; preferred: CheapVariant; evidence: string; scope: string}> = [
    {family:'small-verifiable-change',preferred:'bounded',evidence:'benchmark-boundaries: observed 2/2 quality in both variants; lower bounded worker cost.',scope:'Comparable scoped change and independent oracle; not proof of statistical equivalence.'},
    {family:'exact-json-transformation',preferred:'bounded',evidence:'cheap-selection: observed 2/2 quality in both variants; lower bounded worker cost.',scope:'Same prescribed transformation and oracle. Consider mechanical when no autonomous design is needed.'},
    {family:'shared-policy-evolution',preferred:'bounded',evidence:'0GHZYj: observed 2/2 code quality in both variants; lower bounded worker cost.',scope:'Shared validation and 10000-row invariant. Initial MCP closure failures and recoveries remain separate.'},
    {family:'sqlite-state-original',preferred:'coupled',evidence:'CyTXhj: bounded 1/2 after independent binding-overflow audit; coupled 2/2.',scope:'Initial implementation of these rollback/transaction invariants, not all SQLite work.'},
    {family:'uniform-reference-composition',preferred:'coupled',evidence:'benchmark-uniform: bounded 0/2 complete layouts within deadline; coupled 2/2 layouts.',scope:'Reference composition only: both initial coupled results later exposed SSR defects. Require independent hydration and persistence checks where applicable.'},
    {family:'sqlite-driver-recovery',preferred:'configured',evidence:'CDhXT3: both variants repaired code; initial closure differences mix worker omissions and Validator/MCP friction.',scope:'No independently established general code-quality advantage; keep candidate and attribute the actual failure.'},
    {family:'persisted-preference-hydration',preferred:'configured',evidence:'09Plik/EoEuOU: bounded preserved observed writes in 2/2; first coupled repairs did not. Guided coupled repairs later passed.',scope:'Counterexample to mutable-state implies coupled. Protocol revisions and guided repairs prevent a calibrated prospective rule.'},
  ];
  return rows.map(row => {
    const preferredModel = row.preferred === 'configured' ? config?.profiles.cheap?.model : measuredModels[row.preferred];
    const available = Boolean(config && preferredModel && verified(config, preferredModel) &&
      (!config.profiles.cheap?.pinned || config.profiles.cheap.model === preferredModel));
    return {family:row.family, measuredModels:{...measuredModels}, evidencePreference:row.preferred,
      recommendation: identityMatches && available ? row.preferred : 'configured',
      mappingMatchesEvidence:identityMatches, available, evidence:row.evidence, scope:row.scope,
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
    recommendations: {
      bounded: 'Prefer when the assigned model has equivalent independently checked quality on a measured comparable task with lower cost: exact scope, stable contract and bounded dependencies. Bounded size alone is insufficient.',
      coupled: 'Prefer for coupled constraints when the assigned model has a measured advantage over the other variant on a comparable sample. Evidence includes reference integration and transactional invariants; no universal language/framework rule or correctness guarantee.',
      mechanical: 'Use the existing mechanical role for exact transformations only; no extra savings over MAI cheap demonstrated.',
    },
    decisionDimensions: ['scope boundedness and independent acceptance oracle', 'ambiguity and conflicting authority', 'context dependencies', 'cross-component or cross-repository coordination', 'tool protocol and path precision', 'reference interpretation and coupled constraints', 'autonomy and recovery after a failed attempt'],
    familyRecommendations: cheapFamilyRecommendations(config),
    prospectiveAssessment: {
      dimensions: [...DIFFICULTY_DIMENSIONS], values:'integer 0..3 or null for unknown; every dimension explicit',
      weights:'Equal descriptive weights by default; alternatives must be frozen before execution, never presented as calibrated.',
      interval:'Unknown contributes 0 to the lower bound and 3 to the upper bound; no point score when any dimension is unknown.',
      use:'Difficulty informs inspection and verification. Relative model advantage comes from comparable paired evidence, not difficulty alone.',
      thresholds:null, automaticSelection:false, automaticEscalation:false,
      unmeasured:'Retain configured; difficulty is not a fallback model selector. Unknowns may justify bounded read-only exploration, not mandatory extra workers.',
      protocol:'scripts/cheap-pair-protocol.mjs: freeze initial/revised assessments, actual input hashes, exact models/client and arm order before execution; compare both independently checked arms. Shadow logging alone cannot establish counterfactual outcomes.',
      sampling:'Start with at least five distinct tasks per family as a sampling target, not a power or calibration guarantee. Keep guided recoveries separate; group by family, protocol and actual models.',
    },
    assessmentContract: 'Consult familyRecommendations first and check its exact measured-model mapping and scope. Choose by task demands, never language/framework alone. In cheapVariantReason state demands, evidence case, and confidence: observed equal checked outcomes | limited observed advantage | analogy | unmeasured. Equal outcomes in a small sample do not prove statistical equivalence. Rotating mappings does not transfer evidence. Analogy needs task-specific checks; unmeasured work retains configured. Difficulty/uncertainty scores are not probabilities or model selectors. Git authority and deterministic preservation are operational controls, not reasons to choose a model. Tool/provider/harness/oracle failures are not model incapacity. A selected variant is a supervisor choice, not server-attested classification.',
    examples: {
      prescribedTransformation: 'mechanical for an exact authorized edit with a clear oracle; no autonomous redesign.',
      boundedImplementation: 'bounded when a measured comparable family has equal checked quality at lower cost; test unfamiliar toolchains before promoting that analogy.',
      coupledConstraints: 'Select the variant with a measured advantage for the actual coupled invariants and protocol demands, not the framework. The current coupled mapping closed both uniform image cases and both SQLite driver-recovery cases; bounded had an independently exposed open-transaction defect and a missing Git/hypothesis record. Validator reporting failures remain MCP friction, not evidence of model incapacity. These small samples do not establish a universal boundary.',
      ambiguousOrMultirepo: 'unmeasured model boundary: retain configured, gather missing authority and divide verifiable units; language or repository count alone cannot establish a Gemini advantage.',
      recovery: 'repair an evidenced local defect on the existing lane; infrastructure errors do not justify automatic model migration or fresh tasks.',
    },
    limitations: 'Provisional, few samples per family/client/model; repeated recoveries are not independent whole-task repetitions. Both variants repaired shared-policy evolution with lower bounded cost. Four original SQLite results passed five checks, but an additional driver-binding audit exposed one bounded defect; the checker was incomplete. Initial coupled visual results missed hydration, and both corrected coupled candidates still transiently overwrote saved preferences under StrictMode; final UI alone hid this. Two bounded repairs preserved every observed preference write. Two subsequent guided coupled recoveries also preserved all observed writes and closed publication; these are repairs given a known defect and stronger oracle, not independent repetitions of the initial task. These cohorts used different protocol revisions: compare the independently checked code property, not causal runtime speed. Exclude provider, protocol and harness failures from model quality attribution. Unclassified work retains configured cheap.',
    measuredFamilies: [
      {family:'shared-policy-evolution',sample:'0GHZYj',independentQuality:{bounded:'2/2',coupled:'2/2'},workerWorkflowMeanCredits:{bounded:1.8130975,coupled:7.26264775},closure:'Both bounded and coupled Codex reports initially hit the same MCP parser; three preserved closures recovered separately, without source changes. Recovery costs excluded from these original means.'},
      {family:'sqlite-state-original',sample:'CyTXhj',independentQuality:{bounded:'1/2 after additional binding-failure audit',coupled:'2/2'},workerWorkflowMeanCredits:{bounded:2.21789775,coupled:5.487836}},
      {family:'sqlite-driver-recovery',sample:'CDhXT3',independentQuality:'Both models repaired code in isolated candidates; integration/protocol separately assessed',durableClosure:{bounded:'0/2 initially: one missing Git/hypothesis and one Validator prose rejection',coupled:'2/2'},workerWorkflowMeanCredits:{bounded:1.327377,coupled:5.70678525}},
      {family:'persisted-preference-hydration',sample:'09Plik plus EoEuOU',independentQuality:{bounded:'2/2 preserve observed writes under StrictMode',coupled:'2/2 initial repairs still temporarily write defaults; guided recovery2/2 preserves observed writes and closes publication, measured separately'},comparisonLimit:'Focused state-restoration correctness only; different protocol revisions, no universal React or visual-model recommendation'},
    ],
    evidence: ['ref/benchmark-boundaries-2026-10-10.json', 'ref/benchmark-uniform-2026-10-10.json', 'ref/benchmark-cheap-selection-2026-10-10.json', 'ref/benchmark-python-state-2026-10-10.json','ref/benchmark-pending-closure-2026-10-10.json'],
    usage: { profile: 'cheap', parameters: { cheapVariant: 'bounded|coupled|configured', cheapVariantReason: '<specific task facts supporting this choice>' } },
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
