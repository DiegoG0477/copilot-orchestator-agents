import {classifyToolFailure,attachTurnTelemetry} from '../dist/telemetry.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {assertCompletionClaims,assertCompletionClaimsPreservingOutput,sourceFingerprint,declaredChecks,declaredCheckReporting} from '../dist/debug.js';
import {saveArtifact,listArtifacts} from '../dist/artifacts.js';
import {facadeCompletionClaimFailure} from '../dist/supervisor-facade.js';

test('reporting eligibility uses the guard parser and does not infer declarations from prose',()=>{
 const prose={acceptanceCriteria:['node bench/engineering-check.mjs pasa (10000filas y un solo load)']};
 assert.deepEqual(declaredChecks(prose),[]);
 assert.match(declaredCheckReporting(prose),/Do not emit a Declared check/);
 const exact={acceptanceCriteria:['node bench/engineering-check.mjs exits with code 0 for named cases']};
 assert.deepEqual(declaredChecks(exact),[['node','bench/engineering-check.mjs']]);
 assert.match(declaredCheckReporting(exact),/\[\["node","bench\/engineering-check.mjs"\]\]/);
 for(const criterion of ['node "bench/engineering-check.mjs" exits with code 0','node bench/engineering-check.mjs | tee output exits with code 0'])assert.deepEqual(declaredChecks({acceptanceCriteria:[criterion]}),[]);
});

test('actual ORCH-011 Scout output is a static audit, not a runtime test success claim',async()=>{
 const content=await readFile(new URL('./fixtures/scout-unverified-tests.txt',import.meta.url),'utf8');
 // No repository or evidence is needed: this output never asserts execution success.
 await assertCompletionClaims(undefined,{id:'fixture'},content);
 for(const content of ['Whether the offline tests pass in execution; no runtime evidence was collected.','Verify that tests pass.','If tests pass, proceed.','No tests passed.','Do tests pass?','Comprobar si las pruebas pasan.'])await assertCompletionClaims(undefined,{id:'fixture'},content);
});

