// Real stdio MCP server launched from a multi-repo folder that also holds a non-git folder.
// Covers: repo choice is structured (never a bare requiresRepoSelection), a non-git path is a
// structured block, a direct mode needs no git, and work_report_issue works without category.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'orch-norepo-'));
const multi = path.join(tmp, 'multi');
const plain = path.join(multi, 'notes');
const repoA = path.join(multi, 'service-a');
const repoB = path.join(multi, 'service-b');
const sprints = path.join(tmp, 'sprints');
const models = path.join(tmp, 'models.json');
await fs.mkdir(plain, {recursive: true});
await fs.mkdir(sprints, {recursive: true});
await fs.writeFile(models, JSON.stringify({profiles: {}}));
for (const repo of [repoA, repoB]) {
  await fs.mkdir(repo, {recursive: true});
  execFileSync('git', ['-C', repo, 'init', '-q']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Fixture']);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'fixture@example.test']);
  await fs.writeFile(path.join(repo, 'README.md'), 'fixture\n');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'fixture']);
}

const child = spawn(process.execPath, [path.join(root, 'dist/index.js')], {
  cwd: multi,
  env: {
    ...process.env,
    ORCHESTRATOR_API_SURFACE: 'supervisor',
    ORCHESTRATOR_SPRINTS_ROOT: sprints,
    ORCHESTRATOR_CONTEXT_ROOT: multi,
    ORCHESTRATOR_LAUNCH_CWD: multi,
    ORCHESTRATOR_REPO: '',
    ORCHESTRATOR_AUTO_WORKSPACE: '0',
    ORCHESTRATOR_MODELS_CONFIG: models,
    ORCHESTRATOR_DIAGNOSTICS_DIR: path.join(tmp, 'diagnostics'),
    ORCHESTRATOR_ARTIFACTS_ROOT: path.join(tmp, 'artifacts'),
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let buffer = '', stderr = '', id = 0;
const pending = new Map();
child.stderr.setEncoding('utf8');
child.stderr.on('data', (d) => { stderr += d; });
child.stdout.setEncoding('utf8');
child.stdout.on('data', (d) => {
  buffer += d;
  while (buffer.includes('\n')) {
    const at = buffer.indexOf('\n'), line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    try { const r = JSON.parse(line); if (pending.has(r.id)) { pending.get(r.id)(r); pending.delete(r.id); } } catch {}
  }
});
function rpc(method, params) {
  const n = ++id, p = new Promise((resolve) => pending.set(n, resolve));
  child.stdin.write(JSON.stringify({jsonrpc: '2.0', id: n, method, params}) + '\n');
  return Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error('MCP timeout ' + method + ': ' + stderr)), 45000))]);
}
async function call(name, args = {}) {
  const r = await rpc('tools/call', {name, arguments: args});
  assert.ok(r.result, JSON.stringify(r.error ?? r));
  return {isError: Boolean(r.result.isError), body: JSON.parse(r.result.content[0].text)};
}

