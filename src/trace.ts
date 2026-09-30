import { aggregateRunTelemetry } from "./telemetry.js";

type AnyRun = Record<string, any>;

function n(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function add(target: Record<string, number>, key: string, value: number) {
  target[key] = (target[key] || 0) + value;
}

function isoMs(value: unknown) {
  const ms = Date.parse(String(value || ""));
  return Number.isFinite(ms) ? ms : 0;
}

function clip(value: unknown, max = 600) {
  const text = String(value ?? "").trim();
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

function validationDecision(run: AnyRun) {
  if (run.recommendedAction) return String(run.recommendedAction);
  const match = String(run.answer || "").match(/^VALIDATION_DECISION:\s*(stop|writer|cheap|default|deep|user_decision)\s*$/gim);
  return match?.at(-1)?.split(":").at(-1)?.trim().toLowerCase() || null;
}

function runOutcome(run: AnyRun) {
  if (run.error) return "error";
  if (run.cheapGovernorTriggered) return "cheap_governor";
  if (run.kind?.startsWith("worker.validator")) return validationDecision(run) || "validated";
  if (/rollover/.test(String(run.kind || ""))) return "rollover";
  return "completed";
}

function workerLike(run: AnyRun) {
  return String(run.kind || "").startsWith("worker.");
}

export function buildSessionTrace(
  allRuns: AnyRun[],
  messagesBack = 1,
  detail: "compact" | "full" = "compact",
  includeResults = false,
) {
  const markers = allRuns
    .filter((run) => run.kind === "supervisor.turn")
    .sort((a, b) => isoMs(a.createdAt) - isoMs(b.createdAt));

  if (!markers.length) {
    return {
      found: false,
      error: "No V4.5 supervisor turn markers exist yet. Start new work through the V4.5 orchestrate skill/agent, then trace it.",
      messagesBack,
      markerCount: 0,
    };
  }

  const depth = Math.max(1, Math.floor(messagesBack));
  const markerIndex = markers.length - depth;
  if (markerIndex < 0) {
    return {
      found: false,
      error: `Only ${markers.length} marked supervisor message(s) are available; requested ${depth} back.`,
      messagesBack: depth,
      markerCount: markers.length,
    };
  }

  const startMarker = markers[markerIndex];
  const nextMarker = markers[markerIndex + 1] || null;
  const startMs = isoMs(startMarker.createdAt);
  const endMs = nextMarker ? isoMs(nextMarker.createdAt) : Number.POSITIVE_INFINITY;

  const selected = allRuns
    .filter((run) => run.kind !== "supervisor.turn")
    .filter((run) => {
      const at = isoMs(run.createdAt || run.finishedAt);
      return at >= startMs && at < endMs;
    })
    .sort((a, b) => isoMs(a.createdAt || a.finishedAt) - isoMs(b.createdAt || b.finishedAt));

  const workerRuns = selected.filter(workerLike);
  const aggregate = aggregateRunTelemetry(workerRuns);
  const creditsByRole: Record<string, number> = {};
  const creditsByProfile: Record<string, number> = {};
  let validatorImplementationRoutes = 0;
  let scoutAfterValidator = 0;
  let cheapGovernorTriggers = 0;
  let rolloverRuns = 0;
  let failedRuns = 0;
  let repeatedFailureFingerprints = 0;
  const failureFingerprints: Record<string, number> = {};

  for (let i = 0; i < workerRuns.length; i++) {
    const run = workerRuns[i];
    const credits = n(run.telemetry?.usage?.aiCredits ?? run.aiCredits);
    add(creditsByRole, String(run.role || "implementation"), credits);
    add(creditsByProfile, String(run.profile || "unknown"), credits);
    if (run.error) failedRuns += 1;
    if (run.cheapGovernorTriggered) cheapGovernorTriggers += 1;
    if (/rollover/.test(String(run.kind || ""))) rolloverRuns += 1;

    if (run.kind?.startsWith("worker.validator")) {
      const action = validationDecision(run);
      if (["cheap", "default", "deep"].includes(String(action))) validatorImplementationRoutes += 1;
      const next = workerRuns[i + 1];
      if (next?.role === "scout") scoutAfterValidator += 1;
      const fingerprint = String(run.validationFailure?.fingerprint || run.failure?.fingerprint || "").trim();
      if (fingerprint) add(failureFingerprints, fingerprint, 1);
    }
  }

  for (const count of Object.values(failureFingerprints)) {
    if (count > 1) repeatedFailureFingerprints += count - 1;
  }

  const runs = workerRuns.map((run) => {
    const base: Record<string, any> = {
      runId: run.runId ?? null,
      kind: run.kind ?? null,
      taskId: run.taskId ?? null,
      sessionId: run.sessionId ?? null,
      role: run.role ?? (run.profile === "validator" ? "validator" : run.profile === "scout" ? "scout" : run.profile === "writer" ? "writer" : "implementation"),
      profile: run.profile ?? null,
      model: run.model ?? null,
      startedAt: run.createdAt ?? null,
      finishedAt: run.finishedAt ?? null,
      durationMs: run.telemetry?.durationMs ?? null,
      aiCredits: run.telemetry?.usage?.aiCredits ?? run.aiCredits ?? null,
      modelCalls: run.telemetry?.usage?.modelCalls ?? null,
      toolCalls: run.telemetry?.tools?.total ?? null,
      toolFailures: run.telemetry?.tools?.failures ?? null,
      contextPct: run.telemetry?.context?.maxUtilizationPct ?? null,
      compactions: run.telemetry?.context?.compactions ?? null,
      outcome: runOutcome(run),
      validationFailure: run.validationFailure ?? run.failure ?? null,
    };
    if (detail === "full") {
      base.inputTokens = run.telemetry?.usage?.inputTokens ?? null;
      base.outputTokens = run.telemetry?.usage?.outputTokens ?? null;
      base.reasoningTokens = run.telemetry?.usage?.reasoningTokens ?? null;
      base.cacheReadTokens = run.telemetry?.usage?.cacheReadTokens ?? null;
      base.cacheWriteTokens = run.telemetry?.usage?.cacheWriteTokens ?? null;
      base.cacheReadShare = run.telemetry?.usage?.cacheReadShare ?? null;
      base.modelMetrics = run.telemetry?.usage?.modelMetrics ?? null;
      base.toolsByName = run.telemetry?.tools?.byName ?? null;
      base.toolFailuresByName = run.telemetry?.tools?.failuresByName ?? null;
      base.recoveredFromSessionId = run.recoveredFromSessionId ?? null;
    }
    if (includeResults) base.resultExcerpt = clip(run.answer || run.error || "", detail === "full" ? 1800 : 600);
    return base;
  });

  const flags: string[] = [];
  if (scoutAfterValidator > 0) flags.push(`${scoutAfterValidator} Validator→Scout bounce(s): inspect whether FIX_PACK could route directly to cheap.`);
  if (repeatedFailureFingerprints > 0) flags.push(`${repeatedFailureFingerprints} repeated validation failure fingerprint(s): possible rework loop.`);
  if (cheapGovernorTriggers > 0) flags.push(`${cheapGovernorTriggers} cheap governor trigger(s): slice may still be too broad.`);
  if (aggregate.totals.toolFailures > 0) flags.push(`${aggregate.totals.toolFailures} tool failure(s) observed.`);

  return {
    found: true,
    formatVersion: 1,
    selection: {
      messagesBack: depth,
      markerId: startMarker.runId,
      client: startMarker.client || null,
      label: startMarker.label || null,
      from: startMarker.createdAt,
      to: nextMarker?.createdAt || null,
      nextMarkerId: nextMarker?.runId || null,
    },
    totals: aggregate.totals,
    models: aggregate.models,
    creditsByRole,
    creditsByProfile,
    efficiency: {
      validatorImplementationRoutes,
      scoutAfterValidator,
      cheapGovernorTriggers,
      rolloverRuns,
      failedRuns,
      repeatedFailureFingerprints,
      flags,
    },
    runs,
    note: detail === "compact"
      ? "Compact V4.5 trace omits raw worker answers and high-cardinality tool/model detail. Re-run with detail=full or includeResults=true only when diagnosis needs it."
      : "Full V4.5 trace includes token/cache/tool breakdown but still avoids full raw worker transcripts unless includeResults=true.",
  };
}
