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
const config={modelPreset:'standard_pro_plus',profiles:{cheap:{model:'gemini-3.8-flash',maxAiCredits:30,targetAiCredits:12,extensionAiCredits:40},mechanical:{model:'mai-code-1.1-flash',maxAiCredits:30,targetAiCredits:3}},discovery:{catalog:[{id:'gemini-3.8-flash',availabilitySource:'verified_live_probe'},{id:'mai-code-1.1-flash'}]}};
test('exact available identities, pins, reasons and overrides do not fabricate a cheap fallback',()=>{
 assert.equal(selectCheapVariant(config,{}).model,'gemini-3.8-flash');
 assert.equal(selectCheapVariant(config,{cheapVariant:'mai',cheapVariantReason:'bounded filter with existing unit oracle'}).model,'mai-code-1.1-flash');
 assert.throws(()=>selectCheapVariant(config,{cheapVariant:'mai'}),/REASON_REQUIRED/);
 assert.throws(()=>selectCheapVariant({...config,discovery:{catalog:[]}},{cheapVariant:'gemini',cheapVariantReason:'image layout'}),/UNAVAILABLE/);
 assert.throws(()=>selectCheapVariant({...config,excludedModels:['mai-code-1.1-flash']},{cheapVariant:'mai',cheapVariantReason:'filter'}),/UNAVAILABLE/);
 assert.throws(()=>selectCheapVariant({...config,modelPreset:'current'},{cheapVariant:'mai',cheapVariantReason:'filter'}),/UNAVAILABLE/);
 assert.throws(()=>selectCheapVariant({...config,profiles:{...config.profiles,cheap:{...config.profiles.cheap,pinned:true}}},{cheapVariant:'mai',cheapVariantReason:'filter'}),/PINNED/);
 const overridden=selectCheapVariant(config,{cheapVariant:'mai',explicitModel:'diagnostic-model'});assert.equal(overridden.model,config.profiles.cheap.model);assert.equal(overridden.cheapRouting.resolvedModel,'diagnostic-model');assert.equal(overridden.cheapRouting.basis,'explicit_model_override');
 assert.equal(cheapRoutingPolicy(config).mode,'explicit-selection');assert.equal(cheapRoutingPolicy(null).variants.gemini.available,false);
});
test('existing lane remains pinned across configured mapping, unavailable discovery and a conflicting variant',()=>{
 const worker={model:'mai-code-1.1-flash'};
 for(const cheapVariant of [undefined,'configured','mai'])assert.equal(cheapVariantLaneConflict({...config,discovery:{catalog:[]}},worker,{cheapVariant}),null);
 assert.equal(cheapVariantLaneConflict(config,worker,{cheapVariant:'gemini',cheapVariantReason:'failed layout'}).reason,'cheap_variant_lane_pinned');
 assert.equal(cheapVariantLaneConflict(config,worker,{model:'gemini-3.8-flash'}).blocked,true);
});
test('resolved variants retain logical cheap budgets; mechanical and explicit overrides retain original mapping',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-profile-')),previous=process.env.ORCHESTRATOR_MODELS_CONFIG;
 try{
  const file=path.join(root,'models.json');await writeFile(file,JSON.stringify(config));process.env.ORCHESTRATOR_MODELS_CONFIG=file;
  const selected=await resolveModelProfile('cheap',{cheapVariant:'mai',cheapVariantReason:'bounded filter'});assert.equal(selected.profile,'cheap');assert.equal(selected.model,'mai-code-1.1-flash');assert.equal(selected.maxAiCredits,30);assert.equal(selected.targetAiCredits,12);assert.equal(selected.extensionAiCredits,40);
  const mechanical=await resolveModelProfile('mechanical');assert.equal(mechanical.targetAiCredits,3);assert.equal(mechanical.model,'mai-code-1.1-flash');
  await assert.rejects(resolveModelProfile('mechanical',{cheapVariant:'gemini'}),/PROFILE_REQUIRED/);
  const explicit=await resolveModelProfile('cheap',{cheapVariant:'mai',explicitModel:'diagnostic-model'});assert.equal(explicit.model,config.profiles.cheap.model);assert.equal(explicit.cheapRouting.resolvedModel,'diagnostic-model');
 }finally{if(previous===undefined)delete process.env.ORCHESTRATOR_MODELS_CONFIG;else process.env.ORCHESTRATOR_MODELS_CONFIG=previous;await rm(root,{recursive:true,force:true});}
});
test('stdio facade for both client identities selects and persists MAI without losing cheap authority or existing lane',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-cheap-stdio-')),repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);
 execFileSync('git',['init','-q',repo]);execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','--allow-empty','-qm','fixture']);
 const models=path.join(root,'models.json');await writeFile(models,JSON.stringify(config));
 const server=path.join(root,'server.mjs');await writeFile(server,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};import {buildServer} from ${JSON.stringify(pathToFileURL(path.resolve('dist/index.js')).href)};const sessions=new Map();const copilot={createSession:async options=>{if(options.model!=='mai-code-1.1-flash'||options.sessionLimits.maxAiCredits!==30)throw Error('WRONG_SDK_MODEL_OR_CAP');const session={sessionId:options.sessionId,on:()=>{},rpc:{usage:{getMetrics:async()=>({totalNanoAiu:0,modelMetrics:{}})}},abort:async()=>{},disconnect:async()=>{},send:async()=>{},sendAndWait:async()=>({data:{content:'Fixture model-selection receipt only. No product edits or test execution are asserted.'}})};sessions.set(options.sessionId,session);return session;},resumeSession:async id=>sessions.get(id)};serveStdio(()=>buildServer({surface:'supervisor',getClient:async()=>copilot}));`);
 const client=launchMcp(process.execPath,[server],{cwd:repo,env:{...process.env,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_SPRINTS_ROOT:root,ORCHESTRATOR_MODELS_CONFIG:models,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(root,'logs')}});
 try{
  await client.initialize();const runtime=await client.call('work_usage',{kind:'runtime'});assert.equal(runtime.cheapRoutingPolicy.variants.mai.available,true);
  for(const identity of ['codex','antigravity']){
   const start=await client.call('work_begin',{client:identity,repo,objectiveKey:'variant-'+identity,title:'Selection '+identity,goal:'Start a bounded implementation fixture',acceptanceCriteria:['Record the exact selected model']});assert.equal(start.cheapRoutingPolicy.defaultModel,'gemini-3.8-flash');
   const implemented=await client.call('work_implement',{...start.workContext,profile:'cheap',instruction:'Start bounded fixture without editing any files.',parameters:{cheapVariant:'mai',cheapVariantReason:'Bounded fixture model-selection regression'}});
   assert(!implemented.blocked,JSON.stringify(implemented));
   let status=await client.call('work_status',start.workContext);assert.equal(status.worker.worker.model,'mai-code-1.1-flash');assert.equal(status.worker.worker.profile,'cheap');assert.equal(status.worker.worker.cheapRouting.basis,'explicit_variant');
   const workers=JSON.parse(await readFile(path.join(start.workspace,'.orchestrator/workers.json'),'utf8')).workers;const worker=workers.find(w=>w.taskId===start.taskId);assert.equal(worker.maxAiCredits,30);assert.equal(worker.targetAiCredits,12);
   const rejected=await client.call('work_implement',{...start.workContext,instruction:'Continue same fixture',parameters:{cheapVariant:'gemini',cheapVariantReason:'Conflicting variant regression'}});assert.equal(rejected.reason,'cheap_variant_lane_pinned');
   status=await client.call('work_status',start.workContext);assert.equal(status.worker.worker.sessionId,worker.sessionId);assert.equal(status.worker.worker.model,worker.model);
  }
 }finally{await client.close();await rm(root,{recursive:true,force:true});}
});
