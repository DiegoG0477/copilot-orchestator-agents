import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir, lstat, realpath, mkdir, rename, unlink, rm, open, readlink } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { captureWorktree } from './progress.js';
import { withStateLock } from './state-lock.js';
import { ownerActivity, processIdentity } from './worker-lifecycle.js';
import { orchestrationProcesses, EXCLUSIVE_ATTESTATION } from './worker-maintenance.js';

const exec = promisify(execFile);
const digest = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const terminal = new Set(['completed','completed_with_deferred_validation','cancelled']);
const idPattern = /^[a-f0-9]{64}$/;
const readJSON = async (file:string):Promise<any> => { try { return JSON.parse(await readFile(file,'utf8')); } catch(e:any) { if(e.code==='ENOENT')return null;throw e; } };
const names = async (dir:string) => { try { return (await readdir(dir)).sort(); } catch(e:any) { if(e.code==='ENOENT')return [];throw e; } };
async function syncDirectory(dir:string) { const handle=await open(dir,'r');try{await handle.sync();}finally{await handle.close();} }
async function atomicJSON(file:string,value:any) {
  const temp=file+'.'+randomUUID()+'.tmp';
  const handle=await open(temp,'wx',0o600);
  try{await handle.writeFile(JSON.stringify(value,null,2)+'\n');await handle.sync();}finally{await handle.close();}
  await rename(temp,file);await syncDirectory(path.dirname(file));
}
async function regularDirectory(dir:string) { const st=await lstat(dir);if(!st.isDirectory()||st.isSymbolicLink()||await realpath(dir)!==dir)throw Error('SHADOW_CLEANUP_PATH_ALIAS: '+dir); }
async function treeManifest(root:string) {
  const manifest:Record<string,any>={};let apparentBytes=0;
  const walk=async(relative:string):Promise<void>=>{
    for(const name of await names(path.join(root,relative))){
      const rel=path.join(relative,name),file=path.join(root,rel),before=await lstat(file);
      if(before.isSymbolicLink())manifest[rel]={kind:'link',target:await readlink(file)};
      else if(before.isDirectory()){manifest[rel]={kind:'directory',mode:before.mode&0o777};await walk(rel);}
      else if(before.isFile()){
        const hash=createHash('sha256');for await(const bytes of createReadStream(file))hash.update(bytes);
        const after=await lstat(file);if(before.ino!==after.ino||before.dev!==after.dev||before.size!==after.size||before.ctimeMs!==after.ctimeMs||before.mtimeMs!==after.mtimeMs)throw Error('SHADOW_CLEANUP_TREE_CHANGED_DURING_SCAN');
        manifest[rel]={kind:'file',mode:before.mode&0o777,sha256:hash.digest('hex')};apparentBytes+=before.size;
      }else throw Error('SHADOW_CLEANUP_SPECIAL_FILE');
    }
  };
  await regularDirectory(root);await walk('');return {manifest,apparentBytes,fingerprint:digest(manifest)};
}
async function controlRoot(workspace:string) {
  const canonical=await realpath(workspace),root=path.join(canonical,'.orchestrator');await regularDirectory(root);return {workspace:canonical,root};
}
export async function assertNoShadowMaintenance(workspace:string) {
  const marker=await readJSON(path.join(path.resolve(workspace),'.orchestrator','shadow-maintenance.json'));
  if(marker)throw Error('SHADOW_MAINTENANCE_ACTIVE: finish/recover offline shadow maintenance before starting task operations');
}
async function records(root:string) {
  const tasks=new Map<string,any>();
  for(const file of await names(path.join(root,'tasks')))if(file.endsWith('.json')){const t=await readJSON(path.join(root,'tasks',file));if(t?.id)tasks.set(t.id,t);}
  const workers=(await readJSON(path.join(root,'workers.json')))?.workers??[];
  const artifacts:any[]=[];
  for(const file of await names(path.join(root,'artifacts'))){
    if(!/^ART-[a-f0-9]{24}\.json$/.test(file))continue;
    const meta=await readJSON(path.join(root,'artifacts','index',file));
    if(meta&&!['SHADOW_PATCH','SHADOW_VALIDATION','SHADOW_PUBLICATION'].includes(meta.kind))continue;
    const a=await readJSON(path.join(root,'artifacts',file));
    if(a&&['SHADOW_PATCH','SHADOW_VALIDATION','SHADOW_PUBLICATION'].includes(a.kind))artifacts.push(a);
  }
  artifacts.sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
  const pins=new Set<string>();
  for(const task of tasks.values()){
    const candidates=artifacts.filter(a=>a.kind==='SHADOW_PATCH'&&a.metadata.taskId===task.id);
    const current=candidates.filter(a=>a.metadata.requirementVersion===(task.requirementVersion||1)).at(-1);
    for(const a of terminal.has(task.status)?(current?[current]:[]):candidates)if(a.payload.root)pins.add(a.payload.root);
    if(current){const proof=artifacts.filter(a=>a.kind==='SHADOW_VALIDATION'&&a.payload.candidateId===current.artifactId).at(-1);if(proof?.payload.validationRoot)pins.add(proof.payload.validationRoot);}
  }
  return {tasks,workers,artifacts,pins};
}

