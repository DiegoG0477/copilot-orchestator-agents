import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { beginSupervisorTurn } from '../dist/turns.js';
import { COPILOT_SUPERVISOR_TOOLS, MIN_COPILOT_CLI_VERSION, assertSupportedCopilotVersion, projectMcpOverrideStatus, authPreflight } from './copilot-cli-contract.mjs';

const root = path.resolve('.');
async function fixture(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'copilot-cli-integration-'));
  try { return await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test('Copilot CLI helper scripts and installer remain syntactically valid',()=>{
 for(const file of ['scripts/copilot-cli-cwd.mjs','scripts/copilot-cli-contract.mjs','scripts/copilot-cli-preflight.mjs','scripts/configure-copilot-cli.mjs','scripts/smoke-v63-copilot-cli-live.mjs']){
  const checked=spawnSync(process.execPath,['--check',file],{cwd:root,encoding:'utf8'});assert.equal(checked.status,0,checked.stderr);
 }
 const bash=spawnSync('bash',['-n','install.sh'],{cwd:root,encoding:'utf8'});assert.equal(bash.status,0,bash.stderr);
});

test('Copilot CLI is an official client and reuses request IDs idempotently', () => fixture(async dir => {
  const projectContext = { repo: path.join(dir, 'repo'), workspace: path.join(dir, 'workspace'), executionMode: 'REPO_ENGINEERING' };
  await assert.rejects(beginSupervisorTurn(projectContext, { client: 'copilot-cli' }), /requestId/);
  const first = await beginSupervisorTurn(projectContext, { client: 'copilot-cli', requestId: 'message-1' });
  const retry = await beginSupervisorTurn(projectContext, { client: 'copilot-cli', requestId: 'message-1' });
  assert.equal(first.markerId, retry.markerId);
  assert.equal(retry.reused, true);
}));

test('Copilot CLI runtime contract pins a minimum version and detects project MCP precedence', () => fixture(async dir => {
  assert.equal(MIN_COPILOT_CLI_VERSION,'1.0.95');
  assert.equal(assertSupportedCopilotVersion('GitHub Copilot CLI 1.0.95'),'1.0.95');
  assert.equal(assertSupportedCopilotVersion('GitHub Copilot CLI 1.0.95.\nRun \'copilot update\' to check for updates.'),'1.0.95');
  assert.equal(assertSupportedCopilotVersion('GitHub Copilot CLI v1.0.95.'),'1.0.95');
  assert.equal(assertSupportedCopilotVersion('copilot version 1.2.0'),'1.2.0');
  assert.throws(()=>assertSupportedCopilotVersion('1.0.91'),/UNSUPPORTED/);
  const expected={command:path.join(dir,'copilot-workers-mcp'),tools:['work_begin','work_status'],disableToolCache:true};
  await writeFile(path.join(dir,'.mcp.json'),JSON.stringify({mcpServers:{'copilot-workers':{type:'local',command:'/tmp/other',tools:['work_begin']}}}));
  const conflict=projectMcpOverrideStatus(dir,expected);assert.equal(conflict.found,true);assert.equal(conflict.compatible,false);
  await writeFile(path.join(dir,'.mcp.json'),JSON.stringify({mcpServers:{'copilot-workers':{type:'local',command:expected.command,env:{ORCHESTRATOR_API_SURFACE:'supervisor'},tools:expected.tools}}}));
  assert.equal(projectMcpOverrideStatus(dir,expected).compatible,false);
  await writeFile(path.join(dir,'.mcp.json'),JSON.stringify({mcpServers:{'copilot-workers':{type:'local',command:expected.command,env:{ORCHESTRATOR_API_SURFACE:'supervisor'},tools:expected.tools,disableToolCache:true}}}));
  assert.equal(projectMcpOverrideStatus(dir,expected).compatible,true);
  assert.equal(authPreflight({env:{COPILOT_GITHUB_TOKEN:'redacted-fixture'},home:path.join(dir,'home')}).source,'env:COPILOT_GITHUB_TOKEN');
}));

test('Copilot CLI configuration merges safely and limits MCP tools to supervisor facade', () => fixture(async dir => {
  const home = path.join(dir, '.copilot');
  const configPath = path.join(home, 'mcp-config.json');
  const initial = { customSetting: true, mcpServers: { existing: { type: 'local', command: 'existing-server' } } };
  await mkdir(home, { recursive: true });
  await writeFile(configPath, `${JSON.stringify(initial)}\n`);
  const result = spawnSync(process.execPath, ['scripts/configure-copilot-cli.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      ORCHESTRATOR_COPILOT_HOME: home,
      ORCHESTRATOR_COPILOT_MCP_BIN: path.join(dir, 'bin', 'copilot-workers-mcp'),
      ORCHESTRATOR_SPRINTS_ROOT: path.join(dir, 'sprints'),
      ORCHESTRATOR_MODELS_CONFIG: path.join(dir, 'models.json'),
      ORCHESTRATOR_COPILOT_SKIP_RUNTIME_CHECKS: '1',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  assert.equal(config.customSetting, true);
  assert.deepEqual(config.mcpServers.existing, initial.mcpServers.existing);
  const server = config.mcpServers['copilot-workers'];
  assert.equal(server.type, 'local');
  assert.equal(server.command, path.join(dir, 'bin', 'copilot-workers-mcp'));
  assert.equal(server.disableToolCache, true);
  assert.equal(server.env.ORCHESTRATOR_API_SURFACE, 'supervisor');
  assert.equal(server.env.ORCHESTRATOR_PLANNER_GOVERNOR, 'adaptive');
  assert.equal(server.env.ORCHESTRATOR_PREMIUM_PROBE_ABORT_AI_CREDITS, '6');
  assert.equal(server.env.ORCHESTRATOR_CHEAP_TURN_ABORT_TOOL_CALLS, '60');
  assert.deepEqual(server.tools, ['work_cleanup','work_report_issue', 'work_begin', 'work_investigate', 'work_implement', 'work_wait', 'work_validate', 'work_publish', 'work_decide', 'work_git', 'work_exec', 'work_plan', 'work_status', 'work_usage', 'work_capabilities', 'work_skills']);
  const agent = await readFile(path.join(home, 'agents', 'copilot-orchestrator.agent.md'), 'utf8');
  assert.match(agent, /client(?::|=)"copilot-cli"/);
  assert.match(agent, /Never supply or reuse requestId in work_begin/);
  assert.match(agent, /server-issued workContext fields unchanged/);
  assert.match(agent, /workContext=\{workspace,client,requestId,taskId\}/);
  assert.match(agent, /SCOUT_DELTA_BUDGET_GUARD/);
  assert.match(agent, /next\.<operation>\.required/);
  assert.match(agent, /action="request"/);
  assert.match(agent, /work_begin\(\{client:"copilot-cli",repo:/);
  assert.doesNotMatch(agent, /work_begin\(\{client:"copilot-cli",requestId:/);
  assert.match(agent, /SAME user message/);
  assert.match(agent, /refresh=true/);
  assert.match(agent, /Scout says `writer`/);
  assert.match(agent, /staleRunning=true/);
  assert.match(agent, /Never call administrative\/internal names/);
  assert.match(agent, /`project_context` is retired from the supervisor facade/);
  assert.match(agent, /`continue_worker`/);
  assert.match(agent, /`test\/test`/);
  assert.match(agent, /If .*work_begin.* fails, retry .*work_begin.* directly/s);
  assert.match(agent, /work_usage\(kind="global"\|"trace"\).*boundary-free/s);
  assert.match(agent, /work_validate.*objectiveKey.*automatically/s);
  assert.match(agent, /IMPLEMENTATION_PROFILE/);
  assert.match(agent, /coding_strong/);
  assert.match(agent, /benchmarkReason/);
  assert.match(agent, /never an automatic escalation/i);
  assert.match(agent, /copilot-workers\/work_begin/);
}));

test('all supervisor client instructions treat requestId as server-owned', async()=>{
 const files=[
  'integrations/copilot-cli/copilot-orchestrator.agent.md',
  'integrations/copilot-cli/SKILL.md',
  'integrations/codex/SKILL.md',
  'integrations/codex/usage/SKILL.md',
  'integrations/codex/trace/SKILL.md',
  'integrations/antigravity/SKILL.md',
  'integrations/antigravity/usage/SKILL.md',
  'integrations/antigravity/trace/SKILL.md',
  'integrations/antigravity/agent.md',
 ];
 for(const file of files){
  const text=await readFile(path.join(root,file),'utf8');
  assert.doesNotMatch(text,/work_begin\(client, requestId,/,`${file} must not require a fabricated requestId`);
  assert.match(text,/requestId|request ID/i,`${file} should explain server-issued request authority`);
 }
  for(const file of ['integrations/copilot-cli/copilot-orchestrator.agent.md','integrations/codex/SKILL.md','integrations/antigravity/SKILL.md','integrations/antigravity/agent.md']){
    const active=await readFile(path.join(root,file),'utf8');
    assert.match(active,/work_begin/);
    assert.doesNotMatch(active,/llama (?:primero )?a \x60project_context\x60|call \x60project_context\x60|project_context → begin_supervisor_turn/i);
  }
});

test('Invalid Copilot CLI config is left untouched', () => fixture(async dir => {
  const home = path.join(dir, '.copilot');
  const configPath = path.join(home, 'mcp-config.json');
  await mkdir(home, { recursive: true });
  await writeFile(configPath, '{invalid json');
  const result = spawnSync(process.execPath, ['scripts/configure-copilot-cli.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ORCHESTRATOR_COPILOT_HOME: home, ORCHESTRATOR_COPILOT_SKIP_RUNTIME_CHECKS: '1' },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not modified/);
  assert.equal(await readFile(configPath, 'utf8'), '{invalid json');
}));


test('generated launcher preflights the actual -C repository and overrides stale inherited cwd',()=>fixture(async dir=>{
 const bin=path.join(dir,'bin'),target=path.join(dir,'target with spaces');await mkdir(bin);await mkdir(target);
 const fake=path.join(bin,'copilot');await writeFile(fake,'#!/usr/bin/env node\nif(process.argv.includes("--version"))console.log("1.0.95");else console.log(JSON.stringify({args:process.argv.slice(2),sessionCwd:process.env.ORCHESTRATOR_SESSION_CWD,copilotHome:process.env.COPILOT_HOME}));\n');await chmod(fake,0o755);
 const installer=await readFile(path.join(root,'install.sh'),'utf8'),block=installer.match(/cat > "\$COPILOT_CLI_BIN" <<EOM\n[\s\S]*?\nEOM/)[0];
 const launcher=path.join(bin,'copilot-cli-orchestrator'),mcp=path.join(bin,'copilot-workers-mcp');const env={...process.env,PATH:bin+':'+process.env.PATH,COPILOT_GITHUB_TOKEN:'fixture-not-a-token',INSTALL_DIR:root,MCP_BIN:mcp,COPILOT_CLI_BIN:launcher,COPILOT_HOME:'',COPILOT_HOME_DIR:path.join(dir,'profile'),ORCHESTRATOR_SESSION_CWD:path.join(dir,'stale')};
 const generated=spawnSync('bash',['-c',block],{env,encoding:'utf8'});assert.equal(generated.status,0,generated.stderr);await chmod(launcher,0o755);
 const server={type:'local',command:mcp,args:[],tools:[...COPILOT_SUPERVISOR_TOOLS],disableToolCache:true,env:{ORCHESTRATOR_API_SURFACE:'supervisor'}};const config=path.join(target,'.mcp.json');await writeFile(config,JSON.stringify({mcpServers:{'copilot-workers':server}}));
 const args=['-C','target with spaces','--interactive','literal -C is prompt text'];
 const run=spawnSync(launcher,args,{cwd:dir,env,encoding:'utf8'});assert.equal(run.status,0,run.stderr);const observed=JSON.parse(run.stdout.trim().split('\n').at(-1));assert.equal(observed.sessionCwd,target);assert.equal(observed.copilotHome,env.COPILOT_HOME_DIR);assert.deepEqual(observed.args,['--agent','copilot-orchestrator',...args]);
 for(const override of [{...server,tools:server.tools.filter(t=>t!=='work_plan')},{...server,disableToolCache:false},{...server,env:{}},{...server,args:['obsolete']}]){
  await writeFile(config,JSON.stringify({mcpServers:{'copilot-workers':override}}));const blocked=spawnSync(launcher,args,{cwd:dir,env,encoding:'utf8'});assert.notEqual(blocked.status,0);assert.match(blocked.stderr,/MCP_OVERRIDE_CONFLICT/);assert.doesNotMatch(blocked.stdout,/sessionCwd/);
 }
 for(const invalid of ['{invalid',JSON.stringify({mcpServers:[]})]){await writeFile(config,invalid);assert.equal(projectMcpOverrideStatus(target,{command:mcp}).reason,'invalid_workspace_mcp_config');}
}));

test('Copilot cwd parsing preserves prompt values, spaces and option terminator',async()=>{
 const {copilotLaunchCwd}=await import('./copilot-cli-cwd.mjs');
 assert.equal(copilotLaunchCwd(['--prompt','-C','-C','selected repo'],'/tmp'),'/tmp/selected repo');
 assert.equal(copilotLaunchCwd(['-C=selected repo'],'/tmp'),'/tmp/selected repo');
 assert.equal(copilotLaunchCwd(['-Cselected'],'/tmp'),'/tmp/selected');
 assert.equal(copilotLaunchCwd(['--','-C','ignored'],'/tmp'),'/tmp');
 assert.throws(()=>copilotLaunchCwd(['-C']),/CWD_REQUIRED/);assert.throws(()=>copilotLaunchCwd(['-C','a','-Cb']),/CWD_DUPLICATE/);
});