try {
  await rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'no-repo-smoke', version: '1'}});
  child.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}) + '\n');
  const list = await rpc('tools/list', {});
  const begin = list.result.tools.find((t) => t.name === 'work_begin');
  assert.ok(begin, 'work_begin is exposed');
  assert.ok(begin.inputSchema.properties.executionMode, 'work_begin accepts executionMode');
  assert.ok(begin.inputSchema.properties.workspaceRoot, 'work_begin accepts workspaceRoot');

  const objective = {client: 'codex', objectiveKey: 'norepo-check', title: 'Check', goal: 'Check routing', acceptanceCriteria: ['routing answers']};

  // 1. No repo named and no mode: direct mode is the default, in a managed folder; repositories are only listed.
  const noChoice = await call('work_begin', objective);
  assert.equal(noChoice.body.blocked, undefined, JSON.stringify(noChoice.body));
  assert.equal(noChoice.body.defaulted, true);
  assert.equal(noChoice.body.executionMode, 'ADHOC_UTILITY');
  assert.equal(noChoice.body.orchestrationEligible, false);
  assert.ok(noChoice.body.repoCandidates.includes(repoA) && noChoice.body.repoCandidates.includes(repoB), 'lists both repos without choosing one');
  assert.ok(noChoice.body.workspace.startsWith(path.join(tmp, 'artifacts')), 'default folder is managed');

  // 2. A non-git folder passed as repo: structured block with the same options.
  const notGit = await call('work_begin', {...objective, repo: plain});
  assert.equal(notGit.body.blocked, true);
  assert.equal(notGit.body.reason, 'repo_path_not_git');
  assert.equal(notGit.body.next.options.length, 2);
  assert.ok(notGit.body.repoCandidates.length >= 2);

  // 3. Direct mode without a folder: a managed artifact folder is created and returned.
  const managed = await call('work_begin', {...objective, executionMode: 'ARTIFACT_TRANSFORM'});
  assert.equal(managed.body.blocked, undefined, JSON.stringify(managed.body));
  assert.ok(managed.body.workspace.startsWith(path.join(tmp, 'artifacts')), 'managed folder is under the artifacts root');
  assert.ok(managed.body.turnToken, 'managed folder comes with a turn');

  // 4. Direct mode on a non-git folder: works, no repository and no git needed.
  const direct = await call('work_begin', {...objective, executionMode: 'ARTIFACT_TRANSFORM', workspaceRoot: plain});
  assert.equal(direct.body.blocked, undefined, JSON.stringify(direct.body));
  assert.equal(direct.body.orchestrationEligible, false);
  assert.equal(direct.body.executionMode, 'ARTIFACT_TRANSFORM');
  assert.ok(direct.body.workspace, 'direct mode returns a workspace');

  // 5. Direct mode on a path that is a regular file: structured, not a crash.
  const afile = path.join(tmp, 'afile');
  await fs.writeFile(afile, 'x');
  const missing = await call('work_begin', {...objective, executionMode: 'ADHOC_UTILITY', workspaceRoot: afile});
  assert.equal(missing.body.reason, 'workspace_root_invalid');
  // 5a. A folder the user named is never created by work_begin.
  const absent = path.join(tmp, 'not-created', 'deep');
  const notCreated = await call('work_begin', {...objective, executionMode: 'ARTIFACT_TRANSFORM', workspaceRoot: absent});
  assert.equal(notCreated.body.reason, 'workspace_root_invalid');
  await assert.rejects(fs.access(absent));

  // 5b. work_utility without arguments answers with a structured block, not a schema error.
  const bare = await call('work_utility', {});
  assert.equal(bare.body.reason, 'work_utility_arguments_required');
  // 5c. A forged turn is refused before anything is created.
  const forged = await call('work_utility', {client: 'codex', turnToken: 'turn-forged', workspace: plain, instruction: 'x'});
  assert.equal(forged.body.reason, 'turn_authority_invalid');
  await assert.rejects(fs.access(path.join(plain, 'output')));

  // 6. Repository mode on a real repo still works.
  const repo = await call('work_begin', {...objective, repo: repoA});
  assert.equal(repo.body.blocked, undefined, JSON.stringify(repo.body));
  assert.ok(repo.body.workContext, 'repository mode returns workContext');

  // 7. Incident report without category is accepted with a default.
  const report = await call('work_report_issue', {message: 'work_begin returned a bare requiresRepoSelection flag'});
  assert.ok(!report.isError, JSON.stringify(report.body));

  // 8. Direct mode hands back the turn authority that work_utility needs.
  assert.ok(direct.body.turnToken && direct.body.workContext?.turnToken === direct.body.turnToken, 'direct mode returns turnToken');
  assert.ok(list.result.tools.some((t) => t.name === 'work_utility'), 'work_utility is exposed to the supervisor');

  // 9. Explicit initGit turns a non-git folder into a repository and then works as repo mode.
  const initialized = await call('work_begin', {...objective, repo: plain, initGit: true});
  assert.equal(initialized.body.blocked, undefined, JSON.stringify(initialized.body));
  assert.ok(initialized.body.workContext, 'repo mode works after explicit initGit');
  execFileSync('git', ['-C', plain, 'rev-parse', '--show-toplevel']);

  // 10. initGit never touches HOME.
  const home = await call('work_begin', {...objective, repo: os.homedir(), initGit: true});
  assert.equal(home.body.reason, 'repo_init_refused');
  // 10b. An existing output file is refused before any worker starts, with a new name suggested.
  await fs.mkdir(path.join(plain, 'output'), {recursive: true});
  await fs.writeFile(path.join(plain, 'output', 'exists.html'), 'x');
  const exists = await call('work_utility', {client: 'codex', turnToken: direct.body.turnToken, workspace: plain, instruction: 'x', outputFile: 'output/exists.html'});
  assert.equal(exists.body.reason, 'output_file_exists');
  assert.ok(exists.body.next.suggestion && exists.body.next.suggestion !== 'output/exists.html');
  // 10c. The same request reuses its managed folder instead of creating a new one per call.
  const again = await call('work_begin', {...objective, executionMode: 'ARTIFACT_TRANSFORM'});
  assert.equal(again.body.workspace, managed.body.workspace);
  // 11. A direct-mode operation id that does not exist is a structured answer.
  const unknown = await call('work_wait', {operationId: 'UTIL-missing'});
  assert.equal(unknown.body.reason, 'utility_operation_unknown');
} finally {
  child.kill();
  await fs.rm(tmp, {recursive: true, force: true});
}
console.log('no-repo routing: structured choices, direct mode without git, structured non-git block, report without category');
