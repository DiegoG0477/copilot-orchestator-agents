import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, mkdir, symlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { ensureSprint, createTask, updateTask, saveValidationPack, loadTask, listRuns, requestDecision, resolveDecision, listGitOperations } from '../dist/state.js';
import { beginSupervisorTurn } from '../dist/turns.js';
import { buildSessionTrace } from '../dist/trace.js';
import { failureHistory, repairGovernor, failureIdentity, stopBlocks } from '../dist/failures.js';
import { plannerEnvelope, plannerFallback } from '../dist/planner.js';
import { protectedExec, workerSafetyHooks } from '../dist/workerexec.js';
import { authorizedHistoryOperation } from '../dist/gitops.js';
const tmp = await mkdtemp('/tmp/orch-v454-');
const repo = path.join(tmp, 'repo'), workspace = path.join(tmp, 'state');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
try {
  await mkdir(repo); git('init','-q'); git('config','user.email','fixture@example.test'); git('config','user.name','Fixture');
  await writeFile(path.join(repo,'source.txt'),'first\n'); git('add','source.txt'); git('commit','-qm','first'); const first = git('rev-parse','HEAD');
  await writeFile(path.join(repo,'source.txt'),'second\n'); git('add','source.txt'); git('commit','-qm','second'); const second = git('rev-parse','HEAD');
  await ensureSprint({workspace, projectKey:'ZB',title:'regressions'});
  const task = await createTask({workspace,goal:'lifecycle',title:'ZB-006',repo,objectiveKey:'regression',status:'active',acceptanceCriteria:['helper opens after child start']});
  // Identical labels are distinct work messages; retries use explicit request identity.
  const project = {repo,workspace,requiresRepoSelection:false};
  const turns = await Promise.all(Array.from({length:5}, (_,i) => beginSupervisorTurn(project,{client:'fixture',label:'same',requestId:`message-${i}`})));
  assert.equal(new Set(turns.map(t=>t.markerId)).size,5);
  const retry = await beginSupervisorTurn(project,{client:'fixture',label:'same',requestId:'message-4'});
  assert.equal(retry.markerId, turns[4].markerId); assert.equal(retry.markerCreated,false);
  assert.equal((await listRuns(workspace)).filter(r=>r.kind==='supervisor.turn').length,5);
  const at = '2026-09-30T10:';
  const markers = [
    {runId:'A',kind:'supervisor.turn',createdAt:at+'00:00Z',boundarySource:'begin_supervisor_turn'},
    {runId:'work',kind:'worker.spawn',createdAt:at+'00:10Z',telemetry:{usage:{modelCalls:2,aiCredits:1},tools:{total:3}},aiCredits:1},
    {runId:'B',kind:'supervisor.turn',createdAt:at+'01:00Z',boundarySource:'begin_supervisor_turn'},
    {runId:'C',kind:'supervisor.turn',createdAt:at+'02:00Z',boundarySource:'begin_supervisor_turn'},
  ];
  assert.equal(buildSessionTrace(markers,2).coverage.workerRuns,0);
  assert.equal(buildSessionTrace(markers,2).coverage.supervisorNativeToolsObserved,false);
  assert.equal(buildSessionTrace(markers,3).coverage.workerRuns,1);
  const facadeTrace=buildSessionTrace([
    markers[0],
    {runId:'facade-1',kind:'supervisor.facade',tool:'work_investigate',taskId:'T',status:'error',classification:'contract',schemaProbeLike:true,createdAt:at+'00:10Z'},
    {runId:'facade-2',kind:'supervisor.facade',tool:'work_investigate',taskId:'T',status:'success',createdAt:at+'00:11Z'},
    markers[1],
  ],2);
  assert.equal(facadeTrace.coverage.telemetryScope,'orchestrator-supervisor-workers');
  assert.equal(facadeTrace.coverage.supervisorFacadeCalls,2);assert.equal(facadeTrace.coverage.supervisorContractErrors,1);
  assert.equal(facadeTrace.supervisor.retries,1);assert.equal(facadeTrace.supervisor.schemaProbeLikeRetries,1);assert.equal(facadeTrace.workflow.supervisorFailures,1);
  const stale = buildSessionTrace(markers.slice(0,2),1);
  assert.equal(stale.selection.openEnded,true); assert.ok(stale.warnings.includes('stale_marker_possible'));
  assert.equal(stale.selection.boundaryConfidence,'known');
  const missing = buildSessionTrace([markers[0],{...markers[1],telemetry:undefined}],1);
  assert.equal(missing.coverage.telemetryCompleteness,'absent'); assert.ok(missing.warnings.includes('missing_worker_telemetry'));
  // Typed global stops hold; legacy/local stops do not cancel another mandatory PLAN slice.
  const local = {recommendedAction:'stop',stopScope:{kind:'stop_repairing_current_slice',planId:'PLAN-a',sliceKey:'prep'}};
  assert.equal(stopBlocks(local,'PLAN-a','prep'),true); assert.equal(stopBlocks(local,'PLAN-a','next'),false);
  assert.equal(stopBlocks({recommendedAction:'stop'},'PLAN-a','next'),false);
  assert.equal(stopBlocks({recommendedAction:'stop',stopScope:{kind:'stop_task'}},'PLAN-a','next'),true);
  const failure = {classification:'fixture',criterionKeys:['secret-read-after-namespace'],targetSymbols:['Launcher.Start'],failingChecks:['helper-dispatch'],actual:'fake unshare does not dispatch helper at 123',fingerprint:'model-prose-one',progress:'none'};
  const changedProse = {...failure,fingerprint:'different-model-prose',actual:'fake unshare does not dispatch helper at 987'};
  assert.equal(failureIdentity(failure).fingerprint,failureIdentity(changedProse).fingerprint);
  for (const f of [failure,changedProse]) await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'fixture',profile:'validator',content:'VALIDATION_DECISION: cheap',recommendedAction:'cheap',failure:f});
  assert.equal(repairGovernor(await failureHistory(workspace,task.id)).blocked,true);
  assert.equal(repairGovernor(await failureHistory(workspace,task.id)).route,'critic');
  const blockedHistory=await failureHistory(workspace,task.id);
  const unrelated={...blockedHistory[0],criteria:['unrelated'],progress:'new-root-cause',rootCause:'unrelated fixture issue'};
  assert.equal(repairGovernor([...blockedHistory,unrelated,blockedHistory[0]]).blocked,true,'An unrelated root cause cannot reset this failure family');
  await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'fixture',profile:'validator',content:'false closure',recommendedAction:'cheap',failure:{...failure,progress:'criterion-closed'}});
  assert.equal((await failureHistory(workspace,task.id)).at(-1).progress,'none','Failure prose cannot prove criterion closure');
  await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'fixture',profile:'validator',content:'different error',recommendedAction:'cheap',failure:{...failure,actual:'fake helper dispatch starts wrong command'}});
  assert.equal(repairGovernor(await failureHistory(workspace,task.id)).route,'advisor');
  await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'fixture',profile:'validator',content:'new root',recommendedAction:'cheap',failure:{...failure,progress:'new-root-cause',rootCause:'parent deletes helper before child open'}});
  assert.equal(repairGovernor(await failureHistory(workspace,task.id)).blocked,false);
  await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'fixture',profile:'validator',content:'cosmetic root claim',recommendedAction:'cheap',failure:{...failure,progress:'new-root-cause',rootCause:'PARENT   deletes helper before child open'}});
  assert.equal((await failureHistory(workspace,task.id)).at(-1).progress,'none');
  assert.equal(repairGovernor(await failureHistory(workspace,task.id)).blocked,true,'New root permits one bounded cheap attempt; cosmetic root prose cannot grant another');
  await updateTask({workspace,id:task.id,executionPolicy:{editProduction:true,editTests:true,runTests:false,runBuild:false,commit:false,updatedAt:new Date().toISOString()}});
  assert.equal((await loadTask(workspace,task.id)).executionPolicy.runBuild,false);
  const envelope = plannerEnvelope({target:5,ceiling:6,externalEvidenceCount:0,openDecisionsKnown:false,deltaScopeSmall:true,compact:true});
  assert.equal(envelope.relaxed,false); assert.ok(envelope.discoveryCeiling<=envelope.ceiling-envelope.reserve);
  assert.equal(plannerEnvelope({...{target:5,ceiling:6,externalEvidenceCount:0,openDecisionsKnown:true,deltaScopeSmall:true,compact:true}}).relaxed,true);
  const fallback=plannerFallback('EVID-a',1,'budget guard',{decisionFallback:{decisions:[{key:'a'}],externalEvidence:[]}},null);
  assert.equal(fallback.implementationReady,false); assert.equal(fallback.decisions.length,1);
  assert.ok(fallback.forbiddenTransitions.includes('automatic_default_implementation'));
  // Quarkus history regression, including sandboxed wrappers and direct metadata writes.
  const baselineSource=await readFile(path.join(repo,'source.txt'),'utf8');
  for (const command of ["git reset --soft HEAD~1", "git reset --hard HEAD~1", "git -c alias.r=\"reset --soft HEAD~1\" r", "git rebase HEAD~1", "git commit --amend -m bad", "echo bad > .git/HEAD", "python3 -c 'open(\".git/HEAD\",\"w\").write(\"bad\")'"]) {
    const executed=await protectedExec(repo,'bash',['-lc',command]);assert.equal(executed.gitMetadataReadonly,true);assert.equal(git('rev-parse','HEAD'),second,command);
  }
  assert.notEqual((await protectedExec(repo,'bash',['-lc','echo changed > source.txt'])).exitCode,0);
  const unchangedSource=await readFile(path.join(repo,'source.txt'),'utf8');assert.equal(unchangedSource,baselineSource);
  assert.equal((await workerSafetyHooks(repo).onPreToolUse({toolName:'bash',toolArgs:{command:'git reset --soft HEAD~1'}})).permissionDecision,'deny');
  assert.equal((await workerSafetyHooks(repo).onPreToolUse({toolName:'edit',toolArgs:{path:'.git/HEAD'}})).permissionDecision,'deny');
  const noSandbox=path.join(tmp,'no-sandbox');await mkdir(noSandbox);
  const gitProgram=execFileSync('which',['git'],{encoding:'utf8'}).trim();await symlink(gitProgram,path.join(noSandbox,'git'));
  const oldPath=process.env.PATH;process.env.PATH=noSandbox;
  try { await assert.rejects(protectedExec(repo,'cat',['source.txt']),/Protected worker execution unavailable.*no unrestricted shell fallback/); }
  finally { process.env.PATH=oldPath; }
  assert.equal(await readFile(path.join(repo,'source.txt'),'utf8'),unchangedSource,'Missing sandbox cannot execute source commands');
  // Commit prohibitions also apply to deterministic history operations.
  await updateTask({workspace,id:task.id,executionPolicy:{...(await loadTask(workspace,task.id)).executionPolicy,commit:true}});
  // Authorized deterministic operation backs up HEAD and preserves index/worktree.
  git('restore','source.txt');
  const dec=await requestDecision({workspace,taskId:task.id,category:'git',question:'Exact soft reset',requiresFreshUserReply:true});
  const auth={repo,operation:'reset_soft',expectedHead:second,target:first,message:null,until:new Date(Date.now()+60000).toISOString()};
  await resolveDecision({workspace,decisionId:dec.id,answer:JSON.stringify(auth),resolutionCode:'authorize_git_history',freshUserReply:true});
  await assert.rejects(authorizedHistoryOperation({workspace,taskId:task.id,repo,decisionId:dec.id,operation:'reset_soft',expectedHead:second,target:'HEAD'}),/exact full target/);
  await assert.rejects(authorizedHistoryOperation({workspace,taskId:task.id,repo,decisionId:dec.id,operation:'reset_soft',expectedHead:second,target:second}),/does not match/);
  const receipt=await authorizedHistoryOperation({workspace,taskId:task.id,repo,decisionId:dec.id,operation:'reset_soft',expectedHead:second,target:first});
  assert.equal(git('rev-parse',receipt.backupRef),second); assert.equal(git('rev-parse','HEAD'),first);
  assert.equal(git('write-tree'),git('rev-parse',`${second}^{tree}`));
  await assert.rejects(authorizedHistoryOperation({workspace,taskId:task.id,repo,decisionId:dec.id,operation:'reset_soft',expectedHead:second,target:first}),/already consumed/);
  assert.equal((await listGitOperations(workspace,task.id)).filter(op=>op.kind==='history').length,2);
  // Return this fixture to its saved HEAD, then verify message-only amendment.
  git('reset','--soft',second);const tree=git('rev-parse','HEAD^{tree}'),parents=git('show','-s','--format=%P','HEAD');
  const amend=await requestDecision({workspace,taskId:task.id,category:'git',question:'Exact message amendment',requiresFreshUserReply:true});
  await resolveDecision({workspace,decisionId:amend.id,answer:JSON.stringify({repo,operation:'amend_message',expectedHead:second,target:null,message:'correct fixture message',until:new Date(Date.now()+60000).toISOString()}),resolutionCode:'authorize_git_history',freshUserReply:true});
  const amended=await authorizedHistoryOperation({workspace,taskId:task.id,repo,decisionId:amend.id,operation:'amend_message',expectedHead:second,message:'correct fixture message'});
  assert.equal(git('rev-parse','HEAD^{tree}'),tree);assert.equal(git('show','-s','--format=%P','HEAD'),parents);assert.equal(git('show','-s','--format=%s','HEAD'),'correct fixture message');assert.equal(git('rev-parse',amended.backupRef),second);
  console.log('V4.5.4 stabilization regressions passed (ZombieBox + Quarkus, real Git protection)');
} finally { await rm(tmp,{recursive:true,force:true}); }
