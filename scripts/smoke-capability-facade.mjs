import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {launchMcp} from './testing/mcp-client.mjs';
import {capabilityOperations,skillOperations} from '../dist/capability-facade.js';
import {loadArtifact} from '../dist/artifacts.js';
import {assertCodeProfileScan,scopedCodeProfile} from '../dist/style.js';
test('refusals and ungrounded profiles cannot be accepted as a style scan',()=>{
 assert.throws(()=>assertCodeProfileScan('I cannot produce CODE_PROFILE',0),/CODE_PROFILE_INVALID/);
 assert.throws(()=>assertCodeProfileScan('CODE_PROFILE\nInvented conventions',0),/CODE_PROFILE_UNGROUNDED/);
 assert.doesNotThrow(()=>assertCodeProfileScan('CODE_PROFILE\nObserved conventions',2));
 assert.equal(scopedCodeProfile({repo:'/fixture',content:'I cannot inspect the repo'},'/fixture').reason,'code_profile_invalid');
});
test('native skill comparison remains owned by candidate but its returned detail is readable in the current authorized trial',async()=>{
 const {ensureSprint,createTask}=await import('../dist/state.js');
 const {saveArtifact,artifactRead}=await import('../dist/artifacts.js');
 const {projectSkillBenchmarkReply}=await import('../dist/supervisor-facade.js');
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-skill-trial-reply-'));
 try{
  await ensureSprint({workspace:root,title:'comparison',projectKey:'COMPARISON'});
  const owner=await createTask({workspace:root,repo:'/fixture/repo',title:'owner',objectiveKey:'owner',goal:'candidate'});
  const trial=await createTask({workspace:root,repo:'/fixture/repo',title:'trial',objectiveKey:'trial',goal:'evaluation'});
  const payload={candidateId:'fixture-candidate',withCapability:{passRate:2/3},withoutCapability:{passRate:1},qualityDelta:-1/3,costIncrease:.2,latencyIncrease:.3,promotionEligible:false};
  const saved=await saveArtifact(root,'SKILL_BENCHMARK',payload,{taskId:owner.id,requirementVersion:1});
  const reply=await projectSkillBenchmarkReply(saved,{workspace:root,taskId:trial.id});
  assert.equal(reply.benchmarkId,saved.artifactId);assert.equal(reply.ownerTaskId,owner.id);assert.equal(reply.promotionEligible,false);
  const page=await artifactRead(root,reply.retrieval.artifactId,{taskId:trial.id,section:reply.retrieval.section,limit:12000});
  assert.deepEqual(JSON.parse(page.content),payload);
  assert.equal((await loadArtifact(root,saved.artifactId)).metadata.taskId,owner.id);
  await assert.rejects(artifactRead(root,saved.artifactId,{taskId:trial.id}),/different task/);
  const foreign=await createTask({workspace:root,repo:'/fixture/other',title:'foreign',objectiveKey:'foreign',goal:'foreign'});
  await assert.rejects(projectSkillBenchmarkReply(saved,{workspace:root,taskId:foreign.id}),/SKILL_SOURCE_SCOPE_DENIED/);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('real supervisor access to resources/configuration and disabled skills, with bounded repairs and exact authority',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-capability-facade-')),repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);
 execFileSync('git',['init','-q',repo]);execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','--allow-empty','-qm','fixture']);
 await writeFile(path.join(repo,'DESIGN.md'),'# Local authority\nUse neutral backgrounds, restrained blue actions and visible keyboard focus.\n');
 const server=path.join(root,'server.mjs');await writeFile(server,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};import {buildServer} from ${JSON.stringify(pathToFileURL(path.resolve('dist/index.js')).href)};serveStdio(()=>buildServer({surface:'supervisor',getClient:async()=>{throw Error('NO_SDK_ALLOWED')}}));`);
 // Own model profiles: the test must not depend on the developer's ~/.config models file.
 const models=path.join(root,'models.json');await writeFile(models,JSON.stringify({profiles:{premium_probe:{model:'offline-planner-fixture',maxAiCredits:30,targetAiCredits:5},cheap:{model:'offline-fixture',maxAiCredits:30,targetAiCredits:12},validator:{model:'offline-validator-fixture',maxAiCredits:30,targetAiCredits:8},scout:{model:'offline-scout-fixture',maxAiCredits:30,targetAiCredits:4}}}));
 const client=launchMcp(process.execPath,[server],{cwd:repo,env:{...process.env,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_SPRINTS_ROOT:root,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(root,'logs'),ORCHESTRATOR_MODELS_CONFIG:models}});
 try{
  await client.initialize();const tools=(await client.rpc('tools/list',{})).tools;
  for(const name of ['work_capabilities','work_skills']){const t=tools.find(x=>x.name===name);assert.ok(t);assert(JSON.stringify(t.inputSchema).length<2200);assert.equal((await client.call(name,{action:'catalog'})).reason,'work_context_required');}
  let context;const ids=[];
  for(let i=0;i<3;i++){const begin=await client.call('work_begin',{client:'fixture',repo,objectiveKey:'source-'+i,title:'Source '+i,goal:'Inspect local conventions',acceptanceCriteria:['Describe existing conventions without edits']});context=begin.workContext;ids.push(begin.taskId);}
  const call=(name,action,parameters={})=>client.call(name,{...context,action,parameters});
  for(const workspace of [' '+context.workspace,context.workspace+' ',context.workspace+'/../state','relative-workspace']){
   const malformed=await client.call('work_capabilities',{...context,workspace,action:'style_scan',parameters:{force:false}});
   assert.equal(malformed.reason,'work_context_invalid');assert.deepEqual(malformed.invalid,['workspace']);assert.equal(malformed.next.tool,'work_capabilities');
  }
  const {saveCodeProfile}=await import('../dist/state.js');
  const {adaptiveContext}=await import('../dist/adaptive.js');
  const {loadTask}=await import('../dist/state.js');
  assert.equal((await call('work_capabilities','code_profile')).reason,'code_profile_missing');
  const styleTask=await loadTask(context.workspace,context.taskId);
  const absent=await adaptiveContext(context.workspace,styleTask,'implementation',[],['repo-style']);
  assert(!absent.route.overlays.includes('repo-style'));assert.match(absent.route.skipped['repo-style'],/code_profile_missing/);assert(!absent.sections.some(s=>s.id==='repo-style'));
  const profile={schemaVersion:1,repo:repo+'-foreign',generatedAt:new Date().toISOString(),model:'fixture',profile:'scout',content:'CODE_PROFILE\nUse local snake_case conventions.'};
  await saveCodeProfile(context.workspace,profile);
  assert.equal((await call('work_capabilities','code_profile')).reason,'code_profile_repository_mismatch');
  const foreign=await adaptiveContext(context.workspace,styleTask,'implementation',[],['repo-style']);
  assert(!foreign.route.overlays.includes('repo-style'));assert.match(foreign.route.skipped['repo-style'],/repository_mismatch/);
  await assert.rejects(call('work_capabilities','style_scan'),/NO_SDK_ALLOWED/,'a foreign profile must not be reused as authority');
  await saveCodeProfile(context.workspace,{...profile,repo});
  const ownStyle=await call('work_capabilities','code_profile');assert.equal(ownStyle.found,true);assert.match(ownStyle.profileId,/^sha256:[a-f0-9]{64}$/);
  const reusedStyle=await call('work_capabilities','style_scan');assert.equal(reusedStyle.reused,true);assert.equal(reusedStyle.profileId,ownStyle.profileId);
  const appliedStyle=await adaptiveContext(context.workspace,styleTask,'implementation',[],['repo-style']);
  assert(appliedStyle.route.overlays.includes('repo-style'));assert(appliedStyle.sections.find(s=>s.id==='repo-style').text.includes('Use local snake_case conventions.'));
  const details=async result=>result.resultArtifactId?(await client.call('work_status',{...context,artifactId:result.resultArtifactId,limit:2500})):result;
  const catalog=await call('work_capabilities','catalog');assert(catalog.resultArtifactId||catalog.capabilities.length===21);await details(catalog);
  const route=await call('work_capabilities','route',{intent:'Review UI accessibility',role:'reviewer',frameworks:['react']});assert(route.overlays||route.resultArtifactId);
  const configured=await call('work_capabilities','configure',{mode:'manual',capabilities:['ui-core','theme-factory'],disabled:[]});assert(configured.capabilitySettings||configured.resultArtifactId);
  const task=JSON.parse(await readFile(path.join(context.workspace,'.orchestrator/tasks',context.taskId+'.json'),'utf8'));assert.deepEqual(task.capabilitySettings.capabilities,['ui-core','theme-factory']);
  const palettes=await call('work_capabilities','theme');assert.ok(Array.isArray(palettes));assert(palettes.length>0);
  const palette=await call('work_capabilities','theme',{id:palettes[0].id});assert(palette&&Object.keys(palette).length>2);
  const own=await call('work_capabilities','design_profile');assert(own.payload||own.resultArtifactId);
  await call('work_capabilities','design_catalog',{query:''});
  await call('work_capabilities','context',{repeatedReads:8,progress:0});
  const debugAbsent=await call('work_capabilities','debug');
  assert.equal(debugAbsent.found,false);assert.equal(debugAbsent.reason,'bug_intent_not_identified');
  assert.equal(debugAbsent.taskId,context.taskId);assert.match(debugAbsent.guidance,/No DEBUG_PACK|read-only investigation/);
  // Every published operation gets selected-operation validation, without an
  // unrelated schema dump or an arbitrary internal dispatch escape.
  for(const [name,ops] of [['work_capabilities',capabilityOperations],['work_skills',skillOperations]])for(const action of Object.keys(ops)){
   const malformed=await call(name,action,{workspace:'/forged',handler:'spawn_worker'});assert.equal(malformed.blocked,true);assert.equal(malformed.reason,'work_arguments_invalid');assert(JSON.stringify(malformed).length<5000);assert.equal(malformed.next.tool,name);assert.equal(malformed.next.action,action);assert.ok(malformed.parameterExample);
  }
  const forged=await client.call('work_capabilities',{...context,requestId:'forged',action:'theme'});assert.equal(forged.blocked,true);assert.equal(forged.reason,'work_context_invalid');
  await call('work_skills','candidates');
  const created=await call('work_skills','create',{id:'fixture-local-rule',repeatedPattern:'same local convention',sourceTasks:ids,proposedKind:'overlay',triggerExamples:['local convention'],negativeTriggerExamples:['unrelated'],expectedBenefit:'bounded discovery',body:'Preserve the local convention.'});assert.ok(created.artifactId);
  const candidate=await loadArtifact(context.workspace,created.artifactId);assert.equal(candidate.payload.status,'candidate');
  await call('work_skills','evaluate',{candidates:[created.artifactId]});
  const invalidComparison=await call('work_skills','benchmark',{candidateId:created.artifactId,withRunIds:['invented-with'],withoutRunIds:['invented-without'],stochastic:false,triggers:[]});
  assert.equal(invalidComparison.reason,'skill_benchmark_evidence_invalid');assert.equal(invalidComparison.cause,'BENCHMARK_NATIVE_TELEMETRY_REQUIRED');assert.equal(invalidComparison.next.stop,true);assert.equal(invalidComparison.next.noAutomaticRetry,true);
  await assert.rejects(()=>call('work_skills','promote',{candidateId:created.artifactId,benchmarkId:created.artifactId,decisionId:'invented'}),/SKILL_PROMOTION_DENIED/);
  const planning=await client.call('work_begin',{client:'fixture',repo,resumeTaskId:context.taskId,appMode:'plan',modeInstruction:'explicit plan'});context=planning.workContext;
  await call('work_capabilities','theme');
  assert.equal((await call('work_capabilities','code_profile')).profileId,ownStyle.profileId);
  assert.equal((await call('work_capabilities','style_scan')).reason,'app_plan_read_only');
  assert.equal((await call('work_capabilities','configure',{mode:'off'})).reason,'app_plan_read_only');
  assert.equal((await call('work_skills','evaluate',{candidates:[]})).reason,'app_plan_read_only');
 }finally{await client.close();await rm(root,{recursive:true,force:true});}
});
