import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { buildServer } from '../dist/index.js';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { classifyExecution, assertOwnership, assertBlocker, assertClaims, requiresUserDecision, automaticCheapRollover, rolloverAuthority } from '../dist/intelligence.js';
import { failureCircuit, redact, captureToolExceptions } from '../dist/toolhealth.js';
import { classifyToolFailure, attachTurnTelemetry } from '../dist/telemetry.js';
import { validatePlanRequirementCoverage } from '../dist/premium.js';
import { ensureSprint, createTask, updateTask, saveEvidencePack, saveValidationPack, requestDecision, resolveDecision, loadTask, listRuns, upsertWorker, listWorkers, recordGitOperation } from '../dist/state.js';
import { listArtifacts, artifactRead, loadArtifact } from '../dist/artifacts.js';
import { assertCoverageDeferrals } from '../dist/requirements.js';
import { compileAuthorizationBundle, confirmAuthorizationBundle, consumeBundleOperation, recordBundleReceipt } from '../dist/authorization.js';
import { plannerEnvelope } from '../dist/planner.js';
import { taskCapabilitySource } from '../dist/capabilities.js';
import { enforceImplementationGovernor } from '../dist/policy.js';
import { deterministicRoute } from '../dist/supervision.js';
import { loadShadow } from '../dist/shadow.js';
import { passAuditGate } from './support/audit-fixture.mjs';

