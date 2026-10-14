import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { registerSupervisorFacade } from '../dist/supervisor-facade.js';
import { ensureSprint, createTask } from '../dist/state.js';
import { setAppMode, assertAppModeAllows } from '../dist/app-mode.js';

const decode=result=>JSON.parse(result.content[0].text);
// What the facade receives when the supervisor sends no workContext: each missing field becomes a sentinel.
const missing=field=>`__WORK_CONTEXT_MISSING_${field}__`;
const noContext={workspace:missing('workspace'),client:missing('client'),requestId:missing('requestId'),taskId:missing('taskId')};

async function fixture(fn){
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-v76-facade-'));
  try{
    const repo=path.join(root,'repo'),workspace=path.join(root,'state');
    await mkdir(path.join(repo,'src'),{recursive:true});await mkdir(workspace);
    execFileSync('git',['-C',repo,'init','-q']);
    await writeFile(path.join(repo,'src/a.txt'),'one\n');
    execFileSync('git',['-C',repo,'add','-A']);
    execFileSync('git',['-C',repo,'-c','user.email=t@t','-c','user.name=t','commit','-qm','init']);
    await writeFile(path.join(repo,'src/a.txt'),'one changed\n');
    await ensureSprint({workspace,title:'v7.6 fixture',projectKey:'V76'});
    const task=await createTask({workspace,repo,title:'Plan',objectiveKey:'v76',goal:'Read git without a task',acceptanceCriteria:['reads work']});
    const handlers=new Map();
    const dispatcher=async(name)=>{throw new Error('UNEXPECTED_ADMIN_TOOL '+name);};
    // Every call goes through the schema the MCP SDK would apply, so defaults and validation are real.
    registerSupervisorFacade((name,config,handler)=>handlers.set(name,async(input,extra)=>handler(config.inputSchema.parse(input),extra)),dispatcher,undefined,undefined);
    await fn({root,repo,workspace,task,handlers});
  }finally{await rm(root,{recursive:true,force:true});}
}

test('work_git diff without workContext reads a named repository root read-only',async()=>{
  await fixture(async({repo,handlers})=>{
    const out=decode(await handlers.get('work_git')({...noContext,action:'diff',parameters:{repo,nameOnly:true}},{}));
    assert.equal(out.readOnly,true);
    assert.match(out.content,/^src\/a\.txt$/m);
  });
});

test('work_git status without workContext reports the branch line',async()=>{
  await fixture(async({repo,handlers})=>{
    const out=decode(await handlers.get('work_git')({...noContext,action:'status',parameters:{repo}},{}));
    assert.equal(out.action,'status');
    assert.match(out.content,/^## /m);
    assert.match(out.content,/src\/a\.txt/);
  });
});

test('a mutating Git action without workContext is still blocked',async()=>{
  await fixture(async({repo,handlers})=>{
    const out=decode(await handlers.get('work_git')({...noContext,action:'commit',parameters:{repo}},{}));
    assert.equal(out.reason,'work_context_required');
  });
});

test('a context-less read without repo is still blocked, and a subdirectory is refused',async()=>{
  await fixture(async({repo,handlers})=>{
    const noRepo=decode(await handlers.get('work_git')({...noContext,action:'status'},{}));
    assert.equal(noRepo.reason,'work_context_required');
    const sub=decode(await handlers.get('work_git')({...noContext,action:'diff',parameters:{repo:path.join(repo,'src')}},{}));
    assert.equal(sub.reason,'repo_path_not_git');
  });
});

test('plan mode allows read-only Scout but keeps the planner mode blocked',async()=>{
  await fixture(async({workspace,task})=>{
    await setAppMode(workspace,task.id,'plan','Plan only','request-plan','fixture');
    await assertAppModeAllows(workspace,task.id,'work_investigate','scout');
    await assertAppModeAllows(workspace,task.id,'work_investigate','auto');
    await assert.rejects(assertAppModeAllows(workspace,task.id,'work_investigate','planner'),error=>/APP_PLAN_READ_ONLY/.test(error.message));
    await assert.rejects(assertAppModeAllows(workspace,task.id,'work_investigate',undefined),error=>/APP_PLAN_READ_ONLY/.test(error.message));
  });
});
