import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {buildModelConfiguration} from './model-policy.mjs';
import {selectModelPreset,readSelection} from './select-model-preset.mjs';
import {normalizePreset} from './model-presets.mjs';

const models=['gpt-6-luna','mai-code-1.1-flash','gemini-3.8-flash','claude-haiku-4.5','grok-4.7','claude-sonnet-5.5','claude-opus-5.5','gpt-6.1-sol','gpt-5.6-terra'].map(id=>({id}));
const build=(preset,previous={},extra={})=>buildModelConfiguration({models,previous,env:{ORCHESTRATOR_MODEL_PRESET:preset},...extra});

test('legacy remains the historical stable strategy',()=>{
 const c=build('legacy');
 assert.equal(c.modelPreset,'legacy');
 assert.equal(c.profiles.cheap.model,'gemini-3.8-flash');
 assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.fallback.model,'gpt-5.6-terra');
});

test('standard Pro specializes models by workload',()=>{
 const c=build('standard_pro');
 assert.equal(c.profiles.scout.model,'gpt-6-luna');
 assert.equal(c.profiles.mechanical.model,'mai-code-1.1-flash');
 assert.equal(c.profiles.cheap.model,'gemini-3.8-flash');
 assert.equal(c.profiles.structured_cheap.model,'claude-haiku-4.5');
 assert.equal(c.profiles.agentic.model,'grok-4.7');
 assert.equal(c.profiles.planner_small.model,'gpt-6-luna');
 assert.equal(c.profiles.premium_probe.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.default.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep_coding.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep_architecture.model,'claude-sonnet-5.5');
 assert.notEqual(c.profiles.deep.model,'gpt-6.1-sol');
});

test('standard Pro+ uses Opus 5.5 for all deep roles and never auto-routes Sol',()=>{
 const c=build('standard_pro_plus');
 for(const role of ['deep','deep_coding','deep_architecture'])assert.equal(c.profiles[role].model,'claude-opus-5.5');
 assert(!Object.values(c.profiles).some(p=>p.model==='gpt-6.1-sol'));
 assert.equal(c.discovery.plan.plan,'unknown');
});

test('Cheap Pro preserves the former option-2 behavior',()=>{
 const c=build('cheap_pro');
 assert.equal(c.profiles.cheap.model,'mai-code-1.1-flash');
 assert.equal(c.profiles.cheap_recovery.model,'gemini-3.8-flash');
 assert.equal(c.profiles.planner_small.model,'gpt-6-luna');
 assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.mechanical.model,'mai-code-1.1-flash');
});

test('Cheap Pro+ preserves former Sol coding / Opus architecture behavior',()=>{
 const c=build('cheap_pro_plus');
 assert.equal(c.profiles.cheap.model,'mai-code-1.1-flash');
 assert.equal(c.profiles.deep.model,'gpt-6.1-sol');
 assert.equal(c.profiles.deep_coding.model,'gpt-6.1-sol');
 assert.equal(c.profiles.deep_architecture.model,'claude-opus-5.5');
});

test('historical pro/pro_plus IDs migrate to Cheap without changing behavior',()=>{
 assert.equal(normalizePreset('pro'),'cheap_pro');
 assert.equal(normalizePreset('pro_plus'),'cheap_pro_plus');
 assert.equal(normalizePreset('pro+'),'cheap_pro_plus');
});

test('catalog diagnostics distinguish SDK absence, SDK disabled and explicit exclusion',()=>{
 const absent=build('standard_pro',{}, {models:models.filter(m=>m.id!=='gemini-3.8-flash')});
 assert.equal(absent.profiles.cheap.model,'claude-haiku-4.5');
 assert.equal(absent.discovery.candidateDiagnostics.cheap[0].status,'not_returned_by_sdk');
 assert(absent.discovery.warnings.some(w=>w.includes('not_returned_by_sdk')));

 const disabledModels=models.map(m=>m.id==='gemini-3.8-flash'?{...m,available:false}:m);
 const disabled=build('standard_pro',{}, {models:disabledModels});
 assert.equal(disabled.discovery.candidateDiagnostics.cheap[0].status,'disabled_by_sdk');

 const excluded=build('standard_pro',{excludedModels:['gemini-3.8-flash']});
 assert.equal(excluded.discovery.candidateDiagnostics.cheap[0].status,'excluded');
});

