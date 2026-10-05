import { captureWorktree, blobDelta, type BlobSnapshot } from "./progress.js";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, stat, lstat, readlink } from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { saveArtifact, loadArtifact } from "./artifacts.js";
import { codegraphPatchEvidence } from "./codegraph.js";
import { listGitOperations, loadCodeProfile, loadTask, statePaths } from "./state.js";
const exec = promisify(execFile);
export type GraphEvidence = { symbols: string[]; edges: Array<{ from: string; to: string }>; affectedTests?: string[]; sourceArtifactId: string };
async function git(repo: string, args: string[]) { return (await exec("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 30000 })).stdout; }
async function untrackedEvidence(repo: string, file: string) {
  const absolute = path.join(repo, file), info = await lstat(absolute), hash = createHash("sha256");
  if (info.isSymbolicLink()) { hash.update(await readlink(absolute)); return { file, hash: hash.digest("hex"), diff: "", truncated: false }; }
  if (!info.isFile()) return { file, hash: "non-regular", diff: "", truncated: true };
  // Hash the entire blob for cooldown identity without loading large files.
  for await (const chunk of createReadStream(absolute)) hash.update(chunk);
  let diff = "";
  if (info.size <= 1024 * 1024) {
    try { diff = await git(repo, ["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--", "/dev/null", absolute]); }
    catch (e: any) { if (e.code === 1) diff = String(e.stdout ?? ""); else throw e; }
    // --no-index uses the absolute filename; normalize to the manifest namespace.
    diff = diff.replace(/^\+\+\+ .*$/m, `+++ b/${file}`);
  }
  return { file, hash: hash.digest("hex"), diff, truncated: info.size > 1024 * 1024 };
}
export function symbolsFromDiff(diff: string) {
  const changed = new Set<string>(), deleted = new Set<string>();
  let file = "";
  const declaration = /(?:\b(?:function|class|interface|struct|enum|type|def|func)\s+(?:\([^)]*\)\s*)?([A-Za-z_$][\w$]*)|\b(?:public|private|protected|static|async|export)\s+(?:[\w<>[\],?]+\s+)*([A-Za-z_$][\w$]*)\s*\()/;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ b/")) file = line.slice(6);
    if (/^@@/.test(line)) {
      const header = line.replace(/^@@.*?@@/, "");
      const match = declaration.exec(header);
      if (match) changed.add(`${file}:${match[1] || match[2]}`);
    }
    if (/^[+-](?![+-])/.test(line)) {
      const match = declaration.exec(line.slice(1));
      if (match) { const symbol = `${file}:${match[1] || match[2]}`; changed.add(symbol); if (line[0] === "-") deleted.add(symbol); }
    }
  }
  // A declaration removed and re-added is changed, not deleted.
  for (const symbol of [...deleted]) {
    const name = symbol.slice(symbol.lastIndexOf(":") + 1);
    if (diff.split("\n").some(l => l.startsWith("+") && !l.startsWith("+++") && declaration.exec(l.slice(1))?.slice(1).includes(name))) deleted.delete(symbol);
  }
  return { changedSymbols: [...changed], deletedSymbols: [...deleted], confidence: "heuristic" as const };
}
export async function buildPatchGraph(workspace: string | undefined, taskId: string, options: { baselineCommit?: string; graphEvidence?: GraphEvidence; queryGraph?: boolean; repo?:string; shadowPatchId?:string } = {}) {
  const task = await loadTask(workspace, taskId);
  if (!task?.repo) throw new Error("PatchGraph requires a task repository");
  const repo = options.repo ?? task.repo;
  const currentBlobs = await captureWorktree(repo,{reuseHashes:true});
  let baselineCommit = options.baselineCommit;
  let baselineBlobs: BlobSnapshot | null = options.shadowPatchId ? (await loadArtifact(workspace,options.shadowPatchId)).payload.baseline : null;
  if (task.baselineSnapshotId && !options.repo) {
    const metadata = JSON.parse(await readFile(path.join(statePaths(workspace).baselines, task.baselineSnapshotId, "metadata.json"), "utf8"));
    baselineCommit ??= metadata.head;
    baselineBlobs = metadata.worktreeBlobs ?? null;
  }
  baselineCommit ||= (await git(repo, ["rev-parse", "HEAD"])).trim();
  const baseline = (await git(repo, ["rev-parse", "--verify", `${baselineCommit}^{commit}`])).trim();
  const [currentCommit, diff, names, untracked, tracked, codeProfile, gitOperations] = await Promise.all([
    git(repo, ["rev-parse", "HEAD"]), git(repo, ["diff", "--no-ext-diff", "--no-textconv", "--unified=3", baseline, "--"]),
    git(repo, ["diff", "--name-only", "-z", baseline, "--"]), git(repo, ["ls-files", "--others", "--exclude-standard", "-z"]),
    git(repo, ["ls-files", "-z"]), loadCodeProfile(workspace), listGitOperations(workspace, taskId),
  ]);
  const untrackedFiles = untracked.split("\0").filter(Boolean);
  const changedFiles = [...new Set([...names.split("\0"), ...untrackedFiles].filter(Boolean))];
  const newFiles = await Promise.all(untrackedFiles.map(file => untrackedEvidence(repo, file)));
  const fullDiff = [diff, ...newFiles.map(f => f.diff)].join("\n");
  const parsed = symbolsFromDiff(fullDiff);
  let evidence = options.graphEvidence;
  let unresolvedSymbols = [...parsed.changedSymbols];
  let graphArtifactId = evidence?.sourceArtifactId ?? null;
  let graphStatus = evidence ? "supplied-evidence" : "unavailable";
  if (!evidence && options.queryGraph !== false && changedFiles.length) {
    let indexed = false;
    try { indexed = (await stat(path.join(repo, ".codegraph"))).isDirectory(); } catch {}
    if (indexed) {
      const result = await codegraphPatchEvidence(repo, parsed.changedSymbols, changedFiles, workspace, taskId);
      graphStatus = result.status;
      unresolvedSymbols = result.unresolved;
      if (result.evidence) { evidence = result.evidence; graphArtifactId = evidence.sourceArtifactId; }
    }
  }
  const changedSymbols = [...new Set([...parsed.changedSymbols, ...(evidence?.symbols ?? [])])];
  const dependentEdges = evidence?.edges.filter(e => changedSymbols.includes(e.to)) ?? [];
  const directDependents = [...new Set(dependentEdges.map(e => e.from))];
  const testFiles = tracked.split("\0").filter(f => /(?:test|spec)/i.test(f));
  const affectedTests = [...new Set([...(evidence?.affectedTests ?? []), ...changedFiles.filter(f => /(?:test|spec)/i.test(f)), ...testFiles.filter(f => changedFiles.some(c => path.basename(c).replace(/\.[^.]+$/, "").length > 3 && f.includes(path.basename(c).replace(/\.[^.]+$/, ""))))])];
  const generatedArtifacts = changedFiles.filter(f => /(?:^|\/)(?:dist|build|generated|target|coverage)(?:\/|$)|\.lock$/.test(f));
  const contractsTouched = new Set<string>();
  if (/process|spawn|exec|launch|helper/i.test(fullDiff)) contractsTouched.add("process_lifecycle");
  if (/secret|credential|token|auth|password/i.test(fullDiff)) contractsTouched.add("secret_ownership");
  if (/persist|migration|schema|database|writeFile|json/i.test(fullDiff)) contractsTouched.add("persistence");
  if (/export|public|route|endpoint|interface/i.test(fullDiff)) contractsTouched.add("api");
  const riskFlags = [...contractsTouched].map(contract => ({ contract, level: ["process_lifecycle", "secret_ownership", "persistence"].includes(contract) ? "high" : "medium", confidence: "heuristic" }));
  const patch = await saveArtifact(workspace, "PATCH_GRAPH", { changedSymbols, deletedSymbols: parsed.deletedSymbols, directDependents, dependentEdges, affectedTests, contractsTouched: [...contractsTouched], riskFlags, graphStatus, graphArtifactId, unresolvedSymbols, confidence: { files: "git-exact", symbols: "heuristic", dependents: evidence ? graphStatus : "unresolved", tests: "candidate" } }, { taskId, requirementVersion: task.requirementVersion || 1, shadowPatchId:options.shadowPatchId });
  const workerChangedFiles = baselineBlobs ? blobDelta(baselineBlobs, currentBlobs) : null;
  const manifest = { workerChangedFiles, workerDeltaCoverage: baselineBlobs ? options.repo?"isolated-shadow-baseline":"observed-worktree-baseline" : "unknown-legacy-or-missing-worktree-baseline", attribution: options.repo?"Isolated shadow delta; real repository is unchanged until publication":"Changes since captured worktree; includes concurrent host writers when present",shadowPatchId:options.shadowPatchId??null,shadowRoot:options.repo??null,realRepo:task.repo, kind: "CHANGE_MANIFEST", taskId, requirementVersion: task.requirementVersion || 1, baselineCommit: baseline, currentCommit: currentCommit.trim(), changedFiles, changedSymbols, deletedSymbols: parsed.deletedSymbols, contractsTouched: [...contractsTouched], generatedArtifacts, gitOperations: gitOperations.map(o => ({ id: o.id, kind: o.kind })), riskFlags, patchGraphId: patch.artifactId, diffStats: (await git(repo, ["diff", "--stat", baseline, "--"])).trim(), codeProfilePresent: !!codeProfile, preexistingDirtyBaseline: task.baselineSnapshotId ?? null, patchFingerprint: createHash("sha256").update(JSON.stringify([diff, newFiles.map(({ file, hash }) => ({ file, hash }))])).digest("hex"), graphStatus, graphArtifactId, affectedTests, directDependents, unresolvedSymbols, largeUntrackedFiles: newFiles.filter(f => f.truncated).map(f => f.file) };
  const handle = await saveArtifact(workspace, "CHANGE_MANIFEST", manifest, { taskId, requirementVersion: task.requirementVersion || 1, shadowPatchId:options.shadowPatchId });
  const diffHandle = await saveArtifact(workspace, "PATCH_DIFF", fullDiff, { taskId, baselineCommit: baseline });
  return { ...handle, manifest, patchGraphId: patch.artifactId, diffArtifactId: diffHandle.artifactId };
}
