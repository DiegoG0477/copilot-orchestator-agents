import {createHash} from 'node:crypto';
import * as z from 'zod/v4';
export const advisorReportSchema=z.object({recommendation:z.string().min(1),reasoningSummary:z.string().min(1),alternativesRejected:z.array(z.string()),supportingEvidence:z.array(z.string()),assumptions:z.array(z.string()),risks:z.array(z.string()),verificationSteps:z.array(z.string()),requiresUserDecision:z.boolean(),recommendedNextAction:z.string().min(1)}).strict();
export const technicalReasons=['strategy_alternatives','unknown_contract','dependency_planning','repeated_repair','component_contradiction','irreversible_architecture','critical_uncertainty'] as const;
export function technicalAdvisorAssessment(packet:any,input:{question:string;reasonCode:string;evidenceRefs:string[]},prior:any[],limits:{invocations:number;credits:number;target:number}){
  const checkpoint=createHash('sha256').update(JSON.stringify([packet.taskId,packet.requirementVersion,input.question.trim(),[...input.evidenceRefs].sort()])).digest('hex');
  const existing=prior.find(p=>p.checkpoint===checkpoint);
  if(existing)return {allowed:false,reason:'duplicate',checkpoint,existing};
  if(packet.pendingDecisions?.length||packet.destructiveActionProposed||packet.stopBlocked||['completed','cancelled','completed_with_deferred_validation'].includes(packet.taskStatus))return {allowed:false,reason:'escalation_authority_required',checkpoint};
  if(!technicalReasons.includes(input.reasonCode as any)||!input.evidenceRefs.length||!input.question.trim())return {allowed:false,reason:'technical_evidence_required',checkpoint};
  if(input.reasonCode==='repeated_repair'&&(packet.repairGovernor?.related??0)<2)return {allowed:false,reason:'no_repeated_repair_trigger',checkpoint};
  const spent=prior.reduce((n,p)=>n+Number(p.aiCredits??p.targetAiCredits??limits.target),0);
  if(prior.length>=limits.invocations||spent+limits.target>limits.credits)return {allowed:false,reason:'task_invocation_cap',checkpoint};
  if(prior.length&&input.evidenceRefs.every(ref=>prior.some(p=>p.evidenceRefs?.includes(ref))))return {allowed:false,reason:'new_evidence_required',checkpoint};
  return {allowed:true,checkpoint,targetAiCredits:limits.target};
}
