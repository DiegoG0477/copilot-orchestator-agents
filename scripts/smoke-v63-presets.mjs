import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {buildModelConfiguration} from './model-policy.mjs';
import {selectModelPreset,readSelection} from './select-model-preset.mjs';
const models=['gpt-6-luna','mai-code-1.1-flash','gemini-3.8-flash','claude-sonnet-5.5','claude-opus-5.5','gpt-6.1-sol','gpt-5.6-terra'].map(id=>({id}));
const build=(preset,previous={},extra={})=>buildModelConfiguration({models,previous,env:{ORCHESTRATOR_MODEL_PRESET:preset},...extra});
test('legacy preserves auto-config cheap Flash and migrates every Sonnet role to 5.5',()=>{
 const c=build('legacy');assert.equal(c.modelPreset,'legacy');assert.equal(c.profiles.cheap.model,'gemini-3.8-flash');assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');assert.equal(c.profiles.fallback.model,'gpt-5.6-terra');for(const p of Object.values(c.profiles))assert.notEqual(p.model,'claude-sonnet-5');
});
test('new Pro has MAI, recovery Flash and small planner Luna but no Sol/Opus',()=>{
 const c=build('pro');assert.equal(c.profiles.cheap.model,'mai-code-1.1-flash');assert.equal(c.profiles.cheap_recovery.model,'gemini-3.8-flash');assert.equal(c.profiles.planner_small.model,'gpt-6-luna');assert.equal(c.profiles.deep_coding.model,'claude-sonnet-5.5');assert.equal(c.profiles.deep_architecture.model,'claude-sonnet-5.5');
});
test('Pro+ splits deep coding Sol from architecture Opus without fabricating account plan',()=>{
 const c=build('pro_plus');assert.equal(c.profiles.deep.model,'gpt-6.1-sol');assert.equal(c.profiles.deep_architecture.model,'claude-opus-5.5');assert.equal(c.discovery.plan.plan,'unknown');
});
test('catalog remains authoritative and unavailable preferred choices are visible',()=>{
 const c=build('pro_plus',{}, {models:models.filter(m=>!['gpt-6.1-sol','claude-opus-5.5','mai-code-1.1-flash'].includes(m.id))});assert.equal(c.profiles.cheap.model,'gemini-3.8-flash');assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');assert(c.discovery.warnings.some(w=>w.includes('gpt-6.1-sol')));
});
test('switching presets cannot keep a stale expensive automatic role',()=>{
 const old=build('pro_plus');const c=build('legacy',old);assert.equal(c.profiles.deep.model,'claude-sonnet-5.5');assert(!('deep_architecture' in c.profiles));assert(!('cheap_recovery' in c.profiles));
});
test('switching to legacy fails when Sonnet5.5 unavailable instead of retaining Opus',()=>{
 assert.throws(()=>build('legacy',build('pro_plus'),{models:models.filter(m=>m.id!=='claude-sonnet-5.5')}),/no allowed/);
});
test('pinned models, budgets and explicit exclusions remain user-owned',()=>{
 const c=build('legacy',{profiles:{deep:{model:'claude-opus-5.5',pinned:true,maxAiCredits:40,targetAiCredits:9}}});assert.equal(c.profiles.deep.model,'claude-opus-5.5');assert.equal(c.profiles.deep.maxAiCredits,40);assert.equal(c.profiles.deep.targetAiCredits,9);assert(c.discovery.warnings.some(w=>w.includes('overridden')));
 assert.throws(()=>build('pro',{profiles:{cheap:{model:'mai-code-1.1-flash',pinned:true}},excludedModels:['mai-code-1.1-flash']}),/excluded/);
});
test('legacy MAI preference is available only as explicitly pinned cheap',()=>{
 assert.equal(build('legacy',{profiles:{cheap:{model:'mai-code-1.1-flash',pinned:true}}}).profiles.cheap.model,'mai-code-1.1-flash');
 assert.throws(()=>build('pro',{profiles:{scout:{model:'mai-code-1.1-flash',pinned:true}}}),/excluded/);
});
test('unknown preset fails before synthesis',()=>assert.throws(()=>build('premium-max'),/Invalid/));
test('menu exposes legacy/new and explicitly chosen plan variant',async()=>{
 const answers=['bad','2','bad','2'],lines=[];assert.equal(await selectModelPreset({interactive:true,question:async()=>answers.shift(),log:l=>lines.push(l)}),'pro_plus');assert(lines.some(l=>l.includes('No se infiere')));
 assert.equal(await selectModelPreset({interactive:true,question:async()=> '1'}),'legacy');
});
test('Enter and noninteractive reinstall preserve selected strategy; explicit option wins',async()=>{
 assert.equal(await selectModelPreset({interactive:true,previous:'pro',question:async()=>''}),'pro');assert.equal(await selectModelPreset({previous:'legacy'}),'legacy');assert.equal(await selectModelPreset({previous:'legacy',requested:'pro_plus'}),'pro_plus');
});
test('installer selection persists without invoking SDK; retries before auth preserve the choice',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'model-menu-'));try{
 const config=path.join(dir,'models.json'),env={...process.env,ORCHESTRATOR_MODELS_CONFIG:config};delete env.ORCHESTRATOR_MODEL_PRESET;
 const first=spawnSync(process.execPath,['scripts/select-model-preset.mjs','--model-preset','legacy'],{env,encoding:'utf8'});assert.equal(first.status,0,first.stderr);assert.equal(first.stdout.trim(),'legacy');assert.equal(await readSelection(config),'legacy');assert.equal(JSON.parse(await readFile(config+'.selection.json','utf8')).source,'explicit_option');
 const again=spawnSync(process.execPath,['scripts/select-model-preset.mjs','--non-interactive'],{env,encoding:'utf8'});assert.equal(again.stdout.trim(),'legacy');
 const bad=spawnSync(process.execPath,['scripts/select-model-preset.mjs','--model-preset'],{env,encoding:'utf8'});assert.notEqual(bad.status,0);assert.equal(await readSelection(config),'legacy');
 }finally{await rm(dir,{recursive:true,force:true});}
});
