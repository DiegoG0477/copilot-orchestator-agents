import {mutateBalancer,readBalancerStore} from './state.js';
import {currentSupervisorReserve} from './quota.js';
import {productionBurn,computeGuard} from './guard.js';
import {observeSuccess,observeFailure} from './breakers.js';
import type {AttemptRecord} from './types.js';
import {shouldDemote} from './certify.js';
import {auditInfrastructure} from './audit-envelope.js';
export async function recordTaskAcceptance(taskId:string,sessionId:string,evidenceId:string){
  if(!(await readBalancerStore()).state.lanes[sessionId])return;
  await mutateBalancer((store,config)=>{
    const successful=store.attempts.filter(r=>r.taskId===taskId&&r.laneId===sessionId&&r.outcome==='deferred');
    for(const r of successful){r.outcome=r===successful.at(-1)?'accepted':'repaired';r.acceptanceEvidence=evidenceId;}
    for(const c of store.state.candidates)if(c.certification==='FULL'&&c.certifiedFirstPass!==undefined&&shouldDemote(store.attempts,c,c.certifiedFirstPass,config))c.certification='DEMOTED';
  });
}
const observedNumber=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
export async function recordBalancedRun(value:Record<string,any>){
  if(!value.sessionId||!value.telemetry)return;
  if(!(await readBalancerStore()).state.lanes[value.sessionId])return;
  await mutateBalancer((store,config)=>{
    const lane=store.state.lanes[value.sessionId];if(!lane)return;
    const decision=store.decisions.find(d=>d.id===lane.decisionId);if(!decision)return;
    if(store.attempts.some(a=>a.runId===value.runId))return;
    const r=decision.request,t=value.telemetry,u=t.usage??{};
    const attempt:AttemptRecord={runId:value.runId,taskId:r.taskId,laneId:r.laneId,attempt:r.attempt,purpose:value.purpose==='benchmark'?'benchmark':r.purpose,provider:lane.providerId,modelId:lane.modelId,infrastructure:decision.selected?.infrastructure??null,servedVariant:null,role:r.role,variant:r.variant,riskClass:r.riskClass,dataClass:r.dataClass,mode:decision.snapshot.mode,strict:decision.snapshot.strict,guardLevel:decision.snapshot.guard.level,reserveGoActive:decision.snapshot.reserveGoActive,tokensIn:observedNumber(u.inputTokens),tokensOut:observedNumber(u.outputTokens),tokensCacheRead:observedNumber(u.cacheReadTokens),tokensCacheWrite:observedNumber(u.cacheWriteTokens),copilotCreditsObserved:lane.providerId==='github'&&u.creditsObserved?observedNumber(u.aiCredits):null,goRequests:lane.providerId==='openadapter'?store.state.wireCallsByLease?.[String(lane.fencingToken)]??null:null,confidence:lane.providerId==='github'&&!u.creditsObserved?'unknown':'observed',ttftMs:observedNumber(u.averageTimeToFirstTokenMs),e2eMs:observedNumber(t.durationMs)??0,toolCalls:t.tools?.total??0,toolFailures:t.tools?.failures??0,contractFailures:t.tools?.contractFailures??0,outcome:value.error?'failed':'deferred',routingDecisionId:decision.id,at:Date.now()};
    if(lane.providerId==='openadapter'&&r.role==='auditor'){
      const receipt=store.state.auditWireReceipts?.find(x=>x.laneId===lane.laneId&&x.fencingToken===lane.fencingToken);
      attempt.infrastructure=receipt?.routeProvider&&receipt.routeModel?auditInfrastructure({routeProvider:receipt.routeProvider,routeModel:receipt.routeModel}):null;
      attempt.servedVariant=receipt?.routeModel??null;
      attempt.tokensIn=observedNumber(receipt?.usage?.prompt_tokens);attempt.tokensOut=observedNumber(receipt?.usage?.completion_tokens);
      attempt.confidence=receipt?.usage?'observed':'unknown';
    }
    // A completed model call is not acceptance. Validator owns acceptance evidence.
    if(!value.error){observeSuccess(store.state,lane.providerId,lane.modelId,attempt.at,config);delete store.state.laneFailures?.[lane.laneId];}
    store.attempts.push(attempt);
    store.state.reserveGoActive=currentSupervisorReserve(store,attempt.at,config);
    // Actual wire requests debit the Go cap before forwarding, including SDK-internal tool rounds.
  });
}
export function observedModelDenial(error:any,modelId:string){
 const exact=`Model "${modelId}" is not available`,message=error?.message;
 return typeof message==='string'&&(message===exact||message.endsWith(': '+exact));
}
export async function recordProviderFailure(sessionId:string,error:any){
  await mutateBalancer((store,config)=>{
    const lane=store.state.lanes[sessionId];if(!lane)return;
    // No provider response body or exception message is persisted: these may contain credentials/prompts.
    const at=Date.now(),failure=observeFailure(store.state,lane.providerId,lane.modelId,{status:typeof error?.status==='number'?error.status:observedModelDenial(error,lane.modelId)?403:undefined,retryAfter:typeof error?.retryAfter==='string'?error.retryAfter:null,kind:error?.code==='ETIMEDOUT'?'timeout':undefined},at,config);
    store.state.laneFailures??={};
    const previous=store.state.laneFailures[sessionId];
    // The bridge's direct HTTP observation is stronger than an opaque SDK error.
    if(failure.failureClass!=='unknown'||!previous)store.state.laneFailures[sessionId]={failureClass:failure.failureClass,count:(previous?.count??0)+1,at};
  });
}
export function parseOfficialCreditQuota(payload:any){
  // Request-count quotas are not silently converted to AI credits.
  const q=payload?.quotaSnapshots?.ai_credits;
  if(!q||q.isUnlimitedEntitlement||!Number.isFinite(q.entitlementRequests)||!Number.isFinite(q.usedRequests)||q.entitlementRequests<=0)return null;
  const date=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
  return {remainingCredits:Math.max(0,q.entitlementRequests-q.usedRequests),includedCredits:q.entitlementRequests,periodStart:date(q.periodStart),periodEnd:date(q.resetDate)};
}
export async function recordOfficialQuota(quota:{remainingCredits:number;includedCredits:number;periodStart:number|null;periodEnd:number|null}|null,now=Date.now()){
  await mutateBalancer((store,config)=>{
    const burn=productionBurn(store.attempts,now,config.guard.burnHalfLifeDays);
    store.state.guard=computeGuard(quota?{...quota,...burn}:null,store.state.guard,now,config);
  });
}
