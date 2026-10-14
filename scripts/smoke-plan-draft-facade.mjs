import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { registerSupervisorFacade } from '../dist/supervisor-facade.js';
import { ensureSprint, createTask, saveRun, listRuns } from '../dist/state.js';
import { aggregateSupervisorFacade } from '../dist/trace.js';
import { setAppMode } from '../dist/app-mode.js';
import { draftAppPlan } from '../dist/app-plan.js';
import { listArtifacts } from '../dist/artifacts.js';

const decode=result=>JSON.parse(result.content[0].text);
const wrap=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const SPEC='Users filter records by status and text. Show a Spanish empty state.';
function planFor(sourceId){
  return {objective:'Dashboard',outOfScope:[],
    requirements:[{id:'R1',text:'Filter records',sources:[sourceId]}],
    phases:[{id:'P1',title:'Filter',details:'Pure module',dependsOn:[],requirementIds:['R1'],validation:['Unit tests pass']}],
    decisions:[],risks:[],openQuestions:[]};
}
// Builds a facade with the real drafting pipeline behind it; `delayMs` simulates a slow drafter.
async function facade({delayMs=0,drafter,withDrafter=true}={}){
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-plandraft-facade-'));
  const repo=path.join(root,'repo'),workspace=path.join(root,'state');
  await mkdir(repo);await mkdir(workspace);
  execFileSync('git',['-C',repo,'init','-q']);
  await writeFile(path.join(repo,'spec.md'),SPEC);
  await ensureSprint({workspace,title:'Plan draft fixture',projectKey:'PLAN'});
  const task=await createTask({workspace,repo,title:'Plan',objectiveKey:'plan-draft',goal:'Plan a dashboard',acceptanceCriteria:['plan saved']});
  const handlers=new Map(),schemas=new Map();
  const dispatcher=async(name,input)=>{
    if(name==='begin_supervisor_turn'){
      const token='turn-plandraft-fixture';
      await saveRun(workspace,{runId:token,kind:'supervisor.turn',boundarySource:'begin_supervisor_turn',client:input.client,requestId:input.requestId,repo,createdAt:new Date().toISOString()});
      return wrap({workspace,repo,turnToken:token,active:true});
    }
    if(name==='ensure_sprint')return wrap({ok:true});
    if(name==='start_objective')return wrap({task,created:false});
    throw new Error('UNEXPECTED_ADMIN_TOOL '+name);
  };
  const defaultDrafter=async input=>{
    if(delayMs)await delay(delayMs);
    const src=(await listArtifacts(input.workspace,'APP_PLAN_SOURCE',input.taskId))[0];
    return draftAppPlan({...input,runTurn:async()=>'APP_PLAN_JSON: '+JSON.stringify(planFor(src.artifactId))});
  };
  registerSupervisorFacade((name,config,handler)=>{handlers.set(name,handler);schemas.set(name,config.inputSchema);},dispatcher,undefined,withDrafter?(drafter??defaultDrafter):undefined);
  const begin=decode(await handlers.get('work_begin')({client:'antigravity',repo,objectiveKey:'plan-draft',title:'Plan',goal:'Plan a dashboard'},{}));
  await setAppMode(workspace,task.id,'plan','Plan only','request-plan','fixture');
  const ctx={...begin.workContext};
  const cleanup=()=>rm(root,{recursive:true,force:true});
  return {handlers,schemas,workspace,ctx,taskId:task.id,cleanup};
}
async function importSource(f){
  const imported=decode(await f.handlers.get('work_plan')({...f.ctx,action:'import',sources:[{name:'spec',path:'spec.md'}]},{}));
  return imported.sources[0].artifactId;
}

test('a fast draft completes inline and its reviewed draft saves without any supervisor read',async()=>{
  const f=await facade();
  try{
    await importSource(f);
    const started=decode(await f.handlers.get('work_plan')({...f.ctx,action:'draft'},{}));
    assert.equal(started.state,'completed');assert.match(started.draftArtifactId,/^ART-/);
    assert.equal(started.next.action,'save');
    const saved=decode(await f.handlers.get('work_plan')({...f.ctx,action:'save',draftArtifactId:started.draftArtifactId},{}));
    assert.equal(saved.implementationAuthorized,false);assert.equal(saved.appMode,'plan');
  }finally{await f.cleanup();}
});

