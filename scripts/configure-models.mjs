#!/usr/bin/env node
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { CopilotClient } from '@github/copilot-sdk';
import { readSelection } from './select-model-preset.mjs';
import { normalizePreset } from './model-presets.mjs';
import { buildModelConfiguration } from './model-policy.mjs';
const configPath = path.resolve(process.env.ORCHESTRATOR_MODELS_CONFIG || path.join(os.homedir(), '.config', 'copilot-orchestrator', 'models.json'));
const client = new CopilotClient();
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
  let dryRun=false;
  for(let i=0;i<args.length;i++){if(args[i]==='--dry-run'){dryRun=true;}else if(args[i]==='--model-preset'){requested=args[++i];if(!requested)throw new Error('--model-preset requires a value');}else if(args[i].startsWith('--model-preset='))requested=args[i].slice(15);else throw new Error(`Unknown configure-models option: ${args[i]}`);}
  const modelPreset=normalizePreset(requested||await readSelection(configPath));
  await bounded('Copilot startup', () => client.start());
  const live = await bounded('Model catalog', () => client.rpc.models.list({}));
  const [auth, quota] = await Promise.all([
    bounded('Auth metadata', () => client.getAuthStatus()).catch(() => ({})),
    bounded('Account quota', () => client.rpc.account.getQuota({})).catch(() => ({})),
  ]);
  const out = buildModelConfiguration({ models: live.models, previous, env: {...process.env, ORCHESTRATOR_MODEL_PRESET:modelPreset}, auth, quota });
  if(!dryRun){
  await mkdir(path.dirname(configPath), { recursive: true, mode: 0o700 });
  temp = `${configPath}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(out, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temp, configPath); temp = null;
  }
  console.log(`${dryRun?"Diagnosed (configuration unchanged)":"Configured"} ${configPath}; preset=${out.modelPreset}`);
  console.log(`Copilot plan: ${out.discovery.plan.plan} (${out.discovery.plan.source}; detected=${out.discovery.plan.detected})`);
  for (const [name, p] of Object.entries(out.profiles)) console.log(`  ${name} -> ${p.model}; SDK cap=${p.maxAiCredits}; soft target=${p.targetAiCredits}`);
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
