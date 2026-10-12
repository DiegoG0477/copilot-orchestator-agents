import type {BalancerConfig} from './config.js';
import type {AttemptRecord, Candidate} from './types.js';
import {auditEnvelopeSchema,auditInfrastructure,type AuditEnvelope} from './audit-envelope.js';
export interface BenchmarkEvidence {
  incumbentModelId?:string;
  auditEnvelope?:AuditEnvelope;
  routeCases?:{required:string[];accepted:string[];attempts:number};
  providerId:Candidate['providerId'];modelId:string;infrastructure:string;role:string;variant:string;
  evidenceRefs:string[];acceptances:number;firstPass:number;withinTwo:number;contractFailureRate:number;p95Ms:number;acceptanceP50Ms:number;
  incumbent:{firstPass:number;withinTwo:number;p95Ms:number;acceptanceP50Ms:number};
  auditor?:{recall:number;falsePositiveRate:number;incumbentRecall:number;incumbentFalsePositiveRate:number;seededDefects:number};
  costPerAcceptance?:number;
}
export function evaluateCertification(e:BenchmarkEvidence,c:BalancerConfig){
  const p=c.certification,reasons:string[]=[];
  if(!e.infrastructure||!e.evidenceRefs.length)reasons.push('EVIDENCE_REQUIRED');
  if(e.acceptances<p.minAcceptances)reasons.push('SAMPLES');
  if(e.firstPass<e.incumbent.firstPass-p.firstPassMargin)reasons.push('FIRST_PASS');
  if(e.withinTwo<e.incumbent.withinTwo-p.twoAttemptMargin)reasons.push('TWO_ATTEMPTS');
  if(e.contractFailureRate>p.contractFailureMax)reasons.push('CONTRACT');
  if(e.p95Ms>e.incumbent.p95Ms*p.p95RatioMax)reasons.push('LATENCY');
  if(e.acceptanceP50Ms>e.incumbent.acceptanceP50Ms*p.acceptanceP50RatioMax)reasons.push('ACCEPTANCE_TIME');
  const values=[e.acceptances,e.firstPass,e.withinTwo,e.contractFailureRate,e.p95Ms,e.acceptanceP50Ms,...Object.values(e.incumbent)];
  if(!values.every(v=>Number.isFinite(v)&&v>=0)||[e.firstPass,e.withinTwo,e.contractFailureRate,e.incumbent.firstPass,e.incumbent.withinTwo].some(v=>v>1))reasons.push('INVALID_METRICS');
  if(e.role==='auditor'&&(!e.auditor||!Object.values(e.auditor).every(v=>Number.isFinite(v)&&v>=0)||e.auditor.seededDefects<=0||e.auditor.recall>1||e.auditor.falsePositiveRate>1||e.auditor.recall<e.auditor.incumbentRecall||e.auditor.falsePositiveRate>e.auditor.incumbentFalsePositiveRate))reasons.push('AUDITOR_SEEDED_DEFECTS');
  if(e.providerId==='openadapter'&&e.role==='auditor'){
    const envelope=auditEnvelopeSchema.safeParse(e.auditEnvelope),cases=e.routeCases;
    if(!envelope.success||!['configured','auditor_cheap'].includes(e.variant)||envelope.success&&e.infrastructure!==auditInfrastructure(envelope.data))reasons.push('AUDIT_ENVELOPE_REQUIRED');
    if(e.incumbentModelId!==(c.audit.tiers?.[e.variant==='auditor_cheap'?'auditor_cheap':'auditor_standard']??'grok-4.7'))reasons.push('AUDIT_INCUMBENT_IDENTITY');
    if(!cases||!Array.isArray(cases.required)||!Array.isArray(cases.accepted)||new Set(cases.required).size<20||new Set(cases.accepted).size<20||cases.required.some(id=>!cases.accepted.includes(id))||!Number.isInteger(cases.attempts)||cases.attempts<e.acceptances)reasons.push('AUDIT_ROUTE_CASE_COVERAGE');
  }
  return {eligible:reasons.length===0,reasons,approvalRequired:true,proposedStatus:reasons.length?'SHADOW':'FULL'};
}
export function shouldDemote(records:AttemptRecord[],candidate:Candidate,certifiedFirstPass:number,config:BalancerConfig){
  const p=config.certification,all=records.filter(r=>r.purpose==='production'&&r.provider===candidate.providerId&&r.modelId===candidate.modelId&&r.role===candidate.role&&r.variant===candidate.variant&&(!candidate.auditEnvelope||r.infrastructure===candidate.infrastructure));
  const tasks=[...new Set(all.filter(r=>r.acceptanceEvidence).map(r=>r.taskId))].slice(-p.demotionWindow);
  if(tasks.length<p.demotionWindow)return false;
  const rows=all.filter(r=>tasks.includes(r.taskId));
  const tools=rows.filter(r=>r.toolCalls>0);
  return tasks.filter(id=>rows.some(r=>r.taskId===id&&r.outcome==='accepted'&&r.attempt===1)).length/tasks.length<certifiedFirstPass-p.demotionFirstPassDrop || tools.length>0&&tools.filter(r=>r.contractFailures>0).length/tools.length>p.demotionContractRate;
}
