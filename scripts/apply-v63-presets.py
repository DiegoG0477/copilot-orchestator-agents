from pathlib import Path
import json,hashlib
from datetime import datetime,timezone
expected={'install.sh':'5bc20c1be56b788bed263a8b70c613f621e0abdb','scripts/model-policy.mjs':'15442d146c3ace687dc9369d2ef16561911f4268','scripts/configure-models.mjs':'448e9ea09ad7ebe7c3f9f5f98bf3e74e728c816e','package.json':'c360b840e86125cc58cd3b4c4a65f79838449cb4','config/models.example.json':'3574bdd0ff316db5cc8290b211d8105da332a9bf'}
for name,sha in expected.items():
 b=Path(name).read_bytes()
 if hashlib.sha1(f'blob {len(b)}\0'.encode()+b).hexdigest()!=sha:raise SystemExit('Concurrent edit: '+name)
def one(s,a,b):
 if s.count(a)!=1:raise SystemExit('Ambiguous anchor '+a[:80])
 return s.replace(a,b,1)
p=Path('scripts/model-policy.mjs');s=p.read_text();s="import { MODEL_PRESETS, normalizePreset } from './model-presets.mjs';\n"+s
s=one(s,'  const excluded = new Set(',"  const preset = normalizePreset(env.ORCHESTRATOR_MODEL_PRESET || previous.modelPreset || 'current');\n  const switching = preset !== (previous.modelPreset || 'current');\n  const excluded = new Set(")
s=one(s,"(!mechanicalOnly.test(id) || name === 'mechanical')","(!mechanicalOnly.test(id) || name === 'mechanical' || (preset !== 'current' && name === 'cheap'))")
s=one(s,'const choices = { ...PROFILE_CANDIDATES };',"const choices = { ...(preset === 'current' ? PROFILE_CANDIDATES : MODEL_PRESETS[preset].candidates) };")
s=one(s,"  if (available.has('mai-code-1.1-flash'))","  if (available.has('mai-code-1.1-flash') && !excluded.has('mai-code-1.1-flash'))")
s=one(s,"      if (!model && typeof old.model === 'string'","      if (!model && !switching && typeof old.model === 'string'")
s=one(s,'targets[name], 0.01',"(targets[name] ?? ({cheap_recovery:12,planner_small:4,deep_coding:18,deep_architecture:18})[name] ?? 8), 0.01")
s=one(s,'    selections[name] = { model, selectedBy };',"    selections[name] = { model, selectedBy };\n    if (model !== candidates[0]) warnings.push(`${name}: preferred ${candidates[0]} unavailable/excluded/overridden; selected ${model}`);")
s=one(s,'    if (!old || !allowed(old.model, name))',"    if(switching && ['cheap_recovery','planner_small','deep_coding','deep_architecture'].includes(name) && old?.pinned!==true)continue;\n    if (!old || !allowed(old.model, name))")
s=one(s,'return { ...previous, profiles, excludedModels:', 'return { ...previous, modelPreset:preset, profiles, excludedModels:');p.write_text(s)
p=Path('install.sh');s=p.read_text();a='mkdir -p "$BACKUP_ROOT" "$BIN_DIR" "$SPRINTS_ROOT" "$(dirname "$MODELS_CONFIG")"'
s=one(s,a,'export ORCHESTRATOR_MODELS_CONFIG="$MODELS_CONFIG"\nORCHESTRATOR_MODEL_PRESET="$(node "$SRC_DIR/scripts/select-model-preset.mjs" "$@")" || die "Model selection failed; installation aborted."\nexport ORCHESTRATOR_MODEL_PRESET\n'+a)
s=one(s,'warn "After `copilot` -> /login, run: copilot-orchestrator configure-models"',"warn 'After copilot -> /login, run: copilot-orchestrator configure-models (your selection is preserved).'" )
s=one(s,"printf '  Profiles:       %s\\n' \"$MODELS_CONFIG\"","printf '  Profiles:       %s\\n' \"$MODELS_CONFIG\"\nprintf '  Model preset:   %s\\n' \"$ORCHESTRATOR_MODEL_PRESET\"");p.write_text(s)
p=Path('scripts/configure-models.mjs');s=p.read_text();s=one(s,'import { buildModelConfiguration }',"import { readSelection } from './select-model-preset.mjs';\nimport { normalizePreset } from './model-presets.mjs';\nimport { buildModelConfiguration }")
s=one(s,"  await bounded('Copilot startup'","  const args=process.argv.slice(2);\n  let requested=process.env.ORCHESTRATOR_MODEL_PRESET;\n  for(let i=0;i<args.length;i++){if(args[i]==='--model-preset'){requested=args[++i];if(!requested)throw new Error('--model-preset requires a value');}else if(args[i].startsWith('--model-preset='))requested=args[i].slice(15);else throw new Error(`Unknown configure-models option: ${args[i]}`);}\n  const modelPreset=normalizePreset(requested||await readSelection(configPath));\n  await bounded('Copilot startup'")
s=one(s,'previous, env: process.env, auth, quota','previous, env: {...process.env, ORCHESTRATOR_MODEL_PRESET:modelPreset}, auth, quota');s=one(s,'console.log(`Configured ${configPath}`)','console.log(`Configured ${configPath}; preset=${out.modelPreset}`)');p.write_text(s)
p=Path('config/models.example.json');d=json.loads(p.read_text());d['modelPreset']='legacy'
for v in d['profiles'].values():
 if v['model']=='claude-sonnet-5':v['model']='claude-sonnet-5.5'
d['profiles']['cheap']['model']='gemini-3.8-flash';p.write_text(json.dumps(d,indent=2)+'\n')
p=Path('package.json');d=json.loads(p.read_text());d['scripts']['smoke:v63:presets']='node --test scripts/smoke-v63-presets.mjs';d['scripts']['test']+=' && npm run smoke:v63:presets';p.write_text(json.dumps(d,indent=2)+'\n')
with Path('ref/notes.md').open('a') as f:f.write('\n\n## Model preset selector — '+datetime.now(timezone.utc).isoformat()+'\n\nBase 297973a / package 1.7.1. The interrupted previous turn left only a workspace export. Added installer menu legacy/new + Pro/Pro+, noninteractive options and durable selection before authentication. Legacy follows the former auto-config cheap Gemini route; pinned MAI is supported. All Sonnet5 roles upgraded to 5.5. New presets follow the user table, preserve explicit budgets/pins and never infer subscription from quota. Local node/bash syntax, typecheck and 43 model-free tests passed. Production credit savings are not claimed; prior incident time unknown.\n')
