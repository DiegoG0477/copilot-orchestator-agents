import type {BalancerConfig} from './config.js';
import {supervisorReserve} from './guard.js';
export interface QuotaWindow {id:string;group:string|null;windowMinutes:number|null;remainingPct:number;resetAt:number|null}
export interface ObservedQuota {source:string;observedAt:number;expiresAt:number;windows:QuotaWindow[];selectedGroup:string|null;selectionKnown:boolean}
export type QuotaSnapshots=Partial<Record<'codex'|'antigravity'|'openadapter',ObservedQuota>>;
const pct=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=100;
export function codexQuota(value:any,now=Date.now(),ttlMs=600000):ObservedQuota {
 const snapshot=value?.rateLimitsByLimitId?.codex??(value?.rateLimits?.limitId==='codex'?value.rateLimits:null);
 const windows:QuotaWindow[]=[];
 for(const name of ['primary','secondary']){const w=snapshot?.[name];if(w&&pct(w.usedPercent))windows.push({id:name,group:null,windowMinutes:typeof w.windowDurationMins==='number'?w.windowDurationMins:null,remainingPct:100-w.usedPercent,resetAt:typeof w.resetsAt==='number'?w.resetsAt*1000:null});}
 return {source:'codex:account/rateLimits/read',observedAt:now,expiresAt:now+ttlMs,windows,selectedGroup:null,selectionKnown:!!snapshot};
}
export function agyQuota(value:any,modelId:string|null,now=Date.now(),ttlMs=600000):ObservedQuota {
 const windows:QuotaWindow[]=[];
 for(const group of value?.command?.data?.groups??[])for(const b of group.buckets??[]){const remaining=typeof b.remaining_fraction==='number'?b.remaining_fraction*100:NaN;if(pct(remaining))windows.push({id:b.id,group:group.name,windowMinutes:b.window==='5h'?300:b.window==='weekly'?10080:null,remainingPct:remaining,resetAt:Number.isFinite(Date.parse(b.reset_time))?Date.parse(b.reset_time):null});}
 // Only an observed active model maps to a documented group. Unknown mappings stay unknown.
 const selectedGroup=modelId?.startsWith('gemini-')?'Gemini Models':modelId&&/^(claude-|gpt-oss)/.test(modelId)?'Claude and GPT models':null;
 return {source:'agy:/usage',observedAt:now,expiresAt:now+ttlMs,windows,selectedGroup,selectionKnown:!!selectedGroup&&windows.some(w=>w.group===selectedGroup)};
}
export function openAdapterQuota(headers:Headers,now=Date.now(),ttlMs=600000):ObservedQuota|null {
 const windows:QuotaWindow[]=[];
 for(const [id,minutes] of [['x-quota-5h',300],['x-quota-week',10080],['x-quota-month',43200]] as const){const raw=headers.get(id);if(!raw||!/^\d+(?:\.\d+)?%$/.test(raw))continue;const used=Number(raw.slice(0,-1));if(pct(used))windows.push({id,group:null,windowMinutes:minutes,remainingPct:100-used,resetAt:null});}
 return windows.length?{source:'openadapter:authenticated-response-headers',observedAt:now,expiresAt:now+ttlMs,windows,selectedGroup:null,selectionKnown:true}:null;
}
export function effectiveQuota(snapshot:ObservedQuota|undefined,now:number){
 if(!snapshot||!snapshot.selectionKnown||snapshot.observedAt>now||snapshot.expiresAt<=now)return null;
 const windows=snapshot.windows.filter(w=>(!snapshot.selectedGroup||w.group===snapshot.selectedGroup)&&pct(w.remainingPct));
 // After an indicated reset the cached percentage cannot be assumed current.
 if(!windows.length||windows.some(w=>w.resetAt!==null&&w.resetAt<=now))return null;
 return windows.reduce((a,b)=>a.remainingPct<=b.remainingPct?a:b);
}
export function combinedSupervisorReserve(snapshots:QuotaSnapshots,previous:boolean,now:number,config:BalancerConfig){
 const go=effectiveQuota(snapshots.openadapter,now);
 if(!go||go.remainingPct<(config.observedQuotas?.minGoRemainingPct??10))return false;
 return (['codex','antigravity'] as const).every(client=>{
  const snapshot=snapshots[client],window=effectiveQuota(snapshot,now);if(!snapshot||!window)return false;
  return supervisorReserve({client,remainingPct:window.remainingPct,nextResetAt:window.resetAt,observedAt:snapshot.observedAt,expiresAt:snapshot.expiresAt,confidence:snapshot.source==='work_report_quota'?'manual':'observed'},previous,now,0,config);
 });
}

export function currentSupervisorReserve(store:{state:{observedQuotas?:QuotaSnapshots;reserveGoActive:boolean};supervisor:import('./types.js').QuotaObservation|null},now:number,config:BalancerConfig){
 return config.observedQuotas?.enabled?combinedSupervisorReserve(store.state.observedQuotas??{},store.state.reserveGoActive,now,config):supervisorReserve(store.supervisor,store.state.reserveGoActive,now,0,config);
}
