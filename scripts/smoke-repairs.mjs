import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,chmod,symlink} from 'node:fs/promises';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {launchMcp} from './testing/mcp-client.mjs';
import {trustedProgram,enforceCommandPolicy} from '../dist/commandpolicy.js';
import {protectedExec} from '../dist/workerexec.js';
import {withStateLock} from '../dist/state-lock.js';
import {processIdentity,ownerActivity,workerRecovery} from '../dist/worker-lifecycle.js';
import {facadeFinalizationFailure,facadeCoverageStatus} from '../dist/supervisor-facade.js';
import {upsertWorker,updateTask,statePaths,saveRun,listWorkers} from '../dist/state.js';
const root=fileURLToPath(new URL('..',import.meta.url));
const git=(repo,...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
async function fixture(fn){const dir=await mkdtemp(path.join(os.tmpdir(),'orch-repairs-'));try{return await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}}

test('generic sandbox resolves cwd wrappers, virtualenv and mounted toolchains',()=>fixture(async dir=>{
  const repo=path.join(dir,'repo'),support=path.join(dir,'toolchain');await mkdir(repo);await mkdir(support);await mkdir(path.join(repo,'module'));
  git(repo,'init','-q');git(support,'init','-q');
  await writeFile(path.join(repo,'module','gradlew'),'#!/bin/sh\nprintf toolchain-ok');await chmod(path.join(repo,'module','gradlew'),0o755);
  await symlink('/usr/bin/python3',path.join(repo,'module','python'));
  await writeFile(path.join(support,'custom-builder'),'#!/bin/sh\nprintf support-ok');await chmod(path.join(support,'custom-builder'),0o755);
  const caps={sandboxMode:'implementation',supportRoots:[path.join(support,'custom-builder')]};
  assert.equal(trustedProgram('./gradlew',repo,'implementation','module'),path.join(repo,'module','gradlew'));
  assert.equal(trustedProgram('./python',repo,'implementation','module'),path.join(repo,'module','python'));
  for(const [program,args,cwd,expected]of [['./gradlew',[],'module','toolchain-ok'],['./python',['-c','print("python-ok")'],'module','python-ok'],[path.join(support,'custom-builder'),[],'.','support-ok'],['sh',['-c','printf shell-ok'],'.','shell-ok']]){
    const result=await protectedExec(repo,program,args,cwd,15000,caps);assert.equal(result.exitCode,0,result.stderr);assert.equal(result.stdout.trim(),expected);
  }
  await symlink('/tmp',path.join(repo,'escape'));await writeFile(path.join(dir,'outside'),'#!/bin/sh\ntrue');
  assert.throws(()=>trustedProgram('../outside',repo,'implementation'),/outside mounted/);
  assert.throws(()=>enforceCommandPolicy('sh',['-c','true'],{sandboxMode:'implementation',executionPolicy:{runBuild:false}}),/DENIED/);
  assert.throws(()=>trustedProgram('./module/gradlew',repo),/DENIED/);
}));

test('cross-process execution lock excludes races and releases after process death',()=>fixture(async dir=>{
  const module=new URL('../dist/state-lock.js',import.meta.url).href;
  const child=spawn(process.execPath,['--input-type=module','-e',`import {withStateLock} from ${JSON.stringify(module)}; await withStateLock(${JSON.stringify(dir)},'task',async()=>{console.log('held');await new Promise(()=>{});});`],{stdio:['ignore','pipe','pipe']});
  try{await once(child.stdout,'data');await assert.rejects(withStateLock(dir,'task',async()=>true,0),/IN_PROGRESS/);const exited=once(child,'exit');child.kill('SIGKILL');await exited;assert.equal(await withStateLock(dir,'task',async()=>42),42);}finally{child.kill('SIGKILL');}
}));

test('worker recovery needs exact terminal evidence and dead owner; legacy and active owners block',()=>{
  const owner=processIdentity();assert.equal(ownerActivity(owner),'alive');assert.equal(ownerActivity(), 'unknown');
  const worker={sessionId:'old',taskId:'task',status:'running',updatedAt:'2026-01-01T00:00:00Z',lastRunId:'run',ownerProcess:owner};
  const run={sessionId:'old',taskId:'task',runId:'run',kind:'worker.spawn',finishedAt:'2026-01-01T00:01:00Z'};
  assert.equal(workerRecovery(worker,[run],false).recoverable,false);
  assert.equal(workerRecovery({...worker,ownerProcess:undefined},[run],false).recoverable,false);
  const dead={...worker,ownerProcess:{...owner,startTicks:'0'}};
  assert.equal(workerRecovery(dead,[run],false).recoverable,true);
  assert.equal(workerRecovery(dead,[{...run,runId:'different'}],false).recoverable,false);
  assert.equal(workerRecovery(dead,[run],true).recoverable,false);
  assert.equal(workerRecovery({...dead,ownerProcess:{...owner,host:'another-host'}},[run],false).recoverable,false);
  assert.equal(ownerActivity({...owner,machineId:'another-machine'}),'unknown');
  assert.equal(ownerActivity({...owner,machineId:undefined}),'unknown');
  assert.equal(ownerActivity({...owner,startTicks:'invalid'}),'unknown');
  for(const mismatch of [{sessionId:'other'},{taskId:'other'},{kind:'supervisor.facade.call'},{finishedAt:'2025-01-01T00:00:00Z'},{finishedAt:'invalid'}]){
    assert.equal(workerRecovery(dead,[{...run,...mismatch}],false).recoverable,false,JSON.stringify(mismatch));
  }
});

test('independent processes initialize and update one worker registry without losing records',()=>fixture(async dir=>{
  const module=new URL('../dist/state.js',import.meta.url).href;
  const exits=Array.from({length:4},(_,processIndex)=>{
    const program=`import {ensureStateDirs,upsertWorker} from ${JSON.stringify(module)}; const workspace=${JSON.stringify(dir)}; await Promise.all(Array.from({length:8},()=>ensureStateDirs(workspace))); for(let i=0;i<8;i++)await upsertWorker(workspace,{sessionId:${JSON.stringify(String(processIndex))}+'-'+i,status:'completed',model:'fixture',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});`;
    const child=spawn(process.execPath,['--input-type=module','-e',program],{stdio:['ignore','ignore','pipe']});
    let stderr='';child.stderr.on('data',chunk=>{stderr+=chunk;});
    return once(child,'exit').then(([code])=>assert.equal(code,0,stderr));
  });
  await Promise.all(exits);
  assert.equal(new Set((await listWorkers(dir)).map(worker=>worker.sessionId)).size,32);
}));

test('publication errors preserve proof and route to the actual blocker',()=>{
  assert.equal(facadeFinalizationFailure('Cannot finalize while workers are still running: old').next.tool,'work_status');
  assert.equal(facadeFinalizationFailure('Cannot finalize with pending task decisions: DEC-1').next.tool,'work_status');
  assert.equal(facadeFinalizationFailure('FINAL_COVERAGE_INCOMPLETE: criterion').next.tool,'work_validate');
  assert.equal(facadeFinalizationFailure('disk unavailable').next.tool,'work_status');
});

test('real MCP advertises Git bounds, exposes historical workers and commits/pushes to local bare remote',()=>fixture(async dir=>{
  const repo=path.join(dir,'repo'),remote=path.join(dir,'remote.git');let workspace=path.join(dir,'state');await mkdir(repo);await mkdir(workspace);
  git(repo,'init','-q','-b','main');git(repo,'config','user.name','Sandbox');git(repo,'config','user.email','sandbox@localhost');
  await writeFile(path.join(repo,'value.txt'),'one\n');git(repo,'add','value.txt');git(repo,'commit','-qm','fixture');
  execFileSync('git',['init','--bare','-q',remote]);git(repo,'remote','add','origin',remote);git(repo,'push','-q','origin','main');
  const client=launchMcp(process.execPath,[path.join(root,'bin/mcp-launcher.mjs')],{cwd:repo,env:{...process.env,ORCHESTRATOR_SESSION_CWD:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_SPRINTS_ROOT:path.join(dir,'sprints'),ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_API_SURFACE:'supervisor',ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(dir,'diagnostics')}});
  try{
    await client.initialize();const tools=(await client.rpc('tools/list',{})).tools;
    const schema=tools.find(t=>t.name==='work_git').inputSchema;
    assert.match(JSON.stringify(schema),/expectedHead/);assert.match(JSON.stringify(schema),/operations/);assert.match(JSON.stringify(schema),/expectedCommit/);
    const begin=await client.call('work_begin',{client:'codex',repo,objectiveKey:'git-sandbox',title:'Git sandbox',goal:'Commit exact fixture change',acceptanceCriteria:['Only the exact fixture change is committed and pushed to the disposable remote']});let context=begin.workContext;workspace=context.workspace;
    await writeFile(path.join(repo,'value.txt'),'two\n');
    const status=await client.call('work_git',{...context,action:'status'});assert.equal(status.truncated,undefined);assert.equal(status.changes[0].path,'value.txt');assert.equal(status.worktreeBlobs,undefined);
    const missing=await client.call('work_git',{...context,action:'bundle'});assert.equal(missing.reason,'work_arguments_required');assert(missing.parameterSchema.properties.operations);
    const bundle=await client.call('work_git',{...context,action:'bundle',parameters:{expiresAt:new Date(Date.now()+60000).toISOString(),operations:[{key:'commit',kind:'commit',bounds:{repo,expectedHead:status.head,message:'fixture repaired',paths:['value.txt']}},{key:'push',kind:'push',bounds:{repo,remote:'origin',branch:'main',expectedCommit:'$commit:commit'}}]}});
    assert(bundle.bundleId,JSON.stringify(bundle));
    // A second fixture user message supplies explicit authorization for this exact bundle.
    context=(await client.call('work_begin',{client:'codex',repo,resumeTaskId:context.taskId})).workContext;
    const confirm=await client.call('work_git',{...context,action:'confirm',parameters:{bundleId:bundle.bundleId,answer:'yes',freshUserReply:true}});assert.equal(confirm.status,'approved');
    const prepared=await client.call('work_git',{...context,action:'prepare',parameters:{bundleId:bundle.bundleId,operationKey:'commit',expectedHead:status.head,message:'fixture repaired',paths:['value.txt']}});assert(prepared.prepareId,JSON.stringify(prepared));
    const commit=await client.call('work_git',{...context,action:'commit',parameters:{prepareId:prepared.prepareId}});assert.equal(commit.commit,git(repo,'rev-parse','HEAD'));
    const push=await client.call('work_git',{...context,action:'push',parameters:{bundleId:bundle.bundleId,operationKey:'push',remote:'origin',branch:'main',expectedCommit:commit.commit}});assert.equal(push.blocked,undefined,JSON.stringify(push));assert.equal(git(remote,'rev-parse','refs/heads/main'),commit.commit);
    await updateTask({workspace,id:context.taskId,status:'completed'});
    const resumed=await client.call('work_begin',{client:'codex',repo,resumeTaskId:context.taskId,purpose:'git'});assert.equal(resumed.resumed,true);context=resumed.workContext;
    const now=new Date().toISOString();
    for(const [sessionId,status,role]of [['historical','running','implementation'],['latest','completed','validator']]){
      await upsertWorker(workspace,{sessionId,status,role,taskId:context.taskId,repo,model:'fixture',createdAt:now,updatedAt:now,ownerInstanceId:'other'});
      await updateTask({workspace,id:context.taskId,workerSessionId:sessionId});
    }
    let current=await client.call('work_status',{workspace,taskId:context.taskId});
    if(current.truncated)current=JSON.parse((await client.call('work_status',{workspace,taskId:context.taskId,artifactId:current.resultArtifactId,limit:2500})).content??'null');
    assert.equal(current.blockingWorkers[0].worker.sessionId,'historical');
    const wait=await client.call('work_wait',{workspace,taskId:context.taskId,sessionId:'historical'});assert.equal(wait.sessionId,'historical');assert.equal(wait.completedWait,undefined);
    const unknown=await client.call('work_wait',{workspace,taskId:context.taskId,sessionId:'not-this-task'});assert.equal(unknown.reason,'work_worker_invalid');
    const reconciled=await client.call('work_decide',{...context,action:'reconcile',parameters:{}});assert.equal(reconciled.blocked,true);assert.equal(reconciled.blockers[0].reason,'owner_process_alive');
    // Simulate a durable terminal run with a verifiably exited process identity.
    const file=statePaths(workspace).workers,registry=JSON.parse(await readFile(file,'utf8'));
    const historical=registry.workers.find(w=>w.sessionId==='historical');historical.ownerProcess.startTicks='0';historical.lastRunId='terminal-fixture';
    await writeFile(file,JSON.stringify(registry));
    await saveRun(workspace,{runId:'terminal-fixture',kind:'worker.spawn',taskId:context.taskId,sessionId:'historical',finishedAt:new Date().toISOString()});
    const recovered=await client.call('work_decide',{...context,action:'reconcile',parameters:{}});assert.deepEqual(recovered.reconciled,['historical']);assert.equal(recovered.blocked,false);
    const retired=(await listWorkers(workspace)).find(worker=>worker.sessionId==='historical');assert.equal(retired.status,'failed');assert.equal(retired.updatedAt,now);
    assert.match(await readFile(statePaths(workspace).taskEvents,'utf8'),/workers\.reconciled/);
    const again=await client.call('work_decide',{...context,action:'reconcile',parameters:{}});assert.deepEqual(again.reconciled,[]);

  }finally{await client.close();}
}));


test('FINAL readiness rejects invented deferral authority before publication',()=>fixture(async workspace=>{
  const task={id:'TASK-1',requirementVersion:1,acceptanceCriteria:['check'],requirementItems:[]};
  const validation={recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'check',status:'deferred',reason:'publication pending',evidence:'not observed',deferralAuthority:'BLOCKER_PACK_JSON of this response'}]}};
  const state=await facadeCoverageStatus(workspace,task,validation);
  assert.equal(state.ready,false);assert.equal(state.reason,'unauthorized_deferral');
  assert.equal((await facadeCoverageStatus(workspace,task,{...validation,finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'check',status:'pass',evidence:'PROCESS_RESULT'}]}})).ready,true);
}));
