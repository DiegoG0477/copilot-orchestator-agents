import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {classifyExecution} from '../dist/intelligence.js';
import {capabilityRegistry,loadCapabilityManifests,canonicalCapabilityIds} from '../dist/capability-registry.js';
import {routeCapabilities} from '../dist/capability-router.js';
import {ContextBudgetManager} from '../dist/context-budget.js';
import {adaptiveContext,makeCapabilityResourceTool,registerAdaptiveTools} from '../dist/adaptive.js';
import {ensureSprint,createTask,loadTask,updateTask,saveRun,saveValidationPack,requestDecision,resolveDecision} from '../dist/state.js';
import {saveArtifact,loadArtifact,listArtifacts} from '../dist/artifacts.js';
import {skillCandidate,skillBenchmark,promoteSkill,benchmarkCaseSignature} from '../dist/capability-evals.js';
import {workspaceCapabilities,latestSkillProfile,approvedBenchmarkRoles} from '../dist/skill-profile.js';
import {sourceFingerprint,assertDebugEdit,currentDebug,recordDebugPack} from '../dist/debug.js';
import {perceptualMetrics} from '../dist/visual-spec.js';
import {contentHash} from '../dist/prompt-frame.js';
import {PACKAGE_VERSION} from '../dist/version.js';
const tmp=await mkdtemp('/tmp/orch-v601-'),repo=path.join(tmp,'repo'),workspace=path.join(tmp,'state');
try{
  for(const [request,mode] of [
    ['Split orders.csv by customer','ARTIFACT_TRANSFORM'],
    ['Split the JSON parser into smaller functions','REPO_ENGINEERING'],
    ['No necesito un proyecto nuevo; corrige el endpoint actual','REPO_ENGINEERING'],
    ['No necesito repo ni proyecto, separa este CSV','ADHOC_UTILITY'],
    ['Refactor the CSV parser function','REPO_ENGINEERING'],
    ['without a new project, fix the existing service','REPO_ENGINEERING'],
    ['rename the module package','REPO_ENGINEERING'],
    ['explain this invoice','ANALYSIS_ONLY']
  ])assert.equal(classifyExecution(request).executionMode,mode,request);
  assert.equal(classifyExecution('fix endpoint',{repoRequired:false}).executionMode,'ADHOC_UTILITY','explicit structured user constraint still wins');
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(PACKAGE_VERSION,pkg.version);assert.match(pkg.version,/^\d+\.\d+\.\d+$/);assert.ok(Number(pkg.version.split('.')[0])>=2);
  assert.match(execFileSync(process.execPath,['bin/orchestrator-cli.mjs','version'],{encoding:'utf8'}),new RegExp(pkg.version.replaceAll('.','\\.')));
  const install=await readFile(new URL('../install.sh',import.meta.url),'utf8');assert.match(install,/package\.json/);assert.doesNotMatch(install,/V5-alpha|VERSION="1\.5\.2"/);execFileSync('bash',['-n','install.sh']);
  const drivers=r=>[...r.overlays,...r.workflows].filter(id=>['frontend-quality','taste','gpt-taste'].includes(id));
  for(const input of [
    {intent:'create new landing page'},
    {intent:'crea dashboard SaaS profesional'},
    {intent:'crea landing premium editorial'},
    {intent:'create landing',capabilities:['taste']},
    {intent:'create marketing landing',designDriver:'gpt-taste'},
    {intent:'create landing',explicitDesign:true,capabilities:['taste']},
    {intent:'create landing',visualReference:true,capabilities:['frontend-quality']},
    {intent:'redesign frontend',hasDesignProfile:true}
  ]){const r=routeCapabilities({...input,role:'implementation'});assert.ok(drivers(r).length<=1,JSON.stringify(r));}
  assert.equal(routeCapabilities({intent:'create new landing page',role:'implementation'}).designDriver,'openai-frontend');
  assert.equal(routeCapabilities({intent:'crea dashboard SaaS profesional',role:'implementation'}).designDriver,'openai-frontend');
  assert.equal(routeCapabilities({intent:'crea landing premium editorial',role:'implementation'}).designDriver,'taste');
  assert.throws(()=>routeCapabilities({intent:'create landing',role:'implementation',capabilities:['taste','frontend-quality']}),/CONFLICT/);
  assert.throws(()=>routeCapabilities({intent:'create landing',role:'implementation',capabilities:['taste'],disabled:['ui-core']}),/REQUIREMENT_DENIED/);
  const off=routeCapabilities({intent:'fix regression',role:'implementation',capabilityMode:'off',disabled:['debug-pack','context-budget']});
  assert.deepEqual(off.overlays,[]);assert.ok(off.builtins.includes('debug-pack')&&off.builtins.includes('context-budget')&&off.builtins.includes('code-search'));
  assert.deepEqual(canonicalCapabilityIds(['systematic-debugging']),['debug-pack']);assert.ok(!capabilityRegistry().some(c=>c.id==='systematic-debugging'));
  const weak=routeCapabilities({intent:'professional dashboard',role:'implementation'});assert.equal(weak.confidence,.55);assert.equal(weak.designDriver,'none');
  // Load a new manifest file: neither routing code nor the builtin registry is edited.
  const manifests=path.join(tmp,'manifests');await mkdir(manifests);
  await writeFile(path.join(manifests,'quarkus-jpa.json'),JSON.stringify({id:'quarkus-jpa',kind:'overlay',version:'1',description:'fixture metadata',roles:['implementation'],phases:['implementation'],priority:50,contextCost:'medium',autoApply:'high-confidence',triggers:{intents:['entity migration'],fileGlobs:['**/*.java'],frameworks:['quarkus'],languages:['java'],signals:['persistence-change']}}));
  const catalog=[...capabilityRegistry(),...loadCapabilityManifests(manifests)];
  const strong=routeCapabilities({intent:'entity migration',files:['src/Entity.java'],frameworks:['quarkus'],role:'implementation'},catalog);
  assert.ok(strong.overlays.includes('quarkus-jpa'));assert.equal(strong.scores['quarkus-jpa'],.95);
  const intentOnly=routeCapabilities({intent:'entity migration',role:'implementation'},catalog);assert.ok(!intentOnly.overlays.includes('quarkus-jpa'));assert.match(intentOnly.skipped['quarkus-jpa'],/0.7 below 0.8/);
  assert.ok(routeCapabilities({intent:'other',signals:['persistence-change'],role:'implementation'},catalog).overlays.includes('quarkus-jpa'));
  assert.ok(routeCapabilities({intent:'other',languages:['java'],frameworks:['quarkus'],role:'implementation'},catalog).overlays.includes('quarkus-jpa'));
  assert.ok(!routeCapabilities({intent:'entity migration',files:['src/Entity.java'],frameworks:['quarkus'],role:'validator'},catalog).overlays.includes('quarkus-jpa'));
  assert.ok(!routeCapabilities({intent:'entity migration',files:['src/Entity.java'],frameworks:['quarkus'],role:'implementation',phase:'planning'},catalog).overlays.includes('quarkus-jpa'));
  const budget=new ContextBudgetManager(1000),limit=200;
  for(const [ratio,level] of [[1,'summary'],[1.25,'compact'],[1.5,'handle-only']]){
    budget.used.retrievalTokens=limit*ratio;
    const result=await budget.observation(workspace,{},'repo_read',{content:'large'.repeat(1000),sha256:'abc',evidenceArtifactId:'evidence'});
    assert.equal(result.maskLevel,level);assert.equal(result.sha256,'abc');assert.equal(result.evidenceArtifactId,'evidence');
    assert.ok((result.summary?.length??0)<=(level==='compact'?200:level==='handle-only'?0:600));assert.equal((await loadArtifact(workspace,result.artifactId)).payload.result.content.length,5000);
  }
  budget.accountPrompt({stablePromptTokens:400,capsuleTokens:200,historyTokens:120});assert.equal(budget.snapshot().categoryOverruns.stablePromptTokens,150);
  const same={width:8,height:8,rgba:Buffer.from(Array.from({length:64},()=>[30,60,90,255]).flat())};
  assert.ok(Math.abs(perceptualMetrics(same,same).ssim-1)<1e-10);assert.equal(perceptualMetrics(same,same).colorHistogramIntersection,1);
  const changed={...same,rgba:Buffer.alloc(256,255)};assert.ok(perceptualMetrics(same,changed).ssim<.5);assert.equal(perceptualMetrics(same,changed).colorHistogramIntersection,0);
  await mkdir(repo);const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'});git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.test');await writeFile(path.join(repo,'value.js'),'const value = 1;\n');git('add','.');git('commit','-qm','baseline');await ensureSprint({workspace,title:'patch',projectKey:'patch'});
  const ownerA=await createTask({workspace,repo,title:'owner A',goal:'landing',status:'active'}),ownerB=await createTask({workspace,repo,title:'owner B',goal:'landing',status:'active'}),source=await createTask({workspace,repo,title:'source',goal:'landing',status:'active'}),sources=[ownerA.id,ownerB.id,source.id];
  for(const id of ['taste','security-owasp','ui','systematic-debugging'])await assert.rejects(skillCandidate(workspace,ownerA.id,{id,repeatedPattern:'x',sourceTasks:sources,proposedKind:'overlay',triggerExamples:['landing'],negativeTriggerExamples:['backend'],expectedBenefit:'x',body:'body'}),/CUSTOM_CAPABILITY_ID_CONFLICT/);
  async function trials(id){const groups={with:[],without:[]};for(const enabled of [true,false])for(let i=0;i<3;i++){
    const task=await createTask({workspace,repo,title:'trial',goal:'landing',status:'active',acceptanceCriteria:['case']}),sessionId=`${id}-${enabled}-${i}`,runId=`run-${sessionId}`,time=Date.now();
    await saveRun(workspace,{runId:'context-'+runId,kind:'adaptive.context',taskId:task.id,sessionId,role:'implementation',createdAt:new Date(time-800).toISOString(),requirementVersion:1,caseSignature:benchmarkCaseSignature(task),sourceBeforeHash:await sourceFingerprint(repo),route:{overlays:enabled?[id]:[]}});
    await saveRun(workspace,{runId,kind:'worker.spawn',taskId:task.id,sessionId,model:'synthetic-fixture',profile:'cheap',createdAt:new Date(time-1000).toISOString(),finishedAt:new Date(time-500).toISOString(),telemetry:{durationMs:500,usage:{aiCredits:1,inputTokens:100,outputTokens:20},tools:{total:2},context:{compactions:0}}});
    await saveValidationPack(workspace,{taskId:task.id,sessionId:'validation-'+sessionId,model:'fixture',profile:'validator',content:'synthetic fixture',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'case',status:enabled?'pass':'fail',evidence:'synthetic telemetry fixture'}]}});groups[enabled?'with':'without'].push(runId);
  }return groups;}
  async function promote(owner,id){const candidate=await skillCandidate(workspace,owner.id,{id,repeatedPattern:'landing',sourceTasks:sources,proposedKind:'overlay',triggerExamples:['landing'],negativeTriggerExamples:['backend'],expectedBenefit:'fixture comparison',body:'CUSTOM BODY '.repeat(1000)}),groups=await trials(id);
    const benchHandle=await skillBenchmark(workspace,candidate.artifactId,groups.with,groups.without,[{intent:'landing',shouldTrigger:true,triggered:true,split:'holdout'},{intent:'backend',shouldTrigger:false,triggered:false,split:'holdout'}]);
    const bench=await loadArtifact(workspace,benchHandle.artifactId);
    assert.deepEqual(bench.payload.evaluatedRoles,['implementation']);assert.deepEqual(bench.payload.evaluatedModels,['synthetic-fixture']);assert.deepEqual(bench.payload.evaluatedProfiles,['cheap']);
    const legacy=structuredClone(bench);delete legacy.payload.evaluatedRoles;delete legacy.payload.withCapability.evaluatedRoles;delete legacy.payload.withoutCapability.evaluatedRoles;assert.deepEqual(await approvedBenchmarkRoles(workspace,legacy),['implementation']);
    legacy.payload.withCapability.caseSignatures=[];assert.deepEqual(await approvedBenchmarkRoles(workspace,legacy),[]);
    const decision=await requestDecision({workspace,taskId:owner.id,category:'scope',question:'fixture approval',requiresFreshUserReply:true}),payload=(await loadArtifact(workspace,candidate.artifactId)).payload;
    await resolveDecision({workspace,decisionId:decision.id,freshUserReply:true,answer:JSON.stringify({candidateId:candidate.artifactId,benchmarkId:bench.artifactId,candidateHash:contentHash(payload)}),resolutionCode:'authorize_capability'});
    await promoteSkill(workspace,candidate.artifactId,bench.artifactId,decision.id);return candidate;
  }
  const a=await promote(ownerA,'fixture-a');const profileA=await latestSkillProfile(workspace,repo);
  const b=await promote(ownerB,'fixture-b');const profileB=await latestSkillProfile(workspace,repo);
  assert.deepEqual(profileA.payload.custom.map(c=>c.id),['fixture-a']);assert.deepEqual(profileB.payload.custom.map(c=>c.id),['fixture-a','fixture-b']);assert.equal(profileB.payload.revision,2);
  assert.deepEqual((await workspaceCapabilities(workspace,ownerB,'implementation')).map(c=>c.id),['fixture-a','fixture-b']);
  assert.deepEqual(profileB.payload.custom.map(c=>c.approvedRoles),[['implementation'],['implementation']]);
  for(const role of ['validator','reviewer'])assert.deepEqual(await workspaceCapabilities(workspace,ownerB,role),[]);
  const context=await adaptiveContext(workspace,ownerB,'implementation');for(const id of ['fixture-a','fixture-b']){const body=context.sections.find(s=>s.id===id);assert.ok(body.text.length<2200);const handle=body.text.match(/ART-[a-f0-9]{24}/)[0];assert.equal((await loadArtifact(workspace,handle)).payload.body.length,12000);}
  const page=await makeCapabilityResourceTool(workspace,ownerB.id,'implementation').handler({id:'fixture-a',offset:11000,limit:1000},{});assert.equal(page.totalCharacters,12000);assert.equal(page.content.length,1000);
  const tight=await adaptiveContext(workspace,ownerB,'implementation',[],[],100);assert.ok(tight.sections.filter(s=>s.id.startsWith('fixture-')).every(s=>s.text.length<200));
  await updateTask({workspace,id:ownerB.id,capabilitySettings:{mode:'off',capabilities:[]}});assert.deepEqual(await workspaceCapabilities(workspace,await loadTask(workspace,ownerB.id),'implementation'),[]);
  const handlers=new Map();registerAdaptiveTools({registerTool:(name,config,handler)=>handlers.set(name,handler)},{getClient:async()=>({}),resolveRepo:()=>repo});
  await handlers.get('set_capabilities')({workspace,taskId:ownerB.id,mode:'auto',capabilities:[],disabled:['fixture-b']});const disabledContext=await adaptiveContext(workspace,await loadTask(workspace,ownerB.id),'implementation');assert.ok(disabledContext.route.overlays.includes('fixture-a'));assert.ok(!disabledContext.route.overlays.includes('fixture-b'));
  const otherRepo=path.join(tmp,'other');await mkdir(otherRepo);const other=await createTask({workspace,repo:otherRepo,title:'other',goal:'landing',status:'active'});assert.deepEqual(await workspaceCapabilities(workspace,other,'implementation'),[]);
  // A later profile for another repo cannot hide the first repo's approvals.
  await saveArtifact(workspace,'SKILL_PROFILE',{revision:1,custom:[],preferred:[],disabled:[]},{repo:otherRepo,taskId:other.id,requirementVersion:1});assert.equal((await workspaceCapabilities(workspace,ownerA,'implementation')).length,2);
  const resourceCandidate=await skillCandidate(workspace,source.id,{id:'fixture-resource',repeatedPattern:'landing',sourceTasks:sources,proposedKind:'resource',triggerExamples:['landing'],negativeTriggerExamples:['backend'],expectedBenefit:'paged resource',body:'RESOURCE BODY '.repeat(800)});
  await updateTask({workspace,id:source.id,capabilitySettings:{mode:'auto',capabilities:[],evaluationCandidates:[resourceCandidate.artifactId]}});
  const resourceContext=await adaptiveContext(workspace,await loadTask(workspace,source.id),'implementation');
  assert.ok(resourceContext.route.resources.includes('fixture-resource'));assert.ok(!resourceContext.sections.some(s=>s.text.includes('RESOURCE BODY')));
  const resourcePage=await makeCapabilityResourceTool(workspace,source.id,'implementation').handler({id:'fixture-resource',offset:0,limit:100},{});assert.equal(resourcePage.content.length,100);assert.equal(resourcePage.totalCharacters,11200);
  const denied=await createTask({workspace,repo,title:'policy',goal:'debug regression',status:'active',executionPolicy:{runTests:false,runBuild:false,editProduction:true,editTests:false,commit:false,updatedAt:new Date().toISOString()}});
  await assert.rejects(assertDebugEdit(workspace,denied),/SOURCE_EVIDENCE_REQUIRED/);assert.equal((await listArtifacts(workspace,'BLOCKER_PACK',denied.id)).length,0);
  const pack=(await currentDebug(workspace,denied)).payload,limitArtifact=await loadArtifact(workspace,pack.reproduction.evidence[0]);assert.equal(limitArtifact.kind,'EXECUTION_POLICY_LIMIT');assert.equal(limitArtifact.payload.confidence,undefined);
  await updateTask({workspace,id:denied.id,executionPolicy:{...denied.executionPolicy,runTests:true,updatedAt:new Date().toISOString()}});await assert.rejects(recordDebugPack(workspace,pack),/POLICY_LIMIT_STALE|EVIDENCE_STALE/);
  const legacy=await createTask({workspace,repo,title:'legacy policy',goal:'debug legacy regression',status:'active',executionPolicy:{runTests:false,runBuild:false,editProduction:true,editTests:false,commit:false,updatedAt:new Date().toISOString()}}),legacyPack=(await currentDebug(workspace,legacy)).payload;
  const legacyBlocker=await saveArtifact(workspace,'BLOCKER_PACK',{policyLimited:true,confidence:'confirmed',attemptedExecution:false},{taskId:legacy.id,requirementVersion:1});
  await saveArtifact(workspace,'DEBUG_PACK',{...legacyPack,revision:5,reproduction:{status:'blocked',evidence:[legacyBlocker.artifactId]}},{taskId:legacy.id,requirementVersion:1});
  await assert.rejects(assertDebugEdit(workspace,legacy),/SOURCE_EVIDENCE_REQUIRED/);const migrated=await currentDebug(workspace,legacy);assert.equal((await loadArtifact(workspace,migrated.payload.reproduction.evidence[0])).kind,'EXECUTION_POLICY_LIMIT');assert.equal(migrated.payload.revision,6);
  console.log('V6.0.1 patch passed: classifier, shared version, declarative manifest loading/confidence, exclusive drivers, enforced builtins, conservative policy limits, accumulated approved profiles, bounded custom bodies, progressive masks, perceptual diagnostics. Workbench telemetry and approvals are explicit fixtures.');
}finally{await rm(tmp,{recursive:true,force:true});}
