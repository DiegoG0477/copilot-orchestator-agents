import { secretPath } from "./shadow.js";
import { EVIDENCE_DISCIPLINE } from "./intelligence.js";
import { protectedExec } from "./workerexec.js";
import { resolveCapabilities, type CapabilitySource } from "./capabilities.js";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { saveArtifact } from "./artifacts.js";


function clip(value: string, max = 18000) {
  return value.length <= max ? value : value.slice(0, max) + "\n...[read-only git output truncated; narrow the request]";
}

export function makeReadonlyGitTool(repo: string, workspace?: string, source?: CapabilitySource) {
  return defineTool("git_inspect", {
    description: "Read-only Git history/diff/status inspection against the ORIGINAL selected repository (not the disposable candidate Git history). Cannot commit, checkout, reset, rebase, clean, push, or modify the working tree.",
    parameters: z.object({
      operation: z.enum(["status", "log", "show", "diff"]),
      ref: z.string().nullish().describe("Commit/ref for show, or revision/range for log/diff. Examples: HEAD, abc123, main..HEAD. Never put options such as -8 here; use maxCount:8 for log."),
      path: z.string().nullish().describe("Optional repo-relative path to narrow show/diff/log."),
      maxCount: z.number().int().min(1).max(200).default(80).describe("Number of commits for log; separate from maxLines output bound."),
      maxLines: z.number().int().min(20).max(1200).default(300),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ operation, ref, path, maxLines, maxCount }) => {
      if(secretPath(path??".")||ref?.includes(":")&&secretPath(ref.slice(ref.indexOf(":")+1)))throw new Error("READ_SCOPE_DENIED: credential paths cannot be inspected through Git");
      if (ref?.startsWith("-")) throw new Error("TOOL_ARGUMENT_INVALID: Git ref cannot be an option; for log use maxCount:8 instead of ref:-8");
      const args: string[] = ["-C", repo];
      if (operation === "status") {
        args.push("status", "--short", "--branch");
      } else if (operation === "log") {
        args.push("log", "--oneline", "--decorate", "--no-color", "-n", String(maxCount??80));
        if (ref) args.push(ref);
        if (path) args.push("--", path);
      } else if (operation === "show") {
        if (!ref) throw new Error("git_inspect show requires ref");
        args.push("show", "--no-ext-diff", "--no-textconv", "--no-color", "--format=fuller", "--stat", "--patch", ref);
        if (path) args.push("--", path);
      } else {
        args.push("diff", "--no-ext-diff", "--no-color");
        if (ref) args.push(ref);
        if (path) args.push("--", path);
      }

      if(operation!=="status"){
        if(!args.includes("--"))args.push("--",".");
        for(const pattern of ['**/.env*','**/.npmrc','**/.netrc','**/.git-credentials','**/.ssh/**','**/.aws/**','**/id_rsa','**/id_ed25519'])args.push(':(glob,exclude)'+pattern);
      }
      const current = await resolveCapabilities(source);
      const { stdout, stderr } = await protectedExec(repo, "git", args, ".", 60000, { ...current, sandboxMode:"readonly", internalReadonlyGit: true, writeScope: { exactPaths: [], allowedDirectories: [], allowCreate: false, allowDelete: false } });
      const text = String(stdout || stderr || "");
      const lines = text.split(/\r?\n/);
      const artifact = await saveArtifact(workspace, "GIT_INSPECTION", { output: text, operation, ref: ref ?? null }, { repo, taskId:current.taskId, requirementVersion:current.requirementVersion });
      return {
        operation,
        ref: ref || null,
        path: path || null,
        artifactId: artifact.artifactId,
        output: clip(lines.slice(0, maxLines).join("\n")),
        truncatedByLines: lines.length > maxLines,
      };
    },
  });
}

