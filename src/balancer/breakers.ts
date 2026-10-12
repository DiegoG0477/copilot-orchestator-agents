import type {BalancerConfig} from './config.js';
import type {Circuit, ProviderId, RoutingState} from './types.js';
export const closedCircuit=():Circuit=>({state:'closed',failures:[],consecutive:0});
export function retryAfterMilliseconds(value:string|null,now:number):number|null {
  if(value===null)return null;
  if(/^\d+(\.\d+)?$/.test(value.trim()))return Number(value)*1000;
  const date=Date.parse(value);return Number.isFinite(date)?Math.max(0,date-now):null;
}
export function classifyFailure(input:{status?:number;retryAfter?:string|null;quotaExplicit?:boolean;kind?:'sdk'|'timeout'|'contract'|'functional'},now:number,config:BalancerConfig){
  const delay=retryAfterMilliseconds(input.retryAfter??null,now);
  if(input.kind==='sdk')return {failureClass:'sdk',attributedTo:'sdk',retries:0,delay:null} as const;
  if(input.status===401)return {failureClass:'credential',attributedTo:'provider',retries:0,delay:null} as const;
  if(input.status===403||input.status===404)return {failureClass:'catalog',attributedTo:'provider',retries:0,delay:null} as const;
  if(input.status===429)return {failureClass:input.quotaExplicit||delay!==null&&delay>config.go.burstMaxSeconds*1000?'quota':delay!==null?'burst':'rate_limit_unknown',attributedTo:'provider',retries:0,delay} as const;
  if(input.kind==='contract')return {failureClass:'contract',attributedTo:'model',retries:config.recovery.contractRetries,delay:null} as const;
  if(input.kind==='functional')return {failureClass:'functional',attributedTo:'model',retries:0,delay:null} as const;
  if(input.kind==='timeout'||input.status!==undefined&&input.status>=500)return {failureClass:'transient',attributedTo:'model',retries:config.recovery.transientRetries,delay:null} as const;
  return {failureClass:'unknown',attributedTo:'mcp',retries:0,delay:null} as const;
}
export function observeFailure(s:RoutingState,provider:ProviderId,modelId:string,input:Parameters<typeof classifyFailure>[0],now:number,config:BalancerConfig) {
  const f=classifyFailure(input,now,config),p=s.providers[provider],key=`${provider}:${modelId}`;
  s.healthEvents=[...(s.healthEvents??[]),{at:now,provider,modelId,event:f.failureClass}].slice(-1000);
  if(f.failureClass==='credential')p.credentialDisabled=true;
  if(f.failureClass==='catalog')for(const c of s.candidates)if(c.providerId===provider&&c.modelId===modelId){c.availability='unavailable';c.runtimeDeniedAt=now;}
  if(['quota','burst','rate_limit_unknown'].includes(f.failureClass)){
    // Missing Retry-After is unknown, never an invented reset. Explicit refresh/probe required.
    p.blockedUntil=f.delay===null?null:now+f.delay;
    if(f.delay===null)p.circuit={...p.circuit,state:'open',openedAt:now};
    p.concurrencyLimit=Math.max(1,Math.floor(p.concurrencyLimit/2));p.successes=0;
  }
  if(f.failureClass==='transient'){
    const c=s.models[key]??=closedCircuit();c.consecutive++;
    c.failures=[...c.failures,{at:now,failed:true,modelId}].slice(-config.breakers.window);
    if(c.consecutive>=config.breakers.consecutiveFailures || c.failures.length>=config.breakers.window&&c.failures.filter(x=>x.failed).length/c.failures.length>=config.breakers.failRatio){c.state='open';c.openedAt=now;c.probeAt=now+config.breakers.cooldownMinutes*60000;}
    p.circuit.failures=[...p.circuit.failures,{at:now,failed:true,modelId}].filter(x=>now-x.at<=config.breakers.providerWindowMinutes*60000);
    if(new Set(p.circuit.failures.map(x=>x.modelId)).size>=config.breakers.affectedModels){p.circuit.state='open';p.circuit.openedAt=now;p.circuit.probeAt=now+config.breakers.cooldownMinutes*60000;}
  }
  return f;
}
export function observeSuccess(s:RoutingState,provider:ProviderId,modelId:string,now:number,config:BalancerConfig){
  const p=s.providers[provider],c=s.models[`${provider}:${modelId}`]??=closedCircuit();
  c.consecutive=0;c.failures=[...c.failures,{at:now,failed:false,modelId}].slice(-config.breakers.window);
  p.successes++;
  if(provider==='openadapter'&&p.successes%config.go.growEvery===0)p.concurrencyLimit=Math.min(config.go.maxConcurrency,p.concurrencyLimit+1);
}
/** Only an explicit synthetic probe may close a circuit; production is never a probe. */
export function completeProbe(c:Circuit,success:boolean,now:number,config:BalancerConfig,attempt:number){
  if(c.state!=='half_open')throw Error('PROBE_NOT_RESERVED');
  if(success)Object.assign(c,closedCircuit());
  else {c.state='open';c.probeAt=now+config.breakers.probeBackoffMinutes[Math.min(attempt,config.breakers.probeBackoffMinutes.length-1)]*60000;}
}
