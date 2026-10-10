#!/usr/bin/env node
// Offline registration/audit only. Never launches clients, workers, or model probes.
import {readFile, writeFile} from 'node:fs/promises';
import {createHash, randomInt} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {assessCheapTaskDifficulty} from '../dist/cheap-assessment.js';

const inputKeys = ['prompt', 'fixtureManifest', 'oracle', 'runtimeManifest', 'configuration'];
const variants = ['bounded', 'coupled'];
const causes = ['model', 'mcp', 'provider', 'environment', 'oracle', 'harness', 'unknown'];
const fail = message => { throw Error('CHEAP_PAIR_PROTOCOL: '+message); };
const digest = value => createHash('sha256').update(value).digest('hex');
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
const jsonDigest = value => digest(JSON.stringify(canonical(value)));
const equal = (a,b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
function nonblank(value, label) {
  if (typeof value !== 'string' || !value.trim()) fail(label+' must be nonblank');
  return value;
}
function date(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) fail(label+' must be an ISO timestamp');
  return Date.parse(value);
}
function amount(value, label, unknown = true) {
  if (unknown && value === null) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail(label+' must be nonnegative or explicitly null when unobserved');
}
async function inputs(paths) {
  if (!paths || Object.keys(paths).length !== inputKeys.length || Object.keys(paths).some(k => !inputKeys.includes(k))) fail('all five canonical input paths required');
  const result = {};
  for (const key of inputKeys) {
    const file = path.resolve(nonblank(paths[key], key));
    result[key] = {path:file, sha256:digest(await readFile(file))};
  }
  return result;
}
export async function readRegistration(file) {
  const record = JSON.parse(await readFile(file, 'utf8'));
  const {sha256, ...body} = record;
  if (record.schemaVersion !== 1 || sha256 !== jsonDigest(body)) fail('registration digest mismatch');
  if (!equal(assessCheapTaskDifficulty(record.assessment.features, record.assessment.weights), record.assessment)) fail('assessment mismatch');
  return record;
}
export async function registerCheapPair(spec, output, parentFile = null) {
  if (!['codex', 'antigravity'].includes(spec.client)) fail('client must be codex or antigravity');
  for (const key of ['family', 'taskKey', 'gapEvidence']) nonblank(spec[key], key);
  if (!['bounded','coupled','configured'].includes(spec.expectedChoice)) fail('expectedChoice required; no numeric score selection');
  const frozenInputs = await inputs(spec.paths);
  const configurationBytes = await readFile(frozenInputs.configuration.path);
  if (digest(configurationBytes) !== frozenInputs.configuration.sha256) fail('configuration changed during registration');
  const config = JSON.parse(configurationBytes.toString('utf8'));
  const models = Object.fromEntries(variants.map(k => [k, nonblank(config.cheapVariants?.[k]?.model, 'exact '+k+' model mapping')]));
  if (models.bounded === models.coupled) fail('paired variants require distinct exact models');
  const assessment = assessCheapTaskDifficulty(spec.features, spec.weights);
  let order = spec.armOrder ?? (randomInt(2) ? ['bounded','coupled'] : ['coupled','bounded']);
  if (!Array.isArray(order) || order.length !== 2 || new Set(order).size !== 2 || order.some(k => !variants.includes(k))) fail('armOrder must contain each canonical variant once');
  let parent = null;
  if (parentFile) {
    const previous = await readRegistration(parentFile);
    if (previous.parent) fail('one explicit post-exploration revision supported; no revision chain');
    for (const key of ['client','family','taskKey']) if (spec[key] !== previous[key]) fail('revision changes '+key);
    if (!equal(frozenInputs, previous.inputs) || !equal(models, previous.models)) fail('revision changes frozen experiment inputs');
    nonblank(spec.revisionReason, 'revisionReason');
    if (spec.armOrder && !equal(spec.armOrder, previous.armOrder)) fail('revision changes arm order');
    order = previous.armOrder;
    parent = {path:path.resolve(parentFile), sha256:previous.sha256, createdAt:previous.createdAt};
  } else if (spec.revisionReason !== undefined) fail('revisionReason requires an initial registration');
  const createdAt = new Date().toISOString();
  if (parent && Date.parse(createdAt) < date(parent.createdAt, 'parent.createdAt')) fail('local clock precedes parent');
  const body = {schemaVersion:1, stage:parent ? 'post-exploration' : 'initial', createdAt,
    client:spec.client, family:spec.family, taskKey:spec.taskKey, inputs:frozenInputs, models,
    armOrder:order, assessment, gapEvidence:spec.gapEvidence, expectedChoice:spec.expectedChoice,
    parent, revisionReason:parent ? spec.revisionReason : null,
    attestation:'Local registration only. A digest detects edits; it is not a trusted timestamp or proof that a client executed these inputs.'};
  if (!equal(await inputs(spec.paths), frozenInputs)) fail('inputs changed during registration');
  const record = {...body, sha256:jsonDigest(body)};
  await writeFile(output, JSON.stringify(record,null,2)+'\n', {flag:'wx',mode:0o600});
  return record;
}
export async function verifyCheapPairInputs(record) {
  const current = await inputs(Object.fromEntries(inputKeys.map(k => [k, record.inputs[k].path])));
  if (!equal(current, record.inputs)) fail('input drift; do not launch either arm');
  if (record.parent) {
    const initial = await readRegistration(record.parent.path);
    if (initial.sha256 !== record.parent.sha256) fail('initial assessment changed');
  }
  return {sha256:record.sha256, models:record.models, inputsUnchanged:true};
}
export function compareCheapPair(record, outcomes) {
  if (!Array.isArray(outcomes.arms) || outcomes.arms.length !== 2) fail('both actual arms required; shadow predictions are not outcomes');
  const seen = new Set();
  for (const arm of outcomes.arms) {
    if (!variants.includes(arm.variant) || seen.has(arm.variant)) fail('each canonical arm must occur once');
    seen.add(arm.variant);
    if (arm.registrationSha256 !== record.sha256) fail('wrong registration');
    if (arm.observedModel !== record.models[arm.variant] && arm.observedModel !== null) fail('wrong actual model identity');
    if (arm.observedModel === null && arm.oraclePassed !== null) fail('unobserved model cannot provide model-quality evidence');
    if (arm.client !== record.client || !equal(arm.inputHashes, Object.fromEntries(inputKeys.map(k => [k, record.inputs[k].sha256])))) fail('client or controlled inputs differ');
    if (date(arm.startedAt,'startedAt') < date(record.createdAt,'createdAt') || date(arm.finishedAt,'finishedAt') < Date.parse(arm.startedAt)) fail('arm predates registration or has invalid end');
    if (![true,false,null].includes(arm.oraclePassed) || typeof arm.durableClosed !== 'boolean') fail('explicit oracle and closure outcomes required');
    if (typeof arm.oracleResultSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(arm.oracleResultSha256)) fail('oracle result artifact digest required');
    for (const key of ['workerCredits','supervisorCredits']) amount(arm[key],key);
    amount(arm.durationMs,'durationMs',false);
    if (!Number.isInteger(arm.recoveries) || arm.recoveries < 0 || arm.recoveryCostIncluded !== true) fail('explicit recovery count and inclusive costs required');
    if (!Array.isArray(arm.failureCauses) || arm.failureCauses.some(k => !causes.includes(k)) || ((arm.oraclePassed !== true || !arm.durableClosed) && !arm.failureCauses.length)) fail('attribute failures, including unknown; no omitted cause');
  }
  const bounded = outcomes.arms.find(a => a.variant === 'bounded');
  const coupled = outcomes.arms.find(a => a.variant === 'coupled');
  const discordance = bounded.oraclePassed === null || coupled.oraclePassed === null ? 'unobserved' :
    bounded.oraclePassed === coupled.oraclePassed ? 'concordant' : bounded.oraclePassed ? 'bounded-only' : 'coupled-only';
  const total = a => a.workerCredits === null || a.supervisorCredits === null ? null : a.workerCredits+a.supervisorCredits;
  const costs = {bounded:total(bounded), coupled:total(coupled)};
  let strictDominance = null;
  const resolved = a => a.oraclePassed === true && a.durableClosed;
  if (resolved(bounded) && resolved(coupled) && costs.bounded !== null && costs.coupled !== null) {
    for (const [a,b] of [[bounded,coupled],[coupled,bounded]]) {
      if (costs[a.variant] <= costs[b.variant] && a.durationMs <= b.durationMs &&
        (costs[a.variant] < costs[b.variant] || a.durationMs < b.durationMs)) strictDominance = a.variant;
    }
  }
  const failed = discordance === 'bounded-only' ? coupled : discordance === 'coupled-only' ? bounded : null;
  return {registrationSha256:record.sha256, family:record.family, taskKey:record.taskKey,
    client:record.client, models:record.models, assessment:record.assessment,
    expectedChoice:record.expectedChoice, arms:outcomes.arms, oracleDiscordance:discordance,
    modelAttributionDeclared:failed ? failed.failureCauses.length === 1 && failed.failureCauses[0] === 'model' : false,
    totalCredits:costs, strictDominance, regret:strictDominance && record.expectedChoice !== 'configured' ? record.expectedChoice !== strictDominance : null,
    falseBounded:record.expectedChoice === 'bounded' && discordance === 'coupled-only' ? {observed:true, cause:bounded.failureCauses} : {observed:discordance === 'unobserved' ? null : false},
    calibrated:false, independence:'Not attested. Repeated clients, guided repairs and shared task families are not independent samples.',
    outcomeAuthority:'Imported outcome declarations and artifact hashes require independent receipt/oracle review; this audit does not attest execution.'};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, first, second, third] = process.argv.slice(2);
    let result;
    if (command === 'register' && first && second && !third) result = await registerCheapPair(JSON.parse(await readFile(first,'utf8')),second);
    else if (command === 'revise' && first && second && third) result = await registerCheapPair(JSON.parse(await readFile(second,'utf8')),third,first);
    else if (command === 'verify-inputs' && first && !second) result = await verifyCheapPairInputs(await readRegistration(first));
    else if (command === 'compare' && first && second && !third) result = compareCheapPair(await readRegistration(first),JSON.parse(await readFile(second,'utf8')));
    else fail('usage: register SPEC OUTPUT | revise INITIAL SPEC OUTPUT | verify-inputs REGISTRATION | compare REGISTRATION OUTCOMES');
    console.log(JSON.stringify(result,null,2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
