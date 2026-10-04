import { protectedExec } from "./workerexec.js";
import { resolveCapabilities, type CapabilitySource } from "./capabilities.js";
import { execFile } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { saveArtifact } from "./artifacts.js";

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
  // Index creation belongs to the user. Never initialize an unindexed repository.
  if (!(await exists(path.join(repo, ".codegraph")))) return { enabled: true, available: false, initialized: false, synced: false, repo, reason: "no index; indexing is opt-in" };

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
      return { enabled: true, available: false, initialized: false, synced: false, repo, reason: "index removed; user initialization required" };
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

export async function codegraphExplore(repo: string, query: string, workspace?: string, detail: "concise" | "detailed" = "concise") {
  const status = await ensureCodegraph(repo);
  if (!status.available || !status.initialized) {
    return {
      ok: false,
      status,
      guidance: "CodeGraph is unavailable for this repo. Use code_search text/AST or exact repo_read as fallback; do not retry CodeGraph repeatedly.",
    };
  }

  // Keep the graph fresh for CLI-backed worker queries. This is incremental.
  let synced = false;
  try { await runCodegraph(["sync", repo], repo, 10 * 60 * 1000); synced = true; } catch {}

  const maxChars = Math.max(4000, Number(process.env.ORCHESTRATOR_CODEGRAPH_MAX_OUTPUT_CHARS || 24000));
  try {
    const { stdout, stderr } = await runCodegraph(["explore", query], repo, 5 * 60 * 1000);
    const output = String(stdout || stderr || "");
    const artifact = await saveArtifact(workspace, "CODEGRAPH_OUTPUT", { source: output, query, repo }, { repo });
    return {
      ok: true,
      status: { ...status, synced, reason: synced ? null : "incremental sync failed; evidence may be stale" },
      query,
      artifactId: artifact.artifactId,
      truncated: output.length > (detail === "concise" ? 4000 : maxChars),
      output: clip(output, detail === "concise" ? 4000 : maxChars),
      guidance: "Treat returned source as already read. Do not repeat the same discovery with repo_read unless CodeGraph explicitly missed/stale data or an exact post-edit re-read is required.",
    };
  } catch (error: any) {
    return {
      ok: false,
      status,
      query,
      error: error?.message || String(error),
      stderr: clip(String(error?.stderr || ""), 4000),
      guidance: "Fall back to code_search text/AST or exact repo_read for this query; do not loop on CodeGraph failures.",
    };
  }
}

export async function codegraphPatchEvidence(repo: string, symbols: string[], changedFiles: string[], workspace?: string, taskId?: string) {
  const status = await ensureCodegraph(repo);
  if (!status.available || !status.initialized) return { status: "unavailable", evidence: null, unresolved: symbols };
  // A failed refresh must not produce supposedly current dependency edges.
  try { await runCodegraph(["sync", repo], repo, 30000); }
  catch { return { status: "stale", evidence: null, unresolved: symbols }; }
  const edges: Array<{ from: string; to: string }> = [];
  const unresolved: string[] = [], raw: any[] = [];
  for (const symbol of symbols.slice(0, 12)) {
    const separator = symbol.lastIndexOf(":"), file = symbol.slice(0, separator), name = symbol.slice(separator + 1);
    try {
      const query = await runCodegraph(["query", name, "--json", "--limit", "50"], repo, 10000);
      const results = JSON.parse(query.stdout);
      if (!Array.isArray(results)) throw new Error("Unsupported CodeGraph query schema");
      raw.push({ command: "query", symbol, results });
      const matches = results.filter(r => typeof r.node?.name === "string" && (r.node.name === name || r.node.name.endsWith(`.${name}`) || r.node.name.endsWith(`::${name}`)));
      const relative = (p: string) => path.isAbsolute(p) ? path.relative(repo, p) : p;
      // The callers CLI selects by name. Reject ambiguous names instead of
      // attaching another file's edges to this changed declaration.
      if (results.length >= 50 || matches.length !== 1 || typeof matches[0].node.filePath !== "string" || relative(matches[0].node.filePath) !== file) throw new Error("Ambiguous or missing changed symbol");
      const callers = JSON.parse((await runCodegraph(["callers", matches[0].node.name, "--json", "--limit", "100"], repo, 10000)).stdout);
      if (!Array.isArray(callers.callers) || callers.callers.some((c: any) => typeof c.filePath !== "string" || typeof c.name !== "string")) throw new Error("Unsupported CodeGraph callers schema");
      raw.push({ command: "callers", symbol, result: callers });
      for (const c of callers.callers) edges.push({ from: `${relative(c.filePath)}:${c.name}`, to: symbol });
      if (callers.callers.length >= 100) unresolved.push(symbol);
    } catch (e) { unresolved.push(symbol); raw.push({ symbol, error: e instanceof Error ? e.message : String(e) }); }
  }
  unresolved.push(...symbols.slice(12));
  let affectedTests: string[] = [];
  if (changedFiles.length) {
    try {
      const affected = JSON.parse((await runCodegraph(["affected", "--json", "--depth", "5", "--", ...changedFiles.slice(0, 64)], repo, 10000)).stdout);
      if (!Array.isArray(affected.affectedTests) || affected.affectedTests.some((f: any) => typeof f !== "string")) throw new Error("Unsupported CodeGraph affected schema");
      affectedTests = affected.affectedTests; raw.push({ command: "affected", result: affected });
    } catch (e) { raw.push({ command: "affected", error: e instanceof Error ? e.message : String(e) }); }
  }
  const handle = await saveArtifact(workspace, "CODEGRAPH_PATCH_EVIDENCE", { repo, edges, affectedTests, unresolved, raw, filesTruncated: changedFiles.length > 64 }, { repo, taskId });
  return { status: "indexed-evidence", evidence: { symbols: [] as string[], edges, affectedTests, sourceArtifactId: handle.artifactId }, unresolved };
}

export function makeCodegraphTool(repo: string, workspace?: string, source?: CapabilitySource) {
  return defineTool("codegraph_explore", {
    description: "Explore an indexed repository structurally. Use first for unknown code paths, cross-file flows, call relationships, or blast radius. Returns relevant verbatim source plus relationships so repeated repo_read discovery is usually unnecessary.",
    parameters: z.object({
      query: z.string().min(1).describe("Focused natural-language question or symbol/file names. Keep it narrow."),
      detail: z.enum(["concise", "detailed"]).default("concise"),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ query }) => {
      if (!(await exists(path.join(repo, ".codegraph")))) return { ok: false, guidance: "No index: use code_search text/AST or exact repo_read; indexing is user opt-in" };
      try {
        const caps = await resolveCapabilities(source);
        const output = await protectedExec(repo, "codegraph", ["explore", query], ".", 120000, { ...caps, internalReadonlyInspection: true, writeScope: { exactPaths: [], allowedDirectories: [], allowCreate: false, allowDelete: false } });
        const handle = await saveArtifact(workspace, "CODEGRAPH_OUTPUT", output, { repo, taskId:caps.taskId, requirementVersion:caps.requirementVersion });
        return { ok: output.exitCode === 0, artifactId: handle.artifactId, output: clip(output.stdout, 12000), freshness: "existing index; worker cannot sync or initialize", guidance: "Use repo_read for missing/stale symbols; no host execution fallback" };
      } catch(e) { return { ok: false, error: e instanceof Error ? e.message : String(e), guidance: "Protected CodeGraph unavailable: use code_search text/AST or exact repo_read; no host execution fallback" }; }
    },
  });
}
