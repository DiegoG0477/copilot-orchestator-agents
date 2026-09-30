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
let exited = false;
let exitCode = null;
const child = spawn(process.execPath, [path.join(root, "bin", "mcp-launcher.mjs")], {
  cwd: container,
  env: {
    ...process.env,
    ORCHESTRATOR_AUTO_WORKSPACE: "1",
    ORCHESTRATOR_SPRINTS_ROOT: sprints,
  },
  stdio: ["pipe", "pipe", "pipe"],
});
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => { stderr += chunk; });
child.on("exit", (code) => { exited = true; exitCode = code; });

await new Promise((resolve) => setTimeout(resolve, 900));

try {
  if (exited) {
    throw new Error(`MCP exited during non-repo startup with code ${exitCode}. stderr:\n${stderr}`);
  }
  if (!stderr.includes("copilot-workers MCP v1.4.5 ready")) {
    throw new Error(`MCP did not emit ready banner. stderr:\n${stderr}`);
  }
  if (!stderr.includes("repo=(unselected)")) {
    throw new Error(`MCP startup did not preserve unselected repo state. stderr:\n${stderr}`);
  }
  if (!stderr.includes("contextRoot=" + container)) {
    throw new Error(`MCP startup lost container context root. stderr:\n${stderr}`);
  }

  process.stdout.write("non-repo multi-repo startup smoke test passed\n");
} finally {
  if (!exited) child.kill("SIGTERM");
  await new Promise((resolve) => {
    if (exited) return resolve();
    child.once("exit", () => resolve());
    setTimeout(resolve, 1500);
  });
  await rm(temp, { recursive: true, force: true });
}