export type ShadowCleanupOptions={olderThanDays?:number;cutoff?:string};
/** Read-only inventory: never infer completion from directory mtime. */
export async function previewShadowCleanup(workspace:string,options:ShadowCleanupOptions={}) {
  const base=await controlRoot(workspace),days=options.olderThanDays??7;
  if(!Number.isFinite(days)||days<0)throw Error('SHADOW_CLEANUP_INVALID_RETENTION');
  const cutoff=options.cutoff??new Date(Date.now()-days*86400000).toISOString();
  if(!Number.isFinite(Date.parse(cutoff))||Date.parse(cutoff)>Date.now()-days*86400000+1000)throw Error('SHADOW_CLEANUP_INVALID_CUTOFF');
  const state=await records(base.root),rows:any[]=[];
  for(const id of await names(path.join(base.root,'shadows'))){
    if(!idPattern.test(id))continue;
    const dir=path.join(base.root,'shadows',id),tree=path.join(dir,'tree');
    const row:any={id,tree,eligible:false,reasons:[]};rows.push(row);
    try{
      await regularDirectory(dir);
      const lifecycle=await readJSON(path.join(dir,'lifecycle.json'));
      if(lifecycle&&lifecycle.status!=='active'){row.lifecycle=lifecycle.status;row.reasons.push('retired_or_transition_pending');continue;}
      const a=await readJSON(path.join(dir,'authority.json'));
      if(!a||digestSession(a.sessionId)!==id||a.root!==tree){row.reasons.push('authority_missing_or_invalid');continue;}
      row.taskId=a.taskId;row.sessionId=a.sessionId;row.role=a.role;
      const task=state.tasks.get(a.taskId),worker=state.workers.find((w:any)=>w.sessionId===a.sessionId&&w.taskId===a.taskId);
      const related=state.workers.filter((w:any)=>w.taskId===a.taskId||task?.workerSessions?.includes(w.sessionId));
      row.taskStatus=task?.status??null;row.workerStatus=worker?.status??null;
      if(!task||!terminal.has(task.status))row.reasons.push('task_not_terminal');
      if(!worker||!['completed','failed'].includes(worker.status))row.reasons.push('worker_not_terminal_or_unknown');
      if(related.some((w:any)=>['running','paused'].includes(w.status)))row.reasons.push('task_has_live_or_paused_workers');
      if(ownerActivity(worker?.ownerProcess)!=='dead')row.reasons.push('owner_not_proven_exited');
      if(state.pins.has(tree))row.reasons.push('current_candidate_or_proof_pinned');
      const times=[task?.updatedAt,worker?.updatedAt].map(t=>Date.parse(String(t??'')));
      row.lastRecordedActivity=times.every(Number.isFinite)?new Date(Math.max(...times)).toISOString():null;
      if(!row.lastRecordedActivity)row.reasons.push('lifecycle_timestamp_unknown');
      else if(Date.parse(row.lastRecordedActivity)>Date.parse(cutoff))row.reasons.push('retention_window');
      row.stateDigest=digest({authority:a,task,related,pinned:state.pins.has(tree)});
      if(row.reasons.length)continue;
      await regularDirectory(tree);
      const git=async(args:string[]) => (await exec('git',['-C',tree,'-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null',...args],{maxBuffer:32*1024*1024})).stdout;
      const ignored=(await git(['ls-files','--others','--ignored','--exclude-standard','-z'])).split('\0').filter(Boolean);
      row.ignoredFileCount=ignored.length;
      if(ignored.length){row.reasons.push('ignored_content_requires_preservation');continue;}
      const refs=(await git(['for-each-ref','--format=%(objectname)'])+await git(['rev-parse','HEAD'])+await git(['reflog','--all','--format=%H'])).trim().split('\n').filter(Boolean);
      if(refs.some(ref=>ref!==a.baselineCommit)){row.reasons.push('additional_git_history');continue;}
      const current=await captureWorktree(tree),expected=a.publishedSnapshot??a.baseline;
      row.sourceFingerprint=digest(current);
      row.sourceFiles=Object.keys(current).length;
      if(digest(current)!==digest(expected)){row.reasons.push('unmerged_or_post_publication_source_changes');continue;}
      if(a.published){
        const candidate=state.artifacts.filter(x=>x.kind==='SHADOW_PATCH'&&x.payload.root===tree&&digest(x.payload.current)===digest(current)).at(-1);
        const publication=candidate&&state.artifacts.find(x=>x.kind==='SHADOW_PUBLICATION'&&x.payload.candidateId===candidate.artifactId);
        if(!publication){row.reasons.push('exact_publication_receipt_missing');continue;}
        const host=await captureWorktree(a.repo,{allowHardlinks:true});
        if(candidate.payload.changedFiles.some((file:string)=>digest(host[file]??null)!==digest(current[file]??null))){row.reasons.push('integration_no_longer_matches');continue;}
        row.publicationId=publication.artifactId;row.candidateId=candidate.artifactId;
      }
      const complete=await treeManifest(tree);row.treeDigest=complete.fingerprint;row.apparentBytes=complete.apparentBytes;
      row.eligible=true;
    }catch(error){row.reasons.push('inspection_failed');row.error=String((error as any)?.message??error).slice(0,500);}
  }
  const plan={schemaVersion:1,workspace:base.workspace,olderThanDays:days,cutoff,onlyTerminalRuns:true,preserveUncommittedChanges:true,rows};
  return {...plan,planDigest:digest(plan),summary:{total:rows.length,eligible:rows.filter(r=>r.eligible).length,retained:rows.filter(r=>!r.eligible).length},reclaimableBytes:null,
    guidance:'Dry-run only. Apparent size is not Btrfs exclusive allocation. Current candidate/proof, unknown ownership, ignored content and recoverable edits are preserved. Apply is offline CLI quarantine; purge is separate.'};
}
function digestSession(session:string) { return createHash('sha256').update(String(session)).digest('hex'); }

