import {parseTaggedReport} from '../dist/structured-report.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {loadBalancerConfig} from '../dist/balancer/config.js';
import {initialStore,mutateBalancer,reserveRoute,reserveRollover,releaseRoute,readBalancerStore,explainDecisions} from '../dist/balancer/state.js';
import {route} from '../dist/balancer/route.js';
import {computeGuard,supervisorReserve,productionBurn} from '../dist/balancer/guard.js';
import {observeFailure,classifyFailure} from '../dist/balancer/breakers.js';
import {evaluateCertification} from '../dist/balancer/certify.js';
import {evaluateAudit} from '../dist/audit.js';
import {configureOpenAdapter,normalizeOpenAdapterCatalog,promptOpenAdapterSetup} from './configure-openadapter.mjs';
import {technicalAdvisorAssessment} from '../dist/advisor-v2.js';
import {routedOpenAdapterProvider} from '../dist/balancer/proxy.js';
import {mkdir,writeFile} from 'node:fs/promises';
import {instrumentRoutedSession,providerSessionConfiguration} from '../dist/copilot-runtime.js';
import {runtimeRouteOwner,selectSessionLaunch,refreshCopilotCatalog,catalogAvailability,recordCopilotModelSuccess} from '../dist/balancer/launch.js';
import {launchContext} from '../dist/balancer/launch-context.js';
import {runHealthProbe} from '../dist/balancer/probe.js';
import {execFileSync} from 'node:child_process';
import {ensureSprint,createTask,updateTask,upsertWorker} from '../dist/state.js';
import {ensureShadow,stageShadow,publishShadow,certifyShadow} from '../dist/shadow.js';
import {finalizeTask} from '../dist/task-finalization.js';
import {summarizeBenchmark} from './summarize-balancer-benchmark.mjs';
import {registerReviewTools} from '../dist/review-tools.js';
import {saveArtifact,loadArtifact} from '../dist/artifacts.js';
import {auditCandidate,assertAuditReadiness,auditFingerprint,verifyAuditFinding} from '../dist/audit.js';
// Profiles come from the committed example, never the developer's ~/.config file, so the suite is hermetic.
process.env.ORCHESTRATOR_MODELS_CONFIG=new URL('../config/models.example.json',import.meta.url).pathname;
const temp=await mkdtemp(path.join(os.tmpdir(),'balancer-test-'));
process.env.ORCHESTRATOR_BALANCER_DIR=temp;
const config=await loadBalancerConfig(),now=1800000000000;
const request={taskId:'task',laneId:'lane',role:'cheap',variant:'bounded',riskClass:'low',dataClass:'internal',predictedNextPromptTokens:40000,requires:{tools:true},attempt:1,recoveryCount:0,modelChanges:0,providerChanges:0,purpose:'production',essential:true};
const candidate=(providerId,modelId)=>({providerId,modelId,infrastructure:providerId==='github'?'github':'0G',family:modelId,role:'cheap',variant:'bounded',availability:'available',certification:'FULL',evidenceRefs:['benchmark'],capabilities:{tools:true,vision:false,contextMax:128000},prices:{input:10,output:50,cacheRead:1,cacheWrite:null},functionalRank:0,costPerAcceptance:1,acceptanceP50Ms:1000,...(providerId==='openadapter'?{fallback:{providerId:'github',modelId:'incumbent',level:'FULL'}}:{})});
function state(){const s=initialStore(config).state;s.candidates=[candidate('github','incumbent'),candidate('openadapter','candidate')];return s;}
test('deterministic replay over generated combinations of modes, guard and reservation',()=>{
 for(const mode of ['HYBRID','PRIMARY','FALLBACK'])for(const level of ['NORMAL','CONSERVE','RESTRICT','CRITICAL'])for(const reserve of [true,false])for(const strict of [true,false]){
  const s=state();Object.assign(s,{mode,strict,reserveGoActive:reserve});s.guard.level=level;
  const first=route(request,s,config,now);assert.deepEqual(first,route(request,s,config,now));
  if(first.selected&&strict&&mode!=='HYBRID')assert.equal(first.selected.providerId,mode==='PRIMARY'?'openadapter':'github');
  if(first.selected&&level==='CRITICAL')assert.equal(first.selected.providerId,'openadapter');
 }
});
test('untested, missing capabilities, confidential data and exact lane affinity fail closed',()=>{
 for(const mutate of [c=>c.certification='UNTESTED',c=>c.certification='DEMOTED',c=>c.capabilities.tools=null,c=>c.capabilities.contextMax=null,c=>c.availability='unknown']){
  const s=state();mutate(s.candidates[1]);assert.equal(route(request,s,config,now).selected.providerId,'github');
 }
 const s=state();assert.equal(route({...request,dataClass:'confidential'},s,config,now).selected.providerId,'github');
 s.lanes.lane={active:true,modelId:'candidate',providerId:'openadapter'};assert.equal(route(request,s,config,now).reason,'LANE_ACTIVE');
});
test('premium always Sonnet/Copilot and PRIMARY strict stops',()=>{
 const s=state();for(const c of s.candidates){c.role='advisor';c.variant='default';}s.candidates[0].modelId='claude-sonnet-5.5';
 const r={...request,role:'advisor',variant:'default'};
 assert.equal(route(r,s,config,now).selected.providerId,'github');s.mode='PRIMARY';s.strict=true;assert.equal(route(r,s,config,now).selected,null);
 s.mode='HYBRID';s.candidates[0].modelId='gpt-6-luna';assert.equal(route(r,s,config,now).selected,null);
});
test('Hard auditor model mapping is agnostic while other premium roles stay pinned',()=>{
 const s=state();for(const c of s.candidates){c.role='auditor';c.variant='critical';c.admissionKind='selected_incumbent';}s.candidates[0].modelId='future-hard-model';
 const r={...request,role:'auditor',variant:'critical',riskClass:'critical'};
 assert.equal(route(r,s,config,now).selected.modelId,'future-hard-model');
 s.candidates[0].certification='DEMOTED';assert.equal(route(r,s,config,now).selected,null);
 s.candidates[0].certification='FULL';delete s.candidates[0].admissionKind;assert.equal(route(r,s,config,now).selected,null);
});
test('PRIMARY approval covers the hard SDK reservation, not only the expected cheap cost',async()=>{
 const s=state();s.mode='PRIMARY';s.candidates=s.candidates.filter(c=>c.providerId==='github');
 const r={...request,creditCeiling:30,copilotApproval:{taskId:'task',maxCredits:1,expiresAt:now+60000}};
 assert.equal(route(r,s,config,now).selected,null);
 r.copilotApproval.maxCredits=30;assert.equal(route(r,s,config,now).reservedCredits,30);
 await mutateBalancer(store=>{store.state=s;});
 const reserved=await reserveRoute(r,'budget',now);assert.equal(reserved.lease.providerId,'github');
 await releaseRoute('lane','budget',reserved.lease.fencingToken,true);
 assert.equal((await reserveRoute({...r,laneId:'second'},'budget',now)).lease,null);
});
test('paired benchmark aggregation rejects unequal inputs and certification requires seeded evidence',()=>{
 const row={purpose:'benchmark',caseId:'regression',repetition:1,promptHash:'prompt',toolsHash:'tools',client:'codex',accepted:true,attempts:1,e2eMs:100,acceptanceMs:100,toolCalls:2,contractFailures:0,evidenceRefs:['executed-check'],copilotCreditsObserved:.5};
 const rows=Array.from({length:20},(_,i)=>({...row,repetition:i+1}));
 const input={providerId:'github',modelId:'candidate',infrastructure:'github',role:'cheap',variant:'bounded',client:'codex',rows,incumbent:structuredClone(rows)};
 const e=summarizeBenchmark(input);assert.equal(evaluateCertification(e,config).eligible,true);assert.equal(e.costPerAcceptance,.5);
 assert.throws(()=>summarizeBenchmark({...input,rows:rows.map(r=>({...r,promptHash:'other'}))}),/UNPAIRED/);
 assert.equal(evaluateCertification({...e,role:'auditor'},config).eligible,false);
});
test('guard hysteresis, cycle reset, floor, relief and benchmark exclusion',()=>{
 const previous={level:'NORMAL',remainingCredits:null,remainingPct:null,runwayRatio:null,periodStart:null};
 const quota={remainingCredits:200,includedCredits:1500,periodStart:now-10*86400000,periodEnd:now+20*86400000,burnEwma:1,productionDays:5};
 const restricted=computeGuard(quota,previous,now,config);assert.equal(restricted.level,'RESTRICT');
 const improving=computeGuard({...quota,remainingCredits:1000},restricted,now+1,config);assert.equal(improving.level,'RESTRICT');
 assert.equal(computeGuard({...quota,remainingCredits:1000},improving,now+7*3600000,config).level,'NORMAL');
 assert.equal(computeGuard({...quota,remainingCredits:29},previous,now,config).level,'CRITICAL');
 assert.deepEqual(productionBurn([{purpose:'benchmark',provider:'github',at:now,copilotCreditsObserved:400}],now,3),{burnEwma:0,productionDays:0});
});
test('supervisor quota stale, unknown and imminent resets never reserve',()=>{
 const q={client:'codex',remainingPct:4,observedAt:now-1000,expiresAt:now+100000,nextResetAt:now+86400000,confidence:'manual'};
 assert.equal(supervisorReserve(q,false,now,0,config),true);
 assert.equal(supervisorReserve({...q,remainingPct:10},true,now,0,config),false);
 assert.equal(supervisorReserve({...q,expiresAt:now},true,now,0,config),false);
 assert.equal(supervisorReserve(null,true,now,0,config),false);
 assert.equal(supervisorReserve({...q,client:'antigravity',nextResetAt:now+60000},false,now,0,config),false);
});
test('synthetic error fixtures distinguish quota, burst, model and SDK failures',()=>{
 const s=state();observeFailure(s,'openadapter','candidate',{status:429,retryAfter:'30'},now,config);
 assert.equal(s.providers.openadapter.blockedUntil,now+30000);assert.equal(s.providers.openadapter.concurrencyLimit,1);
 assert.equal(classifyFailure({status:429,retryAfter:'10800'},now,config).failureClass,'quota');
 assert.equal(classifyFailure({kind:'sdk'},now,config).attributedTo,'sdk');
 for(let i=0;i<3;i++)observeFailure(s,'openadapter','candidate',{status:503},now+i,config);
 assert.equal(s.models['openadapter:candidate'].state,'open');assert.equal(s.providers.openadapter.circuit.state,'closed');
 observeFailure(s,'openadapter','other',{status:503},now+4,config);assert.equal(s.providers.openadapter.circuit.state,'open');
});
test('seeded stale candidate, empty criteria, unrun checks and invented audit findings',()=>{
 const input={fingerprint:'a',expectedFingerprint:'a',criteria:1,pendingWorkers:0,validationReady:true,scopeViolations:[],semanticRequired:true,semanticAvailable:true,findings:[]};
 assert.equal(evaluateAudit(input).status,'PASS');
 for(const fault of [{fingerprint:'b'},{criteria:0},{pendingWorkers:1},{validationReady:false},{scopeViolations:['outside']}])assert.equal(evaluateAudit({...input,...fault}).status,'BLOCKED');
 assert.equal(evaluateAudit({...input,semanticAvailable:false}).status,'INCOMPLETE');
 assert.equal(evaluateAudit({...input,findings:[{status:'suspected',severity:'critical'}]}).status,'FINDINGS');
 assert.equal(evaluateAudit({...input,findings:[{status:'confirmed',severity:'major'}]}).status,'BLOCKED');
});
test('Advisor duplicate calls and existing authority blockers never spend',()=>{
 const packet={taskId:'t',requirementVersion:1,taskStatus:'active',pendingDecisions:[]},input={question:'strategy?',reasonCode:'strategy_alternatives',evidenceRefs:['a']},limits={invocations:2,credits:6,target:3};
 const a=technicalAdvisorAssessment(packet,input,[],limits);assert.equal(a.allowed,true);
 assert.equal(technicalAdvisorAssessment(packet,input,[{checkpoint:a.checkpoint}],limits).reason,'duplicate');
 assert.equal(technicalAdvisorAssessment({...packet,stopBlocked:true},input,[],limits).allowed,false);
});
test('credential installation is private, preserves key on rejection and records unknown rights',async()=>{
 const dir=path.join(temp,'installer');const fetcher=async()=>new Response(JSON.stringify({data:[{id:'Exact-0G',owned_by:'upstream'}]}),{status:200});
 await configureOpenAdapter({directory:dir,key:'test-private-key',plan:'go',fetcher});
 assert.equal((await stat(path.join(dir,'secrets/openadapter.key'))).mode&0o777,0o600);
 assert.equal((await stat(path.join(dir,'secrets'))).mode&0o777,0o700);
 const providers=await readFile(path.join(dir,'providers.json'),'utf8');assert.equal(providers.includes('test-private-key'),false);
 await assert.rejects(configureOpenAdapter({directory:dir,key:'replacement',plan:'go',fetcher:async()=>new Response('',{status:401})}));
 assert.equal((await readFile(path.join(dir,'secrets/openadapter.key'),'utf8')).trim(),'test-private-key');
 assert.equal(normalizeOpenAdapterCatalog({data:[{id:'0G-Qwen'}]})[0].infrastructure,null);
});
test('atomic concurrent leases and fencing prevent duplicate executors',async()=>{
 await mutateBalancer(store=>{store.state=state();});
 const results=await Promise.all([reserveRoute(request,'owner-a',now),reserveRoute(request,'owner-b',now)]);
 assert.equal(results.filter(r=>r.lease).length,1);
 const winner=results.find(r=>r.lease);
 await assert.rejects(releaseRoute('lane',winner.lease.ownerId,winner.lease.fencingToken,false),/STILL_ALIVE/);
 await assert.rejects(releaseRoute('lane','intruder',winner.lease.fencingToken,true),/FENCE/);
 await releaseRoute('lane',winner.lease.ownerId,winner.lease.fencingToken,true);
 assert.ok(explainDecisions(await readBalancerStore(),'task',config).every(d=>d.reproducible));
});
test('wire bridge enforces exact model and caps every SDK-internal request without disclosing keys',async()=>{
 await mkdir(path.join(temp,'secrets'),{mode:0o700});
 await writeFile(path.join(temp,'secrets/openadapter.key'),'private-wire-test-key',{mode:0o600});
 await mutateBalancer(store=>{store.state=state();store.state.providers.openadapter.concurrencyLimit=4;});
 const {lease}=await reserveRoute({...request,laneId:'wire',taskId:'wire-task'},'wire-owner',now);
 const provider=await routedOpenAdapterProvider(lease),token=await provider.bearerTokenProvider();
 assert.equal(JSON.stringify(provider).includes('private-wire-test-key'),false);
 const realFetch=globalThis.fetch;let forwarded=0;
 globalThis.fetch=async(url,options)=>{assert.equal(url,'https://api.openadapter.in/v1/chat/completions');assert.equal(options.headers.Authorization,'Bearer private-wire-test-key');forwarded++;return new Response('{"choices":[]}',{status:200,headers:{'content-type':'application/json'}});};
 try{
  const send=model=>realFetch(provider.baseUrl+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({model,messages:[]})});
  const wrong=await send('different-model');assert.equal(wrong.status,503);await wrong.text();assert.equal(forwarded,0);
  for(let i=0;i<config.go.taskCallCap;i++){const response=await send('candidate');assert.equal(response.status,200);await response.text();}
  const over=await send('candidate');assert.equal(over.status,503);assert.equal((await over.text()).includes('private-wire-test-key'),false);assert.equal(forwarded,config.go.taskCallCap);
 }finally{globalThis.fetch=realFetch;await releaseRoute('wire',lease.ownerId,lease.fencingToken,true);}
});
test('timed-out SDK turns cannot start another executor before confirmed idle',async()=>{
 await mutateBalancer(store=>{store.state=state();});
 await reserveRoute({...request,laneId:'timed'},runtimeRouteOwner,now);
 let sends=0,idle;
 const session=instrumentRoutedSession({sessionId:'timed',on:(event,fn)=>{if(event==='session.idle')idle=fn;},sendAndWait:async()=>{sends++;throw Error('timeout');}});
 await assert.rejects(session.sendAndWait(),/timeout/);
 await assert.rejects(session.sendAndWait(),/LANE_ACTIVE/);assert.equal(sends,1);
 idle();
 for(let i=0;i<100&&(await readBalancerStore()).state.lanes.timed.active;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal((await readBalancerStore()).state.lanes.timed.active,false);
});
test('checkpoint failover is FULL-only, exclusive, fenced and replayable',async()=>{
 await mutateBalancer(store=>{store.state=state();});
 const {lease}=await reserveRoute({...request,laneId:'old',taskId:'recover'},'first',now);
 await assert.rejects(reserveRollover({...request,laneId:'next',taskId:'recover'},'old','checkpoint','new',now),/NOT_EXCLUSIVE/);
 await releaseRoute('old','first',lease.fencingToken,true);
 await mutateBalancer(store=>{store.state.laneFailures={old:{failureClass:'transient',count:3,at:now}};store.state.models['openadapter:candidate']={state:'open',failures:[],consecutive:3};});
 const next=await reserveRollover({...request,laneId:'next',taskId:'recover'},'old','checkpoint','new',now+40000);
 assert.equal(next.lease.providerId,'github');assert.equal(next.decision.request.providerChanges,1);
 assert.equal((await reserveRoute({...request,laneId:'old',taskId:'recover'},'late',now+40000)).decision.reason,'LANE_RETIRED');
 assert.ok(explainDecisions(await readBalancerStore(),'recover',config).every(d=>d.reproducible));
 await releaseRoute('next','new',next.lease.fencingToken,true);
});
test('half-open probe admits one synthetic call and never a production request',async()=>{
 await mutateBalancer(store=>{store.state=state();observeFailure(store.state,'openadapter','candidate',{status:503},now,config);store.state.models['openadapter:candidate'].state='open';store.state.models['openadapter:candidate'].probeAt=now;});
 let finish,entered;const ready=new Promise(r=>entered=r);
 const pending=runHealthProbe('openadapter','candidate',()=>{entered();return new Promise(r=>finish=r);},now);
 await ready;
 assert.equal(route(request,(await readBalancerStore()).state,config,now).selected.providerId,'github');
 await assert.rejects(runHealthProbe('openadapter','candidate',async()=>true,now),/PROBE_ACTIVE/);
 finish(true);assert.equal((await pending).success,true);
 assert.equal((await readBalancerStore()).state.models['openadapter:candidate'].state,'closed');
});
test('real launch policy upgrades critical Validator, rejects foreign ownership and refreshes catalog admission',async()=>{
 await mutateBalancer(store=>{store.state=state();});
 const workspace=path.join(temp,'launch-control');await ensureSprint({workspace,title:'launch',projectKey:'launch'});
 const task=await createTask({workspace,title:'Critical work',goal:'Preserve the critical validation role',objectiveKey:'critical-launch',acceptanceCriteria:['Critical Validator uses Sonnet']});
 const handlers=new Map();let advisorCalls=0;
 registerReviewTools({registerTool:(name,config,handler)=>handlers.set(name,handler)},{getClient:async()=>{advisorCalls++;throw Error('unexpected model call');},sendWorkerTurn:async()=>{throw Error('unexpected send');}});
 await mutateBalancer(store=>{store.state.mode='PRIMARY';store.state.strict=true;});
 const strictAssessment=JSON.parse((await handlers.get('technical_advisor')({workspace,taskId:task.id,action:'assess',question:'Choose a strategy',reasonCode:'strategy_alternatives',evidenceRefs:[],preferredDepth:'default'})).content[0].text);
 assert.equal(strictAssessment.reason,'STRICT_PROVIDER');assert.equal(advisorCalls,0);
 await mutateBalancer(store=>{store.state.mode='HYBRID';store.state.strict=false;});
 await upsertWorker(workspace,{taskId:task.id,sessionId:'deep-known',role:'implementation',profile:'deep',model:'claude-sonnet-5.5',status:'completed',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
 const catalog=['gpt-6-luna','claude-sonnet-5.5'].map(id=>({id,capabilities:{family:id,supports:{tool_calls:true},limits:{max_context_window_tokens:128000}}}));
 const lease=await launchContext.run({workspace,taskId:task.id,operation:'spawn_validator'},()=>selectSessionLaunch('critical-validator','gpt-6-luna',true,catalog,30));
 assert.equal(lease.providerId,'github');assert.equal(lease.modelId,'claude-sonnet-5.5');
 await mutateBalancer(store=>{store.state.lanes['critical-validator'].ownerId='other-process';});
 await assert.rejects(providerSessionConfiguration('critical-validator',{},true),/OWNED_OR_RETIRED/);
 await releaseRoute('critical-validator','other-process',lease.fencingToken,true);
 await refreshCopilotCatalog(catalog.filter(m=>m.id!=='claude-sonnet-5.5'));
 const c=(await readBalancerStore()).state.candidates.find(c=>c.role==='validator');assert.equal(c.availability,'unknown');assert.equal(c.certification,'FULL');
 await recordCopilotModelSuccess(c.modelId);await refreshCopilotCatalog([]);
 assert.equal((await readBalancerStore()).state.candidates.find(x=>x.role==='validator').availability,'available');
 await refreshCopilotCatalog([{id:c.modelId,policy:{state:'disabled'}}]);
 assert.equal((await readBalancerStore()).state.candidates.find(x=>x.role==='validator').availability,'unavailable');
});
test('real frozen-candidate audit rejects seeded stale source, scope drift and unsupported dismissal',async()=>{
 const root=path.join(temp,'audit'),repo=path.join(root,'repo'),workspace=path.join(root,'control');
 await mkdir(repo,{recursive:true});await mkdir(workspace);process.env.ORCHESTRATOR_CONTEXT_ROOT=root;
 const git=args=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 git(['init','-q']);await writeFile(path.join(repo,'source.js'),'export const value=1;\n');git(['add','source.js']);git(['-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','baseline']);
 await ensureSprint({workspace,title:'audit',projectKey:'audit'});
 const task=await createTask({workspace,repo,title:'Audit fixture',goal:'value=2',acceptanceCriteria:['value is 2'],objectiveKey:'audit-fixture'});
 const shadow=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);
 await writeFile(path.join(shadow.root,'source.js'),'export const value=2;\n');
 const handle=await stageShadow(workspace,shadow),candidate=await loadArtifact(workspace,handle.artifactId),metadata={taskId:task.id,requirementVersion:1};
 const validator=await ensureShadow(workspace,repo,task.id,'validator','validator',1,{root:shadow.root,artifactId:candidate.artifactId});
 execFileSync(process.execPath,['--check','source.js'],{cwd:validator.root,stdio:'pipe'});
 const syntax=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--check','source.js'],cwd:'.',sourceRoot:validator.root,candidateId:candidate.artifactId,sourceHash:candidate.payload.fingerprint,result:{exitCode:0,timedOut:false,outputIncomplete:false}},{...metadata,sessionId:'validator'});
 const validation=await certifyShadow(workspace,validator,candidate.artifactId,true,[syntax.artifactId]);
 const graph=await saveArtifact(workspace,'PATCH_GRAPH',{}, {...metadata,shadowPatchId:candidate.artifactId});
 const caps={taskId:task.id,requirementVersion:1};
 await writeFile(path.join(temp,'balancer.json'),JSON.stringify({audit:{enforce:true}}));
 await assert.rejects(publishShadow(workspace,candidate.artifactId,validation.artifactId,graph.artifactId,caps),/AUDIT_READINESS_REQUIRED/);
 const initial=await loadArtifact(workspace,(await auditCandidate(workspace,task.id)).artifactId);assert.equal(initial.payload.status,'INCOMPLETE');
 const finding={file:'source.js',location:'value',behavior:'claimed defect',evidence:['source.js'],reproduce:'assert value===2',severity:'major',status:'dismissed'};
 await saveArtifact(workspace,'AUDIT_SEMANTIC',{requiredTier:'auditor_standard',executedTier:'auditor_standard',audit_fingerprint:auditFingerprint(candidate,1),certification:'FULL',independent:true,report:{findings:[finding],reviewedFiles:['source.js'],limitations:[]}},metadata);
 const suspected=await loadArtifact(workspace,(await auditCandidate(workspace,task.id)).artifactId);assert.equal(suspected.payload.status,'FINDINGS');
 await assert.rejects(publishShadow(workspace,candidate.artifactId,validation.artifactId,graph.artifactId,caps),/AUDIT_READINESS_REQUIRED/);
 await assert.rejects(verifyAuditFinding(workspace,task.id,0,'dismissed',[],'model says no defect'),/EVIDENCE_REQUIRED/);
 const regressionArgs=['--input-type=module','-e',`const {value}=await import('./source.js');if(value!==2)process.exit(1);`];
 execFileSync(process.execPath,regressionArgs,{cwd:validator.root,stdio:'pipe'});
 const check=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:regressionArgs,cwd:'.',sourceRoot:validator.root,candidateId:candidate.artifactId,sourceHash:candidate.payload.fingerprint,result:{exitCode:0,timedOut:false,outputIncomplete:false}},{...metadata,sessionId:'validator'});
 assert.equal((await verifyAuditFinding(workspace,task.id,0,'dismissed',[check.artifactId],'Executed the exact regression assertion')).payload.status,'PASS');
 await assertAuditReadiness(workspace,task.id,candidate.artifactId);
 await publishShadow(workspace,candidate.artifactId,validation.artifactId,graph.artifactId,caps);
 assert.equal(await readFile(path.join(repo,'source.js'),'utf8'),'export const value=2;\n');
 await writeFile(path.join(repo,'source.js'),'export const value=9;\n');
 await assert.rejects(publishShadow(workspace,candidate.artifactId,validation.artifactId,graph.artifactId,caps),/AUDIT_PUBLISHED_TREE_CHANGED/);
 await assert.rejects(finalizeTask({workspace,taskId:task.id}),/AUDIT_PUBLISHED_TREE_CHANGED/);
 await writeFile(path.join(repo,'source.js'),'export const value=2;\n');
 await writeFile(path.join(shadow.root,'source.js'),'export const value=3;\n');
 await assert.rejects(assertAuditReadiness(workspace,task.id,candidate.artifactId),/STALE/);
 await assert.rejects(finalizeTask({workspace,taskId:task.id}),/AUDIT_STALE/);
 await writeFile(path.join(shadow.root,'source.js'),'export const value=2;\n');
 await updateTask({workspace,id:task.id,writeScope:{exactPaths:['other.js'],allowedDirectories:[],allowCreate:false,allowDelete:false}});
 const scoped=await loadArtifact(workspace,(await auditCandidate(workspace,task.id)).artifactId);assert.equal(scoped.payload.status,'BLOCKED');assert.ok(scoped.payload.reasons.includes('SCOPE_VIOLATION'));
});
test.after(async()=>{await rm(temp,{recursive:true,force:true});});


