import {copilotAccountScope} from './availability.js';
import * as z from 'zod/v4';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {balancerDirectory} from './config.js';
import {mutateBalancer} from './state.js';
import {modelFamily} from './family.js';
import {verifyAuditProbe} from './audit-admission.js';
import {evaluateCertification,type BenchmarkEvidence} from './certify.js';
import {loadBalancerConfig} from './config.js';
export async function enrollBoundedAuditor(e:BenchmarkEvidence){
 if(e.providerId!=='openadapter'||e.role!=='auditor'||!evaluateCertification(e,await loadBalancerConfig()).eligible)throw Error('AUDIT_CERTIFICATION_EVIDENCE_REQUIRED');
 const envelope=await verifyAuditProbe(e);
 const providers=JSON.parse(await readFile(path.join(balancerDirectory(),'providers.json'),'utf8'));
 if(providers.openadapter?.planDeclared!=='go'||providers.openadapter?.catalog?.find((m:any)=>m.modelId===e.modelId)?.usableOnPlan!==true)throw Error('PLAN_ACCESS_UNVERIFIED_OR_DENIED');
 return mutateBalancer(store=>{
  const old=store.state.candidates.find(c=>c.providerId==='openadapter'&&c.modelId===e.modelId&&c.infrastructure===e.infrastructure&&c.role===e.role&&c.variant===e.variant);
  if(old)throw Error('AUDIT_CANDIDATE_ALREADY_REGISTERED');
  const candidate={providerId:'openadapter' as const,modelId:e.modelId,infrastructure:e.infrastructure,role:e.role,variant:e.variant,family:modelFamily(e.modelId),availability:'available' as const,certification:'SHADOW' as const,evidenceRefs:e.evidenceRefs,capabilities:{tools:null,vision:null,contextMax:null},auditEnvelope:envelope,functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null,fallback:{providerId:'github' as const,modelId:'grok-4.7',level:'FULL' as const}};
  store.state.candidates.push(candidate);return candidate;
 });
}
const enrollmentSchema=z.object({modelId:z.string().min(1),role:z.string().min(1),variant:z.string().min(1),family:z.string().min(1),infrastructure:z.string().min(1).nullable(),smokeEvidencePath:z.string().optional(),fallback:z.object({providerId:z.literal('github'),modelId:z.string().min(1),level:z.enum(['FULL','LIMITED','BLOCKED'])})}).strict();
export async function enrollOpenAdapter(raw:unknown){
  const input=enrollmentSchema.parse(raw),providers=JSON.parse(await readFile(path.join(balancerDirectory(),'providers.json'),'utf8'));
  if(providers.openadapter?.planDeclared!=='go')throw Error('GO_PLAN_DECLARATION_REQUIRED');
  const model=providers.openadapter?.catalog?.find((m:any)=>m.modelId===input.modelId);
  if(!model)throw Error('MODEL_NOT_DISCOVERED');
  if(model.usableOnPlan!==true)throw Error('PLAN_ACCESS_UNVERIFIED_OR_DENIED');
  // Infrastructure must have been observed, not deduced from the alias/family.
  if(model.infrastructure!==input.infrastructure)throw Error('INFRASTRUCTURE_UNVERIFIED');
  let smoke:any=null;
  if(input.smokeEvidencePath){smoke=JSON.parse(await readFile(input.smokeEvidencePath,'utf8'));if(smoke.modelId!==input.modelId||smoke.provider!=='openadapter'||smoke.infrastructure!==input.infrastructure||!smoke.passed)throw Error('SMOKE_EVIDENCE_INVALID');}
  return mutateBalancer(store=>{
    const prior=store.state.candidates.find(c=>c.providerId==='openadapter'&&c.modelId===input.modelId&&c.role===input.role&&c.variant===input.variant);
    if(prior){
      if(prior.infrastructure!==input.infrastructure)throw Error('CERTIFIED_IDENTITY_CHANGED');
      if(smoke){delete prior.runtimeDeniedAt;prior.availability='available';if(['UNTESTED','DEMOTED'].includes(prior.certification))prior.certification='SHADOW';prior.evidenceRefs=[...new Set([...prior.evidenceRefs,input.smokeEvidencePath!])];}
      return {enrolled:true,reused:true,certification:prior.certification};
    }
    store.state.candidates.push({providerId:'openadapter',modelId:input.modelId,infrastructure:model.infrastructure,family:input.family,role:input.role,variant:input.variant,availability:smoke?'available':'unknown',certification:smoke?'SHADOW':'UNTESTED',evidenceRefs:input.smokeEvidencePath?[input.smokeEvidencePath]:[],capabilities:{tools:smoke?.tools===true?true:model.tools,vision:model.vision,contextMax:model.contextMax},functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null,fallback:input.fallback});
    return {enrolled:true,reused:false,certification:smoke?'SHADOW':'UNTESTED'};
  });
}
export async function enrollCopilot(raw:unknown){
  const input=z.object({modelId:z.string().min(1),role:z.string().min(1),variant:z.string().min(1),smokeEvidencePath:z.string().optional(),allowOmittedModel:z.boolean().optional(),fallback:z.object({providerId:z.literal('openadapter'),modelId:z.string().min(1),level:z.enum(['FULL','LIMITED','BLOCKED'])}).optional()}).strict().parse(raw);
  const config=JSON.parse(await readFile(process.env.ORCHESTRATOR_MODELS_CONFIG||path.join(balancerDirectory(),'models.json'),'utf8'));
  let model=config.discovery?.catalog?.find((m:any)=>m.id===input.modelId);
  let smoke:any=null;
  if(input.smokeEvidencePath){smoke=JSON.parse(await readFile(input.smokeEvidencePath,'utf8'));if(smoke.provider!=='github'||smoke.modelId!==input.modelId||!smoke.passed)throw Error('SMOKE_EVIDENCE_INVALID');}
  let omissionAdmissionScope:string|undefined;
  if(!model){
    const probe=smoke?.probe,age=Date.now()-Date.parse(probe?.capturedAt??'');
    if(input.allowOmittedModel!==true||input.role!=='auditor'||input.variant!=='auditor_cheap'||!probe||probe.id!==input.modelId||probe.status!=='verified'||probe.toolCalls!==1||probe.nonceMatched!==true||!Array.isArray(probe.observedModels)||!probe.observedModels.length||probe.observedModels.some((m:unknown)=>m!==input.modelId)||!Number.isFinite(age)||age<0||age>=300000)throw Error('FRESH_EXACT_MODEL_CANARY_REQUIRED');
    const {createOrchestratorCopilotClient}=await import('../copilot-runtime.js');const {client}=createOrchestratorCopilotClient();
    try{await client.start();const [auth,catalog]=await Promise.all([client.getAuthStatus(),client.rpc.models.list({})]);const current=catalog.models.find(m=>m.id===input.modelId) as any;if(current&&(current.policy?.state==='disabled'||current.available===false||current.isAvailable===false))throw Error('MODEL_EXPLICITLY_DENIED');omissionAdmissionScope=copilotAccountScope(auth);}finally{await client.stop();}
    if(!omissionAdmissionScope||omissionAdmissionScope!==smoke.accountScope)throw Error('COPILOT_ACCOUNT_SCOPE_MISMATCH');
    // Explicit live discovery stays separate from the returned provider catalog.
    model={id:input.modelId,capabilities:{supports:{tool_calls:true},limits:{max_context_window_tokens:Number.isFinite(probe.contextLimit)&&probe.contextLimit>0?probe.contextLimit:null}}};
  }else if(model.policy?.state==='disabled'||model.available===false||model.isAvailable===false)throw Error('MODEL_EXPLICITLY_DENIED');
  return mutateBalancer(store=>{
    const old=store.state.candidates.find(c=>c.providerId==='github'&&c.modelId===input.modelId&&c.role===input.role&&c.variant===input.variant);
    if(old){if(smoke)delete old.runtimeDeniedAt;if(omissionAdmissionScope){old.omissionAdmissionScope=omissionAdmissionScope;old.catalogObservation='omitted';old.lastSuccessfulCallAt=Date.parse(smoke.probe.capturedAt);old.availability='available';old.capabilities={tools:true,vision:null,contextMax:model.capabilities.limits.max_context_window_tokens};old.evidenceRefs=[...new Set([...old.evidenceRefs,input.smokeEvidencePath!])];}if(input.fallback)old.fallback=input.fallback;if(smoke&&['UNTESTED','DEMOTED'].includes(old.certification)){old.certification='SHADOW';old.availability='available';old.evidenceRefs.push(input.smokeEvidencePath!);}return old;}
    const supports=model.capabilities?.supports??{},p=model.billing?.tokenPrices;
    const candidate={...(omissionAdmissionScope?{omissionAdmissionScope,catalogObservation:'omitted' as const,lastSuccessfulCallAt:Date.parse(smoke.probe.capturedAt)}:{}),providerId:'github' as const,modelId:input.modelId,role:input.role,variant:input.variant,infrastructure:'github',fallback:input.fallback,family:modelFamily(model.id,model.capabilities?.family),availability:smoke?'available' as const:'unknown' as const,certification:smoke?'SHADOW' as const:'UNTESTED' as const,evidenceRefs:input.smokeEvidencePath?[input.smokeEvidencePath]:[],capabilities:{tools:supports.tool_calls??null,vision:supports.vision??null,contextMax:model.capabilities?.limits?.max_context_window_tokens??null},functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null,...(p&&p.batchSize===1000000?{prices:{input:p.inputPrice,output:p.outputPrice,cacheRead:p.cacheReadPrice??null,cacheWrite:p.cacheWritePrice??null,aboveTokens:p.contextMax,longInput:p.longContext?.inputPrice,longOutput:p.longContext?.outputPrice}}:{})};
    store.state.candidates.push(candidate);return candidate;
  });
}
