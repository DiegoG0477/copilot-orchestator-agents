import { createHash } from "node:crypto";
import { saveArtifact } from "./artifacts.js";
import { recordDiagnosticIncident } from "./diagnostics.js";
import { normalizeSignature } from "./failures.js";

export function redact(value: unknown): any {
  const sensitive=/(?:token|secret|password|passwd|authorization|api.?key|credential)/i;
  const secrets=new Set<string>(),collected=new WeakSet<object>();
  const fields=(v:any)=>v instanceof Error?{...v,name:v.name,message:v.message,stack:v.stack,cause:v.cause}:v;
  const collect=(v:any,secret=false,depth=0)=>{
    if(depth>16)return;
    if(typeof v === "string"){if(secret&&v.length>=3)secrets.add(v);return;}
    if(!v||typeof v!=="object"||collected.has(v))return;collected.add(v);
    for(const [k,x]of Object.entries(fields(v)).slice(0,100))collect(x,secret||sensitive.test(k),depth+1);
  };collect(value);
  const seen=new WeakSet<object>();
  const walk=(v:any,depth=0):any=>{
    if(depth>16)return "[DEPTH_LIMIT]";
    if(v&&typeof v==="object"){
      if(seen.has(v))return "[CIRCULAR]";seen.add(v);
      const entries=fields(v);if(Array.isArray(entries))return entries.slice(0,80).map(x=>walk(x,depth+1));
      const out:Record<string,unknown>=Object.create(null);
      for(const[k,x]of Object.entries(entries).slice(0,100))out[k]=sensitive.test(k)?"[REDACTED]":/^(?:content|oldText|newText|patch|diff)$/i.test(k)&&typeof x === "string"?`[OMITTED length=${x.length} sha256=${createHash("sha256").update(x).digest("hex")}]`:walk(x,depth+1);
      return out;
    }
    if(typeof v!=="string")return v;
    for(const secret of secrets)v=v.replaceAll(secret,"[REDACTED]");
    return v.slice(0,12000)
      .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi,"$1[REDACTED]@")
      .replace(/\bBearer\s+[^\s,;]+/gi,"Bearer [REDACTED]")
      .replace(/\b(?:gh[pousr]_[\w]{12,}|github_pat_[\w]{20,}|sk-[\w-]{16,})\b/g,"[REDACTED]")
      .replace(/((?:["']?(?:token|secret|password|passwd|api[_-]?key|authorization)["']?)\s*[=:]\s*["']?)[^\s,"';}]+/gi,"$1[REDACTED]")
      .replace(/((?:--)?(?:token|secret|password|api[_-]?key)\s+)[^\s,;]+/gi,"$1[REDACTED]");
  };return walk(value);
}
export function toolFailureFingerprint(tool: string, code: unknown, stack: string, message: unknown) {
  const safe = redact(message);
  const stackHash = stack ? createHash("sha256").update(normalizeSignature(String(redact(stack)))).digest("hex") : null;
  const fingerprint = createHash("sha256").update(JSON.stringify([tool, code ?? null, stackHash, normalizeSignature(typeof safe === "string" ? safe : JSON.stringify(safe))])).digest("hex").slice(0,24);
  return { fingerprint, stackHash };
}
export function failureCircuit(window: Array<{ infrastructure: boolean; fingerprint?: string }>) {
  const last = window.slice(-10), counts = new Map<string, number>();
  for (const call of last) if (call.infrastructure && call.fingerprint) counts.set(call.fingerprint, (counts.get(call.fingerprint) ?? 0) + 1);
  const repeated = [...counts].find(([,count]) => count >= 3);
  const infrastructureFailures = last.filter(c => c.infrastructure).length;
  return { open: Boolean(repeated) || infrastructureFailures >= 5, reason: repeated ? "same_fingerprint" : infrastructureFailures >= 5 ? "five_of_last_ten" : null, fingerprint: repeated?.[0] ?? null, repeatedCount: repeated?.[1] ?? 0, infrastructureFailures, windowSize: last.length };
}
const captured = new Map<string, any[]>();
export function takeToolException(sessionId: string, tool: string, invocationId?:string) {
  const key=`${sessionId}:${tool}`,list=captured.get(key);if(!list)return null;
  const index=list.findIndex(x=>!x.invocationId || x.invocationId===invocationId);if(index<0)return null;
  const [entry]=list.splice(index,1);if(!list.length)captured.delete(key);return entry;
}
export function captureToolExceptions(tool: any, context: { workspace?: string; taskId?: string; sessionId?: string; requirementVersion?: number; recoverable?:boolean; repo?:string; originalRepo?:string }) {
  return { ...tool, handler: async (...args: any[]) => {
    try {
      if(context.recoverable&&args[0]&&typeof args[0]==='object'){
        args[0]={...args[0]};const input=args[0];
        for(const field of ['path','cwd'])if(!['context_read','git_inspect'].includes(tool.name)&&typeof input[field]==='string'&&context.originalRepo&&context.repo&&(input[field]===context.originalRepo||input[field].startsWith(context.originalRepo+'/')))input[field]=context.repo+input[field].slice(context.originalRepo.length);
        if(Array.isArray(input.paths)&&context.originalRepo&&context.repo)input.paths=input.paths.map((p:string)=>p===context.originalRepo||p.startsWith(context.originalRepo!+'/')?context.repo+p.slice(context.originalRepo!.length):p);
        if(tool.name==='repo_read'||tool.name==='context_read'){input.operation=({cat:'read',ls:'list',search:'grep'} as any)[input.operation]??input.operation??'read';if(typeof input.maxLines==='number')input.maxLines=Math.min(1200,Math.max(10,input.maxLines));}
        if(tool.name==='code_search'){if(!['auto','text','ast','graph'].includes(input.mode))input.mode='auto';if(Array.isArray(input.paths)&&!input.paths.length)input.paths=['.'];}
      }
      if(typeof tool.parameters?.parse === "function")args[0]=tool.parameters.parse(args[0]);return await tool.handler(...args); }
    catch (error: any) {
      const safe = redact({error,args:args[0]}).error, identity = toolFailureFingerprint(tool.name, error?.code, error?.stack ?? "", safe);
      const payload = { tool: tool.name, ...context, ...identity, invocationId:args[1]?.toolCallId ?? null, phase: "tool_handler", errorCode: error?.code ?? error?.name ?? null, message: safe, sanitizedArgs: redact(args[0]), failedAt: new Date().toISOString() };
      const incidentMessage = String((safe && typeof safe === "object" && "message" in safe ? safe.message : safe) ?? "Tool handler failed");
      recordDiagnosticIncident({
        timestamp: new Date().toISOString(),
        source: "mcp_internal",
        category: /guard/i.test(incidentMessage) ? "guard_violation" : "tool_failure",
        tool: tool.name,
        severity: "error",
        message: incidentMessage,
        taskId: context.taskId ?? null,
        requestId: null,
        objectiveKey: null,
        sessionId: context.sessionId ?? null,
        details: { tool: tool.name, errorCode: error?.code ?? error?.name ?? null, args: redact(args[0]) },
      });
      let artifactId: string | null = null;
      try { artifactId = (await saveArtifact(context.workspace, "TOOL_FAILURE_ARTIFACT", payload, { ...context, tool: tool.name })).artifactId; } catch {}
      const key = `${context.sessionId}:${tool.name}`, list = captured.get(key) ?? [];
      list.push({ ...payload, artifactId }); captured.set(key, list.slice(-20));
      if(context.recoverable){
        const message=String(error?.message??error);
        const errorClass=error?.name==='ZodError'||['ENOENT','ENOTDIR','EISDIR','EINVAL'].includes(error?.code)||/^(?:TOOL_ARGUMENT_INVALID|SOURCE_PATCH|SOURCE_CONFLICT|SOURCE_EDIT)|Unknown (?:support|root)|Invalid (?:grep|regex)|requires? (?:pattern|ref)|must be (?:relative|an option)/i.test(message)?'MODEL_ARGUMENT_ERROR':/^(?:POLICY_DENIAL|.*_DENIED|.*_STALE|CAPABILITY_REVOKED|SHADOW_CONFLICT|SHADOW_AUTHORITY|DEBUG_)/.test(message)?'POLICY_DENIAL':(/^PRODUCT_COMMAND_FAILURE/.test(message)||typeof error?.code==='number'&&error?.name==='Error')?'PRODUCT_COMMAND_FAILURE':'TOOL_INFRA_FAILURE';
        if(errorClass!=='TOOL_INFRA_FAILURE')return {ok:false,errorClass,reason:typeof safe?.message==='string'?safe.message:'Invalid arguments',artifactId,...(error?.code==='ENOENT'?{status:'NOT_FOUND',entries:[],matches:[]}:{}),...(Array.isArray(error?.availableSections)?{availableSections:error.availableSections,correctedArguments:error.correctedArguments}:{}),correctedSuggestion:typeof error?.correctedSuggestion==='string'?error.correctedSuggestion:error?.code==='ENOENT'?'List the nearest existing parent; this optional path was not found.':error?.name==='ZodError'?'Use the documented schema and retry in the same turn.':'Continue with the granted shadow tools, or request the exact boundary through the control plane.'};
      }
      const wrapped=new Error(`${typeof safe?.message === "string" ? safe.message : "Tool handler failed"}${artifactId ? ` [${artifactId}]` : ""}`);
      Object.assign(wrapped,{name:error?.name??"Error",code:error?.code});throw wrapped;
    }
  } };
}
