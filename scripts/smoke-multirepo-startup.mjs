#!/usr/bin/env node
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const temp = await mkdtemp(path.join(tmpdir(), "copilot-orch-multirepo-"));
const container = path.join(temp, "workspace");
const childRepo = path.join(container, "service-a");
const sprints = path.join(temp, "sprints");

await mkdir(childRepo, { recursive: true });
await mkdir(sprints, { recursive: true });
execFileSync("git", ["init", "-q", childRepo]);

let stderr = "";
let stdoutBuffer = "";
let exited = false;
let exitCode = null;
const responses = new Map();

const child = spawn(process.execPath, [path.join(root, "bin", "mcp-launcher.mjs")], {
  // Simulate Codex after compaction/restart: the MCP subprocess runs from a
  // stable configured cwd and PWD may be wrong, but the launch wrapper keeps
  // the original user project directory in ORCHESTRATOR_SESSION_CWD.
  cwd: root,
  env: {
    ...process.env,
    PWD: root,
    ORCHESTRATOR_SESSION_CWD: container,
    ORCHESTRATOR_AUTO_WORKSPACE: "1",
    ORCHESTRATOR_SPRINTS_ROOT: sprints,
  },
  stdio: ["pipe", "pipe", "pipe"],
});

child.stderr.setEncoding("utf8");
child.stdout.setEncoding("utf8");
child.stderr.on("data", (chunk) => { stderr += chunk; });
child.stdout.on("data", (chunk) => {
  stdoutBuffer += chunk;
  for (;;) {
    const nl = stdoutBuffer.indexOf("\n");
    if (nl < 0) break;
    const line = stdoutBuffer.slice(0, nl).trim();
    stdoutBuffer = stdoutBuffer.slice(nl + 1);
    if (!line) continue;
    try {
      const message = JSON.parse(line);
      if (message.id !== undefined) responses.set(String(message.id), message);
    } catch {}
  }
});
child.on("exit", (code) => { exited = true; exitCode = code; });

function send(message) {
  child.stdin.write(JSON.stringify(message) + "\n");
}

async function waitFor(predicate, timeoutMs, label) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}. stderr:\n${stderr}\nstdout:\n${stdoutBuffer}`);
}

try {
  await waitFor(() => exited || /copilot-workers MCP v\d+\.\d+\.\d+ ready/.test(stderr), 2500, "ready banner");
  if (exited) throw new Error(`MCP exited during non-repo startup with code ${exitCode}. stderr:\n${stderr}`);
  if (!stderr.includes("repo=(unselected)")) throw new Error(`MCP startup did not preserve unselected repo state. stderr:\n${stderr}`);
  if (!stderr.includes("contextRoot=" + container)) throw new Error(`MCP startup lost durable ORCHESTRATOR_SESSION_CWD/context root. stderr:\n${stderr}`);
  if (stderr.includes("contextRoot=" + root)) throw new Error(`MCP incorrectly used stable/volatile cwd as user context root. stderr:\n${stderr}`);

  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "v4.5-multirepo-smoke", version: "1.0.0" }
    }
  });
  await waitFor(() => responses.has("1") || exited, 2500, "initialize response");
  if (exited) throw new Error(`MCP exited during initialize with code ${exitCode}. stderr:\n${stderr}`);
  const initialize = responses.get("1");
  if (initialize?.error) throw new Error(`MCP initialize returned error: ${JSON.stringify(initialize.error)}`);
  if (!initialize?.result?.serverInfo) throw new Error(`MCP initialize returned no serverInfo: ${JSON.stringify(initialize)}`);

  send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  await waitFor(() => responses.has("2") || exited, 2500, "tools/list response");
  if (exited) throw new Error(`MCP exited during tools/list with code ${exitCode}. stderr:\n${stderr}`);

  const listed = responses.get("2");
  if (listed?.error) throw new Error(`tools/list returned error: ${JSON.stringify(listed.error)}`);
  const tools = listed?.result?.tools;
  if (!Array.isArray(tools) || tools.length < 40) {
    throw new Error(`Expected >=40 tools from non-repo context, got ${Array.isArray(tools) ? tools.length : "invalid response"}: ${JSON.stringify(listed)}`);
  }
  const names = new Set(tools.map((tool) => tool.name));
  for (const required of ["project_context", "global_usage", "session_trace"]) {
    if (!names.has(required)) throw new Error(`tools/list missing required tool '${required}'`);
  }

  process.stdout.write(`non-repo Codex-style MCP handshake passed with ${tools.length} tools\n`);
} finally {
  try { child.stdin.end(); } catch {}
  if (!exited) child.kill("SIGTERM");
  await new Promise((resolve) => {
    if (exited) return resolve();
    child.once("exit", () => resolve());
    setTimeout(resolve, 1500);
  });
  await rm(temp, { recursive: true, force: true });
}
