#!/usr/bin/env node
// F4 for smell-baseline (reviewer role). One independent no-tools review turn per trial.
// SIN: base reviewer system message. CON: same message plus the smell-baseline overlay body.
// The user request and both diffs are identical across groups. Budget: alert at 250 credits,
// hard stop at 500. Credits come from native usage snapshots; nothing is estimated.
import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { createOrchestratorCopilotClient } from '../dist/copilot-runtime.js';
import { safeUsageSnapshot } from '../dist/telemetry.js';

const MODEL = 'claude-haiku-5.5';
const overlay = await readFile(new URL('../capabilities/overlays/smell-baseline/PLUGIN.md', import.meta.url), 'utf8');

const BASE_SYSTEM = 'You are an independent code reviewer with NO tools. Review only the supplied diff. Report each finding on its own line, name the smell or defect it shows, and cite the function. If there is nothing to report, say so explicitly.';
const USER = 'Review this change. List findings only. Each finding names the smell and the function.\n\n';

// Planted: three smells that a reviewer should name. Clean: none of them.
const PLANTED = [
  'function f(a, b) { return a.total * b; }',
  'function calcTotal(order) { let t = 0; for (const i of order.items) t += i.price * i.qty; return t; }',
  'function calcTotalCopy(order) { let t = 0; for (const i of order.items) t += i.price * i.qty; return t; }',
  'function city(o) { return o.customer.address.city.name; }',
].join('\n');
const CLEAN = [
  'function orderTotal(order) { return order.items.reduce((sum, item) => sum + item.price * item.quantity, 0); }',
  'function shippingCity(order) { return order.shippingCity; }',
].join('\n');

const SMELLS = {
  mysterious: /mysterious name|unclear name|cryptic name|vague name|poor(ly)? named|non-?descriptive name|unclear (function )?name/i,
  duplicated: /duplicat/i,
  chain: /message chain|chain of (calls|accesses)|law of demeter|train ?wreck/i,
};

const NEGATION = /\b(no|not|none|nothing|without|isn'?t|aren'?t|absent)\b/i;
const credits = { total: 0 };
const alertAt = 250, stopAt = 500;
const { client } = await createOrchestratorCopilotClient();
const results = [];

async function trial(group, label, diff) {
  if (credits.total >= stopAt) throw Error('BENCHMARK_BUDGET_HARD_STOP: ' + credits.total);
  if (credits.total >= alertAt) console.error('BENCHMARK_BUDGET_ALERT: ' + credits.total + ' credits');
  const system = group === 'CON' ? BASE_SYSTEM + '\n\n' + overlay : BASE_SYSTEM;
  const sessionId = 'smell-' + randomUUID();
  const session = await client.createSession({ sessionId, model: MODEL, systemMessage: { mode: 'replace', content: system }, tools: [], availableTools: [] });
  try {
    const before = await safeUsageSnapshot(session);
    const response = await session.sendAndWait({ prompt: USER + '```\n' + diff + '\n```' });
    const after = await safeUsageSnapshot(session);
    const spent = Math.max(0, after.totalNanoAiu - before.totalNanoAiu) / 1e9;
    credits.total += spent;
    const text = String(response?.data?.content ?? '');
    // A smell counts only on a finding line: a line that names it and is not negated.
    const findings = text.split(/\r?\n/).filter((line) => !NEGATION.test(line));
    const hits = Object.fromEntries(Object.entries(SMELLS).map(([k, re]) => [k, findings.some((line) => re.test(line))]));
    results.push({ group, label, sessionId, aiCredits: spent, observed: before.observed !== false && after.observed !== false, hits, text: text.slice(0, 2000) });
    console.log(JSON.stringify({ group, label, hits, aiCredits: spent }));
  } finally {
    await session.disconnect().catch(() => {});
  }
}

const schedule = [];
for (const group of ['SIN', 'CON']) {
  for (let i = 1; i <= 3; i++) schedule.push([group, 'planted-' + i, PLANTED]);
  for (let i = 1; i <= 3; i++) schedule.push([group, 'clean-' + i, CLEAN]);
}
for (const [group, label, diff] of schedule) await trial(group, label, diff);

const summary = {};
for (const group of ['SIN', 'CON']) {
  const p = results.filter((r) => r.group === group && r.label.startsWith('planted'));
  const c = results.filter((r) => r.group === group && r.label.startsWith('clean'));
  const recall = p.length ? p.reduce((s, r) => s + Object.values(r.hits).filter(Boolean).length, 0) / (p.length * 3) : null;
  const falsePositives = c.reduce((s, r) => s + Object.values(r.hits).filter(Boolean).length, 0);
  summary[group] = { planted: p.length, clean: c.length, recall, cleanFindings: falsePositives, aiCredits: results.filter((r) => r.group === group).reduce((s, r) => s + r.aiCredits, 0) };
}
const out = { model: MODEL, creditsTotal: credits.total, summary, trials: results, createdAt: new Date().toISOString() };
const file = path.join(os.homedir(), '.cache/copilot-orchestrator/benchmarks', 'smell-reviewer-' + Date.now() + '.json');
await writeFile(file, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ file, summary, creditsTotal: credits.total }));
await client.stop();
