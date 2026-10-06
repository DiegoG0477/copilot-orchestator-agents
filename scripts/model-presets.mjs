// Presets express user preferences, not plan entitlements or price guarantees.
// The SDK-visible catalog remains authoritative for actual worker availability.
const luna = ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5'];
const sonnet = ['claude-sonnet-5.5'];
const opus = ['claude-opus-5.5', ...sonnet];
const flash = ['gemini-3.8-flash', 'claude-haiku-4.5', 'gpt-6-luna'];
const structuredCheap = ['claude-haiku-4.5', 'gemini-3.8-flash', 'gpt-6-luna'];
const agentic = ['grok-4.7', 'claude-sonnet-5.5', 'gemini-3.8-flash'];
const control = Object.fromEntries(['scout','validator','writer','critic','auto_reviewer'].map(role=>[role,luna]));

const standardBase = {
  ...control,
  cheap: flash,
  structured_cheap: structuredCheap,
  agentic,
  planner_small: luna,
  premium_probe: sonnet,
  advisor: sonnet,
  default: sonnet,
};

const cheapBase = {
  ...control,
  cheap: ['mai-code-1.1-flash', ...flash],
  cheap_recovery: flash,
  planner_small: luna,
  premium_probe: sonnet,
  advisor: sonnet,
  default: sonnet,
};

export const MODEL_PRESETS = Object.freeze({
  legacy: {
    label:'Legacy',
    description:'Baraja histórica: Gemini Flash en cheap, Luna para control, Sonnet 5.5 en planner/default/deep y Terra como fallback.',
    candidates:{...control,cheap:flash,premium_probe:sonnet,advisor:sonnet,default:sonnet,deep:sonnet,fallback:['gpt-5.6-terra','gpt-5.4']}
  },

  standard_pro: {
    label:'Estándar — Pro',
    description:'Baraja especializada por resultado: Luna control, MAI mechanical, Gemini cheap general, Haiku structured cheap, Grok agentic y Sonnet 5.5 planner/default/deep.',
    candidates:{...standardBase,deep:sonnet,deep_coding:sonnet,deep_architecture:sonnet,fallback:['gpt-5.6-terra',...sonnet]}
  },
  standard_pro_plus: {
    label:'Estándar — Pro+',
    description:'Como Estándar Pro, con Opus 5.5 como deep/deep coding/deep architecture. GPT-6.1 Sol no forma parte del auto-route.',
    candidates:{...standardBase,deep:opus,deep_coding:opus,deep_architecture:opus,fallback:['gpt-5.6-terra',...sonnet]}
  },

  // Preserve the former "Nueva — Pro/Pro+" behavior as the explicit Cheap strategy.
  cheap_pro: {
    label:'Cheap — Pro',
    description:'Baraja barata anterior: MAI como cheap principal, Gemini/Haiku recovery, Luna planning pequeño y Sonnet 5.5 premium/deep.',
    candidates:{...cheapBase,deep:sonnet,deep_coding:sonnet,deep_architecture:sonnet,fallback:['gemini-3.8-flash','gpt-5.6-terra']}
  },
  cheap_pro_plus: {
    label:'Cheap — Pro+',
    description:'Baraja barata anterior Pro+: MAI cheap; Sol preferido para deep coding y Opus 5.5 para arquitectura cuando el SDK los expone.',
    candidates:{...cheapBase,deep:['gpt-6.1-sol',...sonnet],deep_coding:['gpt-6.1-sol',...sonnet],deep_architecture:['claude-opus-5.5',...sonnet],fallback:['gemini-3.8-flash','gpt-5.6-terra']}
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
