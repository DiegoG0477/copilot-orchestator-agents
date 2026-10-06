// Presets express user preferences, not plan entitlements or price guarantees.
const luna = ['gpt-6-luna', 'gpt-5.6-luna', 'claude-haiku-4.5'];
const sonnet = ['claude-sonnet-5.5'];
const flash = ['gemini-3.8-flash', 'claude-haiku-4.5', 'gpt-6-luna'];
const control = Object.fromEntries(['scout','validator','writer','critic','auto_reviewer'].map(role=>[role,luna]));
export const MODEL_PRESETS = Object.freeze({
  legacy: { label:'Legacy / cheap', description:'Baraja anterior; Gemini Flash en cheap, Sonnet 5.5 en planner/default/deep y Terra como fallback. No garantiza menor consumo.',
    candidates:{...control,cheap:flash,premium_probe:sonnet,advisor:sonnet,default:sonnet,deep:sonnet,fallback:['gpt-5.6-terra','gpt-5.4']} },
  pro: { label:'Nueva — Pro', description:'MAI en cheap, Gemini en recuperación, Luna para planning pequeño, Sonnet 5.5 en los roles premium.',
    candidates:{...control,cheap:['mai-code-1.1-flash',...flash],cheap_recovery:flash,planner_small:luna,premium_probe:sonnet,advisor:sonnet,default:sonnet,deep:sonnet,deep_coding:sonnet,deep_architecture:sonnet,fallback:['gemini-3.8-flash','gpt-5.6-terra']} },
  pro_plus: { label:'Nueva — Pro+', description:'Como Pro; GPT-6.1 Sol para deep coding y Opus 5.5 para arquitectura. Sólo si el catálogo permite esos IDs.',
    candidates:{...control,cheap:['mai-code-1.1-flash',...flash],cheap_recovery:flash,planner_small:luna,premium_probe:sonnet,advisor:sonnet,default:sonnet,deep:['gpt-6.1-sol',...sonnet],deep_coding:['gpt-6.1-sol',...sonnet],deep_architecture:['claude-opus-5.5',...sonnet],fallback:['gemini-3.8-flash','gpt-5.6-terra']} },
});
export function normalizePreset(value) {
  const name=String(value??'').trim().toLowerCase();
  const preset=({cheap:'legacy','pro+':'pro_plus','new-pro':'pro','new-pro-plus':'pro_plus'})[name]??name;
  if(preset!=='current'&&!Object.hasOwn(MODEL_PRESETS,preset))throw new Error(`Invalid model preset '${name}'; use legacy, pro or pro_plus (current preserves the v1.7.1 policy)`);
  return preset;
}
export function choosePreset({requested,previous='current',interactive=false}={}) {
  if(requested)return normalizePreset(requested);
  if(!interactive)return normalizePreset(previous);
  return null;
}
