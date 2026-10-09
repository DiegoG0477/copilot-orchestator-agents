import { secretPath } from "./shadow.js";
import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { readdir, realpath, stat, open } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";

export type ReadRootSpec = {
  id: string;
  path: string;
  kind: "file" | "directory";
};

const MAX_READ_BYTES = Math.max(4_000, Number(process.env.ORCHESTRATOR_CONTEXT_READ_MAX_BYTES || 32_000));
const MAX_GREP_FILES = Math.max(20, Number(process.env.ORCHESTRATOR_CONTEXT_GREP_MAX_FILES || 400));
const MAX_GREP_MATCHES = Math.max(20, Number(process.env.ORCHESTRATOR_CONTEXT_GREP_MAX_MATCHES || 120));
const MAX_FILE_BYTES = Math.max(64 * 1024, Number(process.env.ORCHESTRATOR_CONTEXT_MAX_FILE_BYTES || 2 * 1024 * 1024));

function clip(value: string, max = MAX_READ_BYTES) {
  return value.length <= max ? value : value.slice(0, max) + "\n...[read-only support context truncated; narrow the request]";
}

function looksBinary(buf: Buffer) {
  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  return sample.includes(0);
}

async function canonical(target: string) {
  return path.normalize(await realpath(path.resolve(target)));
}

function contains(root: string, target: string) {
  return target === root || target.startsWith(root + path.sep);
}

function supportContextRoot() {
  const configured = process.env.ORCHESTRATOR_CONTEXT_ROOT || process.env.ORCHESTRATOR_LAUNCH_CWD || process.cwd();
  return path.resolve(configured);
}

function sensitiveRoots(home: string) {
  return [
    home,
    ...[".ssh", ".gnupg", ".aws", ".azure", ".config", ".kube", ".docker", ".orchestrator", ".local/share/keyrings", ".password-store"].map((p) => path.join(home, p)),
    ...[".netrc", ".npmrc", ".pypirc", ".git-credentials", ".vault-token"].map((p) => path.join(home, p)),
    "/etc/shadow", "/etc/gshadow", "/etc/ssh",
  ].map((p) => path.resolve(p));
}

/** Shared policy for direct context reads and read-only worker support mounts. */
export async function validateSupportRoot(raw: string, explicitWorkspace = false): Promise<ReadRootSpec["kind"]> {
  const resolved = await canonical(raw);
  if(secretPath(resolved))throw new Error("READ_SCOPE_DENIED: credentials require broker");
  if (resolved.split(path.sep).some((part) => part === ".orchestrator" || part === ".git")) throw new Error("READ_SCOPE_DENIED: internal metadata is not supporting context");
  const info = await stat(resolved);
  if (!info.isDirectory() && !info.isFile()) throw new Error(`Read root is not a regular file/directory: ${raw}`);

  const home = await realpath(path.resolve(process.env.HOME || "~")).catch(() => path.resolve(process.env.HOME || "~"));
  if (info.isDirectory() && (resolved === home || contains(resolved, home))) {
    throw new Error(`READ_SCOPE_DENIED: HOME or a broad ancestor of HOME cannot be a support root: ${raw}`);
  }
  const blocked = await Promise.all(sensitiveRoots(home).filter((root) => root !== home).map((root) => realpath(root).catch(() => root)));
  if (blocked.some((sensitive) => contains(sensitive, resolved) || contains(resolved, sensitive))) {
    throw new Error(`READ_SCOPE_DENIED: support root overlaps a sensitive host or orchestrator path: ${raw}`);
  }

  const contextRoot = await canonical(supportContextRoot()).catch(() => path.resolve(supportContextRoot()));
  const belowContext = contains(contextRoot, resolved);
  let siblingRepo = false;
  if (info.isDirectory() && path.dirname(resolved) === path.dirname(contextRoot)) {
    try {
      await stat(path.join(resolved, ".git"));
      siblingRepo = true;
    } catch { /* not a Git repository */ }
  }
  if (!explicitWorkspace && !info.isFile() && !belowContext && !siblingRepo) {
    throw new Error("READ_SCOPE_DENIED: support roots must be an explicit file, a directory below the configured context root, or a sibling Git repository");
  }
  return info.isDirectory() ? "directory" : "file";
}

function inside(root: string, target: string) {
  return target === root || target.startsWith(root + path.sep);
}

export async function resolveReadRoots(values: string[]): Promise<ReadRootSpec[]> {
  const out: ReadRootSpec[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    if (!raw?.trim()) continue;
    const resolved = await canonical(raw.trim());
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const kind = await validateSupportRoot(resolved);
    out.push({
      id: `ctx${out.length + 1}`,
      path: resolved,
      kind,
    });
  }
  return out;
}

