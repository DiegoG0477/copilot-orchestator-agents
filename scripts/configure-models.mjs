#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createOrchestratorCopilotClient } from '../dist/copilot-runtime.js';
import { readSelection } from './select-model-preset.mjs';
import { normalizePreset } from './model-presets.mjs';
import { probeModel, missingProbeTargets } from './model-canary.mjs';
import { MODEL_PRESETS } from './model-presets.mjs';
import { buildModelConfiguration } from './model-policy.mjs';
const configPath = path.resolve(process.env.ORCHESTRATOR_MODELS_CONFIG || path.join(os.homedir(), '.config', 'copilot-orchestrator', 'models.json'));
const {client,runtime} = createOrchestratorCopilotClient();
console.error('[INFO] Worker runtime: '+JSON.stringify(runtime));
async function bounded(label, call, timeoutMs = 15000) {
  let timer;
  try { return await Promise.race([Promise.resolve().then(call), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs); })]); }
  finally { clearTimeout(timer); }
}
let temp;
try {
  let previous = {};
  try { previous = JSON.parse(await readFile(configPath, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`Invalid existing models configuration; not modified: ${e.message}`); }
  const args=process.argv.slice(2);
  let requested=process.env.ORCHESTRATOR_MODEL_PRESET;
  let dryRun=false,probeMissing=false,interactive=false;
  for(let i=0;i<args.length;i++){if(args[i]==='--interactive'){interactive=true;}else if(args[i]==='--dry-run'){dryRun=true;}else if(args[i]==='--probe-missing'){probeMissing=true;}else if(args[i]==='--model-preset'){requested=args[++i];if(!requested)throw new Error('--model-preset requires a value');}else if(args[i].startsWith('--model-preset='))requested=args[i].slice(15);else throw new Error(`Unknown configure-models option: ${args[i]}`);}
  const modelPreset=normalizePreset(requested||await readSelection(configPath));
  await bounded('Copilot startup', () => client.start());
  const live = await bounded('Model catalog', () => client.rpc.models.list({}));
  const [auth, quota] = await Promise.all([
    bounded('Auth metadata', () => client.getAuthStatus()).catch(() => ({})),
    bounded('Account quota', () => client.rpc.account.getQuota({})).catch(() => ({})),
  ]);
  const probes=[];
  async function runMissingProbes(){
    console.error('[INFO] Explicit live model probes enabled: uses model credits; configuration writes still obey --dry-run.');
    const excluded=new Set([...(previous.excludedModels??[]),...(process.env.ORCHESTRATOR_EXCLUDED_MODELS??'').split(',')]);
    for(const id of missingProbeTargets({models:live.models,previous,candidates:MODEL_PRESETS[modelPreset]?.candidates?.cheap??[],excluded})){
      const isolated=createOrchestratorCopilotClient();let proof;try{await bounded('Probe runtime startup',()=>isolated.client.start());proof=await probeModel(isolated.client,id);}finally{await bounded('Probe runtime shutdown',()=>isolated.client.stop(),5000).catch(()=>isolated.client.forceStop());}probes.push(proof);console.error('[PROBE] '+JSON.stringify(proof));
    }
  }
  if(probeMissing)await runMissingProbes();
  const build=()=>buildModelConfiguration({ models: live.models, probes, previous, env: {...process.env, ORCHESTRATOR_MODEL_PRESET:modelPreset}, auth, quota });
  let out;
  try{out=build();}catch(error){
    if(!String(error.message).startsWith('MODEL_CATALOG_OMISSION:')||probeMissing||!interactive||!process.stdin.isTTY)throw error;
    console.error('[WARN] '+error.message);
    const rl=createInterface({input:process.stdin,output:process.stderr});let answer;
    try{
      do{answer=(await rl.question('¿Verificar ahora los modelos Gemini omitidos? Consume créditos de Copilot. [y/s/N]: ')).trim().toLowerCase();}
      while(!['','n','no','s','si','sí','y','yes'].includes(answer));
    }finally{rl.close();}
    if(!['s','si','sí','y','yes'].includes(answer))throw error;
    await runMissingProbes();out=build();
  }
  out.discovery.runtime=runtime;
  if(!dryRun){
  await mkdir(path.dirname(configPath), { recursive: true, mode: 0o700 });
  temp = `${configPath}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(out, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temp, configPath); temp = null;
  }
  console.log(`${dryRun?"Diagnosed (configuration unchanged)":"Configured"} ${configPath}; preset=${out.modelPreset}`);
  console.log(`Copilot plan: ${out.discovery.plan.plan} (${out.discovery.plan.source}; detected=${out.discovery.plan.detected})`);
  for (const [name, p] of Object.entries(out.profiles)) console.log(`  ${name} -> ${p.model}; SDK cap=${p.maxAiCredits}; soft target=${p.targetAiCredits}`);
  for(const [name,variant] of Object.entries(out.cheapVariants)) console.log(`  cheap/${name} -> ${variant.model}; mapping=${variant.source}; shared cheap budgets`);
  for(const candidate of out.discovery.candidateDiagnostics?.cheap??[])console.log(`  cheap candidate ${candidate.id}: ${candidate.status}`);
  for (const warning of out.discovery.warnings) console.warn(`[WARN] ${warning}`);
} catch (e) {
  console.error(`Could not configure model profiles: ${e.message}`);
  process.exitCode = 2;
} finally {
  if (temp) await rm(temp, { force: true });
  try { await bounded('Copilot shutdown', () => client.stop(), 5000); }
  catch { try { await bounded('Copilot forced shutdown', () => client.forceStop?.(), 2000); } catch {} }
}
