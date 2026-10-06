#!/usr/bin/env node
import { access, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CopilotClient } from "@github/copilot-sdk";

import { checkAntigravity } from './antigravity-check.mjs';
import { inspectCopilotBinary, projectMcpOverrides, credentialHints, COPILOT_CLI_MIN_VERSION, COPILOT_CLI_TESTED_VERSION } from './copilot-cli-contract.mjs';
const execFileAsync = promisify(execFile);
const integrationChecks = await checkAntigravity({ discover: !process.argv.includes('--offline') });
for (const check of integrationChecks) {
  console.log(`[${check.status.toUpperCase()}] ${check.name}: ${JSON.stringify(check.detail)}`);
  if (check.status === 'error') process.exitCode = 1;
}

const home = os.homedir();
const modelsPath = path.resolve(process.env.ORCHESTRATOR_MODELS_CONFIG || path.join(home, ".config", "copilot-orchestrator", "models.json"));
const checks = [
  ["models config", modelsPath],
  ["codex-orchestrator launcher", path.join(home, ".local", "bin", "codex-orchestrator")],
  ["agy-orchestrator launcher", path.join(home, ".local", "bin", "agy-orchestrator")],
  ["copilot-cli-orchestrator launcher", path.join(home, ".local", "bin", "copilot-cli-orchestrator")],
  ["Copilot CLI MCP config", path.join(home, ".copilot", "mcp-config.json")],
  ["Copilot CLI agent", path.join(home, ".copilot", "agents", "copilot-orchestrator.agent.md")],
  ["Antigravity MCP config", path.join(home, ".gemini", "config", "mcp_config.json")],
  ["Antigravity agent", path.join(home, ".gemini", "config", "agents", "copilot-orchestrator", "agent.md")],
  ["Antigravity skill", path.join(home, ".gemini", "antigravity-cli", "skills", "orchestrate", "SKILL.md")],
  ["Codex profile", path.join(home, ".codex", "orchestrator.config.toml")],
  ["Codex skill", path.join(home, ".codex", "skills", "orchestrate", "SKILL.md")],
];
const {version} = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
console.log(`Copilot Orchestrator: ${version}`);
console.log(`Node: ${process.version}`);
const copilotRuntime=inspectCopilotBinary(process.env.ORCHESTRATOR_COPILOT_BIN||'copilot');
if(!copilotRuntime.installed||!copilotRuntime.ok){console.log(`[BAD] Copilot CLI: ${JSON.stringify(copilotRuntime)}; required >=${COPILOT_CLI_MIN_VERSION}, tested ${COPILOT_CLI_TESTED_VERSION}`);process.exitCode=1;}else console.log(`[OK] Copilot CLI: ${copilotRuntime.version} (required >=${COPILOT_CLI_MIN_VERSION}; tested ${COPILOT_CLI_TESTED_VERSION})${copilotRuntime.futureMajor?' [future major: run live E2E]':''}`);
const projectOverrides=projectMcpOverrides(process.env.ORCHESTRATOR_COPILOT_REPO||process.cwd());
if(projectOverrides.length){console.log(`[BAD] project MCP overrides copilot-workers: ${JSON.stringify(projectOverrides.map(item=>({path:item.path,invalid:item.invalid})))}`);process.exitCode=1;}else console.log('[OK] No project-level copilot-workers override detected from current repo to Git root');
const authHints=credentialHints(process.env,home);console.log(`[${authHints.credentialHintPresent?'OK':'WARN'}] Copilot auth hint: ${JSON.stringify({environmentToken:authHints.environmentToken,copilotConfigExists:authHints.copilotConfigExists,githubCliAuthenticated:authHints.githubCliAuthenticated})}`);
try{const {vendorStatus}=await import('../dist/capability-registry.js');const {rgPath}=await import('@vscode/ripgrep');console.log(`[OK] V6 pinned search binary: ${rgPath}`);for(const entry of vendorStatus())console.log(`[${entry.status==='verified'?'OK':'INVALID'}] Capability ${entry.id}: ${entry.source.commit}`);}catch(error){console.log(`[MISSING] V6 adaptive build/dependency: ${String(error)}`);}
try {
  const { stdout, stderr } = await execFileAsync("codegraph", ["--version"], { encoding: "utf8", timeout: 10000 });
  console.log(`[OK] CodeGraph: ${String(stdout || stderr).trim() || "installed"}`);
} catch {
  console.log("[OPTIONAL] CodeGraph not found. Scoped text and AST code_search remain available; graph relationship queries require an opt-in index. Install: npm i -g @colbymchenry/codegraph");
}
console.log(`Worker turn timeout: ${process.env.ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS || "3600000"} ms`);
console.log(`Budget reserve: ${process.env.ORCHESTRATOR_BUDGET_RESERVE_CREDITS || "2"} credits`);
console.log(`Code-profile target: ${process.env.ORCHESTRATOR_CODE_PROFILE_TARGET_AI_CREDITS || "6"} credits`);
console.log(`Cheap governor: calls warn/abort=${process.env.ORCHESTRATOR_CHEAP_TURN_WARN_CALLS || "20"}/${process.env.ORCHESTRATOR_CHEAP_TURN_ABORT_CALLS || "36"}, tools warn/abort=${process.env.ORCHESTRATOR_CHEAP_TURN_WARN_TOOL_CALLS || "45"}/${process.env.ORCHESTRATOR_CHEAP_TURN_ABORT_TOOL_CALLS || "75"}`);
console.log(`Expensive no-edit watchdog: warn after ${process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_CALLS || "4"} calls / ${process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_MS || "20000"} ms; abort after ${process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_CALLS || "7"} calls / ${process.env.ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_MS || "55000"} ms`);
for (const [label, p] of checks) {
  try { await access(p); console.log(`[OK] ${label}: ${p}`); }
  catch { console.log(`[MISSING] ${label}: ${p}`); process.exitCode = 1; }
}
let profiles = null;
try { profiles = JSON.parse(await readFile(modelsPath, "utf8")); } catch {}
if (!process.argv.includes("--offline")) {
const client = new CopilotClient();
try {
  await client.start();
  const models = await client.rpc.models.list({});
  const ids = new Set(models.models.map((m) => m.id));
  if (profiles?.profiles) {
    for (const [name, p] of Object.entries(profiles.profiles)) {
      if (!ids.has(p.model)) process.exitCode = 1;
      console.log(`${ids.has(p.model) ? "[OK]" : "[BAD]"} profile ${name}: ${p.model} (cap ${p.maxAiCredits}${p.targetAiCredits ? `, target ${p.targetAiCredits}` : ""}${p.extensionAiCredits ? `, extension ${p.extensionAiCredits}` : ""})`);
    }
  }
  try {
    const quota = await client.rpc.account.getQuota({});
    console.log("Copilot quota:");
    console.log(JSON.stringify(quota.quotaSnapshots, null, 2));
  } catch (e) { console.log(`[WARN] quota unavailable: ${e?.message || e}`); }
} catch (e) {
  console.log(`[WARN] Copilot SDK not authenticated/available: ${e?.message || e}`);
} finally {
  try { await client.stop?.(); } catch {}
}

}
