import { processIdentity, workerRecovery, type ProcessIdentity } from './worker-lifecycle.js';
import { withStateLock } from './state-lock.js';
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile, appendFile, stat, rename, link, unlink } from "node:fs/promises";
import path from "node:path";
import { recordFailure, parseStopScope, serialized } from "./failures.js";

import { type RequirementItem, type WorkflowConstraints, type BlockerPack, parseEvidenceClaims, rolloverAuthority } from "./intelligence.js";
import { validateRequirements, assertDeferralAuthority } from "./requirements.js";
import { evaluateFinalCoverageContract, linkExactRequirementCoverage } from "./final-coverage.js";

export type TaskStatus = "planned" | "active" | "blocked" | "completed" | "completed_with_deferred_validation" | "cancelled";
export type TaskWorkKind = "investigation" | "validation" | "documentation" | "implementation" | "mixed";

export type SupervisorBinding = {
  client: string;
  externalSessionId?: string | null;
  boundAt: string;
};

export type DecisionCategory =
  | "scope"
  | "workflow"
  | "architecture"
  | "validation"
  | "git"
  | "deployment"
  | "budget"
  | "escalation"
  | "requirement"
  | "other";

export type DecisionRequest = {
  requirementVersion?: number;
  id: string;
  taskId?: string | null;
  category: DecisionCategory;
  question: string;
  options: string[];
  recommendation?: string | null;
  context?: string | null;
  sourceWorkerSessionId?: string | null;
  requiresFreshUserReply?: boolean;
  freshUserReplyConfirmed?: boolean;
  persistHint?: "decision" | "constraint" | "preference" | "none";
  status: "pending" | "resolved" | "cancelled";
  answer?: string | null;
  resolutionCode?: string | null;
  consumedAt?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
};

export type SprintState = {
  schemaVersion: 1;
  id: string;
  title: string;
  projectKey: string;
  goal: string;
  status: "active" | "closed";
  currentFocus: string | null;
  createdAt: string;
  updatedAt: string;
  active: string[];
  blocked: string[];
  completed: string[];
  decisions: string[];
  constraints?: string[];
  preferences?: string[];
  pendingDecisions?: DecisionRequest[];
  supervisorBindings: SupervisorBinding[];
};

export type RequirementRevision = {
  at: string;
  summary: string;
  previousGoal: string;
  previousAcceptanceCriteria: string[];
  previousRequirementItems?: RequirementItem[];
};

export type ValidationAuthorization = {
  requirementVersion?: number;
  enabled: boolean;
  maxTaskAiCredits: number;
  capabilities: Array<"readonly" | "focused_tests" | "docker_readonly">;
  note: string;
  grantedAt: string;
};

export type RolloverAuthorization = {
  requirementVersion?: number;
  enabled: boolean;
  profile: "cheap";
  maxRollovers: number;
  maxTaskAiCredits: number;
  until: string;
  note: string;
  grantedAt: string;
  decisionId?: string | null;
  consumedRollovers: number;
};

export type PremiumExecutionAuthorization = {
  requirementVersion?: number;
  enabled: boolean;
  planId: string;
  profile: "default";
  maxDefaultLanes: number;
  maxAiCredits: number;
  until: string;
  note: string;
  grantedAt: string;
  decisionId: string;
  consumedLanes: number;
};

export type PlanSliceCompletion = {
  planId: string;
  sliceKey: string;
  validationPackId: string;
  completedAt: string;
};


export type WriteScope = {
  exactPaths: string[]; allowedDirectories: string[]; allowCreate: boolean; allowDelete: boolean;
};

export type TaskExecutionPolicy = {
  requirementVersion?: number;
  networkPolicy?: "none" | "localhost" | "unrestricted";
  networkDomains?: string[];
  registryDownloads?:boolean;
  outputDirs?: string[];
  caches?: Array<"maven" | "gradle" | "npm" | "go" | "cargo">;
  editProduction: boolean;
  editTests: boolean;
  runTests: boolean;
  runBuild: boolean;
  commit: boolean;
  note?: string | null;
  updatedAt: string;
};


export type TaskState = {
  capabilitySettings?: {mode:'auto'|'manual'|'off';capabilities:string[];disabled?:string[];evaluationCandidates?:string[];designDriver?:'openai-frontend'|'taste'|'gpt-taste';explicitDesign?:boolean;visualDials?:{DESIGN_VARIANCE:number;MOTION_INTENSITY:number;VISUAL_DENSITY:number}};
  requirementItems?: RequirementItem[];
  workflowConstraints?: WorkflowConstraints;
  blockerPack?: BlockerPack | null;
  userActionRequired?: Record<string, unknown> | null;
  executionMode?: "REPO_ENGINEERING";
  advisorAuthorization?: {
    requirementVersion?: number;
    enabled: boolean; maxInvocations: number; maxTaskAiCredits: number; until: string;
    note: string; decisionId: string; grantedAt: string;
  } | null;
  id: string;
  title: string;
  goal: string;
  objectiveKey?: string | null;
  workKind?: TaskWorkKind;
  repo?: string | null;
  status: TaskStatus;
  acceptanceCriteria: string[];
  requirementVersion?: number;
  requirementHistory?: RequirementRevision[];
  constraints?: string[];
  approvedScopeChanges?: string[];
  baselineSnapshotId?: string | null;
  createdAt: string;
  updatedAt: string;
  workerSessions: string[];
  latestResult?: string | null;
  latestCredits?: number | null;
  blockedReason?: string | null;
  latestEvidencePackId?: string | null;
  latestValidationPackId?: string | null;
  validationAuthorization?: ValidationAuthorization | null;
  rolloverAuthorization?: RolloverAuthorization | null;
  premiumExecutionAuthorization?: PremiumExecutionAuthorization | null;
  latestPremiumProbePackId?: string | null;
  completedPlanSlices?: PlanSliceCompletion[];
  planningRequired?: boolean;
  planRevisionRequired?: boolean;
  executionPolicy?: TaskExecutionPolicy | null;
  writeScope?: WriteScope | null;
  supportingReadRoots?: string[];
};

export type WorkerState = {
  providerId?: 'github' | 'openadapter';
  routingDecisionId?: string;
  startupFailure?: {phase: 'before_first_turn'; error: string; creditsObserved: false};
  cheapRouting?: import('./cheap-routing.js').CheapRoutingDecision;
  contextAiCreditsSpent?: number;
  recoveredFromSessionId?: string | null;
  sessionId: string;
  taskId?: string | null;
  repo: string;
  profile?: string | null;
  model: string;
  maxAiCredits?: number | null;
  targetAiCredits?: number | null;
  status: "running" | "completed" | "failed" | "paused";
  createdAt: string;
  updatedAt: string;
  lastCredits?: number | null;
  lastRunId?: string | null;
  ownerInstanceId?: string | null;
  ownerProcess?: ProcessIdentity;
  role?: "scout" | "validator" | "writer" | "planner" | "implementation" | "reviewer" | "critic" | "advisor";
  allowedPaths?: string[];
  validatorCapabilities?: Array<"readonly" | "focused_tests" | "docker_readonly">;
  plugins?: string[];
  readRoots?: string[];
  allowShell?: boolean;
  planId?: string | null;
  planSliceKey?: string | null;
  escalationContract?: {
    sourcePackId: string;
    targetSymbols: string[];
    ownedPaths: string[];
    intendedSemanticChange: string;
    cheapLimitation: string;
  } | null;
  rolloverFromSessionId?: string | null;
  rolloverReason?: string | null;
  rolloverAuthority?: string;
};

export type WorkersFile = { workers: WorkerState[] };

const now = () => new Date().toISOString();

