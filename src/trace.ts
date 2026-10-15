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
  const match = String(run.answer || "").match(/^VALIDATION_DECISION:\s*(stop|writer|cheap|decompose|premium_probe|default|deep|user_decision)\s*$/gim);
  return match?.at(-1)?.split(":").at(-1)?.trim().toLowerCase() || null;
}

function runOutcome(run: AnyRun) {
  if (run.error) return "error";
  if (run.cheapGovernorTriggered) return "cheap_governor";
  if (run.kind === "worker.premium_probe") return run.premiumProbeDecision || "planned";
  if (run.kind?.startsWith("worker.validator")) return validationDecision(run) || "validated";
  if (/rollover/.test(String(run.kind || ""))) return "rollover";
  return "completed";
}

function workerLike(run: AnyRun) {
  return String(run.kind || "").startsWith("worker.") || run.kind === "utility.run";
}
function facadeLike(run: AnyRun) {
  return run.kind === "supervisor.facade.call";
}
export function aggregateSupervisorFacade(runs: AnyRun[]) {
  const byTool: Record<string,{calls:number;successes:number;failures:number;contractErrors:number}> = {};
  const seen = new Map<string,AnyRun>();
  let successes=0,failures=0,contractErrors=0,retries=0,schemaProbeLikeRetries=0,artifactPaginationCalls=0,pollingCalls=0,sameToolRepairs=0;
  // Friction counters (v7.6): blocked context, missing paths, repeated pagination of one artifact, small pages, and timing.
  let blockedContext=0,pathNotFound=0,repeatedRead=0,smallPageReads=0;
  const paginationsByArtifact=new Map<string,number>(),durations:number[]=[],idle:number[]=[];
  for (const run of runs) {
    const r:AnyRun=run;
    const error=String(r.error??"");
    if(error.includes("work_context_required"))blockedContext+=1;
    if(/ENOENT|APP_PLAN_IMPORT_INVALID/.test(error))pathNotFound+=1;
    if(Number.isFinite(Number(r.durationMs)))durations.push(Number(r.durationMs));
    const tool=String(run.tool||"unknown");
    const bucket=byTool[tool]??={calls:0,successes:0,failures:0,contractErrors:0};
    bucket.calls+=1;
    if(run.success===true){successes+=1;bucket.successes+=1;}else{failures+=1;bucket.failures+=1;}
    if(run.failureClass==="contract"){contractErrors+=1;bucket.contractErrors+=1;}
    const operationClass=String(run.operationClass||"operation");
    if(operationClass==="artifact_pagination")artifactPaginationCalls+=1;
    if(operationClass==="artifact_pagination"&&typeof r.artifactId==="string"){const n=(paginationsByArtifact.get(r.artifactId)??0)+1;paginationsByArtifact.set(r.artifactId,n);if(n>3)repeatedRead+=1;}
    if(operationClass==="artifact_pagination"&&Number(r.pageLimit)>0&&Number(r.pageLimit)<4000)smallPageReads+=1;
    if(operationClass==="polling")pollingCalls+=1;
    const key=[tool,run.action??'',run.client??"",run.requestId??"",run.taskId??""].join("|");
    const prior=seen.get(key);
    if(prior?.success===false&&!(prior.operationKey&&run.operationKey&&prior.operationKey!==run.operationKey)&&operationClass!=="artifact_pagination"&&operationClass!=="polling"){
      retries+=1;
      if(prior.success===false)sameToolRepairs+=1;
      if(prior.failureClass==="contract")schemaProbeLikeRetries+=1;
    }
    seen.set(key,run);
  }
  // Idle time between consecutive calls of the same task: client/model time, not server time.
  const ordered=[...runs].filter(r=>r.createdAt&&r.taskId).sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
  for(let i=1;i<ordered.length;i++){if(ordered[i].taskId!==ordered[i-1].taskId)continue;const gap=Date.parse(ordered[i].createdAt)-Date.parse(ordered[i-1].finishedAt??ordered[i-1].createdAt);if(Number.isFinite(gap)&&gap>=0)idle.push(gap);}
  const summarize=(xs:number[])=>xs.length?{samples:xs.length,mean:Math.round(xs.reduce((a,b)=>a+b,0)/xs.length),max:Math.max(...xs)}:{samples:0,mean:null,max:null};
  return {blockedContext,pathNotFound,repeatedRead,smallPageReads,durationMs:summarize(durations),idleBetweenCallsMs:summarize(idle),calls:runs.length,successes,failures,contractErrors,retries,schemaProbeLikeRetries,artifactPaginationCalls,pollingCalls,sameToolRepairs,byTool,retryIdentityCoverage:{actionObserved:runs.filter(r=>typeof r.action==="string").length,legacyWithoutAction:runs.filter(r=>r.action===undefined).length},retryDefinition:"Same tool/action after failure; distinct known operation keys excluded. Legacy records without action use tool-only inference."};
}

