import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {auditEnvelopeSchema,auditInfrastructure} from './audit-envelope.js';
import {evaluateCertification,type BenchmarkEvidence} from './certify.js';
import type {Candidate} from './types.js';
import type {BalancerConfig} from './config.js';
export async function verifyAuditProbe(e:BenchmarkEvidence){
 const envelope=auditEnvelopeSchema.parse(e.auditEnvelope),bytes=await readFile(envelope.probe.reference);
 if(createHash('sha256').update(bytes).digest('hex')!==envelope.probe.sha256)throw Error('AUDIT_PROBE_HASH_MISMATCH');
 const probe=JSON.parse(bytes.toString('utf8'));
 if(probe.providerId!=='openadapter'||probe.modelId!==e.modelId||probe.routeProvider!==envelope.routeProvider||probe.routeModel!==envelope.routeModel||probe.maxOutputTokens!==envelope.maxOutputTokens||['requestBytes','inputTokens','outputTokens','passed','tailMarkerVerified'].some(k=>probe[k]!==((envelope.probe as any)[k])))throw Error('AUDIT_PROBE_IDENTITY_MISMATCH');
 return envelope;
}
export async function admittedBoundedAuditor(candidate:Candidate,config:BalancerConfig){
 if(candidate.providerId!=='openadapter'||candidate.role!=='auditor'||candidate.certification!=='FULL'||candidate.admissionKind!=='comparative_certified'||candidate.availability!=='available'||candidate.runtimeDeniedAt!==undefined||!candidate.certificationReceipt)return false;
 try{
  const bytes=await readFile(candidate.certificationReceipt.evidencePath);
  if(createHash('sha256').update(bytes).digest('hex')!==candidate.certificationReceipt.evidenceSha256)return false;
  const e:BenchmarkEvidence=JSON.parse(bytes.toString('utf8'));
  if(!['providerId','modelId','infrastructure','role','variant'].every(k=>(e as any)[k]===(candidate as any)[k])||!isDeepStrictEqual(e.auditEnvelope,candidate.auditEnvelope)||!evaluateCertification(e,config).eligible)return false;
  const envelope=await verifyAuditProbe(e);
  return candidate.infrastructure===auditInfrastructure(envelope);
 }catch{return false;}
}