test('standard degrades safely when Grok is not SDK-visible',()=>{
 const c=build('standard_pro',{}, {models:models.filter(m=>m.id!=='grok-4.7')});
 assert.equal(c.profiles.agentic.model,'claude-sonnet-5.5');
 assert.equal(c.discovery.candidateDiagnostics.agentic[0].status,'not_returned_by_sdk');
});

test('switching strategies drops stale automatic specialist roles',()=>{
 const old=build('cheap_pro_plus');
 const standard=build('standard_pro',old);
 assert(!('cheap_recovery' in standard.profiles));
 assert.equal(standard.profiles.cheap.model,'gemini-3.8-flash');
 assert.equal(standard.profiles.agentic.model,'grok-4.7');
 const legacy=build('legacy',standard);
 assert(!('agentic' in legacy.profiles));
 assert(!('structured_cheap' in legacy.profiles));
 assert(!('deep_architecture' in legacy.profiles));
});

test('pinned models and budgets remain user-owned when policy permits them',()=>{
 const c=build('standard_pro',{profiles:{deep:{model:'claude-opus-5.5',pinned:true,maxAiCredits:40,targetAiCredits:9}}});
 assert.equal(c.profiles.deep.model,'claude-opus-5.5');
 assert.equal(c.profiles.deep.maxAiCredits,40);
 assert.equal(c.profiles.deep.targetAiCredits,9);
 assert.throws(()=>build('standard_pro',{profiles:{cheap:{model:'mai-code-1.1-flash',pinned:true}}}),/mechanical_only_policy|unavailable or excluded/);
});

test('menu exposes Legacy, Standard and Cheap plus explicit plan variant',async()=>{
 const standardAnswers=['bad','2','bad','2'],standardLines=[];
 assert.equal(await selectModelPreset({interactive:true,question:async()=>standardAnswers.shift(),log:l=>standardLines.push(l)}),'standard_pro_plus');
 assert(standardLines.some(l=>l.includes('Estándar')));
 assert(standardLines.some(l=>l.includes('No se infiere')));

 const cheapAnswers=['3','1'],cheapLines=[];
 assert.equal(await selectModelPreset({interactive:true,question:async()=>cheapAnswers.shift(),log:l=>cheapLines.push(l)}),'cheap_pro');
 assert(cheapLines.some(l=>l.includes('Cheap')));

 assert.equal(await selectModelPreset({interactive:true,question:async()=> '1'}),'legacy');
});

test('Enter and noninteractive reinstall preserve the actual installed strategy',async()=>{
 assert.equal(await selectModelPreset({interactive:true,previous:'pro',question:async()=>''}),'cheap_pro');
 assert.equal(await selectModelPreset({interactive:true,previous:'standard_pro',question:async()=>''}),'standard_pro');
 assert.equal(await selectModelPreset({previous:'legacy'}),'legacy');
 assert.equal(await selectModelPreset({previous:'legacy',requested:'standard'}),'standard_pro');
});

test('installer selection persists without invoking SDK',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'model-menu-'));
 try{
  const config=path.join(dir,'models.json'),env={...process.env,ORCHESTRATOR_MODELS_CONFIG:config};
  delete env.ORCHESTRATOR_MODEL_PRESET;
  const first=spawnSync(process.execPath,['scripts/select-model-preset.mjs','--model-preset','standard_pro'],{env,encoding:'utf8'});
  assert.equal(first.status,0,first.stderr);
  assert.equal(first.stdout.trim(),'standard_pro');
  assert.equal(await readSelection(config),'standard_pro');
  const again=spawnSync(process.execPath,['scripts/select-model-preset.mjs','--non-interactive'],{env,encoding:'utf8'});
  assert.equal(again.stdout.trim(),'standard_pro');
 }finally{await rm(dir,{recursive:true,force:true});}
});