async function offline<T>(workspace:string,attestation:string,action:(root:string)=>Promise<T>,census=orchestrationProcesses) {
  if(attestation!==EXCLUSIVE_ATTESTATION)throw Error('SHADOW_CLEANUP_EXCLUSIVE_ATTESTATION_REQUIRED');
  const base=await controlRoot(workspace);
  return withStateLock(base.workspace,'shadow-maintenance',async()=>{
    const file=path.join(base.root,'shadow-maintenance.json'),prior=await readJSON(file);
    if(prior&&ownerActivity(prior.owner)!=='dead')throw Error('SHADOW_MAINTENANCE_OWNER_UNRESOLVED');
    const owner=processIdentity();if(!owner)throw Error('SHADOW_MAINTENANCE_IDENTITY_UNAVAILABLE');
    await atomicJSON(file,{owner,workspace:base.workspace,createdAt:new Date().toISOString()});
    try{const observed=await census();if(observed.processes.length||observed.uncertain.length)throw Error('SHADOW_CLEANUP_NOT_QUIESCENT');return await action(base.root);}
    finally{await unlink(file);await syncDirectory(base.root);}
  },0);
}

/** Quarantine is reversible and intentionally does not reclaim bytes. */
export async function quarantineShadows(input:{workspace:string;planDigest:string;cutoff:string;olderThanDays:number;attestation:string},census=orchestrationProcesses) {
  return offline(input.workspace,input.attestation,async root=>{
    const plan=await previewShadowCleanup(input.workspace,input);
    if(plan.planDigest!==input.planDigest)throw Error('SHADOW_CLEANUP_PLAN_CHANGED');
    const retired:any[]=[];
    for(const row of plan.rows.filter(r=>r.eligible)){
      await withStateLock(plan.workspace,`execution:${row.taskId}`,()=>withStateLock(plan.workspace,'workers',async()=>{
        // Recheck the complete selection under locks, including cross-task pins.
        const fresh=await previewShadowCleanup(input.workspace,input);
        const current=fresh.rows.find(r=>r.id===row.id);
        if(!current?.eligible||current.stateDigest!==row.stateDigest||current.sourceFingerprint!==row.sourceFingerprint)throw Error('SHADOW_CLEANUP_PLAN_CHANGED');
        const dir=path.dirname(row.tree),target=path.join(root,'shadow-quarantine',row.id);
        await mkdir(path.dirname(target),{recursive:true,mode:0o700});
        await regularDirectory(path.dirname(target));
        await mkdir(target,{recursive:true,mode:0o700});await regularDirectory(target);
        if((await names(target)).length)throw Error('SHADOW_QUARANTINE_TARGET_OCCUPIED');
        const complete=await treeManifest(row.tree);if(complete.fingerprint!==row.treeDigest)throw Error('SHADOW_CLEANUP_PLAN_CHANGED');
        const entry={schemaVersion:1,id:row.id,sessionId:row.sessionId,taskId:row.taskId,originalTree:row.tree,quarantineTree:path.join(target,'tree'),planDigest:input.planDigest,sourceFingerprint:row.sourceFingerprint,stateDigest:row.stateDigest,candidateId:row.candidateId,publicationId:row.publicationId,treeManifest:complete.manifest,retentionDays:input.olderThanDays,attestation:input.attestation,quarantinedAt:new Date().toISOString(),status:'quarantining'};
        await atomicJSON(path.join(dir,'lifecycle.json'),entry);
        await rename(row.tree,entry.quarantineTree);await syncDirectory(dir);await syncDirectory(target);
        await atomicJSON(path.join(dir,'lifecycle.json'),{...entry,status:'quarantined'});
        retired.push({id:row.id,status:'quarantined',quarantineTree:entry.quarantineTree});
      },0),0);
    }
    return {workspace:plan.workspace,retired,reclaimedBytes:0};
  },census);
}

