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
       await delay(5500);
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
   assert.match(accepted.operationId,/^IMPLEMENT-/);
   assert(Date.now()-start<4500,'MCP transport should not wait for worker completion');
   const duplicate=decode(await handlers.get('work_implement')(args,{}));
   assert.equal(duplicate.alreadyRunning,true);assert.equal(duplicate.operationId,accepted.operationId);
   assert.equal(spawnCalls,1);
   const ongoing=decode(await handlers.get('work_status')({workspace,taskId:task.id},{}));
   assert.equal(ongoing.implementationOperation.state,'running');
   assert.equal(ongoing.next.tool,'work_wait');assert.equal(ongoing.next.operationId,accepted.operationId);
   const waited=decode(await handlers.get('work_wait')({workspace,taskId:task.id,operationId:accepted.operationId,timeoutSeconds:12},{}));
   assert.equal(waited.completedWait,true);assert.equal(waited.result.result.result,'slow worker completed');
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
 }finally{await rm(root,{recursive:true,force:true});}
});
