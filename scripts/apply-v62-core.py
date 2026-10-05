#!/usr/bin/env python3
# One-shot guarded migration of the verified integration HEAD. No model calls.
from pathlib import Path
import hashlib, json
from datetime import datetime, timezone
EXPECTED = {'install.sh': 'e224f4e46fcdc014ea931d645794271bfdbacd7c', 'src/capabilities.ts': '143f03677a8f58b3db07ef724de6135f64dcf8ba', 'src/execstorage.ts': 'fac7f43ed33205ffabd66626e92227e7968aef27', 'src/index.ts': 'ef0f4f73a2e654dde5f6209a4a83b3cfca438f5c', 'src/progress.ts': '134bc182fd0ad90d20b4b47544a976f02828f740', 'src/shadow.ts': '8513671a31351de72aacc729597540accd3916ee', 'src/validator.ts': '17fbd9c52ea0b3e1473bf0b72ab7436f87d7d1d1', 'src/workerexec.ts': '6bde179071ef7048d92c547228058da82ff4d59f', 'package.json': 'f04de655fc52629eac47e7e41b232d816183a903'}
for name, expected in EXPECTED.items():
 data=Path(name).read_bytes()
 actual=hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()
 if actual!=expected: raise SystemExit(f'Concurrent/unexpected edit: {name}: {actual}; refusing migration')
root=Path('.')
def edit(name,fn):
 p=root/name;p.write_text(fn(p.read_text()))
def one(text,old,new):
 if text.count(old)!=1:raise ValueError(f'anchor count {text.count(old)}: {old[:90]}')
 return text.replace(old,new,1)