async function resolveTarget(root: ReadRootSpec, rel?: string | null) {
  if (secretPath(root.path))throw new Error("READ_SCOPE_DENIED: credentials require a control-plane broker");
  if (root.kind === "file") {
    if (rel && rel !== "." && rel !== path.basename(root.path) && rel !== root.path) {
      throw new Error(`Support root ${root.id} is a single file; omit path or use '${path.basename(root.path)}'.`);
    }
    return root.path;
  }
  const requested = rel?.trim() || ".";

  const joined = path.resolve(root.path, requested);
  if(!inside(root.path,joined)||secretPath(joined))throw new Error("READ_SCOPE_DENIED: outside root or credential path");
  const real = await canonical(joined);
  if (!inside(root.path, real)) throw new Error("READ_SCOPE_DENIED: context_read path escapes the selected read-only root");
  if (path.relative(root.path,real).split(path.sep).some((part) => part === ".orchestrator" || part === ".git")) throw new Error("READ_SCOPE_DENIED: internal metadata is not supporting context");
  return real;
}

async function collectFiles(root: string, start: string, maxFiles: number) {
  const out: string[] = [];
  const ignored = new Set([".git", "node_modules", "target", "build", "dist", ".next", ".gradle", "vendor", ".codegraph", ".codegraph-cache"]);
  const walk = async (dir: string) => {
    if (out.length >= maxFiles) return;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (out.length >= maxFiles) break;
      if (entry.name.startsWith(".") && entry.name !== ".env.example") continue;
      if (ignored.has(entry.name)) continue;
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(p);
      else if (entry.isFile()) out.push(p);
    }
  };
  const s = await stat(start);
  if (s.isFile()) return [start];
  await walk(start);
  return out.filter((p) => inside(root, p));
}

export function describeReadRoots(roots: ReadRootSpec[]) {
  if (!roots.length) return "- None.";
  return roots.map((r) => `- ${r.id}: ${r.path} (${r.kind}, READ-ONLY)`).join("\n");
}

