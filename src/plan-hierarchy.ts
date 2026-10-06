import { listArtifactMetadata, loadArtifact, saveArtifact } from "./artifacts.js";

type PlanSlice = {
  key: string;
  goal: string;
  dependencies?: string[];
  allowedPaths?: string[];
  targetSymbols?: string[];
  acceptanceCriteria?: string[];
  doNotChange?: string[];
};

type PlanGroupSpec = {
  id: string;
  goal: string;
  requirementIds?: string[];
  criterionIndexes?: number[];
  sliceKeys: string[];
  dependencies?: string[];
  blockingDecisionKeys?: string[];
  blockingEvidenceKeys?: string[];
};

function unique(values: unknown[]) {
  return [...new Set(values.map(value => String(value ?? "").trim()).filter(Boolean))];
}

function validateGroupGraph(groups: PlanGroupSpec[]) {
  const byId = new Map(groups.map(group => [group.id, group]));
  if (byId.size !== groups.length) throw new Error("PLAN_HIERARCHY_DUPLICATE_GROUP");
  const criterionIndexes = groups.flatMap(group => group.criterionIndexes ?? []);
  const requirementIds = groups.flatMap(group => group.requirementIds ?? []);
  if (new Set(criterionIndexes).size !== criterionIndexes.length || new Set(requirementIds).size !== requirementIds.length) {
    throw new Error("PLAN_HIERARCHY_DUPLICATE_COVERAGE_ASSIGNMENT");
  }
  for (const group of groups) {
    if (group.dependencies?.some(id => id === group.id || !byId.has(id))) throw new Error(`PLAN_HIERARCHY_INVALID_DEPENDENCY:${group.id}`);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error("PLAN_HIERARCHY_DEPENDENCY_CYCLE");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependencies ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of byId.keys()) visit(id);
  return byId;
}

function planGroups(task: any, planPack: any): { groups: PlanGroupSpec[]; legacyMaterialized: boolean } {
  const plan = planPack.plan ?? {};
  const slices: PlanSlice[] = Array.isArray(plan.slices) ? plan.slices : [];
  const hierarchy = plan.hierarchy;
  if (hierarchy) {
    const groups = hierarchy.groups as PlanGroupSpec[];
    const assigned = groups.flatMap(group => group.sliceKeys);
    if (new Set(assigned).size !== assigned.length || assigned.length !== slices.length || slices.some(slice => !assigned.includes(slice.key))) {
      throw new Error("PLAN_HIERARCHY_SLICE_ASSIGNMENT_INCOMPLETE");
    }
    validateGroupGraph(groups);
    return { groups, legacyMaterialized: false };
  }

  if (!slices.length) return { groups: [], legacyMaterialized: true };
  const criterionIndexes = unique((plan.requirementCoverage ?? []).filter((row: any) => row.disposition === "planned").map((row: any) => row.criterionIndex))
    .map(Number).filter(Number.isInteger).sort((a, b) => a - b);
  const requirementIds = unique((plan.requirementCoverage ?? []).filter((row: any) => row.disposition === "planned").map((row: any) => row.requirementId));
  return {
    groups: [{
      id: "G1",
      goal: `Compatibility group for ${plan.decision ?? "planned"} work`,
      criterionIndexes,
      requirementIds,
      sliceKeys: slices.map(slice => slice.key),
      dependencies: [],
      blockingDecisionKeys: [],
      blockingEvidenceKeys: [],
    }],
    legacyMaterialized: true,
  };
}

