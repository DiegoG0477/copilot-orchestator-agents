import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, readFile, writeFile, readdir, lstat, realpath, rename, rm, readlink, symlink } from 'node:fs/promises';
import { statePaths, loadTask } from './state.js';
import { captureWorktree, blobDelta, type BlobSnapshot } from './progress.js';
import { assertWriteAllowed, resolveCapabilities, type CapabilitySource } from './capabilities.js';
import { saveArtifact, loadArtifact, listArtifacts } from './artifacts.js';
import { serialized } from './failures.js';

const exec = promisify(execFile);
const homeConfigRoot = process.env.HOME ? path.resolve(process.env.HOME, '.config') : null;
export const secretPath = (file:string) => {
  if (path.isAbsolute(file) && homeConfigRoot && (file === homeConfigRoot || file.startsWith(homeConfigRoot + path.sep))) return true;
  const normalized = file.split(path.sep).join('/');
  return /(?:^|\/)(?:\.env(?!\.(?:example|sample|template)$)(?:\.[^/]*)?|\.ssh|\.aws|\.azure|\.kube|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.vault-token|\.config|\.docker|id_rsa|id_ed25519)(?:\/|$)/i.test(normalized);
};
const metadata = /(?:^|\/)(?:\.git|\.orchestrator|\.sandbox-downloads|\.codegraph-cache)(?:\/|$)/;
export type Shadow = { id:string; root:string; repo:string; taskId:string; sessionId:string; role:string; requirementVersion:number; baseline:BlobSnapshot; hostBaseline?:BlobSnapshot; publishedSnapshot?:BlobSnapshot; baselineCommit:string; candidateId?:string; published?:boolean };
export type MandatoryCheck = { id:string; kind:'compile'|'test'; files:string[]; command:string; args:string[]; reason:string };
const identity = (s:BlobSnapshot) => createHash('sha256').update(JSON.stringify(Object.entries(s).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex');
export const shadowFingerprint = async(root:string,files?:string[]) => {const snapshot=await captureWorktree(root);return identity(files?Object.fromEntries(files.filter(f=>snapshot[f]).map(f=>[f,snapshot[f]])):snapshot);};
export async function detectMandatoryChecks(workspace:string|undefined,s:Shadow,candidateId:string):Promise<MandatoryCheck[]> {
  const candidate=await loadArtifact(workspace,candidateId);
  if(candidate.kind!=='SHADOW_PATCH'||candidate.metadata.taskId!==s.taskId||candidate.metadata.requirementVersion!==s.requirementVersion)throw new Error('SHADOW_VALIDATION_STALE');
  const files=Object.keys(candidate.payload.current ?? {});
  const codeFiles=files.filter(file => /\.(?:[jt]s|tsx|jsx|java|go)$/i.test(file));
  if(!codeFiles.length)return [];
  const checks: MandatoryCheck[] = [];
  const byType = { ts: codeFiles.some(file => /\.(?:ts|tsx)$/i.test(file)), go: codeFiles.some(file => /\.go$/i.test(file)), java: codeFiles.some(file => /\.java$/i.test(file)), py: codeFiles.some(file => /\.py$/i.test(file)) };
  if (byType.ts) checks.push({id:'shadow:ts-compile',kind:'compile',files:codeFiles.filter(file => /\.(?:ts|tsx)$/i.test(file)),command:'node',args:['./node_modules/typescript/bin/tsc','--noEmit'],reason:'TypeScript sources require a clean no-emit compile.'});
  if (byType.go) checks.push({id:'shadow:go-test',kind:'test',files:codeFiles.filter(file => /\.go$/i.test(file)),command:'go',args:['test','./...'],reason:'Go sources require the project test suite to pass.'});
  if (byType.java) checks.push({id:'shadow:java-test-compile',kind:'compile',files:codeFiles.filter(file => /\.java$/i.test(file)),command:'mvn',args:['test-compile'],reason:'Java sources require test compilation.'});
  if (byType.py) checks.push({id:'shadow:py-compile',kind:'compile',files:codeFiles.filter(file => /\.py$/i.test(file)),command:'python',args:['-m','py_compile'],reason:'Python sources require successful compilation.'});
  return checks;
}
function location(workspace:string|undefined, sessionId:string) { return path.join(statePaths(workspace).root,'shadows',createHash('sha256').update(sessionId).digest('hex')); }
export async function loadShadow(workspace:string|undefined,sessionId:string):Promise<Shadow|null> {
  try { const s=JSON.parse(await readFile(path.join(location(workspace,sessionId),'authority.json'),'utf8')); if(s.sessionId!==sessionId||s.root!==path.join(location(workspace,sessionId),'tree'))throw new Error('SHADOW_IDENTITY_INVALID');return s; }
  catch(e:any){if(e.code==='ENOENT')return null;throw e;}
}
async function persist(workspace:string|undefined,s:Shadow){const dest=path.join(location(workspace,s.sessionId),'authority.json'),tmp=dest+'.'+randomUUID();await writeFile(tmp,JSON.stringify(s),{mode:0o600});await rename(tmp,dest);}
async function copyTree(source:string,dest:string){
  const gitEnv={PATH:'/usr/bin:/bin',HOME:process.env.HOME ?? '/tmp',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
  const isGitRepo = async () => {
    try {
      await exec('git',['-C',source,'rev-parse','--show-toplevel'],{env:gitEnv,maxBuffer:32*1024*1024});
      return true;
    } catch {
      return false;
    }
  };
  if (await isGitRepo()) {
    const { stdout } = await exec('git',['-C',source,'ls-files','--cached','--others','--exclude-standard','--full-name','-z'],{env:gitEnv,maxBuffer:32*1024*1024});
    await mkdir(dest,{recursive:true,mode:0o755});
    for (const file of stdout.split('\0').filter(Boolean)) {
      const rel=file.split(path.sep).join('/');
      if (metadata.test(rel) || secretPath(rel)) continue;
      const srcFile=path.join(source,file);
      const targetFile=path.join(dest,file);
      const st=await lstat(srcFile);
      if (st.isSymbolicLink()) {
        const linkTarget=await readlink(srcFile);
        await mkdir(path.dirname(targetFile),{recursive:true,mode:0o755});
        await symlink(linkTarget,targetFile);
        continue;
      }
      if (!st.isFile()) continue;
      if (st.nlink!==1) throw new Error('SHADOW_COPY_DENIED: hardlink in input tree');
      await mkdir(path.dirname(targetFile),{recursive:true,mode:0o755});
      await cp(srcFile,targetFile,{dereference:false,force:true,recursive:false});
    }
    return;
  }
  await cp(source,dest,{recursive:true,dereference:false,filter:async file=>{
    const rel=path.relative(source,file).split(path.sep).join('/');if(metadata.test(rel)||secretPath(rel))return false;
    const st=await lstat(file);if(st.isSymbolicLink()) { const target=await realpath(file).catch(()=>null);return !!target&&(target===source||target.startsWith(source+path.sep))&&!secretPath(path.relative(source,target))&&!metadata.test(path.relative(source,target)); }
    if(!st.isDirectory()&&!st.isFile())return false;if(st.isFile()&&st.nlink!==1)throw new Error('SHADOW_COPY_DENIED: hardlink in input tree');return true;
  }});
}
export async function ensureShadow(workspace:string|undefined,repo:string,taskId:string,sessionId:string,role:string,requirementVersion:number,candidate?:{root:string;artifactId:string}):Promise<Shadow>{
  return serialized('shadow-create:'+location(workspace,sessionId),()=>serialized('source:'+path.resolve(repo),async()=>{
    const previous=await loadShadow(workspace,sessionId);
    if(previous){if(previous.repo!==await realpath(repo)||previous.taskId!==taskId||previous.requirementVersion!==requirementVersion||previous.role!==role)throw new Error('SHADOW_AUTHORITY_STALE: start a fresh session for changed requirements');if(previous.published){
      const current=await captureWorktree(previous.root),host=Object.fromEntries(Object.entries(await captureWorktree(previous.repo)).filter(([f])=>!secretPath(f)));
      if(identity(current)!==identity(previous.publishedSnapshot??current)||identity(host)!==identity(previous.hostBaseline??host))throw new Error('SHADOW_CONFLICT: published workspace and host diverged; create a fresh lane');
      await exec('git',['-C',previous.root,'add','--all']);await exec('git',['-C',previous.root,'-c','core.hooksPath=/dev/null','-c','user.name=Sandbox','-c','user.email=sandbox@localhost','commit','--allow-empty','-qm','Published baseline']);
      previous.baseline=current;previous.baselineCommit=(await exec('git',['-C',previous.root,'rev-parse','HEAD'])).stdout.trim();previous.published=false;await persist(workspace,previous);
    }return previous;}
    const inputBaseline=await captureWorktree(repo);
    const dir=location(workspace,sessionId);await mkdir(dir,{recursive:true,mode:0o700});const root=path.join(dir,'tree');
    // An interrupted copy never becomes an authorized workspace.
    await rm(root,{recursive:true,force:true});await copyTree(await realpath(repo),root);
    const git=(args:string[])=>exec('git',['-C',root,...args],{env:{PATH:'/usr/bin:/bin',HOME:dir,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'},maxBuffer:32*1024*1024});
    await git(['init','-q']);await git(['add','--all']);
    const hostBaseline=await captureWorktree(repo);if(identity(hostBaseline)!==identity(inputBaseline))throw new Error('SHADOW_INPUT_CHANGED: host changed while snapshotting; retry without overwriting it');const tracked=Object.keys(hostBaseline).filter(f=>!secretPath(f)&&!metadata.test(f));
    // Preserve tracked ignored files; do not infer source from conventional output names.
    for(let i=0;i<tracked.length;i+=100)await git(['add','-f','--',...tracked.slice(i,i+100)]);await git(['-c','user.name=Sandbox','-c','user.email=sandbox@localhost','commit','--allow-empty','-qm','Shadow baseline']);
    const s:Shadow={id:randomUUID(),root,repo:await realpath(repo),taskId,sessionId,role,requirementVersion,baseline:await captureWorktree(root),hostBaseline:Object.fromEntries(Object.entries(hostBaseline).filter(([f])=>!secretPath(f))),baselineCommit:(await git(['rev-parse','HEAD'])).stdout.trim(),candidateId:candidate?.artifactId};
    if(candidate){
      const parent=await loadArtifact(workspace,candidate.artifactId);if(parent.kind!=='SHADOW_PATCH'||parent.metadata.taskId!==taskId||parent.metadata.requirementVersion!==requirementVersion||parent.payload.root!==candidate.root)throw new Error('SHADOW_CANDIDATE_STALE');
      s.baseline=parent.payload.baseline;s.hostBaseline=parent.payload.hostBaseline??parent.payload.baseline;
      for(const entry of await readdir(root))if(entry!=='.git')await rm(path.join(root,entry),{recursive:true,force:true});
      await copyTree(candidate.root,root);
      if(await shadowFingerprint(root)!==parent.payload.fingerprint)throw new Error('SHADOW_CANDIDATE_CHANGED_DURING_COPY');
    }
    await persist(workspace,s);await saveArtifact(workspace,'SHADOW_WORKSPACE',{...s,baseline:undefined},{taskId,sessionId,requirementVersion});return s;
  }));
}
export async function stageShadow(workspace:string|undefined,s:Shadow){
  return serialized('source:'+s.root,async()=>{
    const current=await captureWorktree(s.root),changedFiles=blobDelta(s.baseline,current);
    const patch=await saveArtifact(workspace,'SHADOW_PATCH',{shadowId:s.id,sessionId:s.sessionId,root:s.root,realRepo:s.repo,baseline:s.baseline,hostBaseline:s.hostBaseline??s.baseline,current,changedFiles,fingerprint:identity(current),baselineCommit:s.baselineCommit},{taskId:s.taskId,sessionId:s.sessionId,requirementVersion:s.requirementVersion});return {...patch,changedFiles,fingerprint:identity(current)};
  });
}
export async function certifyShadow(workspace:string|undefined,s:Shadow,candidateId:string,passed:boolean,evidence:string[]){
  const candidate=await loadArtifact(workspace,candidateId);
  if(candidate.kind!=='SHADOW_PATCH'||candidate.metadata.taskId!==s.taskId||candidate.metadata.requirementVersion!==s.requirementVersion)throw new Error('SHADOW_VALIDATION_STALE');
  const fingerprint=await shadowFingerprint(s.root,Object.keys(candidate.payload.current));
  if(fingerprint!==candidate.payload.fingerprint)throw new Error('SHADOW_VALIDATOR_SOURCE_CHANGED: validation modified candidate source; no publication proof');
  if(!passed||!evidence.length)throw new Error('SHADOW_VALIDATION_FAILED: passing validation and process evidence required');
  const processes=(await listArtifacts(workspace,'PROCESS_RESULT',s.taskId)).filter(a=>a.metadata.sessionId===s.sessionId&&a.metadata.requirementVersion===s.requirementVersion);
  const latest=new Map<string,any>();for(const a of processes){if(a.payload.sourceChangedDuringExecution)throw new Error('SHADOW_VALIDATOR_SOURCE_CHANGED');latest.set(JSON.stringify([a.payload.program,a.payload.args]),a);}
  for(const a of latest.values())if(a.payload.result?.ok===false||a.payload.result?.exitCode!==0||a.payload.result?.timedOut||a.payload.result?.outputIncomplete)throw new Error('SHADOW_VALIDATION_FAILED: latest command failed or was incomplete');

  for(const id of evidence){const a=await loadArtifact(workspace,id);if(a.kind!=='PROCESS_RESULT'||a.metadata.sessionId!==s.sessionId||a.metadata.requirementVersion!==s.requirementVersion||a.payload.sourceHash!==fingerprint||a.payload.result?.exitCode!==0||a.payload.result?.timedOut||a.payload.result?.outputIncomplete)throw new Error('SHADOW_VALIDATION_EVIDENCE_INVALID');}
  return saveArtifact(workspace,'SHADOW_VALIDATION',{candidateId,fingerprint,evidence,status:'pass'},{taskId:s.taskId,sessionId:s.sessionId,requirementVersion:s.requirementVersion});
}
export async function publishShadow(workspace:string|undefined,candidateId:string,validationId:string,patchGraphId:string,source:CapabilitySource){
  const candidate=await loadArtifact(workspace,candidateId),validation=await loadArtifact(workspace,validationId),graph=await loadArtifact(workspace,patchGraphId),p=candidate.payload;
  if(candidate.kind!=='SHADOW_PATCH'||validation.kind!=='SHADOW_VALIDATION'||validation.payload.candidateId!==candidateId||validation.payload.status!=='pass'||graph.kind!=='PATCH_GRAPH'||graph.metadata.shadowPatchId!==candidateId)throw new Error('SHADOW_POSTCONDITION_FAILED: exact candidate, Validator and PatchGraph required');
  const caps=await resolveCapabilities(source),task=await loadTask(workspace,caps.taskId!);
  if(!task||(task.requirementVersion||1)!==caps.requirementVersion)throw new Error("SHADOW_AUTHORITY_STALE: current task revision required");
  for(const a of [candidate,validation,graph])if(a.metadata.taskId!==caps.taskId||a.metadata.requirementVersion!==caps.requirementVersion)throw new Error('SHADOW_AUTHORITY_STALE');
  const s=await loadShadow(workspace,p.sessionId);if(!s||s.role!=='implementation'&&s.role!=='writer'||s.root!==p.root||task?.repo!==s.repo)throw new Error('SHADOW_PUBLICATION_DENIED');
  const receipt=(await listArtifacts(workspace,'SHADOW_PUBLICATION',s.taskId)).find(a=>a.payload.candidateId===candidateId);if(receipt)return {ok:true,reused:true,candidateId,artifactId:receipt.artifactId};
  return serialized('source:'+s.repo,()=>serialized('source:'+s.root,async()=>{
    const fresh=await resolveCapabilities(source);if(fresh.requirementVersion!==s.requirementVersion)throw new Error('SHADOW_AUTHORITY_STALE');
    if(await shadowFingerprint(s.root)!==p.fingerprint||validation.payload.fingerprint!==p.fingerprint)throw new Error('SHADOW_CONFLICT: candidate changed after validation');
    const host=await captureWorktree(s.repo);
    // CAS the complete visible baseline, including concurrent edits on other files.
    const visible=Object.fromEntries(Object.entries(host).filter(([f])=>!secretPath(f)));
    if(identity(visible)!==identity(p.hostBaseline??p.baseline))throw new Error('SHADOW_CONFLICT: real repository changed since baseline; preserve both trees and rebase');
    const changes:string[]=p.changedFiles;
    for(const file of changes){if(p.current[file]?.type&&p.current[file].type!=='file'||p.baseline[file]?.type&&p.baseline[file].type!=='file')throw new Error('SHADOW_PUBLICATION_DENIED: only regular source files');assertWriteAllowed(s.repo,file,fresh,!p.baseline[file]?'create':!p.current[file]?'delete':'replace');}
    if(fresh.debugAuthority){const {assertDebugEdit}=await import('./debug.js');await assertDebugEdit(workspace,{...task,repo:s.root});}
    // Stage every blob before touching the real tree; rollback cooperating publication failures.
    const backups=new Map<string,Buffer|null>(),staged=new Map<string,string>(),applied:string[]=[];
    try{
      for(const file of changes){const dest=path.join(s.repo,file);backups.set(file,p.baseline[file]?await readFile(dest):null);if(p.current[file]){await mkdir(path.dirname(dest),{recursive:true});const tmp=dest+'.shadow-'+randomUUID();await writeFile(tmp,await readFile(path.join(s.root,file)),{mode:p.current[file].mode&0o777});staged.set(file,tmp);}}
      if(identity(Object.fromEntries(Object.entries(await captureWorktree(s.repo)).filter(([f])=>!secretPath(f)&&![...staged.values()].some(t=>path.relative(s.repo,t)===f))))!==identity(p.hostBaseline??p.baseline))throw new Error('SHADOW_CONFLICT: host changed during preparation');
      for(const file of changes){const dest=path.join(s.repo,file);if(staged.has(file)){await rename(staged.get(file)!,dest);staged.delete(file);}else await rm(dest);applied.push(file);}
    }catch(error){for(const file of applied.reverse()){const bytes=backups.get(file);const dest=path.join(s.repo,file);if(bytes)await writeFile(dest,bytes,{mode:p.baseline[file].mode&0o777});else await rm(dest,{force:true});}throw error;}
    finally{for(const tmp of staged.values())await rm(tmp,{force:true});}
    s.published=true;s.publishedSnapshot=p.current;s.hostBaseline=Object.fromEntries(Object.entries(await captureWorktree(s.repo)).filter(([f])=>!secretPath(f)));await persist(workspace,s);
    return saveArtifact(workspace,'SHADOW_PUBLICATION',{candidateId,validationId,patchGraphId,changedFiles:changes,publication:'whole-baseline-CAS',atomicity:'cooperating-control-plane-with-rollback'},{taskId:s.taskId,sessionId:s.sessionId,requirementVersion:s.requirementVersion});
  }));
}
