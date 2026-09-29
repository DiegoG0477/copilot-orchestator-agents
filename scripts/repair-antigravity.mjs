#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

const home = process.env.HOME || "";
const cache = path.join(home, ".gemini", "antigravity-cli", "mcp", "copilot-workers");
const patterns = [
  "copilot-orchestrator-demo-v2.*src/index\\.ts",
  "copilot-orchestrator-v3.*bin/mcp-launcher\\.mjs",
  "copilot-orchestrator-v3.*dist/index\\.js",
];
for (const pattern of patterns) {
  try { execFileSync("pkill", ["-KILL", "-f", pattern], { stdio: "ignore" }); } catch {}
}
try { rmSync(cache, { recursive: true, force: true }); } catch {}
console.log(`Cleared stale copilot-workers processes and schema cache: ${cache}`);
console.log("Now start a fresh `agy` process. Do not run /mcp reload from an old agy session.");
