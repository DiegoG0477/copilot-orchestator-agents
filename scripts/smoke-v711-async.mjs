import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { registerSupervisorFacade } from '../dist/supervisor-facade.js';
import { ensureSprint, createTask, saveRun, saveEvidencePack } from '../dist/state.js';
import { listArtifacts } from '../dist/artifacts.js';

const decode=result=>JSON.parse(result.content[0].text);
const wrap=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('A slow implementation yields a durable operation before MCP timeout and never duplicates its worker',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-v711-async-'));
 try{
   const repo=path.join(root,'repo'),workspace=path.join(root,'workspace');
   await mkdir(repo);await mkdir(workspace);
   execFileSync('git',['-C',repo,'init','-q']);
   await writeFile(path.join(repo,'main.ts'),'export const ok=true;\n');
   await ensureSprint({workspace,title:'Async fixture',projectKey:'ASYNC'});
   const task=await createTask({workspace,repo,title:'Async worker',objectiveKey:'slow-worker',goal:'perform a bounded implementation',acceptanceCriteria:['edit source']});
   await saveEvidencePack(workspace,{taskId:task.id,sessionId:'scout-fixture',model:'fixture',profile:'scout',content:'Cheap bounded change required',recommendedAction:'cheap',implementationProfile:'cheap'});
   let spawnCalls=0;
   const handlers=new Map();
   const dispatcher=async(name,input)=>{
     if(name==='begin_supervisor_turn'){
       const token='turn-async-fixture';
       await saveRun(workspace,{runId:token,kind:'supervisor.turn',boundarySource:'begin_supervisor_turn',client:input.client,requestId:input.requestId,repo,createdAt:new Date().toISOString()});
       return wrap({workspace,repo,turnToken:token,active:true});
     }
     if(name==='ensure_sprint')return wrap({ok:true});
     if(name==='start_objective')return wrap({task,created:false});
     if(name==='spawn_worker'){
       spawnCalls++;
       await delay(7000);
       return wrap({status:'completed',result:'slow worker completed',workerSessionId:'worker-fixture'});
     }
     throw new Error('UNEXPECTED_ADMIN_TOOL '+name);
   };
   registerSupervisorFacade((name,config,handler)=>handlers.set(name,handler),dispatcher);
   const begin=decode(await handlers.get('work_begin')({client:'antigravity',repo,objectiveKey:'slow-worker',title:'Async worker',goal:'perform a bounded implementation'},{}));
   assert.equal(begin.taskId,task.id);
   const args={...begin.workContext,instruction:'Apply exact bounded cheap change',profile:'cheap'};
   const start=Date.now();
   const simultaneous=await Promise.all([handlers.get('work_implement')(args,{}),handlers.get('work_implement')(args,{})]);
   const accepted=decode(simultaneous[0]);
   assert.equal(decode(simultaneous[1]).operationId,accepted.operationId);
   assert.equal(spawnCalls,1);
   assert.equal(accepted.accepted,true);assert.equal(accepted.state,'running');
   assert.match(accepted.operationId,/^IMPLEMENT-/);assert.deepEqual(accepted.workContext,begin.workContext);
   assert(Date.now()-start<4500,'MCP transport should not wait for worker completion');
   const duplicate=decode(await handlers.get('work_implement')(args,{}));
   assert.equal(duplicate.alreadyRunning,true);assert.equal(duplicate.operationId,accepted.operationId);
   assert.equal(spawnCalls,1);
   const ongoing=decode(await handlers.get('work_status')({workspace,taskId:task.id},{}));
   assert.equal(ongoing.implementationOperation.state,'running');
   assert.equal(ongoing.next.tool,'work_wait');assert.equal(ongoing.next.operationId,accepted.operationId);
   const stillRunning=decode(await handlers.get('work_wait')({workspace,taskId:task.id,operationId:accepted.operationId,timeoutSeconds:1},{}));
   assert.equal(stillRunning.completedWait,false);assert.deepEqual(stillRunning.workContext,begin.workContext);assert.deepEqual(stillRunning.next.required,['workspace','client','requestId','taskId']);
   const wrong=decode(await handlers.get('work_wait')({workspace:workspace+'-invented',taskId:task.id,operationId:accepted.operationId,timeoutSeconds:1},{}));assert.equal(wrong.reason,'work_context_invalid');assert.equal(wrong.workContext,undefined);assert.equal(spawnCalls,1);
   const waited=decode(await handlers.get('work_wait')({workspace,taskId:task.id,operationId:accepted.operationId,timeoutSeconds:12},{}));
   assert.equal(waited.completedWait,true);assert.equal(waited.result.result.result,'slow worker completed');assert.deepEqual(waited.workContext,begin.workContext);
   const recovered=decode(await handlers.get('work_wait')({workspace,taskId:task.id,operationId:accepted.operationId,timeoutSeconds:12},{}));assert.deepEqual(recovered.workContext,begin.workContext);
   const finished=decode(await handlers.get('work_status')({workspace,taskId:task.id},{}));
   assert.equal(finished.implementationOperation.state,'completed');
   assert.equal(finished.implementationOperation.resultSummary.blocked,false);
   assert.ok(finished.implementationOperation.resultArtifactId);
   const repeated=decode(await handlers.get('work_implement')(args,{}));
   assert.equal(repeated.alreadyAccepted,true);
   assert.equal(repeated.operationId,accepted.operationId);
   assert.equal(spawnCalls,1);
   const receipts=await listArtifacts(workspace,'WORK_IMPLEMENT_RESULT',task.id);
   assert.equal(receipts.length,1);
   const newer=decode(await handlers.get('work_begin')({client:'antigravity',repo,objectiveKey:'slow-worker',title:'Async worker',goal:'perform a bounded implementation'},{}));
   assert.notEqual(newer.workContext.requestId,recovered.workContext.requestId);
   const stale=decode(await handlers.get('work_validate')({...recovered.workContext,instruction:'Old diagnostic context must not authorize mutation',parameters:{}},{}));
   assert.equal(stale.reason,'work_context_invalid');assert.equal(spawnCalls,1);

 }finally{await rm(root,{recursive:true,force:true});}
});

