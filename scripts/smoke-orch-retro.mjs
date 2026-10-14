import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, readFile, rm, access } from 'node:fs/promises';
import { writeDiagnosticIncident, readDiagnosticIncidents } from '../dist/diagnostics.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

async function withDiagnostics(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orch-retro-'));
  const previous = process.env.ORCHESTRATOR_DIAGNOSTICS_DIR;
  process.env.ORCHESTRATOR_DIAGNOSTICS_DIR = dir;
  try { return await run(dir); } finally {
    if (previous === undefined) delete process.env.ORCHESTRATOR_DIAGNOSTICS_DIR; else process.env.ORCHESTRATOR_DIAGNOSTICS_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
}

test('incident reader returns recorded incidents read-only and empty when none exist', () => withDiagnostics(async () => {
  assert.deepEqual(readDiagnosticIncidents(10), []);
  const recorded = writeDiagnosticIncident({ timestamp: '2026-10-12T10:00:00.000Z', source: 'supervisor_report', category: 'tool_failure', message: 'fixture incident', tool: 'work_implement', severity: 'low' });
  assert.equal(recorded.recorded, true);
  const incidents = readDiagnosticIncidents(10);
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].incidentId, recorded.incidentId);
  assert.equal(incidents[0].message, 'fixture incident');
  for (let i = 0; i < 5; i += 1) writeDiagnosticIncident({ source: 'supervisor_report', category: 'tool_failure', message: `extra ${i}` });
  assert.equal(readDiagnosticIncidents(3).length, 3, 'limit must bound the tail');
}));

test('orch-retro skill exists for every supervisor host and stays diagnostic-only', async () => {
  for (const host of ['antigravity', 'codex', 'opencode']) {
    const text = await readFile(path.join(root, 'integrations', host, 'retro', 'SKILL.md'), 'utf8');
    assert.match(text, /^---\nname: orch-retro\ndescription: .+\n---/, `${host} frontmatter`);
    assert.match(text, /mark_supervisor_turn/, `${host} must forbid turn marking`);
    assert.match(text, /work_usage\(kind="incidents"\)/, `${host} must read incidents through the facade`);
    assert.match(text, /mattpocock\/skills \(MIT\)/, `${host} attribution`);
  }
});

test('install.sh copies every retro feature from a source that exists', async () => {
  const installer = await readFile(path.join(root, 'install.sh'), 'utf8');
  assert.match(installer, /for feature in openadapter advisor retro; do/);
  const sources = [
    ['antigravity', 'retro'],
    ['codex', 'retro'],
    ['opencode', 'retro'],
  ];
  for (const [host, feature] of sources) {
    await access(path.join(root, 'integrations', host, feature, 'SKILL.md'));
  }
});
