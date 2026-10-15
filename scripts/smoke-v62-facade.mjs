import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { ensureShadow, stageShadow, certifyShadow, shadowFingerprint, publishShadow } from '../dist/shadow.js';
import { buildPatchGraph } from '../dist/patchgraph.js';
import { passAuditGate } from './support/audit-fixture.mjs';
import { listRuns, listTasks, loadTask, saveEvidencePack, saveValidationPack, listWorkers, requestDecision, resolveDecision } from '../dist/state.js';
import { SUPERVISOR_TOOLS, SUPERVISOR_ARTIFACT_PAGE_DEFAULT, SUPERVISOR_ARTIFACT_PAGE_MAX, facadeAuthority, facadeAuthorizedRollover, facadeValidationStopTransition, facadeWorkerOutputRepair, compactFacadeWorkerStatus, parseShadowConflictFiles, facadeFinalCoverageReady, requiresRebasedImplementationLane, implementationHandoffState, selectFacadeFreshRoutingDecision, selectFacadeImplementationProfile, selectFacadeWorkerSession, facadeValidationRepairTransition } from '../dist/supervisor-facade.js';
import { parseScoutImplementationProfile } from '../dist/scout.js';
import { cheapGovernorValidationRequired, facadeValidationRecheckEligibility } from '../dist/intelligence.js';
import { evaluateFinalCoverageContract, currentShadowPublicationStatus } from '../dist/final-coverage.js';
import { buildSessionTrace } from '../dist/trace.js';
import { validateDeviceProfile, physicalCommand, executePhysical } from '../dist/physical-validator.js';
const root=fileURLToPath(new URL('..',import.meta.url));
const profile=()=>validateDeviceProfile({device:'fixture-tv',serial:'192.168.1.45:5555',capabilities:['adb.read','adb.input','screenshot','docker.logs','localhost.http'],allowedPackages:['com.example.player'],allowedContainers:['gateway'],allowedHttp:[{origin:'http://127.0.0.1:8080',pathPrefix:'/health'}],expiresAt:new Date(Date.now()+60000).toISOString()});
test('first implementation handoff ignores failed prep after valid completed evidence',()=>{
 const recovered=implementationHandoffState([{role:'scout',status:'completed'},{role:'scout',status:'failed'}]);
 assert.equal(recovered.canSpawnFirstImplementation,true);
 assert.equal(implementationHandoffState([{role:'planner',status:'completed'}]).canSpawnFirstImplementation,true);
 assert.equal(implementationHandoffState([{role:'scout',status:'running'}]).canSpawnFirstImplementation,false);
 assert.equal(implementationHandoffState([{role:'scout',status:'failed'}]).canSpawnFirstImplementation,false);
 assert.equal(implementationHandoffState([{role:'scout',status:'completed'},{role:'implementation',status:'failed'}]).canSpawnFirstImplementation,false);
 assert.equal(implementationHandoffState([{role:null,status:'completed'}]).canSpawnFirstImplementation,false);
});
test('Scout implementation profile is parsed independently from route',()=>{
 assert.equal(parseScoutImplementationProfile('IMPLEMENTATION_PROFILE: mechanical\nROUTING_DECISION: default'),'mechanical');
 assert.equal(parseScoutImplementationProfile('IMPLEMENTATION_PROFILE: agentic\nROUTING_DECISION: default'),'agentic');
 assert.equal(parseScoutImplementationProfile('IMPLEMENTATION_PROFILE: deep\nROUTING_DECISION: deep'),'deep');
 assert.equal(parseScoutImplementationProfile('ROUTING_DECISION: default'),'unknown');
});
test('Standard facade auto-routes bounded profiles but keeps coding_strong explicit',()=>{
 assert.deepEqual(selectFacadeImplementationProfile({modelPreset:'standard_pro',evidenceProfile:'mechanical'}),{profile:'mechanical',source:'scout_evidence'});
 assert.deepEqual(selectFacadeImplementationProfile({modelPreset:'standard_pro',evidenceProfile:'agentic'}),{profile:'agentic',source:'scout_evidence'});
 assert.deepEqual(selectFacadeImplementationProfile({modelPreset:'standard_pro',evidenceProfile:'mechanical',availableProfiles:['cheap','agentic','default','deep']}),{profile:'cheap',source:'safe_default'});
 assert.deepEqual(selectFacadeImplementationProfile({modelPreset:'cheap_pro',evidenceProfile:'agentic'}),{profile:'cheap',source:'safe_default'});
 assert.throws(()=>selectFacadeImplementationProfile({modelPreset:'standard_pro',evidenceProfile:'cheap',requestedProfile:'coding_strong',benchmarkReason:'compare',availableProfiles:['cheap','agentic']}),/PROFILE_UNAVAILABLE/);
 assert.throws(()=>selectFacadeImplementationProfile({modelPreset:'standard_pro',evidenceProfile:'cheap',requestedProfile:'coding_strong'}),/BENCHMARK_REASON_REQUIRED/);
 assert.deepEqual(selectFacadeImplementationProfile({modelPreset:'standard_pro',evidenceProfile:'cheap',requestedProfile:'coding_strong',benchmarkReason:'Compare verified solution efficiency'}),{profile:'coding_strong',source:'explicit'});
 assert.throws(()=>selectFacadeImplementationProfile({modelPreset:'standard_pro',evidenceProfile:'agentic',requestedProfile:'cheap',existingProfile:'agentic'}),/PROFILE_CHANGE_REQUIRES_NEW_LANE/);
});
test('Facade absorbs only already-authorized same-lane rollovers',()=>{
 assert.equal(facadeAuthorizedRollover({}, {sessionId:'worker-1',profile:'cheap'}, 'continue'),null);
 assert.deepEqual(facadeAuthorizedRollover({needsAuthorizedRollover:true,sessionId:'worker-1'},{sessionId:'worker-1',profile:'cheap'},'exact remainder'),{
  sourceSessionId:'worker-1',message:'exact remainder',profile:'cheap',reason:'Facade absorbed an already-authorized same-lane rollover after soft-target pressure'
 });
 assert.equal(facadeAuthorizedRollover({needsAuthorizedRollover:true},null,'continue'),null);
});

test('Cheap governor grants exactly one control-plane Validator pass',()=>{
 const runs=[
  {taskId:'T',kind:'worker.continue',role:'implementation',cheapGovernorTriggered:true,finishedAt:'2026-10-06T00:00:02.000Z'},
 ];
 assert.equal(cheapGovernorValidationRequired(runs,'T'),true);
 const failedValidation=[...runs,{taskId:'T',kind:'worker.validator',role:'validator',error:'transport',finishedAt:'2026-10-06T00:00:03.000Z'}];
 assert.equal(cheapGovernorValidationRequired(failedValidation,'T'),true);
 const validated=[...failedValidation,{taskId:'T',kind:'worker.validator',role:'validator',finishedAt:'2026-10-06T00:00:03.500Z'}];
 assert.equal(cheapGovernorValidationRequired(validated,'T'),false);
 const newGovernor=[...validated,{taskId:'T',kind:'worker.rollover',role:'implementation',cheapGovernorTriggered:true,finishedAt:'2026-10-06T00:00:04.000Z'}];
 assert.equal(cheapGovernorValidationRequired(newGovernor,'T'),true);
 assert.equal(cheapGovernorValidationRequired(newGovernor,'OTHER'),false);
});

test('Facade wait/status never prioritize an older stale running record over the latest Validator',()=>{
 const workers=[
  {sessionId:'impl-old-running',role:'implementation',status:'running',createdAt:'2026-10-06T00:00:01Z',updatedAt:'2026-10-06T00:00:02Z'},
  {sessionId:'validator-newer',role:'validator',status:'completed',createdAt:'2026-10-06T00:00:03Z',updatedAt:'2026-10-06T00:00:05Z'},
 ];
 assert.equal(selectFacadeWorkerSession(workers)?.sessionId,'validator-newer');
 assert.equal(selectFacadeWorkerSession([{...workers[0],status:'completed'},workers[1]])?.sessionId,'validator-newer');
 assert.equal(selectFacadeWorkerSession([{sessionId:'validator-running',role:'validator',status:'running',createdAt:'2026-10-06T00:00:04Z'}])?.sessionId,'validator-running');
 assert.equal(selectFacadeWorkerSession([]),null);
});

test('Legacy zero-criteria FINAL coverage is valid only for an actually empty authoritative contract',()=>{
 const task={id:'ORCH-009',requirementVersion:1,acceptanceCriteria:[],requirementItems:[]};
 const candidate={createdAt:'2026-10-07T21:15:00.000Z'};
 const validation={createdAt:'2026-10-07T21:16:00.000Z',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[],requirements:[]}};
 assert.equal(evaluateFinalCoverageContract(task,validation,candidate).ready,true);
 assert.equal(evaluateFinalCoverageContract(task,validation,candidate).reason,'zero_authoritative_criteria_covered');
 assert.equal(evaluateFinalCoverageContract({...task,acceptanceCriteria:['npm run check']},validation,candidate).ready,false);
 assert.equal(evaluateFinalCoverageContract({...task,requirementItems:[{id:'REQ-1',status:'active',authority:'USER'}]},validation,candidate).ready,false);
 assert.equal(evaluateFinalCoverageContract(task,{...validation,recommendedAction:'cheap'},candidate).ready,false);
 assert.equal(evaluateFinalCoverageContract(task,{...validation,finalCoverage:{requirementVersion:0,criteria:[],requirements:[]}},candidate).ready,false);
 assert.equal(evaluateFinalCoverageContract(task,{...validation,createdAt:'2026-10-07T21:14:00.000Z'},candidate).ready,false);
});
test('Current published candidate supersedes unpublished historic shadow lanes, never newer unvalidated edits',()=>{
 const old={artifactId:'ART-old',createdAt:'2026-10-06T12:00:00Z',metadata:{requirementVersion:1},payload:{changedFiles:['main.ts']}};
 const current={...old,artifactId:'ART-current',createdAt:'2026-10-07T12:00:00Z'};
 const receipt={artifactId:'ART-publish',metadata:{requirementVersion:1},payload:{candidateId:'ART-current'}};
 assert.equal(currentShadowPublicationStatus([old,current],[receipt],1).ready,true);
 assert.equal(currentShadowPublicationStatus([old,current],[{...receipt,payload:{candidateId:'ART-old'}}],1).ready,false);
 assert.equal(currentShadowPublicationStatus([old,current],[{...receipt,metadata:{requirementVersion:2}}],1).ready,false);
 assert.equal(currentShadowPublicationStatus([old,current],[receipt],2).reason,'no_candidate');
});

test('FINAL validation coverage must refer to current candidate, never stale pre-rebase proof',()=>{
 const candidate={createdAt:'2026-10-07T21:15:00.000Z'};
 const validation={createdAt:'2026-10-07T21:14:00.000Z',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'syntax',status:'pass',evidence:'PROCESS_RESULT-1'}]}};
 assert.equal(facadeFinalCoverageReady(validation,candidate,1),false);
 assert.equal(facadeFinalCoverageReady({...validation,createdAt:'2026-10-07T21:16:00.000Z'},candidate,1),true);
 assert.equal(facadeFinalCoverageReady({...validation,createdAt:'2026-10-07T21:16:00.000Z'},candidate,2),false);
});

