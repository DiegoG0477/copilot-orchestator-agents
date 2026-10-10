import { serialized as withLock } from "./failures.js";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile, link, unlink } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
function root(workspace?: string) { return path.join(path.resolve(workspace || process.env.ORCHESTRATOR_WORKSPACE || process.cwd()), ".orchestrator", "artifacts"); }
type ArtifactMeta = { artifactId: string; kind: string; metadata: Record<string, any>; createdAt: string; role?: string };
const indexes = new Map<string, Promise<Map<string, ArtifactMeta>>>();
async function metadataIndex(workspace?: string) {
  const dir = root(workspace);
  let pending = indexes.get(dir);
  if (!pending) { pending = (async () => {
    const entries = new Map<string, ArtifactMeta>();
    await mkdir(path.join(dir, "index"), { recursive: true });
    const files = (await readdir(dir)).filter(f => /^ART-[a-f0-9]{24}\.json$/.test(f));
    for (const file of files) {
      let m: ArtifactMeta;
      try { m = JSON.parse(await readFile(path.join(dir, "index", file), "utf8")); }
      catch(e: any) { if (e.code !== "ENOENT") throw e; const a = JSON.parse(await readFile(path.join(dir, file), "utf8")); m = { artifactId: a.artifactId, kind: a.kind, metadata: a.metadata, createdAt: a.createdAt, role: a.payload?.role }; await writeFile(path.join(dir, "index", file), JSON.stringify(m)); }
      if (m.kind === "WORKER_RESULT_PACK" && !m.role) { const a = JSON.parse(await readFile(path.join(dir, file), "utf8")); m.role = a.payload?.role; await writeFile(path.join(dir, "index", file), JSON.stringify(m)); }
      entries.set(m.artifactId, m);
    }
    rebuildLatest(dir, entries); return entries;
  })(); indexes.set(dir, pending); }
  try { return await pending; } catch(e) { indexes.delete(dir); throw e; }
}
const latest = new Map<string, Map<string, ArtifactMeta>>();
const selector = (kind: string, taskId?: string, role?: string) => JSON.stringify([kind, taskId ?? null, role ?? null]);
function addLatest(dir: string, m: ArtifactMeta) {
  const pointers = latest.get(dir) ?? new Map(); latest.set(dir, pointers);
  for (const key of [selector(m.kind), selector(m.kind, m.metadata.taskId), ...(m.role ? [selector(m.kind, m.metadata.taskId, m.role)] : [])]) {
    const old = pointers.get(key); if (!old || m.createdAt >= old.createdAt) pointers.set(key, m);
  }
}
function rebuildLatest(dir: string, entries: Map<string, ArtifactMeta>) { latest.set(dir, new Map()); for (const m of entries.values()) addLatest(dir, m); }
function pointerPath(workspace: string | undefined, key: string) { return path.join(root(workspace), "latest", createHash("sha256").update(key).digest("hex") + ".json"); }
async function indexArtifact(workspace: string | undefined, artifact: any) {
  const index = await metadataIndex(workspace);
  const m: ArtifactMeta = { artifactId: artifact.artifactId, kind: artifact.kind, metadata: artifact.metadata, createdAt: artifact.createdAt, role: artifact.payload?.role };
  const dir = path.join(root(workspace), "index"); await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${artifact.artifactId}.json`), temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(m), "utf8"); await rename(temp, file);
  index.set(m.artifactId, m); addLatest(root(workspace), m);
  await withLock(`artifact-index:${root(workspace)}`, async () => {
    await mkdir(path.join(root(workspace), "latest"), { recursive: true });
    for (const key of [selector(m.kind), selector(m.kind, m.metadata.taskId), ...(m.role ? [selector(m.kind, m.metadata.taskId, m.role)] : [])]) {
      const target = pointerPath(workspace, key);
      let old: ArtifactMeta | null = null; try { old = JSON.parse(await readFile(target, "utf8")); } catch(e: any) { if (e.code !== "ENOENT") throw e; }
      if (old && old.createdAt > m.createdAt) continue;
      const temp = `${target}.${randomUUID()}.tmp`; await writeFile(temp, JSON.stringify(m)); await rename(temp,target);
    }
  });
}
export async function saveArtifact(workspace: string | undefined, kind: string, payload: unknown, metadata: Record<string, unknown> = {}) {
  if (kind === "SUPERVISION_CHECKPOINT") throw new Error("Use saveCheckpoint for mutable execution state");
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
  const artifactId = `ART-${createHash("sha256").update(JSON.stringify([kind, metadata, serialized])).digest("hex").slice(0, 24)}`;
  await mkdir(root(workspace), { recursive: true });
  const artifact = { schemaVersion: 2, artifactId, kind, metadata, createdAt: new Date().toISOString(), payload };
  const file = path.join(root(workspace), `${artifactId}.json`), temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(artifact), "utf8");
  try { await link(temp, file); } catch(e: any) { if (e.code !== "EEXIST") throw e; } finally { await unlink(temp); }
  // Deduplication keeps the original immutable timestamp and payload.
  await indexArtifact(workspace, await loadArtifact(workspace, artifactId));
  return { artifactId, kind, characters: serialized.length, summary: serialized.slice(0, 1000), truncated: serialized.length > 1000 };
}
export async function loadArtifact(workspace: string | undefined, id: string) {
  if (/^CHK-[a-f0-9-]{36}$/.test(id)) return JSON.parse(await readFile(path.join(root(workspace), "checkpoints", `${id}.json`), "utf8"));
  if (/^GITOP-[A-Za-z0-9_-]+$/.test(id)) {
    const state=await import("./state.js");
    const op=(await state.listGitOperations(workspace)).find(o=>o.id===id);
    if(!op)throw new Error("Unknown Git operation");
    return {artifactId:id,kind:op.kind==="prepare_commit"?"GIT_PREPARE_RECEIPT":"GIT_OPERATION",metadata:{taskId:op.taskId},payload:op};
  }
  if (/^(?:EVID|VALID|PLAN)-[A-Za-z0-9_-]+$/.test(id) || id === "CODE_PROFILE") {
    const state = await import("./state.js");
    const pack = id.startsWith("EVID-") ? await state.loadEvidencePack(workspace, id) : id.startsWith("VALID-") ? await state.loadValidationPack(workspace, id) : id.startsWith("PLAN-") ? await state.loadPremiumProbePack(workspace, id) : await state.loadCodeProfile(workspace);
    if (!pack) throw new Error("Unknown durable pack");
    return { artifactId: id, kind: id.split("-")[0], metadata: { taskId: "taskId" in pack ? pack.taskId : null }, payload: pack };
  }
  if (!/^ART-[a-f0-9]{24}$/.test(id)) throw Object.assign(new Error("TOOL_ARGUMENT_INVALID: Invalid artifact handle: use the exact ART/EVID/VALID/PLAN/CHK/GITOP handle returned by a tool, not a kind or guessed token."),{code:'TOOL_ARGUMENT_INVALID'});
  const record = JSON.parse(await readFile(path.join(root(workspace), `${id}.json`), "utf8"));
  if (record.schemaVersion === 2) {
    const serialized = typeof record.payload === "string" ? record.payload : JSON.stringify(record.payload, null, 2);
    const expected = `ART-${createHash("sha256").update(JSON.stringify([record.kind, record.metadata, serialized])).digest("hex").slice(0,24)}`;
    if (record.artifactId !== id || expected !== id) throw new Error("Artifact content hash mismatch");
  }
  return record;
}
export async function listArtifactMetadata(workspace: string | undefined, kind?: string, taskId?: string): Promise<ArtifactMeta[]> {
  const index = await metadataIndex(workspace);
  // Other MCP instances publish immutable artifacts into the same workspace.
  // Refresh only unknown IDs; warm reads retain the small metadata index.
  const dir=root(workspace);
  for(const file of (await readdir(dir)).filter(f=>/^ART-[a-f0-9]{24}\.json$/.test(f) && !index.has(f.slice(0,-5)))) {
    let meta:ArtifactMeta;
    try {meta=JSON.parse(await readFile(path.join(dir,"index",file),"utf8"));}
    catch(error:any) {
      if(error.code!=="ENOENT")throw error;
      const artifact=JSON.parse(await readFile(path.join(dir,file),"utf8"));
      meta={artifactId:artifact.artifactId,kind:artifact.kind,metadata:artifact.metadata,createdAt:artifact.createdAt,role:artifact.payload?.role};
    }
    index.set(meta.artifactId,meta);addLatest(dir,meta);
  }
  return [...index.values()].filter(a => (!kind || a.kind === kind) && (!taskId || a.metadata.taskId === taskId)).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
}
export async function latestArtifact(workspace: string | undefined, kind: string, taskId?: string, role?: string) {
  await metadataIndex(workspace);
  let meta = latest.get(root(workspace))?.get(selector(kind, taskId, role));
  try { const persisted: ArtifactMeta = JSON.parse(await readFile(pointerPath(workspace, selector(kind, taskId, role)), "utf8")); if (!meta || persisted.createdAt >= meta.createdAt) meta = persisted; } catch(e: any) { if (e.code !== "ENOENT") throw e; }
  return meta ? loadArtifact(workspace, meta.artifactId) : null;
}
export async function listArtifacts(workspace: string | undefined, kind?: string, taskId?: string): Promise<any[]> {
  if (kind === "SUPERVISION_CHECKPOINT") return listCheckpoints(workspace, taskId);
  return Promise.all((await listArtifactMetadata(workspace, kind, taskId)).map(a => loadArtifact(workspace, a.artifactId)));
}
export async function updateArtifact(_workspace: string | undefined, _id: string, _payload: unknown) { throw new Error("ART handles are immutable; use updateCheckpoint for UUID execution state"); }
export async function updateCheckpoint(workspace: string | undefined, id: string, payload: unknown) {
  if (!/^CHK-[a-f0-9-]{36}$/.test(id)) throw new Error("ART handles are immutable; use UUID checkpoint records for mutable execution state");
  const artifact = await loadArtifact(workspace, id);
  const file = path.join(root(workspace), "checkpoints", `${id}.json`), temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify({ ...artifact, updatedAt: new Date().toISOString(), payload }), "utf8"); await rename(temp, file);
}
export async function saveCheckpoint(workspace: string | undefined, payload: unknown, metadata: Record<string, unknown>) {
  const dir = path.join(root(workspace), "checkpoints"); await mkdir(dir, { recursive: true });
  const artifactId = `CHK-${randomUUID()}`, kind = "SUPERVISION_CHECKPOINT";
  await writeFile(path.join(dir, `${artifactId}.json`), JSON.stringify({ schemaVersion: 1, artifactId, kind, metadata, payload, createdAt: new Date().toISOString() }), { flag: "wx" });
  return { artifactId, kind };
}
export async function listCheckpoints(workspace?: string, taskId?: string) {
  let files: string[] = []; try { files = await readdir(path.join(root(workspace), "checkpoints")); } catch(e: any) { if (e.code !== "ENOENT") throw e; }
  const legacy = await listArtifactMetadata(workspace, "SUPERVISION_CHECKPOINT", taskId);
  const records = await Promise.all([...legacy.map(m => m.artifactId), ...files.filter(f => /^CHK-[a-f0-9-]{36}\.json$/.test(f)).map(f => f.slice(0,-5))].map(id => loadArtifact(workspace, id)));
  return records.filter(a => !taskId || a.metadata.taskId === taskId).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
}
export async function artifactRead(workspace: string | undefined, id: string, options: { section?: string; offset?: number; limit?: number; taskId?: string; allowGlobalKinds?: string[] } = {}) {
  const a = await loadArtifact(workspace, id);
  const allowedGlobalKinds = new Set(["CODE_PROFILE", "TOOL_FAILURE_ARTIFACT", "SHADOW_PATCH", "PATCH_GRAPH", ...(options.allowGlobalKinds ?? [])]);
  const taskMismatch = Boolean(options.taskId && a.metadata.taskId !== options.taskId);
  if (taskMismatch && !(a.metadata.taskId == null && allowedGlobalKinds.has(a.kind))) throw new Error("Artifact belongs to a different task");
  let payload = a.payload, source:Record<string,unknown>|undefined;
  if (options.section) {
    // A virtual selector avoids serializing source JSON inside page JSON, and
    // avoids storing a second copy of the bytes. Authority was checked above.
    const sourceText=options.section==='sourceText'&&['TOOL_OBSERVATION','SOURCE_INSPECTION'].includes(a.kind)&&typeof payload?.result?.output==='string'&&(a.kind==='SOURCE_INSPECTION'||['repo_read','context_read'].includes(payload?.tool));
    if(sourceText){
      source=Object.fromEntries(['root','path','sha256','startLine','endLine','nextStartLine','totalLines','truncatedByLines','truncatedByCharacters','evidenceArtifactId'].filter(key=>payload.result[key]!==undefined).map(key=>[key,payload.result[key]]));
      payload=payload.result.output;
    }
    else {
      if (!payload || typeof payload !== "object" || !Object.hasOwn(payload, options.section)) {
        const availableSections=payload&&typeof payload==='object'?Object.keys(payload).slice(0,12):[];
        const error=new Error("TOOL_ARGUMENT_INVALID: Unknown artifact section. Use one of: "+availableSections.join(", ")+"; or omit section and follow nextOffset.");
        Object.assign(error,{code:'TOOL_ARGUMENT_INVALID',availableSections,correctedArguments:{artifactId:id,offset:options.offset??0,limit:Math.min(options.limit??2000,3000)},correctedSuggestion:'Retry artifact_read with correctedArguments, omitting section; choose only an availableSections value for a specific field. Follow nextOffset.'});
        throw error;
      }
      payload = payload[options.section];
    }
  }
  const text = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
  const offset = Math.max(0, Math.floor(options.offset || 0));
  const limit = Math.max(1, Math.min(12000, Math.floor(options.limit || 4000)));
  const end = Math.min(text.length, offset + limit);
  return { artifactId: id, kind: a.kind, metadata: a.metadata, ...(source?{source}:{}), section: options.section || null, offset, content: text.slice(offset, end), totalCharacters: text.length, truncated: end < text.length, nextOffset: end < text.length ? end : null };
}
export async function sourceInspectionForArtifact(workspace:string|undefined, record:any):Promise<any|null> {
  if(record.kind==='SOURCE_INSPECTION')return record;
  const id=record.kind==='TOOL_OBSERVATION'&&['repo_read','artifact_read'].includes(record.payload?.tool)?record.payload?.result?.evidenceArtifactId:null;
  return typeof id==='string'?sourceInspectionForArtifact(workspace,await loadArtifact(workspace,id)):null;
}
export async function assertCurrentSourceEvidence(workspace:string|undefined,task:any,coverage:any,currentHash:()=>Promise<string>) {
  const ids=new Set<string>(([...(coverage?.criteria??[]),...(coverage?.requirements??[])].flatMap(row=>String(row.evidence??'').match(/ART-[a-f0-9]{24}/g)??[])));
  let hash:string|undefined;
  for(const id of ids){
    let a:any;try{a=await loadArtifact(workspace,id);}catch{throw new Error('COMPLETION_CLAIM_GUARD: FINAL citation cannot be resolved '+id);}
    const inspection=await sourceInspectionForArtifact(workspace,a);
    if(!inspection)continue;
    if(inspection.metadata.taskId!==task.id)throw new Error('COMPLETION_CLAIM_GUARD: FINAL source citation belongs to another task '+id);
    hash??=await currentHash();
    if(inspection.metadata.requirementVersion!==(task.requirementVersion??1)||!hash||inspection.payload.sourceHash!==hash)
      throw new Error('COMPLETION_CLAIM_GUARD: FINAL source citation is stale or unverifiable '+id+'; reread the current candidate with repo_read. Historical source may inform debugging but cannot certify current FINAL criteria.');
  }
}
export async function sourceEvidenceStatus(workspace:string|undefined,task:any,coverage:any,currentHash:()=>Promise<string>){
  try{await assertCurrentSourceEvidence(workspace,task,coverage,currentHash);return {ready:true,stale:false,message:null};}
  catch(error:any){const message=String(error.message);if(!message.startsWith('COMPLETION_CLAIM_GUARD:'))throw error;return {ready:false,stale:message.includes('FINAL source citation is stale or unverifiable'),message};}
}
export function makeArtifactReadTool(workspace: string | undefined, taskId?: string, currentSourceHash?:()=>Promise<string>) {
  return defineTool("artifact_read", {
    description: "Read a bounded section/range of a persisted artifact handle. Increase offset using nextOffset; never inject full logs by default.",
    parameters: z.object({ artifactId: z.string(), section: z.string().optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).describe('Characters requested; values above 12000 are clamped to 12000, then the session inline envelope limit applies. Follow returned nextOffset.').default(4000),historical:z.boolean().default(false),historicalReason:z.string().trim().min(1).optional() }).refine(input=>!input.historical||Boolean(input.historicalReason),{message:'historical=true requires historicalReason'}),
    skipPermission: true, handler: async ({ artifactId, historical, historicalReason, ...options }) => {
      const page=await artifactRead(workspace, artifactId, { ...options, taskId: taskId ?? "__unassigned_worker__", allowGlobalKinds: ["CODE_PROFILE"] });
      if(!currentSourceHash)return page;
      const a=await loadArtifact(workspace,artifactId),inspection=await sourceInspectionForArtifact(workspace,a);
      if(!inspection)return page;
      const currentHash=await currentSourceHash(),recordedHash=inspection.payload.sourceHash??null;
      const current=typeof recordedHash==='string'&&/^[a-f0-9]{64}$/.test(recordedHash)&&recordedHash===currentHash;
      const freshness={mode:historical?'historical':'current',status:current?'current':'stale_or_unverifiable',recordedHash,currentHash,...(historical?{historicalReason}:{}),currentFinalEligible:current};
      if(!historical&&freshness.status!=='current')return {blocked:true,reason:'source_inspection_stale',artifactId,sourceFreshness:freshness,next:{tool:'repo_read',operation:'read',path:inspection.payload.path},guidance:'No historical source text returned. Read the current candidate. Use historical=true with historicalReason only to inspect prior evidence; it cannot certify current FINAL.'};
      return {...page,sourceFreshness:freshness};
    },
  });
}
