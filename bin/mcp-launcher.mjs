#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import { mkdirSync } from "node:fs";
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

const processCwd = process.cwd();
// Codex may intentionally launch the MCP from a stable configured cwd to avoid
// non-Git workspace-root bugs. When PWD is explicitly forwarded by the client,
// it remains the logical user/session context root even though process.cwd()
// points at the orchestrator installation directory.
const sessionCwd = process.env.ORCHESTRATOR_SESSION_CWD && path.isAbsolute(process.env.ORCHESTRATOR_SESSION_CWD)
  ? path.normalize(process.env.ORCHESTRATOR_SESSION_CWD)
  : "";
const inheritedPwd = process.env.PWD && path.isAbsolute(process.env.PWD) ? path.normalize(process.env.PWD) : "";
const launchCwd = process.env.ORCHESTRATOR_LAUNCH_CWD
  ? path.resolve(process.env.ORCHESTRATOR_LAUNCH_CWD)
  : sessionCwd || inheritedPwd || processCwd;
const detectedRepoRoot = git(["rev-parse", "--show-toplevel"], launchCwd);
const contextRoot = launchCwd;
const sprintsRoot = path.resolve(process.env.ORCHESTRATOR_SPRINTS_ROOT || path.join(os.homedir(), "ai-sprints"));

process.env.ORCHESTRATOR_LAUNCH_CWD = launchCwd;
process.env.ORCHESTRATOR_CONTEXT_ROOT = contextRoot;

if (detectedRepoRoot) {
  const branch = git(["branch", "--show-current"], detectedRepoRoot) || git(["rev-parse", "--short", "HEAD"], detectedRepoRoot) || "detached";
  const repoHash = createHash("sha256").update(detectedRepoRoot).digest("hex").slice(0, 8);
  const autoWorkspace = path.join(sprintsRoot, `${safe(path.basename(detectedRepoRoot))}-${safe(branch)}-${repoHash}`);
  process.env.ORCHESTRATOR_REPO = detectedRepoRoot;
  process.env.ORCHESTRATOR_BRANCH = branch;
  if (process.env.ORCHESTRATOR_AUTO_WORKSPACE !== "0") process.env.ORCHESTRATOR_WORKSPACE = autoWorkspace;
} else {
  // Multi-repo/container directories are valid launch contexts. Do NOT pretend
  // the Linux directory itself is a Git repository. project_context(repo=...)
  // will bind a specific service/repo when the user/supervisor identifies it.
  delete process.env.ORCHESTRATOR_REPO;
  delete process.env.ORCHESTRATOR_BRANCH;
  const contextHash = createHash("sha256").update(contextRoot).digest("hex").slice(0, 8);
  const contextWorkspace = path.join(sprintsRoot, `context-${safe(path.basename(contextRoot))}-${contextHash}`);
  if (process.env.ORCHESTRATOR_AUTO_WORKSPACE !== "0") process.env.ORCHESTRATOR_WORKSPACE = contextWorkspace;
}

// Deliberately no child_process wrapper. Antigravity reloads a stdio MCP by
// terminating the configured process and currently requires its stdio channel
// to close very quickly. Import the compiled server into this same Node process
// so there is no grandchild that can keep stdin/stdout open after SIGKILL.
const diagnosticsDir = process.env.ORCHESTRATOR_DIAGNOSTICS_DIR || path.join(os.homedir(), ".local", "state", "copilot-orchestrator", "logs");
process.env.ORCHESTRATOR_DIAGNOSTICS_DIR = path.resolve(diagnosticsDir);
mkdirSync(process.env.ORCHESTRATOR_DIAGNOSTICS_DIR, { recursive: true });
const { startStdioServer } = await import(new URL("../dist/index.js", import.meta.url));
startStdioServer();
