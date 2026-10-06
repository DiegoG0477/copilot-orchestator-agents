#!/usr/bin/env node
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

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
  const config = await readConfig();
  const mcpServers = config.mcpServers ?? {};
  if (!mcpServers || typeof mcpServers !== 'object' || Array.isArray(mcpServers)) {
    throw new Error('Invalid Copilot CLI mcpServers object; not modified');
  }
  config.mcpServers = {
    ...mcpServers,
    'copilot-workers': {
      ...(mcpServers['copilot-workers'] ?? {}),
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
  console.log(`Configured Copilot CLI MCP and supervisor agent in ${home}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
