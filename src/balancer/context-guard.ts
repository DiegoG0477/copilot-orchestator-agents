import {loadBalancerConfig} from './config.js';
import {mutateBalancer,readBalancerStore} from './state.js';
export interface ContextBoundary {
 laneId:string;at:number;modelId:string;currentTokens:number|null;tokenLimit:number|null;
 incomingTokensEstimate:number;reserveTokens:number;predictedNextPromptTokens:number|null;
 safeZoneTokens:number;source:'sdk.metadata.contextInfo'|'unavailable';blocked:boolean;
 reason:'CONTEXT_ROLLOVER_REQUIRED'|'CONTEXT_OBSERVATION_REQUIRED'|'WITHIN_SAFE_ZONE';
}
export class ContextBoundaryError extends Error {
 constructor(public boundary:ContextBoundary){super(`${boundary.reason}: preserve this task and checkpoint; renew the idle bounded lane before another dispatch`);this.name='ContextBoundaryError';}
}
export function contextBoundary(input:{laneId:string;modelId:string;currentTokens:number|null;tokenLimit?:number|null;prompt:string;reserveTokens:number;safeZoneTokens:number;existing:boolean;at?:number}):ContextBoundary{
 const incomingTokensEstimate=Math.ceil(Buffer.byteLength(input.prompt)/3);
 const known=Number.isFinite(input.currentTokens)&&input.currentTokens!==null&&input.currentTokens>=0;
 const currentTokens=known?input.currentTokens:null;
 const predictedNextPromptTokens=currentTokens===null?null:currentTokens+incomingTokensEstimate+input.reserveTokens;
 const reason=currentTokens===null&&input.existing?'CONTEXT_OBSERVATION_REQUIRED':(predictedNextPromptTokens??incomingTokensEstimate+input.reserveTokens)>input.safeZoneTokens?'CONTEXT_ROLLOVER_REQUIRED':'WITHIN_SAFE_ZONE';
 return {laneId:input.laneId,at:input.at??Date.now(),modelId:input.modelId,currentTokens,tokenLimit:input.tokenLimit??null,incomingTokensEstimate,reserveTokens:input.reserveTokens,predictedNextPromptTokens,safeZoneTokens:input.safeZoneTokens,source:known?'sdk.metadata.contextInfo':'unavailable',blocked:reason!=='WITHIN_SAFE_ZONE',reason};
}
async function contextInfo(session:any){
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return (await Promise.race([session.rpc.metadata.contextInfo({promptTokenLimit:0,outputTokenLimit:0}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('CONTEXT_METADATA_TIMEOUT')),5000);})]) as any)?.contextInfo??null;}
 catch{return null;}finally{if(timer)clearTimeout(timer);}
}
export async function checkContextDispatch(session:any,prompt:string,existing=true){
 const store=await readBalancerStore(),lane=store.state.lanes[session.sessionId];
 if(!lane||lane.providerId!=='github'||lane.modelId!=='claude-haiku-5.5')return null;
 const decision=store.decisions.find(d=>d.id===lane.decisionId);
 if(decision?.request.role!=='cheap'||decision.request.variant!=='bounded')return null;
 if(lane.successorLaneId)throw Error('LANE_OWNED_OR_RETIRED');
 const config=await loadBalancerConfig(),observed=await contextInfo(session);
 const info=observed?.modelName&&observed.modelName!==lane.modelId?null:observed;
 const priceThreshold=decision.selected?.prices?.aboveTokens;
 const safeZoneTokens=Math.min(config.context.haikuSafeZoneTokens,typeof priceThreshold==='number'&&priceThreshold>0?Math.floor(priceThreshold*.85):Infinity);
 const boundary=contextBoundary({laneId:lane.laneId,modelId:lane.modelId,currentTokens:info?.totalTokens??null,tokenLimit:info?.limit??null,prompt,reserveTokens:config.context.toolOutputReserve,safeZoneTokens,existing:existing||!!store.state.contextBoundaries?.[lane.laneId]});
 await mutateBalancer(s=>{s.state.contextBoundaries??={};s.state.contextBoundaries[lane.laneId]=boundary;});
 return boundary;
}
