import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {buildModelConfiguration} from './model-policy.mjs';
import {selectModelPreset,readSelection} from './select-model-preset.mjs';
import {normalizePreset} from './model-presets.mjs';

const models=[
 'gpt-6-luna','gpt-5.6-luna','mai-code-1.1-flash',
 'gemini-3.8-flash','gemini-3.7-flash','claude-haiku-4.5',
 'grok-4.7','gpt-5.3-codex','claude-sonnet-5.5','claude-opus-5.5',
 'gpt-6.1-sol','gpt-5.6-terra'
].map(id=>({id}));
const build=(preset,previous={},extra={})=>buildModelConfiguration({models,previous,env:{ORCHESTRATOR_MODEL_PRESET:preset},...extra});

test('standard Pro implements the v2 workload-specialized ladder',()=>{
 const c=build('standard_pro');
 assert.equal(c.profiles.scout.model,'gpt-6-luna');
 assert.equal(c.profiles.validator.model,'gpt-6-luna');
 assert.equal(c.profiles.mechanical.model,'mai-code-1.1-flash');
 assert.equal(c.profiles.cheap.model,'gemini-3.8-flash');
 assert.equal(c.profiles.agentic.model,'grok-4.7');
 assert.equal(c.profiles.coding_strong.model,'gpt-5.3-codex');
 assert.equal(c.profiles.planner_small.model,'gpt-6-luna');
 assert.equal(c.profiles.premium_probe.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.default.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep_coding.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep_architecture.model,'claude-sonnet-5.5');
 assert(!('structured_cheap' in c.profiles));
 assert(!Object.values(c.profiles).some(p=>p.model==='claude-haiku-4.5'));
});

test('standard cheap falls back 3.8 -> 3.7 -> MAI without Haiku',()=>{
 const no38=build('standard_pro',{}, {models:models.filter(m=>m.id!=='gemini-3.8-flash')});
 assert.equal(no38.profiles.cheap.model,'gemini-3.7-flash');
 assert.equal(no38.discovery.candidateDiagnostics.cheap[0].status,'not_returned_by_sdk');
 assert.equal(no38.discovery.candidateDiagnostics.cheap.find(c=>c.id==='gemini-3.7-flash').status,'eligible');

 const noGemini=build('standard_pro',{}, {models:models.filter(m=>!['gemini-3.8-flash','gemini-3.7-flash'].includes(m.id))});
 assert.equal(noGemini.profiles.cheap.model,'mai-code-1.1-flash');
 assert.equal(noGemini.discovery.candidateDiagnostics.cheap[0].status,'not_returned_by_sdk');
 assert.equal(noGemini.discovery.candidateDiagnostics.cheap[1].status,'not_returned_by_sdk');
 assert.equal(noGemini.discovery.candidateDiagnostics.cheap.find(c=>c.id==='mai-code-1.1-flash').status,'eligible');
 assert(!Object.values(noGemini.profiles).some(p=>p.model==='claude-haiku-4.5'));
});

test('standard Pro+ uses Opus 5.5 for advisor, deep and deep architecture, Sonnet for deep coding, and excludes Sol from auto-route',()=>{
 const c=build('standard_pro_plus');
 for(const role of ['advisor','deep','deep_architecture'])assert.equal(c.profiles[role].model,'claude-opus-5.5');
 assert.equal(c.profiles.deep_coding.model,'claude-sonnet-5.5');
 assert(!Object.values(c.profiles).some(p=>p.model==='gpt-6.1-sol'));
 assert.equal(c.profiles.coding_strong.model,'gpt-5.3-codex');
});

test('coding_strong is omitted rather than disguised when GPT-5.3-Codex is not SDK-visible',()=>{
 const c=build('standard_pro',{}, {models:models.filter(m=>m.id!=='gpt-5.3-codex')});
 assert(!('coding_strong' in c.profiles));
 assert.equal(c.discovery.candidateDiagnostics.coding_strong[0].status,'not_returned_by_sdk');
 assert(c.discovery.warnings.some(w=>w.includes('coding_strong: optional profile unavailable')));
});

