import type {BalancerConfig} from './config.js';
import type {Candidate,RouteRequest} from './types.js';
import {premiumRole} from './route.js';
export function recoveryPlan(input:{request:RouteRequest;failureClass:string;sameModelFailures:number;executorStopped:boolean;checkpointId:string|null;source:Candidate;target:Candidate|null;recoveryCredits:number;sonnetExpectedCredits:number|null},config:BalancerConfig){
  const {request:r,source,target}=input;
  if(!input.executorStopped)return {action:'STOP',reason:'LANE_EXECUTOR_STILL_ALIVE'} as const;
  if(input.failureClass==='sdk')return {action:'STOP',reason:'SHARED_SDK_UNAVAILABLE'} as const;
  if(input.sonnetExpectedCredits!==null&&input.recoveryCredits>=input.sonnetExpectedCredits)return {action:'ADVISOR',reason:'RECOVERY_COST_CEILING'} as const;
  const retries=input.failureClass==='contract'?config.recovery.contractRetries:config.recovery.transientRetries;
  if(['contract','transient'].includes(input.failureClass)&&input.sameModelFailures<=retries)return {action:'RETRY_SAME',reason:'BOUNDED_RETRY',backoffMultiplier:2**Math.max(0,input.sameModelFailures-1)} as const;
  if(!input.checkpointId)return {action:'STOP',reason:'CHECKPOINT_REQUIRED'} as const;
  if(!target||target.certification!=='FULL'||target.role!==source.role||target.variant!==source.variant)return {action:'STOP',reason:'FULL_FALLBACK_REQUIRED'} as const;
  if(r.modelChanges>=config.recovery.maxModelChanges)return {action:'STOP',reason:'MODEL_CHANGE_CAP'} as const;
  if(source.providerId!==target.providerId){
    if(premiumRole(r))return {action:'STOP',reason:'PREMIUM_UNAVAILABLE'} as const;
    if(r.providerChanges>=config.recovery.maxProviderChanges)return {action:'STOP',reason:'PROVIDER_CHANGE_CAP'} as const;
    if(source.fallback?.level!=='FULL'||source.fallback.modelId!==target.modelId||source.fallback.providerId!==target.providerId)return {action:'STOP',reason:'CROSS_FALLBACK_NOT_CERTIFIED'} as const;
  }
  return {action:'ROUTE_FROM_CHECKPOINT',reason:'CERTIFIED_RECOVERY',checkpointId:input.checkpointId,requiresRoutingPolicy:true} as const;
}
