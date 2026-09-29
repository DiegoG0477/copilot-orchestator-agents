import { randomUUID } from "node:crypto";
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
  listWorkers,
  loadTask,
  resolveWorkspace,
  saveRun,
  sprintContext,
  updateTask,
  upsertWorker,
} from "./state.js";
import { loadModelProfiles, modelProfilesPath, resolveModelProfile } from "./models.js";

let client: CopilotClient | null = null;
let clientStart: Promise<CopilotClient> | null = null;

async function getClient(): Promise<CopilotClient> {
  if (client) return client;
  if (!clientStart) {
    clientStart = (async () => {
      const next = new CopilotClient();
      await next.start();
      client = next;
      return next;
    })().catch((error) => {
      clientStart = null;
      throw error;
    });
  }
  return clientStart;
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
- Run the relevant build/tests/lint/reproduction yourself.
- If an experiment fails, inspect concrete evidence, form the next hypothesis, make a targeted change, and retry in this same session.
- Stop when acceptance criteria are met; avoid speculative cleanup.

Shell/token discipline:
- Shell commands themselves are local execution; do not artificially split one investigation into many model round-trips.
- Safely group related read-only shell checks when useful.
- Keep tool output small. For commands likely to emit large output (test suites, builds, logs, adb logcat, Docker logs, etc.), prefer this technology-agnostic wrapper:
  ${COMPACT_RUN} -- <program> [args...]
  For pipes/redirects use:
  ${COMPACT_RUN} -- bash -lc '<command | pipeline>'
  It stores complete stdout/stderr under the sprint workspace and returns a compact head/tail summary. If more detail is needed, inspect the stored log selectively with grep/sed/tail rather than injecting the entire file into context.

Safety/scope:
- Do not git push, publish packages/images, or modify remote infrastructure unless the task explicitly requires and authorizes it.
- Avoid destructive operations outside the assigned repository/worktree.

Final report must be concise and include:
- status/result;
- files changed;
- commands/tests/reproduction executed;
- concrete validation evidence;
- remaining uncertainty or blockers;
- no long raw logs.
`.trim();

function textResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  };
}

function clip(text: unknown, max = 12000) {
  const value = String(text ?? "");
  return value.length <= max ? value : `${value.slice(0, max)}\n...[truncated by orchestrator]`;
}

function buildServer() {
  const server = new McpServer(
    { name: "copilot-workers", version: "0.3.2" },
    {
      instructions: `
Technology-agnostic control plane. The supervisor manages sprint memory and delegates implementation to Copilot worker sessions.
Do not inspect/implement the target repo from the supervisor when a worker can do it.
At the beginning of a supervisor conversation call sprint_context; if absent, call ensure_sprint using the goal/project inferred from the user's conversation.
Checkpoint stable goals/decisions/focus with checkpoint_sprint after meaningful changes and before ending/compacting a long supervisor conversation.
Workers own repo inspection, file edits, shell commands, builds/tests/reproduction. Reuse continue_worker for the same task lane.
`.trim(),
    },
  );

  const workspaceField = z.string().optional().describe("Sprint/control workspace. State is stored in <workspace>/.orchestrator. Defaults to ORCHESTRATOR_WORKSPACE or MCP process cwd.");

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
      }),
    },
    async (input) => textResult(await createTask(input)),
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
      }),
    },
    async (input) => textResult(await updateTask(input)),
  );

  server.registerTool(
    "spawn_worker",
    {
      description: "Start one autonomous Copilot worker in a repository/worktree and wait for its concise result. The worker owns repo inspection, edits, shell commands, builds/tests, logs, and local reproduction.",
      inputSchema: z.object({
        workspace: workspaceField,
        repo: z.string().min(1).describe("Absolute path to repo or dedicated git worktree"),
        taskId: z.string().optional().describe("Existing sprint task id. If omitted, a task record is created from taskTitle/task."),
        taskTitle: z.string().optional(),
        task: z.string().min(1).describe("Goal, constraints, symptoms and acceptance criteria. Do not pre-solve it for the worker."),
        acceptanceCriteria: z.array(z.string()).default([]),
        profile: z.string().default("default").describe("Logical worker profile from ~/.config/copilot-orchestrator/models.json, e.g. cheap/default/deep/fallback"),
        model: z.string().optional().describe("Explicit Copilot model id. Overrides profile mapping; useful for diagnostics/backward compatibility."),
        maxAiCredits: z.number().min(30).max(500).optional().describe("Optional override. Otherwise the profile value is used, then 30."),
      }),
    },
    async ({ workspace, repo, taskId, taskTitle, task, acceptanceCriteria, profile, model, maxAiCredits }) => {
      const resolvedProfile = model ? null : await resolveModelProfile(profile);
      const resolvedModel = model || resolvedProfile!.model;
      const resolvedMaxAiCredits = maxAiCredits ?? resolvedProfile?.maxAiCredits ?? 30;
      if (resolvedMaxAiCredits < 30 || resolvedMaxAiCredits > 500) {
        throw new Error(`Resolved maxAiCredits must be between 30 and 500; got ${resolvedMaxAiCredits}`);
      }
      const resolvedProfileName = model ? "explicit" : profile;
      let durableTask = taskId ? await loadTask(workspace, taskId) : null;
      if (taskId && !durableTask) throw new Error(`Unknown task ${taskId}`);
      if (!durableTask) {
        durableTask = await createTask({ workspace, title: taskTitle || task.split("\n")[0].slice(0, 90), goal: task, repo, status: "active", acceptanceCriteria });
      } else {
        await updateTask({ workspace, id: durableTask.id, status: "active" });
      }

      const sessionId = `worker-${randomUUID()}`;
      const runId = `run-${randomUUID()}`;
      const createdAt = new Date().toISOString();
      let liveCost = 0;

      await upsertWorker(workspace, { sessionId, taskId: durableTask.id, repo: path.resolve(repo), profile: resolvedProfileName, model: resolvedModel, maxAiCredits: resolvedMaxAiCredits, status: "running", createdAt, updatedAt: createdAt, lastCredits: 0, lastRunId: runId });
      await updateTask({ workspace, id: durableTask.id, workerSessionId: sessionId, status: "active" });

      const copilot = await getClient();
      const session = await copilot.createSession({
        sessionId,
        model: resolvedModel,
        workingDirectory: repo,
        streaming: true,
        availableTools: ["bash", "edit", "view", "grep", "glob"],
        sessionLimits: { maxAiCredits: resolvedMaxAiCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });

      session.on("assistant.usage", (event) => {
        liveCost += event.data.cost ?? 0;
        console.error(`[copilot:${sessionId}] ${event.data.model} in=${event.data.inputTokens ?? 0} out=${event.data.outputTokens ?? 0} cost=${event.data.cost ?? 0}`);
      });

      try {
        const prompt = `${WORKER_POLICY}\n\nTASK ID: ${durableTask.id}\nTASK\n${task}\n\nACCEPTANCE CRITERIA\n${acceptanceCriteria.length ? acceptanceCriteria.map((x) => `- ${x}`).join("\n") : "- Satisfy the requested behavior and validate it concretely."}`;
        const response = await session.sendAndWait({ prompt });
        const metrics = await session.rpc.usage.getMetrics();
        const aiCredits = (metrics.totalNanoAiu ?? 0) / 1e9;
        const answer = clip(response?.data?.content ?? null);
        await upsertWorker(workspace, { sessionId, taskId: durableTask.id, repo: path.resolve(repo), profile: resolvedProfileName, model: resolvedModel, maxAiCredits: resolvedMaxAiCredits, status: "completed", createdAt, updatedAt: new Date().toISOString(), lastCredits: aiCredits, lastRunId: runId });
        await updateTask({ workspace, id: durableTask.id, latestResult: answer, latestCredits: aiCredits, workerSessionId: sessionId });
        await saveRun(workspace, { runId, kind: "worker.spawn", sessionId, taskId: durableTask.id, repo: path.resolve(repo), profile: resolvedProfileName, model: resolvedModel, aiCredits, observedUsageCost: liveCost, answer, createdAt, finishedAt: new Date().toISOString() });
        return textResult({ taskId: durableTask.id, sessionId, runId, profile: resolvedProfileName, model: resolvedModel, repo: path.resolve(repo), aiCredits, observedUsageCost: liveCost, result: answer });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await upsertWorker(workspace, { sessionId, taskId: durableTask.id, repo: path.resolve(repo), profile: resolvedProfileName, model: resolvedModel, maxAiCredits: resolvedMaxAiCredits, status: "failed", createdAt, updatedAt: new Date().toISOString(), lastCredits: null, lastRunId: runId });
        await updateTask({ workspace, id: durableTask.id, latestResult: `Worker failed: ${message}`, workerSessionId: sessionId });
        await saveRun(workspace, { runId, kind: "worker.spawn", sessionId, taskId: durableTask.id, repo: path.resolve(repo), profile: resolvedProfileName, model: resolvedModel, error: message, createdAt, finishedAt: new Date().toISOString() });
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
        sessionId: z.string().min(1),
        repo: z.string().min(1),
        taskId: z.string().optional(),
        message: z.string().min(1),
        maxAiCredits: z.number().min(30).max(500).optional().describe("Optional override; otherwise reuses the worker session budget/profile budget."),
      }),
    },
    async ({ workspace, sessionId, repo, taskId, message, maxAiCredits }) => {
      const runId = `run-${randomUUID()}`;
      const workers = await listWorkers(workspace);
      const prior = workers.find((w) => w.sessionId === sessionId);
      const durableTaskId = taskId || prior?.taskId || undefined;
      let resolvedContinueCredits = maxAiCredits ?? prior?.maxAiCredits ?? 30;
      if (maxAiCredits === undefined && prior?.profile && prior.profile !== "explicit") {
        try { resolvedContinueCredits = (await resolveModelProfile(prior.profile)).maxAiCredits ?? resolvedContinueCredits; } catch { /* preserve persisted budget if config changed/missing */ }
      }
      const copilot = await getClient();
      const session = await copilot.resumeSession(sessionId, {
        workingDirectory: repo,
        streaming: true,
        availableTools: ["bash", "edit", "view", "grep", "glob"],
        sessionLimits: { maxAiCredits: resolvedContinueCredits },
        onPermissionRequest: async () => ({ kind: "approve-once" }),
      });
      const response = await session.sendAndWait({ prompt: `${WORKER_POLICY}\n\nFOLLOW-UP\n${message}` });
      const metrics = await session.rpc.usage.getMetrics();
      const aiCredits = (metrics.totalNanoAiu ?? 0) / 1e9;
      const answer = clip(response?.data?.content ?? null);
      const createdAt = prior?.createdAt || new Date().toISOString();
      await upsertWorker(workspace, { sessionId, taskId: durableTaskId ?? null, repo: path.resolve(repo), profile: prior?.profile ?? null, model: prior?.model || "unknown", maxAiCredits: resolvedContinueCredits, status: "completed", createdAt, updatedAt: new Date().toISOString(), lastCredits: aiCredits, lastRunId: runId });
      if (durableTaskId) await updateTask({ workspace, id: durableTaskId, latestResult: answer, latestCredits: aiCredits, workerSessionId: sessionId });
      await saveRun(workspace, { runId, kind: "worker.continue", sessionId, taskId: durableTaskId ?? null, repo: path.resolve(repo), aiCredits, answer, finishedAt: new Date().toISOString() });
      return textResult({ taskId: durableTaskId ?? null, sessionId, runId, profile: prior?.profile ?? null, model: prior?.model || "unknown", maxAiCredits: resolvedContinueCredits, aiCredits, result: answer });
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
  console.error(`copilot-workers MCP exiting immediately on ${signal}`);
  process.exit(0);
}
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGHUP", () => shutdown("SIGHUP"));

void serveStdio(buildServer);
console.error(`copilot-workers MCP v0.3.2 ready; workspace=${resolveWorkspace()}; models=${modelProfilesPath()}`);