test('agentic stays Grok-first and degrades to Sonnet',()=>{
 const full=build('standard_pro');assert.equal(full.profiles.agentic.model,'grok-4.7');
 const noGrok=build('standard_pro',{}, {models:models.filter(m=>m.id!=='grok-4.7')});
 assert.equal(noGrok.profiles.agentic.model,'claude-sonnet-5.5');
 assert.equal(noGrok.discovery.candidateDiagnostics.agentic[0].status,'not_returned_by_sdk');
});

test('same-preset reinstall retires the old automatic structured_cheap profile',()=>{
 const previous=build('standard_pro');
 previous.profiles.structured_cheap={model:'claude-haiku-4.5',maxAiCredits:30,targetAiCredits:10};
 const c=build('standard_pro',previous);
 assert(!('structured_cheap' in c.profiles));
});

test('Cheap Pro preserves former option-2 behavior',()=>{
 const c=build('cheap_pro');
 assert.equal(c.profiles.cheap.model,'mai-code-1.1-flash');
 assert.equal(c.profiles.cheap_recovery.model,'gemini-3.8-flash');
 assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.mechanical.model,'mai-code-1.1-flash');
});

test('Cheap Pro+ applies the v7 Sonnet-only deep policy',()=>{
 const c=build('cheap_pro_plus');
 assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep_coding.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep_architecture.model,'claude-sonnet-5.5');
});

test('historical pro/pro_plus IDs still migrate to Cheap',()=>{
 assert.equal(normalizePreset('pro'),'cheap_pro');
 assert.equal(normalizePreset('pro_plus'),'cheap_pro_plus');
 assert.equal(normalizePreset('pro+'),'cheap_pro_plus');
});

test('catalog diagnostics distinguish SDK absence, disabled and exclusion',()=>{
 const absent=build('standard_pro',{}, {models:models.filter(m=>m.id!=='gemini-3.8-flash')});
 assert.equal(absent.discovery.candidateDiagnostics.cheap[0].status,'not_returned_by_sdk');
 const disabled=build('standard_pro',{}, {models:models.map(m=>m.id==='gemini-3.8-flash'?{...m,available:false}:m)});
 assert.equal(disabled.discovery.candidateDiagnostics.cheap.find(c=>c.id==='gemini-3.8-flash').status,'disabled_by_sdk');
 const excluded=build('standard_pro',{excludedModels:['gemini-3.8-flash']});
 assert.equal(excluded.discovery.candidateDiagnostics.cheap.find(c=>c.id==='gemini-3.8-flash').status,'excluded');
});

test('pinned user configuration remains owned when policy permits it',()=>{
 assert.throws(()=>build('standard_pro',{profiles:{deep:{model:'claude-opus-5.5',pinned:true}}}),/excluded by policy/);
 const c=build('standard_pro',{profiles:{deep:{model:'claude-sonnet-5.5',pinned:true,maxAiCredits:40,targetAiCredits:9}}});
 assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');
 assert.equal(c.profiles.deep.maxAiCredits,40);
 assert.equal(c.profiles.deep.targetAiCredits,9);
 const pinnedCheap=build('standard_pro',{profiles:{cheap:{model:'mai-code-1.1-flash',pinned:true}}});
 assert.equal(pinnedCheap.profiles.cheap.model,'mai-code-1.1-flash');
});

test('menu still exposes Legacy Standard Cheap and plan variant',async()=>{
 const standardAnswers=['bad','2','bad','2'],standardLines=[];
 assert.equal(await selectModelPreset({interactive:true,question:async()=>standardAnswers.shift(),log:l=>standardLines.push(l)}),'standard_pro_plus');
 assert(standardLines.some(l=>l.includes('Estándar')));
 const cheapAnswers=['3','1'],cheapLines=[];
 assert.equal(await selectModelPreset({interactive:true,question:async()=>cheapAnswers.shift(),log:l=>cheapLines.push(l)}),'cheap_pro');
 assert(cheapLines.some(l=>l.includes('Cheap')));
 assert.equal(await selectModelPreset({interactive:true,question:async()=> '1'}),'legacy');
});