export async function persistPlanHierarchy(workspace: string | undefined, task: any, planPack: any) {
  if (!task || task.id !== planPack.taskId || Number(task.requirementVersion || 1) !== Number(planPack.requirementVersion || 1)) {
    throw new Error("PLAN_HIERARCHY_STALE_REQUIREMENTS");
  }
  const plan = planPack.plan ?? {};
  const { groups: specs, legacyMaterialized } = planGroups(task, planPack);
  validateGroupGraph(specs);
  const slices: PlanSlice[] = Array.isArray(plan.slices) ? plan.slices : [];
  const slicesByKey = new Map(slices.map(slice => [slice.key, slice]));
  const coverage = Array.isArray(plan.requirementCoverage) ? plan.requirementCoverage : [];
  const openDecisionKeys = unique((plan.openDecisions ?? []).map((item: any) => item.key));
  const externalEvidenceKeys = unique((plan.externalEvidence ?? []).map((item: any) => item.key));
  const groupRecords: any[] = [];

  for (const spec of specs) {
    const groupSlices = spec.sliceKeys.map(key => slicesByKey.get(key)).filter(Boolean) as PlanSlice[];
    const assignedCoverage = coverage.filter((row: any) =>
      (row.disposition === "planned" && spec.sliceKeys.includes(String(row.target)))
    );
    const criterionIndexes = unique([...(spec.criterionIndexes ?? []), ...assignedCoverage.filter((row: any) => row.criterionIndex != null).map((row: any) => row.criterionIndex)])
      .map(Number).filter(Number.isInteger).sort((a, b) => a - b);
    const requirementIds = unique([...(spec.requirementIds ?? []), ...assignedCoverage.filter((row: any) => row.requirementId != null).map((row: any) => row.requirementId)]);
    const groupCoverage = coverage.filter((row: any) =>
      (row.criterionIndex != null && criterionIndexes.includes(Number(row.criterionIndex))) ||
      (row.requirementId != null && requirementIds.includes(String(row.requirementId))) ||
      (row.disposition === "planned" && spec.sliceKeys.includes(String(row.target)))
    );
    const missingCriteria = criterionIndexes.filter(index => !groupCoverage.some((row: any) => Number(row.criterionIndex) === index));
    const missingRequirements = requirementIds.filter(id => !groupCoverage.some((row: any) => String(row.requirementId) === id));
    const crossGroupTargets = groupCoverage.filter((row: any) => row.disposition === "planned" && !spec.sliceKeys.includes(String(row.target)));
    const decisionsForGroup = (plan.openDecisions ?? []).filter((item: any) =>
      (spec.blockingDecisionKeys ?? []).includes(item.key) ||
      (item.blockingSlices?.length ? item.blockingSlices.some((key: string) => spec.sliceKeys.includes(key) || key === spec.id) : legacyMaterialized)
    ).map((item: any) => item.key);
    const evidenceForGroup = (plan.externalEvidence ?? []).filter((item: any) =>
      (spec.blockingEvidenceKeys ?? []).includes(item.key) ||
      (item.blockingSlices?.length ? item.blockingSlices.some((key: string) => spec.sliceKeys.includes(key) || key === spec.id) : externalEvidenceKeys.includes(item.key))
    ).map((item: any) => item.key);
    const nonExecutableCoverage = groupCoverage.filter((row: any) => row.disposition !== "planned");
    const incompleteSlices = !legacyMaterialized
      ? groupSlices.filter(slice => !slice.allowedPaths?.length || !slice.targetSymbols?.length || !slice.doNotChange?.length || !slice.acceptanceCriteria?.length)
      : [];
    const blockers = [
      ...decisionsForGroup.map((key: string) => `decision:${key}`),
      ...evidenceForGroup.map((key: string) => `external_evidence:${key}`),
      ...missingCriteria.map(index => `criterion:${index}:unmapped`),
      ...missingRequirements.map(id => `requirement:${id}:unmapped`),
      ...nonExecutableCoverage.map((row: any) => `coverage:${row.requirementId ?? row.criterionIndex}:${row.disposition}`),
      ...crossGroupTargets.map((row: any) => `coverage:${row.requirementId ?? row.criterionIndex}:target_outside_group`),
      ...incompleteSlices.map(slice => `slice:${slice.key}:missing_paths_symbols_invariants_or_criteria`),
    ];
    const status = blockers.length ? "BLOCKED" : groupSlices.length ? "READY" : "PLANNING";
    const payload = {
      role: "planner",
      groupId: spec.id,
      goal: spec.goal,
      status,
      requirementIds,
      criterionIndexes,
      dependencies: unique(spec.dependencies ?? []),
      sliceKeys: spec.sliceKeys,
      slices: groupSlices,
      allowedPaths: unique(groupSlices.flatMap(slice => slice.allowedPaths ?? [])),
      targetSymbols: unique(groupSlices.flatMap(slice => slice.targetSymbols ?? [])),
      invariants: unique(groupSlices.flatMap(slice => slice.doNotChange ?? [])),
      acceptanceMappings: groupCoverage,
      sliceAcceptanceMappings: groupSlices.flatMap(slice => (slice.acceptanceCriteria ?? []).map(criterion => ({ sliceKey: slice.key, criterion }))),
      blockers,
      legacyMaterialized,
      implementationReady: status === "READY",
    };
    const record = await saveArtifact(workspace, "PLAN_GROUP", payload, {
      taskId: task.id,
      sessionId: planPack.sessionId,
      planId: planPack.id,
      requirementVersion: planPack.requirementVersion,
      groupId: spec.id,
    });
    groupRecords.push({ ...payload, artifactId: record.artifactId });
  }

  const rootPayload = {
    role: "planner",
    objective: String(plan.hierarchy?.objective ?? task.goal),
    implementationStrategy: String(plan.hierarchy?.implementationStrategy ?? plan.decision ?? "bounded_slices"),
    legacyPlanId: planPack.id,
    groupIds: specs.map(group => group.id),
    groups: groupRecords.map(group => ({
      id: group.groupId,
      goal: group.goal,
      requirementIds: group.requirementIds,
      criterionIndexes: group.criterionIndexes,
      dependencies: group.dependencies,
      sliceKeys: group.sliceKeys,
      status: group.status,
    })),
    dependencyDAG: specs.map(group => ({ groupId: group.id, dependsOn: unique(group.dependencies ?? []) })),
    status: groupRecords.some(record => record.status === "READY") ? "READY" : groupRecords.length ? "BLOCKED" : "PLANNING",
    openDecisionKeys,
    externalEvidenceKeys,
    requirementVersion: planPack.requirementVersion,
    legacyMaterialized,
    implementationReady: groupRecords.some(record => record.status === "READY"),
  };
  const rootRecord = await saveArtifact(workspace, "PLAN_ROOT", rootPayload, {
    taskId: task.id,
    sessionId: planPack.sessionId,
    planId: planPack.id,
    requirementVersion: planPack.requirementVersion,
  });
  return { rootArtifactId: rootRecord.artifactId, root: rootPayload, groups: groupRecords };
}

