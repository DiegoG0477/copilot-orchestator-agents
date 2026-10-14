#!/usr/bin/env node
// Live check of the requirement-ambiguity stop with a real worker, driven through the supervisor facade.
// Usage: node scripts/live-needs-decision.mjs <fixtureRepo>
// Steps: work_begin -> work_investigate(scout) -> work_implement -> work_wait -> work_status
//   -> if blocked by a requirement DEC: work_decide(resolve, freshUserReply=true) -> work_implement (same lane) -> verify.
// The resolving answer is supplied by this script acting as the human operator. It is recorded as such.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { openMcp } from './live-mcp-driver.mjs';

const repo = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw Error('usage: live-needs-decision.mjs <fixtureRepo>');
const log = [];
const note = (step, value) => { log.push({ step, at: new Date().toISOString(), value }); console.log(step, JSON.stringify(value).slice(0, 600)); };
const m = await openMcp({ cwd: repo, log: (s) => console.error(s.slice(0, 200)) });
const pick = (r) => ({ workContext: r.workContext, taskId: r.taskId });
const wait = async (operationId, ctx) => {
  for (let i = 0; i < 40; i++) {
    const r = await m.call('work_wait', { ...ctx, operationId });
    if (!r.state || !['running', 'accepted'].includes(r.state)) return r;
    await new Promise((res) => setTimeout(res, 15000));
  }
  return { timeout: true };
};
try {
  const begin = await m.call('work_begin', {
    client: 'antigravity', workspace: repo, repo, objectiveKey: 'canonical-id-' + Date.now(), title: 'Canonical id',
    goal: 'Make normalizeId return the canonical form of an id for the tenant.',
    acceptanceCriteria: ['normalizeId(input) returns the canonical id', 'node test.mjs prints OK'],
  });
  note('begin', { taskId: begin.taskId, workContext: begin.workContext });
  const ctx = begin.workContext;
  const scout = await m.call('work_investigate', { ...ctx, mode: 'scout', instruction: 'Inspect src/id.mjs and test.mjs for the canonical id requirement.' });
  note('investigate', { state: scout.state ?? scout.reason, operationId: scout.operationId, evidencePackId: scout.evidencePackId, next: scout.next?.tool });
  if (scout.operationId) note('scoutWait', await wait(scout.operationId, ctx));
  const profile = process.env.WORKER_PROFILE || undefined;
  const impl = await m.call('work_implement', { ...ctx, ...(profile ? { profile, benchmarkReason: 'live NEEDS_DECISION check' } : {}), instruction: 'Implement normalizeId as specified by the task acceptance criteria. Use the scout evidence; do not rediscover.' });
  note('implement', { profile: profile ?? 'scout-selected', accepted: impl.accepted, state: impl.state, operationId: impl.operationId, reason: impl.reason });
  const first = impl.operationId ? await wait(impl.operationId, ctx) : impl;
  note('implementWait', first);
  const status = await m.call('work_status', { ...ctx });
  note('statusAfterFirst', { status: status.status, blockedReason: status.blockedReason, pendingDecisions: status.pendingDecisions, next: status.next?.tool });
  const dec = first?.result?.pendingDecision ?? (status.pendingDecisions ?? []).find((d) => d.category === 'requirement');
  if (!dec) {
    note('outcome', { stopped: false, reason: 'no requirement DEC was created; worker did not emit NEEDS_DECISION or the stop was not persisted' });
  } else {
    // Neutral answer: the user delegates remaining details to the worker. Material ambiguity left after that must still stop the worker.
    const answer = process.env.SCOUT_ANSWER || 'Apply your best judgment for the remaining details of the canonical form.';
    // A fresh user reply is a NEW user turn: the facade refuses to resolve in the requestId that created the DEC.
    const turn = await m.call('work_begin', { client: 'antigravity', workspace: repo, repo, resumeTaskId: begin.taskId, objectiveKey: begin.objectiveKey ?? undefined });
    if (!turn.workContext) note('newUserTurnFailed', turn);
    note('newUserTurn', { requestId: turn.workContext?.requestId, taskId: turn.taskId });
    const decided = await m.call('work_decide', { ...turn.workContext, action: 'resolve', parameters: { decisionId: dec.id, answer, resolutionCode: 'clarify_requirement', freshUserReply: true } });
    note('resolve', { ok: !decided.error && !decided.blocked, reason: decided.reason ?? decided.error ?? null });
    const again = await m.call('work_implement', { ...turn.workContext, instruction: 'Requirement answered. Continue the same lane: implement normalizeId with the answered requirement.' });
    note('continue', { accepted: again.accepted, state: again.state, operationId: again.operationId, reason: again.reason });
    const done = again.operationId ? await wait(again.operationId, turn.workContext) : again;
    note('continueWait', done);
    note('finalStatus', await m.call('work_status', { ...turn.workContext }));
    const workerStop = (await m.call('work_status', { ...turn.workContext })).pendingDecisions?.find((d) => d.category === 'requirement' && d.status === 'pending');
    note('workerStopCheck', workerStop ? { workerRequirementDec: workerStop.id, question: workerStop.question } : { workerRequirementDec: null });
    const run = await import('node:child_process').then((cp) => cp.spawnSync('node', ['test.mjs'], { cwd: repo, encoding: 'utf8' }));
    note('testRun', { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim().slice(0, 300) });
  }
} finally {
  m.close();
  await writeFile(path.join(repo, '..', 'live-log.json'), JSON.stringify(log, null, 2));
}
