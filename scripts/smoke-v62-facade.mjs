import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { listRuns, loadTask, saveEvidencePack, listWorkers, requestDecision, resolveDecision } from '../dist/state.js';
import { SUPERVISOR_TOOLS, facadeAuthority } from '../dist/supervisor-facade.js';
import { validateDeviceProfile, physicalCommand, executePhysical } from '../dist/physical-validator.js';
const root=fileURLToPath(new URL('..',import.meta.url));
const profile=()=>validateDeviceProfile({device:'fixture-tv',serial:'192.168.1.45:5555',capabilities:['adb.read','adb.input','screenshot','docker.logs','localhost.http'],allowedPackages:['com.example.player'],allowedContainers:['gateway'],allowedHttp:[{origin:'http://127.0.0.1:8080',pathPrefix:'/health'}],expiresAt:new Date(Date.now()+60000).toISOString()});
test('device grants expire and do not infer unbounded access',()=>{
 assert.throws(()=>validateDeviceProfile({...profile(),expiresAt:new Date(0).toISOString()}),/EXPIRED/);
 assert.throws(()=>validateDeviceProfile({...profile(),serial:'x; rm -rf /'}));
 for(const origin of ['http://localhost:8080','https://127.0.0.1:8080','http://example.com','http://127.0.0.1:8080/path'])assert.throws(()=>validateDeviceProfile({...profile(),allowedHttp:[{origin,pathPrefix:'/'}]}),/BOUNDS/);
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
test('actual MCP facade lists ten tools and preserves task, turn and Git gates without an SDK',async()=>{
 const temp=await mkdtemp('/tmp/orch-facade-'),repo=path.join(temp,'repo');let workspace=path.join(temp,'state');await mkdir(repo);await mkdir(workspace);
 execFileSync('git',['init','-q',repo]);execFileSync('git',['-C',repo,'config','user.name','Fixture']);execFileSync('git',['-C',repo,'config','user.email','fixture@localhost']);execFileSync('git',['-C',repo,'commit','--allow-empty','-qm','fixture']);
 const models=path.join(temp,'models.json');await writeFile(models,JSON.stringify({profiles:{premium_probe:{model:'offline-planner-fixture',maxAiCredits:30,targetAiCredits:5},cheap:{model:'offline-fixture',maxAiCredits:30}}}));
 const serverFile=path.join(temp,'server.mjs');await writeFile(serverFile,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))}; import {buildServer} from ${JSON.stringify(pathToFileURL(path.join(root,'dist/index.js')).href)}; let plannerCalls=0;const fake={createSession:async options=>{if(!options.availableTools.includes('planner_checkpoint')||options.availableTools.includes('source_edit'))throw new Error('NO_SDK_ALLOWED');plannerCalls++;let credits=0;return {sessionId:options.sessionId,on:()=>{},rpc:{usage:{getMetrics:async()=>({totalNanoAiu:credits,modelMetrics:{}})}},send:async()=>{},abort:async()=>{},disconnect:async()=>{},sendAndWait:async({prompt})=>{if(!prompt.includes('PLANNER_FIXTURE'))throw new Error('NO_SDK_ALLOWED');if(plannerCalls===1){const tool=options.tools.find(t=>t.name==='planner_checkpoint');const guard=await options.hooks.onPreToolUse({toolName:'planner_checkpoint',toolArgs:{}});if(guard.permissionDecision!=='allow')throw new Error('CHECKPOINT_POLICY_FAILED');await tool.handler({groups:[{key:'groupA',summary:'Bounded architecture decision',criterionIndexes:[1]}],missing:['remaining synthesis']});}else if(!prompt.includes('groupA'))throw new Error('CHECKPOINT_NOT_REUSED');credits=7e9;throw new Error('PREMIUM_PROBE_BUDGET_GUARD: offline yield fixture');}};}};serveStdio(()=>buildServer({surface:'supervisor',getClient:async()=>fake}));`);
 const child=spawn(process.execPath,[serverFile],{cwd:repo,env:{...process.env,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_MODELS_CONFIG:models,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_SPRINTS_ROOT:temp,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(temp,'diagnostics')},stdio:['pipe','pipe','pipe']});
 let buffer='',id=0,stderr='';const pending=new Map();child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stderr.on('data',d=>stderr+=d);
 child.stdout.on('data',data=>{buffer+=data;while(buffer.includes('\n')){const end=buffer.indexOf('\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+1);try{const r=JSON.parse(line);pending.get(r.id)?.(r);pending.delete(r.id);}catch{}}});
 async function rpc(method,params){const n=++id;let timer;const reply=new Promise(resolve=>pending.set(n,resolve));child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');try{return await Promise.race([reply,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error(stderr+' timed out '+method)),5000))]);}finally{clearTimeout(timer);}}
 async function call(name,args){const response=await rpc('tools/call',{name,arguments:args});if(response.error)throw new Error(JSON.stringify(response.error));return response.result;}
 const decoded=r=>JSON.parse(r.content[0].text);
 try {
  await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fixture',version:'1'}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  const names=(await rpc('tools/list',{})).result.tools.map(t=>t.name).sort();assert.deepEqual(names,[...SUPERVISOR_TOOLS].sort());
  const begin={client:'codex',requestId:'message-1',repo,objectiveKey:'fixture',title:'Fixture',goal:'Bounded change',acceptanceCriteria:['syntax']};
  const opened=await call('work_begin',begin);assert(!opened.isError,opened.content?.[0]?.text);const work=decoded(opened);workspace=work.workspace;assert(work.taskId);assert.equal(work.turnToken,undefined);
  assert.equal(decoded(await call('work_begin',begin)).taskId,work.taskId);
  const input={workspace,taskId:work.taskId,client:'codex',requestId:'message-1'};
  assert.equal((await facadeAuthority(input)).task.id,work.taskId);
  assert.equal((await call('work_publish',input)).isError,true);
  const push=await call('work_git',{...input,action:'push',parameters:{remote:'origin',branch:'master',expectedCommit:'abcd'}});assert.equal(push.isError,true);assert(!push.content[0].text.includes('NO_SDK_ALLOWED'));
  const wrong=await call('work_decide',{...input,client:'other',action:'reconcile'});assert.equal(wrong.isError,true);
  const before=(await listRuns(workspace)).filter(r=>r.kind==='supervisor.turn').length;
  assert(!(await call('work_status',{workspace,taskId:work.taskId})).isError);
  assert(!(await call('work_wait',{workspace,taskId:work.taskId,timeoutSeconds:1})).isError);
  assert.equal((await listRuns(workspace)).filter(r=>r.kind==='supervisor.turn').length,before);
  const newer=decoded(await call('work_begin',{...begin,requestId:'message-2'}));assert.equal(newer.taskId,work.taskId);
  assert.equal((await call('work_decide',{...input,action:'reconcile'})).isError,true);
  assert.equal((await call('work_begin',begin)).isError,true);
  const current={...input,requestId:'message-2'};assert(!(await call('work_decide',{...current,action:'reconcile'})).isError);
  const protectedParams=await call('work_decide',{...current,action:'reconcile',parameters:{workspace:'/tmp/forged',taskId:'other',client:'other',turnToken:'forged'}});assert(!protectedParams.isError,protectedParams.content[0].text);
  assert.equal((await loadTask(workspace,work.taskId)).repo,repo);
  const p=profile();const missingGrant=await call('work_decide',{...current,action:'device',parameters:{decisionId:'DEC-missing',profile:p}});assert.equal(missingGrant.isError,true);
  const decision=await requestDecision({workspace,taskId:work.taskId,category:'validation',question:'Fixture exact device scope',requiresFreshUserReply:true});await resolveDecision({workspace,decisionId:decision.id,answer:JSON.stringify({deviceProfile:p}),resolutionCode:'authorize_physical_validation',freshUserReply:true});
  const grant=await call('work_decide',{...current,action:'device',parameters:{decisionId:decision.id,profile:p}});assert(!grant.isError,grant.content[0].text);assert.equal(decoded(grant).kind,'DEVICE_PROFILE');
  assert.equal((await call('work_decide',{...current,action:'device',parameters:{decisionId:decision.id,profile:p}})).isError,true);
  await saveEvidencePack(workspace,{taskId:work.taskId,sessionId:'offline-scout',model:'fixture',profile:'scout',content:'Known coordination facts',recommendedAction:'decompose',coordinationRisk:{score:8,threshold:5,requiresPlanning:true,reasons:['fixture coordination']}});
  const planned=await call('work_investigate',{...current,mode:'planner',instruction:'PLANNER_FIXTURE complete the bounded plan'});assert(!planned.isError,planned.content[0].text);const yielded=decoded(planned);assert.equal(yielded.plannerState,'YIELD');assert(yielded.resumedFromCheckpoint);assert.equal(yielded.canResume,false);
  const attempts=(await listRuns(workspace)).filter(r=>r.kind==='worker.premium_probe');assert.equal(attempts.length,2);assert.deepEqual(attempts.map(r=>r.planningEpoch),[1,2]);assert.equal(attempts.reduce((n,r)=>n+r.aiCredits,0),14);assert((await listWorkers(workspace)).filter(w=>w.role==='planner').every(w=>w.status==='paused'));
  const stalled=await call('work_investigate',{...current,mode:'planner',instruction:'PLANNER_FIXTURE same stalled plan'});assert.equal(stalled.isError,true);assert.match(stalled.content[0].text,/SAME_ENVELOPE_RETRY_DENIED/);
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
