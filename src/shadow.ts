import {enforceAuditReadiness} from './audit.js';
import { assertNoShadowMaintenance } from './shadow-cleanup.js';
import path from 'node:path';
import os from 'node:os';
import { copySnapshot } from './snapshot-copy.js';
import { requiredChecks, assertRequiredReceipts, type RequiredCheck } from './validation-profile.js';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, mkdtemp, readFile, writeFile, readdir, lstat, realpath, rename, rm, readlink, symlink } from 'node:fs/promises';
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
  return /(?:^|\/)(?:\.env(?!\.(?:example|sample|template)$)(?:\.[^/]*)?|\.ssh|\.aws|\.azure|\.kube|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.vault-token|\.docker|id_rsa|id_ed25519)(?:\/|$)/i.test(normalized);
};
const metadata = /(?:^|\/)(?:\.git|\.orchestrator|\.sandbox-downloads|\.codegraph-cache)(?:\/|$)/;
export type Shadow = { snapshotKind?:'single-repository'|'readonly-diagnostic'; snapshotPolicyVersion?:1; nestedRepositories?:import('./snapshot-copy.js').SnapshotRepository[]; consistency?:string; id:string; root:string; repo:string; taskId:string; sessionId:string; role:string; requirementVersion:number; baseline:BlobSnapshot; hostBaseline?:BlobSnapshot; publishedSnapshot?:BlobSnapshot; baselineCommit:string; candidateId?:string; published?:boolean };
export type MandatoryCheck = RequiredCheck;
const identity = (s:BlobSnapshot) => createHash('sha256').update(JSON.stringify(Object.entries(s).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex');
export const shadowFingerprint = async(root:string,files?:string[],options:{reuseHashes?:boolean;metrics?:import("./progress.js").CaptureMetrics}={}) => {const snapshot=await captureWorktree(root,options);return identity(files?Object.fromEntries(files.filter(f=>snapshot[f]).map(f=>[f,snapshot[f]])):snapshot);};
export async function detectMandatoryChecks(workspace:string|undefined,s:Shadow,candidateId:string):Promise<MandatoryCheck[]> {
  const candidate=await loadArtifact(workspace,candidateId);
  if(candidate.kind!=='SHADOW_PATCH'||candidate.metadata.taskId!==s.taskId||candidate.metadata.requirementVersion!==s.requirementVersion)throw new Error('SHADOW_VALIDATION_STALE');
  return requiredChecks(s.root,candidate.payload.changedFiles??[],Object.keys(candidate.payload.current??{}));
}
function location(workspace:string|undefined, sessionId:string) { return path.join(statePaths(workspace).root,'shadows',createHash('sha256').update(sessionId).digest('hex')); }
export async function loadShadow(workspace:string|undefined,sessionId:string):Promise<Shadow|null> {
  await assertNoShadowMaintenance(path.dirname(statePaths(workspace).root));
  try{const lifecycle=JSON.parse(await readFile(path.join(location(workspace,sessionId),'lifecycle.json'),'utf8'));if(lifecycle.status!=='active')throw new Error('SHADOW_RETIRED: '+lifecycle.status+'; restore this session offline or start a new lane; never recreate its tree silently');}catch(error:any){if(error.code!=='ENOENT')throw error;}
  try { const s=JSON.parse(await readFile(path.join(location(workspace,sessionId),'authority.json'),'utf8')); if(s.sessionId!==sessionId||s.root!==path.join(location(workspace,sessionId),'tree'))throw new Error('SHADOW_IDENTITY_INVALID');return s; }
  catch(e:any){if(e.code==='ENOENT')return null;throw e;}
}
async function persist(workspace:string|undefined,s:Shadow){const dest=path.join(location(workspace,s.sessionId),'authority.json'),tmp=dest+'.'+randomUUID();await writeFile(tmp,JSON.stringify(s),{mode:0o600});await rename(tmp,dest);}
async function copyTree(source:string,dest:string,readonlyNestedRepositories=false){
  return copySnapshot(source,dest,file=>metadata.test(file)||secretPath(file),{readonlyNestedRepositories});
}
export async function ensureShadow(workspace:string|undefined,repo:string,taskId:string,sessionId:string,role:string,requirementVersion:number,candidate?:{root:string;artifactId:string}):Promise<Shadow>{
  return serialized('shadow-create:'+location(workspace,sessionId),()=>serialized('source:'+path.resolve(repo),async()=>{
    const diagnostic=['scout','planner','critic','advisor','reviewer'].includes(role);
    const previous=await loadShadow(workspace,sessionId);
    if(previous?.snapshotKind==='readonly-diagnostic'&&(!diagnostic||previous.snapshotPolicyVersion!==1))throw new Error('SHADOW_DIAGNOSTIC_READ_ONLY');
    if(previous){if(previous.repo!==await realpath(repo)||previous.taskId!==taskId||previous.requirementVersion!==requirementVersion||previous.role!==role)throw new Error('SHADOW_AUTHORITY_STALE: start a fresh session for changed requirements');if(previous.published){
      const current=await captureWorktree(previous.root),host=Object.fromEntries(Object.entries(await captureWorktree(previous.repo,{allowHardlinks:true})).filter(([f])=>!secretPath(f)));
      if(identity(current)!==identity(previous.publishedSnapshot??current)||identity(host)!==identity(previous.hostBaseline??host))throw new Error('SHADOW_CONFLICT: published workspace and host diverged; create a fresh lane');
      await exec('git',['-C',previous.root,'add','--all']);await exec('git',['-C',previous.root,'-c','core.hooksPath=/dev/null','-c','user.name=Sandbox','-c','user.email=sandbox@localhost','commit','--allow-empty','-qm','Published baseline']);
      previous.baseline=current;previous.baselineCommit=(await exec('git',['-C',previous.root,'rev-parse','HEAD'])).stdout.trim();previous.published=false;await persist(workspace,previous);
    }return previous;}
    const inputBaseline=await captureWorktree(repo,{allowHardlinks:true});
    const dir=location(workspace,sessionId);await mkdir(dir,{recursive:true,mode:0o700});const root=path.join(dir,'tree');
    // An interrupted copy never becomes an authorized workspace.
    try{await mkdir(root,{mode:0o700});}catch(error:any){if(error.code==='EEXIST')throw new Error('SHADOW_CREATION_RECOVERY_REQUIRED: an unauthorised tree already exists; preserve it for maintenance');throw error;}
    let authorityWritten=false;
    try {
    const nestedRepositories=await copyTree(await realpath(repo),root,diagnostic);
    const git=(args:string[])=>exec('git',['-C',root,...args],{env:{PATH:'/usr/bin:/bin',HOME:dir,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'},maxBuffer:32*1024*1024});
    await git(['init','-q']);await git(diagnostic?['add','--all','--force']:['add','--all']);
    const hostBaseline=await captureWorktree(repo,{allowHardlinks:true});if(identity(hostBaseline)!==identity(inputBaseline))throw new Error('SHADOW_INPUT_CHANGED: host changed while snapshotting; retry without overwriting it');const tracked:string[]=[];for(const f of Object.keys(hostBaseline)){if(secretPath(f)||metadata.test(f))continue;try{await lstat(path.join(root,f));tracked.push(f);}catch(e:any){if(e.code!=='ENOENT')throw e;}}
    // Preserve tracked ignored files; do not infer source from conventional output names.
    for(let i=0;i<tracked.length;i+=100)await git(['add','-f','--',...tracked.slice(i,i+100)]);await git(['-c','user.name=Sandbox','-c','user.email=sandbox@localhost','commit','--allow-empty','-qm','Shadow baseline']);
    const s:Shadow={snapshotKind:diagnostic?'readonly-diagnostic':'single-repository',snapshotPolicyVersion:1,nestedRepositories,consistency:diagnostic?'Per-file diagnostic snapshot; not an atomic cross-repository publication proof':undefined,id:randomUUID(),root,repo:await realpath(repo),taskId,sessionId,role,requirementVersion,baseline:await captureWorktree(root),hostBaseline:Object.fromEntries(Object.entries(hostBaseline).filter(([f])=>!secretPath(f))),baselineCommit:(await git(['rev-parse','HEAD'])).stdout.trim(),candidateId:candidate?.artifactId};
    if(candidate){
      const parent=await loadArtifact(workspace,candidate.artifactId);
      const parentShadow=await loadShadow(workspace,parent.payload.sessionId);
      if(!parentShadow||parentShadow.snapshotKind==='readonly-diagnostic'||!['implementation','writer'].includes(parentShadow.role))throw new Error('SHADOW_CANDIDATE_STALE: diagnostic snapshots cannot supply candidates');if(parent.kind!=='SHADOW_PATCH'||parent.metadata.taskId!==taskId||parent.metadata.requirementVersion!==requirementVersion||parent.payload.root!==candidate.root)throw new Error('SHADOW_CANDIDATE_STALE');
      s.baseline=parent.payload.baseline;s.hostBaseline=parent.payload.hostBaseline??parent.payload.baseline;
      for(const entry of await readdir(root))if(entry!=='.git')await rm(path.join(root,entry),{recursive:true,force:true});
      await copyTree(candidate.root,root);
      if(await shadowFingerprint(root)!==parent.payload.fingerprint)throw new Error('SHADOW_CANDIDATE_CHANGED_DURING_COPY');
    }
    await persist(workspace,s);authorityWritten=true;await saveArtifact(workspace,'SHADOW_WORKSPACE',{...s,baseline:undefined},{taskId,sessionId,requirementVersion});return s;
    }finally{if(!authorityWritten)await rm(root,{recursive:true,force:true});}
  }));
}
export async function stageShadow(workspace:string|undefined,s:Shadow){
  if(s.snapshotKind==='readonly-diagnostic')throw new Error('SHADOW_DIAGNOSTIC_READ_ONLY');
  await assertNoShadowMaintenance(path.dirname(statePaths(workspace).root));
  return serialized('source:'+s.root,async()=>{
    const current=await captureWorktree(s.root),changedFiles=blobDelta(s.baseline,current);
    const patch=await saveArtifact(workspace,'SHADOW_PATCH',{shadowId:s.id,sessionId:s.sessionId,root:s.root,realRepo:s.repo,baseline:s.baseline,hostBaseline:s.hostBaseline??s.baseline,current,changedFiles,fingerprint:identity(current),baselineCommit:s.baselineCommit},{taskId:s.taskId,sessionId:s.sessionId,requirementVersion:s.requirementVersion});return {...patch,changedFiles,fingerprint:identity(current)};
  });
}
export async function certifyShadow(workspace:string|undefined,s:Shadow,candidateId:string,passed:boolean,evidence:string[]){
  if(s.snapshotKind==='readonly-diagnostic')throw new Error('SHADOW_DIAGNOSTIC_READ_ONLY');
  await assertNoShadowMaintenance(path.dirname(statePaths(workspace).root));
  const candidate=await loadArtifact(workspace,candidateId);
  if(candidate.kind!=='SHADOW_PATCH'||candidate.metadata.taskId!==s.taskId||candidate.metadata.requirementVersion!==s.requirementVersion)throw new Error('SHADOW_VALIDATION_STALE');
  const fingerprint=await shadowFingerprint(s.root,Object.keys(candidate.payload.current));
  if(fingerprint!==candidate.payload.fingerprint)throw new Error('SHADOW_VALIDATOR_SOURCE_CHANGED: validation modified candidate source; no publication proof');
  if(!passed||!evidence.length)throw new Error('SHADOW_VALIDATION_FAILED: passing validation and process evidence required');
  const processes=(await listArtifacts(workspace,'PROCESS_RESULT',s.taskId)).filter(a=>a.metadata.sessionId===s.sessionId&&a.metadata.requirementVersion===s.requirementVersion);
  const latest=new Map<string,any>();for(const a of processes){if(a.payload.sourceChangedDuringExecution)throw new Error('SHADOW_VALIDATOR_SOURCE_CHANGED');latest.set(JSON.stringify([a.payload.program,a.payload.args,a.payload.cwd]),a);}
  const failedCommands=[...latest.values()].filter(a=>a.payload.result?.ok===false||a.payload.result?.exitCode!==0||a.payload.result?.timedOut||a.payload.result?.outputIncomplete);
  if(failedCommands.length){
    const error=new Error('SHADOW_VALIDATION_FAILED: latest command failed or was incomplete');
    Object.assign(error,{failedCommands:failedCommands.slice(0,8).map(a=>({artifactId:a.artifactId,program:a.payload.program,args:a.payload.args,cwd:a.payload.cwd,sourceHash:a.payload.sourceHash,exitCode:a.payload.result?.exitCode??null,timedOut:Boolean(a.payload.result?.timedOut),outputIncomplete:Boolean(a.payload.result?.outputIncomplete)})),failedCommandCount:failedCommands.length});
    throw error;
  }

  for(const id of evidence){const a=await loadArtifact(workspace,id);if(a.kind!=='PROCESS_RESULT'||a.metadata.taskId!==s.taskId||a.metadata.sessionId!==s.sessionId||a.metadata.requirementVersion!==s.requirementVersion||a.payload.sourceHash!==fingerprint||a.payload.result?.exitCode!==0||a.payload.result?.timedOut||a.payload.result?.outputIncomplete)throw new Error('SHADOW_VALIDATION_EVIDENCE_INVALID');}
  const mandatoryChecks=await detectMandatoryChecks(workspace,s,candidateId);
  const receipts=await Promise.all(evidence.map(id=>loadArtifact(workspace,id)));
  assertRequiredReceipts(mandatoryChecks,receipts,s.root,fingerprint,s.taskId,s.sessionId,s.requirementVersion,candidateId);
  return saveArtifact(workspace,'SHADOW_VALIDATION',{candidateId,fingerprint,evidence,mandatoryChecks,validationRoot:s.root,status:'pass'},{taskId:s.taskId,sessionId:s.sessionId,requirementVersion:s.requirementVersion});
}
/** Verify the exact source files touched by this candidate, not every unrelated
 * file in the repository. A newer master/other task may legitimately change
 * files outside the candidate's write set. Those files must never be replaced.
 * A prior local materialization may also need to be reverted by a newer patch.
 */
function affectedPaths(p:any,previous:any=null):string[]{
  return [...new Set([...(p.changedFiles??[]),...(previous?.changedFiles??[])])].sort();
}
function expectedForFile(p:any,previous:any,file:string){
  if(previous?.changedFiles?.includes(file))return previous.current?.[file];
  return (p.hostBaseline??p.baseline)?.[file];
}
function sameFile(a:any,b:any){return JSON.stringify(a??null)===JSON.stringify(b??null);}
function pendingFileConflicts(host:BlobSnapshot,p:any,files:string[],previous:any=null){
  return files.filter(file=>!sameFile(host[file],p.current?.[file])&&!sameFile(host[file],expectedForFile(p,previous,file)));
}
function assertNoFileConflicts(host:BlobSnapshot,p:any,files:string[],previous:any=null){
  const conflicts=pendingFileConflicts(host,p,files,previous);
  if(conflicts.length)throw new Error('SHADOW_CONFLICT_FILES: local target files diverged from the exact staged baseline: '+JSON.stringify(conflicts));
}
export async function materializeShadow(workspace:string|undefined,candidateId:string,source:CapabilitySource){
  const candidate=await loadArtifact(workspace,candidateId),p=candidate.payload;
  if(candidate.kind!=='SHADOW_PATCH')throw new Error('SHADOW_MATERIALIZATION_DENIED: exact candidate required');
  const caps=await resolveCapabilities(source),task=await loadTask(workspace,caps.taskId!);
  if(!task||(task.requirementVersion||1)!==caps.requirementVersion||candidate.metadata.taskId!==caps.taskId||candidate.metadata.requirementVersion!==caps.requirementVersion)throw new Error('SHADOW_AUTHORITY_STALE');
  const sh=await loadShadow(workspace,p.sessionId);if(!sh||sh.snapshotKind==='readonly-diagnostic'||!['implementation','writer'].includes(sh.role)||sh.root!==p.root||task.repo!==sh.repo)throw new Error('SHADOW_MATERIALIZATION_DENIED');
  const prior=(await listArtifacts(workspace,'SHADOW_MATERIALIZATION',sh.taskId)).filter(a=>a.metadata.requirementVersion===sh.requirementVersion).at(-1);
  return serialized('source:'+sh.repo,()=>serialized('source:'+sh.root,async()=>{
    const fresh=await resolveCapabilities(source);if(fresh.requirementVersion!==sh.requirementVersion)throw new Error('SHADOW_AUTHORITY_STALE');
    if(fresh.debugAuthority){const {assertDebugEdit}=await import('./debug.js');await assertDebugEdit(workspace,{...task,repo:sh.root});}
    if(prior?.payload.candidateId===candidateId){
      const host=await captureWorktree(sh.repo,{allowHardlinks:true});
      const wrong=(prior.payload.changedFiles??p.changedFiles??[]).filter((file:string)=>!sameFile(host[file],p.current[file]));
      if(wrong.length)throw new Error('SHADOW_CONFLICT_FILES: previously materialized files changed after receipt: '+JSON.stringify(wrong));
      return {ok:true,reused:true,candidateId,artifactId:prior.artifactId};
    }
    if(await shadowFingerprint(sh.root)!==p.fingerprint)throw new Error('SHADOW_CONFLICT: candidate changed after staging');
    const host=Object.fromEntries(Object.entries(await captureWorktree(sh.repo,{allowHardlinks:true})).filter(([f])=>!secretPath(f)));
    const previousArtifact=prior?await loadArtifact(workspace,prior.payload.candidateId):null;
    const previous=previousArtifact?.kind==='SHADOW_PATCH'&&previousArtifact.payload.realRepo===sh.repo?previousArtifact.payload:null;
    const changes=affectedPaths(p,previous);
    assertNoFileConflicts(host,p,changes,previous);
    for(const file of changes){if(p.current[file]?.type&&p.current[file].type!=='file'||p.baseline[file]?.type&&p.baseline[file].type!=='file'||host[file]?.type&&host[file].type!=='file')throw new Error('SHADOW_MATERIALIZATION_DENIED: only regular source files');assertWriteAllowed(sh.repo,file,fresh,!host[file]?'create':!p.current[file]?'delete':'replace',true);}
    const backups=new Map<string,Buffer|null>(),staged=new Map<string,string>(),applied:string[]=[];
    try{
      for(const file of changes){const dest=path.join(sh.repo,file);backups.set(file,host[file]?await readFile(dest):null);if(p.current[file]){await mkdir(path.dirname(dest),{recursive:true});const tmp=dest+'.shadow-local-'+randomUUID();await writeFile(tmp,await readFile(path.join(sh.root,file)),{mode:p.current[file].mode&0o777});staged.set(file,tmp);}}
      const temporaries=new Set([...staged.values()].map(file=>path.relative(sh.repo,file)));
      const live=Object.fromEntries(Object.entries(await captureWorktree(sh.repo,{allowHardlinks:true})).filter(([file])=>!secretPath(file)&&!temporaries.has(file)));
      assertNoFileConflicts(live,p,changes,previous);
      for(const file of changes){if(sameFile(live[file],p.current[file]))continue;const dest=path.join(sh.repo,file);if(staged.has(file)){await rename(staged.get(file)!,dest);staged.delete(file);}else await rm(dest,{force:true});applied.push(file);}
    }catch(error){for(const file of applied.reverse()){const bytes=backups.get(file),dest=path.join(sh.repo,file);if(bytes){const tmp=dest+'.shadow-rollback-'+randomUUID();await writeFile(tmp,bytes,{mode:host[file]?.mode&0o777||0o644,flag:'wx'});await rename(tmp,dest);}else await rm(dest,{force:true});}throw error;}finally{for(const tmp of staged.values())await rm(tmp,{force:true});}
    return saveArtifact(workspace,'SHADOW_MATERIALIZATION',{candidateId,changedFiles:changes,localWorkingTree:true,validated:false,previousCandidateId:prior?.payload.candidateId??null},{taskId:sh.taskId,sessionId:sh.sessionId,requirementVersion:sh.requirementVersion});
  }));
}

/**
 * Deterministic three-way rebase of an old candidate onto the CURRENT local
 * host state. Nothing is written to the host until the new candidate has
 * cleanly merged, been staged and passes the usual affected-file CAS.
 * The original candidate/shadow remain intact for audit and recovery.
 */
export async function rebaseShadowCandidate(workspace:string|undefined,candidateId:string,source:CapabilitySource,prepareConflicts=false){
  const candidate=await loadArtifact(workspace,candidateId),p=candidate.payload;
  if(candidate.kind!=='SHADOW_PATCH')throw new Error('SHADOW_REBASE_DENIED: exact candidate required');
  const caps=await resolveCapabilities(source),task=await loadTask(workspace,caps.taskId!);
  if(!task||candidate.metadata.taskId!==task.id||candidate.metadata.requirementVersion!==(task.requirementVersion||1))throw new Error('SHADOW_AUTHORITY_STALE');
  const original=await loadShadow(workspace,p.sessionId);
  if(!original||original.snapshotKind==='readonly-diagnostic'||original.root!==p.root||original.repo!==task.repo||!['implementation','writer'].includes(original.role))throw new Error('SHADOW_REBASE_DENIED');
  if(await shadowFingerprint(original.root)!==p.fingerprint)throw new Error('SHADOW_REBASE_DENIED: original candidate changed after staging');
  const files:string[]=p.changedFiles??[];
  if(files.length>100)throw new Error('SHADOW_REBASE_DENIED: more than 100 changed files requires an explicit review');
  const fresh=await resolveCapabilities(source);
  for(const file of files){
    if(secretPath(file)||path.isAbsolute(file)||file.split('/').includes('..')||metadata.test(file))throw new Error('SHADOW_REBASE_DENIED: unsafe path');
    assertWriteAllowed(original.repo,file,fresh,!p.baseline[file]?'create':!p.current[file]?'delete':'replace',true);
  }
  const rebased=await ensureShadow(workspace,original.repo,task.id,'rebase-'+randomUUID(),'implementation',task.requirementVersion||1);
  const conflicts:string[]=[];
  const conflictPreviews:Array<{path:string;mergePreview:string;reason:string}>=[];
  const registerConflict=(file:string,reason:string,preview='')=>{
    conflicts.push(file);
    conflictPreviews.push({path:file,reason,mergePreview:preview.slice(0,24000)});
  };
  for(const file of files){
    const now=rebased.baseline[file],before=(p.hostBaseline??p.baseline)[file],desired=p.current[file];
    if(sameFile(now,desired))continue;
    let output:Buffer|null=null;
    if(sameFile(now,before)){
      output=desired?await readFile(path.join(original.root,file)):null;
    }else if(before?.type==='file'&&now?.type==='file'&&desired?.type==='file'&&
      before.mode===desired.mode&&now.mode===desired.mode){
      // Restrict text merges to bounded regular files. Binary data and mode
      // conflicts must not pass through an automatic merge.
      const hostBytes=await readFile(path.join(original.repo,file));
      const desiredBytes=await readFile(path.join(original.root,file));
      let baseBytes:Buffer;
      try{
        const result=await exec('git',['-C',original.root,'show',`${p.baselineCommit}:${file}`],{encoding:'buffer',maxBuffer:1024*1024});
        baseBytes=Buffer.isBuffer(result.stdout)?result.stdout:Buffer.from(result.stdout);
        if(createHash('sha256').update(baseBytes).digest('hex')!==before.hash){registerConflict(file,'unsafe_or_missing_merge_base');continue;}
      }catch{registerConflict(file,'unsafe_or_missing_merge_base');continue;}
      if([hostBytes,desiredBytes,baseBytes].some(b=>b.length>1024*1024||b.includes(0))){registerConflict(file,'binary_or_oversized');continue;}
      const temp=await mkdtemp(path.join(os.tmpdir(),'orchestrator-three-way-'));
      try{
        const ours=path.join(temp,'ours'),base=path.join(temp,'base'),theirs=path.join(temp,'theirs');
        await Promise.all([writeFile(ours,hostBytes,{mode:0o600}),writeFile(base,baseBytes,{mode:0o600}),writeFile(theirs,desiredBytes,{mode:0o600})]);
        try{const merged=await exec('git',['merge-file','-p',ours,base,theirs],{encoding:'buffer',maxBuffer:2*1024*1024});
          output=Buffer.isBuffer(merged.stdout)?merged.stdout:Buffer.from(merged.stdout);
        }catch(error:any){
          // A nonzero merge-file exit may include a bounded preview of the
          // conflicting hunks on stdout. Keep those hints in the FIX_PACK only.
          registerConflict(file,'overlapping_text_hunks',String(error?.stdout??''));
          continue;
        }
      }finally{await rm(temp,{recursive:true,force:true});}
    }else{registerConflict(file,'non_text_or_mode_conflict');continue;}
    const dest=path.join(rebased.root,file);
    if(output===null)await rm(dest,{force:true});
    else{await mkdir(path.dirname(dest),{recursive:true});await writeFile(dest,output,{mode:desired?.mode&0o777||0o644});}
  }
  const after=await captureWorktree(original.repo,{allowHardlinks:true});
  if(identity(after)!==identity(rebased.hostBaseline??rebased.baseline))throw new Error('SHADOW_REBASE_STALE: host changed while preparing the new shadow');
  if(conflicts.length&&!prepareConflicts)throw new Error('SHADOW_REBASE_CONFLICT_FILES: overlapping or non-text changes require review: '+JSON.stringify(conflicts));
  const staged=await stageShadow(workspace,rebased);
  if(conflicts.length){
    const pack=await saveArtifact(workspace,'SHADOW_REBASE_FIX_PACK',{
      originalCandidateId:candidateId,seedCandidateId:staged.artifactId,seedSessionId:rebased.sessionId,
      conflictPaths:conflicts,conflicts:conflictPreviews,
      targetPaths:files,originalFingerprint:p.fingerprint,hostBaselineFingerprint:identity(rebased.hostBaseline??rebased.baseline),
      guidance:'The fresh seed shadow contains the CURRENT host version at each conflicting path and already includes all safe, non-overlapping edits. Reapply only the intended old-candidate changes at conflicting hunks; preserve current host behavior, then run project checks. Never overwrite the host with the old full file.'
    },{taskId:task.id,sessionId:rebased.sessionId,requirementVersion:task.requirementVersion||1});
    return {rebased:false,needsConflictResolution:true,fromCandidateId:candidateId,candidateId:staged.artifactId,sessionId:rebased.sessionId,fixPackId:pack.artifactId,conflictPaths:conflicts,changedFiles:staged.changedFiles,originalPreserved:true};
  }
  return {rebased:true,fromCandidateId:candidateId,candidateId:staged.artifactId,sessionId:rebased.sessionId,changedFiles:staged.changedFiles,originalPreserved:true};
}
export async function publishShadow(workspace:string|undefined,candidateId:string,validationId:string,patchGraphId:string,source:CapabilitySource){
  const candidate=await loadArtifact(workspace,candidateId),validation=await loadArtifact(workspace,validationId),graph=await loadArtifact(workspace,patchGraphId),p=candidate.payload;
  if(candidate.kind!=='SHADOW_PATCH'||validation.kind!=='SHADOW_VALIDATION'||validation.payload.candidateId!==candidateId||validation.payload.status!=='pass'||graph.kind!=='PATCH_GRAPH'||graph.metadata.shadowPatchId!==candidateId)throw new Error('SHADOW_POSTCONDITION_FAILED: exact candidate, Validator and PatchGraph required');
  const caps=await resolveCapabilities(source),task=await loadTask(workspace,caps.taskId!);
  if(!task||(task.requirementVersion||1)!==caps.requirementVersion)throw new Error("SHADOW_AUTHORITY_STALE: current task revision required");
  for(const a of [candidate,validation,graph])if(a.metadata.taskId!==caps.taskId||a.metadata.requirementVersion!==caps.requirementVersion)throw new Error('SHADOW_AUTHORITY_STALE');
  const s=await loadShadow(workspace,p.sessionId);if(!s||s.snapshotKind==='readonly-diagnostic'||s.role!=='implementation'&&s.role!=='writer'||s.root!==p.root||task?.repo!==s.repo)throw new Error('SHADOW_PUBLICATION_DENIED');
  const receipt=(await listArtifacts(workspace,'SHADOW_PUBLICATION',s.taskId)).find(a=>a.payload.candidateId===candidateId);
  const materialized=(await listArtifacts(workspace,'SHADOW_MATERIALIZATION',s.taskId)).find(a=>a.payload.candidateId===candidateId);
  return serialized('source:'+s.repo,()=>serialized('source:'+s.root,async()=>{
    const fresh=await resolveCapabilities(source);if(fresh.requirementVersion!==s.requirementVersion)throw new Error('SHADOW_AUTHORITY_STALE');
    await enforceAuditReadiness(workspace,s.taskId,candidateId);
    if(fresh.debugAuthority){const {assertDebugEdit}=await import('./debug.js');await assertDebugEdit(workspace,{...task,repo:s.root});}
    if(await shadowFingerprint(s.root)!==p.fingerprint||validation.payload.fingerprint!==p.fingerprint)throw new Error('SHADOW_CONFLICT: candidate changed after validation');
    if(receipt){
      const installed=await captureWorktree(s.repo,{allowHardlinks:true});
      if((p.changedFiles??[]).some((file:string)=>!sameFile(installed[file],p.current[file])))throw Error('SHADOW_CONFLICT: published candidate diverged');
      return {ok:true,reused:true,candidateId,artifactId:receipt.artifactId};
    }
    const checks=await detectMandatoryChecks(workspace,s,candidateId);
    if(checks.length){
      const validator=await loadShadow(workspace,validation.metadata.sessionId);
      if(!validator||validator.role!=='validator'||validator.taskId!==s.taskId||validator.candidateId!==candidateId||validation.payload.validationRoot!==validator.root)throw new Error('SHADOW_VALIDATION_EVIDENCE_INVALID: wrong validation root or candidate');
      const receipts=await Promise.all((validation.payload.evidence??[]).map((id:string)=>loadArtifact(workspace,id)));
      assertRequiredReceipts(checks,receipts,validator.root,p.fingerprint,s.taskId,validator.sessionId,s.requirementVersion,candidateId);
    }
    if(materialized){
      // The validated candidate may coexist with unrelated newer commits or
      // other user files. Only the exact paths installed by this candidate
      // are subject to final CAS; validation fingerprint and mandatory
      // receipts were independently verified above.
      const hostCurrent=await captureWorktree(s.repo,{allowHardlinks:true});
      const wrong=(materialized.payload.changedFiles??p.changedFiles??[]).filter((file:string)=>!sameFile(hostCurrent[file],p.current[file]));
      if(wrong.length)throw new Error('SHADOW_CONFLICT_FILES: materialized candidate diverged before validated publication: '+JSON.stringify(wrong));
      s.published=true;s.publishedSnapshot=p.current;await persist(workspace,s);
      return saveArtifact(workspace,'SHADOW_PUBLICATION',{candidateId,validationId,patchGraphId,changedFiles:p.changedFiles,publication:'validated-existing-local-materialization',materializationId:materialized.artifactId},{taskId:s.taskId,sessionId:s.sessionId,requirementVersion:s.requirementVersion});
    }
    const host=await captureWorktree(s.repo,{allowHardlinks:true});
    // Legacy candidates without local materialization are still applied with
    // affected-file CAS. Unrelated host changes do not block publication.
    const changes:string[]=p.changedFiles;
    assertNoFileConflicts(host,p,changes);
    for(const file of changes){if(p.current[file]?.type&&p.current[file].type!=='file'||p.baseline[file]?.type&&p.baseline[file].type!=='file')throw new Error('SHADOW_PUBLICATION_DENIED: only regular source files');assertWriteAllowed(s.repo,file,fresh,!p.baseline[file]?'create':!p.current[file]?'delete':'replace',true);}
    // Stage every blob before touching the real tree; rollback cooperating publication failures.
    const backups=new Map<string,Buffer|null>(),staged=new Map<string,string>(),applied:string[]=[];
    try{
      for(const file of changes){const dest=path.join(s.repo,file);backups.set(file,p.baseline[file]?await readFile(dest):null);if(p.current[file]){await mkdir(path.dirname(dest),{recursive:true});const tmp=dest+'.shadow-'+randomUUID();await writeFile(tmp,await readFile(path.join(s.root,file)),{mode:p.current[file].mode&0o777});staged.set(file,tmp);}}
      const stagedPaths=new Set([...staged.values()].map(temp=>path.relative(s.repo,temp)));
      const beforeApply=Object.fromEntries(Object.entries(await captureWorktree(s.repo,{allowHardlinks:true})).filter(([file])=>!secretPath(file)&&!stagedPaths.has(file)));
      assertNoFileConflicts(beforeApply,p,changes);
      for(const file of changes){if(sameFile(beforeApply[file],p.current[file]))continue;const dest=path.join(s.repo,file);if(staged.has(file)){await rename(staged.get(file)!,dest);staged.delete(file);}else await rm(dest);applied.push(file);}
      const installed=await captureWorktree(s.repo,{allowHardlinks:true});
      if(changes.some(file=>!sameFile(installed[file],p.current[file])))throw Error('SHADOW_POSTCONDITION_FAILED: installed files differ from audited candidate');
    }catch(error){for(const file of applied.reverse()){const bytes=backups.get(file);const dest=path.join(s.repo,file);if(bytes){const tmp=dest+'.shadow-rollback-'+randomUUID();await writeFile(tmp,bytes,{mode:p.baseline[file].mode&0o777,flag:'wx'});await rename(tmp,dest);}else await rm(dest,{force:true});}throw error;}
    finally{for(const tmp of staged.values())await rm(tmp,{force:true});}
    s.published=true;s.publishedSnapshot=p.current;s.hostBaseline=Object.fromEntries(Object.entries(await captureWorktree(s.repo,{allowHardlinks:true})).filter(([f])=>!secretPath(f)));await persist(workspace,s);
    return saveArtifact(workspace,'SHADOW_PUBLICATION',{candidateId,validationId,patchGraphId,changedFiles:changes,publication:'whole-baseline-CAS',atomicity:'cooperating-control-plane-with-rollback'},{taskId:s.taskId,sessionId:s.sessionId,requirementVersion:s.requirementVersion});
  }));
}
