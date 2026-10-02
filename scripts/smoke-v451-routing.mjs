#!/usr/bin/env node
import { strict as assert } from "node:assert";
import { parseValidationDecision, parseValidationFailure, parseValidationDecomposition } from "../dist/validator.js";
import { parsePremiumProbePlan } from "../dist/premium.js";

const validation = [
  'VALIDATION_FAILURE_JSON: {"classification":"contract","localized":false,"rootCauseKnown":true,"scopeShape":"broad_decomposable","fingerprint":"soloist-runtime-packaging","criterionKeys":["runtime-launch","api-key-isolation"],"targetSymbols":["wrappers/soloist-audio/entrypoint.sh"],"failingChecks":["production launcher missing"],"expected":"real launcher","actual":"synthetic fixture only","recommendedProfile":"decompose","testHarness":{"reproCommands":["go test ./..."],"fixtureRequirements":["bearer token required"],"knownInvariants":["MP3 contract unchanged"],"doNotChange":["auth boundary"],"expectedIntermediateBehavior":["pending is bounded"],"suggestedTestSeam":"injected bridge"}}',
  'VALIDATION_DECOMPOSITION_JSON: {"reason":"launcher, isolation and packaging are independently verifiable","slices":[{"key":"launcher","goal":"add bounded Soloist launcher","allowedPaths":["wrappers/soloist-audio/entrypoint.sh"],"targetSymbols":["entrypoint.sh"],"acceptanceCriteria":["launcher starts with explicit output route"],"recommendedProfile":"cheap"}],"premiumSlice":null}',
  'VALIDATION_DECISION: decompose',
].join("\n");

assert.equal(parseValidationDecision(validation), "decompose");
const failure = parseValidationFailure(validation);
assert.ok(failure);
assert.equal(failure.scopeShape, "broad_decomposable");
assert.deepEqual(failure.criterionKeys, ["runtime-launch","api-key-isolation"]);
assert.equal(failure.testHarness?.fixtureRequirements[0], "bearer token required");

const decomposition = parseValidationDecomposition(validation);
assert.ok(decomposition);
assert.equal(decomposition.slices.length, 1);
assert.equal(decomposition.slices[0].recommendedProfile, "cheap");

const cheapPlan = parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"cheap_slices","reason":"work splits cleanly","sourcePackId":"VALID-abcd1234","revisionOfPlanId":null,"implementationReady":true,"coordinationRisk":null,"openDecisions":[],"externalEvidence":[],"slices":[{"key":"launcher","goal":"implement launcher","dependencies":[],"allowedPaths":["wrappers/soloist-audio/entrypoint.sh"],"targetSymbols":["entrypoint.sh"],"acceptanceCriteria":["starts correctly"],"doNotChange":[],"commitBucket":"","recommendedProfile":"cheap"}],"invalidatedSlices":[],"unchangedSlices":[],"defaultWork":null}'
);
assert.ok(cheapPlan);
assert.equal(cheapPlan.decision, "cheap_slices");
assert.equal(cheapPlan.slices.length, 1);

const defaultPlan = parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"default_required","reason":"security boundary is non-decomposable","sourcePackId":"VALID-abcd1234","revisionOfPlanId":null,"implementationReady":true,"coordinationRisk":null,"openDecisions":[],"externalEvidence":[],"slices":[],"invalidatedSlices":[],"unchangedSlices":[],"defaultWork":{"targetSymbols":["isolation.go:Boundary"],"ownedPaths":["isolation.go"],"intendedSemanticChange":"define one atomic secret-isolation boundary","cheapLimitation":"splitting ownership would invalidate the security invariant"}}'
);
assert.ok(defaultPlan);
assert.equal(defaultPlan.decision, "default_required");
assert.match(defaultPlan.defaultWork?.cheapLimitation || "", /security invariant/);

assert.equal(parsePremiumProbePlan(
  'PREMIUM_PROBE_JSON: {"decision":"default_required","reason":"broad","sourcePackId":"VALID-abcd1234","revisionOfPlanId":null,"implementationReady":false,"coordinationRisk":null,"openDecisions":[],"externalEvidence":[],"slices":[],"invalidatedSlices":[],"unchangedSlices":[],"defaultWork":null}'
), null);

process.stdout.write("V4.5.1 routing contract smoke passed\n");
