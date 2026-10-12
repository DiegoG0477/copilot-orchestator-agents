import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {withStateLock} from '../state-lock.js';
import {balancerDirectory,loadBalancerConfig,type BalancerConfig} from './config.js';
import {closedCircuit} from './breakers.js';
import {route} from './route.js';
import {currentSupervisorReserve} from './quota.js';
import {recoveryPlan} from './recovery.js';
import {expectedCredits} from './route.js';
import type {AttemptRecord,QuotaObservation,RouteRequest,RoutingDecision,RoutingState} from './types.js';
export interface BalancerStore {quotaRefreshAfter?:number;quotaRefreshStatus?:{at:number;codex:string;antigravity:string};version:1;state:RoutingState;decisions:RoutingDecision[];attempts:AttemptRecord[];supervisor:QuotaObservation|null}
export function initialStore(c:BalancerConfig):BalancerStore {
  const provider=(concurrencyLimit:number)=>({circuit:closedCircuit(),blockedUntil:null,credentialDisabled:false,concurrencyLimit,activeConcurrency:0,successes:0});
  return {version:1,state:{mode:c.mode,strict:c.strict,guard:{level:'NORMAL',remainingCredits:null,remainingPct:null,runwayRatio:null,periodStart:null},reserveGoActive:false,providers:{github:provider(4),openadapter:provider(c.go.concurrency[c.mode])},models:{},candidates:[],lanes:{},goCallsByTask:{},reservedCredits:0,canariesToday:0,nextFencingToken:1},decisions:[],attempts:[],supervisor:null};
}
export async function readBalancerStore():Promise<BalancerStore>{
  try {const parsed=JSON.parse(await readFile(path.join(balancerDirectory(),'balancer-state.json'),'utf8'));if(parsed.version!==1)throw Error('BALANCER_STATE_VERSION');return parsed;}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;return initialStore(await loadBalancerConfig());}
}
export async function mutateBalancer<T>(operation:(store:BalancerStore,config:BalancerConfig)=>T|Promise<T>):Promise<T>{
  const dir=balancerDirectory();await mkdir(dir,{recursive:true,mode:0o700});
  return withStateLock(dir,'balancer',async()=>{
    const config=await loadBalancerConfig(),store=await readBalancerStore();
    const result=await operation(store,config),temporary=path.join(dir,`.balancer-${randomUUID()}.tmp`);
    await writeFile(temporary,JSON.stringify(store,null,2),{mode:0o600,flag:'wx'});
    await rename(temporary,path.join(dir,'balancer-state.json'));return result;
  });
}
export async function reserveRoute(request:RouteRequest,ownerId:string,now=Date.now()){
  return mutateBalancer((store,config)=>{
    store.state.reserveGoActive=currentSupervisorReserve(store,now,config);
    const day=Math.floor(now/86400000);
    if(store.state.canaryDay!==day){store.state.canaryDay=day;store.state.canariesToday=0;}
    const decision=route(request,store.state,config,now);store.decisions.push(decision);
    if(!decision.selected)return {decision,lease:null};
    const c=decision.selected,s=store.state;
    const lease={taskId:request.taskId,laneId:request.laneId,providerId:c.providerId,modelId:c.modelId,fencingToken:s.nextFencingToken++,ownerId,active:true,decisionId:decision.id};
    s.lanes[request.laneId]=lease;s.providers[c.providerId].activeConcurrency++;
    s.reservedCredits+=decision.reservedCredits??decision.expectedCredits??0;
    if(c.providerId==='github'&&s.mode==='PRIMARY'){s.crossCreditsByTask??={};s.crossCreditsByTask[request.taskId]=(s.crossCreditsByTask[request.taskId]??0)+(decision.reservedCredits??decision.expectedCredits??0);}
    if(c.providerId==='openadapter')s.goCallsByTask[request.taskId]=(s.goCallsByTask[request.taskId]??0)+1;
    if(c.certification==='CANARY')s.canariesToday++;
    return {decision,lease};
  });
}
/** Atomically retire the source at a frozen checkpoint and reserve its successor. */
export async function reserveRollover(request:RouteRequest,sourceLaneId:string,checkpointId:string,ownerId:string,now=Date.now()){
  return mutateBalancer((store,config)=>{
    store.state.reserveGoActive=currentSupervisorReserve(store,now,config);
    const s=store.state,source=s.lanes[sourceLaneId];
    if(!source||source.taskId!==request.taskId||source.active||source.successorLaneId||s.lanes[request.laneId])throw Error('ROLLOVER_SOURCE_NOT_EXCLUSIVE');
    const prior=store.decisions.find(d=>d.id===source.decisionId);if(!prior?.selected)throw Error('ROLLOVER_SOURCE_DECISION_REQUIRED');
    const failure=s.laneFailures?.[sourceLaneId],r={...request,attempt:prior.request.attempt+1,recoveryCount:prior.request.recoveryCount,modelChanges:prior.request.modelChanges,providerChanges:prior.request.providerChanges};
    const retryLimit=failure?.failureClass==='contract'?config.recovery.contractRetries:config.recovery.transientRetries;
    const recover=!!failure&&(failure.count>retryLimit||['quota','burst','rate_limit_unknown','credential','catalog'].includes(failure.failureClass));
    const boundary=s.contextBoundaries?.[sourceLaneId];
    const contextMigration=!recover&&source.providerId==='github'&&source.modelId==='claude-haiku-5.5'&&prior.request.role==='cheap'&&prior.request.variant==='bounded'&&request.role==='cheap'&&request.variant==='bounded'&&boundary?.blocked&&boundary.reason==='CONTEXT_ROLLOVER_REQUIRED'&&boundary.currentTokens!==null&&boundary.predictedNextPromptTokens!==null&&boundary.predictedNextPromptTokens>boundary.safeZoneTokens;
    let decision:RoutingDecision;
    if(contextMigration){
      if(!checkpointId)throw Error('ROLLOVER_CHECKPOINT_REQUIRED');
      const target='github:mai-code-1.1-flash';
      if(prior.request.allowedCandidates&&!prior.request.allowedCandidates.includes(target)||r.allowedCandidates&&!r.allowedCandidates.includes(target))throw Error('CONTEXT_ROLLOVER_MODEL_PINNED');
      r.allowedCandidates=[target];r.modelChanges++;
      r.contextMigration={sourceLaneId,checkpointId,observedAt:boundary.at,sourcePredictedTokens:boundary.predictedNextPromptTokens!};
      const scoped=structuredClone(s);scoped.candidates=scoped.candidates.filter(c=>c.certification==='FULL');
      decision=route(r,scoped,config,now);
    }else if(recover){
      if(!checkpointId||['unknown','sdk','functional'].includes(failure!.failureClass))throw Error('RECOVERY_REQUIRES_DIAGNOSIS');
      const scoped=structuredClone(s);
      scoped.candidates=scoped.candidates.filter(c=>c.certification==='FULL'&&(c.providerId!==source.providerId||c.modelId!==source.modelId)&&(c.providerId===source.providerId||prior.selected!.fallback?.level==='FULL'&&prior.selected!.fallback.providerId===c.providerId&&prior.selected!.fallback.modelId===c.modelId));
      r.modelChanges++;r.recoveryCount++;
      decision=route(r,scoped,config,now);
      if(decision.selected&&decision.selected.providerId!==source.providerId){r.providerChanges++;decision=route(r,scoped,config,now);}
    }else{
      const scoped=structuredClone(s);scoped.lanes[r.laneId]={...source,laneId:r.laneId,active:false};
      decision=route(r,scoped,config,now);
    }
    store.decisions.push(decision);if(!decision.selected)return {decision,lease:null};
    if(recover){
      const sonnet=s.candidates.find(c=>c.providerId==='github'&&c.modelId==='claude-sonnet-5.5');
      const plan=recoveryPlan({request:{...r,modelChanges:r.modelChanges-1,providerChanges:prior.request.providerChanges},failureClass:failure!.failureClass,sameModelFailures:failure!.count,executorStopped:true,checkpointId,source:prior.selected,target:decision.selected,recoveryCredits:store.attempts.filter(a=>a.taskId===r.taskId&&a.attempt>1).reduce((n,a)=>n+(a.copilotCreditsObserved??0),0),sonnetExpectedCredits:sonnet?expectedCredits(sonnet,r,config):null},config);
      if(plan.action!=='ROUTE_FROM_CHECKPOINT')throw Error(`RECOVERY_${plan.action}: ${plan.reason}`);
    }
    const c=decision.selected,lease={taskId:r.taskId,laneId:r.laneId,providerId:c.providerId,modelId:c.modelId,fencingToken:s.nextFencingToken++,ownerId,active:true,decisionId:decision.id};
    source.successorLaneId=r.laneId;s.lanes[r.laneId]=lease;s.providers[c.providerId].activeConcurrency++;s.reservedCredits+=decision.reservedCredits??decision.expectedCredits??0;
    if(c.providerId==='github'&&s.mode==='PRIMARY'){s.crossCreditsByTask??={};s.crossCreditsByTask[r.taskId]=(s.crossCreditsByTask[r.taskId]??0)+(decision.reservedCredits??decision.expectedCredits??0);}
    if(c.providerId==='openadapter')s.goCallsByTask[r.taskId]=(s.goCallsByTask[r.taskId]??0)+1;
    s.healthEvents=[...(s.healthEvents??[]),{at:now,provider:c.providerId,modelId:c.modelId,event:`rollover_checkpoint:${checkpointId}`}].slice(-1000);
    return {decision,lease};
  });
}
export async function cancelUnstartedRoute(laneId:string,ownerId:string,fencingToken:number){
  await releaseRoute(laneId,ownerId,fencingToken,true);
  await mutateBalancer(store=>{const lane=store.state.lanes[laneId];if(lane?.fencingToken!==fencingToken||lane.active)throw Error('LANE_FENCE_MISMATCH');for(const source of Object.values(store.state.lanes))if(source.successorLaneId===laneId)delete source.successorLaneId;});
}
export async function releaseRoute(laneId:string,ownerId:string,fencingToken:number,executorStopped:boolean){
  if(!executorStopped)throw Error('LANE_EXECUTOR_STILL_ALIVE');
  return mutateBalancer(store=>{
    const lease=store.state.lanes[laneId];
    if(!lease||lease.ownerId!==ownerId||lease.fencingToken!==fencingToken)throw Error('LANE_FENCE_MISMATCH');
    if(!lease.active)return;
    const decision=store.decisions.find(d=>d.id===lease.decisionId)!;
    lease.active=false;store.state.providers[lease.providerId].activeConcurrency--;
    for(const [id,wire]of Object.entries(store.state.wireRequests??{}))if(wire.laneId===laneId&&wire.fencingToken===fencingToken)delete store.state.wireRequests![id];
    store.state.wireConcurrency=Object.keys(store.state.wireRequests??{}).length;
    store.state.reservedCredits=Math.max(0,store.state.reservedCredits-(decision.reservedCredits??decision.expectedCredits??0));
  });
}
export function explainDecisions(store:BalancerStore,taskId:string,config:BalancerConfig){
  return store.decisions.filter(d=>d.request.taskId===taskId).map(d=>({decision:d,reproducible:route(d.request,d.snapshot,d.policySnapshot??config,d.at).id===d.id}));
}
