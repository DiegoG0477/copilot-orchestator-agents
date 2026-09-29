import { execFile } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";

const execFileAsync = promisify(execFile);
const initCache = new Map<string, Promise<CodegraphStatus>>();

export type CodegraphStatus = {
  enabled: boolean;
  available: boolean;
  initialized: boolean;
  synced: boolean;
  repo: string;
  version?: string | null;
  reason?: string | null;
  excludeFile?: string | null;
};

function envBool(name: string, fallback: boolean) {
  const raw = process.env[name];
  if (raw == null) return fallback;
  return !["0", "false", "no", "off"].includes(raw.toLowerCase());
}

async function commandExists(command: string) {
  try {
    await execFileAsync(command, ["--version"], { encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024 });
    return true;
  } catch {
    return false;
  }
}

async function codegraphVersion() {
  try {
    const { stdout, stderr } = await execFileAsync("codegraph", ["--version"], {
      encoding: "utf8",
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    });
    return String(stdout || stderr || "").trim() || null;
  } catch {
    return null;
  }
}

async function gitPath(repo: string, relative: string) {
  const { stdout } = await execFileAsync("git", ["-C", repo, "rev-parse", "--git-path", relative], {
    encoding: "utf8",
    timeout: 10000,
    maxBuffer: 1024 * 1024,
  });
  const raw = String(stdout).trim();
  return path.isAbsolute(raw) ? raw : path.resolve(repo, raw);
}

export async function ensureCodegraphLocalExclude(repo: string) {
  const excludeFile = await gitPath(repo, "info/exclude");
  await mkdir(path.dirname(excludeFile), { recursive: true });
  let current = "";
  try { current = await readFile(excludeFile, "utf8"); } catch {}
  const lines = current.split(/\r?\n/).map((x) => x.trim());
  const wanted = [".codegraph/", ".codegraph-cache/"];
  const missing = wanted.filter((entry) => !lines.includes(entry));
  if (missing.length) {
    const prefix = current.length && !current.endsWith("\n") ? "\n" : "";
    await writeFile(excludeFile, current + prefix + missing.join("\n") + "\n", "utf8");
  }
  return excludeFile;
}

async function exists(target: string) {
  try { await stat(target); return true; } catch { return false; }
}

async function runCodegraph(args: string[], repo: string, timeoutMs = 10 * 60 * 1000) {
  return execFileAsync("codegraph", args, {
    cwd: repo,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: "1" },
  });
}

async function initializeCodegraph(repo: string): Promise<CodegraphStatus> {
  const enabled = envBool("ORCHESTRATOR_CODEGRAPH", true);
  if (!enabled) return { enabled: false, available: false, initialized: false, synced: false, repo, reason: "disabled" };

  if (!(await commandExists("codegraph"))) {
    return { enabled: true, available: false, initialized: false, synced: false, repo, reason: "codegraph CLI not found on PATH" };
  }

  let excludeFile: string | null = null;
  try {
    excludeFile = await ensureCodegraphLocalExclude(repo);
  } catch (error) {
    return {
      enabled: true,
      available: true,
      initialized: false,
      synced: false,
      repo,
      version: await codegraphVersion(),
      reason: `could not configure local git exclude: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const graphDir = path.join(repo, ".codegraph");
  try {
    if (!(await exists(graphDir))) {
      // .codegraph/ is already in .git/info/exclude, so init remains developer-local.
      await runCodegraph(["init", repo], repo, 30 * 60 * 1000);
      return { enabled: true, available: true, initialized: true, synced: true, repo, version: await codegraphVersion(), excludeFile };
    }

    // Incremental refresh is local/deterministic and avoids querying a stale graph.
    try {
      await runCodegraph(["sync", repo], repo, 10 * 60 * 1000);
      return { enabled: true, available: true, initialized: true, synced: true, repo, version: await codegraphVersion(), excludeFile };
    } catch {
      // Some CodeGraph builds may not support sync or may require a rebuild.
      // An existing index is still useful; explore will surface staleness guidance.
      return { enabled: true, available: true, initialized: true, synced: false, repo, version: await codegraphVersion(), excludeFile, reason: "incremental sync unavailable/failed; existing index retained" };
    }
  } catch (error) {
    return {
      enabled: true,
      available: true,
      initialized: await exists(graphDir),
      synced: false,
      repo,
      version: await codegraphVersion(),
      excludeFile,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export function ensureCodegraph(repo: string) {
  const resolved = path.resolve(repo);
  let current = initCache.get(resolved);
  if (!current) {
    current = initializeCodegraph(resolved);
    initCache.set(resolved, current);
  }
  return current;
}

function clip(value: string, max: number) {
  if (value.length <= max) return value;
  return value.slice(0, max) + "\n...[CodeGraph output truncated by orchestrator; narrow the query for more detail]";
}

export async function codegraphExplore(repo: string, query: string) {
  const status = await ensureCodegraph(repo);
  if (!status.available || !status.initialized) {
    return {
      ok: false,
      status,
      guidance: "CodeGraph is unavailable for this repo. Use grep/view/glob as fallback; do not retry CodeGraph repeatedly.",
    };
  }

  // Keep the graph fresh for CLI-backed worker queries. This is incremental.
  try { await runCodegraph(["sync", repo], repo, 10 * 60 * 1000); } catch {}

  const maxChars = Math.max(4000, Number(process.env.ORCHESTRATOR_CODEGRAPH_MAX_OUTPUT_CHARS || 24000));
  try {
    const { stdout, stderr } = await runCodegraph(["explore", query], repo, 5 * 60 * 1000);
    return {
      ok: true,
      status: { ...status, synced: true },
      query,
      output: clip(String(stdout || stderr || ""), maxChars),
      guidance: "Treat returned source as already read. Do not repeat the same discovery with grep/view unless CodeGraph explicitly missed/stale data or an exact post-edit re-read is required.",
    };
  } catch (error: any) {
    return {
      ok: false,
      status,
      query,
      error: error?.message || String(error),
      stderr: clip(String(error?.stderr || ""), 4000),
      guidance: "Fall back to normal grep/view for this query; do not loop on CodeGraph failures.",
    };
  }
}

export function makeCodegraphTool(repo: string) {
  return defineTool("codegraph_explore", {
    description: "Explore an indexed repository structurally. Use first for unknown code paths, cross-file flows, call relationships, or blast radius. Returns relevant verbatim source plus relationships so repeated grep/view discovery is usually unnecessary.",
    parameters: z.object({
      query: z.string().min(1).describe("Focused natural-language question or symbol/file names. Keep it narrow."),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ query }) => codegraphExplore(repo, query),
  });
}
