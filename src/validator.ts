import { EVIDENCE_DISCIPLINE } from "./intelligence.js";
import { taskCaches, validatorToolchainCaches } from "./execstorage.js";
import { resolveCapabilities, type CapabilitySource } from "./capabilities.js";
import { enforceCommandPolicy, trustedProgram } from "./commandpolicy.js";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { protectedExec } from "./workerexec.js";
import { saveArtifact } from "./artifacts.js";
import { listWorkers } from "./state.js";

const execFileAsync = promisify(execFile);

export type ValidatorCapability = "readonly" | "focused_tests" | "docker_readonly";

function clip(value: unknown, max = 18000) {
  const text = String(value ?? "");
  return text.length <= max ? text : text.slice(0, max) + "\n...[validator output truncated; narrow the command]";
}

function sanitizeOutput(program: string, args: string[], value: unknown) {
  let text = String(value ?? "");
  if (path.basename(program) === "git" && args[0] === "remote") {
    text = text.replace(/(https?:\/\/)([^\s/@]+(?::[^\s/@]*)?)@/g, "$1***@");
  }
  return text;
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
  if (args.some(a => /^--(?:output|ext-diff|textconv|exec)(?:=|$)/.test(a))) throw new Error("validator Git forbids output/external execution options");
  const sub = args[0] || "";
  const simple = new Set(["status", "diff", "log", "show", "rev-parse", "ls-files", "rev-list", "ls-remote", "show-ref", "for-each-ref"]);
  if (simple.has(sub)) return;

  if (sub === "remote") {
    const rest = args.slice(1);
    if (!rest.length || (rest.length === 1 && rest[0] === "-v")) return;
    if (rest[0] === "get-url" && rest.slice(1).every((a) => a === "--all" || /^[A-Za-z0-9._-]+$/.test(a))) return;
    throw new Error("validator git remote allows only listing (-v) or get-url");
  }

  if (sub === "branch") {
    const rest = args.slice(1);
    const forbidden = rest.some((a) => /^(-[dDmMcfC]|--delete|--move|--copy|--force|--edit-description|--set-upstream-to|--unset-upstream)$/.test(a));
    if (forbidden) throw new Error("validator git branch forbids mutations");
    const hasReadMode = rest.length === 0 || rest.some((a) =>
      a === "-v" || a === "-vv" || a === "-a" || a === "--all" || a === "--list" || a === "--show-current" ||
      a === "--merged" || a === "--no-merged" || a.startsWith("--merged=") || a.startsWith("--no-merged=") ||
      a.startsWith("--contains=") || a.startsWith("--sort=") || a.startsWith("--format=")
    );
    const allowed = hasReadMode && rest.every((a) =>
      a === "-v" || a === "-vv" || a === "-a" || a === "--all" || a === "--list" || a === "--show-current" ||
      a === "--merged" || a === "--no-merged" || a.startsWith("--merged=") || a.startsWith("--no-merged=") ||
      a.startsWith("--contains=") || a.startsWith("--sort=") || a.startsWith("--format=") ||
      /^[A-Za-z0-9._\/-]+$/.test(a)
    );
    if (allowed) return;
    throw new Error("validator git branch requires an explicit read/list mode; creating or renaming branches is forbidden");
  }

  if (sub === "tag") {
    const rest = args.slice(1);
    if (rest.some((a) => /^(-[adsf]|--annotate|--delete|--sign|--force|--create-reflog|--cleanup|--message|--file)$/.test(a))) {
      throw new Error("validator git tag forbids create/delete/move/sign operations");
    }
    const listing = rest.length === 0 || rest.some((a) => a === "-l" || a === "--list" || a.startsWith("--sort=") || a.startsWith("--points-at=") || a.startsWith("--contains=") || a.startsWith("--merged=") || a.startsWith("--no-merged="));
    if (listing) return;
    throw new Error("validator git tag is limited to read-only listing/filtering");
  }

  throw new Error(`validator git subcommand '${sub}' is not read-only allowed`);
}

