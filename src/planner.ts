export const PLANNER_COMPLEXITY_ENVELOPES = {
  DELTA_SMALL: { target: 5.5, abortWatch: 8.0, reserve: 2.5 },
  STANDARD: { target: 9.5, abortWatch: 13.5, reserve: 3.0 },
  HIGH_COORDINATION: { target: 13.0, abortWatch: 17.5, reserve: 4.0 },
  LARGE_SPEC: { target: 15.0, abortWatch: 20.0, reserve: 4.5 },
} as const;

export function calculatePlannerComplexityScore(input: {
  target: number;
  ceiling: number;
  externalEvidenceCount: number;
  openDecisionsKnown: boolean;
  deltaScopeSmall: boolean;
  compact: boolean;
}) {
  const base = input.target + (input.externalEvidenceCount * 0.5) + (input.openDecisionsKnown ? 1.5 : 0) + (input.deltaScopeSmall ? 0.5 : 0) + (input.compact ? 0.5 : 0);
  return Math.min(input.ceiling, Math.max(0, base));
}

export function plannerEnvelope(input: { target: number; ceiling: number; externalEvidenceCount: number; openDecisionsKnown: boolean; deltaScopeSmall: boolean; compact: boolean }) {
  const reserve = Math.min(5.0, Math.max(2.0, Number(input.target) * 0.15 || 2.0));
  const relaxed = input.externalEvidenceCount === 0 && input.openDecisionsKnown && input.deltaScopeSmall && input.compact;
  const ceiling = input.ceiling;
  const score = calculatePlannerComplexityScore(input);
  return { ceiling, plannerAbortWatchCredits: ceiling, reserve, discoveryCeiling: Math.max(0.5, Math.min(score, ceiling - reserve)), maxDiscoveryCalls: relaxed ? 4 : 3, maxDiscoveryTools: relaxed ? 8 : 6, relaxed, score };
}
export function plannerFallback(sourcePackId: string, requirementVersion: number, error: string, evidence: any, priorPlan: any) {
  return { kind: "PLANNER_FALLBACK", sourcePackId, requirementVersion, implementationReady: false,
    known: evidence ? [evidence.id] : [], missing: [error], recommendedNextAction: "inspect_existing_evidence",
    decision: "bounded_failure", reason: error, decisions: evidence?.decisionFallback?.decisions ?? priorPlan?.plan?.openDecisions ?? [],
    externalEvidence: evidence?.decisionFallback?.externalEvidence ?? priorPlan?.plan?.externalEvidence ?? [],
    preservedPlanId: priorPlan?.id ?? null, permittedTransitions: ["inspect_existing_evidence", "resolve_known_decisions", "gather_exact_missing_evidence"],
    forbiddenTransitions: ["automatic_default_implementation", "repeat_same_planner_envelope"] };
}

export function parsePlannerFallback(content: string): {known:string[];missing:string[];recommendedNextAction:string} | null {
  const line=content.match(/^PLANNER_FALLBACK_JSON:\s*(\{.*\})\s*$/m);
  if(!line)return null;
  try {
    const value=JSON.parse(line[1]);
    const bounded=(items:any)=>Array.isArray(items) && items.length<=40 && items.every(x=>typeof x==="string" && x.trim() && x.length<=2000);
    if(value.kind!=="PLANNER_FALLBACK" || !bounded(value.known) || !bounded(value.missing) || typeof value.recommendedNextAction!=="string" || !value.recommendedNextAction.trim() || value.recommendedNextAction.length>2000)return null;
    return {known:value.known,missing:value.missing,recommendedNextAction:value.recommendedNextAction};
  }catch{return null;}
}

export function pendingPlanSliceValidation(task: any, planPack: any, workers: any[]) {
  if (!task || !planPack || task.planRevisionRequired || Number(planPack.requirementVersion || 0) !== Number(task.requirementVersion || 1)) return null;
  const slices = Array.isArray(planPack.plan?.slices) ? planPack.plan.slices : [];
  const completed = Array.isArray(task.completedPlanSlices) ? task.completedPlanSlices : [];
  const latest = [...workers]
    .filter((worker) => worker.role === "implementation" && worker.taskId === task.id && worker.planId === planPack.id &&
      worker.planSliceKey && slices.some((slice: any) => slice.key === worker.planSliceKey))
    .sort((a, b) => Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || ""))[0];
  if (!latest || latest.status === "running" || latest.status === "failed" ||
      completed.some((item: any) => item.planId === planPack.id && item.sliceKey === latest.planSliceKey)) return null;
  return latest;
}

