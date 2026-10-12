import {loadPlanHierarchy,materializeLegacyPlanView} from "./plan-hierarchy.js";
import { latestCurrentPackForTask, decisionIsCurrent } from "./state.js";
import { loadCodeProfile, loadSprint, loadTask } from "./state.js";
import { failureHistory, repairGovernor, stopBlocks } from "./failures.js";
import { latestArtifact, saveArtifact, listArtifactMetadata } from "./artifacts.js";
import { validInsights } from "./insights.js";
import {adaptiveContext} from './adaptive.js';
export type HandoffRole = "implementation" | "validator" | "scout" | "advisor" | "critic" | "writer" | "planner" | "reviewer";
export async function compileTaskCapsule(workspace: string | undefined, taskId: string, role: HandoffRole, sliceKey?: string | null, instruction?: string) {
  const task = await loadTask(workspace, taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);
  const [sprint, evidence, plan, persistedValidation, codeProfile, history, implementationResult, writerResult, manifest, insights] = await Promise.all([
    loadSprint(workspace), latestCurrentPackForTask(workspace, "EVID", taskId), latestCurrentPackForTask(workspace, "PLAN", taskId), latestCurrentPackForTask(workspace, "VALID", taskId), loadCodeProfile(workspace), failureHistory(workspace, taskId), latestArtifact(workspace, "WORKER_RESULT_PACK", taskId, "implementation"), latestArtifact(workspace, "WORKER_RESULT_PACK", taskId, "writer"), latestArtifact(workspace, "CHANGE_MANIFEST", taskId), task.repo ? validInsights(workspace, task) : Promise.resolve({ valid: [], invalidated: [] }),
  ]);
  const validation = persistedValidation && (persistedValidation.requirementVersion ?? 1) === (task.requirementVersion || 1) ? persistedValidation : null;
  const currentHistory = history.filter(f => (f.requirementVersion ?? 1) === (task.requirementVersion || 1));
  const effectivePlan=plan?materializeLegacyPlanView(plan,await loadPlanHierarchy(workspace,task.id,plan.id,task.requirementVersion||1)):null;
  const slice = effectivePlan?.slices?.find((s: any) => s.key === sliceKey) ?? null;
  if (sliceKey && !slice) throw new Error(`Unknown PLAN slice ${sliceKey}`);
  const pointers = [evidence, persistedValidation, plan].filter(Boolean).map(p => ({ id: p!.id, kind: p!.id.split("-")[0] }));
  const latestResult = [implementationResult, writerResult].filter(Boolean).sort((a,b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  if (latestResult) pointers.push({ id: latestResult.artifactId, kind: "WORKER_RESULT_PACK" });
  if (manifest) pointers.push({ id: manifest.artifactId, kind: "CHANGE_MANIFEST" });
  for(const failure of (await listArtifactMetadata(workspace,"TOOL_FAILURE_ARTIFACT",taskId)).slice(-10))pointers.push({id:failure.artifactId,kind:"TOOL_FAILURE_ARTIFACT"});
  if (codeProfile) pointers.push({ id: "CODE_PROFILE", kind: "CODE_PROFILE" });
  const decisions = (sprint?.pendingDecisions ?? []).filter(d => d.status === "resolved" && (!d.taskId || decisionIsCurrent(d, task))).map(d => ({ id: d.id, category: d.category, answer: d.answer, resolutionCode: d.resolutionCode }));
  const capsule: Record<string, any> = {
    kind: "TASK_CAPSULE", role, taskId, status: task.status, requirementVersion: task.requirementVersion || 1, objective: task.goal,
    currentSlice: slice ? { planId: plan!.id, ...slice } : null,
    requirementItems: task.requirementItems ?? [], workflowConstraints: task.workflowConstraints ?? {},
    acceptanceCriteria: slice?.acceptanceCriteria ?? task.acceptanceCriteria,
    hardInvariants: [...(sprint?.constraints ?? []), ...(task.constraints ?? []), ...(slice?.doNotChange ?? [])],
    planningRequired: Boolean(task.planningRequired), planRevisionRequired: Boolean(task.planRevisionRequired), executionPolicy: task.executionPolicy ?? null, approvedScopeChanges: task.approvedScopeChanges ?? [],
    resolvedDecisions: decisions, pendingDecisions: (sprint?.pendingDecisions ?? []).filter(d => d.status === "pending" && (!d.taskId || decisionIsCurrent(d, task))).map(d => ({ id: d.id, question: d.question })),
    knownEvidence: evidence ? { id: evidence.id, route: evidence.recommendedAction, summary: String(evidence.content ?? "").slice(0, 1200), coordinationRisk: evidence.coordinationRisk } : null,
    changedFiles: manifest?.payload.workerChangedFiles ?? [], repoChangedFiles: manifest?.payload.changedFiles ?? [], workerDeltaCoverage: manifest?.payload.workerDeltaCoverage ?? "absent", relevantSymbols: slice?.targetSymbols ?? manifest?.payload.changedSymbols ?? validation?.failure?.targetSymbols ?? [],
    lastFailureFingerprint: currentHistory.at(-1)?.progress === "criterion-closed" ? null : currentHistory.at(-1)?.fingerprint ?? null, repairGovernor: repairGovernor(currentHistory),
    doNotRediscover: [...insights.valid.map(i => ({ key: i.key, facts: i.facts, artifactId: i.artifactId })), ...(evidence ? [{ evidenceId: evidence.id, instruction: "Use established evidence; inspect only an exact unresolved gap." }] : [])],
    nextPermittedAction: validation?.recommendedAction === "stop" && !stopBlocks(validation, plan?.id, sliceKey) ? "cheap" : validation?.recommendedAction ?? evidence?.recommendedAction ?? "inspect_exact_scope",
    artifactPointers: pointers, freshContext: true, instruction: instruction ?? null,
    style: codeProfile ? { profile: codeProfile.content.slice(0, 1600), artifactPointer: "CODE_PROFILE" } : null,
  };
  if (["implementation", "writer"].includes(role)) {
    capsule.fixPack = validation?.failure ?? null;
    capsule.previousResult = latestResult ? { artifactId: latestResult.artifactId, summary: String(latestResult.payload.content ?? "").slice(0, 1200) } : null;
  }
  if (["validator", "reviewer"].includes(role)) {
    capsule.validation = { acceptanceState: validation?.finalCoverage ?? null, testHarness: validation?.failure?.testHarness ?? null, knownRisks: manifest?.payload.riskFlags ?? [], prohibitedMutations: ["source_edits", "git_mutations", "deploy", "host_service_mutation"] };
    capsule.changeManifest = manifest?.payload ?? null;
    const {listGitOperations}=await import("./state.js");
    capsule.gitPrepareReceipts=(await listGitOperations(workspace,taskId)).filter(op=>op.kind==="prepare_commit").slice(-5);
  }
  if (["advisor", "critic", "planner"].includes(role)) {
    capsule.failureHistory = currentHistory.slice(-8);
    capsule.changeManifest = manifest?.payload ?? null;
    capsule.contradictions = task.planRevisionRequired ? ["PLAN stale against current requirements"] : [];
    capsule.permittedTransitions = ["CONTINUE", "VALIDATE", "REPAIR", "ROLLOVER", "ESCALATE_ADVISOR", "STOP"];
  }
  if (role === "scout") capsule.evidenceGap = instruction ?? "Resolve only current missing evidence";
  if (task.planningRequired && (!plan || task.planRevisionRequired)) capsule.nextPermittedAction = "refresh_evidence_and_plan";
  if (capsule.repairGovernor.blocked) capsule.nextPermittedAction = `diagnose_${capsule.repairGovernor.route}`;
  const adaptive=await adaptiveContext(workspace,task,role,capsule.changedFiles);
  capsule.capabilityRoute=adaptive.route;capsule.designProfile=adaptive.designProfile;capsule.visualSpec=adaptive.visualSpec;
  capsule.debugPack=adaptive.debug?{artifactId:adaptive.debug.artifactId,...adaptive.debug.payload}:null;
  if(capsule.debugPack?.phase==='ARCHITECTURE_REVIEW')capsule.nextPermittedAction='diagnose_architecture';
  const {loadShadow}=await import('./shadow.js');const shadow=task.workerSessions.at(-1)?await loadShadow(workspace,task.workerSessions.at(-1)!):null;
  if(shadow)capsule.shadow={id:shadow.id,root:shadow.root,realRepo:shadow.repo,candidateId:shadow.candidateId??null,publication:'shadow_publish requires scope, policy, PatchGraph, Validator and CAS'};
  return capsule;
}
export async function compileHandoff(workspace: string | undefined, taskId: string, role: HandoffRole, sliceKey?: string | null, instruction?: string) {
  const capsule = await compileTaskCapsule(workspace, taskId, role, sliceKey, instruction);
  const handle = await saveArtifact(workspace, "TASK_CAPSULE", capsule, { taskId, role, requirementVersion: capsule.requirementVersion, sliceKey: sliceKey ?? null });
  return { ...handle, capsule, estimatedTokens: Math.ceil(JSON.stringify(capsule).length / 4) };
}
