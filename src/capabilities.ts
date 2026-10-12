import {loadPlanHierarchy,materializeLegacyPlanView} from "./plan-hierarchy.js";
import path from "node:path";
import { existsSync, realpathSync, lstatSync } from "node:fs";
import { loadTask, listWorkers, latestCurrentPackForTask, resolveWorkspace, type TaskExecutionPolicy, type WriteScope } from "./state.js";
import { resolveReadRoots } from "./readroots.js";

export type WorkerCapabilities = {
  sandboxMode?: "implementation" | "validator" | "readonly";
  shadowId?: string;
  cacheRepo?:string;
  registryDownloads?:boolean;
  readonlySourcePaths?:string[];
  debugAuthority?: {workspace?:string;taskId:string};
  utilityExecution?: boolean;
  internalReadonlyInspection?: boolean; internalReadonlyGit?: boolean; authorityKey?: string; taskId?: string; requirementVersion?: number; executionPolicy?: TaskExecutionPolicy | null;
  cacheMounts?: Array<{ source: string; destination: string; readonly?: boolean }>;
  writeScope?: WriteScope | null; supportRoots?: string[]; networkPolicy?: "none" | "localhost" | "unrestricted";
};
export type CapabilitySource = WorkerCapabilities | (() => Promise<WorkerCapabilities>);
export async function resolveCapabilities(source?: CapabilitySource): Promise<WorkerCapabilities> { return typeof source === "function" ? source() : source ?? {}; }
export function isTestPath(file: string) { return /(?:^|\/)(?:__tests__|tests?|specs?|testdata|fixtures)(?:\/|$)|(?:^|[._-])(?:test|tests|spec)(?:[._-]|$)|(?:Test|Tests|Spec)\.[^.]+$/.test(file); }
export function safeRepoPath(repo: string, file: string, atomicReplacement = false) {
  const root = realpathSync(repo), target = path.resolve(root, file);
  if (!target.startsWith(root + path.sep) || /(?:^|\/)(?:\.git|\.orchestrator|\.codegraph|\.codegraph-cache)(?:\/|$)/.test(path.relative(root, target))) throw new Error("WRITE_SCOPE_DENIED: outside source scope or protected metadata");
  let parent = target;
  while (!existsSync(parent)) parent = path.dirname(parent);
  if (realpathSync(parent) !== parent) throw new Error("WRITE_SCOPE_DENIED: symlink traversal");
  if (existsSync(target)) { const info = lstatSync(target); if (!info.isFile() || (!atomicReplacement && info.nlink !== 1)) throw new Error("WRITE_SCOPE_DENIED: only regular files without hardlink aliases may be written"); }
  return target;
}
export function normalizedScope(repo: string, scope: WriteScope): WriteScope {
  const clean = (v: string) => { if (!v || path.isAbsolute(v) || /[*?{}\[\]]/.test(v)) throw new Error("WRITE_SCOPE_DENIED: scope must contain explicit relative paths"); const p = path.posix.normalize(v.replaceAll("\\", "/")); if (p === "." || p === ".." || p.startsWith("../") || /(?:^|\/)(?:\.git|\.orchestrator|\.codegraph|\.codegraph-cache)(?:\/|$)/.test(p)) throw new Error("WRITE_SCOPE_DENIED: unsafe scope"); return p.replace(/\/$/, ""); };
  const out = { ...scope, exactPaths: scope.exactPaths.map(clean), allowedDirectories: scope.allowedDirectories.map(clean) };
  for (const dir of out.allowedDirectories) { const target = path.resolve(realpathSync(repo), dir); if (existsSync(target) && (realpathSync(target) !== target || !lstatSync(target).isDirectory())) throw new Error("WRITE_SCOPE_DENIED: unsafe directory"); }
  return out;
}
export function assertWriteAllowed(repo: string, file: string, caps: WorkerCapabilities, operation: "replace" | "create" | "delete" = "replace", atomicReplacement = false) {
  const target = safeRepoPath(repo, file, atomicReplacement), relative = path.relative(realpathSync(repo), target);
  const test = isTestPath(relative), policy = caps.executionPolicy;
  if ((test ? policy?.editTests : policy?.editProduction) === false) throw new Error(`EXECUTION_POLICY_DENIED: ${test ? "test" : "production"} edits prohibited`);
  if (caps.writeScope) {
    const scope = normalizedScope(repo, caps.writeScope);
    if (!scope.exactPaths.includes(relative) && !scope.allowedDirectories.some(d => relative.startsWith(d + "/"))) throw new Error("WRITE_SCOPE_DENIED: path outside current manifest");
    if (operation === "create" && !scope.allowCreate) throw new Error("WRITE_SCOPE_DENIED: creation not authorized");
    if (operation === "delete" && !scope.allowDelete) throw new Error("WRITE_SCOPE_DENIED: deletion not authorized");
  }
  return target;
}
export function taskCapabilitySource(workspace: string | undefined, taskId: string | undefined, role: string, fallbackPaths: string[] = [], sessionId?: string): () => Promise<WorkerCapabilities> {
  return async () => {
    if (!taskId) return { writeScope: { exactPaths: [], allowedDirectories: [], allowCreate: false, allowDelete: false } };
    const task = await loadTask(workspace, taskId); if (!task?.repo) throw new Error("CAPABILITY_DENIED: current task missing");
    if(task.workflowConstraints?.repoRequired === false)throw new Error("USER_NEGATED_REQUIREMENT: repo-backed lane is no longer eligible; use utility_run");
    const worker = sessionId ? (await listWorkers(workspace)).find(w => w.sessionId === sessionId) : null;
    const plan = await latestCurrentPackForTask(workspace, "PLAN", task);
    let scope = task.writeScope ?? null;
    if (worker?.planId && (!plan || worker.planId !== plan.id || task.planRevisionRequired)) throw new Error("CAPABILITY_DENIED: stale PLAN authority");
    const effectivePlan=plan?materializeLegacyPlanView(plan,await loadPlanHierarchy(workspace,task.id,plan.id,task.requirementVersion||1)):null;
    const slice = worker?.planSliceKey ? effectivePlan?.slices?.find((s: any) => s.key === worker.planSliceKey) : null;
    const paths = slice?.allowedPaths ?? (worker?.planId ? plan?.plan?.defaultWork?.ownedPaths : null) ?? fallbackPaths;
    if (worker?.planSliceKey && !slice) throw new Error("CAPABILITY_DENIED: stale PLAN slice");
    if (paths?.length || worker?.planId || worker?.planSliceKey) {
      const exactPaths: string[] = [], allowedDirectories: string[] = [];
      for (const p of paths ?? []) { const absolute = path.resolve(task.repo, p); if (p.endsWith("/") || (existsSync(absolute) && lstatSync(absolute).isDirectory())) allowedDirectories.push(p); else exactPaths.push(p); }
      const planScope = normalizedScope(task.repo, { exactPaths, allowedDirectories, allowCreate: false, allowDelete: false });
      scope = scope ? intersectScopes(task.repo, scope, planScope) : planScope;
    }
    if (!["implementation", "writer"].includes(role)) scope = { exactPaths: [], allowedDirectories: [], allowCreate: false, allowDelete: false };
    if (role === "writer" && !task.writeScope) scope = { exactPaths: fallbackPaths, allowedDirectories: [], allowCreate: true, allowDelete: false };
    const supportRoots = await resolveReadRoots(task.supportingReadRoots ?? []);
    const executionPolicy = task.executionPolicy
      ? task.executionPolicy.requirementVersion === (task.requirementVersion || 1)
        ? task.executionPolicy
        : { ...task.executionPolicy, networkPolicy: "none" as const }
      : null;
    const negated=task.workflowConstraints ?? {};
    const effectivePolicy = executionPolicy ? {...executionPolicy} : {editProduction:true,editTests:true,runTests:true,runBuild:true,commit:true,updatedAt:new Date().toISOString()};
    if(negated.testsRequired === false) effectivePolicy.runTests=false;
    if(negated.buildRequired === false) effectivePolicy.runBuild=false;
    if(negated.commitRequired === false) effectivePolicy.commit=false;
    if(negated.networkRequired === false) effectivePolicy.networkPolicy="none";
    return { registryDownloads:task.workflowConstraints?.networkRequired!==false&&(task.executionPolicy?.registryDownloads??(task.executionPolicy?.networkPolicy!=='none')), debugAuthority:role==='implementation'?{workspace,taskId}:undefined,authorityKey: `${resolveWorkspace(workspace)}:${taskId}`, taskId, requirementVersion: task.requirementVersion || 1, executionPolicy:effectivePolicy, writeScope: scope, supportRoots: supportRoots.map((root) => root.path), networkPolicy: effectivePolicy.networkPolicy ?? "none" };
  };
}

export function intersectScopes(repo: string, a: WriteScope, b: WriteScope): WriteScope {
  a = normalizedScope(repo, a); b = normalizedScope(repo, b);
  const contains = (s: WriteScope, p: string) => s.exactPaths.includes(p) || s.allowedDirectories.some(d => p.startsWith(d + "/"));
  const exactPaths = [...new Set([...a.exactPaths.filter(p => contains(b,p)), ...b.exactPaths.filter(p => contains(a,p))])];
  const allowedDirectories = [...new Set([...a.allowedDirectories.filter(p => b.allowedDirectories.some(d => p === d || p.startsWith(d + "/"))), ...b.allowedDirectories.filter(p => a.allowedDirectories.some(d => p === d || p.startsWith(d + "/")))])];
  // Task-level authority provides operation flags; PLAN only narrows path rights.
  return { exactPaths, allowedDirectories, allowCreate: a.allowCreate, allowDelete: a.allowDelete };
}
