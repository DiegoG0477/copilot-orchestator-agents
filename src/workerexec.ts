import { execFile, execFileSync } from "node:child_process";
import { realpathSync, existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { saveArtifact } from "./artifacts.js";
const exec = promisify(execFile);

export function gitProtectedPaths(repo: string) {
  const git = (arg: string) => realpathSync(execFileSync("git", ["-C", repo, "rev-parse", "--path-format=absolute", arg], { encoding: "utf8" }).trim());
  const root = realpathSync(repo);
  return [...new Set([git("--git-dir"), git("--git-common-dir"), path.join(root, ".git"),
    ...(existsSync(path.join(root, ".orchestrator")) ? [path.join(root, ".orchestrator")] : [])])];
}
export function sandboxArgs(repo: string, cwd: string, protectedPaths: string[], program: string, args: string[]) {
  const root = realpathSync(repo);
  const target = realpathSync(path.resolve(root, cwd));
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error("worker cwd escapes repository");
  return ["--die-with-parent", "--new-session", "--unshare-pid", "--unshare-ipc", "--unshare-uts",
    "--cap-drop", "ALL", "--ro-bind", "/", "/", "--dev-bind", "/dev", "/dev", "--proc", "/proc", "--tmpfs", "/run", "--tmpfs", "/tmp", "--bind", root, root,
    ...protectedPaths.flatMap(p => ["--ro-bind", p, p]), "--chdir", target, "--", program, ...args];
}
export async function protectedExec(repo: string, program: string, args: string[], cwd = ".", timeoutMs = 120000) {
  const text = [program, ...args].join(" ");
  // This denylist catches explicit intent (including no-op rewrites). The mount
  // boundary also protects against indirection, scripts and metadata writes.
  if (/\bgit\b[^\n;&|]*\b(?:reset|rebase|squash|filter-branch|filter-repo|update-ref|reflog\s+expire|clean)\b|\bgit\b[^\n;&|]*\bcommit\b[^\n;&|]*--amend|\bgit\b[^\n;&|]*\bpush\b[^\n;&|]*(?:--force|-f\b)/i.test(text)) {
    return { exitCode: 126, stdout: "", stderr: "GIT_MUTATION_DENIED: use an exact authorized orchestrator Git operation.", gitMetadataReadonly: true, timedOut: false, outputIncomplete: false };
  }
  const protectedPaths = gitProtectedPaths(repo);
  // Fail closed on platforms without a working mount sandbox. No unrestricted fallback.
  const invocation = sandboxArgs(repo, cwd, protectedPaths, program, args);
  try {
    const r = await exec("bwrap", invocation, { env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", NO_COLOR: "1", PYTHONDONTWRITEBYTECODE: "1" }, encoding: "utf8", timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
    return { exitCode: 0, stdout: r.stdout, stderr: r.stderr, gitMetadataReadonly: true, timedOut: false, outputIncomplete: false };
  } catch (e: any) {
    if (e.code === "ENOENT" || /bwrap:/.test(e.stderr ?? "")) throw new Error(`Protected worker execution unavailable: ${e.message}; no unrestricted shell fallback.`);
    return { exitCode: typeof e.code === "number" ? e.code : 1, stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? e.message), gitMetadataReadonly: true, timedOut: !!(e.killed && e.signal), outputIncomplete: e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" };
  }
}
export function makeWorkerExecTool(repo: string, workspace?: string) {
  return defineTool("worker_exec", {
    description: "Execute commands in the assigned repo with Git metadata mounted read-only. Shell scripts use program=bash args=['-lc', command]. Git history/index mutations require orchestrator Git tools. Fails closed without bubblewrap. Other host paths are read-only.",
    parameters: z.object({ program: z.string().min(1), args: z.array(z.string()).default([]), cwd: z.string().default("."), timeoutMs: z.number().int().min(1000).max(300000).default(120000) }),
    handler: async ({ program, args, cwd, timeoutMs }) => {
      const result = await protectedExec(repo, program, args, cwd, timeoutMs);
      const handle = await saveArtifact(workspace, "COMMAND_OUTPUT", result, { repo, program });
      return { ...result, artifactId: handle.artifactId, stdout: result.stdout.slice(0, 3000), stderr: result.stderr.slice(0, 2000), truncated: result.stdout.length > 3000 || result.stderr.length > 2000 };
    },
  });
}
export function workerSafetyHooks(repo: string) {
  return { onPreToolUse: async (input: { toolName: string; toolArgs: unknown }) => {
    const denied = (reason: string) => ({ permissionDecision: "deny" as const, permissionDecisionReason: reason });
    if (["bash", "shell", "powershell", "terminal"].includes(input.toolName)) return denied("Use worker_exec; unrestricted shell is disabled.");
    if (["edit", "apply_patch", "create", "write_file", "docs_write_file"].includes(input.toolName)) {
      const args = input.toolArgs as Record<string, any>;
      const names = [args?.path, args?.file_path, args?.filePath].filter(x => typeof x === "string");
      if (!names.length) return denied("An edit requires an explicit file path.");
      const root = realpathSync(repo);
      for (const name of names) {
        const target = path.resolve(root, name);
        let parent = target;
        while (true) { try { parent = realpathSync(parent); break; } catch { const next = path.dirname(parent); if (next === parent) return denied("Unresolvable edit path"); parent = next; } }
        const gitDirs = gitProtectedPaths(repo);
        if (!(target.startsWith(root + path.sep) && (parent === root || parent.startsWith(root + path.sep))) || gitDirs.some(g => target === g || target.startsWith(g + path.sep) || parent === g || parent.startsWith(g + path.sep)) || /(?:^|\/)(?:\.git|\.orchestrator)(?:\/|$)/.test(name)) return denied("Edit outside source scope or inside protected Git/orchestrator metadata.");
      }
    }
    return { permissionDecision: "allow" as const };
  } };
}
