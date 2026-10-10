import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ensureSprint, createTask, listWorkers, listRuns, upsertWorker, loadTask} from '../dist/state.js';
import {prepareWorkerSession} from '../dist/worker-startup.js';
import {launchMcp} from './testing/mcp-client.mjs';

test('preparation failure records unknown credits and preserves unrelated live workers', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-startup-state-'));
  try {
    await ensureSprint({workspace:root,title:'Startup fixture',projectKey:'STARTUP'});
    const task=await createTask({workspace:root,title:'Bounded fixture',goal:'Inspect fixture'});
    const now=new Date().toISOString();
    const worker={taskId:task.id,repo:root,role:'implementation',profile:'cheap',model:'mai-code-1.1-flash',status:'running',createdAt:now,updatedAt:now,lastCredits:0,lastRunId:'startup-run'};
    await upsertWorker(root,{...worker,sessionId:'startup'});
    await upsertWorker(root,{...worker,sessionId:'other-active',lastRunId:'unrelated-run'});
    const error=Error('quota_exceeded: allocation rejected');
    await assert.rejects(prepareWorkerSession({workspace:root,taskId:task.id,sessionId:'startup',runId:'startup-run',kind:'worker.spawn'},async()=>{throw error;}),e=>e===error);
    const workers=await listWorkers(root);
    assert.equal(workers.find(w=>w.sessionId==='startup').status,'failed');
    assert.equal(workers.find(w=>w.sessionId==='other-active').status,'running');
    const run=(await listRuns(root)).find(r=>r.runId==='startup-run');
    assert.equal(run.error,error.message);assert.equal(run.aiCredits,null);assert.equal(run.creditsObserved,false);
    assert.match((await loadTask(root,task.id)).latestResult,/before first turn/);
    // A mismatched reservation is never changed by this setup wrapper.
    await assert.rejects(prepareWorkerSession({workspace:root,taskId:task.id,sessionId:'other-active',runId:'wrong-run',kind:'worker.spawn'},async()=>{throw error;}));
    assert.equal((await listWorkers(root)).find(w=>w.sessionId==='other-active').status,'running');
  } finally {await rm(root,{recursive:true,force:true});}
});

test('SDK allocation failures across scout, validator, writer and implementation leave no orphan running records', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-startup-stdio-')),repo=path.join(root,'repo'),workspace=path.join(root,'state');
  await mkdir(repo);execFileSync('git',['init','-q',repo]);
  execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','--allow-empty','-qm','fixture']);
  const models=path.join(root,'models.json');
  await writeFile(models,JSON.stringify({modelPreset:'standard_pro_plus',profiles:Object.fromEntries(['scout','validator','writer','cheap'].map(p=>[p,{model:'fixture-model',maxAiCredits:30,targetAiCredits:p==='cheap'?12:3}]))}));
  const server=path.join(root,'server.mjs');
  await writeFile(server,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};import {buildServer} from ${JSON.stringify(pathToFileURL(path.resolve('dist/index.js')).href)};serveStdio(()=>buildServer({surface:'admin',getClient:async()=>({createSession:async()=>{throw Error('SDK_CREATE_FAILURE: rejected before first model turn')}})}));`);
  const client=launchMcp(process.execPath,[server],{cwd:repo,env:{...process.env,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_SPRINTS_ROOT:root,ORCHESTRATOR_MODELS_CONFIG:models,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(root,'logs')}});
  try {
    await client.initialize();
    let durableWorkspace;
    for(const [tool,role,fields] of [
      ['spawn_scout','scout',{question:'Inspect the isolated fixture'}],
      ['spawn_validator','validator',{instruction:'Observe SDK allocation rejection only',allowWithoutEvidenceReason:'New isolated SDK allocation regression with no implementation or claimed product test execution'}],
      ['spawn_writer','writer',{instruction:'Prepare isolated documentation fixture',allowedPaths:['notes.md']}],
      ['spawn_worker','implementation',{task:'Prepare isolated fixture',currentUserRequestedImplementation:true}],
    ]) {
      const turn=await client.call('begin_supervisor_turn',{client:'fixture',repoHint:repo,requestId:'startup-'+role});
      durableWorkspace=turn.workspace;assert.equal(path.dirname(durableWorkspace),root);
      await ensureSprint({workspace:durableWorkspace,title:'SDK startup regression',projectKey:'STARTUP'});
      const task=await createTask({workspace:durableWorkspace,repo,title:'Startup '+role,objectiveKey:'startup-'+role,goal:'Bounded isolated fixture',acceptanceCriteria:['The fixture records SDK startup rejection']});
      await assert.rejects(client.call(tool,{workspace:durableWorkspace,repo,taskId:task.id,objectiveKey:task.objectiveKey,client:'fixture',turnToken:turn.turnToken,...fields}),/SDK_CREATE_FAILURE/);
      const worker=(await listWorkers(durableWorkspace)).find(w=>w.taskId===task.id);
      assert.ok(worker,tool+' did not reach tested SDK allocation');assert.equal(worker.status,'failed');
      assert.equal(worker.startupFailure.phase,'before_first_turn');
      const run=(await listRuns(durableWorkspace)).find(r=>r.runId===worker.lastRunId);
      assert.equal(run.aiCredits,null);assert.equal(run.creditsObserved,false);assert.match(run.error,/SDK_CREATE_FAILURE/);
    }
    assert.equal((await listWorkers(durableWorkspace)).filter(w=>w.status==='running').length,0);
  } finally {await client.close();await rm(root,{recursive:true,force:true});}
});