edit('src/progress.ts',lambda s: one(one(s,'options: { reuseHashes?: boolean; metrics?: CaptureMetrics } = {}','options: { reuseHashes?: boolean; metrics?: CaptureMetrics; allowHardlinks?: boolean } = {}'),'stat.nlink !== 1n','(!options.allowHardlinks && stat.nlink !== 1n)'))
edit('src/capabilities.ts',lambda s: one(one(one(one(s,'export function safeRepoPath(repo: string, file: string) {','export function safeRepoPath(repo: string, file: string, atomicReplacement = false) {'),'!info.isFile() || info.nlink !== 1','!info.isFile() || (!atomicReplacement && info.nlink !== 1)'), 'operation: "replace" | "create" | "delete" = "replace") {','operation: "replace" | "create" | "delete" = "replace", atomicReplacement = false) {'),'const target = safeRepoPath(repo, file), relative','const target = safeRepoPath(repo, file, atomicReplacement), relative'))
def shadow(s):
 s=one(s,"import path from 'node:path';", "import path from 'node:path';\nimport { copySnapshot } from './snapshot-copy.js';\nimport { requiredChecks, assertRequiredReceipts, type RequiredCheck } from './validation-profile.js';")
 s=one(s,'|\\.vault-token|\\.config|\\.docker','|\\.vault-token|\\.docker')
 s=one(s,"export type MandatoryCheck = { id:string; kind:'compile'|'test'; files:string[]; command:string; args:string[]; reason:string };",'export type MandatoryCheck = RequiredCheck;')
 a=s.index('export async function detectMandatoryChecks(');b=s.index('\nfunction location(',a)
 s=s[:a]+'''export async function detectMandatoryChecks(workspace:string|undefined,s:Shadow,candidateId:string):Promise<MandatoryCheck[]> {
  const candidate=await loadArtifact(workspace,candidateId);
  if(candidate.kind!=='SHADOW_PATCH'||candidate.metadata.taskId!==s.taskId||candidate.metadata.requirementVersion!==s.requirementVersion)throw new Error('SHADOW_VALIDATION_STALE');
  return requiredChecks(s.root,candidate.payload.changedFiles??[],Object.keys(candidate.payload.current??{}));
}'''+s[b:]
 a=s.index('async function copyTree(');b=s.index('\nexport async function ensureShadow(',a)
 s=s[:a]+'''async function copyTree(source:string,dest:string){
  await copySnapshot(source,dest,file=>metadata.test(file)||secretPath(file));
}'''+s[b:]
 s=s.replace('captureWorktree(repo)','captureWorktree(repo,{allowHardlinks:true})').replace('captureWorktree(previous.repo)','captureWorktree(previous.repo,{allowHardlinks:true})').replace('captureWorktree(s.repo)','captureWorktree(s.repo,{allowHardlinks:true})')
 s=one(s,"const tracked=Object.keys(hostBaseline).filter(f=>!secretPath(f)&&!metadata.test(f));", "const tracked:string[]=[];for(const f of Object.keys(hostBaseline)){if(secretPath(f)||metadata.test(f))continue;try{await lstat(path.join(root,f));tracked.push(f);}catch(e:any){if(e.code!=='ENOENT')throw e;}}")
 s=one(s,'JSON.stringify([a.payload.program,a.payload.args])','JSON.stringify([a.payload.program,a.payload.args,a.payload.cwd])')
 s=one(s,"a.kind!=='PROCESS_RESULT'||a.metadata.sessionId!==s.sessionId", "a.kind!=='PROCESS_RESULT'||a.metadata.taskId!==s.taskId||a.metadata.sessionId!==s.sessionId")
 s=one(s,"return saveArtifact(workspace,'SHADOW_VALIDATION',{candidateId,fingerprint,evidence,status:'pass'},", "const mandatoryChecks=await detectMandatoryChecks(workspace,s,candidateId);\n  const receipts=await Promise.all(evidence.map(id=>loadArtifact(workspace,id)));\n  assertRequiredReceipts(mandatoryChecks,receipts,s.root,fingerprint,s.taskId,s.sessionId,s.requirementVersion,candidateId);\n  return saveArtifact(workspace,'SHADOW_VALIDATION',{candidateId,fingerprint,evidence,mandatoryChecks,validationRoot:s.root,status:'pass'},")
 anchor="if(await shadowFingerprint(s.root)!==p.fingerprint||validation.payload.fingerprint!==p.fingerprint)throw new Error('SHADOW_CONFLICT: candidate changed after validation');"
 s=one(s,anchor,anchor+'''
    const checks=await detectMandatoryChecks(workspace,s,candidateId);
    if(checks.length){
      const validator=await loadShadow(workspace,validation.metadata.sessionId);
      if(!validator||validator.role!=='validator'||validator.taskId!==s.taskId||validator.candidateId!==candidateId||validation.payload.validationRoot!==validator.root)throw new Error('SHADOW_VALIDATION_EVIDENCE_INVALID: wrong validation root or candidate');
      const receipts=await Promise.all((validation.payload.evidence??[]).map((id:string)=>loadArtifact(workspace,id)));
      assertRequiredReceipts(checks,receipts,validator.root,p.fingerprint,s.taskId,validator.sessionId,s.requirementVersion,candidateId);
    }''')
 s=one(s,"!p.baseline[file]?'create':!p.current[file]?'delete':'replace');", "!p.baseline[file]?'create':!p.current[file]?'delete':'replace',true);")
 s=one(s,"if(bytes)await writeFile(dest,bytes,{mode:p.baseline[file].mode&0o777});else await rm(dest,{force:true});", "if(bytes){const tmp=dest+'.shadow-rollback-'+randomUUID();await writeFile(tmp,bytes,{mode:p.baseline[file].mode&0o777,flag:'wx'});await rename(tmp,dest);}else await rm(dest,{force:true});")
 return s
