#!/usr/bin/env node
import {rootcauseFinalCheck} from './benchmark-process.mjs';
import {readFile,readdir,writeFile} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {buildResourceMetrics} from '../dist/build-resource.js';
import {buildSessionTrace,aggregateSupervisorFacade} from '../dist/trace.js';
import {listRuns,listWorkers} from '../dist/state.js';import {listArtifacts} from '../dist/artifacts.js';
import {observeCodexSupervisor} from './benchmark-codex-identity.mjs';
import {observeAgySupervisor} from './benchmark-agy-identity.mjs';
const roots=process.argv.slice(2);if(!roots.length)throw Error('Supply retained matrix directories');
const records=[];
function jsonLines(text){return text.split('\n').flatMap(l=>{try{return[JSON.parse(l)]}catch{return[]}})}
const sum=(rows,key)=>rows.reduce((a,x)=>a+(Number(x?.[key])||0),0);
for(const root of roots)for(const entry of await readdir(root,{withFileTypes:true})){
 if(!entry.isDirectory())continue;const dir=path.join(root,entry.name);let report;try{report=JSON.parse(await readFile(path.join(dir,'report.json'),'utf8'))}catch{continue}
 const events=jsonLines(await readFile(path.join(dir,'stdout.jsonl'),'utf8')),runs=(await Promise.all((report.workspaces??[report.workspace]).map(w=>listRuns(w)))).flat(),artifacts=(await Promise.all((report.workspaces??[report.workspace]).map(w=>listArtifacts(w)))).flat();
 const finals=events.flatMap(e=>e.type==='item.completed'&&e.item?.type==='agent_message'?[e.item.text]:e.type==='assistant.message'&&e.data?.content?[e.data.content]:e.event==='result'?[e.result?.response??'']:[]);
 const final=finals.at(-1)??'';
 if(report.scenario==='review'&&/tenant/i.test(final)&&/page|pagin/i.test(final)&&artifacts.some(a=>a.kind==='WORKER_RESULT_PACK')){
  // Correct the original harness's mistaken EVIDENCE_PACK artifact expectation. Preserve original report.
  report={...report,originalHarnessCheck:report.deterministicCheck,checkCorrection:'EVID is a durable pack, not an artifact kind; require WORKER_RESULT_PACK plus both findings.',deterministicCheck:true,ok:report.exitCode===0&&!report.timedOut};
 }
 if(report.scenario==='rootcause'&&!rootcauseFinalCheck(final))report={...report,originalHarnessCheck:report.deterministicCheck,checkCorrection:'Raw prompt/tool keywords and late evidence do not demonstrate a completed diagnosis; require a concrete final diagnosis for semantic review.',deterministicCheck:false,ok:false};
 const calls=runs.filter(r=>r.kind==='supervisor.facade.call'),byTool={};
 const scenarioCalls=calls.filter(r=>Date.parse(r.createdAt)>=Date.parse(report.startedAt)&&Date.parse(r.createdAt)<=Date.parse(report.finishedAt)).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
 for(const r of scenarioCalls){const key=r.tool+(r.action?':'+r.action:'');const a=byTool[key]??={calls:0,failures:0,totalMs:0,maxMs:0};a.calls++;a.failures+=r.success===false?1:0;a.totalMs+=r.durationMs??0;a.maxMs=Math.max(a.maxMs,r.durationMs??0)}
 for(const a of Object.values(byTool))a.meanMs=a.totalMs/a.calls;
 const sorted=scenarioCalls;let largestGapMs=0;for(let i=1;i<sorted.length;i++)largestGapMs=Math.max(largestGapMs,Date.parse(sorted[i].createdAt)-Date.parse(sorted[i-1].finishedAt??sorted[i-1].createdAt));
 let supervisorTokens=null,supervisorCredits=null,supervisorModel=null;
 const supervisorRuntimeIdentity=report.client==='codex'?await observeCodexSupervisor(events,report.repo,report.startedAt):report.client==='agy'?await observeAgySupervisor(report):null;
 if(report.client==='agy')supervisorModel=supervisorRuntimeIdentity?.observed?supervisorRuntimeIdentity.model:null;
 const supervisorIdentityMatchesRequest=report.client==='codex'&&report.requestedSupervisor?Boolean(supervisorRuntimeIdentity?.observed&&supervisorRuntimeIdentity.identityConsistent&&supervisorRuntimeIdentity.model===report.requestedSupervisor.model&&supervisorRuntimeIdentity.reasoningEffort===report.requestedSupervisor.reasoningEffort):null;
 if(report.client==='codex'){
  supervisorTokens=events.findLast(e=>e.type==='turn.completed')?.usage??null;
  supervisorModel=supervisorRuntimeIdentity?.observed?supervisorRuntimeIdentity.model:null;
  if(supervisorIdentityMatchesRequest===false)report={...report,ok:false,supervisorIdentityCheck:'Explicit supervisor model/effort was not attested by the benchmark runtime; do not accept the comparison.'};
 }
 if(report.client==='agy')supervisorTokens=events.findLast(e=>e.event==='result')?.result?.usage??null;
 if(report.client==='copilot'){
  const usage=events.findLast(e=>e.type==='result')?.usage;supervisorTokens=usage??null;
  const checkpoint=events.findLast(e=>e.type==='session.usage_checkpoint')?.data;
  supervisorCredits=typeof checkpoint?.totalNanoAiu==='number'?checkpoint.totalNanoAiu/1e9:null;
  // A checkpoint is cumulative, not another billable call. Preserve the provider's
  // token categories rather than adding cache reads to inclusive input tokens.
  if(checkpoint?.accountingSnapshot)supervisorTokens={...usage,accounting:checkpoint.accountingSnapshot};
  supervisorModel=events.findLast(e=>e.type==='assistant.message')?.data?.model??null;
 }
 const workers=(await Promise.all((report.workspaces??[report.workspace]).map(w=>listWorkers(w)))).flat();
 const unobservedWorkerSessions=workers.filter(w=>!runs.some(r=>r.sessionId===w.sessionId&&r.telemetry)).map(w=>({sessionId:w.sessionId,status:w.status,role:w.role,model:w.model}));
 const workerTools={},workerModels=new Set(),workerRuns=[];
 for(const run of runs.filter(r=>r.telemetry)){
  const t=run.telemetry,u=t.usage??{};
  for(const model of Object.keys(u.modelCallsByModel??u.modelMetrics??{}))workerModels.add(model);
  for(const [name,count] of Object.entries(t.tools?.byName??{})){const a=workerTools[name]??={calls:0,reportedFailures:0,totalMs:0};a.calls+=count;a.reportedFailures+=t.tools?.failuresByName?.[name]??0;a.totalMs+=t.tools?.durationMsByName?.[name]??0;}
  const session=workers.find(w=>w.sessionId===run.sessionId);
  workerRuns.push({runId:run.runId,sessionId:run.sessionId,role:run.role??session?.role,profile:run.profile??session?.profile,configuredModel:run.model??session?.model,observedModels:Object.keys(u.modelCallsByModel??u.modelMetrics??{}),durationMs:t.durationMs,usage:u,tools:t.tools,context:t.context,outcome:run.outcome??(run.error?'error':'see receipt'),error:run.error??null});
 }
 for(const a of Object.values(workerTools))a.meanMs=a.totalMs/a.calls;
 const nativeCalls=events.filter(e=>e.type==='item.completed'&&['command_execution','file_change'].includes(e.item?.type)).map(e=>e.item.type);
 const agyNative=events.filter(e=>e.event==='step_update'&&e.step_update?.state==='DONE'&&e.step_update?.step_type==='tool'&&e.step_update.tool_name!=='call_mcp_tool').map(e=>e.step_update.tool_name);
 const copilotNative=events.filter(e=>e.type==='tool.execution_start'&&!String(e.data.toolName).startsWith('copilot-workers')).map(e=>e.data.toolName);
 const clientToolErrors=[],clientStructuredFailures=[];
 for(const e of events){
  const item=e.type==='item.completed'&&e.item?.type==='mcp_tool_call'?e.item:null;
  const stepOutput=e.step_update?.step_type==='tool'&&['DONE','ERROR'].includes(e.step_update.state)?e.step_update.tool_info?.output:null;
  const outputs=item?(item.result?.content??[]).filter(c=>c.type==='text').map(c=>c.text):typeof stepOutput==='string'?[stepOutput]:[];
  for(const raw of outputs){let value;try{value=JSON.parse(raw);}catch{continue;}if(value?.blocked===true)clientStructuredFailures.push({tool:item?.tool??e.step_update?.tool_info?.parameters?.ToolName,action:item?.arguments?.action??e.step_update?.tool_info?.parameters?.Arguments?.action,reason:value.reason??null,failureClass:value.failureClass??null,stop:value.next?.stop===true,noAutomaticRetry:value.next?.noAutomaticRetry===true});}
  if(e.type==='item.completed'&&e.item?.type==='mcp_tool_call'&&(e.item.status==='failed'||e.item.error))clientToolErrors.push({tool:e.item.tool,action:e.item.arguments?.action,transportObserved:true,message:JSON.stringify(e.item.error??e.item.result).slice(0,1000)});
  if(e.type==='tool.execution_complete'&&e.data?.success===false)clientToolErrors.push({toolCallId:e.data.toolCallId,transportObserved:true,message:JSON.stringify(e.data.error??e.data.result).slice(0,1000)});
  const step=e.step_update;if(step?.step_type==='tool'&&['DONE','ERROR'].includes(step.state)){const out=step.tool_info?.output??'';if(step.state==='ERROR'||step.error||step.tool_info?.error||/^(?:Error:|Input validation error:)/.test(String(out)))clientToolErrors.push({tool:step.tool_info?.parameters?.ToolName??step.tool_name,transportObserved:true,message:[step.tool_info?.output,out,step.tool_info?.error,step.error].map(v=>typeof v==="string"?v:v==null?"":(v.message??JSON.stringify(v))).find(Boolean)?.slice(0,1000)??""});}
 }
 const resourceReceipts=artifacts.flatMap(a=>['COMMAND_OUTPUT','VALIDATOR_OUTPUT'].includes(a.kind)?[{...a.payload,...buildResourceMetrics(a.payload?.stderr??'')}]:a.kind==='DANGEROUS_HOST_RECEIPT'?(a.payload?.results??[]):[]);
 const buildResources={observedBuilds:resourceReceipts.reduce((n,r)=>n+(r.buildResourceWaits?.length??0),0),waitMs:resourceReceipts.reduce((n,r)=>n+(r.buildResourceWaitMs??0),0),coverage:'Next CLI preload receipts only; absence is not proof that no custom build executed'};
 const creditedRuns=runs.filter(r=>r.telemetry?.usage?.creditsObserved!==false&&typeof r.telemetry?.usage?.aiCredits==='number');
 const refreshedTrace=buildSessionTrace(runs,1,'full',false,null);
 const scenarioMetrics=aggregateSupervisorFacade(scenarioCalls);
 const review={...report,analysisAt:new Date().toISOString(),workerCreditsAtClientReport:report.workerAiCredits,workerAiCredits:creditedRuns.length?creditedRuns.reduce((n,r)=>n+r.telemetry.usage.aiCredits,0):unobservedWorkerSessions.length?null:report.workerAiCredits,supervisorMetricsAtAnalysis:refreshedTrace.supervisor,lateWorkerRuns:runs.filter(r=>r.telemetry&&Date.parse(r.finishedAt??'')>Date.parse(report.finishedAt)).map(r=>({runId:r.runId,finishedAt:r.finishedAt,aiCredits:r.telemetry.usage?.aiCredits??null})),unobservedWorkerSessions,workerCreditCoverage:unobservedWorkerSessions.length?"partial; unfinished workers may have unreported cost":"persisted runs only",buildResources,clientToolErrors,supervisorTokens,supervisorCredits,supervisorModel,observedWorkerModels:[...workerModels],byTool,workerTools,workerRunDetails:workerRuns,largestGapBetweenFacadeCallsMs:largestGapMs,nativeCalls:[...nativeCalls,...agyNative,...copilotNative],finalResponse:final,artifactKinds:artifacts.reduce((a,x)=>(a[x.kind]=(a[x.kind]??0)+1,a),{}),outcomeGrade:'mechanical checks only; human outcome review required'};
 review.supervisorRuntimeIdentity=supervisorRuntimeIdentity;review.supervisorIdentityMatchesRequest=supervisorIdentityMatchesRequest;
 review.supervisorMetricsScope='Last recorded work boundary only; may exclude earlier objectives and recoveries. Never treat it as the complete scenario.';
 review.toolTimesScope='Calls started within the immutable scenario interval; a persisted completion may occur after its deadline. Gaps exclude later recovery sessions.';
 review.supervisorScenarioMetricsAtReport={scope:'All actual facade calls started within the immutable scenario report interval, across every authorized objective',from:report.startedAt,to:report.finishedAt,...scenarioMetrics};
 review.clientStructuredFailures=clientStructuredFailures;
 await writeFile(path.join(dir,'analysis.json'),JSON.stringify(review,null,2));records.push(review);
}
const summary={generatedAt:new Date().toISOString(),roots,records,byClient:{}};
for(const c of ['codex','copilot','agy']){const r=records.filter(x=>x.client===c),observed=r.filter(x=>x.workerAiCredits!==null),supervised=r.filter(x=>x.supervisorCredits!==null);summary.byClient[c]={samples:r.length,mechanicalPass:r.filter(x=>x.ok).length,meanSeconds:sum(r,'durationMs')/(r.length||1)/1000,meanWorkerCredits:observed.length?sum(observed,'workerAiCredits')/observed.length:null,meanSupervisorCredits:supervised.length?sum(supervised,'supervisorCredits')/supervised.length:null,observedSupervisorCreditSamples:supervised.length,contractAndOtherFacadeFailures:r.reduce((a,x)=>a+x.failures.length,0)}}
const dest=path.join(roots[0],'analysis-summary.json');await writeFile(dest,JSON.stringify(summary,null,2));console.log(JSON.stringify({dest,byClient:summary.byClient}));
