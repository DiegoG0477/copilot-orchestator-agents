import { secretPath } from "./shadow.js";
import { boundedFile } from "./code-search.js";
import { isUtf8 } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, unlink, mkdir, lstat, rename, link } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { assertWriteAllowed, resolveCapabilities, type CapabilitySource } from "./capabilities.js";
import { serialized } from "./failures.js";
import { makeContextReadTool } from "./readroots.js";
const hash = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
export async function guardedSourceEdit(repo: string, source: CapabilitySource, input: { path: string; content?: string | Buffer; edits?: Array<{ oldText: string; newText: string }>; operation?: "replace" | "create" | "delete"; expectedHash?: string; oldText?: string; newText?: string }) {
  if (input.oldText !== undefined || input.newText !== undefined) {
    if (typeof input.oldText !== "string" || typeof input.newText !== "string" || input.content !== undefined || input.edits !== undefined || (input.operation ?? "replace") !== "replace") throw new Error("SOURCE_PATCH_INVALID: flat oldText/newText must be supplied together for replace, without content or edits");
    input = { ...input, edits: [{ oldText: input.oldText, newText: input.newText }] };
  }
  return serialized(`source:${path.resolve(repo)}`, async () => {
    const caps = await resolveCapabilities(source), operation = input.operation ?? "replace";
    if(caps.debugAuthority&&!caps.sandboxMode){const {loadTask}=await import('./state.js');const {assertDebugEdit}=await import('./debug.js');const task=await loadTask(caps.debugAuthority.workspace,caps.debugAuthority.taskId);if(!task)throw new Error('Unknown debug task');await assertDebugEdit(caps.debugAuthority.workspace,task);}
    const editCaps=caps.sandboxMode==="implementation"?{...caps,writeScope:null,executionPolicy:null}:caps;
    const target = assertWriteAllowed(repo, input.path, editCaps, operation);
    if (operation !== "delete" && input.content == null && !input.edits?.length) throw new Error('SOURCE_EDIT_ARGUMENT_REQUIRED: replace/create requires content (complete file text), or replace requires edits:[{oldText:"exact existing text",newText:"replacement"}]. No file was changed. Read the file, then supply one of those forms; do not retry path/operation alone.');
    if (input.edits && (operation !== "replace" || input.content != null || input.edits.length < 1 || input.edits.length > 64 || input.edits.some(e => !e.oldText || e.oldText.length > 32000 || typeof e.newText !== "string" || e.newText.length > 32000))) throw new Error("SOURCE_PATCH_INVALID: literal edits require replace, 1..64 nonempty bounded oldText/newText pairs, and no complete content");
    if (!caps.sandboxMode && operation !== "create" && !input.expectedHash) throw new Error("Source edit requires expectedHash from repo_read to prevent stale overwrite");
    if (operation === "create") await mkdir(path.dirname(target), { recursive: true });
    // Publish complete bytes from a sibling temporary file. The shared source
    // mutex serializes cooperating edits; external same-UID check/rename races
    // remain explicitly outside the optimistic CAS contract.
    const readCurrent = async () => {
      assertWriteAllowed(repo, input.path, editCaps, operation);
      const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (stat.size > 2 * 1024 * 1024 || !stat.isFile() || stat.nlink !== 1) throw new Error("SOURCE_PATCH_INVALID: requires bounded regular unaliased source");
        const buffer = Buffer.alloc(2 * 1024 * 1024 + 1);
        let length = 0;
        while (length < buffer.length) { const { bytesRead } = await file.read(buffer, length, buffer.length - length, length); if (!bytesRead) break; length += bytesRead; }
        if (length > 2 * 1024 * 1024) throw new Error("SOURCE_PATCH_INVALID: source grew beyond bounded edit limit");
        const original = buffer.subarray(0, length);
        const current = await lstat(target);
        if (current.ino !== stat.ino || current.dev !== stat.dev || input.expectedHash && hash(original) !== input.expectedHash) throw new Error("SOURCE_CONFLICT: bytes/path changed since repo_read; preserve current file and reread");
        return { stat, original };
      } finally { await file.close(); }
    };
    const initial = operation === "create" ? null : await readCurrent();
    let content = input.content;
    if (input.edits) {
      const original = initial!.original;
      if (!isUtf8(original) || original.includes(0)) throw new Error("SOURCE_PATCH_INVALID: requires UTF-8 text file");
      content = original.toString("utf8");
      for (const edit of input.edits) {
        const at = content.indexOf(edit.oldText);
        if (at < 0 || content.indexOf(edit.oldText, at + 1) >= 0) throw new Error("SOURCE_PATCH_AMBIGUOUS: each oldText must match exactly once; preserve bytes and narrow the edit");
        content = content.slice(0, at) + edit.newText + content.slice(at + edit.oldText.length);
      }
    }
    const data = Buffer.from(content ?? "");
    if (data.length > 2 * 1024 * 1024) throw new Error("SOURCE_PATCH_INVALID: result exceeds bounded source limit");
    const directory = await open(path.dirname(target), constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    const temporary = path.join(path.dirname(target), `.orchestrator-source-${randomUUID()}.tmp`);
    let staged = false, published = false;
    try {
      if (operation !== "delete") {
        const file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        staged = true;
        try {
          await file.writeFile(data);
          if (initial) await file.chown(initial.stat.uid, initial.stat.gid);
          await file.chmod(initial ? initial.stat.mode & 0o7777 : 0o644);
          await file.sync();
        } finally { await file.close(); }
      }
      const currentCaps = await resolveCapabilities(source);
      if (caps.requirementVersion && currentCaps.requirementVersion !== caps.requirementVersion) throw new Error("SOURCE_CONFLICT: task requirements changed during edit");
      assertWriteAllowed(repo, input.path, currentCaps.sandboxMode==="implementation"?{...currentCaps,writeScope:null,executionPolicy:null}:currentCaps, operation);
      if (initial) {
        const current = await readCurrent();
        if (current.stat.ino !== initial.stat.ino || current.stat.dev !== initial.stat.dev) throw new Error("SOURCE_CONFLICT: target inode replaced; preserve current file");
      }
      if (operation === "delete") await unlink(target);
      else if (operation === "create") {
        // Exclusive atomic publication; rename would overwrite another creator.
        try { await link(temporary, target); } catch(e: any) { if(e.code === "EEXIST") throw new Error("SOURCE_CONFLICT: another creator published this path"); throw e; }
        published = true;
        await unlink(temporary); staged = false;
      } else { await rename(temporary, target); staged = false; }
      published = true;
      await directory.sync();
      return { path: input.path, operation, sha256: operation === "delete" ? null : hash(data), bytes: data.length, publication: "atomic", durability: "file-and-directory-fsync" };
    } catch(e) {
      if (published) throw new Error(`SOURCE_PUBLICATION_INDETERMINATE: complete change published but durability acknowledgement failed; reread before retry. ${e instanceof Error ? e.message : e}`);
      throw e;
    } finally {
      if (staged) await unlink(temporary).catch(() => {});
      await directory.close();
    }
  });
}
export function makeSourceEditTool(repo: string, source: CapabilitySource) {
  return defineTool("source_edit", { description: "Atomic edit helper: replace/create MUST supply content (complete text), or replace may supply edits:[{oldText,newText}] or a single flat oldText/newText pair, with no content. Delete needs only path/operation. Never call replace with just path. expectedHash may protect against stale reads; literal edits must match exactly once. Shell/toolchain edits are also available through worker_exec. Scope and edit policy are checked when the shadow patch is published. Legacy direct edits still require scope and expectedHash.", parameters: z.object({ path: z.string(), operation: z.enum(["replace", "create", "delete"]).default("replace"), expectedHash: z.string().optional(), oldText: z.string().min(1).max(32000).optional().describe("Single literal replacement; supply together with newText, without content/edits"), newText: z.string().max(32000).optional(), content: z.string().max(1024*1024).optional(), edits: z.array(z.object({ oldText: z.string().min(1).max(32000), newText: z.string().max(32000) })).min(1).max(64).optional() }), handler: input => guardedSourceEdit(repo, source, input) });
}
export function makeRepoReadTool(repo: string) {
  const delegate = makeContextReadTool([{id:"repo",path:path.resolve(repo),kind:"directory"}]);
  return defineTool("repo_read", { description: "Bounded read/list/grep/image within the assigned repository. PNG/JPEG/WebP reads return actual image content to the model, not text or pixel sampling. Symlinks cannot escape; read returns sha256 for source_edit. Absolute paths within the assigned repo are normalized; external host paths are unavailable. Read large files at search hits using startLine/endLine (1-based); follow nextStartLine for bounded pages. Read a directory to list it. List the root first to discover existing files and test paths; read package.json only if it exists. Repositories need not use Node.js.", parameters: z.object({ operation: z.string().describe("read/list/grep/image; safe aliases cat/ls/search are normalized"), path: z.string().optional(), pattern: z.string().optional(), maxLines: z.number().int().default(300), startLine: z.number().int().min(1).default(1), endLine: z.number().int().min(1).optional() }), handler: async input => {
    if(input.path&&path.isAbsolute(input.path)){
      const relative=path.relative(path.resolve(repo),input.path);
      if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('READ_SCOPE_DENIED: absolute path outside assigned repository; use repo-relative paths');
      input={...input,path:relative||'.'};
    }
    if(secretPath(input.path??""))throw new Error("READ_SCOPE_DENIED: credentials require broker");
    if (/(?:^|\/)(?:\.git|\.orchestrator)(?:\/|$)/.test(path.posix.normalize(input.path ?? "."))) throw new Error("READ_SCOPE_DENIED: protected metadata");
    if(['read','cat','image'].includes(input.operation)&&/\.(png|jpe?g|webp)$/i.test(input.path??'')){
      const bytes=await boundedFile(repo,input.path!);
      const mime=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'?'image/webp':null;
      if(!mime)throw new Error('TOOL_ARGUMENT_INVALID: image extension does not match PNG/JPEG/WebP bytes');
      return {resultType:'success' as const,textResultForLlm:JSON.stringify({path:input.path,sha256:hash(bytes),bytes:bytes.length,...(mime==='image/png'&&bytes.length>=24&&bytes.toString('ascii',12,16)==='IHDR'?{imageDimensions:{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)}}:{}),evidence:'Actual source image; viewing it alone does not prove implemented visual fidelity.'}),binaryResultsForLlm:[{type:'image' as const,mimeType:mime,data:bytes.toString('base64')}]};
    }
    let result;
    try{result=await (delegate as any).handler({ ...input, root:"repo" }, {});}
    catch(error:any){
      if(error.code==='ENOENT')throw new Error(`TOOL_ARGUMENT_INVALID: path does not exist: ${input.path??'.'}. List the nearest existing parent with repo_read(operation="list") before guessing test directories.`);
      throw error;
    }
    return result;
  } });
}
