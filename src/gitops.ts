import { assertBundleCurrent } from './authorization.js';
import { saveArtifact } from "./artifacts.js";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import { captureWorktree } from "./progress.js";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { listGitOperations, recordGitOperation, loadSprint, loadTask } from "./state.js";
import { serialized } from "./failures.js";

export async function createScopedBranch(input: { workspace?: string; taskId: string; repo: string; branch: string; startPoint?: string }): Promise<{ receiptId: string; branch: string; commit: string }> {
  const repo = repoRoot(input.repo);
  const task = await loadTask(input.workspace, input.taskId);
  if (!task || repoRoot(task.repo || "") !== repo) throw new Error("Scoped branch must belong to the task repository.");
  const bareBranch = input.branch.trim();
  if (!bareBranch || bareBranch.startsWith("-") || !/^[A-Za-z0-9._/-]+$/.test(bareBranch)) throw new Error("Invalid scoped branch name");
  const current = git(repo, ["rev-parse", "HEAD"]);
  const base = input.startPoint && input.startPoint.trim() ? input.startPoint.trim() : "HEAD";
  git(repo, ["checkout", "-b", bareBranch, base]);
  const commit = git(repo, ["rev-parse", "HEAD"]);
  const receipt = await recordGitOperation(input.workspace, { taskId: input.taskId, kind: "branch_create", repo, data: { branch: bareBranch, startPoint: base, from: current, commit } });
  return { receiptId: receipt.id, branch: bareBranch, commit };
}

// Only exact, single-use, message-only amendments and soft resets are supported.
// Hard reset, arbitrary rebase scripts and force push remain unavailable.
export async function authorizedHistoryOperation(input: {
  workspace?: string; taskId: string; repo: string; decisionId: string;
  operation: "reset_soft" | "amend_message"; expectedHead: string; target?: string; message?: string;
}) {
  const repo = repoRoot(input.repo);
  return serialized(`git:${repo}`, async () => {
    if (input.operation === "reset_soft" && (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(input.target || "") || input.message != null)) throw new Error("Soft reset requires an exact full target commit SHA and no message.");
    if (input.operation === "amend_message" && input.target != null) throw new Error("Message amendment cannot have a reset target.");
    const task = await loadTask(input.workspace, input.taskId);
    if (!task || repoRoot(task.repo || "") !== repo) throw new Error("History operation must belong to the task repository.");
    if (task.executionPolicy?.commit === false) throw new Error("EXECUTION_POLICY_DENIED: Git history/commit mutations prohibited");
    const decision = (await loadSprint(input.workspace))?.pendingDecisions?.find(d => d.id === input.decisionId);
    if (!decision || decision.taskId !== task.id || decision.category !== "git" || decision.status !== "resolved" || !decision.freshUserReplyConfirmed || decision.resolutionCode !== "authorize_git_history" || (decision.requirementVersion ?? 1) !== (task.requirementVersion || 1)) throw new Error("Exact fresh Git authorization required.");
    let authorization: any;
    try { authorization = JSON.parse(decision.answer || ""); } catch { throw new Error("Git authorization answer must be structured JSON."); }
    if (authorization.operation !== input.operation || authorization.expectedHead !== input.expectedHead || authorization.repo !== repo || authorization.target !== (input.target ?? null) || authorization.message !== (input.message ?? null) || !(Date.parse(authorization.until) > Date.now())) throw new Error("Git authorization does not match operation/repo/HEAD/target/message or has expired.");
    if ((await listGitOperations(input.workspace, input.taskId)).some(op => op.kind === "history" && op.data.decisionId === input.decisionId)) throw new Error("Git authorization already consumed.");
    const previousHead = requireExpectedHead(repo, input.expectedHead);
    requireCleanIndex(repo);
    if (git(repo, ["status", "--porcelain"])) throw new Error("History operations require a clean worktree including untracked files.");
    const backupRef = `refs/orchestrator/backups/${createHash("sha256").update(input.decisionId).digest("hex").slice(0, 16)}`;
    const branchRef = git(repo, ["symbolic-ref", "HEAD"]);
    if (!branchRef.startsWith("refs/heads/")) throw new Error("History operations require an attached local branch");
    const previousTree = git(repo, ["rev-parse", "HEAD^{tree}"]);
    const previousParents = git(repo, ["show", "-s", "--format=%P", "HEAD"]);
    const before = await historyState(repo);
    const target = input.operation === "reset_soft" ? git(repo, ["rev-parse", `${input.target}^{commit}`]) : null;
    if (target && gitExit(repo, ["merge-base", "--is-ancestor", target, previousHead]) !== 0) throw new Error("Soft reset target must be an ancestor of expected HEAD.");
    if (input.operation === "amend_message" && !input.message?.trim()) throw new Error("Amend message is empty.");
    let producedHead = target;
    if (!producedHead) {
      const [authorName, authorEmail, authorDate] = git(repo, ["show", "-s", "--format=%an%n%ae%n%aI", previousHead]).split("\n");
      producedHead = execFileSync("git", ["-C", repo, "commit-tree", previousTree, ...previousParents.split(" ").filter(Boolean).flatMap(p => ["-p", p]), "-m", input.message!], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: authorName, GIT_AUTHOR_EMAIL: authorEmail, GIT_AUTHOR_DATE: authorDate }, timeout: 60000 }).trim();
    }
    git(repo, ["update-ref", backupRef, previousHead, "0".repeat(previousHead.length)]);
    const receipt = await recordGitOperation(input.workspace, { taskId: task.id, kind: "history", repo,
      data: { decisionId: input.decisionId, operation: input.operation, previousHead, producedHead, branchRef, target, backupRef, status: "reserved", before } });
    try {
      if (git(repo, ["symbolic-ref", "HEAD"]) !== branchRef) throw new Error("HEAD identity changed before mutation");
      git(repo, ["update-ref", branchRef, producedHead, previousHead]);
      if (head(repo) !== producedHead || git(repo, ["symbolic-ref", "HEAD"]) !== branchRef || JSON.stringify(await historyState(repo)) !== JSON.stringify(before) || (!target && (git(repo, ["rev-parse", "HEAD^{tree}"]) !== previousTree || git(repo, ["show", "-s", "--format=%P", "HEAD"]) !== previousParents))) throw new Error("Git postcondition failed");
      await recordGitOperation(input.workspace, { taskId: task.id, kind: "history", repo, data: { decisionId: input.decisionId, operation: input.operation, previousHead, currentHead: producedHead, backupRef, status: "verified", reservationId: receipt.id } });
      return { receiptId: receipt.id, previousHead, currentHead: producedHead, backupRef, verified: true };
    } catch(error) {
      const rollback = await rollbackHistoryHead(repo, { branchRef, previousHead, producedHead, before });
      await recordGitOperation(input.workspace, { taskId: task.id, kind: "history", repo, data: { decisionId: input.decisionId, reservationId: receipt.id, backupRef, status: rollback.verified ? "rolled_back" : "manual_recovery_required", rollback, error: error instanceof Error ? error.message : String(error) } });
      throw new Error(`${rollback.verified ? "GIT_HISTORY_ROLLED_BACK" : "HARD_ERROR_REPO_REQUIRES_MANUAL_RECOVERY"}: ${error instanceof Error ? error.message : error}; backup ${backupRef}; receipt ${receipt.id}`);
    }

  });
}

