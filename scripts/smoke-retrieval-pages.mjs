import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ContextBudgetManager} from '../dist/context-budget.js';
import {stageRealCandidate,finishRealCandidate} from './support/audit-fixture.mjs';
import {artifactRead,saveArtifact,listArtifacts,makeArtifactReadTool,loadArtifact,assertCurrentSourceEvidence} from '../dist/artifacts.js';
import {canonicalJson} from '../dist/prompt-frame.js';
import {assertClaims} from '../dist/intelligence.js';
import {captureToolExceptions} from '../dist/toolhealth.js';
import {attachTurnTelemetry} from '../dist/telemetry.js';

async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'orch-pages-'));try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('current candidate source retrieval and FINAL reject prior inspections, including masked reads; history stays immutable',()=>fixture(async workspace=>{
 let currentHash='a'.repeat(64);const task={id:'T',requirementVersion:1};
 const old=await saveArtifact(workspace,'SOURCE_INSPECTION',{path:'src/service.mjs',sourceHash:currentHash,result:{output:'old duplicated validators',sha256:'1'.repeat(64)}},{taskId:'T',requirementVersion:1});
 const original=await loadArtifact(workspace,old.artifactId);
 const masked=await saveArtifact(workspace,'TOOL_OBSERVATION',{tool:'repo_read',result:{output:'old duplicated validators',evidenceArtifactId:old.artifactId}},{taskId:'T',requirementVersion:1});
 const tool=makeArtifactReadTool(workspace,'T',async()=>currentHash),read=(artifactId,extra={})=>tool.handler(tool.parameters.parse({artifactId,...extra}),{});
 assert.match((await read(old.artifactId)).content,/duplicated/);
 currentHash='b'.repeat(64);
 for(const id of [old.artifactId,masked.artifactId]){const blocked=await read(id);assert.equal(blocked.reason,'source_inspection_stale');assert.equal(blocked.content,undefined);assert.equal(blocked.next.tool,'repo_read');await assert.rejects(assertCurrentSourceEvidence(workspace,task,{criteria:[{evidence:id}]},async()=>currentHash),/FINAL source citation is stale/);}
 assert.throws(()=>tool.parameters.parse({artifactId:old.artifactId,historical:true}),/historicalReason/);
 const history=await read(old.artifactId,{historical:true,historicalReason:'Compare previous failed candidate'});assert.match(history.content,/duplicated/);assert.equal(history.sourceFreshness.mode,'historical');assert.equal(history.sourceFreshness.currentFinalEligible,false);
 await assert.rejects(makeArtifactReadTool(workspace,'OTHER',async()=>currentHash).handler(tool.parameters.parse({artifactId:old.artifactId,historical:true,historicalReason:'History'}),{}),/different task/);
 const fresh=await saveArtifact(workspace,'SOURCE_INSPECTION',{path:'src/service.mjs',sourceHash:currentHash,result:{output:'shared validators',sha256:'2'.repeat(64)}},{taskId:'T',requirementVersion:1});
 await assertCurrentSourceEvidence(workspace,task,{criteria:[{evidence:fresh.artifactId}]},async()=>currentHash);assert.match((await read(fresh.artifactId)).content,/shared/);
 const failure=await saveArtifact(workspace,'PROCESS_RESULT',{sourceHash:'a'.repeat(64),result:{exitCode:1}},{taskId:'T',requirementVersion:1});
 await assertCurrentSourceEvidence(workspace,task,{criteria:[{evidence:failure.artifactId}]},async()=>currentHash);
 assert.deepEqual(await loadArtifact(workspace,old.artifactId),original);
 const unknown=await saveArtifact(workspace,'SOURCE_INSPECTION',{path:'src/service.mjs',result:{output:'unverifiable'}},{taskId:'T',requirementVersion:1});assert.equal((await read(unknown.artifactId)).content,undefined);
}));