test('Fresh worker lane is required for follow-up fixes on a deterministically rebased candidate',()=>{
 assert.equal(requiresRebasedImplementationLane({sessionId:'rebase-corrected'}, {sessionId:'worker-old'}),true);
 assert.equal(requiresRebasedImplementationLane({sessionId:'rebase-corrected'}, {sessionId:'rebase-corrected'}),false);
 assert.equal(requiresRebasedImplementationLane({sessionId:'worker-normal'}, {sessionId:'worker-old'}),false);
 assert.equal(requiresRebasedImplementationLane(null, {sessionId:'worker-old'}),false);
});

test('Facade materialization conflicts report precise files, never policy retry guessing',()=>{
 assert.deepEqual(parseShadowConflictFiles('SHADOW_CONFLICT_FILES: local target files diverged: ["src/supervisor-facade.ts","install.sh"]'),['src/supervisor-facade.ts','install.sh']);
 assert.deepEqual(parseShadowConflictFiles('SHADOW_REBASE_CONFLICT_FILES: overlapping paths: ["src/supervisor-facade.ts"]'),['src/supervisor-facade.ts']);
 assert.deepEqual(parseShadowConflictFiles('SHADOW_CONFLICT: legacy error with no exact file list'),[]);
 assert.deepEqual(parseShadowConflictFiles('SHADOW_CONFLICT_FILES: [invalid]'),[]);
});

test('Task status summarizes worker instead of paginating oversized worker results',()=>{
  const compact=compactFacadeWorkerStatus({found:true,staleRunning:false,worker:{sessionId:'w1',role:'implementation',profile:'cheap',status:'completed',lastRunId:'r1',updatedAt:'2026-10-07',result:'x'.repeat(100000),telemetry:{giant:'x'.repeat(10000)}}});
  assert.equal(compact.worker.sessionId,'w1');assert.equal(compact.worker.status,'completed');
  assert.equal(JSON.stringify(compact).includes('giant'),false);
  assert(JSON.stringify(compact).length<500);
});

test('Facade auto-hydrates exactly one fresh resolved material decision',()=>{
 const eligible={id:'DEC-1',status:'resolved',freshUserReplyConfirmed:true,category:'scope'};
 assert.equal(selectFacadeFreshRoutingDecision([eligible])?.id,'DEC-1');
 assert.equal(selectFacadeFreshRoutingDecision([{...eligible,freshUserReplyConfirmed:false}]),null);
 assert.equal(selectFacadeFreshRoutingDecision([eligible,{...eligible,id:'DEC-2',category:'architecture'}]),null);
 assert.equal(selectFacadeFreshRoutingDecision([{...eligible,category:'budget'}]),null);
});

test('Facade repairs implementation ownership output but stops redundant Validator retries',()=>{
 const msg='EXECUTION_OWNERSHIP_GUARD: valid structured reason required';
 const implementation=facadeWorkerOutputRepair('work_implement',msg,{});assert.equal(implementation.reason,'worker_output_invalid');assert.equal(implementation.next.tool,'work_implement');
 const validator=facadeWorkerOutputRepair('work_validate',msg,{finalValidation:true});assert.equal(validator.reason,'validator_output_invalid');assert.equal(validator.next.stop,true);assert.equal(validator.next.noAutomaticRetry,true);assert.equal(validator.next.tool,undefined);
 assert.equal(facadeWorkerOutputRepair('work_validate','other error',{}),null);
});

test('VALID stop is translated into deterministic public transitions',()=>{
 const infra={id:'VALID-infra',recommendedAction:'stop',failure:{classification:'infra'},repeatedFailureCount:0,finalCoverage:null};
 assert.equal(facadeValidationRecheckEligibility(infra,infra.id).allowed,true);
 const recheck=facadeValidationStopTransition(infra);assert.equal(recheck.reason,'validation_recheck_required');assert.equal(recheck.next.tool,'work_validate');assert.equal(recheck.next.parameters.controlRecheckValidationId,infra.id);
 assert.equal(facadeValidationRecheckEligibility({...infra,repeatedFailureCount:1},infra.id).allowed,false);
 const slice=facadeValidationStopTransition({id:'VALID-slice',recommendedAction:'stop',stopScope:{kind:'stop_repairing_current_slice',planId:'PLAN-1',sliceKey:'prep'}});assert.equal(slice.reason,'validation_slice_complete');assert.equal(slice.next.action,'complete_slice');
 const uncovered=facadeValidationStopTransition({id:'VALID-final',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[]}});assert.equal(uncovered.reason,'candidate_proof_required');assert.equal(uncovered.next.tool,'work_validate');
 const final=facadeValidationStopTransition({id:'VALID-final',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[]}},{publicationProofReady:true});assert.equal(final.reason,'validation_ready_to_publish');assert.equal(final.next.tool,'work_publish');
 const legacy=facadeValidationStopTransition({id:'VALID-stop',recommendedAction:'stop'});assert.equal(legacy.reason,'validation_stop_requires_final_check');assert.equal(legacy.next.parameters.finalValidation,true);
});