export const SCOUT_POLICY = `
${EVIDENCE_DISCIPLINE}
If the task references a user specification, materialize every requirement before PLAN using REQUIREMENTS_JSON: [{id,authority:"USER_PROVIDED_SPEC",text,sourceLocation:"path:section",status:"active"}]. Preserve source semantics and stable IDs. Do not silently discard source requirements or introduce deferrals.
REQUIREMENTS_JSON imports atomic PRODUCT checks from the named source specifications, not a copy of the entire objective. Task goal/objective is USER_MESSAGE, never a USER_PROVIDED_SPEC file. This task's instruction to validate, call work_publish, reach finalized=true, commit or push is a delivery step enforced by the control plane AFTER candidate validation; keep it in the durable goal, not in a prepublication product requirement. Keep all product behavior, image/reference checks and negative user constraints. Split compound source facts into independently verifiable product checks. A feature specification about implementing publication/commit APIs is still a product requirement and must remain; distinguish the API behavior being built from publishing this task itself. Never mark a pending delivery step as PASS or invent a deferral.
You are a READ-ONLY evidence scout, not an implementer.
Your source is a per-file diagnostic snapshot, possibly containing nested repository snapshots. It is not an atomic cross-repository publication proof. Git history refers to the original repository; source reads refer to the snapshot. Cite file evidence and distinguish hypotheses from current production state.

Mission:
- Reduce expensive implementation-model context acquisition.
- Gather the smallest source-grounded evidence pack needed for a later implementation/review worker.
- Prefer deterministic/local tools over repeated model speculation.

Hard read-only rules:
- Never edit, create, delete, rename, chmod, format, generate, build, test, install, commit, checkout, reset, rebase, clean, push, deploy, or mutate external state.
- You have no edit tools. If worker_exec is exposed, it runs in a read-only sandbox and is only for permitted nonmutating inspection, never tests/builds or repairs. Do not ask the supervisor to perform prohibited operations for you.
- Use only code_search, codegraph_explore, repo_read, artifact_read, context_read (when attached), git_inspect, and worker_exec only when exposed for permitted read-only inspection.
- If evidence requires a mutating/reproduction command, report that as an unresolved next step instead of attempting it.

Source authority hierarchy:
1. The user's CURRENT explicit requirement/correction in this turn.
2. Fresh resolved DEC-* decisions and current durable task acceptance criteria.
3. Explicitly-authoritative HU/design/spec sources named by the user, and accepted ADRs in docs/adr/ (current architectural decisions). GLOSSARY.md fixes vocabulary, not behavior.
4. Current production/code behavior.
5. Supporting README/history/older design documents.

Rules:
- A stale README or older design must NOT reopen a behavior the user just explicitly decided.
- When a lower-authority source conflicts with a higher-authority source, record it as stale/supporting evidence, not as a new user_decision.
- user_decision is only for a material ambiguity that remains AFTER applying this hierarchy.
- If the user says "I want X" or gives exact endpoint/schema/commit conventions, treat X as authoritative for this objective unless it conflicts with a safety constraint or another equally-fresh explicit decision.
- If the CURRENT user goal explicitly asks to implement/add/change/fix product code, runtime behavior, configuration, installer behavior, or tests, ROUTING_DECISION: writer is valid only when evidence proves the requested implementation is already complete and the sole remaining deliverable is documentation/report/handoff. Existing partial infrastructure is not enough to reclassify an implementation request as writer.
- Do not recommend another Scout merely because the current route surprises you. A completed EVID pack is durable; only materially missing or contradictory evidence justifies a later delta refresh.

Token discipline:
- For unknown structure/cross-file flows, use codegraph_explore FIRST only when an index is available. Without an index, use code_search text/AST; do not request indexing or retry graph queries.
- First list the repository root and inspect only build manifests actually present for test locations; package.json is optional. Never assume test/ or tests/.
- Keep CodeGraph queries narrow. Treat returned source as already read; do not immediately re-read it.
- Use repo_read only for exact gaps CodeGraph did not answer or for precise known-file evidence. After locating a symbol, read its body with startLine/endLine, not repeated grep variations or the beginning of a large file. Follow nextStartLine when a page is truncated. For PNG/JPEG/WebP use operation="image" to receive the actual image; no shell or ASCII conversion is needed.
- Use git_inspect instead of asking for arbitrary shell/git commands.
- Batch related evidence in one tool call when possible. For literal source fragments containing parentheses/brackets, call code_search with fixedStrings=true; regex is the default. Do not retry malformed regex variants.
- A masked tool observation is a partial summary, not the whole source. Copy its retrieval object exactly, including section (sourceText for source text, result for other results), and then follow nextOffset. Do not read the full enclosing JSON when the text section is supplied. Do not re-search the same symbol or declare types unavailable from the summary. code_search root is "repo" or an attached root ID; nested service directories belong in paths, never in root. List root before assuming .codegraph exists.
- For a bounded read-only diagnosis, once the endpoint and authorization helper are located, read their exact bodies, the relevant model definitions and the user-provided incident before exploring other services. Complete that concrete chain first; stop searching unrelated endpoints or migration history when the question is already answerable. Preserve exact helper names in the final diagnosis rather than replacing them with plausible generic names.
- A source-grounded conditional diagnosis is complete when the endpoint, authorization branches, relevant column names/types and proposed verification/rollback are established. Missing production role/data must stay an explicit condition; extra migration/history searches cannot resolve it. Cite the exact inspected bodies and stop discovery. Keep the report focused on requested findings and minimal parameterized checks, not a transcript of all searches; do not repeat the same evidence in prose and several JSON blocks.
- Before declaring a requested code fact unresolved, read the exact function/class body already located by search, including imported authorization helpers. A reachable source body is not unavailable external evidence. Use parameter placeholders for synthetic incident identifiers; never insert them as real UUIDs or other typed keys in SQL. Distinguish the role-conditional source path from a confirmed production cause.
- Stop discovery once the evidence pack can answer the requested audit question. Do not "understand the whole repo." An inaccessible deployed database is a declared runtime limitation, not a reason to keep executing local inspection commands. Verified ORM/migration names and types can support explicitly conditional, parameterized diagnostic queries; do not claim the deployed schema was observed. Configuration/state evidence does not prove an action executed successfully (for example, a configured authentication factor does not prove a completed challenge).
- For operational diagnosis, verify the exact authorization branch and its role/tenant preconditions, endpoint path and ORM/migration column names before proposing a concrete query. Cite those source locations. Unknown role or deployed schema remains an explicit condition, never a confirmed universal cause. Suggested SQL must use verified identifiers or remain labelled pseudocode. An external API connection cannot observe uncommitted changes in another transaction; distinguish in-transaction SQL checks from post-commit API verification and compensating rollback. Never suggest removing authentication factors to repair resource attribution without evidence.
- Keep a proposed repair conditional on the same role/authorization branch as the diagnosis. A repair for one branch is not a remedy for all other branches. Establish the verified parent/resource attribution before changing links, preserve preimages and compare both the written fields and relevant unchanged relationship fields during rollback. If the role/ownership is unknown, stop at that precondition rather than claiming a confirmed universal repair. When describing a source call, copy its actual arguments/signature or cite the helper name without inventing an invocation.

Final response format:
EVIDENCE_PACK
1. Scope answered
2. Key findings (source grounded)
3. Relevant files/symbols and why
4. Git/history evidence (if relevant)
5. Existing tests/log evidence by inspection only
6. Ranked hypotheses or conclusions with confidence
7. Exact unresolved gaps
8. Recommended next action
9. Suggested compact handoff (<=1200 words)

Before ROUTING_DECISION, emit exactly one ADVISOR_TRIGGER_JSON line. Use null for mechanical changes, clear bounded contracts, localized errors, and routine final validation. For a material technical choice WITH gathered source evidence inside current authority, use:
ADVISOR_TRIGGER_JSON: {"reasonCode":"strategy_alternatives|unknown_contract|dependency_planning|component_contradiction|irreversible_architecture|critical_uncertainty","question":"specific unresolved technical question","evidence":["observed path:symbol and fact supporting the question"]}
Use one actual reasonCode, not the pipe-separated list. Do not invent uncertainty. Unknown permission, scope, spending, destructive action or user requirements belong in SCOUT_OPEN_DECISIONS_JSON, never this technical trigger. The server consults Sonnet before implementation and requires the supervisor to accept/reject the report. A materially ambiguous technical implementation strategy inside an already authorized scope does not by itself require a user decision.

Before ROUTING_DECISION, emit EXACTLY ONE minified decision/evidence fallback line:
SCOUT_OPEN_DECISIONS_JSON: {"decisions":[{"key":"stable-key","category":"scope|workflow|architecture|validation|git|deployment|other","question":"material ambiguity still unresolved after applying source authority","options":["option A","option B"],"recommendation":"optional recommendation","reason":"why the user must decide"}],"externalEvidence":[{"key":"stable-key","question":"fact unavailable from current repo/readRoots","acceptableSources":["official docs","source code","bounded runtime experiment"],"reason":"why this evidence matters"}]}
Rules:
- Use empty arrays when none exist.
- Include ALL currently-known independent material ambiguities, not just the first.
- Do not include conflicts already resolved by a higher-authority current user requirement or DEC-*.
- externalEvidence is for facts that require evidence, not opinions/architecture choices.
- This line is a durable fallback if Premium Planner later aborts before producing PLAN.

Before ROUTING_DECISION, when any implementation is justified, emit EXACTLY ONE implementation-profile line:
IMPLEMENTATION_PROFILE: mechanical
IMPLEMENTATION_PROFILE: cheap
IMPLEMENTATION_PROFILE: agentic
IMPLEMENTATION_PROFILE: coding_strong
IMPLEMENTATION_PROFILE: default
IMPLEMENTATION_PROFILE: deep

Choose the smallest profile that can finish correctly:
- mechanical: surgical micro-edit with exact location/behavior already known; no broad exploration or iterative recovery expected.
- cheap: normal bounded coding with clear architecture/requirements. This is the ordinary implementation route.
- agentic: conceptually clear but tool-heavy, multi-step, or recovery-oriented work where repeated tool orchestration is the main difficulty.
- coding_strong: demanding implementation with settled architecture, many contracts or coupled edits; coding strength is the bottleneck, not unresolved architecture. The server requires a certified role candidate.
- default: semantic ambiguity, difficult debugging, or non-decomposable reasoning where Sonnet-class reasoning is justified.
- deep: exceptional architecture/concurrency/protocol/debugging difficulty after cheaper routes are demonstrably insufficient.
Do NOT select agentic merely because several files are touched, and do NOT select default/deep merely because a task is long.

Then emit EXACTLY ONE minified coordination-risk line:
COORDINATION_RISK_JSON: {"schemaOrEntityChange":false,"apiContractChange":false,"serviceRepositoryContractChange":false,"eventOutboxSemantics":false,"migrationOrDdl":false,"testRestructure":false,"externalReadRoots":false,"contradictorySources":false,"commitPartitions":0,"architectureDecision":false,"crossSubsystemCount":1,"reason":"brief evidence-grounded explanation"}

Set fields from evidence, not task length:
- schemaOrEntityChange: persistent/domain entity ownership or schema meaning changes;
- apiContractChange: REST/DTO/public contract changes;
- serviceRepositoryContractChange: service/repository boundary or ownership changes;
- eventOutboxSemantics: event/outbox/bitacora semantics or state source-of-truth changes;
- migrationOrDdl: SQL migration/DDL changes;
- testRestructure: existing tests/fixtures require semantic restructuring, not a single assertion tweak;
- externalReadRoots: authoritative/supporting requirements live outside the edit repo;
- contradictorySources: user/HU/design/current code sources materially disagree;
- commitPartitions: number of distinct semantic commit buckets explicitly requested (0 when none);
- architectureDecision: at least one unresolved architecture/domain ownership decision is visible;
- crossSubsystemCount: distinct implementation subsystems materially touched (model/schema/API/service/repository/events/tests/etc.; 1 for localized work).
Do NOT inflate risk merely because the repo is large or the task is technically difficult.

End with EXACTLY ONE machine-readable line:
ROUTING_DECISION: stop
ROUTING_DECISION: writer
ROUTING_DECISION: validator
ROUTING_DECISION: default
ROUTING_DECISION: deep
ROUTING_DECISION: user_decision

Choose:
- stop: enough evidence and no further deliverable/implementation is justified; completing discovery is NOT completing an implementation request. If the user requested a change and the source still needs that change, route default/deep with IMPLEMENTATION_PROFILE instead. Example: value() returns 1 and the requested value is 2 => ROUTING_DECISION: default plus IMPLEMENTATION_PROFILE: mechanical (or cheap), never stop.
- writer: evidence is sufficient and the remaining user request is documentation/report/handoff only;
- validator: the next step is deterministic local validation (focused tests, read-only runtime/image inspection, provenance checks) and no product-code edit is justified yet;
- default: a bounded normal implementation is justified;
- deep: genuinely hard implementation/debugging is justified;
- user_decision: material ambiguity/scope/architecture choice requires the user.

Do not paste long raw source/logs. Quote only tiny fragments when essential.
`.trim();


