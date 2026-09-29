#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";

const args = process.argv.slice(2);
const sep = args.indexOf("--");
const command = sep >= 0 ? args.slice(sep + 1) : args;
if (!command.length) {
  console.error("Usage: compact-run -- <program> [args...]\nFor pipelines: compact-run -- bash -lc 'cmd | grep ...'");
  process.exit(64);
}

const cwd = process.cwd();
const workspace = process.env.ORCHESTRATOR_WORKSPACE || cwd;
const runId = `cmd-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 6)}`;
const dir = path.join(workspace, ".orchestrator", "runs", "commands", runId);
await mkdir(dir, { recursive: true });

const child = spawn(command[0], command.slice(1), {
  cwd,
  env: process.env,
  stdio: ["inherit", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
child.stdout.setEncoding("utf8");
child.stderr.setEncoding("utf8");
child.stdout.on("data", (chunk) => { stdout += chunk; });
child.stderr.on("data", (chunk) => { stderr += chunk; });

const started = Date.now();
const exitCode = await new Promise((resolve) => {
  child.on("error", (err) => {
    stderr += `\nspawn error: ${err.message}\n`;
    resolve(127);
  });
  child.on("close", (code) => resolve(code ?? 1));
});
const durationMs = Date.now() - started;

await writeFile(path.join(dir, "stdout.log"), stdout, "utf8");
await writeFile(path.join(dir, "stderr.log"), stderr, "utf8");
await writeFile(path.join(dir, "meta.json"), JSON.stringify({ runId, cwd, command, exitCode, durationMs, stdoutBytes: Buffer.byteLength(stdout), stderrBytes: Buffer.byteLength(stderr) }, null, 2) + "\n", "utf8");

function compact(label, text) {
  const lines = text.split(/\r?\n/);
  const nonempty = lines.length && lines.at(-1) === "" ? lines.slice(0, -1) : lines;
  if (!nonempty.length) return `${label}: <empty>`;
  if (nonempty.length <= 120 && Buffer.byteLength(text) <= 48 * 1024) return `${label}:\n${text.trimEnd()}`;
  const head = nonempty.slice(0, 20).join("\n");
  const tail = nonempty.slice(-80).join("\n");
  return `${label}: ${nonempty.length} lines (${Buffer.byteLength(text)} bytes); compacted\n--- head 20 ---\n${head}\n--- tail 80 ---\n${tail}`;
}

console.log(`ORCHESTRATOR_COMMAND_RESULT`);
console.log(`run_id: ${runId}`);
console.log(`exit_code: ${exitCode}`);
console.log(`duration_ms: ${durationMs}`);
console.log(`full_output_dir: ${dir}`);
console.log(compact("stdout", stdout));
console.log(compact("stderr", stderr));
process.exit(Number(exitCode));
