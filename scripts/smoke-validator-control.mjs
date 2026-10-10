import {test} from 'node:test';import assert from 'node:assert/strict';
import {validatorControlFacts} from '../dist/validator-control.js';
test('setup facts expose current manual preferences and actual action receipts without approval or source claims',()=>{
 const task={id:'T',requirementVersion:2,capabilitySettings:{mode:'manual',capabilities:['design-profile'],turnToken:'SECRET_AUTHORITY',client:'hidden'}};
 const runs=[{kind:'supervisor.facade.call',taskId:'T',tool:'work_capabilities',action:'design_select',success:true,runId:'observed',createdAt:'2026-10-10T00:00:00Z',args:{id:'unattested'}},{kind:'supervisor.facade.call',taskId:'OTHER',tool:'work_capabilities',action:'configure',success:true},{kind:'supervisor.facade.call',taskId:'T',tool:'work_capabilities',action:'theme',success:false},{kind:'supervisor.facade.call',taskId:'T',tool:'work_decide',success:true}];
 const facts=validatorControlFacts(task,runs);assert.deepEqual(facts.capabilitySettings,{mode:'manual',capabilities:['design-profile']});assert.equal(facts.observedCalls.length,1);assert.equal(facts.observedCalls[0].runId,'observed');assert(!JSON.stringify(facts).includes('SECRET_AUTHORITY'));assert(!JSON.stringify(facts).includes('unattested'));assert.match(facts.scope,/do not attest/);
});

test('actual context recorder supplies comparison provenance; legacy missing times remain rejected',async()=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const {createTask,ensureSprint,saveRun,listRuns,saveValidationPack}=await import('../dist/state.js');
 const {skillCandidate,skillBenchmark,benchmarkCaseSignature,saveAdaptiveContext}=await import('../dist/capability-evals.js');
 const {loadArtifact}=await import('../dist/artifacts.js');
 const workspace=await mkdtemp(path.join(os.tmpdir(),'orch-real-context-'));
 try{
  await ensureSprint({workspace});const owner=await createTask({workspace,repo:workspace,goal:'Exact normalization',title:'owner',acceptanceCriteria:['check']});
  const groups={with:[],without:[]};const tasks=[];
  for(const enabled of [true,false])for(let i=0;i<3;i++){
   const task=await createTask({workspace,repo:workspace,goal:'Exact normalization',title:'trial',acceptanceCriteria:['check']}),sessionId=`trial-${enabled}-${i}`,createdAt=new Date().toISOString();tasks.push(task.id);
   await saveAdaptiveContext(workspace,{taskId:task.id,sessionId,role:'implementation',requirementVersion:1,caseSignature:benchmarkCaseSignature(task),sourceBeforeHash:'fixed-baseline',route:{overlays:enabled?['fixture-convention']:[]}});
   const finishedAt=new Date().toISOString(),runId=await saveRun(workspace,{kind:'worker.spawn',taskId:task.id,sessionId,role:'implementation',model:'offline-fixture',profile:'cheap',createdAt,finishedAt,telemetry:{durationMs:1,usage:{aiCredits:1},tools:{total:1},context:{}}});
   await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator-'+sessionId,model:'fixture',profile:'validator',content:'offline check',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,status:'pass',evidence:'offline fixture'}],requirements:[]}});groups[enabled?'with':'without'].push(runId);
  }
  const candidate=await skillCandidate(workspace,owner.id,{id:'fixture-convention',repeatedPattern:'record normalization',sourceTasks:tasks.slice(0,3),proposedKind:'overlay',triggerExamples:['record'],negativeTriggerExamples:['style'],expectedBenefit:'test provenance',body:'Bounded fixture body'});
  const comparison=await loadArtifact(workspace,(await skillBenchmark(workspace,candidate.artifactId,groups.with,groups.without,[{intent:'record',shouldTrigger:true,triggered:true,split:'holdout'},{intent:'style',shouldTrigger:false,triggered:false,split:'holdout'}])).artifactId);
  assert.equal(comparison.payload.withCapability.passSamples,3);assert.equal(comparison.payload.withoutCapability.passSamples,3);assert.equal(comparison.payload.promotionEligible,false);
  const runs=await listRuns(workspace),first=runs.find(r=>r.runId===groups.with[0]),context=runs.find(r=>r.kind==='adaptive.context'&&r.sessionId===first.sessionId);assert(Number.isFinite(Date.parse(context.createdAt)));
  const historical={...context};delete historical.createdAt;await saveRun(workspace,historical);
  await assert.rejects(skillBenchmark(workspace,candidate.artifactId,groups.with,groups.without,[]),/CURRENT_CONTEXT_REQUIRED/);
  assert.equal((await listRuns(workspace)).find(r=>r.runId===context.runId).createdAt,undefined);
 }finally{await rm(workspace,{recursive:true,force:true});}
});
