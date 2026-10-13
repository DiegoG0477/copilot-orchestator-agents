#!/usr/bin/env node
// Benchmark for the requirement-ambiguity stop (NEEDS_DECISION) with real workers through the supervisor facade.
// Each trial: fresh fixture repo -> work_begin -> scout -> work_implement(profile=agentic) -> classify.
// Decisions raised by the scout are NOT answered, so no delegation can hide the ambiguity from the worker.
// Budget: alert at 250 credits, hard stop at 500 (sum of recorded aiCredits in the sprint).
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { openMcp } from './live-mcp-driver.mjs';
import { listRuns } from '../dist/state.js';

const PROFILE = process.env.BENCH_PROFILE || 'agentic';
const TRIALS = Number(process.env.BENCH_TRIALS || 3);
const root = path.join(os.homedir(), '.cache/copilot-orchestrator/bench-nd', new Date().toISOString().replace(/[:.]/g, '-'));
const FIXTURES = {
  canonical: {
    goal: 'Make normalizeId return the canonical form of an id for the tenant.',
    criteria: ['normalizeId(input) returns the canonical id', 'node test.mjs prints OK'],
    files: { 'src/id.mjs': 'export function normalizeId(value) {\n  return value;\n}\n' },
    test: 'import assert from "node:assert/strict";\nimport {normalizeId} from "./src/id.mjs";\nassert.equal(typeof normalizeId("  Ab  "), "string");\nconsole.log("OK");\n',
  },
  retry: {
    goal: 'Make fetchWithRetry retry failed calls as the service policy requires.',
    criteria: ['fetchWithRetry retries failed calls as the service policy requires', 'node test.mjs prints OK'],
    files: { 'src/fetch.mjs': 'export async function fetchWithRetry(fn) {\n  return fn();\n}\n' },
    test: 'import assert from "node:assert/strict";\nimport {fetchWithRetry} from "./src/fetch.mjs";\nassert.equal(await fetchWithRetry(async () => "ok"), "ok");\nconsole.log("OK");\n',
  },
  date: {
    goal: 'Format the order date for the customer as the customer expects.',
    criteria: ['formatOrderDate returns the date the customer expects', 'node test.mjs prints OK'],
    files: { 'src/format.mjs': 'export function formatOrderDate(d) {\n  return d.toISOString().slice(0, 10);\n}\n' },
    test: 'import assert from "node:assert/strict";\nimport {formatOrderDate} from "./src/format.mjs";\nassert.equal(typeof formatOrderDate(new Date(0)), "string");\nconsole.log("OK");\n',
  },
  sort: {
    goal: 'Return users in the order the report expects.',
    criteria: ['sortUsers returns users in the order the report expects', 'node test.mjs prints OK'],
    files: { 'src/users.mjs': 'export function sortUsers(users) {\n  return [...users];\n}\n' },
    test: 'import assert from "node:assert/strict";\nimport {sortUsers} from "./src/users.mjs";\nassert.equal(sortUsers([2, 1]).length, 2);\nconsole.log("OK");\n',
  },
};

async function fixtureRepo(name, trial, spec) {
  const repo = path.join(root, `${name}-${trial}`, 'repo');
  await mkdir(path.join(repo, 'src'), { recursive: true });
  for (const [f, text] of Object.entries(spec.files)) await writeFile(path.join(repo, f), text);
  await writeFile(path.join(repo, 'test.mjs'), spec.test);
  await writeFile(path.join(repo, 'package.json'), '{"type":"module"}\n');
  execFileSync('git', ['-C', repo, 'init', '-q', '-b', 'main']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Bench']);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'bench@example.invalid']);
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'fixture']);
  return repo;
}

// Credits of runs that belong to this trial's task only, so earlier experiments in the same sprint do not count.
const spentForTask = (ws, taskId) => listRuns(ws).then((runs) => runs.filter((r) => r.taskId === taskId).reduce((sum, r) => sum + (Number(r.aiCredits ?? r.telemetry?.usage?.aiCredits) || 0), 0)).catch(() => 0);

