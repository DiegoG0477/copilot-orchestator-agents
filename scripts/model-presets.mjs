// Presets express user preferences, not plan entitlements or price guarantees.
// The SDK-visible catalog remains authoritative for actual worker availability.
const legacyLuna = ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5'];
const standardLuna = ['gpt-6-luna', 'gpt-5.6-luna'];
const sonnet = ['claude-sonnet-5.5'];
// Pro+ only: Opus 5.5 leads the premium roles that need it; Sonnet 5.5 is the fallback.
const opus = ['claude-opus-5.5', ...sonnet];
const legacyFlash = ['gemini-3.8-flash', 'claude-haiku-4.5', 'gpt-6-luna'];
const cheapVariants = {bounded:['claude-haiku-5.5','mai-code-1.1-flash','gemini-3.8-flash'],coupled:['claude-haiku-5.5','gemini-3.8-flash','gemini-3.7-flash']};
const standardCheap = ['claude-haiku-5.5', 'gemini-3.8-flash', 'gemini-3.7-flash', 'mai-code-1.1-flash'];
const agentic = ['grok-4.7', 'claude-sonnet-5.5', 'gpt-5.3-codex'];
const codingStrong = ['gpt-5.3-codex'];
// Discovery preferences only. They do not override the incumbent before the
// role/variant benchmark and explicit certification approval.
export const EXPERIMENTAL_CANDIDATES = Object.freeze({
  bounded: ['claude-haiku-5.5','mai-code-1.1-flash','gemini-3.8-flash'],
  coupled: ['claude-haiku-5.5','gemini-3.8-flash'],
  coding_strong: ['gpt-5.3-codex','grok-4.7'],
  auditor: ['grok-4.7','claude-sonnet-5.5','gemini-3.8-flash'],
});
// v7 premium roles use Sonnet 5.5 in every strategy.
const appPlanner = sonnet;
const legacyControl = Object.fromEntries(['scout','validator','writer','critic','auto_reviewer'].map(role=>[role,legacyLuna]));
const standardControl = Object.fromEntries(['scout','validator','writer','critic','auto_reviewer'].map(role=>[role,standardLuna]));

const standardBase = {
  ...standardControl,
  cheap: standardCheap,
  agentic,
  coding_strong: codingStrong,
  planner_small: standardLuna,
  app_planner: appPlanner,
  premium_probe: sonnet,
  advisor: sonnet,
  default: sonnet,
};

const cheapBase = {
  ...legacyControl,
  cheap: ['mai-code-1.1-flash', ...legacyFlash],
  cheap_recovery: legacyFlash,
  planner_small: legacyLuna,
  app_planner: appPlanner,
  premium_probe: sonnet,
  advisor: sonnet,
  default: sonnet,
};

export const MODEL_PRESETS = Object.freeze({
  legacy: {
    label:'Legacy',
    description:'Baraja histórica: Gemini Flash en cheap, Luna para control, Sonnet 5.5 en planner/default/deep y Terra como fallback.',
    candidates:{...legacyControl,cheap:legacyFlash,planner_small:legacyLuna,app_planner:appPlanner,premium_probe:sonnet,advisor:sonnet,default:sonnet,deep:sonnet,fallback:['gpt-5.6-terra','gpt-5.4']}
  },

  standard_pro: {
    cheapVariants,
    label:'Estándar — Pro',
    description:'Baraja especializada por resultado: Luna control; MAI mechanical; cheap Gemini 3.8 → 3.7 → MAI; Grok agentic; GPT-5.3-Codex como coding_strong experimental; Sonnet 5.5 planner/default/deep.',
    candidates:{...standardBase,deep:sonnet,deep_coding:sonnet,deep_architecture:sonnet,fallback:['gpt-5.6-terra',...sonnet]}
  },
  standard_pro_plus: {
    cheapVariants,
    label:'Estándar — Pro+',
    description:'Estándar Pro+: Opus 5.5 en advisor, deep y deep architecture (Sonnet 5.5 de respaldo); deep coding y default en Sonnet 5.5. Sin sustitución automática por GPT.',
    candidates:{...standardBase,advisor:opus,deep:opus,deep_coding:sonnet,deep_architecture:opus,fallback:['gpt-5.6-terra',...sonnet]}
  },

  // Preserve the former "Nueva — Pro/Pro+" behavior as the explicit Cheap strategy.
  cheap_pro: {
    cheapVariants,
    label:'Cheap — Pro',
    description:'Baraja barata anterior: MAI como cheap principal, Gemini/Haiku recovery, Luna planning pequeño y Sonnet 5.5 premium/deep.',
    candidates:{...cheapBase,deep:sonnet,deep_coding:sonnet,deep_architecture:sonnet,fallback:['gemini-3.8-flash','gpt-5.6-terra']}
  },
  cheap_pro_plus: {
    cheapVariants,
    label:'Cheap — Pro+',
    description:'Cheap Pro+: MAI cheap y Sonnet 5.5 para deep coding y arquitectura conforme a la política v7.',
    candidates:{...cheapBase,deep:sonnet,deep_coding:sonnet,deep_architecture:sonnet,fallback:['gemini-3.8-flash','gpt-5.6-terra']}
  },
});

export function normalizePreset(value) {
  const name=String(value??'').trim().toLowerCase();
  const aliases={
    // Historical IDs keep their historical behavior after upgrade.
    pro:'cheap_pro',
    'pro+':'cheap_pro_plus',
    pro_plus:'cheap_pro_plus',
    'new-pro':'cheap_pro',
    'new-pro-plus':'cheap_pro_plus',

    standard:'standard_pro',
    'standard-pro':'standard_pro',
    'standard+':'standard_pro_plus',
    'standard-pro+':'standard_pro_plus',
    standard_plus:'standard_pro_plus',

    cheap:'cheap_pro',
    'cheap-pro':'cheap_pro',
    'cheap+':'cheap_pro_plus',
    'cheap-pro+':'cheap_pro_plus',
    cheap_plus:'cheap_pro_plus',

    'legacy-cheap':'legacy',
  };
  const preset=aliases[name]??name;
  if(preset!=='current'&&!Object.hasOwn(MODEL_PRESETS,preset)){
    throw new Error(`Invalid model preset '${name}'; use legacy, standard_pro, standard_pro_plus, cheap_pro or cheap_pro_plus (current preserves the installed policy)`);
  }
  return preset;
}

export function choosePreset({requested,previous='current',interactive=false}={}) {
  if(requested)return normalizePreset(requested);
  if(!interactive)return normalizePreset(previous);
  return null;
}
