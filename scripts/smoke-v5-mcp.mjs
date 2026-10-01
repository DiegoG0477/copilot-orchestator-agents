import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureSprint, createTask, updateTask, saveValidationPack, upsertWorker, listRuns, savePremiumProbePack, listWorkers } from '../dist/state.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const tmp=await mkdtemp('/tmp/orch-v5-mcp-'),repo=path.join(tmp,'repo'),workspaceRoot=path.join(tmp,'sprints');
await mkdir(repo);execFileSync('git',['init','-q',repo]);execFileSync('git',['-C',repo,'config','user.email','fixture@example.test']);execFileSync('git',['-C',repo,'config','user.name','Fixture']);
await writeFile(path.join(repo,'file.txt'),'fixture');execFileSync('git',['-C',repo,'add','file.txt']);execFileSync('git',['-C',repo,'commit','-qm','fixture']);
const workspace=path.join(workspaceRoot,`repo-${execFileSync('git',['-C',repo,'branch','--show-current'],{encoding:'utf8'}).trim()}-${createHash('sha256').update(repo).digest('hex').slice(0,8)}`);
const config=path.join(tmp,'models.json');await writeFile(config,JSON.stringify({profiles:{cheap:{model:'offline-fixture',maxAiCredits:30,targetAiCredits:12},validator:{model:'offline-fixture',maxAiCredits:30}}}));
await ensureSprint({workspace,title:'Offline MCP',projectKey:'MCP'});
const task=await createTask({workspace,title:'repair governor',goal:'repair fixture',repo,objectiveKey:'fixture',status:'active',acceptanceCriteria:['repair fixture'],constraints:['keep fixture invariant']});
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
    assert.match(prompt,/TASK_CAPSULE/);assert.match(prompt,/keep fixture invariant/);
    const capsule=JSON.parse(prompt.split('TASK_CAPSULE\n')[1].split('\n')[0]);
    assert.equal(capsule.currentSlice.key,'next');assert.equal(capsule.executionPolicy.runBuild,false);
    await writeFile(path.join(options.workingDirectory,'file.txt'),'fixture edit '+credits);
    credits+=1e9;
    for(const cb of events.get('assistant.usage')||[])cb({data:{model:options.model,inputTokens:128,outputTokens:32}});
    for(const cb of events.get('tool.execution_start')||[])cb({data:{toolCallId:'edit-1',toolName:'edit'}});
    for(const cb of events.get('tool.execution_complete')||[])cb({data:{toolCallId:'edit-1',success:true,result:'fixture edit'}});
    return {data:{content:'Worker fixture result: exact next slice changed, no builds or tests.'}};
   },send:async()=>{},abort:async()=>{},disconnect:async()=>{}
  };sessions.set(options.sessionId,session);return session;
 },
 resumeSession:async id=>{if(!sessions.has(id))throw new Error('Unknown session '+id);return sessions.get(id);}
};
serveStdio(()=>buildServer({getClient:async()=>copilot}));
`);
let child,buffer='',stderr='',id=0;const pending=new Map();
function launch(){
 child=spawn(process.execPath,[fixtureServer],{cwd:repo,env:{...process.env,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_SPRINTS_ROOT:workspaceRoot,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_MODELS_CONFIG:config,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(tmp,'diagnostics')},stdio:['pipe','pipe','pipe']});
 child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stderr.on('data',d=>stderr+=d);
 child.stdout.on('data',d=>{buffer+=d;while(buffer.includes('\n')){const i=buffer.indexOf('\n'),line=buffer.slice(0,i);buffer=buffer.slice(i+1);try{const r=JSON.parse(line);if(pending.has(r.id)){pending.get(r.id)(r);pending.delete(r.id);}}catch{}}});
}
async function rpc(method,params){const n=++id;const p=new Promise(resolve=>pending.set(n,resolve));child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');let timeout;try{return await Promise.race([p,new Promise((_,reject)=>timeout=setTimeout(()=>reject(new Error('MCP timeout: '+stderr)),5000))]);}finally{clearTimeout(timeout);}}
async function call(name,args){const r=await rpc('tools/call',{name,arguments:args});if(r.error)throw new Error(JSON.stringify(r.error));return r.result;}
async function stop(){const c=child;const done=new Promise(r=>c.once('exit',r));c.kill('SIGTERM');await done;}
async function initialize(){assert.ok((await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'offline-v5',version:'1'}})).result.serverInfo);child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized',params:{}})+'\n');}
try{
 launch();await initialize();
 const names=(await rpc('tools/list',{})).result.tools.map(t=>t.name);for(const n of ['begin_supervisor_turn','task_capsule','artifact_read','patch_graph','run_sparse_supervision','orchestration_metrics','git_history_operation'])assert.ok(names.includes(n),n);
 const turn=JSON.parse((await call('begin_supervisor_turn',{client:'fixture',label:'work',repoHint:repo,requestId:'work-1'})).content[0].text);assert.equal(turn.markerCreated,true);assert.equal(turn.workspace,workspace);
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
 assert.equal((await listRuns(workspace)).filter(r=>String(r.kind).startsWith('worker.')).length,0,'Blocked entry points must not invoke a model');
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
 console.log('V5 offline MCP: all repair gates, next PLAN slice, role capsules, successful implementation and fresh restart recovery passed');
}finally{if(child&&child.exitCode===null)await stop();await rm(tmp,{recursive:true,force:true});}
