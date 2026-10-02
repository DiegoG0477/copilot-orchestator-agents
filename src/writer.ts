import { createHash } from "node:crypto";
import { guardedSourceEdit } from "./sourceio.js";
import { type CapabilitySource } from "./capabilities.js";
import { readFile, lstat } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";

function normalizeRelative(value: string) {
  const normalized = path.posix.normalize(String(value).replaceAll("\\", "/")).replace(/^\.\//, "");
  if (!normalized || normalized === "." || normalized.startsWith("../") || normalized.includes("/../") || path.posix.isAbsolute(normalized)) {
    throw new Error(`Invalid writer path: ${value}`);
  }
  return normalized;
}

export function makeWriterFileTool(repo: string, allowedPaths: string[], source?: CapabilitySource) {
  const resolvedRepo = path.resolve(repo);
  const allowed = new Map<string, string>();
  for (const item of allowedPaths) {
    const rel = normalizeRelative(item);
    const absolute = path.resolve(resolvedRepo, rel);
    if (absolute !== resolvedRepo && !absolute.startsWith(resolvedRepo + path.sep)) {
      throw new Error(`Writer allowlist escapes repository: ${item}`);
    }
    allowed.set(rel, absolute);
  }

  return defineTool("docs_write_file", {
    description: "Create or replace one UTF-8 documentation/config text file. The path must exactly match the writer allowlist supplied by the orchestrator. Cannot write product-code or unlisted paths.",
    parameters: z.object({
      path: z.string().min(1).describe("Repo-relative path. Must exactly match an allowed path."),
      content: z.string().describe("Complete UTF-8 file contents to write."),
    }),
    skipPermission: true,
    defer: "never",
    handler: async ({ path: requested, content }) => {
      const rel = normalizeRelative(requested);
      const absolute = allowed.get(rel);
      if (!absolute) {
        throw new Error(`Writer path '${rel}' is not allowed. Allowed paths: ${[...allowed.keys()].join(", ")}`);
      }
      let expectedHash: string | undefined;
      try { const info = await lstat(absolute); if (!info.isFile() || info.nlink !== 1) throw new Error("Unsafe writer target"); expectedHash = createHash("sha256").update(await readFile(absolute)).digest("hex"); } catch(e: any) { if (e.code !== "ENOENT") throw e; }
      await guardedSourceEdit(repo, source ?? { writeScope: { exactPaths: allowedPaths, allowedDirectories: [], allowCreate: true, allowDelete: false } }, { path: rel, content, expectedHash, operation: expectedHash ? "replace" : "create" });
      return {
        ok: true,
        path: rel,
        bytes: Buffer.byteLength(content, "utf8"),
      };
    },
  });
}

export const WRITER_POLICY = `
You are a low-cost documentation writer, not an implementation engineer.

Mission:
- Turn existing durable task context and/or a scout EVIDENCE_PACK into concise, accurate documentation.
- Do not perform new technical investigation unless a tiny exact-file read is required to place or link the document.
- Do not reinterpret evidence into stronger claims than it supports.

Hard scope:
- Documentation/config prose only.
- No product-code edits.
- No shell, build, tests, ADB, deploy, commit, push, package install, network actions, or architecture changes.
- Use only repo_read and docs_write_file.
- docs_write_file is hard restricted to the exact ALLOWED PATHS supplied by the orchestrator.
- Modify only those explicitly allowed paths.
- If evidence is insufficient for a requested factual claim, say so in the document instead of researching broadly.

Cost discipline:
- Treat the supplied EVIDENCE_PACK as authoritative prior discovery.
- Do not repeat CodeGraph/grep archaeology already captured there.
- Prefer one or two focused file reads for placement/style, then write.
- Stop once the requested documentation deliverable is complete.

Writing discipline:
- Preserve the source evidence's distinctions between facts, tests, historical reports, hypotheses, unknowns, and physical validation.
- Keep dated/checkpoint information explicitly dated.
- Never upgrade "possible", "historical", "unverified", or "not reproduced" into a current fact.

Final response:
1. files changed;
2. what was documented;
3. any evidence gaps preserved;
4. confirmation that no product code/tests/builds/commits/deploys were touched.
`.trim();
