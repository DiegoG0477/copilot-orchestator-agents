#!/usr/bin/env node
import { rmSync } from "node:fs";
import path from "node:path";

const home = process.env.HOME || "";
const cache = path.join(home, ".gemini", "antigravity-cli", "mcp", "copilot-workers");
try { rmSync(cache, { recursive: true, force: true }); } catch {}
console.log(`Preserved active processes; cleared copilot-workers schema cache: ${cache}`);
console.log("Now start a fresh `agy` process. Do not run /mcp reload from an old agy session.");