if (process.argv.includes('--serve')) {
  const copilot={createSession:async options=>{
    const listeners=new Map();let credits=0;
    const session={sessionId:options.sessionId,on:(name,cb)=>{const a=listeners.get(name)??[];a.push(cb);listeners.set(name,a);},rpc:{usage:{getMetrics:async()=>({totalNanoAiu:credits,modelMetrics:{}})}},abort:async()=>{},disconnect:async()=>{},send:async()=>{}};
    const emit=(name,data)=>{for(const cb of listeners.get(name)??[])cb({data});};
    let toolId=0;
    const use=async(name,args)=>{
      const toolCallId=`call-${++toolId}`;emit('tool.execution_start',{toolCallId,toolName:name,arguments:args});
      try {let tool=options.tools.find(t=>t.name===name);
        if(args.path==='INFRA_FIXTURE_EMFILE')tool=captureToolExceptions({...tool,handler:()=>{throw Object.assign(new Error('simulated EMFILE infrastructure fixture'),{code:'EMFILE',stack:'Error: simulated EMFILE infrastructure fixture\n    at infraFixture (fixture:1:1)'});}},{workspace:process.env.ORCHESTRATOR_WORKSPACE,taskId:(await listWorkers(process.env.ORCHESTRATOR_WORKSPACE)).find(w=>w.sessionId===options.sessionId)?.taskId,sessionId:options.sessionId});
        const result=await tool.handler(args,{sessionId:options.sessionId,toolCallId});emit('tool.execution_complete',{toolCallId,success:true,result});return result;}
      catch(error){emit('tool.execution_complete',{toolCallId,success:false,error:{code:'failure',message:'Tool execution failed'}});throw error;}
    };
    session.sendAndWait=async({prompt})=>{
      credits+=1e9;
      if(options.availableTools.includes('utility_exec')) {
        assert.ok(!options.availableTools.some(t=>/git|source_edit|repo_read/.test(t)));
        await use('utility_read',{path:'input.txt'});
        if(prompt.includes('ZIP_FIXTURE')) {
          const result=await use('utility_exec',{script:"import io,zipfile,base64; z=io.BytesIO()\nwith zipfile.ZipFile(z,'w') as archive: archive.writestr('input.txt','hello\\n')\nprint(base64.b64encode(z.getvalue()).decode(),end='')"});
          assert.equal(result.exitCode,0,result.stderr);
          await use('utility_write',{path:'archives/result.zip',content:result.stdout,encoding:'base64'});
          const published=await use('utility_read',{path:'archives/result.zip',encoding:'base64'});assert.equal(published.content,result.stdout);
          return {data:{content:'ZIP published and reread without changing binary bytes.'}};
        }
        const executed=await use('utility_exec',{script:"from pathlib import Path; print(Path('input.txt').read_text().upper(),end='')",timeoutMs:15000});
        assert.equal(executed.exitCode,0,executed.stderr);
        await use('utility_write',{path:'upper/result.txt',operation:'create',content:executed.stdout});
        return {data:{content:'Utility executed and output published.'}};
      }
      if(prompt.includes('NESTED_READONLY_FIXTURE')) {
        assert.ok(!options.availableTools.includes('source_edit'));
        assert.equal((await options.hooks.onPreToolUse({toolName:'bash',toolArgs:{command:'touch x'}})).permissionDecision,'deny');
        const read=await use('repo_read',{operation:'read',path:'service/file.txt',maxLines:30});assert.ok(read.evidenceArtifactId);
        const picture=await use('repo_read',{operation:'image',path:'service/reference.png'});assert.ok(picture.evidenceArtifactId);assert.equal(picture.binaryResultsForLlm[0].mimeType,'image/png');assert.deepEqual(JSON.parse(picture.textResultForLlm).imageDimensions,{width:1,height:1});
        return {data:{content:'EVIDENCE_PACK\nNested source inspected.\nCLAIMS_JSON: '+JSON.stringify([{statement:'Nested file inspected',confidence:'OBSERVED',evidence:[read.evidenceArtifactId]}])+'\nSCOUT_OPEN_DECISIONS_JSON: {"decisions":[],"externalEvidence":[]}\nROUTING_DECISION: stop'}};
      }
      if(prompt.includes('HANDOFF_FIXTURE'))return {data:{content:'Ejecuta esto en tu terminal y dime listo'}};
      if(prompt.includes('COMPACT PLANNING PACKET')) {
        const packet=JSON.parse(prompt.split('COMPACT PLANNING PACKET\n')[1].split('\n\nREAD-ONLY SUPPORT ROOTS')[0]);
        assert.ok(packet.budget.reserve>=2);
        credits=packet.budget.discoveryCeiling*1e9;
        assert.equal((await options.hooks.onPreToolUse({toolName:'repo_read'})).permissionDecision,'deny');
        return {data:{content:'PLANNER_FALLBACK_JSON: {"kind":"PLANNER_FALLBACK","known":[],"missing":["localized dependency"],"recommendedNextAction":"inspect exact dependency"}'}};
      }
      if(prompt.includes('CLAIM_FORMAT_REPAIR_ONLY')){
        assert.equal((await options.hooks.onPreToolUse({toolName:'repo_read',toolArgs:{operation:'read',path:'.env.example'}})).permissionDecision,'deny');
        assert.equal((await options.tools.find(t=>t.name==='repo_read').handler({operation:'read',path:'.env.example'},{})).errorClass,'POLICY_DENIAL');
        const claims=JSON.parse(prompt.split('ORIGINAL_CLAIMS\n')[1]);
        return {data:{content:'CLAIMS_JSON: '+JSON.stringify(claims.map((c,i)=>({...c,id:c.id??'C'+i,alternatives:c.alternatives??[]})))}};
      }
      if(prompt.includes('V602_SCOUT_CLAIMS')){
        await use('repo_read',{operation:'list',path:'.',maxLines:30});
        await use('repo_read',{operation:'list',path:'tests',maxLines:30}).catch(()=>{});
        await use('repo_read',{operation:'status',path:null,maxLines:30}).catch(()=>{});
        const read=await use('repo_read',{operation:'read',path:options.workingDirectory+'/.env.example',maxLines:30});
        const claims=[{statement:'Inspected repository configuration',confidence:'OBSERVED',evidence:[read.evidenceArtifactId]}];
        return {data:{content:'EVIDENCE_PACK\nRepository configuration inspected.\nCLAIMS_JSON: '+JSON.stringify(claims)+'\nSCOUT_OPEN_DECISIONS_JSON: {"decisions":[],"externalEvidence":[]}\nROUTING_DECISION: stop'}};
      }
      if(prompt.includes('INFRA_FIXTURE')) {
        for(let i=0;i<3;i++)await use('repo_read',{operation:'read',path:'INFRA_FIXTURE_EMFILE',maxLines:30}).catch(()=>{});
        return {data:{content:'Failed reads preserved.'}};
      }
      if(prompt.includes('V6_CLAIM_WITHOUT_EVIDENCE'))return {data:{content:'Tests passed.'}};
      if(prompt.includes('V601_POLICY_FIXTURE')) {
        const capsule=JSON.parse(prompt.split('CURRENT DURABLE TASK\n')[1].split('\n')[0]);
        const {artifactId,taskId,requirementVersion,...pack}=capsule.debugPack;assert.equal(pack.reproduction.status,'blocked');
        const read=await use('repo_read',{operation:'read',path:'debug-value.js',maxLines:30});assert.ok(read.evidenceArtifactId);
        assert.equal((await use('source_edit',{path:'debug-value.js',content:'module.exports = 0;',expectedHash:read.sha256})).publication,'atomic');
        const history=await use('git_inspect',{operation:'log',maxLines:20});
        await use('debug_record',{...pack,phase:'HYPOTHESIS',observations:[{artifactId:read.evidenceArtifactId,boundary:'config'}],recentChangesChecked:true,recentChangesEvidenceId:history.artifactId,hypotheses:[{id:'static-h1',statement:'export disagrees with assertion',status:'active',evidence:[read.evidenceArtifactId],boundedTest:'static inspection of export/assertion only; execution prohibited'}]});
        await use('source_edit',{path:'debug-value.js',content:'module.exports = 1;',expectedHash:read.sha256});
        return {data:{content:'Bug fixed: static-only, unverified; user policy prohibits runtime verification.'}};
      }
      if(prompt.includes('V6_DEBUG_FIXTURE')) {
        const capsule=JSON.parse(prompt.split('CURRENT DURABLE TASK\n')[1].split('\n')[0]);
        const {artifactId,taskId,requirementVersion,...pack}=capsule.debugPack;assert.equal(pack.phase,'OBSERVE');
        const read=await use('repo_read',{operation:'read',path:'debug-value.js',maxLines:30});
        assert.equal((await use('source_edit',{path:'debug-value.js',content:'module.exports = 0;',expectedHash:read.sha256})).publication,'atomic');
        const failure=await use('worker_exec',{program:'npm',args:['run','test:debug'],cwd:'.',timeoutMs:30000});assert.notEqual(failure.exitCode,0);assert.ok(failure.evidenceArtifactId);
        const history=await use('git_inspect',{operation:'log',maxLines:20});
        await use('debug_record',{...pack,phase:'HYPOTHESIS',observations:[{artifactId:failure.evidenceArtifactId,boundary:'failure'}],reproduction:{status:'reproduced',commandOrSteps:['npm','run','test:debug'],evidence:[failure.evidenceArtifactId]},recentChangesChecked:true,recentChangesEvidenceId:history.artifactId,componentBoundariesChecked:['export to assertion'],hypotheses:[{id:'h1',statement:'export differs from assertion',status:'active',evidence:[failure.evidenceArtifactId],boundedTest:'npm run test:debug'}]});
        if(prompt.includes('V6_THREE_FIXES')) {
          for(const value of [2,3,4]){const current=await use('repo_read',{operation:'read',path:'debug-value.js',maxLines:30});await use('source_edit',{path:'debug-value.js',content:'module.exports = '+value+';',expectedHash:current.sha256});const result=await use('worker_exec',{program:'npm',args:['run','test:debug'],cwd:'.',timeoutMs:30000});assert.notEqual(result.exitCode,0);}
          const current=await use('repo_read',{operation:'read',path:'debug-value.js',maxLines:30});assert.equal((await use('source_edit',{path:'debug-value.js',content:'module.exports = 1;',expectedHash:current.sha256})).publication,'atomic');
          return {data:{content:'Three failed fixes forced architecture review before a fourth edit.'}};
        }
        await use('source_edit',{path:'debug-value.js',content:'module.exports = 1;',expectedHash:read.sha256});
        const passed=await use('worker_exec',{program:'npm',args:['run','test:debug'],cwd:'.',timeoutMs:30000});assert.equal(passed.exitCode,0,passed.stderr);
        return {data:{content:'Tests passed. Bug fixed.'}};
      }
      if(prompt.includes('V61_VALIDATE')&&options.availableTools.includes('validator_exec')){
        const result=await use('validator_exec',{program:'bash',args:['-c','test "$(cat shadow-source.txt)" = changed; mkdir -p scratch; printf generated > scratch/log'],timeoutMs:30000});assert.equal(result.exitCode,0,result.stderr);
        return {data:{content:'FINAL_COVERAGE_JSON: '+JSON.stringify({requirementVersion:1,criteria:[{index:1,status:'pass',evidence:result.evidenceArtifactId}]})+'\nVALIDATION_DECISION: stop'}};
      }
      if(prompt.includes('V61_IMPLEMENT')){
        const result=await use('worker_exec',{program:'bash',args:['-c','printf changed > shadow-source.txt'],timeoutMs:30000});assert.equal(result.exitCode,0,result.stderr);
        return {data:{content:'Implementation is staged in the shadow; publication pending.'}};
      }
      if(options.availableTools.includes('validator_exec'))return {data:{content:'VALIDATION_DECISION: stop'}};
      if(options.availableTools.includes('source_edit')) {
        const env=await use('repo_read',{operation:'read',path:'.env.example',maxLines:30});assert.match(env.output,/DB_HOST=fixture/);
        if(prompt.includes('BLOCKER_FIXTURE')) {
          const result=await use('worker_exec',{program:'npm',args:['run','test:blocker'],cwd:'.',timeoutMs:30000});assert.equal(result.exitCode,2);assert.match(result.stdout,/EADDRINUSE/);
          return {data:{content:'BLOCKER_PACK_JSON: '+JSON.stringify({kind:'BLOCKER_PACK',claim:'port occupied',checks:[{id:'env',status:'observed',evidence:env.output},{id:'startup',status:'observed',evidence:result.stdout}],attemptedExecution:true,observedFailure:'EADDRINUSE',confidence:'confirmed',remainingChecks:[]})}};
        }
        const run=await use('worker_exec',{program:'npm',args:['run','test:e2e'],cwd:'.',timeoutMs:30000});assert.equal(run.exitCode,0,run.stderr);assert.match(run.stdout,/backend started; three scenarios passed/);
        return {data:{content:'Backend started and E2E executed by worker, exit code 0. CLAIMS_JSON: []'}};
      }
      throw new Error('Unexpected fixture lane');
    };
    return session;
  }};
  serveStdio(()=>buildServer({getClient:async()=>copilot}));
} else {
const tmp=await fs.mkdtemp('/tmp/orch-v502-'),data=path.join(tmp,'data'),repo=path.join(tmp,'repo');
let workspace=path.join(tmp,'state');
process.env.ORCHESTRATOR_DIAGNOSTICS_DIR=path.join(tmp,'diagnostics');
await fs.mkdir(data);await fs.mkdir(repo);
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
git('init','-q');workspace=path.join(tmp,'sprints',`repo-${git('branch','--show-current')}-${createHash('sha256').update(repo).digest('hex').slice(0,8)}`);git('config','user.name','Fixture');git('config','user.email','fixture@example.test');
await fs.writeFile(path.join(repo,'.env.example'),'DB_HOST=fixture\n');
await fs.writeFile(path.join(repo,'package.json'),JSON.stringify({scripts:{'test:e2e':'node e2e.cjs','test:blocker':'node blocker.cjs'}}));
await fs.writeFile(path.join(repo,'blocker.cjs'),"const http=require('http');const occupied=http.createServer();occupied.listen(0,'127.0.0.1',()=>{const candidate=http.createServer();candidate.on('error',error=>{console.log(error.code);occupied.close(()=>{process.exitCode=error.code==='EADDRINUSE'?2:1;});});candidate.listen(occupied.address().port,'127.0.0.1');});");
await fs.writeFile(path.join(repo,'e2e.cjs'),`const http=require('http');(async()=>{const server=http.createServer((req,res)=>res.end('ok'));await new Promise(r=>server.listen(0,'127.0.0.1',r));try{for(let i=0;i<3;i++){const r=await fetch('http://127.0.0.1:'+server.address().port);if(await r.text()!=='ok')throw Error('scenario failed');}console.log('backend started; three scenarios passed');}finally{await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1});`);
git('add','.');git('commit','-qm','fixture');
await fs.writeFile(path.join(data,'orders.csv'),'OC,name\nA,"one,two"\nB,three\nA,"four\nfive"\n');
await fs.writeFile(path.join(data,'input.txt'),'hello\n');
const config=path.join(tmp,'models.json');await fs.writeFile(config,JSON.stringify({profiles:{cheap:{model:'fixture',maxAiCredits:30,targetAiCredits:12},writer:{model:'fixture',maxAiCredits:30,targetAiCredits:6},validator:{model:'fixture',maxAiCredits:30},scout:{model:'fixture',maxAiCredits:30},premium_probe:{model:'fixture',maxAiCredits:30,targetAiCredits:6}}}));
await ensureSprint({workspace,title:'V502',projectKey:'V502'});
let child,id=0,buffer='',stderr='',authority={};const pending=new Map();
async function launch(cwd,repoEnv=''){
  child=spawn(process.execPath,[fileURLToPath(import.meta.url),'--serve'],{cwd,env:{...process.env,ORCHESTRATOR_REPO:repoEnv,ORCHESTRATOR_SPRINTS_ROOT:path.join(tmp,"sprints"),ORCHESTRATOR_CONTEXT_ROOT:cwd,ORCHESTRATOR_LAUNCH_CWD:cwd,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_MODELS_CONFIG:config},stdio:['pipe','pipe','pipe']});
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stderr.on('data',d=>stderr+=d);
  child.stdout.on('data',d=>{buffer+=d;while(buffer.includes('\n')){const at=buffer.indexOf('\n'),line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{const r=JSON.parse(line);if(pending.has(r.id)){pending.get(r.id)(r);pending.delete(r.id);}}catch{}}});
  await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'v502-fixture',version:'1'}});
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
}
async function stop(){if(child){const c=child;const done=new Promise(r=>c.once('exit',r));c.kill();await done;child=null;}}
async function rpc(method,params){const n=++id,p=new Promise(resolve=>pending.set(n,resolve));child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');let timer;try{return await Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error('MCP timeout '+method+': '+stderr)),45000))]);}finally{clearTimeout(timer);}}
async function call(name,args={},fail=false){const r=await rpc('tools/call',{name,arguments:{...authority,...args}});const v=r.result;const text=v?.content?.[0]?.text??JSON.stringify(r.error);if(fail){assert.ok(v?.isError||r.error,text);return text;}assert.ok(!v?.isError&&!r.error,JSON.stringify(r));return JSON.parse(text);}
async function turn(root,mode){const t=await call('begin_supervisor_turn',{client:'fixture',requestId:'turn-'+id,executionMode:mode,workspaceRoot:root,repoHint:mode?undefined:root});authority={client:'fixture',turnToken:t.turnToken};return t;}
try {
  assert.equal(classifyExecution('Separa orders.csv en un txt por OC. Hazlo tú por mí. No necesito repo ni proyecto.').executionMode,'ADHOC_UTILITY');
  assert.equal(classifyExecution('Implementa el backend').executionMode,'REPO_ENGINEERING');
  assert.equal(requiresUserDecision({category:'workflow',impact:'routing_mechanic'}),false);
  assert.equal(requiresUserDecision({impact:'security'}),true);
  const action={kind:'USER_ACTION_REQUIRED',reason:'UNAVAILABLE_CAPABILITY',action:'run npm test',whySystemCannotPerform:'assumption',resumeCondition:'done'};
  assert.throws(()=>assertOwnership(true,action),/OWNERSHIP/);
  assert.throws(()=>assertBlocker({kind:'BLOCKER_PACK',claim:'DB missing',checks:[],attemptedExecution:false,observedFailure:'',confidence:'confirmed',remainingChecks:[]}),/BLOCKER/);
  const blocker={kind:'BLOCKER_PACK',claim:'port occupied',checks:[{id:'env',status:'observed',evidence:'.env exists'},{id:'startup',status:'observed',evidence:'EADDRINUSE at bounded startup'}],attemptedExecution:true,observedFailure:'EADDRINUSE',confidence:'confirmed',remainingChecks:[]};assertBlocker(blocker);
  assert.throws(()=>assertBlocker({...blocker,remainingChecks:['listen inspection']}),/BLOCKER/);
  const claim={id:'C1',statement:'Two explanations fit',confidence:'HYPOTHESIS',evidence:['ART-one'],alternatives:['cause A','cause B']};assertClaims([claim]);
  assert.throws(()=>assertClaims([{...claim,confidence:'CONFIRMED_ROOT_CAUSE'}]),/reproduction/);
  assertClaims([{...claim,confidence:'CONFIRMED_ROOT_CAUSE',reproduction:{before:'fails',change:'bounded change',after:'passes',controlledAlternatives:['cause B controlled']}}]);
  for(const result of [{exitCode:1,timedOut:true},{structuredContent:{exitCode:1,timedOut:true}},{content:[{type:'text',text:JSON.stringify({exitCode:1,timedOut:true})}]}])assert.equal(classifyToolFailure('validator_exec',{result}).classification,'infrastructure');
  assert.equal(classifyToolFailure('validator_exec',{result:{exitCode:2}}).classification,'validation');
  assert.equal(classifyToolFailure('validator_exec',{result:{exitCode:2,timedOut:false}}).classification,'validation');
  assert.equal(classifyToolFailure('validator_exec',{result:{content:[{type:'text',text:JSON.stringify({exitCode:2,timedOut:false})}]}}).classification,'validation');
  assert.equal(classifyToolFailure('validator_exec',{result:{}}).classification,'infrastructure');
  assert.equal(failureCircuit(['a','b','c'].map(fingerprint=>({infrastructure:true,fingerprint}))).open,false);
  assert.equal(failureCircuit(['a','b','a','a'].map(fingerprint=>({infrastructure:true,fingerprint}))).reason,'same_fingerprint');
  assert.equal(failureCircuit(Array.from({length:10},(_,i)=>({infrastructure:i%2===0,fingerprint:String(i)}))).reason,'five_of_last_ten');
  const secretError={message:'request SUPERSECRET failed with PASSWORD',context:{apiKey:'SUPERSECRET',password:'PASSWORD'}};const sanitized=JSON.stringify(redact(secretError));assert.ok(!sanitized.includes('SUPERSECRET')&&!sanitized.includes('PASSWORD'));
  const captured=captureToolExceptions({name:'repo_read',handler:async()=>{throw Object.assign(new Error('missing file PASSWORD'),{context:{password:'PASSWORD'}});}},{workspace,taskId:'test',sessionId:'test'});
  await assert.rejects(captured.handler({path:'missing'},{}),/missing file.*ART-/);
  const capturedArtifacts=await listArtifacts(workspace,'TOOL_FAILURE_ARTIFACT','test');assert.equal(capturedArtifacts.length,1);assert.ok(!JSON.stringify(capturedArtifacts).includes('PASSWORD'));
  const reserve=plannerEnvelope({target:6,ceiling:6,externalEvidenceCount:0,openDecisionsKnown:true,deltaScopeSmall:true,compact:true});assert.equal(reserve.discoveryCeiling,4);assert.equal(reserve.plannerAbortWatchCredits,6);
  await launch(data);
  const project=await call('project_context');assert.equal(project.mode,'non_repo');assert.equal(project.requiresRepoSelection,false);assert.equal(project.orchestrationEligible,false);
  await turn(data,'ADHOC_UTILITY');
  const scope={workspaceRoot:data,inputPaths:['orders.csv'],outputDirectories:['ocs'],allowCreate:true,allowDelete:false,networkPolicy:'none'};
  const split=await call('utility_run',{workspace:data,scope,csvSplit:{input:'orders.csv',outputDirectory:'ocs',groupColumn:'OC'}});assert.equal(split.rowsPreserved,true);assert.equal(split.validation.fileCount,2);assert.equal(split.validation.records,3);
  assert.equal((await fs.readFile(path.join(data,'ocs/A.txt'),'utf8')),'OC,name\nA,"one,two"\nA,"four\nfive"\n');
  for(const forbidden of ['.git','.orchestrator/sprint.json','.orchestrator/tasks.jsonl'])await assert.rejects(fs.stat(path.join(data,forbidden)),/ENOENT/);
  const utilityRuns=await listRuns(data);assert.ok(!utilityRuns.some(r=>r.kind.startsWith('worker.')||r.kind==='planner.fallback'));
  const genericScope={...scope,inputPaths:['input.txt'],outputDirectories:['upper']};
  const generic=await call('utility_run',{workspace:data,scope:genericScope,instruction:'Uppercase input.txt and write upper/result.txt',check:{directory:'upper',expectedFileCount:1,expectedRecords:1}});assert.equal(generic.validation.ok,true);assert.equal(await fs.readFile(path.join(data,'upper/result.txt'),'utf8'),'HELLO\n');
  assert.equal(await fs.readFile(path.join(data,'input.txt'),'utf8'),'hello\n');
  const zipped=await call('utility_run',{workspace:data,scope:{...genericScope,outputDirectories:['archives']},instruction:'ZIP_FIXTURE',check:{directory:'archives',format:'zip',expectedFileCount:1,expectedRecords:1}});assert.equal(zipped.validation.ok,true);
  await fs.mkdir(path.join(data,'semicolon'));await fs.writeFile(path.join(data,'semicolon/result.csv'),'OC;name\nA;"one;two"\n');
  const semicolon=await call('utility_validate',{scope:{...scope,outputDirectories:['semicolon']},check:{directory:'semicolon',format:'csv',delimiter:';',expectedRecords:1}});assert.equal(semicolon.records,1);
  await fs.symlink(tmp,path.join(data,'alias'));await call('utility_run',{workspace:data,scope:{...scope,outputDirectories:['alias/output']},csvSplit:{input:'orders.csv',outputDirectory:'alias/output',groupColumn:'OC'}},true);
  const external=path.join(tmp,'external');await fs.mkdir(external);await fs.copyFile(path.join(data,'orders.csv'),path.join(external,'orders.csv'));
  await turn(external,'ADHOC_UTILITY');
  const externalSplit=await call('utility_run',{workspace:external,scope:{...scope,workspaceRoot:external},csvSplit:{input:'orders.csv',outputDirectory:'ocs',groupColumn:'OC'}});assert.equal(externalSplit.validation.records,3);
  await call('begin_supervisor_turn',{client:'fixture',requestId:'deny-home',executionMode:'ADHOC_UTILITY',workspaceRoot:process.env.HOME},true);
  await call('utility_run',{workspace:external,scope:{...scope,workspaceRoot:external},csvSplit:{input:'orders.csv',outputDirectory:'ocs',groupColumn:'OC'}},true);
  assert.equal((await listRuns(external)).filter(r=>r.kind==='utility.run' && r.error).length,1);
  await stop();
  const multi=path.join(tmp,'multi');await fs.mkdir(multi);for(const name of ['a','b']){await fs.mkdir(path.join(multi,name));execFileSync('git',['init','-q',path.join(multi,name)]);}
  await launch(multi);const multiple=await call('project_context');assert.equal(multiple.mode,'multi_repo');assert.equal(multiple.requiresRepoSelection,true);assert.equal(multiple.repoCandidates.length,2);await stop();
  await launch(repo,repo);await turn(repo);
  const task=await createTask({workspace,repo,title:'worker E2E',objectiveKey:'worker-e2e',goal:'Start backend and run E2E',status:'active',acceptanceCriteria:['three scenarios']});
  await saveEvidencePack(workspace,{taskId:task.id,sessionId:'scout',model:'fixture',profile:'scout',content:'localized',recommendedAction:'default'});
  const started=await call('spawn_worker',{workspace,taskId:task.id,task:'Start backend and run E2E',profile:'cheap'});assert.match(started.result,/E2E executed by worker/);
  const executedMetrics=await call('orchestration_metrics',{workspace});assert.equal(executedMetrics.executionMetrics.avoidableUserActionCount,0);assert.notEqual(executedMetrics.tasks.find(t=>t.taskId===task.id).orchestrationTax,null);
  const ownership=await call('record_user_action_required',{workspace,taskId:task.id,capabilityAvailable:true,action},true);assert.match(ownership,/OWNERSHIP/);
  const suppressed=await call('request_decision',{workspace,taskId:task.id,category:'workflow',impact:'routing_mechanic',question:'cheap rollover?'});assert.equal(suppressed.suppressed,true);
  const rollover=await call('rollover_worker',{workspace,taskId:task.id,sourceSessionId:started.sessionId,message:'same bounded execution',profile:'cheap'});assert.equal(rollover.automaticRollover,true);
  await call('rollover_worker',{workspace,taskId:task.id,sourceSessionId:rollover.sessionId,message:'same bounded execution',profile:'cheap'},true);
  const savedTask=await loadTask(workspace,task.id),prior=(await listWorkers(workspace)).find(w=>w.sessionId===started.sessionId);assert.equal(automaticCheapRollover({...savedTask,writeScope:{exactPaths:['new'],allowedDirectories:[]}},prior,[],rolloverAuthority({...savedTask,writeScope:{exactPaths:['new'],allowedDirectories:[]}},prior,null)),false);
  await call('spawn_validator',{workspace,taskId:task.id,objectiveKey:'worker-e2e',instruction:'final obligation',finalValidation:true,capabilities:['readonly']});
  await call('update_task',{workspace,id:task.id,status:'blocked',blockedReason:'DB assumed missing'},true);
  const artifact=await call('record_blocker',{workspace,taskId:task.id,pack:blocker});assert.ok(artifact.artifactId);
  const occupied=await createTask({workspace,repo,title:'inspect actual occupied port',objectiveKey:'occupied-port',goal:'inspect backend before claiming blocker',status:'active'});await saveEvidencePack(workspace,{taskId:occupied.id,sessionId:'scout',model:'fixture',profile:'scout',content:'localized backend',recommendedAction:'default'});
  const observed=await call('spawn_worker',{workspace,taskId:occupied.id,task:'BLOCKER_FIXTURE',profile:'cheap'});assert.match(observed.result,/EADDRINUSE/);const observedPacks=await listArtifacts(workspace,'BLOCKER_PACK',occupied.id);assert.equal(observedPacks.length,1);assert.match(observedPacks[0].payload.checks[0].evidence,/DB_HOST=fixture/);
  if(process.argv.includes('--v6')) {
    const pkg=JSON.parse(await fs.readFile(path.join(repo,'package.json'),'utf8'));pkg.scripts['test:debug']='node debug-check.js';await fs.writeFile(path.join(repo,'package.json'),JSON.stringify(pkg));await fs.writeFile(path.join(repo,'debug-value.js'),'module.exports = 0;');await fs.writeFile(path.join(repo,'debug-check.js'),"require('node:assert/strict').equal(require('./debug-value.js'),1);");
    for(const three of [false,true]) {
      await fs.writeFile(path.join(repo,'debug-value.js'),'module.exports = 0;');const debug=await createTask({workspace,repo,title:'debug',goal:'fix failing test regression',objectiveKey:'v6-debug-'+three,status:'active'});await saveEvidencePack(workspace,{taskId:debug.id,sessionId:'scout',model:'fixture',profile:'scout',content:'localized assertion',recommendedAction:'default'});
      const result=await call('spawn_worker',{workspace,taskId:debug.id,task:'V6_DEBUG_FIXTURE '+(three?'V6_THREE_FIXES':''),profile:'cheap'});assert.match(result.result,three?/architecture review/:/Tests passed/);
      const packs=await listArtifacts(workspace,'DEBUG_PACK',debug.id);assert.ok(packs.some(p=>p.payload.reproduction.status==='reproduced'));if(three)assert.ok(packs.some(p=>p.payload.fixAttempts===3&&p.payload.phase==='ARCHITECTURE_REVIEW'));
      const run=(await listRuns(workspace)).find(r=>r.runId===result.runId);assert.ok(run.telemetry.context.promptFrame.stablePrefixHash);assert.ok(run.telemetry.context.categories.retrievalTokens>0);
    }
    const limited=await createTask({workspace,repo,title:'policy-limited debug',goal:'debug regression with static-only policy',objectiveKey:'v601-policy',status:'active',executionPolicy:{runTests:false,runBuild:false,editProduction:true,editTests:false,commit:false,updatedAt:new Date().toISOString()}});
    await saveEvidencePack(workspace,{taskId:limited.id,sessionId:'scout',model:'fixture',profile:'scout',content:'bounded static export/assertion',recommendedAction:'default'});
    const staticFix=await call('spawn_worker',{workspace,taskId:limited.id,task:'V601_POLICY_FIXTURE',profile:'cheap'});assert.match(staticFix.result,/static-only, unverified/);
    assert.equal((await listArtifacts(workspace,'BLOCKER_PACK',limited.id)).length,0);assert.equal((await listArtifacts(workspace,'PROCESS_RESULT',limited.id)).length,0);assert.ok((await listArtifacts(workspace,'SOURCE_INSPECTION',limited.id)).length>0);
    const claim=await createTask({workspace,repo,title:'unverified claim',goal:'add an export',objectiveKey:'v6-claim',status:'active'});await saveEvidencePack(workspace,{taskId:claim.id,sessionId:'scout',model:'fixture',profile:'scout',content:'bounded',recommendedAction:'default'});assert.match(await call('spawn_worker',{workspace,taskId:claim.id,task:'V6_CLAIM_WITHOUT_EVIDENCE',profile:'cheap'},true),/COMPLETION_CLAIM_GUARD/);const rejectedClaims=(await listArtifacts(workspace,'WORKER_OUTPUT_REJECTED',claim.id)).filter(a=>a.payload.reason==='COMPLETION_CLAIM_GUARD');assert.equal(rejectedClaims.length,1);assert.equal(rejectedClaims[0].payload.trusted,false);assert.match(rejectedClaims[0].payload.content,/test/i);
    const routed=await call('capability_route',{intent:'create new landing page',role:'implementation',frameworks:['next']});assert.equal(routed.modelCalls,0);assert.equal(routed.designDriver,'openai-frontend');const search=await call('code_search',{workspace,taskId:claim.id,query:'module.exports'});assert.equal(search.engine,'text');
    console.log('V6 MCP runtime: real failed reproduction -> hypothesis -> source CAS -> successful verification; three failed fix cycles require architecture review at publication; missing evidence claim rejected; native context telemetry recorded.');
  }
  // V6.0.2: real MCP/worker handler path with one bounded, zero-tool format correction.
  if(process.argv.includes('--v61')){
    await fs.writeFile(path.join(repo,'shadow-source.txt'),'baseline');
    const shadowTask=await createTask({workspace,repo,title:'V61 end-to-end publication',goal:'Implement one isolated source change',objectiveKey:'v61-publication',status:'active',acceptanceCriteria:['source has changed'],writeScope:{exactPaths:['shadow-source.txt'],allowedDirectories:[],allowCreate:false,allowDelete:false}});
    await saveEvidencePack(workspace,{taskId:shadowTask.id,sessionId:'scout',model:'fixture',profile:'scout',content:'one precise source change',recommendedAction:'default'});
    await call('spawn_worker',{workspace,taskId:shadowTask.id,task:'V61_IMPLEMENT',profile:'cheap'});
    assert.equal(await fs.readFile(path.join(repo,'shadow-source.txt'),'utf8'),'baseline');
    assert.match(await call('finalize_task',{workspace,taskId:shadowTask.id},true),/SHADOW_PUBLICATION_REQUIRED/);
    await call('spawn_validator',{workspace,taskId:shadowTask.id,objectiveKey:'v61-publication',instruction:'V61_VALIDATE',finalValidation:true,capabilities:['focused_tests'],allowWithoutEvidenceReason:'exact staged candidate'});
    const state=await call('shadow_status',{workspace,taskId:shadowTask.id});
    const candidate=state.artifacts.filter(a=>a.kind==='SHADOW_PATCH').at(-1),graph=state.artifacts.find(a=>a.kind==='PATCH_GRAPH'&&a.shadowPatchId===candidate.artifactId),proof=state.artifacts.find(a=>a.kind==='SHADOW_VALIDATION'&&a.shadowPatchId===candidate.artifactId);
    assert.ok(proof,JSON.stringify(state));assert.ok(graph);
    const loadedCandidate=await loadArtifact(workspace,candidate.artifactId);
    await passAuditGate({workspace,taskId:shadowTask.id,candidate:loadedCandidate,shadow:await loadShadow(workspace,loadedCandidate.payload.sessionId)});
    await call('shadow_publish',{workspace,taskId:shadowTask.id,candidateId:candidate.artifactId,validationId:proof.artifactId,patchGraphId:graph.artifactId});
    assert.equal(await fs.readFile(path.join(repo,'shadow-source.txt'),'utf8'),'changed');
    console.log('V6.1 real stdio MCP: shell edits remain shadow-local, finalize rejects pending publication, Validator binds exact candidate, and authorized CAS publication changes the real repo');
  }
  const scoutTask=await createTask({workspace,repo,title:'Scout format recovery',goal:'inspect existing configuration',objectiveKey:'v602-scout',status:'active'});
  const recovered=await call('spawn_scout',{workspace,taskId:scoutTask.id,objectiveKey:'v602-scout',question:'V602_SCOUT_CLAIMS',acceptanceCriteria:['report configuration']});
  const scoutPack=(await listArtifacts(workspace,'WORKER_RESULT_PACK',scoutTask.id)).at(-1);
  assert.match(scoutPack.payload.content,/EVIDENCE_PACK/);assert.match(scoutPack.payload.content,/ROUTING_DECISION: stop/);
  assert.equal((await listArtifacts(workspace,'CLAIM_FORMAT_REPAIR',scoutTask.id)).length,1);assert.equal((await listArtifacts(workspace,'WORKER_OUTPUT_REJECTED',scoutTask.id)).length,1);
  const scoutRun=(await listRuns(workspace)).find(r=>r.taskId===scoutTask.id&&r.kind==='worker.scout');assert.equal(scoutRun.telemetry.tools.infrastructureFailures,0);assert.equal(scoutRun.telemetry.tools.failures,2);
  assert.equal((await listWorkers(workspace)).find(w=>w.taskId===scoutTask.id).status,'completed');
  const infra=await createTask({workspace,repo,title:'infra failures',goal:'recover reads',objectiveKey:'infra',status:'active'});await saveEvidencePack(workspace,{taskId:infra.id,sessionId:'scout',model:'fixture',profile:'scout',content:'localized',recommendedAction:'default'});
  const aborted=await call('spawn_worker',{workspace,taskId:infra.id,task:'INFRA_FIXTURE',profile:'cheap'},true);assert.match(aborted,/TOOL_HEALTH_CIRCUIT_BREAKER/);assert.match(aborted,/ART-/);
  const failures=await call('tool_failure_artifacts',{workspace,taskId:infra.id});assert.equal(failures.artifacts.length,3);assert.ok(failures.artifacts.every(a=>JSON.stringify(a.payload.message).includes('EMFILE')));
  const requirements=Array.from({length:5},(_,i)=>({id:'R'+(i+1),text:'requirement '+(i+1),authority:'USER_PROVIDED_SPEC',sourceLocation:'ref/spec.md:R'+(i+1),status:'active'}));
  const plannerTask=await createTask({workspace,repo,title:'planner fallback',goal:'localized integration',objectiveKey:'planner-fallback',status:'active'});await updateTask({workspace,id:plannerTask.id,planningRequired:true});await saveEvidencePack(workspace,{taskId:plannerTask.id,sessionId:'scout',model:'fixture',profile:'scout',content:'exact dependency missing',recommendedAction:'decompose'});
  const planned=await call('spawn_premium_probe',{workspace,taskId:plannerTask.id,objectiveKey:'planner-fallback',instruction:'Emit bounded fallback instead of more reads',mode:'preimplementation'});assert.ok(planned.artifactId);const fallback=await loadArtifact(workspace,planned.artifactId);assert.equal(fallback.kind,'PLANNER_FALLBACK');assert.deepEqual(fallback.payload.missing,['localized dependency']);assert.equal(fallback.payload.recommendedNextAction,'inspect exact dependency');
  const plan={slices:[{key:'slice'}],openDecisions:[],externalEvidence:[],requirementCoverage:[{criterionIndex:1,disposition:'planned',target:'slice'},...requirements.slice(0,4).map(r=>({requirementId:r.id,disposition:'planned',target:'slice'}))]};assert.match(validatePlanRequirementCoverage(plan,['AC1'],requirements).join(' '),/R5/);
  assert.match(validatePlanRequirementCoverage({...plan,requirementCoverage:[...plan.requirementCoverage,{requirementId:'R5',disposition:'deferred',reason:'out of scope'}]},['AC1'],requirements).join(' '),/UNAUTHORIZED_DEFERRAL/);
  const finalTask=await createTask({workspace,repo,title:'final contract',goal:'implementation',objectiveKey:'final',acceptanceCriteria:['AC1','AC2'],requirementItems:requirements,status:'active'});
  await assert.rejects(assertCoverageDeferrals(workspace,finalTask,[{status:'deferred',deferralAuthority:{type:'USER_DECISION',decisionId:'missing'}}]),/UNAUTHORIZED_DEFERRAL/);
  const decision=await requestDecision({workspace,taskId:finalTask.id,category:'scope',question:'Defer AC2 explicitly',requiresFreshUserReply:true});await resolveDecision({workspace,decisionId:decision.id,answer:'yes',resolutionCode:'authorize_deferral',freshUserReply:true});
  const finalCoverage={requirementVersion:1,criteria:[{index:1,criterion:'AC1',status:'pass',evidence:'test'},{index:2,criterion:'AC2',status:'deferred',evidence:'external check',reason:'authorized',deferralAuthority:{type:'USER_DECISION',decisionId:decision.id}}],requirements:requirements.map(r=>({requirementId:r.id,status:'pass',evidence:'checked'}))};
  const validation=await saveValidationPack(workspace,{taskId:finalTask.id,sessionId:'validator',model:'fixture',profile:'validator',content:'VALIDATION_DECISION: stop',recommendedAction:'stop',finalCoverage});
  const finalized=await call('finalize_task',{workspace,taskId:finalTask.id,validationId:validation.id});assert.equal(finalized.task.status,'completed_with_deferred_validation');
  assert.equal(deterministicRoute({taskStatus:finalized.task.status}).transition,'STOP');
  await assert.rejects(enforceImplementationGovernor(workspace,finalized.task),/completed_with_deferred_validation/);
  const requirementTask=await createTask({workspace,repo,title:'constraints',goal:'honor negation',acceptanceCriteria:['AC1'],workflowConstraints:{testsRequired:false,buildRequired:false,commitRequired:false,networkRequired:false}});await updateTask({workspace,id:requirementTask.id,executionPolicy:{editProduction:true,editTests:true,runTests:true,runBuild:true,commit:true,networkPolicy:'unrestricted',updatedAt:new Date().toISOString(),requirementVersion:1}});const caps=await taskCapabilitySource(workspace,requirementTask.id,'implementation')();assert.equal(caps.executionPolicy.runBuild,false);assert.equal(caps.networkPolicy,'none');
  await assert.rejects(updateTask({workspace,id:requirementTask.id,workflowConstraints:{testsRequired:true}}),/RevisionSummary/);
  const corrected=await updateTask({workspace,id:requirementTask.id,workflowConstraints:{testsRequired:true},requirementRevisionSummary:'User explicitly corrected the testing restriction'});assert.equal(corrected.requirementVersion,2);assert.equal(corrected.workflowConstraints.testsRequired,true);assert.equal(corrected.workflowConstraints.networkRequired,false);
  await assert.rejects(compileAuthorizationBundle(workspace,corrected.id,[{key:'push',kind:'push',bounds:{repo,remote:'origin',branch:'fixture',expectedCommit:git('rev-parse','HEAD')}}],new Date(Date.now()+60000).toISOString()),/network prohibited/);
  const authTask=await createTask({workspace,repo,title:'auth bundle',goal:'commit and push',status:'active'});
  const bounds={repo,expectedHead:git('rev-parse','HEAD'),message:'fixture change',paths:['.env.example'],patches:[]};
  const bundle=await compileAuthorizationBundle(workspace,authTask.id,[{key:'commit',kind:'commit',bounds},{key:'push',kind:'push',bounds:{repo,remote:'origin',branch:'fixture',expectedCommit:'$commit:commit'}}],new Date(Date.now()+60000).toISOString());
  await assert.rejects(confirmAuthorizationBundle(workspace,bundle.bundleId,'Sí, autorizar.',false),/DENIED/);await confirmAuthorizationBundle(workspace,bundle.bundleId,'Sí, autorizar.',true);
  await assert.rejects(consumeBundleOperation(workspace,authTask,bundle.bundleId,'commit','commit',{...bounds,paths:['package.json']}),/exact bounds/);
  await consumeBundleOperation(workspace,authTask,bundle.bundleId,'commit','commit',bounds);await assert.rejects(consumeBundleOperation(workspace,authTask,bundle.bundleId,'commit','commit',bounds),/consumed/);
  await recordBundleReceipt(workspace,bundle.bundleId,'commit',{prepareId:'GITOP-fixture'});await recordGitOperation(workspace,{taskId:authTask.id,repo,kind:'commit',data:{prepareId:'GITOP-fixture',commit:'a'.repeat(40)}});
  await consumeBundleOperation(workspace,authTask,bundle.bundleId,'push','push',{repo,remote:'origin',branch:'fixture',expectedCommit:'a'.repeat(40),tags:[],fetchFirst:true,allowCreateBranch:false});
  const prepare=await recordGitOperation(workspace,{taskId:authTask.id,repo,kind:'prepare_commit',data:{expectedHead:bounds.expectedHead,paths:['.env.example'],stagedPatchSha256:'fixture'}});const read=await call('git_operation_read',{workspace,taskId:authTask.id,operationId:prepare.id});assert.equal(read.kind,'GIT_PREPARE_RECEIPT');assert.equal((await artifactRead(workspace,prepare.id,{taskId:authTask.id})).kind,'GIT_PREPARE_RECEIPT');
  const metrics=await call('orchestration_metrics',{workspace});assert.equal(metrics.tasks.find(t=>t.taskId===task.id).automaticRollovers,1);
  const um=await call('orchestration_metrics',{workspace:data});assert.equal(um.executionMetrics.utilityRuns,4);assert.equal(um.utilities.filter(u=>u.status==='completed').length,3);assert.equal(um.utilities.filter(u=>u.status==='failed').length,1);assert.ok(um.utilities.every(u=>u.avoidableUserActionCount===0));
  // Actual duplicate SDK completion events are counted once; timeout never becomes validation failure.
  const listeners=new Map(),collector=attachTurnTelemetry({sessionId:'dedup',on:(n,cb)=>listeners.set(n,cb),abort:async()=>{}},{workspace,taskId:'test'});listeners.get('tool.execution_start')({data:{toolCallId:'one',toolName:'validator_exec'}});const timed={data:{toolCallId:'one',success:true,result:{exitCode:1,timedOut:true}}};listeners.get('tool.execution_complete')(timed);listeners.get('tool.execution_complete')(timed);assert.equal(collector.liveSnapshot().toolTimeouts,1);assert.equal(collector.liveSnapshot().validationCheckFailures,0);await collector.flushFailures();
  console.log('V5.0.2: repositoryless CSV/worker execution, multi-repo, ownership, evidence/claim guards, automatic rollover, final Validator, requirement/deferral gates, timeouts/redaction, real handler artifacts, exact authorization and deferred finalization passed');
} finally {await stop();await fs.rm(tmp,{recursive:true,force:true});}
}