edit('src/shadow.ts',shadow)
def index(s):
 s=one(s,'{program:args[0].program,args:args[0].args??[],family:commandFamily',"{program:args[0].program,args:args[0].args??[],cwd:args[0].cwd??'.',sourceRoot:repo,candidateId:shadow?.candidateId??null,family:commandFamily")
 s=one(s,'import { ensureShadow, loadShadow, stageShadow, certifyShadow, publishShadow, shadowFingerprint }', 'import { ensureShadow, loadShadow, stageShadow, certifyShadow, publishShadow, shadowFingerprint, detectMandatoryChecks }')
 s=one(s,'if (!routingDecision) {','if (!resolvedRoutingDecision) {')
 s=one(s,"resolveModelProfile('auto_reviewer').catch(()=>({model:'gpt-6-luna'}))", "resolveModelProfile('auto_reviewer')")
 anchor='const capability = await workerSessionTools("validator", resolvedRepo, [], validatorCaps, true, attachedReadRoots, workspace, durableTask.id, sessionId, durableTask.requirementVersion || 1);'
 s=one(s,anchor,anchor+"\n      const validationShadow=await loadShadow(workspace,sessionId);\n      const mandatoryChecks=validationShadow?.candidateId ? await detectMandatoryChecks(workspace,validationShadow,validationShadow.candidateId) : [];")
 s=one(s,'GRANTED CAPABILITIES: ${JSON.stringify(validatorCaps)}','GRANTED CAPABILITIES: ${JSON.stringify(validatorCaps)}\nMANDATORY SOURCE CHECKS (exact program, args and cwd; a generic passing command is not a substitute):\n${JSON.stringify(mandatoryChecks)}')
 a=s.index('  server.registerTool(\n    "mark_supervisor_turn",');b=s.index('\n  server.registerTool(',a+30)
 s=s[:a]+'''  server.registerTool("mark_supervisor_turn", {
    description: "Deprecated read-only compatibility notice. Creates no boundary, authority, quota call or session. Use begin_supervisor_turn with a requestId.",
    inputSchema:z.object({workspace:workspaceField,client:z.string().min(1),label:z.string().optional()}),
  },async()=>textResult({deprecated:true,markerCreated:false,turnToken:null,replacement:"begin_supervisor_turn",guidance:"Use begin_supervisor_turn(client, requestId, repoHint) for each work message; diagnostics need no boundary."}));
'''+s[b:]
 a=s.index('  server.registerTool(\n    "worker_registry",')
 s=s[:a]+'''  server.registerTool("state_reconcile", {
    description:"Deterministically reconcile a task registry after MCP restart. No model, no edits to worker JSON by the supervisor; live workers and task/session identities are preserved.",
    inputSchema:z.object({workspace:workspaceField,taskId:z.string().min(1)}),
  },async({workspace,taskId})=>{
    const task=await loadTask(workspace,taskId);if(!task)throw new Error("Unknown task");
    const workers=(await listWorkers(workspace)).filter(w=>w.taskId===taskId);
    const stale=workers.filter(w=>w.status==="running"&&w.ownerInstanceId!==MCP_INSTANCE_ID&&!liveWorkerSessions.has(w.sessionId));
    const receipt=await saveArtifact(workspace,"STATE_RECONCILIATION",{taskId,staleSessionIds:stale.map(w=>w.sessionId),liveSessionIds:workers.filter(w=>liveWorkerSessions.has(w.sessionId)).map(w=>w.sessionId),action:"recovery_required_without_clobbering_other_instances",nextAction:"continue_worker",requirementVersion:task.requirementVersion||1},{taskId,requirementVersion:task.requirementVersion||1});
    return textResult(receipt);
  });

'''+s[a:]
 return s
