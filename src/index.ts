import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CopilotClient } from "@github/copilot-sdk";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import {
  bindSupervisor,
  checkpointSprint,
  createTask,
  ensureSprint,
  latestEvidencePackForTask,
  latestValidationPackForTask,
  latestPremiumProbePackForTask,
  loadCodeProfile,
  loadEvidencePack,
  loadValidationPack,
  loadPremiumProbePack,
  listGitOperations,
  listRuns,
  listTasks,
  listWorkers,
  loadSprint,
  loadTask,
  resolveWorkspace,
  saveCodeProfile,
  saveEvidencePack,
  saveRun,
  saveValidationPack,
  savePremiumProbePack,
  startObjective,
  requestDecision,
  resolveDecision,
  sprintContext,
  updateTask,
  upsertWorker,
} from "./state.js";
import { loadModelProfiles, modelProfilesPath, resolveModelProfile } from "./models.js";
import { snapshotRepo } from "./git.js";
import { aggregateRunTelemetry, attachTurnTelemetry, recommendRollover, safeUsageSnapshot } from "./telemetry.js";
import { ensureCodegraph, makeCodegraphTool } from "./codegraph.js";
import { makeReadonlyGitTool, parseScoutRoutingDecision, parseScoutCoordinationRisk, parseScoutDecisionFallback, SCOUT_POLICY } from "./scout.js";
import { makeWriterFileTool, WRITER_POLICY } from "./writer.js";
import { makeValidatorExecTool, parseFinalCoverage, parseValidationDecision, parseValidationFailure, parseValidationDecomposition, VALIDATOR_POLICY, type ValidatorCapability } from "./validator.js";
import { commitScoped, prepareScopedCommit, pushScoped, releaseReceipt, tagAnnotated } from "./gitops.js";
import { loadPluginOverlay, normalizePluginIds, pluginCatalog } from "./plugins.js";
import { CODE_PROFILE_POLICY } from "./style.js";
import { describeReadRoots, makeContextReadTool, resolveReadRoots, type ReadRootSpec } from "./readroots.js";
import { buildSessionTrace, buildTaskTrace } from "./trace.js";
import { buildGlobalUsageReport } from "./usage.js";
import { PREMIUM_PROBE_POLICY, parsePremiumProbePlan } from "./premium.js";
import { readMcpDiagnostics, recordDiagnosticCrash, recordDiagnosticEvent } from "./diagnostics.js";

const MCP_INSTANCE_ID = `mcp-${randomUUID()}`;
const MCP_STARTED_AT = new Date().toISOString();
recordDiagnosticEvent("mcp.process.start", {
  instanceId: MCP_INSTANCE_ID,
  startedAt: MCP_STARTED_AT,
  cwd: process.cwd(),
  launchCwd: process.env.ORCHESTRATOR_LAUNCH_CWD || null,
  contextRoot: process.env.ORCHESTRATOR_CONTEXT_ROOT || null,
});
process.on("uncaughtExceptionMonitor", (error) => {
  recordDiagnosticCrash("mcp.uncaught_exception", error, { instanceId: MCP_INSTANCE_ID });
});
process.on("exit", (code) => {
  recordDiagnosticEvent("mcp.process.exit", { instanceId: MCP_INSTANCE_ID, code });
});

const WORKER_TURN_TIMEOUT_MS = Math.max(60_000, Number(process.env.ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS || 60 * 60 * 1000));
const WORKER_BUDGET_RESERVE_CREDITS = Math.max(0.5, Number(process.env.ORCHESTRATOR_BUDGET_RESERVE_CREDITS || 2));
const SCOUT_OUTPUT_MAX_CHARS = Math.max(6000, Number(process.env.ORCHESTRATOR_SCOUT_OUTPUT_MAX_CHARS || 18000));
const CODE_PROFILE_TARGET_AI_CREDITS = Math.max(1, Number(process.env.ORCHESTRATOR_CODE_PROFILE_TARGET_AI_CREDITS || 6));
const PREMIUM_PROBE_TARGET_AI_CREDITS = Math.max(1, Number(process.env.ORCHESTRATOR_PREMIUM_PROBE_TARGET_AI_CREDITS || 5));
const PREMIUM_PROBE_ABORT_AI_CREDITS = Math.max(PREMIUM_PROBE_TARGET_AI_CREDITS + 1, Number(process.env.ORCHESTRATOR_PREMIUM_PROBE_ABORT_AI_CREDITS || 6));
const PREMIUM_PROBE_WARN_CALLS = Math.max(2, Number(process.env.ORCHESTRATOR_PREMIUM_PROBE_WARN_CALLS || 3));
const PREMIUM_PROBE_ABORT_CALLS = Math.max(PREMIUM_PROBE_WARN_CALLS + 1, Number(process.env.ORCHESTRATOR_PREMIUM_PROBE_ABORT_CALLS || 5));
const COORDINATION_PLANNER_THRESHOLD = Math.max(3, Math.min(12, Number(process.env.ORCHESTRATOR_COORDINATION_PLANNER_THRESHOLD || 5)));

const SCOUT_DELTA_TARGET_AI_CREDITS = Math.max(0.5, Number(process.env.ORCHESTRATOR_SCOUT_DELTA_TARGET_AI_CREDITS || 2));
const SCOUT_DELTA_ABORT_AI_CREDITS = Math.max(SCOUT_DELTA_TARGET_AI_CREDITS + 0.5, Number(process.env.ORCHESTRATOR_SCOUT_DELTA_ABORT_AI_CREDITS || 4));
const SCOUT_DELTA_WARN_TOOL_CALLS = Math.max(8, Number(process.env.ORCHESTRATOR_SCOUT_DELTA_WARN_TOOL_CALLS || 15));
const SCOUT_DELTA_ABORT_TOOL_CALLS = Math.max(SCOUT_DELTA_WARN_TOOL_CALLS + 5, Number(process.env.ORCHESTRATOR_SCOUT_DELTA_ABORT_TOOL_CALLS || 25));


const EXPENSIVE_NO_EDIT_WARN_AI_CREDITS = Math.max(1, Number(process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_AI_CREDITS || 5));
const EXPENSIVE_NO_EDIT_ABORT_AI_CREDITS = Math.max(EXPENSIVE_NO_EDIT_WARN_AI_CREDITS + 1, Number(process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_AI_CREDITS || 8));
const EXPENSIVE_NO_EDIT_WARN_CALLS = Math.max(2, Number(process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_CALLS || 3));
const EXPENSIVE_NO_EDIT_ABORT_CALLS = Math.max(EXPENSIVE_NO_EDIT_WARN_CALLS + 1, Number(process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_CALLS || 5));
const EXPENSIVE_NO_EDIT_WARN_MS = Math.max(15_000, Number(process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_MS || 20_000));
const EXPENSIVE_NO_EDIT_ABORT_MS = Math.max(EXPENSIVE_NO_EDIT_WARN_MS + 15_000, Number(process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_MS || 55_000));
const CHEAP_TURN_WARN_CALLS = Math.max(8, Number(process.env.ORCHESTRATOR_CHEAP_TURN_WARN_CALLS || 16));
const CHEAP_TURN_ABORT_CALLS = Math.max(CHEAP_TURN_WARN_CALLS + 4, Number(process.env.ORCHESTRATOR_CHEAP_TURN_ABORT_CALLS || 28));
const CHEAP_TURN_WARN_MS = Math.max(45_000, Number(process.env.ORCHESTRATOR_CHEAP_TURN_WARN_MS || 60_000));
const CHEAP_TURN_ABORT_MS = Math.max(CHEAP_TURN_WARN_MS + 60_000, Number(process.env.ORCHESTRATOR_CHEAP_TURN_ABORT_MS || 150_000));
const CHEAP_TURN_ABORT_CONTEXT_PCT = Math.min(95, Math.max(65, Number(process.env.ORCHESTRATOR_CHEAP_TURN_ABORT_CONTEXT_PCT || 78)));
const CHEAP_TURN_COMPACTION_ABORT_CALLS = Math.max(12, Number(process.env.ORCHESTRATOR_CHEAP_TURN_COMPACTION_ABORT_CALLS || 22));
const CHEAP_TURN_WARN_TOOL_CALLS = Math.max(20, Number(process.env.ORCHESTRATOR_CHEAP_TURN_WARN_TOOL_CALLS || 35));
const CHEAP_TURN_ABORT_TOOL_CALLS = Math.max(CHEAP_TURN_WARN_TOOL_CALLS + 10, Number(process.env.ORCHESTRATOR_CHEAP_TURN_ABORT_TOOL_CALLS || 60));

let client: CopilotClient | null = null;
let clientStart: Promise<CopilotClient> | null = null;
const liveWorkerSessions = new Map<string, any>();

async function getClient(): Promise<CopilotClient> {
  if (client) return client;
  if (!clientStart) {
    clientStart = (async () => {
      const next = new CopilotClient();
      recordDiagnosticEvent("copilot.client.starting", { instanceId: MCP_INSTANCE_ID });
      await next.start();
      client = next;
      recordDiagnosticEvent("copilot.client.started", { instanceId: MCP_INSTANCE_ID });
      return next;
    })().catch((error) => {
      clientStart = null;
      recordDiagnosticCrash("copilot.client.start_failed", error, { instanceId: MCP_INSTANCE_ID });
      throw error;
    });
  }
  return clientStart;
}