function requireCheckCommand(program: string, args: string[]) {
  const base = path.basename(program);
  if (base === "gofmt") {
    if (!args.includes("-d") || args.includes("-w")) throw new Error("validator gofmt requires -d and forbids -w");
    return;
  }
  if (base === "ruff") {
    if (args[0] === "check") {
      if (args.some((a) => a === "--fix" || a.startsWith("--fix="))) throw new Error("validator ruff check forbids --fix");
      return;
    }
    if (args[0] === "format" && args.includes("--check") && !args.includes("--write")) return;
    throw new Error("validator ruff allows 'check' without --fix or 'format --check'");
  }
  if (base === "make") {
    const allowedTargets = new Set(["format-check", "architecture-check", "workspace-check"]);
    const targets = args.filter((a) => !a.startsWith("-"));
    const flagsOk = args.filter((a) => a.startsWith("-")).every((a) => ["-s", "--silent", "--no-print-directory"].includes(a));
    if (!flagsOk || !targets.length || targets.some((t) => !allowedTargets.has(t))) {
      throw new Error("validator make allows only format-check, architecture-check, workspace-check (plus silent flags)");
    }
    return;
  }
  return false;
}

function requireTestCommand(program: string, args: string[]) {
  const base = path.basename(program);
  if (requireCheckCommand(program, args) !== false) return;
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

export function makeValidatorExecTool(repo: string, capabilities: ValidatorCapability[], workspace?: string, source?: CapabilitySource, sessionId?: string) {
  const capSet = new Set(capabilities);
  return defineTool("validator_exec", {
    description: "Run local shell/toolchain/tests/build/localhost in a disposable copy of the exact shadow candidate. evidenceArtifactId is the server PROCESS_RESULT; for generic hosts cite the exact check/exit code, not an unqualified suite-success claim. The real repo is absent. Git history is synthetic: HEAD^/HEAD~1 and original SHAs may not exist. Use git_inspect for original history and the supplied candidate change manifest for changed paths, not parent-commit guesses. Candidate source mutations invalidate publication evidence. No host Docker socket, credentials or direct remote network.",
    parameters: z.object({
      program: z.string().min(1),
      args: z.array(z.string()).default([]),
      cwd: z.string().optional().describe("Optional repo-relative cwd."),
      timeoutMs: z.number().int().min(1000).max(900000).default(120000),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ program, args, cwd, timeoutMs }) => {
      const current = await resolveCapabilities(source);
      if (path.basename(program) !== "git" && path.basename(program) !== "docker") enforceCommandPolicy(program, args, current);
      if (path.basename(program) === "docker" && (current.executionPolicy?.runTests === false || current.executionPolicy?.runBuild === false)) throw new Error("EXECUTION_POLICY_DENIED: opaque container execution under restricted policy");
      if(!current.sandboxMode)validateProgram(program, args, capSet);
      if(current.sandboxMode&&path.basename(program)==="docker")throw new Error("POLICY_DENIAL: host Docker socket is outside shadow; use boundary_request");
      const runCwd = safeRepoCwd(repo, cwd);
      try {
        const protectedResult = path.basename(program) !== "docker" ? await protectedExec(repo, program, args, cwd || ".", timeoutMs, async () => {
          const fresh = await resolveCapabilities(source);
          return { ...fresh, cacheMounts:validatorToolchainCaches(workspace,fresh.cacheRepo??repo,fresh.taskId,fresh.executionPolicy?.caches,cwd||".",repo), writeScope: { exactPaths: [], allowedDirectories: [], allowCreate: false, allowDelete: false }, internalReadonlyGit: path.basename(program) === "git" };
        }) : null;
        const dockerProgram = path.basename(program) === "docker" ? trustedProgram(program,repo) : program;
        if (path.basename(program) === "docker" && path.basename(dockerProgram) !== "docker") throw new Error("EXECUTION_POLICY_DENIED: Docker entry point identity mismatch");
        const { stdout, stderr } = protectedResult || await execFileAsync(dockerProgram, args, {
          cwd: runCwd,
          encoding: "utf8",
          timeout: timeoutMs,
          maxBuffer: 16 * 1024 * 1024,
          env: {
            PATH: "/usr/local/bin:/usr/bin:/bin",
            HOME: "/nonexistent",
            NO_COLOR: "1",
            PYTHONDONTWRITEBYTECODE: "1",
          },
        });
        const currentSessionId=sessionId??(await listWorkers(workspace)).filter(w=>w.taskId===current.taskId&&w.role==='validator'&&w.status==='running').sort((a,b)=>String(a.updatedAt).localeCompare(String(b.updatedAt))).at(-1)?.sessionId??null;
        const artifact = await saveArtifact(workspace, "VALIDATOR_OUTPUT", { program, args, cwd:runCwd, ok:!protectedResult || protectedResult.exitCode===0, exitCode:protectedResult?.exitCode??0, timedOut:protectedResult?.timedOut??false, outputIncomplete:protectedResult?.outputIncomplete??false, stdout: sanitizeOutput(program, args, stdout), stderr: sanitizeOutput(program, args, stderr) }, { repo, taskId:current.taskId, sessionId:currentSessionId, requirementVersion:current.requirementVersion });
        return {
          ok: !protectedResult || protectedResult.exitCode === 0,
          exitCode: protectedResult?.exitCode ?? 0,
          ...((protectedResult?.exitCode??0)!==0?{errorClass:"PRODUCT_COMMAND_FAILURE"}:{}),
          outputIncomplete:protectedResult?.outputIncomplete??false,
          artifactId: artifact.artifactId,
          timedOut: protectedResult?.timedOut ?? false,
          program,
          args,
          cwd: runCwd,
          stdout: clip(sanitizeOutput(program, args, stdout), 3000),
          stderr: clip(sanitizeOutput(program, args, stderr), 2000),
        };
      } catch (error: any) {
        const exitCode = typeof error?.code === "number" ? error.code : null;
        if (exitCode == null) throw error;
        return {
          ok: false,
          exitCode,
          signal: error?.signal || null,
          timedOut: Boolean(error?.killed && error?.signal),
          program,
          args,
          cwd: runCwd,
          stdout: sanitizeOutput(program, args, error?.stdout),
          stderr: sanitizeOutput(program, args, error?.stderr || error?.message),
        };
      }
    },
  });
}

export const VALIDATOR_POLICY = `
${EVIDENCE_DISCIPLINE}

You are a low-cost validation runner, not an implementer and not a broad code archaeologist.

Mission:
- Execute the smallest deterministic validation needed after a scout evidence pack.
- Verify runtime/image provenance, focused tests, or other bounded claims that require local commands.
- Return concrete pass/fail/unresolved evidence for the supervisor.

Hard safety:
- Never edit/create/delete/rename source or config files.
- Never push/deploy/publish or access host sockets/credentials. Tests/builds/local servers run in the disposable candidate copy; generated outputs are private.
- Never start/stop/restart existing services or touch persistent volumes.
- validator_exec accepts shell and local toolchain commands inside the disposable candidate namespace. Start temporary localhost services there and stop them before the command exits.
- Use validator_exec only with the granted capabilities.
- The disposable candidate has synthetic Git history. HEAD^/HEAD~1 may not exist; never assume a parent commit to compare candidate changes. Read the supplied change manifest/PATCH_DIFF for that. Host commit IDs are NOT present there: use git_inspect for original-repository history only. Its results do not prove the candidate passes tests. Never run host-SHA comparisons via validator_exec.
- Do not add unrelated Git/history checks after the requested candidate checks pass.
- SOURCE_INSPECTION is tied to an exact sourceHash. artifact_read blocks stale source text by default: reread the current candidate with repo_read. historical=true requires historicalReason and serves debugging only. Never cite historical source inspections in current FINAL criteria, whether pass or fail. Failed PROCESS_RESULT receipts remain valid historical reproduction evidence, not current success proof.
- Docker inspect requires a narrow --format selector so secrets/env are not dumped.
- Docker run, when available, is restricted to disposable --rm --network none --read-only containers with no mounts/devices/privileges and an explicit non-service entrypoint.
- If the requested validation requires a prohibited mutation, report it as an unresolved next step instead of bypassing the guard.

Negative-claim contract:
- Absence claims such as "tag does not exist", "image does not exist", "file does not exist", or "ref does not exist" require TWO independent read-only checks before reporting FAIL.
- Examples: exact inspect + inventory listing; rev-parse/show-ref + tag listing; stat/ls-files + directory listing; local ref + ls-remote for remote claims.
- If the second check cannot be executed, report the claim as UNRESOLVED, not FAIL.
- If the two checks disagree, explicitly report the discrepancy and perform one narrow reconciliation check. Never promote the first negative lookup into a final failure by itself.

Efficiency:
- Treat the supplied EVIDENCE_PACK as prior discovery.
- Do not repeat broad code navigation.
- For PNG/JPEG/WebP references use repo_read(operation="image",path=...). This returns actual visual input. Do not substitute ASCII art, file metadata or sampled pixels for image inspection.
- Batch related deterministic checks where the tool permits. Each MANDATORY SOURCE CHECK needs its own validator_exec call with the exact supplied program, args and cwd. A shell wrapper chaining that check with && does not provide its individual command receipt and cannot certify the candidate. Copy those mandatory calls directly; use shell chains only for additional checks.
- Run only focused tests named by the task/acceptance criteria.
- For a Bash/Node/Python/custom-script check with executionFamily=host or generic, cite evidenceArtifactId and the exact command/exit code and check scope in the final report. Say "The browser oracle completed with exitCode=0" rather than an unqualified "tests passed" or "build passed"; command evidence and FINAL coverage are distinct. Do not quote generic command stdout as an unqualified suite-success assertion, and do not rerun a successful check just to change report wording.
- Follow the task-specific DECLARED CHECK REPORTING eligibility supplied below. A mandatory check or a command mentioned in prose is not automatically a durable argv declaration. Only an eligible command with a current successful PROCESS_RESULT at cwd="." supports the standalone format Declared check \`exact eligible command\` passed (ART-actual-handle). Include the final period. Otherwise report command/exitCode/PROCESS_RESULT/scope without that format. Never modify acceptance criteria to enable a reporting format, and never infer broader tests/build success from a command exit code.
- Stop once the requested evidence is established.
- Do not use the SDK hard cap as a spending goal.

V4.5.3 post-implementation repair routing:
- A current global PLAN may still contain a premium/default remainder. Do NOT invalidate or re-plan that global architecture merely because Validator finds a NEW localized defect in code just produced by default/Sonnet.
- If the observed defect is localized=true AND rootCauseKnown=true, route it directly as VALIDATION_DECISION: cheap with recommendedProfile=cheap, even when the surrounding PLAN remains default_required.
- Typical examples: argv secret exposure in one launcher symbol, missing readiness/fail-closed check, fixture/auth mistake, a bounded regression, or one concrete composition defect.
- premium_probe is NOT justified for a localized/root-known repair. It is only for a genuinely broad/non-localized architecture/security decomposition question whose cause/boundary is still unresolved.
- After the cheap FIX_PACK is applied, revalidate the same focused evidence. The global PLAN may then resume from its remaining prep/default work.

Final response format:
VALIDATION_PACK
1. Scope validated
2. Commands/checks executed
3. Pass/fail/unresolved results
4. Evidence boundaries
5. Whether implementation is justified
6. Recommended next action

When the prompt says FINAL VALIDATION, additionally cover EVERY numbered task acceptance criterion exactly once and include ONE minified JSON line before the routing decision:
Final coverage must also include requirements:[{requirementId,status,evidence,reason?,deferralAuthority?}] for every active authoritative RequirementItem. Deferred criteria/requirements need an object deferralAuthority: {"type":"USER_DECISION","decisionId":"DEC-..."}, {"type":"EXTERNAL_BLOCKER","evidenceId":"ART-..."}, or {"type":"TASK_SPLIT","successorTaskId":"TASK-..."}, referencing existing durable authority. A prose BLOCKER_PACK_JSON or lack of work_publish tools is not deferral authority. If a criterion depends on this task already being finalized, report the circular contract explicitly; do not invent a PASS or deferral.
FINAL_COVERAGE_JSON: {"requirementVersion":N,"criteria":[{"index":1,"status":"pass|deferred|fail","evidence":"concrete evidence","reason":"required for deferred/fail"}],"requirements":[{"requirementId":"exact active ID from task capsule","status":"pass|deferred|fail","evidence":"concrete evidence"}]}
Rules:
- index is 1-based and must match every current acceptance criterion exactly once;
- PASS requires concrete evidence;
- DEFERRED requires a non-empty reason explaining the explicit boundary/dependency;
- FAIL requires evidence/reason and prevents task completion;
- do not silently omit a criterion or treat a narrow final check as coverage of unrelated criteria.

When implementation is justified, emit ONE minified machine-readable failure line before the routing decision:
VALIDATION_FAILURE_JSON: {"classification":"production_regression|test_regression|fixture|infra|stale_expectation|contract|unknown","localized":true,"rootCauseKnown":true,"scopeShape":"localized|broad_decomposable|non_decomposable","fingerprint":"stable-short-description","criterionKeys":["criterion-4"],"targetSymbols":["file:symbol"],"failingChecks":["exact check/test"],"expected":"brief expected behavior","actual":"brief observed behavior","recommendedProfile":"cheap|decompose|premium_probe|default|deep","testHarness":{"reproCommands":["exact focused command"],"fixtureRequirements":["bearer token required"],"knownInvariants":["behavior that already passed"],"doNotChange":["security/contract invariant"],"expectedIntermediateBehavior":["observable step"],"suggestedTestSeam":"injected seam/hook or empty string"}}
Rules:
- Emit this line only when implementation is justified.
- classification must describe the concrete failure, not the model or worker.
- fingerprint must remain stable across retries of the same root cause so the orchestrator can measure rework.
- failure JSON also includes errorSignature (normalized failing error, no timestamps), progress (none|partial|new-root-cause|criterion-closed), rootCause (concrete diagnosis when new-root-cause). Cosmetic error changes are not progress.
- criterionKeys should name the durable acceptance criterion(s) or stable sub-goal affected so repair-chain telemetry can distinguish progress from looping.
- localized=true only when the failing file/symbol/fixture is sufficiently identified to implement without another broad Scout pass.
- rootCauseKnown=true only when evidence establishes the cause rather than a symptom.
- scopeShape=localized for one bounded correction; broad_decomposable when the cause is known but spans separable independently verifiable slices; non_decomposable only when the semantic change cannot safely be split.
- For test/fixture/composition failures, populate testHarness with the exact focused reproduction, fixture preconditions, already-established invariants, do-not-change constraints, expected intermediate behavior, and preferred test seam. Use empty arrays/string only when genuinely not applicable.
- recommendedProfile=cheap for a narrow evidence-backed fix, INCLUDING a localized/root-known defect introduced by a prior default/Sonnet lane; decompose for broad known-cause work that can be split into cheap slices; premium_probe only when a genuinely broad/non-localized architecture/security boundary is still unresolved; default only when a concrete non-decomposable implementation remainder is already evidence-ready; deep only for genuinely hard debugging/architecture.

When VALIDATION_DECISION is decompose, also emit ONE minified line before the routing decision:
VALIDATION_DECOMPOSITION_JSON: {"reason":"why breadth can be split without premium implementation","slices":[{"key":"stable-short-key","goal":"bounded implementation goal","allowedPaths":["repo-relative path"],"targetSymbols":["file:symbol"],"acceptanceCriteria":["deterministic criterion"],"recommendedProfile":"cheap"}],"premiumSlice":null}
Rules:
- decompose requires at least one independently verifiable cheap slice;
- each slice must be bounded enough for one cheap worker turn/rollover;
- do not hide a premium implementation inside a "cheap" slice;
- premiumSlice is reserved for a clearly identified non-decomposable remainder and otherwise null. If a premium architectural plan is needed before deciding, use premium_probe instead of decompose.

End with EXACTLY ONE machine-readable line:
VALIDATION_STOP_JSON: {"kind":"stop_repairing_current_slice|stop_task|stop_pending_user_decision|stop_no_change_needed","planId":"PLAN-* when slice-local","sliceKey":"exact validated slice key"}
VALIDATION_DECISION: stop
VALIDATION_DECISION: writer
VALIDATION_DECISION: cheap
VALIDATION_DECISION: decompose
VALIDATION_DECISION: premium_probe
VALIDATION_DECISION: default
VALIDATION_DECISION: deep
VALIDATION_DECISION: user_decision

Use:
- stop: no further action currently justified;
- A fresh observed nonzero reproduction within the user's explicitly requested bounded repair is not stop_task merely because you have not yet established the source-level cause. If the affected component and read-only investigation boundary are localized, route cheap for that bounded investigation/repair, mark rootCauseKnown=false unless source evidence establishes it, and require DEBUG_PACK before edits. Do not simultaneously recommend inspecting/fixing that component and emit stop_task. A real unresolved scope, authority or architecture decision remains blocking; this rule never overrides one.
- writer: validation is complete and only durable documentation remains;
- cheap: a localized evidence-backed correction is justified and should go directly to cheap implementation without another Scout pass;
- decompose: the cause is known and broad, but work should be split into bounded cheap slices before any premium implementation;
- premium_probe: use bounded read-only premium planning only for a broad/non-localized unresolved architecture/security boundary; never use it to re-plan a localized root-known post-default defect;
- default: a concrete evidence-ready non-decomposable implementation remains after bounded cheap/decomposition work; localized defects in a default result still route back to cheap;
- deep: genuinely hard implementation/debugging is justified;
- user_decision: material next-step choice requires the user.
`.trim();

export type ValidationDecision = "stop" | "writer" | "cheap" | "decompose" | "premium_probe" | "default" | "deep" | "user_decision" | "unknown";

export type ValidationTestHarness = {
  reproCommands: string[];
  fixtureRequirements: string[];
  knownInvariants: string[];
  doNotChange: string[];
  expectedIntermediateBehavior: string[];
  suggestedTestSeam: string;
};

export type ValidationFailure = {
  classification: "production_regression" | "test_regression" | "fixture" | "infra" | "stale_expectation" | "contract" | "edit" | "unknown";
  localized: boolean;
  rootCauseKnown: boolean;
  scopeShape: "localized" | "broad_decomposable" | "non_decomposable";
  progress?: "none" | "partial" | "new-root-cause" | "criterion-closed";
  errorSignature?: string;
  rootCause?: string;
  fingerprint: string;
  criterionKeys: string[];
  targetSymbols: string[];
  failingChecks: string[];
  expected: string;
  actual: string;
  recommendedProfile: "cheap" | "decompose" | "premium_probe" | "default" | "deep";
  testHarness: ValidationTestHarness | null;
};

export type ValidationDecomposition = {
  reason: string;
  slices: Array<{
    key: string;
    goal: string;
    allowedPaths: string[];
    targetSymbols: string[];
    acceptanceCriteria: string[];
    recommendedProfile: "cheap";
  }>;
  premiumSlice: Record<string, unknown> | null;
};

export function parseValidationDecision(content: string): ValidationDecision {
  const matches = [...String(content).matchAll(/^VALIDATION_DECISION:\s*(stop|writer|cheap|decompose|premium_probe|default|deep|user_decision)\s*$/gim)];
  return matches.length ? matches.at(-1)![1].toLowerCase() as ValidationDecision : "unknown";
}

export function parseValidationFailure(content: string): ValidationFailure | null {
  const match = String(content).match(/^VALIDATION_FAILURE_JSON:\s*(\{.*\})\s*$/m);
  if (!match) return null;
  try {
    const value = JSON.parse(match[1]);
    const classification = String(value?.classification || "").toLowerCase();
    const recommendedProfile = String(value?.recommendedProfile || "").toLowerCase();
    const scopeShape = String(value?.scopeShape || (value?.localized === true ? "localized" : "broad_decomposable")).toLowerCase();
    const allowedClassifications = new Set(["production_regression", "test_regression", "fixture", "infra", "stale_expectation", "contract", "edit", "unknown"]);
    if (!allowedClassifications.has(classification)) return null;
    if (!["cheap", "decompose", "premium_probe", "default", "deep"].includes(recommendedProfile)) return null;
    if (!["localized", "broad_decomposable", "non_decomposable"].includes(scopeShape)) return null;
    const fingerprint = String(value?.fingerprint || "").trim();
    if (!fingerprint) return null;
    const toStrings = (input: unknown, max = 24) => Array.isArray(input)
      ? input.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, max)
      : [];
    const harnessRaw = value?.testHarness;
    const testHarness = harnessRaw && typeof harnessRaw === "object"
      ? {
          reproCommands: toStrings(harnessRaw.reproCommands),
          fixtureRequirements: toStrings(harnessRaw.fixtureRequirements),
          knownInvariants: toStrings(harnessRaw.knownInvariants),
          doNotChange: toStrings(harnessRaw.doNotChange),
          expectedIntermediateBehavior: toStrings(harnessRaw.expectedIntermediateBehavior),
          suggestedTestSeam: String(harnessRaw.suggestedTestSeam || "").trim().slice(0, 1200),
        }
      : null;
    return {
      classification: classification as ValidationFailure["classification"],
      localized: value?.localized === true,
      rootCauseKnown: value?.rootCauseKnown === true,
      scopeShape: scopeShape as ValidationFailure["scopeShape"],
      progress: ["none", "partial", "new-root-cause", "criterion-closed"].includes(value.progress) ? value.progress : "none",
      errorSignature: String(value.errorSignature || value.actual || ""),
      rootCause: typeof value.rootCause === "string" ? value.rootCause : undefined,
      fingerprint,
      criterionKeys: toStrings(value?.criterionKeys, 16),
      targetSymbols: toStrings(value?.targetSymbols, 16),
      failingChecks: toStrings(value?.failingChecks, 16),
      expected: String(value?.expected || "").trim().slice(0, 1200),
      actual: String(value?.actual || "").trim().slice(0, 1200),
      recommendedProfile: recommendedProfile as ValidationFailure["recommendedProfile"],
      testHarness,
    };
  } catch {
    return null;
  }
}