export async function loadPlanHierarchy(workspace: string | undefined, taskId: string, planId: string, requirementVersion: number) {
  const metadata = await listArtifactMetadata(workspace, "PLAN_ROOT", taskId);
  const rootMeta = metadata.filter(item => item.metadata.planId === planId && Number(item.metadata.requirementVersion) === requirementVersion).at(-1);
  if (!rootMeta) return null;
  const root = await loadArtifact(workspace, rootMeta.artifactId);
  const groupMetadata = await listArtifactMetadata(workspace, "PLAN_GROUP", taskId);
  const groups = await Promise.all(groupMetadata
    .filter(item => item.metadata.planId === planId && Number(item.metadata.requirementVersion) === requirementVersion)
    .map(item => loadArtifact(workspace, item.artifactId)));
  const byId = new Map(groups.map(group => [group.payload.groupId, group]));
  return { rootArtifactId: root.artifactId, root: root.payload, groups: root.payload.groupIds.map((id: string) => byId.get(id)?.payload).filter(Boolean) };
}

export function assertPlanGroupImplementable(hierarchy: any, sliceKey: string, completedSlices: Set<string>) {
  if (!hierarchy) throw new Error("PLAN_HIERARCHY_MISSING");
  const group = hierarchy.groups.find((item: any) => item.sliceKeys.includes(sliceKey));
  if (!group) throw new Error(`PLAN_GROUP_MISSING_FOR_SLICE:${sliceKey}`);
  if (group.status !== "READY" || group.implementationReady !== true) {
    throw new Error(`PLAN_GROUP_NOT_READY:${group.groupId}:${group.blockers.join(",") || group.status}`);
  }
  const byId = new Map(hierarchy.groups.map((item: any) => [item.groupId, item]));
  for (const dependencyId of group.dependencies ?? []) {
    const dependency: any = byId.get(dependencyId);
    if (!dependency) throw new Error(`PLAN_GROUP_DEPENDENCY_MISSING:${dependencyId}`);
    if (dependency.status !== "READY" || dependency.sliceKeys.some((key: string) => !completedSlices.has(key))) {
      throw new Error(`PLAN_GROUP_DEPENDENCY_INCOMPLETE:${dependencyId}`);
    }
  }
  return group;
}

