import type { ModelProfilesFile } from './models.js';

export const CHEAP_POLICY_VERSION = '2026-10-10.2';
export type CheapVariant = 'configured' | 'mai' | 'gemini';
const identities = { mai: 'mai-code-1.1-flash', gemini: 'gemini-3.8-flash' } as const;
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
  if(model===identities.mai && (config.modelPreset??'current')==='current')return false;
  return !(Array.isArray(config.excludedModels)&&config.excludedModels.includes(model)) &&
    Array.isArray(config.discovery?.catalog) && config.discovery.catalog.some(entry => entry?.id === model);
}

export function cheapRoutingPolicy(config: ModelProfilesFile | null) {
  const configured = config?.profiles.cheap;
  return {
    version: CHEAP_POLICY_VERSION, mode: 'explicit-selection', defaultModel: configured?.model ?? null,
    pinned: configured?.pinned === true,
    variants: Object.fromEntries(Object.entries(identities).map(([name, model]) => [name, {
      model, available: Boolean(config && verified(config, model) && (!configured?.pinned || configured.model === model)),
    }])),
    recommendations: {
      mai: 'Prefer when a measured comparable task has equivalent independently checked quality with lower cost: exact scope, stable contract and bounded dependencies. Bounded size alone is insufficient.',
      gemini: 'Prefer for coupled constraints where a comparable sample exposed a concrete MAI quality/recovery limitation. Evidence includes reference integration and transactional invariants; no universal language/framework rule or correctness guarantee.',
      mechanical: 'Use the existing mechanical role for exact transformations only; no extra savings over MAI cheap demonstrated.',
    },
    decisionDimensions: ['scope boundedness and independent acceptance oracle', 'ambiguity and conflicting authority', 'context dependencies', 'cross-component or cross-repository coordination', 'tool protocol and path precision', 'reference interpretation and coupled constraints', 'autonomy and recovery after a failed attempt'],
    assessmentContract: 'Choose by task demands, never language/framework alone. In cheapVariantReason state the concrete demands, evidence case, and confidence: measured equivalence | limited observed advantage | analogy | unmeasured. Only the first two are measured routing rules; analogy needs task-specific checks. When evidence does not distinguish the models, preserve configured. Tool/provider/harness failures are not model incapacity. A selected variant is a recorded supervisor choice, not server-attested classification.',
    examples: {
      prescribedTransformation: 'mechanical for an exact authorized edit with a clear oracle; no autonomous redesign.',
      boundedImplementation: 'mai when a measured comparable family has equal checked quality at lower cost; test unfamiliar toolchains before promoting that analogy.',
      coupledConstraints: 'gemini has limited observed advantage for simultaneous reference/layout constraints and a two-module transactional-invariant sample; state the actual invariants and retain independent checks. One MAI transactional result missed nonblank identifiers; another passed quality but hit a Validator guard, which is not model incapacity.',
      ambiguousOrMultirepo: 'unmeasured model boundary: retain configured, gather missing authority and divide verifiable units; language or repository count alone cannot establish a Gemini advantage.',
      recovery: 'repair an evidenced local defect on the existing lane; infrastructure errors do not justify automatic model migration or fresh tasks.',
    },
    limitations: 'Provisional: one sample per family/client/model. Gemini also failed the additional persisted-preference SSR hydration audit. The first transactional oracle missed whitespace identifiers; an independent contract audit exposed this. Validate product behavior; exclude MCP/harness failures from model blame. Unclassified work retains configured cheap.',
    evidence: ['ref/benchmark-boundaries-2026-10-10.json', 'ref/benchmark-uniform-2026-10-10.json', 'ref/benchmark-cheap-selection-2026-10-10.json', 'ref/benchmark-python-state-2026-10-10.json'],
    usage: { profile: 'cheap', parameters: { cheapVariant: 'mai|gemini|configured', cheapVariantReason: '<specific task facts supporting this choice>' } },
    continuity: 'Only selects the first lane. Existing lanes keep their model/candidate; no automatic replacement, budget increase or expensive-tier authorization.',
  };
}

export function selectCheapVariant(config: ModelProfilesFile, input: { cheapVariant?: CheapVariant; cheapVariantReason?: string; explicitModel?: string }): { model: string; cheapRouting: CheapRoutingDecision } {
  const configured = config.profiles.cheap;
  const requestedVariant = input.cheapVariant ?? 'configured';
  if (!['configured', 'mai', 'gemini'].includes(requestedVariant)) throw Error('CHEAP_VARIANT_INVALID: use configured, mai or gemini');
  if (!configured?.model) throw Error('CHEAP_VARIANT_UNAVAILABLE: cheap profile is not configured');
  if (input.explicitModel) return { model: configured.model, cheapRouting: { policyVersion: CHEAP_POLICY_VERSION, requestedVariant, resolvedModel: input.explicitModel, basis: 'explicit_model_override', reason: 'Explicit model takes precedence; existing explicit-model authorization rules still apply.' } };
  if (requestedVariant === 'configured') return { model: configured.model, cheapRouting: { policyVersion: CHEAP_POLICY_VERSION, requestedVariant, resolvedModel: configured.model, basis: 'configured', reason: 'Retain the configured cheap model; no inferred classification or silent fallback.' } };
  if (!input.cheapVariantReason?.trim()) throw Error('CHEAP_VARIANT_REASON_REQUIRED: provide cheapVariantReason with concrete task facts, not a general model preference');
  const model = identities[requestedVariant];
  if (configured.pinned && configured.model !== model) throw Error('CHEAP_VARIANT_PINNED: configured cheap model is pinned; variant cannot override it');
  if (!verified(config, model)) throw Error('CHEAP_VARIANT_UNAVAILABLE: exact model lacks eligible discovery/canary evidence in this configuration; rerun configure-models, never fabricate availability');
  return { model, cheapRouting: { policyVersion: CHEAP_POLICY_VERSION, requestedVariant, resolvedModel: model, basis: 'explicit_variant', reason: input.cheapVariantReason.trim().slice(0,1000) } };
}

export function cheapVariantLaneConflict(config: ModelProfilesFile, worker: { model: string; cheapRouting?: CheapRoutingDecision }, input: { cheapVariant?: CheapVariant; cheapVariantReason?: string; model?: string }) {
  if(input.cheapVariant !== undefined && !['configured','mai','gemini'].includes(input.cheapVariant))throw Error('CHEAP_VARIANT_INVALID: use configured, mai or gemini');
  // A continuation consumes the persisted model, not today's catalog/mapping.
  const requestedModel=input.model ?? (input.cheapVariant && input.cheapVariant!=='configured' ? identities[input.cheapVariant] : worker.model);
  return requestedModel === worker.model ? null : {
    blocked: true, reason: 'cheap_variant_lane_pinned', currentModel: worker.model, requestedModel,
    guidance: 'Continue the preserved lane with no cheapVariant parameter. Model replacement is not authorized by variant selection; do not restart, discard the candidate, or manufacture a new task.',
  };
}
