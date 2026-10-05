import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureSprint, createTask, updateTask, saveEvidencePack, requestDecision, resolveDecision, loadTask, saveValidationPack, upsertWorker, listRuns, savePremiumProbePack, listWorkers } from '../dist/state.js';
import { listArtifacts } from '../dist/artifacts.js';
import { attachTurnTelemetry, classifyToolFailure } from '../dist/telemetry.js';
import { validatePlanRequirementCoverage } from '../dist/premium.js';
import { pendingPlanSliceValidation } from '../dist/planner.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const tmp=await mkdtemp('/tmp/orch-v5-mcp-'),repo=path.join(tmp,'repo'),workspaceRoot=path.join(tmp,'sprints');
await mkdir(repo);execFileSync('git',['init','-q',repo]);execFileSync('git',['-C',repo,'config','user.email','fixture@example.test']);execFileSync('git',['-C',repo,'config','user.name','Fixture']);
await writeFile(path.join(repo,'file.txt'),'fixture');execFileSync('git',['-C',repo,'add','file.txt']);execFileSync('git',['-C',repo,'commit','-qm','fixture']);
const workspace=path.join(workspaceRoot,`repo-${execFileSync('git',['-C',repo,'branch','--show-current'],{encoding:'utf8'}).trim()}-${createHash('sha256').update(repo).digest('hex').slice(0,8)}`);
const config=path.join(tmp,'models.json');await writeFile(config,JSON.stringify({profiles:{cheap:{model:'offline-fixture',maxAiCredits:30,targetAiCredits:12},validator:{model:'offline-fixture',maxAiCredits:30}}}));
await ensureSprint({workspace,title:'Offline MCP',projectKey:'MCP'});
const task=await createTask({workspace,title:'repair governor',goal:'repair fixture',repo,objectiveKey:'fixture',status:'active',acceptanceCriteria:['repair fixture'],constraints:['keep fixture invariant']});
assert.equal(classifyToolFailure('validator_exec',{result:{exitCode:2}}).classification,'validation');
assert.equal(classifyToolFailure('validator_exec',{error:{message:'Tool execution failed'},result:{}}).classification,'infrastructure');
const fakeEvents=new Map();let abortCount=0;
const telemetrySession={sessionId:'worker-telemetry',on:(name,cb)=>{const list=fakeEvents.get(name)||[];list.push(cb);fakeEvents.set(name,list);},abort:async()=>{abortCount++;}};
const telemetry=attachTurnTelemetry(telemetrySession,{workspace,taskId:task.id,sessionId:telemetrySession.sessionId});
function emitTool(id,name,args,result,success=false,error={message:'Tool execution failed'}){
 for(const cb of fakeEvents.get('tool.execution_start')||[])cb({data:{toolCallId:id,toolName:name,arguments:args}});
 for(const cb of fakeEvents.get('tool.execution_complete')||[])cb({data:{toolCallId:id,success,result,error}});
}
emitTool('infra-1','repo_read',{path:'src/token.ts',token:'super-secret'},null);
emitTool('infra-2','repo_read',{path:'src/token.ts'},null);
emitTool('validator-fail','validator_exec',{program:'npm',args:['test']},{exitCode:2,stderr:'assertion failed'},true,null);
assert.equal(telemetry.liveSnapshot().validationCheckFailures,1);
assert.equal(telemetry.liveSnapshot().infrastructureFailuresInTurn,2,'a process-level validation failure must not count as infrastructure');
emitTool('infra-3','repo_read',{path:'src/token.ts',content:'private source'},null);
await telemetry.flushFailures();
await new Promise(r=>setImmediate(r));
assert.equal(abortCount,1,'three infrastructure failures in one turn open the circuit breaker even if a validation process failed between them');
assert.equal(telemetry.liveSnapshot().circuitBreakerTriggered,true);
await telemetry.flushFailures();
const toolFailureArtifacts=await listArtifacts(workspace,'TOOL_FAILURE_ARTIFACT',task.id);
assert.equal(toolFailureArtifacts.length,3);
assert.equal(toolFailureArtifacts.find(a=>a.payload.invocationId==='infra-1').payload.sanitizedArgs.token,'[REDACTED]');
assert.match(toolFailureArtifacts.find(a=>a.payload.invocationId==='infra-3').payload.sanitizedArgs.content,/^\[OMITTED length=/);
const planFixture={id:'PLAN-current',requirementVersion:1,plan:{slices:[{key:'slice-a'}]}};
const plannedTask={id:'task-current',requirementVersion:1,planRevisionRequired:false,completedPlanSlices:[]};
const sliceWorker={role:'implementation',taskId:'task-current',planId:'PLAN-current',planSliceKey:'slice-a',status:'completed',updatedAt:new Date().toISOString()};
assert.equal(pendingPlanSliceValidation(plannedTask,planFixture,[sliceWorker]),sliceWorker);
assert.equal(pendingPlanSliceValidation({...plannedTask,completedPlanSlices:[{planId:'PLAN-current',sliceKey:'slice-a'}]},planFixture,[sliceWorker]),null);
assert.equal(pendingPlanSliceValidation({...plannedTask,requirementVersion:2},planFixture,[sliceWorker]),null);
const coveredPlan={slices:[{key:'slice-a'}],openDecisions:[],externalEvidence:[],defaultWork:null,requirementCoverage:[{criterionIndex:1,disposition:'planned',target:'slice-a',reason:''},{criterionIndex:2,disposition:'deferred',target:'',reason:'explicit fixture deferral',deferralAuthority:{type:'USER_DECISION',decisionId:'DEC-fixture'}}]};
assert.deepEqual(validatePlanRequirementCoverage(coveredPlan,['a','b']),[]);
assert.match(validatePlanRequirementCoverage({...coveredPlan,requirementCoverage:coveredPlan.requirementCoverage.slice(0,1)},['a','b']).join(' '),/criterion 2 has no PLAN coverage/);
const f={classification:'fixture',criterionKeys:['fixture'],targetSymbols:['fixture'],failingChecks:['fake helper'],actual:'fake does not dispatch',fingerprint:'legacy-prose',localized:true,rootCauseKnown:true,scopeShape:'localized'};
for(let i=0;i<2;i++)await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'offline',profile:'validator',content:'VALIDATION_DECISION: cheap',recommendedAction:'cheap',failure:f});
const createdAt=new Date().toISOString();
await upsertWorker(workspace,{sessionId:'offline-worker',taskId:task.id,repo,role:'implementation',profile:'cheap',model:'offline-fixture',maxAiCredits:30,targetAiCredits:12,createdAt,updatedAt:createdAt,status:'completed'});
await updateTask({workspace,id:task.id,workerSessionId:'offline-worker',rolloverAuthorization:{enabled:true,profile:'cheap',maxRollovers:2,maxTaskAiCredits:60,until:new Date(Date.now()+60000).toISOString(),note:'fixture grant',grantedAt:createdAt,consumedRollovers:0}});
const fixtureServer=path.join(tmp,'fixture-server.mjs');
await writeFile(fixtureServer, String.raw`
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { serveStdio } from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};
import { buildServer } from ${JSON.stringify(pathToFileURL(path.join(root,'dist/index.js')).href)};
const sessions = new Map();
const copilot = {
 createSession: async options => {
  assert.ok(options.availableTools.includes('artifact_read'));
  assert.equal(options.availableTools.includes('bash'),false);
  const events = new Map(); let credits=0;
  const session = { sessionId: options.sessionId,
   on: (name,cb) => { const a=events.get(name)||[];a.push(cb);events.set(name,a); },
   rpc: { usage: { getMetrics: async () => ({totalNanoAiu:credits,modelMetrics:{}}) } },
   sendAndWait: async ({prompt}) => {
    if (prompt.includes('INJECT_TRANSPORT_FAILURE')) throw new Error('fixture transport failure');
    if (options.availableTools.includes('validator_exec')) {
     assert.equal(options.availableTools.includes('source_edit'),false);
     assert.match(prompt,/VALIDATION INSTRUCTION/);
     credits+=1e9;
     return {data:{content:'VALIDATION_DECISION: stop'}};
    }
    assert.match(prompt,/CURRENT DURABLE TASK/);assert.match(prompt,/keep fixture invariant/);
    const capsule=JSON.parse(prompt.split('CURRENT DURABLE TASK\n')[1].split('\n')[0]);
    assert.equal(capsule.currentSlice.key,'next');assert.equal(capsule.executionPolicy.runBuild,false);
    assert.equal(options.availableTools.includes('edit'),false);assert.ok(options.availableTools.includes('source_edit'));
    const readTool=options.tools.find(t=>t.name==='repo_read'), editTool=options.tools.find(t=>t.name==='source_edit');
    assert.equal((await options.hooks.onPreToolUse({toolName:'edit',toolArgs:{path:'file.txt'}})).permissionDecision,'deny');
    const observed=await readTool.handler({operation:'read',path:'file.txt',maxLines:30},{});
    const escape=await editTool.handler({path:'../outside.txt',operation:'create',content:'outside'},{});assert.equal(escape.errorClass,'POLICY_DENIAL');
    await editTool.handler({path:'file.txt',operation:'replace',content:'fixture edit '+credits,expectedHash:observed.sha256},{});
    credits+=1e9;
    for(const cb of events.get('assistant.usage')||[])cb({data:{model:options.model,inputTokens:128,outputTokens:32}});
    for(const cb of events.get('tool.execution_start')||[])cb({data:{toolCallId:'edit-1',toolName:'source_edit'}});
    for(const cb of events.get('tool.execution_complete')||[])cb({data:{toolCallId:'edit-1',success:true,result:'fixture edit'}});
    return {data:{content:'Worker fixture result: exact next slice changed, no builds or tests.'}};
   },send:async()=>{},abort:async()=>{},disconnect:async()=>{}
  ,configure:next=>Object.assign(options,next)};sessions.set(options.sessionId,session);return session;
 },
 resumeSession:async(id,next)=>{if(!sessions.has(id))throw new Error('Unknown session '+id);sessions.get(id).configure(next);return sessions.get(id);}
};
serveStdio(()=>buildServer({getClient:async()=>copilot}));
`);
let authority={}, child,buffer='',stderr='',id=0;const pending=new Map();
function launch(){
 child=spawn(process.execPath,[fixtureServer],{cwd:repo,env:{...process.env,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_SPRINTS_ROOT:workspaceRoot,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_MODELS_CONFIG:config,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(tmp,'diagnostics')},stdio:['pipe','pipe','pipe']});
 child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stderr.on('data',d=>stderr+=d);
 child.stdout.on('data',d=>{buffer+=d;while(buffer.includes('\n')){const i=buffer.indexOf('\n'),line=buffer.slice(0,i);buffer=buffer.slice(i+1);try{const r=JSON.parse(line);if(pending.has(r.id)){pending.get(r.id)(r);pending.delete(r.id);}}catch{}}});
}
async function rpc(method,params){const n=++id;const p=new Promise(resolve=>pending.set(n,resolve));child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');let timeout;try{return await Promise.race([p,new Promise((_,reject)=>timeout=setTimeout(()=>reject(new Error('MCP timeout '+(params?.name||method)+': '+stderr)),5000))]);}finally{clearTimeout(timeout);}}
async function call(name,args,withTurn=true){const r=await rpc('tools/call',{name,arguments:{...(withTurn?authority:{}),...args}});if(r.error)throw new Error(JSON.stringify(r.error));return r.result;}
async function stop(){const c=child;const done=new Promise(r=>c.once('exit',r));c.kill('SIGTERM');await done;}
async function initialize(){assert.ok((await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'offline-v5',version:'1'}})).result.serverInfo);child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized',params:{}})+'\n');}
try{
 launch();await initialize();
 const names=(await rpc('tools/list',{})).result.tools.map(t=>t.name);for(const n of ['begin_supervisor_turn','task_capsule','artifact_read','patch_graph','run_sparse_supervision','orchestration_metrics','git_history_operation'])assert.ok(names.includes(n),n);
 const turn=JSON.parse((await call('begin_supervisor_turn',{client:'fixture',label:'work',repoHint:repo,requestId:'work-1'})).content[0].text);assert.equal(turn.markerCreated,true);assert.equal(turn.workspace,workspace);authority={turnToken:turn.turnToken,client:"fixture"};
 const validatorTask=await createTask({workspace,repo,title:'PLAN slice validation precedence',objectiveKey:'validator-precedence',goal:'validate current planned slice',status:'active',acceptanceCriteria:['validate the slice']});
 const validatorEvidence=await saveEvidencePack(workspace,{taskId:validatorTask.id,sessionId:'scout-old-route',model:'offline',profile:'scout',content:'pre-plan route suggested default',recommendedAction:'default'});
 const validatorPlan=await savePremiumProbePack(workspace,{taskId:validatorTask.id,sessionId:'planner',model:'offline',content:'current plan requires validation after slice',sourcePackId:validatorEvidence.id,requirementVersion:1,plan:{decision:'cheap_slices',implementationReady:true,slices:[{key:'current-slice',goal:'make bounded change',dependencies:[],allowedPaths:['file.txt'],targetSymbols:['file'],acceptanceCriteria:['validate the slice'],doNotChange:[],recommendedProfile:'cheap'}]}});
 const completedSliceWorker={sessionId:'slice-worker',taskId:validatorTask.id,repo,role:'implementation',profile:'cheap',model:'offline',maxAiCredits:30,targetAiCredits:12,planId:validatorPlan.id,planSliceKey:'current-slice',status:'completed',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
 await upsertWorker(workspace,completedSliceWorker);
 const validatorRoute=await call('spawn_validator',{workspace,repo,taskId:validatorTask.id,objectiveKey:'validator-precedence',instruction:'Validate the current PLAN slice.',capabilities:['readonly']});
 assert.equal(validatorRoute.isError,undefined,validatorRoute.content?.[0]?.text);
 assert.match(validatorRoute.content[0].text,/"role":\s*"validator"/);
 const networkEscalation=await call('set_execution_policy',{workspace,taskId:task.id,editProduction:true,editTests:true,runTests:true,runBuild:true,commit:false,networkPolicy:'unrestricted'});assert.equal(networkEscalation.isError,true);assert.match(networkEscalation.content[0].text,/fresh exact user DEC/);
 const validationEscalation=await call('set_validation_authorization',{workspace,taskId:task.id,enabled:true,maxTaskAiCredits:15,capabilities:['readonly','focused_tests'],note:'fixture'});assert.equal(validationEscalation.isError,true);assert.match(validationEscalation.content[0].text,/fresh exact user DEC/);
 const gitEscalation=await call('git_push_scoped',{workspace,taskId:task.id,repo,remote:'origin',branch:'main',expectedCommit:'1234'});assert.equal(gitEscalation.isError,true);
 const forgedScope=await call('update_task',{workspace,id:task.id,approvedScopeChangesToAdd:['push']});assert.equal(forgedScope.isError,undefined);assert.deepEqual((await loadTask(workspace,task.id)).approvedScopeChanges,[]);
 const missing=await call('spawn_worker',{workspace,taskId:task.id,repo,profile:'cheap',task:'no authority'},false);assert.equal(missing.isError,true);assert.match(missing.content[0].text,/turnToken/);
 const wrongClient=await call('spawn_worker',{workspace,taskId:task.id,repo,profile:'cheap',task:'wrong client',client:'other'});assert.equal(wrongClient.isError,true);assert.match(wrongClient.content[0].text,/TURN_TOKEN_INVALID/);
 const wrongWorkspace=await call('spawn_worker',{workspace:path.join(tmp,'wrong-state'),taskId:task.id,repo,profile:'cheap',task:'wrong workspace'});assert.equal(wrongWorkspace.isError,true);assert.match(wrongWorkspace.content[0].text,/TURN_TOKEN_INVALID/);
 const absentRequest=await call('begin_supervisor_turn',{client:'codex',repoHint:repo});assert.equal(absentRequest.isError,true);assert.match(absentRequest.content[0].text,/requestId/);
 const repeat=JSON.parse((await call('begin_supervisor_turn',{client:'fixture',label:'work',repoHint:repo,requestId:'work-1'})).content[0].text);assert.equal(repeat.markerId,turn.markerId);assert.equal(repeat.markerCreated,false);
 const trace=JSON.parse((await call('session_trace',{workspace,includeQuota:false})).content[0].text);assert.equal(trace.selection.boundaryConfidence,'known');assert.equal(trace.coverage.supervisorNativeToolsObserved,false);
 for(const [name,args] of [
 ['spawn_worker',{workspace,taskId:task.id,repo,profile:'cheap',task:'repair',newLaneReason:'regression fixture'}],
 ['continue_worker',{workspace,sessionId:'offline-worker',taskId:task.id,message:'repair'}],
 ['rollover_worker',{workspace,taskId:task.id,sourceSessionId:'offline-worker',message:'repair'}],
 ]){
  const response=await call(name,args);assert.equal(response.isError,true,name);assert.match(response.content.map(c=>c.text).join(' '),/REPAIR_LOOP_BLOCKED/,name);
 }
 const capsule=JSON.parse((await call('task_capsule',{workspace,taskId:task.id})).content[0].text);assert.equal(capsule.capsule.repairGovernor.blocked,true);
 assert.equal((await listRuns(workspace)).filter(r=>r.taskId===task.id&&String(r.kind).startsWith('worker.')).length,0,'Blocked entry points must not invoke a model');
 // A scope-local stop on a validated prep slice must allow the next mandatory slice.
 const plan=await savePremiumProbePack(workspace,{taskId:task.id,sessionId:'planner',model:'offline',content:'plan',sourcePackId:'EVID-fixture',requirementVersion:1,plan:{decision:'cheap_slices',implementationReady:true,openDecisions:[],externalEvidence:[],slices:[{key:'prep',goal:'prepare',dependencies:[],allowedPaths:['file.txt'],targetSymbols:['file'],acceptanceCriteria:['repair fixture'],doNotChange:[],recommendedProfile:'cheap'},{key:'next',goal:'next',dependencies:['prep'],allowedPaths:['file.txt'],targetSymbols:['file'],acceptanceCriteria:['repair fixture'],doNotChange:[],recommendedProfile:'cheap'}]}});
 const validation=await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'offline',profile:'validator',content:'VALIDATION_STOP_JSON: '+JSON.stringify({kind:'stop_repairing_current_slice',planId:plan.id,sliceKey:'prep'})+'\nVALIDATION_DECISION: stop',recommendedAction:'stop',planId:plan.id,planSliceKey:'prep',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'repair fixture',status:'pass',evidence:'fixture prepared'}]}});
 await updateTask({workspace,id:task.id,completedPlanSlices:[{planId:plan.id,sliceKey:'prep',validationPackId:validation.id,completedAt:new Date().toISOString()}],executionPolicy:{editProduction:true,editTests:false,runBuild:false,runTests:false,commit:false,updatedAt:new Date().toISOString()}});
 const nextResponse=await call('spawn_worker',{workspace,taskId:task.id,repo,profile:'cheap',task:'Implement the next mandatory PLAN slice.',planSliceKey:'next',newLaneReason:'validated prep complete; mandatory next slice'});
 assert.equal(nextResponse.isError,undefined,nextResponse.content[0].text);
 const next=JSON.parse(nextResponse.content[0].text);assert.equal(next.aiCredits,1);assert.equal((await listRuns(workspace)).filter(r=>r.kind==='worker.spawn').length,1);
 const registered=(await listWorkers(workspace)).find(w=>w.sessionId===next.sessionId);assert.equal(registered.planSliceKey,'next');
 await stop();launch();await initialize();
 const persisted=JSON.parse((await call('begin_supervisor_turn',{client:'fixture',label:'work',repoHint:repo,requestId:'work-1'})).content[0].text);assert.equal(persisted.markerId,turn.markerId);assert.equal(persisted.markerCreated,false);
 const cache=JSON.parse((await call('task_capsule',{workspace,taskId:task.id,role:'advisor'})).content[0].text);assert.equal(cache.capsule.failureHistory.at(-1).progress,'criterion-closed');
 const recoveredResponse=await call('continue_worker',{workspace,taskId:task.id,sessionId:next.sessionId,message:'Continue only the exact next slice from the durable capsule.'});
 assert.equal(recoveredResponse.isError,undefined,recoveredResponse.content[0].text);
 const recovered=JSON.parse(recoveredResponse.content[0].text);assert.equal(recovered.recoveredFromSessionId,next.sessionId);assert.equal(recovered.aiCredits,1);
 const registry=await listWorkers(workspace);assert.equal(registry.find(w=>w.sessionId===next.sessionId).status,'paused');assert.equal(registry.find(w=>w.sessionId===recovered.sessionId).planSliceKey,'next');assert.equal(registry.find(w=>w.sessionId===recovered.sessionId).contextAiCreditsSpent,1);
 const failed=await call('continue_worker',{workspace,taskId:task.id,sessionId:recovered.sessionId,message:'INJECT_TRANSPORT_FAILURE'});
 assert.equal(failed.isError,true);assert.match(failed.content[0].text,/fixture transport failure/);
 assert.equal((await listWorkers(workspace)).find(w=>w.sessionId===recovered.sessionId).status,'failed');
 assert.ok((await listRuns(workspace)).some(r=>r.sessionId===recovered.sessionId&&r.error==='fixture transport failure'));
 const resumed=await call('continue_worker',{workspace,taskId:task.id,sessionId:recovered.sessionId,message:'Resume exact next slice after the recorded transport failure.'});
 assert.equal(resumed.isError,undefined,resumed.content[0].text);
 const oldAuthority={...authority};
 const nextTurn=JSON.parse((await call('begin_supervisor_turn',{client:'fixture',repoHint:repo,requestId:'work-2'})).content[0].text);authority={client:'fixture',turnToken:nextTurn.turnToken};
 const outdated=await call('continue_worker',{workspace,taskId:task.id,sessionId:recovered.sessionId,message:'old turn',...oldAuthority});assert.equal(outdated.isError,true);assert.match(outdated.content[0].text,/TURN_TOKEN_INVALID/);
 const oldRetry=JSON.parse((await call('begin_supervisor_turn',{client:'fixture',repoHint:repo,requestId:'work-1'})).content[0].text);assert.equal(oldRetry.active,false);
 assert.equal((await call('continue_worker',{workspace,taskId:task.id,sessionId:recovered.sessionId,message:'fresh tools for the new user turn'})).isError,undefined);
 assert.ok((await listRuns(workspace)).find(r=>r.turnToken===nextTurn.turnToken&&r.progress?.changedBlobCountDelta===1));
 await updateTask({workspace,id:task.id,acceptanceCriteriaReplace:['v2 criterion'],requirementRevisionSummary:'authoritative requirement correction'});
 const stale=await call('continue_worker',{workspace,taskId:task.id,sessionId:recovered.sessionId,message:'must not use v1 PLAN slice'});assert.equal(stale.isError,true);assert.match(stale.content[0].text,/Unknown PLAN slice|stale PLAN|revision required/);
 // Stale DEC authority must fail through real MCP dispatch, before any model.
 const revisedTask=await createTask({workspace,repo,title:'DEC revision',objectiveKey:'dec-revision',goal:'route correctness',status:'active'});
 const oldScope=await requestDecision({workspace,taskId:revisedTask.id,category:'scope',question:'same question',persistHint:'scope_approval'});
 const oldRoute=await requestDecision({workspace,taskId:revisedTask.id,category:'routing',question:'route cheap'});
 await resolveDecision({workspace,decisionId:oldRoute.id,answer:'cheap',resolutionCode:'route_cheap'});
 const revision=await call('revise_task_requirements',{workspace,taskId:revisedTask.id,summary:'local authoritative correction',acceptanceCriteria:['v2'],planImpact:'local'});assert.equal(revision.isError,undefined,revision.content[0].text);
 await saveEvidencePack(workspace,{taskId:revisedTask.id,sessionId:'fixture',model:'offline',profile:'scout',content:'current v2 route',recommendedAction:'default'});
 const staleRoute=await call('spawn_worker',{workspace,repo,taskId:revisedTask.id,profile:'cheap',task:'do current work',routingDecisionId:oldRoute.id});assert.equal(staleRoute.isError,true);assert.match(staleRoute.content[0].text,/current requirement version/);
 const staleScope=await call('resolve_decision',{workspace,decisionId:oldScope.id,answer:'stale approval',persistAs:'none'});assert.equal(staleScope.isError,true);assert.match(staleScope.content[0].text,/DECISION_STALE/);assert.deepEqual((await loadTask(workspace,revisedTask.id)).approvedScopeChanges,[]);
 const decContext=JSON.parse((await call('task_capsule',{workspace,taskId:revisedTask.id})).content[0].text).capsule;assert.ok(!decContext.pendingDecisions.some(d=>d.id===oldScope.id));assert.ok(!decContext.resolvedDecisions.some(d=>d.id===oldRoute.id));
 const freshScope=JSON.parse((await call('request_decision',{workspace,taskId:revisedTask.id,category:'scope',question:'same question'})).content[0].text);assert.notEqual(freshScope.id,oldScope.id);assert.equal(freshScope.requirementVersion,2);
 const plannedTask=await createTask({workspace,repo,title:'durable planning revision',objectiveKey:'planning-revision',goal:'complex task',status:'active'});
 const high=await saveEvidencePack(workspace,{taskId:plannedTask.id,sessionId:'fixture',model:'offline',profile:'scout',content:'coordination',recommendedAction:'default',coordinationRisk:{requiresPlanning:true,score:9,threshold:6}});
 await savePremiumProbePack(workspace,{taskId:plannedTask.id,sessionId:'planner',model:'offline',content:'plan',sourcePackId:high.id,plan:{decision:'cheap_slices',implementationReady:true,slices:[]}});
 const local=JSON.parse((await call('revise_task_requirements',{workspace,taskId:plannedTask.id,summary:'local requirement correction',acceptanceCriteria:['v2 complex criterion'],planImpact:'local'})).content[0].text);assert.equal(local.task.planningRequired,true);assert.equal(local.task.planRevisionRequired,true);
 const blockedPlan=await call('spawn_worker',{workspace,repo,taskId:plannedTask.id,profile:'cheap',task:'cannot skip stale plan'});assert.equal(blockedPlan.isError,true);assert.match(blockedPlan.content[0].text,/PLAN|revision required/);
 console.log('V5 offline MCP: all repair gates, next PLAN slice, role capsules, successful implementation and fresh restart recovery passed');
}finally{if(child&&child.exitCode===null)await stop();await rm(tmp,{recursive:true,force:true});}
