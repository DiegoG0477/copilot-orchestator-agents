import {createHash} from 'node:crypto';
import * as z from 'zod/v4';
import {technicalReasons} from './advisor-v2.js';
import {supervisorPacket} from './supervision.js';
import {latestCurrentPackForTask} from './state.js';
import {listArtifacts,saveArtifact} from './artifacts.js';
const triggerSchema=z.object({reasonCode:z.enum(technicalReasons),question:z.string().min(10).max(1600),evidence:z.array(z.string().min(3).max(1200)).min(1).max(8)}).strict();
export function parseAdvisorTrigger(content:string){
 const lines=content.split(/\r?\n/).filter(line=>line.startsWith('ADVISOR_TRIGGER_JSON:'));
 if(!lines.length)return null;
 if(lines.length!==1)throw Error('ADVISOR_TRIGGER_AMBIGUOUS');
 const value=JSON.parse(lines[0].slice('ADVISOR_TRIGGER_JSON:'.length));
 // Equivalent empty sentinel observed from Qwen; never suppress a nonempty or malformed decision.
 if(value&&Object.keys(value).sort().join(',')==='evidence,question,reasonCode'&&value.reasonCode===null&&(value.question===null||value.question==='')&&Array.isArray(value.evidence)&&value.evidence.length===0)return null;
 return value===null?null:triggerSchema.parse(value);
}
export async function automaticAdvisorRequest(workspace:string|undefined,taskId:string,evidence:any){
 const packet=await supervisorPacket(workspace,taskId);
 if(packet.pendingDecisions?.length||packet.stopBlocked||['completed','cancelled','completed_with_deferred_validation'].includes(packet.taskStatus))return null;
 let trigger=evidence?parseAdvisorTrigger(String(evidence.content??'')):null;
 if((packet.repairGovernor?.related??0)>=2)trigger={reasonCode:'repeated_repair',question:'Which root cause and bounded repair strategy explains these repeated failures on the same contract?',evidence:[JSON.stringify(packet.lastFailure),JSON.stringify(packet.repairGovernor)]};
 if(!trigger&&packet.contradictions?.length)trigger={reasonCode:'component_contradiction',question:'Resolve the evidenced component contract contradiction within the existing task authority.',evidence:packet.contradictions.map((x:any)=>JSON.stringify(x)).slice(0,8)};
 if(!trigger)return null;
 const plan=await latestCurrentPackForTask(workspace,'PLAN',taskId);
 // A current planner must explicitly mark the same question as resolved; presence alone is not resolution.
 if(plannerResolvedAdvisor(plan,trigger.question,evidence?.id))return null;
 const payload={...trigger,evidencePackId:evidence?.id??null,failureFingerprint:packet.lastFailureFingerprint,requirementVersion:packet.requirementVersion};
 const sourceKey=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
 const existing=(await listArtifacts(workspace,'ADVISOR_TRIGGER',taskId)).find(a=>a.payload.sourceKey===sourceKey&&a.metadata.requirementVersion===packet.requirementVersion);
 const artifact=existing??await saveArtifact(workspace,'ADVISOR_TRIGGER',{...payload,sourceKey,authority:'technical_advice_only'},{taskId,requirementVersion:packet.requirementVersion});
 return {question:trigger.question,reasonCode:trigger.reasonCode,evidenceRefs:[artifact.artifactId],preferredDepth:'default'};
}
export function plannerResolvedAdvisor(plan:any,question:string,evidencePackId:string|undefined){
 if(!plan||!evidencePackId||!String(plan.model??'').includes('sonnet'))return false;
 const lines=String(plan.content??'').split(/\r?\n/).filter(line=>line.startsWith('ADVISOR_RESOLVED_JSON:'));
 if(lines.length!==1)return false;
 try{const resolved=JSON.parse(lines[0].slice('ADVISOR_RESOLVED_JSON:'.length));return resolved.question===question&&resolved.evidencePackId===evidencePackId&&typeof resolved.resolution==='string'&&resolved.resolution.trim().length>=20;}catch{return false;}
}
