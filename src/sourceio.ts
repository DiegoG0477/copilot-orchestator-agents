import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, unlink, mkdir, lstat } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { assertWriteAllowed, resolveCapabilities, type CapabilitySource } from "./capabilities.js";
import { serialized } from "./failures.js";
import { makeContextReadTool } from "./readroots.js";
const hash = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
export async function guardedSourceEdit(repo: string, source: CapabilitySource, input: { path: string; content?: string; edits?: Array<{ oldText: string; newText: string }>; operation?: "replace" | "create" | "delete"; expectedHash?: string }) {
  return serialized(`source:${path.resolve(repo)}`, async () => {
    const caps = await resolveCapabilities(source), operation = input.operation ?? "replace";
    const target = assertWriteAllowed(repo, input.path, caps, operation);
    if (operation !== "delete" && input.content == null && !input.edits?.length) throw new Error("Source edit requires content or bounded literal edits");
    if (input.edits && (operation !== "replace" || input.content != null || input.edits.length < 1 || input.edits.length > 64 || input.edits.some(e => !e.oldText || e.oldText.length > 32000 || typeof e.newText !== "string" || e.newText.length > 32000))) throw new Error("SOURCE_PATCH_INVALID: literal edits require replace, 1..64 nonempty bounded oldText/newText pairs, and no complete content");
    if (operation !== "create" && !input.expectedHash) throw new Error("Source edit requires expectedHash from repo_read to prevent stale overwrite");
    if (operation === "create") await mkdir(path.dirname(target), { recursive: true });
    const file = await open(target, constants.O_NOFOLLOW | (operation === "create" ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL : constants.O_RDWR), 0o644);
    try {
      const stat = await file.stat(); if (stat.size > 2 * 1024 * 1024) throw new Error("SOURCE_PATCH_INVALID: file exceeds bounded source edit limit"); if (!stat.isFile() || stat.nlink !== 1) throw new Error("WRITE_SCOPE_DENIED: symlink/hardlink/non-regular target");
      let content = input.content;
      if (operation !== "create") {
        const original = await file.readFile();
        if (hash(original) !== input.expectedHash) throw new Error("SOURCE_CONFLICT: bytes changed since repo_read; preserve current file and reread");
        if (input.edits) {
          if (!isUtf8(original) || original.includes(0) || original.length > 2 * 1024 * 1024) throw new Error("SOURCE_PATCH_INVALID: requires bounded UTF-8 text file");
          content = original.toString("utf8");
          for (const edit of input.edits) {
            const at = content.indexOf(edit.oldText);
            if (at < 0 || content.indexOf(edit.oldText, at + 1) >= 0) throw new Error("SOURCE_PATCH_AMBIGUOUS: each oldText must match exactly once; preserve bytes and narrow the edit");
            content = content.slice(0, at) + edit.newText + content.slice(at + edit.oldText.length);
          }
          if (Buffer.byteLength(content) > 2 * 1024 * 1024) throw new Error("SOURCE_PATCH_INVALID: result exceeds text file limit");
        }
      }
      const current = await lstat(target); if (current.ino !== stat.ino || current.dev !== stat.dev) throw new Error("SOURCE_CONFLICT: pathname replaced; preserve current file");
      if (operation === "delete") await unlink(target);
      else { const data = Buffer.from(content!); await file.write(data, 0, data.length, 0); await file.truncate(data.length); await file.sync(); }
      return { path: input.path, operation, sha256: operation === "delete" ? null : hash(content!), bytes: Buffer.byteLength(content ?? "") };
    } finally { await file.close(); }
  });
}
export function makeSourceEditTool(repo: string, source: CapabilitySource) {
  return defineTool("source_edit", { description: "Edit only current policy/WRITE_SCOPE source files. Read with repo_read first and pass expectedHash for replace/delete. Use edits=[{oldText,newText}] to preserve the rest of a large file; each oldText must match exactly once. Creation/deletion require explicit scope authority. No native edit/shell bypass.", parameters: z.object({ path: z.string(), operation: z.enum(["replace", "create", "delete"]).default("replace"), expectedHash: z.string().optional(), content: z.string().max(1024*1024).optional(), edits: z.array(z.object({ oldText: z.string().min(1).max(32000), newText: z.string().max(32000) })).min(1).max(64).optional() }), handler: input => guardedSourceEdit(repo, source, input) });
}
export function makeRepoReadTool(repo: string) {
  const delegate = makeContextReadTool([{id:"repo",path:path.resolve(repo),kind:"directory"}]);
  return defineTool("repo_read", { description: "Bounded read/list/grep within the assigned repository. Symlinks cannot escape; read returns sha256 for source_edit. Host paths are unavailable.", parameters: z.object({ operation: z.enum(["read", "list", "grep"]), path: z.string().optional(), pattern: z.string().optional(), maxLines: z.number().int().min(10).max(1200).default(300) }), handler: async input => {
    if (/(?:^|\/)(?:\.git|\.orchestrator)(?:\/|$)/.test(path.posix.normalize(input.path ?? "."))) throw new Error("READ_SCOPE_DENIED: protected metadata");
    const result = await (delegate as any).handler({ ...input, root:"repo" }, {});
    return result;
  } });
}
