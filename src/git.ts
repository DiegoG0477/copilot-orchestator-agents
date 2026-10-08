import { captureWorktree } from "./progress.js";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, lstat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { statePaths } from "./state.js";

const execFileAsync = promisify(execFile);

async function git(repo: string, args: string[]) {
  const { stdout } = await execFileAsync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return stdout;
}

/** Status is an observation, not a new baseline with every repository blob. */
export async function gitStatus(repo: string) {
  const [head, branch, status] = await Promise.all([
    git(repo, ['rev-parse','HEAD']), git(repo, ['branch','--show-current']),
    git(repo, ['status','--porcelain=v1','-z','--untracked-files=all']),
  ]);
  const entries = status.split('\0');
  const changes: Array<{path:string;index:string;worktree:string;from?:string}> = [];
  for(let i=0;i<entries.length;i++){
    const entry=entries[i]; if(!entry)continue;
    const change={path:entry.slice(3),index:entry[0],worktree:entry[1],...(/[RC]/.test(entry.slice(0,2))?{from:entries[++i]}:{})};
    changes.push(change);
  }
  return {repo,head:head.trim(),branch:branch.trim()||null,dirty:changes.length>0,changes};
}

export async function snapshotRepo(workspace: string | undefined, repoInput: string) {
  const repo = path.resolve(repoInput);
  const inside = (await git(repo, ["rev-parse", "--is-inside-work-tree"])).trim();
  if (inside !== "true") throw new Error(`${repo} is not a Git worktree`);

  const snapshotId = `baseline-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
  const root = path.join(statePaths(workspace).baselines, snapshotId);
  await mkdir(root, { recursive: true });

  const [head, branch, status, diff, stagedDiff, untrackedRaw] = await Promise.all([
    git(repo, ["rev-parse", "HEAD"]),
    git(repo, ["branch", "--show-current"]),
    git(repo, ["status", "--porcelain=v1", "--untracked-files=all"]),
    git(repo, ["diff", "--binary", "HEAD"]),
    git(repo, ["diff", "--binary", "--cached"]),
    git(repo, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);

  const worktreeBlobs = await captureWorktree(repo);
  const untracked = untrackedRaw.split("\0").filter(Boolean);
  const untrackedFiles: Array<{ path: string; size: number; sha256: string | null }> = [];
  for (const rel of untracked) {
    const full = path.join(repo, rel);
    try {
      const info = await lstat(full);
      if (!info.isFile() && !info.isSymbolicLink()) continue;
      untrackedFiles.push({
        path: rel,
        size: info.size,
        sha256: worktreeBlobs[rel]?.hash ?? null,
      });
    } catch {
      untrackedFiles.push({ path: rel, size: -1, sha256: null });
    }
  }

  const metadata = {
    schemaVersion: 2,
    worktreeBlobs,
    snapshotId,
    repo,
    createdAt: new Date().toISOString(),
    head: head.trim(),
    branch: branch.trim() || null,
    dirty: status.trim().length > 0,
    statusLines: status.split("\n").filter(Boolean).length,
    untrackedFiles,
  };

  await Promise.all([
    writeFile(path.join(root, "metadata.json"), JSON.stringify(metadata, null, 2) + "\n", "utf8"),
    writeFile(path.join(root, "status.txt"), status, "utf8"),
    writeFile(path.join(root, "working.patch"), diff, "utf8"),
    writeFile(path.join(root, "staged.patch"), stagedDiff, "utf8"),
  ]);

  return {
    ...metadata,
    path: root,
    artifacts: {
      metadata: path.join(root, "metadata.json"),
      status: path.join(root, "status.txt"),
      workingPatch: path.join(root, "working.patch"),
      stagedPatch: path.join(root, "staged.patch"),
    },
  };
}