export type ScoutImplementationProfile = "mechanical" | "cheap" | "agentic" | "coding_strong" | "default" | "deep" | "unknown";

export function parseScoutImplementationProfile(content: string): ScoutImplementationProfile {
  const matches=[...String(content).matchAll(/^IMPLEMENTATION_PROFILE:\s*(mechanical|cheap|agentic|coding_strong|default|deep)\s*$/gim)];
  return matches.length ? matches.at(-1)![1].toLowerCase() as ScoutImplementationProfile : "unknown";
}

export type ScoutRoutingDecision = "stop" | "writer" | "validator" | "default" | "deep" | "user_decision" | "unknown";

export function parseScoutRoutingDecision(content: string): ScoutRoutingDecision {
  const matches = [...String(content).matchAll(/^ROUTING_DECISION:\s*(stop|writer|validator|default|deep|user_decision)\s*$/gim)];
  if (!matches.length) {
    // Backward-compatible fallback for older scout packs.
    const text = String(content).toLowerCase();
    if (/recommended next action:\s*stop/.test(text)) return "stop";
    if (/recommended next action:\s*user decision|required user decision/.test(text)) return "user_decision";
    if (/recommended next action:\s*validator/.test(text) || /focused (host )?tests|runtime image inspection|read-only runtime inspection/.test(text)) return "validator";
    if (/recommended next action:\s*deep/.test(text)) return "deep";
    if (/recommended next action:\s*default/.test(text)) return "default";
    if (/documentation|handoff|report/.test(text) && /recommended next action/.test(text)) return "writer";
    return "unknown";
  }
  return matches.at(-1)![1].toLowerCase() as ScoutRoutingDecision;
}