export function materializeLegacyPlanView(planPack: any, hierarchy: any) {
  if (!hierarchy) return planPack?.plan ?? null;
  const byId = new Map(hierarchy.groups.map((group: any) => [group.groupId, group]));
  const slices = hierarchy.root.groupIds.flatMap((id: string) => (byId.get(id) as any)?.slices ?? []);
  return { ...planPack.plan, slices, hierarchyRootArtifactId: hierarchy.rootArtifactId };
}


function validateProgressiveRootGraph(groups:any[],task:any) {
  const ids=new Set<string>();
  for(const group of groups){
    if(!group.id||!group.goal||ids.has(group.id))throw new Error("PROGRESSIVE_ROOT_INVALID_GROUP");
    ids.add(group.id);
    if((group.dependencies??[]).includes(group.id))throw new Error(`PROGRESSIVE_ROOT_SELF_DEPENDENCY:${group.id}`);
  }
  for(const group of groups)for(const dependency of group.dependencies??[])if(!ids.has(dependency))throw new Error(`PROGRESSIVE_ROOT_UNKNOWN_DEPENDENCY:${group.id}:${dependency}`);
  const visiting=new Set<string>(),visited=new Set<string>();
  const byId=new Map(groups.map(group=>[group.id,group]));
  const visit=(id:string)=>{if(visited.has(id))return;if(visiting.has(id))throw new Error("PROGRESSIVE_ROOT_CYCLE");visiting.add(id);for(const dep of byId.get(id)?.dependencies??[])visit(dep);visiting.delete(id);visited.add(id);};
  for(const id of ids)visit(id);
  const criteria=groups.flatMap(group=>group.criterionIndexes??[]),seenCriteria=new Set<number>();
  for(const index of criteria){if(seenCriteria.has(index))throw new Error(`PROGRESSIVE_ROOT_DUPLICATE_CRITERION:${index}`);seenCriteria.add(index);}
  const activeRequirements=(task.requirementItems??[]).filter((item:any)=>item.status==="active").map((item:any)=>String(item.id));
  if(activeRequirements.length){const assigned=groups.flatMap(group=>group.requirementIds??[]),seen=new Set<string>();for(const id of assigned){if(seen.has(id))throw new Error(`PROGRESSIVE_ROOT_DUPLICATE_REQUIREMENT:${id}`);seen.add(id);}for(const id of activeRequirements)if(!seen.has(id))throw new Error(`PROGRESSIVE_ROOT_MISSING_REQUIREMENT:${id}`);for(const id of seen)if(!activeRequirements.includes(id))throw new Error(`PROGRESSIVE_ROOT_UNKNOWN_REQUIREMENT:${id}`);}
}

export type ProgressiveGroupExpansion = {
  groupId:string;
  goal:string;
  slices:PlanSlice[];
  blockingDecisionKeys?:string[];
  blockingEvidenceKeys?:string[];
};

