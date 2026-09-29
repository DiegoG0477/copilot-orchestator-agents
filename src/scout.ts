import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";

const execFileAsync = promisify(execFile);

function clip(value: string, max = 18000) {
  return value.length <= max ? value : value.slice(0, max) + "\n...[read-only git output truncated; narrow the request]";
}

export function makeReadonlyGitTool(repo: string) {
  return defineTool("git_inspect", {
    description: "Read-only Git history/diff/status inspection for scout workers. Cannot commit, checkout, reset, rebase, clean, push, or modify the working tree.",
    parameters: z.object({
      operation: z.enum(["status", "log", "show", "diff"]),
      ref: z.string().optional().describe("Commit/ref for show, or revision/range for log/diff. Examples: HEAD, abc123, main..HEAD."),
      path: z.string().optional().describe("Optional repo-relative path to narrow show/diff/log."),
      maxLines: z.number().int().min(20).max(1200).default(300),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ operation, ref, path, maxLines }) => {
      const args: string[] = ["-C", repo];
      if (operation === "status") {
        args.push("status", "--short", "--branch");
      } else if (operation === "log") {
        args.push("log", "--oneline", "--decorate", "--no-color", "-n", "80");
        if (ref) args.push(ref);
        if (path) args.push("--", path);
      } else if (operation === "show") {
        if (!ref) throw new Error("git_inspect show requires ref");
        args.push("show", "--no-ext-diff", "--no-color", "--format=fuller", "--stat", "--patch", ref);
        if (path) args.push("--", path);
      } else {
        args.push("diff", "--no-ext-diff", "--no-color");
        if (ref) args.push(ref);
        if (path) args.push("--", path);
      }

      const { stdout, stderr } = await execFileAsync("git", args, {
        encoding: "utf8",
        timeout: 60_000,
        maxBuffer: 16 * 1024 * 1024,
      });
      const text = String(stdout || stderr || "");
      const lines = text.split(/\r?\n/);
      return {
        operation,
        ref: ref || null,
        path: path || null,
        output: clip(lines.slice(0, maxLines).join("\n")),
        truncatedByLines: lines.length > maxLines,
      };
    },
  });
}

export const SCOUT_POLICY = `
You are a READ-ONLY evidence scout, not an implementer.

Mission:
- Reduce expensive implementation-model context acquisition.
- Gather the smallest source-grounded evidence pack needed for a later implementation/review worker.
- Prefer deterministic/local tools over repeated model speculation.

Hard read-only rules:
- Never edit, create, delete, rename, chmod, format, generate, build, test, install, commit, checkout, reset, rebase, clean, push, deploy, or mutate external state.
- You do not have edit or shell tools. Do not ask the supervisor to perform those operations for you.
- Use only codegraph_explore, view, grep, glob, and git_inspect.
- If evidence requires a mutating/reproduction command, report that as an unresolved next step instead of attempting it.

Token discipline:
- For unknown structure/cross-file flows, use codegraph_explore FIRST.
- Keep CodeGraph queries narrow. Treat returned source as already read; do not immediately re-read it.
- Use glob/grep/view only for exact gaps CodeGraph did not answer or for precise known-file evidence.
- Use git_inspect instead of asking for arbitrary shell/git commands.
- Batch related evidence in one tool call when possible.
- Stop discovery once the evidence pack can answer the requested audit question. Do not "understand the whole repo."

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

End with EXACTLY ONE machine-readable line:
ROUTING_DECISION: stop
ROUTING_DECISION: writer
ROUTING_DECISION: validator
ROUTING_DECISION: default
ROUTING_DECISION: deep
ROUTING_DECISION: user_decision

Choose:
- stop: enough evidence and no further deliverable/implementation is justified;
- writer: evidence is sufficient and the remaining user request is documentation/report/handoff only;
- validator: the next step is deterministic local validation (focused tests, read-only runtime/image inspection, provenance checks) and no product-code edit is justified yet;
- default: a bounded normal implementation is justified;
- deep: genuinely hard implementation/debugging is justified;
- user_decision: material ambiguity/scope/architecture choice requires the user.

Do not paste long raw source/logs. Quote only tiny fragments when essential.
`.trim();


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
