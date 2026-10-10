import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {execFileSync,spawnSync} from 'node:child_process';
import {createTask,ensureSprint} from '../dist/state.js';
import {saveArtifact,loadArtifact} from '../dist/artifacts.js';
import {workerDebugSchema,makeDebugTool,currentDebug,sourceFingerprint,observeDebugExecution,observeDebugSourceChange,observeDebugSourceUnknown,assertDebugEdit} from '../dist/debug.js';

test('worker contract excludes every runtime-owned field, with no aliases or null conversion',async()=>{
  const claims={taskId:'TASK-001',requirementVersion:1,symptom:'regression',phase:'OBSERVE',observations:[],reproduction:{status:'not-attempted',evidence:[]},recentChangesChecked:false,componentBoundariesChecked:[],hypotheses:[]};
  assert.ok(workerDebugSchema.safeParse(claims).success);
  for(const key of ['revision','fixAttempts','fixSourceHash','lastFailedSourceHash','deterministicEvidenceId','sourceObservationFailed','legacyHash']){
    for(const value of [null,0,'invented'])assert.equal(workerDebugSchema.safeParse({...claims,[key]:value}).success,false,key);
  }
  assert.equal(workerDebugSchema.safeParse({...claims,recentChangesEvidenceId:null}).success,false);
});

test('actual shell changes, duplicate failures and concurrent prose cannot erase runtime debugging state',async()=>{
 const root=await mkdtemp('/tmp/orch-debug-observed-'),repo=root+'/repo',workspace=root+'/state';
 try{
  await mkdir(repo);const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'});
  git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
  await writeFile(repo+'/value.mjs','export const value=0;\n');git('add','.');git('commit','-qm','baseline');
  await ensureSprint({workspace,title:'Debug observations',projectKey:'DEBUG'});
  const task=await createTask({workspace,repo,title:'debug regression',goal:'Debug regression after policy change',status:'active'});
  const tool=makeDebugTool(workspace,task.id);
  const run=async(code)=>{
   const before=await sourceFingerprint(repo),p=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:repo,encoding:'utf8'}),after=await sourceFingerprint(repo);
   const result={exitCode:p.status,stdout:p.stdout,stderr:p.stderr,timedOut:false};
   const receipt=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--input-type=module','-e',code],result,sourceHash:before===after?after:null,sourceChangedDuringExecution:before!==after},{taskId:task.id,requirementVersion:1});
   await observeDebugExecution(workspace,task.id,receipt.artifactId,before,after);return {receipt,before,after};
  };
  const repro=await run('process.exit(1)');
  const changes=await saveArtifact(workspace,'GIT_INSPECTION',{operation:'log',content:git('log','-1')},{taskId:task.id,requirementVersion:1});
  const claims={symptom:'controlled failure',phase:'HYPOTHESIS',observations:[{artifactId:repro.receipt.artifactId,boundary:'failure'}],reproduction:{status:'reproduced',commandOrSteps:['node','--input-type=module','-e','process.exit(1)'],evidence:[repro.receipt.artifactId]},recentChangesChecked:true,recentChangesEvidenceId:changes.artifactId,componentBoundariesChecked:['export and assertion'],hypotheses:[{id:'h1',statement:'export disagrees with assertion',status:'active',evidence:[repro.receipt.artifactId],boundedTest:'change only export and rerun the assertion'}]};
  await tool.handler(claims,{});await assertDebugEdit(workspace,task);
  await assert.rejects(tool.handler({...claims,fixAttempts:0},{}));
  for(let value=1;value<=3;value++){
   const changed=await run(`import {writeFileSync} from 'node:fs';writeFileSync('value.mjs','export const value=${value};\\n');process.exit(7)`);
   const stored=await loadArtifact(workspace,changed.receipt.artifactId);assert.equal(stored.payload.sourceHash,null);assert.equal(stored.payload.sourceChangedDuringExecution,true);
   let pack=(await currentDebug(workspace,task)).payload;assert.equal(pack.phase,'FIX');assert.equal(pack.fixSourceHash,changed.after);assert.equal(pack.fixAttempts,value-1,'an edit-and-fail command is not a qualifying separate verification');
   const failed=await run('process.exit(1)');
   await Promise.all([tool.handler({...claims,phase:'OBSERVE'},{}),tool.handler(claims,{})]);
   pack=(await currentDebug(workspace,task)).payload;assert.equal(pack.fixAttempts,value);assert.equal(pack.lastFailedSourceHash,failed.after);
   const revision=pack.revision;
   await observeDebugExecution(workspace,task.id,failed.receipt.artifactId,failed.before,failed.after);
   assert.equal((await currentDebug(workspace,task)).payload.revision,revision,'duplicate receipt is ignored');
   await run('process.exit(1)');assert.equal((await currentDebug(workspace,task)).payload.fixAttempts,value,'same-source failed retry is not a new fix');
  }
  await assert.rejects(assertDebugEdit(workspace,task),/ARCHITECTURE_REVIEW/);
  await tool.handler({...claims,phase:'VERIFY'},{});await assert.rejects(assertDebugEdit(workspace,task),/ARCHITECTURE_REVIEW/);
  await observeDebugSourceChange(workspace,task.id,await sourceFingerprint(repo));assert.equal((await currentDebug(workspace,task)).payload.phase,'ARCHITECTURE_REVIEW');
  await observeDebugSourceUnknown(workspace,task.id);await tool.handler(claims,{});await assert.rejects(assertDebugEdit(workspace,task),/SOURCE_OBSERVATION/);
  await run('process.exit(0)');assert.equal((await currentDebug(workspace,task)).payload.sourceObservationFailed,undefined);await assert.rejects(assertDebugEdit(workspace,task),/ARCHITECTURE_REVIEW/);
  await assert.rejects(tool.handler({...claims,recentChangesEvidenceId:'ART-truncated'},{}));
  const review=await saveArtifact(workspace,'ARCHITECTURE_REVIEW',{fixAttempts:3,strategy:'reassess source and independent oracle'},{taskId:task.id,requirementVersion:1});
  await tool.handler({...claims,architectureReviewEvidenceId:review.artifactId},{});await assertDebugEdit(workspace,task);
  await writeFile(repo+'/value.mjs','export const value=4;\n');await observeDebugSourceChange(workspace,task.id,await sourceFingerprint(repo));await run('process.exit(1)');
  assert.equal((await currentDebug(workspace,task)).payload.fixAttempts,4);await assert.rejects(assertDebugEdit(workspace,task),/ARCHITECTURE_REVIEW/);
 }finally{await rm(root,{recursive:true,force:true});}
});