test('slow investigation survives request cancellation, deduplicates, and returns durable evidence through work_wait',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-investigate-async-'));
 try{
  const repo=path.join(root,'repo'),workspace=path.join(root,'workspace');await mkdir(repo);await mkdir(workspace);execFileSync('git',['-C',repo,'init','-q']);
  await ensureSprint({workspace,title:'Investigation fixture',projectKey:'INV'});
  const task=await createTask({workspace,repo,title:'Investigate',objectiveKey:'slow-scout',goal:'Read source',acceptanceCriteria:['report evidence']});
  const handlers=new Map();let calls=0,workerSignal;
  const dispatch=async(name,input,extra)=>{
   if(name==='begin_supervisor_turn'){const token='turn-investigate-fixture';await saveRun(workspace,{runId:token,kind:'supervisor.turn',boundarySource:'begin_supervisor_turn',client:input.client,requestId:input.requestId,repo,createdAt:new Date().toISOString()});return wrap({workspace,repo,turnToken:token,active:true});}
   if(name==='ensure_sprint')return wrap({ok:true});if(name==='start_objective')return wrap({task,created:false});
   if(name==='spawn_scout'){calls++;workerSignal=extra.signal;await delay(5500);const pack=await saveEvidencePack(workspace,{taskId:task.id,sessionId:'scout-fixture',model:'fixture',profile:'scout',content:'Source diagnosis',recommendedAction:'stop'});return wrap({evidencePackId:pack.id,result:'Source diagnosis',recommendedAction:'stop'});}
   throw Error('UNEXPECTED '+name);
  };
  registerSupervisorFacade((name,config,handler)=>handlers.set(name,handler),dispatch);
  const begin=decode(await handlers.get('work_begin')({client:'copilot',repo,objectiveKey:'slow-scout',title:'Investigate',goal:'Read source',acceptanceCriteria:['report evidence']},{}));
  const args={...begin.workContext,instruction:'Read source',mode:'scout'},transport=new AbortController();
  const first=decode(await handlers.get('work_investigate')(args,{signal:transport.signal}));assert.equal(first.state,'running');assert.match(first.operationId,/^INVESTIGATE-/);
  transport.abort();assert.equal(workerSignal.aborted,false);
  const duplicate=decode(await handlers.get('work_investigate')(args,{}));assert.equal(duplicate.operationId,first.operationId);assert.equal(calls,1);
  const status=decode(await handlers.get('work_status')({workspace,taskId:task.id},{}));assert.equal(status.next.operationId,first.operationId);
  const waited=decode(await handlers.get('work_wait')({workspace,taskId:task.id,operationId:first.operationId,timeoutSeconds:12},{}));assert.equal(waited.completedWait,true);assert.equal(waited.result.result,'Source diagnosis');
  const durable=decode(await handlers.get('work_wait')({workspace,taskId:task.id,operationId:first.operationId,timeoutSeconds:12},{}));assert.equal(durable.result.evidencePackId,waited.result.evidencePackId);assert.deepEqual(durable.workContext,begin.workContext);assert.deepEqual(waited.workContext,begin.workContext);
  const repeated=decode(await handlers.get('work_investigate')(args,{}));assert.equal(repeated.reused,true);assert.equal(calls,1);assert.equal((await listArtifacts(workspace,'WORK_INVESTIGATE_RESULT',task.id)).length,1);
 }finally{await rm(root,{recursive:true,force:true});}
});