function sanitizeKey(value: string) {
  const out = value.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return out.slice(0, 12) || "TASK";
}

function dayStamp() {
  return new Date().toISOString().slice(0, 10).replaceAll("-", "");
}

export function resolveWorkspace(workspace?: string) {
  return path.resolve(workspace || process.env.ORCHESTRATOR_WORKSPACE || process.cwd());
}

export function statePaths(workspace?: string) {
  const root = path.join(resolveWorkspace(workspace), ".orchestrator");
  return {
    root,
    sprint: path.join(root, "sprint.json"),
    decisions: path.join(root, "decisions.md"),
    taskEvents: path.join(root, "tasks.jsonl"),
    tasks: path.join(root, "tasks"),
    workers: path.join(root, "workers.json"),
    runs: path.join(root, "runs"),
    baselines: path.join(root, "baselines"),
    evidence: path.join(root, "evidence"),
    validations: path.join(root, "validations"),
    premiumPlans: path.join(root, "premium-plans"),
    gitOps: path.join(root, "git-operations.jsonl"),
    codeProfile: path.join(root, "code-profile.json"),
  };
}

async function exists(file: string) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function writeJson(file: string, value: unknown) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", "utf8");
  await rename(temporary, file);
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

async function initializeStateFile(file:string,content:string){
  const temporary=`${file}.${randomUUID()}.tmp`;
  await writeFile(temporary,content,'utf8');
  try{await link(temporary,file);}catch(error:any){if(error.code!=='EEXIST')throw error;}finally{await unlink(temporary);}
}

export async function ensureStateDirs(workspace?: string) {
  const p = statePaths(workspace);
  await mkdir(p.tasks, { recursive: true });
  await mkdir(p.runs, { recursive: true });
  await mkdir(p.baselines, { recursive: true });
  await mkdir(p.evidence, { recursive: true });
  await mkdir(p.validations, { recursive: true });
  await mkdir(p.premiumPlans, { recursive: true });
  if (!(await exists(p.workers))) await initializeStateFile(p.workers, JSON.stringify({workers:[]}));
  if (!(await exists(p.taskEvents))) await initializeStateFile(p.taskEvents, "");
  if (!(await exists(p.gitOps))) await initializeStateFile(p.gitOps, "");
  if (!(await exists(p.decisions))) await initializeStateFile(p.decisions, "# Sprint decisions\n\n");
  return p;
}

export type CodeProfileState = {
  schemaVersion: 1;
  repo: string;
  branch?: string | null;
  generatedAt: string;
  model: string;
  profile: string;
  content: string;
  usage?: Record<string, unknown> | null;
  sourceEvidence?:string[];
};

export async function saveCodeProfile(workspace: string | undefined, value: CodeProfileState) {
  const p = await ensureStateDirs(workspace);
  await writeJson(p.codeProfile, value);
  return value;
}

export async function loadCodeProfile(workspace?: string): Promise<CodeProfileState | null> {
  const p = statePaths(workspace);
  if (!(await exists(p.codeProfile))) return null;
  return readJson<CodeProfileState>(p.codeProfile);
}

export async function loadSprint(workspace?: string): Promise<SprintState | null> {
  const p = statePaths(workspace);
  if (!(await exists(p.sprint))) return null;
  return readJson<SprintState>(p.sprint);
}

async function saveSprint(workspace: string | undefined, sprint: SprintState) {
  const p = await ensureStateDirs(workspace);
  sprint.updatedAt = now();
  await writeJson(p.sprint, sprint);
  return sprint;
}

export async function listTasks(workspace?: string): Promise<TaskState[]> {
  const p = await ensureStateDirs(workspace);
  const files = (await readdir(p.tasks)).filter((f) => f.endsWith(".json")).sort();
  const out: TaskState[] = [];
  for (const file of files) { const task = await loadTask(workspace, file.slice(0,-5)); if (task) out.push(task); }
  return out;
}

async function refreshIndexes(workspace?: string) {
  const sprint = await loadSprint(workspace);
  if (!sprint) return null;
  const tasks = await listTasks(workspace);
  sprint.active = tasks.filter((t) => t.status === "active" || t.status === "planned").map((t) => t.id);
  sprint.blocked = tasks.filter((t) => t.status === "blocked").map((t) => t.id);
  sprint.completed = tasks.filter((t) => ["completed", "completed_with_deferred_validation"].includes(t.status)).map((t) => t.id);
  await saveSprint(workspace, sprint);
  return sprint;
}

export async function ensureSprint(input: {
  workspace?: string;
  title?: string;
  projectKey?: string;
  goal?: string;
  supervisorClient?: string;
  externalSessionId?: string;
  forceNew?: boolean;
}) {
  await ensureStateDirs(input.workspace);
  const existing = await loadSprint(input.workspace);
  if (existing && existing.status === "active" && !input.forceNew) {
    let changed = false;
    if (input.goal && !existing.goal) { existing.goal = input.goal; changed = true; }
    if (input.title && existing.title === "Active sprint") { existing.title = input.title; changed = true; }
    if (input.supervisorClient) {
      const duplicate = existing.supervisorBindings.some((b) => b.client === input.supervisorClient && (b.externalSessionId ?? null) === (input.externalSessionId ?? null));
      if (!duplicate) {
        existing.supervisorBindings.push({ client: input.supervisorClient, externalSessionId: input.externalSessionId ?? null, boundAt: now() });
        changed = true;
      }
    }
    if (changed) await saveSprint(input.workspace, existing);
    return existing;
  }

  if (existing && existing.status === "active" && input.forceNew) {
    throw new Error("An active sprint already exists. Close/archive it before forceNew in this demo to avoid accidental state loss.");
  }

  const key = sanitizeKey(input.projectKey || "TASK");
  const sprint: SprintState = {
    schemaVersion: 1,
    id: `SPR-${dayStamp()}-${randomUUID().slice(0, 8)}`,
    title: input.title || "Active sprint",
    projectKey: key,
    goal: input.goal || "",
    status: "active",
    currentFocus: null,
    createdAt: now(),
    updatedAt: now(),
    active: [],
    blocked: [],
    completed: [],
    decisions: [],
    constraints: [],
    preferences: [],
    pendingDecisions: [],
    supervisorBindings: input.supervisorClient ? [{ client: input.supervisorClient, externalSessionId: input.externalSessionId ?? null, boundAt: now() }] : [],
  };
  return saveSprint(input.workspace, sprint);
}

export async function bindSupervisor(input: {
  workspace?: string;
  client: string;
  externalSessionId?: string;
}) {
  const sprint = await loadSprint(input.workspace);
  if (!sprint) throw new Error("No active sprint. Call ensure_sprint first.");
  const duplicate = sprint.supervisorBindings.some((b) => b.client === input.client && (b.externalSessionId ?? null) === (input.externalSessionId ?? null));
  if (!duplicate) sprint.supervisorBindings.push({ client: input.client, externalSessionId: input.externalSessionId ?? null, boundAt: now() });
  return saveSprint(input.workspace, sprint);
}