test('reading historical failures succeeds without recursive artifacts or a false circuit',()=>fixture(async workspace=>{
 const listeners=new Map();let aborts=0;
 const telemetry=attachTurnTelemetry({sessionId:'history-fixture',on:(name,handler)=>listeners.set(name,handler),abort:async()=>{aborts++;}},{workspace,taskId:'T'});
 const complete=(id,toolName,result,success=true)=>{
  listeners.get('tool.execution_start')({data:{toolCallId:id,toolName}});
  listeners.get('tool.execution_complete')({data:{toolCallId:id,success,result}});
 };
 try{
  complete('execution','worker_exec',{content:JSON.stringify({ok:false,errorClass:'PRODUCT_COMMAND_FAILURE',exitCode:2})});
  await telemetry.flushFailures();
  const [failure]=await listArtifacts(workspace,'TOOL_FAILURE_ARTIFACT','T');assert(failure);
  const page=await artifactRead(workspace,failure.artifactId,{taskId:'T',limit:12000});
  const timeout=await saveArtifact(workspace,'TOOL_FAILURE_ARTIFACT',{errorClass:'TOOL_INFRA_FAILURE',timedOut:true,exitCode:124},{taskId:'T'});
  const timeoutPage=await artifactRead(workspace,timeout.artifactId,{taskId:'T',limit:12000});
  // Cover direct results and both SDK transport envelopes, including full JSON
  // pages whose historical payload would otherwise parse as a live error.
  for(const [i,result] of [page,{content:JSON.stringify(page)},{structuredContent:timeoutPage},{content:[{type:'text',text:JSON.stringify(timeoutPage)}]}].entries())complete('read-'+i,'artifact_read',result);
  await telemetry.flushFailures();
  const stats=telemetry.liveSnapshot();assert.equal(stats.toolFailures,1);assert.equal(stats.toolCalls-stats.toolFailures,4);
  assert.equal(stats.validationCheckFailures,1);assert.equal(stats.toolTimeouts,0);assert.equal(stats.toolInfrastructureFailures,0);
  assert.equal(stats.circuitBreakerTriggered,false);assert.equal(aborts,0);assert.equal((await listArtifacts(workspace,'TOOL_FAILURE_ARTIFACT','T')).length,2);
  // A failed retrieval remains a failure even when the transport also returns
  // a page; successful retrieval must not override the SDK failure bit.
  complete('failed-read','artifact_read',page,false);await telemetry.flushFailures();assert.equal(telemetry.liveSnapshot().toolFailures,2);
 }finally{await telemetry.flushFailures();}
}));

test('invalid search artifact sections return precise repairs and never open the infrastructure circuit',()=>fixture(async workspace=>{
 const payload={engine:'text',matches:[{path:'file.ts',line:7}],query:'pattern',bounded:false};const a=await saveArtifact(workspace,'SEARCH_RESULT',payload,{taskId:'T'});
 const listeners=new Map();const telemetry=attachTurnTelemetry({sessionId:'section-fixture',on:(name,handler)=>listeners.set(name,handler),abort:async()=>{throw Error('MUST_NOT_ABORT')}},{workspace,taskId:'T'});
 try{
  const tool=captureToolExceptions(makeArtifactReadTool(workspace,'T'),{workspace,taskId:'T',sessionId:'section-fixture',recoverable:true});
  let repair;
  for(let i=0;i<3;i++){
   const id='bad-section-'+i;listeners.get('tool.execution_start')({data:{toolCallId:id,toolName:'artifact_read'}});
   repair=await tool.handler({artifactId:a.artifactId,section:'result',offset:0,limit:12000},{toolCallId:id});
   assert.equal(repair.errorClass,'MODEL_ARGUMENT_ERROR');assert.deepEqual(repair.availableSections,['engine','matches','query','bounded']);assert.equal(repair.correctedArguments.artifactId,a.artifactId);assert.equal(repair.correctedArguments.section,undefined);
   listeners.get('tool.execution_complete')({data:{toolCallId:id,success:true,result:{content:JSON.stringify(repair)}}});
  }
  const corrected=await tool.handler(repair.correctedArguments,{});assert.deepEqual(JSON.parse(corrected.content),payload);
  const stats=telemetry.liveSnapshot();assert.equal(stats.toolContractFailures,3);assert.equal(stats.infrastructureFailuresInTurn,0);assert.equal(stats.circuitBreakerTriggered,false);
  await assert.rejects(makeArtifactReadTool(workspace,'OTHER').handler(repair.correctedArguments,{}),/different task/);
 }finally{await telemetry.flushFailures();}
}));

test('worker pagination clamps oversized requests and retains exact continuation and task isolation',()=>fixture(async workspace=>{
 const a=await saveArtifact(workspace,'FIXTURE','x'.repeat(15000),{taskId:'T'});
 const tool=makeArtifactReadTool(workspace,'T');
 const input=tool.parameters.parse({artifactId:a.artifactId,limit:13000});
 const page=await tool.handler(input,{});
 assert.equal(page.content.length,12000);assert.equal(page.nextOffset,12000);
 const tail=await tool.handler(tool.parameters.parse({artifactId:a.artifactId,offset:page.nextOffset,limit:13000}),{});
 assert.equal(tail.content.length,3000);assert.equal(tail.nextOffset,null);
 for(const limit of [0,-1,1.5,'13000'])assert.equal(tool.parameters.safeParse({artifactId:a.artifactId,limit}).success,false);
 await assert.rejects(makeArtifactReadTool(workspace,'OTHER').handler(input,{}),/different task/);
}));

