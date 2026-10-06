#!/usr/bin/env node
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { inspectCopilotBinary, projectMcpOverrides, credentialHints, COPILOT_CLI_MIN_VERSION, COPILOT_CLI_TESTED_VERSION } from './copilot-cli-contract.mjs';

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = path.resolve(process.env.ORCHESTRATOR_COPILOT_HOME || path.join(os.homedir(), '.copilot'));
const configPath = path.join(home, 'mcp-config.json');
const agentPath = path.join(home, 'agents', 'copilot-orchestrator.agent.md');
const agentSource = path.join(scriptRoot, 'integrations', 'copilot-cli', 'copilot-orchestrator.agent.md');
const mcpCommand = path.resolve(process.env.ORCHESTRATOR_COPILOT_MCP_BIN || path.join(os.homedir(), '.local', 'bin', 'copilot-workers-mcp'));
const sprintsRoot = path.resolve(process.env.ORCHESTRATOR_SPRINTS_ROOT || path.join(os.homedir(), 'ai-sprints'));
const modelsConfig = path.resolve(process.env.ORCHESTRATOR_MODELS_CONFIG || path.join(os.homedir(), '.config', 'copilot-orchestrator', 'models.json'));
const tools = ['work_begin', 'work_investigate', 'work_implement', 'work_wait', 'work_validate', 'work_publish', 'work_decide', 'work_git', 'work_status', 'work_usage'];
const env = {
  ORCHESTRATOR_AUTO_WORKSPACE: '1',
  ORCHESTRATOR_API_SURFACE: 'supervisor',
  ORCHESTRATOR_PLANNER_GOVERNOR: 'adaptive',
  ORCHESTRATOR_SPRINTS_ROOT: sprintsRoot,
  ORCHESTRATOR_MODELS_CONFIG: modelsConfig,
  ORCHESTRATOR_CODEGRAPH: 'auto',
  ORCHESTRATOR_CODEGRAPH_MAX_OUTPUT_CHARS: '24000',
  ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS: '3600000',
  ORCHESTRATOR_BUDGET_RESERVE_CREDITS: '2',
  ORCHESTRATOR_CODE_PROFILE_TARGET_AI_CREDITS: '6',
  ORCHESTRATOR_PREMIUM_PROBE_TARGET_AI_CREDITS: '5',
  ORCHESTRATOR_PREMIUM_PROBE_ABORT_AI_CREDITS: '6',
  ORCHESTRATOR_PREMIUM_PROBE_WARN_CALLS: '3',
  ORCHESTRATOR_PREMIUM_PROBE_ABORT_CALLS: '5',
  ORCHESTRATOR_COORDINATION_PLANNER_THRESHOLD: '5',
  ORCHESTRATOR_SCOUT_DELTA_TARGET_AI_CREDITS: '2',
  ORCHESTRATOR_SCOUT_DELTA_ABORT_AI_CREDITS: '4',
  ORCHESTRATOR_SCOUT_DELTA_WARN_TOOL_CALLS: '15',
  ORCHESTRATOR_SCOUT_DELTA_ABORT_TOOL_CALLS: '25',
  ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_AI_CREDITS: '5',
  ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_AI_CREDITS: '8',
  ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_CALLS: '3',
  ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_CALLS: '5',
  ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_MS: '20000',
  ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_MS: '55000',
  ORCHESTRATOR_CHEAP_TURN_WARN_CALLS: '16',
  ORCHESTRATOR_CHEAP_TURN_ABORT_CALLS: '28',
  ORCHESTRATOR_CHEAP_TURN_WARN_MS: '60000',
  ORCHESTRATOR_CHEAP_TURN_ABORT_MS: '150000',
  ORCHESTRATOR_CHEAP_TURN_ABORT_CONTEXT_PCT: '78',
  ORCHESTRATOR_CHEAP_TURN_COMPACTION_ABORT_CALLS: '22',
  ORCHESTRATOR_CHEAP_TURN_WARN_TOOL_CALLS: '35',
  ORCHESTRATOR_CHEAP_TURN_ABORT_TOOL_CALLS: '60',
};

async function readConfig() {
  try {
    const content = await readFile(configPath, 'utf8');
    if (!content.trim()) return {};
    const config = JSON.parse(content);
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('configuration root must be an object');
    return config;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`Invalid Copilot CLI MCP config; not modified: ${error.message}`);
  }
}

async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

try {
  if (!path.isAbsolute(mcpCommand)) throw new Error('Copilot MCP command must be absolute');
  const runtime=inspectCopilotBinary(process.env.ORCHESTRATOR_COPILOT_BIN||'copilot');
  if(!runtime.installed)throw new Error(`GitHub Copilot CLI is required; install @github/copilot >= ${COPILOT_CLI_MIN_VERSION}. ${runtime.error||''}`);
  if(!runtime.ok)throw new Error(`Unsupported GitHub Copilot CLI ${runtime.version||'unknown'}; this integration requires >= ${COPILOT_CLI_MIN_VERSION} (tested stable ${COPILOT_CLI_TESTED_VERSION}).`);
  if(runtime.futureMajor)console.warn(`WARN: Copilot CLI ${runtime.version} is newer than the tested major version; verify with the live E2E smoke before relying on it.`);
  const overrides=projectMcpOverrides(process.env.ORCHESTRATOR_COPILOT_REPO||process.cwd());
  const invalidOverride=overrides.find(item=>item.invalid);
  if(invalidOverride)throw new Error(`Invalid project MCP config ${invalidOverride.path}: ${invalidOverride.error}`);
  if(overrides.length && process.env.ORCHESTRATOR_ALLOW_PROJECT_MCP_OVERRIDE!=='1')throw new Error(`Project MCP config overrides user-level copilot-workers: ${overrides.map(item=>item.path).join(', ')}. Remove/rename the conflicting server or set ORCHESTRATOR_ALLOW_PROJECT_MCP_OVERRIDE=1 only after verifying it is equivalent.`);
  const auth=credentialHints(process.env,os.homedir());
  if(!auth.credentialHintPresent)console.warn('WARN: no Copilot authentication hint detected (token env, ~/.copilot/config.json, or gh auth). Configuration will be written, but run doctor/live E2E before use.');
  const config = await readConfig();
  const mcpServers = config.mcpServers ?? {};
  if (!mcpServers || typeof mcpServers !== 'object' || Array.isArray(mcpServers)) {
    throw new Error('Invalid Copilot CLI mcpServers object; not modified');
  }
  const existingServer = mcpServers['copilot-workers'];
  if (existingServer != null && (typeof existingServer !== 'object' || Array.isArray(existingServer))) {
    throw new Error('Invalid existing copilot-workers server config; not modified');
  }
  config.mcpServers = {
    ...mcpServers,
    'copilot-workers': {
      ...(existingServer ?? {}),
      type: 'local',
      command: mcpCommand,
      args: [],
      env,
      tools,
    },
  };
  const agent = await readFile(agentSource, 'utf8');
  await atomicWrite(configPath, `${JSON.stringify(config, null, 2)}\n`);
  await atomicWrite(agentPath, agent);
  console.log(`Configured Copilot CLI MCP and supervisor agent in ${home} (CLI ${runtime.version}; contract >=${COPILOT_CLI_MIN_VERSION}; tested ${COPILOT_CLI_TESTED_VERSION})`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