test('Enter and noninteractive reinstall preserve installed strategy',async()=>{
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
  assert.equal(first.status,0,first.stderr);assert.equal(first.stdout.trim(),'standard_pro');
  assert.equal(await readSelection(config),'standard_pro');
  const again=spawnSync(process.execPath,['scripts/select-model-preset.mjs','--non-interactive'],{env,encoding:'utf8'});
  assert.equal(again.stdout.trim(),'standard_pro');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('decks own provider-independent variant mappings; explicit mappings survive rebuilds',()=>{
 const c=build('standard_pro_plus');
 assert.deepEqual(Object.fromEntries(Object.entries(c.cheapVariants).map(([k,{candidates,...v}])=>[k,v])),{bounded:{model:'mai-code-1.1-flash',source:'preset'},coupled:{model:'gemini-3.8-flash',source:'preset'}});
 assert.throws(()=>build('standard_pro_plus',c,{models:models.filter(m=>m.id!=='gemini-3.8-flash')}),/MODEL_CATALOG_OMISSION/);
 assert.throws(()=>build('standard_pro_plus',c,{models:models.filter(m=>!m.id.startsWith('gemini-'))}),/MODEL_CATALOG_OMISSION/);
 const explicit={...c,cheapVariants:{bounded:{model:'future-small-v2'},coupled:{model:'future-integrated-v4',source:'user'}}};
 const rebuilt=build('standard_pro_plus',explicit,{models:[...models,{id:'future-small-v2'},{id:'future-integrated-v4'}]});
 assert.deepEqual(Object.fromEntries(Object.entries(rebuilt.cheapVariants).map(([k,{candidates,...v}])=>[k,v])),{bounded:{model:'future-small-v2',source:'user'},coupled:{model:'future-integrated-v4',source:'user'}});
 assert.throws(()=>build('standard_pro_plus',explicit),/explicit model unavailable/);
 assert.throws(()=>build('standard_pro_plus',{...c,cheapVariants:{mai:{model:'mai-code-1.1-flash'}}}),/use bounded\/coupled only/);
 assert.equal(build('standard_pro_plus',{...c,excludedModels:['gemini-3.8-flash']}).cheapVariants.coupled.model,'gemini-3.7-flash');
 assert.equal(build('standard_pro_plus',{...c,excludedModels:['mai-code-1.1-flash']}).cheapVariants.bounded.model,'gemini-3.8-flash');
 for(const malformed of [null,0,[],{model:' '},{model:'mai-code-1.1-flash',source:'unknown'}])assert.throws(()=>build('standard_pro_plus',{...c,cheapVariants:{bounded:malformed}}),/Invalid cheapVariants/);
});

test('v7 Haiku leads both cheap variants and migrates unpinned Gemini',()=>{
 const old=build('standard_pro_plus');
 const updated=build('standard_pro_plus',old,{models:[...models,{id:'claude-haiku-5.5'}]});
 assert.equal(updated.profiles.cheap.model,'claude-haiku-5.5');
 assert.equal(updated.cheapVariants.bounded.model,'claude-haiku-5.5');
 assert.equal(updated.cheapVariants.coupled.model,'claude-haiku-5.5');
 const denied=build('standard_pro_plus',updated,{models:[...models,{id:'claude-haiku-5.5',available:false}]});
 assert.equal(denied.cheapVariants.bounded.model,'mai-code-1.1-flash');
 assert.equal(denied.cheapVariants.coupled.model,'gemini-3.8-flash');
});

test('standard Pro keeps Sonnet 5.5 on advisor and deep roles; Opus is Pro+ only',()=>{
 const c=build('standard_pro');
 for(const role of ['advisor','deep','deep_architecture'])assert.equal(c.profiles[role].model,'claude-sonnet-5.5',role);
});

test('the internal planner profile follows complexity: tiny deltas use planner_small, the rest keep the premium probe',async()=>{
 const {plannerProfileFor,adaptivePlannerEnvelope}=await import('../dist/planner.js');
 assert.equal(plannerProfileFor('DELTA_SMALL'),'planner_small');
 for(const complexity of ['STANDARD','HIGH_COORDINATION','LARGE_SPEC',undefined])assert.equal(plannerProfileFor(complexity),'premium_probe',String(complexity));
 const tiny=adaptivePlannerEnvelope({requirements:2,slices:1,ownedPaths:1,packetChars:1000,externalEvidenceCount:0,delta:true,spentCredits:0});
 assert.equal(plannerProfileFor(tiny.complexity),'planner_small');
 const large=adaptivePlannerEnvelope({requirements:40,slices:4,ownedPaths:2,packetChars:90000,externalEvidenceCount:0,delta:false,spentCredits:0});
 assert.equal(plannerProfileFor(large.complexity),'premium_probe');
});