export async function restoreShadow(input:{workspace:string;id:string;attestation:string},census=orchestrationProcesses) {
  if(!idPattern.test(input.id))throw Error('SHADOW_CLEANUP_INVALID_ID');
  return offline(input.workspace,input.attestation,async root=>{
    const dir=path.join(root,'shadows',input.id);await regularDirectory(dir);
    const file=path.join(dir,'lifecycle.json'),entry=await readJSON(file);
    if(!entry||!['quarantining','quarantined','restoring'].includes(entry.status))throw Error('SHADOW_RESTORE_NOT_AVAILABLE');
    const original=path.join(dir,'tree'),quarantine=path.join(root,'shadow-quarantine',input.id,'tree');
    if(entry.originalTree!==original||entry.quarantineTree!==quarantine||entry.id!==input.id)throw Error('SHADOW_LIFECYCLE_IDENTITY_INVALID');
    const exists=async(p:string)=>{try{await lstat(p);return true;}catch(e:any){if(e.code==='ENOENT')return false;throw e;}};
    const sourceExists=await exists(quarantine),destinationExists=await exists(original);
    if(sourceExists&&destinationExists||!sourceExists&&!destinationExists)throw Error('SHADOW_RESTORE_LOCATION_AMBIGUOUS');
    const actual=await treeManifest(sourceExists?quarantine:original);
    if(actual.fingerprint!==digest(entry.treeManifest))throw Error('SHADOW_RESTORE_CONTENT_CHANGED');
    await atomicJSON(file,{...entry,status:'restoring'});
    if(sourceExists){await regularDirectory(path.dirname(quarantine));await regularDirectory(quarantine);await rename(quarantine,original);await syncDirectory(path.dirname(quarantine));await syncDirectory(dir);}
    await atomicJSON(file,{...entry,status:'active',restoredAt:new Date().toISOString()});
    return {id:input.id,status:'active',root:original};
  },census);
}

