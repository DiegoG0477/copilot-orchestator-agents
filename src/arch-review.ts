import { lstat, mkdir, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { saveArtifact } from "./artifacts.js";
import { loadTask, resolveWorkspace } from "./state.js";
import { recordDiagnosticEvent } from "./diagnostics.js";

// Read-only architecture review (F3). The scout emits one marker line with deepening candidates;
// the writer renders HTML only under the sprint workspace, never under the repository.
export const ARCH_REVIEW_CAPABILITY = "architecture-review";
export const ARCH_CANDIDATES_MARKER = "ARCH_CANDIDATES_JSON:";
export const ARCH_REVIEW_MAX_HTML_CHARS = 300_000;

const candidateSchema = z.object({
  files: z.array(z.string().min(1).max(260)).min(1).max(12),
  problem: z.string().min(1).max(600),
  solution: z.string().min(1).max(600),
  locality: z.string().min(1).max(400),
  leverage: z.string().min(1).max(400),
  strength: z.enum(["strong", "moderate", "weak"]),
});
const payloadSchema = z.object({ candidates: z.array(candidateSchema).min(1).max(10) });

export type ArchCandidatesParse =
  | { candidates: z.infer<typeof candidateSchema>[] }
  | { error: "ARCH_CANDIDATES_INVALID_JSON" | "ARCH_CANDIDATES_INVALID_SHAPE" };

/** Returns null when the reply carries no marker; the last marker line wins. */
export function parseArchCandidates(content: string): ArchCandidatesParse | null {
  const lines = String(content || "").split(/\r?\n/).filter((line) => line.trimStart().startsWith(ARCH_CANDIDATES_MARKER));
  const last = lines.at(-1);
  if (!last) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(last.trimStart().slice(ARCH_CANDIDATES_MARKER.length));
  } catch {
    return { error: "ARCH_CANDIDATES_INVALID_JSON" };
  }
  const parsed = payloadSchema.safeParse(raw);
  if (!parsed.success) return { error: "ARCH_CANDIDATES_INVALID_SHAPE" };
  return { candidates: parsed.data.candidates };
}

async function unknownCandidateFiles(repo: string, candidates: { files: string[] }[]) {
  const root = path.resolve(repo);
  const unknown: string[] = [];
  for (const candidate of candidates) {
    for (const file of candidate.files) {
      const target = path.resolve(root, file);
      const inside = target === root || target.startsWith(root + path.sep);
      let exists = false;
      try { exists = (await lstat(target)).isFile(); } catch { exists = false; }
      if (!inside || !exists) unknown.push(file);
    }
  }
  return unknown;
}

function saveArchCandidatesRejected(input: { taskId: string; sessionId: string }, error: string) {
  recordDiagnosticEvent("arch_candidates_invalid", { taskId: input.taskId, sessionId: input.sessionId, error });
  return { error, artifactId: null };
}

/** Persists ARCH_CANDIDATES bound to the task and requirement version. Silent when the reply has no marker. */
export async function saveArchCandidates(workspace: string | undefined, input: { taskId: string; requirementVersion: number; sessionId: string; content: string; repo?: string }) {
  const parsed = parseArchCandidates(input.content);
  if (!parsed) return null;
  if ("error" in parsed) {
    recordDiagnosticEvent("arch_candidates_invalid", { taskId: input.taskId, sessionId: input.sessionId, error: parsed.error });
    return { error: parsed.error, artifactId: null };
  }
  // Every cited file must be a real file inside the task repository, so injected text can only point at code that exists.
  const unknown = input.repo ? await unknownCandidateFiles(input.repo, parsed.candidates) : [];
  if (unknown.length) return saveArchCandidatesRejected(input, "ARCH_CANDIDATES_UNKNOWN_FILE: " + unknown.slice(0, 3).join(", "));
  const artifact = await saveArtifact(workspace, "ARCH_CANDIDATES", { sessionId: input.sessionId, candidates: parsed.candidates }, { taskId: input.taskId, requirementVersion: input.requirementVersion });
  return { error: null, artifactId: artifact.artifactId };
}

const FILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}\.html$/;
const TASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
// Blocklist of active or remote-loading markup. The CSP below is the enforcing layer; this only rejects early.
const FORBIDDEN_HTML = /<\s*\/?\s*(html|head|body|script|iframe|frame|frameset|object|embed|applet|svg|math|base|link|meta|form|template|noscript|xml)\b|<\s*[!?]|\bon[a-z]+\s*=|javascript\s*:|&#x?[0-9a-f]+;?|&(colon|tab|newline|lpar|rpar|sol);|srcdoc\s*=|@import|data\s*:\s*text\/html|(src|href|action|formaction|poster|background)\s*=\s*["']?\s*(https?:|\/\/)/i;
const ACTIVE_SCHEME = /(javascript|vbscript|livescript)\s*:|data\s*:\s*text\/html/i;
// Applied to every written page: no scripts, no frames, no forms, no remote fetches; only inline styles and data images.
const ARCH_REVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
/** Builds the whole page from a body fragment: the CSP lives in the shell this module writes, never inside model text. */
export function wrapArchReviewPage(fragment: string) {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${ARCH_REVIEW_CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>Architecture review</title>",
    "</head>",
    "<body>",
    fragment,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** Directory that receives architecture review HTML for one task. */
export function archReviewDir(workspace: string | undefined, taskId: string) {
  if (!TASK_ID_PATTERN.test(taskId)) throw new Error("ARCH_REVIEW_INVALID_TASK");
  return path.join(resolveWorkspace(workspace), ".orchestrator", "arch-review", taskId);
}

/** Writer-only tool. It is usable only while the task has architecture-review selected, and writes nowhere else. */
export function makeArchReviewWriteTool(workspace: string | undefined, taskId: string) {
  return defineTool("arch_review_write", {
    description: "Write one self-contained architecture review HTML file under the sprint workspace (never the repository). Only when this task has architecture-review selected. No scripts, iframes or remote resources.",
    parameters: z.object({
      file: z.string().min(1).describe("Simple file name ending in .html, for example index.html or candidates.html."),
      content: z.string().min(1).describe("Complete self-contained HTML document."),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ file, content }) => {
      const task = await loadTask(workspace, taskId);
      const selected = task?.capabilitySettings?.capabilities ?? [];
      if (task?.capabilitySettings?.mode === "off" || !selected.includes(ARCH_REVIEW_CAPABILITY)) {
        throw new Error("ARCH_REVIEW_NOT_SELECTED: architecture-review is not selected for this task");
      }
      if (!FILE_PATTERN.test(file)) throw new Error(`ARCH_REVIEW_INVALID_FILE: ${file}`);
      if (content.length > ARCH_REVIEW_MAX_HTML_CHARS) throw new Error("ARCH_REVIEW_TOO_LARGE");
      // Browsers drop ASCII whitespace and controls from URLs, so "java<TAB>script:" is javascript:. Check the compacted form too.
      if (ACTIVE_SCHEME.test(content) || ACTIVE_SCHEME.test(content.replace(/[\u0000-\u0020\u007f]/g, ""))) throw new Error("ARCH_REVIEW_FORBIDDEN_MARKUP: active URL schemes are not allowed");
      // Browsers strip ASCII whitespace from URLs, so "ht<LF>tps://" is remote. Check the compacted form as well.
      const compact = content.replace(/[\u0000-\u0020\u007f]/g, "");
      if (FORBIDDEN_HTML.test(content) || FORBIDDEN_HTML.test(compact)) throw new Error("ARCH_REVIEW_FORBIDDEN_MARKUP: active, remote or form markup is not allowed");
      const dir = archReviewDir(workspace, taskId);
      const target = path.join(dir, file);
      await assertNoSymlinks(resolveWorkspace(workspace), dir, target);
      await mkdir(dir, { recursive: true });
      const page = wrapArchReviewPage(content);
      // O_NOFOLLOW closes the window between the lstat above and the write: a symlink at the final component fails the open.
      await writeFile(target, page, { encoding: "utf8", flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW });
      return { ok: true, path: target, bytes: Buffer.byteLength(page, "utf8") };
    },
  });
}

/** Refuses to write through a symlink anywhere on the path below the sprint workspace. */
async function assertNoSymlinks(workspaceRoot: string, dir: string, target: string) {
  const chain = [path.join(workspaceRoot, ".orchestrator"), path.join(workspaceRoot, ".orchestrator", "arch-review"), dir, target];
  for (const p of chain) {
    try {
      if ((await lstat(p)).isSymbolicLink()) throw new Error("ARCH_REVIEW_SYMLINK_REFUSED: " + p);
    } catch (error: any) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
}