for(const operation of ['work_investigate','work_implement'])test(operation+' preserves late quota denial across waits and blocks another model dispatch',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-late-quota-'));
 try{
  const repo=path.join(root,'repo'),workspace=path.join(root,'workspace');await mkdir(repo);await mkdir(workspace);execFileSync('git',['-C',repo,'init','-q']);
  await ensureSprint({workspace,title:'Quota fixture',projectKey:'QUOTA'});
  const task=await createTask({workspace,repo,title:'Quota',objectiveKey:'late-quota',goal:'Implement bounded change',acceptanceCriteria:['change works']});
  await saveEvidencePack(workspace,{taskId:task.id,sessionId:'prior-scout',model:'fixture',profile:'scout',content:'Bounded change',recommendedAction:'cheap',implementationProfile:'cheap'});
  const handlers=new Map();let calls=0;
  const dispatch=async(name,input)=>{
   if(name==='begin_supervisor_turn'){const token='turn-quota-fixture';await saveRun(workspace,{runId:token,kind:'supervisor.turn',boundarySource:'begin_supervisor_turn',client:input.client,requestId:input.requestId,repo,createdAt:new Date().toISOString()});return wrap({workspace,repo,turnToken:token,active:true});}
   if(name==='ensure_sprint')return wrap({ok:true});if(name==='start_objective')return wrap({task,created:false});
   if(['spawn_scout','spawn_worker'].includes(name)){calls++;await delay(3500);throw Object.assign(Error('You have exceeded your monthly quota (fixture)'),{code:'quota_exceeded'});}
   throw Error('UNEXPECTED '+name);
  };
  registerSupervisorFacade((name,config,handler)=>handlers.set(name,handler),dispatch);
  const begin=decode(await handlers.get('work_begin')({client:'copilot',repo,objectiveKey:'late-quota',title:'Quota',goal:'Implement bounded change'},{}));
  const args={...begin.workContext,instruction:'Implement bounded change',...(operation==='work_implement'?{profile:'cheap'}:{mode:'scout'})};
  const first=decode(await handlers.get(operation)(args,{}));assert.equal(first.state,'running');
  for(let n=0;n<2;n++){const result=decode(await handlers.get('work_wait')({workspace,taskId:task.id,operationId:first.operationId,timeoutSeconds:12},{}));assert.equal(result.reason,'model_quota_exhausted');assert.equal(result.next.noAutomaticRetry,true);assert.equal(result.blocked,true);}
  for(const tool of ['work_investigate','work_implement','work_validate']){const result=decode(await handlers.get(tool)({...args,instruction:'Different text must not bypass quota',parameters:{}},{}));assert.equal(result.reason,'model_quota_exhausted');assert.equal(result.reusedFailure,true);}
  assert.equal(calls,1);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('a second request during an in-flight implementation never receives the first request context',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-v711-contest-'));
 try{
   const repo=path.join(root,'repo'),workspace=path.join(root,'workspace');
   await mkdir(repo);await mkdir(workspace);
   execFileSync('git',['-C',repo,'init','-q']);
   await writeFile(path.join(repo,'main.ts'),'export const ok=true;\n');
   await ensureSprint({workspace,title:'Async contest fixture',projectKey:'ASYNC'});
   const task=await createTask({workspace,repo,title:'Async worker',objectiveKey:'slow-worker',goal:'perform a bounded implementation',acceptanceCriteria:['edit source']});
   await saveEvidencePack(workspace,{taskId:task.id,sessionId:'scout-fixture',model:'fixture',profile:'scout',content:'Cheap bounded change required',recommendedAction:'cheap',implementationProfile:'cheap'});
   let spawnCalls=0;
   const handlers=new Map();
   const dispatcher=async(name,input)=>{
     if(name==='begin_supervisor_turn'){
       const token='turn-contest-fixture';
       await saveRun(workspace,{runId:token,kind:'supervisor.turn',boundarySource:'begin_supervisor_turn',client:input.client,requestId:input.requestId,repo,createdAt:new Date().toISOString()});
       return wrap({workspace,repo,turnToken:token,active:true});
     }
     if(name==='ensure_sprint')return wrap({ok:true});
     if(name==='start_objective')return wrap({task,created:false});
     if(name==='spawn_worker'){
       spawnCalls++;
       await delay(7000);
       return wrap({status:'completed',result:'contest worker completed',workerSessionId:'worker-fixture'});
     }
     throw new Error('UNEXPECTED_ADMIN_TOOL '+name);
   };
   registerSupervisorFacade((name,config,handler)=>handlers.set(name,handler),dispatcher);
   const begin=decode(await handlers.get('work_begin')({client:'antigravity',repo,objectiveKey:'slow-worker',title:'Async worker',goal:'perform a bounded implementation'},{}));
   const instruction='Apply exact bounded cheap change';
   const accepted=decode(await handlers.get('work_implement')({...begin.workContext,instruction,profile:'cheap'},{}));
   assert.equal(accepted.state,'running');
   const rebound=decode(await handlers.get('work_begin')({client:'antigravity',repo,objectiveKey:'slow-worker',title:'Async worker',goal:'perform a bounded implementation'},{}));
   assert.notEqual(rebound.workContext.requestId,begin.workContext.requestId);
   const contested=decode(await handlers.get('work_implement')({...rebound.workContext,instruction,profile:'cheap'},{}));
   // The original request's context must never leak into a different request's reply.
   assert.notEqual(contested.workContext?.requestId,begin.workContext.requestId);
   if(contested.alreadyRunning)assert.deepEqual(contested.workContext,rebound.workContext);
   assert.equal(spawnCalls,1);
   for(let i=0;i<60;i++){const status=decode(await handlers.get('work_status')({workspace,taskId:task.id},{}));if(status.implementationOperation?.state!=='running')break;await delay(250);}
   assert.equal(spawnCalls,1);
 }finally{await rm(root,{recursive:true,force:true});}
});