test('device grants expire and do not infer unbounded access',()=>{
 assert.throws(()=>validateDeviceProfile({...profile(),expiresAt:new Date(0).toISOString()}),/EXPIRED/);
 assert.throws(()=>validateDeviceProfile({...profile(),serial:'x; rm -rf /'}));
 for(const origin of ['http://localhost:8080','https://127.0.0.1:8080','http://example.com','http://127.0.0.1:8080/path'])assert.throws(()=>validateDeviceProfile({...profile(),allowedHttp:[{origin,pathPrefix:'/'}]}),/BOUNDS/);
});
test('session trace separates supervisor facade and worker telemetry',()=>{
 const runs=[
  {runId:'turn-1',kind:'supervisor.turn',boundarySource:'begin_supervisor_turn',client:'copilot-cli',requestId:'message-1',createdAt:'2026-10-06T00:00:00.000Z'},
  {runId:'facade-1',kind:'supervisor.facade.call',tool:'work_decide',operationClass:'operation',client:'copilot-cli',requestId:'message-1',taskId:'T',success:false,failureClass:'contract',createdAt:'2026-10-06T00:00:01.000Z'},
  {runId:'facade-2',kind:'supervisor.facade.call',tool:'work_decide',operationClass:'operation',client:'copilot-cli',requestId:'message-1',taskId:'T',success:true,createdAt:'2026-10-06T00:00:02.000Z'},
  {runId:'page-1',kind:'supervisor.facade.call',tool:'work_status',operationClass:'artifact_pagination',client:'copilot-cli',requestId:'message-1',taskId:'T',success:true,createdAt:'2026-10-06T00:00:02.100Z'},
  {runId:'page-2',kind:'supervisor.facade.call',tool:'work_status',operationClass:'artifact_pagination',client:'copilot-cli',requestId:'message-1',taskId:'T',success:true,createdAt:'2026-10-06T00:00:02.200Z'},
  {runId:'poll-1',kind:'supervisor.facade.call',tool:'work_wait',operationClass:'polling',client:'copilot-cli',requestId:'message-1',taskId:'T',success:true,createdAt:'2026-10-06T00:00:02.300Z'},
  {runId:'worker-1',kind:'worker.scout',role:'scout',profile:'scout',taskId:'T',createdAt:'2026-10-06T00:00:03.000Z',telemetry:{durationMs:10,usage:{creditsObserved:true,aiCredits:.4,modelCalls:4,inputTokens:10,outputTokens:2,reasoningTokens:1,cacheReadTokens:5,cacheWriteTokens:0},tools:{total:18,failures:0,validationCheckFailures:0,infrastructureFailures:0,contractFailures:0,editFailures:0,timeouts:0},context:{compactions:0}}},
 ];
 const report=buildSessionTrace(runs,1,'full',false,null);
 assert.equal(report.coverage.telemetryScope,'supervisor-facade+orchestrator-workers');
 assert.equal(report.coverage.supervisorNativeToolsObserved,true);
 assert.equal(report.coverage.supervisorTransportValidationObserved,false);
 assert.equal(report.supervisor.calls,5);assert.equal(report.supervisor.contractErrors,1);assert.equal(report.supervisor.retries,1);assert.equal(report.supervisor.schemaProbeLikeRetries,1);assert.equal(report.supervisor.artifactPaginationCalls,2);assert.equal(report.supervisor.pollingCalls,1);assert.equal(report.supervisor.sameToolRepairs,1);
 assert.equal(report.workflowTotals.workerModelCalls,4);assert.equal(report.workflowTotals.workerToolCalls,18);assert.equal(report.workflowTotals.aiCredits,.4);
 assert(!report.warnings.includes('supervisor_activity_not_observed'));assert(report.warnings.includes('supervisor_transport_validation_not_observed'));
});
test('physical commands keep exact device, package and container bounds',()=>{
 const p=profile();assert.deepEqual(physicalCommand(p,{kind:'adb.read',property:'ro.product.model'}).args,['-H','127.0.0.1','-P','5037','-s',p.serial,'shell','getprop','ro.product.model']);
 assert.throws(()=>physicalCommand(p,{kind:'adb.input',package:'com.other.app',keyCode:'23'}),/PACKAGE/);
 assert.throws(()=>physicalCommand(p,{kind:'adb.input',package:'com.example.player',keyCode:'3'}));
 assert.throws(()=>physicalCommand(p,{kind:'docker.logs',container:'other'}),/CONTAINER/);
 assert.throws(()=>physicalCommand(p,{kind:'adb.read',property:'ro.product.model',args:['shell','rm']}));
 assert.throws(()=>physicalCommand({...p,capabilities:['adb.read']},{kind:'docker.logs',container:'gateway'}),/CAPABILITY/);
});
test('HTTP bounds reject other ports, paths, credentials, queries and redirects-by-path',()=>{
 for(const url of ['http://127.0.0.1:8081/health','http://127.0.0.1:8080/healthx','http://u:p@127.0.0.1:8080/health','http://127.0.0.1:8080/health?token=x','http://example.com/health','http://127.0.0.1:8080/health/%2e%2e/secret'])assert.throws(()=>physicalCommand(profile(),{kind:'localhost.http',url}),/NETWORK/);
 assert.equal(physicalCommand(profile(),{kind:'localhost.http',url:'http://127.0.0.1:8080/health/ready'}).kind,'http');
});
test('input refuses unknown foreground and does not issue keyevent',async()=>{
 const calls=[];await assert.rejects(executePhysical(profile(),{kind:'adb.input',package:'com.example.player',keyCode:'23'},async(p,args)=>{calls.push(args);return Buffer.from('mResumedActivity: ActivityRecord{ com.other.app/Main }');}),/FOREGROUND/);assert.equal(calls.length,1);
});
test('screenshots validate PNG and preserve evidence, not audio/video PASS',async()=>{
 const png=Buffer.from([137,80,78,71,13,10,26,10,0]);let calls=0;
 const result=await executePhysical(profile(),{kind:'screenshot',package:'com.example.player'},async(p,args,binary)=>{calls++;return binary?png:Buffer.from('mResumedActivity: ActivityRecord{ com.example.player/Main }');});
 assert.equal(calls,2);assert.equal(result.status,'observed');assert.equal(result.mimeType,'image/png');assert.equal(result.passed,undefined);
});
test('physical log observations redact token-like credentials',async()=>{
 const result=await executePhysical(profile(),{kind:'docker.logs',container:'gateway'},async()=>Buffer.from('Authorization: Bearer secret-auth-token'));
 assert(!result.output.includes('secret-auth-token'));
});
test('actual MCP facade lists advertised tools and preserves task, turn and Git gates without an SDK',async()=>{
 const temp=await mkdtemp('/tmp/orch-facade-'),repo=path.join(temp,'repo');let workspace=path.join(temp,'state');await mkdir(repo);await mkdir(workspace);
 execFileSync('git',['init','-q',repo]);execFileSync('git',['-C',repo,'config','user.name','Fixture']);execFileSync('git',['-C',repo,'config','user.email','fixture@localhost']);execFileSync('git',['-C',repo,'commit','--allow-empty','-qm','fixture']);
 const models=path.join(temp,'models.json');await writeFile(models,JSON.stringify({profiles:{premium_probe:{model:'offline-planner-fixture',maxAiCredits:30,targetAiCredits:5},planner_small:{model:'offline-planner-fixture',maxAiCredits:30,targetAiCredits:4},cheap:{model:'offline-fixture',maxAiCredits:30,targetAiCredits:12},validator:{model:'offline-validator-fixture',maxAiCredits:30,targetAiCredits:8}}}));
 const serverFile=path.join(temp,'server.mjs');await writeFile(serverFile,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))}; import {buildServer} from ${JSON.stringify(pathToFileURL(path.join(root,'dist/index.js')).href)}; let plannerCalls=0;const resumed=id=>({sessionId:id,on:()=>{},rpc:{usage:{getMetrics:async()=>({totalNanoAiu:0,modelMetrics:{}})}},send:async()=>{},abort:async()=>{},disconnect:async()=>{},sendAndWait:async()=>({data:{content:'Recovered stale implementation fixture'}})});const fake={resumeSession:async id=>resumed(id),createSession:async options=>{if(!options.availableTools.includes('planner_checkpoint')||options.availableTools.includes('source_edit'))throw new Error('NO_SDK_ALLOWED');plannerCalls++;let credits=0;return {sessionId:options.sessionId,on:()=>{},rpc:{usage:{getMetrics:async()=>({totalNanoAiu:credits,modelMetrics:{}})}},send:async()=>{},abort:async()=>{},disconnect:async()=>{},sendAndWait:async({prompt})=>{if(!prompt.includes('PLANNER_FIXTURE'))throw new Error('NO_SDK_ALLOWED');if(plannerCalls===1){const tool=options.tools.find(t=>t.name==='planner_checkpoint');const guard=await options.hooks.onPreToolUse({toolName:'planner_checkpoint',toolArgs:{}});if(guard.permissionDecision!=='allow')throw new Error('CHECKPOINT_POLICY_FAILED');await tool.handler({groups:[{key:'groupA',summary:'Bounded architecture decision',criterionIndexes:[1]}],missing:['remaining synthesis']});}else if(!prompt.includes('groupA'))throw new Error('CHECKPOINT_NOT_REUSED');credits=7e9;throw new Error('PREMIUM_PROBE_BUDGET_GUARD: offline yield fixture');}};}};serveStdio(()=>buildServer({surface:'supervisor',getClient:async()=>fake}));`);
 const child=spawn(process.execPath,[serverFile],{cwd:repo,env:{...process.env,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_MODELS_CONFIG:models,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_SPRINTS_ROOT:temp,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(temp,'diagnostics')},stdio:['pipe','pipe','pipe']});
 let buffer='',id=0,stderr='';const pending=new Map();child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stderr.on('data',d=>stderr+=d);
 child.stdout.on('data',data=>{buffer+=data;while(buffer.includes('\n')){const end=buffer.indexOf('\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+1);try{const r=JSON.parse(line);pending.get(r.id)?.(r);pending.delete(r.id);}catch{}}});
 async function rpc(method,params){const n=++id;let timer;const reply=new Promise(resolve=>pending.set(n,resolve));child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');try{return await Promise.race([reply,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error(stderr+' timed out '+method)),5000))]);}finally{clearTimeout(timer);}}
 async function call(name,args){const response=await rpc('tools/call',{name,arguments:args});if(response.error)throw new Error(JSON.stringify(response.error));return response.result;}
 const decoded=r=>JSON.parse(r.content[0].text);
 try {
  await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fixture',version:'1'}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  const listed=(await rpc('tools/list',{})).result.tools;const names=listed.map(t=>t.name).sort();assert.deepEqual(names,[...SUPERVISOR_TOOLS].sort());const investigateSchema=listed.find(t=>t.name==='work_investigate').inputSchema;assert(!investigateSchema.required?.includes('instruction'),'work_investigate transport schema must tolerate omitted instruction so durable goal fallback can run');const statusSchema=listed.find(t=>t.name==='work_status').inputSchema;assert.equal(SUPERVISOR_ARTIFACT_PAGE_DEFAULT,3500);assert.equal(SUPERVISOR_ARTIFACT_PAGE_MAX,6000);assert(statusSchema.properties.limit.maximum>SUPERVISOR_ARTIFACT_PAGE_MAX);const beginSchema=listed.find(t=>t.name==='work_begin').inputSchema;assert(beginSchema.required?.includes('client'),'work_begin must advertise client as required');for(const key of ['objectiveKey','title','goal','resumeTaskId','requestId'])assert(!beginSchema.required?.includes(key),`${key} must stay optional at transport level so resumeTaskId can bypass objective reconstruction`);
  const emptyBegin=await call('work_begin',{});assert(!emptyBegin.isError,emptyBegin.content?.[0]?.text);const repairedBegin=decoded(emptyBegin);assert.equal(repairedBegin.blocked,true);assert.equal(repairedBegin.reason,'work_begin_arguments_required');assert.deepEqual(repairedBegin.missing,['client','objectiveKey','title','goal']);assert(!repairedBegin.next.required.includes('requestId'));
  for(const name of ['work_status','work_wait']){const missing=await call(name,{});assert(!missing.isError,missing.content?.[0]?.text);const repair=decoded(missing);assert.equal(repair.blocked,true);assert.equal(repair.reason,'work_context_required');assert.equal(repair.next.tool,'work_begin');assert.deepEqual(repair.missing,['workspace','taskId']);}
  const missingUsage=await call('work_usage',{});assert(!missingUsage.isError,missingUsage.content?.[0]?.text);assert.equal(decoded(missingUsage).reason,'work_context_required');
  const turnsBeforeDiagnostics=(await listRuns(workspace)).filter(r=>r.kind==='supervisor.turn').length;
  const globalUsage=await call('work_usage',{kind:'global',parameters:{period:'day',includeQuota:false}});assert(!globalUsage.isError,globalUsage.content?.[0]?.text);
  const traceUsage=await call('work_usage',{kind:'trace',parameters:{includeQuota:false}});assert(!traceUsage.isError,traceUsage.content?.[0]?.text);
  assert.equal((await listRuns(workspace)).filter(r=>r.kind==='supervisor.turn').length,turnsBeforeDiagnostics,'global/trace diagnostics must not create a work boundary');
  const badBeginAux=decoded(await call('work_begin',{client:'codex',repo,objectiveKey:'bad-aux',title:'Bad aux',goal:'No boundary',acceptanceCriteria:'not-an-array'}));assert.equal(badBeginAux.reason,'work_arguments_invalid');assert.deepEqual(badBeginAux.invalid,['acceptanceCriteria']);
  const begin={client:'codex',repo,objectiveKey:'fixture',title:'Fixture',goal:'Bounded change',acceptanceCriteria:['syntax']};
  const opened=await call('work_begin',begin);assert(!opened.isError,opened.content?.[0]?.text);const work=decoded(opened);workspace=work.workspace;assert(work.taskId);assert.equal(work.turnToken,undefined);assert.equal(work.requestIdSource,'server_generated');assert.match(work.workContext.requestId,/^facade-msg-/);assert.deepEqual(work.workContext,{workspace,client:'codex',requestId:work.workContext.requestId,taskId:work.taskId});assert.deepEqual(work.next.investigate.required,['instruction']);assert.match(work.next.decide.actions.request,/category/);
  const replayedServerId=decoded(await call('work_begin',{...begin,requestId:work.workContext.requestId}));assert.equal(replayedServerId.taskId,work.taskId);assert.equal(replayedServerId.requestIdSource,'legacy_hint_ignored');assert.equal(replayedServerId.requestIdRebased,true);assert.notEqual(replayedServerId.workContext.requestId,work.workContext.requestId);assert.match(replayedServerId.workContext.requestId,/^facade-msg-/);
  const input={...replayedServerId.workContext};
  const artifactsModule=await import('../dist/artifacts.js');

  const globalDiagnostic=await artifactsModule.saveArtifact(workspace,'SUPERVISOR_RESULT',{kind:'trace',payload:'x'.repeat(5000)},{requirementVersion:1});
  const globalDiagnosticRead=await call('work_status',{workspace,artifactId:globalDiagnostic.artifactId});assert(!globalDiagnosticRead.isError,globalDiagnosticRead.content?.[0]?.text);const globalDiagnosticPage=decoded(globalDiagnosticRead);assert.equal(globalDiagnosticPage.artifactId,globalDiagnostic.artifactId);assert.equal(globalDiagnosticPage.content.length,SUPERVISOR_ARTIFACT_PAGE_DEFAULT);assert.equal(globalDiagnosticPage.nextOffset,SUPERVISOR_ARTIFACT_PAGE_DEFAULT);
  const oversizedPage=decoded(await call('work_status',{workspace,artifactId:globalDiagnostic.artifactId,limit:12000}));assert(oversizedPage.content.length<=SUPERVISOR_ARTIFACT_PAGE_MAX);/* the clamp is only observable when the fixture exceeds MAX (v7.6 fixture is shorter) */if(oversizedPage.nextOffset!==null){assert.equal(oversizedPage.content.length,SUPERVISOR_ARTIFACT_PAGE_MAX);assert.equal(oversizedPage.nextOffset,SUPERVISOR_ARTIFACT_PAGE_MAX);}
  const plainReport='Literal report: "quoted column"\nUUID evidence\n'.repeat(180);
  const reportArtifact=await artifactsModule.saveArtifact(workspace,'SUPERVISOR_RESULT',{result:plainReport,usage:{doNotInject:'verbose metadata'}},{taskId:work.taskId,requirementVersion:1});
  // Exercise the real MCP schema/transport, not only artifactRead or a hand-called handler.
  const descriptor={workspace,taskId:work.taskId,artifactId:reportArtifact.artifactId,section:'result',offset:0,limit:2000};
  let recoveredReportText='',pageOffset=0;
  do{const page=decoded(await call('work_status',{...descriptor,offset:pageOffset}));assert.equal(page.section,'result');assert.equal(page.content,plainReport.slice(pageOffset,pageOffset+page.content.length));recoveredReportText+=page.content;if(page.nextOffset===null)break;assert(page.nextOffset>pageOffset);pageOffset=page.nextOffset;}while(true);
  assert.equal(recoveredReportText,plainReport);assert(!recoveredReportText.includes('doNotInject'));
  const fullReport=decoded(await call('work_status',{...descriptor,section:undefined}));assert(fullReport.content.includes('"result"'));
  const globalSection=await artifactsModule.saveArtifact(workspace,'SUPERVISOR_RESULT',{result:plainReport},{});
  assert.equal(decoded(await call('work_status',{workspace,artifactId:globalSection.artifactId,section:'result',limit:2000})).content,plainReport.slice(0,2000));
  assert.equal(decoded(await call('work_status',{...descriptor,taskId:'ORCH-other'})).reason,'work_context_invalid');
  assert.equal(decoded(await call('work_status',{...descriptor,section:'unknown'})).reason,'work_artifact_section_invalid');
  const otherTaskArtifact=await artifactsModule.saveArtifact(workspace,'SUPERVISOR_RESULT',{kind:'other-task'},{taskId:'ORCH-other',requirementVersion:1});
  const crossTaskArtifact=await call('work_status',{workspace,taskId:work.taskId,artifactId:otherTaskArtifact.artifactId});assert(!crossTaskArtifact.isError,crossTaskArtifact.content?.[0]?.text);const crossTaskRepair=decoded(crossTaskArtifact);assert.equal(crossTaskRepair.reason,'work_artifact_invalid');assert.deepEqual(crossTaskRepair.invalid,['artifactId']);assert.equal(crossTaskRepair.next.tool,'work_status');
  for(const name of ['work_implement','work_validate']){const missingArg=await call(name,input);assert(!missingArg.isError,missingArg.content?.[0]?.text);const repair=decoded(missingArg);assert.equal(repair.blocked,true);assert.equal(repair.reason,'work_arguments_required');assert.deepEqual(repair.missing,['instruction']);assert.equal(repair.next.tool,name);}
  const gitStatus=await call('work_git',{...input,action:'status',parameters:{repo}});assert(!gitStatus.isError,gitStatus.content?.[0]?.text);const gitState=decoded(gitStatus);assert.equal(gitState.head,execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).trim());assert.equal(gitState.branch,'master');
  const missingDecision=await call('work_decide',input);assert(!missingDecision.isError,missingDecision.content?.[0]?.text);assert.equal(decoded(missingDecision).reason,'work_arguments_required');assert.deepEqual(decoded(missingDecision).missing,['action']);
  const incompleteDecision=await call('work_decide',{...input,action:'request',parameters:{}});assert(!incompleteDecision.isError,incompleteDecision.content?.[0]?.text);const decisionRepair=decoded(incompleteDecision);assert.equal(decisionRepair.reason,'work_arguments_required');assert.equal(decisionRepair.action,'request');assert(decisionRepair.missing.includes('category'));assert(decisionRepair.missing.includes('question'));
  const aliasDecision=await requestDecision({workspace,taskId:work.taskId,category:'workflow',question:'Continue exact bounded implementation?',requiresFreshUserReply:false});
  const aliasResolved=await call('work_decide',{...input,action:'resolve',decisionId:aliasDecision.id,answer:'continue_implementation',resolutionCode:'continue_implementation',freshUserReply:false});
  assert(!aliasResolved.isError,aliasResolved.content?.[0]?.text);assert.equal(decoded(aliasResolved).decision.status,'resolved');
  const missingGit=await call('work_git',input);assert(!missingGit.isError,missingGit.content?.[0]?.text);assert.equal(decoded(missingGit).reason,'work_arguments_required');assert.deepEqual(decoded(missingGit).missing,['action']);
  for(const [name,args,key] of [
    ['work_investigate',{...input,instruction:'fixture',mode:'bogus'},'mode'],
    ['work_implement',{...input,instruction:'fixture',profile:'bogus'},'profile'],
    ['work_validate',{...input,instruction:'fixture',mode:'bogus'},'mode'],
    ['work_usage',{workspace,taskId:work.taskId,kind:'bogus'},'kind'],
  ]){const invalid=await call(name,args);assert(!invalid.isError,invalid.content?.[0]?.text);const repair=decoded(invalid);assert.equal(repair.reason,'work_arguments_invalid');assert.deepEqual(repair.invalid,[key]);assert.equal(repair.next.tool,name);}
  const invalidGitParams=await call('work_git',{...input,action:'branch',parameters:{}});assert(!invalidGitParams.isError,invalidGitParams.content?.[0]?.text);const gitRepair=decoded(invalidGitParams);assert.equal(gitRepair.reason,'work_arguments_required');assert.equal(gitRepair.tool,'work_git');assert.equal(gitRepair.action,'branch');
  const invalidUsageParams=await call('work_usage',{workspace,taskId:work.taskId,kind:'trace',parameters:{messagesBack:0}});assert(!invalidUsageParams.isError,invalidUsageParams.content?.[0]?.text);const usageRepair=decoded(invalidUsageParams);assert.equal(usageRepair.reason,'work_arguments_required');assert.equal(usageRepair.tool,'work_usage');assert.equal(usageRepair.kind,'trace');
  const malformedWait=decoded(await call('work_wait',{workspace,taskId:work.taskId,timeoutSeconds:'bad'}));assert.equal(malformedWait.reason,'work_arguments_invalid');assert.deepEqual(malformedWait.invalid,['timeoutSeconds']);
  const malformedStatus=decoded(await call('work_status',{workspace,taskId:work.taskId,offset:'bad'}));assert.equal(malformedStatus.reason,'work_arguments_invalid');assert.deepEqual(malformedStatus.invalid,['offset']);
  const contractRepairs=(await listRuns(workspace)).filter(r=>r.kind==='supervisor.facade.call'&&r.success===false&&r.failureClass==='contract');
  for(const tool of ['work_implement','work_validate','work_decide','work_git','work_usage','work_wait','work_status'])assert(contractRepairs.some(r=>r.tool===tool),`structured repair for ${tool} must be counted as supervisor contract failure`);
  assert.equal((await facadeAuthority(input)).task.id,work.taskId);
  assert.equal((await call('work_publish',input)).isError,true);
  const push=await call('work_git',{...input,action:'push',parameters:{remote:'origin',branch:'master',expectedCommit:'abcd'}});assert(!push.isError,push.content?.[0]?.text);const pushAuth=decoded(push);assert.equal(pushAuth.blocked,true);assert.equal(pushAuth.reason,'git_authorization_required');assert.equal(pushAuth.next.action,'bundle');assert(!push.content[0].text.includes('NO_SDK_ALLOWED'));
  const wrong=await call('work_decide',{...input,client:'other',action:'reconcile',parameters:{}});assert(!wrong.isError,wrong.content?.[0]?.text);const wrongRepair=decoded(wrong);assert.equal(wrongRepair.reason,'work_context_invalid');assert.equal(wrongRepair.next.tool,'work_begin');
  const requested=await call('work_decide',{...input,action:'request',parameters:{impact:'scope',category:'scope',question:'Choose fixture behavior',options:['A','B']}});assert(!requested.isError,requested.content?.[0]?.text);const requestDecisionResult=decoded(requested);assert(requestDecisionResult.id);
  const resolved=await call('work_decide',{...input,action:'resolve',parameters:{decisionId:requestDecisionResult.id,answer:'A',resolutionCode:'fixture',freshUserReply:true}});assert(!resolved.isError,resolved.content?.[0]?.text);
  const freshRequested=await call('work_decide',{...input,action:'request',parameters:{category:'scope',question:'Choose fresh fixture behavior',options:['A','B'],requiresFreshUserReply:true}});assert(!freshRequested.isError,freshRequested.content?.[0]?.text);const freshDecision=decoded(freshRequested);assert(freshDecision.id);
  const sameTurnFresh=decoded(await call('work_decide',{...input,action:'resolve',parameters:{decisionId:freshDecision.id,answer:'A',freshUserReply:true}}));assert.equal(sameTurnFresh.blocked,true);assert.equal(sameTurnFresh.reason,'fresh_user_reply_required');assert.equal(sameTurnFresh.next.awaitUser,true);
  const nextUserTurn=decoded(await call('work_begin',{...begin}));assert.equal(nextUserTurn.taskId,work.taskId);assert.notEqual(nextUserTurn.workContext.requestId,input.requestId);
  const freshResolved=await call('work_decide',{...nextUserTurn.workContext,action:'resolve',parameters:{decisionId:freshDecision.id,answer:'A',freshUserReply:true}});assert(!freshResolved.isError,freshResolved.content?.[0]?.text);
  const inputAfterFresh={...nextUserTurn.workContext};
  const before=(await listRuns(workspace)).filter(r=>r.kind==='supervisor.turn').length;
  assert(!(await call('work_status',{workspace,taskId:work.taskId})).isError);
  assert(!(await call('work_wait',{workspace,taskId:work.taskId,timeoutSeconds:1})).isError);
  assert.equal((await listRuns(workspace)).filter(r=>r.kind==='supervisor.turn').length,before);
  for(const name of ['work_status','work_wait']){const missingTask=decoded(await call(name,{workspace,taskId:'ORCH-does-not-exist'}));assert.equal(missingTask.reason,'work_context_invalid');assert.equal(missingTask.next.tool,'work_begin');}
  const missingTaskUsage=decoded(await call('work_usage',{workspace,taskId:'ORCH-does-not-exist',kind:'task'}));assert.equal(missingTaskUsage.reason,'work_context_invalid');assert.equal(missingTaskUsage.next.tool,'work_begin');
  const hinted=decoded(await call('work_begin',{...begin,requestId:'host-message-2'}));assert.equal(hinted.taskId,work.taskId);assert.match(hinted.workContext.requestId,/^facade-msg-/);assert.notEqual(hinted.workContext.requestId,'host-message-2');assert.equal(hinted.requestIdSource,'legacy_hint_ignored');assert.equal(hinted.requestIdRebased,true);
  const repeatedHint=decoded(await call('work_begin',{...begin,requestId:'host-message-2'}));assert.equal(repeatedHint.taskId,work.taskId);assert.match(repeatedHint.workContext.requestId,/^facade-msg-/);assert.notEqual(repeatedHint.workContext.requestId,hinted.workContext.requestId);assert.equal(repeatedHint.requestIdSource,'legacy_hint_ignored');
  const staleDecision=await call('work_decide',{...input,action:'reconcile',parameters:{}});assert(!staleDecision.isError,staleDecision.content?.[0]?.text);const staleDecisionRepair=decoded(staleDecision);assert.equal(staleDecisionRepair.reason,'work_context_invalid');assert.equal(staleDecisionRepair.next.tool,'work_begin');
  const current={...repeatedHint.workContext};assert(!(await call('work_decide',{...current,action:'reconcile',parameters:{}})).isError);
  const reusableEvidence=await saveEvidencePack(workspace,{taskId:work.taskId,sessionId:'scout-current-message',model:'fixture',profile:'scout',content:'Current durable evidence',recommendedAction:'default'});
  await (await import('../dist/state.js')).saveRun(workspace,{runId:'facade-scout-current',kind:'supervisor.facade.call',tool:'work_investigate',taskId:work.taskId,client:'codex',requestId:current.requestId,success:true,createdAt:new Date().toISOString()});
  const scoutRunsBefore=(await listRuns(workspace)).filter(r=>r.kind==='worker.scout').length;
  const reusedScout=await call('work_investigate',{...current,mode:'delta',instruction:'Investigate diagnostics details again'});assert(!reusedScout.isError,reusedScout.content?.[0]?.text);const reusedScoutResult=decoded(reusedScout);assert.equal(reusedScoutResult.reused,true);assert.equal(reusedScoutResult.reason,'same_message_scout_evidence_reused');assert.equal(reusedScoutResult.evidencePackId,reusableEvidence.id);assert.equal((await listRuns(workspace)).filter(r=>r.kind==='worker.scout').length,scoutRunsBefore);
  const protectedParams=await call('work_decide',{...current,action:'reconcile',parameters:{workspace:'/tmp/forged',taskId:'other',client:'other',turnToken:'forged'}});assert(!protectedParams.isError,protectedParams.content[0].text);
  assert.equal((await loadTask(workspace,work.taskId)).repo,repo);
  const p=profile();const missingGrant=await call('work_decide',{...current,action:'device',parameters:{decisionId:'DEC-missing',profile:p}});assert.equal(missingGrant.isError,true);
  const decision=await requestDecision({workspace,taskId:work.taskId,category:'validation',question:'Fixture exact device scope',requiresFreshUserReply:true});await resolveDecision({workspace,decisionId:decision.id,answer:JSON.stringify({deviceProfile:p}),resolutionCode:'authorize_physical_validation',freshUserReply:true});
  const grant=await call('work_decide',{...current,action:'device',parameters:{decisionId:decision.id,profile:p}});assert(!grant.isError,grant.content[0].text);assert.equal(decoded(grant).kind,'DEVICE_PROFILE');
  assert.equal((await call('work_decide',{...current,action:'device',parameters:{decisionId:decision.id,profile:p}})).isError,true);
  await saveEvidencePack(workspace,{taskId:work.taskId,sessionId:'offline-scout',model:'fixture',profile:'scout',content:'Known coordination facts',recommendedAction:'decompose',coordinationRisk:{score:8,threshold:5,requiresPlanning:true,reasons:['fixture coordination']}});
  const planned=await call('work_investigate',{...current,mode:'planner',instruction:'PLANNER_FIXTURE complete the bounded plan'});assert(!planned.isError,planned.content[0].text);
 // A planner investigation may finish inside the start call (synchronous result) or return an operationId whose result arrives through work_wait.
 const started=decoded(planned);let yielded=started.plannerState?started:null;for(let i=0;i<40&&!yielded&&started.operationId;i++){const w=decoded(await call('work_wait',{...current,operationId:started.operationId,timeoutSeconds:5}));if(w.result)yielded=w.result;}assert(yielded,'planner operation must complete');assert.equal(yielded.plannerState,'YIELD');assert(yielded.resumedFromCheckpoint);assert.equal(yielded.canResume,false);
  const attempts=(await listRuns(workspace)).filter(r=>r.kind==='worker.premium_probe');assert.equal(attempts.length,2);assert.deepEqual(attempts.map(r=>r.planningEpoch),[1,2]);assert.equal(attempts.reduce((n,r)=>n+r.aiCredits,0),14);assert((await listWorkers(workspace)).filter(w=>w.role==='planner').every(w=>w.status==='paused'));
  const stalled=await call('work_investigate',{...current,mode:'planner',instruction:'PLANNER_FIXTURE same stalled plan'});assert.equal(stalled.isError,true);assert.match(stalled.content[0].text,/SAME_ENVELOPE_RETRY_DENIED/);
  const stopWork=decoded(await call('work_begin',{client:'codex',requestId:'message-stop',repo,objectiveKey:'stop-fixture',title:'Stop fixture',goal:'Implement explicit fixture change',acceptanceCriteria:['change']}));await saveEvidencePack(workspace,{taskId:stopWork.taskId,sessionId:'stop-scout',model:'fixture',profile:'scout',content:'Current evidence says stop',recommendedAction:'stop'});const stopped=await call('work_implement',{...stopWork.workContext,instruction:'Implement explicit fixture change'});assert(!stopped.isError,stopped.content?.[0]?.text);const stopEnvelope=decoded(stopped);const stopResult=stopEnvelope.result;assert.equal(stopEnvelope.accepted,true);assert.equal(stopResult.blocked,true);assert.equal(stopResult.reason,'current_evidence_stop');assert.equal(stopResult.pendingDecision.suppressed,true);assert.equal(stopResult.next.stop,true);assert.equal(stopResult.next.noAutomaticRetry,true);assert.equal(stopResult.next.reason,'routing_decision_unavailable');assert.equal(stopResult.next.tool,undefined);assert.equal(stopResult.next.parameters,undefined);
  const writerWork=decoded(await call('work_begin',{client:'codex',requestId:'message-writer',repo,objectiveKey:'writer-fixture',title:'Writer routing fixture',goal:'Implement runtime behavior',acceptanceCriteria:['change']}));await saveEvidencePack(workspace,{taskId:writerWork.taskId,sessionId:'writer-scout',model:'fixture',profile:'scout',content:'Evidence incorrectly routes to writer',recommendedAction:'writer'});const writerImplementation=await call('work_implement',{...writerWork.workContext,instruction:'Implement the requested runtime behavior'});assert(!writerImplementation.isError);const writerEnvelope=decoded(writerImplementation);assert.equal(writerEnvelope.accepted,true);assert.match(JSON.stringify(writerEnvelope),/NO_SDK_ALLOWED/);assert(!/recommends 'writer'.*Do not invoke an implementation model automatically/i.test(JSON.stringify(writerEnvelope)));
  const validateWork=decoded(await call('work_begin',{client:'codex',requestId:'message-validate',repo,objectiveKey:'validate-fixture',title:'Validate fixture',goal:'Validate exact current behavior',acceptanceCriteria:['validation']}));await saveEvidencePack(workspace,{taskId:validateWork.taskId,sessionId:'validate-scout',model:'fixture',profile:'scout',content:'Validator route fixture',recommendedAction:'validator'});const validation=await call('work_validate',{...validateWork.workContext,instruction:'Validate the exact current candidate'});assert.equal(validation.isError,true);assert.match(validation.content[0].text,/NO_SDK_ALLOWED/);assert(!/objectiveKey is required/i.test(validation.content[0].text));
  const staleWork=decoded(await call('work_begin',{client:'codex',requestId:'message-stale',repo,objectiveKey:'stale-fixture',title:'Stale recovery fixture',goal:'Resume stale implementation lane',acceptanceCriteria:['recover']}));const state=await import('../dist/state.js');const staleSession='worker-stale-fixture';const now=new Date().toISOString();await state.upsertWorker(workspace,{sessionId:staleSession,taskId:staleWork.taskId,repo,role:'implementation',profile:'cheap',model:'offline-fixture',maxAiCredits:30,targetAiCredits:12,status:'running',createdAt:now,updatedAt:now,lastCredits:0,lastRunId:'run-stale',ownerInstanceId:'mcp-old-fixture'});await state.updateTask({workspace,id:staleWork.taskId,workerSessionId:staleSession,status:'active'});await saveEvidencePack(workspace,{taskId:staleWork.taskId,sessionId:'stale-scout',model:'fixture',profile:'scout',content:'Current implementation evidence',recommendedAction:'default'});
  const staleStatus=decoded(await call('work_status',{workspace,taskId:staleWork.taskId}));assert.equal(staleStatus.worker.staleRunning,true);assert.equal(staleStatus.worker.activeInProcess,false);assert.equal(staleStatus.worker.orphanedRunning,true);assert.equal(staleStatus.next.reason,'worker_active_in_other_process');assert.equal(staleStatus.blockingWorkers[0].worker.sessionId,staleSession);
  const staleWait=decoded(await call('work_wait',{workspace,taskId:staleWork.taskId,timeoutSeconds:60}));assert.equal(staleWait.recoveryRequired,true);assert.equal(staleWait.reason,'worker_orphaned_running');assert.equal(staleWait.next.tool,'work_status');
  const scoutCountBeforeStale=(await listRuns(workspace)).filter(r=>r.kind==='worker.scout'&&r.taskId===staleWork.taskId).length;const blockedScout=decoded(await call('work_investigate',{...staleWork.workContext,instruction:'Inspect work_implement internals'}));assert.equal(blockedScout.blocked,true);assert.equal(blockedScout.reason,'implementation_lane_exists');assert.equal(blockedScout.next.tool,'work_status');assert.equal((await listRuns(workspace)).filter(r=>r.kind==='worker.scout'&&r.taskId===staleWork.taskId).length,scoutCountBeforeStale);
  const recovered=await call('work_implement',{...staleWork.workContext,instruction:'Resume the same implementation lane'});assert(!recovered.isError,recovered.content?.[0]?.text);const recoveredEnvelope=decoded(recovered);assert.equal(recoveredEnvelope.accepted,true);const recoveredResult=recoveredEnvelope.result;assert.equal(recoveredResult.blocked,true);assert.equal(recoveredResult.reason,'worker_reconciliation_required');assert.equal(recoveredResult.next.noAutomaticRetry,true);
  const sameInstanceGhost=decoded(await call('work_begin',{client:'codex',repo,objectiveKey:'same-instance-ghost',title:'Orphan fixture',goal:'Detect a fake running registry entry',acceptanceCriteria:['Report the orphaned worker without treating it as active']}));
  const ghostId='worker-same-mcp-but-inactive';
  await state.upsertWorker(workspace,{sessionId:ghostId,taskId:sameInstanceGhost.taskId,repo,role:'implementation',profile:'cheap',model:'fixture',maxAiCredits:30,targetAiCredits:12,status:'running',createdAt:now,updatedAt:now,lastRunId:'run-ghost',ownerInstanceId:'mcp-current-fixture'});
  await state.updateTask({workspace,id:sameInstanceGhost.taskId,workerSessionId:ghostId,status:'active'});
  const ghostStart=Date.now();
  const ghostWait=decoded(await call('work_wait',{workspace,taskId:sameInstanceGhost.taskId,timeoutSeconds:60}));
  assert.equal(ghostWait.reason,'worker_orphaned_running');assert(Date.now()-ghostStart<2000,'orphaned worker must not consume the 60-second timeout');
  const ghostStatus=decoded(await call('work_status',{workspace,taskId:sameInstanceGhost.taskId}));
  assert.equal(ghostStatus.next.reason,'worker_active_in_other_process');

  const candidateWork=decoded(await call('work_begin',{client:'codex',repo,objectiveKey:'candidate-state-fixture',title:'Candidate state fixture',goal:'Expose exact staged candidate state',acceptanceCriteria:['syntax']}));
  const candidateArtifacts=await import('../dist/artifacts.js');
  const candidate=await candidateArtifacts.saveArtifact(workspace,'SHADOW_PATCH',{sessionId:'impl-fixture',changedFiles:['src/example.ts'],fingerprint:'fixture-fingerprint'},{taskId:candidateWork.taskId,sessionId:'impl-fixture',requirementVersion:1});
  const shadowOnlyStatus=decoded(await call('work_status',{workspace,taskId:candidateWork.taskId}));assert.equal(shadowOnlyStatus.objectiveKey,'candidate-state-fixture');assert.equal(shadowOnlyStatus.candidate.candidateId,candidate.artifactId);assert.equal(shadowOnlyStatus.candidate.candidateProofReady,false);assert.equal(shadowOnlyStatus.next.tool,'work_publish');assert.equal(shadowOnlyStatus.next.reason,'apply_existing_shadow_locally');
  const proof=await candidateArtifacts.saveArtifact(workspace,'SHADOW_VALIDATION',{candidateId:candidate.artifactId,fingerprint:'fixture-fingerprint',status:'pass'},{taskId:candidateWork.taskId,sessionId:'validator-fixture',requirementVersion:1});
  const proofOnlyStatus=decoded(await call('work_status',{workspace,taskId:candidateWork.taskId}));assert.equal(proofOnlyStatus.candidate.candidateProofReady,true);assert.equal(proofOnlyStatus.candidate.shadowValidationId,proof.artifactId);assert.equal(proofOnlyStatus.candidate.finalCoverageReady,false);assert.equal(proofOnlyStatus.candidate.publishReady,false);assert.equal(proofOnlyStatus.next.tool,'work_publish');assert.equal(proofOnlyStatus.next.reason,'apply_existing_shadow_locally');
  const finalPack=await saveValidationPack(workspace,{taskId:candidateWork.taskId,sessionId:'validator-fixture',model:'fixture',profile:'validator',content:'FINAL coverage complete',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'syntax',status:'pass',evidence:proof.artifactId}]}});
  const certifiedStatus=decoded(await call('work_status',{workspace,taskId:candidateWork.taskId}));assert.equal(certifiedStatus.candidate.finalValidationPackId,finalPack.id);assert.equal(certifiedStatus.candidate.finalCoverageReady,true);assert.equal(certifiedStatus.candidate.publishReady,true);assert.equal(certifiedStatus.next.tool,'work_publish');assert.equal(certifiedStatus.next.reason,'apply_existing_shadow_locally');
  const taskCountBeforeResume=(await listTasks(workspace)).length;
  const resumed=decoded(await call('work_begin',{client:'codex',repo,resumeTaskId:candidateWork.taskId}));assert.equal(resumed.taskId,candidateWork.taskId);assert.equal(resumed.created,false);assert.equal(resumed.resumed,true);assert.equal(resumed.objectiveKey,'candidate-state-fixture');assert.equal(resumed.candidate.candidateId,candidate.artifactId);assert.equal(resumed.candidate.publishReady,true);assert.equal((await listTasks(workspace)).length,taskCountBeforeResume);
  const invalidResume=decoded(await call('work_begin',{client:'codex',repo,resumeTaskId:'ORCH-does-not-exist'}));assert.equal(invalidResume.blocked,true);assert.equal(invalidResume.reason,'work_resume_task_invalid');assert.equal((await listTasks(workspace)).length,taskCountBeforeResume);
  const mismatchedResume=decoded(await call('work_begin',{client:'codex',repo,resumeTaskId:candidateWork.taskId,objectiveKey:'wrong-objective'}));assert.equal(mismatchedResume.blocked,true);assert.equal(mismatchedResume.reason,'work_resume_task_mismatch');assert.equal((await listTasks(workspace)).length,taskCountBeforeResume);
  // A failed FINAL must repair the exact candidate, not repeatedly spawn Validators.
  const repairTask=decoded(await call('work_begin',{client:'codex',repo,objectiveKey:'repair-route-fixture',title:'Repair route',goal:'Fix a current sidebar defect',acceptanceCriteria:['sidebar matches reference']}));
  const repairCandidate=await candidateArtifacts.saveArtifact(workspace,'SHADOW_PATCH',{sessionId:'repair-impl',changedFiles:['src/repair.ts'],fingerprint:'repair-current'},{taskId:repairTask.taskId,requirementVersion:1});
  await candidateArtifacts.saveArtifact(workspace,'SHADOW_MATERIALIZATION',{candidateId:repairCandidate.artifactId},{taskId:repairTask.taskId,requirementVersion:1});
  const {createHash}=await import('node:crypto');const repairSession='repair-validator';const repairDir=path.join(workspace,'.orchestrator','shadows',createHash('sha256').update(repairSession).digest('hex'));await mkdir(path.join(repairDir,'tree'),{recursive:true});
  await writeFile(path.join(repairDir,'authority.json'),JSON.stringify({sessionId:repairSession,root:path.join(repairDir,'tree'),role:'validator',taskId:repairTask.taskId,requirementVersion:1,candidateId:repairCandidate.artifactId}));
  await saveValidationPack(workspace,{taskId:repairTask.taskId,sessionId:repairSession,model:'fixture',profile:'validator',content:'Sidebar differs',recommendedAction:'cheap',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'sidebar matches reference',status:'fail',evidence:'Measured 180px rather than specified 146px'}]}});
  const repairStatus=decoded(await call('work_status',repairTask.workContext));assert.equal(repairStatus.next.tool,'work_implement');assert.equal(repairStatus.candidate.validationRepair.candidateId,repairCandidate.artifactId);
  const repeatValidation=decoded(await call('work_validate',{...repairTask.workContext,instruction:'Repeat FINAL on same failed candidate',parameters:{finalValidation:true}}));assert.equal(repeatValidation.reason,'validation_product_repair_required');assert.equal(repeatValidation.validatorStarted,false);assert.equal(repeatValidation.next.tool,'work_implement');
  const repairedCandidate=await candidateArtifacts.saveArtifact(workspace,'SHADOW_PATCH',{sessionId:'repair-impl',changedFiles:['src/repair.ts'],fingerprint:'repair-new'},{taskId:repairTask.taskId,requirementVersion:1});await candidateArtifacts.saveArtifact(workspace,'SHADOW_MATERIALIZATION',{candidateId:repairedCandidate.artifactId},{taskId:repairTask.taskId,requirementVersion:1});
  const repairedStatus=decoded(await call('work_status',repairTask.workContext));assert.equal(repairedStatus.candidate.validationRepair,null);assert.equal(repairedStatus.next.tool,'work_validate');
  // Existing publication closes with a usable receipt, without returning the
  // full task contract or forcing artifact pagination just to confirm closure.
  const receiptWork=decoded(await call('work_begin',{client:'codex',repo,objectiveKey:'compact-receipt',title:'Compact receipt',goal:'Close a published candidate',acceptanceCriteria:['syntax']}));
  // A real shadow candidate, validated by a real validator proof and audited through the publication gate.
  const receiptShadow=await ensureShadow(workspace,repo,receiptWork.taskId,'receipt-impl','implementation',1);
  await mkdir(path.join(receiptShadow.root,'src'),{recursive:true});await writeFile(path.join(receiptShadow.root,'src/receipt.mjs'),'export const receipt = 1;\n');
  const receiptCandidate=await stageShadow(workspace,receiptShadow);
  const receiptValidator=await ensureShadow(workspace,repo,receiptWork.taskId,'receipt-validator-shadow','validator',1,{root:receiptShadow.root,artifactId:receiptCandidate.artifactId});
  const receiptSourceHash=await shadowFingerprint(receiptValidator.root,['src/receipt.mjs']);
  const receiptCheck=await candidateArtifacts.saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--check','src/receipt.mjs'],cwd:'.',candidateId:receiptCandidate.artifactId,sourceRoot:receiptValidator.root,sourceHash:receiptSourceHash,result:{ok:true,exitCode:0}},{taskId:receiptWork.taskId,sessionId:'receipt-validator-shadow',requirementVersion:1});
  execFileSync('node',['--check','src/receipt.mjs'],{cwd:receiptValidator.root,stdio:'pipe'});
  const receiptProof=await certifyShadow(workspace,receiptValidator,receiptCandidate.artifactId,true,[receiptCheck.artifactId]);
  await passAuditGate({workspace,taskId:receiptWork.taskId,candidate:receiptCandidate,shadow:receiptValidator});
  // Publish through the real CAS path so the host tree really holds the candidate that was audited.
  const receiptGraph=await buildPatchGraph(workspace,receiptWork.taskId,{repo:receiptShadow.root,baselineCommit:receiptShadow.baselineCommit,shadowPatchId:receiptCandidate.artifactId,queryGraph:false});
  const receiptPublication=await publishShadow(workspace,receiptCandidate.artifactId,receiptProof.artifactId,receiptGraph.patchGraphId,{taskId:receiptWork.taskId,requirementVersion:1,writeScope:{exactPaths:['src/receipt.mjs'],allowedDirectories:[],allowCreate:true,allowDelete:false}});
  await saveValidationPack(workspace,{taskId:receiptWork.taskId,sessionId:'receipt-validator',model:'fixture',profile:'validator',content:'Verified syntax',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'syntax',status:'pass',evidence:'Fixture syntax check'}]}});
  const closure=decoded(await call('work_publish',receiptWork.workContext));assert.equal(closure.finalized,true);assert.equal(closure.receipt,receiptPublication.artifactId);assert.equal(closure.candidateId,receiptCandidate.artifactId);assert.equal(closure.finalization.task.status,'completed');assert.equal(closure.next,null);assert.equal(closure.resultArtifactId,undefined);assert(JSON.stringify(closure).length<1000);
  // Historical ORCH tasks can have ZERO explicit criteria and ZERO
  // authoritative requirement items. Empty FINAL coverage is complete in
  // that exact case, after the separate exact candidate proof passes.
  const legacyTask=await state.createTask({workspace,repo,objectiveKey:'legacy-zero-criteria',title:'Legacy zero criteria fixture',goal:'Implement existing durable goal'});
  const legacy=decoded(await call('work_begin',{client:'codex',repo,resumeTaskId:legacyTask.id}));
  assert.equal(legacy.acceptanceAssurance.explicitContract,false);
  const legacyCandidate=await candidateArtifacts.saveArtifact(workspace,'SHADOW_PATCH',{sessionId:'legacy-impl-fixture',changedFiles:['src/legacy.ts'],fingerprint:'legacy-fingerprint'},{taskId:legacy.taskId,sessionId:'legacy-impl-fixture',requirementVersion:1});
  const legacyProof=await candidateArtifacts.saveArtifact(workspace,'SHADOW_VALIDATION',{candidateId:legacyCandidate.artifactId,fingerprint:'legacy-fingerprint',status:'pass'},{taskId:legacy.taskId,sessionId:'legacy-validator',requirementVersion:1});
  await saveValidationPack(workspace,{taskId:legacy.taskId,sessionId:'legacy-validator',model:'fixture',profile:'validator',content:'FINAL_COVERAGE_JSON: {"requirementVersion":1,"criteria":[],"requirements":[]}\\nVALIDATION_DECISION: stop',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[],requirements:[]}});
  const legacyStatus=decoded(await call('work_status',{workspace,taskId:legacy.taskId}));
  assert.equal(legacyStatus.acceptanceAssurance.explicitContract,false);
  assert.equal(legacyStatus.candidate.candidateProofReady,true);
  assert.equal(legacyStatus.candidate.finalCoverageReady,true);
  assert.equal(legacyStatus.candidate.zeroExplicitContract,true);
  assert.equal(legacyStatus.candidate.finalCoverageReason,'zero_authoritative_criteria_covered');
  assert.equal(legacyStatus.candidate.publishReady,true);
  assert.equal(legacyStatus.next.reason,'apply_existing_shadow_locally');
  // A published and validated legacy candidate must return the same terminal
  // maintenance instruction from status and publish, without revalidation.
  await candidateArtifacts.saveArtifact(workspace,'SHADOW_PUBLICATION',{candidateId:legacyCandidate.artifactId},{taskId:legacy.taskId,requirementVersion:1});
  const workersBeforeLegacy=await listWorkers(workspace);
  await writeFile(state.statePaths(workspace).workers,JSON.stringify({workers:[...workersBeforeLegacy,{sessionId:'unowned-legacy',taskId:legacy.taskId,role:'implementation',status:'running',updatedAt:'2026-01-01T00:00:00Z',ownerInstanceId:'gone'}]}));
  const legacyBlocked=decoded(await call('work_status',{workspace,taskId:legacy.taskId}));
  assert.equal(legacyBlocked.candidate.validationReady,true);assert.equal(legacyBlocked.candidate.publishReady,false);
  const blockedPublication=decoded(await call('work_publish',legacy.workContext));
  assert.equal(blockedPublication.reason,'worker_reconciliation_required');assert.equal(blockedPublication.finalized,false);
  assert.equal(blockedPublication.next.stop,true);assert.equal(blockedPublication.next.noAutomaticRetry,true);
  assert.deepEqual(blockedPublication.next,legacyBlocked.next);
  assert.equal(blockedPublication.candidate.shadowValidationId,legacyProof.artifactId);
  await writeFile(state.statePaths(workspace).workers,JSON.stringify({workers:workersBeforeLegacy}));



  const rejectedWork=decoded(await call('work_begin',{client:'codex',repo,objectiveKey:'rejected-claim-fixture',title:'Rejected claim',goal:'Inspect a failed static audit',acceptanceCriteria:['Preserve rejection without another Scout run']}));
  const rejectedOutput=await candidateArtifacts.saveArtifact(workspace,'WORKER_OUTPUT_REJECTED',{content:'Tests passed.',trusted:false,reason:'COMPLETION_CLAIM_GUARD'},{taskId:rejectedWork.taskId,requirementVersion:1});
  await state.saveRun(workspace,{runId:'rejected-facade-fixture',kind:'supervisor.facade.call',tool:'work_investigate',taskId:rejectedWork.taskId,requestId:rejectedWork.workContext.requestId,success:false,error:'COMPLETION_CLAIM_GUARD: unsupported claim; rejectedArtifactId='+rejectedOutput.artifactId,createdAt:new Date().toISOString()});
  const workerCount=(await listWorkers(workspace)).length;
  for(let attempt=0;attempt<2;attempt++){
    const stopped=decoded(await call('work_investigate',{...rejectedWork.workContext,instruction:'Inspect again'}));
    assert.equal(stopped.reason,'worker_output_invalid');assert.equal(stopped.next.stop,true);assert.equal(stopped.rejectedArtifactId,rejectedOutput.artifactId);
  }
  assert.equal((await listWorkers(workspace)).length,workerCount);
  const rawValidator=await candidateArtifacts.saveArtifact(workspace,'WORKER_OUTPUT_RAW',{role:'validator',content:'Tests executed; malformed user handoff',trusted:false},{taskId:rejectedWork.taskId,sessionId:'validator-output',requirementVersion:1});
  const processEvidence=await candidateArtifacts.saveArtifact(workspace,'PROCESS_RESULT',{result:{exitCode:0}},{taskId:rejectedWork.taskId,sessionId:'validator-output',requirementVersion:1});
  await state.saveRun(workspace,{runId:'validator-output-rejected',kind:'supervisor.facade.call',tool:'work_validate',taskId:rejectedWork.taskId,requestId:rejectedWork.workContext.requestId,success:false,error:'EXECUTION_OWNERSHIP_GUARD: valid structured reason required',createdAt:new Date().toISOString()});
  for(let attempt=0;attempt<2;attempt++){
    const stopped=decoded(await call('work_validate',{...rejectedWork.workContext,instruction:'Verify again'}));
    assert.equal(stopped.next.stop,true);assert.equal(stopped.next.noAutomaticRetry,true);assert.equal(stopped.rawOutputArtifactId,rawValidator.artifactId);assert(stopped.processResultArtifactIds.includes(processEvidence.artifactId));
  }
  assert.equal((await listWorkers(workspace)).length,workerCount);

 } finally {child.kill('SIGTERM');await new Promise(resolve=>child.once('exit',resolve));await rm(temp,{recursive:true,force:true});}
});
test('adaptive planner separates target, abort watch and reserve within requirement-version budget',async()=>{
 const {adaptivePlannerEnvelope}=await import('../dist/planner.js');const base={requirements:4,slices:2,ownedPaths:1,packetChars:4000,externalEvidenceCount:0,delta:false,spentCredits:0};
 const standard=adaptivePlannerEnvelope(base);assert.equal(standard.targetAiCredits,9.5);assert.equal(standard.ceiling,13.5);assert(standard.maxModelCalls>5);assert(standard.reserve>=3);
 assert.equal(adaptivePlannerEnvelope({...base,delta:true}).ceiling,8);assert.equal(adaptivePlannerEnvelope({...base,ownedPaths:10}).ceiling,17.5);assert.equal(adaptivePlannerEnvelope({...base,requirements:40}).ceiling,20);
 assert.equal(adaptivePlannerEnvelope({...base,spentCredits:18}).ceiling,6);assert.throws(()=>adaptivePlannerEnvelope({...base,spentCredits:23}),/BUDGET_EXHAUSTED/);assert.throws(()=>adaptivePlannerEnvelope({...base,requirements:NaN}),/INPUT_INVALID/);
});
test('planner checkpoints are durable partial progress, version-bound and never a valid PLAN',async()=>{
 const {ensureSprint,createTask,updateTask}=await import('../dist/state.js');const {makePlannerCheckpointTool}=await import('../dist/planner.js');const {loadArtifact}=await import('../dist/artifacts.js');
 const workspace=await mkdtemp('/tmp/planner-checkpoint-');
 try{await ensureSprint({workspace,title:'Checkpoint',projectKey:'CP'});const task=await createTask({workspace,title:'Task',goal:'Two groups',objectiveKey:'checkpoint',acceptanceCriteria:['a','b'],constraints:[]});
 const tool=makePlannerCheckpointTool(workspace,task.id,'planner-fixture',1);const saved=await tool.handler({groups:[{key:'group-a',summary:'Plan bounded work',criterionIndexes:[1]}],missing:['criterion 2']});const checkpoint=await loadArtifact(workspace,saved.artifactId);assert.equal(checkpoint.kind,'PLAN_CHECKPOINT');assert.equal(checkpoint.payload.implementationReady,false);assert.deepEqual(checkpoint.payload.remainingCriterionIndexes,[2]);
 await assert.rejects(tool.handler({groups:[{key:'bad',summary:'bad',criterionIndexes:[3]}],missing:[]}),/INVALID_COVERAGE/);
 await updateTask({workspace,id:task.id,acceptanceCriteriaReplace:['new'],requirementRevisionSummary:'New requirements'});await assert.rejects(tool.handler({groups:[],missing:[]}),/STALE/);
 }finally{await rm(workspace,{recursive:true,force:true});}
});
test('PLAN_ROOT and PLAN_GROUP artifacts enforce blockers, dependencies and legacy view compatibility',async()=>{
 const {persistPlanHierarchy,assertPlanGroupImplementable,loadPlanHierarchy,materializeLegacyPlanView}=await import('../dist/plan-hierarchy.js');
 const {loadArtifact}=await import('../dist/artifacts.js');
 const workspace=await mkdtemp('/tmp/planner-hierarchy-');
 try {
  const task={id:'TASK-hierarchy',requirementVersion:2,goal:'Plan two coordinated groups'};
  const planPack={id:'PLAN-hierarchy',taskId:task.id,sessionId:'planner-fixture',requirementVersion:2,plan:{
   decision:'cheap_slices',implementationReady:true,openDecisions:[{key:'decision-b',blockingSlices:['slice-b']}],externalEvidence:[],
   slices:[
    {key:'slice-a',goal:'Implement group A',dependencies:[],allowedPaths:['src/a.ts'],targetSymbols:['src/a.ts:runA'],acceptanceCriteria:['A passes'],doNotChange:['public API']},
    {key:'slice-b',goal:'Implement group B',dependencies:[],allowedPaths:['src/b.ts'],targetSymbols:['src/b.ts:runB'],acceptanceCriteria:['B passes'],doNotChange:['public API']},
   ],
   requirementCoverage:[
    {criterionIndex:1,requirementId:'REQ-A',disposition:'planned',target:'slice-a',reason:''},
    {criterionIndex:2,requirementId:'REQ-B',disposition:'planned',target:'slice-b',reason:''},
   ],
   hierarchy:{objective:'Implement both groups',implementationStrategy:'progressive',groups:[
    {id:'G1',goal:'First independent slice',requirementIds:['REQ-A'],criterionIndexes:[1],sliceKeys:['slice-a'],dependencies:[],blockingDecisionKeys:[],blockingEvidenceKeys:[]},
    {id:'G2',goal:'Second dependent slice',requirementIds:['REQ-B'],criterionIndexes:[2],sliceKeys:['slice-b'],dependencies:['G1'],blockingDecisionKeys:['decision-b'],blockingEvidenceKeys:[]},
   ]},
  }};
  const persisted=await persistPlanHierarchy(workspace,task,planPack);
  const rootArtifact=await loadArtifact(workspace,persisted.rootArtifactId);
  assert.equal(rootArtifact.kind,'PLAN_ROOT');assert.equal(rootArtifact.payload.status,'READY');
  const hierarchy=await loadPlanHierarchy(workspace,task.id,planPack.id,2);
  assert.equal(hierarchy.groups.find(group=>group.groupId==='G1').status,'READY');
  assert.equal(hierarchy.groups.find(group=>group.groupId==='G2').status,'BLOCKED');
  assert.equal(assertPlanGroupImplementable(hierarchy,'slice-a',new Set()).groupId,'G1');
  assert.throws(()=>assertPlanGroupImplementable(hierarchy,'slice-b',new Set()),/NOT_READY/);
  const legacy=materializeLegacyPlanView(planPack,hierarchy);assert.deepEqual(legacy.slices.map(slice=>slice.key),['slice-a','slice-b']);
  await assert.rejects(persistPlanHierarchy(workspace,{...task,requirementVersion:3},planPack),/STALE_REQUIREMENTS/);
 } finally {await rm(workspace,{recursive:true,force:true});}
});
test('PLAN_GROUP dependencies require validated completion before downstream work',async()=>{
 const {persistPlanHierarchy,assertPlanGroupImplementable}=await import('../dist/plan-hierarchy.js');
 const workspace=await mkdtemp('/tmp/planner-group-deps-');
 try {
  const task={id:'TASK-deps',requirementVersion:1,goal:'Run groups in order'};
  const planPack={id:'PLAN-deps',taskId:task.id,sessionId:'planner-fixture',requirementVersion:1,plan:{
   decision:'cheap_slices',slices:[
    {key:'first',goal:'First',dependencies:[],allowedPaths:['src/first.ts'],targetSymbols:['src/first.ts:run'],doNotChange:['API'],acceptanceCriteria:['first']},
    {key:'second',goal:'Second',dependencies:[],allowedPaths:['src/second.ts'],targetSymbols:['src/second.ts:run'],doNotChange:['API'],acceptanceCriteria:['second']},
   ],openDecisions:[],externalEvidence:[],
   requirementCoverage:[{criterionIndex:1,disposition:'planned',target:'first',reason:''},{criterionIndex:2,disposition:'planned',target:'second',reason:''}],
   hierarchy:{objective:'Sequence',implementationStrategy:'validate before dependent work',groups:[
    {id:'A',goal:'First group',sliceKeys:['first'],criterionIndexes:[1],dependencies:[]},
    {id:'B',goal:'Second group',sliceKeys:['second'],criterionIndexes:[2],dependencies:['A']},
   ]},
  }};
  const hierarchy=await persistPlanHierarchy(workspace,task,planPack);
  assert.throws(()=>assertPlanGroupImplementable(hierarchy,'second',new Set()),/DEPENDENCY_INCOMPLETE/);
  assert.equal(assertPlanGroupImplementable(hierarchy,'second',new Set(['first'])).groupId,'B');
 } finally {await rm(workspace,{recursive:true,force:true});}
});
test('premium planner accepts complete hierarchical grouping and rejects cyclic or incomplete group graphs',async()=>{
 const {parsePremiumProbePlan}=await import('../dist/premium.js');
 const base={decision:'cheap_slices',reason:'independent plan units',sourcePackId:'EVID-fixture',revisionOfPlanId:null,implementationReady:true,
  openDecisions:[],externalEvidence:[],slices:[{key:'one',goal:'First',dependencies:[],allowedPaths:['src/one.ts'],targetSymbols:['src/one.ts:run'],acceptanceCriteria:['first criterion'],doNotChange:['API']}],
  requirementCoverage:[{criterionIndex:1,disposition:'planned',target:'one',reason:''}],invalidatedSlices:[],unchangedSlices:[],defaultWork:null,
  hierarchy:{objective:'Fixture objective',implementationStrategy:'ordered groups',groups:[{id:'G1',goal:'First group',requirementIds:[],criterionIndexes:[1],sliceKeys:['one'],dependencies:[],blockingDecisionKeys:[],blockingEvidenceKeys:[]}]}};
 const parsed=parsePremiumProbePlan(`PREMIUM_PROBE_JSON: ${JSON.stringify(base)}`);
 assert.equal(parsed?.hierarchy?.groups[0].id,'G1');
 assert.equal(parsePremiumProbePlan(`PREMIUM_PROBE_JSON: ${JSON.stringify({...base,hierarchy:{...base.hierarchy,groups:[{...base.hierarchy.groups[0],dependencies:['G1']}]}})}`),null);
 assert.equal(parsePremiumProbePlan(`PREMIUM_PROBE_JSON: ${JSON.stringify({...base,hierarchy:{...base.hierarchy,groups:[]}})}`),null);
 const progressive={...base,
  slices:[...base.slices,{key:'blocked',goal:'Blocked group',dependencies:[],allowedPaths:['src/two.ts'],targetSymbols:['src/two.ts:run'],acceptanceCriteria:['second criterion'],doNotChange:['API']}],
  openDecisions:[{key:'decision-two',category:'architecture',question:'Resolve group two',options:['A','B'],recommendation:'A',reason:'Needed for group two',blockingSlices:['blocked']}],
  requirementCoverage:[{criterionIndex:1,disposition:'planned',target:'one',reason:''},{criterionIndex:2,disposition:'planned',target:'blocked',reason:''}],
  hierarchy:{...base.hierarchy,groups:[
   {id:'G1',goal:'Independent group',requirementIds:[],criterionIndexes:[1],sliceKeys:['one'],dependencies:[],blockingDecisionKeys:[],blockingEvidenceKeys:[]},
   {id:'G2',goal:'Decision-bound group',requirementIds:[],criterionIndexes:[2],sliceKeys:['blocked'],dependencies:[],blockingDecisionKeys:['decision-two'],blockingEvidenceKeys:[]},
  ]}};
 assert.equal(parsePremiumProbePlan(`PREMIUM_PROBE_JSON: ${JSON.stringify(progressive)}`)?.decision,'cheap_slices');
 assert.equal(parsePremiumProbePlan(`PREMIUM_PROBE_JSON: ${JSON.stringify({...progressive,openDecisions:[{...progressive.openDecisions[0],blockingSlices:['unknown']}]})}`),null);
});

test('progressive PLAN root leaves groups PLANNING and expansion readies only one group',async()=>{
 const {persistPlanHierarchy,assertPlanGroupImplementable}=await import('../dist/plan-hierarchy.js');
 const {parsePremiumProbePlan}=await import('../dist/premium.js');
 const workspace=await mkdtemp('/tmp/progressive-plan-');
 try{
  const task={id:'TASK-progressive',requirementVersion:1,goal:'Progressive two-group objective'};
  const rootPlan={decision:'progressive_root',reason:'defer implementation detail',sourcePackId:'EVID-root',revisionOfPlanId:null,implementationReady:false,coordinationRisk:{score:8,reason:'two groups'},openDecisions:[],externalEvidence:[],
   slices:[
    {key:'a-placeholder',goal:'Group A',dependencies:[],allowedPaths:[],targetSymbols:[],acceptanceCriteria:['A works'],doNotChange:[],commitBucket:'',recommendedProfile:'cheap'},
    {key:'b-placeholder',goal:'Group B',dependencies:['a-placeholder'],allowedPaths:[],targetSymbols:[],acceptanceCriteria:['B works'],doNotChange:[],commitBucket:'',recommendedProfile:'cheap'},
   ],
   requirementCoverage:[{criterionIndex:1,disposition:'planned',target:'a-placeholder',reason:''},{criterionIndex:2,disposition:'planned',target:'b-placeholder',reason:''}],
   invalidatedSlices:[],unchangedSlices:[],defaultWork:null,
   hierarchy:{objective:'Progressive objective',implementationStrategy:'expand on demand',groups:[
    {id:'G1',goal:'First group',requirementIds:[],criterionIndexes:[1],sliceKeys:['a-placeholder'],dependencies:[],blockingDecisionKeys:[],blockingEvidenceKeys:[]},
    {id:'G2',goal:'Second group',requirementIds:[],criterionIndexes:[2],sliceKeys:['b-placeholder'],dependencies:['G1'],blockingDecisionKeys:[],blockingEvidenceKeys:[]},
   ]}};
  assert(parsePremiumProbePlan('PREMIUM_PROBE_JSON: '+JSON.stringify(rootPlan)));
  const {saveArtifact}=await import('../dist/artifacts.js');
  const checkpoint=await saveArtifact(workspace,'PLAN_CHECKPOINT',{groups:[{key:'G1',summary:'First group checkpoint',criterionIndexes:[1]}],missing:['group 2']},{taskId:task.id,requirementVersion:1,sessionId:'planner-checkpoint'});
  const root=await persistPlanHierarchy(workspace,task,{id:'PLAN-root',taskId:task.id,sessionId:'planner-root',requirementVersion:1,plan:rootPlan});
  assert.deepEqual(root.groups.map(g=>g.status),['PLANNING','PLANNING']);
  assert.equal(root.groups.find(g=>g.groupId==='G1').promotedFromCheckpointArtifactId,checkpoint.artifactId);
  assert.equal(root.root.checkpointPromotionCount,1);
  const expandedPlan={...rootPlan,decision:'cheap_slices',revisionOfPlanId:'PLAN-root',implementationReady:true,slices:[
    {...rootPlan.slices[0],allowedPaths:['src/a.ts'],targetSymbols:['src/a.ts:runA'],doNotChange:['public API']},
    rootPlan.slices[1],
  ]};
  assert(parsePremiumProbePlan('PREMIUM_PROBE_JSON: '+JSON.stringify(expandedPlan)));
  const expanded=await persistPlanHierarchy(workspace,task,{id:'PLAN-root',taskId:task.id,sessionId:'planner-expand',requirementVersion:1,plan:expandedPlan});
  assert.equal(expanded.groups.find(g=>g.groupId==='G1').status,'READY');
  assert.equal(expanded.groups.find(g=>g.groupId==='G2').status,'PLANNING');
  assert.equal(assertPlanGroupImplementable(expanded,'a-placeholder',new Set()).groupId,'G1');
  const loaded=await (await import('../dist/plan-hierarchy.js')).loadPlanHierarchy(workspace,task.id,'PLAN-root',1);
  assert.equal(loaded.groups.find(g=>g.groupId==='G1').status,'READY');
 }finally{await rm(workspace,{recursive:true,force:true});}
});

test('trace exposes progressive planner ROI and planner implementation overlap',()=>{
 const telemetry=(credits,calls=1,tools=1)=>({durationMs:1000,usage:{creditsObserved:true,aiCredits:credits,modelCalls:calls,inputTokens:10,outputTokens:2,reasoningTokens:1,cacheReadTokens:3,cacheWriteTokens:0},tools:{total:tools,failures:0,validationCheckFailures:0,infrastructureFailures:0,contractFailures:0,editFailures:0,timeouts:0},context:{compactions:0}});
 const runs=[
  {runId:'turn',kind:'supervisor.turn',boundarySource:'begin_supervisor_turn',client:'copilot-cli',createdAt:'2026-10-06T00:00:00.000Z'},
  {runId:'root',kind:'worker.premium_probe',taskId:'T',role:'planner',profile:'premium_probe',planningMode:'root',implementationReady:false,createdAt:'2026-10-06T00:00:01.000Z',finishedAt:'2026-10-06T00:00:04.000Z',telemetry:telemetry(2)},
  {runId:'impl',kind:'worker.spawn',taskId:'T',role:'implementation',profile:'cheap',createdAt:'2026-10-06T00:00:05.000Z',finishedAt:'2026-10-06T00:00:10.000Z',telemetry:telemetry(.5)},
  {runId:'expand',kind:'worker.premium_probe',taskId:'T',role:'planner',profile:'premium_probe',planningMode:'group_expand',targetGroupId:'G2',implementationReady:true,createdAt:'2026-10-06T00:00:06.000Z',finishedAt:'2026-10-06T00:00:08.000Z',telemetry:telemetry(1)},
 ];
 const report=buildSessionTrace(runs,1,'full',false,null);
 assert.equal(report.efficiency.progressiveRootRuns,1);
 assert.equal(report.efficiency.groupExpansionRuns,1);
 assert.equal(report.efficiency.plannerCreditsUntilFirstReadyGroup,3);
 assert.equal(report.efficiency.timeToFirstReadyGroupMs,7000);
 assert.equal(report.efficiency.plannerImplementationOverlapMs,2000);
 assert.equal(report.efficiency.pipeliningObserved,true);
});


test('exact failed validation repairs code before proof collection; passing, stale and unbound coverage never grant a repair route',()=>{
 const candidate={artifactId:'ART-current',metadata:{taskId:'T',requirementVersion:2}};
 const shadow={role:'validator',candidateId:'ART-current',taskId:'T',requirementVersion:2};
 const validation={id:'VALID-failed',taskId:'T',requirementVersion:2,recommendedAction:'cheap',finalCoverage:{requirementVersion:2,criteria:[{index:1,status:'fail',evidence:'Observed sidebar width differs from the specified reference',reason:'Product defect'}]}};
 const route=facadeValidationRepairTransition(validation,shadow,candidate,2);assert.equal(route.next.tool,'work_implement');assert.equal(route.next.profile,'cheap');assert.equal(route.validationPackId,validation.id);assert.equal(route.publishReady,false);
 for(const changed of [null,{...shadow,role:'implementation'},{...shadow,candidateId:'ART-old'},{...shadow,taskId:'other'},{...shadow,requirementVersion:1}])assert.equal(facadeValidationRepairTransition(validation,changed,candidate,2),null);
 for(const changed of [{...validation,requirementVersion:1},{...validation,recommendedAction:'unknown'},{...validation,finalCoverage:{...validation.finalCoverage,criteria:[{status:'pass',evidence:'All passed'}]}},{...validation,finalCoverage:{...validation.finalCoverage,criteria:[{status:'fail',evidence:''}]}},{...validation,finalCoverage:null}])assert.equal(facadeValidationRepairTransition(changed,shadow,candidate,2),null);
 assert.equal(facadeValidationRepairTransition(validation,shadow,{...candidate,artifactId:'ART-new'},2),null);
});