function quotaSnapshotUsed(snapshot: AnyRun | null | undefined) {
  if (!snapshot) return null;
  const premium = snapshot.premiumInteractions || snapshot.premium_interactions || snapshot["premium_interactions"];
  const used = premium?.usedRequests;
  return typeof used === "number" && Number.isFinite(used) ? used : null;
}

function quotaSnapshotReset(snapshot: AnyRun | null | undefined) {
  if (!snapshot) return null;
  const premium = snapshot.premiumInteractions || snapshot.premium_interactions || snapshot["premium_interactions"];
  return premium?.resetDate ? String(premium.resetDate) : null;
}

export function buildSessionTrace(
  allRuns: AnyRun[],
  messagesBack = 1,
  detail: "compact" | "full" = "compact",
  includeResults = false,
  currentAccountQuota: AnyRun | null = null,
) {
  const markers = allRuns
    .filter((run) => run.kind === "supervisor.turn")
    .sort((a, b) => isoMs(a.createdAt) - isoMs(b.createdAt));

  if (!markers.length) {
    return {
      found: false,
      error: "No V4.5+ supervisor turn markers exist yet. Start new work through the orchestrate skill/agent, then trace it.",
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
  const supervisorCalls = selected.filter(facadeLike);
  const supervisor = aggregateSupervisorFacade(supervisorCalls);
  const aggregate = aggregateRunTelemetry(workerRuns);
  const creditsByRole: Record<string, number> = {};
  const creditsByProfile: Record<string, number> = {};
  let validatorImplementationRoutes = 0;
  let scoutAfterValidator = 0;
  let cheapGovernorTriggers = 0;
  let rolloverRuns = 0;
  let preauthorizedRolloverRuns = 0;
  let premiumEnvelopeRuns = 0;
  let externalEvidencePlannerRuns = 0;
  let implementationReadyPlannerRuns = 0;
  let failedRuns = 0;
  let workerStops = 0;
  let ownershipGuardRuns = 0;
  let ownershipGuardDurationMs = 0;
  let ownershipGuardCredits = 0;
  let validationInfrastructureRuns = 0;
  let validationInfrastructureDurationMs = 0;
  let validationInfrastructureCredits = 0;
  const avoidableRunIds=new Set<string>();
  let repeatedFailureFingerprints = 0;
  let validatorToCheapCycles = 0;
  let repairChainDepth = 0;
  let currentRepairChainDepth = 0;
  let creditsInRepairChains = 0;
  const failureFingerprints: Record<string, number> = {};
  const criterionOccurrences: Record<string, number> = {};

  for (let i = 0; i < workerRuns.length; i++) {
    const run = workerRuns[i];
    const credits = n(run.telemetry?.usage?.aiCredits ?? run.aiCredits);
    add(creditsByRole, String(run.role || "implementation"), credits);
    add(creditsByProfile, String(run.profile || "unknown"), credits);
    if (run.error) failedRuns += 1;
    const duration=n(run.telemetry?.durationMs??run.durationMs);
    const errorText=String(run.error??'');
    if(/EXECUTION_OWNERSHIP_GUARD|execution ownership guard/i.test(errorText)){
      ownershipGuardRuns+=1;ownershipGuardDurationMs+=duration;ownershipGuardCredits+=credits;if(run.runId)avoidableRunIds.add(String(run.runId));
    }
    const infraClass=String(run.validationFailure?.classification??run.failure?.classification??'');
    const infraText=String(run.error??run.answer??run.result??'');
    if(run.kind?.startsWith('worker.validator')&&(infraClass==='infra'||/(?:m2\.conf|maven-wrapper|unable to download|network is unreachable|unknown host|toolchain|infrastructure blocker)/i.test(infraText))){
      validationInfrastructureRuns+=1;validationInfrastructureDurationMs+=duration;validationInfrastructureCredits+=credits;if(run.runId)avoidableRunIds.add(String(run.runId));
    }
    if(run.kind?.startsWith('worker.validator')&&validationDecision(run)==='stop')workerStops+=1;
    if (run.cheapGovernorTriggered) cheapGovernorTriggers += 1;
    if (/rollover/.test(String(run.kind || ""))) rolloverRuns += 1;
    if (run.rolloverAuthorizationUsed) preauthorizedRolloverRuns += 1;
    if (run.premiumExecutionAuthorizationUsed) premiumEnvelopeRuns += 1;
    if (run.kind === "worker.premium_probe" && run.premiumProbeDecision === "external_evidence_required") externalEvidencePlannerRuns += 1;
    if (run.kind === "worker.premium_probe" && run.implementationReady === true) implementationReadyPlannerRuns += 1;

    if (run.kind?.startsWith("worker.validator")) {
      const action = validationDecision(run);
      if (["cheap", "decompose", "premium_probe", "default", "deep"].includes(String(action))) validatorImplementationRoutes += 1;
      const next = workerRuns[i + 1];
      if (next?.role === "scout") scoutAfterValidator += 1;
      const fingerprint = String(run.validationFailure?.fingerprint || run.failure?.fingerprint || "").trim();
      if (fingerprint) add(failureFingerprints, fingerprint, 1);
      for (const key of (run.validationFailure?.criterionKeys || run.failure?.criterionKeys || [])) {
        const normalized = String(key || "").trim();
        if (normalized) add(criterionOccurrences, normalized, 1);
      }

      const nextIsCheapImplementation =
        next &&
        (next.role === "implementation" || (!next.role && next.profile === "cheap")) &&
        next.profile === "cheap" &&
        ["cheap", "decompose"].includes(String(action));
      if (nextIsCheapImplementation) {
        validatorToCheapCycles += 1;
        currentRepairChainDepth += 1;
        repairChainDepth = Math.max(repairChainDepth, currentRepairChainDepth);
        creditsInRepairChains += credits + n(next.telemetry?.usage?.aiCredits ?? next.aiCredits);
      } else {
        currentRepairChainDepth = 0;
      }
    }
  }

  const progressiveRoots=workerRuns.filter(run=>run.kind==='worker.premium_probe'&&run.planningMode==='root');
  const groupExpansions=workerRuns.filter(run=>run.kind==='worker.premium_probe'&&run.planningMode==='group_expand');
  const firstRoot=progressiveRoots.at(0)??null;
  const firstReadyExpansion=groupExpansions.find(run=>run.implementationReady===true)??null;
  const firstRootMs=firstRoot?isoMs(firstRoot.createdAt||firstRoot.finishedAt):0;
  const firstReadyMs=firstReadyExpansion?isoMs(firstReadyExpansion.finishedAt||firstReadyExpansion.createdAt):0;
  const plannerCreditsUntilFirstReadyGroup=firstRoot&&firstReadyExpansion
    ? workerRuns.filter(run=>run.kind==='worker.premium_probe'&&isoMs(run.createdAt||run.finishedAt)>=firstRootMs&&isoMs(run.createdAt||run.finishedAt)<=firstReadyMs)
      .reduce((sum,run)=>sum+n(run.telemetry?.usage?.aiCredits??run.aiCredits),0)
    : null;
  const timeToFirstReadyGroupMs=firstRoot&&firstReadyExpansion?Math.max(0,firstReadyMs-firstRootMs):null;
  let plannerImplementationOverlapMs=0;
  for(const plannerRun of groupExpansions){
    const ps=isoMs(plannerRun.createdAt),pe=isoMs(plannerRun.finishedAt||plannerRun.createdAt);
    for(const implementationRun of workerRuns.filter(run=>run.role==='implementation')){
      const is=isoMs(implementationRun.createdAt),ie=isoMs(implementationRun.finishedAt||implementationRun.createdAt);
      plannerImplementationOverlapMs+=Math.max(0,Math.min(pe,ie)-Math.max(ps,is));
    }
  }
  const groupExpansionAiCredits=groupExpansions.reduce((sum,run)=>sum+n(run.telemetry?.usage?.aiCredits??run.aiCredits),0);

  for (const count of Object.values(failureFingerprints)) {
    if (count > 1) repeatedFailureFingerprints += count - 1;
  }
  const acceptanceCriterionReworkCount = Object.values(criterionOccurrences)
    .reduce((sum, count) => sum + Math.max(0, count - 1), 0);

  const runs = workerRuns.map((run) => {
    const base: Record<string, any> = {
      runId: run.runId ?? null,
      kind: run.kind ?? null,
      taskId: run.taskId ?? null,
      sessionId: run.sessionId ?? null,
      role: run.role ?? (run.profile === "validator" ? "validator" : run.profile === "scout" ? "scout" : run.profile === "writer" ? "writer" : (run.profile === "premium_probe" || run.profile === "planner_small") ? "planner" : "implementation"),
      profile: run.profile ?? null,
      model: run.model ?? null,
      startedAt: run.createdAt ?? null,
      finishedAt: run.finishedAt ?? null,
      durationMs: run.telemetry?.durationMs ?? null,
      aiCredits: run.telemetry?.usage?.aiCredits ?? run.aiCredits ?? null,
      modelCalls: run.telemetry?.usage?.modelCalls ?? null,
      toolCalls: run.telemetry?.tools?.total ?? null,
      toolFailures: run.telemetry?.tools?.failures ?? null,
      failureArtifactIds:run.telemetry?.tools?.failureArtifactIds ?? [],
      circuit:run.telemetry?.tools?.circuit ?? null,
      validationCheckFailures: run.telemetry?.tools?.validationCheckFailures ?? null,
      toolInfrastructureFailures: run.telemetry?.tools?.infrastructureFailures ?? null,
      editFailures: run.telemetry?.tools?.editFailures ?? null,
      toolTimeouts: run.telemetry?.tools?.timeouts ?? null,
      contextPct: run.telemetry?.context?.maxUtilizationPct ?? null,
      compactions: run.telemetry?.context?.compactions ?? null,
      outcome: runOutcome(run),
      validationFailure: run.validationFailure ?? run.failure ?? null,
      validationDecomposition: run.validationDecomposition ?? null,
      premiumProbeDecision: run.premiumProbeDecision ?? null,
      premiumProbePackId: run.premiumProbePackId ?? null,
      implementationReady: run.implementationReady ?? null,
      externalEvidenceCount: run.externalEvidenceCount ?? null,
      planningMode: run.planningMode ?? null,
      planId: run.planId ?? null,
      planSliceKey: run.planSliceKey ?? null,
      rolloverAuthorizationUsed: run.rolloverAuthorizationUsed ?? false,
      premiumExecutionAuthorizationUsed: run.premiumExecutionAuthorizationUsed ?? false,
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
    if (includeResults) base.resultExcerpt = clip(run.answer || run.error || "", detail === "full" ? 8000 : 1200);
    return base;
  });

  const startQuota = startMarker.accountQuota || null;
  const endQuota = nextMarker?.accountQuota || (!nextMarker ? currentAccountQuota : null);
  const startUsed = quotaSnapshotUsed(startQuota);
  const endUsed = quotaSnapshotUsed(endQuota);
  const startReset = quotaSnapshotReset(startQuota);
  const endReset = quotaSnapshotReset(endQuota);
  let quotaReconciliation: AnyRun = {
    available: false,
    reconciliationStatus: startUsed == null
      ? "start_snapshot_missing"
      : endUsed == null
        ? "end_snapshot_missing"
        : startReset && endReset && startReset !== endReset
          ? "reset_crossed"
          : "unknown",
    note: "premium_interactions.usedRequests is an account quota counter, not guaranteed to be synchronous or denominated in local aiCredits.",
  };
  if (
    startUsed != null &&
    endUsed != null &&
    (!startReset || !endReset || startReset === endReset)
  ) {
    const accountCounterDelta = endUsed - startUsed;
    const localAiCredits = aggregate.totals.aiCredits;
    const reconciliationStatus =
      accountCounterDelta === 0 && localAiCredits > 0
        ? "stale_counter_or_different_unit"
        : accountCounterDelta > 0 && localAiCredits === 0
          ? "account_activity_not_locally_observed"
          : accountCounterDelta > 0 && localAiCredits > 0
            ? "both_counters_moved"
            : "no_activity_observed";
    quotaReconciliation = {
      available: true,
      quotaKey: "premium_interactions",
      sdkCounterField: "usedRequests",
      startUsed,
      endUsed,
      accountCounterDelta,
      localAiCredits,
      reconciliationStatus,
      resetDate: endReset || startReset || null,
      note: "Do not subtract these values or interpret them as 1:1 accounting. V4.5.3 only reports whether the account counter and local aiCredit telemetry moved in the same trace window.",
    };
  }

  const flags: string[] = [];
  if (scoutAfterValidator > 0) flags.push(`${scoutAfterValidator} Validator→Scout bounce(s): inspect whether FIX_PACK could route directly to cheap.`);
  if (repeatedFailureFingerprints > 0) flags.push(`${repeatedFailureFingerprints} repeated validation failure fingerprint(s): possible same-root-cause loop.`);
  if (cheapGovernorTriggers > 0) flags.push(`${cheapGovernorTriggers} cheap governor trigger(s): slice may still be too broad.`);
  if (ownershipGuardRuns > 0) flags.push(`${ownershipGuardRuns} worker run(s) lost to execution-ownership output guards (${Math.round(ownershipGuardDurationMs)} ms, ${ownershipGuardCredits.toFixed(4)} credits).`);
  if (validationInfrastructureRuns > 0) flags.push(`${validationInfrastructureRuns} Validator run(s) spent on local toolchain/infrastructure blockers (${Math.round(validationInfrastructureDurationMs)} ms, ${validationInfrastructureCredits.toFixed(4)} credits).`);
  if (aggregate.totals.toolInfrastructureFailures > 0) flags.push(`${aggregate.totals.toolInfrastructureFailures} tool infrastructure failure(s) observed.`);
  if (aggregate.totals.editFailures > 0) flags.push(`${aggregate.totals.editFailures} edit/write failure(s) observed.`);
  if (aggregate.totals.toolTimeouts > 0) flags.push(`${aggregate.totals.toolTimeouts} tool timeout(s) observed.`);
  if (quotaReconciliation.available && quotaReconciliation.reconciliationStatus === "account_activity_not_locally_observed") {
    flags.push("Account quota counter moved while no local worker credits were observed in this trace window; inspect other Copilot activity or missing run telemetry.");
  }

  return {
    found: true,
    formatVersion: 4,
    selection: {
      messagesBack: depth,
      markerId: startMarker.runId,
      client: startMarker.client || null,
      label: startMarker.label || null,
      from: startMarker.createdAt,
      to: nextMarker?.createdAt || null,
      nextMarkerId: nextMarker?.runId || null,
      openEnded: !nextMarker,
      windowClosed: !!nextMarker,
      boundaryConfidence: startMarker.boundarySource === "begin_supervisor_turn" ? "known" : "legacy-marker",
    },
    coverage: {
      telemetryScope: supervisorCalls.length ? "supervisor-facade+orchestrator-workers" : "orchestrator-workers",
      fieldCoverage: Object.fromEntries([
        ["modelCalls", (r: any) => typeof r.telemetry?.usage?.modelCalls === "number"],
        ["toolCalls", (r: any) => typeof r.telemetry?.tools?.total === "number"],
        ["aiCredits", (r: any) => r.telemetry?.usage?.creditsObserved !== false && (typeof r.aiCredits === "number" || typeof r.telemetry?.usage?.aiCredits === "number")],
        ["inputTokens", (r: any) => typeof r.telemetry?.usage?.inputTokens === "number"],
        ["outputTokens", (r: any) => typeof r.telemetry?.usage?.outputTokens === "number"],
        ["contextPressure", (r: any) => typeof r.telemetry?.context?.maxUtilizationPct === "number"],
        ["progress", (r: any) => r.progress?.coverage === "observed-turn-boundaries"],
      ].map(([field, check]) => { const observed = workerRuns.filter(check as (r: any) => boolean).length; return [field, { observedRuns: observed, totalRuns: workerRuns.length, completeness: observed && observed === workerRuns.length ? "complete" : observed ? "partial" : "absent" }]; })),
      workerRuns: workerRuns.length,
      workerModelCalls: workerRuns.length && !workerRuns.some(r => typeof r.telemetry?.usage?.modelCalls === "number") ? null : aggregate.totals.modelCalls,
      workerToolCalls: workerRuns.length && !workerRuns.some(r => typeof r.telemetry?.tools?.total === "number") ? null : aggregate.totals.toolCalls,
      workerAiCredits: workerRuns.length && !workerRuns.some(r => r.telemetry?.usage?.creditsObserved !== false && (typeof r.aiCredits === "number" || typeof r.telemetry?.usage?.aiCredits === "number")) ? null : aggregate.totals.aiCredits,
      supervisorNativeToolsObserved: supervisorCalls.length > 0,
      supervisorFacadeCallsObserved: supervisorCalls.length > 0,
      supervisorTransportValidationObserved: false,
      telemetryCompleteness: workerRuns.length > 0 && workerRuns.every(r => typeof r.telemetry?.usage?.inputTokens === "number" && typeof r.telemetry?.usage?.modelCalls === "number" && typeof r.telemetry?.tools?.total === "number" && r.telemetry?.usage?.creditsObserved !== false && (typeof r.aiCredits === "number" || typeof r.telemetry?.usage?.aiCredits === "number")) ? "complete" : workerRuns.some(r => !!r.telemetry) ? "partial" : "absent",
    },
    warnings: [...(!supervisorCalls.length ? ["supervisor_activity_not_observed"] : []), "supervisor_transport_validation_not_observed", ...(!nextMarker ? ["open_window", "stale_marker_possible"] : []),
      ...(startMarker.boundarySource !== "begin_supervisor_turn" ? ["legacy_boundary"] : []),
      ...(workerRuns.some(r => !r.telemetry || r.telemetry?.usage?.creditsObserved === false) ? ["missing_worker_telemetry"] : [])],
    totals: aggregate.totals,
    supervisor,
    workers: aggregate.totals,
    workflowTotals: {
      supervisorCalls: supervisor.calls,
      supervisorFailures: supervisor.failures,
      supervisorContractErrors: supervisor.contractErrors,
      supervisorRetries: supervisor.retries,
      schemaProbeLikeRetries: supervisor.schemaProbeLikeRetries,
      artifactPaginationCalls: supervisor.artifactPaginationCalls,
      pollingCalls: supervisor.pollingCalls,
      sameToolRepairs: supervisor.sameToolRepairs,
      workerRuns: aggregate.totals.runs,
      workerModelCalls: aggregate.totals.modelCalls,
      workerToolCalls: aggregate.totals.toolCalls,
      workerRunFailures: failedRuns,
      workerStops,
      workerToolFailures: aggregate.totals.toolFailures,
      workerFailures: failedRuns,
      aiCredits: aggregate.totals.aiCredits,
    },
    models: aggregate.models,
    creditsByRole,
    creditsByProfile,
    quotaReconciliation,
    efficiency: {
      validatorImplementationRoutes,
      scoutAfterValidator,
      cheapGovernorTriggers,
      rolloverRuns,
      preauthorizedRolloverRuns,
      premiumEnvelopeRuns,
      externalEvidencePlannerRuns,
      implementationReadyPlannerRuns,
      failedRuns,
      workerStops,
      ownershipGuardRuns,
      ownershipGuardDurationMs,
      ownershipGuardCredits,
      validationInfrastructureRuns,
      validationInfrastructureDurationMs,
      validationInfrastructureCredits,
      avoidableRepairRuns:avoidableRunIds.size,
      avoidableRepairDurationMs:workerRuns.filter(r=>avoidableRunIds.has(String(r.runId))).reduce((sum,r)=>sum+n(r.telemetry?.durationMs??r.durationMs),0),
      avoidableRepairCredits:workerRuns.filter(r=>avoidableRunIds.has(String(r.runId))).reduce((sum,r)=>sum+n(r.telemetry?.usage?.aiCredits??r.aiCredits),0),
      repeatedFailureFingerprints,
      validatorToCheapCycles,
      repairChainDepth,
      creditsInRepairChains,
      acceptanceCriterionReworkCount,
      criterionOccurrences,
      progressiveRootRuns: progressiveRoots.length,
      groupExpansionRuns: groupExpansions.length,
      groupExpansionAiCredits,
      timeToFirstReadyGroupMs,
      plannerCreditsUntilFirstReadyGroup,
      plannerImplementationOverlapMs,
      pipeliningObserved: plannerImplementationOverlapMs > 0,
      flags,
    },
    runs,
    note: detail === "compact"
      ? "Compact V4.5.3 trace omits raw worker answers and high-cardinality tool/model detail. Validation-check failures are separated from infrastructure/edit/timeouts. Re-run with detail=full or includeResults=true only when diagnosis needs it."
      : "Full trace includes worker token/cache/tool breakdown plus supervisor-facade calls. MCP transport-level schema rejection happens before facade handlers and is explicitly marked unobserved; includeResults=true still controls raw worker excerpts.",
  };
}


export function buildTaskTrace(
  allRuns: AnyRun[],
  taskId: string,
  detail: "compact" | "full" = "compact",
  includeResults = false,
) {
  const taskRuns = allRuns
    .filter((run) => workerLike(run) && run.taskId === taskId)
    .sort((a, b) => isoMs(a.createdAt || a.finishedAt) - isoMs(b.createdAt || b.finishedAt));

  if (!taskRuns.length) {
    return { found: false, error: `No observed worker runs for task ${taskId}.`, taskId };
  }

  const firstMs = isoMs(taskRuns[0].createdAt || taskRuns[0].finishedAt);
  const lastMs = isoMs(taskRuns.at(-1)?.finishedAt || taskRuns.at(-1)?.createdAt);
  const startAt = new Date(Math.max(0, firstMs - 1)).toISOString();
  const endAt = new Date(lastMs + 1).toISOString();
  const synthetic = [
    { runId: `task-start-${taskId}`, kind: "supervisor.turn", client: "task-trace", label: taskId, createdAt: startAt },
    ...taskRuns,
    { runId: `task-end-${taskId}`, kind: "supervisor.turn", client: "task-trace", label: taskId, createdAt: endAt },
  ];
  const report: AnyRun = buildSessionTrace(synthetic, 2, detail, includeResults, null);
  if (!report.found) return report;
  report.selection = {
    scope: "task",
    taskId,
    from: taskRuns[0].createdAt || taskRuns[0].finishedAt || null,
    to: taskRuns.at(-1)?.finishedAt || taskRuns.at(-1)?.createdAt || null,
    wallClockMs: Math.max(0, lastMs - firstMs),
    runCount: taskRuns.length,
  };
  report.quotaReconciliation = {
    available: false,
    reason: "task_trace_spans_multiple_user_turns; use message trace for boundary quota reconciliation",
  };
  report.note = detail === "full"
    ? "Task-full trace spans every persisted worker run for the durable task. With includeResults=true, each worker result is included up to 8k characters."
    : "Task trace spans every persisted worker run for the durable task, independent of supervisor message markers.";
  return report;
}
