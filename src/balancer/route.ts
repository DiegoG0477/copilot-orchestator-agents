import {routeAvailabilityAdmitted} from './availability.js';
import {boundedAuditEligible,auditCandidateKey} from './audit-envelope.js';
import {effectiveQuota} from './quota.js';
import {createHash} from 'node:crypto';
import {modelFamily} from './family.js';
import type {BalancerConfig} from './config.js';
import type {Candidate, RouteRequest, RoutingDecision, RoutingState} from './types.js';
export const candidateKey=(c:Pick<Candidate,'providerId'|'modelId'>)=>`${c.providerId}:${c.modelId}`;
export const premiumRole=(r:RouteRequest)=>['default','planner','app_planner','deep','deep_coding','deep_architecture','advisor','advisor_deep','premium_probe'].includes(r.role.toLowerCase()) || (['validator','auditor'].includes(r.role.toLowerCase())&&r.riskClass==='critical');
export function expectedCredits(c:Candidate,r:RouteRequest,config:BalancerConfig):number|null {
  if(c.providerId!=='github')return null;
  if(!c.prices||r.predictedNextPromptTokens===null){const estimate=c.costPerAcceptance??r.creditCeiling;return typeof estimate==='number'&&Number.isFinite(estimate)&&estimate>=0?estimate:null;}
  const p=c.prices,long=p.aboveTokens!==undefined&&r.predictedNextPromptTokens>p.aboveTokens;
  const input=long?p.longInput:p.input,output=long?p.longOutput:p.output;
  if(!Number.isFinite(input)||!Number.isFinite(output)||input!<0||output!<0||!Number.isFinite(r.predictedNextPromptTokens)||r.predictedNextPromptTokens<0)return null;
  const cost=(r.predictedNextPromptTokens*input!+(r.expectedOutputTokens??r.predictedNextPromptTokens*config.context.expectedOutputRatio)*output!)/1e6;
  return Number.isFinite(cost)&&cost>=0?cost:null;
}
const creditReservation=(c:Candidate,r:RouteRequest,config:BalancerConfig)=>c.providerId==='github'?Math.max(Number.isFinite(r.creditCeiling)?r.creditCeiling!:30,expectedCredits(c,r,config)??0):0;
export function route(request:RouteRequest,state:RoutingState,config:BalancerConfig,now:number):RoutingDecision {
  const r=structuredClone(request),s=structuredClone(state),premium=premiumRole(r);
  const bias:RoutingDecision['bias']=premium?'COPILOT_ONLY':s.guard.level==='CRITICAL'?'GO_FIRST':s.mode==='PRIMARY'?'GO_FIRST':s.mode==='FALLBACK'?'COPILOT_FIRST':s.reserveGoActive&&s.guard.level!=='RESTRICT'?'COPILOT_FIRST':'GO_FIRST';
  const rejected:RoutingDecision['rejectedCandidates']=[];
  const finish=(selected:Candidate|null,reason:string):RoutingDecision=>{
    const body={request:r,snapshot:s,policySnapshot:structuredClone(config),at:now,bias,rejectedCandidates:rejected,selected,reason,expectedCredits:selected?expectedCredits(selected,r,config):null,reservedCredits:selected?creditReservation(selected,r,config):0};
    return {id:createHash('sha256').update(JSON.stringify(body)).digest('hex'),...body};
  };
  const lane=s.lanes[r.laneId];
  if(lane?.successorLaneId)return finish(null,'LANE_RETIRED');
  if(lane?.active)return finish(null,'LANE_ACTIVE');
  const lastFailure=s.laneFailures?.[r.laneId];
  if(lastFailure&&['transient','contract'].includes(lastFailure.failureClass)&&now<lastFailure.at+Math.min(30000,1000*2**Math.max(0,lastFailure.count-1)))return finish(null,'RETRY_BACKOFF');
  if(r.modelChanges>config.recovery.maxModelChanges||r.providerChanges>config.recovery.maxProviderChanges)return finish(null,'RECOVERY_CAP');
  const canaryBucket=parseInt(createHash('sha256').update(r.taskId).digest('hex').slice(0,8),16)%100;
  let eligible=s.candidates.filter(c=>{
    if(c.role!==r.role||c.variant!==r.variant)return false;
    if(r.allowedCandidates&&!r.allowedCandidates.includes(candidateKey(c))){rejected.push({providerId:c.providerId,modelId:c.modelId,reason:'PINNED_MODEL'});return false;}
    let reason:string|undefined;
    const provider=s.providers[c.providerId],circuit=s.models[candidateKey(c)];
    if(lane&&(lane.modelId!==c.modelId||lane.providerId!==c.providerId))reason='LANE_AFFINITY';
    else if(r.excludedFamilies?.includes(modelFamily(c.modelId,c.family)))reason='AUDITOR_INDEPENDENCE';
    else if(!routeAvailabilityAdmitted(c,r))reason='CATALOG_UNVERIFIED';
    else if(c.certification!=='FULL' && !(c.certification==='SHADOW'&&r.purpose==='benchmark') && !(c.certification==='LIMITED'&&r.limitedAssistance) && !(c.certification==='CANARY'&&!premium&&r.riskClass==='low'&&r.independentValidator&&canaryBucket<config.canary.pct&&s.canariesToday<config.canary.dailyCap))reason='CERTIFICATION_REQUIRED';
    else if(r.role==='auditor'&&r.purpose!=='benchmark'&&c.certification!=='FULL')reason='AUDITOR_FULL_REQUIRED';
    else if(!c.evidenceRefs.length)reason='CERTIFICATION_EVIDENCE_REQUIRED';
    else if(r.requires.tools&&c.capabilities.tools!==true || r.requires.vision&&c.capabilities.vision!==true)reason='CAPABILITY_UNVERIFIED';
    else if(c.providerId==='openadapter'&&r.role==='auditor'&&r.auditEvidenceHash&&s.auditGoDeferrals?.[r.taskId]?.evidenceHash===r.auditEvidenceHash)reason='AUDIT_GO_DEFERRED_FOR_EVIDENCE';
    else if(c.providerId==='openadapter'&&r.role==='auditor'&&!r.allowedAuditCandidates?.includes(auditCandidateKey(c)))reason='AUDIT_ROUTE_CERTIFICATE_REQUIRED';
    else if(c.providerId==='openadapter'&&r.role==='auditor'&&!boundedAuditEligible(c,r))reason='AUDIT_ENVELOPE_REQUIRED';
    else if(!boundedAuditEligible(c,r)&&(r.requires.context??r.predictedNextPromptTokens)!=null && (!Number.isFinite(c.capabilities.contextMax) || c.capabilities.contextMax!<Math.max(r.requires.context??0,r.predictedNextPromptTokens??0)))reason='CONTEXT_UNVERIFIED';
    else if(provider.credentialDisabled)reason='CREDENTIAL_DISABLED';
    else if(provider.blockedUntil!==null&&provider.blockedUntil>now)reason='PROVIDER_BLOCKED_UNTIL';
    else if(provider.circuit.state!=='closed'||circuit&&circuit.state!=='closed')reason='CIRCUIT_OPEN';
    else if(c.providerId==='openadapter'&&config.observedQuotas?.enabled&&(effectiveQuota(s.observedQuotas?.openadapter,now)?.remainingPct??100)<config.observedQuotas.minGoRemainingPct)reason='GO_OBSERVED_HEADROOM_RESERVE';
    else if(c.providerId==='openadapter'&&r.dataClass==='confidential'&&!r.confidentialGoOptIn)reason='DATA_CLASS_DENIED';
    else if(c.providerId==='openadapter'&&premium)reason='COPILOT_ONLY';
    else if(premium && !(r.role==='auditor'&&r.variant==='critical'&&c.certification==='FULL'&&c.admissionKind==='selected_incumbent') && !['claude-sonnet-5.5'].includes(c.modelId))reason='PREMIUM_MODEL_REQUIRED';
    else if(s.strict&&s.mode!=='HYBRID'&&c.providerId!==(s.mode==='PRIMARY'?'openadapter':'github'))reason='STRICT_PROVIDER';
    else if(s.mode==='PRIMARY'&&c.providerId==='github'&&(!r.copilotApproval||r.copilotApproval.taskId!==r.taskId||r.copilotApproval.expiresAt<=now||expectedCredits(c,r,config)===null||creditReservation(c,r,config)+(s.crossCreditsByTask?.[r.taskId]??0)>r.copilotApproval.maxCredits))reason='CROSS_PROVIDER_APPROVAL_REQUIRED';
    else if(c.providerId==='openadapter'&&!c.fallback)reason='FALLBACK_UNREGISTERED';
    if(reason){rejected.push({providerId:c.providerId,modelId:c.modelId,reason});return false;}return true;
  });
  const hasGo=eligible.some(c=>c.providerId==='openadapter'&&c.certification==='FULL');
  eligible=eligible.filter(c=>{
    const cost=expectedCredits(c,r,config);let reason:string|undefined;
    if(c.providerId==='github'){
      if(!premium&&s.guard.level==='CRITICAL')reason='COPILOT_CRITICAL';
      else if(!premium&&s.guard.level==='CONSERVE'&&(cost===null||cost>config.guard.conserveCostCeiling))reason='COPILOT_CONSERVE';
      else if(!premium&&s.guard.level==='RESTRICT'&&(hasGo||!r.essential))reason='COPILOT_PREMIUM_RESERVE';
      else if(s.guard.remainingCredits!==null&&(cost===null||s.guard.remainingCredits-s.reservedCredits<Math.max(config.guard.minLaunchCredits,creditReservation(c,r,config))))reason='COPILOT_LAUNCH_FLOOR';
    }
    if(reason){rejected.push({providerId:c.providerId,modelId:c.modelId,reason});return false;}return true;
  });
  const n=(x:number|null)=>x??Number.MAX_VALUE;
  const economicPreference=(c:Candidate)=>{
    if(c.providerId!=='github')return 0;
    const ranked=(ids:string[])=>{const i=ids.indexOf(c.modelId);return i<0?ids.length:i;};
    if(r.role==='mechanical')return ranked(['mai-code-1.1-flash','claude-haiku-5.5']);
    if(r.role!=='cheap')return 0;
    if(r.variant==='coupled'||r.variant==='configured')return ranked(['claude-haiku-5.5','gemini-3.8-flash','gemini-3.7-flash']);
    if(r.variant==='bounded'){
      const ids=r.predictedNextPromptTokens!==null&&r.predictedNextPromptTokens<=config.context.haikuSafeZoneTokens?['claude-haiku-5.5','mai-code-1.1-flash','gemini-3.8-flash']:['mai-code-1.1-flash','claude-haiku-5.5','gemini-3.8-flash'];
      const index=ids.indexOf(c.modelId);return index<0?ids.length:index;
    }
    return 0;
  };
  eligible.sort((a,b)=>{
    const preferred=bias==='GO_FIRST'?'openadapter':'github';
    return Number(b.providerId===preferred)-Number(a.providerId===preferred) || Number(b.certification==='FULL')-Number(a.certification==='FULL') || a.functionalRank-b.functionalRank || economicPreference(a)-economicPreference(b) || n(a.costPerAcceptance)-n(b.costPerAcceptance) || n(a.acceptanceP50Ms)-n(b.acceptanceP50Ms) || a.modelId.localeCompare(b.modelId,'en');
  });
  for(const c of eligible){
    const p=s.providers[c.providerId],pressured=s.guard.level==='RESTRICT'&&s.reserveGoActive;
    let reason:string|undefined;
    if(p.activeConcurrency>=(c.providerId==='openadapter'&&pressured?1:p.concurrencyLimit))reason='CONCURRENCY_CAP';
    else if(c.providerId==='openadapter'&&(s.goCallsByTask[r.taskId]??0)>=(pressured?config.go.pressuredTaskCallCap:config.go.taskCallCap))reason=pressured?'BUDGET_BOTH_PRESSURED':'GO_TASK_CALL_CAP';
    if(reason)rejected.push({providerId:c.providerId,modelId:c.modelId,reason});else return finish(c,'SELECTED');
  }
  return finish(null,premium?'PREMIUM_UNAVAILABLE':rejected.at(-1)?.reason??'NO_ELIGIBLE_MODEL');
}
