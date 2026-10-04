import {listArtifacts,loadArtifact} from './artifacts.js';
import {loadTask,listRuns} from './state.js';
import {contentHash} from './prompt-frame.js';
import {capabilityRegistry,CAPABILITY_ALIASES} from './capability-registry.js';
export function assertCustomCapabilityId(id:string){if(capabilityRegistry().some(c=>c.id===id)||id in CAPABILITY_ALIASES)throw new Error('CUSTOM_CAPABILITY_ID_CONFLICT: '+id);}
export async function latestSkillProfile(workspace:string|undefined,repo:string){return (await listArtifacts(workspace,'SKILL_PROFILE')).filter(p=>p.metadata.repo===repo).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||(a.payload.revision??0)-(b.payload.revision??0)).at(-1)??null;}
export async function approvedBenchmarkRoles(workspace:string|undefined,benchmark:any){
  const roles=benchmark.payload.evaluatedRoles??benchmark.payload.withCapability?.evaluatedRoles;
  const allowed=['implementation','validator','reviewer'];
  if(roles!==undefined)return Array.isArray(roles)&&roles.length&&roles.every(r=>allowed.includes(r))?[...new Set<string>(roles)].sort():[];
  // Legacy benchmarks already bound roles into matched native case signatures.
  // Recover only that historical scope; never assume every role was approved.
  const runs=await listRuns(workspace),scopes:string[][]=[];
  for(const name of ['withCapability','withoutCapability']){
    const group=benchmark.payload[name];if(!Array.isArray(group?.runs)||!group.runs.length||!Array.isArray(group.caseSignatures))return [];
    const found=new Set<string>();
    for(const id of group.runs){
      const row=runs.find(r=>r.runId===id);if(!row)return [];
      const context=runs.filter(r=>r.kind==='adaptive.context'&&r.sessionId===row.sessionId&&Date.parse(r.createdAt)>=Date.parse(row.createdAt)&&Date.parse(r.createdAt)<=Date.parse(row.finishedAt)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).at(-1);
      if(!context||!allowed.includes(context.role)||!group.caseSignatures.includes(contentHash([context.caseSignature,context.sourceBeforeHash,context.role,row.model??null,row.profile??null])))return [];
      found.add(context.role);
    }
    scopes.push([...found].sort());
  }
  return JSON.stringify(scopes[0])===JSON.stringify(scopes[1])?scopes[0]:[];
}
export async function approvedProfileEntries(workspace:string|undefined,profile:any){
  const output:any[]=[];
  for(const c of profile?.payload.custom??[]){
    assertCustomCapabilityId(c.id);
    const ownerTaskId=c.ownerTaskId??profile.metadata.taskId,requirementVersion=c.requirementVersion??profile.metadata.requirementVersion,decisionId=c.decisionId??profile.payload.decisionId;
    const owner=await loadTask(workspace,ownerTaskId),approved=await loadArtifact(workspace,c.candidateId);
    if(owner?.repo===profile.metadata.repo&&owner?.requirementVersion===requirementVersion&&approved.payload.taskId===ownerTaskId&&approved.payload.requirementVersion===requirementVersion&&approved.payload.status==='approved'&&approved.payload.decisionId===decisionId){
      let benchmark:any;try{benchmark=await loadArtifact(workspace,approved.payload.benchmarkId);}catch{continue;}
      if(benchmark.kind!=='SKILL_BENCHMARK'||benchmark.payload.candidateId!==c.candidateId||!benchmark.payload.promotionEligible)continue;
      const approvedRoles=await approvedBenchmarkRoles(workspace,benchmark);
      output.push({...c,approvedRoles,ownerTaskId,requirementVersion,decisionId});
    }
  }
  return output;
}
export async function workspaceCapabilities(workspace:string|undefined,task:any,role:string){
  if(!['implementation','validator','reviewer'].includes(role)||task.capabilitySettings?.mode==='off')return [];
  const output=new Map<string,any>(),profile=await latestSkillProfile(workspace,task.repo);
  for(const c of await approvedProfileEntries(workspace,profile)){
    if(!c.approvedRoles.includes(role))continue;
    const positive=c.triggerExamples.some((s:string)=>task.goal.toLowerCase().includes(s.toLowerCase()));
    const negative=c.negativeTriggerExamples.some((s:string)=>task.goal.toLowerCase().includes(s.toLowerCase()));
    if(positive&&!negative&&!task.capabilitySettings?.disabled?.includes(c.id)&&!profile.payload.disabled?.includes(c.id))output.set(c.id,{...c,priority:85,origin:'approved-workspace-profile'});
  }
  for(const id of task.capabilitySettings?.evaluationCandidates??[]){
    const candidate=await loadArtifact(workspace,id),owner=await loadTask(workspace,candidate.payload.taskId);
    if(candidate.payload.kind!=='SKILL_CANDIDATE'||candidate.payload.status!=='candidate'||owner?.repo!==task.repo||owner?.requirementVersion!==candidate.payload.requirementVersion)throw new Error('SKILL_EVAL_SCOPE_DENIED');
    assertCustomCapabilityId(candidate.payload.id);
    if(output.has(candidate.payload.id))throw new Error('CUSTOM_CAPABILITY_ID_CONFLICT: '+candidate.payload.id);
    if(!task.capabilitySettings?.disabled?.includes(candidate.payload.id))output.set(candidate.payload.id,{...candidate.payload,kind:candidate.payload.proposedKind,candidateId:id,priority:85,origin:'explicit-evaluation-only',candidateHash:contentHash(candidate.payload)});
  }
  return [...output.values()];
}
