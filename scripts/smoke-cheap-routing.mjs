import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {cheapRoutingPolicy,selectCheapVariant,cheapVariantLaneConflict} from '../dist/cheap-routing.js';
import {resolveModelProfile} from '../dist/models.js';
import {launchMcp} from './testing/mcp-client.mjs';
const config={modelPreset:'standard_pro_plus',profiles:{cheap:{model:'gemini-3.8-flash',maxAiCredits:30,targetAiCredits:12,extensionAiCredits:40},mechanical:{model:'mai-code-1.1-flash',maxAiCredits:30,targetAiCredits:3}},cheapVariants:{bounded:{model:'mai-code-1.1-flash'},coupled:{model:'gemini-3.8-flash'}},discovery:{catalog:[{id:'gemini-3.8-flash',availabilitySource:'verified_live_probe'},{id:'mai-code-1.1-flash'}]}};
test('exact available identities, pins, reasons and overrides do not fabricate a cheap fallback',()=>{
 assert.equal(selectCheapVariant(config,{}).model,'gemini-3.8-flash');
 assert.equal(selectCheapVariant(config,{cheapVariant:'bounded',cheapVariantReason:'bounded filter with existing unit oracle'}).model,'mai-code-1.1-flash');
 assert.throws(()=>selectCheapVariant(config,{cheapVariant:'bounded'}),/REASON_REQUIRED/);
 assert.throws(()=>selectCheapVariant({...config,cheapVariants:{bounded:{model:'mai-code-1.1-flash'},coupled:{model:'gemini-3.8-flash'}},discovery:{catalog:[]}},{cheapVariant:'coupled',cheapVariantReason:'image layout'}),/UNAVAILABLE/);
 assert.throws(()=>selectCheapVariant({...config,excludedModels:['mai-code-1.1-flash']},{cheapVariant:'bounded',cheapVariantReason:'filter'}),/UNAVAILABLE/);
 assert.throws(()=>selectCheapVariant({...config,modelPreset:'current'},{cheapVariant:'bounded',cheapVariantReason:'filter'}),/UNAVAILABLE/);
 assert.throws(()=>selectCheapVariant({...config,profiles:{...config.profiles,cheap:{...config.profiles.cheap,pinned:true}}},{cheapVariant:'bounded',cheapVariantReason:'filter'}),/PINNED/);
 const overridden=selectCheapVariant(config,{cheapVariant:'bounded',explicitModel:'diagnostic-model'});assert.equal(overridden.model,config.profiles.cheap.model);assert.equal(overridden.cheapRouting.resolvedModel,'diagnostic-model');assert.equal(overridden.cheapRouting.basis,'explicit_model_override');
 assert.equal(cheapRoutingPolicy(config).mode,'explicit-selection');assert.equal(cheapRoutingPolicy(null).variants.coupled.available,false);
});
test('existing lane remains pinned across configured mapping, unavailable discovery and a conflicting variant',()=>{
 const worker={model:'mai-code-1.1-flash'};
 for(const cheapVariant of [undefined,'configured','bounded'])assert.equal(cheapVariantLaneConflict({...config,cheapVariants:{bounded:{model:'mai-code-1.1-flash'},coupled:{model:'gemini-3.8-flash'}},discovery:{catalog:[]}},worker,{cheapVariant}),null);
 assert.equal(cheapVariantLaneConflict(config,worker,{cheapVariant:'coupled',cheapVariantReason:'failed layout'}).reason,'cheap_variant_lane_pinned');
 assert.equal(cheapVariantLaneConflict(config,worker,{model:'gemini-3.8-flash'}).blocked,true);
});
test('resolved variants retain logical cheap budgets; mechanical and explicit overrides retain original mapping',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-profile-')),previous=process.env.ORCHESTRATOR_MODELS_CONFIG;
 try{
  const file=path.join(root,'models.json');await writeFile(file,JSON.stringify(config));process.env.ORCHESTRATOR_MODELS_CONFIG=file;
  const selected=await resolveModelProfile('cheap',{cheapVariant:'bounded',cheapVariantReason:'bounded filter'});assert.equal(selected.profile,'cheap');assert.equal(selected.model,'mai-code-1.1-flash');assert.equal(selected.maxAiCredits,30);assert.equal(selected.targetAiCredits,12);assert.equal(selected.extensionAiCredits,40);
  const mechanical=await resolveModelProfile('mechanical');assert.equal(mechanical.targetAiCredits,3);assert.equal(mechanical.model,'mai-code-1.1-flash');
  await assert.rejects(resolveModelProfile('mechanical',{cheapVariant:'coupled'}),/PROFILE_REQUIRED/);
  const explicit=await resolveModelProfile('cheap',{cheapVariant:'bounded',explicitModel:'diagnostic-model'});assert.equal(explicit.model,config.profiles.cheap.model);assert.equal(explicit.cheapRouting.resolvedModel,'diagnostic-model');
 }finally{if(previous===undefined)delete process.env.ORCHESTRATOR_MODELS_CONFIG;else process.env.ORCHESTRATOR_MODELS_CONFIG=previous;await rm(root,{recursive:true,force:true});}
});
test('stdio facade for both client identities selects and persists MAI without losing cheap authority or existing lane',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-cheap-stdio-')),repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);
 execFileSync('git',['init','-q',repo]);execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','--allow-empty','-qm','fixture']);
 const models=path.join(root,'models.json');await writeFile(models,JSON.stringify(config));
 const server=path.join(root,'server.mjs');await writeFile(server,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};import {buildServer} from ${JSON.stringify(pathToFileURL(path.resolve('dist/index.js')).href)};const sessions=new Map();const copilot={createSession:async options=>{if(!['mai-code-1.1-flash','gemini-3.8-flash'].includes(options.model)||options.sessionLimits.maxAiCredits!==30)throw Error('WRONG_SDK_MODEL_OR_CAP');const session={sessionId:options.sessionId,on:()=>{},rpc:{usage:{getMetrics:async()=>({totalNanoAiu:0,modelMetrics:{}})}},abort:async()=>{},disconnect:async()=>{},send:async()=>{},sendAndWait:async()=>({data:{content:'Fixture model-selection receipt only. No product edits or test execution are asserted.'}})};sessions.set(options.sessionId,session);return session;},resumeSession:async id=>sessions.get(id)};serveStdio(()=>buildServer({surface:'supervisor',getClient:async()=>copilot}));`);
 const client=launchMcp(process.execPath,[server],{cwd:repo,env:{...process.env,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_SPRINTS_ROOT:root,ORCHESTRATOR_MODELS_CONFIG:models,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(root,'logs')}});
 try{
  await client.initialize();const runtime=await client.call('work_usage',{kind:'runtime'});assert.equal(runtime.cheapRoutingPolicy.variants.bounded.available,true);
  for(const identity of ['codex','antigravity']){
   const start=await client.call('work_begin',{client:identity,repo,objectiveKey:'variant-'+identity,title:'Selection '+identity,goal:'Start a bounded implementation fixture',acceptanceCriteria:['Record the exact selected model']});assert.equal(start.cheapRoutingPolicy.defaultModel,'gemini-3.8-flash');
   for(const removed of ['mai','gemini']){const oldName=await client.call('work_implement',{...start.workContext,profile:'cheap',instruction:'Reject removed selector',parameters:{cheapVariant:removed,cheapVariantReason:'removed selector'}});assert.equal(oldName.reason,'cheap_variant_invalid');}
   const implemented=await client.call('work_implement',{...start.workContext,profile:'cheap',instruction:'Start bounded fixture without editing any files.',parameters:{cheapVariant:'bounded',cheapVariantReason:'Bounded fixture model-selection regression'}});
   assert(!implemented.blocked,JSON.stringify(implemented));
   let status=await client.call('work_status',start.workContext);assert.equal(status.worker.worker.model,'mai-code-1.1-flash');assert.equal(status.worker.worker.profile,'cheap');assert.equal(status.worker.worker.cheapRouting.basis,'explicit_variant');
   const workers=JSON.parse(await readFile(path.join(start.workspace,'.orchestrator/workers.json'),'utf8')).workers;const worker=workers.find(w=>w.taskId===start.taskId);assert.equal(worker.maxAiCredits,30);assert.equal(worker.targetAiCredits,12);
   const rejected=await client.call('work_implement',{...start.workContext,instruction:'Continue same fixture',parameters:{cheapVariant:'coupled',cheapVariantReason:'Conflicting variant regression'}});assert.equal(rejected.reason,'cheap_variant_lane_pinned');
   status=await client.call('work_status',start.workContext);assert.equal(status.worker.worker.sessionId,worker.sessionId);assert.equal(status.worker.worker.model,worker.model);
   for(const variant of ['coupled','configured']){
    const other=await client.call('work_begin',{client:identity,repo,objectiveKey:'variant-'+identity+'-'+variant,title:'Selection '+variant,goal:'New independent selection fixture',acceptanceCriteria:['Record exact model']});
    const begun=await client.call('work_implement',{...other.workContext,profile:'cheap',instruction:'Selection receipt only, no source edits',parameters:{cheapVariant:variant,cheapVariantReason:'Coupled contract selector fixture'}});assert(!begun.blocked,JSON.stringify(begun));
    const otherStatus=await client.call('work_status',other.workContext);assert.equal(otherStatus.worker.worker.model,'gemini-3.8-flash');assert.equal(otherStatus.worker.worker.cheapRouting.requestedVariant,variant);
   }

  }
 }finally{await client.close();await rm(root,{recursive:true,force:true});}
});

test('variant contract rejects provider names and does not infer mappings from old profiles',()=>{
 for(const cheapVariant of ['mai','gemini','cheap_plus']){
  assert.throws(()=>selectCheapVariant(config,{cheapVariant,cheapVariantReason:'old selector'}),/CHEAP_VARIANT_INVALID/);
  assert.throws(()=>cheapVariantLaneConflict(config,{model:'mai-code-1.1-flash'},{cheapVariant}),/CHEAP_VARIANT_INVALID/);
 }
 const {cheapVariants,...withoutMapping}=config;
 assert.equal(cheapRoutingPolicy(withoutMapping).variants.bounded.available,false);
 assert.equal(cheapRoutingPolicy(withoutMapping).variants.bounded.model,null);
 assert.throws(()=>selectCheapVariant(withoutMapping,{cheapVariant:'bounded',cheapVariantReason:'bounded contract'}),/no model mapping/);
 assert.equal(selectCheapVariant(withoutMapping,{}).model,config.profiles.cheap.model);
});
test('future provider mappings rotate without code changes or remapping existing variant lanes',()=>{
 const future={...config,cheapVariants:{bounded:{model:'future-small-v2',source:'user'},coupled:{model:'future-integrated-v4',source:'user'}},discovery:{catalog:[{id:'future-small-v2'},{id:'future-integrated-v4'}]}};
 const first=selectCheapVariant(future,{cheapVariant:'bounded',cheapVariantReason:'comparable independently checked bounded contract'});
 assert.equal(first.model,'future-small-v2');assert.equal(first.cheapRouting.requestedVariant,'bounded');
 const rotated={...future,cheapVariants:{...future.cheapVariants,bounded:{model:'future-small-v3'}}};
 const worker={model:first.model,cheapRouting:first.cheapRouting};
 assert.equal(cheapVariantLaneConflict(rotated,worker,{cheapVariant:'bounded'}),null);
 assert.equal(cheapVariantLaneConflict(rotated,worker,{}),null);
 assert.equal(cheapVariantLaneConflict(rotated,worker,{cheapVariant:'coupled'}).blocked,true);
 assert.equal(selectCheapVariant(future,{cheapVariant:'coupled',cheapVariantReason:'coupled constraints'}).model,'future-integrated-v4');
 assert.throws(()=>selectCheapVariant({...future,excludedModels:['future-small-v2']},{cheapVariant:'bounded',cheapVariantReason:'bounded contract'}),/UNAVAILABLE/);
 assert.throws(()=>selectCheapVariant({...future,profiles:{...future.profiles,cheap:{...future.profiles.cheap,pinned:true}}},{cheapVariant:'bounded',cheapVariantReason:'bounded contract'}),/PINNED/);
});