test('positive claims still need current exact execution evidence and rejected text is preserved',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-claims-'));const repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);execFileSync('git',['init','-q',repo]);const task={id:'CLAIM-1',repo,requirementVersion:1};
 try {
  for(const text of ['Tests pass.','Tests passed. Other tests were not run.','Whether tests pass is unknown. Tests passed.','If cache is enabled, tests passed.','Verify the config, tests passed.','Build passed.'])await assert.rejects(assertCompletionClaims(workspace,task,text),/COMPLETION_CLAIM_GUARD/);
  let failure;try{await assertCompletionClaimsPreservingOutput(workspace,task,'Tests passed.','scout-fixture');}catch(e){failure=e;}
  assert(failure);const repair=facadeCompletionClaimFailure(String(failure));assert.equal(repair.next.stop,true);assert.equal(repair.next.noAutomaticRetry,true);
  const rejected=await listArtifacts(workspace,'WORKER_OUTPUT_REJECTED',task.id);assert.equal(rejected.length,1);assert.equal(rejected[0].payload.trusted,false);assert.equal(rejected[0].payload.content,'Tests passed.');assert.equal(repair.rejectedArtifactId,rejected[0].artifactId);assert.equal((await listArtifacts(workspace,'WORKER_RESULT_PACK',task.id)).length,0);
  const payload={family:'test',program:'npm',args:['test'],sourceHash:'stale',result:{exitCode:0}};
  await saveArtifact(workspace,'PROCESS_RESULT',payload,{taskId:task.id,requirementVersion:1});await assert.rejects(assertCompletionClaims(workspace,task,'`npm test`: tests passed.'),/COMPLETION_CLAIM_GUARD/);
  payload.sourceHash=await sourceFingerprint(repo);await saveArtifact(workspace,'PROCESS_RESULT',{...payload,sourceChangedDuringExecution:true},{taskId:task.id,requirementVersion:1});await assert.rejects(assertCompletionClaims(workspace,task,'Tests passed.'),/COMPLETION_CLAIM_GUARD/);
  await saveArtifact(workspace,'PROCESS_RESULT',{...payload,family:'host',program:'bash',args:['-lc','node bench/check.mjs']},{taskId:task.id,requirementVersion:1});
  await assert.rejects(assertCompletionClaims(workspace,task,'Tests passed.'),/COMPLETION_CLAIM_GUARD/);
  await assertCompletionClaims(workspace,task,'The Node filter assertions completed with exitCode=0; this checks the named cases only, not full acceptance.');
  await saveArtifact(workspace,'PROCESS_RESULT',payload,{taskId:task.id,requirementVersion:1});await assertCompletionClaims(workspace,task,'`npm test`: tests passed.');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('SDK nested content errors remain failures despite transport success',()=>{
 for(const result of [{content:JSON.stringify({ok:false,errorClass:'MODEL_ARGUMENT_ERROR'})},{content:[{type:'text',text:JSON.stringify({ok:false,errorClass:'POLICY_DENIAL'})}]},{structuredContent:{ok:false,errorClass:'MODEL_ARGUMENT_ERROR'}}])assert.equal(classifyToolFailure('git_inspect',{success:true,result}).classification,'contract');
 assert.equal(classifyToolFailure('validator_exec',{success:true,result:{content:JSON.stringify({exitCode:1})}}).exitCode,1);
 assert.equal(classifyToolFailure('worker_exec',{success:true,result:{content:JSON.stringify({timedOut:true})}}).timedOut,true);
});

test('declared generic checks need claim-local exact evidence and never certify an entire suite',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-declared-'));const repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);execFileSync('git',['init','-q',repo]);
 const task={id:'DECLARED-1',repo,requirementVersion:1,createdAt:'2000-01-01T00:00:00.000Z',acceptanceCriteria:['python3 -B bench/ledger-check.py exits with code 0 verifying named ledger cases']};
 try {
  const payload={family:'host',program:'python3',args:['-B','bench/ledger-check.py'],cwd:'.',sourceHash:await sourceFingerprint(repo),result:{ok:true,exitCode:0,timedOut:false,outputIncomplete:false}};
  const meta={taskId:task.id,requirementVersion:1};
  const saved=await saveArtifact(workspace,'PROCESS_RESULT',payload,meta);
  const line=`Declared check \`python3 -B bench/ledger-check.py\` passed (${saved.artifactId}).`;
  await assertCompletionClaims(workspace,task,line);
  await assertCompletionClaims(workspace,task,line+' Exit code 0; scope: the named ledger check.');
  await assert.rejects(assertCompletionClaims(workspace,task,line+' Declared check `other --check` passed (ART-000000000000000000000000).'),/COMPLETION_CLAIM_GUARD/);
  await assert.rejects(assertCompletionClaims(workspace,task,line.replace(/\.$/,'')+' Exit code 0.'),/COMPLETION_CLAIM_GUARD/);
  await assertCompletionClaims(workspace,{...task,acceptanceCriteria:['`python3 -B bench/ledger-check.py` exits with code 0 for named cases']},line);
  // Eligibility of the command never promotes unrelated/general claims.
  for(const text of [line+'\nTests passed.',line+'\nBuild passed.',line+' Tests passed.',line.replace(` (${saved.artifactId})`,''),line.replace(saved.artifactId,'ART-000000000000000000000000')])await assert.rejects(assertCompletionClaims(workspace,task,text),/COMPLETION_CLAIM_GUARD/);
  for(const changed of [
   {...task,createdAt:'2100-01-01T00:00:00.000Z'},
   {...task,createdAt:undefined},
   {...task,requirementVersion:2,requirementHistory:[{at:'2000-01-01T00:00:00.000Z'}]},
   {...task,id:'FOREIGN'},
   {...task,acceptanceCriteria:['A worker proposed python3 -B bench/ledger-check.py exits with code 0']},
   {...task,acceptanceCriteria:['python3 -B "bench/ledger-check.py" exits with code 0']},
   {...task,acceptanceCriteria:['python3 -B bench/ledger-check.py | tee log exits with code 0']},
  ])await assert.rejects(assertCompletionClaims(workspace,changed,line),/COMPLETION_CLAIM_GUARD/);
  // Arbitrary tool identities work: no Python/test-runner permission whitelist.
  const custom={...task,acceptanceCriteria:['./tools/verify-state --strict exits with code 0 for the specified invariant']};
  const customReceipt=await saveArtifact(workspace,'PROCESS_RESULT',{...payload,program:'./tools/verify-state',args:['--strict']},meta);
  await assertCompletionClaims(workspace,custom,`Declared check \`./tools/verify-state --strict\` passed (${customReceipt.artifactId}).`);
  for(const change of [
   {program:'/usr/bin/python3'}, {program:'bash',args:['-lc','python3 -B bench/ledger-check.py']},
   {args:['-B','bench/ledger-check.py','--other']}, {args:['bench/ledger-check.py','-B']},
   {cwd:'bench'}, {sourceHash:'stale'}, {sourceChangedDuringExecution:true},
   {result:{exitCode:1}}, {result:{exitCode:0,timedOut:true}},
   {result:{exitCode:0,ok:false}}, {result:{exitCode:0,outputIncomplete:true}},
  ]){
   const receipt=await saveArtifact(workspace,'PROCESS_RESULT',{...payload,...change},meta);
   await assert.rejects(assertCompletionClaims(workspace,task,line.replace(saved.artifactId,receipt.artifactId)),/COMPLETION_CLAIM_GUARD/);
  }
  const revised={...task,requirementVersion:2,requirementHistory:[{at:'2001-01-01T00:00:00.000Z'}]};
  const revisedReceipt=await saveArtifact(workspace,'PROCESS_RESULT',payload,{...meta,requirementVersion:2});
  await assertCompletionClaims(workspace,revised,line.replace(saved.artifactId,revisedReceipt.artifactId));
  await assert.rejects(assertCompletionClaims(workspace,{...revised,requirementHistory:[]},line.replace(saved.artifactId,revisedReceipt.artifactId)),/COMPLETION_CLAIM_GUARD/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('nested SDK contract errors increment failure counters, never successes',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-nested-'));const handlers=new Map();
 const telemetry=attachTurnTelemetry({sessionId:'nested-fixture',on:(name,handler)=>handlers.set(name,handler),abort:async()=>{}},{workspace:root,taskId:'T'});
 try {
  handlers.get('tool.execution_start')({data:{toolCallId:'nested',toolName:'git_inspect'}});
  handlers.get('tool.execution_complete')({data:{toolCallId:'nested',success:true,result:{content:JSON.stringify({ok:false,errorClass:'MODEL_ARGUMENT_ERROR',reason:'path cannot be null'})}}});
  const snapshot=telemetry.liveSnapshot();assert.equal(snapshot.toolFailures,1);assert.equal(snapshot.toolContractFailures,1);assert.equal(snapshot.toolCalls,1);
 }finally{await telemetry.flushFailures();await rm(root,{recursive:true,force:true});}
});
