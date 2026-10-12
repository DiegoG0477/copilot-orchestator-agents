import {randomUUID} from 'node:crypto';
import {mutateBalancer} from './state.js';
import {completeProbe} from './breakers.js';
import type {ProviderId} from './types.js';
/** Exclusive synthetic health call. A real task can never acquire this permit. */
export async function runHealthProbe(provider:ProviderId,modelId:string,call:()=>Promise<boolean>,now=Date.now()){
  const owner=randomUUID();
  const keys=await mutateBalancer(store=>{
    const s=store.state,p=s.providers[provider];
    if(p.credentialDisabled)throw Error('RECONFIGURE_CREDENTIAL_FIRST');
    if(p.blockedUntil!==null&&p.blockedUntil>now)throw Error('RETRY_AFTER_PENDING');
    const circuits=[['provider',p.circuit],['model',s.models[`${provider}:${modelId}`]]] as const;
    if(circuits.some(([,c])=>c?.state==='half_open'))throw Error('PROBE_ACTIVE');
    const due=circuits.filter(([,c])=>c?.state==='open'&&(c.probeAt??0)<=now);
    if(!due.length)throw Error('NO_PROBE_DUE');
    for(const [,c]of due){c.state='half_open';c.probeOwner=owner;}
    s.healthEvents=[...(s.healthEvents??[]),{at:now,provider,modelId,event:'probe_reserved'}].slice(-1000);
    return due.map(([key])=>key);
  });
  let success=false;try{success=await call();}catch{/* The caller retains diagnostics; no sensitive error payload is stored. */}
  await mutateBalancer((store,config)=>{
    const s=store.state;
    for(const key of keys){const c=key==='provider'?s.providers[provider].circuit:s.models[`${provider}:${modelId}`];if(c.probeOwner!==owner||c.state!=='half_open')throw Error('PROBE_FENCE_MISMATCH');const attempt=c.probeAttempt??0;completeProbe(c,success,Date.now(),config,attempt);c.probeAttempt=success?0:attempt+1;delete c.probeOwner;}
    s.healthEvents=[...(s.healthEvents??[]),{at:Date.now(),provider,modelId,event:success?'probe_closed':'probe_reopened'}].slice(-1000);
  });
  return {success,purpose:'benchmark',synthetic:true};
}
