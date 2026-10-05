#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
export function validateAgent(text) {
  if (typeof text !== 'string' || !text.startsWith('---\n') && !text.startsWith('---\r\n')) throw new Error('Agent must start with YAML frontmatter (no preamble or BOM)');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const end = lines.indexOf('---', 1);
  if (end < 0) throw new Error('Unclosed agent frontmatter');
  const header = lines.slice(1, end), body = lines.slice(end + 1).join('\n');
  if (/(?:^|\n)---\n(?:[^\n]*\n){0,5}name\s*:/m.test(body)) throw new Error('Duplicate agent frontmatter');
  const fields = {}, tools = [];
  let inTools = false;
  for (const line of header) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\s+-\s+/.test(line) && inTools) { tools.push(line.replace(/^\s+-\s+/, '').trim()); continue; }
    const match = /^([A-Za-z][A-Za-z0-9]*):\s*(.*)$/.exec(line);
    if (!match) throw new Error(`Unsupported/ambiguous agent frontmatter line: ${line}`);
    const [, key, value] = match;
    if (Object.hasOwn(fields, key)) throw new Error(`Duplicate frontmatter key: ${key}`);
    fields[key] = value; inTools = key === 'tools';
  }
  for (const [key, value] of Object.entries({ name: 'copilot-orchestrator', mainAgent: 'true', subagent: 'false', excludeDefaultComponents: 'true' })) {
    if (fields[key] !== value) throw new Error(`Agent ${key} must be ${value}`);
  }
  if (!fields.description?.trim()) throw new Error('Agent description is required');
  if (tools.length !== 1 || tools[0] !== 'ask_question' || fields.tools !== '') throw new Error('Supervisor native tools must be exactly [ask_question]');
  if (!body.includes('copilot-workers') || !body.includes('project_context') || !body.includes('begin_supervisor_turn')) throw new Error('Supervisor control-plane contract is missing');
  return { name: fields.name, mainAgent: true, excludeDefaultComponents: true, tools };
}
const digest = text => createHash('sha256').update(text).digest('hex');
export async function checkAntigravity({ home = os.homedir(), sourceRoot = root, binDir = process.env.BIN_DIR || path.join(home, '.local/bin'), installed = true, discover = false } = {}) {
  const checks = [];
  const record = async (name, fn) => { try { const detail = await fn(); checks.push({ name, status: 'ok', detail }); } catch (e) { checks.push({ name, status: 'error', detail: e.message }); } };
  const sourcePath = path.join(sourceRoot, 'integrations/antigravity/agent.md');
  let source;
  await record('source agent frontmatter', async () => { source = await readFile(sourcePath, 'utf8'); return validateAgent(source); });
  if (!installed) return checks;
  await record('installed agent and source hash', async () => {
    const text = await readFile(path.join(home, '.gemini/config/agents/copilot-orchestrator/agent.md'), 'utf8');
    validateAgent(text); if (source == null || digest(text) !== digest(source)) throw new Error('Installed agent differs from this installation; rerun install.sh');
    return digest(text);
  });
  await record('MCP enabled', async () => {
    const config = JSON.parse(await readFile(path.join(home, '.gemini/config/mcp_config.json'), 'utf8'));
    const server = config.mcpServers?.['copilot-workers'];
    if (!server || server.disabled === true || server.enabled === false || typeof server.command !== 'string' || !server.command.trim()) throw new Error('copilot-workers MCP missing, disabled or invalid');
    if (server.command !== path.join(binDir, 'copilot-workers-mcp')) throw new Error('MCP command does not match the installed launcher');
    return server.command;
  });
  await record('orchestrate skill', async () => { const text = await readFile(path.join(home, '.gemini/antigravity-cli/skills/orchestrate/SKILL.md'), 'utf8'); if (!text.includes('copilot-workers')) throw new Error('orchestrate skill missing its MCP contract'); return 'installed'; });
  await record('MCP permission rule', async () => {
    const settings = JSON.parse(await readFile(path.join(home, '.gemini/antigravity-cli/settings.json'), 'utf8'));
    if (!settings.permissions?.allow?.includes('mcp(copilot-workers/*)')) throw new Error('Missing MCP allow rule');
    const conflicts = [...(settings.permissions?.deny ?? []), ...(settings.permissions?.ask ?? [])].filter(rule => /^mcp\((?:\*|copilot-workers(?:\/\*)?)\)$/.test(rule));
    if (conflicts.length) throw new Error(`Conflicting MCP permission rules: ${conflicts.join(', ')}`);
    return 'mcp(copilot-workers/*)';
  });
  await record('supervisor launcher', async () => {
    const text = await readFile(path.join(binDir, 'agy-orchestrator'), 'utf8');
    if (!/exec agy --agent copilot-orchestrator --dangerously-skip-permissions/.test(text)) throw new Error('Launcher does not select the supervisor and permission mode');
    if (!text.includes('ORCHESTRATOR_SESSION_CWD')) throw new Error('Launcher does not preserve the project cwd');
    return 'agent=copilot-orchestrator; permissions=skip';
  });
  if (discover) {
    try {
      const help = await exec('agy', ['--help'], { timeout: 5000, maxBuffer: 256 * 1024, encoding: 'utf8' });
      // /agents is the documented TUI operation. Never send "agents" as a prompt.
      if (!/^\s+agents\s+.*(?:list|discover)/mi.test(help.stdout)) checks.push({ name: 'CLI discovery', status: 'unverified', detail: 'This CLI does not advertise a non-interactive agents listing. Check /agents and /mcp in a fresh session; no model was invoked.' });
      else {
        const { stdout } = await exec('agy', ['agents'], { timeout: 5000, maxBuffer: 256 * 1024, encoding: 'utf8' });
        if (!/(?:^|\W)copilot-orchestrator(?:\W|$)/.test(stdout)) throw new Error('CLI listing does not contain copilot-orchestrator');
        checks.push({ name: 'CLI discovery', status: 'ok', detail: 'copilot-orchestrator listed (active selection still requires a fresh session)' });
      }
    } catch (e) {
      checks.push({ name: 'CLI discovery', status: e.code === 'ENOENT' ? 'unverified' : 'error', detail: e.code === 'ENOENT' ? 'agy not installed; structural checks only' : e.message });
    }
  }
  return checks;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checks = await checkAntigravity({ installed: !process.argv.includes('--source-only'), discover: process.argv.includes('--discover') });
  for (const c of checks) console.error(`[${c.status.toUpperCase()}] ${c.name}: ${typeof c.detail === 'string' ? c.detail : JSON.stringify(c.detail)}`);
  if (checks.some(c => c.status === 'error')) process.exitCode = 1;
}
