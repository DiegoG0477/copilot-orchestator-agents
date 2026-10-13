import { secretPath } from "./shadow.js";
import { performance } from "node:perf_hooks";
import { inferredOutputDirs, validatedOutputDirs, taskCaches, outputRepoMounts } from "./execstorage.js";
import { execFileSync, spawn } from "node:child_process";
import { realpathSync, existsSync, lstatSync, readdirSync, openSync, closeSync, fstatSync, constants, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { defineTool } from "@github/copilot-sdk";
import * as z from "zod/v4";
import { saveArtifact } from "./artifacts.js";
import { assertWriteAllowed, safeRepoPath, resolveCapabilities, type CapabilitySource, type WorkerCapabilities } from "./capabilities.js";
import { enforceCommandPolicy, trustedProgram } from "./commandpolicy.js";
import { serialized } from "./failures.js";
import { resolveReadRoots } from "./readroots.js";
import { nextBuildResources, buildResourceEnvironment, buildResourceMetrics } from "./build-resource.js";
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
export async function revocableOperation<T>(caps:WorkerCapabilities,operation:(signal:AbortSignal)=>Promise<T>){
  if(caps.authorityKey&&revoking.has(caps.authorityKey))throw new Error('CAPABILITY_REVOKED: policy is changing');
  const controller=new AbortController();let release!:()=>void;const done=new Promise<void>(r=>release=r),record={abort:()=>controller.abort(),done};
  if(caps.authorityKey){const runs=active.get(caps.authorityKey)??new Set();runs.add(record);active.set(caps.authorityKey,runs);}
  try{return await operation(controller.signal);}catch(error){if(controller.signal.aborted)throw new Error("CAPABILITY_REVOKED: control-plane operation cancelled by policy change");throw error;}finally{if(caps.authorityKey){active.get(caps.authorityKey)?.delete(record);if(!active.get(caps.authorityKey)?.size)active.delete(caps.authorityKey);}release();}
}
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
export function sandboxEnvironment(mode?:WorkerCapabilities['sandboxMode']): NodeJS.ProcessEnv {
  // Debian npm splits dependencies into public system module directories. An
  // upstream Node binary does not search those automatically. Use only these
  // readonly system paths, never a NODE_PATH inherited from the host.
  // py_compile deliberately ignores PYTHONDONTWRITEBYTECODE. Validator cache
  // belongs in its disposable /tmp, not in the exact candidate source tree.
  return {PATH:"/usr/local/bin:/usr/bin:/bin",NODE_PATH:"/usr/share/nodejs:/usr/lib/nodejs",HOME:"/home/worker",TMPDIR:"/tmp",LANG:"C.UTF-8",LC_ALL:"C.UTF-8",TERM:"dumb",NO_COLOR:"1",GIT_OPTIONAL_LOCKS:"0",GIT_CONFIG_NOSYSTEM:"1",PYTHONDONTWRITEBYTECODE:"1",...(mode==='validator'?{PYTHONPYCACHEPREFIX:'/tmp/orchestrator-python-cache'}:{}),GOCACHE:"/home/worker/.cache/go-build",GOPATH:"/tmp/go",GOMODCACHE:"/home/worker/go/pkg/mod",CARGO_HOME:"/home/worker/.cargo",npm_config_cache:"/home/worker/.npm",GRADLE_USER_HOME:"/home/worker/.gradle",GRADLE_RO_DEP_CACHE:"/home/worker/.gradle-readonly"};
}
export function sandboxArgs(repo: string, cwd: string, protectedPaths: string[], program: string, args: string[], caps: WorkerCapabilities = {}, bind?: (source:string,dest:string,readonly:boolean)=>string[]) {
  const root=realpathSync(repo),target=realpathSync(path.resolve(root,cwd));
  if(target!==root&&!target.startsWith(root+path.sep))throw new Error("worker cwd escapes repository");
  const configured=caps.executionPolicy?.outputDirs;
  const outputs=caps.sandboxMode ? [] : validatedOutputDirs(root,configured??((caps.executionPolicy?.runTests!==false&&caps.executionPolicy?.runBuild!==false)?inferredOutputDirs(root):[]));
  assertUnaliasedTree(root);
  for (const p of protectedPaths) assertUnaliasedTree(realpathSync(p));
  const mount=bind??((s,d,ro)=>[ro?"--ro-bind":"--bind",s,d]);
  const invocation=["--die-with-parent","--new-session","--unshare-pid","--unshare-ipc","--unshare-uts","--cap-drop","ALL",...(!caps.sandboxMode&&caps.networkPolicy==="unrestricted"?[]:["--unshare-net"]),"--clearenv"];
  for(const [name,value]of Object.entries(sandboxEnvironment(caps.sandboxMode)))invocation.push("--setenv",name,value!);
  // Build a new root instead of disclosing the host filesystem or host devices.
  for(const sys of ["/usr","/bin","/sbin","/lib","/lib64"])if(existsSync(sys))invocation.push(...mount(realpathSync(sys),sys,true));
  invocation.push("--dir","/etc");
  for(const config of ["/etc/hosts","/etc/resolv.conf","/etc/nsswitch.conf","/etc/ssl/certs","/etc/ld.so.cache","/etc/alternatives","/etc/java","/etc/pki/java/cacerts",...readdirSync("/etc").filter(n=>/^java-\d+-openjdk$/.test(n)).map(n=>path.join("/etc",n))])if(existsSync(config))invocation.push(...mount(realpathSync(config),config,true));
  // Debian Maven links these public launcher/logging configs into /etc. Never
  // expose global settings.xml/mavenrc, which may contain hosted credentials.
  if(existsSync("/etc/maven")) {
    invocation.push("--dir","/etc/maven");
    for(const config of ["/etc/maven/m2.conf","/etc/maven/logging"]) if(existsSync(config)) invocation.push(...mount(realpathSync(config),config,true));
  }
  invocation.push("--dev","/dev","--proc","/proc","--tmpfs","/tmp","--tmpfs","/run","--tmpfs","/home","--dir","/home/worker");
  if (process.env.ORCHESTRATOR_BENCHMARK_NEXT_BUILDS === '1') {
  const resources = nextBuildResources();
  // Same host inode for every client/shadow. Only this controlled lock file is
  // writable; the hook is readonly and neither mount exposes Docker or host data.
  invocation.push('--dir','/run/orchestrator-resources','--ro-bind',resources.hook,'/run/orchestrator-resources/next-build.cjs','--bind',resources.lock,'/run/orchestrator-resources/next-build.lock');
  const resourceEnv = buildResourceEnvironment({}, { hook:'/run/orchestrator-resources/next-build.cjs', lock:'/run/orchestrator-resources/next-build.lock' });
  invocation.push('--setenv','NODE_OPTIONS',resourceEnv.NODE_OPTIONS,'--setenv','ORCHESTRATOR_NEXT_BUILD_LOCK',resourceEnv.ORCHESTRATOR_NEXT_BUILD_LOCK);
  }
  for(const support of caps.supportRoots??[]){const p=realpathSync(support);if(p==="/"||p==="/home"||p===process.env.HOME||/\/(?:\.ssh|\.aws|\.config\/gh)(?:\/|$)/.test(p)||protectedPaths.some(g=>p===g||p.startsWith(g+path.sep)))throw new Error("CAPABILITY_DENIED: unsafe support root");assertUnaliasedTree(p);if(!p.startsWith(root+path.sep)&&p!==root)invocation.push(...mount(p,p,true));}
  // Implementation gets one fully writable shadow mount; host source is absent.
  invocation.push(...(caps.sandboxMode ? mount(root,root,caps.sandboxMode==="readonly") : outputRepoMounts(root,outputs,mount)));
  for(const file of caps.readonlySourcePaths??[]){const p=safeRepoPath(root,file);invocation.push(...mount(p,p,true));}
  for(const cache of caps.cacheMounts??[]) {
    assertUnaliasedTree(cache.source);
    const parts = cache.destination.split("/").filter(Boolean);
    let cur = "";
    for (const part of parts) {
      cur += "/" + part;
      if (cur.startsWith("/home/worker") && cur !== "/home/worker") {
        invocation.push("--dir", cur);
      }
    }
    invocation.push(...mount(cache.source, cache.destination, Boolean(cache.readonly)));
  }
  for(const p of protectedPaths)invocation.push(...mount(p,p,true));
  // Explicit supporting repositories may still contain credential files. Mask them
  // inside the namespace as well as denying them through context_read.
  const hide=(base:string)=>{for(const entry of readdirSync(base,{withFileTypes:true})){
    const p=path.join(base,entry.name);
    if(entry.name==='.git'&&protectedPaths.includes(p))continue;
    if(secretPath(p)||['.git','.orchestrator'].includes(entry.name)){invocation.push(...(entry.isDirectory()?['--tmpfs',p]:mount('/dev/null',p,true)));continue;}
    if(entry.isDirectory()&&!['node_modules','.git','target','build','dist'].includes(entry.name))hide(p);
  }};
  if(caps.sandboxMode){hide(root);for(const support of caps.supportRoots??[])if(lstatSync(support).isDirectory())hide(support);else if(secretPath(support))throw new Error('POLICY_DENIAL: credentials cannot be mounted');}

  invocation.push("--chdir",target,"--","/usr/bin/python3","-I","-S","-c",CLOSE_FDS_AND_EXEC,program,...args);return invocation;
}
export async function protectedExec(repo: string, program: string, args: string[], cwd=".",timeoutMs=120000,source?:CapabilitySource) {
  return serialized(`source:${path.resolve(repo)}`,async()=>{
    const started=performance.now();
    const caps=await resolveCapabilities(source);
    caps.supportRoots = (await resolveReadRoots(caps.supportRoots ?? [])).map((root) => root.path);
    if(caps.authorityKey&&revoking.has(caps.authorityKey))throw new Error("CAPABILITY_REVOKED: task policy is changing");
    const executable=trustedProgram(program,repo,caps.sandboxMode,cwd,caps.supportRoots), family=enforceCommandPolicy(executable,args,caps);
    if (caps.internalReadonlyGit) args = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "submodule.recurse=false", ...args];
    if(!caps.sandboxMode&&family==="inspection"&&!executable.startsWith("/usr/")&&!executable.startsWith("/bin/"))throw new Error("EXECUTION_POLICY_DENIED: inspection executable must be trusted");
    if(args.reduce((n,a)=>n+Buffer.byteLength(a)+1,0)>256*1024)throw new Error("TOOL_ARGUMENT_INVALID: command argv exceeds bounded 256 KiB; write a shadow script instead");
    const descriptors:number[]=[];
    const bind=(s:string,d:string,ro:boolean)=>{if(descriptors.length>=Math.max(256,Math.min(60000,(caps.readonlySourcePaths?.length??0)+128)))throw new Error("OUTPUT_LAYOUT_DENIED: namespace mount layout exceeds bounded descriptor budget; narrow outputs or reorganize a flat source root");const fd=openSync(s,constants.O_RDONLY|constants.O_NOFOLLOW);const info=fstatSync(fd);if(!ro&&!info.isDirectory()){closeSync(fd);throw new Error("WRITE_SCOPE_DENIED: writable mounts are restricted to controlled cache directories");}descriptors.push(fd);return [ro?"--ro-bind-fd":"--bind-fd",String(descriptors.length+2),d];};
    let invocation:string[];
    try {invocation=sandboxArgs(repo,cwd,caps.utilityExecution ? [] : gitProtectedPaths(repo),executable,args,caps,bind);if(invocation.some(a=>Buffer.byteLength(a)>32*1024)||invocation.reduce((n,a)=>n+Buffer.byteLength(a)+1,0)>(caps.sandboxMode?8*1024*1024:256*1024))throw new Error("OUTPUT_LAYOUT_DENIED: namespace argument budget exceeded");}catch(e){descriptors.forEach(closeSync);throw e;}
    let launchArgs=invocation;
    if(caps.sandboxMode&&invocation.reduce((n,a)=>n+Buffer.byteLength(a)+1,0)>128*1024){
      const dir=mkdtempSync(path.join(os.tmpdir(),'orch-bwrap-')),file=path.join(dir,'args');
      try{const boundary=invocation.indexOf('--');writeFileSync(file,Buffer.from(invocation.slice(0,boundary).join('\0')+'\0'),{mode:0o600,flag:'wx'});const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW);descriptors.push(fd);launchArgs=['--args',String(descriptors.length+2),'--',...invocation.slice(boundary+1)];}
      catch(error){descriptors.forEach(closeSync);throw error;}finally{unlinkSync(file);rmdirSync(dir);}
    }
    const setupMs=performance.now()-started;
    const controller=new AbortController();let release!:()=>void;const done=new Promise<void>(r=>release=r), record={abort:()=>controller.abort(),done};
    if(caps.authorityKey){const set=active.get(caps.authorityKey)??new Set();set.add(record);active.set(caps.authorityKey,set);}
    try {
      return await new Promise<{exitCode:number;stdout:string;stderr:string;gitMetadataReadonly:boolean;timedOut:boolean;outputIncomplete:boolean;executionDiagnostic?:{kind:string;guidance:string;outputDirs:string[]};sandboxMetrics:{setupMs:number;descriptorCount:number;sourceWritableMounts:number}}>((resolve,reject)=>{
        const sandbox = (process.env.PATH ?? "").split(path.delimiter).map(d => path.join(d, "bwrap")).find(p => existsSync(p));
        if (!sandbox || !["/usr/", "/bin/"].some(d => realpathSync(sandbox).startsWith(d))) { reject(new Error("Protected worker execution unavailable; no unrestricted shell fallback.")); return; }
        const child=spawn(realpathSync(sandbox),launchArgs,{env:sandboxEnvironment(caps.sandboxMode),stdio:["ignore","pipe","pipe",...descriptors],signal:controller.signal});
        let stdout="",stderr="",bytes=0,timedOut=false,incomplete=false,spawnError:any;
        const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
        const capture=(data:Buffer,err:boolean)=>{bytes+=data.length;if(bytes>8*1024*1024){incomplete=true;controller.abort();return;}if(err)stderr+=data.toString();else stdout+=data.toString();};
        child.stdout!.on("data",d=>capture(d,false));child.stderr!.on("data",d=>capture(d,true));child.on("error",e=>{spawnError=e;});
        child.on("close",code=>{clearTimeout(timer);if(spawnError?.code==="ENOENT"||/bwrap:/.test(stderr)){reject(new Error(`Protected worker execution unavailable: ${spawnError?.message??stderr}; no unrestricted shell fallback.`));return;}resolve({...buildResourceMetrics(stderr),exitCode:code??1,stdout,stderr:stderr||(controller.signal.aborted?"CAPABILITY_REVOKED or command limit reached":""),gitMetadataReadonly:true,timedOut,outputIncomplete:incomplete,...(!caps.sandboxMode&&/(?:TS5033|EROFS|read.only file system)/i.test(stdout+'\n'+stderr)?{executionDiagnostic:{kind:'READ_ONLY_PROCESS_PATH',outputDirs:caps.executionPolicy?.outputDirs??inferredOutputDirs(repo),guidance:'This process cannot write the reported path. Source edits still use source_edit with its independent scope. For a build output, configure executionPolicy.outputDirs to a validated private output directory; inspect the exact failed path rather than claiming the repository is locked.'}}:{}),sandboxMetrics:{setupMs,descriptorCount:descriptors.length,sourceWritableMounts:caps.sandboxMode&&caps.sandboxMode!=="readonly"?1:0}});});
      });
    }finally{descriptors.forEach(closeSync);if(caps.authorityKey){active.get(caps.authorityKey)?.delete(record);if(!active.get(caps.authorityKey)?.size)active.delete(caps.authorityKey);}release();}
  });
}
export function makeWorkerExecTool(repo:string,workspace?:string,source?:CapabilitySource){return defineTool("worker_exec",{description:"Execute local shell, scripts, compilers, formatters, tests, builds and localhost services inside the task shadow namespace. Implementation has a fully writable shadow; Scout has readonly source. The real repository, host credentials, host sockets and remote network are absent. Generated outputs persist in shadow without outputDirs. Commands never publish to the real repo; publication uses control-plane CAS and validation. Use boundary_request for brokered AMBER actions or RED authorization feedback.",parameters:z.object({program:z.string().min(1).describe('Executable name/path only, e.g. python3 or bash. For a shell command use program:"bash", args:["-lc","command here"]; do not put the command line in program.'),args:z.array(z.string()).default([]),cwd:z.string().default("."),timeoutMs:z.number().int().min(1000).max(300000).default(120000)}),handler:async({program,args,cwd,timeoutMs})=>{const caps=await resolveCapabilities(source);const result=await protectedExec(repo,program,args,cwd,timeoutMs,async()=>{const current=await resolveCapabilities(source);return {...current,cacheMounts:taskCaches(workspace,current.cacheRepo??repo,current.taskId,current.executionPolicy?.caches)};});const handle=await saveArtifact(workspace,"COMMAND_OUTPUT",result,{repo,program,taskId:caps.taskId,requirementVersion:caps.requirementVersion});return{...result,ok:result.exitCode===0,...(result.exitCode!==0&&!result.timedOut?{errorClass:"PRODUCT_COMMAND_FAILURE"}:{}),artifactId:handle.artifactId,stdout:result.stdout.slice(0,3000),stderr:result.stderr.slice(0,2000),truncated:result.stdout.length>3000||result.stderr.length>2000};}});}
export function workerSafetyHooks(repo:string,source?:CapabilitySource){return{onPreToolUse:async(input:{toolName:string;toolArgs:unknown})=>{
  const deny=(reason:string)=>({permissionDecision:"deny" as const,permissionDecisionReason:"POLICY_DENIAL: "+reason});
  if(["bash","shell","powershell","terminal","edit","apply_patch","create","write_file","view","grep","glob"].includes(input.toolName))return deny("Use bounded source_edit/repo_read/worker_exec; native filesystem/shell tools are disabled");
  try { await resolveCapabilities(source); } catch(e) { return deny(e instanceof Error ? e.message : String(e)); }
  if(["source_edit","docs_write_file"].includes(input.toolName)){try{const a=input.toolArgs as any;if(typeof a?.path!=="string")return deny("Explicit source path required");const operation=a.operation??(existsSync(path.resolve(repo,a.path))?"replace":"create");const caps=await resolveCapabilities(source);assertWriteAllowed(repo,a.path,caps.sandboxMode==="implementation"?{...caps,writeScope:null,executionPolicy:null}:caps,operation);}catch(e){return deny(e instanceof Error?e.message:String(e));}}
  if (!["source_edit", "docs_write_file", "arch_review_write", "repo_read", "artifact_read", "context_read", "worker_exec", "validator_exec", "git_inspect", "codegraph_explore", "git_operation_read", "code_search", "debug_record", "capability_resource", "boundary_request", "planner_checkpoint"].includes(input.toolName)) return deny("Tool outside current worker capability allowlist");
  return{permissionDecision:"allow" as const};
}};}
