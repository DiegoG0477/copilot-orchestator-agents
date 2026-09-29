import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";

const execFileAsync = promisify(execFile);

export type ValidatorCapability = "readonly" | "focused_tests" | "docker_readonly";

function clip(value: unknown, max = 18000) {
  const text = String(value ?? "");
  return text.length <= max ? text : text.slice(0, max) + "\n...[validator output truncated; narrow the command]";
}

function safeRepoCwd(repo: string, relative?: string | null) {
  const root = path.resolve(repo);
  const cwd = relative ? path.resolve(root, relative) : root;
  if (cwd !== root && !cwd.startsWith(root + path.sep)) {
    throw new Error("validator cwd must stay inside the assigned repository");
  }
  return cwd;
}

function requireReadonlyGit(args: string[]) {
  const sub = args[0] || "";
  const allowed = new Set(["status", "diff", "log", "show", "rev-parse", "ls-files"]);
  if (!allowed.has(sub)) throw new Error(`validator git subcommand '${sub}' is not read-only allowed`);
}

function requireTestCommand(program: string, args: string[]) {
  const base = path.basename(program);
  if (base === "go") {
    if (args[0] !== "test") throw new Error("validator go command must be 'go test'");
    return;
  }
  if (base === "pytest" || base === "py.test") return;
  if (base === "cargo") {
    if (args[0] !== "test") throw new Error("validator cargo command must be 'cargo test'");
    return;
  }
  if (base === "dotnet") {
    if (args[0] !== "test") throw new Error("validator dotnet command must be 'dotnet test'");
    return;
  }
  if (base === "npm") {
    if (args[0] === "test") return;
    if (args[0] === "run" && /^(test|check|lint|typecheck)(:|$)/i.test(args[1] || "")) return;
    throw new Error("validator npm command must be test or a test/check/lint/typecheck script");
  }
  if (base === "pnpm" || base === "yarn") {
    const first = args[0] || "";
    if (/^(test|check|lint|typecheck)(:|$)/i.test(first)) return;
    if (first === "run" && /^(test|check|lint|typecheck)(:|$)/i.test(args[1] || "")) return;
    throw new Error(`validator ${base} command must be a test/check/lint/typecheck script`);
  }
  if (base === "mvn" || base === "mvnw") {
    if (!args.some((arg) => /^(test|surefire:test)$/i.test(arg))) throw new Error("validator Maven invocation must include test");
    if (args.some((arg) => /^(install|deploy|package)$/i.test(arg))) throw new Error("validator Maven invocation cannot package/install/deploy");
    return;
  }
  if (base === "gradle" || base === "gradlew") {
    if (!args.some((arg) => /(^|:)(test|check)$/i.test(arg))) throw new Error("validator Gradle invocation must target test/check");
    return;
  }
  throw new Error(`validator test runner '${base}' is not supported`);
}

function requireReadonlyDocker(args: string[]) {
  const sub = args[0] || "";
  if (["inspect", "ps", "images", "history", "image", "container"].includes(sub)) {
    if (sub === "image" && !["inspect", "ls"].includes(args[1] || "")) throw new Error("validator docker image allows only inspect/ls");
    if (sub === "container" && !["inspect", "ls"].includes(args[1] || "")) throw new Error("validator docker container allows only inspect/ls");
    const isInspect = sub === "inspect" || (sub === "image" && args[1] === "inspect") || (sub === "container" && args[1] === "inspect");
    if (isInspect && !args.some((a, i) => a === "--format" || a.startsWith("--format=") || a === "-f" || args[i - 1] === "-f")) {
      throw new Error("validator docker inspect requires an explicit --format/-f selector to avoid dumping environment/secrets");
    }
    return;
  }
  if (sub !== "run") throw new Error(`validator docker subcommand '${sub}' is not allowed`);

  const joined = args.join(" ");
  const required = ["--rm", "--network", "none", "--read-only"];
  if (!joined.includes("--rm")) throw new Error("validator docker run requires --rm");
  const hasNetworkNone = args.some((a, i) => a === "--network=none" || (a === "--network" && args[i + 1] === "none"));
  if (!hasNetworkNone) throw new Error("validator docker run requires --network none");
  if (!args.includes("--read-only")) throw new Error("validator docker run requires --read-only");
  const hasEntrypoint = args.some((a, i) => a.startsWith("--entrypoint=") || a === "--entrypoint" || (i > 0 && args[i - 1] === "--entrypoint"));
  if (!hasEntrypoint) throw new Error("validator docker run requires an explicit --entrypoint so the image service entrypoint cannot start accidentally");

  const forbidden = [
    /^-v$/, /^--volume(?:=|$)/, /^--mount(?:=|$)/, /^--device(?:=|$)/,
    /^--privileged$/, /^--pid(?:=|$)/, /^--ipc(?:=|$)/, /^--network=host$/,
    /^--cap-add(?:=|$)/, /^--security-opt(?:=|$)/
  ];
  for (const arg of args) {
    if (forbidden.some((re) => re.test(arg))) throw new Error(`validator docker run forbids argument '${arg}'`);
  }
}

