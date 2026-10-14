import { execFileSync } from 'node:child_process';
import { open, readFile, writeFile, copyFile, mkdtemp, rm, rename, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { loadTask, listGitOperations, recordGitOperation } from './state.js';
import { listCheckpoints, saveCheckpoint, updateCheckpoint } from './artifacts.js';
import { withStateLock } from './state-lock.js';
import { assertAppModeAllows } from './app-mode.js';
import { processIdentity, ownerActivity } from './worker-lifecycle.js';
export type GitEdit={workspace:string;taskId:string;repo:string;operation:'commit'|'amend'|'reset_soft';expectedHead:string;message?:string;target?:string;paths?:string[];patches?:Array<{path:string;patch:string}>;source?:'worktree'|'index';transactionKey:string};
const hash=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
function gitEnvironment(extra:Record<string,string>={}){const env={...process.env};for(const key of ['GIT_DIR','GIT_WORK_TREE','GIT_COMMON_DIR','GIT_INDEX_FILE'])delete env[key];return {...env,...extra};}
function command(repo:string,args:string[],index?:string,input?:string|Buffer,env:Record<string,string>={}){return execFileSync('git',['--literal-pathspecs','-C',repo,...args],{encoding:'utf8',input,maxBuffer:32*1024*1024,timeout:60000,stdio:['pipe','pipe','pipe'],env:gitEnvironment({...env,...(index?{GIT_INDEX_FILE:index}:{})})});}
const git=(repo:string,args:string[],index?:string,input?:string|Buffer,env?:Record<string,string>)=>command(repo,args,index,input,env).trim();
function exactPath(p:string){if(!p||path.isAbsolute(p)||p.includes('\0')||p.split(/[\\/]/).includes('..')||p==='.'||p.endsWith('/')||p.split('/').some(x=>x==='.git'||x==='.orchestrator'))throw Error('GIT_EDIT_EXACT_PATH_REQUIRED');return p;}
const sha=(s:string)=>/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(s);
function entries(repo:string,tree:string){return new Map(command(repo,['ls-tree','-rz',tree]).split('\0').filter(Boolean).map(s=>{const tab=s.indexOf('\t'),[mode,type,oid]=s.slice(0,tab).split(' ');return [s.slice(tab+1),{mode,type,oid}];}));}
const same=(a:any,b:any)=>a?.mode===b?.mode&&a?.oid===b?.oid;
async function mergeIndex(repo:string,originalIndex:string,newIndex:string,oldHead:string,newTree:string,dir:string){
 await copyFile(originalIndex,newIndex);
 const stagedTree=git(repo,['write-tree'],newIndex),base=entries(repo,oldHead),selected=entries(repo,newTree),staged=entries(repo,stagedTree);
 for(const name of new Set([...base.keys(),...selected.keys()])){
  const b=base.get(name),n=selected.get(name),i=staged.get(name);if(same(b,n)||same(i,n))continue;
  if(same(i,b)){
   if(n)git(repo,['update-index','--add','--cacheinfo',`${n.mode},${n.oid},${name}`],newIndex);else git(repo,['update-index','--force-remove','--',name],newIndex);
   continue;
  }
  if(!b||!n||!i||![b,n,i].every(e=>e.type==='blob'&&['100644','100755'].includes(e.mode))||new Set([b.mode,n.mode,i.mode]).size!==1)throw Error('GIT_INDEX_OVERLAP: independently staged content conflicts at '+name+'; index and worktree preserved');
  const files=['ours','base','selected'].map(x=>path.join(dir,x));
  for(const [j,e]of [i,b,n].entries())await writeFile(files[j],execFileSync('git',['-C',repo,'cat-file','blob',e.oid],{env:gitEnvironment(),maxBuffer:32*1024*1024}));
  let merged:Buffer;try{merged=execFileSync('git',['merge-file','-p',...files],{maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe'],env:gitEnvironment()});}catch{throw Error('GIT_INDEX_OVERLAP: staged hunks overlap selected changes at '+name+'; index and worktree preserved');}
  const oid=git(repo,['hash-object','-w','--stdin'],undefined,merged);git(repo,['update-index','--add','--cacheinfo',`${i.mode},${oid},${name}`],newIndex);
 }
}
async function cleanOwnedLock(lock:string,transaction:any){
 let st;try{st=await stat(lock);}catch(e:any){if(e.code==='ENOENT')return;throw e;}
 const owned=transaction?.indexLock;
 if(!owned||st.ino!==owned.ino||st.dev!==owned.dev||ownerActivity(transaction.owner)!=='dead')throw Error('GIT_INDEX_LOCK_BUSY: preserve another client lock; no automatic deletion');
 await rm(lock);
}
export async function flexGitEdit(input:GitEdit,authorize:()=>Promise<void>){
 await assertAppModeAllows(input.workspace,input.taskId,'git_commit_changes');
 const repo=await realpath(git(input.repo,['rev-parse','--show-toplevel'])),task=await loadTask(input.workspace,input.taskId);
 if(!task?.repo||await realpath(task.repo)!==repo||task.status==='cancelled')throw Error('GIT_EDIT_TASK_MISMATCH');
 if(task.executionPolicy?.commit===false||task.workflowConstraints?.commitRequired===false)throw Error('EXECUTION_POLICY_DENIED: Git changes prohibited');
 if(!sha(input.expectedHead))throw Error('GIT_EDIT_EXACT_HEAD_REQUIRED');
 const common=git(repo,['rev-parse','--path-format=absolute','--git-common-dir']);
 return withStateLock(common,'git-flex',async()=>{
  const digest=hash(JSON.stringify(input));
  let transaction=(await listCheckpoints(input.workspace,input.taskId)).find(a=>a.payload.kind==='GIT_TRANSACTION'&&a.payload.transactionKey===input.transactionKey);
  if(transaction&&transaction.payload.inputDigest!==digest)throw Error('GIT_TRANSACTION_BOUNDS_CHANGED');
  if(transaction?.payload.status==='completed')return {...transaction.payload.receipt,replayed:true};
  await authorize();
  const indexPath=git(repo,['rev-parse','--path-format=absolute','--git-path','index']),lockPath=indexPath+'.lock';
  if(transaction)await cleanOwnedLock(lockPath,transaction.payload);
  let lock;try{lock=await open(lockPath,'wx',0o600);}catch(e:any){if(e.code==='EEXIST')throw Object.assign(Error('GIT_INDEX_LOCK_BUSY: another client owns the real index'),{safeToRetry:!transaction});throw e;}
  const lockStat=await lock.stat();let ownsLock=true,mutationStarted=false,hooksStarted=false;
  const dir=await mkdtemp(path.join(os.tmpdir(),'orch-git-edit-'));
  try{
   const branch=git(repo,['symbolic-ref','HEAD']);if(!branch.startsWith('refs/heads/'))throw Error('GIT_EDIT_ATTACHED_BRANCH_REQUIRED');
   let payload=transaction?.payload;
   if(!payload){
    if(git(repo,['rev-parse','HEAD'])!==input.expectedHead)throw Error('GIT_EDIT_HEAD_CHANGED');
    const beforeIndex=await readFile(indexPath);await writeFile(path.join(dir,'original-index'),beforeIndex);
    if(git(repo,['ls-files','--unmerged']))throw Error('GIT_EDIT_UNMERGED_INDEX');
    if(input.operation!=='commit'&&git(repo,['for-each-ref','--format=%(refname)','--contains',input.expectedHead,'refs/remotes']))throw Error('GIT_EDIT_PUBLISHED_HISTORY: known remote refs contain this commit; no implicit published-history rewrite');
    let produced:string,newIndex:Buffer,selectedPaths:string[]=[];
    if(input.operation==='reset_soft'){
     if(!input.target||!sha(input.target)||input.message||input.paths?.length||input.patches?.length)throw Error('GIT_RESET_SOFT_EXACT_TARGET_REQUIRED');
     git(repo,['merge-base','--is-ancestor',input.target,input.expectedHead]);produced=input.target;newIndex=beforeIndex;
    }else{
     if(!input.message?.trim())throw Error('GIT_EDIT_MESSAGE_REQUIRED');
     const paths=[...new Set((input.paths??[]).map(exactPath))],patches=input.patches??[];
     if(!paths.length&&!patches.length&&input.operation==='commit')throw Error('GIT_EDIT_EMPTY_SELECTION');
     const selectedIndex=path.join(dir,'selected-index');git(repo,['read-tree',input.expectedHead],selectedIndex);
     if(paths.length){
      if(input.source==='index'){const tree=git(repo,['write-tree'],path.join(dir,'original-index'));git(repo,['restore','--source='+tree,'--staged','--',...paths],selectedIndex);}
      else git(repo,['add','--',...paths],selectedIndex);
     }
     for(const p of patches){exactPath(p.path);const touched=[...p.patch.matchAll(/^diff --git a\/(.+) b\/(.+)$/gm)].flatMap(m=>[m[1],m[2]]);if(!touched.length||touched.some(n=>n!==p.path))throw Error('GIT_EDIT_PATCH_SCOPE');git(repo,['apply','--cached','--check','--whitespace=nowarn','-'],selectedIndex,p.patch);git(repo,['apply','--cached','--whitespace=nowarn','-'],selectedIndex,p.patch);}
     selectedPaths=command(repo,['diff','--cached','--no-renames','--name-only','-z',input.expectedHead],selectedIndex).split('\0').filter(Boolean);
     const allowed=new Set([...paths,...patches.map(p=>p.path)]);if(selectedPaths.some(p=>!allowed.has(p)))throw Error('GIT_EDIT_SELECTION_ESCAPED');
     if(!selectedPaths.length&&input.operation==='commit')throw Error('GIT_EDIT_EMPTY_SELECTION');
     git(repo,['diff','--cached','--check'],selectedIndex);
     const tree=git(repo,['write-tree'],selectedIndex),messageFile=path.join(dir,'message');await writeFile(messageFile,input.message+'\n');
     hooksStarted=true;
     for(const [hook,args]of [['pre-commit',[]],['prepare-commit-msg',[messageFile,'message']],['commit-msg',[messageFile]]] as Array<[string,string[]]>)git(repo,['hook','run','--ignore-missing',hook,...(args.length?['--',...args]:[])],selectedIndex);
     if(git(repo,['write-tree'],selectedIndex)!==tree||(await readFile(messageFile,'utf8')).trim()!==input.message.trim())throw Error('GIT_HOOK_CHANGED_SELECTION: inspect hook changes and compile new exact bounds; real index preserved');
     const parents=input.operation==='amend'?git(repo,['show','-s','--format=%P',input.expectedHead]).split(' ').filter(Boolean):[input.expectedHead];
     const env:Record<string,string>={};if(input.operation==='amend'){const [name,email,date]=command(repo,['show','-s','--format=%an%n%ae%n%aI',input.expectedHead]).trim().split('\n');Object.assign(env,{GIT_AUTHOR_NAME:name,GIT_AUTHOR_EMAIL:email,GIT_AUTHOR_DATE:date});}
     let signing=false;try{signing=git(repo,['config','--bool','commit.gpgsign'])==='true';}catch{}
     produced=git(repo,['commit-tree',tree,...parents.flatMap(p=>['-p',p]),...(signing?['-S']:[]),'-F',messageFile],selectedIndex,undefined,env);
     const mergedIndex=path.join(dir,'merged-index');await mergeIndex(repo,path.join(dir,'original-index'),mergedIndex,input.expectedHead,tree,dir);newIndex=await readFile(mergedIndex);
    }
    const backupRef='refs/orchestrator/backups/'+hash(input.transactionKey).slice(0,24);git(repo,['update-ref',backupRef,input.expectedHead,'0'.repeat(input.expectedHead.length)]);
    payload={kind:'GIT_TRANSACTION',transactionKey:input.transactionKey,inputDigest:digest,repo,taskId:input.taskId,operation:input.operation,status:'prepared',expectedHead:input.expectedHead,producedHead:produced,branch,indexPath,priorIndexHash:hash(beforeIndex),newIndexHash:hash(newIndex),newIndexBase64:newIndex.toString('base64'),backupRef,paths:selectedPaths,owner:processIdentity(),indexLock:{ino:lockStat.ino,dev:lockStat.dev}};
    const saved=await saveCheckpoint(input.workspace,payload,{taskId:input.taskId});transaction={artifactId:saved.artifactId,payload};
   }
   if(payload.status!=='prepared'||payload.branch!==branch||payload.indexPath!==indexPath)throw Error('GIT_TRANSACTION_STATE_CHANGED');
   const currentHead=git(repo,['rev-parse','HEAD']),currentIndex=hash(await readFile(indexPath));
   if(![payload.expectedHead,payload.producedHead].includes(currentHead)||![payload.priorIndexHash,payload.newIndexHash].includes(currentIndex))throw Error('GIT_TRANSACTION_CONFLICT: preserve concurrent ref/index changes; inspect backup '+payload.backupRef);
   const target=Buffer.from(payload.newIndexBase64,'base64');if(hash(target)!==payload.newIndexHash)throw Error('GIT_TRANSACTION_CORRUPT_INDEX_SNAPSHOT');
   await authorize();
   await lock.writeFile(target);await lock.sync();
   // Record ownership of this particular lock inode before crossing the ref boundary.
   payload={...payload,owner:processIdentity(),indexLock:{ino:lockStat.ino,dev:lockStat.dev}};await updateCheckpoint(input.workspace,transaction.artifactId,payload);
   if(git(repo,['symbolic-ref','HEAD'])!==branch||hash(await readFile(indexPath))!==currentIndex)throw Error('GIT_TRANSACTION_CONCURRENT_CHANGE');
   mutationStarted=true;
   if(currentHead!==payload.producedHead)git(repo,['update-ref','-m','orchestrator '+input.operation,branch,payload.producedHead,payload.expectedHead]);
   if(git(repo,['rev-parse','HEAD'])!==payload.producedHead)throw Error('GIT_TRANSACTION_CONCURRENT_REF: do not overwrite concurrent changes');
   await rename(lockPath,indexPath);ownsLock=false;
   const prior=(await listGitOperations(input.workspace,input.taskId)).find(o=>o.data.transactionKey===input.transactionKey&&o.data.status==='verified');
   const receipt=prior??await recordGitOperation(input.workspace,{taskId:input.taskId,repo,kind:input.operation==='commit'?'commit':'history',data:{transactionKey:input.transactionKey,operation:input.operation,previousHead:payload.expectedHead,commit:payload.producedHead,currentHead:payload.producedHead,backupRef:payload.backupRef,paths:payload.paths,status:'verified'}});
   const result={receiptId:receipt.id,transactionId:transaction.artifactId,repo,previousHead:payload.expectedHead,commit:payload.producedHead,backupRef:payload.backupRef,paths:payload.paths,verified:true,worktreeWrites:'none_by_orchestrator; repository hooks may modify files',hooks:{beforeCommit:input.operation==='reset_soft'?'not_applicable':'pre-commit,prepare-commit-msg,commit-msg',afterCommit:'not_run'},indexPreserved:input.operation==='reset_soft'?'bytes_unchanged':'unrelated_staging_preserved'};
   await updateCheckpoint(input.workspace,transaction.artifactId,{...payload,status:'completed',receipt:result});
   return result;
  }catch(error:any){error.safeToRetry=!mutationStarted&&!transaction&&!hooksStarted;error.mutationStarted=mutationStarted;error.transactionId=transaction?.artifactId;throw error;}
  finally{await lock.close();if(ownsLock){try{const st=await stat(lockPath);if(st.ino===lockStat.ino&&st.dev===lockStat.dev)await rm(lockPath);}catch(e:any){if(e.code!=='ENOENT')throw e;}}await rm(dir,{recursive:true,force:true});}
 },0);
}
export function gitReadDetail(repo:string,action:'diff'|'log',options:{cached?:boolean;paths?:string[];limit?:number;offset?:number;maxCount?:number;ref?:string;stat?:boolean;nameOnly?:boolean}={}){
 const paths=(options.paths??[]).map(exactPath);const maxCount=options.maxCount??30;if(!Number.isInteger(maxCount)||maxCount<1||maxCount>200)throw Error('TOOL_ARGUMENT_INVALID: maxCount must be 1..200');if(options.ref?.startsWith('-'))throw Error('TOOL_ARGUMENT_INVALID: ref must be a revision, not an option');const revision=options.ref?[options.ref]:[];const output=action==='log'?command(repo,['log','-n',String(maxCount),'--format=%H %s',...revision,'--',...paths]):command(repo,['diff','--no-ext-diff','--no-textconv',...(options.nameOnly?['--name-only']:options.stat?['--stat']:['--binary']),...(options.cached?['--cached']:[]),...revision,'--',...paths]);
 const offset=options.offset??0,limit=Math.min(options.limit??6000,12000);if(!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1)throw Error('GIT_READ_PAGE_INVALID');const end=Math.min(output.length,offset+limit);return {action,content:output.slice(offset,end),totalCharacters:output.length,nextOffset:end<output.length?end:null,limitUnit:'characters',...(action==='log'?{maxCount,...(limit<80?{guidance:'limit is characters, not commits. Use maxCount for commit count and omit limit for a readable page.'}:{})}:{})};
}