test('installer skips OpenAdapter on no or Enter, including reinstallations',async()=>{
  for(const existing of [false,true])for(const answer of ['', 'no', ' N ']){
    let calls=0;
    assert.deepEqual(await promptOpenAdapterSetup({existing,question:async()=>{assert.equal(++calls,1);return answer;}}),{action:'skip'});
  }
});
test('installer accepts yes and collects normalized plan and strategy',async()=>{
  for(const yes of ['s',' Sí ','yes']){
    const answers=[yes,' PRO ','fallback'],prompts=[];
    const result=await promptOpenAdapterSetup({question:async prompt=>{prompts.push(prompt);assert.ok(answers.length);return answers.shift();}});
    assert.deepEqual(result,{action:'configure',plan:'pro',mode:'FALLBACK'});
    assert.equal(answers.length,0);
    assert.match(prompts[1],/Plan declarado/);
  }
});
test('installer retries invalid choices and supports existing credential actions',async()=>{
  for(const [answers,expected] of [
    [['perhaps','sí','wrong','go','wrong',''],{action:'configure',plan:'go',mode:'HYBRID'}],
    [['sí',''],{action:'skip'}],
    [['sí',' VALIDAR '],{action:'validate'}],
    [['sí','wrong','reemplazar','',''],{action:'configure',plan:'go',mode:'HYBRID'}],
  ]){
    const existing=answers[0]!=='perhaps';
    assert.deepEqual(await promptOpenAdapterSetup({existing,question:async()=>{assert.ok(answers.length);return answers.shift();}}),expected);
    assert.equal(answers.length,0);
  }
});

