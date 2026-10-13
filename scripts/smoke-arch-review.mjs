import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, readFile, rm, lstat, writeFile } from 'node:fs/promises';
import { parseArchCandidates, saveArchCandidates, makeArchReviewWriteTool, archReviewDir, wrapArchReviewPage } from '../dist/arch-review.js';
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

  for (const vector of [
    '<img src=x onerror=alert(1)>',
    '<svg onload=alert(1)>',
    '<body onload="x()">',
    '<a href="javascript:alert(1)">x</a>',
    '<base href="https://evil.example/">',
    '<meta http-equiv="refresh" content="0;url=https://evil.example">',
    '<link rel="stylesheet" href="https://evil.example/x.css">',
    '<img src="https://evil.example/p.png">',
    '<form action="https://evil.example"><input></form>',
    '<style>@import url(https://evil.example/x.css);</style>',
    '<iframe srcdoc="<p>x</p>"></iframe>',
    '<!-- hidden --><p>x</p>',
    '<p title="<head>">x</p>',
    '<html><body>x</body></html>',
    '<!doctype html><p>x</p>',
    '<p>&#106;avascript&colon;alert(1)</p><a href="&#106;avascript:alert(1)">x</a>',
    '<a href="java\tscript:alert(1)">x</a>',
    '<a href="java\nscript:alert(1)">x</a>',
    '<a href="java\r\nscript:alert(1)">x</a>',
    '<a href="vbscript:msgbox(1)">x</a>',
  ]) {
    await assert.rejects(tool.handler({ file: 'index.html', content: `<p>ok</p>${vector}` }, {}), /ARCH_REVIEW_FORBIDDEN_MARKUP/, vector);
  }
  const result = await tool.handler({ file: 'index.html', content: '<h1>Review</h1><p>No repository changes.</p>' }, {});
  assert.equal(result.ok, true);
  assert.equal(result.path, path.join(archReviewDir(workspace, task.id), 'index.html'));
  const written = await readFile(result.path, 'utf8');
  assert.match(written, /No repository changes/);
  assert.match(written, /Content-Security-Policy" content="default-src 'none'/, 'enforcing CSP is injected');
  assert.ok(written.indexOf('Content-Security-Policy') < written.indexOf('<title>'), 'CSP sits inside head before content');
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

test('the page shell carries the CSP in head and wraps only the body fragment', () => {
  const page = wrapArchReviewPage('<style>td{color:#222}</style><p>x</p>');
  assert.match(page, /^<!doctype html>/);
  assert.ok(page.indexOf('<head>') < page.indexOf('Content-Security-Policy') && page.indexOf('Content-Security-Policy') < page.indexOf('</head>'));
  assert.ok(page.indexOf('<body>') < page.indexOf('<style>td{color:#222}</style>'));
  assert.equal(page.match(/Content-Security-Policy/g).length, 1);
});

test('the writer tool is in the worker allowlist and the facade exposes a writer step only for architecture review', async () => {
  const { readFile } = await import('node:fs/promises');
  const workerexec = await readFile(new URL('../dist/workerexec.js', import.meta.url), 'utf8');
  assert.match(workerexec, /"arch_review_write", "repo_read"/);
  const facade = await readFile(new URL('../dist/supervisor-facade.js', import.meta.url), 'utf8');
  assert.match(facade, /architectureWriterStep/);
  assert.match(facade, /architecture_review_not_selected/);
  assert.match(facade, /arch_candidates_missing/);
});

