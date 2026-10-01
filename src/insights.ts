import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { listArtifactMetadata, loadArtifact, saveArtifact } from "./artifacts.js";
async function fileHash(repo: string, name: string) {
  const root = await realpath(repo), target = path.resolve(root, name);
  if (!target.startsWith(root + path.sep)) throw new Error("Insight path escapes repository");
  try {
    if (!(await realpath(target)).startsWith(root + path.sep)) throw new Error("Insight symlink escapes repository");
    return createHash("sha256").update(await readFile(target)).digest("hex");
  } catch (e: any) { if (e.code === "ENOENT") return "missing"; throw e; }
}
function head(repo: string) { return execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(); }
export async function saveInsight(workspace: string | undefined, input: { taskId: string; repo: string; requirementVersion: number; key: string; scopeFiles: string[]; scopeSymbols: string[]; facts: string[]; invalidatedBy?: string[] }) {
  if (!input.scopeFiles.length || !input.facts.length) throw new Error("Insight requires scope files and facts; symbols alone cannot prove validity.");
  const hashes = Object.fromEntries(await Promise.all(input.scopeFiles.map(async f => [f, await fileHash(input.repo, f)])));
  return saveArtifact(workspace, "INSIGHT_PACK", { ...input, repo: await realpath(input.repo), hashes, baselineCommit: head(input.repo), invalidatedBy: input.invalidatedBy ?? input.scopeSymbols.map(s => `${s} changed`) }, { taskId: input.taskId, key: input.key });
}
export async function validInsights(workspace: string | undefined, task: any) {
  const packs = await listArtifactMetadata(workspace, "INSIGHT_PACK", task.id);
  const latest = new Map<string, any>();
  packs.forEach(p => latest.set(p.metadata.key, p));
  const valid: any[] = [], invalidated: any[] = [];
  for (const metadata of latest.values()) {
    const a = await loadArtifact(workspace, metadata.artifactId);
    const p = a.payload;
    let reason: string | null = null;
    if (p.requirementVersion !== (task.requirementVersion || 1) || p.repo !== await realpath(task.repo)) reason = "requirements_or_repo_changed";
    else for (const [file, hash] of Object.entries(p.hashes)) if (await fileHash(task.repo, file) !== hash) { reason = `file_changed:${file}`; break; }
    if (reason) invalidated.push({ artifactId: a.artifactId, key: p.key, reason });
    else valid.push({ artifactId: a.artifactId, key: p.key, facts: p.facts, scopeSymbols: p.scopeSymbols });
  }
  return { valid, invalidated };
}