test('masked source recovery terminates in visible contiguous pages after budget exhaustion',()=>fixture(async workspace=>{
 const budget=new ContextBudgetManager();budget.used.retrievalTokens=20000;
 const body='tracking_company_id: Optional[UUID] = ForeignKey("tracking_companies.id")\n'.repeat(160);
 const result={path:'service/models.py',output:body,sha256:'abc',startLine:1329,endLine:1488,nextStartLine:null,totalLines:2378};
 const masked=await budget.observation(workspace,{taskId:'T'},'repo_read',result);
 assert.equal(masked.maskLevel,'handle-only');assert.equal(masked.path,result.path);assert.equal(masked.startLine,1329);assert.equal(masked.retrieval.section,'sourceText');
 const original=await artifactRead(workspace,masked.artifactId,{taskId:'T',section:'sourceText',limit:12000});
 const count=(await listArtifacts(workspace)).length;let offset=0,combined='';
 do{
  const raw=await artifactRead(workspace,masked.artifactId,{taskId:'T',section:'sourceText',offset,limit:12000});
  const page=await budget.observation(workspace,{taskId:'T'},'artifact_read',raw);
  assert.equal(page.masked,undefined);assert.equal(page.artifactId,masked.artifactId);assert(canonicalJson(page).length<=4000);
  assert.equal(page.content,raw.content.slice(0,page.content.length));assert(page.content.length>0);combined+=page.content;
  if(page.nextOffset===null)break;
  assert.equal(page.nextOffset,offset+page.content.length);offset=page.nextOffset;
 }while(true);
 assert.equal(combined,body);assert(combined.includes('Optional[UUID]'));
 const full=await artifactRead(workspace,masked.artifactId,{taskId:'T',section:'result',limit:12000});assert.equal(full.content,JSON.stringify(result,null,2).slice(0,12000));
 assert.equal(original.totalCharacters,combined.length);assert.equal((await listArtifacts(workspace)).length,count);
 assert(budget.categoryOverruns().retrievalTokens>0);
}));

test('virtual source text retains provenance and checks task authority before selecting bytes',()=>fixture(async workspace=>{
 const result={root:'repo',path:'models.py',sha256:'full-sha',output:'quoted "column"\nUUID',startLine:9,endLine:10,evidenceArtifactId:'ART-source'};
 const a=await saveArtifact(workspace,'SOURCE_INSPECTION',{result},{taskId:'OWNER'});
 await assert.rejects(artifactRead(workspace,a.artifactId,{taskId:'OTHER',section:'sourceText'}),/different task/);
 const page=await artifactRead(workspace,a.artifactId,{taskId:'OWNER',section:'sourceText'});assert.equal(page.content,result.output);const {output,...provenance}=result;assert.deepEqual(page.source,provenance);
 const full=await artifactRead(workspace,a.artifactId,{taskId:'OWNER',section:'result'});assert.deepEqual(JSON.parse(full.content),result);
 const arbitrary=await saveArtifact(workspace,'FIXTURE',{result},{taskId:'OWNER'});
 await assert.rejects(artifactRead(workspace,arbitrary.artifactId,{taskId:'OWNER',section:'sourceText'}),/Unknown artifact section/);
}));

test('escaped pages retain nonzero offsets, bounds and terminal state',()=>fixture(async workspace=>{
 const value='"\\\n🙂'.repeat(3000);const a=await saveArtifact(workspace,'FIXTURE',value,{taskId:'T'});
 const budget=new ContextBudgetManager();budget.used.retrievalTokens=50000;
 const raw=await artifactRead(workspace,a.artifactId,{taskId:'T',offset:17,limit:12000});
 const page=await budget.observation(workspace,{taskId:'T'},'artifact_read',raw);
 assert(canonicalJson(page).length<=4000);assert.equal(page.offset,17);assert.equal(page.content,value.slice(17,page.nextOffset));
 const tail=await budget.observation(workspace,{taskId:'T'},'artifact_read',await artifactRead(workspace,a.artifactId,{taskId:'T',offset:value.length-9,limit:12000}));
 assert.equal(tail.content,value.slice(-9));assert.equal(tail.nextOffset,null);assert.equal(tail.truncated,false);
 assert.equal((await listArtifacts(workspace)).length,1);
}));

