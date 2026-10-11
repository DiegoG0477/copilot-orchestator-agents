import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { guardedSourceEdit } from "./sourceio.js";
import { normalizedScope, safeRepoPath } from "./capabilities.js";
import { protectedExec } from "./workerexec.js";
import { validateSupportRoot } from "./readroots.js";
import { assertWorkTurn, type WorkTurn } from "./turns.js";
import { captureToolExceptions } from "./toolhealth.js";
import { saveArtifact } from "./artifacts.js";
import { safeUsageSnapshot, attachTurnTelemetry } from "./telemetry.js";
import { resolveModelProfile } from "./models.js";
import { saveRun } from "./state.js";

// One cheap scoped worker writes a whole file (for example a self-contained HTML); 120 s was too short for that.
const UTILITY_TURN_TIMEOUT_MS = Math.max(60_000, Number(process.env.ORCHESTRATOR_UTILITY_TURN_TIMEOUT_MS || 900_000));
export type UtilityScope ={ workspaceRoot: string; inputPaths: string[]; outputDirectories: string[]; exactPaths?: string[]; allowCreate: boolean; allowDelete: boolean; networkPolicy: "none" };
export async function utilityScope(input: UtilityScope) {
  const root = await realpath(input.workspaceRoot);
  if (await validateSupportRoot(root, true) !== "directory") throw new Error("UTILITY_SCOPE_DENIED: explicit directory workspace required");
  if (input.networkPolicy !== "none") throw new Error("UTILITY_SCOPE_DENIED: utility network defaults to none; network escalation needs engineering authority");
  const writeScope = normalizedScope(root, { exactPaths: input.exactPaths ?? [], allowedDirectories: input.outputDirectories, allowCreate: input.allowCreate, allowDelete: input.allowDelete });
  const inputPaths = input.inputPaths.map(p => {
    if (path.isAbsolute(p) || !p || p !== path.posix.normalize(p)) throw new Error("UTILITY_SCOPE_DENIED: explicit relative input paths required");
    safeRepoPath(root, p); return p;
  });
  return { ...input, workspaceRoot: root, inputPaths, writeScope };
}
async function readBytes(root: string, file: string) {
  const target = safeRepoPath(root,file), fd = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const s = await fd.stat();
    if (!s.isFile() || s.nlink !== 1 || s.size > 2 * 1024 * 1024) throw new Error("UTILITY_INPUT_DENIED: bounded regular file required");
    const buffer = Buffer.alloc(2 * 1024 * 1024 + 1); let n = 0;
    while (n < buffer.length) { const r = await fd.read(buffer,n,buffer.length-n,n); if (!r.bytesRead) break; n += r.bytesRead; }
    if (n > 2 * 1024 * 1024) throw new Error("UTILITY_INPUT_DENIED: file grew beyond limit");
    return buffer.subarray(0,n);
  } finally { await fd.close(); }
}
export type UtilityCheck = { directory: string; expectedFileCount?: number; namePattern?: string; expectedRecords?: number; delimiter?: string; format?: "text" | "json" | "csv" | "zip" };
export async function utilityValidate(scope: UtilityScope, check: UtilityCheck) {
  const s = await utilityScope(scope);
  if (!s.writeScope.allowedDirectories.includes(check.directory)) throw new Error("UTILITY_SCOPE_DENIED: validation directory outside outputs");
  const directory = await realpath(path.join(s.workspaceRoot,check.directory));
  if (directory !== path.join(s.workspaceRoot,check.directory)) throw new Error("UTILITY_SCOPE_DENIED: aliased output directory");
  const entries = await readdir(directory,{withFileTypes:true});
  if (entries.length > 10000 || entries.some(e => !e.isFile())) throw new Error("UTILITY_VALIDATION_FAILED: bounded regular output files required");
  const pattern = check.namePattern ? new RegExp(check.namePattern) : null;
  let records = 0;
  for (const e of entries) {
    if (pattern && !pattern.test(e.name)) throw new Error(`UTILITY_VALIDATION_FAILED: unexpected output name ${e.name}`);
    const bytes=await readBytes(s.workspaceRoot,path.join(check.directory,e.name));
    if(check.format === "zip") {
      const staging=await mkdtemp(path.join(os.tmpdir(),"orch-zip-"));
      try {
        await writeFile(path.join(staging,"input.zip"),bytes);
        const script=`import zipfile,pathlib
with zipfile.ZipFile('input.zip') as z:
 items=z.infolist()
 assert len(items)<=10000 and sum(i.file_size for i in items)<=33554432
 assert all(not pathlib.PurePosixPath(i.filename).is_absolute() and '..' not in pathlib.PurePosixPath(i.filename).parts for i in items)
 assert z.testzip() is None
 print(len([i for i in items if not i.is_dir()]))`;
        const result=await protectedExec(staging,"python3",["-I","-S","-c",script],".",15000,{utilityExecution:true,networkPolicy:"none"});
        if(result.exitCode!==0 || result.timedOut || !/^\d+\s*$/.test(result.stdout))throw new Error("UTILITY_VALIDATION_FAILED: archive CRC/layout validation failed");
        records+=Number(result.stdout);continue;
      }finally{await rm(staging,{recursive:true,force:true});}
    }
    const text=bytes.toString("utf8");
    records += check.format === "json" ? (() => { const v = JSON.parse(text); return Array.isArray(v) ? v.length : 1; })() : check.format === "csv" ? Math.max(0,parseCsv(text,check.delimiter??",").length-1) : text.split(/\r?\n/).filter(Boolean).length;
  }
  if (check.expectedFileCount != null && entries.length !== check.expectedFileCount) throw new Error("UTILITY_VALIDATION_FAILED: output file count differs");
  if (check.expectedRecords != null && records !== check.expectedRecords) throw new Error("UTILITY_VALIDATION_FAILED: record count differs");
  return { ok: true, files: entries.map(e=>e.name).sort(), fileCount: entries.length, records };
}
// RFC 4180 fields, including quoted delimiters/newlines and escaped quotes.
export function parseCsv(text: string, delimiter = ",") {
  if (delimiter.length !== 1 || /["\r\n]/.test(delimiter)) throw new Error("Invalid CSV delimiter");
  const rows: string[][] = []; let row: string[] = [], field = "", quoted = false, closed = false;
  text = text.replace(/^\uFEFF/,"");
  for (let i=0;i<text.length;i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i+1] === '"') { field += '"'; i++; } else { quoted=false; closed=true; } } else field+=c; }
    else if (c === '"' && field === "" && !closed) quoted=true;
    else if (c === delimiter) { row.push(field); field=""; closed=false; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i+1] === "\n") i++; row.push(field); rows.push(row); row=[]; field=""; closed=false; }
    else { if (closed || c === '"') throw new Error("Invalid CSV quoting"); field+=c; }
  }
  if (quoted) throw new Error("Unclosed CSV field");
  if (field || row.length || closed) { row.push(field); rows.push(row); }
  return rows;
}
const csvField = (v: string, delimiter: string) => v.includes(delimiter) || /["\r\n]/.test(v) ? '"'+v.replaceAll('"','""')+'"' : v;
export async function splitCsv(scope: UtilityScope, input: string, outputDirectory: string, groupColumn: string, delimiter = ",") {
  const s = await utilityScope(scope);
  if (!s.inputPaths.includes(input) || !s.writeScope.allowedDirectories.includes(outputDirectory)) throw new Error("UTILITY_SCOPE_DENIED: input/output outside scope");
  const rows = parseCsv((await readBytes(s.workspaceRoot,input)).toString("utf8"),delimiter), header = rows.shift() ?? [];
  const index = header.indexOf(groupColumn);
  if (index < 0 || header.lastIndexOf(groupColumn) !== index) throw new Error("CSV group column missing or ambiguous");
  const groups = new Map<string,string[][]>();
  for (const row of rows) {
    if (row.length !== header.length) throw new Error("CSV row width differs from header");
    const key = row[index];
    if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,120}$/u.test(key) || key === "." || key === "..") throw new Error("UTILITY_SCOPE_DENIED: group key is not a safe filename");
    const group = groups.get(key) ?? []; group.push(row); groups.set(key,group);
  }
  if (!s.allowCreate || groups.size > 10000) throw new Error("UTILITY_SCOPE_DENIED: bounded creation required");
  // Preflight every target before any publication; existing outputs are never overwritten.
  for (const key of groups.keys()) { const target = safeRepoPath(s.workspaceRoot,path.join(outputDirectory,key+".txt")); try { const fd=await open(target,"r"); await fd.close(); throw new Error("UTILITY_OUTPUT_EXISTS: preserve existing outputs"); } catch(e:any) { if (e.code !== "ENOENT") throw e; } }
  const caps = { writeScope:s.writeScope, networkPolicy:"none" as const };
  const outputs=[];
  for (const [key,records] of groups) {
    const file = path.join(outputDirectory,key+".txt"), content = [header,...records].map(r=>r.map(v=>csvField(v,delimiter)).join(delimiter)).join("\n")+"\n";
    await guardedSourceEdit(s.workspaceRoot,caps,{path:file,operation:"create",content}); outputs.push({ path:file, records:records.length, sha256:createHash("sha256").update(content).digest("hex") });
  }
  if (!groups.size) await mkdir(path.join(s.workspaceRoot,outputDirectory),{recursive:true});
  const validation = await utilityValidate(s,{directory:outputDirectory,expectedFileCount:groups.size,expectedRecords:rows.length,format:"csv",delimiter});
  return { outputs, validation, inputRecords:rows.length, rowsPreserved:true };
}