async function historyState(repo: string) {
  const index = git(repo, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  const worktree = Object.entries(await captureWorktree(repo)).sort(([a],[b]) => a.localeCompare(b));
  return { indexHash: createHash("sha256").update(await readFile(index)).digest("hex"), worktreeHash: createHash("sha256").update(JSON.stringify(worktree)).digest("hex") };
}
export async function rollbackHistoryHead(repo: string, captured: { branchRef: string; previousHead: string; producedHead: string; before: { indexHash: string; worktreeHash: string } }) {
  try {
    if (git(repo, ["symbolic-ref", "HEAD"]) !== captured.branchRef) return { attempted: false, verified: false, reason: "HEAD identity changed; preserve concurrent work" };
    const current = head(repo);
    if (current !== captured.previousHead) {
      if (current !== captured.producedHead) return { attempted: false, verified: false, reason: "Ref changed concurrently; CAS recovery refused" };
      git(repo, ["update-ref", captured.branchRef, captured.previousHead, captured.producedHead]);
    }
    const after = await historyState(repo);
    const verified = head(repo) === captured.previousHead && git(repo, ["symbolic-ref", "HEAD"]) === captured.branchRef && JSON.stringify(after) === JSON.stringify(captured.before);
    return { attempted: true, headRestored: true, verified, reason: verified ? "CAS rollback verified; original index/worktree preserved" : "HEAD restored; index/worktree differs; preserve concurrent bytes for manual recovery" };
  } catch(error) { return { attempted: true, verified: false, reason: error instanceof Error ? error.message : String(error) }; }
}

type PatchInput = { path: string; patch: string };
type PushTagInput = { name: string; expectedCommit: string };

function git(repo: string, args: string[], input?: string) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    input,
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60000,
  }).trim();
}

