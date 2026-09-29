type AnyRecord = Record<string, any>;

type UsageSnapshot = {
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
    totalNanoAiu: n(metrics?.totalNanoAiu),
    totalPremiumRequestCost: n(metrics?.totalPremiumRequestCost),
    modelMetrics,
  };
}

export async function safeUsageSnapshot(session: any): Promise<UsageSnapshot> {
  try {
    return snapshotUsageMetrics(await session.rpc.usage.getMetrics());
  } catch {
    return { totalNanoAiu: 0, totalPremiumRequestCost: 0, modelMetrics: {} };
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
    aiCredits: Math.max(0, after.totalNanoAiu - before.totalNanoAiu) / 1e9,
    sessionAiCreditsTotal: after.totalNanoAiu / 1e9,
    premiumRequestCostDelta: Math.max(0, after.totalPremiumRequestCost - before.totalPremiumRequestCost),
    modelMetrics,
  };
}

export function attachTurnTelemetry(session: any) {
  const startedAtMs = Date.now();
  const toolStarts = new Map<string, { name: string; at: number }>();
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
    if (toolCallId) toolStarts.set(toolCallId, { name: toolName, at: Date.now() });
  });

  session.on("tool.execution_complete", (event: any) => {
    const d = event.data || {};
    const toolCallId = String(d.toolCallId || "");
    const started = toolStarts.get(toolCallId);
    const toolName = started?.name || "unknown";
    if (d.success) live.toolSuccesses += 1;
    else {
      live.toolFailures += 1;
      addRecord(toolFailuresByName, toolName);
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
    if (d.success) live.compactions += 1;
    live.compactionTokensRemoved += n(d.tokensRemoved);
  });

  session.on("subagent.started", () => { live.subagentsStarted += 1; });
  session.on("subagent.completed", () => { live.subagentsCompleted += 1; });
  session.on("subagent.failed", () => { live.subagentsFailed += 1; });

  return {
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
          total: live.toolCalls,
          successes: live.toolSuccesses,
          failures: live.toolFailures,
          byName: toolCallsByName,
          failuresByName: toolFailuresByName,
          durationMsByName: toolDurationMsByName,
        },
        context: {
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
      recoveredFromSessionId: run.recoveredFromSessionId ?? null,
    })),
  };
}