async function currentAccountQuotaSnapshot() {
  try {
    const copilot = await getClient();
    const quota = await copilot.rpc.account.getQuota({});
    const premium = quota.quotaSnapshots?.["premium_interactions"] as any;
    return {
      capturedAt: new Date().toISOString(),
      premiumInteractions: premium ? {
        usedRequests: typeof premium.usedRequests === "number" ? premium.usedRequests : null,
        entitlementRequests: typeof premium.entitlementRequests === "number" ? premium.entitlementRequests : null,
        remainingPercentage: typeof premium.remainingPercentage === "number" ? premium.remainingPercentage : null,
        resetDate: premium.resetDate ?? null,
      } : null,
    };
  } catch (error) {
    return {
      capturedAt: new Date().toISOString(),
      premiumInteractions: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const COMPACT_RUN = path.resolve(here, "../bin/compact-run.mjs");

const WORKER_POLICY = `
You are an implementation/debugging worker, not an orchestrator.

Autonomy:
- Inspect the assigned repository yourself. Do not require the supervisor to open files or pre-diagnose the issue.
- You may create, edit, rename, or delete files inside the assigned repository/worktree when the task requires it.
- You have generic shell access. Detect the project's technology yourself and choose the correct commands: Maven/Gradle/npm/pnpm/Go/Cargo/Python/Docker/ADB/ffmpeg/curl/etc. The orchestration layer is intentionally technology-agnostic.
- Discover and obey repository-local instructions such as AGENTS.md and applicable path-specific instructions.
- Do not spawn Fleet or additional agents. You are the worker for this task lane.

Engineering behavior:
- Prefer the smallest change that proves or fixes the requested behavior.
- Do not redesign architecture or refactor unrelated code unless strictly necessary for the acceptance criteria.
- Obey SPRINT CONSTRAINTS and TASK CONSTRAINTS exactly. They override generic validation guidance.
- Choose validation that is allowed by the constraints. If builds are forbidden, do not run builds; use allowed typechecks, linters, tests, or reproduction steps instead.
- If an experiment fails, inspect concrete evidence, form the next hypothesis, make a targeted change, and retry in this same session.
- Stop when acceptance criteria are met; avoid speculative cleanup.

Code navigation discipline:
- If codegraph_explore is available, use it FIRST for unknown code paths, cross-file flows, call relationships, or blast-radius questions.
- Treat CodeGraph's returned verbatim source as already read. Do not immediately repeat the same discovery with grep/view.
- Use grep/view directly when the exact file is already known, after edits when you need a precise re-read, or when CodeGraph reports unavailable/stale/missing data.
- Keep CodeGraph queries focused. A broad graph dump can cost more context than a targeted query.

Scope expansion gate:
- Do not introduce new schedulers/crons, infrastructure, deployment configuration, external services, major dependencies, database migrations, auth/security model changes, or broad architectural refactors unless they are explicitly required by the task or listed under APPROVED SCOPE CHANGES.
- If one of those changes appears necessary but is not approved, STOP before making it and report NEEDS_APPROVAL with: what you found, why the expansion seems necessary, the smallest options, and the trade-offs. Do not implement the expansion speculatively.

Shell/token discipline:
- Shell commands themselves are local execution; do not artificially split one investigation into many model round-trips.
- Safely group related read-only shell checks when useful.
- Keep tool output small. For commands likely to emit large output (test suites, builds, logs, adb logcat, Docker logs, etc.), prefer this technology-agnostic wrapper:
  ${COMPACT_RUN} -- <program> [args...]
  For pipes/redirects use:
  ${COMPACT_RUN} -- bash -lc '<command | pipeline>'
  It stores complete stdout/stderr under the sprint workspace and returns a compact head/tail summary. If more detail is needed, inspect the stored log selectively with grep/sed/tail rather than injecting the entire file into context.

Safety/scope:
- Do not git commit, git push, publish packages/images, deploy, or modify remote infrastructure unless the task explicitly requires and authorizes it.
- Avoid destructive operations outside the assigned repository/worktree.
- Do not claim authorship of pre-existing uncommitted changes. Use the supplied repository baseline when distinguishing pre-existing work from worker changes.

Final report must be concise and include:
- status/result;
- files changed;
- commands/tests/reproduction executed;
- concrete validation evidence;
- remaining uncertainty or blockers;
- no long raw logs.
`.trim();

async function validationAuthorizationStatus(
  workspace: string | undefined,
  task: any,
  requestedCapabilities: string[] = [],
) {
  const auth = task?.validationAuthorization;
  if (!auth?.enabled) return { allowed: false, reason: "not_authorized", spent: 0, remaining: 0, auth: null };
  const allowedCaps = new Set<string>(auth.capabilities || []);
  const missing = requestedCapabilities.filter((cap) => !allowedCaps.has(cap));
  if (missing.length) return { allowed: false, reason: `capabilities_not_authorized:${missing.join(",")}`, spent: 0, remaining: 0, auth };

  const runs = (await listRuns(workspace)).filter((run) =>
    run.taskId === task.id && (
      run.role === "validator" ||
      String(run.kind || "").startsWith("worker.validator")
    )
  );
  const spent = runs.reduce((sum, run) => sum + Number(run.aiCredits || run.telemetry?.usage?.aiCredits || 0), 0);
  const maxTaskAiCredits = Math.max(0, Number(auth.maxTaskAiCredits || 0));
  return {
    allowed: spent < maxTaskAiCredits,
    reason: spent < maxTaskAiCredits ? "authorized" : "task_validation_budget_exhausted",
    spent,
    remaining: Math.max(0, maxTaskAiCredits - spent),
    auth,
  };
}

async function cheapRolloverAuthorizationStatus(workspace: string | undefined, task: any) {
  const auth = task?.rolloverAuthorization;
  if (!auth?.enabled || auth.profile !== "cheap") {
    return { allowed: false, reason: "not_authorized", spent: 0, remaining: 0, consumedRollovers: 0, remainingRollovers: 0, auth: null };
  }
  const grantedAt = Date.parse(String(auth.grantedAt || "")) || 0;
  const runs = (await listRuns(workspace)).filter((run) =>
    run.taskId === task.id &&
    run.role === "implementation" &&
    run.profile === "cheap" &&
    (Date.parse(String(run.finishedAt || run.createdAt || "")) || 0) >= grantedAt
  );
  const spent = runs.reduce((sum, run) => sum + Number(run.aiCredits || run.telemetry?.usage?.aiCredits || 0), 0);
  const consumedRollovers = Math.max(
    Number(auth.consumedRollovers || 0),
    runs.filter((run) => String(run.kind || "") === "worker.rollover").length,
  );
  const remaining = Math.max(0, Number(auth.maxTaskAiCredits || 0) - spent);
  const remainingRollovers = Math.max(0, Number(auth.maxRollovers || 0) - consumedRollovers);
  const allowed = remaining > 0 && remainingRollovers > 0;
  return {
    allowed,
    reason: allowed ? "authorized" : remainingRollovers <= 0 ? "rollover_limit_exhausted" : "task_credit_budget_exhausted",
    spent,
    remaining,
    consumedRollovers,
    remainingRollovers,
    auth,
  };
}

function completedPlanSliceKeys(task: any, planId: string) {
  return new Set(
    (task?.completedPlanSlices || [])
      .filter((item: any) => item.planId === planId)
      .map((item: any) => String(item.sliceKey || "").trim())
      .filter(Boolean)
  );
}

async function premiumExecutionAuthorizationStatus(
  workspace: string | undefined,
  task: any,
  currentPlan: any,
) {
  const auth = task?.premiumExecutionAuthorization;
  if (!auth?.enabled || auth.profile !== "default") {
    return { allowed: false, reason: "not_authorized", spent: 0, remaining: 0, consumedLanes: 0, remainingLanes: 0, auth: null };
  }
  if (!currentPlan?.id || auth.planId !== currentPlan.id) {
    return { allowed: false, reason: "plan_changed", spent: 0, remaining: 0, consumedLanes: Number(auth.consumedLanes || 0), remainingLanes: 0, auth };
  }
  if (currentPlan.plan?.decision !== "default_required" || currentPlan.plan?.implementationReady !== true) {
    return { allowed: false, reason: "plan_not_default_ready", spent: 0, remaining: 0, consumedLanes: Number(auth.consumedLanes || 0), remainingLanes: 0, auth };
  }
  if (Array.isArray(currentPlan.plan?.externalEvidence) && currentPlan.plan.externalEvidence.length) {
    return { allowed: false, reason: "external_evidence_blocking", spent: 0, remaining: 0, consumedLanes: Number(auth.consumedLanes || 0), remainingLanes: 0, auth };
  }

  const grantedAt = Date.parse(String(auth.grantedAt || "")) || 0;
  const runs = (await listRuns(workspace)).filter((run) =>
    run.taskId === task.id &&
    run.role === "implementation" &&
    run.profile === "default" &&
    (Date.parse(String(run.finishedAt || run.createdAt || "")) || 0) >= grantedAt
  );
  const spent = runs.reduce((sum, run) => sum + Number(run.aiCredits || run.telemetry?.usage?.aiCredits || 0), 0);
  const consumedLanes = Math.max(Number(auth.consumedLanes || 0), runs.filter((run) => run.kind === "worker.spawn").length);
  const remaining = Math.max(0, Number(auth.maxAiCredits || 0) - spent);
  const remainingLanes = Math.max(0, Number(auth.maxDefaultLanes || 0) - consumedLanes);
  const allowed = remaining > 0 && remainingLanes > 0;
  return {
    allowed,
    reason: allowed ? "authorized" : remainingLanes <= 0 ? "lane_limit_exhausted" : "credit_budget_exhausted",
    spent,
    remaining,
    consumedLanes,
    remainingLanes,
    auth,
  };
}

async function pluginContext(workspace: string | undefined, pluginIds: string[] | undefined | null) {
  const effectiveWorkspace = workspace || currentProjectContext().workspace;
  const ids = normalizePluginIds(pluginIds);
  const profile = ids.includes("repo-style") ? await loadCodeProfile(effectiveWorkspace) : null;
  const overlay = await loadPluginOverlay(ids, profile?.content || null);
  return { ids: overlay.ids, text: overlay.text, codeProfileId: profile ? profile.generatedAt : null };
}

function implementationRank(profile: string | null | undefined) {
  const rank: Record<string, number> = { cheap: 0, default: 1, deep: 2, fallback: 2, explicit: 2 };
  return rank[profile || ""] ?? 99;
}

function requireTaskGitAuthorization(task: any, action: "commit" | "tag" | "push") {
  const approvedText = [
    task?.goal || "",
    ...(task?.acceptanceCriteria || []),
    ...(task?.approvedScopeChanges || []),
  ].join("\n").toLowerCase();
  const constraints = (task?.constraints || []).join("\n").toLowerCase();
  const approvedScope = (task?.approvedScopeChanges || []).join("\n").toLowerCase();

  const actionPatterns: Record<string, RegExp> = {
    commit: /\bcommit(?:s|ted|ting)?\b/,
    tag: /\btag(?:s|ged|ging)?\b/,
    push: /\bpush(?:es|ed|ing)?\b/,
  };
  if (!actionPatterns[action].test(approvedText)) {
    throw new Error(`Task ${task?.id || "(unknown)"} does not durably authorize Git ${action}. Put the requested operation in the task goal/acceptance criteria or an explicitly approved scope change first.`);
  }

  const blockPatterns: Record<string, RegExp> = {
    commit: /\b(?:do not|don't|no)\s+commit(?:s|ting)?\b/,
    tag: /\b(?:do not|don't|no)\s+tag(?:s|ging)?\b/,
    push: /\b(?:do not|don't|no)\s+push(?:es|ing)?\b/,
  };
  if (blockPatterns[action].test(constraints) && !actionPatterns[action].test(approvedScope)) {
    throw new Error(`Task ${task.id} still contains a blocking Git ${action} constraint and no later approved scope change authorizes it.`);
  }
}

function textResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  };
}

function clip(text: unknown, max = 12000) {
  const value = String(text ?? "");
  return value.length <= max ? value : `${value.slice(0, max)}\n...[truncated by orchestrator]`;
}

function workerSessionTools(
  role: "scout" | "validator" | "writer" | "planner" | "implementation" | "reviewer",
  repo: string,
  allowedPaths: string[] = [],
  validatorCapabilities: ValidatorCapability[] = [],
  implementationAllowShell = true,
  readRoots: ReadRootSpec[] = [],
) {
  const readTools = readRoots.length ? [makeContextReadTool(readRoots)] : [];
  const readNames = readRoots.length ? ["context_read"] : [];
  if (role === "scout") {
    return {
      tools: [makeCodegraphTool(repo), makeReadonlyGitTool(repo), ...readTools],
      availableTools: ["view", "grep", "glob", "codegraph_explore", "git_inspect", ...readNames],
    };
  }
  if (role === "planner") {
    return {
      tools: [makeCodegraphTool(repo), makeReadonlyGitTool(repo), ...readTools],
      availableTools: ["view", "grep", "glob", "codegraph_explore", "git_inspect", ...readNames],
    };
  }
  if (role === "validator") {
    if (!validatorCapabilities.length) throw new Error("Validator session requires at least one explicit capability.");
    return {
      tools: [makeValidatorExecTool(repo, validatorCapabilities), ...readTools],
      availableTools: ["view", "grep", "glob", "validator_exec", ...readNames],
    };
  }
  if (role === "writer") {
    if (!allowedPaths.length) throw new Error("Writer session requires a non-empty allowedPaths allowlist.");
    return {
      tools: [makeWriterFileTool(repo, allowedPaths), ...readTools],
      availableTools: ["view", "grep", "glob", "docs_write_file", ...readNames],
    };
  }
  return {
    tools: [makeCodegraphTool(repo), ...readTools],
    availableTools: implementationAllowShell
      ? ["bash", "edit", "view", "grep", "glob", "codegraph_explore", ...readNames]
      : ["edit", "view", "grep", "glob", "codegraph_explore", ...readNames],
  };
}

function compactTelemetry(telemetry: any) {
  return {
    aiCredits: telemetry?.usage?.aiCredits ?? null,
    sessionAiCreditsTotal: telemetry?.usage?.sessionAiCreditsTotal ?? null,
    durationMs: telemetry?.durationMs ?? null,
    modelCalls: telemetry?.usage?.modelCalls ?? null,
    inputTokens: telemetry?.usage?.inputTokens ?? null,
    outputTokens: telemetry?.usage?.outputTokens ?? null,
    reasoningTokens: telemetry?.usage?.reasoningTokens ?? null,
    cacheReadTokens: telemetry?.usage?.cacheReadTokens ?? null,
    cacheWriteTokens: telemetry?.usage?.cacheWriteTokens ?? null,
    cacheReadShare: telemetry?.usage?.cacheReadShare ?? null,
    toolCalls: telemetry?.tools?.total ?? null,
    toolFailures: telemetry?.tools?.failures ?? null,
    validationCheckFailures: telemetry?.tools?.validationCheckFailures ?? null,
    toolInfrastructureFailures: telemetry?.tools?.infrastructureFailures ?? null,
    editFailures: telemetry?.tools?.editFailures ?? null,
    toolTimeouts: telemetry?.tools?.timeouts ?? null,
    maxContextUtilizationPct: telemetry?.context?.maxContextUtilizationPct ?? null,
    compactions: telemetry?.context?.compactions ?? null,
  };
}

function expandHome(value: string) {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return value;
}

function safeSegment(value: string) {
  return String(value || "repo")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "repo";
}

function gitValue(args: string[], cwd: string) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function resolveGitRepo(candidate: string) {
  const root = gitValue(["rev-parse", "--show-toplevel"], candidate);
  if (!root) return null;
  const branch = gitValue(["branch", "--show-current"], root) || gitValue(["rev-parse", "--short", "HEAD"], root) || "detached";
  return { repo: path.normalize(root), branch };
}

function workspaceForRepo(repo: string, branch: string) {
  const sprintsRoot = path.resolve(process.env.ORCHESTRATOR_SPRINTS_ROOT || path.join(os.homedir(), "ai-sprints"));
  const repoHash = createHash("sha256").update(repo).digest("hex").slice(0, 8);
  return path.join(sprintsRoot, `${safeSegment(path.basename(repo))}-${safeSegment(branch)}-${repoHash}`);
}

function discoverGitRepos(root: string, maxDepth = 2, maxResults = 40) {
  const out = new Set<string>();
  const ignored = new Set([".git", "node_modules", "target", "build", "dist", ".next", ".gradle", ".idea", ".vscode", "vendor"]);
  const visit = (dir: string, depth: number) => {
    if (out.size >= maxResults || depth > maxDepth) return;
    let entries: any[] = [];
    try { entries = readdirSync(dir, { withFileTypes: true }) as any[]; } catch { return; }
    for (const entry of entries) {
      if (out.size >= maxResults) break;
      if (!entry.isDirectory() || ignored.has(entry.name) || entry.name.startsWith(".")) continue;
      const child = path.join(dir, entry.name);
      const detected = resolveGitRepo(child);
      if (detected?.repo) {
        out.add(detected.repo);
        continue;
      }
      visit(child, depth + 1);
    }
  };
  visit(root, 1);
  return [...out].sort();
}

function deriveProjectContext(repoOverride?: string | null) {
  const launchCwd = process.env.ORCHESTRATOR_LAUNCH_CWD || process.cwd();
  const contextRoot = process.env.ORCHESTRATOR_CONTEXT_ROOT || launchCwd;
  const explicit = repoOverride?.trim();
  const candidate = explicit ? resolveRepoPath(explicit) : (process.env.ORCHESTRATOR_REPO || launchCwd);
  const detected = resolveGitRepo(candidate);
  if (explicit && !detected) {
    throw new Error(`project_context repo '${candidate}' is not inside a Git repository. In a multi-service directory, pass the specific service repository path named by the user.`);
  }
  if (detected) {
    return {
      launchCwd,
      contextRoot,
      repo: detected.repo,
      branch: detected.branch,
      workspace: workspaceForRepo(detected.repo, detected.branch),
      requiresRepoSelection: false,
      repoCandidates: [] as string[],
      mcpInstanceId: MCP_INSTANCE_ID,
      mcpStartedAt: MCP_STARTED_AT,
    };
  }
  return {
    launchCwd,
    contextRoot,
    repo: null as string | null,
    branch: null as string | null,
    workspace: resolveWorkspace(),
    requiresRepoSelection: true,
    repoCandidates: discoverGitRepos(contextRoot),
    mcpInstanceId: MCP_INSTANCE_ID,
    mcpStartedAt: MCP_STARTED_AT,
  };
}

function resolveRepoPath(repo?: string | null) {
  const fallback = process.env.ORCHESTRATOR_REPO || "";
  const raw = repo?.trim() || fallback;
  if (!raw) {
    throw new Error("No repository is selected. This launch context may contain multiple microservices. Call project_context(repo='/path/to/the/service-repo') using the service named by the user.");
  }
  const expanded = expandHome(raw);
  if (path.isAbsolute(expanded)) return path.normalize(expanded);
  const base = process.env.ORCHESTRATOR_LAUNCH_CWD || process.cwd();
  return path.resolve(base, expanded);
}

function resolveSupportPath(value: string) {
  const expanded = expandHome(value.trim());
  if (path.isAbsolute(expanded)) return path.normalize(expanded);
  const base = process.env.ORCHESTRATOR_CONTEXT_ROOT || process.env.ORCHESTRATOR_LAUNCH_CWD || process.cwd();
  return path.resolve(base, expanded);
}

async function effectiveReadRoots(task: any, extra: string[] = []) {
  const raw = [...(task?.supportingReadRoots || []), ...extra]
    .map((x) => String(x || "").trim())
    .filter(Boolean)
    .map(resolveSupportPath);
  return resolveReadRoots([...new Set(raw)]);
}

async function durablePackContext(
  workspace: string | undefined,
  taskId: string | undefined,
  text: string,
  options: { includeLatest?: boolean; maxEach?: number } = {},
) {
  if (!taskId) return "- None.";
  const maxEach = options.maxEach ?? 6000;
  const ids = new Set<string>();
  for (const match of String(text || "").matchAll(/\b(?:EVID|VALID|PLAN)-[A-Za-z0-9_-]+\b/g)) ids.add(match[0]);

  if (options.includeLatest !== false) {
    const latestEvidence = await latestEvidencePackForTask(workspace, taskId);
    const latestValidation = await latestValidationPackForTask(workspace, taskId);
    const latestPremiumPlan = await latestPremiumProbePackForTask(workspace, taskId);
    if (latestEvidence?.id) ids.add(latestEvidence.id);
    if (latestValidation?.id) ids.add(latestValidation.id);
    if (latestPremiumPlan?.id) ids.add(latestPremiumPlan.id);
  }

  const sections: string[] = [];
  for (const id of ids) {
    const pack = id.startsWith("EVID-")
      ? await loadEvidencePack(workspace, id)
      : id.startsWith("VALID-")
        ? await loadValidationPack(workspace, id)
        : id.startsWith("PLAN-")
          ? await loadPremiumProbePack(workspace, id)
          : null;
    if (!pack || pack.taskId !== taskId) continue;
    sections.push(`[${id}]\n${clip(pack.content || "", maxEach)}`);
  }
  return sections.length ? sections.join("\n\n---\n\n") : "- None.";
}

function requireObjectiveMatch(
  task: { id: string; objectiveKey?: string | null },
  objectiveKey: string | undefined,
  operation: string,
) {
  const taskKey = (task.objectiveKey || "").trim().toLowerCase();
  const requestedKey = (objectiveKey || "").trim().toLowerCase();
  if (!taskKey) {
    throw new Error(`${operation}: task ${task.id} is legacy/unclassified. If this is the same objective, label it once with update_task(objectiveKey=...). If the focus changed, use start_objective.`);
  }
  if (!requestedKey) {
    throw new Error(`${operation}: objectiveKey is required for existing task ${task.id} ('${taskKey}'). This prevents accidental cross-objective reuse.`);
  }
  if (taskKey !== requestedKey) {
    throw new Error(`${operation}: objective mismatch. Task ${task.id} is '${taskKey}', requested '${requestedKey}'. Use start_objective instead of reusing this task.`);
  }
  return taskKey;
}

function requireObjectiveForNewTask(objectiveKey: string | undefined, operation: string) {
  const key = (objectiveKey || "").trim().toLowerCase();
  if (!key) {
    throw new Error(`${operation}: objectiveKey is required when creating a new engineering task. Prefer start_objective for semantic isolation.`);
  }
  return key;
}

function currentProjectContext(repoOverride?: string | null) {
  return deriveProjectContext(repoOverride);
}

async function sendWorkerTurn(
  session: any,
  prompt: string,
  options: {
    telemetry?: { liveSnapshot?: () => any } | null;
    expensiveImplementation?: boolean;
    cheapImplementation?: boolean;
    premiumProbe?: boolean;
    scoutDelta?: boolean;
    usageBaselineNanoAiu?: number;
    profile?: string | null;
  } = {},
) {
  const sessionId = String(session?.sessionId || "");
  if (sessionId) liveWorkerSessions.set(sessionId, session);
  recordDiagnosticEvent("worker.turn.start", {
    instanceId: MCP_INSTANCE_ID,
    sessionId: sessionId || null,
    profile: options.profile || null,
    expensiveImplementation: Boolean(options.expensiveImplementation),
    cheapImplementation: Boolean(options.cheapImplementation),
    premiumProbe: Boolean(options.premiumProbe),
  });

  let watchdogTimer: ReturnType<typeof setInterval> | null = null;
  let abortKind: "expensive-no-edit" | "cheap-turn-governor" | "premium-probe-budget" | "scout-delta-budget" | null = null;
  let expensiveSteeringSent = false;
  let cheapSteeringSent = false;
  let premiumProbeSteeringSent = false;
  let scoutDeltaSteeringSent = false;

  if ((options.expensiveImplementation || options.cheapImplementation || options.premiumProbe || options.scoutDelta) && options.telemetry?.liveSnapshot) {
    watchdogTimer = setInterval(async () => {
      try {
        const live = options.telemetry!.liveSnapshot!();
        const edits = Number(live?.toolCallsByName?.edit || 0) + Number(live?.toolCallsByName?.apply_patch || 0);
        const elapsedMs = Number(live?.elapsedMs || 0);
        const modelCalls = Number(live?.modelCalls || 0);
        const contextPct = Number(live?.maxContextUtilizationPct || 0);
        const compactions = Number(live?.compactions || 0);
        const toolCalls = Number(live?.toolCalls || 0);
        let currentTurnCredits = 0;
        if (options.expensiveImplementation || options.premiumProbe || options.scoutDelta) {
          try {
            const usage = await safeUsageSnapshot(session);
            currentTurnCredits = Math.max(0, usage.totalNanoAiu - Number(options.usageBaselineNanoAiu || 0)) / 1e9;
          } catch {}
        }

        if (options.expensiveImplementation) {
          const noEditWarning =
            edits === 0 && (
              currentTurnCredits >= EXPENSIVE_NO_EDIT_WARN_AI_CREDITS ||
              (modelCalls >= EXPENSIVE_NO_EDIT_WARN_CALLS && elapsedMs >= EXPENSIVE_NO_EDIT_WARN_MS)
            );
          if (!expensiveSteeringSent && noEditWarning) {
            expensiveSteeringSent = true;
            try {
              await session.send({
                mode: "immediate",
                prompt: `V4.5.3 expensive no-edit governor: this turn has spent about ${currentTurnCredits.toFixed(2)} AI credits / ${modelCalls} model calls with zero source edits. The lane was authorized for IMPLEMENTATION, not open-ended discovery. Make the already-justified bounded edit now, or stop immediately with the exact missing evidence. If the blocker is an unknown external contract, report EXTERNAL_EVIDENCE_REQUIRED; do not spend more premium credits researching broadly.`,
              });
            } catch {}
          }
          const noEditAbort =
            edits === 0 && (
              currentTurnCredits >= EXPENSIVE_NO_EDIT_ABORT_AI_CREDITS ||
              (modelCalls >= EXPENSIVE_NO_EDIT_ABORT_CALLS && elapsedMs >= EXPENSIVE_NO_EDIT_ABORT_MS)
            );
          if (!abortKind && noEditAbort) {
            abortKind = "expensive-no-edit";
            try { await session.abort(); } catch {}
          }
        }

        if (options.premiumProbe) {
          const currentCredits = currentTurnCredits;
          if (
            !premiumProbeSteeringSent &&
            (currentCredits >= PREMIUM_PROBE_TARGET_AI_CREDITS || modelCalls >= PREMIUM_PROBE_WARN_CALLS)
          ) {
            premiumProbeSteeringSent = true;
            try {
              await session.send({
                mode: "immediate",
                prompt: `V4.5.3 premium-planner budget: you are at approximately ${currentCredits.toFixed(2)} AI credits / ${modelCalls} model calls. Stop further discovery. Produce PREMIUM_PROBE_JSON now using the evidence already gathered. Prefer cheap_slices unless a concrete non-decomposable semantic/security boundary truly requires default implementation.`,
              });
            } catch {}
          }
          if (
            !abortKind &&
            (currentCredits >= PREMIUM_PROBE_ABORT_AI_CREDITS || modelCalls >= PREMIUM_PROBE_ABORT_CALLS)
          ) {
            abortKind = "premium-probe-budget";
            try { await session.abort(); } catch {}
          }
        }

        if (options.scoutDelta) {
          if (
            !scoutDeltaSteeringSent &&
            (currentTurnCredits >= SCOUT_DELTA_TARGET_AI_CREDITS || toolCalls >= SCOUT_DELTA_WARN_TOOL_CALLS)
          ) {
            scoutDeltaSteeringSent = true;
            try {
              await session.send({
                mode: "immediate",
                prompt: `V4.5.3.1 delta-Scout governor: this follow-up has spent about ${currentTurnCredits.toFixed(2)} AI credits / ${toolCalls} tool calls. Stop broad discovery now. Answer only the new/changed questions using prior EVID/VALID/PLAN as authoritative prior knowledge. Emit SCOUT_OPEN_DECISIONS_JSON and ROUTING_DECISION from current evidence; do not remap the whole repository.`,
              });
            } catch {}
          }
          if (
            !abortKind &&
            (currentTurnCredits >= SCOUT_DELTA_ABORT_AI_CREDITS || toolCalls >= SCOUT_DELTA_ABORT_TOOL_CALLS)
          ) {
            abortKind = "scout-delta-budget";
            try { await session.abort(); } catch {}
          }
        }

        if (options.cheapImplementation) {
          const pressureWarning =
            (modelCalls >= CHEAP_TURN_WARN_CALLS && elapsedMs >= CHEAP_TURN_WARN_MS) ||
            (toolCalls >= CHEAP_TURN_WARN_TOOL_CALLS && elapsedMs >= CHEAP_TURN_WARN_MS) ||
            (compactions >= 1 && modelCalls >= 16) ||
            (contextPct >= 70 && modelCalls >= 16);
          if (!cheapSteeringSent && pressureWarning) {
            cheapSteeringSent = true;
            try {
              await session.send({
                mode: "immediate",
                prompt: `V4.4.4 cheap-turn governor: this bounded implementation turn is becoming too large (${modelCalls} model calls, ${toolCalls} tool calls, ${Math.round(elapsedMs / 1000)}s, context ${contextPct.toFixed(1)}%, compactions ${compactions}). Finish the CURRENT smallest coherent edit/test-fixture slice now. Do not open new discovery fronts or add another subsystem. If material work remains, stop with a precise handoff: exact files/symbols changed, current invariant, remaining slice, and Validator commands. Preserve partial edits; do not try to finish the whole objective in one turn.`,
              });
            } catch {}
          }

          const severePressure =
            (modelCalls >= CHEAP_TURN_ABORT_CALLS && elapsedMs >= CHEAP_TURN_ABORT_MS) ||
            (toolCalls >= CHEAP_TURN_ABORT_TOOL_CALLS && elapsedMs >= CHEAP_TURN_WARN_MS) ||
            (compactions >= 1 && modelCalls >= CHEAP_TURN_COMPACTION_ABORT_CALLS) ||
            (contextPct >= CHEAP_TURN_ABORT_CONTEXT_PCT && modelCalls >= CHEAP_TURN_COMPACTION_ABORT_CALLS);
          if (!abortKind && severePressure) {
            abortKind = "cheap-turn-governor";
            try { await session.abort(); } catch {}
          }
        }
      } catch {}
    }, 1500);
  }

  try {
    const result = await session.sendAndWait({ prompt }, WORKER_TURN_TIMEOUT_MS);
    if (abortKind === "expensive-no-edit") {
      throw new Error(`EXPENSIVE_NO_EDIT_WATCHDOG: profile '${options.profile || "unknown"}' was aborted after prolonged no-edit exploration. Re-route to Scout/cheap or ask the user before another expensive lane.`);
    }
    if (abortKind === "premium-probe-budget") {
      throw new Error(`PREMIUM_PROBE_BUDGET_GUARD: bounded premium planning exceeded the V4.5.3 ceiling (${PREMIUM_PROBE_ABORT_AI_CREDITS} credits or ${PREMIUM_PROBE_ABORT_CALLS} model calls). No implementation edits were possible in this lane. Use existing evidence/partial plan; do not auto-start a full default worker.`);
    }
    if (abortKind === "scout-delta-budget") {
      throw new Error(`SCOUT_DELTA_BUDGET_GUARD: bounded follow-up Scout exceeded ${SCOUT_DELTA_ABORT_AI_CREDITS} credits or ${SCOUT_DELTA_ABORT_TOOL_CALLS} tool calls. Reuse prior evidence and the partial Scout result; do not start another broad Scout.`);
    }
    if (abortKind === "cheap-turn-governor") {
      const live = options.telemetry?.liveSnapshot?.() || {};
      return {
        data: {
          content: `CHEAP_TURN_GOVERNOR_HANDOFF
The orchestrator stopped this cheap turn after excessive single-turn pressure to prevent a monolithic agent loop.
- Current repository edits are intentionally preserved.
- Observed model calls: ${live.modelCalls ?? "unknown"}
- Elapsed ms: ${live.elapsedMs ?? "unknown"}
- Context utilization: ${live.maxContextUtilizationPct ?? "unknown"}%
- Compactions: ${live.compactions ?? "unknown"}
Do not restart broad discovery. Run Validator/read-only diff inspection on the current slice, then continue or roll over cheap only for the exact remainder.`,
        },
      };
    }
    recordDiagnosticEvent("worker.turn.finish", {
      instanceId: MCP_INSTANCE_ID,
      sessionId: sessionId || null,
      profile: options.profile || null,
      abortKind,
    });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordDiagnosticEvent("worker.turn.error", {
      instanceId: MCP_INSTANCE_ID,
      sessionId: sessionId || null,
      profile: options.profile || null,
      abortKind,
      message: message.slice(0, 4000),
    });
    if (abortKind === "expensive-no-edit") {
      throw new Error(`EXPENSIVE_NO_EDIT_WATCHDOG: profile '${options.profile || "unknown"}' was aborted after prolonged no-edit exploration. Preserve state; do not auto-spawn or auto-rollover another expensive lane. Original error: ${message}`);
    }
    if (abortKind === "premium-probe-budget") {
      throw new Error(`PREMIUM_PROBE_BUDGET_GUARD: bounded premium planning exceeded the V4.5.3 ceiling (${PREMIUM_PROBE_ABORT_AI_CREDITS} credits or ${PREMIUM_PROBE_ABORT_CALLS} model calls). Preserve the latest validation/evidence packs and ask before any full default implementation. Original error: ${message}`);
    }
    if (abortKind === "scout-delta-budget") {
      throw new Error(`SCOUT_DELTA_BUDGET_GUARD: bounded follow-up Scout exceeded ${SCOUT_DELTA_ABORT_AI_CREDITS} credits or ${SCOUT_DELTA_ABORT_TOOL_CALLS} tool calls. Preserve prior EVID/VALID/PLAN; do not repeat broad discovery. Original error: ${message}`);
    }
    if (abortKind === "cheap-turn-governor") {
      const live = options.telemetry?.liveSnapshot?.() || {};
      return {
        data: {
          content: `CHEAP_TURN_GOVERNOR_HANDOFF
The cheap turn was explicitly aborted by V4.4.4 before it could grow into a very large single sendAndWait loop.
- Existing repository edits are preserved.
- Model calls observed: ${live.modelCalls ?? "unknown"}
- Elapsed ms: ${live.elapsedMs ?? "unknown"}
- Context utilization: ${live.maxContextUtilizationPct ?? "unknown"}%
- Compactions: ${live.compactions ?? "unknown"}
Next action: validate/inspect the current bounded slice, consume durable EVID/VALID/PLAN packs, and continue or roll over cheap only for the exact remainder. Do not re-run broad archaeology.
Underlying SDK abort: ${message}`,
        },
      };
    }
    if (/timeout|timed out/i.test(message)) {
      try { await session.abort(); } catch {}
      throw new Error(`Worker turn exceeded ${WORKER_TURN_TIMEOUT_MS} ms and was explicitly aborted to prevent background credit burn. Original error: ${message}`);
    }
    throw error;
  } finally {
    if (watchdogTimer) clearInterval(watchdogTimer);
    if (sessionId && liveWorkerSessions.get(sessionId) === session) liveWorkerSessions.delete(sessionId);
  }
}

async function persistBudgetDecision(workspace: string | undefined, taskId: string, sessionId: string, used: number, cap: number) {
  const taskRuns = (await listRuns(workspace)).filter((run) => run.taskId === taskId);
  const worker = (await listWorkers(workspace)).find((w) => w.sessionId === sessionId);
  const workerRole = worker?.role || (worker?.profile === "scout" ? "scout" : worker?.profile === "validator" ? "validator" : worker?.profile === "writer" ? "writer" : "implementation");
  const rollover = recommendRollover(taskRuns, sessionId, Math.max(30, cap), {
    role: workerRole,
    targetAiCredits: worker?.targetAiCredits ?? null,
  });

  let rolloverCap = 30;
  let extensionCap = Math.max(cap + 10, Math.ceil((used + 10) / 5) * 5);
  if (worker?.profile && worker.profile !== "explicit") {
    try {
      const resolved = await resolveModelProfile(worker.profile);
      rolloverCap = resolved.maxAiCredits ?? 30;
      extensionCap = Math.max(cap + 5, resolved.extensionAiCredits ?? extensionCap);
    } catch {}
  }

  // Initial 30-credit caps remain a safety fuse. For an expensive
  // implementation session that still has a healthy context, extending the
  // SAME cached session after user approval is often cheaper than forcing a
  // fresh rollover every time it reaches 30.
  const healthySameSessionExtension =
    workerRole === "implementation" &&
    rollover.compactions === 0 &&
    rollover.maxContextUtilizationPct < 55 &&
    (rollover.recentCacheReadShare == null || rollover.recentCacheReadShare >= 0.45);

  const rolloverLabel = `ROLLOVER: Start a fresh worker session for the SAME durable task with normal profile cap ${rolloverCap}`;
  const increaseLabel = `INCREASE: Continue this exact session with cap ${extensionCap}`;
  const preferIncrease = healthySameSessionExtension && extensionCap > cap;
  const options = preferIncrease
    ? [
        `${increaseLabel} (recommended: context is still healthy)`,
        rolloverLabel,
        "STOP: Stop here",
      ]
    : rollover.recommendation === "rollover"
      ? [
          `${rolloverLabel} (recommended by telemetry)`,
          increaseLabel,
          "STOP: Stop here",
        ]
      : [
          increaseLabel,
          rolloverLabel,
          "STOP: Stop here",
        ];

  const expensiveImplementation =
    workerRole === "implementation" &&
    ["default", "deep", "fallback", "explicit"].includes(worker?.profile || "explicit");

  return requestDecision({
    workspace,
    taskId,
    category: expensiveImplementation ? "escalation" : "budget",
    question: `Worker budget is nearly exhausted (${used.toFixed(2)} / ${cap.toFixed(2)} AI credits). Continue this exact context, roll over to a fresh context, or stop?`,
    options,
    recommendation: preferIncrease
      ? `Keep the existing cached session and raise its cap to ${extensionCap} only if the remaining work is still concrete. The initial 30-credit cap remains the safety fuse; this extension requires your approval.`
      : rollover.recommendation === "rollover"
        ? "Telemetry recommends a fresh-session rollover because context efficiency is deteriorating."
        : rollover.recommendation === "continue"
          ? "Telemetry still favors the current session; continue only if the remaining work is concrete and worth the added budget."
          : "Telemetry is mixed; choose based on how much focused work remains.",
    context: clip(JSON.stringify({
      sessionId,
      profile: worker?.profile ?? null,
      remainingCredits: Math.max(0, cap - used),
      suggestedSameSessionCap: extensionCap,
      normalRolloverCap: rolloverCap,
      healthySameSessionExtension,
      rollover,
    }, null, 2), 6000),
    sourceWorkerSessionId: sessionId,
    requiresFreshUserReply: expensiveImplementation,
    persistHint: "none",
  });
}

async function persistLowCostTargetDecision(
  workspace: string | undefined,
  taskId: string,
  sessionId: string,
  role: "scout" | "validator" | "writer" | "implementation" | "reviewer",
  used: number,
  target: number,
) {
  const sprint = await loadSprint(workspace);
  const roleLabel = role === "scout" ? "Scout" : role === "validator" ? "Validator" : role === "writer" ? "Writer" : "Implementation";
  const resolutionCode = role === "scout" ? "continue_scout" : role === "validator" ? "continue_validator" : role === "writer" ? "continue_writer" : "continue_implementation";
  const existing = sprint?.pendingDecisions?.find((d) =>
    d.status === "pending" &&
    d.taskId === taskId &&
    d.sourceWorkerSessionId === sessionId &&
    d.category === "budget" &&
    d.question.includes(`${roleLabel} soft target`)
  );
  if (existing) return existing;

  return requestDecision({
    workspace,
    taskId,
    category: "budget",
    question: `${roleLabel} soft target reached (${used.toFixed(2)} / ${target.toFixed(2)} AI credits). Use the current result, authorize one more ${role === "scout" ? "read-only scout" : role === "validator" ? "bounded validator" : role === "writer" ? "documentation writer" : "focused implementation"} turn, or stop?`,
    options: role === "scout"
      ? [
          "USE_EVIDENCE: Do not spend more; continue from the existing evidence pack",
          "CONTINUE_SCOUT: Authorize one additional read-only scout turn",
          "STOP: Stop this task for now",
        ]
      : role === "validator"
        ? [
            "USE_VALIDATION: Keep the current validation pack and spend no more",
            "CONTINUE_VALIDATOR: Authorize one additional bounded validation turn",
            "STOP: Stop this task for now",
          ]
        : role === "writer"
          ? [
              "USE_RESULT: Keep the current documentation/result and spend no more",
              "CONTINUE_WRITER: Authorize one additional documentation-only writer turn",
              "STOP: Stop this task for now",
            ]
          : [
              "USE_RESULT: Keep the current implementation result/handoff and spend no more",
              "CONTINUE_IMPLEMENTATION: Authorize one additional focused implementation turn",
              "ROLLOVER: Prefer a fresh same-role context if more work remains",
              "STOP: Stop this task for now",
            ],
    recommendation: role === "scout"
      ? "Prefer the existing evidence pack unless a concrete unresolved evidence gap still matters."
      : role === "validator"
        ? "Prefer the existing validation pack unless one concrete deterministic check remains unresolved."
        : role === "writer"
          ? "Prefer the current documentation unless a concrete requested documentation gap remains."
          : "Prefer the current implementation handoff. Continue only for a concrete bounded remainder; otherwise roll over or stop.",
    context: `This is a soft cost guard, not the Copilot SDK hard cap. No model call was made for this decision. To continue, resolve with resolutionCode='${resolutionCode}'.`,
    sourceWorkerSessionId: sessionId,
    persistHint: "none",
  });
}

function hasFreshLowCostContinuationApproval(
  sprint: any,
  sessionId: string,
  workerUpdatedAt: string,
  role: "scout" | "validator" | "writer" | "implementation" | "reviewer",
) {
  const workerUpdated = Date.parse(workerUpdatedAt || "") || 0;
  const resolutionCode = role === "scout" ? "continue_scout" : role === "validator" ? "continue_validator" : role === "writer" ? "continue_writer" : "continue_implementation";
  return Boolean(sprint?.pendingDecisions?.some((d: any) =>
    d.status === "resolved" &&
    d.sourceWorkerSessionId === sessionId &&
    d.category === "budget" &&
    d.resolutionCode === resolutionCode &&
    (Date.parse(d.resolvedAt || "") || 0) > workerUpdated
  ));
}

async function persistApprovalDecision(workspace: string | undefined, taskId: string, sessionId: string, workerReport: string) {
  return requestDecision({
    workspace,
    taskId,
    category: "scope",
    question: "The worker paused because a material scope/architecture decision requires your approval. Review the worker report and choose how to proceed.",
    options: [],
    context: clip(workerReport, 6000),
    sourceWorkerSessionId: sessionId,
    persistHint: "scope_approval",
  });
}

function buildServer() {
  const server = new McpServer(
    { name: "copilot-workers", version: "1.4.9" },
    {
      instructions: `
Technology-agnostic control plane. The supervisor manages sprint memory and delegates implementation to Copilot worker sessions.
Do not inspect/implement the target repo from the supervisor when a worker can do it.
At the beginning of a supervisor conversation call project_context first. If the launch cwd is inside a Git repo, it returns the exact repo/branch workspace. If the launch cwd is a non-Git multi-service directory, it returns requiresRepoSelection=true and repo candidates; use the specific service named by the user and call project_context(repo=...) again. Never create a sprint against the parent Linux directory or auto-select among sibling repos. Then call sprint_context using the selected repo workspace; if absent, call ensure_sprint.
Checkpoint stable goals/decisions/focus and enforceable constraints with checkpoint_sprint after meaningful changes and before ending/compacting a long supervisor conversation.
Workers own repo inspection, file edits, shell commands, and allowed validation/reproduction. Reuse continue_worker for the same task lane.
Do not launch multiple audit/implementation workers for the same task. spawn_worker will reject duplicate lanes unless an explicit newLaneReason is supplied.
Use repo_snapshot before the first worker on a dirty repository so pre-existing uncommitted work is distinguishable from worker changes.
Do not expand scope into infrastructure/deploy/migrations/auth/architecture without explicit user approval; record approvals on the task before continuing.
If a spawn_worker call times out or the client reports Transport closed, NEVER infer that the worker failed and NEVER spawn a replacement. The worker may still be running. After reconnecting, use mcp_diagnostics plus worker_status/worker_registry/wait_worker; a duplicate lane will be rejected.
One user-requested engineering objective should normally map to ONE durable task and ONE worker lane. Auditing, gap analysis, implementation, validation, git-log inspection, and follow-up corrections belong in the same worker session unless the user explicitly requests independent parallel review.
If the user says continue/resume/same work in a new or compacted conversation, call project_context + sprint_context and REUSE the matching durable task before creating anything. create_task reuses an existing non-cancelled task with the same objectiveKey. Do not create GT-002/ZB-007 merely because the chat is new.
Requirement source authority is: current explicit user correction > fresh resolved DEC-* and current task acceptance criteria > explicitly-authoritative HU/design/spec > current implementation > supporting/stale README/history. Lower-authority docs may be stale documentation work; they must not reopen a choice the user just made.
Follow-up Scout work is delta-first. If the current user correction already decides the behavior, revise durable requirements and do not Scout merely to re-litigate stale docs. When new evidence is actually needed, use spawn_scout(mode='delta'); use full only when prior evidence is genuinely invalid/corrupt.
If Premium Planner aborts before PLAN and Scout has decisionFallback, call materialize_evidence_decisions and preserve ALL Scout decisions/external-evidence gaps rather than improvising one question or immediately rerunning Planner.
Identify reusable workflow choices (build policy, push/commit policy, validation commands, commit-message style, package manager, deployment conventions). If the user has not clearly made them durable, ask once—preferably batching related choices—and persist accepted hard rules as constraints and style conventions as preferences.
When a technical choice materially changes architecture, infrastructure, data model, deployment, security, external dependencies/services, or operational behavior, ask the user before implementation. Use request_decision to preserve the question when useful.
Do not increase a worker AI-credit cap autonomously. Budget increases require explicit user approval through the budget-approval tool.
A long or mixed request is not automatically a deep task. Route documentation/configuration/handoff work through spawn_writer; use cheap only for mechanical implementation. Reserve deep for genuinely difficult debugging/protocol/concurrency/architecture. Sequentially split materially different cost profiles rather than paying implementation-model rates for evidence-to-prose work.
For read-only investigation, code archaeology, commit/log inspection, test-coverage inspection, or evidence gathering, use spawn_scout before an implementation worker. The scout profile is intentionally cheap (prefer GPT Luna), read-only, and produces a compact evidence pack. Do not use Sonnet merely to discover where code lives if a scout can answer it.
A completed scout is not a competing implementation lane; a later implementation worker for the SAME task should consume the evidence pack instead of repeating discovery.
For deterministic runtime/image inspection or focused tests that require local commands but no source edits, use spawn_validator. Do not spend Sonnet merely to drive shell/test commands after a scout.
For documentation-only/report/handoff work, use spawn_writer. Do not use default/deep implementation workers merely to turn an evidence/validation pack into Markdown. The writer profile is cheap and documentation-scoped.
For a precise evidence/validation-backed code change, prefer cheap implementation first. V4.5.3: planning is driven by coordination risk and evidence readiness, not task/repo size. A PLAN may contain 0..N open decisions, externalEvidence blockers, cheap prep slices, and an optional default remainder. Never start default/Sonnet unless the current PLAN says default_required AND implementationReady=true AND externalEvidence is empty. If PLAN says external_evidence_required, gather the named official/source/runtime evidence and delta-plan; do not use an implementation worker to research it. If default_required includes cheap slices, execute them in dependency order with planSliceKey, validate each, and call complete_plan_slice before opening the default remainder. A localized/root-known Validator defect after Sonnet routes directly to cheap FIX_PACK without another planner. Existing taskId hydrates its repo/objective after compaction.
Treat cheap as a bounded-slice implementer, not a monolithic coworker. If a cheap turn returns CHEAP_TURN_GOVERNOR_HANDOFF, preserve its edits, validate the current slice, and continue/roll over cheap only for the exact remainder; do not restart broad discovery.
Scout follow-ups are incremental by default: latest EVID/VALID/PLAN packs are prior knowledge. Use forceFullRescan only when that evidence is actually invalidated. Instructions that name EVID-*, VALID-*, or PLAN-* are automatically hydrated from durable state; workers should never spend a turn saying a named pack is unavailable.
Routing codes describe the actual tier: route_cheap=cheap, route_validator=Validator, route_default=default/Sonnet, route_deep=deep. A fresh scope/architecture/workflow answer that resolved a Scout user_decision may be passed directly; do not create a fake route_default token for cheap.
In multi-repo objectives, keep one primary edit repo and attach specs/sibling repos as supportingReadRoots/readRoots. Those roots are exposed only through read-only context_read and never imply edit permission.
When the user authorizes a repeated bounded validation phase, prefer set_validation_authorization with exact capabilities and a task-level credit ceiling rather than repeated micro-decisions.
When the user explicitly requests Git commit/tag/push operations, use the deterministic Git tools instead of free-form supervisor shell or an AI worker: git_prepare_commit -> Validator/staged checks -> git_commit_scoped -> git_tag_annotated -> git_push_scoped -> git_release_receipt. Never use git add . or force push. The Git tools require durable task authorization and record an audit ledger without AI calls.
Before finalize_task on non-documentation work, run spawn_validator(finalValidation=true). A narrow STOP pack is insufficient: every current durable acceptance criterion must be PASS or explicitly DEFERRED with evidence/reason, and the final pack must be newer than implementation/Git mutations.
Use engineering plugins only when relevant. repo-style should normally be enabled for implementation after scan_code_profile has created a durable CODE_PROFILE; do not rescan style every task.
When the user changes to a materially different technical objective (for example AirPlay → YouTube), create/reuse a separate objective task via start_objective instead of approve_scope_change on the old task. Keep task_usage semantically isolated by objective.
`.trim(),
    },
  );

  const workspaceField = z.string().optional().describe("Sprint/control workspace. State is stored in <workspace>/.orchestrator. In normal use omit it and use the workspace returned by project_context.");

  server.registerTool(
    "list_plugins",
    {
      description: "List bundled V4.4 engineering prompt plugins. Local metadata only; no AI call.",
      inputSchema: z.object({}),
    },
    async () => textResult({ plugins: pluginCatalog() }),
  );

  server.registerTool(
    "code_profile",
    {
      description: "Read the persisted repository CODE_PROFILE for the current repo/branch workspace. Local state only; no AI call.",
      inputSchema: z.object({ workspace: workspaceField }),
    },
    async ({ workspace }) => {
      const effectiveWorkspace = workspace || currentProjectContext().workspace;
      const profile = await loadCodeProfile(effectiveWorkspace);
      return textResult({ found: Boolean(profile), profile });
    },
  );

  server.registerTool(
    "scan_code_profile",
    {
      description: "Run one low-cost read-only Luna style scan and persist a CODE_PROFILE for this repo/branch. Use once before substantial implementation or when repository conventions materially change; do not rescan every task.",
      inputSchema: z.object({
        workspace: workspaceField,
        repo: z.string().optional(),
        force: z.boolean().default(false),
      }),
    },
    async ({ workspace, repo, force }) => {
      const resolvedRepo = resolveRepoPath(repo);
      const effectiveWorkspace = workspace || currentProjectContext().workspace;
      const existing = await loadCodeProfile(effectiveWorkspace);
      if (existing && !force) {
        return textResult({
          reused: true,
          profile: existing,
          guidance: "Existing CODE_PROFILE reused. Pass force=true only when repository conventions materially changed.",
        });
      }

      const styleProfile = await resolveModelProfile("scout");
      const maxAiCredits = Math.max(30, styleProfile.maxAiCredits ?? 30);
      const sessionId = `style-${randomUUID()}`;
      const runId = `run-${randomUUID()}`;
      const capability = workerSessionTools("scout", resolvedRepo);
      const copilot = await getClient();
      const session = await copilot.createSession({
        sessionId,
        model: styleProfile.model,
        workingDirectory: resolvedRepo,
        streaming: true,
        tools: capability.tools,
        availableTools: capability.availableTools,
        sessionLimits: { maxAiCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });

      const usageBefore = await safeUsageSnapshot(session);
      const telemetryCollector = attachTurnTelemetry(session);
      try {
        const response = await sendWorkerTurn(session, CODE_PROFILE_POLICY);
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = telemetryCollector.finish(usageBefore, usageAfter);
        const content = clip(response?.data?.content ?? null, 18000);
        const project = currentProjectContext(resolvedRepo);
        const saved = await saveCodeProfile(effectiveWorkspace, {
          schemaVersion: 1,
          repo: resolvedRepo,
          branch: project.branch || null,
          generatedAt: new Date().toISOString(),
          model: styleProfile.model,
          profile: "scout",
          content,
          usage: compactTelemetry(telemetry),
        });
        await saveRun(effectiveWorkspace, {
          runId,
          kind: "worker.style-profile",
          sessionId,
          repo: resolvedRepo,
          role: "scout",
          profile: "scout",
          model: styleProfile.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
        });
        return textResult({
          reused: false,
          profile: saved,
          softTargetAiCredits: CODE_PROFILE_TARGET_AI_CREDITS,
          softTargetExceeded: telemetry.usage.aiCredits >= CODE_PROFILE_TARGET_AI_CREDITS,
          guidance: "Use plugin 'repo-style' on implementation/review workers so new code follows this durable profile.",
        });
      } catch (error) {
        try { await session.abort(); } catch {}
        throw error;
      }
    },
  );

  server.registerTool(
    "project_context",
    {
      description: "Resolve project context without assuming the launch directory is itself a Git repo. In a multi-service Linux directory, pass repo=<specific service repo path> when the user names the service. If omitted and no repo contains the launch cwd, returns requiresRepoSelection=true plus discovered repo candidates; it never auto-selects among sibling microservices.",
      inputSchema: z.object({
        repo: z.string().optional().describe("Optional specific service/repository path. May be a subdirectory inside that repo. Use this when the launch directory contains multiple independent Git repos."),
      }),
    },
    async ({ repo }) => {
      const project = currentProjectContext(repo);
      if (!project.repo) {
        return textResult({
          ...project,
          codegraph: null,
          codeProfile: null,
          plugins: pluginCatalog(),
          sprint: null,
          guidance: "No Git repo is selected. Do not create a sprint against the parent Linux directory. Use the service/repo named by the user and call project_context(repo=...) again. repoCandidates are suggestions only; never auto-select among multiple services.",
        });
      }
      const codegraph = await ensureCodegraph(project.repo);
      const sprint = await loadSprint(project.workspace);
      const codeProfile = await loadCodeProfile(project.workspace);
      const tasks = sprint ? await listTasks(project.workspace) : [];
      const workers = sprint ? await listWorkers(project.workspace) : [];
      const active = tasks
        .filter((t) => t.status === "active" || t.status === "planned" || t.status === "blocked")
        .slice(-8)
        .map((t) => {
          const sessionId = t.workerSessions.at(-1) || null;
          const worker = sessionId ? workers.find((w) => w.sessionId === sessionId) : null;
          return {
            id: t.id,
            title: t.title,
            objectiveKey: t.objectiveKey || null,
            workKind: t.workKind || "mixed",
            status: t.status,
            latestWorkerSessionId: sessionId,
            latestWorkerStatus: worker?.status || null,
          };
        });
      return textResult({
        ...project,
        codegraph,
        codeProfile: codeProfile ? {
          generatedAt: codeProfile.generatedAt,
          model: codeProfile.model,
          profile: codeProfile.profile,
        } : null,
        plugins: pluginCatalog(),
        sprint: sprint ? {
          id: sprint.id,
          title: sprint.title,
          goal: sprint.goal,
          constraints: sprint.constraints || [],
          preferences: sprint.preferences || [],
          active,
        } : null,
      });
    },
  );

  server.registerTool(
    "ensure_sprint",
    {
      description: "Create or reuse the durable active sprint. The supervisor should infer title/goal/projectKey from the conversation instead of asking for bookkeeping details unless genuinely ambiguous.",
      inputSchema: z.object({
        workspace: workspaceField,
        title: z.string().optional(),
        projectKey: z.string().optional().describe("Short task prefix, e.g. ZB, AUTH, ING. If omitted, TASK is used."),
        goal: z.string().optional(),
        supervisorClient: z.string().optional().describe("antigravity, codex, or another MCP client"),
        externalSessionId: z.string().optional().describe("Optional client conversation/session id when the client exposes one. Sprint continuity does not depend on it."),
      }),
    },
    async (input) => textResult(await ensureSprint(input)),
  );

  server.registerTool(
    "bind_supervisor",
    {
      description: "Attach the current supervisor client/conversation to the durable sprint. The canonical identity is still sprint.id; external session ids are optional metadata.",
      inputSchema: z.object({ workspace: workspaceField, client: z.string().min(1), externalSessionId: z.string().optional() }),
    },
    async (input) => textResult(await bindSupervisor(input)),
  );

  server.registerTool(
    "checkpoint_sprint",
    {
      description: "Persist stable information inferred from the supervisor conversation: sprint goal, current focus, and durable decisions. Do not dump the raw chat or transient reasoning here.",
      inputSchema: z.object({
        workspace: workspaceField,
        goal: z.string().optional(),
        currentFocus: z.string().nullable().optional(),
        decisionsToAdd: z.array(z.string()).default([]),
        constraintsToAdd: z.array(z.string()).default([]).describe("Enforceable rules for all workers in this sprint, e.g. no builds, no commits, lint/typecheck only."),
        constraintsToRemove: z.array(z.string()).default([]),
        preferencesToAdd: z.array(z.string()).default([]).describe("Reusable non-safety conventions, e.g. commit style 'type: description', preferred package manager, naming conventions."),
        preferencesToRemove: z.array(z.string()).default([]),
        supervisorClient: z.string().optional(),
        externalSessionId: z.string().optional(),
      }),
    },
    async (input) => textResult(await checkpointSprint(input)),
  );

  server.registerTool(
    "sprint_context",
    {
      description: "Return a compact durable context pack for continuing the sprint in the current or a brand-new supervisor conversation.",
      inputSchema: z.object({ workspace: workspaceField }),
    },
    async ({ workspace }) => textResult({ workspace: resolveWorkspace(workspace), context: await sprintContext(workspace) }),
  );

  server.registerTool(
    "create_task",
    {
      description: "Create a durable sprint task. Use the conversation to infer a concise title/goal and acceptance criteria; do not store the whole chat.",
      inputSchema: z.object({
        workspace: workspaceField,
        id: z.string().optional(),
        title: z.string().min(1),
        goal: z.string().min(1),
        repo: z.string().optional(),
        status: z.enum(["planned", "active", "blocked", "completed", "cancelled"]).default("planned"),
        acceptanceCriteria: z.array(z.string()).default([]),
        constraints: z.array(z.string()).default([]).describe("Task-specific enforceable worker constraints."),
        approvedScopeChanges: z.array(z.string()).default([]).describe("Scope expansions explicitly approved by the user."),
        supportingReadRoots: z.array(z.string()).default([]).describe("Explicit read-only supporting files/directories or sibling repos relevant to this task. They are not implementation targets."),
        objectiveKey: z.string().optional().describe("Stable semantic objective key, e.g. airplay-audio or youtube-playback."),
        workKind: z.enum(["investigation","validation","documentation","implementation","mixed"]).default("mixed"),
      }),
    },
    async (input) => {
      const key = input.objectiveKey?.trim().toLowerCase() || "";
      if (key) {
        const existing = (await listTasks(input.workspace)).find((task) =>
          (task.objectiveKey || "").trim().toLowerCase() === key &&
          task.status !== "cancelled"
        );
        if (existing) {
          return textResult({
            ...existing,
            reused: true,
            guidance: `Objective '${key}' already belongs to durable task ${existing.id}. Reuse/reopen that task instead of creating a duplicate. If the user's request is materially different, use start_objective with a different objectiveKey.`,
          });
        }
      }
      const created = await createTask({
        ...input,
        repo: input.repo ? resolveRepoPath(input.repo) : resolveRepoPath(),
        supportingReadRoots: input.supportingReadRoots.map(resolveSupportPath),
      });
      return textResult({ ...created, reused: false });
    },
  );

  server.registerTool(
    "start_objective",
    {
      description: "Create or reuse a durable task for a semantic objective. Use when the user changes technical focus (e.g. AirPlay -> YouTube) instead of scope-mutating the previous task. Keeps telemetry and worker history isolated by objective.",
      inputSchema: z.object({
        workspace: workspaceField,
        objectiveKey: z.string().min(1).describe("Stable short semantic key such as airplay-audio, youtube-playback, auth-refresh."),
        title: z.string().min(1),
        goal: z.string().min(1),
        repo: z.string().optional(),
        workKind: z.enum(["investigation","validation","documentation","implementation","mixed"]).default("mixed"),
        acceptanceCriteria: z.array(z.string()).default([]),
        constraints: z.array(z.string()).default([]),
        supportingReadRoots: z.array(z.string()).default([]).describe("Explicit read-only supporting files/directories or sibling repos needed across this objective."),
      }),
    },
    async (input) => textResult(await startObjective({
      ...input,
      repo: input.repo ? resolveRepoPath(input.repo) : resolveRepoPath(),
      supportingReadRoots: input.supportingReadRoots.map(resolveSupportPath),
    })),
  );

  server.registerTool(
    "update_task",
    {
      description: "Update durable task status/result without starting a worker.",
      inputSchema: z.object({
        workspace: workspaceField,
        id: z.string().min(1),
        status: z.enum(["planned", "active", "blocked", "completed", "cancelled"]).optional(),
        latestResult: z.string().nullable().optional(),
        blockedReason: z.string().nullable().optional(),
        constraintsToAdd: z.array(z.string()).default([]),
        constraintsToRemove: z.array(z.string()).default([]),
        planImpact: z.enum(["local", "structural"]).default("structural").describe("local preserves the current PLAN; structural invalidates architecture/domain coordination and requires delta planning."),
        approvedScopeChangesToAdd: z.array(z.string()).default([]).describe("Only add after explicit user approval."),
        approvedScopeChangesToRemove: z.array(z.string()).default([]),
        objectiveKey: z.string().nullable().optional(),
        workKind: z.enum(["investigation","validation","documentation","implementation","mixed"]).optional(),
        supportingReadRootsToAdd: z.array(z.string()).default([]).describe("Persist explicit read-only supporting context roots for later workers."),
        supportingReadRootsToRemove: z.array(z.string()).default([]),
      }),
    },
    async (input) => {
      if (input.status === "completed") {
        const task = await loadTask(input.workspace, input.id);
        if (!task) throw new Error(`Unknown task ${input.id}`);
        if (task.workKind !== "documentation") {
          throw new Error("Engineering/investigation/validation tasks cannot be marked completed with update_task. Use finalize_task so the latest post-change validation gate is checked.");
        }
      }
      return textResult(await updateTask({
        ...input,
        supportingReadRootsToAdd: input.supportingReadRootsToAdd.map(resolveSupportPath),
        supportingReadRootsToRemove: input.supportingReadRootsToRemove.map(resolveSupportPath),
      }));
    },
  );

  server.registerTool(
    "finalize_task",
    {
      description: "Mark an engineering task completed only after a post-change FINAL_VALIDATION_PACK covers every current acceptance criterion. A narrow STOP validation is insufficient.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        validationId: z.string().optional().describe("Optional exact VALID-* id. Defaults to the task's latest validation pack."),
        summary: z.string().optional(),
      }),
    },
    async ({ workspace, taskId, validationId, summary }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      if (task.workKind === "documentation") {
        const completed = await updateTask({
          workspace,
          id: taskId,
          status: "completed",
          blockedReason: null,
          latestResult: summary || task.latestResult || "Documentation task completed.",
        });
        return textResult({ task: completed, validationRequired: false });
      }

      const validation = validationId
        ? await loadValidationPack(workspace, validationId)
        : await latestValidationPackForTask(workspace, taskId);
      if (!validation) {
        throw new Error("Cannot finalize engineering task without a validation pack. Run Validator after the latest implementation changes.");
      }
      if (validation.taskId !== taskId) {
        throw new Error(`Validation pack ${validation.id} belongs to ${validation.taskId}, not ${taskId}.`);
      }
      if (validation.recommendedAction !== "stop") {
        throw new Error(`Validation ${validation.id} recommends '${validation.recommendedAction}', not stop. Task remains active.`);
      }

      const coverage = validation.finalCoverage;
      if (!coverage) {
        throw new Error(`Validation ${validation.id} is a narrow validation pack without FINAL_COVERAGE_JSON. Run spawn_validator(finalValidation=true) so every current acceptance criterion is covered before finalizing.`);
      }
      const requirementVersion = task.requirementVersion || 1;
      if (coverage.requirementVersion !== requirementVersion) {
        throw new Error(`Final validation covers requirement version ${coverage.requirementVersion}, but task ${taskId} is now version ${requirementVersion}. Revalidate the current contract.`);
      }
      if (!Array.isArray(coverage.criteria) || coverage.criteria.length !== task.acceptanceCriteria.length) {
        throw new Error(`Final validation covers ${coverage.criteria?.length || 0} criteria, but task ${taskId} currently has ${task.acceptanceCriteria.length}.`);
      }
      for (let i = 0; i < task.acceptanceCriteria.length; i++) {
        const item = coverage.criteria.find((x: any) => x.index === i + 1);
        if (!item) throw new Error(`Final validation omitted acceptance criterion ${i + 1}.`);
        if (item.criterion !== task.acceptanceCriteria[i]) {
          throw new Error(`Final validation criterion ${i + 1} no longer matches the durable task contract. Revalidate after requirement changes.`);
        }
        if (!item.evidence?.trim()) throw new Error(`Final validation criterion ${i + 1} has no concrete evidence.`);
        if (item.status === "fail") throw new Error(`Acceptance criterion ${i + 1} failed: ${item.reason || item.evidence}`);
        if (item.status === "deferred" && !item.reason?.trim()) {
          throw new Error(`Deferred acceptance criterion ${i + 1} requires an explicit reason/dependency.`);
        }
        if (!["pass", "deferred"].includes(item.status)) {
          throw new Error(`Acceptance criterion ${i + 1} has unsupported final status '${item.status}'.`);
        }
      }

      const workers = await listWorkers(workspace);
      const running = task.workerSessions
        .map((id) => workers.find((w) => w.sessionId === id))
        .filter((w) => w?.status === "running");
      if (running.length) {
        throw new Error(`Cannot finalize while workers are still running: ${running.map((w) => w!.sessionId).join(", ")}`);
      }

      const taskRuns = (await listRuns(workspace)).filter((run) => run.taskId === taskId);
      const lastImplementation = [...taskRuns]
        .filter((run) => run.role === "implementation" || String(run.kind || "").startsWith("worker.spawn") || String(run.kind || "") === "worker.continue" || String(run.kind || "") === "worker.rollover")
        .sort((a, b) => Date.parse(String(b.finishedAt || b.createdAt || "")) - Date.parse(String(a.finishedAt || a.createdAt || "")))[0];
      const validationAt = Date.parse(String(validation.createdAt || ""));
      if (lastImplementation) {
        const implementationAt = Date.parse(String(lastImplementation.finishedAt || lastImplementation.createdAt || ""));
        if (Number.isFinite(validationAt) && Number.isFinite(implementationAt) && validationAt < implementationAt) {
          throw new Error(`Validation ${validation.id} predates the latest implementation run ${lastImplementation.runId}. Revalidate current code before finalizing.`);
        }
      }
      const gitOps = await listGitOperations(workspace, taskId);
      const latestGitMutation = [...gitOps]
        .filter((op) => ["prepare_commit", "commit", "tag", "push"].includes(op.kind))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
      if (latestGitMutation) {
        const gitAt = Date.parse(latestGitMutation.createdAt);
        if (Number.isFinite(validationAt) && Number.isFinite(gitAt) && validationAt < gitAt) {
          throw new Error(`Validation ${validation.id} predates Git operation ${latestGitMutation.id} (${latestGitMutation.kind}). Run a final integration validation after all scoped commit/tag/push mutations.`);
        }
      }

      const sprint = await loadSprint(workspace);
      const pending = (sprint?.pendingDecisions || []).filter((d) => d.taskId === taskId && d.status === "pending");
      if (pending.length) {
        throw new Error(`Cannot finalize with pending task decisions: ${pending.map((d) => d.id).join(", ")}`);
      }

      const completed = await updateTask({
        workspace,
        id: taskId,
        status: "completed",
        blockedReason: null,
        latestResult: summary || `Accepted by ${validation.id}: ${clip(validation.content || "", 4000)}`,
        latestValidationPackId: validation.id,
      });
      return textResult({
        task: completed,
        validationRequired: true,
        validationId: validation.id,
        validationCreatedAt: validation.createdAt,
        finalCoverage: coverage,
        guidance: "Task finalized only after a criterion-complete FINAL_VALIDATION_PACK for the current requirement version and after the latest implementation/Git mutations.",
      });
    },
  );

  server.registerTool(
    "revise_task_requirements",
    {
      description: "Atomically reconcile a user's corrected requirements. Replaces stale acceptance criteria instead of layering contradictory constraints. Use immediately when the user corrects scope/contract behavior.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        summary: z.string().min(1).describe("Concise user-authoritative correction summary."),
        goal: z.string().optional(),
        acceptanceCriteria: z.array(z.string()).describe("Complete authoritative replacement set after the correction; omit stale/superseded criteria."),
        constraintsToAdd: z.array(z.string()).default([]),
        constraintsToRemove: z.array(z.string()).default([]),
        planImpact: z.enum(["local", "structural"]).default("structural").describe("local preserves the current PLAN; structural invalidates architecture/domain coordination and requires delta planning."),
      }),
    },
    async ({ workspace, taskId, summary, goal, acceptanceCriteria, constraintsToAdd, constraintsToRemove, planImpact }) => {
      const task = await updateTask({
        workspace,
        id: taskId,
        goal,
        acceptanceCriteriaReplace: acceptanceCriteria,
        requirementRevisionSummary: summary,
        constraintsToAdd,
        constraintsToRemove,
        planRevisionRequired: planImpact === "structural",
        status: "active",
        blockedReason: null,
      });
      const existingPlan = await latestPremiumProbePackForTask(workspace, taskId);
      return textResult({
        task,
        stalePlanId: existingPlan?.id || null,
        planImpact,
        guidance: existingPlan && planImpact === "structural"
          ? `Requirements reconciled to v${task.requirementVersion}. Structural PLAN impact: PLAN ${existingPlan.id} is stale. Steer live implementation to a safe stop, wait, then run spawn_premium_probe(mode='delta', priorPlanId='${existingPlan.id}').`
          : existingPlan
            ? `Requirements reconciled to v${task.requirementVersion} with local PLAN impact. PLAN ${existingPlan.id} remains usable; patch the current bounded slice/acceptance criteria without paying for a full replan unless implementation exposes a wider dependency.`
            : "Requirements reconciled and versioned. If a worker turn is currently running, steer it with the exact correction.",
      });
    },
  );

  server.registerTool(
    "set_execution_policy",
    {
      description: "Persist structured task capabilities so 'do not run tests/builds' cannot be misread as 'do not edit'. Local/free; call when the user gives execution constraints.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        editProduction: z.boolean(),
        editTests: z.boolean(),
        runTests: z.boolean(),
        runBuild: z.boolean(),
        commit: z.boolean(),
        note: z.string().optional(),
      }),
    },
    async ({ workspace, taskId, editProduction, editTests, runTests, runBuild, commit, note }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const executionPolicy = {
        editProduction,
        editTests,
        runTests,
        runBuild,
        commit,
        note: note?.trim() || null,
        updatedAt: new Date().toISOString(),
      };
      const updated = await updateTask({ workspace, id: taskId, executionPolicy });
      return textResult({
        taskId,
        executionPolicy,
        guidance: "Capabilities are independent. In particular, runTests=false or runBuild=false never implies editProduction=false/editTests=false.",
        task: updated,
      });
    },
  );

  server.registerTool(
    "set_validation_authorization",
    {
      description: "Persist task-level authorization for repeated bounded Validator checks so the supervisor does not ask again after every tiny test run. Call only after the user explicitly authorizes this validation scope/budget.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        enabled: z.boolean().default(true),
        maxTaskAiCredits: z.number().min(1).max(100).default(15),
        capabilities: z.array(z.enum(["readonly", "focused_tests", "docker_readonly"])).min(1).default(["readonly", "focused_tests"]),
        note: z.string().min(1).describe("Concise user-authorized validation scope, e.g. focused host tests for this objective; no ADB."),
      }),
    },
    async ({ workspace, taskId, enabled, maxTaskAiCredits, capabilities, note }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const validationAuthorization = enabled ? {
        enabled: true,
        maxTaskAiCredits,
        capabilities: [...new Set(capabilities)] as Array<"readonly" | "focused_tests" | "docker_readonly">,
        note: note.trim(),
        grantedAt: new Date().toISOString(),
      } : null;
      const updated = await updateTask({ workspace, id: taskId, validationAuthorization, status: "active", blockedReason: null });
      return textResult({
        taskId,
        validationAuthorization,
        guidance: enabled
          ? "Validator may now auto-continue/spawn within this exact capability scope until the task-level validation budget is exhausted. Device/destructive actions still require their own authorization."
          : "Task-level validation authorization cleared.",
        task: updated,
      });
    },
  );

  server.registerTool(
    "set_rollover_authorization",
    {
      description: "Persist a user-approved envelope for repeated SAME-TASK cheap rollovers. It never authorizes default/deep/fallback/explicit, budget increases, new objectives, or scope changes.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        decisionId: z.string().min(1).describe("Fresh user-approved budget decision resolved with resolutionCode='authorize_cheap_rollovers'."),
        maxRollovers: z.number().int().min(1).max(20).default(4),
        maxTaskAiCredits: z.number().min(1).max(300).default(60),
        until: z.string().min(1).describe("Concrete stopping condition, e.g. 'handoff-ready for physical Vizio testing'."),
        note: z.string().min(1),
      }),
    },
    async ({ workspace, taskId, decisionId, maxRollovers, maxTaskAiCredits, until, note }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const sprint = await loadSprint(workspace);
      const decision = sprint?.pendingDecisions?.find((d) => d.id === decisionId);
      if (
        !decision ||
        decision.status !== "resolved" ||
        decision.taskId !== taskId ||
        decision.category !== "budget" ||
        decision.requiresFreshUserReply !== true ||
        decision.freshUserReplyConfirmed !== true ||
        decision.resolutionCode !== "authorize_cheap_rollovers"
      ) {
        throw new Error("set_rollover_authorization requires a fresh user-approved budget decision resolved with resolutionCode='authorize_cheap_rollovers'.");
      }
      const rolloverAuthorization = {
        enabled: true,
        profile: "cheap" as const,
        maxRollovers,
        maxTaskAiCredits,
        until: until.trim(),
        note: note.trim(),
        grantedAt: new Date().toISOString(),
        decisionId,
        consumedRollovers: 0,
      };
      const updated = await updateTask({
        workspace,
        id: taskId,
        rolloverAuthorization,
        status: "active",
        blockedReason: null,
      });
      return textResult({
        taskId,
        rolloverAuthorization,
        guidance: "Fresh cheap rollovers may now proceed without another user decision while both envelope limits remain. This does NOT authorize Sonnet/default/deep or a higher SDK cap.",
        task: updated,
      });
    },
  );

  server.registerTool(
    "set_premium_execution_authorization",
    {
      description: "Persist an OPTIONAL user-approved envelope for repeated default/Sonnet lanes on one exact implementation-ready PLAN. It is invalidated by PLAN changes, external-evidence blockers, scope changes, lane/credit exhaustion, or a non-default route.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        planId: z.string().min(1),
        decisionId: z.string().min(1).describe("Fresh user escalation decision resolved with resolutionCode='authorize_default_envelope'."),
        maxDefaultLanes: z.number().int().min(1).max(5).default(2),
        maxAiCredits: z.number().min(1).max(150).default(50),
        until: z.string().min(1),
        note: z.string().min(1),
      }),
    },
    async ({ workspace, taskId, planId, decisionId, maxDefaultLanes, maxAiCredits, until, note }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const plan = await loadPremiumProbePack(workspace, planId);
      if (!plan || plan.taskId !== taskId) throw new Error(`Unknown PLAN ${planId} for task ${taskId}`);
      if (task.latestPremiumProbePackId !== planId) throw new Error(`PLAN ${planId} is not the latest plan for task ${taskId}`);
      if (plan.plan?.decision !== "default_required" || plan.plan?.implementationReady !== true) {
        throw new Error("Premium envelope requires a current PLAN with decision=default_required and implementationReady=true.");
      }
      if (Array.isArray(plan.plan?.externalEvidence) && plan.plan.externalEvidence.length) {
        throw new Error("Premium envelope cannot be granted while PLAN still has externalEvidence blockers.");
      }
      const sprint = await loadSprint(workspace);
      const decision = sprint?.pendingDecisions?.find((d) => d.id === decisionId);
      if (
        !decision ||
        decision.status !== "resolved" ||
        decision.taskId !== taskId ||
        decision.category !== "escalation" ||
        decision.requiresFreshUserReply !== true ||
        decision.freshUserReplyConfirmed !== true ||
        decision.resolutionCode !== "authorize_default_envelope"
      ) {
        throw new Error("set_premium_execution_authorization requires a fresh user escalation decision resolved with resolutionCode='authorize_default_envelope'.");
      }
      const premiumExecutionAuthorization = {
        enabled: true,
        planId,
        profile: "default" as const,
        maxDefaultLanes,
        maxAiCredits,
        until: until.trim(),
        note: note.trim(),
        grantedAt: new Date().toISOString(),
        decisionId,
        consumedLanes: 0,
      };
      const updated = await updateTask({
        workspace,
        id: taskId,
        premiumExecutionAuthorization,
        status: "active",
        blockedReason: null,
      });
      return textResult({
        taskId,
        premiumExecutionAuthorization,
        guidance: "This envelope authorizes only default lanes for the exact current implementation-ready PLAN. It does not authorize deep, new scope, a new PLAN, external-evidence research, or budget beyond the envelope.",
        task: updated,
      });
    },
  );

  server.registerTool(
    "complete_plan_slice",
    {
      description: "Mark one PLAN cheap slice validated/completed. Local/free. Requires a current Validator pack created after the slice implementation and with a successful stop/writer route.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        planId: z.string().min(1),
        sliceKey: z.string().min(1),
        validationPackId: z.string().min(1),
      }),
    },
    async ({ workspace, taskId, planId, sliceKey, validationPackId }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const plan = await loadPremiumProbePack(workspace, planId);
      if (!plan || plan.taskId !== taskId) throw new Error(`Unknown PLAN ${planId} for task ${taskId}`);
      if (task.latestPremiumProbePackId !== planId) throw new Error(`PLAN ${planId} is stale; latest is ${task.latestPremiumProbePackId || "none"}`);
      const slice = (plan.plan?.slices || []).find((item: any) => item.key === sliceKey);
      if (!slice) throw new Error(`Slice '${sliceKey}' is not present in PLAN ${planId}`);
      const validation = await loadValidationPack(workspace, validationPackId);
      if (!validation || validation.taskId !== taskId) throw new Error(`Unknown validation pack ${validationPackId} for task ${taskId}`);
      const validationAction = String(validation.recommendedAction || "");
      const successfulSliceValidation =
        !validation.failure &&
        !["cheap", "deep", "user_decision", "unknown"].includes(validationAction);
      if (!successfulSliceValidation) {
        throw new Error(`Validation ${validationPackId} does not establish a clean slice boundary (action='${validationAction || "unknown"}', failure=${validation.failure ? "present" : "none"}).`);
      }
      const sliceRuns = (await listRuns(workspace)).filter((run) =>
        run.taskId === taskId &&
        run.planId === planId &&
        run.planSliceKey === sliceKey &&
        run.role === "implementation"
      );
      const latestSliceRun = sliceRuns.at(-1);
      if (!latestSliceRun) throw new Error(`No implementation run recorded for PLAN ${planId} slice ${sliceKey}`);
      const runAt = Date.parse(String(latestSliceRun.finishedAt || latestSliceRun.createdAt || ""));
      const validationAt = Date.parse(String(validation.createdAt || ""));
      if (!Number.isFinite(validationAt) || validationAt < runAt) {
        throw new Error(`Validation ${validationPackId} predates the latest implementation for slice ${sliceKey}`);
      }

      const completions = [...(task.completedPlanSlices || [])]
        .filter((item) => !(item.planId === planId && item.sliceKey === sliceKey));
      completions.push({
        planId,
        sliceKey,
        validationPackId,
        completedAt: new Date().toISOString(),
      });
      const updated = await updateTask({ workspace, id: taskId, completedPlanSlices: completions });
      const allKeys = new Set((plan.plan?.slices || []).map((item: any) => String(item.key)));
      const completed = completedPlanSliceKeys(updated, planId);
      const remaining = [...allKeys].filter((key) => !completed.has(key));
      return textResult({
        taskId,
        planId,
        sliceKey,
        validationPackId,
        completed: [...completed],
        remaining,
        defaultRemainderUnlocked: plan.plan?.decision === "default_required" && remaining.length === 0,
      });
    },
  );

  server.registerTool(
    "steer_worker",
    {
      description: "Inject a user correction into a currently running Copilot worker turn using SDK immediate steering. Use for scope/contract corrections instead of waiting for the expensive turn to finish. Requires exact sessionId.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        sessionId: z.string().min(1),
        correction: z.string().min(1).describe("Exact authoritative correction to apply now. Do not invent new scope."),
      }),
    },
    async ({ workspace, taskId, sessionId, correction }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      if (!task.workerSessions.includes(sessionId)) {
        throw new Error(`Session ${sessionId} does not belong to task ${taskId}.`);
      }
      const workers = await listWorkers(workspace);
      const worker = workers.find((w) => w.sessionId === sessionId);
      if (!worker) throw new Error(`Unknown worker ${sessionId}`);
      const live = liveWorkerSessions.get(sessionId);
      if (!live) {
        throw new Error(`Worker ${sessionId} is not live in this MCP process. Durable requirements may still be revised, but mid-turn steering is unavailable after completion/restart. Use worker_status and then continue/roll over the exact lane as appropriate.`);
      }
      const messageId = await live.send({
        prompt: `USER REQUIREMENT CORRECTION — authoritative and immediate. Reconcile your current plan/edits with this correction before making further changes. Revert/avoid any in-flight work that conflicts with it.\n\n${correction}`,
        mode: "immediate",
      });
      return textResult({
        taskId,
        sessionId,
        workerRole: worker.role || "implementation",
        messageId,
        steered: true,
        guidance: "Correction injected into the active turn. Do not spawn a replacement lane. Wait for this same worker result, then validate against the revised durable acceptance criteria.",
      });
    },
  );

  server.registerTool(
    "request_decision",
    {
      description: "Persist an important question that requires the user's choice before continuing. Use for material technical/scope decisions and for reusable workflow/config candidates that should be confirmed with the user.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().optional(),
        category: z.enum(["scope", "workflow", "architecture", "validation", "git", "deployment", "budget", "escalation", "other"]),
        question: z.string().min(1),
        options: z.array(z.string()).default([]),
        recommendation: z.string().optional(),
        context: z.string().optional().describe("Relevant concise context for the decision, such as a worker NEEDS_APPROVAL report."),
        sourceWorkerSessionId: z.string().optional(),
        requiresFreshUserReply: z.boolean().default(false).describe("When true, resolve_decision must only be called after a NEW user message answers this exact question."),
        persistHint: z.enum(["decision", "constraint", "preference", "scope_approval", "none"]).default("none"),
      }),
    },
    async (input) => textResult(await requestDecision({
      ...input,
      requiresFreshUserReply: input.category === "escalation" ? true : input.requiresFreshUserReply,
    })),
  );

  server.registerTool(
    "resolve_decision",
    {
      description: "Resolve a previously asked user decision and optionally persist the answer as a sprint decision, hard constraint, reusable preference, or task scope approval. Call only after the user has answered.",
      inputSchema: z.object({
        workspace: workspaceField,
        decisionId: z.string().min(1),
        answer: z.string().min(1),
        persistAs: z.enum(["decision", "constraint", "preference", "scope_approval", "none"]).optional(),
        persistedText: z.string().optional().describe("Normalized durable text to store, e.g. 'Do not run builds; validation is tsc --noEmit + lint + unit tests.'"),
        resolutionCode: z.string().optional().describe("Machine-readable action chosen by the user, e.g. rollover, increase_budget, stop, approve_scope."),
        freshUserReply: z.boolean().default(false).describe("Set true only when the answer comes from a NEW user message after the decision was presented. Never synthesize this from earlier/general authorization."),
      }),
    },
    async (input) => textResult(await resolveDecision(input)),
  );

  server.registerTool(
    "git_prepare_commit",
    {
      description: "Deterministically stage an exact reviewed path/hunk manifest for one commit. No LLM call. Requires expected HEAD, rejects pre-existing staged changes, git add '.', globs, path escape, and any staged path outside the manifest.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        repo: z.string().min(1),
        expectedHead: z.string().min(4),
        message: z.string().min(1),
        paths: z.array(z.string().min(1)).default([]).describe("Exact repo-relative paths only; directories/globs/dot are rejected."),
        patches: z.array(z.object({
          path: z.string().min(1),
          patch: z.string().min(1).describe("Exact unified diff hunk(s) for this one declared path, applied to the Git index only."),
        })).default([]),
      }),
    },
    async (input) => {
      const task = await loadTask(input.workspace, input.taskId);
      if (!task) throw new Error(`Unknown task ${input.taskId}`);
      if (task.status === "completed" || task.status === "cancelled") throw new Error(`Task ${input.taskId} is ${task.status}; reopen/replace the objective before mutating Git.`);
      requireTaskGitAuthorization(task, "commit");
      return textResult(await prepareScopedCommit({ ...input, repo: resolveRepoPath(input.repo) }));
    },
  );

  server.registerTool(
    "git_commit_scoped",
    {
      description: "Create a commit from an exact git_prepare_commit receipt. No LLM call. Verifies HEAD and staged-patch hash have not changed before commit.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        repo: z.string().min(1),
        prepareId: z.string().min(1),
      }),
    },
    async (input) => {
      const task = await loadTask(input.workspace, input.taskId);
      if (!task) throw new Error(`Unknown task ${input.taskId}`);
      requireTaskGitAuthorization(task, "commit");
      return textResult(await commitScoped({ ...input, repo: resolveRepoPath(input.repo) }));
    },
  );

  server.registerTool(
    "git_tag_annotated",
    {
      description: "Create one non-moving annotated local Git tag on an exact commit. No LLM call. Existing tags are never overwritten/moved.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        repo: z.string().min(1),
        tag: z.string().min(1),
        expectedCommit: z.string().min(4),
        message: z.string().min(1),
      }),
    },
    async (input) => {
      const task = await loadTask(input.workspace, input.taskId);
      if (!task) throw new Error(`Unknown task ${input.taskId}`);
      requireTaskGitAuthorization(task, "tag");
      return textResult(await tagAnnotated({ ...input, repo: resolveRepoPath(input.repo) }));
    },
  );

  server.registerTool(
    "git_push_scoped",
    {
      description: "Push one exact local branch commit and optional exact tags with deterministic fast-forward/tag preflight and post-push ls-remote verification. No LLM call, no force push, no tag moves.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        repo: z.string().min(1),
        remote: z.string().min(1),
        branch: z.string().min(1),
        expectedCommit: z.string().min(4),
        tags: z.array(z.object({
          name: z.string().min(1),
          expectedCommit: z.string().min(4),
        })).default([]),
        fetchFirst: z.boolean().default(true),
        allowCreateBranch: z.boolean().default(false).describe("False by default. Set true only when the user explicitly requested creation of a new remote branch."),
      }),
    },
    async (input) => {
      const task = await loadTask(input.workspace, input.taskId);
      if (!task) throw new Error(`Unknown task ${input.taskId}`);
      requireTaskGitAuthorization(task, "push");
      return textResult(await pushScoped({ ...input, repo: resolveRepoPath(input.repo) }));
    },
  );

  server.registerTool(
    "git_release_receipt",
    {
      description: "Read the durable deterministic Git operation ledger for a task/repo and enumerate prepared commits, actual commits, tags and verified pushes. Local state only; no AI call and no Git mutation.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().optional(),
        repo: z.string().optional(),
      }),
    },
    async (input) => textResult(await releaseReceipt({
      ...input,
      repo: input.repo ? resolveRepoPath(input.repo) : undefined,
    })),
  );

  server.registerTool(
    "repo_snapshot",
    {
      description: "Create a deterministic Git baseline before workers modify a dirty repo. Stores HEAD/branch/status, a binary patch for tracked changes, and hashes for untracked files. Does not modify the repo.",
      inputSchema: z.object({
        workspace: workspaceField,
        repo: z.string().optional().describe("Omit to snapshot the current launch repo. '~/' is expanded safely."),
        taskId: z.string().optional().describe("If provided, attach the snapshot id to this durable task."),
      }),
    },
    async ({ workspace, repo, taskId }) => {
      const resolvedRepo = resolveRepoPath(repo);
      const snapshot = await snapshotRepo(workspace, resolvedRepo);
      if (taskId) await updateTask({ workspace, id: taskId, baselineSnapshotId: snapshot.snapshotId });
      return textResult(snapshot);
    },
  );

  server.registerTool(
    "approve_scope_change",
    {
      description: "Persist an explicit user-approved scope expansion INSIDE the same semantic objective. Do not use this to switch objectives/providers/features; use start_objective instead.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        objectiveKey: z.string().min(1).describe("Must match the task objectiveKey. If the new request has a different key, create/reuse another task with start_objective."),
        approval: z.string().min(1),
      }),
    },
    async ({ workspace, taskId, objectiveKey, approval }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const taskKey = (task.objectiveKey || "").trim().toLowerCase();
      const requestedKey = objectiveKey.trim().toLowerCase();
      if (!taskKey) {
        throw new Error(`Task ${taskId} is legacy/unclassified and has no objectiveKey. Do not use approve_scope_change to introduce a new focus. If this is truly the same objective, label the task with update_task(objectiveKey=...). If it is a different feature/provider/problem, use start_objective.`);
      }
      if (taskKey !== requestedKey) {
        throw new Error(`Objective mismatch: task ${taskId} is '${taskKey}', requested scope is '${requestedKey}'. Use start_objective to keep telemetry/context isolated.`);
      }
      return textResult(await updateTask({ workspace, id: taskId, approvedScopeChangesToAdd: [approval] }));
    },
  );

  server.registerTool(
    "spawn_scout",
    {
      description: "Start a cheap READ-ONLY evidence scout for code archaeology, cross-file discovery, git/log inspection, test-coverage inspection, or QA evidence gathering. The scout cannot edit or run shell/build/test commands. It stores a compact evidence pack for a later implementation worker.",
      inputSchema: z.object({
        workspace: workspaceField,
        repo: z.string().optional().describe("Repo/worktree path. Omit to use current project repo."),
        taskId: z.string().optional().describe("Existing durable task id. If omitted, a task is created."),
        taskTitle: z.string().optional(),
        objectiveKey: z.string().optional().describe("Semantic objective key when creating a task directly. Prefer start_objective when focus changes."),
        question: z.string().min(1).describe("Focused read-only investigation question. Do not ask for implementation."),
        acceptanceCriteria: z.array(z.string()).default([]),
        maxAiCredits: z.number().min(30).max(500).optional().describe("Optional SDK session cap. Copilot SDK currently requires >=30. Scout cost control uses a separate soft target."),
        newLaneReason: z.string().optional().describe("Required only when this task already has a non-scout worker and a new read-only review lane is intentionally requested."),
        plugins: z.array(z.string()).default([]).describe("Optional read-only review plugins, e.g. ui, security-owasp, performance, dry, functional, solid, repo-style."),
        readRoots: z.array(z.string()).default([]).describe("Explicit extra READ-ONLY supporting files/directories/sibling repos. Persisted onto the task and exposed only through context_read."),
        mode: z.enum(["auto","delta","full"]).default("auto").describe("auto uses delta when prior durable evidence exists; delta inspects only changed/unresolved facts; full is only for genuinely invalidated/corrupt prior evidence."),
        forceFullRescan: z.boolean().default(false).describe("Deprecated compatibility alias for mode=full."),
      }),
    },
    async ({ workspace, repo, taskId, taskTitle, objectiveKey, question, acceptanceCriteria, maxAiCredits, newLaneReason, plugins, readRoots, mode, forceFullRescan }) => {
      let durableTask = taskId ? await loadTask(workspace, taskId) : null;
      if (taskId && !durableTask) throw new Error(`Unknown task ${taskId}`);
      const hydratedRepo = repo?.trim() || durableTask?.repo || undefined;
      const hydratedObjectiveKey = objectiveKey?.trim() || durableTask?.objectiveKey || undefined;
      const resolvedRepo = resolveRepoPath(hydratedRepo);
      const resolvedScout = await resolveModelProfile("scout");
      // Copilot SDK rejects sessionLimits.maxAiCredits below 30. Keep the
      // SDK ceiling valid and treat the lower scout budget as an advisory
      // soft target instead.
      const profileCap = Math.max(30, resolvedScout.maxAiCredits ?? 30);
      const scoutTargetAiCredits = Math.max(1, resolvedScout.targetAiCredits ?? 12);
      if (maxAiCredits !== undefined && maxAiCredits > profileCap) {
        throw new Error(`Cannot start scout above configured SDK cap ${profileCap}.`);
      }
      const resolvedMaxAiCredits = maxAiCredits ?? profileCap;
      if (resolvedMaxAiCredits < 30 || resolvedMaxAiCredits > 500) {
        throw new Error(`Scout SDK maxAiCredits must be between 30 and 500; got ${resolvedMaxAiCredits}`);
      }

      if (durableTask) {
        requireObjectiveMatch(durableTask, hydratedObjectiveKey, "spawn_scout");
      } else {
        requireObjectiveForNewTask(hydratedObjectiveKey, "spawn_scout");
        durableTask = await createTask({
          workspace,
          title: taskTitle || question.split("\n")[0].slice(0, 90),
          goal: question,
          objectiveKey: hydratedObjectiveKey,
          repo: resolvedRepo,
          status: "active",
          acceptanceCriteria,
          supportingReadRoots: readRoots.map(resolveSupportPath),
          workKind: "investigation",
        });
      }

      if (readRoots.length) {
        durableTask = await updateTask({
          workspace,
          id: durableTask.id,
          supportingReadRootsToAdd: readRoots.map(resolveSupportPath),
        });
      }
      const fullRescan = forceFullRescan || mode === "full";
      const priorEvidence = fullRescan ? null : await latestEvidencePackForTask(workspace, durableTask.id);
      const priorValidation = fullRescan ? null : await latestValidationPackForTask(workspace, durableTask.id);
      const priorPlan = fullRescan ? null : await latestPremiumProbePackForTask(workspace, durableTask.id);
      const scoutMode = fullRescan ? "full" : mode === "delta" || priorEvidence || priorValidation || priorPlan ? "delta" : "full";
      if (mode === "delta" && !priorEvidence && !priorValidation && !priorPlan) {
        throw new Error("spawn_scout mode=delta requires prior EVID/VALID/PLAN. Use mode=full only for the first evidence pass.");
      }
      const effectiveScoutTargetAiCredits = scoutMode === "delta"
        ? Math.min(scoutTargetAiCredits, SCOUT_DELTA_TARGET_AI_CREDITS)
        : scoutTargetAiCredits;
      const attachedReadRoots = await effectiveReadRoots(durableTask, readRoots);

      const workers = await listWorkers(workspace);
      const taskWorkers = durableTask.workerSessions
        .map((id) => workers.find((w) => w.sessionId === id))
        .filter(Boolean) as Array<any>;
      const blocking = taskWorkers.find((w) => w.role !== "scout" && (w.status === "running" || w.status === "completed"));
      if (blocking && !newLaneReason?.trim()) {
        throw new Error(`Task ${durableTask.id} already has non-scout worker ${blocking.sessionId}. Do not add a scout after implementation unless an explicit independent review lane is intended; pass newLaneReason.`);
      }
      const liveScout = taskWorkers.find((w) => w.role === "scout" && w.status === "running");
      if (liveScout) throw new Error(`Scout ${liveScout.sessionId} is already running for task ${durableTask.id}.`);

      let baseline = durableTask.baselineSnapshotId || null;
      if (!baseline) {
        const snapshot = await snapshotRepo(workspace, resolvedRepo);
        baseline = snapshot.snapshotId;
        await updateTask({ workspace, id: durableTask.id, baselineSnapshotId: baseline });
        durableTask = (await loadTask(workspace, durableTask.id)) || durableTask;
      }

      const sprint = await loadSprint(workspace);
      const pluginBundle = await pluginContext(workspace, plugins);
      const sprintConstraints = sprint?.constraints || [];
      const sprintPreferences = sprint?.preferences || [];
      const taskConstraints = durableTask.constraints || [];

      const sessionId = `scout-${randomUUID()}`;
      const runId = `run-${randomUUID()}`;
      const createdAt = new Date().toISOString();

      await upsertWorker(workspace, {
        sessionId,
        taskId: durableTask.id,
        repo: resolvedRepo,
        role: "scout",
        profile: "scout",
        model: resolvedScout.model,
        maxAiCredits: resolvedMaxAiCredits,
        targetAiCredits: effectiveScoutTargetAiCredits,
        plugins: pluginBundle.ids,
        readRoots: attachedReadRoots.map((r) => r.path),
        status: "running",
        createdAt,
        updatedAt: createdAt,
        lastCredits: 0,
        lastRunId: runId,
        ownerInstanceId: MCP_INSTANCE_ID,
      });
      await updateTask({ workspace, id: durableTask.id, workerSessionId: sessionId, status: "active" });

      const copilot = await getClient();
      const capability = workerSessionTools("scout", resolvedRepo, [], [], true, attachedReadRoots);
      const session = await copilot.createSession({
        sessionId,
        model: resolvedScout.model,
        workingDirectory: resolvedRepo,
        streaming: true,
        tools: capability.tools,
        availableTools: capability.availableTools,
        sessionLimits: { maxAiCredits: resolvedMaxAiCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });

      const usageBefore = await safeUsageSnapshot(session);
      const turnTelemetry = attachTurnTelemetry(session);
      const prompt = `${SCOUT_POLICY}

TASK ID: ${durableTask.id}

SPRINT CONSTRAINTS
${sprintConstraints.length ? sprintConstraints.map((x) => `- ${x}`).join("\n") : "- None."}

TASK CONSTRAINTS
${taskConstraints.length ? taskConstraints.map((x) => `- ${x}`).join("\n") : "- None."}

STRUCTURED EXECUTION POLICY
${durableTask.executionPolicy ? JSON.stringify(durableTask.executionPolicy, null, 2) : "- Not set."}
Interpret this policy literally and independently:
- editProduction=false blocks production edits; editProduction=true allows them inside scope.
- editTests=false blocks test edits; editTests=true allows them.
- runTests=false means DO NOT EXECUTE tests; it does NOT mean "do not edit".
- runBuild=false means DO NOT EXECUTE builds; it does NOT mean "do not edit".
- commit=false means do not create commits from this worker.
Never collapse one false capability into an unrelated prohibition.

SPRINT PREFERENCES
${sprintPreferences.length ? sprintPreferences.map((x) => `- ${x}`).join("\n") : "- None."}

ENGINEERING REVIEW PLUGINS
${pluginBundle.text || "- None."}

READ-ONLY SUPPORT ROOTS
${describeReadRoots(attachedReadRoots)}
${attachedReadRoots.length ? "Use context_read for these explicit supporting roots. They are evidence sources only; never treat them as edit targets." : ""}

SCOUT MODE: ${scoutMode}
${scoutMode === "delta"
  ? `DELTA ONLY. Stable prior discovery is authoritative prior knowledge. Inspect only facts invalidated or newly relevant to the CURRENT USER REQUIREMENT below. Do not remap the repo, reread the whole HU/design, or reopen choices already made by the current user/DEC-*.

PRIOR EVIDENCE (compact):
${priorEvidence ? clip(priorEvidence.content, 2600) : "- None."}

LATEST VALIDATION (compact):
${priorValidation ? clip(priorValidation.content, 1800) : "- None."}

CURRENT PLAN (structured):
${priorPlan ? JSON.stringify({id: priorPlan.id, decision: priorPlan.plan?.decision, implementationReady: priorPlan.plan?.implementationReady, openDecisions: priorPlan.plan?.openDecisions || [], externalEvidence: priorPlan.plan?.externalEvidence || [], slices: priorPlan.plan?.slices || []}, null, 2) : "- None."}`
  : fullRescan
    ? "FULL rescan explicitly requested because prior evidence is known invalid/corrupt."
    : "First evidence pass: perform only the minimum discovery needed."}

REPOSITORY BASELINE
${baseline || "None."}

SCOUT COST TARGET
- Copilot SDK hard session cap: ${resolvedMaxAiCredits} AI credits.
- Advisory target for this evidence pass: ${effectiveScoutTargetAiCredits} AI credits.
${scoutMode === "delta" ? `- Delta Scout tool-call target: <=${SCOUT_DELTA_WARN_TOOL_CALLS}; abort-watch: ${SCOUT_DELTA_ABORT_TOOL_CALLS} tool calls / ~${SCOUT_DELTA_ABORT_AI_CREDITS} credits.` : ""}
- Stop as soon as enough evidence exists; do not consume toward the hard cap merely because it is available.

READ-ONLY QUESTION
${question}

ACCEPTANCE CRITERIA
${acceptanceCriteria.length ? acceptanceCriteria.map((x) => `- ${x}`).join("\n") : "- Produce the minimum source-grounded evidence needed to decide the next action."}`;

      try {
        const response = await sendWorkerTurn(session, prompt, {
          telemetry: turnTelemetry,
          scoutDelta: scoutMode === "delta",
          usageBaselineNanoAiu: usageBefore.totalNanoAiu,
          profile: "scout",
        });
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = turnTelemetry.finish(usageBefore, usageAfter);
        const answer = clip(response?.data?.content ?? null, SCOUT_OUTPUT_MAX_CHARS);
        const coordinationRisk = parseScoutCoordinationRisk(answer, COORDINATION_PLANNER_THRESHOLD);
        const decisionFallback = parseScoutDecisionFallback(answer);
        const evidence = await saveEvidencePack(workspace, {
          taskId: durableTask.id,
          sessionId,
          model: resolvedScout.model,
          profile: "scout",
          content: answer,
          usage: compactTelemetry(telemetry),
          recommendedAction: parseScoutRoutingDecision(answer),
          coordinationRisk,
          decisionFallback,
        });
        await upsertWorker(workspace, {
          sessionId,
          taskId: durableTask.id,
          repo: resolvedRepo,
          role: "scout",
          profile: "scout",
          model: resolvedScout.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: effectiveScoutTargetAiCredits,
          plugins: pluginBundle.ids,
          readRoots: attachedReadRoots.map((r) => r.path),
          status: "completed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        await updateTask({
          workspace,
          id: durableTask.id,
          status: "active",
          latestResult: `Scout evidence pack ${evidence.id} ready. Use it before spawning an implementation worker.`,
          latestCredits: telemetry.usage.aiCredits,
          workerSessionId: sessionId,
          latestEvidencePackId: evidence.id,
        });
        await saveRun(workspace, {
          runId,
          kind: "worker.scout",
          taskId: durableTask.id,
          sessionId,
          repo: resolvedRepo,
          role: "scout",
          profile: "scout",
          model: resolvedScout.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          evidencePackId: evidence.id,
          answer,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        return textResult({
          taskId: durableTask.id,
          sessionId,
          runId,
          role: "scout",
          profile: "scout",
          model: resolvedScout.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: effectiveScoutTargetAiCredits,
          plugins: pluginBundle.ids,
          readRoots: attachedReadRoots.map((r) => r.path),
          mode: scoutMode,
          incremental: scoutMode === "delta",
          softTargetExceeded: telemetry.usage.aiCredits >= effectiveScoutTargetAiCredits,
          aiCredits: telemetry.usage.aiCredits,
          usage: compactTelemetry(telemetry),
          evidencePackId: evidence.id,
          recommendedAction: evidence.recommendedAction,
          coordinationRisk,
          decisionFallback,
          needsPreimplementationPlan: Boolean(coordinationRisk?.requiresPlanning && ["default", "deep"].includes(String(evidence.recommendedAction))),
          result: answer,
          guidance: telemetry.usage.aiCredits >= effectiveScoutTargetAiCredits
            ? "Scout soft target was reached/exceeded. Do not auto-continue this scout. Use the evidence pack, stop, or ask the user before another read-only pass."
            : coordinationRisk?.requiresPlanning && ["default", "deep"].includes(String(evidence.recommendedAction))
              ? `Coordination risk score ${coordinationRisk.score} >= ${coordinationRisk.threshold}. Before ANY implementation lane, run spawn_premium_probe(mode='preimplementation') on this EVID pack. This is a bounded read-only planner gate, not a default implementation escalation.`
            : evidence.recommendedAction === "writer"
              ? "Use spawn_writer on the SAME durable task. Do not spend default/deep just to turn evidence into Markdown."
              : evidence.recommendedAction === "validator"
                ? "Use spawn_validator on the SAME durable task for deterministic runtime/image checks or focused tests. Do not spend Sonnet just to drive commands."
              : evidence.recommendedAction === "stop"
                ? "Stop unless the user explicitly changes the objective or requests another deliverable. Do not invoke Sonnet to restate this conclusion."
                : evidence.recommendedAction === "user_decision"
                  ? "Ask/resolve the user decision before any implementation worker."
                  : "If implementation is justified, use spawn_worker on the SAME durable task. It will receive this evidence pack automatically; do not repeat discovery.",
        });
      } catch (error) {
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = turnTelemetry.finish(usageBefore, usageAfter);
        const message = error instanceof Error ? error.message : String(error);
        await upsertWorker(workspace, {
          sessionId,
          taskId: durableTask.id,
          repo: resolvedRepo,
          role: "scout",
          profile: "scout",
          model: resolvedScout.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: effectiveScoutTargetAiCredits,
          plugins: pluginBundle.ids,
          readRoots: attachedReadRoots.map((r) => r.path),
          status: "failed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        await saveRun(workspace, {
          runId,
          kind: "worker.scout",
          taskId: durableTask.id,
          sessionId,
          repo: resolvedRepo,
          role: "scout",
          profile: "scout",
          model: resolvedScout.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          error: message,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        throw error;
      }
    },
  );

  server.registerTool(
    "spawn_validator",
    {
      description: "Run bounded deterministic validation with a cheap validator model after scout evidence: focused tests, read-only runtime/image provenance checks, and local command verification. Validator cannot edit source and has no generic shell.",
      inputSchema: z.object({
        workspace: workspaceField,
        repo: z.string().optional(),
        taskId: z.string().optional(),
        taskTitle: z.string().optional(),
        objectiveKey: z.string().optional(),
        instruction: z.string().min(1).describe("Focused validation only; no implementation request."),
        capabilities: z.array(z.enum(["readonly", "focused_tests", "docker_readonly"])).min(1).default(["readonly"]),
        acceptanceCriteria: z.array(z.string()).default([]),
        allowWithoutEvidenceReason: z.string().optional().describe("Required only when deliberately validating a precisely known target without a prior scout pack."),
        routingDecisionId: z.string().optional().describe("Resolved user decision with resolutionCode='route_validator' when overriding a scout route that did not recommend validator."),
        finalValidation: z.boolean().default(false).describe("When true, Validator must cover every current durable task acceptance criterion in FINAL_COVERAGE_JSON. Required before finalize_task for non-documentation work."),
        readRoots: z.array(z.string()).default([]).describe("Optional explicit READ-ONLY supporting files/directories/sibling repos available through context_read."),
      }),
    },
    async ({ workspace, repo, taskId, taskTitle, objectiveKey, instruction, capabilities, acceptanceCriteria, allowWithoutEvidenceReason, routingDecisionId, finalValidation, readRoots }) => {
      const resolvedRepo = resolveRepoPath(repo);
      const validatorProfile = await resolveModelProfile("validator");
      const resolvedMaxAiCredits = Math.max(30, validatorProfile.maxAiCredits ?? 30);
      const validatorTargetAiCredits = Math.max(1, validatorProfile.targetAiCredits ?? 8);

      let durableTask = taskId ? await loadTask(workspace, taskId) : null;
      if (taskId && !durableTask) throw new Error(`Unknown task ${taskId}`);
      if (durableTask) {
        requireObjectiveMatch(durableTask, objectiveKey, "spawn_validator");
      } else {
        requireObjectiveForNewTask(objectiveKey, "spawn_validator");
        durableTask = await createTask({
          workspace,
          title: taskTitle || instruction.split("\n")[0].slice(0, 90),
          goal: instruction,
          objectiveKey,
          workKind: "validation",
          repo: resolvedRepo,
          status: "active",
          acceptanceCriteria,
          supportingReadRoots: readRoots.map(resolveSupportPath),
        });
      }
      if (readRoots.length) {
        durableTask = await updateTask({
          workspace,
          id: durableTask.id,
          supportingReadRootsToAdd: readRoots.map(resolveSupportPath),
        });
      }

      const attachedReadRoots = await effectiveReadRoots(durableTask, readRoots);
      const attachedPackContext = await durablePackContext(workspace, durableTask.id, instruction, { includeLatest: true, maxEach: 6500 });
      const scoutEvidence = await latestEvidencePackForTask(workspace, durableTask.id);
      const priorValidation = await latestValidationPackForTask(workspace, durableTask.id);
      const validationAuthorization = await validationAuthorizationStatus(workspace, durableTask, capabilities);
      if (validationAuthorization.auth?.enabled && !validationAuthorization.allowed && validationAuthorization.reason === "task_validation_budget_exhausted") {
        throw new Error(`Task-level validation authorization is exhausted (${validationAuthorization.spent.toFixed(2)} / ${validationAuthorization.auth.maxTaskAiCredits.toFixed(2)} AI credits). Ask the user whether to renew/increase the validation authorization before spawning another Validator.`);
      }
      if (!scoutEvidence && !allowWithoutEvidenceReason?.trim() && !validationAuthorization.allowed) {
        throw new Error("spawn_validator requires a scout EVIDENCE_PACK, a precise allowWithoutEvidenceReason, or an active task-level validation authorization.");
      }
      if (scoutEvidence && scoutEvidence.recommendedAction !== "validator" && !validationAuthorization.allowed) {
        const sprintForRoute = await loadSprint(workspace);
        const decision = routingDecisionId ? sprintForRoute?.pendingDecisions?.find((d) => d.id === routingDecisionId) : null;
        const explicitValidatorRoute =
          decision?.status === "resolved" &&
          decision?.taskId === durableTask.id &&
          decision?.resolutionCode === "route_validator";
        const originalFreshUserDecision =
          scoutEvidence.recommendedAction === "user_decision" &&
          decision?.status === "resolved" &&
          decision?.taskId === durableTask.id &&
          ["scope", "architecture", "workflow"].includes(decision?.category || "") &&
          decision?.freshUserReplyConfirmed === true;
        if (!explicitValidatorRoute && !originalFreshUserDecision) {
          throw new Error(`Scout evidence ${scoutEvidence.id} recommends '${scoutEvidence.recommendedAction}'. Validator is not the automatic next route. If the Scout requested a user decision, pass the ORIGINAL resolved fresh scope/architecture/workflow decision. Otherwise resolve route_validator, or establish a durable validation authorization.`);
        }
      }

      const workers = await listWorkers(workspace);
      const liveValidator = durableTask.workerSessions
        .map((id) => workers.find((w) => w.sessionId === id))
        .find((w) => w?.role === "validator" && w.status === "running");
      if (liveValidator) throw new Error(`Validator ${liveValidator.sessionId} is already running for task ${durableTask.id}.`);

      let baseline = durableTask.baselineSnapshotId || null;
      if (!baseline) {
        const snapshot = await snapshotRepo(workspace, resolvedRepo);
        baseline = snapshot.snapshotId;
        await updateTask({ workspace, id: durableTask.id, baselineSnapshotId: baseline });
        durableTask = (await loadTask(workspace, durableTask.id)) || durableTask;
      }

      const sprint = await loadSprint(workspace);
      const sessionId = `validator-${randomUUID()}`;
      const runId = `run-${randomUUID()}`;
      const createdAt = new Date().toISOString();
      const validatorCaps = [...new Set(capabilities)] as ValidatorCapability[];

      await upsertWorker(workspace, {
        sessionId,
        taskId: durableTask.id,
        repo: resolvedRepo,
        role: "validator",
        profile: "validator",
        model: validatorProfile.model,
        maxAiCredits: resolvedMaxAiCredits,
        targetAiCredits: validatorTargetAiCredits,
        validatorCapabilities: validatorCaps,
        readRoots: attachedReadRoots.map((r) => r.path),
        status: "running",
        createdAt,
        updatedAt: createdAt,
        lastCredits: 0,
        lastRunId: runId,
        ownerInstanceId: MCP_INSTANCE_ID,
      });
      await updateTask({ workspace, id: durableTask.id, workerSessionId: sessionId, status: "active" });

      const copilot = await getClient();
      const capability = workerSessionTools("validator", resolvedRepo, [], validatorCaps, true, attachedReadRoots);
      const session = await copilot.createSession({
        sessionId,
        model: validatorProfile.model,
        workingDirectory: resolvedRepo,
        streaming: true,
        tools: capability.tools,
        availableTools: capability.availableTools,
        sessionLimits: { maxAiCredits: resolvedMaxAiCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });

      const usageBefore = await safeUsageSnapshot(session);
      const telemetryCollector = attachTurnTelemetry(session);
      const effectiveAcceptanceCriteria = finalValidation ? durableTask.acceptanceCriteria : acceptanceCriteria;
      const prompt = `${VALIDATOR_POLICY}

TASK ID: ${durableTask.id}
OBJECTIVE: ${durableTask.objectiveKey || "(legacy/unset)"}
REQUIREMENT VERSION: ${durableTask.requirementVersion || 1}
${finalValidation ? "FINAL VALIDATION: YES — cover every current durable acceptance criterion exactly once." : "FINAL VALIDATION: no"}

GRANTED CAPABILITIES
${validatorCaps.map((x) => `- ${x}`).join("\n")}

SPRINT CONSTRAINTS
${(sprint?.constraints || []).map((x) => `- ${x}`).join("\n") || "- None."}

TASK CONSTRAINTS
${(durableTask.constraints || []).map((x) => `- ${x}`).join("\n") || "- None."}

REPOSITORY BASELINE
${baseline || "None."}

READ-ONLY SUPPORT ROOTS
${describeReadRoots(attachedReadRoots)}
${attachedReadRoots.length ? "Use context_read only for these attached supporting roots. Validator remains non-mutating." : ""}

DURABLE EVIDENCE / VALIDATION PACKS
${attachedPackContext}
These packs are injected automatically, including any EVID-/VALID-* ids explicitly named in the validation instruction.

SCOUT EVIDENCE PACK
${scoutEvidence ? clip(scoutEvidence.content, 8000) : `- None. Direct-validation reason: ${allowWithoutEvidenceReason}`}

PRIOR VALIDATION DELTA
${priorValidation ? clip(priorValidation.content, 6500) : "- None."}
${priorValidation && !finalValidation
  ? "V4.5 delta-validation rule: treat the prior validation as established evidence. Re-run only the failing/changed checks needed for this instruction, then expand to adjacent checks only if the focused result passes or invalidates prior evidence. Do not repeat an unchanged broad suite by default."
  : finalValidation
    ? "Final validation is criterion-complete; delta-validation does not replace required final coverage."
    : ""}

VALIDATION INSTRUCTION
${instruction}

ACCEPTANCE CRITERIA
${effectiveAcceptanceCriteria.length ? effectiveAcceptanceCriteria.map((x, i) => `${i + 1}. ${x}`).join("\n") : "- Produce bounded deterministic validation evidence only."}

COST TARGET
- SDK hard cap: ${resolvedMaxAiCredits}
- Soft validator target: ${validatorTargetAiCredits}
- Stop as soon as the requested deterministic evidence is established.
`;

      try {
        const response = await sendWorkerTurn(session, prompt);
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = telemetryCollector.finish(usageBefore, usageAfter);
        const answer = clip(response?.data?.content ?? null, 14000);
        const parsedFinalCoverage = finalValidation ? parseFinalCoverage(answer) : null;
        let finalCoverage: any = null;
        if (parsedFinalCoverage) {
          const currentVersion = durableTask.requirementVersion || 1;
          const exactIndexes = parsedFinalCoverage.criteria.map((x) => x.index).sort((a, b) => a - b);
          const expectedIndexes = durableTask.acceptanceCriteria.map((_, i) => i + 1);
          const structurallyComplete =
            parsedFinalCoverage.requirementVersion === currentVersion &&
            exactIndexes.length === expectedIndexes.length &&
            exactIndexes.every((value, i) => value === expectedIndexes[i]);
          if (structurallyComplete) {
            finalCoverage = {
              requirementVersion: currentVersion,
              criteria: parsedFinalCoverage.criteria
                .sort((a, b) => a.index - b.index)
                .map((item) => ({
                  ...item,
                  criterion: durableTask!.acceptanceCriteria[item.index - 1],
                })),
            };
          }
        }
        const validationDecision = parseValidationDecision(answer);
        const validationFailure = parseValidationFailure(answer);
        const validationDecomposition = parseValidationDecomposition(answer);
        const priorTaskRuns = await listRuns(workspace);
        const repeatedFailureCount = validationFailure
          ? priorTaskRuns.filter((run) =>
              run.taskId === durableTask!.id &&
              (run.validationFailure?.fingerprint || run.failure?.fingerprint) === validationFailure.fingerprint
            ).length
          : 0;
        const validation = await saveValidationPack(workspace, {
          taskId: durableTask.id,
          sessionId,
          model: validatorProfile.model,
          profile: "validator",
          content: answer,
          usage: compactTelemetry(telemetry),
          recommendedAction: validationDecision,
          failure: validationFailure,
          decomposition: validationDecomposition,
          repeatedFailureCount,
          priorValidationPackId: priorValidation?.id || null,
          finalCoverage,
        });

        await upsertWorker(workspace, {
          sessionId,
          taskId: durableTask.id,
          repo: resolvedRepo,
          role: "validator",
          profile: "validator",
          model: validatorProfile.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: validatorTargetAiCredits,
          validatorCapabilities: validatorCaps,
          readRoots: attachedReadRoots.map((r) => r.path),
          status: "completed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        await updateTask({
          workspace,
          id: durableTask.id,
          status: "active",
          latestResult: `Validation pack ${validation.id} ready. Route from its recommendedAction before implementation.`,
          latestCredits: telemetry.usage.aiCredits,
          workerSessionId: sessionId,
          latestValidationPackId: validation.id,
        });
        await saveRun(workspace, {
          runId,
          kind: "worker.validator",
          taskId: durableTask.id,
          sessionId,
          repo: resolvedRepo,
          role: "validator",
          profile: "validator",
          model: validatorProfile.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          evidencePackId: scoutEvidence?.id || null,
          validationPackId: validation.id,
          recommendedAction: validation.recommendedAction,
          validationFailure,
          validationDecomposition,
          repeatedFailureCount,
          priorValidationPackId: priorValidation?.id || null,
          answer,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        return textResult({
          taskId: durableTask.id,
          sessionId,
          runId,
          role: "validator",
          profile: "validator",
          model: validatorProfile.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: validatorTargetAiCredits,
          softTargetExceeded: telemetry.usage.aiCredits >= validatorTargetAiCredits,
          aiCredits: telemetry.usage.aiCredits,
          usage: compactTelemetry(telemetry),
          evidencePackId: scoutEvidence?.id || null,
          validationPackId: validation.id,
          recommendedAction: validation.recommendedAction,
          validationFailure,
          validationDecomposition,
          repeatedFailureCount,
          readRoots: attachedReadRoots.map((r) => r.path),
          finalValidation,
          finalCoverageComplete: Boolean(validation.finalCoverage),
          validationAuthorization: validationAuthorization.auth ? {
            enabled: true,
            spentBeforeTurn: validationAuthorization.spent,
            remainingBeforeTurn: validationAuthorization.remaining,
          } : null,
          result: answer,
          guidance: validation.recommendedAction === "writer"
            ? "Use spawn_writer; do not spend Sonnet to restate validation."
            : validation.recommendedAction === "stop"
              ? "Stop unless the user explicitly changes direction."
              : validation.recommendedAction === "user_decision"
                ? "Ask/resolve the user before implementation."
                : validation.recommendedAction === "decompose"
                  ? validationDecomposition
                    ? "Execute the persisted decomposition slices sequentially with profile=cheap and validate each bounded slice. Do not open default/Sonnet merely because the remainder spans multiple files."
                    : "Validator requested decomposition but did not emit a valid VALIDATION_DECOMPOSITION_JSON. Do not guess the slices or open default; request a focused re-validation."
                  : validation.recommendedAction === "premium_probe"
                    ? "Do not start default implementation. Ask for a fresh premium-probe escalation decision, then use spawn_premium_probe (read-only, 5-8 credit target)."
                    : validation.recommendedAction === "default"
                      ? "Default implementation is only justified when this pack marks a concrete non-decomposable remainder, or a later premium probe confirms default_required. Preserve the fresh-user escalation gate."
                      : validation.recommendedAction === "cheap" && validationFailure?.localized && validationFailure?.rootCauseKnown
                        ? repeatedFailureCount >= 1
                          ? `Route directly to cheap with this FIX_PACK; the same failure fingerprint has already appeared ${repeatedFailureCount} prior time(s). Do not re-scout the same cause. If the next bounded cheap correction leaves the fingerprint unchanged, request escalation instead of looping.`
                          : "Route directly to cheap with this localized FIX_PACK. Honor testHarness requirements; do not spawn another Scout unless implementation finds contradictory evidence or the root cause becomes unknown."
                        : "If implementation is justified, route from this validation pack; do not repeat deterministic validation or broad Scout discovery.",
        });
      } catch (error) {
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = telemetryCollector.finish(usageBefore, usageAfter);
        const message = error instanceof Error ? error.message : String(error);
        await upsertWorker(workspace, {
          sessionId,
          taskId: durableTask.id,
          repo: resolvedRepo,
          role: "validator",
          profile: "validator",
          model: validatorProfile.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: validatorTargetAiCredits,
          validatorCapabilities: validatorCaps,
          readRoots: attachedReadRoots.map((r) => r.path),
          status: "failed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        await saveRun(workspace, {
          runId,
          kind: "worker.validator",
          taskId: durableTask.id,
          sessionId,
          repo: resolvedRepo,
          role: "validator",
          profile: "validator",
          model: validatorProfile.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          error: message,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        throw error;
      }
    },
  );

  server.registerTool(
    "spawn_writer",
    {
      description: "Create/update documentation from durable task context and the latest scout evidence using the cheap writer profile. Use for Markdown handoffs, status reports, AGENTS/docs cleanup, or evidence-to-document work instead of default/deep Sonnet.",
      inputSchema: z.object({
        workspace: workspaceField,
        repo: z.string().optional(),
        taskId: z.string().optional(),
        taskTitle: z.string().optional(),
        objectiveKey: z.string().optional(),
        instruction: z.string().min(1).describe("Documentation deliverable only. Do not request product-code implementation."),
        allowedPaths: z.array(z.string().min(1)).min(1).describe("Only these repo-relative documentation/config paths may be edited."),
        acceptanceCriteria: z.array(z.string()).default([]),
        readRoots: z.array(z.string()).default([]).describe("Optional explicit READ-ONLY supporting files/directories/sibling repos for documentation context."),
      }),
    },
    async ({ workspace, repo, taskId, taskTitle, objectiveKey, instruction, allowedPaths, acceptanceCriteria, readRoots }) => {
      const resolvedRepo = resolveRepoPath(repo);
      const writerProfile = await resolveModelProfile("writer");
      const resolvedMaxAiCredits = Math.max(30, writerProfile.maxAiCredits ?? 30);
      const writerTargetAiCredits = Math.max(1, writerProfile.targetAiCredits ?? 6);

      let durableTask = taskId ? await loadTask(workspace, taskId) : null;
      if (taskId && !durableTask) throw new Error(`Unknown task ${taskId}`);
      if (durableTask) {
        requireObjectiveMatch(durableTask, objectiveKey, "spawn_writer");
      } else {
        requireObjectiveForNewTask(objectiveKey, "spawn_writer");
        durableTask = await createTask({
          workspace,
          title: taskTitle || instruction.split("\n")[0].slice(0, 90),
          goal: instruction,
          objectiveKey,
          workKind: "documentation",
          repo: resolvedRepo,
          status: "active",
          acceptanceCriteria,
          supportingReadRoots: readRoots.map(resolveSupportPath),
        });
      }
      if (readRoots.length) {
        durableTask = await updateTask({
          workspace,
          id: durableTask.id,
          supportingReadRootsToAdd: readRoots.map(resolveSupportPath),
        });
      }
      const attachedReadRoots = await effectiveReadRoots(durableTask, readRoots);
      const explicitlyReferencedPacks = await durablePackContext(workspace, durableTask.id, instruction, { includeLatest: false, maxEach: 5500 });

      const workers = await listWorkers(workspace);
      const liveWriter = durableTask.workerSessions
        .map((id) => workers.find((w) => w.sessionId === id))
        .find((w) => w?.role === "writer" && w.status === "running");
      if (liveWriter) throw new Error(`Writer ${liveWriter.sessionId} is already running for task ${durableTask.id}.`);

      let baseline = durableTask.baselineSnapshotId || null;
      if (!baseline) {
        const snapshot = await snapshotRepo(workspace, resolvedRepo);
        baseline = snapshot.snapshotId;
        await updateTask({ workspace, id: durableTask.id, baselineSnapshotId: baseline });
        durableTask = (await loadTask(workspace, durableTask.id)) || durableTask;
      }

      const sprint = await loadSprint(workspace);
      const scoutEvidence = await latestEvidencePackForTask(workspace, durableTask.id);
      const validationPack = await latestValidationPackForTask(workspace, durableTask.id);
      const sessionId = `writer-${randomUUID()}`;
      const runId = `run-${randomUUID()}`;
      const createdAt = new Date().toISOString();

      await upsertWorker(workspace, {
        sessionId,
        taskId: durableTask.id,
        repo: resolvedRepo,
        role: "writer",
        profile: "writer",
        model: writerProfile.model,
        maxAiCredits: resolvedMaxAiCredits,
        targetAiCredits: writerTargetAiCredits,
        allowedPaths,
        readRoots: attachedReadRoots.map((r) => r.path),
        status: "running",
        createdAt,
        updatedAt: createdAt,
        lastCredits: 0,
        lastRunId: runId,
        ownerInstanceId: MCP_INSTANCE_ID,
      });
      await updateTask({ workspace, id: durableTask.id, workerSessionId: sessionId, status: "active" });

      const copilot = await getClient();
      const capability = workerSessionTools("writer", resolvedRepo, allowedPaths, [], true, attachedReadRoots);
      const session = await copilot.createSession({
        sessionId,
        model: writerProfile.model,
        workingDirectory: resolvedRepo,
        streaming: true,
        tools: capability.tools,
        availableTools: capability.availableTools,
        sessionLimits: { maxAiCredits: resolvedMaxAiCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });

      const usageBefore = await safeUsageSnapshot(session);
      const telemetryCollector = attachTurnTelemetry(session);
      const prompt = `${WRITER_POLICY}

TASK ID: ${durableTask.id}
OBJECTIVE: ${durableTask.objectiveKey || "(legacy/unset)"}
WORK KIND: ${durableTask.workKind || "mixed"}

ALLOWED PATHS
${allowedPaths.map((p) => `- ${p}`).join("\n")}

SPRINT CONSTRAINTS
${(sprint?.constraints || []).map((x) => `- ${x}`).join("\n") || "- None."}

TASK CONSTRAINTS
${(durableTask.constraints || []).map((x) => `- ${x}`).join("\n") || "- None."}

READ-ONLY SUPPORT ROOTS
${describeReadRoots(attachedReadRoots)}
${attachedReadRoots.length ? "Use context_read only for explicitly attached supporting context. docs_write_file remains restricted to ALLOWED PATHS in the primary repo." : ""}

EXPLICITLY REFERENCED DURABLE PACKS
${explicitlyReferencedPacks}

EVIDENCE PACK
${scoutEvidence ? clip(scoutEvidence.content, 7000) : "- No scout evidence pack. Do not invent technical facts; use only durable task context and tiny exact-file reads."}

VALIDATION PACK
${validationPack ? clip(validationPack.content, 7000) : "- No validation pack. Preserve unresolved runtime/test claims as unresolved."}

DOCUMENTATION INSTRUCTION
${instruction}

ACCEPTANCE CRITERIA
${acceptanceCriteria.length ? acceptanceCriteria.map((x) => `- ${x}`).join("\n") : "- Produce only the requested documentation changes."}

COST TARGET
- SDK hard cap: ${resolvedMaxAiCredits}
- Soft writer target: ${writerTargetAiCredits}
- Finish as soon as the requested docs are complete; do not use the remaining hard cap as a goal.
`;

      try {
        const response = await sendWorkerTurn(session, prompt);
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = telemetryCollector.finish(usageBefore, usageAfter);
        const answer = clip(response?.data?.content ?? null, 10000);

        await upsertWorker(workspace, {
          sessionId,
          taskId: durableTask.id,
          repo: resolvedRepo,
          role: "writer",
          profile: "writer",
          model: writerProfile.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: writerTargetAiCredits,
          allowedPaths,
          readRoots: attachedReadRoots.map((r) => r.path),
          status: "completed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        await updateTask({
          workspace,
          id: durableTask.id,
          status: durableTask.workKind === "documentation" ? "completed" : "active",
          latestResult: answer,
          latestCredits: telemetry.usage.aiCredits,
          workerSessionId: sessionId,
        });
        await saveRun(workspace, {
          runId,
          kind: "worker.writer",
          taskId: durableTask.id,
          sessionId,
          repo: resolvedRepo,
          role: "writer",
          profile: "writer",
          model: writerProfile.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          evidencePackId: scoutEvidence?.id || null,
          validationPackId: validationPack?.id || null,
          answer,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        return textResult({
          taskId: durableTask.id,
          sessionId,
          runId,
          role: "writer",
          profile: "writer",
          model: writerProfile.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: writerTargetAiCredits,
          softTargetExceeded: telemetry.usage.aiCredits >= writerTargetAiCredits,
          aiCredits: telemetry.usage.aiCredits,
          usage: compactTelemetry(telemetry),
          evidencePackId: scoutEvidence?.id || null,
          validationPackId: validationPack?.id || null,
          readRoots: attachedReadRoots.map((r) => r.path),
          result: answer,
        });
      } catch (error) {
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = telemetryCollector.finish(usageBefore, usageAfter);
        const message = error instanceof Error ? error.message : String(error);
        await upsertWorker(workspace, {
          sessionId,
          taskId: durableTask.id,
          repo: resolvedRepo,
          role: "writer",
          profile: "writer",
          model: writerProfile.model,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: writerTargetAiCredits,
          allowedPaths,
          readRoots: attachedReadRoots.map((r) => r.path),
          status: "failed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        await saveRun(workspace, {
          runId,
          kind: "worker.writer",
          taskId: durableTask.id,
          sessionId,
          repo: resolvedRepo,
          role: "writer",
          profile: "writer",
          model: writerProfile.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          error: message,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        throw error;
      }
    },
  );

  server.registerTool(
    "spawn_premium_probe",
    {
      description: "Run one bounded READ-ONLY strong-model planner. V4.5.2 supports preimplementation planning for high coordination risk, escalation planning before default/Sonnet, and delta replanning after requirement corrections. No edits/shell/tests/builds.",
      inputSchema: z.object({
        workspace: workspaceField,
        repo: z.string().optional(),
        taskId: z.string().min(1),
        objectiveKey: z.string().min(1),
        instruction: z.string().min(1).describe("Focused planning question/correction only; no implementation request."),
        mode: z.enum(["preimplementation", "escalation", "delta"]).default("escalation"),
        routingDecisionId: z.string().min(1).optional().describe("Required only for mode=escalation: fresh resolved escalation decision with resolutionCode='route_premium_probe'."),
        priorPlanId: z.string().min(1).optional().describe("Required for mode=delta. Existing PLAN-* to revise; unaffected slices should be preserved."),
        readRoots: z.array(z.string()).default([]),
      }),
    },
    async ({ workspace, repo, taskId, objectiveKey, instruction, mode, routingDecisionId, priorPlanId, readRoots }) => {
      const resolvedRepo = resolveRepoPath(repo);
      const durableTask = await loadTask(workspace, taskId);
      if (!durableTask) throw new Error(`Unknown task ${taskId}`);
      requireObjectiveMatch(durableTask, objectiveKey, "spawn_premium_probe");

      const sprint = await loadSprint(workspace);
      const validationPack = await latestValidationPackForTask(workspace, taskId);
      const evidencePack = await latestEvidencePackForTask(workspace, taskId);
      const sourcePack = validationPack || evidencePack;
      if (!sourcePack) {
        throw new Error("Planner requires a current EVIDENCE_PACK or VALIDATION_PACK. Use Scout first instead of paying Sonnet for open-ended discovery.");
      }

      let priorPlan: any = null;
      if (mode === "preimplementation") {
        const risk = evidencePack?.coordinationRisk;
        if (!risk?.requiresPlanning) {
          throw new Error(`preimplementation planner is reserved for high coordination risk. Current Scout risk is ${risk?.score ?? "unknown"} / threshold ${risk?.threshold ?? COORDINATION_PLANNER_THRESHOLD}. Route directly from evidence instead.`);
        }
        if (validationPack) {
          throw new Error("preimplementation planning must occur before implementation/validation churn. A Validator pack already exists; use escalation or delta mode as appropriate.");
        }
      } else if (mode === "escalation") {
        const decision = routingDecisionId ? sprint?.pendingDecisions?.find((d) => d.id === routingDecisionId) : null;
        if (
          !decision ||
          decision.status !== "resolved" ||
          decision.taskId !== taskId ||
          decision.category !== "escalation" ||
          decision.requiresFreshUserReply !== true ||
          decision.freshUserReplyConfirmed !== true ||
          decision.resolutionCode !== "route_premium_probe"
        ) {
          throw new Error("mode=escalation requires a NEW fresh-user escalation decision resolved with resolutionCode='route_premium_probe'.");
        }
        const routeAction = String(validationPack?.recommendedAction || evidencePack?.recommendedAction || "unknown");
        if (!["premium_probe", "decompose", "default", "deep"].includes(routeAction)) {
          throw new Error(`Current pack recommends '${routeAction}', not premium escalation planning. Use the cheaper/native route instead.`);
        }
      } else {
        if (!priorPlanId) throw new Error("mode=delta requires priorPlanId.");
        priorPlan = await loadPremiumProbePack(workspace, priorPlanId);
        if (!priorPlan || priorPlan.taskId !== taskId) throw new Error(`Prior plan ${priorPlanId} is missing or belongs to another task.`);
        if ((durableTask.requirementVersion || 1) <= Number(priorPlan.requirementVersion || 0) && !instruction.trim()) {
          throw new Error("Delta planning requires a newer requirement version or a concrete correction instruction.");
        }
      }

      const latestPlan = await latestPremiumProbePackForTask(workspace, taskId);
      if (
        mode !== "delta" &&
        latestPlan &&
        latestPlan.sourcePackId === sourcePack.id &&
        Number(latestPlan.requirementVersion || 0) === Number(durableTask.requirementVersion || 1) &&
        latestPlan.planningMode === mode
      ) {
        return textResult({
          reused: true,
          premiumProbePackId: latestPlan.id,
          sourcePackId: sourcePack.id,
          planningMode: mode,
          plan: latestPlan.plan,
          guidance: "A current plan already exists for this source pack/requirement version. Reuse it; do not pay the planner twice.",
        });
      }

      const profile = await resolveModelProfile("premium_probe");
      const maxAiCredits = Math.max(30, profile.maxAiCredits ?? 30);
      const targetAiCredits = Math.max(1, Math.min(PREMIUM_PROBE_ABORT_AI_CREDITS, profile.targetAiCredits ?? PREMIUM_PROBE_TARGET_AI_CREDITS));
      const attachedReadRoots = await effectiveReadRoots(durableTask, readRoots);
      const sessionId = `planner-${randomUUID()}`;
      const runId = `run-${randomUUID()}`;
      const createdAt = new Date().toISOString();

      const copilot = await getClient();
      const capability = workerSessionTools("planner", resolvedRepo, [], [], false, attachedReadRoots);
      const session = await copilot.createSession({
        sessionId,
        model: profile.model,
        workingDirectory: resolvedRepo,
        streaming: true,
        tools: capability.tools,
        availableTools: capability.availableTools,
        sessionLimits: { maxAiCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });

      await upsertWorker(workspace, {
        sessionId,
        taskId,
        repo: resolvedRepo,
        role: "planner",
        profile: "premium_probe",
        model: profile.model,
        maxAiCredits,
        targetAiCredits,
        readRoots: attachedReadRoots.map((r) => r.path),
        allowShell: false,
        status: "running",
        createdAt,
        updatedAt: createdAt,
        lastCredits: 0,
        lastRunId: runId,
        ownerInstanceId: MCP_INSTANCE_ID,
      });

      const before = await safeUsageSnapshot(session);
      const collector = attachTurnTelemetry(session);
      try {
        const taskDecisions = (sprint?.pendingDecisions || [])
          .filter((d) => d.taskId === taskId)
          .map((d) => ({
            id: d.id,
            category: d.category,
            question: d.question,
            status: d.status,
            answer: d.answer || null,
            resolutionCode: d.resolutionCode || null,
          }));

        const planningPacket = {
          task: {
            id: taskId,
            objectiveKey: durableTask.objectiveKey || null,
            requirementVersion: durableTask.requirementVersion || 1,
            goal: durableTask.goal,
            acceptanceCriteria: durableTask.acceptanceCriteria || [],
            executionPolicy: durableTask.executionPolicy || null,
            constraints: durableTask.constraints || [],
            approvedScopeChanges: durableTask.approvedScopeChanges || [],
          },
          sprint: {
            constraints: sprint?.constraints || [],
            decisions: taskDecisions,
          },
          evidence: evidencePack ? {
            id: evidencePack.id,
            recommendedAction: evidencePack.recommendedAction || null,
            coordinationRisk: evidencePack.coordinationRisk || null,
            excerpt: clip(evidencePack.content || "", 2500),
          } : null,
          validation: validationPack ? {
            id: validationPack.id,
            recommendedAction: validationPack.recommendedAction || null,
            failure: validationPack.failure || null,
            decomposition: validationPack.decomposition || null,
            repeatedFailureCount: validationPack.repeatedFailureCount || 0,
            finalCoverage: validationPack.finalCoverage || null,
            excerpt: clip(validationPack.content || "", 3200),
          } : null,
          priorPlan: priorPlan ? {
            id: priorPlan.id,
            sourcePackId: priorPlan.sourcePackId,
            planningMode: priorPlan.planningMode,
            requirementVersion: priorPlan.requirementVersion,
            plan: priorPlan.plan,
          } : null,
          planningQuestion: instruction,
        };

        const prompt = `${PREMIUM_PROBE_POLICY}

PLANNING MODE: ${mode}
CURRENT SOURCE PACK ID: ${sourcePack.id}

COMPACT PLANNING PACKET
${JSON.stringify(planningPacket, null, 2)}

READ-ONLY SUPPORT ROOTS
${describeReadRoots(attachedReadRoots)}
Use view/grep/glob only for a precise missing fact. The packet is prior evidence; do not re-read every listed path or rediscover stable architecture.

BUDGET
- SDK safety cap: ${maxAiCredits}
- Planner target: ${targetAiCredits} AI credits
- Abort-watch threshold: approximately ${PREMIUM_PROBE_ABORT_AI_CREDITS} AI credits (one model call may overshoot before telemetry is observable).
- No edits, shell, tests, builds, or implementation are permitted.
`;

        const response = await sendWorkerTurn(session, prompt, {
          telemetry: collector,
          premiumProbe: true,
          usageBaselineNanoAiu: before.totalNanoAiu,
          profile: "premium_probe",
        });
        const after = await safeUsageSnapshot(session);
        const telemetry = collector.finish(before, after);
        const answer = clip(response?.data?.content ?? null, 18000);
        const plan = parsePremiumProbePlan(answer);
        if (!plan) throw new Error("Planner did not emit a valid PREMIUM_PROBE_JSON. Do not infer a plan/default escalation from prose.");
        if (plan.sourcePackId !== sourcePack.id) throw new Error(`Planner references stale source pack ${plan.sourcePackId}; expected ${sourcePack.id}.`);
        if (mode === "delta" && plan.revisionOfPlanId !== priorPlanId) {
          throw new Error(`Delta planner must set revisionOfPlanId=${priorPlanId}; got ${plan.revisionOfPlanId || "null"}.`);
        }
        if (mode !== "delta" && plan.revisionOfPlanId) {
          throw new Error("Only delta planning may set revisionOfPlanId.");
        }

        const saved = await savePremiumProbePack(workspace, {
          taskId,
          sessionId,
          model: profile.model,
          content: answer,
          usage: compactTelemetry(telemetry),
          sourcePackId: sourcePack.id,
          plan: plan as unknown as Record<string, unknown>,
          planningMode: mode,
          revisionOfPlanId: plan.revisionOfPlanId,
          requirementVersion: durableTask.requirementVersion || 1,
        });

        await upsertWorker(workspace, {
          sessionId,
          taskId,
          repo: resolvedRepo,
          role: "planner",
          profile: "premium_probe",
          model: profile.model,
          maxAiCredits,
          targetAiCredits,
          readRoots: attachedReadRoots.map((r) => r.path),
          allowShell: false,
          status: "completed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        const externalEvidenceCount = plan.externalEvidence?.length || 0;
        const blockOnExternalEvidence = plan.decision === "external_evidence_required" && !plan.slices.length;
        await updateTask({
          workspace,
          id: taskId,
          latestPremiumProbePackId: saved.id,
          latestResult: `Planner ${saved.id} (${mode}): ${plan.decision}; implementationReady=${plan.implementationReady}; open decisions=${plan.openDecisions.length}; external evidence=${externalEvidenceCount}.`,
          latestCredits: telemetry.usage.aiCredits,
          status: plan.openDecisions.length || blockOnExternalEvidence ? "blocked" : "active",
          blockedReason: plan.openDecisions.length
            ? `Plan ${saved.id} has ${plan.openDecisions.length} unresolved material decision(s). Materialize and resolve them before implementation.`
            : blockOnExternalEvidence
              ? `Plan ${saved.id} requires ${externalEvidenceCount} external evidence item(s) before implementation can continue.`
              : null,
        });
        await saveRun(workspace, {
          runId,
          kind: "worker.premium_probe",
          taskId,
          sessionId,
          repo: resolvedRepo,
          role: "planner",
          profile: "premium_probe",
          model: profile.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          sourcePackId: sourcePack.id,
          premiumProbePackId: saved.id,
          premiumProbeDecision: plan.decision,
          planningMode: mode,
          revisionOfPlanId: plan.revisionOfPlanId,
          openDecisionCount: plan.openDecisions.length,
          externalEvidenceCount: plan.externalEvidence?.length || 0,
          implementationReady: plan.implementationReady,
          answer,
          createdAt,
          finishedAt: new Date().toISOString(),
        });

        const guidance = plan.openDecisions.length
          ? `Plan has ${plan.openDecisions.length} open decision(s). Call materialize_plan_decisions(planId='${saved.id}'), present ALL decisions to the user (batch when sensible), resolve each, then run spawn_premium_probe(mode='delta', priorPlanId='${saved.id}') before implementation.`
          : plan.decision === "external_evidence_required"
            ? `Do NOT start default/Sonnet implementation. Gather the ${plan.externalEvidence.length} external evidence item(s) from an acceptable source (official docs/source/bounded runtime experiment). Safe listed cheap prep slices may run first; after evidence is attached to the task/readRoots, run a delta planner.`
            : plan.decision === "cheap_slices"
              ? "Execute PLAN slices in dependency order with profile=cheap. Use planSliceKey and complete_plan_slice after Validator confirms each material slice."
              : plan.decision === "default_required"
                ? plan.slices.length
                  ? `Execute and validate all ${plan.slices.length} preparatory cheap slice(s) first. Only after complete_plan_slice marks every slice done may the implementation-ready default remainder start.`
                  : "The plan is implementation-ready and proves a concrete non-decomposable default remainder. A NEW fresh default escalation decision (or explicit PLAN-scoped premium envelope) is required before Sonnet implementation."
                : "Stop; no implementation is justified.";

        return textResult({
          taskId,
          sessionId,
          runId,
          role: "planner",
          profile: "premium_probe",
          model: profile.model,
          planningMode: mode,
          aiCredits: telemetry.usage.aiCredits,
          targetAiCredits,
          hardProbeGuardAiCredits: PREMIUM_PROBE_ABORT_AI_CREDITS,
          sourcePackId: sourcePack.id,
          premiumProbePackId: saved.id,
          plan,
          guidance,
        });
      } catch (error) {
        const after = await safeUsageSnapshot(session);
        const telemetry = collector.finish(before, after);
        const message = error instanceof Error ? error.message : String(error);
        await upsertWorker(workspace, {
          sessionId,
          taskId,
          repo: resolvedRepo,
          role: "planner",
          profile: "premium_probe",
          model: profile.model,
          maxAiCredits,
          targetAiCredits,
          readRoots: attachedReadRoots.map((r) => r.path),
          allowShell: false,
          status: "failed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        await saveRun(workspace, {
          runId,
          kind: "worker.premium_probe",
          taskId,
          sessionId,
          repo: resolvedRepo,
          role: "planner",
          profile: "premium_probe",
          model: profile.model,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          sourcePackId: sourcePack.id,
          planningMode: mode,
          revisionOfPlanId: priorPlanId || null,
          error: message,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        const fallback = evidencePack?.decisionFallback || null;
        if (/PREMIUM_PROBE_BUDGET_GUARD/.test(message) && fallback && evidencePack) {
          await updateTask({
            workspace,
            id: taskId,
            latestResult: `Premium planner aborted on budget before PLAN. Reuse Scout fallback from ${evidencePack.id}; decisions=${fallback.decisions?.length || 0}, externalEvidence=${fallback.externalEvidence?.length || 0}.`,
            latestCredits: telemetry.usage.aiCredits,
            status: (fallback.decisions?.length || fallback.externalEvidence?.length) ? "blocked" : "active",
            blockedReason: fallback.decisions?.length
              ? `Planner aborted; Scout ${evidencePack.id} has ${fallback.decisions.length} material decision(s) to resolve.`
              : fallback.externalEvidence?.length
                ? `Planner aborted; Scout ${evidencePack.id} has ${fallback.externalEvidence.length} external evidence item(s) to gather.`
                : null,
          });
          return textResult({
            boundedAbort: true,
            taskId,
            sessionId,
            runId,
            sourcePackId: sourcePack.id,
            aiCredits: telemetry.usage.aiCredits,
            fallbackEvidenceId: evidencePack.id,
            decisionFallback: fallback,
            guidance: fallback.decisions?.length
              ? `Planner budget guard fired before PLAN. Do NOT improvise or rerun Planner immediately. Call materialize_evidence_decisions(taskId='${taskId}', evidenceId='${evidencePack.id}') and present ALL decisions to the user. After resolving them, retry planning only if still needed.`
              : fallback.externalEvidence?.length
                ? `Planner budget guard fired before PLAN. Do NOT open default implementation. Gather the Scout externalEvidence items first, then use a delta Scout/Planner only for the unresolved remainder.`
                : "Planner budget guard fired with no structured fallback. Reuse current evidence and ask only for the concrete unresolved blocker; do not start default automatically.",
          });
        }
        throw error;
      }
    },
  );

  server.registerTool(
    "materialize_evidence_decisions",
    {
      description: "Persist all structured material decisions from an EVID-* Scout fallback when Premium Planner aborted or is unnecessary. Local/free; no AI call.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        evidenceId: z.string().optional(),
      }),
    },
    async ({ workspace, taskId, evidenceId }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const evidence = evidenceId
        ? await loadEvidencePack(workspace, evidenceId)
        : await latestEvidencePackForTask(workspace, taskId);
      if (!evidence || evidence.taskId !== taskId) throw new Error(`Evidence pack ${evidenceId || "(latest)"} is missing or belongs to another task.`);
      const fallback = evidence.decisionFallback || { decisions: [], externalEvidence: [] };
      const decisions = [];
      for (const item of fallback.decisions || []) {
        decisions.push(await requestDecision({
          workspace,
          taskId,
          category: item.category || "other",
          question: item.question,
          options: item.options || [],
          recommendation: item.recommendation || undefined,
          context: `Scout fallback ${evidence.id} / ${item.key}: ${item.reason || ""}`,
          sourceWorkerSessionId: evidence.sessionId,
          requiresFreshUserReply: true,
          persistHint: "decision",
        }));
      }
      return textResult({
        taskId,
        evidenceId: evidence.id,
        decisions,
        externalEvidence: fallback.externalEvidence || [],
        guidance: decisions.length
          ? `Present all ${decisions.length} decisions together when sensible; resolve each DEC-* separately. Lower-authority stale docs must not reopen choices already explicitly decided by the user.`
          : fallback.externalEvidence?.length
            ? "No user decision is needed; gather the listed external evidence from an acceptable source before implementation."
            : "Scout fallback contains no unresolved decision/evidence blocker.",
      });
    },
  );

  server.registerTool(
    "materialize_plan_decisions",
    {
      description: "Persist ALL 0..N open decisions from a PLAN-* as durable user decisions. Local/free; no AI call. Use before implementing a plan with decision=user_decision.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        planId: z.string().min(1),
      }),
    },
    async ({ workspace, taskId, planId }) => {
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const planPack = await loadPremiumProbePack(workspace, planId);
      if (!planPack || planPack.taskId !== taskId) throw new Error(`Unknown PLAN ${planId} for task ${taskId}`);
      const open = Array.isArray(planPack.plan?.openDecisions) ? planPack.plan.openDecisions : [];
      if (!open.length) return textResult({ taskId, planId, decisions: [], guidance: "Plan has no open decisions." });

      const decisions = [];
      for (const item of open) {
        decisions.push(await requestDecision({
          workspace,
          taskId,
          category: item.category || "other",
          question: item.question,
          options: item.options || [],
          recommendation: item.recommendation || undefined,
          context: `PLAN ${planId} / ${item.key}: ${item.reason || ""}\nBlocking slices: ${(item.blockingSlices || []).join(", ") || "none"}`,
          sourceWorkerSessionId: planPack.sessionId,
          requiresFreshUserReply: true,
          persistHint: "decision",
        }));
      }
      return textResult({
        taskId,
        planId,
        decisions,
        guidance: `Present all ${decisions.length} material decisions to the user. They may answer them in one message; resolve each DEC-* separately, then run delta planning before implementation.`,
      });
    },
  );

  server.registerTool(
    "spawn_worker",
    {
      description: "Start one autonomous Copilot worker in a repository/worktree and wait for its concise result. The worker owns repo inspection, edits, shell commands, builds/tests, logs, and local reproduction.",
      inputSchema: z.object({
        workspace: workspaceField,
        repo: z.string().optional().describe("Repo/worktree path. Omit to use the exact repository captured when the MCP was launched. '~/' is expanded safely."),
        taskId: z.string().optional().describe("Existing sprint task id. If omitted, a task record is created from taskTitle/task."),
        taskTitle: z.string().optional(),
        objectiveKey: z.string().optional().describe("Semantic objective key when creating a task directly. Prefer start_objective for focus changes."),
        task: z.string().min(1).describe("Goal, constraints, symptoms and acceptance criteria. Do not pre-solve it for the worker."),
        acceptanceCriteria: z.array(z.string()).default([]),
        profile: z.string().default("cheap").describe("Implementation profile from ~/.config/copilot-orchestrator/models.json. V4.4 defaults to cheap; default/Sonnet is an escalation, deep is a further escalation. Use spawn_scout/validator/writer for those roles."),
        model: z.string().optional().describe("Explicit Copilot model id. Overrides profile mapping; useful for diagnostics/backward compatibility."),
        maxAiCredits: z.number().min(30).max(500).optional().describe("Optional lower/equal cap override. Cannot raise the configured profile cap; budget increases require explicit user approval."),
        newLaneReason: z.string().optional().describe("Required to create an additional worker lane when this task already has a worker session, e.g. explicit model escalation or independent review."),
        routingDecisionId: z.string().optional().describe("Resolved routing/user decision id. Cheap overrides use route_cheap. If Scout/Validator says user_decision, pass the ORIGINAL resolved fresh scope/architecture/workflow decision instead of creating a fake route_default token. Expensive tiers still require their own fresh escalation decision."),
        escalationContract: z.object({
          sourcePackId: z.string().min(1).describe("Exact EVID-*, VALID-*, or PLAN-* pack that justifies the expensive lane."),
          targetSymbols: z.array(z.string().min(1)).min(1),
          ownedPaths: z.array(z.string().min(1)).min(1),
          intendedSemanticChange: z.string().min(1),
          cheapLimitation: z.string().min(1).describe("Concrete limitation/failure that cheap could not safely resolve."),
        }).optional().describe("Required for default/deep/fallback/explicit implementation lanes."),
        allowShell: z.boolean().optional().describe("Implementation shell capability. Defaults true for cheap and false for expensive lanes."),
        allowShellReason: z.string().optional().describe("Required when explicitly enabling shell on an expensive implementation lane. Prefer Validator for tests/builds."),
        plugins: z.array(z.string()).default([]).describe("Optional V4.4 engineering plugins: ui, security-owasp, performance, dry, functional, solid, repo-style."),
        readRoots: z.array(z.string()).default([]).describe("Explicit extra READ-ONLY supporting files/directories/sibling repos. These can be consulted through context_read but never edited by this worker."),
        planSliceKey: z.string().optional().describe("Exact PLAN slice key for a planned cheap implementation. Required when a current PLAN has executable cheap slices, except for a localized Validator FIX_PACK."),
      }),
    },
    async ({ workspace, repo, taskId, taskTitle, objectiveKey, task, acceptanceCriteria, profile, model, maxAiCredits, newLaneReason, routingDecisionId, escalationContract, allowShell, allowShellReason, plugins, readRoots, planSliceKey }) => {
      let durableTask = taskId ? await loadTask(workspace, taskId) : null;
      if (taskId && !durableTask) throw new Error(`Unknown task ${taskId}`);
      const hydratedRepo = repo?.trim() || durableTask?.repo || undefined;
      const resolvedRepo = resolveRepoPath(hydratedRepo);
      const hydratedObjectiveKey = objectiveKey?.trim() || durableTask?.objectiveKey || undefined;
      if (profile === "scout") throw new Error("Use spawn_scout for read-only scout work; spawn_worker is for implementation/review lanes.");
      if (profile === "validator") throw new Error("Use spawn_validator for deterministic runtime/test validation; do not spend an implementation worker just to drive commands.");
      if (profile === "writer") throw new Error("Use spawn_writer for documentation/report/handoff work; do not spend an implementation worker on evidence-to-Markdown tasks.");
      const mappedProfile = await resolveModelProfile(profile);
      const modelMatchesProfile = !model || model === mappedProfile.model;
      const resolvedProfile = modelMatchesProfile ? mappedProfile : null;
      const resolvedModel = model || mappedProfile.model;
      const profileCap = resolvedProfile?.maxAiCredits ?? 30;
      if (maxAiCredits !== undefined && maxAiCredits > profileCap) {
        throw new Error(`Cannot start a worker above profile cap ${profileCap} without first running at the normal cap. Budget increases are user decisions, not supervisor routing decisions.`);
      }
      const resolvedMaxAiCredits = maxAiCredits ?? profileCap;
      if (resolvedMaxAiCredits < 30 || resolvedMaxAiCredits > 500) {
        throw new Error(`Resolved maxAiCredits must be between 30 and 500; got ${resolvedMaxAiCredits}`);
      }
      const resolvedProfileName = modelMatchesProfile ? profile : "explicit";
      const resolvedTargetAiCredits = Math.max(1, resolvedProfile?.targetAiCredits ?? (profile === "cheap" ? 12 : profile === "default" ? 14 : profile === "deep" ? 18 : 14));
      if (!durableTask) {
        requireObjectiveForNewTask(hydratedObjectiveKey, "spawn_worker");
        durableTask = await createTask({ workspace, title: taskTitle || task.split("\n")[0].slice(0, 90), goal: task, objectiveKey: hydratedObjectiveKey, workKind: "implementation", repo: resolvedRepo, status: "active", acceptanceCriteria, supportingReadRoots: readRoots.map(resolveSupportPath) });
      } else {
        requireObjectiveMatch(durableTask, hydratedObjectiveKey, "spawn_worker");
        if (durableTask.workerSessions.length > 0 && !newLaneReason?.trim()) {
          const existingWorkers = await listWorkers(workspace);
          const taskWorkers = durableTask.workerSessions
            .map((id) => existingWorkers.find((w) => w.sessionId === id))
            .filter(Boolean) as Array<any>;
          const hasImplementation = taskWorkers.some((w) => !["scout", "validator", "writer"].includes(w.role || ""));
          const allPrepCompleted = taskWorkers.length > 0 && taskWorkers.every((w) =>
            ["scout", "validator", "writer"].includes(w.role || "") && w.status === "completed"
          );
          if (hasImplementation || !allPrepCompleted) {
            const previous = durableTask.workerSessions[durableTask.workerSessions.length - 1];
            throw new Error(`Task ${durableTask.id} already has worker session ${previous}. Use continue_worker for an existing implementation lane. Completed scout/writer preparation may hand off once to the first implementation worker automatically; otherwise pass newLaneReason only for a genuine escalation/review lane.`);
          }
        }
        await updateTask({ workspace, id: durableTask.id, status: "active" });
      }

      // Repository-level lane guard: while an earlier task in this repo remains
      // active/planned with a worker session, do not create a new micro-task
      // worker merely for auditing, git-log inspection, verification, or a
      // follow-up. Finish/continue the existing lane or explicitly justify a
      // true parallel/escalation lane.
      const repoPath = resolvedRepo;
      const repoTasks = await listTasks(workspace);
      const blockingTask = repoTasks.find((candidate) => {
        if (candidate.id === durableTask!.id) return false;
        if (!(candidate.status === "active" || candidate.status === "planned")) return false;
        if (!candidate.workerSessions.length || !candidate.repo || path.resolve(candidate.repo) !== repoPath) return false;
        const a = (candidate.objectiveKey || "").trim().toLowerCase();
        const b = (durableTask!.objectiveKey || "").trim().toLowerCase();
        // Legacy tasks without semantic keys remain conservative. Once both
        // tasks have objective keys, independent objectives may coexist.
        return !a || !b || a === b;
      });
      if (blockingTask && !newLaneReason?.trim()) {
        const previous = blockingTask.workerSessions[blockingTask.workerSessions.length - 1];
        throw new Error(`Repo already has active task ${blockingTask.id} with worker ${previous}. Do not create a micro-task/new worker for the same ongoing objective. Use continue_worker on that lane or complete/block the previous task. For a genuinely independent parallel/escalation lane, pass newLaneReason.`);
      }

      if (readRoots.length) {
        durableTask = await updateTask({
          workspace,
          id: durableTask.id,
          supportingReadRootsToAdd: readRoots.map(resolveSupportPath),
        });
      }
      const attachedReadRoots = await effectiveReadRoots(durableTask, readRoots);

      const sprint = await loadSprint(workspace);
      const sprintConstraints = sprint?.constraints || [];
      const sprintPreferences = sprint?.preferences || [];
      const taskConstraints = durableTask.constraints || [];
      const approvedScopeChanges = durableTask.approvedScopeChanges || [];
      const scoutEvidence = await latestEvidencePackForTask(workspace, durableTask.id);
      const validationPack = await latestValidationPackForTask(workspace, durableTask.id);
      const premiumProbePack = await latestPremiumProbePackForTask(workspace, durableTask.id);
      const explicitlyReferencedPacks = await durablePackContext(workspace, durableTask.id, task, { includeLatest: false, maxEach: 6000 });
      const coordinationRisk = scoutEvidence?.coordinationRisk || null;
      const evidenceAction = scoutEvidence?.recommendedAction || "unknown";
      const validationAction = validationPack?.recommendedAction || "unknown";
      const localizedValidatorFix = Boolean(
        validationPack &&
        validationAction === "cheap" &&
        validationPack.failure?.localized === true &&
        validationPack.failure?.rootCauseKnown === true
      );
      const validationPreservesExistingPlan = Boolean(
        validationPack &&
        ["cheap", "stop", "writer"].includes(String(validationAction)) &&
        (
          validationAction !== "cheap" ||
          localizedValidatorFix
        )
      );
      const planIsCurrent = Boolean(
        premiumProbePack &&
        !durableTask.planRevisionRequired &&
        (
          premiumProbePack.sourcePackId === validationPack?.id ||
          premiumProbePack.sourcePackId === scoutEvidence?.id ||
          validationPreservesExistingPlan
        )
      );
      const currentPlan = planIsCurrent ? premiumProbePack : null;
      const currentPlanDecision = String(currentPlan?.plan?.decision || "");
      const currentPlanOpenDecisions = Array.isArray(currentPlan?.plan?.openDecisions) ? currentPlan.plan.openDecisions : [];
      const currentPlanExternalEvidence = Array.isArray(currentPlan?.plan?.externalEvidence) ? currentPlan.plan.externalEvidence : [];
      const currentPlanSlices = Array.isArray(currentPlan?.plan?.slices) ? currentPlan.plan.slices : [];
      const completedSliceKeys = currentPlan ? completedPlanSliceKeys(durableTask, currentPlan.id) : new Set<string>();

      if (premiumProbePack && durableTask.planRevisionRequired) {
        throw new Error(`V4.5.3 plan-staleness gate: structural requirement changes invalidated PLAN ${premiumProbePack.id}. Run spawn_premium_probe(mode='delta', priorPlanId='${premiumProbePack.id}') before further implementation.`);
      }

      if (coordinationRisk?.requiresPlanning && !currentPlan && !localizedValidatorFix) {
        throw new Error(`V4.5.3 planning gate: Scout coordination risk ${coordinationRisk.score} >= ${coordinationRisk.threshold}. Run spawn_premium_probe(mode='preimplementation') on EVID ${scoutEvidence?.id} before starting broad implementation. A localized Validator FIX_PACK is exempt.`);
      }
      if (currentPlanOpenDecisions.length || currentPlanDecision === "user_decision") {
        throw new Error(`PLAN ${currentPlan?.id} has unresolved material decisions. Call materialize_plan_decisions, resolve ALL DEC-* items from a fresh user reply, then run spawn_premium_probe(mode='delta', priorPlanId='${currentPlan?.id}') before implementation.`);
      }

      const routeAction = validationPack ? validationAction : evidenceAction;

      if (durableTask.workKind === "documentation") {
        throw new Error(`Task ${durableTask.id} is documentation-only. Use spawn_writer; default/deep implementation workers are blocked for this work kind.`);
      }

      let routingDecision: any = null;
      if (routingDecisionId) {
        routingDecision = sprint?.pendingDecisions?.find((d) => d.id === routingDecisionId);
        if (!routingDecision || routingDecision.status !== "resolved" || routingDecision.taskId !== durableTask.id) {
          throw new Error("routingDecisionId must reference a resolved user decision for this task.");
        }
      }
      const routeCode = routingDecision?.resolutionCode || "";
      const routeDecisionIsDirectUserAnswer =
        Boolean(routingDecision) &&
        routeAction === "user_decision" &&
        ["scope", "architecture", "workflow"].includes(routingDecision.category || "") &&
        routingDecision.freshUserReplyConfirmed === true;

      if (!validationPack && evidenceAction === "validator") {
        throw new Error(`Scout evidence ${scoutEvidence?.id} recommends deterministic validation. Use spawn_validator before invoking an implementation model.`);
      }

      const routeSource = validationPack ? `validation ${validationPack.id}` : scoutEvidence ? `scout evidence ${scoutEvidence.id}` : "no preparatory pack";
      const needsExplicitRoute =
        Boolean(validationPack || scoutEvidence) &&
        (routeAction === "writer" || routeAction === "stop" || routeAction === "user_decision" || routeAction === "unknown");
      const expectedImplementationRoute = resolvedProfileName === "cheap"
        ? "route_cheap"
        : resolvedProfileName === "deep"
          ? "route_deep"
          : "route_default";
      if (needsExplicitRoute) {
        if (!routingDecision) {
          const preferred = routeAction === "writer" ? "spawn_writer" : "ask/resolve the user decision";
          throw new Error(`${routeSource} recommends '${routeAction}'. Do not invoke an implementation model automatically; ${preferred}. For a cheap implementation override use resolutionCode='route_cheap'. If routeAction=user_decision, pass the original resolved fresh scope/architecture/workflow decision instead of creating a fake model-tier token.`);
        }
        if (!routeDecisionIsDirectUserAnswer && routeCode !== expectedImplementationRoute) {
          throw new Error(`Routing override for profile '${resolvedProfileName}' requires resolutionCode='${expectedImplementationRoute}', got '${routeCode || "none"}'. user_decision packs may instead use the original resolved fresh scope/architecture/workflow decision.`);
        }
      }

      if (currentPlan && currentPlanDecision === "stop") {
        throw new Error(`PLAN ${currentPlan.id} says stop; no implementation lane is justified.`);
      }
      if (currentPlan && currentPlanDecision === "external_evidence_required") {
        if (resolvedProfileName !== "cheap" || !currentPlanSlices.length) {
          throw new Error(`PLAN ${currentPlan.id} requires external evidence before premium/default implementation. Missing evidence: ${currentPlanExternalEvidence.map((x: any) => x.key).join(", ") || "unspecified"}. Gather it through official docs/source/bounded runtime evidence, then delta-plan. Only explicitly listed safe cheap prep slices may run meanwhile.`);
        }
      }

      if (currentPlan && ["cheap_slices", "default_required", "external_evidence_required"].includes(currentPlanDecision) && resolvedProfileName === "cheap" && !localizedValidatorFix) {
        if (!currentPlanSlices.length) {
          throw new Error(`PLAN ${currentPlan.id} has no executable cheap slices. Do not start an unplanned cheap lane.`);
        }
        if (!planSliceKey) {
          throw new Error(`PLAN ${currentPlan.id} contains executable cheap slices. spawn_worker(profile='cheap') requires planSliceKey so the worker cannot reinterpret the whole objective.`);
        }
        const slice = currentPlanSlices.find((item: any) => item.key === planSliceKey);
        if (!slice) throw new Error(`Unknown planSliceKey '${planSliceKey}' for PLAN ${currentPlan.id}`);
        if (completedSliceKeys.has(planSliceKey)) throw new Error(`PLAN ${currentPlan.id} slice '${planSliceKey}' is already validated/completed.`);
        const missingDeps = (slice.dependencies || []).filter((key: string) => !completedSliceKeys.has(key));
        if (missingDeps.length) {
          throw new Error(`PLAN ${currentPlan.id} slice '${planSliceKey}' has incomplete dependencies: ${missingDeps.join(", ")}`);
        }
      }

      if (currentPlan && currentPlanDecision === "cheap_slices" && resolvedProfileName !== "cheap") {
        throw new Error(`PLAN ${currentPlan.id} routes the task into cheap slices. Use profile='cheap'; default/deep is not justified.`);
      }

      if (currentPlan && currentPlanDecision === "default_required" && resolvedProfileName === "default") {
        if (currentPlan.plan?.implementationReady !== true) {
          throw new Error(`PLAN ${currentPlan.id} is not implementation-ready. Do not spend Sonnet implementation credits on unresolved discovery.`);
        }
        if (currentPlanExternalEvidence.length) {
          throw new Error(`PLAN ${currentPlan.id} still has external-evidence blockers. Resolve them and delta-plan before default implementation.`);
        }
        const remainingPrep = currentPlanSlices.map((item: any) => String(item.key)).filter((key: string) => !completedSliceKeys.has(key));
        if (remainingPrep.length) {
          throw new Error(`PLAN ${currentPlan.id} has ${remainingPrep.length} validated-prep slice(s) still pending before default remainder: ${remainingPrep.join(", ")}. Execute each with cheap + Validator + complete_plan_slice first.`);
        }
      }
      if (routeAction === "decompose" && resolvedProfileName !== "cheap") {
        throw new Error(`${routeSource} recommends 'decompose'. Broad known-cause work must be executed as bounded cheap slices from VALIDATION_DECOMPOSITION_JSON before any default/deep implementation.`);
      }
      if (routeAction === "premium_probe") {
        throw new Error(`${routeSource} recommends 'premium_probe'. Do not open an implementation lane yet. Create a fresh route_premium_probe escalation decision and call spawn_premium_probe.`);
      }

      const currentPremiumPlan = currentPlan;
      const premiumPlanDecision = currentPlanDecision;
      if (resolvedProfileName === "default" && currentPremiumPlan && premiumPlanDecision === "cheap_slices") {
        throw new Error(`Premium probe ${currentPremiumPlan.id} decomposed this remainder into cheap slices. Default/Sonnet implementation is blocked until a newer validation pack establishes a genuinely non-decomposable remainder.`);
      }

      if (profile === "deep" && (validationPack || scoutEvidence) && routeAction !== "deep") {
        if (!routingDecision || routingDecision.resolutionCode !== "route_deep") {
          throw new Error(`Deep escalation is not justified by ${routeSource} ('${routeAction}'). Ask the user and resolve a route_deep decision before using the deep profile.`);
        }
      }
      if (routeCode === "route_default" && profile === "deep") {
        throw new Error("Routing decision authorizes default, not deep.");
      }

      // V4.4 selective implementation: once Scout/Validator has produced a
      // precise normal implementation route, try the cheap implementation
      // tier first. Sonnet/default becomes an escalation, not the automatic
      // first editor.
      const implementationWorkers = (await listWorkers(workspace)).filter((w) =>
        w.taskId === durableTask!.id && w.role === "implementation"
      );
      const hasCheapAttempt = implementationWorkers.some((w) => w.profile === "cheap");
      if (resolvedProfileName === "default") {
        const validationScopeShape = String(validationPack?.failure?.scopeShape || "");
        const repeatedFailureCount = Number(validationPack?.repeatedFailureCount || 0);
        const probeConfirmsDefault = Boolean(
          currentPremiumPlan &&
          premiumPlanDecision === "default_required" &&
          currentPremiumPlan.plan?.implementationReady === true &&
          !(Array.isArray(currentPremiumPlan.plan?.externalEvidence) && currentPremiumPlan.plan.externalEvidence.length) &&
          currentPremiumPlan.plan?.defaultWork?.intendedSemanticChange &&
          currentPremiumPlan.plan?.defaultWork?.cheapLimitation
        );
        const localizedCheapFailureJustifiesDefault =
          routeAction === "default" &&
          validationPack?.failure?.localized === true &&
          validationPack?.failure?.rootCauseKnown === true &&
          validationScopeShape === "localized" &&
          repeatedFailureCount >= 1 &&
          hasCheapAttempt;

        if (!probeConfirmsDefault && !localizedCheapFailureJustifiesDefault) {
          const suggestion = routeAction === "decompose"
            ? "execute VALIDATION_DECOMPOSITION_JSON with cheap workers"
            : "run a bounded premium_probe first; a broad/non-decomposable label alone is not enough to spend a full Sonnet implementation";
          throw new Error(`V4.5.1 default gate: default implementation is not yet proven necessary; ${suggestion}.`);
        }
      }

      const expensiveProfile = ["default", "deep", "fallback", "explicit"].includes(resolvedProfileName);
      const premiumEnvelopeStatus = resolvedProfileName === "default" && currentPremiumPlan
        ? await premiumExecutionAuthorizationStatus(workspace, durableTask, currentPremiumPlan)
        : null;
      let premiumEnvelopeUsed = false;
      let verifiedEscalationContract: typeof escalationContract | null = null;
      if (expensiveProfile) {
        const expectedCode = resolvedProfileName === "deep" ? "route_deep" : "route_default";
        if (!routingDecision) {
          if (resolvedProfileName === "default" && premiumEnvelopeStatus?.allowed) {
            premiumEnvelopeUsed = true;
          } else {
            throw new Error(`Starting a new expensive implementation lane (${resolvedProfileName}) requires a NEW user decision, unless a still-valid default envelope exists for the exact current PLAN. Create request_decision(category='escalation', requiresFreshUserReply=true), or explicitly authorize an envelope with resolutionCode='authorize_default_envelope'.`);
          }
        }
        if (routingDecision) {
          if (routingDecision.category !== "escalation" || routingDecision.requiresFreshUserReply !== true || routingDecision.freshUserReplyConfirmed !== true) {
            throw new Error("Expensive implementation lanes require an escalation decision explicitly marked and confirmed from a fresh user reply. Earlier/general authorization is not reusable.");
          }
          if (routingDecision.resolutionCode !== expectedCode) {
            throw new Error(`Expensive profile ${resolvedProfileName} requires resolutionCode='${expectedCode}', got '${routingDecision.resolutionCode || "none"}'.`);
          }
          const latestPriorImplementation = [...implementationWorkers]
            .sort((a, b) => Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || ""))[0];
          if (latestPriorImplementation && Date.parse(routingDecision.createdAt || "") <= Date.parse(latestPriorImplementation.updatedAt || "")) {
            throw new Error(`Escalation decision ${routingDecision.id} predates the latest implementation result. Ask the user again after showing the latest outcome, or use an explicitly authorized PLAN-scoped premium envelope.`);
          }
        }

        let effectiveEscalationContract = escalationContract;
        if (!effectiveEscalationContract && resolvedProfileName === "default" && currentPremiumPlan?.plan?.defaultWork) {
          effectiveEscalationContract = {
            sourcePackId: currentPremiumPlan.id,
            targetSymbols: currentPremiumPlan.plan.defaultWork.targetSymbols || [],
            ownedPaths: currentPremiumPlan.plan.defaultWork.ownedPaths || [],
            intendedSemanticChange: currentPremiumPlan.plan.defaultWork.intendedSemanticChange || "",
            cheapLimitation: currentPremiumPlan.plan.defaultWork.cheapLimitation || "",
          };
        }
        if (!effectiveEscalationContract) {
          throw new Error("Expensive implementation requires an escalation contract. A current implementation-ready PLAN can auto-hydrate it; otherwise pass sourcePackId/targetSymbols/ownedPaths/intendedSemanticChange/cheapLimitation explicitly.");
        }
        const sourcePack = effectiveEscalationContract.sourcePackId.startsWith("VALID-")
          ? await loadValidationPack(workspace, effectiveEscalationContract.sourcePackId)
          : effectiveEscalationContract.sourcePackId.startsWith("EVID-")
            ? await loadEvidencePack(workspace, effectiveEscalationContract.sourcePackId)
            : effectiveEscalationContract.sourcePackId.startsWith("PLAN-")
              ? await loadPremiumProbePack(workspace, effectiveEscalationContract.sourcePackId)
              : null;
        if (!sourcePack || sourcePack.taskId !== durableTask.id) {
          throw new Error(`Escalation source pack ${effectiveEscalationContract.sourcePackId} is missing or does not belong to task ${durableTask.id}.`);
        }
        const currentPackIds = new Set([validationPack?.id, scoutEvidence?.id, currentPremiumPlan?.id].filter(Boolean));
        if (!currentPackIds.has(effectiveEscalationContract.sourcePackId)) {
          throw new Error(`Escalation source pack ${effectiveEscalationContract.sourcePackId} is stale. Use the current evidence/validation/PLAN before spending an expensive lane.`);
        }
        verifiedEscalationContract = effectiveEscalationContract;
      }

      const resolvedAllowShell = allowShell ?? !expensiveProfile;
      if (expensiveProfile && resolvedAllowShell && !allowShellReason?.trim()) {
        throw new Error("Expensive implementation shell access is disabled by default. If it is genuinely required, provide allowShell=true plus allowShellReason after fresh user approval; deterministic tests/builds should stay in Validator.");
      }

      let effectivePlugins = normalizePluginIds(plugins);
      const existingCodeProfile = await loadCodeProfile(workspace);
      if (existingCodeProfile && !effectivePlugins.includes("repo-style")) {
        effectivePlugins = [...effectivePlugins, "repo-style"];
      }
      const pluginBundle = await pluginContext(workspace, effectivePlugins);

      // Baseline is deterministic/local and costs no AI credits. Create it
      // automatically before the first worker so dirty pre-existing work is
      // never attributed by guesswork.
      let baseline = durableTask.baselineSnapshotId || null;
      if (!baseline) {
        const snapshot = await snapshotRepo(workspace, resolvedRepo);
        baseline = snapshot.snapshotId;
        await updateTask({ workspace, id: durableTask.id, baselineSnapshotId: baseline });
        durableTask = (await loadTask(workspace, durableTask.id)) || durableTask;
      }

      const sessionId = `worker-${randomUUID()}`;
      const runId = `run-${randomUUID()}`;
      const createdAt = new Date().toISOString();

      if (premiumEnvelopeUsed && durableTask.premiumExecutionAuthorization) {
        durableTask = await updateTask({
          workspace,
          id: durableTask.id,
          premiumExecutionAuthorization: {
            ...durableTask.premiumExecutionAuthorization,
            consumedLanes: Math.max(
              Number(durableTask.premiumExecutionAuthorization.consumedLanes || 0) + 1,
              Number(premiumEnvelopeStatus?.consumedLanes || 0) + 1,
            ),
          },
        });
      }

      await upsertWorker(workspace, { sessionId, taskId: durableTask.id, repo: resolvedRepo, role: "implementation", profile: resolvedProfileName, model: resolvedModel, maxAiCredits: resolvedMaxAiCredits, targetAiCredits: resolvedTargetAiCredits, plugins: pluginBundle.ids, readRoots: attachedReadRoots.map((r) => r.path), allowShell: resolvedAllowShell, planId: currentPremiumPlan?.id || null, planSliceKey: planSliceKey || null, escalationContract: verifiedEscalationContract, status: "running", createdAt, updatedAt: createdAt, lastCredits: 0, lastRunId: runId, ownerInstanceId: MCP_INSTANCE_ID });
      await updateTask({ workspace, id: durableTask.id, workerSessionId: sessionId, status: "active" });

      const copilot = await getClient();
      const capability = workerSessionTools("implementation", resolvedRepo, [], [], resolvedAllowShell, attachedReadRoots);
      const session = await copilot.createSession({
        sessionId,
        model: resolvedModel,
        workingDirectory: resolvedRepo,
        streaming: true,
        tools: capability.tools,
        availableTools: capability.availableTools,
        sessionLimits: { maxAiCredits: resolvedMaxAiCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });

      const turnTelemetry = attachTurnTelemetry(session);
      const usageBefore = await safeUsageSnapshot(session);
      const selectedPlanSlice = currentPremiumPlan && planSliceKey
        ? (currentPremiumPlan.plan?.slices || []).find((item: any) => item.key === planSliceKey) || null
        : null;

      try {
        const prompt = `${WORKER_POLICY}

TASK ID: ${durableTask.id}

SPRINT CONSTRAINTS
${sprintConstraints.length ? sprintConstraints.map((x) => `- ${x}`).join("\n") : "- None."}

TASK CONSTRAINTS
${taskConstraints.length ? taskConstraints.map((x) => `- ${x}`).join("\n") : "- None."}

SPRINT PREFERENCES
${sprintPreferences.length ? sprintPreferences.map((x) => `- ${x}`).join("\n") : "- None."}

APPROVED SCOPE CHANGES
${approvedScopeChanges.length ? approvedScopeChanges.map((x) => `- ${x}`).join("\n") : "- None."}

ENGINEERING PLUGINS
${pluginBundle.text || "- None."}

READ-ONLY SUPPORT ROOTS
${describeReadRoots(attachedReadRoots)}
${attachedReadRoots.length ? "Use context_read for supporting specs/sibling repos. They are READ-ONLY context and must never become edit targets for this worker." : ""}

EXPENSIVE ESCALATION CONTRACT
${verifiedEscalationContract ? JSON.stringify(verifiedEscalationContract, null, 2) : "- Not applicable; cheap lane."}
Shell access: ${resolvedAllowShell ? "enabled" : "disabled (Validator owns deterministic commands/tests/builds)"}
${expensiveProfile && allowShellReason?.trim() ? `Shell reason: ${allowShellReason.trim()}` : ""}

IMPLEMENTATION COST TARGET
- SDK hard cap: ${resolvedMaxAiCredits} AI credits.
- Soft target for this implementation lane: ${resolvedTargetAiCredits} AI credits.
- Keep the task bounded. If substantial work remains near the soft target, leave a precise handoff rather than broadening scope.
${resolvedProfileName === "cheap"
  ? `- V4.5 cheap-turn rule: implement ONE smallest coherent slice, not the whole objective. Around ${CHEAP_TURN_WARN_CALLS} model calls / ${Math.round(CHEAP_TURN_WARN_MS / 1000)}s the orchestrator may steer you to close the slice; severe context/call pressure will abort the turn while preserving edits. Prefer an early exact handoff over a 50+ call loop.`
  : ""}

SCOUT EVIDENCE PACK
${scoutEvidence ? clip(scoutEvidence.content, 6500) : "- None. If discovery is needed, use CodeGraph first and keep it targeted."}

VALIDATION PACK
${validationPack ? clip(validationPack.content, 6500) : "- None."}

IMPLEMENTATION PLAN
${currentPremiumPlan ? JSON.stringify({
  id: currentPremiumPlan.id,
  decision: currentPremiumPlan.plan?.decision,
  implementationReady: currentPremiumPlan.plan?.implementationReady ?? null,
  selectedSlice: selectedPlanSlice,
  defaultWork: resolvedProfileName === "default" ? currentPremiumPlan.plan?.defaultWork || null : null,
  completedSlices: [...completedSliceKeys],
}, null, 2) : "- None."}
${selectedPlanSlice
  ? "V4.5.3: implement ONLY selectedSlice. Dependencies are already validated. Preserve doNotChange and commitBucket; do not reinterpret the whole objective."
  : localizedValidatorFix
    ? "V4.5.3: this is a localized Validator FIX_PACK after prior implementation. Fix exactly the localized root cause; the global PLAN remains valid and does not need another premium probe."
    : ""}

EXPLICITLY REFERENCED DURABLE PACKS
${explicitlyReferencedPacks}
If TASK names an EVID-*, VALID-*, or PLAN-* id above, its contents are attached here. Do not spend a model turn claiming the pack is unavailable; use it as prior evidence.

${scoutEvidence || validationPack || explicitlyReferencedPacks !== "- None." ? "Treat these packs as prior evidence. Do not repeat broad discovery or deterministic validation; verify only exact details needed for implementation." : ""}

REPOSITORY BASELINE
${baseline ? `A baseline snapshot exists: ${baseline}. Treat pre-existing dirty work as user/pre-sprint work unless your own tool calls changed it.` : "No baseline snapshot is attached. Do not make unsupported claims about authorship of pre-existing uncommitted changes."}

TASK
${task}

ACCEPTANCE CRITERIA
${acceptanceCriteria.length ? acceptanceCriteria.map((x) => `- ${x}`).join("\n") : "- Satisfy the requested behavior and validate it concretely."}`;
        const response = await sendWorkerTurn(session, prompt, {
          telemetry: turnTelemetry,
          expensiveImplementation: ["default", "deep", "fallback", "explicit"].includes(resolvedProfileName),
          cheapImplementation: resolvedProfileName === "cheap",
          usageBaselineNanoAiu: usageBefore.totalNanoAiu,
          profile: resolvedProfileName,
        });
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = turnTelemetry.finish(usageBefore, usageAfter);
        const aiCredits = telemetry.usage.aiCredits;
        const answer = clip(response?.data?.content ?? null, 12000);
        const cheapGovernorTriggered = /^CHEAP_TURN_GOVERNOR_HANDOFF\b/.test(answer);
        const needsApproval = /\bNEEDS_APPROVAL\b/.test(answer);
        const pendingDecision = needsApproval
          ? await persistApprovalDecision(workspace, durableTask.id, sessionId, answer)
          : null;
        await upsertWorker(workspace, { sessionId, taskId: durableTask.id, repo: resolvedRepo, role: "implementation", profile: resolvedProfileName, model: resolvedModel, maxAiCredits: resolvedMaxAiCredits, targetAiCredits: resolvedTargetAiCredits, plugins: pluginBundle.ids, readRoots: attachedReadRoots.map((r) => r.path), allowShell: resolvedAllowShell, planId: currentPremiumPlan?.id || null, planSliceKey: planSliceKey || null, escalationContract: verifiedEscalationContract, status: "completed", createdAt, updatedAt: new Date().toISOString(), lastCredits: aiCredits, lastRunId: runId, ownerInstanceId: MCP_INSTANCE_ID });
        await updateTask({
          workspace,
          id: durableTask.id,
          status: needsApproval ? "blocked" : "active",
          blockedReason: needsApproval ? "Worker requested explicit scope approval. Review its NEEDS_APPROVAL report with the user." : null,
          latestResult: answer,
          latestCredits: aiCredits,
          workerSessionId: sessionId,
        });
        await saveRun(workspace, { runId, kind: "worker.spawn", sessionId, taskId: durableTask.id, repo: resolvedRepo, role: "implementation", profile: resolvedProfileName, model: resolvedModel, aiCredits, telemetry, planId: currentPremiumPlan?.id || null, planSliceKey: planSliceKey || null, premiumExecutionAuthorizationUsed: premiumEnvelopeUsed, premiumExecutionAuthorizationDecisionId: premiumEnvelopeUsed ? durableTask.premiumExecutionAuthorization?.decisionId || null : null, needsApproval, cheapGovernorTriggered, pendingDecisionId: pendingDecision?.id || null, baselineSnapshotId: baseline, answer, createdAt, finishedAt: new Date().toISOString() });
        return textResult({ taskId: durableTask.id, sessionId, runId, profile: resolvedProfileName, model: resolvedModel, repo: resolvedRepo, targetAiCredits: resolvedTargetAiCredits, plugins: pluginBundle.ids, readRoots: attachedReadRoots.map((r) => r.path), aiCredits, usage: compactTelemetry(telemetry), cheapGovernorTriggered, needsApproval, pendingDecision, baselineSnapshotId: baseline, guidance: cheapGovernorTriggered ? "Cheap turn was intentionally bounded. Validate the current slice before any continuation; do not restart discovery." : null, result: answer });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = turnTelemetry.finish(usageBefore, usageAfter);
        await upsertWorker(workspace, { sessionId, taskId: durableTask.id, repo: resolvedRepo, role: "implementation", profile: resolvedProfileName, model: resolvedModel, maxAiCredits: resolvedMaxAiCredits, targetAiCredits: resolvedTargetAiCredits, plugins: pluginBundle.ids, readRoots: attachedReadRoots.map((r) => r.path), allowShell: resolvedAllowShell, escalationContract: verifiedEscalationContract, status: "failed", createdAt, updatedAt: new Date().toISOString(), lastCredits: telemetry.usage.aiCredits, lastRunId: runId, ownerInstanceId: MCP_INSTANCE_ID });
        await updateTask({ workspace, id: durableTask.id, latestResult: `Worker failed: ${message}`, latestCredits: telemetry.usage.aiCredits, workerSessionId: sessionId });
        await saveRun(workspace, { runId, kind: "worker.spawn", sessionId, taskId: durableTask.id, repo: resolvedRepo, profile: resolvedProfileName, model: resolvedModel, aiCredits: telemetry.usage.aiCredits, telemetry, error: message, createdAt, finishedAt: new Date().toISOString() });
        throw error;
      }
    },
  );

  server.registerTool(
    "approve_worker_budget",
    {
      description: "Increase the persisted AI-credit cap for the latest worker in a task. Call only after an explicit user budget decision has been resolved.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        sessionId: z.string().min(1).describe("Exact worker session whose budget is being increased. V4.4 never guesses the latest lane."),
        newMaxAiCredits: z.number().min(30).max(500),
        decisionId: z.string().min(1).describe("Resolved budget decision id proving that the user approved the increase."),
      }),
    },
    async ({ workspace, taskId, sessionId, newMaxAiCredits, decisionId }) => {
      const sprint = await loadSprint(workspace);
      const decision = sprint?.pendingDecisions?.find((d) => d.id === decisionId);
      if (!decision || decision.status !== "resolved" || decision.taskId !== taskId || decision.resolutionCode !== "increase_budget") {
        throw new Error("approve_worker_budget requires a resolved decision for this task with resolutionCode='increase_budget'.");
      }
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      if (!task.workerSessions.includes(sessionId)) throw new Error(`Session ${sessionId} does not belong to task ${taskId}.`);
      if (decision.sourceWorkerSessionId && decision.sourceWorkerSessionId !== sessionId) {
        throw new Error(`Budget decision ${decisionId} belongs to ${decision.sourceWorkerSessionId}, not ${sessionId}.`);
      }
      const workers = await listWorkers(workspace);
      const worker = workers.find((w) => w.sessionId === sessionId);
      if (!worker) throw new Error(`Worker ${sessionId} not found.`);
      const expensiveImplementation =
        (worker.role === "implementation" || worker.role === "reviewer") &&
        ["default", "deep", "fallback", "explicit"].includes(worker.profile || "explicit");
      if (expensiveImplementation) {
        if (decision.category !== "escalation" || decision.requiresFreshUserReply !== true || decision.freshUserReplyConfirmed !== true) {
          throw new Error("Increasing an expensive implementation session requires a fresh-user escalation decision. Do not self-authorize from an earlier/general instruction.");
        }
      } else if (decision.category !== "budget" && decision.category !== "validation") {
        throw new Error("Low-cost budget increases require a budget/validation decision.");
      }
      const current = worker.maxAiCredits ?? 30;
      if (newMaxAiCredits <= current) throw new Error(`New budget must be greater than current cap ${current}.`);
      const updated = { ...worker, maxAiCredits: newMaxAiCredits, updatedAt: new Date().toISOString() };
      await upsertWorker(workspace, updated);
      await updateTask({ workspace, id: taskId, status: "active", blockedReason: null });
      return textResult({ taskId, sessionId, previousMaxAiCredits: current, maxAiCredits: newMaxAiCredits });
    },
  );

  server.registerTool(
    "rollover_worker",
    {
      description: "Retire the current Copilot session context and continue the SAME durable task in a fresh session with a compact handoff. decisionId may be omitted for a SAME-TASK cheap rollover envelope or for a default lane covered by an active PLAN-scoped premium execution envelope.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().min(1),
        sourceSessionId: z.string().min(1).describe("Exact worker lane/session to roll over. Required so a task containing multiple roles cannot accidentally roll over the wrong lane."),
        decisionId: z.string().min(1).optional().describe("Resolved rollover decision. May be omitted only when an active cheap rolloverAuthorization OR PLAN-scoped premiumExecutionAuthorization covers this exact task/lane."),
        message: z.string().min(1).describe("The focused work to continue after rollover. Do not repeat the entire old prompt."),
        profile: z.string().optional().describe("Optional same-or-cheaper profile for the fresh session. Defaults to the prior worker profile/model."),
        reason: z.string().optional().describe("Short human-readable reason for the rollover."),
      }),
    },
    async ({ workspace, taskId, sourceSessionId, decisionId, message, profile, reason }) => {
      const sprint = await loadSprint(workspace);
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      if (!task.workerSessions.includes(sourceSessionId)) {
        throw new Error(`sourceSessionId ${sourceSessionId} does not belong to task ${taskId}.`);
      }
      const previousSessionId = sourceSessionId;
      const workers = await listWorkers(workspace);
      const prior = workers.find((w) => w.sessionId === previousSessionId);
      if (!prior) throw new Error(`Worker ${previousSessionId} not found.`);
      if (prior.role === "planner" || prior.profile === "premium_probe") {
        throw new Error("Premium probes are bounded one-shot planning sessions and cannot be rolled over. Use the persisted PLAN-* result or request a new probe against a newer source pack.");
      }
      if (prior.status === "running" && prior.ownerInstanceId === MCP_INSTANCE_ID) {
        throw new Error(`Worker ${previousSessionId} is still running in this MCP instance. Wait/abort that turn before rolling over context.`);
      }

      const workerRole: "scout" | "validator" | "writer" | "implementation" | "reviewer" = prior.role || (prior.profile === "scout" ? "scout" : prior.profile === "validator" ? "validator" : prior.profile === "writer" ? "writer" : "implementation");
      const priorIsExpensiveImplementation =
        (workerRole === "implementation" || workerRole === "reviewer") &&
        ["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit");
      const isCheapImplementation =
        (workerRole === "implementation" || workerRole === "reviewer") &&
        prior.profile === "cheap";
      const isDefaultImplementation =
        (workerRole === "implementation" || workerRole === "reviewer") &&
        prior.profile === "default";

      let decision: any = null;
      let authorizationUsed = false;
      let premiumAuthorizationUsed = false;
      let rolloverAuthorizationStatus: any = null;
      let premiumAuthorizationStatus: any = null;
      if (decisionId) {
        decision = sprint?.pendingDecisions?.find((d) => d.id === decisionId);
        if (!decision || decision.status !== "resolved" || decision.taskId !== taskId || decision.resolutionCode !== "rollover") {
          throw new Error("rollover_worker decisionId must reference a resolved decision for this task with resolutionCode='rollover'.");
        }
        if (decision.sourceWorkerSessionId && decision.sourceWorkerSessionId !== sourceSessionId) {
          throw new Error(`Rollover decision ${decisionId} belongs to ${decision.sourceWorkerSessionId}, not ${sourceSessionId}.`);
        }
      } else {
        if (isCheapImplementation) {
          rolloverAuthorizationStatus = await cheapRolloverAuthorizationStatus(workspace, task);
          if (!rolloverAuthorizationStatus.allowed) {
            throw new Error(`Cheap rollover preauthorization is unavailable: ${rolloverAuthorizationStatus.reason}. Ask the user for a new budget decision or stop.`);
          }
          authorizationUsed = true;
        } else if (isDefaultImplementation) {
          const currentPlan = task.latestPremiumProbePackId ? await loadPremiumProbePack(workspace, task.latestPremiumProbePackId) : null;
          premiumAuthorizationStatus = await premiumExecutionAuthorizationStatus(workspace, task, currentPlan);
          if (!premiumAuthorizationStatus.allowed) {
            throw new Error(`Default rollover envelope is unavailable: ${premiumAuthorizationStatus.reason}. Ask for a fresh escalation decision or stop.`);
          }
          if (prior.planId && currentPlan?.id !== prior.planId) {
            throw new Error(`Default rollover cannot cross PLAN boundary: prior=${prior.planId}, current=${currentPlan?.id || "none"}.`);
          }
          premiumAuthorizationUsed = true;
        } else {
          throw new Error("Omitting decisionId is allowed only for a cheap rollover envelope or a default PLAN-scoped premium execution envelope.");
        }
      }

      if (priorIsExpensiveImplementation) {
        if (!premiumAuthorizationUsed) {
          if (!decision || decision.category !== "escalation" || decision.requiresFreshUserReply !== true || decision.freshUserReplyConfirmed !== true) {
            throw new Error("Expensive rollover requires a fresh-user escalation decision unless an active PLAN-scoped premium execution envelope covers this default lane.");
          }
          if (Date.parse(decision.createdAt || "") <= Date.parse(prior.updatedAt || "")) {
            throw new Error(`Rollover decision ${decision.id} predates the latest expensive worker result. Present that result to the user and ask again, or use an already-approved PLAN-scoped premium envelope.`);
          }
        }
      } else if (decision && decision.category !== "budget" && decision.category !== "validation") {
        throw new Error("Low-cost rollover requires a budget/validation decision; expensive implementation rollover requires an escalation decision.");
      }
      const rank: Record<string, number> = { scout: -1, validator: -1, writer: -1, cheap: 0, default: 1, deep: 2, fallback: 2, explicit: 2 };
      const priorProfile = prior.profile || "explicit";
      const targetProfile = profile || (priorProfile !== "explicit" ? priorProfile : "explicit");

      let resolvedProfileName = targetProfile;
      let resolvedModel: string;
      let resolvedMaxAiCredits: number;
      let resolvedTargetAiCredits: number | null = workerRole === "scout"
        ? Math.max(1, prior.targetAiCredits ?? 12)
        : workerRole === "validator"
          ? Math.max(1, prior.targetAiCredits ?? 8)
          : workerRole === "writer"
            ? Math.max(1, prior.targetAiCredits ?? 6)
            : Math.max(1, prior.targetAiCredits ?? (targetProfile === "cheap" ? 12 : targetProfile === "default" ? 14 : targetProfile === "deep" ? 18 : 14));
      if (targetProfile === "explicit") {
        resolvedModel = prior.model;
        resolvedMaxAiCredits = 30;
      } else {
        if ((rank[targetProfile] ?? 99) > (rank[priorProfile] ?? 99)) {
          throw new Error(`rollover_worker only allows the same or a cheaper profile. Requested ${targetProfile} from ${priorProfile}; use a separate explicit escalation decision for a more expensive model.`);
        }
        const resolved = await resolveModelProfile(targetProfile);
        resolvedModel = resolved.model;
        resolvedMaxAiCredits = Math.max(30, resolved.maxAiCredits ?? 30);
        if (workerRole === "scout") resolvedTargetAiCredits = Math.max(1, resolved.targetAiCredits ?? prior.targetAiCredits ?? 12);
        if (workerRole === "validator") resolvedTargetAiCredits = Math.max(1, resolved.targetAiCredits ?? prior.targetAiCredits ?? 8);
        if (workerRole === "writer") resolvedTargetAiCredits = Math.max(1, resolved.targetAiCredits ?? prior.targetAiCredits ?? 6);
        if (workerRole === "implementation" || workerRole === "reviewer") {
          resolvedTargetAiCredits = Math.max(1, resolved.targetAiCredits ?? prior.targetAiCredits ?? (targetProfile === "cheap" ? 12 : targetProfile === "default" ? 14 : targetProfile === "deep" ? 18 : 14));
        }
      }

      const resolvedRepo = resolveRepoPath(prior.repo || task.repo || undefined);
      const attachedReadRoots = await effectiveReadRoots(task, prior.readRoots || []);
      const automaticPackContext = await durablePackContext(workspace, taskId, message, { includeLatest: true, maxEach: 6000 });
      const taskRuns = (await listRuns(workspace)).filter((run) => run.taskId === taskId);
      const recommendation = recommendRollover(taskRuns, previousSessionId, Math.max(30, prior.maxAiCredits ?? 30), {
        role: workerRole,
        targetAiCredits: prior.targetAiCredits ?? null,
      });
      const usageSummary = aggregateRunTelemetry(taskRuns.slice(-6));

      const sprintConstraints = sprint?.constraints || [];
      const sprintPreferences = sprint?.preferences || [];
      const taskConstraints = task.constraints || [];
      const approvedScopeChanges = task.approvedScopeChanges || [];
      const baseline = task.baselineSnapshotId || null;

      const newSessionId = `${workerRole === "scout" ? "scout" : workerRole === "validator" ? "validator" : workerRole === "writer" ? "writer" : "worker"}-${randomUUID()}`;
      const runId = `run-${randomUUID()}`;
      const createdAt = new Date().toISOString();

      if (premiumAuthorizationUsed && task.premiumExecutionAuthorization) {
        const updatedTask = await updateTask({
          workspace,
          id: taskId,
          premiumExecutionAuthorization: {
            ...task.premiumExecutionAuthorization,
            consumedLanes: Math.max(
              Number(task.premiumExecutionAuthorization.consumedLanes || 0) + 1,
              Number(premiumAuthorizationStatus?.consumedLanes || 0) + 1,
            ),
          },
        });
        task.premiumExecutionAuthorization = updatedTask.premiumExecutionAuthorization;
      }

      let rolloverPluginIds = [...(prior.plugins || [])];
      if ((workerRole === "implementation" || workerRole === "reviewer") && await loadCodeProfile(workspace || currentProjectContext().workspace) && !rolloverPluginIds.includes("repo-style")) {
        rolloverPluginIds.push("repo-style");
      }
      const rolloverPlugins = await pluginContext(workspace, rolloverPluginIds);

      const copilot = await getClient();
      const rolloverCapability = workerSessionTools(workerRole, resolvedRepo, prior.allowedPaths || [], (prior.validatorCapabilities || []) as ValidatorCapability[], prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"), attachedReadRoots);
      const session = await copilot.createSession({
        sessionId: newSessionId,
        model: resolvedModel,
        workingDirectory: resolvedRepo,
        streaming: true,
        tools: rolloverCapability.tools,
        availableTools: rolloverCapability.availableTools,
        sessionLimits: { maxAiCredits: resolvedMaxAiCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });

      await upsertWorker(workspace, {
        sessionId: newSessionId,
        taskId,
        repo: resolvedRepo,
        role: workerRole,
        profile: resolvedProfileName,
        model: resolvedModel,
        maxAiCredits: resolvedMaxAiCredits,
        targetAiCredits: resolvedTargetAiCredits,
        allowedPaths: prior.allowedPaths || [],
        validatorCapabilities: prior.validatorCapabilities || [],
        plugins: rolloverPlugins.ids,
        readRoots: attachedReadRoots.map((r) => r.path),
        allowShell: prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"),
        planId: prior.planId || null,
        planSliceKey: prior.planSliceKey || null,
        escalationContract: prior.escalationContract || null,
        status: "running",
        createdAt,
        updatedAt: createdAt,
        lastCredits: 0,
        lastRunId: runId,
        ownerInstanceId: MCP_INSTANCE_ID,
        rolloverFromSessionId: previousSessionId,
        rolloverReason: reason?.trim() || recommendation.reasons.join(" "),
      });
      await updateTask({ workspace, id: taskId, workerSessionId: newSessionId, status: "active", blockedReason: null });

      const usageBefore = await safeUsageSnapshot(session);
      const telemetryCollector = attachTurnTelemetry(session);

      const rolloverPolicy = workerRole === "scout" ? SCOUT_POLICY : workerRole === "validator" ? VALIDATOR_POLICY : workerRole === "writer" ? WRITER_POLICY : WORKER_POLICY;
      const prompt = `${rolloverPolicy}

ROLLOVER HANDOFF
This is a FRESH Copilot session for the SAME durable task. Do not redo broad onboarding or repeat completed documentation/research unless the repository state contradicts the handoff.

TASK ID: ${task.id}
TASK GOAL:
${task.goal}

ACCEPTANCE CRITERIA:
${task.acceptanceCriteria.length ? task.acceptanceCriteria.map((x) => `- ${x}`).join("\n") : "- Complete the durable task goal."}

SPRINT CONSTRAINTS:
${sprintConstraints.length ? sprintConstraints.map((x) => `- ${x}`).join("\n") : "- None."}

TASK CONSTRAINTS:
${taskConstraints.length ? taskConstraints.map((x) => `- ${x}`).join("\n") : "- None."}

STRUCTURED EXECUTION POLICY:
${task.executionPolicy ? JSON.stringify(task.executionPolicy, null, 2) : "- Not set."}
runTests/runBuild govern execution only; they do not disable editing. Respect editProduction/editTests independently.

SPRINT PREFERENCES:
${sprintPreferences.length ? sprintPreferences.map((x) => `- ${x}`).join("\n") : "- None."}

APPROVED SCOPE CHANGES:
${approvedScopeChanges.length ? approvedScopeChanges.map((x) => `- ${x}`).join("\n") : "- None."}

ENGINEERING PLUGINS:
${rolloverPlugins.text || "- None."}

READ-ONLY SUPPORT ROOTS:
${describeReadRoots(attachedReadRoots)}
${attachedReadRoots.length ? "Use context_read for these supporting sources; they are never edit targets." : ""}

DURABLE EVIDENCE / VALIDATION PACKS:
${automaticPackContext}
The pack contents above are attached automatically. Do not spend this fresh context claiming an EVID/VALID/PLAN id is unavailable; continue from it and inspect only the delta.
${workerRole === "scout" ? "SCOUT ROLLOVER MODE: prior evidence is the starting point. Re-investigate only facts invalidated by new changes or the focused follow-up; do not repeat broad archaeology." : ""}
${workerRole === "validator" ? "VALIDATOR ROLLOVER MODE (V4.5): prior VALIDATION_PACK is established delta evidence. Re-run the concrete failing/changed checks first; do not repeat an unchanged broad suite unless focused evidence invalidates it." : ""}

EXPENSIVE ESCALATION CONTRACT:
${prior.escalationContract ? JSON.stringify(prior.escalationContract, null, 2) : "- None."}
Shell access: ${prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit") ? "enabled" : "disabled; deterministic commands/tests belong to Validator"}

REPOSITORY BASELINE:
${baseline ? baseline : "None recorded."}

PREVIOUS SESSION:
${previousSessionId}
Previous result:
${clip(task.latestResult || "(no previous result)", 4500)}

RECENT USAGE / ROLLOVER SIGNAL:
${clip(JSON.stringify({
  recommendation,
  recentTaskTotals: usageSummary.totals,
}, null, 2), 3500)}

ROLLOVER RULES:
- Continue from the repository's CURRENT state.
- Use CodeGraph first for unknown structural discovery.
- Do not re-read everything from the previous session.
- Re-check only evidence needed for the focused follow-up.
- Preserve the same durable task scope and constraints.

FOCUSED FOLLOW-UP:
${message}`;

      try {
        const response = await sendWorkerTurn(session, prompt, {
          telemetry: telemetryCollector,
          expensiveImplementation: (workerRole === "implementation" || workerRole === "reviewer") &&
            ["default", "deep", "fallback", "explicit"].includes(resolvedProfileName),
          cheapImplementation: (workerRole === "implementation" || workerRole === "reviewer") && resolvedProfileName === "cheap",
          usageBaselineNanoAiu: usageBefore.totalNanoAiu,
          profile: resolvedProfileName,
        });
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = telemetryCollector.finish(usageBefore, usageAfter);
        const aiCredits = telemetry.usage.aiCredits;
        const answer = clip(
          response?.data?.content ?? null,
          workerRole === "scout" ? SCOUT_OUTPUT_MAX_CHARS : workerRole === "validator" ? 14000 : 12000,
        );
        const scoutEvidence = workerRole === "scout"
          ? await saveEvidencePack(workspace, {
              taskId,
              sessionId: newSessionId,
              model: resolvedModel,
              profile: resolvedProfileName,
              content: answer,
              usage: compactTelemetry(telemetry),
              recommendedAction: parseScoutRoutingDecision(answer),
              coordinationRisk: parseScoutCoordinationRisk(answer, COORDINATION_PLANNER_THRESHOLD),
            })
          : null;
        const priorValidationForRollover = workerRole === "validator"
          ? await latestValidationPackForTask(workspace, taskId)
          : null;
        const rolloverValidationFailure = workerRole === "validator" ? parseValidationFailure(answer) : null;
        const rolloverValidationDecomposition = workerRole === "validator" ? parseValidationDecomposition(answer) : null;
        const rolloverPriorRuns = rolloverValidationFailure ? await listRuns(workspace) : [];
        const rolloverRepeatedFailureCount = rolloverValidationFailure
          ? rolloverPriorRuns.filter((run) =>
              run.taskId === taskId &&
              (run.validationFailure?.fingerprint || run.failure?.fingerprint) === rolloverValidationFailure.fingerprint
            ).length
          : 0;
        const validationPack = workerRole === "validator"
          ? await saveValidationPack(workspace, {
              taskId,
              sessionId: newSessionId,
              model: resolvedModel,
              profile: resolvedProfileName,
              content: answer,
              usage: compactTelemetry(telemetry),
              recommendedAction: parseValidationDecision(answer),
              failure: rolloverValidationFailure,
              decomposition: rolloverValidationDecomposition,
              repeatedFailureCount: rolloverRepeatedFailureCount,
              priorValidationPackId: priorValidationForRollover?.id || null,
            })
          : null;
        const cheapGovernorTriggered = /^CHEAP_TURN_GOVERNOR_HANDOFF\b/.test(answer);
        const needsApproval = /\bNEEDS_APPROVAL\b/.test(answer);
        const pendingDecision = needsApproval
          ? await persistApprovalDecision(workspace, taskId, newSessionId, answer)
          : null;

        await upsertWorker(workspace, {
          sessionId: newSessionId,
          taskId,
          repo: resolvedRepo,
          role: workerRole,
          profile: resolvedProfileName,
          model: resolvedModel,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: resolvedTargetAiCredits,
          allowedPaths: prior.allowedPaths || [],
          validatorCapabilities: prior.validatorCapabilities || [],
          plugins: rolloverPlugins.ids,
          readRoots: attachedReadRoots.map((r) => r.path),
          allowShell: prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"),
          planId: prior.planId || null,
          planSliceKey: prior.planSliceKey || null,
          escalationContract: prior.escalationContract || null,
          status: "completed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
          rolloverFromSessionId: previousSessionId,
          rolloverReason: reason?.trim() || recommendation.reasons.join(" "),
        });
        await updateTask({
          workspace,
          id: taskId,
          status: needsApproval
          ? "blocked"
          : workerRole === "writer" && task.workKind === "documentation"
            ? "completed"
            : "active",
          blockedReason: needsApproval ? "Worker requested explicit scope approval. Review its NEEDS_APPROVAL report with the user." : null,
          latestResult: workerRole === "scout" && scoutEvidence
            ? `Scout evidence pack ${scoutEvidence.id} ready.`
            : workerRole === "validator" && validationPack
              ? `Validation pack ${validationPack.id} ready.`
              : answer,
          latestCredits: aiCredits,
          workerSessionId: newSessionId,
          latestEvidencePackId: scoutEvidence?.id,
          latestValidationPackId: validationPack?.id,
        });
        await saveRun(workspace, {
          runId,
          kind: workerRole === "scout" ? "worker.scout.rollover" : workerRole === "validator" ? "worker.validator.rollover" : workerRole === "writer" ? "worker.writer.rollover" : "worker.rollover",
          taskId,
          sessionId: newSessionId,
          rolloverFromSessionId: previousSessionId,
          decisionId: decisionId || null,
          rolloverAuthorizationUsed: authorizationUsed,
          rolloverAuthorizationDecisionId: authorizationUsed ? task.rolloverAuthorization?.decisionId || null : null,
          premiumExecutionAuthorizationUsed: premiumAuthorizationUsed,
          premiumExecutionAuthorizationDecisionId: premiumAuthorizationUsed ? task.premiumExecutionAuthorization?.decisionId || null : null,
          planId: prior.planId || null,
          planSliceKey: prior.planSliceKey || null,
          repo: resolvedRepo,
          role: workerRole,
          profile: resolvedProfileName,
          model: resolvedModel,
          aiCredits,
          telemetry,
          rolloverRecommendation: recommendation,
          cheapGovernorTriggered,
          needsApproval,
          pendingDecisionId: pendingDecision?.id || null,
          validationFailure: rolloverValidationFailure,
          validationDecomposition: rolloverValidationDecomposition,
          repeatedFailureCount: rolloverRepeatedFailureCount,
          priorValidationPackId: priorValidationForRollover?.id || null,
          answer,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        if (authorizationUsed && task.rolloverAuthorization) {
          await updateTask({
            workspace,
            id: taskId,
            rolloverAuthorization: {
              ...task.rolloverAuthorization,
              consumedRollovers: Math.max(
                Number(task.rolloverAuthorization.consumedRollovers || 0) + 1,
                Number(rolloverAuthorizationStatus?.consumedRollovers || 0) + 1,
              ),
            },
          });
        }
        return textResult({
          taskId,
          sessionId: newSessionId,
          rolloverFromSessionId: previousSessionId,
          runId,
          profile: resolvedProfileName,
          model: resolvedModel,
          maxAiCredits: resolvedMaxAiCredits,
          validationPackId: validationPack?.id || null,
          aiCredits,
          usage: compactTelemetry(telemetry),
          rolloverRecommendation: recommendation,
          cheapGovernorTriggered,
          needsApproval,
          pendingDecision,
          rolloverAuthorizationUsed: authorizationUsed,
          rolloverAuthorizationStatus: authorizationUsed ? rolloverAuthorizationStatus : null,
          result: answer,
        });
      } catch (error) {
        const messageText = error instanceof Error ? error.message : String(error);
        const usageAfter = await safeUsageSnapshot(session);
        const telemetry = telemetryCollector.finish(usageBefore, usageAfter);
        await upsertWorker(workspace, {
          sessionId: newSessionId,
          taskId,
          repo: resolvedRepo,
          role: workerRole,
          profile: resolvedProfileName,
          model: resolvedModel,
          maxAiCredits: resolvedMaxAiCredits,
          targetAiCredits: resolvedTargetAiCredits,
          allowedPaths: prior.allowedPaths || [],
          validatorCapabilities: prior.validatorCapabilities || [],
          plugins: rolloverPlugins.ids,
          readRoots: attachedReadRoots.map((r) => r.path),
          allowShell: prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"),
          escalationContract: prior.escalationContract || null,
          status: "failed",
          createdAt,
          updatedAt: new Date().toISOString(),
          lastCredits: telemetry.usage.aiCredits,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
          rolloverFromSessionId: previousSessionId,
          rolloverReason: reason?.trim() || recommendation.reasons.join(" "),
        });
        await updateTask({
          workspace,
          id: taskId,
          status: "active",
          latestResult: `Rollover worker failed: ${messageText}`,
          latestCredits: telemetry.usage.aiCredits,
          workerSessionId: newSessionId,
        });
        await saveRun(workspace, {
          runId,
          kind: workerRole === "scout" ? "worker.scout.rollover" : workerRole === "validator" ? "worker.validator.rollover" : workerRole === "writer" ? "worker.writer.rollover" : "worker.rollover",
          taskId,
          sessionId: newSessionId,
          rolloverFromSessionId: previousSessionId,
          decisionId: decisionId || null,
          rolloverAuthorizationUsed: authorizationUsed,
          rolloverAuthorizationDecisionId: authorizationUsed ? task.rolloverAuthorization?.decisionId || null : null,
          premiumExecutionAuthorizationUsed: premiumAuthorizationUsed,
          premiumExecutionAuthorizationDecisionId: premiumAuthorizationUsed ? task.premiumExecutionAuthorization?.decisionId || null : null,
          planId: prior.planId || null,
          planSliceKey: prior.planSliceKey || null,
          repo: resolvedRepo,
          role: workerRole,
          profile: resolvedProfileName,
          model: resolvedModel,
          aiCredits: telemetry.usage.aiCredits,
          telemetry,
          rolloverRecommendation: recommendation,
          error: messageText,
          createdAt,
          finishedAt: new Date().toISOString(),
        });
        throw error;
      }
    },
  );

  server.registerTool(
    "continue_worker",
    {
      description: "Resume the same Copilot worker/session for the same task lane. Prefer this after a test failure, new log/evidence, or a targeted correction instead of spawning a fresh worker.",
      inputSchema: z.object({
        workspace: workspaceField,
        sessionId: z.string().optional().describe("Worker session id. Omit when taskId is supplied; the latest worker for that task is resolved automatically."),
        repo: z.string().optional().describe("Omit to reuse the persisted worker repo/current launch repo. '~/' is expanded safely."),
        taskId: z.string().optional().describe("Task id. Can be used instead of sessionId only when the task has exactly one worker lane; otherwise provide sessionId explicitly."),
        message: z.string().min(1),
        maxAiCredits: z.number().min(30).max(500).optional().describe("Optional lower/equal SDK cap only. Copilot sessions require >=30; scout soft targets are stored separately."),
      }),
    },
    async ({ workspace, sessionId, repo, taskId, message, maxAiCredits }) => {
      const runId = `run-${randomUUID()}`;
      const turnStartedAt = new Date().toISOString();
      const workers = await listWorkers(workspace);
      let resolvedSessionId = sessionId;
      if (!resolvedSessionId && taskId) {
        const task = await loadTask(workspace, taskId);
        if (!task) throw new Error(`Unknown task ${taskId}`);
        if (task.workerSessions.length === 1) {
          resolvedSessionId = task.workerSessions[0];
        } else if (task.workerSessions.length > 1) {
          const candidates = task.workerSessions
            .map((id) => workers.find((w) => w.sessionId === id))
            .filter(Boolean)
            .map((w) => `${w!.sessionId} [${w!.role || "implementation"}/${w!.profile || "explicit"}]`);
          throw new Error(`Task ${taskId} has multiple worker lanes. V4.4 will not guess the continuation target. Provide sessionId explicitly. Candidates: ${candidates.join(", ")}`);
        }
      }
      if (!resolvedSessionId) {
        const projectRepo = resolveRepoPath(repo);
        const candidates = workers.filter((w) => path.normalize(w.repo) === projectRepo);
        if (candidates.length === 1) resolvedSessionId = candidates[0].sessionId;
      }
      if (!resolvedSessionId) throw new Error("continue_worker requires sessionId or taskId unless exactly one worker exists for the current repo. Use sprint_context/worker_registry rather than guessing.");
      const prior = workers.find((w) => w.sessionId === resolvedSessionId);
      if (!prior) throw new Error(`Unknown worker session ${resolvedSessionId}`);
      if (prior.role === "planner" || prior.profile === "premium_probe") {
        throw new Error("Premium probes are one-shot and cannot be continued. Reuse the persisted PLAN-* result, or request a new probe only after the source validation/evidence pack changes.");
      }
      if (prior.status === "running" && prior.ownerInstanceId === MCP_INSTANCE_ID) {
        throw new Error(`Worker ${resolvedSessionId} is still running in the current MCP instance. Do not start or continue another worker because of a client timeout. Use worker_status/worker_registry and wait for this lane to finish.`);
      }
      const staleRunningWorker = prior.status === "running" && prior.ownerInstanceId !== MCP_INSTANCE_ID;
      const workerRole: "scout" | "validator" | "writer" | "implementation" | "reviewer" = prior.role || (prior.profile === "scout" ? "scout" : prior.profile === "validator" ? "validator" : prior.profile === "writer" ? "writer" : "implementation");
      const durableTaskId = taskId || prior.taskId || undefined;
      const resolvedRepo = resolveRepoPath(repo || prior.repo);
      const persistedBudget = Math.max(30, prior.maxAiCredits ?? 30);
      if (maxAiCredits !== undefined && maxAiCredits > persistedBudget) {
        throw new Error(`Cannot increase worker budget from ${persistedBudget} to ${maxAiCredits} inside continue_worker. Ask the user first, resolve the budget decision, then call approve_worker_budget.`);
      }
      const resolvedContinueCredits = maxAiCredits ?? persistedBudget;
      const durableTask = durableTaskId ? await loadTask(workspace, durableTaskId) : null;
      const attachedReadRoots = await effectiveReadRoots(durableTask, prior.readRoots || []);
      const automaticPackContext = await durablePackContext(workspace, durableTaskId, message, { includeLatest: true, maxEach: 6000 });
      const sprint = await loadSprint(workspace);
      const sprintConstraints = sprint?.constraints || [];
      const sprintPreferences = sprint?.preferences || [];
      const taskConstraints = durableTask?.constraints || [];
      const approvedScopeChanges = durableTask?.approvedScopeChanges || [];
      const baseline = durableTask?.baselineSnapshotId || null;

      const copilot = await getClient();
      let activeSessionId = resolvedSessionId;
      let recoveredFromSessionId: string | null = null;
      let session;
      try {
        const capability = workerSessionTools(workerRole, resolvedRepo, prior.allowedPaths || [], (prior.validatorCapabilities || []) as ValidatorCapability[], prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"), attachedReadRoots);
        session = await copilot.resumeSession(resolvedSessionId, {
          workingDirectory: resolvedRepo,
          streaming: true,
          tools: capability.tools,
          availableTools: capability.availableTools,
          sessionLimits: { maxAiCredits: resolvedContinueCredits },
          onPermissionRequest: async () => ({ kind: "approve-once" }),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const looksMissing = /unknown|not found|missing|does not exist|no such session/i.test(message);
        if (!looksMissing || !durableTaskId || !durableTask) throw error;

        let recoveryModel = prior.model;
        if (!recoveryModel || recoveryModel === "unknown") {
          if (prior.profile && prior.profile !== "explicit") {
            recoveryModel = (await resolveModelProfile(prior.profile)).model;
          } else {
            recoveryModel = (await resolveModelProfile("default")).model;
          }
        }

        recoveredFromSessionId = resolvedSessionId;
        activeSessionId = `${workerRole === "scout" ? "scout" : workerRole === "validator" ? "validator" : workerRole === "writer" ? "writer" : "worker"}-${randomUUID()}`;
        const recoveryCapability = workerSessionTools(workerRole, resolvedRepo, prior.allowedPaths || [], (prior.validatorCapabilities || []) as ValidatorCapability[], prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"), attachedReadRoots);
        session = await copilot.createSession({
          sessionId: activeSessionId,
          model: recoveryModel,
          workingDirectory: resolvedRepo,
          streaming: true,
          tools: recoveryCapability.tools,
          availableTools: recoveryCapability.availableTools,
          sessionLimits: { maxAiCredits: resolvedContinueCredits },
          onPermissionRequest: async () => ({ kind: "approve-once" }),
        });

        await upsertWorker(workspace, {
          ...prior,
          status: "paused",
          updatedAt: new Date().toISOString(),
          lastRunId: runId,
        });
        await upsertWorker(workspace, {
          sessionId: activeSessionId,
          taskId: durableTaskId,
          repo: resolvedRepo,
          role: workerRole,
          profile: prior.profile ?? null,
          model: recoveryModel,
          maxAiCredits: resolvedContinueCredits,
          targetAiCredits: prior.targetAiCredits ?? null,
          allowedPaths: prior.allowedPaths || [],
          validatorCapabilities: prior.validatorCapabilities || [],
          plugins: prior.plugins || [],
          readRoots: attachedReadRoots.map((r) => r.path),
          allowShell: prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"),
          escalationContract: prior.escalationContract || null,
          status: "running",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastCredits: 0,
          lastRunId: runId,
          ownerInstanceId: MCP_INSTANCE_ID,
        });
        await updateTask({ workspace, id: durableTaskId, workerSessionId: activeSessionId, status: "active", blockedReason: null });
      }

      if (durableTaskId) await updateTask({ workspace, id: durableTaskId, status: "active", blockedReason: null });
      const usageBefore = await safeUsageSnapshot(session);
      const usedBeforeCredits = usageBefore.totalNanoAiu / 1e9;

      if (durableTaskId && prior.targetAiCredits && prior.targetAiCredits > 0) {
        const targetAiCredits = Math.max(1, prior.targetAiCredits);
        const validatorAuthorization = workerRole === "validator" && durableTask
          ? await validationAuthorizationStatus(workspace, durableTask, prior.validatorCapabilities || [])
          : null;
        const approvedExtraTurn =
          Boolean(validatorAuthorization?.allowed) ||
          hasFreshLowCostContinuationApproval(
            sprint,
            activeSessionId,
            prior.updatedAt,
            workerRole,
          );
        if (usedBeforeCredits >= targetAiCredits && !approvedExtraTurn) {
          const preauthorizedRollover =
            workerRole === "implementation" &&
            prior.profile === "cheap" &&
            durableTask
              ? await cheapRolloverAuthorizationStatus(workspace, durableTask)
              : null;
          const currentPremiumPlan = durableTask?.latestPremiumProbePackId
            ? await loadPremiumProbePack(workspace, durableTask.latestPremiumProbePackId)
            : null;
          const preauthorizedPremiumRollover =
            workerRole === "implementation" &&
            prior.profile === "default" &&
            durableTask
              ? await premiumExecutionAuthorizationStatus(workspace, durableTask, currentPremiumPlan)
              : null;

          if (preauthorizedRollover?.allowed) {
            await updateTask({
              workspace,
              id: durableTaskId,
              status: "blocked",
              blockedReason: `Cheap implementation soft target reached: ${usedBeforeCredits.toFixed(2)} / ${targetAiCredits.toFixed(2)} credits. A fresh cheap rollover is already authorized; no additional model call or user decision is needed.`,
            });
            return textResult({
              taskId: durableTaskId,
              sessionId: activeSessionId,
              role: workerRole,
              profile: prior.profile,
              model: prior.model,
              aiCredits: 0,
              sessionAiCreditsTotal: usedBeforeCredits,
              targetAiCredits,
              softTargetExceeded: true,
              needsAuthorizedRollover: true,
              rolloverAuthorization: preauthorizedRollover,
              pendingDecision: null,
              guidance: "No model call was made. Call rollover_worker on this exact session WITHOUT decisionId, preserving the SAME durable task and profile=cheap. The preauthorization envelope does not permit default/deep or a budget increase.",
            });
          }

          if (preauthorizedPremiumRollover?.allowed) {
            await updateTask({
              workspace,
              id: durableTaskId,
              status: "blocked",
              blockedReason: `Default implementation soft target reached: ${usedBeforeCredits.toFixed(2)} / ${targetAiCredits.toFixed(2)} credits. A fresh default rollover is already authorized by PLAN-scoped premium envelope.`,
            });
            return textResult({
              taskId: durableTaskId,
              sessionId: activeSessionId,
              role: workerRole,
              profile: prior.profile,
              model: prior.model,
              aiCredits: 0,
              sessionAiCreditsTotal: usedBeforeCredits,
              targetAiCredits,
              softTargetExceeded: true,
              needsAuthorizedPremiumRollover: true,
              premiumExecutionAuthorization: preauthorizedPremiumRollover,
              pendingDecision: null,
              guidance: "No model call was made. Call rollover_worker on this exact default session WITHOUT decisionId. The PLAN-scoped premium envelope authorizes a fresh default context, not a cap increase or new scope.",
            });
          }

          if (workerRole === "implementation" && prior.profile === "default") {
            const pendingDecision = await persistBudgetDecision(
              workspace,
              durableTaskId,
              activeSessionId,
              usedBeforeCredits,
              resolvedContinueCredits,
            );
            await updateTask({
              workspace,
              id: durableTaskId,
              status: "blocked",
              blockedReason: `Default implementation soft target reached: ${usedBeforeCredits.toFixed(2)} / ${targetAiCredits.toFixed(2)} credits. Fresh escalation approval is required without an active premium envelope.`,
            });
            return textResult({
              taskId: durableTaskId,
              sessionId: activeSessionId,
              role: workerRole,
              profile: prior.profile,
              model: prior.model,
              aiCredits: 0,
              sessionAiCreditsTotal: usedBeforeCredits,
              targetAiCredits,
              softTargetExceeded: true,
              needsBudgetApproval: true,
              pendingDecision,
              guidance: "No model call was made. For another default context, approve ROLLOVER once or explicitly authorize a bounded PLAN-scoped premium envelope. Do not use low-cost continuation approval for Sonnet.",
            });
          }

          const pendingDecision = await persistLowCostTargetDecision(
            workspace,
            durableTaskId,
            activeSessionId,
            workerRole,
            usedBeforeCredits,
            targetAiCredits,
          );
          await updateTask({
            workspace,
            id: durableTaskId,
            status: "blocked",
            blockedReason: `${workerRole === "scout" ? "Scout" : workerRole === "validator" ? "Validator" : workerRole === "writer" ? "Writer" : "Implementation"} soft target reached: ${usedBeforeCredits.toFixed(2)} / ${targetAiCredits.toFixed(2)} credits. Existing result remains available without another model call.`,
          });
          return textResult({
            taskId: durableTaskId,
            sessionId: activeSessionId,
            role: workerRole,
            profile: prior.profile ?? workerRole,
            model: prior.model,
            aiCredits: 0,
            sessionAiCreditsTotal: usedBeforeCredits,
            targetAiCredits,
            softTargetExceeded: true,
            needsLowCostContinuationApproval: true,
            pendingDecision,
            guidance: workerRole === "scout"
              ? "No model call was made. Prefer evidence_pack(taskId=...) or STOP. To authorize exactly one additional scout turn, resolve this decision with resolutionCode='continue_scout' and call continue_worker again."
              : workerRole === "validator"
                ? "No model call was made. Prefer validation_pack(taskId=...) or STOP. To authorize exactly one additional validator turn, resolve this decision with resolutionCode='continue_validator' and call continue_worker again."
                : workerRole === "writer"
                  ? "No model call was made. Prefer the current documentation/result or STOP. To authorize exactly one additional writer turn, resolve this decision with resolutionCode='continue_writer' and call continue_worker again."
                  : "No model call was made. Prefer the current implementation handoff or a fresh same-role rollover. To authorize exactly one more focused implementation turn, resolve with resolutionCode='continue_implementation'.",
          });
        }
      }

      const remainingCredits = Math.max(0, resolvedContinueCredits - usedBeforeCredits);
      if (remainingCredits <= WORKER_BUDGET_RESERVE_CREDITS) {
        if (durableTaskId && durableTask && workerRole === "implementation" && prior.profile === "default") {
          const currentPremiumPlan = durableTask.latestPremiumProbePackId
            ? await loadPremiumProbePack(workspace, durableTask.latestPremiumProbePackId)
            : null;
          const premiumRollover = await premiumExecutionAuthorizationStatus(workspace, durableTask, currentPremiumPlan);
          if (premiumRollover.allowed) {
            await updateTask({
              workspace,
              id: durableTaskId,
              status: "blocked",
              blockedReason: `Default SDK cap nearly exhausted at ${usedBeforeCredits.toFixed(2)} / ${resolvedContinueCredits.toFixed(2)} credits. PLAN-scoped premium envelope already authorizes a fresh context.`,
            });
            return textResult({
              taskId: durableTaskId,
              sessionId: activeSessionId,
              model: prior.model,
              profile: prior.profile,
              aiCredits: 0,
              sessionAiCreditsTotal: usedBeforeCredits,
              remainingCredits,
              needsAuthorizedPremiumRollover: true,
              premiumExecutionAuthorization: premiumRollover,
              pendingDecision: null,
              guidance: "No model call was made. Use rollover_worker WITHOUT decisionId. The envelope authorizes a new default lane but never raises this session cap.",
            });
          }
        }
        const pendingDecision = durableTaskId
          ? await persistBudgetDecision(workspace, durableTaskId, activeSessionId, usedBeforeCredits, resolvedContinueCredits)
          : null;
        if (durableTaskId) {
          await updateTask({
            workspace,
            id: durableTaskId,
            status: "blocked",
            blockedReason: `Worker budget nearly exhausted: ${usedBeforeCredits.toFixed(2)} / ${resolvedContinueCredits.toFixed(2)} credits. User approval required before increasing the cap.`,
          });
        }
        return textResult({
          taskId: durableTaskId ?? null,
          sessionId: activeSessionId,
          model: prior.model,
          profile: prior.profile ?? null,
          aiCredits: 0,
          sessionAiCreditsTotal: usedBeforeCredits,
          remainingCredits,
          needsBudgetApproval: true,
          pendingDecision,
          guidance: "No model call was made. Ask the user to choose INCREASE, ROLLOVER, or STOP. Resolve the decision with resolutionCode='increase_budget' or 'rollover'. For INCREASE call approve_worker_budget then continue_worker; for ROLLOVER call rollover_worker on the same durable task.",
        });
      }

      const turnTelemetry = attachTurnTelemetry(session);
      const staleRecoveryNote = staleRunningWorker
        ? `The persisted worker was marked running by an older MCP instance (${prior.ownerInstanceId || "unknown"}). Treat that status as stale after restart and recover/resume this same task lane.\n`
        : "";
      const recoveryHandoff = recoveredFromSessionId
        ? `${staleRecoveryNote}RECOVERY HANDOFF
The previous Copilot session ${recoveredFromSessionId} became unavailable after a runtime/MCP restart. This is a replacement session for the SAME durable task lane, not a new objective.
Task goal: ${durableTask?.goal || "(unknown)"}
Previous worker result: ${clip(durableTask?.latestResult || "(none)", 4000)}
Continue from the repository's current state and the follow-up below. Do not redo broad discovery unless needed.

`
        : "";
      const activePolicy = workerRole === "scout" ? SCOUT_POLICY : workerRole === "validator" ? VALIDATOR_POLICY : workerRole === "writer" ? WRITER_POLICY : WORKER_POLICY;
      let continuedPluginIds = [...(prior.plugins || [])];
      if ((workerRole === "implementation" || workerRole === "reviewer") && await loadCodeProfile(workspace || currentProjectContext().workspace) && !continuedPluginIds.includes("repo-style")) {
        continuedPluginIds.push("repo-style");
      }
      const continuedPlugins = await pluginContext(workspace, continuedPluginIds);
      const response = await sendWorkerTurn(session, `${activePolicy}

SPRINT CONSTRAINTS
${sprintConstraints.length ? sprintConstraints.map((x) => `- ${x}`).join("\n") : "- None."}

TASK CONSTRAINTS
${taskConstraints.length ? taskConstraints.map((x) => `- ${x}`).join("\n") : "- None."}

STRUCTURED EXECUTION POLICY
${durableTask?.executionPolicy ? JSON.stringify(durableTask.executionPolicy, null, 2) : "- Not set."}
runTests/runBuild govern execution only; they do not disable editing. Respect editProduction/editTests independently.

SPRINT PREFERENCES
${sprintPreferences.length ? sprintPreferences.map((x) => `- ${x}`).join("\n") : "- None."}

APPROVED SCOPE CHANGES
${approvedScopeChanges.length ? approvedScopeChanges.map((x) => `- ${x}`).join("\n") : "- None."}

ENGINEERING PLUGINS
${continuedPlugins.text || "- None."}

READ-ONLY SUPPORT ROOTS
${describeReadRoots(attachedReadRoots)}
${attachedReadRoots.length ? "Use context_read for these supporting sources; they are never edit targets." : ""}

DURABLE EVIDENCE / VALIDATION PACKS
${automaticPackContext}
These packs are attached automatically. If FOLLOW-UP names an EVID-*, VALID-*, or PLAN-* id above, treat its content as present; do not spend a turn merely reporting that the pack is unavailable. Use it as prior evidence and inspect only the delta.
${workerRole === "scout" ? "SCOUT CONTINUATION MODE: this is incremental investigation. Preserve stable conclusions from prior packs and inspect only the new question, changed code, contradiction, or unresolved gap. Do not re-map the whole repository." : ""}
${workerRole === "validator" ? "VALIDATOR CONTINUATION MODE (V4.5): prior VALIDATION_PACK is established delta evidence. Start with the exact changed/failing checks; avoid unchanged broad-suite repetition unless focused evidence requires expansion." : ""}

EXPENSIVE ESCALATION CONTRACT
${prior.escalationContract ? JSON.stringify(prior.escalationContract, null, 2) : "- None."}
Shell access: ${prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit") ? "enabled" : "disabled; deterministic commands/tests belong to Validator"}

REPOSITORY BASELINE
${baseline ? `Baseline snapshot: ${baseline}.` : "No baseline snapshot is attached."}

${recoveryHandoff}FOLLOW-UP
${message}`, {
        telemetry: turnTelemetry,
        expensiveImplementation: (workerRole === "implementation" || workerRole === "reviewer") && ["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"),
        cheapImplementation: (workerRole === "implementation" || workerRole === "reviewer") && prior.profile === "cheap",
        usageBaselineNanoAiu: usageBefore.totalNanoAiu,
        profile: prior.profile || "explicit",
      });
      const usageAfter = await safeUsageSnapshot(session);
      const telemetry = turnTelemetry.finish(usageBefore, usageAfter);
      const aiCredits = telemetry.usage.aiCredits;
      const answer = clip(response?.data?.content ?? null, workerRole === "scout" ? SCOUT_OUTPUT_MAX_CHARS : workerRole === "validator" ? 14000 : 12000);
      const scoutEvidence = workerRole === "scout" && durableTaskId
        ? await saveEvidencePack(workspace, {
            taskId: durableTaskId,
            sessionId: activeSessionId,
            model: prior.model,
            profile: prior.profile || "scout",
            content: answer,
            usage: compactTelemetry(telemetry),
            recommendedAction: parseScoutRoutingDecision(answer),
            coordinationRisk: parseScoutCoordinationRisk(answer, COORDINATION_PLANNER_THRESHOLD),
          })
        : null;
      const priorValidationForContinue = workerRole === "validator" && durableTaskId
        ? await latestValidationPackForTask(workspace, durableTaskId)
        : null;
      const continueValidationFailure = workerRole === "validator" ? parseValidationFailure(answer) : null;
      const continueValidationDecomposition = workerRole === "validator" ? parseValidationDecomposition(answer) : null;
      const continuePriorRuns = continueValidationFailure ? await listRuns(workspace) : [];
      const continueRepeatedFailureCount = continueValidationFailure && durableTaskId
        ? continuePriorRuns.filter((run) =>
            run.taskId === durableTaskId &&
            (run.validationFailure?.fingerprint || run.failure?.fingerprint) === continueValidationFailure.fingerprint
          ).length
        : 0;
      const validationPack = workerRole === "validator" && durableTaskId
        ? await saveValidationPack(workspace, {
            taskId: durableTaskId,
            sessionId: activeSessionId,
            model: prior.model,
            profile: prior.profile || "validator",
            content: answer,
            usage: compactTelemetry(telemetry),
            recommendedAction: parseValidationDecision(answer),
            failure: continueValidationFailure,
            decomposition: continueValidationDecomposition,
            repeatedFailureCount: continueRepeatedFailureCount,
            priorValidationPackId: priorValidationForContinue?.id || null,
          })
        : null;
      const createdAt = prior?.createdAt || new Date().toISOString();
      const cheapGovernorTriggered = /^CHEAP_TURN_GOVERNOR_HANDOFF\b/.test(answer);
      const needsApproval = /\bNEEDS_APPROVAL\b/.test(answer);
      const pendingDecision = needsApproval && durableTaskId
        ? await persistApprovalDecision(workspace, durableTaskId, activeSessionId, answer)
        : null;
      await upsertWorker(workspace, { sessionId: activeSessionId, taskId: durableTaskId ?? null, repo: resolvedRepo, role: workerRole, profile: prior?.profile ?? null, model: prior?.model || "unknown", maxAiCredits: resolvedContinueCredits, targetAiCredits: prior.targetAiCredits ?? null, allowedPaths: prior.allowedPaths || [], validatorCapabilities: prior.validatorCapabilities || [], plugins: continuedPlugins.ids, readRoots: attachedReadRoots.map((r) => r.path), allowShell: prior.allowShell ?? !["default", "deep", "fallback", "explicit"].includes(prior.profile || "explicit"), planId: prior.planId || null, planSliceKey: prior.planSliceKey || null, escalationContract: prior.escalationContract || null, status: "completed", createdAt, updatedAt: new Date().toISOString(), lastCredits: aiCredits, lastRunId: runId, ownerInstanceId: MCP_INSTANCE_ID });
      if (durableTaskId) await updateTask({
        workspace,
        id: durableTaskId,
        status: needsApproval
          ? "blocked"
          : workerRole === "writer" && durableTask?.workKind === "documentation"
            ? "completed"
            : "active",
        blockedReason: needsApproval ? "Worker requested explicit scope approval. Review its NEEDS_APPROVAL report with the user." : null,
        latestResult: workerRole === "scout" && scoutEvidence
          ? `Scout evidence pack ${scoutEvidence.id} ready.`
          : workerRole === "validator" && validationPack
            ? `Validation pack ${validationPack.id} ready.`
            : answer,
        latestCredits: aiCredits,
        workerSessionId: activeSessionId,
        latestEvidencePackId: scoutEvidence?.id,
        latestValidationPackId: validationPack?.id,
      });
      await saveRun(workspace, { runId, kind: workerRole === "scout" ? "worker.scout.continue" : workerRole === "validator" ? "worker.validator.continue" : workerRole === "writer" ? "worker.writer.continue" : "worker.continue", sessionId: activeSessionId, recoveredFromSessionId, taskId: durableTaskId ?? null, repo: resolvedRepo, role: workerRole, profile: prior?.profile ?? null, model: prior?.model || "unknown", aiCredits, telemetry, planId: prior?.planId || null, planSliceKey: prior?.planSliceKey || null, cheapGovernorTriggered, needsApproval, pendingDecisionId: pendingDecision?.id || null, validationFailure: continueValidationFailure, validationDecomposition: continueValidationDecomposition, repeatedFailureCount: continueRepeatedFailureCount, priorValidationPackId: priorValidationForContinue?.id || null, answer, createdAt: turnStartedAt, finishedAt: new Date().toISOString() });
      return textResult({ taskId: durableTaskId ?? null, sessionId: activeSessionId, recoveredFromSessionId, runId, role: workerRole, evidencePackId: scoutEvidence?.id || null, validationPackId: validationPack?.id || null, profile: prior?.profile ?? null, model: prior?.model || "unknown", maxAiCredits: resolvedContinueCredits, aiCredits, usage: compactTelemetry(telemetry), cheapGovernorTriggered, needsApproval, pendingDecision, guidance: cheapGovernorTriggered ? "Cheap turn was intentionally bounded. Validate the current slice before continuing or rolling over cheap." : null, result: answer });
    },
  );

  server.registerTool(
    "worker_status",
    {
      description: "Inspect one persisted worker/session after a long-running call or client timeout. Never respawn merely because spawn_worker timed out; check this first.",
      inputSchema: z.object({
        workspace: workspaceField,
        sessionId: z.string().optional(),
        taskId: z.string().optional(),
      }),
    },
    async ({ workspace, sessionId, taskId }) => {
      const workers = await listWorkers(workspace);
      let resolvedSessionId = sessionId;
      if (!resolvedSessionId && taskId) {
        const task = await loadTask(workspace, taskId);
        resolvedSessionId = task?.workerSessions.at(-1);
      }
      if (!resolvedSessionId) {
        const repo = resolveRepoPath();
        const candidates = workers.filter((w) => path.normalize(w.repo) === repo);
        if (candidates.length === 1) resolvedSessionId = candidates[0].sessionId;
      }
      if (!resolvedSessionId) return textResult({ found: false, error: "Provide sessionId or taskId; no unique current-repo worker could be inferred." });
      const worker = workers.find((w) => w.sessionId === resolvedSessionId);
      if (!worker) return textResult({ found: false, sessionId: resolvedSessionId });
      const task = worker.taskId ? await loadTask(workspace, worker.taskId) : null;
      return textResult({
        found: true,
        worker,
        task: task ? {
          id: task.id,
          title: task.title,
          status: task.status,
          latestResult: task.latestResult,
          latestCredits: task.latestCredits,
          blockedReason: task.blockedReason,
        } : null,
        staleRunning: worker.status === "running" && worker.ownerInstanceId !== MCP_INSTANCE_ID,
        currentMcpInstanceId: MCP_INSTANCE_ID,
        rolloverRecommendation: recommendRollover(
          (await listRuns(workspace)).filter((run) => run.taskId === worker.taskId),
          worker.sessionId,
          Math.max(30, worker.maxAiCredits ?? 30),
          {
            role: worker.role || (worker.profile === "scout" ? "scout" : worker.profile === "validator" ? "validator" : worker.profile === "writer" ? "writer" : "implementation"),
            targetAiCredits: worker.targetAiCredits ?? null,
          },
        ),
        guidance: worker.status === "running" && worker.ownerInstanceId === MCP_INSTANCE_ID
          ? "Still running in this MCP instance. Wait/check again; do not spawn a replacement lane because of a timeout."
          : worker.status === "running"
            ? "Persisted as running by an older MCP instance. The old turn is stale after restart; continue_worker may safely attempt resume/recovery for the same task lane."
            : "Worker turn is no longer running. Continue the same session for follow-up on the same task.",
      });
    },
  );

  server.registerTool(
    "wait_worker",
    {
      description: "Wait locally for one persisted worker to leave running state, avoiding repeated worker_status/task_usage polling. No AI call.",
      inputSchema: z.object({
        workspace: workspaceField,
        sessionId: z.string().min(1),
        timeoutSeconds: z.number().int().min(1).max(300).default(60),
        pollMs: z.number().int().min(100).max(5000).default(500),
      }),
    },
    async ({ workspace, sessionId, timeoutSeconds, pollMs }) => {
      const started = Date.now();
      for (;;) {
        const worker = (await listWorkers(workspace)).find((w) => w.sessionId === sessionId);
        if (!worker) return textResult({ found: false, sessionId });
        if (worker.status !== "running") {
          const task = worker.taskId ? await loadTask(workspace, worker.taskId) : null;
          return textResult({
            found: true,
            completedWait: true,
            waitedMs: Date.now() - started,
            worker,
            latestResult: task?.latestResult || null,
            guidance: "Worker left running state. Inspect its persisted result/validation route; do not spawn a replacement just because a prior client call timed out.",
          });
        }
        if (Date.now() - started >= timeoutSeconds * 1000) {
          return textResult({
            found: true,
            completedWait: false,
            timedOut: true,
            waitedMs: Date.now() - started,
            worker,
            guidance: "Worker is still running. Call wait_worker again if useful; avoid repeated status/model turns.",
          });
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    },
  );

  server.registerTool(
    "worker_registry",
    {
      description: "List persisted worker sessions for the sprint workspace; survives MCP restarts.",
      inputSchema: z.object({ workspace: workspaceField }),
    },
    async ({ workspace }) => textResult(await listWorkers(workspace)),
  );

  server.registerTool(
    "mark_supervisor_turn",
    {
      description: "Persist a lightweight boundary for one user/supervisor message so later V4.5 traces can select work since the last, previous, or Nth previous message. Local state only; no AI call and no raw message text is required.",
      inputSchema: z.object({
        workspace: workspaceField,
        client: z.string().min(1).describe("Supervisor client, e.g. codex or antigravity."),
        label: z.string().max(240).optional().describe("Optional short user-request label/snippet for trace identification. Do not store the full conversation."),
      }),
    },
    async ({ workspace, client, label }) => {
      const allRuns = await listRuns(workspace);
      const lastMarker = [...allRuns].reverse().find((run) => run.kind === "supervisor.turn");
      const normalizedLabel = label?.trim() || null;
      const now = Date.now();
      const lastAt = Date.parse(String(lastMarker?.createdAt || ""));
      if (
        lastMarker &&
        lastMarker.client === client &&
        (lastMarker.label || null) === normalizedLabel &&
        Number.isFinite(lastAt) &&
        now - lastAt < 30_000
      ) {
        return textResult({ reused: true, marker: lastMarker });
      }
      const createdAt = new Date(now).toISOString();
      const accountQuota = await currentAccountQuotaSnapshot();
      const marker = {
        runId: `turn-${randomUUID()}`,
        kind: "supervisor.turn",
        client,
        label: normalizedLabel,
        accountQuota,
        createdAt,
        finishedAt: createdAt,
      };
      await saveRun(workspace, marker);
      return textResult({ reused: false, marker });
    },
  );

  server.registerTool(
    "session_trace",
    {
      description: "Return a compact, message-scoped V4.5 performance trace from durable run telemetry. messagesBack=1 means the last marked user work message, 2 the penultimate, N the Nth previous. No AI call.",
      inputSchema: z.object({
        workspace: workspaceField,
        messagesBack: z.number().int().min(1).max(200).default(1),
        detail: z.enum(["compact", "full"]).default("compact"),
        includeResults: z.boolean().default(false).describe("Include clipped worker-result excerpts. Default false to keep traces small and performance-focused."),
      }),
    },
    async ({ workspace, messagesBack, detail, includeResults }) => {
      const allRuns = await listRuns(workspace);
      const currentAccountQuota = await currentAccountQuotaSnapshot();
      return textResult({
        workspace: resolveWorkspace(workspace),
        ...buildSessionTrace(allRuns, messagesBack, detail, includeResults, currentAccountQuota),
      });
    },
  );

  server.registerTool(
    "task_trace",
    {
      description: "Return a task-wide performance trace across ALL persisted worker runs for one durable task, independent of user-message markers. Local/free.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().optional(),
        objectiveKey: z.string().optional(),
        detail: z.enum(["compact", "full"]).default("compact"),
        includeResults: z.boolean().default(false),
      }),
    },
    async ({ workspace, taskId, objectiveKey, detail, includeResults }) => {
      let resolvedTaskId = taskId;
      if (!resolvedTaskId && objectiveKey) {
        const key = objectiveKey.trim().toLowerCase();
        const task = (await listTasks(workspace)).find((x) => (x.objectiveKey || "").trim().toLowerCase() === key);
        resolvedTaskId = task?.id;
      }
      if (!resolvedTaskId) throw new Error("task_trace requires taskId or objectiveKey.");
      const allRuns = await listRuns(workspace);
      return textResult({
        workspace: resolveWorkspace(workspace),
        ...buildTaskTrace(allRuns, resolvedTaskId, detail, includeResults),
      });
    },
  );

  server.registerTool(
    "global_usage",
    {
      description: "Aggregate Copilot AI-credit usage across ALL orchestrator workspaces/projects under ORCHESTRATOR_SPRINTS_ROOT. Supports one day, rolling 7/30 days, or a calendar month. Local run telemetry only; does not spend AI credits.",
      inputSchema: z.object({
        period: z.enum(["day", "7d", "30d", "month"]),
        date: z.string().optional().describe("YYYY-MM-DD. For day this is the selected day; for 7d/30d it is the inclusive end date. Defaults to today in the report timezone."),
        month: z.string().optional().describe("YYYY-MM for period=month. Defaults to the current calendar month."),
        timeZone: z.string().optional().describe("IANA timezone, e.g. America/Merida. Defaults to ORCHESTRATOR_USAGE_TIME_ZONE or the host timezone."),
        detail: z.enum(["auto", "summary", "full"]).default("auto").describe("auto=full for a single day, summary for multi-day ranges. full includes all task/session details."),
        includeQuota: z.boolean().default(true).describe("Also attach the current Copilot account quota snapshot. This is an account snapshot, not historical usage attribution."),
      }),
    },
    async ({ period, date, month, timeZone, detail, includeQuota }) => {
      const report = await buildGlobalUsageReport({ period, date, month, timeZone, detail });
      let quotaNow: any = null;
      let quotaError: string | null = null;
      if (includeQuota) {
        try {
          const copilot = await getClient();
          const quota = await copilot.rpc.account.getQuota({});
          quotaNow = quota.quotaSnapshots;
        } catch (error) {
          quotaError = error instanceof Error ? error.message : String(error);
        }
      }
      return textResult({
        ...report,
        quotaNow,
        quotaNote: includeQuota
          ? "quotaNow is the current Copilot account snapshot. Historical/day/model attribution comes from orchestrator-local run telemetry."
          : null,
        quotaError,
      });
    },
  );

  server.registerTool(
    "task_usage",
    {
      description: "Summarize observed AI-credit, token, cache, model-call, tool-call, context, and duration telemetry for a task/session. If no task/session is supplied, use the most recently updated task for the current repo.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().optional(),
        sessionId: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(20),
      }),
    },
    async ({ workspace, taskId, sessionId, limit }) => {
      let resolvedTaskId = taskId;
      if (!resolvedTaskId && !sessionId) {
        const repo = resolveRepoPath();
        const tasks = (await listTasks(workspace))
          .filter((task) => task.repo && path.normalize(task.repo) === repo)
          .sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)));
        resolvedTaskId = tasks.at(-1)?.id;
      }

      const allRuns = await listRuns(workspace);
      const filtered = allRuns.filter((run) => {
        if (resolvedTaskId && run.taskId !== resolvedTaskId) return false;
        if (sessionId && run.sessionId !== sessionId) return false;
        return run.kind === "worker.spawn" || run.kind === "worker.continue" || run.kind === "worker.rollover" || run.kind === "worker.scout" || run.kind === "worker.scout.continue" || run.kind === "worker.scout.rollover" || run.kind === "worker.validator" || run.kind === "worker.validator.continue" || run.kind === "worker.validator.rollover" || run.kind === "worker.writer" || run.kind === "worker.writer.continue" || run.kind === "worker.writer.rollover" || run.kind === "worker.premium_probe";
      }).slice(-limit);

      const summary = aggregateRunTelemetry(filtered);
      const workers = await listWorkers(workspace);
      let recommendationSessionId = sessionId;
      if (!recommendationSessionId && resolvedTaskId) {
        const task = await loadTask(workspace, resolvedTaskId);
        const taskWorkers = (task?.workerSessions || [])
          .map((id) => workers.find((w) => w.sessionId === id))
          .filter(Boolean) as Array<any>;
        // V4.4: task-level cost guidance should not accidentally switch to the
        // most recent Scout/Validator/Writer when the expensive lane we care
        // about is implementation. Prefer the newest implementation lane.
        recommendationSessionId = [...taskWorkers].reverse().find((w) => (w.role || "implementation") === "implementation")?.sessionId
          || task?.workerSessions.at(-1);
      }
      const recommendationWorker = recommendationSessionId
        ? workers.find((w) => w.sessionId === recommendationSessionId)
        : null;
      const rolloverRecommendation = recommendRollover(
        allRuns.filter((run) => run.taskId === resolvedTaskId),
        recommendationSessionId,
        recommendationWorker ? Math.max(30, recommendationWorker.maxAiCredits ?? 30) : null,
        {
          role: recommendationWorker?.role || (recommendationWorker?.profile === "scout" ? "scout" : recommendationWorker?.profile === "validator" ? "validator" : recommendationWorker?.profile === "writer" ? "writer" : "implementation"),
          targetAiCredits: recommendationWorker?.targetAiCredits ?? null,
        },
      );
      return textResult({
        workspace: resolveWorkspace(workspace),
        taskId: resolvedTaskId ?? null,
        sessionId: sessionId ?? null,
        recommendationSessionId: recommendationSessionId ?? null,
        note: "Telemetry is per observed turn. aiCredits is a delta for that turn; sessionAiCreditsTotal is the cumulative session total after the turn. Older pre-telemetry runs are reported as unobserved and are not guessed.",
        rolloverRecommendation,
        ...summary,
      });
    },
  );

  server.registerTool(
    "evidence_pack",
    {
      description: "Read the latest persisted scout evidence pack for a durable task, or a specific evidence-pack id. Local state only; no AI call.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().optional(),
        evidenceId: z.string().optional(),
      }),
    },
    async ({ workspace, taskId, evidenceId }) => {
      let evidence = evidenceId ? await loadEvidencePack(workspace, evidenceId) : null;
      if (!evidence && taskId) evidence = await latestEvidencePackForTask(workspace, taskId);
      if (!evidence) return textResult({ found: false, taskId: taskId ?? null, evidenceId: evidenceId ?? null });
      return textResult({ found: true, evidence });
    },
  );

  server.registerTool(
    "validation_pack",
    {
      description: "Read the latest persisted validator pack for a durable task, or a specific validation-pack id. Local state only; no AI call.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().optional(),
        validationId: z.string().optional(),
      }),
    },
    async ({ workspace, taskId, validationId }) => {
      let validation = validationId ? await loadValidationPack(workspace, validationId) : null;
      if (!validation && taskId) validation = await latestValidationPackForTask(workspace, taskId);
      if (!validation) return textResult({ found: false, taskId: taskId ?? null, validationId: validationId ?? null });
      return textResult({ found: true, validation });
    },
  );

  server.registerTool(
    "premium_probe_pack",
    {
      description: "Read the latest persisted V4.5.1 premium planning probe for a durable task, or a specific PLAN-* id. Local state only; no AI call.",
      inputSchema: z.object({
        workspace: workspaceField,
        taskId: z.string().optional(),
        planId: z.string().optional(),
      }),
    },
    async ({ workspace, taskId, planId }) => {
      let plan = planId ? await loadPremiumProbePack(workspace, planId) : null;
      if (!plan && taskId) plan = await latestPremiumProbePackForTask(workspace, taskId);
      if (!plan) return textResult({ found: false, taskId: taskId ?? null, planId: planId ?? null });
      return textResult({ found: true, plan });
    },
  );

  server.registerTool(
    "mcp_diagnostics",
    {
      description: "Read durable MCP/process/transport diagnostics from ~/.local/state/copilot-orchestrator. Local/free; use after Transport closed or an MCP restart.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(500).default(80),
      }),
    },
    async ({ limit }) => textResult({
      currentInstanceId: MCP_INSTANCE_ID,
      currentStartedAt: MCP_STARTED_AT,
      liveWorkerSessionIds: [...liveWorkerSessions.keys()],
      ...readMcpDiagnostics(limit),
    }),
  );

  server.registerTool(
    "model_profiles",
    { description: "Show logical worker profiles configured for the orchestrator and the config file path. Does not start a worker.", inputSchema: z.object({}) },
    async () => {
      try {
        const config = await loadModelProfiles();
        return textResult({ configPath: modelProfilesPath(), profiles: config.profiles });
      } catch (error) {
        return textResult({ configPath: modelProfilesPath(), error: error instanceof Error ? error.message : String(error) });
      }
    },
  );

  server.registerTool(
    "validate_model_profiles",
    { description: "Validate configured logical profiles against the exact model IDs exposed by the authenticated Copilot runtime/account.", inputSchema: z.object({}) },
    async () => {
      const copilot = await getClient();
      const live = await copilot.rpc.models.list({});
      const ids = new Set(live.models.map((m) => m.id));
      let config;
      try { config = await loadModelProfiles(); }
      catch (error) { return textResult({ configPath: modelProfilesPath(), valid: false, error: error instanceof Error ? error.message : String(error), availableModelIds: [...ids] }); }
      const profiles = Object.fromEntries(Object.entries(config.profiles).map(([name, value]) => [name, { ...value, available: ids.has(value.model) }]));
      return textResult({ configPath: modelProfilesPath(), valid: Object.values(profiles).every((x: any) => x.available), profiles, availableModelIds: [...ids] });
    },
  );

  server.registerTool(
    "copilot_quota",
    { description: "Read the authenticated Copilot account quota without starting a worker.", inputSchema: z.object({}) },
    async () => {
      const copilot = await getClient();
      const quota = await copilot.rpc.account.getQuota({});
      return textResult(quota.quotaSnapshots);
    },
  );

  server.registerTool(
    "copilot_models",
    { description: "List model IDs and billing metadata exposed by the current Copilot runtime/account.", inputSchema: z.object({}) },
    async () => {
      const copilot = await getClient();
      const result = await copilot.rpc.models.list({});
      return textResult(result.models.map((m) => ({ id: m.id, billing: m.billing ?? null })));
    },
  );

  return server;
}

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  // Antigravity CLI currently expects stdio MCP children to close in ~100 ms
  // during /mcp reload. Do not await Copilot SDK teardown here: the durable
  // worker/session IDs can be resumed after the MCP process restarts, and a
  // synchronous exit guarantees the stdio pipe closes immediately.
  recordDiagnosticEvent("mcp.signal_exit", { instanceId: MCP_INSTANCE_ID, signal, liveWorkerSessionIds: [...liveWorkerSessions.keys()] });
  console.error(`copilot-workers MCP exiting immediately on ${signal}`);
  process.exit(0);
}
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGHUP", () => shutdown("SIGHUP"));

const stdioHandle = serveStdio(buildServer);
process.stdin.on("error", (error) => {
  recordDiagnosticCrash("mcp.stdin_error", error, { instanceId: MCP_INSTANCE_ID });
});
process.stdout.on("error", (error) => {
  recordDiagnosticCrash("mcp.stdout_error", error, { instanceId: MCP_INSTANCE_ID });
});
void stdioHandle;
const startupRepo = process.env.ORCHESTRATOR_REPO || null;
const startupContextRoot = process.env.ORCHESTRATOR_CONTEXT_ROOT || process.env.ORCHESTRATOR_LAUNCH_CWD || process.cwd();
console.error(`copilot-workers MCP v1.4.9 ready; instance=${MCP_INSTANCE_ID}; repo=${startupRepo || "(unselected)"}; contextRoot=${startupContextRoot}; workspace=${resolveWorkspace()}; models=${modelProfilesPath()}`);