test('artifact authorization precedes paging and oversized metadata makes no false progress',()=>fixture(async workspace=>{
 const a=await saveArtifact(workspace,'FIXTURE','private',{taskId:'OTHER'});
 await assert.rejects(artifactRead(workspace,a.artifactId,{taskId:'T'}),/different task/);
 const budget=new ContextBudgetManager();const page=await budget.observation(workspace,{},'artifact_read',{artifactId:a.artifactId,offset:0,content:'private',totalCharacters:7,metadata:{huge:'x'.repeat(6000)},truncated:false,nextOffset:null});
 assert.equal(page.blocked,true);assert.equal(page.errorClass,'CONTEXT_PAGE_METADATA_TOO_LARGE');assert.equal(page.nextOffset,undefined);assert(canonicalJson(page).length<=4000);
 assert.equal((await listArtifacts(workspace)).length,1);
}));

test('local Spanish cause denials do not promote hypotheses or hide another assertion',()=>{
 for(const denial of ['No hay causa raíz confirmada','No existe una causa exacta','No tenemos la causa raíz confirmada'])assert.doesNotThrow(()=>assertClaims([],denial+': faltan datos del rol.'));
 assert.throws(()=>assertClaims([],'No hay causa raíz confirmada en OTP. La causa exacta es el tenant.'),/language promotes/);
 assert.throws(()=>assertClaims([],'Hay causa raíz confirmada: es el tenant.'),/language promotes/);
});

test('legacy FINAL with stale inspection offers only one bounded recheck, never product repair or finalization',()=>fixture(async workspace=>{
 const {execFileSync}=await import('node:child_process');const {ensureSprint,createTask,saveValidationPack,saveRun}=await import('../dist/state.js');const {sourceFingerprint}=await import('../dist/debug.js');const {facadeCandidateState}=await import('../dist/supervisor-facade.js');const {finalizeTask}=await import('../dist/task-finalization.js');
 const repo=path.join(workspace,'repo');await mkdir(repo);execFileSync('git',['init','-q',repo]);await writeFile(path.join(repo,'service.mjs'),'duplicated');execFileSync('git',['-C',repo,'add','.']);execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','-qm','fixture']);
 await ensureSprint({workspace});const task=await createTask({workspace,repo,id:'T',title:'Current-source check',goal:'Check shared validation',acceptanceCriteria:['No duplicate validation']});
 const old=await saveArtifact(workspace,'SOURCE_INSPECTION',{path:'service.mjs',sourceHash:await sourceFingerprint(repo),result:{output:'duplicated'}},{taskId:'T',requirementVersion:1});
 // A real candidate publishes the change, which makes the old inspection stale.
 const staged=await stageRealCandidate({workspace,repo,taskId:task.id,sessionId:'impl',file:'service.mjs',content:'export const shared = true;\n'});
 const candidate=(await finishRealCandidate(staged)).candidate;
 const validation=await saveValidationPack(workspace,{taskId:'T',sessionId:'fixture',model:'fixture',profile:'validator',content:'Legacy wrong FINAL',recommendedAction:'cheap',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'No duplicate validation',status:'fail',evidence:old.artifactId,reason:'Old inspection duplicates'}]}});
 let state=await facadeCandidateState(workspace,task);assert.equal(state.validationRepair.reason,'validation_source_evidence_invalid');assert.equal(state.validationRepair.next.tool,'work_validate');assert.equal(state.validationRepair.next.parameters.controlRecheckValidationId,validation.id);assert.equal(state.finalCoverageReady,false);
 await saveRun(workspace,{runId:'reserved',kind:'validation.source_recheck_reserved',taskId:'T',controlRecheckValidationId:validation.id});state=await facadeCandidateState(workspace,task);assert.equal(state.validationRepair.next.stop,true);assert.equal(state.validationRepair.next.noAutomaticRetry,true);
 const claimed=await saveValidationPack(workspace,{taskId:'T',sessionId:'fixture',model:'fixture',profile:'validator',content:'Legacy wrong PASS',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'No duplicate validation',status:'pass',evidence:old.artifactId}]}});
 await assert.rejects(finalizeTask({workspace,taskId:'T',validationId:claimed.id}),/FINAL source citation is stale/);
}));
