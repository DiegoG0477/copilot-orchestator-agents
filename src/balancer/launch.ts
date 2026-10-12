import {refreshObservedQuotas} from './quota-refresh.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {balancerDirectory} from './config.js';
import {loadModelProfiles} from '../models.js';
import {launchContext} from './launch-context.js';
import {readBalancerStore,reserveRoute,reserveRollover,mutateBalancer} from './state.js';
import {listWorkers,loadTask,upsertWorker,loadSprint} from '../state.js';
import type {RouteRequest} from './types.js';
import {modelFamily} from './family.js';
import {loadShadow,stageShadow,shadowFingerprint} from '../shadow.js';
export const runtimeRouteOwner=`runtime-${process.pid}-${randomUUID()}`;
const operationRoles:Record<string,string>={spawn_scout:'scout',spawn_validator:'validator',spawn_writer:'writer',spawn_premium_probe:'premium_probe',run_sparse_supervision:'advisor',technical_advisor:'advisor',audit_candidate:'auditor'};
export function catalogAvailability(entry:any,lastSuccessfulCallAt?:number,now=Date.now()){
  if(entry)return entry.policy?.state==='disabled'||entry.available===false||entry.isAvailable===false?'unavailable' as const:'available' as const;
  return lastSuccessfulCallAt!==undefined&&lastSuccessfulCallAt<=now&&now-lastSuccessfulCallAt<300000?'available' as const:'unknown' as const;
}
export async function recordCopilotModelSuccess(modelId:string,now=Date.now()){
  await mutateBalancer(store=>{for(const c of store.state.candidates)if(c.providerId==='github'&&c.modelId===modelId){c.lastSuccessfulCallAt=now;c.availability='available';}});
}
export async function refreshCopilotCatalog(catalog:any[]){
  await mutateBalancer(store=>{for(const c of store.state.candidates){
    if(c.providerId!=='github')continue;
    const live=catalog.find(m=>m.id===c.modelId);
    c.availability=catalogAvailability(live,c.lastSuccessfulCallAt);
    c.catalogObservation=!live?'omitted':c.availability==='unavailable'?'denied':'present';
    if(!live||c.availability!=='available')continue;
    c.availability='available';const supports=live.capabilities?.supports??{},p=live.billing?.tokenPrices;
    c.capabilities={tools:supports.tool_calls??null,vision:supports.vision??null,contextMax:live.capabilities?.limits?.max_context_window_tokens??null};
    c.prices=p?.batchSize===1000000?{input:p.inputPrice,output:p.outputPrice,cacheRead:p.cacheReadPrice??null,cacheWrite:p.cacheWritePrice??null,aboveTokens:p.contextMax,longInput:p.longContext?.inputPrice,longOutput:p.longContext?.outputPrice}:undefined;
  }});
}
/** Runs before SDK creation. All actual candidates come from approved local evidence. */
export async function selectSessionLaunch(sessionId:string|undefined,model:string|undefined,toolsRequired:boolean,catalog:any[]=[],creditCeiling?:number){
  if(!sessionId||!model)return null;
  const context=launchContext.getStore();if(!context)return null;
  await refreshObservedQuotas();
  const store=await readBalancerStore();
  const existing=store.state.lanes[sessionId];
  if(existing){if(existing.successorLaneId||existing.active&&existing.ownerId!==runtimeRouteOwner)throw Error('LANE_OWNED_OR_RETIRED');return existing;}
  const workers=await listWorkers(context.workspace);
  const worker=workers.find(w=>w.sessionId===sessionId),source=workers.find(w=>w.sessionId===context.sourceSessionId);
  const taskId=worker?.taskId??context.taskId??source?.taskId;if(!taskId)return null;
  const task=await loadTask(context.workspace,taskId);if(!task)throw Error('ROUTING_TASK_REQUIRED');
  const serviceRole=sessionId.startsWith('amber-')?'auto_reviewer':sessionId.startsWith('vision-')?'vision':sessionId.startsWith('utility-')?'writer':sessionId.startsWith('style-')?'scout':undefined;
  const role=serviceRole??context.profile??worker?.profile??source?.profile??operationRoles[context.operation];
  if(!role)throw Error('ROUTING_ROLE_REQUIRED');
  const variant=serviceRole?'configured':context.variant??worker?.cheapRouting?.requestedVariant??source?.cheapRouting?.requestedVariant??'configured';
  const critical=role.startsWith('deep')||['validator','auditor'].includes(role)&&workers.some(w=>w.taskId===taskId&&w.role==='implementation'&&w.profile?.startsWith('deep'));
  if(critical&&['validator','auditor'].includes(role))model='claude-sonnet-5.5';
  const profiles=await loadModelProfiles();
  const variantPolicy=profiles.cheapVariants?.[variant as 'bounded'|'coupled'];
  const pinned=profiles.profiles[role]?.pinned===true||worker?.cheapRouting?.basis==='explicit_model_override'||variantPolicy&&variantPolicy.source!=='preset';
  const policyModels=pinned?[model]:role==='cheap'&&['bounded','coupled','configured'].includes(variant)?[model,'claude-haiku-5.5',...(variant==='bounded'?['mai-code-1.1-flash']:[]),'gemini-3.8-flash','gemini-3.7-flash']:role==='mechanical'?[model,'mai-code-1.1-flash','claude-haiku-5.5']:[model];
  let hasLive=false;
  for(const model of [...new Set(policyModels)]){
  const live=catalog.find(c=>c.id===model&&c.policy?.state!=='disabled'&&c.available!==false&&c.isAvailable!==false);
  hasLive ||= Boolean(live);
  // Preserve the incumbent's existing profile admission. This is explicitly
  // provenance from the existing server policy, not a new benchmark claim.
  if(live){
    const p=live.billing?.tokenPrices,supports=live.capabilities?.supports??{};
    await mutateBalancer(s=>{
      const old=s.state.candidates.find(c=>c.providerId==='github'&&c.modelId===model&&c.role===role&&c.variant===variant);
      const observed={availability:'available' as const,family:modelFamily(model,live.capabilities?.family),capabilities:{tools:typeof supports.tool_calls==='boolean'?supports.tool_calls:null,vision:typeof supports.vision==='boolean'?supports.vision:null,contextMax:live.capabilities?.limits?.max_context_window_tokens??null},prices:p&&p.batchSize===1000000?{input:p.inputPrice,output:p.outputPrice,cacheRead:p.cacheReadPrice??null,cacheWrite:p.cacheWritePrice??null,aboveTokens:p.contextMax,longInput:p.longContext?.inputPrice,longOutput:p.longContext?.outputPrice}:undefined};
      if(old){Object.assign(old,observed);return;}
      s.state.candidates.push({providerId:'github',modelId:model,infrastructure:'github',...observed,role,variant,certification:role==='coding_strong'?'UNTESTED':'FULL',evidenceRefs:[`existing-server-profile:${role}:${model}`],functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null});
    });
  }
  else if(catalog.length)await mutateBalancer(s=>{for(const c of s.state.candidates)if(c.providerId==='github'&&c.modelId===model)c.availability=catalogAvailability(catalog.find(entry=>entry.id===model),c.lastSuccessfulCallAt);});
  }
  if(!hasLive&&!store.state.candidates.some(c=>c.role===role&&c.variant===variant))throw Error('CATALOG_UNVERIFIED: no eligible incumbent or certified alternative');
  const inherited=source&&!serviceRole?store.state.lanes[source.sessionId]:null;
  if(inherited?.active)throw Error('LANE_EXECUTOR_STILL_ALIVE: reconcile source before rollover');
  const lowRisk=role==='mechanical'&&task.acceptanceCriteria.length>0&&task.executionPolicy?.runTests!==false;
  const request:RouteRequest={...(pinned?{allowedCandidates:[`github:${model}`]}:{}),taskId,laneId:sessionId,role,variant,riskClass:critical?'critical':lowRisk?'low':'medium',independentValidator:lowRisk,dataClass:'confidential',predictedNextPromptTokens:context.predictedNextPromptTokens??null,creditCeiling,requires:{tools:toolsRequired,vision:role==='vision'},attempt:1,recoveryCount:0,modelChanges:0,providerChanges:0,purpose:process.env.ORCHESTRATOR_BENCHMARK==='1'?'benchmark':'production'};
  if(role==='validator'){
    const canaries=workers.filter(w=>w.taskId===taskId&&w.role==='implementation'&&store.decisions.some(d=>d.request.laneId===w.sessionId&&d.selected?.certification==='CANARY'));
    request.excludedFamilies=canaries.map(w=>modelFamily(w.model,store.state.candidates.find(c=>c.modelId===w.model&&c.providerId===(w.providerId??'github'))?.family));
  }
  const approval=(await loadSprint(context.workspace))?.pendingDecisions?.find(d=>d.taskId===taskId&&d.status==='resolved'&&d.freshUserReplyConfirmed&&d.resolutionCode==='allow_copilot_fallback'&&(d.requirementVersion??1)===(task.requirementVersion||1));
  if(approval){try{const a=JSON.parse(approval.answer??'');if(Number.isFinite(a.maxCredits)&&a.maxCredits>0&&Number.isFinite(Date.parse(a.expiresAt)))request.copilotApproval={taskId,maxCredits:a.maxCredits,expiresAt:Date.parse(a.expiresAt)};}catch{/* A malformed answer grants no authority. */}}
  // Project privacy must be explicit before sending repository data to another provider.
  const project=(task as any).providerPolicy;
  if(project&&['public','internal','confidential'].includes(project.dataClass)){request.dataClass=project.dataClass;request.confidentialGoOptIn=project.confidentialGoOptIn===true;}
  if(!project&&task.repo){
    try{const projects=JSON.parse(await readFile(path.join(balancerDirectory(),'projects.json'),'utf8'));const p=projects[task.repo];if(p&&['public','internal','confidential'].includes(p.dataClass)){request.dataClass=p.dataClass;request.confidentialGoOptIn=p.confidentialGoOptIn===true;}}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
  let checkpointId:string|undefined;
  if(inherited){
    const shadow=await loadShadow(context.workspace,inherited.laneId);if(!shadow||shadow.requirementVersion!==(task.requirementVersion||1))throw Error('ROLLOVER_CHECKPOINT_REQUIRED');
    const checkpoint=await stageShadow(context.workspace,shadow);checkpointId=checkpoint.artifactId;
    const target=await loadShadow(context.workspace,sessionId);
    if(!target||await shadowFingerprint(target.root)!==checkpoint.fingerprint)throw Error('ROLLOVER_CANDIDATE_NOT_PRESERVED');
  }
  const result=inherited?await reserveRollover(request,inherited.laneId,checkpointId!,runtimeRouteOwner):await reserveRoute(request,runtimeRouteOwner);
  if(!result.lease)throw Error(`ROUTING_DEFERRED: ${result.decision.reason}; decision=${result.decision.id}`);
  if(worker)await upsertWorker(context.workspace,{...worker,model:result.lease.modelId,providerId:result.lease.providerId,routingDecisionId:result.decision.id});
  return result.lease;
}
