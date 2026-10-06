#!/usr/bin/env node
import { strict as assert } from "node:assert";
import { parsePremiumProbePlan } from "../dist/premium.js";
import { buildSessionTrace } from "../dist/trace.js";

const external = parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"external_evidence_required","reason":"real Soloist sink contract is absent from repo","sourcePackId":"VALID-external1","revisionOfPlanId":null,"implementationReady":false,"coordinationRisk":{"score":6,"reason":"security/output contract coupled"},"openDecisions":[],"externalEvidence":[{"key":"soloist-output-contract","question":"How does Soloist select PulseAudio/PipeWire output?","acceptableSources":["official docs","source code","bounded runtime experiment"],"reason":"repo-local implementation cannot establish this behavior","blockingSlices":["packaging","audio-wiring"]}],"slices":[{"key":"argv-prep","goal":"remove outer argv key exposure","dependencies":[],"allowedPaths":["gateway/internal/worker/spotify_bridge.go"],"targetSymbols":["SoloistLauncher.Start"],"acceptanceCriteria":["outer argv has no raw key"],"doNotChange":["do not claim output wiring verified"],"commitBucket":"","recommendedProfile":"cheap"}],"invalidatedSlices":[],"unchangedSlices":[],"defaultWork":null}'
);
assert.ok(external);
assert.equal(external.decision, "external_evidence_required");
assert.equal(external.implementationReady, false);
assert.equal(external.externalEvidence.length, 1);
assert.equal(external.slices.length, 1);

assert.equal(parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"default_required","reason":"not ready","sourcePackId":"VALID-badready","revisionOfPlanId":null,"implementationReady":false,"coordinationRisk":null,"openDecisions":[],"externalEvidence":[],"slices":[],"invalidatedSlices":[],"unchangedSlices":[],"defaultWork":{"targetSymbols":["x"],"ownedPaths":["x.go"],"intendedSemanticChange":"edit x","cheapLimitation":"atomic"}}'
), null);

const hybrid = parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"default_required","reason":"cheap prep first, then one atomic remainder","sourcePackId":"VALID-hybrid1","revisionOfPlanId":null,"implementationReady":true,"coordinationRisk":{"score":8,"reason":"security/package"},"openDecisions":[],"externalEvidence":[],"slices":[{"key":"argv-fix","goal":"remove key exposure","dependencies":[],"allowedPaths":["gateway/internal/worker/spotify_bridge.go"],"targetSymbols":["SoloistLauncher.Start"],"acceptanceCriteria":["no raw key in outer argv"],"doNotChange":["fail closed"],"commitBucket":"security prep","recommendedProfile":"cheap"},{"key":"ready-fix","goal":"verify readiness","dependencies":["argv-fix"],"allowedPaths":["gateway/internal/worker/spotify_bridge.go"],"targetSymbols":["SoloistLauncher.Start"],"acceptanceCriteria":["ready only after checks"],"doNotChange":["fail closed"],"commitBucket":"security prep","recommendedProfile":"cheap"}],"invalidatedSlices":[],"unchangedSlices":[],"defaultWork":{"targetSymbols":["wrappers/spotify/Dockerfile"],"ownedPaths":["wrappers/spotify/Dockerfile"],"intendedSemanticChange":"package verified production launcher","cheapLimitation":"atomic packaging/output boundary"}}'
);
assert.ok(hybrid);
assert.equal(hybrid.decision, "default_required");
assert.equal(hybrid.implementationReady, true);
assert.equal(hybrid.slices.length, 2);

const trace = buildSessionTrace([
  { runId:"turn-a", kind:"supervisor.turn", createdAt:"2026-09-30T10:00:00Z", accountQuota:{premiumInteractions:{usedRequests:906,resetDate:"2026-10-01"}} },
  { runId:"planner", kind:"worker.premium_probe", taskId:"ZB-006", role:"planner", profile:"premium_probe", model:"claude-sonnet-5", createdAt:"2026-09-30T10:00:10Z", finishedAt:"2026-09-30T10:00:40Z", aiCredits:9.1, telemetry:{durationMs:30000,usage:{aiCredits:9.1,modelCalls:3},tools:{total:2,failures:0},context:{compactions:0}} },
  { runId:"turn-b", kind:"supervisor.turn", createdAt:"2026-09-30T10:01:00Z", accountQuota:{premiumInteractions:{usedRequests:906,resetDate:"2026-10-01"}} },
], 2, "full", false, null);
assert.equal(trace.found, true);
assert.equal(trace.formatVersion, 5);
assert.equal(trace.coverage.telemetryScope, "orchestrator-supervisor-workers");
assert.equal(trace.coverage.supervisorFacadeCalls, 0);
assert.equal(trace.quotaReconciliation.reconciliationStatus, "stale_counter_or_different_unit");
assert.equal("unattributedUnits" in trace.quotaReconciliation, false);

process.stdout.write("V4.5.3 evidence-ready guards smoke passed\n");
