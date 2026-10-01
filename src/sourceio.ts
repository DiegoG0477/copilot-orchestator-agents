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
export async function guardedSourceEdit(repo: string, source: CapabilitySource, input: { path: string; content?: string; operation?: "replace" | "create" | "delete"; expectedHash?: string }) {
  return serialized(`source:${path.resolve(repo)}`, async () => {
    const caps = await resolveCapabilities(source), operation = input.operation ?? "replace";
    const target = assertWriteAllowed(repo, input.path, caps, operation);
    if (operation !== "delete" && input.content == null) throw new Error("Source edit requires content");
    if (operation !== "create" && !input.expectedHash) throw new Error("Source edit requires expectedHash from repo_read to prevent stale overwrite");
    if (operation === "create") await mkdir(path.dirname(target), { recursive: true });
    const file = await open(target, constants.O_NOFOLLOW | (operation === "create" ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL : constants.O_RDWR), 0o644);
    try {
      const stat = await file.stat(); if (!stat.isFile() || stat.nlink !== 1) throw new Error("WRITE_SCOPE_DENIED: symlink/hardlink/non-regular target");
      if (operation !== "create" && hash(await file.readFile()) !== input.expectedHash) throw new Error("SOURCE_CONFLICT: bytes changed since repo_read; preserve current file and reread");
      const current = await lstat(target); if (current.ino !== stat.ino || current.dev !== stat.dev) throw new Error("SOURCE_CONFLICT: pathname replaced; preserve current file");
      if (operation === "delete") await unlink(target);
      else { const data = Buffer.from(input.content!); await file.write(data, 0, data.length, 0); await file.truncate(data.length); await file.sync(); }
      return { path: input.path, operation, sha256: operation === "delete" ? null : hash(input.content!), bytes: Buffer.byteLength(input.content ?? "") };
    } finally { await file.close(); }
  });
}
export function makeSourceEditTool(repo: string, source: CapabilitySource) {
  return defineTool("source_edit", { description: "Edit only current policy/WRITE_SCOPE source files. Read with repo_read first and pass expectedHash for replace/delete. Creation/deletion require explicit scope authority. No native edit/shell bypass.", parameters: z.object({ path: z.string(), operation: z.enum(["replace", "create", "delete"]).default("replace"), expectedHash: z.string().optional(), content: z.string().max(1024*1024).optional() }), handler: input => guardedSourceEdit(repo, source, input) });
}
export function makeRepoReadTool(repo: string) {
  const delegate = makeContextReadTool([{id:"repo",path:path.resolve(repo),kind:"directory"}]);
  return defineTool("repo_read", { description: "Bounded read/list/grep within the assigned repository. Symlinks cannot escape; read returns sha256 for source_edit. Host paths are unavailable.", parameters: z.object({ operation: z.enum(["read", "list", "grep"]), path: z.string().optional(), pattern: z.string().optional(), maxLines: z.number().int().min(10).max(1200).default(300) }), handler: async input => {
    if (/(?:^|\/)(?:\.git|\.orchestrator)(?:\/|$)/.test(path.posix.normalize(input.path ?? "."))) throw new Error("READ_SCOPE_DENIED: protected metadata");
    const result = await (delegate as any).handler({ ...input, root:"repo" }, {});
    return result;
  } });
}
