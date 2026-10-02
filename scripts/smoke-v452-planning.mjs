#!/usr/bin/env node
import { strict as assert } from "node:assert";
import { parseScoutCoordinationRisk } from "../dist/scout.js";
import { parsePremiumProbePlan } from "../dist/premium.js";
import { buildTaskTrace } from "../dist/trace.js";

const risk = parseScoutCoordinationRisk(
  'COORDINATION_RISK_JSON: {"schemaOrEntityChange":true,"apiContractChange":true,"serviceRepositoryContractChange":true,"eventOutboxSemantics":true,"migrationOrDdl":true,"testRestructure":true,"externalReadRoots":true,"contradictorySources":true,"commitPartitions":4,"architectureDecision":true,"crossSubsystemCount":7,"reason":"schema/API/events/tests/external requirements all move together"}',
  5,
);
assert.ok(risk);
assert.equal(risk.requiresPlanning, true);
assert.ok(risk.score >= 12);

const multiDecision = parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"user_decision","reason":"two independent ambiguities block different slices","sourcePackId":"EVID-abcd1234","revisionOfPlanId":null,"implementationReady":false,"coordinationRisk":{"score":12,"reason":"cross-contract"},"openDecisions":[{"key":"pause-storage","category":"architecture","question":"Persist quick pauses or event-only?","options":["table","bitacora/outbox"],"recommendation":"bitacora/outbox","reason":"source of truth changes","blockingSlices":["domain","events"]},{"key":"test-boundary","category":"validation","question":"Run tests in this task?","options":["yes","no"],"recommendation":"no","reason":"user execution policy is ambiguous","blockingSlices":["tests"]}],"externalEvidence":[],"slices":[{"key":"schema","goal":"update scheduled pause schema","dependencies":[],"allowedPaths":["src/main/resources/db"],"targetSymbols":["pausa_programada"],"acceptanceCriteria":["motivo is free text"],"doNotChange":["special attention has no motive"],"commitBucket":"refactor model","recommendedProfile":"cheap"}],"invalidatedSlices":[],"unchangedSlices":[],"defaultWork":null}'
);
assert.ok(multiDecision);
assert.equal(multiDecision.openDecisions.length, 2);
assert.equal(multiDecision.decision, "user_decision");

const delta = parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"cheap_slices","reason":"resolved ownership leaves bounded slices","sourcePackId":"EVID-abcd1234","revisionOfPlanId":"PLAN-deadbeef","implementationReady":true,"coordinationRisk":{"score":8,"reason":"still multi-contract"},"openDecisions":[],"externalEvidence":[],"slices":[{"key":"events","goal":"align outbox semantics","dependencies":["schema"],"allowedPaths":["src/main/java"],"targetSymbols":["PausaService"],"acceptanceCriteria":["quick pause emits common event"],"doNotChange":["no Pausa table"],"commitBucket":"implementation","recommendedProfile":"cheap"}],"invalidatedSlices":["old-domain"],"unchangedSlices":["schema"],"defaultWork":null}'
);
assert.ok(delta);
assert.equal(delta.revisionOfPlanId, "PLAN-deadbeef");
assert.deepEqual(delta.invalidatedSlices, ["old-domain"]);
assert.deepEqual(delta.unchangedSlices, ["schema"]);

assert.equal(parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"cheap_slices","reason":"invalid unresolved ambiguity","sourcePackId":"EVID-abcd1234","revisionOfPlanId":null,"implementationReady":true,"coordinationRisk":null,"openDecisions":[{"key":"x","category":"architecture","question":"Q?","options":[],"recommendation":"","reason":"blocks","blockingSlices":[]}],"externalEvidence":[],"slices":[{"key":"a","goal":"g","dependencies":[],"allowedPaths":[],"targetSymbols":[],"acceptanceCriteria":["ok"],"doNotChange":[],"commitBucket":"","recommendedProfile":"cheap"}],"invalidatedSlices":[],"unchangedSlices":[],"defaultWork":null}'
), null);

const trace = buildTaskTrace([
  { runId:"r1", kind:"worker.scout", taskId:"GT-001", profile:"scout", model:"gpt-6-luna", createdAt:"2026-09-30T18:00:00Z", finishedAt:"2026-09-30T18:01:00Z", aiCredits:1, telemetry:{durationMs:60000,usage:{aiCredits:1,modelCalls:2},tools:{total:2,failures:0},context:{compactions:0}} },
  { runId:"r2", kind:"worker.continue", taskId:"GT-001", role:"implementation", profile:"cheap", model:"mai-code-1.1-flash", createdAt:"2026-09-30T18:10:00Z", finishedAt:"2026-09-30T18:20:00Z", aiCredits:5, telemetry:{durationMs:600000,usage:{aiCredits:5,modelCalls:4},tools:{total:5,failures:0},context:{compactions:0}} },
  { runId:"other", kind:"worker.scout", taskId:"OTHER-001", createdAt:"2026-09-30T18:05:00Z", finishedAt:"2026-09-30T18:06:00Z", telemetry:{durationMs:60000,usage:{aiCredits:9},tools:{total:1},context:{}} },
], "GT-001", "full", true);
assert.equal(trace.found, true);
assert.equal(trace.selection.taskId, "GT-001");
assert.equal(trace.totals.runs, 2);
assert.equal(trace.totals.aiCredits, 6);

process.stdout.write("V4.5.2 adaptive planning smoke passed\n");
