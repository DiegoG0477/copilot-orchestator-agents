import {requiredAuditTier,auditTierSatisfies} from './audit-policy.js';
import {readBalancerStore} from './balancer/state.js';
import {validAuditReceipt} from './balancer/audit-envelope.js';
import {createHash} from 'node:crypto';
import * as z from 'zod/v4';
import {listArtifacts,loadArtifact,saveArtifact} from './artifacts.js';
import {loadTask,listWorkers} from './state.js';
import {loadShadow,shadowFingerprint,certifyShadow} from './shadow.js';
import {loadBalancerConfig} from './balancer/config.js';
import {taskCapabilitySource,assertWriteAllowed} from './capabilities.js';
import {captureWorktree} from './progress.js';
export const auditFindingSchema=z.object({file:z.string().min(1),location:z.string().min(1),behavior:z.string().min(1),evidence:z.array(z.string()).min(1),reproduce:z.string().min(1),severity:z.enum(['minor','major','critical']),status:z.enum(['suspected','confirmed','dismissed'])}).strict();
export const auditSemanticSchema=z.object({findings:z.array(auditFindingSchema),reviewedFiles:z.array(z.string()),limitations:z.array(z.string()).describe('Only material unresolved evidence gaps that prevent completion. Put ordinary read-only scope caveats and nonblocking observations in scopeNotes.'),scopeNotes:z.array(z.string()).optional()}).strict();
export function auditFingerprint(candidate:any,requirementVersion:number){return createHash('sha256').update(JSON.stringify([candidate.artifactId,candidate.payload.fingerprint,requirementVersion,candidate.payload.changedFiles])).digest('hex');}
export function evaluateAudit(input:{fingerprint:string;expectedFingerprint:string;criteria:number;pendingWorkers:number;validationReady:boolean;scopeViolations:string[];semanticRequired:boolean;semanticAvailable:boolean;findings:z.infer<typeof auditFindingSchema>[]}){
  const reasons:string[]=[];
  if(input.fingerprint!==input.expectedFingerprint)reasons.push('CANDIDATE_CHANGED');
  if(!input.criteria)reasons.push('EMPTY_ACCEPTANCE_CONTRACT');
  if(input.pendingWorkers)reasons.push('WORKERS_PENDING');
  if(!input.validationReady)reasons.push('VALIDATION_EVIDENCE_REQUIRED');
  if(input.scopeViolations.length)reasons.push('SCOPE_VIOLATION');
  const blocking=input.findings.filter(f=>f.status==='confirmed'&&f.severity!=='minor');
  if(reasons.length||blocking.length)return {status:'BLOCKED' as const,reasons,findings:input.findings};
  if(input.findings.some(f=>f.status==='suspected'))return {status:'FINDINGS' as const,reasons:['FINDING_VERIFICATION_REQUIRED'],findings:input.findings};
  if(input.semanticRequired&&!input.semanticAvailable)return {status:'INCOMPLETE' as const,reasons:['SEMANTIC_AUDIT_REQUIRED'],findings:input.findings};
  return {status:'PASS' as const,reasons,findings:input.findings};
}
export async function auditCandidate(workspace:string|undefined,taskId:string,candidateId?:string){
  const task=await loadTask(workspace,taskId);if(!task)throw Error('AUDIT_TASK_REQUIRED');
  const candidate=candidateId?await loadArtifact(workspace,candidateId):(await listArtifacts(workspace,'SHADOW_PATCH',taskId)).at(-1);
  if(!candidate||candidate.kind!=='SHADOW_PATCH'||candidate.metadata.taskId!==taskId)throw Error('AUDIT_CANDIDATE_REQUIRED');
  const version=task.requirementVersion||1,p=candidate.payload,shadow=await loadShadow(workspace,p.sessionId);
  if(!shadow)throw Error('AUDIT_SHADOW_REQUIRED');
  const workers=(await listWorkers(workspace)).filter(w=>w.taskId===taskId&&w.status==='running');
  const proof=(await listArtifacts(workspace,'SHADOW_VALIDATION',taskId)).find(a=>a.payload.candidateId===candidate.artifactId&&a.payload.fingerprint===p.fingerprint&&a.payload.status==='pass'&&a.metadata.requirementVersion===version);
  let validationReady=false;
  if(proof?.metadata.sessionId){try{
    const validator=await loadShadow(workspace,proof.metadata.sessionId);
    if(validator?.role==='validator'&&validator.candidateId===candidate.artifactId&&proof.payload.validationRoot===validator.root){await certifyShadow(workspace,validator,candidate.artifactId,true,proof.payload.evidence??[]);validationReady=true;}
  }catch{/* A saved PASS without reusable executed evidence is not proof. */}}
  const implementation=(await listWorkers(workspace)).find(w=>w.sessionId===p.sessionId);
  const changedFiles:string[]=p.changedFiles??[];
  const docsOnly=changedFiles.every(f=>/\.(md|txt|rst)$/i.test(f));
  // A role alone cannot prove a source edit mechanical. All code initially requires semantic evidence.
  let semanticRequired=!docsOnly;
  const fingerprint=auditFingerprint(candidate,version);
  const checks=await Promise.all((proof?.payload.evidence??[]).map((id:string)=>loadArtifact(workspace,id)));
  const targeted=validationReady&&checks.some(e=>e.kind==='PROCESS_RESULT'&&e.payload.result?.exitCode===0&&!['tsc','eslint'].includes(e.payload.program)&&!(e.payload.args??[]).includes('--check'));
  const tier=await requiredAuditTier(workspace,task,implementation,candidate,shadow,targeted);
  semanticRequired ||= tier.requiredTier==='auditor_hard';
  const verifications=await listArtifacts(workspace,'AUDIT_FINDING_VERIFICATION',taskId);
  const routing=await readBalancerStore();
  const reports=(await listArtifacts(workspace,'AUDIT_SEMANTIC',taskId)).filter(a=>{
    if(a.payload.audit_fingerprint!==fingerprint||a.payload.certification!=='FULL'||a.payload.independent!==true)return false;
    if(a.payload.providerId!=='openadapter')return true;
    const g=a.payload.auditGuard,decision=routing.decisions.find(d=>d.id===a.payload.routingDecisionId);
    if(!g||decision?.request.taskId!==taskId||decision.selected?.modelId!==a.payload.model||decision.selected?.providerId!=='openadapter'||g.decisionId!==decision.id)return false;
    const saved=validAuditReceipt(routing.state.auditWireReceipts??[],g.laneId,g.fencingToken,g.decisionId);
    return !!saved&&JSON.stringify(saved)===JSON.stringify(g);
  });
  // Raising the tier cannot hide an unresolved finding from an earlier review.
  const unresolved=reports.filter(a=>(a.payload.report?.findings??[]).some((f:any)=>{
    const hash=createHash('sha256').update(JSON.stringify(f)).digest('hex');
    const verdict=verifications.filter(v=>v.payload.audit_fingerprint===fingerprint&&v.payload.findingHash===hash).at(-1)?.payload.verdict;
    return verdict!=='dismissed'&&!(verdict==='confirmed'&&f.severity==='minor');
  })).at(-1);
  const semantic=unresolved??reports.filter(a=>auditTierSatisfies(a.payload,tier.requiredTier)).at(-1)??reports.at(-1);
  const rawFindings=semantic?.payload.report?.findings??[];
  // Model statements do not verify themselves. Confirmation needs separate deterministic evidence.
  const findings=rawFindings.map((f:any)=>auditFindingSchema.parse({...f,status:'suspected'}));
  for(let i=0;i<findings.length;i++){
    const findingHash=createHash('sha256').update(JSON.stringify(rawFindings[i])).digest('hex');
    const proof=verifications.filter(a=>a.payload.audit_fingerprint===fingerprint&&a.payload.findingHash===findingHash).at(-1);
    if(proof)findings[i].status=proof.payload.verdict;
  }
  const caps=await taskCapabilitySource(workspace,taskId,shadow.role,[],shadow.sessionId)();
  const scopeViolations=changedFiles.filter(file=>{try{assertWriteAllowed(shadow.repo,file,caps,!p.baseline[file]?'create':!p.current[file]?'delete':'replace',true);return false;}catch{return true;}});
  const semanticComplete=!!semantic&&auditTierSatisfies(semantic.payload,tier.requiredTier)&&changedFiles.every(f=>semantic.payload.report.reviewedFiles?.includes(f))&&!semantic.payload.report.limitations?.length;
  const result=evaluateAudit({fingerprint:await shadowFingerprint(shadow.root),expectedFingerprint:p.fingerprint,criteria:task.acceptanceCriteria.length,pendingWorkers:workers.length,validationReady:validationReady&&candidate.metadata.requirementVersion===version,scopeViolations,semanticRequired,semanticAvailable:semanticComplete,findings});
  return saveArtifact(workspace,'AUDIT_PACK',{...result,candidateId:candidate.artifactId,audit_fingerprint:fingerprint,requirementVersion:version,validationId:proof?.artifactId??null,semanticRequired,...tier,executedTier:semantic?.payload.executedTier??null,auditorModel:semantic?.payload.model??null,semanticArtifactId:semantic?.artifactId??null,implementerModel:implementation?.model??null,changedFiles},{taskId,requirementVersion:version});
}
export async function verifyAuditFinding(workspace:string|undefined,taskId:string,index:number,verdict:'confirmed'|'dismissed',evidenceRefs:string[],reason:string){
  const pack=(await listArtifacts(workspace,'AUDIT_PACK',taskId)).at(-1);
  if(!pack?.payload.semanticArtifactId||!evidenceRefs.length||!reason.trim())throw Error('AUDIT_FINDING_EVIDENCE_REQUIRED');
  const task=await loadTask(workspace,taskId),candidate=await loadArtifact(workspace,pack.payload.candidateId);
  if(!task||auditFingerprint(candidate,task.requirementVersion||1)!==pack.payload.audit_fingerprint)throw Error('AUDIT_STALE');
  const shadow=await loadShadow(workspace,candidate.payload.sessionId);
  if(!shadow||await shadowFingerprint(shadow.root)!==candidate.payload.fingerprint)throw Error('AUDIT_STALE');
  const semantic=await loadArtifact(workspace,pack.payload.semanticArtifactId),finding=semantic.payload.report.findings[index];
  if(!finding)throw Error('AUDIT_FINDING_UNKNOWN');
  for(const id of evidenceRefs){
    const e=await loadArtifact(workspace,id),r=e.payload.result;
    if(e.kind!=='PROCESS_RESULT'||e.metadata.taskId!==taskId||e.metadata.requirementVersion!==(task.requirementVersion||1)||e.payload.sourceHash!==candidate.payload.fingerprint||!r||r.timedOut||r.outputIncomplete||r.exitCode!==(verdict==='dismissed'?0:1))throw Error('AUDIT_FINDING_EVIDENCE_INVALID');
  }
  await saveArtifact(workspace,'AUDIT_FINDING_VERIFICATION',{audit_fingerprint:pack.payload.audit_fingerprint,findingHash:createHash('sha256').update(JSON.stringify(finding)).digest('hex'),verdict,evidenceRefs,reason,source:'supervisor_review_of_executed_check'},{taskId,requirementVersion:task.requirementVersion||1});
  return loadArtifact(workspace,(await auditCandidate(workspace,taskId,candidate.artifactId)).artifactId);
}
export async function assertAuditReadiness(workspace:string|undefined,taskId:string,candidateId:string){
  const task=await loadTask(workspace,taskId),candidate=await loadArtifact(workspace,candidateId);
  if(!task)throw Error('AUDIT_TASK_REQUIRED');
  const fingerprint=auditFingerprint(candidate,task.requirementVersion||1);
  const audit=(await listArtifacts(workspace,'AUDIT_PACK',taskId)).filter(a=>a.payload.candidateId===candidateId&&a.payload.audit_fingerprint===fingerprint).at(-1);
  if(!audit||audit.payload.status!=='PASS')throw Error('AUDIT_READINESS_REQUIRED: run work_audit on the exact candidate; '+(audit?.payload.status??'missing'));
  const shadow=await loadShadow(workspace,candidate.payload.sessionId);
  if(!shadow||await shadowFingerprint(shadow.root)!==candidate.payload.fingerprint)throw Error('AUDIT_STALE: candidate changed after audit');
  if((await listArtifacts(workspace,'SHADOW_PUBLICATION',taskId)).some(a=>a.payload.candidateId===candidateId)){
    const installed=await captureWorktree(shadow.repo,{allowHardlinks:true});
    if(candidate.payload.changedFiles.some((file:string)=>JSON.stringify(installed[file]??null)!==JSON.stringify(candidate.payload.current[file]??null)))throw Error('AUDIT_PUBLISHED_TREE_CHANGED');
  }
  const current=await loadArtifact(workspace,(await auditCandidate(workspace,taskId,candidateId)).artifactId);
  if(current.payload.status!=='PASS')throw Error('AUDIT_READINESS_REQUIRED: '+current.payload.status);
  return audit;
}
export async function enforceAuditReadiness(workspace:string|undefined,taskId:string,candidateId:string){
  const config=await loadBalancerConfig();
  if(!config.audit.enforce)return {enforced:false,reason:'rollout_pending_seeded_defect_certification'};
  return {enforced:true,audit:await assertAuditReadiness(workspace,taskId,candidateId)};
}
