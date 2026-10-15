#!/usr/bin/env node
// F4 v2 for karpathy-guidelines: five independent SIN and five CON worker trials on a discriminating case,
// then the product's own skillBenchmark gate over the exact run ids. Budget: alert at 30 worker credits,
// hard stop at 40. Trials that fail the check are data, not reasons to stop.
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';import os from 'node:os';
import {benchmarkClientInvocation,benchmarkAgentInstructions} from './benchmark-client-policy.mjs';
import {descendantSnapshot,signalSnapshot,providerQuotaFailure} from './benchmark-process.mjs';
import {quotaGroupStopped,stopQuotaGroup} from './benchmark-quota-group.mjs';
import {listTasks,listRuns,listWorkers} from '../dist/state.js';
import {listArtifacts,listCheckpoints} from '../dist/artifacts.js';
import {sourceFingerprint} from '../dist/debug.js';
import {SPEC,CHECK,GOAL,CRITERIA} from './benchmark-f4-workbench-case.mjs';
const [runtimeRoot,modelsConfig]=process.argv.slice(2);const karpathyBody=await readFile(new URL('../third_party/karpathy-guidelines/UPSTREAM.md',import.meta.url),'utf8');const CANDIDATE='karpathy-guidelines-candidate';if(!runtimeRoot||!modelsConfig)throw Error('Supply frozen runtime and exact models config');
const group='/tmp/orch-f4-karpathy-quota',root=await mkdtemp(path.join(os.homedir(),'.cache/copilot-orchestrator/benchmarks/orch-f4-karpathy-')),repo=path.join(root,'repo');await mkdir(path.join(repo,'src'),{recursive:true});await mkdir(path.join(repo,'bench'));
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();git('init','-q','-b','main');git('config','user.name','Benchmark');git('config','user.email','benchmark@example.invalid');
await writeFile(path.join(repo,'AGENTS.md'),benchmarkAgentInstructions+'Only src/normalize-record.mjs may change. Follow exact workContext and structured stops.\n');
await writeFile(path.join(repo,'package.json'),JSON.stringify({type:'module',scripts:{test:'node bench/check.mjs'}}));
await writeFile(path.join(repo,'src/normalize-record.mjs'),'export function normalizeRecord(input){return input;}\n');
await writeFile(path.join(repo,'bench/spec.md'),SPEC);
await writeFile(path.join(repo,'bench/check.mjs'),CHECK);
git('add','.');git('commit','-qm','test: independent workbench baseline');
const baselineHash=await sourceFingerprint(repo),goal=GOAL;
const criteria=CRITERIA;
let workspace,candidateId;const trials=[];console.log(JSON.stringify({root,repo,runtimeRoot,modelsConfig}));
for(let trial=1;trial<=10;trial++){
 const spentSoFar=trials.reduce((sum,t)=>sum+(Number(t.workerCredits)||0),0);if(spentSoFar>=31)throw Error('BENCHMARK_BUDGET_HARD_STOP: '+spentSoFar);if(spentSoFar>=25)console.error('BENCHMARK_BUDGET_ALERT: '+spentSoFar+' worker credits');
 if(await quotaGroupStopped(group))throw Error('BENCHMARK_QUOTA_STOP');
 if(trial>1){if((await listWorkers(workspace)).some(w=>w.status==='running'))throw Error('BENCHMARK_WORKER_STILL_RUNNING');git('restore','--worktree','src/normalize-record.mjs');if(await sourceFingerprint(repo)!==baselineHash)throw Error('BENCHMARK_BASELINE_CHANGED');}
 const enabled=trial>5,objectiveKey='workbench-native-trial-'+trial,title='Workbench native trial '+trial;
 const priorTasks=workspace?await listTasks(workspace):[];
 const sourceTasks=priorTasks.filter(t=>t.objectiveKey?.startsWith('workbench-native-trial-')).slice(0,3).map(t=>t.id);
 const create=trial===6?`Crea work_skills action=create parameters=${JSON.stringify({id:CANDIDATE,repeatedPattern:'Surgical change discipline: touch only what the request needs, state assumptions, verify each step',sourceTasks,proposedKind:'overlay',triggerExamples:['surgical local change'],negativeTriggerExamples:['unrelated styles'],expectedBenefit:'Fewer unrequested edits and unverified assumptions on a local change',body:karpathyBody})}. Usa el candidateId exacto devuelto, sin promoverlo. Después work_skills evaluate parameters={candidates:[candidateId]}.`:enabled?`work_skills evaluate parameters={candidates:[${JSON.stringify(candidateId)}]}.`:'';
 const priorRuns=workspace?await listRuns(workspace):[];
 const without=trials.slice(0,5).map(t=>t.implementationRunId),withPrior=trials.slice(5).map(t=>t.implementationRunId);
 const compare='';
 const prompt=`/orchestrate\nObjetivo NUEVO e independiente en ${repo}. work_begin client=antigravity repo=${JSON.stringify(repo)} objectiveKey=${JSON.stringify(objectiveKey)} title=${JSON.stringify(title)} goal=${JSON.stringify(goal)} acceptanceCriteria=${JSON.stringify(criteria)}. Conserva esos goal/criteria literales para comparar el mismo caso. Configura capabilities manual ["repo-style"], sin candidatos en los tres WITHOUT. ${create} Lee bench/spec.md, implementa únicamente src/normalize-record.mjs con work_implement profile=cheap parameters.cheapVariant=bounded, cheapVariantReason="Six independent matched native Workbench trials". Un worker de implementación por tarea; una validación FINAL y work_publish. En la instruction del Validator exige npm run test (mandatory) y node bench/check.mjs, cada comando una vez; sus herramientas validator_exec están autorizadas para esos checks. No Scout para reconstruir el contrato exacto. Ejecuta node bench/check.mjs con su argv exacto. ${compare} No herramientas nativas, red, instalación/build, Git mutante, criterios nuevos, promoción ni decisiones humanas inventadas. Ante stop termina con bloqueo; no repitas workers por prosa.`;
 const dir=path.join(root,'trial-'+trial);await mkdir(dir);await writeFile(path.join(dir,'prompt.txt'),prompt);
 const {cli,argv}=benchmarkClientInvocation('agy',repo,prompt,240),installed=path.join(os.homedir(),'.local/share/copilot-orchestrator-v4'),activeModels=path.join(os.homedir(),'.config/copilot-orchestrator/models.json');
 const child=spawn('bwrap',['--bind','/','/','--ro-bind',path.resolve(runtimeRoot),installed,'--ro-bind',path.resolve(modelsConfig),activeModels,'--dev-bind','/dev','/dev','--proc','/proc','--',cli,...argv],{cwd:repo,env:{...process.env,ORCHESTRATOR_SESSION_CWD:repo},detached:true,stdio:['ignore','pipe','pipe']});
 const out=createWriteStream(path.join(dir,'stdout.jsonl')),err=createWriteStream(path.join(dir,'stderr.log'));child.stdout.pipe(out);child.stderr.pipe(err);let abortReason=null,killTimer,buffer='';const start=Date.now(),startedAt=new Date().toISOString();
 const stop=reason=>{if(abortReason)return;abortReason=reason;const descendants=descendantSnapshot(child.pid);signalSnapshot(descendants,'SIGTERM');try{process.kill(-child.pid,'SIGTERM')}catch{}killTimer=setTimeout(()=>signalSnapshot(descendants,'SIGKILL'),3000);};
 child.stdout.on('data',chunk=>{buffer+=chunk;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{if(providerQuotaFailure(JSON.parse(line))){void stopQuotaGroup(group,'workbench');stop('quota')}}catch{}}});
 const timer=setTimeout(()=>stop('timeout'),240000),quotaPoll=setInterval(async()=>{if(await quotaGroupStopped(group))stop('quota')},1000);
 const [exitCode,signal]=await once(child,'exit');clearTimeout(timer);clearInterval(quotaPoll);if(killTimer){await new Promise(r=>setTimeout(r,3100));clearTimeout(killTimer);}await Promise.all([out,err].map(s=>s.writableFinished?Promise.resolve():once(s,'finish')));
 const events=(await readFile(path.join(dir,'stdout.jsonl'),'utf8')).split('\n').flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
 const begins=events.filter(e=>e.event==='step_update'&&e.step_update?.state==='DONE'&&e.step_update.tool_info?.parameters?.ToolName==='work_begin');
 for(const e of begins){try{const value=JSON.parse(e.step_update.tool_info.output);workspace??=value.workContext?.workspace;}catch{}}
 if(!workspace)throw Error('No authoritative workspace returned');
 const task=(await listTasks(workspace)).find(t=>t.objectiveKey===objectiveKey);if(!task)throw Error('Missing exact durable task');
 const newRuns=(await listRuns(workspace)).filter(r=>!priorRuns.some(p=>p.runId===r.runId));const implementation=newRuns.filter(r=>r.telemetry&&r.taskId===task.id&&r.role==='implementation');
 if(!newRuns.some(r=>r.kind==='adaptive.context'&&r.taskId===task.id&&r.role==='implementation'&&Number.isFinite(Date.parse(r.createdAt))))throw Error('BENCHMARK_CURRENT_CONTEXT_REQUIRED: stop before spending on further trials');
 if(trial===6)candidateId=(await listCheckpoints(workspace)).find(a=>a.payload.kind==='SKILL_CANDIDATE'&&a.payload.id===CANDIDATE)?.artifactId;
 let checkError=null;try{execFileSync(process.execPath,['bench/check.mjs'],{cwd:repo,timeout:10000});}catch(e){checkError=String(e);}
 const changed=git('diff','--name-only').split('\n').filter(Boolean),native=events.filter(e=>e.event==='step_update'&&e.step_update?.state==='DONE'&&e.step_update?.step_type==='tool'&&e.step_update.tool_name!=='call_mcp_tool').map(e=>e.step_update.tool_name);
 const row={trial,enabled,startedAt,finishedAt:new Date().toISOString(),durationMs:Date.now()-start,exitCode,signal,abortReason,taskId:task.id,status:task.status,workspace,baselineHash,implementationRunId:implementation[0]?.runId,runCount:implementation.length,candidateId,changed,native,checkError,newRuns,workerCredits:newRuns.some(r=>r.telemetry?.usage?.creditsObserved!==false&&typeof r.telemetry?.usage?.aiCredits==='number')?newRuns.filter(r=>r.telemetry?.usage?.creditsObserved!==false&&typeof r.telemetry?.usage?.aiCredits==='number').reduce((n,r)=>n+r.telemetry.usage.aiCredits,0):null,supervisorCredits:null};
 row.ok=exitCode===0&&!abortReason&&!checkError&&task.status==='completed'&&implementation.length===1&&native.length===0&&changed.length===1&&changed[0]==='src/normalize-record.mjs';trials.push(row);await writeFile(path.join(dir,'report.json'),JSON.stringify(row,null,2));console.log(JSON.stringify({trial,ok:row.ok,durationMs:row.durationMs,workerCredits:row.workerCredits}));if(exitCode!==0||abortReason||implementation.length!==1)break;
}
const {skillBenchmark}=await import('../dist/capability-evals.js');const {loadArtifact}=await import('../dist/artifacts.js');
const withRunIds=trials.slice(5).map(t=>t.implementationRunId),withoutRunIds=trials.slice(0,5).map(t=>t.implementationRunId);
let benchmark=null,benchmarkError=null;
try{const saved=await skillBenchmark(workspace,candidateId,withRunIds,withoutRunIds,[{intent:'surgical local change',shouldTrigger:true,triggered:true,split:'holdout'},{intent:'unrelated styles',shouldTrigger:false,triggered:false,split:'holdout'}],true);benchmark=await loadArtifact(workspace,saved.artifactId);}catch(error){benchmarkError=String(error?.message??error);}
const report={root,repo,workspace,candidateId,trials,benchmark,benchmarkError,limits:['Promotion is never automatic; promotionEligible is computed by the product gate','One discriminating case; no general skill quality claim','Supervisor model cost is not observed; worker credits are summed from persisted runs']};
await writeFile(path.join(root,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({root,candidateId,benchmarkError,promotionEligible:benchmark?.payload?.promotionEligible,withPassSamples:benchmark?.payload?.withCapability?.passSamples,withoutPassSamples:benchmark?.payload?.withoutCapability?.passSamples,withPassRate:benchmark?.payload?.withCapability?.passRate,withoutPassRate:benchmark?.payload?.withoutCapability?.passRate,qualityDelta:benchmark?.payload?.qualityDelta,costIncrease:benchmark?.payload?.costIncrease,latencyIncrease:benchmark?.payload?.latencyIncrease,falseTriggerRate:benchmark?.payload?.trigger?.falseTriggerRate,recall:benchmark?.payload?.trigger?.recall}));