test('v7 actual launches choose Haiku below margin, MAI above 100K, and Haiku for coupled',async()=>{
 const workspace=path.join(temp,'haiku-launch');await ensureSprint({workspace,title:'haiku',projectKey:'haiku'});
 const task=await createTask({workspace,title:'Haiku policy',goal:'Select context-aware cheap',objectiveKey:'haiku-launch',acceptanceCriteria:['Correct model at tariff boundary']});
 const catalog=['claude-haiku-5.5','mai-code-1.1-flash','gemini-3.8-flash'].map(id=>({id,capabilities:{family:id,supports:{tool_calls:true},limits:{max_context_window_tokens:262144}},billing:{tokenPrices:{batchSize:1000000,inputPrice:10,outputPrice:50,contextMax:100000,longContext:{inputPrice:50,outputPrice:250}}}}));
 for(const [variant,tokens,expected] of [['bounded',40000,'claude-haiku-5.5'],['bounded',85000,'claude-haiku-5.5'],['bounded',85001,'mai-code-1.1-flash'],['bounded',100001,'mai-code-1.1-flash'],['coupled',40000,'claude-haiku-5.5'],['coupled',120000,'claude-haiku-5.5']]){
  await mutateBalancer(store=>{store.state=initialStore(config).state;store.state.mode='FALLBACK';});
  const id=variant+tokens;
  const lease=await launchContext.run({workspace,taskId:task.id,operation:'spawn_worker',profile:'cheap',variant,predictedNextPromptTokens:tokens},()=>selectSessionLaunch(id,'gemini-3.8-flash',true,catalog,30));
  assert.equal(lease.modelId,expected);
  await releaseRoute(id,lease.ownerId,lease.fencingToken,true);
 }
});
test('catalog keeps plan admission separate from missing backend identity',()=>{
 const entries=normalizeOpenAdapterCatalog({data:[{id:'yes',usable_on_plan:true},{id:'no',usable_on_plan:false},{id:'unknown'}]});
 assert.deepEqual(entries.map(m=>m.usableOnPlan),[true,false,null]);
 assert(entries.every(m=>m.infrastructure===null));
});

