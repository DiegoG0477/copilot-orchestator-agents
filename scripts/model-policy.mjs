import { MODEL_PRESETS, normalizePreset, EXPERIMENTAL_CANDIDATES } from './model-presets.mjs';
import { canaryVerified } from './model-canary.mjs';
// Catalog or explicitly observed live availability; quota size is never a plan ID.
export const PROFILE_CANDIDATES = Object.freeze({
  auto_reviewer: ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5'],
  critic: ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5'],
  validator: ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5'],
  writer: ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5'],
  scout: ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5'],
  cheap: ['gemini-3.8-flash', 'claude-haiku-4.5', 'gpt-6-luna', 'gpt-5.6-luna'],
  premium_probe: ['claude-sonnet-5.5'],
  app_planner: ['claude-sonnet-5.5'],
  advisor: ['claude-sonnet-5.5'],
  default: ['claude-sonnet-5.5'],
  deep: ['claude-sonnet-5.5'],
  fallback: ['gpt-5.6-terra', 'gpt-5.4', 'claude-sonnet-5.5', 'claude-sonnet-5'],
});
// Opus 5.5 is allowed only by the Standard Pro+ preset, and only on these premium roles. Pro stays Sonnet-only.
const OPUS_PRO_PLUS_ROLES = ['advisor','deep','deep_architecture'];
const excludedFamily = /(?:^|[-_/])(kimi|qwen|deepseek|glm|minimax|ernie|hunyuan|doubao)(?:[-_/]|$)/i;
const mechanicalOnly = /^mai-/i;
const targets = { auto_reviewer: 1, critic: 1.5, advisor: 3, validator: 8, writer: 6, scout: 12, cheap: 12, agentic: 12, coding_strong: 12, premium_probe: 5, default: 14, deep: 18, fallback: 14, mechanical: 3 };
const extensions = { cheap: 40, default: 45, deep: 50, fallback: 45 };
const planNames = new Map([['free','free'],['copilot_free','free'],['pro','pro'],['copilot_pro','pro'],['pro+','pro_plus'],['pro_plus','pro_plus'],['copilot_pro_plus','pro_plus'],['business','business'],['copilot_business','business'],['enterprise','enterprise'],['copilot_enterprise','enterprise']]);
const normalizePlan = value => typeof value === 'string' ? planNames.get(value.trim().toLowerCase().replace(/[ -]+/g, '_')) ?? null : null;
export function detectCopilotPlan({ auth = {}, quota = {}, override } = {}) {
  if (override) {
    const plan = normalizePlan(override);
    if (!plan) throw new Error('Invalid ORCHESTRATOR_COPILOT_PLAN; use free, pro, pro_plus, business or enterprise');
    return { plan, source: 'user_override', detected: false };
  }
  // Feature-detect explicit runtime fields. Never infer a plan from quota/models.
  const observations = [['auth.copilotPlan', auth?.copilotPlan], ['quota.copilotPlan', quota?.copilotPlan], ['auth.subscription.plan', auth?.subscription?.plan], ['quota.subscription.plan', quota?.subscription?.plan]]
    .map(([source, value]) => ({ source, plan: normalizePlan(value) })).filter(x => x.plan);
  if (new Set(observations.map(x => x.plan)).size > 1) return { plan: 'unknown', source: 'conflicting_explicit_metadata', detected: false };
  return observations.length ? { ...observations[0], detected: true } : { plan: 'unknown', source: 'not_exposed_by_runtime', detected: false };
}
function positive(value, fallback, min = Number.MIN_VALUE, max = Infinity) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}
export function buildModelConfiguration({ models, probes = [], previous = {}, env = {}, auth = {}, quota = {}, now = new Date().toISOString() }) {
  if (!Array.isArray(models) || !models.length) throw new Error('Copilot returned an empty model catalog; previous configuration is unchanged');
  if (!previous || typeof previous !== 'object' || Array.isArray(previous)) throw new Error('Invalid previous models configuration');
  const preset = normalizePreset(env.ORCHESTRATOR_MODEL_PRESET || previous.modelPreset || 'current');
  const switching = preset !== (previous.modelPreset || 'current');
  const excluded = new Set([...(Array.isArray(previous.excludedModels) ? previous.excludedModels : []), ...(env.ORCHESTRATOR_EXCLUDED_MODELS || '').split(',')].map(x => String(x).trim()).filter(Boolean));
  const rawCatalog = new Map(models.filter(m => m && typeof m.id === 'string' && m.id.trim()).map(m => [m.id, m]));
  const available = new Map([...rawCatalog].filter(([,m]) => m.available !== false && m.isAvailable !== false && m.policy?.state !== 'disabled'));
  for(const probe of probes)if(canaryVerified(probe)&&!rawCatalog.has(probe.id)&&/^gemini-3\.[78]-flash$/.test(probe.id)&&!excluded.has(probe.id))available.set(probe.id,{id:probe.id,availabilitySource:'verified_live_probe'});
  const premiumAllowed = (id, name) => id === 'claude-sonnet-5.5' || (id === 'claude-opus-5.5' && preset === 'standard_pro_plus' && OPUS_PRO_PLUS_ROLES.includes(name));
  const allowed = (id, name) => (!['advisor','advisor_deep','default','deep','deep_coding','deep_architecture','planner','app_planner','premium_probe'].includes(name) || premiumAllowed(id, name)) && available.has(id) && !excluded.has(id) && !excludedFamily.test(id) && (!mechanicalOnly.test(id) || name === 'mechanical' || (preset !== 'current' && name === 'cheap'));
  const candidateReason = (id, name) => {
    const raw=rawCatalog.get(id);
    if(!raw)return available.has(id)?'verified_live_probe':'not_returned_by_sdk';
    if(raw.available===false||raw.isAvailable===false||raw.policy?.state==='disabled')return 'disabled_by_sdk';
    if(excluded.has(id))return 'excluded';
    if(excludedFamily.test(id))return 'excluded_family';
    if(mechanicalOnly.test(id)&&!(name==='mechanical'||(preset!=='current'&&name==='cheap')))return 'mechanical_only_policy';
    return 'eligible';
  };
  const oldProfiles = previous.profiles ?? {};
  if (!oldProfiles || typeof oldProfiles !== 'object' || Array.isArray(oldProfiles)) throw new Error('Invalid profiles map');
  const previousVariants=previous.cheapVariants??{};
  if(!previousVariants||typeof previousVariants!=='object'||Array.isArray(previousVariants)||Object.keys(previousVariants).some(k=>!['bounded','coupled'].includes(k)))throw new Error('Invalid cheapVariants; use bounded/coupled only; configuration unchanged');
  for(const [name,old]of Object.entries(previousVariants)){
    if(!old||typeof old!=='object'||Array.isArray(old)||!['preset','user',undefined].includes(old.source)||typeof old.model!=='string'||!old.model.trim())throw new Error('Invalid cheapVariants.'+name+'; configuration unchanged');
    const retained=old.source!=='preset'||(MODEL_PRESETS[preset]?.cheapVariants?.[name]?.includes(old.model)&&!allowed('claude-haiku-5.5','cheap'));
    if(retained&&!rawCatalog.has(old.model)&&!available.has(old.model)&&!excluded.has(old.model))throw new Error('MODEL_CATALOG_OMISSION: cheapVariants.'+name+': explicit model unavailable from current catalog (omitted, not denied): '+old.model+'. Configuration unchanged; opt in to install --probe-models or configure-models --probe-missing to verify availability. Historical probes are not current admission.');
  }
  const profiles = {}, selections = {}, warnings = [];
  const optionalProfiles = new Set(['coding_strong']);
  const choices = { ...(preset === 'current' ? PROFILE_CANDIDATES : MODEL_PRESETS[preset].candidates) };
  if (available.has('mai-code-1.1-flash') && !excluded.has('mai-code-1.1-flash')) choices.mechanical = ['mai-code-1.1-flash'];
  for (const [name, candidates] of Object.entries(choices)) {
    const old = oldProfiles[name] ?? {};
    const key = `ORCHESTRATOR_${name.toUpperCase()}_MODEL`;
    const override = env[key]?.trim();
    const pinned = old.pinned === true ? old.model : null;
    if(!switching&&!override&&!(name==='cheap'&&old.pinned!==true&&candidates[0]==='claude-haiku-5.5'&&allowed('claude-haiku-5.5',name))&&candidates.includes(old.model)&&!rawCatalog.has(old.model)&&!available.has(old.model)&&!excluded.has(old.model))throw new Error('MODEL_CATALOG_OMISSION: '+name+': '+old.model+' omitted, not denied. Configuration unchanged; opt in to install --probe-models or configure-models --probe-missing to verify availability.');
    let model, selectedBy;
    if (override || pinned) {
      model = override || pinned;
      if (!allowed(model, name)) throw new Error(`${name}: ${model} is unavailable or excluded by policy (${override ? key : 'pinned configuration'}); configuration unchanged`);
      selectedBy = override ? 'environment_override' : 'pinned';
    } else {
      model = candidates.find(id => allowed(id, name));
      if (!model && !switching && typeof old.model === 'string' && allowed(old.model, name)) { model = old.model; selectedBy = 'compatible_previous'; }
      if (!model && optionalProfiles.has(name)) {
        warnings.push(`${name}: optional profile unavailable; no SDK-visible candidate (${candidates.join(', ')})`);
        continue;
      }
      if (!model) throw new Error(`${name}: no allowed SDK-visible candidate (${candidates.join(', ')}); configuration unchanged`);
      selectedBy ??= 'preferred_available';
    }
    const cap = positive(old.maxAiCredits, 30, 30, 500);
    const target = positive(old.targetAiCredits, positive(old.maxAiCredits, (targets[name] ?? ({cheap_recovery:12,planner_small:4,deep_coding:18,deep_architecture:18})[name] ?? 8), 0.01, 29.999));
    profiles[name] = { ...old, model, maxAiCredits: cap, targetAiCredits: target };
    if (extensions[name]) profiles[name].extensionAiCredits = positive(old.extensionAiCredits, extensions[name], 30, 500);
    selections[name] = { model, selectedBy };
    if (model !== candidates[0]) warnings.push(`${name}: preferred ${candidates[0]} not selected (${candidateReason(candidates[0],name)}); selected ${model}`);
  }
  const managedProfiles=new Set(['auto_reviewer','app_planner','critic','advisor','validator','writer','scout','mechanical','cheap','cheap_recovery','structured_cheap','agentic','coding_strong','planner_small','premium_probe','default','deep','deep_coding','deep_architecture','fallback']);
  for (const [name, old] of Object.entries(oldProfiles)) if (!(name in profiles)) {
    if(old?.pinned!==true && managedProfiles.has(name))continue;
    if (!old || !allowed(old.model, name)) throw new Error(`Custom profile ${name} is unavailable or excluded; configuration unchanged`);
    profiles[name] = { ...old };
  }
  // Variants describe work, while each deck owns the model candidates. They do
  // not introduce independent profiles, caps, or inferred quality certification.
  const cheapVariants={};
  for(const name of ['bounded','coupled']) {
    const old=previousVariants[name];
    if(Object.hasOwn(previousVariants,name) && (!old||typeof old!=='object'||Array.isArray(old)||!['preset','user',undefined].includes(old.source)||typeof old.model!=='string'||!old.model.trim()))throw new Error('Invalid cheapVariants.'+name+'; configuration unchanged');
    if(old && old.source!=='preset') {
      if(!allowed(old.model,'cheap'))throw new Error('cheapVariants.'+name+': explicit model unavailable or excluded; configuration unchanged');
      cheapVariants[name]={model:old.model,source:'user'};
    } else {
      const candidates=MODEL_PRESETS[preset]?.cheapVariants?.[name]??[];
      const model=candidates.find(id=>allowed(id,'cheap'));
      if(model)cheapVariants[name]={model,source:'preset'};
    }
    if(cheapVariants[name])cheapVariants[name].candidates=(EXPERIMENTAL_CANDIDATES[name]??[]).filter(id=>available.has(id)&&!excluded.has(id)).map(id=>({providerId:'github',modelId:id,certificationStatus:'UNTESTED',activation:'benchmark_and_approval_required',capabilities:available.get(id).capabilities??null,billing:available.get(id).billing??null}));
  }
  const plan = detectCopilotPlan({ auth, quota, override: env.ORCHESTRATOR_COPILOT_PLAN });
  if (plan.plan === 'unknown') warnings.push('Copilot plan is unknown: this runtime did not provide unambiguous explicit subscription metadata. Quota/catalog do not identify a plan.');
  const quotaSnapshots = Object.fromEntries(Object.entries(quota?.quotaSnapshots ?? {}).map(([key, value]) => [key, Object.fromEntries(['entitlementRequests','usedRequests','remainingPercentage','resetDate'].filter(k => ['string','number'].includes(typeof value?.[k])).map(k => [k, value[k]]))]));
  const candidateDiagnostics=Object.fromEntries(Object.entries(choices).map(([name,candidates])=>[name,candidates.map(id=>({id,status:candidateReason(id,name)}))]));
  return { ...previous, modelPreset:preset, profiles, cheapVariants, excludedModels: [...excluded], discovery: { capturedAt: now, probes, plan, quotaSnapshots, selections, candidateDiagnostics, catalog: [...available.values()].map(m => ({ id: m.id, providerId:'github', capabilities:m.capabilities??null, ...(m.availabilitySource?{availabilitySource:m.availabilitySource}:{}), ...(m.billing && typeof m.billing === 'object' ? { billing: { multiplier: m.billing.multiplier ?? null, tokenPrices: m.billing.tokenPrices ?? null } } : {}) })), warnings } };
}