test('a slow draft returns an operation and work_wait with the DRAFT prefix delivers the result',async()=>{
  const f=await facade({delayMs:4000});
  try{
    await importSource(f);
    const started=decode(await f.handlers.get('work_plan')({...f.ctx,action:'draft'},{}));
    assert.equal(started.state,'running');assert.match(started.operationId,/^DRAFT-/);
    const again=decode(await f.handlers.get('work_plan')({...f.ctx,action:'draft'},{}));
    assert.equal(again.alreadyRunning,true);assert.equal(again.operationId,started.operationId);
    let waited;for(let i=0;i<8;i++){waited=decode(await f.handlers.get('work_wait')({...f.ctx,operationId:started.operationId,timeoutSeconds:3},{}));if(waited.completedWait)break;}
    assert.equal(waited.completedWait,true);assert.equal(waited.outcome,'completed');assert.match(waited.draftArtifactId,/^ART-/);
  }finally{await f.cleanup();}
});

test('a drafter refusal is reported as a blocked result with its stable code',async()=>{
  const f=await facade({drafter:async()=>{throw Object.assign(new Error('DRAFT_IMAGE_SOURCE_UNSUPPORTED: no'),{code:'DRAFT_IMAGE_SOURCE_UNSUPPORTED',sourceIds:['ART-x']});}});
  try{
    await importSource(f);
    const blocked=decode(await f.handlers.get('work_plan')({...f.ctx,action:'draft'},{}));
    assert.equal(blocked.blocked,true);assert.equal(blocked.reason,'DRAFT_IMAGE_SOURCE_UNSUPPORTED');
  }finally{await f.cleanup();}
});

test('without a drafter the facade says so instead of failing silently',async()=>{
  const f=await facade({withDrafter:false});
  try{
    const reply=decode(await f.handlers.get('work_plan')({...f.ctx,action:'draft'},{}));
    assert.equal(reply.reason,'plan_draft_unavailable');
  }finally{await f.cleanup();}
});

test('a completed draft can be reviewed through work_plan read without becoming a source delivery',async()=>{
  const f=await facade();
  try{
    await importSource(f);
    const started=decode(await f.handlers.get('work_plan')({...f.ctx,action:'draft'},{}));
    const review=decode(await f.handlers.get('work_plan')({...f.ctx,action:'read',artifactId:started.draftArtifactId,offset:0,limit:12000},{}));
    assert.equal(review.review,true);assert.equal(review.kind,"WORK_PLAN_DRAFT");assert.equal(review.implementationAuthorized,false);
    assert.match(review.content,/^## Requirements$/m);assert.match(review.content,/^## Phases$/m);
    assert.equal((review.content.match(/\(sources: /g)??[]).length,1);assert.equal(review.nextOffset??null,null);
  }finally{await f.cleanup();}
});

test('work_status reports the latest draft operation with its outcome and next step',async()=>{
  const f=await facade();
  try{
    await importSource(f);
    const started=decode(await f.handlers.get('work_plan')({...f.ctx,action:'draft'},{}));
    const status=decode(await f.handlers.get('work_status')({...f.ctx},{}));
    assert.equal(status.planDraftOperation.operationId,started.operationId);
    assert.equal(status.planDraftOperation.state,'completed');
    assert.equal(status.planDraftOperation.draftArtifactId,started.draftArtifactId);
    assert.deepEqual(status.planDraftOperation.next,{tool:'work_plan',action:'save',draftArtifactId:started.draftArtifactId});
  }finally{await f.cleanup();}
});

test('an invalid import batch is refused as a whole, names the bad path, and is counted as a missing path',async()=>{
  const f=await facade({withDrafter:false});
  try{
    // Parse through the registered schema, as the MCP SDK does, so the call shape is the real one.
    const input=f.schemas.get('work_plan').parse({...f.ctx,action:'import',sources:[{name:'spec',path:'spec.md'},{name:'bad',path:'specs/missing.md'}]});
    await assert.rejects(f.handlers.get('work_plan')(input,{}),error=>/APP_PLAN_IMPORT_INVALID/.test(error.message)&&error.message.includes('specs/missing.md'));
    assert.equal((await listArtifacts(f.workspace,'APP_PLAN_SOURCE',f.taskId)).length,0,'the valid file of a refused batch is not saved either');
    const runs=(await listRuns(f.workspace)).filter(r=>r.kind==='supervisor.facade.call'&&r.tool==='work_plan');
    assert.equal(aggregateSupervisorFacade(runs).pathNotFound,1);
  }finally{await f.cleanup();}
});