async function readBounded(root: string, target: string) {
  if(secretPath(target))throw new Error("READ_SCOPE_DENIED: credentials require broker");
  const file = await canonical(target);
  if (!inside(root, file)) throw new Error("READ_SCOPE_DENIED: context_read path escapes selected root");
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await fd.stat(); if (!info.isFile() || info.nlink !== 1) throw new Error("context_read requires regular file without hardlink aliases");
    if (info.size > MAX_FILE_BYTES) throw new Error("Attached file too large for direct read");
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1); let length = 0;
    while (length < buffer.length) { const r = await fd.read(buffer, length, buffer.length - length, length); if (!r.bytesRead) break; length += r.bytesRead; }
    if (length > MAX_FILE_BYTES) throw new Error("Attached file grew beyond read limit");
    return buffer.subarray(0,length);
  } finally { await fd.close(); }
}
export function makeContextReadTool(roots: ReadRootSpec[]) {
  const byId = new Map(roots.map((r) => [r.id, r]));
  return defineTool("context_read", {
    description: "Read/search explicitly attached READ-ONLY supporting files (read accepts 1-based startLine/endLine and returns nextStartLine) or sibling repositories outside the primary worker repo. Cannot edit, execute commands, inspect secrets beyond explicitly attached paths, or traverse outside the allowlist.",
    parameters: z.object({
      root: z.string().min(1).describe("Attached root id such as ctx1."),
      operation: z.string(),
      path: z.string().optional().describe("Path relative to the selected root. Omit for the root itself."),
      pattern: z.string().optional().describe("Regex pattern for grep only."),
      maxLines: z.number().int().default(300),
      startLine: z.number().int().min(1).default(1).describe("First line to read, 1-based. Use a search match line to inspect its body."),
      endLine: z.number().int().min(1).optional().describe("Inclusive last line; output and maxLines caps still apply."),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ root: rootId, operation, path: rel, pattern, maxLines=300, startLine=1, endLine }) => {
      maxLines=Math.min(1200,Math.max(10,maxLines));
      operation=({cat:"read",ls:"list",search:"grep"} as any)[operation]??operation;
      if(!["read","list","grep"].includes(operation))throw new Error("TOOL_ARGUMENT_INVALID: operation read/list/grep required");
      const root = byId.get(rootId);
      if (!root) throw new Error(`Unknown support root '${rootId}'. Available: ${[...byId.keys()].join(", ")}`);
      const target = await resolveTarget(root, rel);

      if (operation === "read") {
        const s = await stat(target);
        if(s.isDirectory()){
          const entries=(await readdir(target,{withFileTypes:true})).filter(e=>!['.git','.orchestrator'].includes(e.name));
          return {root:root.id,path:path.relative(root.path,target)||'.',operation:'list',guidance:'Requested path is a directory; returned its bounded listing.',entries:entries.slice(0,300).map(e=>({name:e.name,kind:e.isDirectory()?'directory':e.isFile()?'file':'other'})),truncated:entries.length>300};
        }
        if (!s.isFile() || s.nlink !== 1) throw new Error("READ_SCOPE_DENIED: context_read requires a regular file without hardlink aliases");
        if (s.size > MAX_FILE_BYTES) throw new Error(`Attached file is too large for direct read (${s.size} bytes); use grep or a narrower source artifact.`);
        const buf = await readBounded(root.kind === "file" ? path.dirname(root.path) : root.path, target);
        if (looksBinary(buf)) throw new Error("Binary files are not rendered by context_read");
        const lines = buf.toString("utf8").split(/\r?\n/);
        if(!Number.isSafeInteger(startLine)||startLine<1||(endLine!==undefined&&(!Number.isSafeInteger(endLine)||endLine<startLine)))throw new Error("TOOL_ARGUMENT_INVALID: use 1-based startLine <= endLine");
        const requestedEnd=Math.min(lines.length,endLine??lines.length);
        const selected=lines.slice(startLine-1,Math.min(requestedEnd,startLine-1+maxLines));
        const outputLines:string[]=[];let characters=0;
        for(const line of selected){const size=line.length+(outputLines.length?1:0);if(outputLines.length&&characters+size>MAX_READ_BYTES)break;outputLines.push(line);characters+=size;if(characters>MAX_READ_BYTES)break;}
        const lastLine=outputLines.length?startLine+outputLines.length-1:startLine-1;
        const truncatedByCharacters=characters>MAX_READ_BYTES||outputLines.length<selected.length;
        return {
          sha256: createHash("sha256").update(buf).digest("hex"),
          root: root.id,
          path: path.relative(root.path, target) || path.basename(target),
          output: clip(outputLines.join("\n")),startLine,endLine:lastLine,totalLines:lines.length,
          nextStartLine:lastLine<requestedEnd?lastLine+1:null,
          truncatedByLines:lastLine<requestedEnd,truncatedByCharacters,
          ...(characters>MAX_READ_BYTES?{partialLine:startLine,guidance:'This single line exceeds the output limit; use a targeted grep. A next page starts after this partially displayed line.'}:{}),
        };
      }

      if (operation === "list") {
        const s = await stat(target);
        if (s.isFile()) return { root: root.id, entries: [path.basename(target)] };
        const entries = await readdir(target, { withFileTypes: true });
        return {
          root: root.id,
          path: path.relative(root.path, target) || ".",
          entries: entries.filter((e) => e.name !== ".orchestrator" && e.name !== ".git").slice(0, 300).map((e) => ({ name: e.name, kind: e.isDirectory() ? "directory" : e.isFile() ? "file" : "other" })),
          truncated: entries.filter((e) => e.name !== ".orchestrator" && e.name !== ".git").length > 300,
        };
      }

      if (!pattern) throw new Error("context_read grep requires pattern");
      let regex: RegExp;
      try { regex = new RegExp(pattern, "i"); } catch (error) { throw new Error(`Invalid grep regex: ${error instanceof Error ? error.message : String(error)}`); }
      const files = root.kind === "file" ? [root.path] : await collectFiles(root.path, target, MAX_GREP_FILES);
      const matches: Array<{ path: string; line: number; text: string }> = [];
      for (const file of files) {
        if (matches.length >= MAX_GREP_MATCHES) break;
        let s;
        try { s = await stat(file); } catch { continue; }
        if (s.nlink !== 1 || s.size > MAX_FILE_BYTES) continue;
        let buf: Buffer;
        try { buf = await readBounded(root.kind === "file" ? path.dirname(root.path) : root.path, file); } catch { continue; }
        if (looksBinary(buf)) continue;
        const lines = buf.toString("utf8").split(/\r?\n/);
        for (let i = 0; i < lines.length && matches.length < MAX_GREP_MATCHES; i++) {
          if (regex.test(lines[i])) {
            matches.push({
              path: root.kind === "file" ? path.basename(file) : path.relative(root.path, file),
              line: i + 1,
              text: lines[i].slice(0, 800),
            });
          }
          regex.lastIndex = 0;
        }
      }
      return {
        root: root.id,
        pattern,
        filesScanned: files.length,
        matches,
        truncated: matches.length >= MAX_GREP_MATCHES || files.length >= MAX_GREP_FILES,
      };
    },
  });
}
