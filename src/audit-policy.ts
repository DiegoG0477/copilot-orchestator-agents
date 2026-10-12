import {candidateAvailabilityAdmitted} from './balancer/availability.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {loadBalancerConfig} from './balancer/config.js';
import {listArtifacts} from './artifacts.js';
import {mutateBalancer} from './balancer/state.js';
import {modelFamily} from './balancer/family.js';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {evaluateCertification} from './balancer/certify.js';
import {admittedBoundedAuditor} from './balancer/audit-admission.js';
import type {Candidate} from './balancer/types.js';
import type {BalancerConfig} from './balancer/config.js';
export async function admittedCheapAuditor(candidate:Candidate,config:BalancerConfig,accountScope?:string){
 if(candidate.providerId==='openadapter')return candidate.variant==='auditor_cheap'&&admittedBoundedAuditor(candidate,config);
 if(candidate.role!=='auditor'||candidate.variant!=='auditor_cheap'||candidate.certification!=='FULL'||!candidateAvailabilityAdmitted(candidate,accountScope)||!candidate.evidenceRefs.includes('v7:auditor_cheap:scoped-admission')||(candidate.providerId==='github'&&candidate.modelId!==config.audit.tiers?.auditor_cheap))return false;
 if(candidate.admissionKind==='selected_incumbent')return true;
 if(candidate.admissionKind!=='comparative_certified'||!candidate.certificationReceipt)return false;
 try{
  const bytes=await readFile(candidate.certificationReceipt.evidencePath,'utf8');
  if(createHash('sha256').update(bytes).digest('hex')!==candidate.certificationReceipt.evidenceSha256)return false;
  const evidence=JSON.parse(bytes);
  return ['providerId','modelId','infrastructure','role','variant'].every(k=>evidence[k]===(candidate as any)[k])&&evidence.evidenceRefs.includes('v7:auditor_cheap:scoped-admission')&&evaluateCertification(evidence,config).eligible;
 }catch{return false;}
}
/** Operator-selected baselines, not claims of comparative certification. */
export const auditBaseline=(highRisk:boolean)=>highRisk?'claude-sonnet-5.5':'grok-4.7';
export async function admitAuditBaseline(catalog:any[],highRisk:boolean){
 const config=await loadBalancerConfig();
 const modelId=config.audit.tiers?.[highRisk?'auditor_hard':'auditor_standard']??auditBaseline(highRisk),variant=highRisk?'critical':'configured';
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

export const auditTiers=['auditor_cheap','auditor_standard','auditor_hard'] as const;
export type AuditTier=typeof auditTiers[number];
export const auditTierRank=(tier:unknown)=>auditTiers.indexOf(tier as AuditTier);
export const auditVariant=(tier:AuditTier)=>tier==='auditor_hard'?'critical':tier==='auditor_standard'?'configured':'auditor_cheap';
export function classifyAuditTier(input:{highRisk:boolean;profile?:string|null;variant?:string;reason?:string;files:string[];changedLines:number|null;validated:boolean;requested?:AuditTier}){
 const reasons:string[]=[];
 let requiredTier:AuditTier='auditor_standard';
 if(input.highRisk){requiredTier='auditor_hard';reasons.push('HIGH_RISK');}
 else {
  const classified=input.profile==='mechanical'||(input.profile==='cheap'&&input.variant==='bounded'&&!!input.reason?.trim());
  // Scope caps complement the existing implementation classification; they do not replace it.
  const sensitive=input.files.some(f=>/(auth|secur|permission|credential|migration|billing|payment|policy|router|balancer|supervis|audit)/i.test(f));
  if(classified&&!sensitive&&input.validated&&input.files.length>0&&input.files.length<=3&&input.changedLines!==null&&input.changedLines<=150){requiredTier='auditor_cheap';reasons.push('BOUNDED_VALIDATED_CHANGE');}
  else reasons.push('STANDARD_SCOPE_OR_EVIDENCE');
 }
 if(input.requested&&auditTierRank(input.requested)>auditTierRank(requiredTier)){requiredTier=input.requested;reasons.push('EXPLICIT_MINIMUM');}
 return {requiredTier,tierReasons:reasons};
}
export async function requiredAuditTier(workspace:string|undefined,task:any,implementation:any,candidate:any,shadow:any,validated:boolean){
 const artifacts=await listArtifacts(workspace,undefined,task.id);
 const requested=artifacts.filter(a=>a.kind==='AUDIT_TIER'&&a.metadata.requirementVersion===(task.requirementVersion||1)).map(a=>a.payload.tier).filter(t=>auditTierRank(t)>=0).sort((a,b)=>auditTierRank(b)-auditTierRank(a))[0] as AuditTier|undefined;
 let changedLines:number|null=null;
 try{
  const {stdout}=await promisify(execFile)('git',['-C',shadow.root,'diff','--no-ext-diff','--no-textconv','--numstat',shadow.baselineCommit,'--'],{maxBuffer:1000000});
  const rows=stdout.trim().split('\n').filter(Boolean).map(line=>line.split('\t'));
  const files=candidate.payload.changedFiles??[];
  // Untracked/new paths and binary diffs are unknown here, hence standard.
  if(files.every((f:string)=>rows.some(r=>r[2]===f))&&rows.every(r=>files.includes(r[2])&&/^\d+$/.test(r[0])&&/^\d+$/.test(r[1])))changedLines=rows.reduce((n,r)=>n+Number(r[0])+Number(r[1]),0);
 }catch{/* Unknown diff scope requires standard. */}
 return {...classifyAuditTier({highRisk:await highAuditRisk(workspace,task,implementation?.profile),profile:implementation?.profile,variant:implementation?.cheapRouting?.requestedVariant,reason:implementation?.cheapRouting?.reason,files:candidate.payload.changedFiles??[],changedLines,validated,requested}),requestedTier:requested??null};
}
export function auditTierSatisfies(payload:any,required:AuditTier){return auditTierRank(payload.executedTier)>=auditTierRank(required)&&auditTierRank(payload.requiredTier)>=0;}
