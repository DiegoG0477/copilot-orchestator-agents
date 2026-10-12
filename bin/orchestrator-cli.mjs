#!/usr/bin/env node
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const {version} = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const cmd = process.argv[2] || "help";
const args = process.argv.slice(3);

function run(script, extra = [], cwd = root) {
  const child = spawn(process.execPath, [path.join(root, script), ...extra], { cwd, stdio: "inherit", env: process.env });
  child.on("exit", (code) => process.exit(code ?? 1));
}

switch (cmd) {
  case "plan": case "danger": run("scripts/app-mode-cli.mjs", [cmd,...args], process.cwd()); break;
  case "configure-models": run("scripts/configure-models.mjs", args); break;
  case "configure-openadapter": run("scripts/configure-openadapter.mjs", args); break;
  case "balance": run("scripts/balance.mjs", args); break;
  case "test-openadapter": run("scripts/smoke-openadapter-live.mjs", args); break;
  case "doctor": run("scripts/doctor.mjs", args); break;
  case "serve": run("bin/mcp-launcher.mjs", args); break;
  case "cleanup-shadows": run("scripts/cleanup-shadows.mjs", args); break;
  case "repair-workers": run("scripts/repair-workers.mjs", args); break;
  case "repair-antigravity": run("scripts/repair-antigravity.mjs", args); break;
  case "models": {
    const p = process.env.ORCHESTRATOR_MODELS_CONFIG || path.join(process.env.HOME || "", ".config", "copilot-orchestrator", "models.json");
    try { process.stdout.write(await readFile(p, "utf8")); }
    catch { console.error(`No model config at ${p}. Run: copilot-orchestrator configure-models`); process.exit(2); }
    break;
  }
  case "version": console.log(`copilot-orchestrator ${version}`); break;
  default:
    console.log(`copilot-orchestrator ${version}\n\nCommands:\n  plan               Launch dedicated app planning (--client codex|agy|copilot)\n  danger             Launch explicit broad host permissions for one task\n  configure-models   Discover live Copilot model IDs and write logical profiles\n  configure-openadapter Secure interactive key/catalog setup (optional)\n  balance            Routing status, mode, certification and synthetic probes\n  test-openadapter   Explicit live BYOK smoke with an exact catalog model ID\n  doctor             Validate installation, profiles and Copilot quota\n  models             Print logical model profiles\n  serve              Run the MCP server on stdio\n  repair-antigravity Clear only the MCP schema cache before restarting agy\n  cleanup-shadows    Preview shadow retention; offline quarantine/restore/purge\n  repair-workers     Preview or explicitly interrupt a legacy worker offline\n  version             Print version`);
}
