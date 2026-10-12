import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, readFile, rm, lstat } from 'node:fs/promises';
import { parseArchCandidates, saveArchCandidates, makeArchReviewWriteTool, archReviewDir } from '../dist/arch-review.js';
import { ensureSprint, createTask, updateTask } from '../dist/state.js';
import { listArtifacts } from '../dist/artifacts.js';
import { routeCapabilities } from '../dist/capability-router.js';

async function fixture(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orch-arch-review-'));
  try { return await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

const validLine = 'ARCH_CANDIDATES_JSON: ' + JSON.stringify({
  candidates: [{ files: ['src/orders.ts'], problem: 'shallow wrapper', solution: 'merge into the service', locality: 'changes stay in one module', leverage: 'one call site fewer', strength: 'strong' }],
});

test('parser: no marker returns null; last marker wins; malformed input is classified', () => {
  assert.equal(parseArchCandidates('no marker here'), null);
  assert.deepEqual(parseArchCandidates('ARCH_CANDIDATES_JSON: {bad json'), { error: 'ARCH_CANDIDATES_INVALID_JSON' });
  assert.deepEqual(parseArchCandidates('ARCH_CANDIDATES_JSON: {"candidates":[{"files":[]}]}'), { error: 'ARCH_CANDIDATES_INVALID_SHAPE' });
  const twice = parseArchCandidates(`${validLine}\nprose\nARCH_CANDIDATES_JSON: {"candidates":[{"files":["a.ts"],"problem":"p","solution":"s","locality":"l","leverage":"v","strength":"weak"}]}`);
  assert.equal(twice.candidates.length, 1);
  assert.equal(twice.candidates[0].strength, 'weak');
  const ok = parseArchCandidates(validLine);
  assert.equal(ok.candidates[0].files[0], 'src/orders.ts');
});

test('candidates persist as an ARCH_CANDIDATES artifact bound to the task; invalid markers are reported, not saved', () => fixture(async dir => {
  const workspace = path.join(dir, 'workspace');
  await mkdir(workspace);
  await ensureSprint({ workspace, title: 'Arch review', projectKey: 'ARCH' });
  const task = await createTask({ workspace, repo: dir, title: 'Review orders', objectiveKey: 'review-orders', goal: 'Find deepening candidates' });
  const saved = await saveArchCandidates(workspace, { taskId: task.id, requirementVersion: 1, sessionId: 'scout-1', content: `analysis\n${validLine}` });
  assert.equal(saved.error, null);
  assert.ok(saved.artifactId);
  const rows = await listArtifacts(workspace, 'ARCH_CANDIDATES', task.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].payload.candidates.length, 1);
  const none = await saveArchCandidates(workspace, { taskId: task.id, requirementVersion: 1, sessionId: 'scout-2', content: 'no marker' });
  assert.equal(none, null);
  const bad = await saveArchCandidates(workspace, { taskId: task.id, requirementVersion: 1, sessionId: 'scout-3', content: 'ARCH_CANDIDATES_JSON: nope' });
  assert.equal(bad.error, 'ARCH_CANDIDATES_INVALID_JSON');
  assert.equal((await listArtifacts(workspace, 'ARCH_CANDIDATES', task.id)).length, 1);
}));

test('writer tool writes only under the sprint workspace, only when architecture-review is selected', () => fixture(async dir => {
  const workspace = path.join(dir, 'workspace');
  const repo = path.join(dir, 'repo');
  await mkdir(workspace);
  await mkdir(repo);
  await ensureSprint({ workspace, title: 'Arch writer', projectKey: 'ARCHW' });
  const task = await createTask({ workspace, repo, title: 'Render review', objectiveKey: 'render-review', goal: 'Render HTML' });
  const tool = makeArchReviewWriteTool(workspace, task.id);
  await assert.rejects(tool.handler({ file: 'index.html', content: '<p>x</p>' }, {}), /ARCH_REVIEW_NOT_SELECTED/);

  await updateTask({ workspace, id: task.id, capabilitySettings: { mode: 'manual', capabilities: ['architecture-review'] } });
  await assert.rejects(tool.handler({ file: '../escape.html', content: '<p>x</p>' }, {}), /ARCH_REVIEW_INVALID_FILE/);
  await assert.rejects(tool.handler({ file: 'index.txt', content: 'x' }, {}), /ARCH_REVIEW_INVALID_FILE/);
  await assert.rejects(tool.handler({ file: 'index.html', content: '<script>alert(1)</script>' }, {}), /ARCH_REVIEW_FORBIDDEN_MARKUP/);
  await assert.rejects(tool.handler({ file: 'index.html', content: '<iframe src="x"></iframe>' }, {}), /ARCH_REVIEW_FORBIDDEN_MARKUP/);

  const result = await tool.handler({ file: 'index.html', content: '<!doctype html><title>Review</title><p>No repository changes.</p>' }, {});
  assert.equal(result.ok, true);
  assert.equal(result.path, path.join(archReviewDir(workspace, task.id), 'index.html'));
  assert.match(await readFile(result.path, 'utf8'), /No repository changes/);
  await assert.rejects(lstat(path.join(repo, 'index.html')), { code: 'ENOENT' });

  await updateTask({ workspace, id: task.id, capabilitySettings: { mode: 'off', capabilities: ['architecture-review'] } });
  await assert.rejects(tool.handler({ file: 'index.html', content: '<p>x</p>' }, {}), /ARCH_REVIEW_NOT_SELECTED/);
}));

test('architecture-review is explicit for scout and writer only, and never auto-applied', () => {
  const explicit = routeCapabilities({ intent: 'architecture review of the order service', role: 'scout', capabilities: ['architecture-review'] });
  assert.ok(explicit.workflows.includes('architecture-review'));
  const writer = routeCapabilities({ intent: 'architecture review of the order service', role: 'writer', capabilities: ['architecture-review'] });
  assert.ok(writer.workflows.includes('architecture-review'));
  assert.ok(!routeCapabilities({ intent: 'architecture review of the order service', role: 'scout' }).workflows.includes('architecture-review'));
  assert.ok(!routeCapabilities({ intent: 'architecture review of the order service', role: 'scout', capabilities: ['architecture-review'], capabilityMode: 'off' }).workflows.includes('architecture-review'));
  assert.ok(!routeCapabilities({ intent: 'architecture review', role: 'implementation' }).workflows.includes('architecture-review'));
});