export function parseValidationDecomposition(content: string): ValidationDecomposition | null {
  const match = String(content).match(/^VALIDATION_DECOMPOSITION_JSON:\s*(\{.*\})\s*$/m);
  if (!match) return null;
  try {
    const value = JSON.parse(match[1]);
    const reason = String(value?.reason || "").trim();
    if (!reason || !Array.isArray(value?.slices) || !value.slices.length) return null;
    const strings = (input: unknown, max = 24) => Array.isArray(input)
      ? input.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, max)
      : [];
    const slices = value.slices.slice(0, 12).map((item: any) => ({
      key: String(item?.key || "").trim().slice(0, 120),
      goal: String(item?.goal || "").trim().slice(0, 1600),
      allowedPaths: strings(item?.allowedPaths),
      targetSymbols: strings(item?.targetSymbols),
      acceptanceCriteria: strings(item?.acceptanceCriteria),
      recommendedProfile: "cheap" as const,
    })).filter((item: any) => item.key && item.goal && item.acceptanceCriteria.length);
    if (!slices.length) return null;
    const premiumSlice = value?.premiumSlice && typeof value.premiumSlice === "object"
      ? value.premiumSlice as Record<string, unknown>
      : null;
    return { reason, slices, premiumSlice };
  } catch {
    return null;
  }
}


