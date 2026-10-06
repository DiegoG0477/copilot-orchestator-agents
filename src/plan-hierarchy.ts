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
  const checkpointMetadata=await listArtifactMetadata(workspace,"PLAN_CHECKPOINT",task.id);
  const checkpointMeta=checkpointMetadata.filter(item=>Number(item.metadata.requirementVersion)===Number(planPack.requirementVersion||1)).at(-1);
  const checkpoint=checkpointMeta?await loadArtifact(workspace,checkpointMeta.artifactId):null;
  const checkpointGroups=new Map((checkpoint?.payload?.groups??[]).map((group:any)=>[String(group.key),group]));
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
    ];
    const planningGaps = incompleteSlices.map(slice => `slice:${slice.key}:missing_paths_symbols_invariants_or_criteria`);
    const status = blockers.length ? "BLOCKED" : (!groupSlices.length || planningGaps.length) ? "PLANNING" : "READY";
    const promotedCheckpointGroup=checkpointGroups.get(spec.id)??null;
    const payload = {
      role: "planner",
      groupId: spec.id,
      promotedFromCheckpointArtifactId: promotedCheckpointGroup?checkpoint?.artifactId??null:null,
      promotedFromCheckpointGroupKey: promotedCheckpointGroup?spec.id:null,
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
      planningGaps,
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
    checkpointPromotionCount: groupRecords.filter(record=>record.promotedFromCheckpointArtifactId).length,
    promotedFromCheckpointArtifactId: checkpoint?.artifactId??null,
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
    .sort((a:any,b:any)=>Date.parse(a.createdAt||'')-Date.parse(b.createdAt||''))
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