function gitExit(repo: string, args: string[]) {
  try {
    git(repo, args);
    return 0;
  } catch (error: any) {
    return typeof error?.status === "number" ? error.status : 1;
  }
}

function repoRoot(candidate: string) {
  const root = git(path.resolve(candidate), ["rev-parse", "--show-toplevel"]);
  if (!root) throw new Error(`Not a Git repository: ${candidate}`);
  return path.normalize(root);
}

function head(repo: string) {
  return git(repo, ["rev-parse", "HEAD"]);
}

function requireExpectedHead(repo: string, expectedHead: string) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(expectedHead)) throw new Error("expectedHead must be an exact full commit SHA, not a symbolic ref.");
  const actual = head(repo);
  const expected = git(repo, ["rev-parse", `${expectedHead}^{commit}`]);
  if (actual !== expected) throw new Error(`HEAD changed: expected ${expected}, found ${actual}. Re-run git_prepare_commit against the current repository state.`);
  return actual;
}

function normalizePath(value: string) {
  if (!value?.trim()) throw new Error("Empty Git path is not allowed");
  if (path.isAbsolute(value)) throw new Error(`Git paths must be repository-relative: ${value}`);
  if (/[*?\[\]{}]/.test(value)) throw new Error(`Glob patterns are not allowed in scoped Git operations: ${value}`);
  const normalized = path.posix.normalize(value.replaceAll("\\", "/"));
  if (normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new Error(`Unsafe repository path: ${value}`);
  }
  return normalized.replace(/^\.\//, "");
}

function touchedPatchPaths(patchText: string) {
  const paths = new Set<string>();
  for (const line of patchText.split(/\r?\n/)) {
    const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (!match) continue;
    paths.add(normalizePath(match[1]));
    paths.add(normalizePath(match[2]));
  }
  return [...paths];
}

function patchHash(repo: string) {
  const patch = git(repo, ["diff", "--cached", "--binary", "--no-ext-diff"]);
  return {
    patch,
    sha256: createHash("sha256").update(patch).digest("hex"),
  };
}

function requireCleanIndex(repo: string) {
  if (gitExit(repo, ["diff", "--cached", "--quiet"]) !== 0) {
    throw new Error("Git index already contains staged changes. V4.4.3 refuses to mix another task/commit with a pre-existing index. Commit/unstage the existing prepared set first.");
  }
}

function safeRemote(remote: string) {
  if (!/^[A-Za-z0-9._-]+$/.test(remote)) throw new Error(`Unsafe remote name: ${remote}`);
  return remote;
}

function validateTag(repo: string, tag: string) {
  if (!tag || /\s/.test(tag)) throw new Error(`Invalid tag name: ${tag}`);
  git(repo, ["check-ref-format", `refs/tags/${tag}`]);
  return tag;
}

function validateBranch(repo: string, branch: string) {
  git(repo, ["check-ref-format", "--branch", branch]);
  return branch;
}

async function prepareScopedCommitInternal(input: {
  bundleId?:string;
  workspace?: string;
  taskId: string;
  repo: string;
  expectedHead: string;
  message: string;
  paths?: string[];
  patches?: PatchInput[];
}) {
  const repo = repoRoot(input.repo);
  const expectedHead = requireExpectedHead(repo, input.expectedHead);
  requireCleanIndex(repo);

  const paths = [...new Set((input.paths || []).map(normalizePath))];
  const patches = input.patches || [];
  if (!paths.length && !patches.length) throw new Error("git_prepare_commit requires exact paths and/or exact unified-diff hunks.");

  let stagedPaths: string[] = [];
  try {
    if (paths.length) {
      git(repo, ["add", "--", ...paths]);
    }

    for (const item of patches) {
      const declared = normalizePath(item.path);
      const touched = touchedPatchPaths(item.patch);
      if (!touched.length) throw new Error(`Patch for ${declared} contains no 'diff --git' header.`);
      if (touched.some((p) => p !== declared)) {
        throw new Error(`Patch declared for ${declared} touches other paths: ${touched.join(", ")}`);
      }
      git(repo, ["apply", "--cached", "--check", "--whitespace=nowarn", "-"], item.patch);
      git(repo, ["apply", "--cached", "--whitespace=nowarn", "-"], item.patch);
    }

    if (gitExit(repo, ["diff", "--cached", "--quiet"]) === 0) {
      throw new Error("Scoped preparation produced an empty staged diff.");
    }
    stagedPaths = git(repo, ["diff", "--cached", "--name-only"]).split(/\r?\n/).filter(Boolean).map(normalizePath);
    const allowed = new Set([...paths, ...patches.map((p) => normalizePath(p.path))]);
    const unexpected = stagedPaths.filter((p) => !allowed.has(p));
    if (unexpected.length) {
      throw new Error(`Prepared index contains paths outside the exact manifest: ${unexpected.join(", ")}`);
    }

    git(repo, ["diff", "--cached", "--check"]);
  } catch (error) {
    try { git(repo, ["reset", "--quiet", "HEAD", "--"]); } catch {}
    throw error;
  }
  const stagedNameStatus = git(repo, ["diff", "--cached", "--name-status"]);
  const hashed = patchHash(repo);
  const receipt = await recordGitOperation(input.workspace, {
    taskId: input.taskId,
    kind: "prepare_commit",
    repo,
    data: {
      expectedHead,
      bundleId:input.bundleId,
      message: input.message,
      paths: stagedPaths,
      stagedNameStatus,
      stagedPatchSha256: hashed.sha256,
    },
  });
  const immutable=await saveArtifact(input.workspace,"GIT_PREPARE_RECEIPT",receipt,{taskId:input.taskId,operationId:receipt.id});
  return {
    prepareId: receipt.id,
    receiptArtifactId: immutable.artifactId,
    repo,
    expectedHead,
    message: input.message,
    paths: stagedPaths,
    stagedNameStatus,
    stagedPatchSha256: hashed.sha256,
  };
}

async function commitScopedInternal(input: {
  workspace?: string;
  taskId: string;
  repo: string;
  prepareId: string;
}) {
  const repo = repoRoot(input.repo);
  if ((await loadTask(input.workspace, input.taskId))?.executionPolicy?.commit === false || (await loadTask(input.workspace,input.taskId))?.workflowConstraints?.commitRequired === false) throw new Error("EXECUTION_POLICY_DENIED: commits prohibited");
  const ops = await listGitOperations(input.workspace, input.taskId);
  const prep = ops.find((op) => op.id === input.prepareId && op.kind === "prepare_commit");
  if (!prep) throw new Error(`Unknown prepare receipt ${input.prepareId} for task ${input.taskId}`);
  if (path.normalize(prep.repo) !== repo) throw new Error("Prepare receipt belongs to a different repository.");

  if(prep.data.bundleId)await assertBundleCurrent(input.workspace,await loadTask(input.workspace,input.taskId),String(prep.data.bundleId));
  const expectedHead = String(prep.data.expectedHead || "");
  requireExpectedHead(repo, expectedHead);
  const current = patchHash(repo);
  if (!current.patch) throw new Error("Prepared index is now empty.");
  if (current.sha256 !== prep.data.stagedPatchSha256) {
    throw new Error("Staged diff changed after git_prepare_commit. Refusing to commit an unreviewed index.");
  }
  git(repo, ["diff", "--cached", "--check"]);
  const message = String(prep.data.message || "").trim();
  if (!message) throw new Error("Prepared commit message is empty.");

  git(repo, ["commit", "-m", message]);
  const commit = head(repo);
  const subject = git(repo, ["show", "-s", "--format=%s", commit]);
  const receipt = await recordGitOperation(input.workspace, {
    taskId: input.taskId,
    kind: "commit",
    repo,
    data: {
      prepareId: input.prepareId,
      previousHead: expectedHead,
      commit,
      subject,
      paths: prep.data.paths || [],
      stagedPatchSha256: prep.data.stagedPatchSha256,
    },
  });
  return { receiptId: receipt.id, repo, previousHead: expectedHead, commit, subject, paths: prep.data.paths || [] };
}

async function tagAnnotatedInternal(input: {
  workspace?: string;
  taskId: string;
  repo: string;
  tag: string;
  expectedCommit: string;
  message: string;
}) {
  const repo = repoRoot(input.repo);
  const tag = validateTag(repo, input.tag);
  const commit = git(repo, ["rev-parse", `${input.expectedCommit}^{commit}`]);
  if (gitExit(repo, ["show-ref", "--verify", "--quiet", `refs/tags/${tag}`]) === 0) {
    throw new Error(`Tag ${tag} already exists locally; V4.4.3 never moves tags.`);
  }
  git(repo, ["tag", "-a", tag, commit, "-m", input.message]);
  const peeled = git(repo, ["rev-parse", `${tag}^{}`]);
  if (peeled !== commit) throw new Error(`Annotated tag ${tag} did not resolve to expected commit ${commit}`);
  const receipt = await recordGitOperation(input.workspace, {
    taskId: input.taskId,
    kind: "tag",
    repo,
    data: { tag, commit, message: input.message },
  });
  return { receiptId: receipt.id, repo, tag, commit, annotated: true };
}

function lsRemote(repo: string, remote: string, refs: string[]) {
  const out = git(repo, ["ls-remote", remote, ...refs]);
  const map = new Map<string, string>();
  for (const line of out.split(/\r?\n/).filter(Boolean)) {
    const [sha, ref] = line.split(/\s+/);
    if (sha && ref) map.set(ref, sha);
  }
  return map;
}

async function pushScopedInternal(input: {
  workspace?: string;
  taskId: string;
  repo: string;
  remote: string;
  branch: string;
  expectedCommit: string;
  tags?: PushTagInput[];
  fetchFirst?: boolean;
  allowCreateBranch?: boolean;
}) {
  const repo = repoRoot(input.repo);
  const remote = safeRemote(input.remote);
  const branch = validateBranch(repo, input.branch);
  const expectedCommit = git(repo, ["rev-parse", `${input.expectedCommit}^{commit}`]);
  const localBranch = git(repo, ["rev-parse", `refs/heads/${branch}^{commit}`]);
  if (localBranch !== expectedCommit) {
    throw new Error(`Local branch ${branch} is ${localBranch}, not expected commit ${expectedCommit}. Refusing scoped push.`);
  }
  git(repo, ["remote", "get-url", remote]);

  if (input.fetchFirst !== false) git(repo, ["fetch", "--prune", remote, branch]);

  const remoteBranch = lsRemote(repo, remote, [`refs/heads/${branch}`]).get(`refs/heads/${branch}`) || null;
  if (!remoteBranch && !input.allowCreateBranch) {
    throw new Error(`Remote branch ${remote}/${branch} does not exist. Pass allowCreateBranch=true only when the user explicitly requested branch creation.`);
  }
  if (remoteBranch && remoteBranch !== expectedCommit) {
    if (gitExit(repo, ["merge-base", "--is-ancestor", remoteBranch, expectedCommit]) !== 0) {
      throw new Error(`Push is not a fast-forward: remote ${remote}/${branch} at ${remoteBranch} is not an ancestor of ${expectedCommit}. No force push is supported.`);
    }
  }

  const tags = input.tags || [];
  const tagStates: Array<{ name: string; commit: string; remoteExisting: boolean }> = [];
  for (const t of tags) {
    const name = validateTag(repo, t.name);
    const commit = git(repo, ["rev-parse", `${t.expectedCommit}^{commit}`]);
    const localPeeled = git(repo, ["rev-parse", `${name}^{}`]);
    if (localPeeled !== commit) throw new Error(`Local tag ${name} does not resolve to expected commit ${commit}`);
    const remoteRefs = lsRemote(repo, remote, [`refs/tags/${name}`, `refs/tags/${name}^{}`]);
    const existingPeeled = remoteRefs.get(`refs/tags/${name}^{}`) || remoteRefs.get(`refs/tags/${name}`) || null;
    if (existingPeeled && existingPeeled !== commit) {
      throw new Error(`Remote tag ${name} already exists at ${existingPeeled}; V4.4.3 never moves remote tags.`);
    }
    tagStates.push({ name, commit, remoteExisting: Boolean(existingPeeled) });
  }

  const outputs: string[] = [];
  if (remoteBranch !== expectedCommit) {
    outputs.push(git(repo, ["push", remote, `${expectedCommit}:refs/heads/${branch}`]));
  }
  for (const t of tagStates) {
    if (!t.remoteExisting) outputs.push(git(repo, ["push", remote, `refs/tags/${t.name}:refs/tags/${t.name}`]));
  }

  const verifyRefs = [`refs/heads/${branch}`, ...tagStates.flatMap((t) => [`refs/tags/${t.name}`, `refs/tags/${t.name}^{}`])];
  const verified = lsRemote(repo, remote, verifyRefs);
  const branchAfter = verified.get(`refs/heads/${branch}`) || null;
  if (branchAfter !== expectedCommit) throw new Error(`Remote verification failed: ${remote}/${branch} is ${branchAfter}, expected ${expectedCommit}`);
  for (const t of tagStates) {
    const remoteCommit = verified.get(`refs/tags/${t.name}^{}`) || verified.get(`refs/tags/${t.name}`) || null;
    if (remoteCommit !== t.commit) throw new Error(`Remote verification failed for tag ${t.name}: ${remoteCommit} != ${t.commit}`);
  }

  const receipt = await recordGitOperation(input.workspace, {
    taskId: input.taskId,
    kind: "push",
    repo,
    data: {
      remote,
      branch,
      commit: expectedCommit,
      previousRemoteCommit: remoteBranch,
      tags: tagStates,
      outputs: outputs.filter(Boolean),
      verifiedRefs: Object.fromEntries(verified),
    },
  });
  return {
    receiptId: receipt.id,
    repo,
    remote,
    branch,
    commit: expectedCommit,
    tags: tagStates,
    verifiedRefs: Object.fromEntries(verified),
  };
}

export async function releaseReceipt(input: {
  workspace?: string;
  taskId?: string;
  repo?: string;
}) {
  let ops = await listGitOperations(input.workspace, input.taskId);
  if (input.repo) {
    const root = repoRoot(input.repo);
    ops = ops.filter((op) => path.normalize(op.repo) === root);
  }
  return {
    taskId: input.taskId || null,
    operations: ops,
    summary: {
      commits: ops.filter((o) => o.kind === "commit").map((o) => o.data),
      tags: ops.filter((o) => o.kind === "tag").map((o) => o.data),
      pushes: ops.filter((o) => o.kind === "push").map((o) => o.data),
    },
  };
}

export async function prepareScopedCommit(...args: Parameters<typeof prepareScopedCommitInternal>) {
  return serialized(`git:${repoRoot(args[0].repo)}`, () => prepareScopedCommitInternal(...args));
}

export async function commitScoped(...args: Parameters<typeof commitScopedInternal>) {
  return serialized(`git:${repoRoot(args[0].repo)}`, () => commitScopedInternal(...args));
}

export async function tagAnnotated(...args: Parameters<typeof tagAnnotatedInternal>) {
  return serialized(`git:${repoRoot(args[0].repo)}`, () => tagAnnotatedInternal(...args));
}

export async function pushScoped(...args: Parameters<typeof pushScopedInternal>) {
  return serialized(`git:${repoRoot(args[0].repo)}`, () => pushScopedInternal(...args));
}

export async function createPullRequest(input: {workspace?:string;taskId:string;repo:string;remote:string;branch:string;base:string;title:string;body:string;expectedCommit:string}) {
  const repo=repoRoot(input.repo);
  return serialized(`git:${repo}`,async()=>{
    const branch=validateBranch(repo,input.branch),base=validateBranch(repo,input.base),remote=safeRemote(input.remote);
    const pushes=(await listGitOperations(input.workspace,input.taskId)).filter(op=>op.kind==="push" && op.repo===repo && op.data.remote===remote && op.data.branch===branch && op.data.commit===input.expectedCommit);
    if(!pushes.length)throw new Error("PR_AUTHORITY_DENIED: exact branch/commit must have a verified push receipt");
    const remoteSha=git(repo,["ls-remote","--heads",remote,`refs/heads/${branch}`]).split(/\s+/)[0];
    if(remoteSha!==input.expectedCommit)throw new Error("PR_AUTHORITY_DENIED: remote branch changed after verified push");
    const remoteUrl=git(repo,["remote","get-url",remote]);
    const match=/^(?:https:\/\/github\.com\/|git@github\.com:)([^/]+\/[^/]+?)(?:\.git)?$/.exec(remoteUrl);
    if(!match)throw new Error("PR_CAPABILITY_UNAVAILABLE: GitHub remote required by gh transport");
    const dir=await mkdtemp(path.join(os.tmpdir(),"orch-pr-"));
    try {
      const file=path.join(dir,"body.md");await writeFile(file,input.body,{mode:0o600});
      const url=execFileSync("gh",["pr","create","--repo",match[1],"--head",branch,"--base",base,"--title",input.title,"--body-file",file],{cwd:repo,encoding:"utf8",timeout:60000}).trim();
      const receipt=await recordGitOperation(input.workspace,{taskId:input.taskId,repo,kind:"pull_request",data:{remote,branch,base,commit:input.expectedCommit,url}});
      return {receiptId:receipt.id,url};
    } finally {await rm(dir,{recursive:true,force:true});}
  });
}
