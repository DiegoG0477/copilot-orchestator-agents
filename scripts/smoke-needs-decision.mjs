import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { classifyWorkerStop } from '../dist/worker-stop.js';
import { ensureSprint, createTask, requestDecision, resolveDecision, loadSprint } from '../dist/state.js';
import { requiresUserDecision } from '../dist/intelligence.js';

async function fixture(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orch-needs-decision-'));
  try { return await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test('classifier: marker must start a line for NEEDS_DECISION', () => {
  assert.equal(classifyWorkerStop('NEEDS_DECISION\nWhich interpretation?'), 'decision');
  assert.equal(classifyWorkerStop('Report:\nNEEDS_DECISION on its own line'), 'decision');
  assert.equal(classifyWorkerStop('I did not emit NEEDS_DECISION, I only cite it in prose.'), null);
  assert.equal(classifyWorkerStop('Finished the slice; no stop needed.'), null);
});

test('classifier: NEEDS_APPROVAL keeps its unanchored behavior and wins over NEEDS_DECISION', () => {
  assert.equal(classifyWorkerStop('Need scope. NEEDS_APPROVAL: add a scheduler'), 'approval');
  assert.equal(classifyWorkerStop('NEEDS_APPROVAL: x\nNEEDS_DECISION\nboth'), 'approval');
  assert.equal(classifyWorkerStop('NEEDS_DECISION\nand later NEEDS_APPROVAL'), 'approval');
});

test('requirement decision is pending, deduplicated and needs a fresh user reply', () => fixture(async dir => {
  const workspace = path.join(dir, 'workspace');
  await mkdir(workspace);
  await ensureSprint({ workspace, title: 'Needs decision', projectKey: 'NDEC' });
  const task = await createTask({ workspace, repo: dir, title: 'Ambiguous requirement', objectiveKey: 'ambiguous', goal: 'Two readings' });
  const question = 'The worker paused because the task or its acceptance criteria are ambiguous. Choose an interpretation or provide the missing requirement.';
  const first = await requestDecision({ workspace, taskId: task.id, category: 'requirement', question, options: [], context: 'report A', sourceWorkerSessionId: 'session-a', requiresFreshUserReply: true, persistHint: 'none' });
  assert.equal(first.category, 'requirement');
  assert.equal(first.status, 'pending');
  assert.equal(first.requiresFreshUserReply, true);
  assert.equal(first.taskId, task.id);
  const second = await requestDecision({ workspace, taskId: task.id, category: 'requirement', question, options: [], context: 'report B', sourceWorkerSessionId: 'session-a', requiresFreshUserReply: true, persistHint: 'none' });
  assert.equal(second.id, first.id, 'identical question on the same task must dedupe');
  const sprint = await loadSprint(workspace);
  assert.equal(sprint.pendingDecisions.filter(d => d.taskId === task.id && d.status === 'pending').length, 1);
  await assert.rejects(resolveDecision({ workspace, decisionId: first.id, answer: 'Option A', resolutionCode: 'choose_option' }), /requires a fresh user reply/);
  await resolveDecision({ workspace, decisionId: first.id, answer: 'Option A', resolutionCode: 'choose_option', freshUserReply: true });
  const after = await loadSprint(workspace);
  assert.equal(after.pendingDecisions.find(d => d.id === first.id).status, 'resolved');
}));

test('worker policy carries the requirement ambiguity gate and keeps the scope gate', async () => {
  const dist = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8');
  assert.match(dist, /Requirement ambiguity gate:/);
  assert.match(dist, /Write NEEDS_DECISION alone on its own line/);
  assert.match(dist, /Do not use NEEDS_DECISION for scope expansion/);
  assert.match(dist, /report NEEDS_APPROVAL with: what you found/);
});

test('scout catch-all decisions become answerable requirement DECs, not suppressed "other" ones', async () => {
  const { scoutFallbackCategory } = await import('../dist/supervisor-facade.js');
  assert.equal(scoutFallbackCategory('other'), 'requirement');
  assert.equal(scoutFallbackCategory(undefined), 'requirement');
  assert.equal(scoutFallbackCategory('scope'), 'scope');
  assert.equal(requiresUserDecision({ category: 'requirement' }), true);
  assert.equal(requiresUserDecision({ category: 'other' }), false, 'other stays suppressed for request_decision');
});

test('every supervisor skill documents the NEEDS_DECISION resolution flow with a fresh reply', async () => {
  for (const host of ['antigravity', 'codex', 'opencode', 'copilot-cli']) {
    const text = await readFile(new URL(`../integrations/${host}/SKILL.md`, import.meta.url), 'utf8');
    assert.match(text, /NEEDS_DECISION/, `${host} must describe NEEDS_DECISION`);
    assert.match(text, /freshUserReply:true/, `${host} must require a fresh user reply`);
  }
  for (const host of ['antigravity', 'codex']) {
    const text = await readFile(new URL(`../integrations/${host}/SKILL.md`, import.meta.url), 'utf8');
    assert.match(text, /architecture-review/, `${host} must describe the architecture review capability`);
  }
});

test('a fresh answer to a requirement DEC satisfies the user-decision gate that a scout raised', async () => {
  const { selectFacadeFreshRoutingDecision } = await import('../dist/supervisor-facade.js');
  const answered = { id: 'DEC-req', status: 'resolved', freshUserReplyConfirmed: true, category: 'requirement' };
  assert.equal(selectFacadeFreshRoutingDecision([answered])?.id, 'DEC-req');
  assert.equal(selectFacadeFreshRoutingDecision([{ ...answered, freshUserReplyConfirmed: false }]), null, 'stale replies never satisfy the gate');
  assert.equal(selectFacadeFreshRoutingDecision([{ ...answered, status: 'pending' }]), null);
});

test('an empty advisor trigger means no trigger, while a malformed non-empty trigger still fails', async () => {
  const { parseAdvisorTrigger } = await import('../dist/advisor-auto.js');
  assert.equal(parseAdvisorTrigger('ADVISOR_TRIGGER_JSON: {"reasonCode":null,"question":null,"evidence":[]}'), null);
  assert.equal(parseAdvisorTrigger('ADVISOR_TRIGGER_JSON: {"reasonCode":null,"question":"","evidence":[]}'), null);
  assert.throws(() => parseAdvisorTrigger('ADVISOR_TRIGGER_JSON: {"reasonCode":null,"question":"","evidence":["x"]}'));
  assert.throws(() => parseAdvisorTrigger('ADVISOR_TRIGGER_JSON: {"reasonCode":"not_a_code","question":"A real question here.","evidence":["x"]}'));
});