test('remote links split by a line feed are rejected, and writes never follow a symlink', () => fixture(async dir => {
  const { symlink } = await import('node:fs/promises');
  const workspace = path.join(dir, 'workspace');
  await mkdir(workspace);
  await ensureSprint({ workspace, title: 'Arch symlink', projectKey: 'ARCHS' });
  const task = await createTask({ workspace, repo: dir, title: 'Symlink', objectiveKey: 'arch-symlink', goal: 'Render' });
  await updateTask({ workspace, id: task.id, capabilitySettings: { mode: 'manual', capabilities: ['architecture-review'] } });
  const tool = makeArchReviewWriteTool(workspace, task.id);
  await assert.rejects(tool.handler({ file: 'index.html', content: '<a href="ht\ntps://evil.example">x</a>' }, {}), /ARCH_REVIEW_FORBIDDEN_MARKUP/);
  await assert.rejects(tool.handler({ file: 'index.html', content: '<a href="ht\ttps://evil.example">x</a>' }, {}), /ARCH_REVIEW_FORBIDDEN_MARKUP/);
  const outside = path.join(dir, 'outside');
  await mkdir(outside);
  await mkdir(path.join(workspace, '.orchestrator', 'arch-review'), { recursive: true });
  await symlink(outside, path.join(workspace, '.orchestrator', 'arch-review', task.id));
  await assert.rejects(tool.handler({ file: 'index.html', content: '<p>x</p>' }, {}), /ARCH_REVIEW_SYMLINK_REFUSED/);
  await assert.rejects(lstat(path.join(outside, 'index.html')), { code: 'ENOENT' });
}));

test('a symlink planted at the final HTML file is never followed', () => fixture(async dir => {
  const { symlink } = await import('node:fs/promises');
  const workspace = path.join(dir, 'workspace');
  await mkdir(workspace);
  await ensureSprint({ workspace, title: 'Arch file symlink', projectKey: 'ARCHF' });
  const task = await createTask({ workspace, repo: dir, title: 'File symlink', objectiveKey: 'arch-file-symlink', goal: 'Render' });
  await updateTask({ workspace, id: task.id, capabilitySettings: { mode: 'manual', capabilities: ['architecture-review'] } });
  const tool = makeArchReviewWriteTool(workspace, task.id);
  const taskDir = archReviewDir(workspace, task.id);
  await mkdir(taskDir, { recursive: true });
  const victim = path.join(dir, 'victim.txt');
  await writeFile(victim, 'keep me');
  await symlink(victim, path.join(taskDir, 'index.html'));
  await assert.rejects(tool.handler({ file: 'index.html', content: '<p>x</p>' }, {}));
  assert.equal(await readFile(victim, 'utf8'), 'keep me');
}));

test('candidates citing files outside or missing from the task repository are rejected, real files are kept', () => fixture(async dir => {
  const workspace = path.join(dir, 'workspace');
  const repo = path.join(dir, 'repo');
  await mkdir(workspace);
  await mkdir(path.join(repo, 'src'), { recursive: true });
  await writeFile(path.join(repo, 'src', 'real.mjs'), 'export const x = 1;\n');
  await ensureSprint({ workspace, title: 'Arch files', projectKey: 'ARCHC' });
  const task = await createTask({ workspace, repo, title: 'Files', objectiveKey: 'arch-files', goal: 'Check citations' });
  const line = (files) => 'ARCH_CANDIDATES_JSON: ' + JSON.stringify({ candidates: [{ files, problem: 'p', solution: 's', locality: 'l', leverage: 'v', strength: 'weak' }] });
  const missing = await saveArchCandidates(workspace, { repo, taskId: task.id, requirementVersion: 1, sessionId: 's1', content: line(['src/ghost.mjs']) });
  assert.match(missing.error, /ARCH_CANDIDATES_UNKNOWN_FILE/);
  const escape = await saveArchCandidates(workspace, { repo, taskId: task.id, requirementVersion: 1, sessionId: 's2', content: line(['../secret.txt']) });
  assert.match(escape.error, /ARCH_CANDIDATES_UNKNOWN_FILE/);
  const ok = await saveArchCandidates(workspace, { repo, taskId: task.id, requirementVersion: 1, sessionId: 's3', content: line(['src/real.mjs']) });
  assert.equal(ok.error, null);
  assert.equal((await listArtifacts(workspace, 'ARCH_CANDIDATES', task.id)).length, 1);
}));
