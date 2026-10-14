#!/usr/bin/env node
// Live check of the architecture-review flow through the supervisor facade:
// begin -> configure architecture-review -> investigate(scout) -> investigate(writer) -> verify HTML and repo state.
// Usage: node scripts/live-architecture-review.mjs <fixtureRepo>
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { openMcp } from './live-mcp-driver.mjs';

const repo = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw Error('usage: live-architecture-review.mjs <fixtureRepo>');
const log = [];
const note = (step, value) => { log.push({ step, value }); console.log(step, JSON.stringify(value).slice(0, 500)); };
const m = await openMcp({ cwd: repo, log: (s) => console.error(s.slice(0, 200)) });
const wait = async (operationId, ctx) => {
  for (let i = 0; i < 40; i++) {
    const r = await m.call('work_wait', { ...ctx, operationId });
    if (!r.state || !['running', 'accepted'].includes(r.state)) return r;
    await new Promise((res) => setTimeout(res, 15000));
  }
  return { timeout: true };
};
let finalCheck = null;
try {
  const before = execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' });
  const begin = await m.call('work_begin', {
    client: 'antigravity', workspace: repo, repo, objectiveKey: 'arch-review-' + Date.now(), title: 'Architecture review',
    goal: 'Review src/ for shallow modules and pass-through layers. Report deepening candidates. Change nothing.',
    acceptanceCriteria: ['Report at most five candidates with files and strength', 'The repository is not changed'],
  });
  const ctx = begin.workContext;
  note('begin', { taskId: begin.taskId });
  note('configure', await m.call('work_capabilities', { ...ctx, action: 'configure', parameters: { mode: 'manual', capabilities: ['architecture-review'] } }));
  const scout = await m.call('work_investigate', { ...ctx, mode: 'scout', instruction: 'Review src/ for deepening candidates as the architecture-review workflow describes.' });
  note('scout', { state: scout.state, operationId: scout.operationId, reason: scout.reason });
  const scoutDone = scout.operationId ? await wait(scout.operationId, ctx) : scout;
  note('scoutDone', { reason: scoutDone.reason ?? null, evidencePackId: scoutDone.result?.evidencePackId ?? null });
  const writer = await m.call('work_investigate', { ...ctx, mode: 'writer' });
  note('writer', writer);
  const sprintWs = ctx.workspace;
  const html = path.join(sprintWs, '.orchestrator', 'arch-review', begin.taskId, 'index.html');
  finalCheck = { html, htmlExists: existsSync(html), htmlHead: existsSync(html) ? readFileSync(html, 'utf8').slice(0, 300) : null, repoStatusBefore: before, repoStatusAfter: execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' }) };
  note('finalCheck', finalCheck);
} finally {
  m.close();
  console.log('LIVE_ARCH_DONE', JSON.stringify({ htmlExists: finalCheck?.htmlExists ?? null, repoUnchanged: finalCheck ? finalCheck.repoStatusBefore === finalCheck.repoStatusAfter : null }));
}
