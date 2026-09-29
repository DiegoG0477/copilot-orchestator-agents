#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

function safe(value) {
  return String(value || "repo")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "repo";
}

function git(args, cwd) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

const launchCwd = process.cwd();
const repoRoot = git(["rev-parse", "--show-toplevel"], launchCwd) || launchCwd;
const branch = git(["branch", "--show-current"], repoRoot) || git(["rev-parse", "--short", "HEAD"], repoRoot) || "detached";
const repoHash = createHash("sha256").update(repoRoot).digest("hex").slice(0, 8);
const sprintsRoot = path.resolve(process.env.ORCHESTRATOR_SPRINTS_ROOT || path.join(os.homedir(), "ai-sprints"));
const autoWorkspace = path.join(sprintsRoot, `${safe(path.basename(repoRoot))}-${safe(branch)}-${repoHash}`);

process.env.ORCHESTRATOR_LAUNCH_CWD = launchCwd;
process.env.ORCHESTRATOR_REPO = repoRoot;
process.env.ORCHESTRATOR_BRANCH = branch;

if (process.env.ORCHESTRATOR_AUTO_WORKSPACE !== "0") {
  process.env.ORCHESTRATOR_WORKSPACE = autoWorkspace;
}

// Deliberately no child_process wrapper. Antigravity reloads a stdio MCP by
// terminating the configured process and currently requires its stdio channel
// to close very quickly. Import the compiled server into this same Node process
// so there is no grandchild that can keep stdin/stdout open after SIGKILL.
await import(new URL("../dist/index.js", import.meta.url));
