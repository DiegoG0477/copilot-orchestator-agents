import { execFileSync, spawn } from "node:child_process";
import { realpathSync, existsSync, lstatSync, readdirSync, openSync, closeSync, fstatSync, constants } from "node:fs";
import path from "node:path";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { saveArtifact } from "./artifacts.js";
import { assertWriteAllowed, resolveCapabilities, type CapabilitySource, type WorkerCapabilities } from "./capabilities.js";
import { enforceCommandPolicy, trustedProgram } from "./commandpolicy.js";
import { serialized } from "./failures.js";
// Older bubblewrap releases can retain setup/control descriptors at exec.
// Close them inside the completed namespace before handing authority to the command.
const CLOSE_FDS_AND_EXEC = [
  "import os, sys",
  'for name in os.listdir("/proc/self/fd"):',
  "    if int(name) > 2:",
  "        try: os.close(int(name))",
  "        except OSError: pass",
  "os.execv(sys.argv[1], sys.argv[1:])",
].join("\n");
const active = new Map<string, Set<{ abort: () => void; done: Promise<void> }>>(), revoking = new Set<string>();
export async function revokeWorkerExecution<T>(taskId: string, change: () => Promise<T>) {
  revoking.add(taskId);
  try { const runs = [...(active.get(taskId) ?? [])]; runs.forEach(r => r.abort()); await Promise.all(runs.map(r=>r.done)); return await change(); }
  finally { revoking.delete(taskId); }
}
export function gitProtectedPaths(repo: string) {
  const git = (arg: string) => realpathSync(execFileSync("git", ["-C", repo, "rev-parse", "--path-format=absolute", arg], { encoding:"utf8" }).trim());
  const root=realpathSync(repo);
  return [...new Set([git("--git-dir"),git("--git-common-dir"),path.join(root,".git"),...(existsSync(path.join(root,".orchestrator"))?[path.join(root,".orchestrator")]:[])])];
}
function sourceFiles(root: string): string[] {
  const files: string[]=[];
  const walk=(dir:string)=>{for(const e of readdirSync(dir,{withFileTypes:true})){if([".git",".orchestrator",".codegraph",".codegraph-cache","node_modules",".gradle","target","dist","build"].includes(e.name))continue;const f=path.join(dir,e.name);if(e.isDirectory())walk(f);else if(e.isFile()){if(lstatSync(f).nlink!==1)throw new Error("READ_SCOPE_DENIED: hardlink alias in repository");files.push(f);}}};
  walk(root);return files;
}
function assertUnaliasedTree(root: string) {
  const info = lstatSync(root);
  if (info.isFile()) { if (info.nlink !== 1) throw new Error("READ_SCOPE_DENIED: hardlink alias in mounted root"); return; }
  if (!info.isDirectory()) return;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    // Symlinks cannot expose unmounted host paths; never follow them in the scan.
    if (entry.isDirectory() || entry.isFile()) assertUnaliasedTree(path.join(root, entry.name));
    else if (!entry.isSymbolicLink()) throw new Error("READ_SCOPE_DENIED: non-regular host entry in mounted root");
  }
}
export function sandboxEnvironment(): NodeJS.ProcessEnv {
  return {PATH:"/usr/local/bin:/usr/bin:/bin",HOME:"/home/worker",TMPDIR:"/tmp",LANG:"C.UTF-8",LC_ALL:"C.UTF-8",TERM:"dumb",NO_COLOR:"1",GIT_OPTIONAL_LOCKS:"0",GIT_CONFIG_NOSYSTEM:"1",PYTHONDONTWRITEBYTECODE:"1",GOCACHE:"/tmp/go-cache",GOPATH:"/tmp/go",GRADLE_USER_HOME:"/home/worker/.gradle"};
}
export function sandboxArgs(repo: string, cwd: string, protectedPaths: string[], program: string, args: string[], caps: WorkerCapabilities = {}, bind?: (source:string,dest:string,readonly:boolean)=>string[]) {
  const root=realpathSync(repo),target=realpathSync(path.resolve(root,cwd));
  if(target!==root&&!target.startsWith(root+path.sep))throw new Error("worker cwd escapes repository");
  assertUnaliasedTree(root);
  for (const p of protectedPaths) assertUnaliasedTree(realpathSync(p));
  const mount=bind??((s,d,ro)=>[ro?"--ro-bind":"--bind",s,d]);
  const invocation=["--die-with-parent","--new-session","--unshare-pid","--unshare-ipc","--unshare-uts","--cap-drop","ALL",...(caps.networkPolicy==="unrestricted"?[]:["--unshare-net"]),"--clearenv"];
  for(const [name,value]of Object.entries(sandboxEnvironment()))invocation.push("--setenv",name,value!);
  // Build a new root instead of disclosing the host filesystem or host devices.
  for(const sys of ["/usr","/bin","/sbin","/lib","/lib64"])if(existsSync(sys))invocation.push(...mount(realpathSync(sys),sys,true));
  invocation.push("--dir","/etc");
  for(const config of ["/etc/hosts","/etc/resolv.conf","/etc/nsswitch.conf","/etc/ssl/certs","/etc/ld.so.cache"])if(existsSync(config))invocation.push(...mount(realpathSync(config),config,true));
  invocation.push("--dev","/dev","--proc","/proc","--tmpfs","/tmp","--tmpfs","/run","--tmpfs","/home","--dir","/home/worker");
  for(const support of caps.supportRoots??[]){const p=realpathSync(support);if(p==="/"||p==="/home"||p===process.env.HOME||/\/(?:\.ssh|\.aws|\.config\/gh)(?:\/|$)/.test(p)||protectedPaths.some(g=>p===g||p.startsWith(g+path.sep)))throw new Error("CAPABILITY_DENIED: unsafe support root");assertUnaliasedTree(p);if(!p.startsWith(root+path.sep)&&p!==root)invocation.push(...mount(p,p,true));}
  // Directories stay readonly, including with repo-wide source authority. Only
  // verified regular-file inodes are writable; creation/deletion use source_edit.
  invocation.push(...mount(root,root,true));
  const candidates=sourceFiles(root).filter(f=>{try{assertWriteAllowed(root,path.relative(root,f),caps);return true;}catch{return false;}});
  for(const f of candidates)invocation.push(...mount(f,f,false));
  for(const p of protectedPaths)invocation.push(...mount(p,p,true));
  invocation.push("--chdir",target,"--","/usr/bin/python3","-I","-S","-c",CLOSE_FDS_AND_EXEC,program,...args);return invocation;
}
export async function protectedExec(repo: string, program: string, args: string[], cwd=".",timeoutMs=120000,source?:CapabilitySource) {
  return serialized(`source:${path.resolve(repo)}`,async()=>{
    const caps=await resolveCapabilities(source);
    if(caps.authorityKey&&revoking.has(caps.authorityKey))throw new Error("CAPABILITY_REVOKED: task policy is changing");
    const text=[program,...args].join(" ");
    if(/\bgit\b[^\n;&|]*\b(?:reset|rebase|squash|filter-branch|filter-repo|update-ref|reflog\s+expire|clean)\b|\bgit\b[^\n;&|]*\bcommit\b[^\n;&|]*--amend|\bgit\b[^\n;&|]*\bpush\b[^\n;&|]*(?:--force|-f\b)/i.test(text))return {exitCode:126,stdout:"",stderr:"GIT_MUTATION_DENIED: use exact authorized control-plane Git operation",gitMetadataReadonly:true,timedOut:false,outputIncomplete:false};
    const family=enforceCommandPolicy(program,args,caps), executable=trustedProgram(program,repo);
    if (caps.internalReadonlyGit) args = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "submodule.recurse=false", ...args];
    if(family==="inspection"&&!executable.startsWith("/usr/")&&!executable.startsWith("/bin/"))throw new Error("EXECUTION_POLICY_DENIED: inspection executable must be trusted");
    const descriptors:number[]=[];
    const bind=(s:string,d:string,ro:boolean)=>{const fd=openSync(s,constants.O_RDONLY|constants.O_NOFOLLOW);const info=fstatSync(fd);if(!ro&&(!info.isFile()||info.nlink!==1)){closeSync(fd);throw new Error("WRITE_SCOPE_DENIED: writable inode must be a regular unaliased file");}descriptors.push(fd);return [ro?"--ro-bind-fd":"--bind-fd",String(descriptors.length+2),d];};
    let invocation:string[];
    try {invocation=sandboxArgs(repo,cwd,gitProtectedPaths(repo),executable,args,caps,bind);}catch(e){descriptors.forEach(closeSync);throw e;}
    const controller=new AbortController();let release!:()=>void;const done=new Promise<void>(r=>release=r), record={abort:()=>controller.abort(),done};
    if(caps.authorityKey){const set=active.get(caps.authorityKey)??new Set();set.add(record);active.set(caps.authorityKey,set);}
    try {
      return await new Promise<{exitCode:number;stdout:string;stderr:string;gitMetadataReadonly:boolean;timedOut:boolean;outputIncomplete:boolean}>((resolve,reject)=>{
        const sandbox = (process.env.PATH ?? "").split(path.delimiter).map(d => path.join(d, "bwrap")).find(p => existsSync(p));
        if (!sandbox || !["/usr/", "/bin/"].some(d => realpathSync(sandbox).startsWith(d))) { reject(new Error("Protected worker execution unavailable; no unrestricted shell fallback.")); return; }
        const child=spawn(realpathSync(sandbox),invocation,{env:sandboxEnvironment(),stdio:["ignore","pipe","pipe",...descriptors],signal:controller.signal});
        let stdout="",stderr="",bytes=0,timedOut=false,incomplete=false,spawnError:any;
        const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
        const capture=(data:Buffer,err:boolean)=>{bytes+=data.length;if(bytes>8*1024*1024){incomplete=true;controller.abort();return;}if(err)stderr+=data.toString();else stdout+=data.toString();};
        child.stdout!.on("data",d=>capture(d,false));child.stderr!.on("data",d=>capture(d,true));child.on("error",e=>{spawnError=e;});
        child.on("close",code=>{clearTimeout(timer);if(spawnError?.code==="ENOENT"||/bwrap:/.test(stderr)){reject(new Error(`Protected worker execution unavailable: ${spawnError?.message??stderr}; no unrestricted shell fallback.`));return;}resolve({exitCode:code??1,stdout,stderr:stderr||(controller.signal.aborted?"CAPABILITY_REVOKED or command limit reached":""),gitMetadataReadonly:true,timedOut,outputIncomplete:incomplete});});
      });
    }finally{descriptors.forEach(closeSync);if(caps.authorityKey){active.get(caps.authorityKey)?.delete(record);if(!active.get(caps.authorityKey)?.size)active.delete(caps.authorityKey);}release();}
  });
}
export function makeWorkerExecTool(repo:string,workspace?:string,source?:CapabilitySource){return defineTool("worker_exec",{description:"Execute trusted commands in a minimal filesystem sandbox. Current executionPolicy and WRITE_SCOPE are enforced. Restricted tests/build policies deny opaque scripts. HOME/env are private; network defaults isolated. Use source_edit for creation/atomic changes.",parameters:z.object({program:z.string().min(1),args:z.array(z.string()).default([]),cwd:z.string().default("."),timeoutMs:z.number().int().min(1000).max(300000).default(120000)}),handler:async({program,args,cwd,timeoutMs})=>{const result=await protectedExec(repo,program,args,cwd,timeoutMs,source);const handle=await saveArtifact(workspace,"COMMAND_OUTPUT",result,{repo,program});return{...result,artifactId:handle.artifactId,stdout:result.stdout.slice(0,3000),stderr:result.stderr.slice(0,2000),truncated:result.stdout.length>3000||result.stderr.length>2000};}});}
export function workerSafetyHooks(repo:string,source?:CapabilitySource){return{onPreToolUse:async(input:{toolName:string;toolArgs:unknown})=>{
  const deny=(reason:string)=>({permissionDecision:"deny" as const,permissionDecisionReason:reason});
  if(["bash","shell","powershell","terminal","edit","apply_patch","create","write_file","view","grep","glob"].includes(input.toolName))return deny("Use bounded source_edit/repo_read/worker_exec; native filesystem/shell tools are disabled");
  try { await resolveCapabilities(source); } catch(e) { return deny(e instanceof Error ? e.message : String(e)); }
  if(["source_edit","docs_write_file"].includes(input.toolName)){try{const a=input.toolArgs as any;if(typeof a?.path!=="string")return deny("Explicit source path required");const operation=a.operation??(existsSync(path.resolve(repo,a.path))?"replace":"create");assertWriteAllowed(repo,a.path,await resolveCapabilities(source),operation);}catch(e){return deny(e instanceof Error?e.message:String(e));}}
  if (!["source_edit", "docs_write_file", "repo_read", "artifact_read", "context_read", "worker_exec", "validator_exec", "git_inspect", "codegraph_explore"].includes(input.toolName)) return deny("Tool outside current worker capability allowlist");
  return{permissionDecision:"allow" as const};
}};}
