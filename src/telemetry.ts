import { createHash } from "node:crypto";
import { saveArtifact } from "./artifacts.js";
import { redact, toolFailureFingerprint, failureCircuit, takeToolException } from "./toolhealth.js";
import { recordDiagnosticEvent } from "./diagnostics.js";
import {sessionContextBudgets,sessionPromptFrames} from './context-budget.js';

type AnyRecord = Record<string, any>;

type TelemetryContext = { workspace?: string; taskId?: string; sessionId?: string; requirementVersion?: number };

// Artifact pages contain historical evidence, not the outcome of this read.
// Unwrap SDK transport envelopes, but never interpret retrieved bytes as a new
// timeout, command exit, or tool error. Outer errors still take precedence.
function artifactEvidencePage(value: any): boolean {
  return typeof value?.artifactId === "string" && typeof value?.content === "string" &&
    Number.isInteger(value?.offset) && value.offset >= 0 && Number.isInteger(value?.totalCharacters);
}

function resultExitCode(value: any): number | null {
  if (typeof value?.exitCode === "number" && Number.isFinite(value.exitCode)) return value.exitCode;
  if (artifactEvidencePage(value)) return null;
  if (value?.structuredContent) return resultExitCode(value.structuredContent);
  if (typeof value?.content === "string") return resultExitCode(value.content);
  if (Array.isArray(value?.content)) {
    for (const item of value.content) {
      const found = resultExitCode(item?.text ?? item);
      if (found != null) return found;
    }
  }
  if (typeof value === "string") {
    try { return resultExitCode(JSON.parse(value)); } catch { return null; }
  }
  return null;
}

function resultTimedOut(value:any): boolean {
  if(value?.timedOut===true)return true;
  if(artifactEvidencePage(value))return false;
  if(value?.structuredContent)return resultTimedOut(value.structuredContent);
  if(typeof value?.content === "string")return resultTimedOut(value.content);
  if(Array.isArray(value?.content))return value.content.some((item:any)=>resultTimedOut(item?.text ?? item));
  if(typeof value === "string") {try{return resultTimedOut(JSON.parse(value));}catch{return false;}}
  return false;
}
function recoveredToolError(value:any,depth=0):any {
  if(depth>8)return null;
  if(typeof value==='string'){try{return recoveredToolError(JSON.parse(value),depth+1);}catch{return null;}}
  if(value?.errorClass)return value;
  if(artifactEvidencePage(value))return null;
  if(value?.structuredContent)return recoveredToolError(value.structuredContent,depth+1);
  if(typeof value?.content==='string')return recoveredToolError(value.content,depth+1);
  if(Array.isArray(value?.content))return value.content.map((v:any)=>recoveredToolError(v?.text??v,depth+1)).find(Boolean)??null;
  return null;
}
export function classifyToolFailure(toolName: string, eventData: any) {
  const recovered=recoveredToolError(eventData?.result);
  if(recovered?.errorClass==='MODEL_ARGUMENT_ERROR'||recovered?.errorClass==='POLICY_DENIAL')return {timedOut:false,exitCode:null,classification:'contract',errorClass:recovered.errorClass} as const;
  if(recovered?.errorClass==='PRODUCT_COMMAND_FAILURE')return {timedOut:false,exitCode:resultExitCode(recovered),classification:'validation',errorClass:'PRODUCT_COMMAND_FAILURE'} as const;
  const message = eventData?.error?.message ?? eventData?.message ?? (typeof eventData?.error==="string"?eventData.error:"");
  const timedOut = resultTimedOut(eventData?.result) || eventData?.error?.code === "ETIMEDOUT" || /\b(?:timed?\s+out|ETIMEDOUT)\b/i.test(String(message));
  if (timedOut) return { timedOut: true, exitCode: resultExitCode(eventData?.result), classification: "infrastructure",errorClass:"TOOL_INFRA_FAILURE" } as const;
  const error=eventData?.error;
  if(error?.name==='ZodError'||Array.isArray(error?.issues)||/^(?:TOOL_ARGUMENT_INVALID|POLICY_DENIAL|EXECUTION_POLICY_DENIED|READ_SCOPE_DENIED|WRITE_SCOPE_DENIED|SEARCH_SCOPE_DENIED|OUTPUT_SCOPE_DENIED|OUTPUT_LAYOUT_DENIED|CAPABILITY_SCOPE_DENIED|CAPABILITY_DENIED|GIT_MUTATION_DENIED):/.test(String(message)))return {timedOut:false,exitCode:null,classification:'contract',errorClass:error?.name==='ZodError'?'MODEL_ARGUMENT_ERROR':'POLICY_DENIAL'} as const;
  if (toolName === "validator_exec") {
    const exitCode = resultExitCode(eventData?.result);
    return { timedOut, exitCode, classification: exitCode == null ? "infrastructure" : "validation",errorClass:exitCode==null?"TOOL_INFRA_FAILURE":"PRODUCT_COMMAND_FAILURE" } as const;
  }
  if (["source_edit", "edit", "apply_patch", "docs_write_file"].includes(toolName)) return { timedOut: false, exitCode: null, classification: "edit",errorClass:"MODEL_ARGUMENT_ERROR" } as const;
  return { timedOut: false, exitCode: null, classification: "infrastructure",errorClass:"TOOL_INFRA_FAILURE" } as const;
}