export type FinalCriterionCoverage = {
  index: number;
  status: "pass" | "deferred" | "fail";
  evidence: string;
  reason?: string | null;
  deferralAuthority?: import("./intelligence.js").DeferralAuthority;
};

export type FinalCoverage = {
  requirementVersion: number;
  criteria: FinalCriterionCoverage[];
  requirements?: Array<{requirementId:string;status:"pass"|"deferred"|"fail";evidence:string;reason?:string;deferralAuthority?:import("./intelligence.js").DeferralAuthority}>;
};

export function parseFinalCoverage(content: string): FinalCoverage | null {
  const match = String(content).match(/^FINAL_COVERAGE_JSON:\s*(\{.*\})\s*$/m);
  if (!match) return null;
  try {
    const value = JSON.parse(match[1]);
    if (!Number.isInteger(value?.requirementVersion) || !Array.isArray(value?.criteria)) return null;
    const criteria = value.criteria.map((item: any) => ({
      deferralAuthority:item?.deferralAuthority,
      index: Number(item?.index),
      status: String(item?.status || "").toLowerCase(),
      evidence: String(item?.evidence || "").trim(),
      reason: item?.reason == null ? null : String(item.reason).trim(),
    }));
    if (criteria.some((item: any) => !Number.isInteger(item.index) || item.index < 1 || !["pass", "deferred", "fail"].includes(item.status) || !item.evidence)) return null;
    if (criteria.some((item: any) => item.status !== "pass" && !item.reason)) return null;
    return { requirementVersion: value.requirementVersion, criteria, requirements: value.requirements } as FinalCoverage;
  } catch {
    return null;
  }
}