test('Advisor and Auditor accept multiline JSON and reject ambiguous reports',()=>{
 for(const tag of ['ADVISOR_REPORT_JSON:','AUDIT_JSON:']){
  assert.deepEqual(parseTaggedReport(tag+'\n{\n "ok": true\n}',tag),{ok:true});
  assert.deepEqual(parseTaggedReport(tag+' {"ok":true}',tag),{ok:true});
  assert.throws(()=>parseTaggedReport(tag+' {}\n'+tag+' {}',tag),/MARKER/);
  assert.throws(()=>parseTaggedReport(tag+' {broken}',tag));
 }
});
test('Automatic audit executes standard when cheap is unadmitted and rechecks raised hard tier',async()=>{
 const {semanticAudit}=await import('../dist/audit-semantic.js');
 const root=path.join(temp,'tier-flow'),repo=path.join(root,'repo'),workspace=path.join(root,'control');
 await mkdir(repo,{recursive:true});await mkdir(workspace);process.env.ORCHESTRATOR_CONTEXT_ROOT=root;
 const git=args=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 git(['init','-q']);await writeFile(path.join(repo,'value.js'),'export const value=1;\n');git(['add','.']);git(['-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','baseline']);
 await mutateBalancer(store=>Object.assign(store,initialStore(config)));
 await ensureSprint({workspace,title:'tiers',projectKey:'tiers'});
 const task=await createTask({workspace,repo,title:'Bounded value',goal:'value=2',acceptanceCriteria:['value is 2'],objectiveKey:'tiers'});
 const shadow=await ensureShadow(workspace,repo,task.id,'tier-implementation','implementation',1);
 await writeFile(path.join(shadow.root,'value.js'),'export const value=2;\n');
 const candidate=await loadArtifact(workspace,(await stageShadow(workspace,shadow)).artifactId),metadata={taskId:task.id,requirementVersion:1};
 const validator=await ensureShadow(workspace,repo,task.id,'tier-validator','validator',1,{root:shadow.root,artifactId:candidate.artifactId});
 const args=['--input-type=module','-e',"const {value}=await import('./value.js');if(value!==2)process.exit(1)"];
 execFileSync(process.execPath,args,{cwd:validator.root,stdio:'pipe'});
 const proof=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args,cwd:'.',sourceRoot:validator.root,candidateId:candidate.artifactId,sourceHash:candidate.payload.fingerprint,result:{exitCode:0,timedOut:false,outputIncomplete:false}},{...metadata,sessionId:validator.sessionId});
 execFileSync(process.execPath,['--check','value.js'],{cwd:validator.root,stdio:'pipe'});
 const syntax=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--check','value.js'],cwd:'.',sourceRoot:validator.root,candidateId:candidate.artifactId,sourceHash:candidate.payload.fingerprint,result:{exitCode:0,timedOut:false,outputIncomplete:false}},{...metadata,sessionId:validator.sessionId});
 await certifyShadow(workspace,validator,candidate.artifactId,true,[proof.artifactId,syntax.artifactId]);
 await upsertWorker(workspace,{sessionId:shadow.sessionId,taskId:task.id,repo,role:'implementation',profile:'mechanical',model:'mai-code-1.1-flash',status:'completed',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
 const models=[];
 const client={rpc:{models:{list:async()=>({models:['grok-4.7','claude-sonnet-5.5','gemini-3.8-flash'].map(id=>({id,capabilities:{limits:{max_context_window_tokens:200000}}}))})}},createSession:async options=>{models.push(options.model);return {sessionId:options.sessionId,on(){},disconnect:async()=>{}};}};
 const runtime={getClient:async()=>client,sendWorkerTurn:async()=>({data:{content:'AUDIT_JSON: '+JSON.stringify({findings:[],reviewedFiles:['value.js'],limitations:[]})}})};
 await saveArtifact(workspace,'AUDIT_SEMANTIC',{audit_fingerprint:auditFingerprint(candidate,1),certification:'FULL',independent:true,report:{findings:[],reviewedFiles:['value.js'],limitations:[]}},metadata);
 await mutateBalancer(store=>store.state.candidates.push({...candidateForTier(),certification:'SHADOW'}));
 function candidateForTier(){return {...candidateModel(),role:'auditor',variant:'auditor_cheap',modelId:'gemini-3.8-flash',admissionKind:'selected_incumbent',evidenceRefs:['v7:auditor_cheap:scoped-admission']};}
 function candidateModel(){return {providerId:'github',family:'gemini',infrastructure:'github',availability:'available',capabilities:{tools:false,vision:false,contextMax:200000},functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null};}
 const first=await loadArtifact(workspace,(await semanticAudit(workspace,task.id,runtime)).artifactId);
 assert.equal(first.payload.status,'PASS');assert.equal(first.payload.requiredTier,'auditor_cheap');assert.deepEqual(models,['grok-4.7']);
 const report=await loadArtifact(workspace,first.payload.semanticArtifactId);assert.equal(report.payload.executedTier,'auditor_standard');
 await semanticAudit(workspace,task.id,runtime);assert.equal(models.length,1);
 const raised=await loadArtifact(workspace,(await semanticAudit(workspace,task.id,runtime,undefined,'auditor_hard')).artifactId);
 assert.equal(raised.payload.status,'PASS');assert.equal(raised.payload.requiredTier,'auditor_hard');assert.deepEqual(models,['grok-4.7','claude-sonnet-5.5']);
 await semanticAudit(workspace,task.id,runtime,undefined,'auditor_cheap');assert.equal(models.length,2);
 // A new report cannot launder an older unresolved material finding.
 const finding={file:'value.js',location:'1',behavior:'hypothesis',evidence:['value.js'],reproduce:'assert false',severity:'major',status:'suspected'};
 await saveArtifact(workspace,'AUDIT_SEMANTIC',{...report.payload,report:{findings:[finding],reviewedFiles:['value.js'],limitations:[]}},metadata);
 const held=await loadArtifact(workspace,(await semanticAudit(workspace,task.id,runtime)).artifactId);
 assert.equal(held.payload.status,'FINDINGS');assert.equal(models.length,2);
});

test('catalog omission is not denial; only fresh observed success bridges an omission',()=>{
 const at=1000000;
 assert.equal(catalogAvailability(undefined,undefined,at),'unknown');
 assert.equal(catalogAvailability(undefined,at-299999,at),'available');
 assert.equal(catalogAvailability(undefined,at-300000,at),'unknown');
 assert.equal(catalogAvailability(undefined,at+1,at),'unknown');
 for(const entry of [{policy:{state:'disabled'}},{available:false},{isAvailable:false}])assert.equal(catalogAvailability(entry,at,at),'unavailable');
});