export async function persistProgressivePlanRoot(workspace:string|undefined,task:any,checkpoint:any,sessionId:string) {
  if(!task||Number(task.requirementVersion||1)!==Number(checkpoint.requirementVersion||checkpoint.metadata?.requirementVersion||1))throw new Error("PROGRESSIVE_ROOT_STALE_REQUIREMENTS");
  const groups=(checkpoint.groups??checkpoint.payload?.groups??[]).map((group:any)=>({
    id:String(group.key),goal:String(group.summary),criterionIndexes:(group.criterionIndexes??[]).map(Number),requirementIds:unique(group.requirementIds??[]),
    dependencies:unique(group.dependencies??[]),sliceKeys:[],status:"PLANNING",implementationReady:false,
  }));
  validateProgressiveRootGraph(groups,task);
  const count=task.acceptanceCriteria?.length||0;
  const covered=[...new Set(groups.flatMap((group:any)=>group.criterionIndexes))].sort((a:any,b:any)=>a-b);
  if(covered.some((index:any)=>!Number.isInteger(index)||index<1||index>count))throw new Error("PROGRESSIVE_ROOT_INVALID_COVERAGE");
  const remaining=Array.from({length:count},(_,i)=>i+1).filter(index=>!covered.includes(index));
  const payload={
    role:"planner",progressive:true,planningState:remaining.length?"DRAFT":"ROOT_READY",objective:String(task.goal),implementationStrategy:"progressive_on_demand",
    progressivePlanId:`PROGRESSIVE-${task.id}-v${task.requirementVersion||1}`,sourceCheckpointId:checkpoint.artifactId??null,sourcePackId:checkpoint.sourcePackId??null,
    groupIds:groups.map((group:any)=>group.id),groups,dependencyDAG:groups.map((group:any)=>({groupId:group.id,dependsOn:group.dependencies})),
    status:remaining.length?"PLANNING":"READY",coveredCriterionIndexes:covered,remainingCriterionIndexes:remaining,requirementVersion:task.requirementVersion||1,
    implementationReady:false,expandedGroupIds:[],validatedGroupIds:[],
  };
  const record=await saveArtifact(workspace,"PLAN_ROOT",payload,{taskId:task.id,sessionId,planId:payload.progressivePlanId,requirementVersion:task.requirementVersion||1,progressive:true});
  return {...payload,artifactId:record.artifactId};
}

export async function loadProgressivePlanRoot(workspace:string|undefined,taskId:string,rootArtifactId?:string|null,requirementVersion?:number) {
  if(rootArtifactId){
    const artifact=await loadArtifact(workspace,rootArtifactId);
    if(artifact.kind!=="PLAN_ROOT"||artifact.metadata.taskId!==taskId||artifact.payload.progressive!==true)throw new Error("PROGRESSIVE_ROOT_INVALID");
    if(requirementVersion!=null&&Number(artifact.metadata.requirementVersion)!==Number(requirementVersion))throw new Error("PROGRESSIVE_ROOT_STALE_REQUIREMENTS");
    return {artifactId:artifact.artifactId,...artifact.payload};
  }
  const roots=await listArtifactMetadata(workspace,"PLAN_ROOT",taskId);
  const current=roots.filter(item=>item.metadata.progressive===true&&(requirementVersion==null||Number(item.metadata.requirementVersion)===Number(requirementVersion))).at(-1);
  if(!current)return null;
  const artifact=await loadArtifact(workspace,current.artifactId);return {artifactId:artifact.artifactId,...artifact.payload};
}