export async function checkpointSprint(input: {
  workspace?: string;
  goal?: string;
  currentFocus?: string | null;
  decisionsToAdd?: string[];
  constraintsToAdd?: string[];
  constraintsToRemove?: string[];
  preferencesToAdd?: string[];
  preferencesToRemove?: string[];
  supervisorClient?: string;
  externalSessionId?: string;
}) {
  const sprint = await loadSprint(input.workspace);
  if (!sprint) throw new Error("No active sprint. Call ensure_sprint first.");
  if (input.goal !== undefined) sprint.goal = input.goal;
  if (input.currentFocus !== undefined) sprint.currentFocus = input.currentFocus;
  const freshDecisions = (input.decisionsToAdd || []).map((d) => d.trim()).filter(Boolean).filter((d) => !sprint.decisions.includes(d));
  if (freshDecisions.length) {
    sprint.decisions.push(...freshDecisions);
    const p = statePaths(input.workspace);
    for (const d of freshDecisions) await appendFile(p.decisions, `- ${now()} — ${d}\n`, "utf8");
  }

  sprint.constraints ||= [];
  const addConstraints = (input.constraintsToAdd || []).map((d) => d.trim()).filter(Boolean);
  for (const constraint of addConstraints) {
    if (!sprint.constraints.includes(constraint)) sprint.constraints.push(constraint);
  }
  const removeConstraints = new Set((input.constraintsToRemove || []).map((d) => d.trim()).filter(Boolean));
  if (removeConstraints.size) sprint.constraints = sprint.constraints.filter((d) => !removeConstraints.has(d));

  sprint.preferences ||= [];
  for (const preference of (input.preferencesToAdd || []).map((d) => d.trim()).filter(Boolean)) {
    if (!sprint.preferences.includes(preference)) sprint.preferences.push(preference);
  }
  const removePreferences = new Set((input.preferencesToRemove || []).map((d) => d.trim()).filter(Boolean));
  if (removePreferences.size) sprint.preferences = sprint.preferences.filter((d) => !removePreferences.has(d));

  if (input.supervisorClient) {
    const duplicate = sprint.supervisorBindings.some((b) => b.client === input.supervisorClient && (b.externalSessionId ?? null) === (input.externalSessionId ?? null));
    if (!duplicate) sprint.supervisorBindings.push({ client: input.supervisorClient, externalSessionId: input.externalSessionId ?? null, boundAt: now() });
  }
  await saveSprint(input.workspace, sprint);
  return refreshIndexes(input.workspace);
}

