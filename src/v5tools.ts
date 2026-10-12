import {registerReviewTools} from './review-tools.js';
import {ContextBudgetManager,sessionContextBudgets} from './context-budget.js';
import {captureToolExceptions} from './toolhealth.js';
import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { McpServer } from "@modelcontextprotocol/server";
import { buildPatchGraph } from "./patchgraph.js";
import { serialized } from "./failures.js";
import { makeArtifactReadTool, saveArtifact, saveCheckpoint, updateCheckpoint, listCheckpoints } from "./artifacts.js";
import { supervisorPacket, supervisionEligibility, parseSupervision, advisorPack } from "./supervision.js";
import { loadModelProfiles, resolveModelProfile } from "./models.js";
import { listRuns, loadSprint, loadTask, saveRun, upsertWorker, updateTask, resolveWorkspace } from "./state.js";
import { attachTurnTelemetry, safeUsageSnapshot } from "./telemetry.js";
import { orchestrationMetrics } from "./v5metrics.js";
const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
export function registerV5Tools(server: McpServer, runtime: { getClient: () => Promise<any>; sendWorkerTurn: (session: any, prompt: string, options: any) => Promise<any>; instanceId: string; sessionTools?:(role:"critic"|"advisor",repo:string,workspace:string|undefined,taskId:string,sessionId:string,version:number)=>Promise<any> }) {
  registerReviewTools(server,runtime);
  const workspace = z.string().optional();
  server.registerTool("authorize_sparse_supervision", { description: "Persist a bounded Advisor envelope from a resolved fresh escalation decision. Reuse it until its invocation/credit/expiry cap; no repeated approval per exception.", inputSchema: z.object({ workspace, taskId: z.string(), decisionId: z.string(), maxInvocations: z.number().int().min(1).max(2).default(2), maxTaskAiCredits: z.number().min(1).max(8).default(6), until: z.string(), note: z.string().min(1) }) }, async ({ workspace, taskId, decisionId, maxInvocations, maxTaskAiCredits, until, note }) => {
    const current = await loadTask(workspace, taskId);
    if (!current) throw new Error(`Unknown task ${taskId}`);
    const decision = (await loadSprint(workspace))?.pendingDecisions?.find(d => d.id === decisionId);
    if (!decision || decision.taskId !== taskId || decision.category !== "escalation" || decision.status !== "resolved" || !decision.freshUserReplyConfirmed || decision.resolutionCode !== "authorize_advisor_envelope" || (decision.requirementVersion ?? 1) !== (current?.requirementVersion || 1)) throw new Error("A fresh resolved authorize_advisor_envelope decision for current requirements is required; route_advisor is one-shot only.");
    let approved: any; try { approved = z.object({ maxInvocations: z.number().int().min(1).max(2), maxTaskAiCredits: z.number().min(1).max(8), until: z.string() }).strict().parse(JSON.parse(decision.answer || "")); } catch { throw new Error("Advisor envelope answer must be exact structured JSON bounds"); }
    if (approved.maxInvocations !== maxInvocations || approved.maxTaskAiCredits !== maxTaskAiCredits || approved.until !== until) throw new Error("Advisor bounds differ from the fresh user answer");
    if (current?.advisorAuthorization?.decisionId === decisionId && (current.advisorAuthorization.maxInvocations !== maxInvocations || current.advisorAuthorization.maxTaskAiCredits !== maxTaskAiCredits || current.advisorAuthorization.until !== until)) throw new Error("Consumed Advisor decision cannot be expanded");
    const consumed = (await listRuns(workspace)).find(r => r.kind === "authorization.advisor" && r.decisionId === decisionId);
    if (consumed) {
      if (current?.advisorAuthorization?.decisionId === decisionId && JSON.stringify(consumed.bounds) === JSON.stringify(approved)) return result({ taskId, advisorAuthorization: current.advisorAuthorization, reused: true });
      throw new Error("Advisor decision already consumed; request a new fresh DEC");
    }
    if (!(Date.parse(until) > Date.now())) throw new Error("Advisor envelope must expire in the future");
    await saveRun(workspace, { runId: `advisor-auth-${decisionId}`, kind: "authorization.advisor", taskId, decisionId, bounds: approved, requirementVersion: current?.requirementVersion || 1, createdAt: new Date().toISOString() });
    const task = await updateTask({ workspace, id: taskId, advisorAuthorization: { enabled: true, requirementVersion: current?.requirementVersion || 1, maxInvocations, maxTaskAiCredits, until, note, decisionId, grantedAt: new Date().toISOString() } });
    return result({ taskId, advisorAuthorization: task.advisorAuthorization });
  });
  server.registerTool("patch_graph", { description: "Compute CHANGE_MANIFEST and PatchGraph from baseline Git diff, optional indexed CodeGraph and CODE_PROFILE. Never initializes an index; unresolved dependents and heuristic symbols carry explicit confidence.", inputSchema: z.object({ workspace, taskId: z.string(), baselineCommit: z.string().optional(), queryGraph: z.boolean().default(true), graphEvidence: z.object({ symbols: z.array(z.string()), edges: z.array(z.object({ from: z.string(), to: z.string() })), affectedTests: z.array(z.string()).optional(), sourceArtifactId: z.string() }).optional() }) }, async ({ workspace, taskId, ...options }) => result(await buildPatchGraph(workspace, taskId, options)));
  server.registerTool("supervisor_packet", { description: "Compile the exception-control packet and deterministic next transition. Normal transitions make zero model calls; sparse exceptions declare their diagnosis role.", inputSchema: z.object({ workspace, taskId: z.string(), sliceKey: z.string().optional(), destructiveActionProposed: z.boolean().default(false) }) }, async ({ workspace, taskId, sliceKey, destructiveActionProposed }) => result(await supervisorPacket(workspace, taskId, sliceKey, destructiveActionProposed)));
  server.registerTool("orchestration_metrics", { description: "Measure context ROI, repair loops, sparse invocations, premium share, trace confidence and recovery. Missing telemetry is explicit; ratios without observed denominators are null.", inputSchema: z.object({ workspace, taskId: z.string().optional() }) }, async ({ workspace, taskId }) => result(await orchestrationMetrics(workspace, taskId)));
  server.registerTool("run_sparse_supervision", {
    description: "Run a one-shot fresh read-only Critic/Advisor only for a deterministic exception. No repository archaeology, edits or shell. Checkpoint cooldown and task caps survive restart. Advisor requires a fresh route_advisor decision. Advice never grants implementation/Git/budget authority.",
    inputSchema: z.object({ workspace, taskId: z.string(), role: z.enum(["critic", "advisor"]), sliceKey: z.string().optional(), decisionId: z.string().optional(), destructiveActionProposed: z.boolean().default(false) }),
  }, async input => serialized(`supervision:${resolveWorkspace(input.workspace)}:${input.taskId}`, async () => {
    const task = await loadTask(input.workspace, input.taskId);
    if (!task?.repo) throw new Error("Supervision requires a task repository");
    const packet = await supervisorPacket(input.workspace, input.taskId, input.sliceKey, input.destructiveActionProposed);
    const eligibility = await supervisionEligibility(input.workspace, input.taskId, input.role, packet);
    if (!eligibility.allowed) return result({ invoked: false, reason: eligibility.reason, artifactId: eligibility.existing?.artifactId ?? null, routing: packet.routing });
    let creditTarget = eligibility.targetAiCredits!;
    if (input.role === "advisor") {
      const auth = task.advisorAuthorization;
      const prior = (await listCheckpoints(input.workspace, task.id)).filter(a => a.payload.role === "advisor");
      const spent = prior.reduce((sum,a) => sum + Number(a.payload.aiCredits ?? a.payload.targetAiCredits ?? 4),0);
      const envelopeAllowed = auth?.enabled && (auth.requirementVersion ?? 1) === (task.requirementVersion || 1) && Date.parse(auth.until) > Date.now() && prior.length < auth.maxInvocations && spent < auth.maxTaskAiCredits;
      if (envelopeAllowed) creditTarget = Math.min(creditTarget, auth!.maxTaskAiCredits - spent);
      if (!envelopeAllowed) {
        const decision = (await loadSprint(input.workspace))?.pendingDecisions?.find(d => d.id === input.decisionId);
        if (!decision || decision.taskId !== task.id || decision.category !== "escalation" || decision.status !== "resolved" || !decision.freshUserReplyConfirmed || decision.resolutionCode !== "route_advisor" || (decision.requirementVersion ?? 1) !== (task.requirementVersion || 1) || prior.some(a => a.payload.decisionId === decision.id)) throw new Error("Advisor requires an explicit resolved fresh route_advisor escalation decision or an active bounded Advisor envelope.");
      }
    }
    const profiles = await loadModelProfiles();
    const profileName = profiles.profiles[input.role] ? input.role : input.role === "critic" ? "validator" : "premium_probe";
    const profile = await resolveModelProfile(profileName);
    const target = Math.min(input.role === "advisor" ? 4 : 2, profile.targetAiCredits ?? creditTarget, creditTarget);
    const sessionId = `${input.role}-${randomUUID()}`, runId = `run-${randomUUID()}`, createdAt = new Date().toISOString();
    const checkpointData = { checkpoint: eligibility.checkpoint, role: input.role, status: "reserved", targetAiCredits: target, aiCredits: null as number | null, sessionId, runId, decisionId: input.decisionId ?? null };
    const handle = await saveCheckpoint(input.workspace, checkpointData, { taskId: task.id });
    let session: any, collector: any, before: any;
    try {
      await upsertWorker(input.workspace, { sessionId, taskId: task.id, repo: task.repo, role: input.role, profile: profileName, model: profile.model, maxAiCredits: 30, targetAiCredits: target, allowShell: false, status: "running", createdAt, updatedAt: createdAt, ownerInstanceId: runtime.instanceId });
      const budget=new ContextBudgetManager();sessionContextBudgets.set(sessionId,budget);
      const reader=makeArtifactReadTool(input.workspace,input.taskId);
      const boundedReader=captureToolExceptions({...reader,handler:async(inputArgs:any,invocation:any)=>budget.observation(input.workspace,{taskId:task.id,sessionId,requirementVersion:task.requirementVersion||1},"artifact_read",await (reader.handler as any)({...inputArgs,limit:Math.min(inputArgs.limit??2000,3000)},invocation))},{workspace:input.workspace,taskId:task.id,sessionId,requirementVersion:task.requirementVersion||1,recoverable:true});
      const capability=runtime.sessionTools?await runtime.sessionTools(input.role,task.repo,input.workspace,task.id,sessionId,task.requirementVersion||1):null;
      const copilot = await runtime.getClient();
      session = await copilot.createSession({ sessionId, model: profile.model, workingDirectory: capability?.repo??task.repo, streaming: true,
        tools: capability?.tools??[boundedReader], availableTools: capability?.availableTools??["artifact_read"], sessionLimits: { maxAiCredits: 30 },
        onPermissionRequest: async () => ({ kind: "reject" }),
        hooks: capability?.hooks??{ onPreToolUse: async (i: any) => i.toolName === "artifact_read" ? { permissionDecision: "allow" } : { permissionDecision: "deny", permissionDecisionReason: "Packet-only read-only sparse diagnosis" } },
      });
      before = await safeUsageSnapshot(session); collector = attachTurnTelemetry(session, { workspace: input.workspace, taskId: task.id, requirementVersion: task.requirementVersion || 1, sessionId });
      const outputContract = input.role === "critic" ? 'CRITIC_JSON: {"transition":"CONTINUE|VALIDATE|REPAIR|ROLLOVER|ESCALATE_ADVISOR|STOP","reasonCode":"code","boundedNextAction":"exact bounded action"}' : 'ADVISOR_JSON: {"diagnosis":"diagnosis","rootCauseHypothesis":"testable hypothesis","recommendedStrategy":"bounded strategy","doNotDo":[],"requiredEvidence":[],"suggestedSeam":"optional","route":"CONTINUE|VALIDATE|REPAIR|ROLLOVER|ESCALATE_ADVISOR|STOP"}';
      const response = await runtime.sendWorkerTurn(session, `You are a read-only ${input.role}. Choose strategy using this packet; do not implement, rediscover the repo, debate, or grant authorization. Select only permittedTransitions. A repeated failure requires new evidence before another repair. Return exactly one strict line:\n${outputContract}\n${input.role === "advisor" ? "ADVISOR_PACK" : "SUPERVISOR_PACKET"}\n${JSON.stringify(input.role === "advisor" ? advisorPack(packet) : packet)}\nTask cost target: ${target} credits; finish within two model calls.`, { workspace: input.workspace, telemetry: collector, sparseReasoning: true, sparseTarget: target, usageBaselineNanoAiu: before.totalNanoAiu, profile: profileName });
      const telemetry = collector.finish(before, await safeUsageSnapshot(session));
      const advice = parseSupervision(String(response?.data?.content ?? ""), input.role);
      const transition = "transition" in advice ? advice.transition : advice.route;
      if (!packet.permittedTransitions.includes(transition)) throw new Error("Sparse advice proposes a forbidden state transition");
      await updateCheckpoint(input.workspace, handle.artifactId, { ...checkpointData, status: "completed", aiCredits: telemetry.usage.creditsObserved ? telemetry.usage.aiCredits : null, advice });
      const adviceArtifact=await saveArtifact(input.workspace,input.role==="advisor"?"ADVISOR_PACK":"CRITIC_PACK",{advice,checkpointId:handle.artifactId,debugPackId:packet.taskCapsule.debugPack?.artifactId??null,fixAttempts:packet.taskCapsule.debugPack?.fixAttempts??null},{taskId:task.id,requirementVersion:task.requirementVersion||1,sessionId});
      await upsertWorker(input.workspace, { sessionId, taskId: task.id, repo: task.repo, role: input.role, profile: profileName, model: profile.model, maxAiCredits: 30, targetAiCredits: target, allowShell: false, status: "completed", createdAt, updatedAt: new Date().toISOString(), lastRunId: runId, lastCredits: telemetry.usage.aiCredits, ownerInstanceId: runtime.instanceId });
      await saveRun(input.workspace, { runId, kind: `worker.${input.role}`, taskId: task.id, sessionId, role: input.role, profile: profileName, model: profile.model, aiCredits: telemetry.usage.aiCredits, telemetry, advice, checkpointId: handle.artifactId, createdAt, finishedAt: new Date().toISOString() });
      return result({ invoked: true, role: input.role, artifactId: handle.artifactId, adviceArtifactId:adviceArtifact.artifactId, advice, aiCredits: telemetry.usage.aiCredits, authorizationChanged: false });
    } catch (error) {
      const telemetry = collector && before ? collector.finish(before, await safeUsageSnapshot(session)) : null;
      const message = error instanceof Error ? error.message : String(error);
      await updateCheckpoint(input.workspace, handle.artifactId, { ...checkpointData, status: "failed", aiCredits: telemetry?.usage?.creditsObserved ? telemetry.usage.aiCredits : null, error: message });
      await upsertWorker(input.workspace, { sessionId, taskId: task.id, repo: task.repo, role: input.role, profile: profileName, model: profile.model, allowShell: false, status: "failed", createdAt, updatedAt: new Date().toISOString(), ownerInstanceId: runtime.instanceId });
      await saveRun(input.workspace, { runId, kind: `worker.${input.role}`, taskId: task.id, sessionId, role: input.role, model: profile.model, telemetry, aiCredits: telemetry?.usage?.creditsObserved ? telemetry.usage.aiCredits : null, error: message, createdAt, finishedAt: new Date().toISOString() });
      throw error;
    } finally { if (session) { try { await session.disconnect(); } catch {} } }
  }));
}