type UsageSnapshot = {
  observed?: boolean;
  totalNanoAiu: number;
  totalPremiumRequestCost: number;
  modelMetrics: Record<string, {
    inputTokens: number;
    outputTokens: number;
    totalNanoAiu: number;
  }>;
};

function n(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function addRecord(target: Record<string, number>, key: string, value = 1) {
  target[key] = (target[key] || 0) + value;
}

function modelMetricSnapshot(metric: any) {
  return {
    inputTokens: n(metric?.usage?.inputTokens),
    outputTokens: n(metric?.usage?.outputTokens),
    totalNanoAiu: n(metric?.totalNanoAiu),
  };
}

export function snapshotUsageMetrics(metrics: any): UsageSnapshot {
  const modelMetrics: UsageSnapshot["modelMetrics"] = {};
  for (const [model, metric] of Object.entries(metrics?.modelMetrics || {})) {
    modelMetrics[model] = modelMetricSnapshot(metric);
  }
  return {
    observed: typeof metrics?.totalNanoAiu === "number",
    totalNanoAiu: n(metrics?.totalNanoAiu),
    totalPremiumRequestCost: n(metrics?.totalPremiumRequestCost),
    modelMetrics,
  };
}

export async function safeUsageSnapshot(session: any): Promise<UsageSnapshot> {
  try {
    return snapshotUsageMetrics(await session.rpc.usage.getMetrics());
  } catch {
    return { observed: false, totalNanoAiu: 0, totalPremiumRequestCost: 0, modelMetrics: {} };
  }
}

function diffUsage(before: UsageSnapshot, after: UsageSnapshot) {
  const modelNames = new Set([...Object.keys(before.modelMetrics), ...Object.keys(after.modelMetrics)]);
  const modelMetrics: AnyRecord = {};
  for (const model of modelNames) {
    const a = before.modelMetrics[model] || { inputTokens: 0, outputTokens: 0, totalNanoAiu: 0 };
    const b = after.modelMetrics[model] || { inputTokens: 0, outputTokens: 0, totalNanoAiu: 0 };
    modelMetrics[model] = {
      inputTokens: Math.max(0, b.inputTokens - a.inputTokens),
      outputTokens: Math.max(0, b.outputTokens - a.outputTokens),
      aiCredits: Math.max(0, b.totalNanoAiu - a.totalNanoAiu) / 1e9,
    };
  }
  return {
    creditsObserved: before.observed !== false && after.observed !== false,
    aiCredits: Math.max(0, after.totalNanoAiu - before.totalNanoAiu) / 1e9,
    sessionAiCreditsTotal: after.totalNanoAiu / 1e9,
    premiumRequestCostDelta: Math.max(0, after.totalPremiumRequestCost - before.totalPremiumRequestCost),
    modelMetrics,
  };
}

export function attachTurnTelemetry(session: any, context: TelemetryContext = {}) {
  const startedAtMs = Date.now();
  let timeToFirstSuccessfulEditMs: number | null = null;
  let timeToFirstUsefulExecutionMs: number | null = null;
  let outputCharacters = 0;
  const toolStarts = new Map<string, { name: string; at: number; args: unknown }>();
  const pendingFailureArtifacts: Promise<unknown>[] = [];
  const failureArtifactIds: string[] = [];
  const completedInvocations = new Set<string>();
  const healthWindow: Array<{ infrastructure: boolean; fingerprint?: string }> = [];
  let circuit: ReturnType<typeof failureCircuit> | null = null;
  const modelCallsByModel: Record<string, number> = {};
  const toolCallsByName: Record<string, number> = {};
  const toolFailuresByName: Record<string, number> = {};
  const toolDurationMsByName: Record<string, number> = {};
  const apiDurationMsByModel: Record<string, number> = {};

  const live = {
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    premiumRequestCostSignal: 0,
    apiDurationMs: 0,
    ttftMsTotal: 0,
    ttftSamples: 0,
    toolCalls: 0,
    toolSuccesses: 0,
    toolFailures: 0,
    validationCheckFailures: 0,
    toolInfrastructureFailures: 0,
    toolContractFailures: 0,
    editFailures: 0,
    toolTimeouts: 0,
    circuitBreakerTriggered: false,
    maxContextTokens: 0,
    contextTokenLimit: 0,
    maxContextUtilizationPct: 0,
    maxMessagesLength: 0,
    compactions: 0,
    compactionTokensRemoved: 0,
    subagentsStarted: 0,
    subagentsCompleted: 0,
    subagentsFailed: 0,
  };

  session.on("assistant.usage", (event: any) => {
    const d = event.data || {};
    const model = String(d.model || "unknown");
    live.modelCalls += 1;
    addRecord(modelCallsByModel, model);
    live.inputTokens += n(d.inputTokens);
    live.outputTokens += n(d.outputTokens);
    live.reasoningTokens += n(d.reasoningTokens);
    live.cacheReadTokens += n(d.cacheReadTokens);
    live.cacheWriteTokens += n(d.cacheWriteTokens);
    live.premiumRequestCostSignal += n(d.cost);
    live.apiDurationMs += n(d.duration);
    addRecord(apiDurationMsByModel, model, n(d.duration));
    if (n(d.timeToFirstTokenMs) > 0) {
      live.ttftMsTotal += n(d.timeToFirstTokenMs);
      live.ttftSamples += 1;
    }
  });

  session.on("tool.execution_start", (event: any) => {
    const d = event.data || {};
    const toolCallId = String(d.toolCallId || "");
    const toolName = String(d.toolName || d.mcpToolName || "unknown");
    live.toolCalls += 1;
    addRecord(toolCallsByName, toolName);
    if (toolCallId) toolStarts.set(toolCallId, { name: toolName, at: Date.now(), args: d.arguments ?? d.toolArgs ?? d.input ?? null });
  });

  session.on("tool.execution_complete", (event: any) => {
    const d = event.data || {};
    const toolCallId = String(d.toolCallId || "");
    if (toolCallId && completedInvocations.has(toolCallId)) return;
    if (toolCallId) completedInvocations.add(toolCallId);
    const started = toolStarts.get(toolCallId);
    const toolName = started?.name || String(d.toolName || d.mcpToolName || "unknown");
    if (d.result != null) outputCharacters += JSON.stringify(d.result).length;
    if (d.success && ["source_edit", "edit", "apply_patch", "docs_write_file"].includes(toolName) && timeToFirstSuccessfulEditMs == null) timeToFirstSuccessfulEditMs = Date.now() - startedAtMs;
    const completedExitCode = toolName === "validator_exec" ? resultExitCode(d.result) : null;
    const completedTimeout = classifyToolFailure(toolName, d).timedOut;
    if(d.success && !completedTimeout && timeToFirstUsefulExecutionMs == null &&
      (["source_edit","edit","apply_patch","docs_write_file","utility_write"].includes(toolName) ||
       (["worker_exec","validator_exec","utility_exec"].includes(toolName) && resultExitCode(d.result) != null)))timeToFirstUsefulExecutionMs=Date.now()-startedAtMs;
    if (d.success && !completedTimeout && !["contract"].includes(classifyToolFailure(toolName,d).classification) && !["PRODUCT_COMMAND_FAILURE"].includes(recoveredToolError(d.result)?.errorClass)) {
      healthWindow.push({ infrastructure: false });
      live.toolSuccesses += 1;
      if (toolName === "validator_exec" && completedExitCode != null && completedExitCode !== 0) live.validationCheckFailures += 1;
    }
    else {
      live.toolFailures += 1;
      addRecord(toolFailuresByName, toolName);
      const captured = takeToolException(context.sessionId || session.sessionId || "", toolName,toolCallId);
      const failure = classifyToolFailure(toolName, captured ? { ...d, error: captured.message } : d);
      const errorValue = captured?.message ?? d.error ?? d.message ?? d.result?.error ?? d.result?.stderr ?? d.result ?? "Tool execution failed";
      const safeError = redact(errorValue);
      const identity = captured ?? toolFailureFingerprint(toolName, d.error?.code ?? d.result?.code, String(d.error?.stack ?? d.result?.stack ?? ""), safeError);
      if (failure.timedOut) live.toolTimeouts += 1;
      if (failure.classification === "validation") live.validationCheckFailures += 1;
      else if (failure.classification === "edit") live.editFailures += 1;
      else if(failure.classification === "contract") live.toolContractFailures += 1;
      else if(failure.classification === "infrastructure") live.toolInfrastructureFailures += 1;
      healthWindow.push({ infrastructure: failure.classification === "infrastructure", fingerprint: identity.fingerprint });
      if (captured?.artifactId) failureArtifactIds.push(captured.artifactId);
      else pendingFailureArtifacts.push(saveArtifact(context.workspace, "TOOL_FAILURE_ARTIFACT", {
        tool: toolName, invocationId: toolCallId || null, taskId: context.taskId ?? null,
        sessionId: context.sessionId || session.sessionId || null, requirementVersion: context.requirementVersion ?? null,
        capabilityVersion: 1, phase: "tool_execution", classification: failure.classification,errorClass:failure.errorClass,
        errorCode: d.error?.code ?? d.result?.code ?? null, message: safeError,
        stackHash: identity.stackHash, fingerprint: identity.fingerprint, sanitizedArgs: redact(started?.args ?? null),
        exitCode: failure.exitCode, timedOut: failure.timedOut,
        startedAt: started ? new Date(started.at).toISOString() : null, failedAt: new Date().toISOString(),
      }, { taskId: context.taskId ?? null, sessionId: context.sessionId || session.sessionId || null, requirementVersion: context.requirementVersion ?? null, tool: toolName })
        .then(a => { failureArtifactIds.push(a.artifactId); return a; }).catch(() => null));
      const next = failureCircuit(healthWindow);
      if (next.open && !live.circuitBreakerTriggered) {
        circuit = { ...next }; live.circuitBreakerTriggered = true;
        recordDiagnosticEvent("worker.tool_health.circuit_breaker.open", { taskId: context.taskId ?? null, sessionId: context.sessionId || session.sessionId || null, infrastructureFailures: live.toolInfrastructureFailures,
          contractFailures: live.toolContractFailures, triggeringTool: toolName, circuit });
        // Persist failure evidence before aborting the SDK transport.
        Promise.allSettled(pendingFailureArtifacts).then(() => session.abort()).catch(() => {});
      }
    }

    if (started) {
      addRecord(toolDurationMsByName, toolName, Math.max(0, Date.now() - started.at));
      toolStarts.delete(toolCallId);
    }
  });

  session.on("session.usage_info", (event: any) => {
    const d = event.data || {};
    const current = n(d.currentTokens);
    const limit = n(d.tokenLimit);
    live.maxContextTokens = Math.max(live.maxContextTokens, current);
    live.contextTokenLimit = Math.max(live.contextTokenLimit, limit);
    live.maxMessagesLength = Math.max(live.maxMessagesLength, n(d.messagesLength));
    if (limit > 0) {
      live.maxContextUtilizationPct = Math.max(live.maxContextUtilizationPct, (current / limit) * 100);
    }
  });

  session.on("session.compaction_complete", (event: any) => {
    const d = event.data || {};
    if (d.success) {live.compactions += 1;sessionPromptFrames.delete(context.sessionId??session.sessionId);sessionContextBudgets.get(context.sessionId??session.sessionId)?.resetAfterCompaction();}
    live.compactionTokensRemoved += n(d.tokensRemoved);
  });

  session.on("subagent.started", () => { live.subagentsStarted += 1; });
  session.on("subagent.completed", () => { live.subagentsCompleted += 1; });
  session.on("subagent.failed", () => { live.subagentsFailed += 1; });

  return {
    liveSnapshot() {
      return {
        elapsedMs: Math.max(0, Date.now() - startedAtMs),
        modelCalls: live.modelCalls,
        toolCalls: live.toolCalls,
        toolCallsByName: { ...toolCallsByName },
        toolFailures: live.toolFailures,
        validationCheckFailures: live.validationCheckFailures,
        toolInfrastructureFailures: live.toolInfrastructureFailures,
        toolContractFailures: live.toolContractFailures,
        editFailures: live.editFailures,
        toolTimeouts: live.toolTimeouts,
        infrastructureFailuresInTurn: live.toolInfrastructureFailures,
        circuitBreakerTriggered: live.circuitBreakerTriggered,
        circuit, failureArtifactIds: [...failureArtifactIds],
        inputTokens: live.inputTokens,
        outputTokens: live.outputTokens,
        reasoningTokens: live.reasoningTokens,
        cacheReadTokens: live.cacheReadTokens,
        cacheWriteTokens: live.cacheWriteTokens,
        maxContextUtilizationPct: live.maxContextUtilizationPct,
        compactions: live.compactions,
      };
    },
    finish(before: UsageSnapshot, after: UsageSnapshot) {
      const durationMs = Math.max(0, Date.now() - startedAtMs);
      const usage = diffUsage(before, after);
      const cacheDenominator = live.inputTokens + live.cacheReadTokens;
      return {
        durationMs,
        usage: {
          ...usage,
          modelCalls: live.modelCalls,
          inputTokens: live.inputTokens,
          outputTokens: live.outputTokens,
          reasoningTokens: live.reasoningTokens,
          cacheReadTokens: live.cacheReadTokens,
          cacheWriteTokens: live.cacheWriteTokens,
          cacheReadShare: cacheDenominator > 0 ? live.cacheReadTokens / cacheDenominator : null,
          premiumRequestCostSignal: live.premiumRequestCostSignal,
          apiDurationMs: live.apiDurationMs,
          averageTimeToFirstTokenMs: live.ttftSamples > 0 ? live.ttftMsTotal / live.ttftSamples : null,
          modelCallsByModel,
          apiDurationMsByModel,
        },
        tools: {
          timeToFirstSuccessfulEditMs,
          timeToFirstUsefulExecutionMs,
          outputCharacters,
          total: live.toolCalls,
          successes: live.toolSuccesses,
          failures: live.toolFailures,
          failureArtifactIds: [...failureArtifactIds], circuit,
          validationCheckFailures: live.validationCheckFailures,
          infrastructureFailures: live.toolInfrastructureFailures,
          contractFailures: live.toolContractFailures,
          editFailures: live.editFailures,
          timeouts: live.toolTimeouts,
          byName: toolCallsByName,
          failuresByName: toolFailuresByName,
          durationMsByName: toolDurationMsByName,
        },
        context: {
          health:sessionContextBudgets.get(context.sessionId??session.sessionId)?.health()??null,
          categories:sessionContextBudgets.get(context.sessionId??session.sessionId)?.snapshot()??null,
          promptFrame:sessionPromptFrames.get(context.sessionId??session.sessionId)??null,
          maxTokens: live.maxContextTokens,
          tokenLimit: live.contextTokenLimit,
          maxUtilizationPct: live.maxContextUtilizationPct,
          maxMessagesLength: live.maxMessagesLength,
          compactions: live.compactions,
          compactionTokensRemoved: live.compactionTokensRemoved,
        },
        subagents: {
          started: live.subagentsStarted,
          completed: live.subagentsCompleted,
          failed: live.subagentsFailed,
        },
      };
    },
    async flushFailures() { await Promise.allSettled(pendingFailureArtifacts); },
  };
}


export function aggregateRunTelemetry(runs: Array<Record<string, any>>) {
  const observed = runs.filter((run) => run?.telemetry);
  const unobservedRuns = runs.length - observed.length;
  const totals = {
    runs: runs.length,
    observedRuns: observed.length,
    unobservedRuns,
    durationMs: 0,
    aiCredits: 0,
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    toolCalls: 0,
    toolFailures: 0,
    validationCheckFailures: 0,
    toolInfrastructureFailures: 0,
    toolContractFailures: 0,
    editFailures: 0,
    toolTimeouts: 0,
    compactions: 0,
  };
  const toolsByName: Record<string, number> = {};
  const models: Record<string, {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    aiCredits: number;
  }> = {};

  for (const run of observed) {
    const t = run.telemetry || {};
    const usage = t.usage || {};
    const tools = t.tools || {};
    const context = t.context || {};

    totals.durationMs += n(t.durationMs);
    totals.aiCredits += n(usage.aiCredits);
    totals.modelCalls += n(usage.modelCalls);
    totals.inputTokens += n(usage.inputTokens);
    totals.outputTokens += n(usage.outputTokens);
    totals.reasoningTokens += n(usage.reasoningTokens);
    totals.cacheReadTokens += n(usage.cacheReadTokens);
    totals.cacheWriteTokens += n(usage.cacheWriteTokens);
    totals.toolCalls += n(tools.total);
    totals.toolFailures += n(tools.failures);
    totals.validationCheckFailures += n(tools.validationCheckFailures);
    totals.toolInfrastructureFailures += n(tools.infrastructureFailures);
    totals.toolContractFailures += n(tools.contractFailures);
    totals.editFailures += n(tools.editFailures);
    totals.toolTimeouts += n(tools.timeouts);
    totals.compactions += n(context.compactions);

    for (const [name, count] of Object.entries(tools.byName || {})) {
      addRecord(toolsByName, name, n(count));
    }
    for (const [model, count] of Object.entries(usage.modelCallsByModel || {})) {
      models[model] ||= { calls: 0, inputTokens: 0, outputTokens: 0, aiCredits: 0 };
      models[model].calls += n(count);
    }
    for (const [model, metric] of Object.entries(usage.modelMetrics || {})) {
      const m = metric as AnyRecord;
      models[model] ||= { calls: 0, inputTokens: 0, outputTokens: 0, aiCredits: 0 };
      models[model].inputTokens += n(m.inputTokens);
      models[model].outputTokens += n(m.outputTokens);
      models[model].aiCredits += n(m.aiCredits);
    }
  }

  const cacheDenominator = totals.inputTokens + totals.cacheReadTokens;
  return {
    totals: {
      ...totals,
      cacheReadShare: cacheDenominator > 0 ? totals.cacheReadTokens / cacheDenominator : null,
    },
    models,
    toolsByName,
    runs: runs.map((run) => ({
      runId: run.runId,
      kind: run.kind,
      taskId: run.taskId ?? null,
      sessionId: run.sessionId ?? null,
      model: run.model ?? null,
      profile: run.profile ?? null,
      finishedAt: run.finishedAt ?? null,
      durationMs: run.telemetry?.durationMs ?? null,
      aiCredits: run.telemetry?.usage?.aiCredits ?? null,
      sessionAiCreditsTotal: run.telemetry?.usage?.sessionAiCreditsTotal ?? null,
      modelCalls: run.telemetry?.usage?.modelCalls ?? null,
      inputTokens: run.telemetry?.usage?.inputTokens ?? null,
      outputTokens: run.telemetry?.usage?.outputTokens ?? null,
      cacheReadTokens: run.telemetry?.usage?.cacheReadTokens ?? null,
      cacheWriteTokens: run.telemetry?.usage?.cacheWriteTokens ?? null,
      toolCalls: run.telemetry?.tools?.total ?? null,
      toolFailures: run.telemetry?.tools?.failures ?? null,
      validationCheckFailures: run.telemetry?.tools?.validationCheckFailures ?? null,
      toolInfrastructureFailures: run.telemetry?.tools?.infrastructureFailures ?? null,
      editFailures: run.telemetry?.tools?.editFailures ?? null,
      toolTimeouts: run.telemetry?.tools?.timeouts ?? null,
      recoveredFromSessionId: run.recoveredFromSessionId ?? null,
    })),
  };
}


export type WorkerRole = "scout" | "validator" | "writer" | "planner" | "implementation" | "reviewer" | "critic" | "advisor";

export type RolloverRecommendation = {
  recommendation: "continue" | "rollover" | "ask";
  score: number;
  role: WorkerRole;
  targetAiCredits: number | null;
  sessionAiCreditsTotal: number | null;
  currentCap: number | null;
  recentCacheReadShare: number | null;
  recentInputTokens: number;
  recentModelCalls: number;
  recentToolCalls: number;
  maxContextUtilizationPct: number;
  compactions: number;
  reasons: string[];
};

export function recommendRollover(
  runs: Array<Record<string, any>>,
  sessionId: string | null | undefined,
  currentCap?: number | null,
  options: {
    role?: WorkerRole | null;
    targetAiCredits?: number | null;
  } = {},
): RolloverRecommendation {
  const role: WorkerRole = options.role || "implementation";
  const targetAiCredits = typeof options.targetAiCredits === "number" && options.targetAiCredits > 0
    ? options.targetAiCredits
    : null;

  const observed = runs
    .filter((run) => run?.telemetry && (!sessionId || run.sessionId === sessionId))
    .slice(-3);

  if (!observed.length) {
    return {
      recommendation: (role === "scout" || role === "validator" || role === "writer" || role === "planner") ? "continue" : "ask",
      score: 0,
      role,
      targetAiCredits,
      sessionAiCreditsTotal: null,
      currentCap: currentCap ?? null,
      recentCacheReadShare: null,
      recentInputTokens: 0,
      recentModelCalls: 0,
      recentToolCalls: 0,
      maxContextUtilizationPct: 0,
      compactions: 0,
      reasons: [(role === "scout" || role === "validator" || role === "writer" || role === "planner")
        ? `No observed ${role} telemetry yet; do not rotate cheap context preemptively.`
        : "No observed telemetry is available for this worker session yet."],
    };
  }

  const last = observed.at(-1)!;
  const sessionAiCreditsTotal = typeof last.telemetry?.usage?.sessionAiCreditsTotal === "number"
    ? last.telemetry.usage.sessionAiCreditsTotal
    : null;

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let modelCalls = 0;
  let toolCalls = 0;
  let maxContext = 0;
  let compactions = 0;
  for (const run of observed) {
    inputTokens += n(run.telemetry?.usage?.inputTokens);
    cacheReadTokens += n(run.telemetry?.usage?.cacheReadTokens);
    modelCalls += n(run.telemetry?.usage?.modelCalls);
    toolCalls += n(run.telemetry?.tools?.total);
    maxContext = Math.max(maxContext, n(run.telemetry?.context?.maxUtilizationPct));
    compactions += n(run.telemetry?.context?.compactions);
  }

  const cacheDenominator = inputTokens + cacheReadTokens;
  const cacheReadShare = cacheDenominator > 0 ? cacheReadTokens / cacheDenominator : null;
  const inputPerCall = modelCalls > 0 ? inputTokens / modelCalls : 0;
  const toolsPerCall = modelCalls > 0 ? toolCalls / modelCalls : 0;
  const cap = currentCap ?? null;

  let score = 0;
  const reasons: string[] = [];

  // Scouts are intentionally cheap evidence gatherers. Token volume/cache
  // quality alone must not trigger rollover while the scout is still well
  // below its advisory cost target. Otherwise a successful 1-credit Luna pass
  // gets treated like an expensive Sonnet session.
  if (role === "scout" || role === "validator" || role === "writer" || role === "planner") {
    const target = targetAiCredits ?? (role === "scout" ? 12 : role === "validator" ? 8 : 6);
    const spent = sessionAiCreditsTotal ?? 0;

    if (compactions > 0) {
      score += 3;
      reasons.push(`${role === "scout" ? "Scout" : role === "validator" ? "Validator" : role === "planner" ? "Planner" : "Writer"} compacted context ${compactions} time(s).`);
    }
    if (maxContext >= 75) {
      score += 3;
      reasons.push(`${role === "scout" ? "Scout" : role === "validator" ? "Validator" : role === "planner" ? "Planner" : "Writer"} context utilization reached ${maxContext.toFixed(1)}% (>=75%).`);
    }

    if (spent >= target * 1.5) {
      score += 3;
      reasons.push(`${role === "scout" ? "Scout" : role === "validator" ? "Validator" : role === "planner" ? "Planner" : "Writer"} spent ${spent.toFixed(2)} credits, >=150% of soft target ${target.toFixed(2)}.`);
    } else if (spent >= target) {
      score += 2;
      reasons.push(`${role === "scout" ? "Scout" : role === "validator" ? "Validator" : role === "planner" ? "Planner" : "Writer"} reached/exceeded soft target: ${spent.toFixed(2)} / ${target.toFixed(2)} credits.`);
    } else {
      reasons.push(`${role === "scout" ? "Scout" : role === "validator" ? "Validator" : role === "planner" ? "Planner" : "Writer"} remains below soft target: ${spent.toFixed(2)} / ${target.toFixed(2)} credits.`);
    }

    // Context-efficiency signals only matter for scouts after multiple turns.
    // A single cheap read-heavy pass is expected and should not be rolled over
    // merely because cache share is low or fresh input is large.
    if (observed.length >= 2) {
      if (cacheReadShare != null && cacheReadShare < 0.40) {
        score += 1;
        reasons.push(`Across ${observed.length} ${role} turns, prompt cache share is only ${(cacheReadShare * 100).toFixed(1)}% (<40%).`);
      }
      if (inputTokens >= 300_000) {
        score += 1;
        reasons.push(`Across ${observed.length} ${role} turns, fresh input reached ${Math.round(inputTokens).toLocaleString()} tokens.`);
      }
      if (inputPerCall >= 35_000) {
        score += 1;
        reasons.push(`${role === "scout" ? "Scout" : role === "validator" ? "Validator" : role === "planner" ? "Planner" : "Writer"} model calls average ${Math.round(inputPerCall).toLocaleString()} fresh input tokens each.`);
      }
      if (modelCalls >= 6 && toolsPerCall < 0.5) {
        score += 1;
        reasons.push(`${role === "scout" ? "Scout" : role === "validator" ? "Validator" : role === "planner" ? "Planner" : "Writer"} became context-heavy: ${modelCalls} model calls vs ${toolCalls} tool calls.`);
      }
    } else if ((cacheReadShare != null && cacheReadShare < 0.60) || inputTokens >= 150_000) {
      reasons.push(`Single-turn token/cache pressure is informational for a cheap ${role} and does not by itself justify rollover.`);
    }

    let recommendation: RolloverRecommendation["recommendation"];
    if (spent < target && compactions === 0 && maxContext < 75) {
      recommendation = "continue";
      score = Math.min(score, 1);
    } else if (score >= 3) {
      recommendation = "rollover";
    } else if (score >= 2) {
      recommendation = "ask";
    } else {
      recommendation = "continue";
    }

    return {
      recommendation,
      score,
      role,
      targetAiCredits: target,
      sessionAiCreditsTotal,
      currentCap: cap,
      recentCacheReadShare: cacheReadShare,
      recentInputTokens: inputTokens,
      recentModelCalls: modelCalls,
      recentToolCalls: toolCalls,
      maxContextUtilizationPct: maxContext,
      compactions,
      reasons,
    };
  }

  // V4.5: implementation lanes are governed by their soft target before the
  // much larger SDK hard cap. This prevents cheap workers from silently growing
  // into 20-30 credit coworker sessions just because the account cap is 30.
  if (sessionAiCreditsTotal != null && targetAiCredits != null && sessionAiCreditsTotal >= targetAiCredits * 1.5) {
    score += 3;
    reasons.push(`Implementation session spent ${sessionAiCreditsTotal.toFixed(2)} credits, >=150% of soft target ${targetAiCredits.toFixed(2)}.`);
  } else if (sessionAiCreditsTotal != null && targetAiCredits != null && sessionAiCreditsTotal >= targetAiCredits) {
    score += 2;
    reasons.push(`Implementation session reached/exceeded soft target: ${sessionAiCreditsTotal.toFixed(2)} / ${targetAiCredits.toFixed(2)} credits.`);
  }

  // Implementation/reviewer sessions are materially more expensive, so token
  // and cache pressure are useful rollover signals even before the hard cap.
  if (sessionAiCreditsTotal != null && cap != null && sessionAiCreditsTotal >= cap * 0.75) {
    score += 2;
    reasons.push(`Session has consumed ${sessionAiCreditsTotal.toFixed(2)} / ${cap.toFixed(2)} credits (>=75% of cap).`);
  } else if (sessionAiCreditsTotal != null && sessionAiCreditsTotal >= 25) {
    score += 1;
    reasons.push(`Session is already expensive at ${sessionAiCreditsTotal.toFixed(2)} cumulative credits.`);
  }

  if (cacheReadShare != null && cacheReadShare < 0.60) {
    score += 1;
    reasons.push(`Recent prompt cache share is only ${(cacheReadShare * 100).toFixed(1)}% (<60%).`);
  }
  if (inputPerCall >= 25_000) {
    score += 1;
    reasons.push(`Recent model calls average ${Math.round(inputPerCall).toLocaleString()} fresh input tokens each.`);
  }
  if (inputTokens >= 150_000) {
    score += 1;
    reasons.push(`Last ${observed.length} observed turns processed ${Math.round(inputTokens).toLocaleString()} fresh input tokens.`);
  }
  if (maxContext >= 70) {
    score += 2;
    reasons.push(`Context utilization reached ${maxContext.toFixed(1)}%.`);
  }
  if (compactions > 0) {
    score += 2;
    reasons.push(`Session compacted context ${compactions} time(s).`);
  }
  if (modelCalls >= 4 && toolsPerCall < 0.75) {
    score += 1;
    reasons.push(`Context-heavy behavior: ${modelCalls} model calls vs ${toolCalls} tool calls in recent turns.`);
  }

  let recommendation: RolloverRecommendation["recommendation"];
  if (score >= 3) recommendation = "rollover";
  else if (
    score <= 1 &&
    (sessionAiCreditsTotal ?? 0) < (
      targetAiCredits != null
        ? targetAiCredits * 0.75
        : cap != null
          ? cap * 0.55
          : 15
    )
  ) recommendation = "continue";
  else recommendation = "ask";

  if (!reasons.length) reasons.push("No strong context-efficiency signal was detected.");

  return {
    recommendation,
    score,
    role,
    targetAiCredits,
    sessionAiCreditsTotal,
    currentCap: cap,
    recentCacheReadShare: cacheReadShare,
    recentInputTokens: inputTokens,
    recentModelCalls: modelCalls,
    recentToolCalls: toolCalls,
    maxContextUtilizationPct: maxContext,
    compactions,
    reasons,
  };
}
