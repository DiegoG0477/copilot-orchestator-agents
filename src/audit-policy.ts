import {listArtifacts} from './artifacts.js';
import {mutateBalancer} from './balancer/state.js';
import {modelFamily} from './balancer/family.js';
/** Operator-selected baselines, not claims of comparative certification. */
export const auditBaseline=(highRisk:boolean)=>highRisk?'claude-sonnet-5.5':'grok-4.7';
export async function admitAuditBaseline(catalog:any[],highRisk:boolean){
 const modelId=auditBaseline(highRisk),variant=highRisk?'critical':'configured';
 const live=catalog.find(m=>m.id===modelId&&m.policy?.state!=='disabled'&&m.available!==false&&m.isAvailable!==false);
 await mutateBalancer(store=>{
  const old=store.state.candidates.find(c=>c.providerId==='github'&&c.modelId===modelId&&c.role==='auditor'&&c.variant===variant);
  if(!live){if(old)old.availability='unavailable';return;}
  // A demotion remains in force; observing a model again does not rehabilitate it.
  if(old?.certification==='DEMOTED')return;
  if(old){old.availability='available';return;}
  const support=live.capabilities?.supports??{},p=live.billing?.tokenPrices;
  const admission={providerId:'github' as const,modelId,infrastructure:'github',family:modelFamily(modelId,live.capabilities?.family),role:'auditor',variant,availability:'available' as const,certification:'FULL' as const,admissionKind:'selected_incumbent' as const,evidenceRefs:['v7:user-selected-copilot-auditor-baseline','ref/v7-auditor-baselines.json'],capabilities:{tools:support.tool_calls??null,vision:support.vision??null,contextMax:live.capabilities?.limits?.max_context_window_tokens??null},functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null,...(p?.batchSize===1000000?{prices:{input:p.inputPrice,output:p.outputPrice,cacheRead:p.cacheReadPrice??null,cacheWrite:p.cacheWritePrice??null,aboveTokens:p.contextMax,longInput:p.longContext?.inputPrice,longOutput:p.longContext?.outputPrice}}:{})};
  store.state.candidates.push(admission);
 });
}

export async function highAuditRisk(workspace:string|undefined,task:any,profile?:string|null){
 if(profile?.startsWith('deep'))return true;
 return (await listArtifacts(workspace,undefined,task.id)).some(a=>a.metadata.requirementVersion===(task.requirementVersion||1)&&((a.kind==='AUDIT_RISK'&&a.payload.risk==='high')||(a.kind==='ADVISOR_TRIGGER'&&['irreversible_architecture','critical_uncertainty'].includes(a.payload.reasonCode))));
}
