import {latestArtifact,loadArtifact} from './artifacts.js';
import {loadTask} from './state.js';
import {contentHash} from './prompt-frame.js';
export async function workspaceCapabilities(workspace:string|undefined,task:any,role:string){
  if(!['implementation','validator','reviewer'].includes(role)||task.capabilitySettings?.mode==='off')return [];
  const output:any[]=[];
  const profile=await latestArtifact(workspace,'SKILL_PROFILE');
  if(profile?.metadata.repo===task.repo){
    const owner=await loadTask(workspace,profile.metadata.taskId);
    if(owner?.requirementVersion===profile.metadata.requirementVersion)for(const c of profile.payload.custom??[]){
      const approved=await loadArtifact(workspace,c.candidateId);
      if(approved.payload.status==='approved'&&approved.payload.decisionId===profile.payload.decisionId){
        const positive=c.triggerExamples.some((s:string)=>task.goal.toLowerCase().includes(s.toLowerCase()));
        const negative=c.negativeTriggerExamples.some((s:string)=>task.goal.toLowerCase().includes(s.toLowerCase()));
        if(positive&&!negative&&!task.capabilitySettings?.disabled?.includes(c.id))output.push({...c,priority:85,origin:'approved-workspace-profile'});
      }
    }
  }
  for(const id of task.capabilitySettings?.evaluationCandidates??[]){
    const candidate=await loadArtifact(workspace,id),owner=await loadTask(workspace,candidate.payload.taskId);
    if(candidate.payload.kind!=='SKILL_CANDIDATE'||candidate.payload.status!=='candidate'||owner?.repo!==task.repo||owner?.requirementVersion!==candidate.payload.requirementVersion)throw new Error('SKILL_EVAL_SCOPE_DENIED');
    output.push({...candidate.payload,kind:candidate.payload.proposedKind,candidateId:id,priority:85,origin:'explicit-evaluation-only',candidateHash:contentHash(candidate.payload)});
  }
  return output;
}