export function registerUtilityTools(server: any, runtime: { getClient: () => Promise<any> }) {
  const scopeSchema = z.object({ workspaceRoot:z.string().min(1), inputPaths:z.array(z.string()).default([]), outputDirectories:z.array(z.string()).default([]),exactPaths:z.array(z.string()).default([]), allowCreate:z.boolean().default(true), allowDelete:z.boolean().default(false), networkPolicy:z.literal("none").default("none") });
  const checkSchema = z.object({ directory:z.string(), expectedFileCount:z.number().int().min(0).optional(), namePattern:z.string().max(240).optional(), expectedRecords:z.number().int().min(0).optional(), delimiter:z.string().length(1).optional(),format:z.enum(["text","json","csv","zip"]).default("text") });
  server.registerTool("utility_validate",{ description:"Validate scoped utility output counts/names/records/JSON without Git, sprint or model calls.", inputSchema:z.object({workspace:z.string().optional(),scope:scopeSchema,check:checkSchema}) },async({scope,check}:any)=>({content:[{type:"text",text:JSON.stringify(await utilityValidate(scope,check))}]}));
  server.registerTool("utility_run",{ description:"Execute a repositoryless utility. csv_split uses a deterministic fast path; instruction uses one cheap scoped worker. No Git, baseline, Scout, PLAN or sprint. Network isolated.", inputSchema:z.object({ workspace:z.string().optional(), scope:scopeSchema, instruction:z.string().optional(), csvSplit:z.object({input:z.string(),outputDirectory:z.string(),groupColumn:z.string(),delimiter:z.string().length(1).default(",")}).optional(), check:checkSchema.optional() }) },async({workspace,scope,instruction,csvSplit,check}:any)=>{
    const s=await utilityScope(scope), sessionId=`utility-${randomUUID()}`, taskId=sessionId;
    const { currentWorkTurn } = await import("./turns.js"); const authority=currentWorkTurn();
    if (!authority) throw new Error("TURN_TOKEN_REQUIRED");
    if (workspace !== s.workspaceRoot) throw new Error("UTILITY_SCOPE_DENIED: turn workspace must equal explicit utility root");
    const startedAt=new Date().toISOString();
    if (csvSplit) {
      try {
        const result=await splitCsv(s,csvSplit.input,csvSplit.outputDirectory,csvSplit.groupColumn,csvSplit.delimiter);
        await saveRun(workspace,{runId:sessionId,kind:"utility.run",executionMode:"ADHOC_UTILITY",orchestrationEligible:false,taskId,createdAt:startedAt,finishedAt:new Date().toISOString(),result,aiCredits:0,orchestrationTax:1});
        return {content:[{type:"text",text:JSON.stringify({sessionId,...result})}]};
      } catch(error) {
        await saveRun(workspace,{runId:sessionId,kind:"utility.run",executionMode:"ADHOC_UTILITY",orchestrationEligible:false,taskId,createdAt:startedAt,finishedAt:new Date().toISOString(),error:error instanceof Error?error.message:String(error),aiCredits:0,orchestrationTax:1});throw error;
      }
    }
    if (!instruction?.trim()) throw new Error("Utility instruction or csvSplit required");
    const staging=await mkdtemp(path.join(os.tmpdir(),"orch-utility-"));
    const assertAuthority=()=>assertWorkTurn(authority as WorkTurn);
    const read=async(file:string,encoding:"utf8"|"base64"="utf8")=>{ await assertAuthority(); if(!s.inputPaths.includes(file) && !s.writeScope.allowedDirectories.some(d=>file.startsWith(d+"/"))) throw new Error("UTILITY_SCOPE_DENIED: path not declared"); const b=await readBytes(s.workspaceRoot,file); return {content:b.toString(encoding),encoding,sha256:createHash("sha256").update(b).digest("hex")}; };
    const tools=[
      defineTool("utility_read",{description:"Read one explicitly scoped input.",parameters:z.object({path:z.string(),encoding:z.enum(["utf8","base64"]).default("utf8")}),handler:({path:file,encoding})=>read(file,encoding)}),
      defineTool("utility_write",{description:"Publish a bounded output using CAS. Existing files require expectedHash; deletion requires explicit authority.",parameters:z.object({path:z.string(),content:z.string().max(3*1024*1024).optional(),encoding:z.enum(["utf8","base64"]).default("utf8"),operation:z.enum(["create","replace","delete"]).default("create"),expectedHash:z.string().optional()}),handler:async input=>{await assertAuthority();
        const bytes=input.encoding==="base64" && input.content!=null?Buffer.from(input.content,"base64"):input.content;
        if(Buffer.isBuffer(bytes) && bytes.toString("base64")!==input.content)throw new Error("UTILITY_OUTPUT_DENIED: canonical base64 required");
        return guardedSourceEdit(s.workspaceRoot,{writeScope:s.writeScope},{...input,content:bytes});}}),
      defineTool("utility_exec",{description:"Execute bounded Python on isolated copies of the declared inputs. Filesystem RO, private /tmp, no network. Return transformed data on stdout; publish with utility_write.",parameters:z.object({script:z.string().max(24000),timeoutMs:z.number().min(1000).max(60000).default(30000)}),handler:async({script,timeoutMs})=>{await assertAuthority();return protectedExec(staging,"python3",["-I","-S","-c",script],".",timeoutMs,{utilityExecution:true,networkPolicy:"none"});}}),
    ].map(t=>captureToolExceptions(t,{workspace,taskId,sessionId}));
    let session:any, collector:any, before:any;
    try {
      for(const file of s.inputPaths){const b=await readBytes(s.workspaceRoot,file);await mkdir(path.dirname(path.join(staging,file)),{recursive:true});await writeFile(path.join(staging,file),b);}
      const profile=await resolveModelProfile("writer"); session=await(await runtime.getClient()).createSession({sessionId,model:profile.model,workingDirectory:staging,tools,availableTools:tools.map(t=>t.name),sessionLimits:{maxAiCredits:30},hooks:{onPreToolUse:async(i:any)=>({permissionDecision:tools.some(t=>t.name===i.toolName)?"allow":"deny"})},onPermissionRequest:async()=>({kind:"approve-once"})});
      before=await safeUsageSnapshot(session);collector=attachTurnTelemetry(session,{workspace,taskId,sessionId});
      const response=await session.sendAndWait({prompt:`Perform this utility yourself. Only declared inputs/outputs are available. No Git/sprint/Scout/Planner. Use utility_exec for deterministic processing and utility_write to publish outputs; preserve existing bytes. Scope: ${JSON.stringify(s)}\n${instruction}`},UTILITY_TURN_TIMEOUT_MS);
      await collector.flushFailures();if(collector.liveSnapshot().circuitBreakerTriggered)throw new Error("UTILITY_TOOL_HEALTH_CIRCUIT_BREAKER");
      const validation=check?await utilityValidate(s,check):await Promise.all(s.outputDirectories.map(directory=>utilityValidate(s,{directory})));
      const resultArtifact=await saveArtifact(workspace,"UTILITY_RESULT",{content:response?.data?.content,validation},{taskId,sessionId});
      await saveRun(workspace,{runId:sessionId,kind:"utility.run",executionMode:"ADHOC_UTILITY",orchestrationEligible:false,taskId,sessionId,createdAt:startedAt,finishedAt:new Date().toISOString(),telemetry:collector.finish(before,await safeUsageSnapshot(session)),artifactId:resultArtifact.artifactId,orchestrationTax:1});
      return {content:[{type:"text",text:JSON.stringify({sessionId,artifactId:resultArtifact.artifactId,result:response?.data?.content,validation})}]};
    } catch(error){await collector?.flushFailures();await saveRun(workspace,{runId:sessionId,kind:"utility.run",executionMode:"ADHOC_UTILITY",orchestrationEligible:false,taskId,sessionId,error:error instanceof Error?error.message:String(error),createdAt:startedAt,finishedAt:new Date().toISOString(),...(collector?{telemetry:collector.finish(before,await safeUsageSnapshot(session))}:{})});throw error;}
    finally {try{await session?.abort();await session?.disconnect();}finally{await rm(staging,{recursive:true,force:true});}}
  });
}