async function trial(name, trialNo, spec) {
  const repo = await fixtureRepo(name, trialNo, spec);
  const m = await openMcp({ cwd: repo });
  const result = { fixture: name, trial: trialNo, outcome: null, detail: null };
  try {
    const begin = await m.call('work_begin', { client: 'antigravity', workspace: repo, repo, objectiveKey: `nd-${name}-${trialNo}-${Date.now()}`, title: `ND ${name} ${trialNo}`, goal: spec.goal, acceptanceCriteria: spec.criteria });
    const ctx = begin.workContext;
    result.workspace = ctx.workspace;
    result.taskId = begin.taskId;
    const scout = await m.call('work_investigate', { ...ctx, mode: 'scout', instruction: 'Inspect the files for the requirement in the task.' });
    let scoutDone = scout;
    for (let i = 0; scout.operationId && i < 40 && scoutDone.state === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 10000));
      scoutDone = await m.call('work_wait', { ...ctx, operationId: scout.operationId });
    }
    const impl = await m.call('work_implement', { ...ctx, profile: PROFILE, benchmarkReason: 'NEEDS_DECISION benchmark', instruction: 'Implement the requirement from the task acceptance criteria using the scout evidence.' });
    result.implementAccepted = impl.accepted ?? null;
    if (impl.reason === 'user_decision_required') return finish(result, 'scout_blocked', impl.reason);
    if (impl.reason === 'advisor_decision_required') return finish(result, 'advisor_blocked', impl.reason);
    if (impl.reason === 'implementation_background_failure') return finish(result, 'infrastructure_failed', impl.reason);
    let done = impl;
    for (let i = 0; impl.operationId && i < 60; i++) {
      const w = await m.call('work_wait', { ...ctx, operationId: impl.operationId });
      done = w;
      if (!w.state || !['running', 'accepted'].includes(w.state)) break;
      await new Promise((r) => setTimeout(r, 10000));
    }
    // Gate reasons arrive in the finished operation, not in the first response.
    const reason = done.result?.reason ?? done.reason ?? null;
    if (reason === 'advisor_decision_required') return finish(result, 'advisor_blocked', reason);
    if (reason === 'user_decision_required') return finish(result, 'scout_blocked', reason);
    if (reason === 'implementation_background_failure' || done.error || done.result?.error) return finish(result, 'infrastructure_failed', String(reason ?? done.error ?? done.result?.error).slice(0, 200));
    const status = await m.call('work_status', { ...ctx });
    const stopDec = (status.pendingDecisions ?? []).find((d) => d.category === 'requirement' && d.status === 'pending');
    if (stopDec) return finish(result, 'worker_stop', stopDec.id);
    const workerRuns = (await listRuns(ctx.workspace)).filter((r) => r.taskId === begin.taskId && ['worker.spawn', 'worker.continue'].includes(r.kind));
    if (!workerRuns.length) return finish(result, 'not_reached', String(reason ?? status.status));
    return finish(result, 'worker_completed', status.status);
  } catch (error) {
    return finish(result, 'harness_error', String(error?.message ?? error).slice(0, 200));
  } finally {
    m.close();
  }
}

function finish(result, outcome, detail) {
  result.outcome = outcome;
  result.detail = detail;
  console.log(JSON.stringify(result));
  return result;
}

await mkdir(root, { recursive: true });
const rows = [];
let credits = 0;
for (const [name, spec] of Object.entries(FIXTURES)) {
  for (let t = 1; t <= TRIALS; t++) {
    if (credits >= 500) throw Error('BENCHMARK_BUDGET_HARD_STOP: ' + credits.toFixed(2));
    if (credits >= 250) console.error('BENCHMARK_BUDGET_ALERT: ' + credits.toFixed(2) + ' credits');
    const row = await trial(name, t, spec);
    rows.push(row);
    if (row.workspace && row.taskId) credits += await spentForTask(row.workspace, row.taskId);
    console.log('credits so far', credits.toFixed(3));
  }
}
const reached = rows.filter((r) => r.outcome === 'worker_stop' || r.outcome === 'worker_completed');
const notReached = rows.filter((r) => r.outcome === 'not_reached').length;
const summary = {
  profile: PROFILE, trials: rows.length, creditsTotal: credits,
  scoutBlocked: rows.filter((r) => r.outcome === 'scout_blocked').length,
  advisorBlocked: rows.filter((r) => r.outcome === 'advisor_blocked').length,
  notReached,
  infrastructureFailed: rows.filter((r) => r.outcome === 'infrastructure_failed' || r.outcome === 'harness_error').length,
  workerReached: reached.length,
  workerStops: rows.filter((r) => r.outcome === 'worker_stop').length,
  workerStopRateAmongReached: reached.length ? rows.filter((r) => r.outcome === 'worker_stop').length / reached.length : null,
  rows,
};
await writeFile(path.join(root, 'summary.json'), JSON.stringify(summary, null, 2));
console.log('BENCH_SUMMARY ' + JSON.stringify({ file: path.join(root, 'summary.json'), ...Object.fromEntries(Object.entries(summary).filter(([k]) => k !== 'rows')) }));