export async function purgeShadow(input:{workspace:string;id:string;attestation:string;recoveryDays:number},census=orchestrationProcesses) {
  if(!idPattern.test(input.id)||!Number.isFinite(input.recoveryDays)||input.recoveryDays<1)throw Error('SHADOW_PURGE_RECOVERY_WINDOW_REQUIRED');
  return offline(input.workspace,input.attestation,async root=>{
    const dir=path.join(root,'shadows',input.id);await regularDirectory(dir);
    const file=path.join(dir,'lifecycle.json'),entry=await readJSON(file);
    if(!entry||!['quarantined','purging','purged'].includes(entry.status))throw Error('SHADOW_PURGE_NOT_QUARANTINED');
    const tree=path.join(root,'shadow-quarantine',input.id,'tree');
    if(entry.id!==input.id||entry.quarantineTree!==tree||entry.originalTree!==path.join(dir,'tree'))throw Error('SHADOW_LIFECYCLE_IDENTITY_INVALID');
    if(entry.status==='purged')return {id:input.id,status:'purged',reused:true};
    if(!Number.isFinite(Date.parse(entry.quarantinedAt))||Date.now()-Date.parse(entry.quarantinedAt)<input.recoveryDays*86400000)throw Error('SHADOW_PURGE_RECOVERY_WINDOW_ACTIVE');
    const state=await records(root),task=state.tasks.get(entry.taskId);
    if(!task||!terminal.has(task.status)||state.pins.has(entry.originalTree)||state.workers.some((w:any)=>w.taskId===entry.taskId&&(['running','paused'].includes(w.status)||ownerActivity(w.ownerProcess)!=='dead')))throw Error('SHADOW_PURGE_REFERENCES_CHANGED');
    const authority=await readJSON(path.join(dir,'authority.json'));
    const related=state.workers.filter((w:any)=>w.taskId===entry.taskId||task.workerSessions?.includes(w.sessionId));
    if(!authority||digest({authority,task,related,pinned:state.pins.has(entry.originalTree)})!==entry.stateDigest)throw Error('SHADOW_PURGE_REFERENCES_CHANGED');
    if(authority.published){
      const candidate=state.artifacts.find(a=>a.artifactId===entry.candidateId&&a.kind==='SHADOW_PATCH');
      const publication=state.artifacts.find(a=>a.artifactId===entry.publicationId&&a.kind==='SHADOW_PUBLICATION'&&a.payload.candidateId===entry.candidateId);
      if(!candidate||!publication||digest(candidate.payload.current)!==entry.sourceFingerprint)throw Error('SHADOW_PURGE_PUBLICATION_CHANGED');
      const host=await captureWorktree(authority.repo,{allowHardlinks:true});
      if(candidate.payload.changedFiles.some((file:string)=>digest(host[file]??null)!==digest(candidate.payload.current[file]??null)))throw Error('SHADOW_PURGE_INTEGRATION_CHANGED');
    }
    await regularDirectory(path.dirname(tree));
    let remaining:Record<string,any>={};
    try{remaining=(await treeManifest(tree)).manifest;}catch(error:any){if(error.code!=='ENOENT'||entry.status!=='purging')throw error;}
    if(!entry.treeManifest||Object.entries(remaining).some(([key,value])=>digest(value)!==digest(entry.treeManifest[key]??null))||entry.status==='quarantined'&&digest(remaining)!==digest(entry.treeManifest))throw Error('SHADOW_PURGE_CONTENT_CHANGED');
    if(entry.status!=='purging'){
      await atomicJSON(file,{...entry,status:'purging',purgeAuthorizedAt:new Date().toISOString(),recoveryDays:input.recoveryDays});
    }
    await rm(tree,{recursive:true,force:true});await syncDirectory(path.dirname(tree));
    await atomicJSON(file,{...entry,status:'purged',purgedAt:new Date().toISOString()});
    return {id:input.id,status:'purged',reclaimedBytes:null};
  },census);
}
