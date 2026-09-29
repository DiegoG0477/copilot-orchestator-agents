#!/usr/bin/env node
import { access, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CopilotClient } from "@github/copilot-sdk";

const home = os.homedir();
const modelsPath = path.resolve(process.env.ORCHESTRATOR_MODELS_CONFIG || path.join(home, ".config", "copilot-orchestrator", "models.json"));
const checks = [
  ["models config", modelsPath],
  ["Antigravity MCP config", path.join(home, ".gemini", "config", "mcp_config.json")],
  ["Antigravity agent", path.join(home, ".gemini", "config", "agents", "copilot-orchestrator", "agent.md")],
  ["Antigravity skill", path.join(home, ".gemini", "antigravity-cli", "skills", "orchestrate", "SKILL.md")],
  ["Codex profile", path.join(home, ".codex", "orchestrator.config.toml")],
  ["Codex skill", path.join(home, ".codex", "skills", "orchestrate", "SKILL.md")],
];
console.log(`Node: ${process.version}`);
for (const [label, p] of checks) {
  try { await access(p); console.log(`[OK] ${label}: ${p}`); }
  catch { console.log(`[MISSING] ${label}: ${p}`); }
}
let profiles = null;
try { profiles = JSON.parse(await readFile(modelsPath, "utf8")); } catch {}
const client = new CopilotClient();
try {
  await client.start();
  const models = await client.rpc.models.list({});
  const ids = new Set(models.models.map((m) => m.id));
  if (profiles?.profiles) {
    for (const [name, p] of Object.entries(profiles.profiles)) {
      console.log(`${ids.has(p.model) ? "[OK]" : "[BAD]"} profile ${name}: ${p.model} (cap ${p.maxAiCredits})`);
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