export function adaptivePlannerEnvelope(input:{requirements:number;slices:number;ownedPaths:number;packetChars:number;externalEvidenceCount:number;delta:boolean;spentCredits:number}) {
  for(const value of [input.requirements,input.slices,input.ownedPaths,input.packetChars,input.externalEvidenceCount,input.spentCredits])if(!Number.isFinite(value)||value<0)throw new Error('PLANNER_INPUT_INVALID');
  const complexity=input.delta&&input.requirements<=6&&input.slices<=3&&input.packetChars<20000?'DELTA_SMALL':input.requirements>=30||input.packetChars>=60000?'LARGE_SPEC':input.ownedPaths>=8||input.externalEvidenceCount>=3?'HIGH_COORDINATION':'STANDARD';
  const bands={DELTA_SMALL:{target:5.5,watch:8,reserve:2.5,calls:3},STANDARD:{target:9.5,watch:13.5,reserve:3,calls:5},HIGH_COORDINATION:{target:13,watch:17.5,reserve:4,calls:7},LARGE_SPEC:{target:15,watch:20,reserve:4.5,calls:9}};
  const band=bands[complexity],aggregateWatch=24,remaining=Math.max(0,aggregateWatch-input.spentCredits);
  const reserve=Math.min(5,Math.max(band.reserve,2.5+input.requirements*0.08+input.slices*0.25));
  const ceiling=Math.min(band.watch,remaining);
  if(ceiling<reserve+0.5)throw new Error('PLANNER_TASK_BUDGET_EXHAUSTED: preserve current evidence/checkpoint; no new paid planner session');
  return {complexity,ceiling,plannerAbortWatchCredits:ceiling,targetAiCredits:Math.min(band.target,ceiling),reserve,discoveryCeiling:Math.max(0.5,ceiling-reserve),maxDiscoveryCalls:band.calls,maxDiscoveryTools:band.calls*2,maxModelCalls:band.calls+4,relaxed:complexity==='DELTA_SMALL',score:input.requirements+input.slices*2+input.externalEvidenceCount*3,aggregateWatch,priorSpentCredits:input.spentCredits};
}

import { defineTool } from '@github/copilot-sdk';
import * as z from 'zod/v4';
import { listArtifacts, saveArtifact } from './artifacts.js';
import { loadTask } from './state.js';
import { persistProgressivePlanRoot } from './plan-hierarchy.js';
export function makePlannerCheckpointTool(workspace:string|undefined,taskId:string,sessionId:string,requirementVersion:number,promoteProgressive=false) {
  const checkpointSchema=z.object({groups:z.array(z.object({key:z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),summary:z.string().min(1).max(800),criterionIndexes:z.array(z.number().int().min(1)).max(100),requirementIds:z.array(z.string().min(1).max(120)).default([]),dependencies:z.array(z.string().regex(/^[A-Za-z0-9_-]{1,60}$/)).default([])})).max(12),missing:z.array(z.string().min(1).max(300)).max(20)});
  return defineTool('planner_checkpoint',{
    description:'Persist bounded partial planning progress before yielding. This is NOT a validated PLAN or implementation authorization. Criterion indexes are 1-based current acceptance criteria. Re-submit all completed groups; unchanged groups are retained.',
    parameters:checkpointSchema,
    handler:async(raw)=>{
      const input=checkpointSchema.parse(raw);
      const task=await loadTask(workspace,taskId);if(!task||task.requirementVersion!==requirementVersion)throw new Error('PLANNER_CHECKPOINT_STALE');
      const count=task.acceptanceCriteria.length||task.requirementItems?.length||0;
      if(new Set(input.groups.map(g=>g.key)).size!==input.groups.length||input.groups.some(g=>g.criterionIndexes.some(i=>i>count)))throw new Error('PLANNER_CHECKPOINT_INVALID_COVERAGE');
      const prior=(await listArtifacts(workspace,'PLAN_CHECKPOINT',taskId)).filter(a=>a.metadata.requirementVersion===requirementVersion).at(-1);
      const groups=[...new Map([...(prior?.payload.groups??[]),...input.groups].map((g:any)=>[g.key,g])).values()];
      if(groups.length>40)throw new Error('PLANNER_CHECKPOINT_GROUP_LIMIT');
      const covered=[...new Set(groups.flatMap((g:any)=>g.criterionIndexes))] as number[];
      const remainingCriterionIndexes=Array.from({length:count},(_,i)=>i+1).filter(i=>!covered.includes(i));
      const checkpoint=await saveArtifact(workspace,'PLAN_CHECKPOINT',{role:'planner',implementationReady:false,complete:false,coverageBasis:'planner_self_report_not_validation',groups,coveredCriterionIndexes:covered.sort((a,b)=>a-b),remainingCriterionIndexes,missing:input.missing},{taskId,sessionId,requirementVersion});
      if(!promoteProgressive)return checkpoint;
      const root=await persistProgressivePlanRoot(workspace,task,{artifactId:checkpoint.artifactId,requirementVersion,groups,coveredCriterionIndexes:covered,remainingCriterionIndexes,missing:input.missing},sessionId);
      return {...checkpoint,progressiveRootArtifactId:root.artifactId,rootPlanningState:root.planningState};
    },
  });
}