export async function expandProgressivePlanGroup(workspace:string|undefined,task:any,rootArtifactId:string,expansion:ProgressiveGroupExpansion,sessionId:string) {
  const root=await loadProgressivePlanRoot(workspace,task.id,rootArtifactId,task.requirementVersion||1);if(!root)throw new Error("PROGRESSIVE_ROOT_MISSING");
  const spec=root.groups.find((group:any)=>group.id===expansion.groupId);if(!spec)throw new Error(`PROGRESSIVE_GROUP_UNKNOWN:${expansion.groupId}`);
  if(["READY","VALIDATED"].includes(spec.status))return {reused:true,root,group:spec};
  const slices=expansion.slices??[];
  if(!slices.length)throw new Error("PROGRESSIVE_GROUP_EMPTY");
  const keys=unique(slices.map(slice=>slice.key));if(keys.length!==slices.length)throw new Error("PROGRESSIVE_GROUP_DUPLICATE_SLICE");
  const incomplete=slices.filter(slice=>!slice.allowedPaths?.length||!slice.targetSymbols?.length||!slice.acceptanceCriteria?.length||!slice.doNotChange?.length);
  if(incomplete.length)throw new Error(`PROGRESSIVE_GROUP_INCOMPLETE_SLICE:${incomplete.map(slice=>slice.key).join(",")}`);
  const blockers=[...(expansion.blockingDecisionKeys??[]).map(key=>`decision:${key}`),...(expansion.blockingEvidenceKeys??[]).map(key=>`external_evidence:${key}`)];
  const payload={role:"planner",progressive:true,progressivePlanId:root.progressivePlanId,planRootArtifactId:root.artifactId,groupId:spec.id,goal:expansion.goal||spec.goal,
    status:blockers.length?"BLOCKED":"READY",requirementIds:spec.requirementIds??[],criterionIndexes:spec.criterionIndexes??[],dependencies:spec.dependencies??[],
    sliceKeys:keys,slices,allowedPaths:unique(slices.flatMap(slice=>slice.allowedPaths??[])),targetSymbols:unique(slices.flatMap(slice=>slice.targetSymbols??[])),
    invariants:unique(slices.flatMap(slice=>slice.doNotChange??[])),blockers,implementationReady:blockers.length===0};
  const groupRecord=await saveArtifact(workspace,"PLAN_GROUP",payload,{taskId:task.id,sessionId,planId:root.progressivePlanId,requirementVersion:task.requirementVersion||1,groupId:spec.id,progressive:true,rootArtifactId:root.artifactId});
  const groups=root.groups.map((group:any)=>group.id===spec.id?{...group,status:payload.status,implementationReady:payload.implementationReady,sliceKeys:keys,artifactId:groupRecord.artifactId}:group);
  const rootPayload={...root,artifactId:undefined,groups,expandedGroupIds:unique([...root.expandedGroupIds,spec.id]),implementationReady:groups.some((group:any)=>group.status==="READY"),status:groups.some((group:any)=>group.status==="READY")?"READY":root.status,supersedesRootArtifactId:root.artifactId};
  const nextRoot=await saveArtifact(workspace,"PLAN_ROOT",rootPayload,{taskId:task.id,sessionId,planId:root.progressivePlanId,requirementVersion:task.requirementVersion||1,progressive:true});
  return {reused:false,root:{...rootPayload,artifactId:nextRoot.artifactId},group:{...payload,artifactId:groupRecord.artifactId}};
}

export function assertProgressiveGroupImplementable(root:any,groupId:string) {
  const group=root?.groups?.find((item:any)=>item.id===groupId);if(!group)throw new Error(`PROGRESSIVE_GROUP_UNKNOWN:${groupId}`);
  if(group.status!=="READY"||group.implementationReady!==true)throw new Error(`PROGRESSIVE_GROUP_NOT_READY:${groupId}:${group.status}`);
  for(const dependencyId of group.dependencies??[]){
    const dependency=root.groups.find((item:any)=>item.id===dependencyId);
    if(!dependency||dependency.status!=="VALIDATED")throw new Error(`PROGRESSIVE_GROUP_DEPENDENCY_INCOMPLETE:${dependencyId}`);
  }
  return group;
}

export async function markProgressiveGroupValidated(workspace:string|undefined,task:any,rootArtifactId:string,groupId:string,validationPackId:string) {
  const root=await loadProgressivePlanRoot(workspace,task.id,rootArtifactId,task.requirementVersion||1);if(!root)throw new Error("PROGRESSIVE_ROOT_MISSING");
  const group=root.groups.find((item:any)=>item.id===groupId);if(!group)throw new Error(`PROGRESSIVE_GROUP_UNKNOWN:${groupId}`);
  const groups=root.groups.map((item:any)=>item.id===groupId?{...item,status:"VALIDATED",implementationReady:false,validationPackId}:item);
  const rootPayload={...root,artifactId:undefined,groups,validatedGroupIds:unique([...root.validatedGroupIds,groupId]),status:groups.every((item:any)=>item.status==="VALIDATED")?"COMPLETED":groups.some((item:any)=>item.status==="READY")?"READY":"PLANNING",implementationReady:groups.some((item:any)=>item.status==="READY"),supersedesRootArtifactId:root.artifactId};
  const record=await saveArtifact(workspace,"PLAN_ROOT",rootPayload,{taskId:task.id,planId:root.progressivePlanId,requirementVersion:task.requirementVersion||1,progressive:true});
  return {...rootPayload,artifactId:record.artifactId};
}