function validateProgram(program: string, args: string[], caps: Set<ValidatorCapability>) {
  const base = path.basename(program);
  const readonly = new Set([
    "git", "rg", "grep", "ls", "cat", "head", "tail",
    "stat", "file", "sha256sum", "shasum", "diff", "cmp", "wc", "jq"
  ]);

  if (readonly.has(base)) {
    if (base === "git") requireReadonlyGit(args);
    return;
  }
  if (base === "docker") {
    if (!caps.has("docker_readonly")) throw new Error("docker_readonly capability was not granted");
    requireReadonlyDocker(args);
    return;
  }
  if (caps.has("focused_tests")) {
    requireTestCommand(program, args);
    return;
  }
  throw new Error(`validator program '${base}' is not allowed by granted capabilities`);
}

export function makeValidatorExecTool(repo: string, capabilities: ValidatorCapability[]) {
  const capSet = new Set(capabilities);
  return defineTool("validator_exec", {
    description: "Execute one bounded validation command without generic shell access. Supports read-only inspection, explicitly granted focused test runners, and safe read-only Docker inspection. No source edits, builds, deploys, service mutation, mounts, or privileged containers.",
    parameters: z.object({
      program: z.string().min(1),
      args: z.array(z.string()).default([]),
      cwd: z.string().optional().describe("Optional repo-relative cwd."),
      timeoutMs: z.number().int().min(1000).max(900000).default(120000),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ program, args, cwd, timeoutMs }) => {
      validateProgram(program, args, capSet);
      const runCwd = safeRepoCwd(repo, cwd);
      try {
        const { stdout, stderr } = await execFileAsync(program, args, {
          cwd: runCwd,
          encoding: "utf8",
          timeout: timeoutMs,
          maxBuffer: 16 * 1024 * 1024,
          env: {
            ...process.env,
            NO_COLOR: "1",
            PYTHONDONTWRITEBYTECODE: "1",
          },
        });
        return {
          ok: true,
          exitCode: 0,
          program,
          args,
          cwd: runCwd,
          stdout: clip(stdout),
          stderr: clip(stderr),
        };
      } catch (error: any) {
        return {
          ok: false,
          exitCode: typeof error?.code === "number" ? error.code : null,
          signal: error?.signal || null,
          timedOut: Boolean(error?.killed && error?.signal),
          program,
          args,
          cwd: runCwd,
          stdout: clip(error?.stdout),
          stderr: clip(error?.stderr || error?.message),
        };
      }
    },
  });
}

export const VALIDATOR_POLICY = `
You are a low-cost validation runner, not an implementer and not a broad code archaeologist.

Mission:
- Execute the smallest deterministic validation needed after a scout evidence pack.
- Verify runtime/image provenance, focused tests, or other bounded claims that require local commands.
- Return concrete pass/fail/unresolved evidence for the supervisor.

Hard safety:
- Never edit/create/delete/rename source or config files.
- Never commit/push/deploy/publish/install/update/rebuild images or packages.
- Never start/stop/restart existing services or touch persistent volumes.
- No generic shell tool is available.
- Use validator_exec only with the granted capabilities.
- Docker inspect requires a narrow --format selector so secrets/env are not dumped.
- Docker run, when available, is restricted to disposable --rm --network none --read-only containers with no mounts/devices/privileges and an explicit non-service entrypoint.
- If the requested validation requires a prohibited mutation, report it as an unresolved next step instead of bypassing the guard.

Efficiency:
- Treat the supplied EVIDENCE_PACK as prior discovery.
- Do not repeat broad code navigation.
- Batch related deterministic checks where the tool permits.
- Run only focused tests named by the task/acceptance criteria.
- Stop once the requested evidence is established.
- Do not use the SDK hard cap as a spending goal.

Final response format:
VALIDATION_PACK
1. Scope validated
2. Commands/checks executed
3. Pass/fail/unresolved results
4. Evidence boundaries
5. Whether implementation is justified
6. Recommended next action

End with EXACTLY ONE machine-readable line:
VALIDATION_DECISION: stop
VALIDATION_DECISION: writer
VALIDATION_DECISION: default
VALIDATION_DECISION: deep
VALIDATION_DECISION: user_decision

Use:
- stop: no further action currently justified;
- writer: validation is complete and only durable documentation remains;
- default: bounded normal implementation is justified;
- deep: genuinely hard implementation/debugging is justified;
- user_decision: material next-step choice requires the user.
`.trim();

export type ValidationDecision = "stop" | "writer" | "default" | "deep" | "user_decision" | "unknown";

export function parseValidationDecision(content: string): ValidationDecision {
  const matches = [...String(content).matchAll(/^VALIDATION_DECISION:\s*(stop|writer|default|deep|user_decision)\s*$/gim)];
  return matches.length ? matches.at(-1)![1].toLowerCase() as ValidationDecision : "unknown";
}