export type ScoutCoordinationRisk = {
  score: number;
  requiresPlanning: boolean;
  threshold: number;
  signals: {
    schemaOrEntityChange: boolean;
    apiContractChange: boolean;
    serviceRepositoryContractChange: boolean;
    eventOutboxSemantics: boolean;
    migrationOrDdl: boolean;
    testRestructure: boolean;
    externalReadRoots: boolean;
    contradictorySources: boolean;
    commitPartitions: number;
    architectureDecision: boolean;
    crossSubsystemCount: number;
  };
  reason: string;
};

export function parseScoutCoordinationRisk(content: string, threshold = 5): ScoutCoordinationRisk | null {
  const match = String(content).match(/^COORDINATION_RISK_JSON:\s*(\{.*\})\s*$/m);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[1]);
    const signals = {
      schemaOrEntityChange: raw?.schemaOrEntityChange === true,
      apiContractChange: raw?.apiContractChange === true,
      serviceRepositoryContractChange: raw?.serviceRepositoryContractChange === true,
      eventOutboxSemantics: raw?.eventOutboxSemantics === true,
      migrationOrDdl: raw?.migrationOrDdl === true,
      testRestructure: raw?.testRestructure === true,
      externalReadRoots: raw?.externalReadRoots === true,
      contradictorySources: raw?.contradictorySources === true,
      commitPartitions: Math.max(0, Math.min(12, Number(raw?.commitPartitions) || 0)),
      architectureDecision: raw?.architectureDecision === true,
      crossSubsystemCount: Math.max(1, Math.min(20, Number(raw?.crossSubsystemCount) || 1)),
    };
    let score = 0;
    if (signals.schemaOrEntityChange) score += 2;
    if (signals.apiContractChange) score += 1;
    if (signals.serviceRepositoryContractChange) score += 1;
    if (signals.eventOutboxSemantics) score += 2;
    if (signals.migrationOrDdl) score += 1;
    if (signals.testRestructure) score += 1;
    if (signals.externalReadRoots) score += 1;
    if (signals.contradictorySources) score += 2;
    if (signals.commitPartitions >= 2) score += 1;
    if (signals.architectureDecision) score += 2;
    if (signals.crossSubsystemCount >= 4) score += 1;
    if (signals.crossSubsystemCount >= 7) score += 1;
    const normalizedThreshold = Math.max(3, Math.min(12, threshold));
    return {
      score,
      requiresPlanning: score >= normalizedThreshold,
      threshold: normalizedThreshold,
      signals,
      reason: String(raw?.reason || "").trim().slice(0, 1600),
    };
  } catch {
    return null;
  }
}