async function nextTaskId(workspace: string | undefined, key: string) {
  const tasks = await listTasks(workspace);
  let max = 0;
  for (const t of tasks) {
    const m = t.id.match(/-(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${sanitizeKey(key)}-${String(max + 1).padStart(3, "0")}`;
}

async function appendTaskEvent(workspace: string | undefined, event: Record<string, unknown>) {
  const p = await ensureStateDirs(workspace);
  await appendFile(p.taskEvents, JSON.stringify({ at: now(), ...event }) + "\n", "utf8");
}

async function createTaskInternal(input: {
  requirementItems?: RequirementItem[];
  workflowConstraints?: WorkflowConstraints;
  workspace?: string;
  id?: string;
  title: string;
  goal: string;
  repo?: string;
  status?: TaskStatus;
  acceptanceCriteria?: string[];
  constraints?: string[];
  approvedScopeChanges?: string[];
  supportingReadRoots?: string[];
  executionPolicy?: TaskExecutionPolicy | null;
  writeScope?: WriteScope | null;
  objectiveKey?: string;
  workKind?: TaskWorkKind;
}) {
  const sprint = await loadSprint(input.workspace);
  if (!sprint) throw new Error("No active sprint. Call ensure_sprint first.");

  const objectiveKey = input.objectiveKey?.trim().toLowerCase() || "";
  if (objectiveKey && !input.id) {
    const existing = (await listTasks(input.workspace)).find((task) =>
      (task.objectiveKey || "").trim().toLowerCase() === objectiveKey &&
      task.status !== "cancelled"
    );
    if (existing) {
      await appendTaskEvent(input.workspace, {
        type: "task.reused",
        taskId: existing.id,
        objectiveKey,
        requestedTitle: input.title,
      });
      return existing;
    }
  }

  const id = input.id || await nextTaskId(input.workspace, sprint.projectKey);
  validateRequirements(input.requirementItems ?? []);
  if(input.workflowConstraints?.repoRequired === false) throw new Error("USER_NEGATED_REQUIREMENT: repo-backed task prohibited; use utility_run");
  const task: TaskState = {
    executionMode: "REPO_ENGINEERING",
    requirementItems: input.requirementItems ?? [],
    workflowConstraints: input.workflowConstraints ?? {},
    id,
    title: input.title,
    goal: input.goal,
    objectiveKey: objectiveKey || null,
    workKind: input.workKind || "mixed",
    repo: input.repo ? path.resolve(input.repo) : null,
    status: input.status || "planned",
    acceptanceCriteria: input.acceptanceCriteria || [],
    requirementVersion: 1,
    planningRequired: false,
    requirementHistory: [],
    constraints: input.constraints || [],
    approvedScopeChanges: input.approvedScopeChanges || [],
    executionPolicy: input.executionPolicy ?? null,
    writeScope: input.writeScope ?? null,
    supportingReadRoots: [...new Set((input.supportingReadRoots || []).map((x) => path.resolve(x)))],
    baselineSnapshotId: null,
    createdAt: now(),
    updatedAt: now(),
    workerSessions: [],
    completedPlanSlices: [],
    latestResult: null,
    latestCredits: null,
    blockedReason: null,
  };
  for(const item of task.requirementItems ?? [])if(item.status === "deferred")await assertDeferralAuthority(input.workspace,task,item.deferralAuthority);
  const p = await ensureStateDirs(input.workspace);
  await writeJson(path.join(p.tasks, `${id}.json`), task);
  await appendTaskEvent(input.workspace, { type: "task.created", taskId: id, status: task.status, title: task.title });
  await refreshIndexes(input.workspace);
  const {ensureDebugPack}=await import('./debug.js');await ensureDebugPack(input.workspace,task);
  return task;
}

export async function startObjective(input: {
  requirementItems?: RequirementItem[];
  workflowConstraints?: WorkflowConstraints;
  workspace?: string;
  objectiveKey: string;
  title: string;
  goal: string;
  repo?: string;
  workKind?: TaskWorkKind;
  acceptanceCriteria?: string[];
  constraints?: string[];
  executionPolicy?: TaskExecutionPolicy | null;
  writeScope?: WriteScope | null;
  supportingReadRoots?: string[];
}) {
  const sprint = await loadSprint(input.workspace);
  if (!sprint) throw new Error("No active sprint. Call ensure_sprint first.");
  const key = input.objectiveKey.trim().toLowerCase();
  if (!key) throw new Error("objectiveKey is required.");

  const tasks = await listTasks(input.workspace);
  const existing = tasks.find((t) =>
    (t.objectiveKey || "").trim().toLowerCase() === key &&
    t.status !== "cancelled"
  );
  if (existing) {
    return {
      created: false,
      task: existing,
      guidance: "Objective already has a durable task. Continue/reopen this task rather than mutating another objective.",
    };
  }

  const task = await createTask({
    workspace: input.workspace,
    title: input.title,
    goal: input.goal,
    repo: input.repo,
    status: "active",
    acceptanceCriteria: input.acceptanceCriteria || [],
    requirementItems:input.requirementItems,workflowConstraints:input.workflowConstraints,
    constraints: input.constraints || [],
    executionPolicy: input.executionPolicy ?? null,
    writeScope: input.writeScope ?? null,
    supportingReadRoots: input.supportingReadRoots || [],
    objectiveKey: key,
    workKind: input.workKind || "mixed",
  });

  const otherActive = tasks
    .filter((t) => (t.status === "active" || t.status === "planned" || t.status === "blocked") && t.id !== task.id)
    .map((t) => ({ id: t.id, objectiveKey: t.objectiveKey || null, title: t.title, status: t.status }));

  return {
    created: true,
    task,
    otherActiveObjectives: otherActive,
    guidance: otherActive.length
      ? "A new objective received a separate durable task. Existing objectives were preserved and not scope-mutated."
      : "New objective task created.",
  };
}

export async function loadTask(workspace: string | undefined, id: string) {
  const p = statePaths(workspace);
  const file = path.join(p.tasks, `${id}.json`);
  if (!(await exists(file))) return null;
  const task = await readJson<TaskState>(file);
  // Legacy records infer the durable classification from historical pointers;
  // freshness of their detailed evidence is intentionally irrelevant here.
  if (task.planningRequired === undefined) {
    const evidence = task.latestEvidencePackId ? await loadEvidencePack(workspace, task.latestEvidencePackId) : null;
    task.planningRequired = Boolean(task.latestPremiumProbePackId || task.planRevisionRequired || evidence?.coordinationRisk?.requiresPlanning);
  }
  return task;
}

async function updateTaskInternal(input: {
  capabilitySettings?: TaskState['capabilitySettings'];
  requirementItems?: RequirementItem[];
  workflowConstraints?: WorkflowConstraints;
  blockerPack?: BlockerPack | null;
  userActionRequired?: Record<string, unknown> | null;
  advisorAuthorization?: TaskState["advisorAuthorization"];
  workspace?: string;
  id: string;
  status?: TaskStatus;
  latestResult?: string | null;
  latestCredits?: number | null;
  blockedReason?: string | null;
  workerSessionId?: string;
  constraintsToAdd?: string[];
  constraintsToRemove?: string[];
  approvedScopeChangesToAdd?: string[];
  approvedScopeChangesToRemove?: string[];
  baselineSnapshotId?: string | null;
  latestEvidencePackId?: string | null;
  latestValidationPackId?: string | null;
  objectiveKey?: string | null;
  workKind?: TaskWorkKind;
  goal?: string;
  acceptanceCriteriaReplace?: string[];
  requirementRevisionSummary?: string;
  validationAuthorization?: ValidationAuthorization | null;
  rolloverAuthorization?: RolloverAuthorization | null;
  premiumExecutionAuthorization?: PremiumExecutionAuthorization | null;
  latestPremiumProbePackId?: string | null;
  completedPlanSlices?: PlanSliceCompletion[];
  planningRequired?: boolean;
  planRevisionRequired?: boolean;
  executionPolicy?: TaskExecutionPolicy | null;
  writeScope?: WriteScope | null;
  supportingReadRootsToAdd?: string[];
  supportingReadRootsToRemove?: string[];
}) {
  const task = await loadTask(input.workspace, input.id);
  if (!task) throw new Error(`Unknown task ${input.id}`);
  const priorAuthorityTask={...task};
  if(input.capabilitySettings !== undefined)task.capabilitySettings=input.capabilitySettings;
  const workflowChanged=Object.entries(input.workflowConstraints ?? {}).some(([key,value])=>value !== (task.workflowConstraints as any)?.[key]);
  if (input.status !== undefined) task.status = input.status;
  if (input.advisorAuthorization !== undefined) task.advisorAuthorization = input.advisorAuthorization;
  if (input.goal !== undefined || input.acceptanceCriteriaReplace !== undefined || input.requirementItems !== undefined || workflowChanged) {
    const summary = input.requirementRevisionSummary?.trim();
    if (!summary) throw new Error("Requirement changes require requirementRevisionSummary so superseded criteria remain auditable.");
    task.requirementHistory ||= [];
    task.requirementHistory.push({
      at: now(),
      summary,
      previousGoal: task.goal,
      previousAcceptanceCriteria: [...task.acceptanceCriteria],
      previousRequirementItems: [...(task.requirementItems ?? [])],
    });
    task.requirementVersion = (task.requirementVersion || 1) + 1;
    if (task.planningRequired) task.planRevisionRequired = true;
    if (input.goal !== undefined) task.goal = input.goal;
    if (input.acceptanceCriteriaReplace !== undefined) task.acceptanceCriteria = [...input.acceptanceCriteriaReplace];
  }
  if(input.requirementItems !== undefined) { validateRequirements(input.requirementItems); for(const item of input.requirementItems)if(item.status==="deferred")await assertDeferralAuthority(input.workspace,priorAuthorityTask,item.deferralAuthority); task.requirementItems = input.requirementItems; }
  if(input.workflowConstraints !== undefined) {
    const previous=task.workflowConstraints ?? {};
    for(const [key,value] of Object.entries(previous)) if(value === false && (input.workflowConstraints as any)[key] === true && !input.requirementRevisionSummary?.trim()) throw new Error("USER_NEGATED_REQUIREMENT: revise explicit user constraint before reintroducing prerequisite");
    task.workflowConstraints={...previous,...input.workflowConstraints};
  }
  if(input.blockerPack !== undefined) task.blockerPack=input.blockerPack;
  if(input.userActionRequired !== undefined) task.userActionRequired=input.userActionRequired;
  if (input.latestResult !== undefined) task.latestResult = input.latestResult;
  if (input.latestCredits !== undefined) task.latestCredits = input.latestCredits;
  if (input.blockedReason !== undefined) task.blockedReason = input.blockedReason;
  task.constraints ||= [];
  task.approvedScopeChanges ||= [];
  for (const constraint of input.constraintsToAdd || []) {
    const value = constraint.trim();
    if (value && !task.constraints.includes(value)) task.constraints.push(value);
  }
  const removeConstraints = new Set((input.constraintsToRemove || []).map((x) => x.trim()).filter(Boolean));
  if (removeConstraints.size) task.constraints = task.constraints.filter((x) => !removeConstraints.has(x));
  for (const approval of input.approvedScopeChangesToAdd || []) {
    const value = approval.trim();
    if (value && !task.approvedScopeChanges.includes(value)) task.approvedScopeChanges.push(value);
  }
  const removeApprovals = new Set((input.approvedScopeChangesToRemove || []).map((x) => x.trim()).filter(Boolean));
  if (removeApprovals.size) task.approvedScopeChanges = task.approvedScopeChanges.filter((x) => !removeApprovals.has(x));
  if (input.baselineSnapshotId !== undefined) task.baselineSnapshotId = input.baselineSnapshotId;
  if (input.latestEvidencePackId !== undefined && (!input.latestEvidencePackId || packIsCurrent(await loadEvidencePack(input.workspace, input.latestEvidencePackId), task))) task.latestEvidencePackId = input.latestEvidencePackId;
  if (input.latestValidationPackId !== undefined && (!input.latestValidationPackId || packIsCurrent(await loadValidationPack(input.workspace, input.latestValidationPackId), task))) task.latestValidationPackId = input.latestValidationPackId;
  if (input.objectiveKey !== undefined) task.objectiveKey = input.objectiveKey?.trim() || null;
  if (input.workKind !== undefined) task.workKind = input.workKind;
  if (input.validationAuthorization !== undefined) task.validationAuthorization = input.validationAuthorization;
  if (input.rolloverAuthorization !== undefined) task.rolloverAuthorization = input.rolloverAuthorization;
  if (input.premiumExecutionAuthorization !== undefined) task.premiumExecutionAuthorization = input.premiumExecutionAuthorization;
  if (input.latestPremiumProbePackId !== undefined && (!input.latestPremiumProbePackId || packIsCurrent(await loadPremiumProbePack(input.workspace, input.latestPremiumProbePackId), task))) task.latestPremiumProbePackId = input.latestPremiumProbePackId;
  if (input.completedPlanSlices !== undefined) task.completedPlanSlices = input.completedPlanSlices;
  // Classification is monotonic; detailed packs may expire without downgrading it.
  if (input.planningRequired) task.planningRequired = true;
  if (input.planRevisionRequired !== undefined) {
    const hasPriorPlan = Boolean(task.latestPremiumProbePackId != null || task.planningRequired === true);
    task.planRevisionRequired = (input.planRevisionRequired && hasPriorPlan) || Boolean(task.planningRequired && (input.goal !== undefined || input.acceptanceCriteriaReplace !== undefined));
  }
  if (input.executionPolicy !== undefined) task.executionPolicy = input.executionPolicy;
  if (input.writeScope !== undefined) task.writeScope = input.writeScope;
  task.supportingReadRoots ||= [];
  for (const root of input.supportingReadRootsToAdd || []) {
    const value = path.resolve(root);
    if (!task.supportingReadRoots.includes(value)) task.supportingReadRoots.push(value);
  }
  const removeRoots = new Set((input.supportingReadRootsToRemove || []).map((x) => path.resolve(x)));
  if (removeRoots.size) task.supportingReadRoots = task.supportingReadRoots.filter((x) => !removeRoots.has(x));
  if (input.workerSessionId && !task.workerSessions.includes(input.workerSessionId)) task.workerSessions.push(input.workerSessionId);
  task.updatedAt = now();
  const p = statePaths(input.workspace);
  await writeJson(path.join(p.tasks, `${task.id}.json`), task);
  await appendTaskEvent(input.workspace, { type: "task.updated", taskId: task.id, status: task.status, workerSessionId: input.workerSessionId ?? null });
  await refreshIndexes(input.workspace);
  return task;
}

async function upsertWorkerInternal(workspace: string | undefined, worker: WorkerState) {
  const binding=(await (await import('./balancer/state.js')).readBalancerStore()).state.lanes[worker.sessionId];
  if(binding)worker={...worker,model:binding.modelId,providerId:binding.providerId,routingDecisionId:binding.decisionId,...(worker.cheapRouting?{cheapRouting:{...worker.cheapRouting,resolvedModel:binding.modelId}}:{})};
  const p = await ensureStateDirs(workspace);
  const file = await readJson<WorkersFile>(p.workers);
  const index = file.workers.findIndex((w) => w.sessionId === worker.sessionId);
  const prior=file.workers[index];
  if(!worker.cheapRouting && prior?.model===worker.model && prior?.profile===worker.profile)worker.cheapRouting=prior.cheapRouting;
  worker = {...worker, ownerProcess: worker.status === "running" ? processIdentity() : worker.ownerProcess ?? file.workers[index]?.ownerProcess};
  if(worker.taskId && worker.profile === "cheap") {
    const task=await loadTask(workspace,worker.taskId);
    if(task)worker.rolloverAuthority=worker.rolloverAuthority ?? file.workers[index]?.rolloverAuthority ?? rolloverAuthority(task,worker,await latestCurrentPackForTask(workspace,"PLAN",task));
  }
  if (index >= 0) file.workers[index] = worker;
  else file.workers.push(worker);
  await writeJson(p.workers, file);
  return worker;
}

export async function listWorkers(workspace?: string) {
  const p = await ensureStateDirs(workspace);
  return (await readJson<WorkersFile>(p.workers)).workers;
}

export async function saveEvidencePack(workspace: string | undefined, input: {
  taskId: string;
  requirementVersion?: number;
  sessionId: string;
  model: string;
  profile: string;
  content: string;
  usage?: Record<string, unknown> | null;
  recommendedAction?: "stop" | "writer" | "validator" | "default" | "deep" | "user_decision" | "unknown";
  implementationProfile?: "mechanical" | "cheap" | "agentic" | "coding_strong" | "default" | "deep" | "unknown";
  coordinationRisk?: Record<string, unknown> | null;
  decisionFallback?: Record<string, unknown> | null;
}) {
  const requirementLine=input.content.match(/^REQUIREMENTS_JSON:\s*(\[.*\])\s*$/m);
  if(requirementLine) {
    const items=JSON.parse(requirementLine[1]) as RequirementItem[]; validateRequirements(items);
    const task=await loadTask(workspace,input.taskId);
    if(task && (input.requirementVersion ?? task.requirementVersion ?? 1)===(task.requirementVersion||1)) {
      const prior=task.requirementItems ?? [];
      const merged=[...prior,...items.filter(item=>!prior.some(old=>old.id===item.id))];
      if(merged.length!==prior.length) {
        const updated=await updateTask({workspace,id:input.taskId,requirementItems:merged,requirementRevisionSummary:"Scout materialized source specification requirements"});
        input.requirementVersion=updated.requirementVersion;
      }
    }
  }
  const p = await ensureStateDirs(workspace);
  const evidenceId = `EVID-${randomUUID().slice(0, 8)}`;
  const createdAt = now();
  const value = {
    schemaVersion: 1,
    id: evidenceId,
    taskId: input.taskId,
    requirementVersion: input.requirementVersion ?? (await loadTask(workspace, input.taskId))?.requirementVersion ?? 1,
    sessionId: input.sessionId,
    model: input.model,
    profile: input.profile,
    createdAt,
    content: input.content,
    usage: input.usage ?? null,
    recommendedAction: input.recommendedAction || "unknown",
    implementationProfile: input.implementationProfile || "unknown",
    coordinationRisk: input.coordinationRisk ?? null,
    decisionFallback: input.decisionFallback ?? null,
    claims: parseEvidenceClaims(input.content),
  };
  await writeJson(path.join(p.evidence, `${evidenceId}.json`), value);
  if ((await loadTask(workspace, input.taskId))?.requirementVersion === value.requirementVersion) await updateTask({ workspace, id: input.taskId, latestEvidencePackId: evidenceId, ...(value.coordinationRisk?.requiresPlanning ? { planningRequired: true } : {}) });
  return value;
}

export async function loadEvidencePack(workspace: string | undefined, evidenceId: string) {
  const p = await ensureStateDirs(workspace);
  const file = path.join(p.evidence, `${evidenceId}.json`);
  if (!(await exists(file))) return null;
  return readJson<Record<string, any>>(file);
}

export async function latestEvidencePackForTask(workspace: string | undefined, taskId: string) {
  const task = await loadTask(workspace, taskId);
  if (!task?.latestEvidencePackId) return null;
  return loadEvidencePack(workspace, task.latestEvidencePackId);
}

export type GitOperationReceipt = {
  id: string;
  taskId?: string | null;
  kind: "prepare_commit" | "commit" | "tag" | "push" | "history" | "pull_request" | "branch_create";
  repo: string;
  createdAt: string;
  data: Record<string, unknown>;
};

export async function recordGitOperation(workspace: string | undefined, input: Omit<GitOperationReceipt, "id" | "createdAt">) {
  const p = await ensureStateDirs(workspace);
  const receipt: GitOperationReceipt = {
    id: `GITOP-${randomUUID().slice(0, 8)}`,
    createdAt: now(),
    ...input,
  };
  await appendFile(p.gitOps, JSON.stringify(receipt) + "\n", "utf8");
  return receipt;
}

export async function listGitOperations(workspace?: string, taskId?: string) {
  const p = await ensureStateDirs(workspace);
  const raw = await readFile(p.gitOps, "utf8");
  const out: GitOperationReceipt[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const value = JSON.parse(trimmed) as GitOperationReceipt;
      if (!taskId || value.taskId === taskId) out.push(value);
    } catch {
      // Ignore malformed historical receipt lines rather than breaking the ledger.
    }
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function saveValidationPack(workspace: string | undefined, input: {
  taskId: string;
  sessionId: string;
  model: string;
  profile: string;
  content: string;
  usage?: Record<string, unknown> | null;
  recommendedAction?: "stop" | "writer" | "cheap" | "decompose" | "premium_probe" | "default" | "deep" | "user_decision" | "unknown";
  failure?: Record<string, unknown> | null;
  decomposition?: Record<string, unknown> | null;
  repeatedFailureCount?: number;
  stopScope?: Record<string, unknown> | null;
  planId?: string | null;
  planSliceKey?: string | null;
  requirementVersion?: number;
  priorValidationPackId?: string | null;
  finalCoverage?: {
    requirementVersion: number;
    criteria: Array<{
      index: number;
      criterion: string;
      status: "pass" | "deferred" | "fail";
      evidence: string;
      reason?: string | null;
      deferralAuthority?: import("./intelligence.js").DeferralAuthority;
    }>;
    requirements?: Array<{requirementId:string;status:"pass"|"deferred"|"fail";evidence:string;reason?:string;deferralAuthority?:import("./intelligence.js").DeferralAuthority}>;
  } | null;
}) {
  const p = await ensureStateDirs(workspace);
  const validationId = `VALID-${randomUUID().slice(0, 8)}`;
  const createdAt = now();
  const currentTask=await loadTask(workspace,input.taskId);
  const requirementVersion = input.requirementVersion ?? currentTask?.requirementVersion ?? 1;
  if(requirementVersion===(currentTask?.requirementVersion??1))input={...input,finalCoverage:linkExactRequirementCoverage(currentTask,input.finalCoverage,validationId)};
  const currentCoverageReady=Boolean(!input.failure&&currentTask&&evaluateFinalCoverageContract(currentTask,{
    recommendedAction:input.recommendedAction,finalCoverage:input.finalCoverage
  }).ready&&input.finalCoverage?.criteria.every(c=>c.status==='pass')&&
    (input.finalCoverage?.requirements??[]).every(r=>r.status==='pass'));
  const value = {
    schemaVersion: 1,
    id: validationId,
    taskId: input.taskId,
    sessionId: input.sessionId,
    model: input.model,
    profile: input.profile,
    createdAt,
    content: input.content,
    usage: input.usage ?? null,
    recommendedAction: input.recommendedAction || "unknown",
    failure: input.failure ?? null,
    decomposition: input.decomposition ?? null,
    repeatedFailureCount: input.repeatedFailureCount ?? 0,
    stopScope: input.stopScope ?? parseStopScope(input.content),
    planId: input.planId ?? null,
    planSliceKey: input.planSliceKey ?? null,
    requirementVersion,
    failureRecord: await recordFailure(workspace, input.taskId, input.failure ? { ...input.failure, requirementVersion } : null, validationId, currentCoverageReady, requirementVersion),
    priorValidationPackId: input.priorValidationPackId ?? null,
    finalCoverage: input.finalCoverage ?? null,
  };
  await writeJson(path.join(p.validations, `${validationId}.json`), value);
  if ((await loadTask(workspace, input.taskId))?.requirementVersion === value.requirementVersion) await updateTask({ workspace, id: input.taskId, latestValidationPackId: validationId });
  return value;
}

export async function loadValidationPack(workspace: string | undefined, validationId: string) {
  const p = await ensureStateDirs(workspace);
  const file = path.join(p.validations, `${validationId}.json`);
  if (!(await exists(file))) return null;
  return readJson<Record<string, any>>(file);
}

export async function latestValidationPackForTask(workspace: string | undefined, taskId: string) {
  const task = await loadTask(workspace, taskId);
  if (!task?.latestValidationPackId) return null;
  return loadValidationPack(workspace, task.latestValidationPackId);
}

export async function savePremiumProbePack(workspace: string | undefined, input: {
  taskId: string;
  sessionId: string;
  model: string;
  content: string;
  usage?: Record<string, unknown> | null;
  sourcePackId: string;
  plan: Record<string, unknown>;
  planningMode?: "root" | "group_expand" | "preimplementation" | "escalation" | "delta";
  revisionOfPlanId?: string | null;
  requirementVersion?: number | null;
}) {
  const p = await ensureStateDirs(workspace);
  const planId = `PLAN-${randomUUID().slice(0, 8)}`;
  const createdAt = now();
  const value = {
    schemaVersion: 1,
    id: planId,
    taskId: input.taskId,
    sessionId: input.sessionId,
    model: input.model,
    profile: "premium_probe",
    hierarchySchemaVersion: 1,
    createdAt,
    content: input.content,
    usage: input.usage ?? null,
    sourcePackId: input.sourcePackId,
    planningMode: input.planningMode || "escalation",
    revisionOfPlanId: input.revisionOfPlanId ?? null,
    requirementVersion: input.requirementVersion ?? (await loadTask(workspace, input.taskId))?.requirementVersion ?? 1,
    plan: input.plan,
  };
  await writeJson(path.join(p.premiumPlans, `${planId}.json`), value);
  if ((await loadTask(workspace, input.taskId))?.requirementVersion === value.requirementVersion) await updateTask({ workspace, id: input.taskId, latestPremiumProbePackId: planId, planningRequired: true, planRevisionRequired: false });
  return value;
}

export async function loadPremiumProbePack(workspace: string | undefined, planId: string) {
  const p = await ensureStateDirs(workspace);
  const file = path.join(p.premiumPlans, `${planId}.json`);
  if (!(await exists(file))) return null;
  return readJson<Record<string, any>>(file);
}

export async function latestPremiumProbePackForTask(workspace: string | undefined, taskId: string) {
  const task = await loadTask(workspace, taskId);
  if (!task?.latestPremiumProbePackId) return null;
  return loadPremiumProbePack(workspace, task.latestPremiumProbePackId);
}

export async function saveRun(workspace: string | undefined, value: Record<string, unknown>) {
  if(typeof value.sessionId==='string'){
    const binding=(await (await import('./balancer/state.js')).readBalancerStore()).state.lanes[value.sessionId];
    if(binding)value={...value,model:binding.modelId,providerId:binding.providerId,routingDecisionId:binding.decisionId};
  }
  await (await import('./balancer/telemetry.js')).recordBalancedRun(value);
  const p = statePaths(workspace);
  await mkdir(p.runs,{recursive:true});
  const runId = String(value.runId || `run-${randomUUID()}`);
  const progress = await (await import("./progress.js")).completeRunProgress(workspace, value);
  const turn = (await import("./turns.js")).currentWorkTurn();
  await writeJson(path.join(p.runs, `${runId}.json`), { ...value, ...(progress ? { progress } : {}), ...(turn ? { turnToken: turn.turnToken, client: turn.client } : {}), runId });
  return runId;
}


export async function listRuns(workspace?: string) {
  const p = statePaths(workspace);
  await mkdir(p.runs,{recursive:true});
  const files = (await readdir(p.runs)).filter((f) => f.endsWith(".json")).sort();
  const runs: Record<string, any>[] = [];
  // Bounded parallel IO preserves ordering while avoiding one round trip per historical run.
  for (let offset=0;offset<files.length;offset+=16) {
    const batch=await Promise.all(files.slice(offset,offset+16).map(async file=>{
      try { return await readJson<Record<string,any>>(path.join(p.runs,file)); }
      catch { return null; } // A corrupt historical record must not break observability.
    }));
    runs.push(...batch.filter((run):run is Record<string,any>=>run!==null));
  }
  return runs.sort((a, b) => String(a.finishedAt || a.createdAt || "").localeCompare(String(b.finishedAt || b.createdAt || "")));
}

export async function sprintContext(workspace?: string, detail: "compact" | "full" = "compact") {
  const sprint = await loadSprint(workspace);
  if (!sprint) return null;
  const tasks = await listTasks(workspace);
  const active = tasks.filter((t) => t.status === "active" || t.status === "planned");
  const blocked = tasks.filter((t) => t.status === "blocked");
  const completed = tasks.filter((t) => ["completed", "completed_with_deferred_validation"].includes(t.status)).slice(-12);

  if (detail === "compact") {
    const compactPayload = {
      sprint: {
        id: sprint.id,
        title: sprint.title,
        goal: sprint.goal ? (sprint.goal.length > 140 ? sprint.goal.slice(0, 140) + "..." : sprint.goal) : "",
        currentFocus: sprint.currentFocus,
      },
      decisions: sprint.decisions.slice(-5),
      pendingDecisions: (sprint.pendingDecisions || [])
        .filter((d) => d.status === "pending" && (!d.taskId || tasks.some(t => decisionIsCurrent(d, t))))
        .slice(-5)
        .map(d => ({ id: d.id, question: d.question, category: d.category })),
      active: active.map((t) => ({
        id: t.id,
        title: t.title,
        objectiveKey: t.objectiveKey || null,
        workKind: t.workKind || "mixed",
        status: t.status,
        requirementVersion: t.requirementVersion || 1,
        latestValidationPackId: t.latestValidationPackId || null,
        latestWorkerSessionId: t.workerSessions?.at(-1) || null,
        latestResult: t.latestResult ? (t.latestResult.length > 200 ? t.latestResult.slice(0, 200) + "..." : t.latestResult) : null,
      })),
      blocked: blocked.map((t) => ({ id: t.id, title: t.title, reason: t.blockedReason })),
      recentlyCompleted: completed.slice(-3).map((t) => ({ id: t.id, title: t.title, latestValidationPackId: t.latestValidationPackId || null })),
    };
    if (JSON.stringify(compactPayload).length > 3400) {
      return {
        sprint: { id: sprint.id, title: sprint.title },
        pendingDecisions: compactPayload.pendingDecisions.map(d => ({ id: d.id, question: d.question })),
        active: active.map(t => ({ id: t.id, title: t.title, objectiveKey: t.objectiveKey || null, status: t.status, latestValidationPackId: t.latestValidationPackId || null })),
        blocked: blocked.map(t => ({ id: t.id, reason: t.blockedReason })),
      };
    }
    return compactPayload;
  }

  return {
    sprint: {
      id: sprint.id,
      title: sprint.title,
      projectKey: sprint.projectKey,
      goal: sprint.goal,
      currentFocus: sprint.currentFocus,
      createdAt: sprint.createdAt,
      updatedAt: sprint.updatedAt,
    },
    decisions: sprint.decisions.slice(-20),
    constraints: (sprint.constraints || []).slice(-20),
    preferences: (sprint.preferences || []).slice(-20),
    pendingDecisions: (sprint.pendingDecisions || []).filter((d) => d.status === "pending" && (!d.taskId || tasks.some(t => decisionIsCurrent(d, t)))).slice(-12),
    active: active.map((t) => ({
      id: t.id,
      title: t.title,
      goal: t.goal,
      objectiveKey: t.objectiveKey || null,
      workKind: t.workKind || "mixed",
      repo: t.repo,
      status: t.status,
      acceptanceCriteria: t.acceptanceCriteria,
      requirementItems:t.requirementItems ?? [], workflowConstraints:t.workflowConstraints ?? {},
      requirementVersion: t.requirementVersion || 1,
      advisorAuthorization: t.advisorAuthorization || null,
      validationAuthorization: t.validationAuthorization || null,
      rolloverAuthorization: t.rolloverAuthorization || null,
      premiumExecutionAuthorization: t.premiumExecutionAuthorization || null,
      latestPremiumProbePackId: t.latestPremiumProbePackId || null,
      completedPlanSlices: t.completedPlanSlices || [],
      planningRequired: Boolean(t.planningRequired),
      planRevisionRequired: Boolean(t.planRevisionRequired),
      executionPolicy: t.executionPolicy || null,
      constraints: t.constraints || [],
      approvedScopeChanges: t.approvedScopeChanges || [],
      baselineSnapshotId: t.baselineSnapshotId || null,
      latestEvidencePackId: t.latestEvidencePackId || null,
      latestValidationPackId: t.latestValidationPackId || null,
      workerSessions: t.workerSessions,
      latestResult: t.latestResult,
    })),
    blocked: blocked.map((t) => ({ id: t.id, objectiveKey: t.objectiveKey || null, workKind: t.workKind || "mixed", title: t.title, requirementVersion: t.requirementVersion || 1, validationAuthorization: t.validationAuthorization || null, rolloverAuthorization: t.rolloverAuthorization || null, premiumExecutionAuthorization: t.premiumExecutionAuthorization || null, latestPremiumProbePackId: t.latestPremiumProbePackId || null, completedPlanSlices: t.completedPlanSlices || [], planRevisionRequired: Boolean(t.planRevisionRequired), executionPolicy: t.executionPolicy || null, reason: t.blockedReason })),
    recentlyCompleted: completed.map((t) => ({ id: t.id, objectiveKey: t.objectiveKey || null, workKind: t.workKind || "mixed", title: t.title, requirementVersion: t.requirementVersion || 1, latestValidationPackId: t.latestValidationPackId || null, latestResult: t.latestResult, latestCredits: t.latestCredits })),
    supervisorBindings: sprint.supervisorBindings.slice(-8),
  };
}


async function requestDecisionInternal(input: {
  workspace?: string;
  taskId?: string;
  category: DecisionCategory;
  question: string;
  options?: string[];
  recommendation?: string;
  context?: string;
  sourceWorkerSessionId?: string;
  requiresFreshUserReply?: boolean;
  persistHint?: DecisionRequest["persistHint"];
}) {
  const sprint = await loadSprint(input.workspace);
  if (!sprint) throw new Error("No active sprint. Call ensure_sprint first.");
  sprint.pendingDecisions ||= [];

  const task = input.taskId ? await loadTask(input.workspace, input.taskId) : null;
  if (input.taskId && !task) throw new Error(`Unknown task ${input.taskId}`);
  const normalizedQuestion = input.question.trim();
  const duplicate = sprint.pendingDecisions.find(
    (d) => d.status === "pending" && d.taskId === (input.taskId ?? null) && d.question === normalizedQuestion && (!task || decisionIsCurrent(d, task)),
  );
  if (duplicate) return duplicate;

  const decision: DecisionRequest = {
    id: `DEC-${randomUUID().slice(0, 8)}`,
    taskId: input.taskId ?? null,
    requirementVersion: task ? task.requirementVersion || 1 : undefined,
    category: input.category,
    question: normalizedQuestion,
    options: (input.options || []).map((x) => x.trim()).filter(Boolean),
    recommendation: input.recommendation?.trim() || null,
    context: input.context?.trim() || null,
    sourceWorkerSessionId: input.sourceWorkerSessionId || null,
    requiresFreshUserReply: Boolean(input.requiresFreshUserReply),
    persistHint: input.persistHint || "none",
    status: "pending",
    answer: null,
    createdAt: now(),
    resolvedAt: null,
  };
  sprint.pendingDecisions.push(decision);
  await saveSprint(input.workspace, sprint);
  return decision;
}

async function resolveDecisionInternal(input: {
  workspace?: string;
  decisionId: string;
  answer: string;
  persistAs?: "decision" | "constraint" | "preference" | "none";
  persistedText?: string;
  resolutionCode?: string;
  freshUserReply?: boolean;
}) {
  const sprint = await loadSprint(input.workspace);
  if (!sprint) throw new Error("No active sprint. Call ensure_sprint first.");
  sprint.pendingDecisions ||= [];
  sprint.preferences ||= [];
  sprint.constraints ||= [];

  const decision = sprint.pendingDecisions.find((d) => d.id === input.decisionId);
  if (!decision) throw new Error(`Unknown decision ${input.decisionId}`);
  if (decision.taskId) {
    const task = await loadTask(input.workspace, decision.taskId);
    if (!task || !decisionIsCurrent(decision, task)) throw new Error("DECISION_STALE: decision belongs to superseded requirements; request a current decision");
  }
  if (decision.status !== "pending") throw new Error(`Decision ${decision.id} is already ${decision.status}`);
  if (decision.requiresFreshUserReply && input.freshUserReply !== true) {
    throw new Error(`Decision ${decision.id} requires a fresh user reply. Do not self-resolve from an earlier/general authorization. Present the decision to the user, wait for a new user message, then call resolve_decision with freshUserReply=true and the user's answer.`);
  }

  decision.status = "resolved";
  decision.freshUserReplyConfirmed = decision.requiresFreshUserReply ? input.freshUserReply === true : Boolean(input.freshUserReply);
  decision.answer = input.answer.trim();
  decision.resolutionCode = input.resolutionCode?.trim() || null;
  decision.resolvedAt = now();

  const persistAs = input.persistAs || decision.persistHint || "none";
  const text = (input.persistedText || decision.answer || "").trim();

  if (text && persistAs === "decision" && !sprint.decisions.includes(text)) sprint.decisions.push(text);
  if (text && persistAs === "constraint" && !sprint.constraints.includes(text)) sprint.constraints.push(text);
  if (text && persistAs === "preference" && !sprint.preferences.includes(text)) sprint.preferences.push(text);

  await saveSprint(input.workspace, sprint);

  return { decision, persistedAs: persistAs, persistedText: text || null };
}

export async function upsertWorker(workspace: string | undefined, worker: WorkerState) { return serialized(`workers:${resolveWorkspace(workspace)}`, () => withStateLock(resolveWorkspace(workspace), "workers", () => upsertWorkerInternal(workspace, worker))); }

export async function createTask(input: Parameters<typeof createTaskInternal>[0]) { return serialized(`tasks:${resolveWorkspace(input.workspace)}`, () => createTaskInternal(input)); }

export async function updateTask(input: Parameters<typeof updateTaskInternal>[0]) { return serialized(`task:${resolveWorkspace(input.workspace)}:${input.id}`, () => updateTaskInternal(input)); }

export function packIsCurrent(pack: any, task: TaskState): pack is Record<string, any> {
  return !!pack && pack.taskId === task.id && (pack.requirementVersion ?? 1) === (task.requirementVersion || 1);
}
export async function latestCurrentPackForTask(workspace: string | undefined, kind: "EVID" | "VALID" | "PLAN", taskOrId: TaskState | string) {
  const task = typeof taskOrId === "string" ? await loadTask(workspace, taskOrId) : taskOrId;
  if (!task) return null;
  const pack = kind === "EVID" ? await latestEvidencePackForTask(workspace, task.id) : kind === "VALID" ? await latestValidationPackForTask(workspace, task.id) : await latestPremiumProbePackForTask(workspace, task.id);
  return packIsCurrent(pack, task) ? pack : null;
}

// Global materialized constraints/preferences survive revisions; historical task
// decisions remain auditable, but never grant current authority.
export function decisionIsCurrent(decision: any, task: Pick<TaskState, "id" | "requirementVersion">): boolean {
  return !!decision && decision.taskId === task.id && (decision.requirementVersion ?? 1) === (task.requirementVersion || 1);
}

export async function requestDecision(input: Parameters<typeof requestDecisionInternal>[0]) {
  return serialized(`decisions:${resolveWorkspace(input.workspace)}`, () => input.taskId
    ? serialized(`task:${resolveWorkspace(input.workspace)}:${input.taskId}`, () => requestDecisionInternal(input)) : requestDecisionInternal(input));
}
export async function resolveDecision(input: Parameters<typeof resolveDecisionInternal>[0]) {
  return serialized(`decisions:${resolveWorkspace(input.workspace)}`, async () => {
    const decision = (await loadSprint(input.workspace))?.pendingDecisions?.find(d => d.id === input.decisionId);
    return decision?.taskId ? serialized(`task:${resolveWorkspace(input.workspace)}:${decision.taskId}`, () => resolveDecisionInternal(input)) : resolveDecisionInternal(input);
  });
}

/** Consume one fresh DEC whose answer is exactly the structured grant requested by a capability mutation. */
export async function consumeFreshAuthorizationDecision(input: {
  workspace?: string;
  taskId: string;
  decisionId: string;
  category: DecisionCategory;
  resolutionCode: string;
  expectedAnswer: Record<string, unknown>;
}) {
  return serialized(`decisions:${resolveWorkspace(input.workspace)}`, () => serialized(`task:${resolveWorkspace(input.workspace)}:${input.taskId}`, async () => {
    const sprint = await loadSprint(input.workspace);
    const task = await loadTask(input.workspace, input.taskId);
    if (!sprint || !task) throw new Error("AUTHORIZATION_DENIED: current sprint/task is unavailable");
    const decision = sprint.pendingDecisions?.find((d) => d.id === input.decisionId);
    if (!decision || decision.status !== "resolved" || decision.taskId !== input.taskId || !decisionIsCurrent(decision, task) ||
      decision.category !== input.category || decision.resolutionCode !== input.resolutionCode ||
      decision.requiresFreshUserReply !== true || decision.freshUserReplyConfirmed !== true || decision.consumedAt) {
      throw new Error("AUTHORIZATION_DENIED: requires one unused, current, fresh user decision of the exact category and resolution code");
    }
    let answer: unknown;
    try { answer = JSON.parse(decision.answer || ""); } catch { throw new Error("AUTHORIZATION_DENIED: decision answer must be exact structured JSON"); }
    const canonicalJson = (value: unknown): string => {
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
      if (value && typeof value === "object") return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
      return JSON.stringify(value);
    };
    if (canonicalJson(answer) !== canonicalJson(input.expectedAnswer)) {
      throw new Error("AUTHORIZATION_DENIED: decision answer does not exactly match the requested capability and bounds");
    }
    decision.consumedAt = now();
    await saveSprint(input.workspace, sprint);
    return decision;
  }));
}

/** Retire only exact terminal runs whose recorded owner has demonstrably exited. */
export async function reconcileTaskWorkers(workspace: string | undefined, taskId: string, live: Set<string>) {
  return serialized(`workers:${resolveWorkspace(workspace)}`, () => withStateLock(resolveWorkspace(workspace), 'workers', async () => {
    const p = await ensureStateDirs(workspace);
    const file = await readJson<WorkersFile>(p.workers);
    const task = await loadTask(workspace, taskId);
    const runs = await listRuns(workspace);
    const reconciled: string[] = [];
    const blockers: any[] = [];
    for (const worker of file.workers.filter(w => w.taskId === taskId || task?.workerSessions.includes(w.sessionId))) {
      if (worker.status !== 'running') continue;
      const recovery = workerRecovery(worker, runs, live.has(worker.sessionId));
      if (recovery.recoverable) {
        const {readBalancerStore,releaseRoute}=await import('./balancer/state.js');
        const lease=(await readBalancerStore()).state.lanes[worker.sessionId];
        if(lease?.active)await releaseRoute(lease.laneId,lease.ownerId,lease.fencingToken,true);
        // Preserve the original execution timestamp: reconciliation is not a new implementation.
        worker.status = 'failed';
        reconciled.push(worker.sessionId);
      } else blockers.push({sessionId:worker.sessionId,role:worker.role,lastRunId:worker.lastRunId,activeInProcess:live.has(worker.sessionId),...recovery});
    }
    if (reconciled.length) {
      await appendTaskEvent(workspace, {type:'workers.reconciled',taskId,sessionIds:reconciled,evidence:'exact_terminal_run_and_dead_owner'});
      await writeJson(p.workers, file);
    }
    return {taskId,reconciled,blockers};
  }));
}