edit('src/index.ts',index)
p=root/'src/execstorage.ts';s=p.read_text();i=s.index('export function validatorToolchainCaches(')
s=s[:i]+'''export function validatorToolchainCaches(workspace: string | undefined, repo: string, taskId: string | undefined, explicitCaches: string[] = [], cwd = "."): Array<{ source: string; destination: string; readonly?: boolean }> {
  const root=realpathSync(repo), selected=path.resolve(root,cwd);
  if(selected!==root&&!selected.startsWith(root+path.sep))throw new Error("CACHE_SCOPE_DENIED: toolchain cwd escapes repo");
  const at=(name:string)=>existsSync(path.join(selected,name))||existsSync(path.join(root,name));
  const kinds=[...new Set([...explicitCaches,...(at("go.mod")?["go"]:[]),...(at("pom.xml")?["maven"]:[]),...(at("build.gradle")||at("build.gradle.kts")?["gradle"]:[]),...(at("package.json")?["npm"]:[]),...(at("Cargo.toml")?["cargo"]:[])])];
  const mounts:Array<{source:string;destination:string;readonly?:boolean}>=taskId?taskCaches(workspace,root,taskId,kinds):[];
  const home=process.env.HOME?path.resolve(process.env.HOME):null;
  const seed=(candidate:string|null,destination:string)=>{
    if(!candidate||!existsSync(candidate))return;
    const source=path.resolve(candidate);
    if(!lstatSync(source).isDirectory()||realpathSync(source)!==source)throw new Error("CACHE_SCOPE_DENIED: cache seed must be a real directory");
    if(source==="/"||source===home||(home&&[".config",".ssh",".aws",".azure",".kube",".gnupg"].some(p=>source===path.join(home,p)||source.startsWith(path.join(home,p)+path.sep))))throw new Error("CACHE_SCOPE_DENIED: secret/host root cannot be a cache seed");
    if(!mounts.some(m=>m.destination===destination))mounts.push({source,destination,readonly:true});
  };
  if(kinds.includes("go"))seed(process.env.GOMODCACHE||(home?path.join(home,"go/pkg/mod"):null),"/home/worker/go/pkg/mod");
  // No settings.xml/settings-security.xml: only dependency repository contents.
  if(kinds.includes("maven"))seed(home?path.join(home,".m2/repository"):null,"/home/worker/.m2/repository");
  // Gradle's read-only dependency cache is separate from writable locks/transforms.
  if(kinds.includes("gradle"))seed(home?path.join(home,".gradle/caches/modules-2"):null,"/home/worker/.gradle-readonly/modules-2");
  return mounts;
}
''';p.write_text(s)
p=root/'src/workerexec.ts';s=p.read_text().replace('GRADLE_USER_HOME:"/home/worker/.gradle"','GRADLE_USER_HOME:"/home/worker/.gradle",GRADLE_RO_DEP_CACHE:"/home/worker/.gradle-readonly"');p.write_text(s)
p=root/'src/validator.ts';s=p.read_text().replace('validatorToolchainCaches(workspace,fresh.cacheRepo??repo,fresh.taskId,fresh.executionPolicy?.caches)','validatorToolchainCaches(workspace,fresh.cacheRepo??repo,fresh.taskId,fresh.executionPolicy?.caches,cwd||".")');p.write_text(s)
p=root/'install.sh';s=p.read_text().replace('node "$INSTALL_DIR/scripts/antigravity-check.mjs" --installed','BIN_DIR="$BIN_DIR" node "$INSTALL_DIR/scripts/antigravity-check.mjs" --installed');p.write_text(s)
p=root/'package.json'; d=json.loads(p.read_text()); d['scripts']['smoke:v62:core']='node --test scripts/smoke-v62-core.mjs'; d['scripts']['test']+=' && npm run smoke:v62:core'; p.write_text(json.dumps(d,indent=2)+'\n')
with (root/'ref/notes.md').open('a') as f:
 f.write('\n\n## V6.2 core hardening — '+datetime.now(timezone.utc).isoformat()+'\n\nDocumentation timestamp; original incident time unknown. Base integration: 6db2739, package 1.7.0. Fixed snapshot hardlink detachment and exact subtree selection, tracked deletions, source .config separation, candidate-bound mandatory language checks at certification and publication, routing alias validation, disabled legacy turn mutations, removed synthesized reviewer model fallback, added deterministic reconciliation receipts that do not clobber another MCP instance, automatic private toolchain caches and isolated Gradle read-only dependency cache. Regression evidence: local tsc build and nine new core tests passed, including real syntax validation and hardlinked-host publication. Full protected suite requires bubblewrap: local container lacks it and correctly fails closed; GitHub Actions is the full validation environment. No paid model sessions. Gradle cache contract: https://docs.gradle.org/current/userguide/dependency_caching.html . Live Antigravity/device selection remains a runtime check, not a claimed CI result.\n')
print('Core hardening migration applied')