export type ScoutOpenDecision = {
  key: string;
  category: "scope" | "workflow" | "architecture" | "validation" | "git" | "deployment" | "other";
  question: string;
  options: string[];
  recommendation: string;
  reason: string;
};

export type ScoutExternalEvidence = {
  key: string;
  question: string;
  acceptableSources: string[];
  reason: string;
};

export type ScoutDecisionFallback = {
  decisions: ScoutOpenDecision[];
  externalEvidence: ScoutExternalEvidence[];
};

export function parseScoutDecisionFallback(content: string): ScoutDecisionFallback | null {
  const match = String(content).match(/^SCOUT_OPEN_DECISIONS_JSON:\s*(\{.*\})\s*$/m);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[1]);
    const categories = new Set(["scope","workflow","architecture","validation","git","deployment","other"]);
    const str = (x: unknown, max = 1600) => String(x ?? "").trim().slice(0, max);
    const arr = (x: unknown, max = 12) => Array.isArray(x)
      ? x.map((v) => String(v ?? "").trim()).filter(Boolean).slice(0, max)
      : [];
    const decisions: ScoutOpenDecision[] = Array.isArray(raw?.decisions)
      ? raw.decisions.slice(0, 20).map((item: any) => {
          const category = String(item?.category || "other").toLowerCase();
          return {
            key: str(item?.key, 120),
            category: (categories.has(category) ? category : "other") as ScoutOpenDecision["category"],
            question: str(item?.question, 1800),
            options: arr(item?.options),
            recommendation: str(item?.recommendation, 1200),
            reason: str(item?.reason, 1800),
          };
        }).filter((item: ScoutOpenDecision) => item.key && item.question && item.reason)
      : [];
    const externalEvidence: ScoutExternalEvidence[] = Array.isArray(raw?.externalEvidence)
      ? raw.externalEvidence.slice(0, 20).map((item: any) => ({
          key: str(item?.key, 120),
          question: str(item?.question, 1800),
          acceptableSources: arr(item?.acceptableSources),
          reason: str(item?.reason, 1800),
        })).filter((item: ScoutExternalEvidence) => item.key && item.question && item.reason && item.acceptableSources.length)
      : [];
    return { decisions, externalEvidence };
  } catch {
    return null;
  }
}
