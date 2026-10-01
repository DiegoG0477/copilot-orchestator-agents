import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
function root(workspace?: string) { return path.join(path.resolve(workspace || process.env.ORCHESTRATOR_WORKSPACE || process.cwd()), ".orchestrator", "artifacts"); }
async function indexArtifact(workspace: string | undefined, artifact: any) {
  const dir = path.join(root(workspace), "index");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${artifact.artifactId}.json`), temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify({ artifactId: artifact.artifactId, kind: artifact.kind, metadata: artifact.metadata, createdAt: artifact.createdAt }), "utf8");
  await rename(temp, file);
}
export async function saveArtifact(workspace: string | undefined, kind: string, payload: unknown, metadata: Record<string, unknown> = {}) {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
  const artifactId = `ART-${createHash("sha256").update(JSON.stringify([kind, metadata, serialized])).digest("hex").slice(0, 24)}`;
  await mkdir(root(workspace), { recursive: true });
  const artifact = { schemaVersion: 1, artifactId, kind, metadata, createdAt: new Date().toISOString(), payload };
  const file = path.join(root(workspace), `${artifactId}.json`);
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(artifact), "utf8"); await rename(temp, file);
  await indexArtifact(workspace, artifact);
  return { artifactId, kind, characters: serialized.length, summary: serialized.slice(0, 1000), truncated: serialized.length > 1000 };
}
export async function loadArtifact(workspace: string | undefined, id: string) {
  if (/^(?:EVID|VALID|PLAN)-[A-Za-z0-9_-]+$/.test(id) || id === "CODE_PROFILE") {
    const state = await import("./state.js");
    const pack = id.startsWith("EVID-") ? await state.loadEvidencePack(workspace, id) : id.startsWith("VALID-") ? await state.loadValidationPack(workspace, id) : id.startsWith("PLAN-") ? await state.loadPremiumProbePack(workspace, id) : await state.loadCodeProfile(workspace);
    if (!pack) throw new Error("Unknown durable pack");
    return { artifactId: id, kind: id.split("-")[0], metadata: { taskId: "taskId" in pack ? pack.taskId : null }, payload: pack };
  }
  if (!/^ART-[a-f0-9]{24}$/.test(id)) throw new Error("Invalid artifact handle");
  return JSON.parse(await readFile(path.join(root(workspace), `${id}.json`), "utf8"));
}
export async function listArtifacts(workspace: string | undefined, kind?: string, taskId?: string): Promise<any[]> {
  let files: string[];
  try { files = await readdir(root(workspace)); } catch (e: any) { if (e.code === "ENOENT") return []; throw e; }
  const handles = files.filter(f => /^ART-[a-f0-9]{24}\.json$/.test(f));
  const dir = path.join(root(workspace), "index");
  await mkdir(dir, { recursive: true });
  const indexed = new Set(await readdir(dir));
  // Reconcile legacy/orphan payloads after restart; payload remains the source of truth.
  for (const file of handles.filter(f => !indexed.has(f))) await indexArtifact(workspace, await loadArtifact(workspace, file.slice(0, -5)));
  const metadata = await Promise.all(handles.map(f => readFile(path.join(dir, f), "utf8").then(JSON.parse)));
  const selected = metadata.filter(a => (!kind || a.kind === kind) && (!taskId || a.metadata.taskId === taskId)).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
  // Large command/graph payloads are never loaded for unrelated role views.
  return Promise.all(selected.map(a => loadArtifact(workspace, a.artifactId)));
}
export async function updateArtifact(workspace: string | undefined, id: string, payload: unknown) {
  if (!/^ART-[a-f0-9]{24}$/.test(id)) throw new Error("Only stored artifact handles can be updated");
  const artifact = await loadArtifact(workspace, id);
  const file = path.join(root(workspace), `${id}.json`), temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify({ ...artifact, payload }), "utf8"); await rename(temp, file);
}
export async function artifactRead(workspace: string | undefined, id: string, options: { section?: string; offset?: number; limit?: number; taskId?: string } = {}) {
  const a = await loadArtifact(workspace, id);
  if (options.taskId && a.metadata.taskId !== options.taskId) throw new Error("Artifact belongs to a different task");
  let payload = a.payload;
  if (options.section) {
    if (!payload || typeof payload !== "object" || !Object.hasOwn(payload, options.section)) throw new Error("Unknown artifact section");
    payload = payload[options.section];
  }
  const text = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
  const offset = Math.max(0, Math.floor(options.offset || 0));
  const limit = Math.max(1, Math.min(12000, Math.floor(options.limit || 4000)));
  const end = Math.min(text.length, offset + limit);
  return { artifactId: id, kind: a.kind, metadata: a.metadata, section: options.section || null, offset, content: text.slice(offset, end), totalCharacters: text.length, truncated: end < text.length, nextOffset: end < text.length ? end : null };
}
export function makeArtifactReadTool(workspace?: string) {
  return defineTool("artifact_read", {
    description: "Read a bounded section/range of a persisted artifact handle. Increase offset using nextOffset; never inject full logs by default.",
    parameters: z.object({ artifactId: z.string(), section: z.string().optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(12000).default(4000) }),
    skipPermission: true, handler: async ({ artifactId, ...options }) => artifactRead(workspace, artifactId, options),
  });
}
