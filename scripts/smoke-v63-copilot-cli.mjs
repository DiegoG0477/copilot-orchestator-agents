import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { beginSupervisorTurn } from '../dist/turns.js';
import { checkCopilotVersion, projectMcpOverrides, COPILOT_CLI_MIN_VERSION } from './copilot-cli-contract.mjs';

const root = path.resolve('.');
async function fixture(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'copilot-cli-integration-'));
  try { return await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

async function fakeCopilot(dir,version='1.0.88') {
  const bin=path.join(dir,'copilot');
  await writeFile(bin,`#!/usr/bin/env bash\nif [[ "\$1" == "--version" ]]; then echo "GitHub Copilot CLI ${version}"; exit 0; fi\nexit 0\n`);
  await chmod(bin,0o755);return bin;
}
test('Copilot CLI contract rejects old versions and detects project MCP precedence',()=>fixture(async dir=>{
 assert.equal(checkCopilotVersion('copilot 1.0.88').ok,true);assert.equal(checkCopilotVersion('copilot 1.0.87').ok,false);assert.equal(COPILOT_CLI_MIN_VERSION,'1.0.88');
 const repo=path.join(dir,'repo'),nested=path.join(repo,'nested');await mkdir(path.join(repo,'.git'),{recursive:true});await mkdir(nested,{recursive:true});
 // projectMcpOverrides falls back to the supplied directory when git cannot resolve a real repository.
 await writeFile(path.join(nested,'.mcp.json'),JSON.stringify({mcpServers:{'copilot-workers':{type:'local',command:'/override'}}}));
 const found=projectMcpOverrides(nested);assert.equal(found.length,1);assert.equal(found[0].path,path.join(nested,'.mcp.json'));
}));

test('Copilot CLI is an official client and reuses request IDs idempotently', () => fixture(async dir => {
  const projectContext = { repo: path.join(dir, 'repo'), workspace: path.join(dir, 'workspace'), executionMode: 'REPO_ENGINEERING' };
  await assert.rejects(beginSupervisorTurn(projectContext, { client: 'copilot-cli' }), /requestId/);
  const first = await beginSupervisorTurn(projectContext, { client: 'copilot-cli', requestId: 'message-1' });
  const retry = await beginSupervisorTurn(projectContext, { client: 'copilot-cli', requestId: 'message-1' });
  assert.equal(first.markerId, retry.markerId);
  assert.equal(retry.reused, true);
}));

test('Copilot CLI configuration merges safely and limits MCP tools to supervisor facade', () => fixture(async dir => {
  const home = path.join(dir, '.copilot');
  const configPath = path.join(home, 'mcp-config.json');
  const initial = { customSetting: true, mcpServers: { existing: { type: 'local', command: 'existing-server' } } };
  await mkdir(home, { recursive: true });
  await writeFile(configPath, `${JSON.stringify(initial)}\n`);
  const copilotBin=await fakeCopilot(dir);
  const result = spawnSync(process.execPath, ['scripts/configure-copilot-cli.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      ORCHESTRATOR_COPILOT_HOME: home,
      ORCHESTRATOR_COPILOT_MCP_BIN: path.join(dir, 'bin', 'copilot-workers-mcp'),
      ORCHESTRATOR_SPRINTS_ROOT: path.join(dir, 'sprints'),
      ORCHESTRATOR_MODELS_CONFIG: path.join(dir, 'models.json'),
      ORCHESTRATOR_COPILOT_BIN: copilotBin,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  assert.equal(config.customSetting, true);
  assert.deepEqual(config.mcpServers.existing, initial.mcpServers.existing);
  const server = config.mcpServers['copilot-workers'];
  assert.equal(server.type, 'local');
  assert.equal(server.command, path.join(dir, 'bin', 'copilot-workers-mcp'));
  assert.equal(server.env.ORCHESTRATOR_API_SURFACE, 'supervisor');
  assert.equal(server.env.ORCHESTRATOR_PLANNER_GOVERNOR, 'adaptive');
  assert.equal(server.env.ORCHESTRATOR_PREMIUM_PROBE_ABORT_AI_CREDITS, '6');
  assert.equal(server.env.ORCHESTRATOR_CHEAP_TURN_ABORT_TOOL_CALLS, '60');
  assert.deepEqual(server.tools, ['work_begin', 'work_investigate', 'work_implement', 'work_wait', 'work_validate', 'work_publish', 'work_decide', 'work_git', 'work_status', 'work_usage']);
  const agent = await readFile(path.join(home, 'agents', 'copilot-orchestrator.agent.md'), 'utf8');
  assert.match(agent, /client="copilot-cli"/);
  assert.match(agent, /workContext=\{workspace,client,requestId,taskId\}/);
  assert.match(agent, /all four workContext fields unchanged/);
  assert.match(agent, /SCOUT_DELTA_BUDGET_GUARD/);
  assert.match(agent, /copilot-workers\/work_begin/);
}));

test('Configurator fails closed on old CLI and project copilot-workers override',()=>fixture(async dir=>{
 const home=path.join(dir,'.copilot'),repo=path.join(dir,'repo');await mkdir(home,{recursive:true});await mkdir(repo,{recursive:true});
 const oldBin=await fakeCopilot(dir,'1.0.87');let result=spawnSync(process.execPath,['scripts/configure-copilot-cli.mjs'],{cwd:repo,encoding:'utf8',env:{...process.env,ORCHESTRATOR_COPILOT_HOME:home,ORCHESTRATOR_COPILOT_BIN:oldBin}});assert.notEqual(result.status,0);assert.match(result.stderr,/requires >= 1\.0\.88|Unsupported/);
 const newBin=await fakeCopilot(dir,'1.0.88');await writeFile(path.join(repo,'.mcp.json'),JSON.stringify({mcpServers:{'copilot-workers':{type:'local',command:'/shadow'}}}));result=spawnSync(process.execPath,[path.join(root,'scripts/configure-copilot-cli.mjs')],{cwd:repo,encoding:'utf8',env:{...process.env,ORCHESTRATOR_COPILOT_HOME:home,ORCHESTRATOR_COPILOT_BIN:newBin}});assert.notEqual(result.status,0);assert.match(result.stderr,/Project MCP config overrides/);
}));

test('Invalid Copilot CLI config is left untouched', () => fixture(async dir => {
  const home = path.join(dir, '.copilot');
  const configPath = path.join(home, 'mcp-config.json');
  await mkdir(home, { recursive: true });
  await writeFile(configPath, '{invalid json');
  const copilotBin=await fakeCopilot(dir);
  const result = spawnSync(process.execPath, ['scripts/configure-copilot-cli.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ORCHESTRATOR_COPILOT_HOME: home, ORCHESTRATOR_COPILOT_BIN: copilotBin },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not modified/);
  assert.equal(await readFile(configPath, 'utf8'), '{invalid json');
}));
