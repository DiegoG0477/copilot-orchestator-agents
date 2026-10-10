import { createHash } from "node:crypto";
import { loadArtifact, saveCheckpoint, updateCheckpoint } from "./artifacts.js";
import { loadTask, listGitOperations } from "./state.js";
import { withStateLock } from './state-lock.js';
import { resolveWorkspace } from './state.js';
import { gitIntentCovers } from './git-intent.js';
const serialized=<T>(key:string,action:()=>Promise<T>,workspace?:string)=>withStateLock(resolveWorkspace(workspace),key,action);
export class BundleAuthorizationError extends Error {
  constructor(public reason:string,public next:Record<string,unknown>,message:string){super('AUTHORIZATION_BUNDLE_DENIED: '+message);}
}
const deny=(reason:string,message:string,next:Record<string,unknown>={action:'bundle_read'})=>{throw new BundleAuthorizationError(reason,next,message);};
export function affirmativeBundleReply(answer:string,kinds:string[]){
  const a=answer.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  if(/["«»“”`?]/.test(a)||/\b(no|not|never|dont|don't|cancel|deny|deniego|rechazo|pero|but|unless|if|cuando|quizas|maybe)\b/.test(a)||/\bsi\s+(?:funciona|pasa|termina|es|todo)\b/.test(a))return false;
  if(!/^(?:i\s+)?(?:si|yes|ok|vale|adelante|autorizo|autorizar|approve|approved|confirm(?:o|ed)?(?:confirmo)*|proceed|do it)\b/.test(a))return false;
  const named=['commit','push','tag','pull_request','history'].filter(k=>new RegExp('\\b'+k+'\\b','i').test(a));
  return !named.length||kinds.every(k=>named.includes(k));
}
import * as z from 'zod/v4';
const repoBound=z.string().min(1);
const commitBound=z.string().min(4);
export const bundleOperationSchema=z.discriminatedUnion('kind',[
  z.object({key:z.string().min(1),kind:z.literal('commit'),bounds:z.object({repo:repoBound,message:z.string().min(1),expectedHead:commitBound,paths:z.array(z.string().min(1)).default([]),patches:z.array(z.object({path:z.string().min(1),patch:z.string().min(1)})).default([]),strategy:z.literal('isolated').optional(),source:z.enum(['worktree','index']).optional()})}),
  z.object({key:z.string().min(1),kind:z.literal('history'),bounds:z.object({repo:repoBound,operation:z.enum(['amend','reset_soft']),expectedHead:commitBound,message:z.string().optional(),target:commitBound.optional(),paths:z.array(z.string()).default([]),patches:z.array(z.object({path:z.string(),patch:z.string()})).default([]),source:z.enum(['worktree','index']).default('worktree')})}),
  z.object({key:z.string().min(1),kind:z.literal('push'),bounds:z.object({repo:repoBound,remote:z.string().min(1),branch:z.string().min(1),expectedCommit:commitBound.describe('Exact commit hash or $commit:<key> of a preceding commit in this bundle.'),tags:z.array(z.object({name:z.string().min(1),expectedCommit:commitBound})).default([]),fetchFirst:z.boolean().default(true),allowCreateBranch:z.boolean().default(false)})}),
  z.object({key:z.string().min(1),kind:z.literal('tag'),bounds:z.object({repo:repoBound,tag:z.string().min(1),message:z.string().min(1),expectedCommit:commitBound})}),
  z.object({key:z.string().min(1),kind:z.literal('pull_request'),bounds:z.object({repo:repoBound,remote:z.string().min(1),branch:z.string().min(1),base:z.string().min(1),title:z.string().min(1),body:z.string(),expectedCommit:commitBound})}),
]);
export type BundleOperation = { key: string; kind: "commit" | "tag" | "push" | "pull_request" | "history"; bounds: Record<string, unknown>; consumedAt?: string; receipt?: any };
const canonical = (v: any): string => JSON.stringify(v, (_key,value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])) : value);
export async function compileAuthorizationBundle(workspace: string | undefined, taskId: string, operations: BundleOperation[], expiresAt: string = new Date(Date.now()+30*60*1000).toISOString()) {
  const task=await loadTask(workspace,taskId);
  if(!task?.repo || !operations.length || operations.length > 20 || Date.parse(expiresAt)<=Date.now() || !Number.isFinite(Date.parse(expiresAt)))throw new Error("AUTHORIZATION_BUNDLE_INVALID: current task, bounded operations and future expiry required");
  operations=operations.map(op=>({...op,bounds:op.kind==="commit"?{paths:[],patches:[],...(op.bounds.strategy==='isolated'?{source:'worktree'}:{}),...op.bounds}:op.kind==='history'?{paths:[],patches:[],source:'worktree',...op.bounds}:op.kind==="push"?{tags:[],fetchFirst:true,allowCreateBranch:false,...op.bounds}:op.bounds}));
  for(const op of operations) {
    if(!bundleOperationSchema.safeParse(op).success)throw Error("AUTHORIZATION_BUNDLE_INVALID: operation does not match its schema");
    if(op.kind==='history' && (op.bounds.operation==='amend' ? !String(op.bounds.message??'').trim()||op.bounds.target!==undefined : !op.bounds.target||op.bounds.message!==undefined||(op.bounds.paths as any[])?.length||(op.bounds.patches as any[])?.length))throw Error("AUTHORIZATION_BUNDLE_INVALID: amend needs a message; reset_soft needs only an exact ancestor target");
  }
  const keys=new Set<string>();
  for(const op of operations) {
    if(!op.key || keys.has(op.key) || !["commit","tag","push","pull_request","history"].includes(op.kind) || op.bounds.repo!==task.repo)throw new Error("AUTHORIZATION_BUNDLE_INVALID: unique operations bound to task repository required");
    for(const value of [op.bounds.expectedHead,op.bounds.expectedCommit,...((op.bounds.tags as any[])??[]).map(t=>t.expectedCommit)]){
      if(typeof value==='string'&&value.startsWith('$commit:')){
        const index=operations.findIndex(p=>p.key===value.slice(8)&&['commit','history'].includes(p.kind));
        if(index<0||index>=operations.indexOf(op))throw Error('AUTHORIZATION_BUNDLE_INVALID: commit references must point to completed predecessors in this bundle');
      }
    }
    keys.add(op.key);
    if(op.kind==="commit" && (!op.bounds.message || !op.bounds.expectedHead || (!Array.isArray(op.bounds.paths) && !Array.isArray(op.bounds.patches))))throw new Error("AUTHORIZATION_BUNDLE_INVALID: exact commit bounds required");
    if(op.kind==="push" && (!op.bounds.remote || !op.bounds.branch || !op.bounds.expectedCommit))throw new Error("AUTHORIZATION_BUNDLE_INVALID: exact push bounds required");
    if(op.kind==="tag" && (!op.bounds.tag || !op.bounds.message || !op.bounds.expectedCommit))throw new Error("AUTHORIZATION_BUNDLE_INVALID: exact tag bounds required");
    if(op.kind==="pull_request" && (!op.bounds.base || !op.bounds.branch || !op.bounds.remote || !op.bounds.title || typeof op.bounds.body!=="string" || !op.bounds.expectedCommit))throw new Error("AUTHORIZATION_BUNDLE_INVALID: exact PR bounds required");
    if(task.workflowConstraints?.commitRequired===false || task.executionPolicy?.commit===false)if(["commit","history"].includes(op.kind))throw new Error("EXECUTION_POLICY_DENIED: commits prohibited");
    if(task.workflowConstraints?.networkRequired===false && ["push","pull_request"].includes(op.kind))throw new Error("EXECUTION_POLICY_DENIED: network prohibited by explicit workflow constraint");
  }
  const summary=operations.map(op=>op.kind==="commit"?`commit de ${(op.bounds.paths as any[])?.length ?? 0} archivos: ${op.bounds.message}`:op.kind==="push"?`push de ${op.bounds.branch} a ${op.bounds.remote}`:op.kind==="pull_request"?`PR de ${op.bounds.branch} a ${op.bounds.base}`:op.kind==="history"?`${op.bounds.operation} en ${op.bounds.expectedHead}`:`tag ${op.bounds.tag}`).join(", ");
  const grantId=await gitIntentCovers(workspace,task,operations);
  const payload={kind:"AUTHORIZATION_BUNDLE",taskId,requirementVersion:task.requirementVersion||1,operations:operations.map(op=>({key:op.key,kind:op.kind,bounds:op.bounds})),expiresAt,summary,status:grantId?"approved":"pending",grantId,authorizationSource:grantId?"existing_user_request":"pending_confirmation",...(grantId?{approvedAt:new Date().toISOString(),boundsHash:createHash("sha256").update(canonical(operations.map(op=>({key:op.key,kind:op.kind,bounds:op.bounds})))).digest("hex")}:{}),createdAt:new Date().toISOString()};
  const result=await saveCheckpoint(workspace,payload,{taskId,kind:"AUTHORIZATION_BUNDLE"});
  return {bundleId:result.artifactId,...payload,confirmation:`Autorizar ${summary}.`};
}
export async function confirmAuthorizationBundle(workspace: string | undefined,bundleId:string,answer:string,freshUserReply:boolean) {
  return serialized(`bundle:${workspace}:${bundleId}`,async()=>{
    const artifact=await loadArtifact(workspace,bundleId), b=artifact.payload;
    const task=await loadTask(workspace,b.taskId);
    if(b.kind!=="AUTHORIZATION_BUNDLE")deny('bundle_wrong_kind','Handle is not an authorization bundle.');
    if(!task||b.requirementVersion!==(task.requirementVersion||1))deny('bundle_stale','Task requirements changed; compile current bounds.',{action:'bundle'});
    if(!(Date.parse(b.expiresAt)>Date.now()))deny('bundle_expired','Bundle expired; compile current bounds. Existing scoped user authorization can be reused.',{action:'bundle'});
    if(b.status==='approved')return {bundleId,status:'approved',summary:b.summary,alreadyApproved:true};
    if(b.status!=='pending')deny('bundle_not_pending','Bundle state is '+b.status+'.');
    if(!freshUserReply)deny('bundle_reply_required','No new user reply was supplied.',{awaitUser:true});
    if(!affirmativeBundleReply(answer,b.operations.map((op:BundleOperation)=>op.kind)))deny('bundle_reply_not_understood','Reply is negative, conditional, ambiguous, or does not cover all listed operations. Bundle remains pending.',{awaitUser:true});
    await updateCheckpoint(workspace,bundleId,{...b,status:"approved",approvedAt:new Date().toISOString(),boundsHash:createHash("sha256").update(canonical(b.operations)).digest("hex")});
    return {bundleId,status:"approved",summary:b.summary};
  },workspace);
}
export async function assertBundleCurrent(workspace:string|undefined,task:any,bundleId:string) {
  const {payload:b}=await loadArtifact(workspace,bundleId);
  if(!task||b.kind!=="AUTHORIZATION_BUNDLE"||b.taskId!==task.id)deny('bundle_wrong_task','Bundle belongs to another task.');
  if(b.requirementVersion!==(task.requirementVersion||1)||task.status==='cancelled')deny('bundle_stale','Task changed or was cancelled.',{action:'bundle'});
  if(!(Date.parse(b.expiresAt)>Date.now()))deny('bundle_expired','Bundle expired.',{action:'bundle'});
  if(b.status!=='approved')deny('bundle_not_approved','Bundle is '+b.status+'.',{action:'bundle_read'});
  if(b.boundsHash!==createHash('sha256').update(canonical(b.operations.map((op:any)=>({key:op.key,kind:op.kind,bounds:op.bounds})))).digest('hex'))deny('bundle_changed','Approved bounds changed.');
  if(b.grantId&&!await gitIntentCovers(workspace,task,b.operations,b.grantId))deny('bundle_grant_inactive','Original user authorization was revoked, superseded, expired or changed.',{action:'bundle'});
  return b;
}
export async function consumeBundleOperation(workspace:string|undefined,task:any,bundleId:string,key:string,kind:string,request:Record<string,unknown>) {
  if(task.workflowConstraints?.networkRequired===false && ["push","pull_request"].includes(kind))throw new Error("EXECUTION_POLICY_DENIED: network prohibited by explicit workflow constraint");
  return serialized(`bundle:${workspace}:${bundleId}`,async()=>{
    const b=await assertBundleCurrent(workspace,task,bundleId);
    const op=b.operations.find((op:BundleOperation)=>op.key===key && op.kind===kind);
    if(!op)deny('bundle_operation_unknown','Unknown operation key or kind.');
    if(op.consumedAt)deny('bundle_operation_consumed','Operation is already consumed/reserved; inspect its receipt before any retry.');
    const bounds=await resolveBundleBounds(workspace,task.id,b,op.bounds);
    const resolvedRequest=await resolveBundleBounds(workspace,task.id,b,request);
    if(canonical(bounds)!==canonical(resolvedRequest))deny('bundle_bounds_mismatch','Operation exceeds approved exact bounds.');
    op.consumedAt=new Date().toISOString();await updateCheckpoint(workspace,bundleId,b);return {...op,bounds};
  },workspace);
}
export async function recordBundleReceipt(workspace:string|undefined,bundleId:string,key:string,receipt:any) {
  return serialized(`bundle:${workspace}:${bundleId}`,async()=>{const a=await loadArtifact(workspace,bundleId),b=a.payload;const op=b.operations.find((op:BundleOperation)=>op.key===key);if(!op?.consumedAt || op.receipt)throw new Error("AUTHORIZATION_BUNDLE_DENIED: receipt binding invalid");op.receipt=receipt;await updateCheckpoint(workspace,bundleId,b);},workspace);
}

export async function resolveBundleBounds(workspace:string|undefined,taskId:string,bundle:any,raw:Record<string,unknown>){
  const bounds={...raw};
  async function resolve(value:unknown){
    if(typeof value!=='string'||!value.startsWith('$commit:'))return value;
    const prior=bundle.operations.find((o:any)=>o.key===value.slice(8)&&['commit','history'].includes(o.kind));
    if(prior?.receipt?.commit)return prior.receipt.commit;
    const commit=prior?.receipt?.prepareId?(await listGitOperations(workspace,taskId)).find(o=>o.kind==='commit'&&o.data.prepareId===prior.receipt.prepareId):null;
    if(!commit)deny('bundle_predecessor_incomplete','Referenced commit is not completed.',{action:'receipt'});
    return commit!.data.commit;
  }
  if('expectedHead'in bounds)bounds.expectedHead=await resolve(bounds.expectedHead);
  if('expectedCommit'in bounds)bounds.expectedCommit=await resolve(bounds.expectedCommit);
  if(Array.isArray(bounds.tags))bounds.tags=await Promise.all(bounds.tags.map(async t=>({...t,expectedCommit:await resolve(t.expectedCommit)})));
  return bounds;
}
/** Single-use execution with durable reservation and idempotent domain recovery. */
export async function executeBundleOperation(workspace:string,task:any,bundleId:string,key:string,kind:string,request:Record<string,unknown>,execute:(bounds:Record<string,unknown>,transactionKey:string,check:()=>Promise<void>)=>Promise<any>){
  return withStateLock(resolveWorkspace(workspace),`git-intent:${task.id}`,()=>serialized(`bundle:${workspace}:${bundleId}`,async()=>{
    const record=await loadArtifact(workspace,bundleId),b=record.payload;
    if(b.kind!=='AUTHORIZATION_BUNDLE'||b.taskId!==task.id)deny('bundle_wrong_task','Bundle belongs to another task.');
    const op=b.operations.find((o:any)=>o.key===key&&o.kind===kind);if(!op)deny('bundle_operation_unknown','Unknown operation.');
    const bounds=await resolveBundleBounds(workspace,task.id,b,op.bounds),resolvedRequest=await resolveBundleBounds(workspace,task.id,b,request);
    if(canonical(bounds)!==canonical(resolvedRequest))deny('bundle_bounds_mismatch','Operation exceeds exact approved bounds.');
    if(op.receipt?.commit)return {...op.receipt,replayed:true};
    await assertBundleCurrent(workspace,await loadTask(workspace,task.id),bundleId);
    if(op.consumedAt&&op.execution!=='git-flex-v1')deny('bundle_operation_consumed','Operation already consumed by a different execution path.');
    const transactionKey=bundleId+':'+key;
    if(op.consumedAt){
      const {listCheckpoints}=await import('./artifacts.js');
      if(!(await listCheckpoints(workspace,task.id)).some(a=>a.payload.kind==='GIT_TRANSACTION'&&a.payload.transactionKey===transactionKey))deny('bundle_execution_unverifiable','Prior reservation has no recoverable transaction. Inspect repository and receipt before compiling another operation.',{action:'receipt',noAutomaticRetry:true});
    }
    op.consumedAt??=new Date().toISOString();op.execution='git-flex-v1';await updateCheckpoint(workspace,bundleId,b);
    try{
      const result=await execute(bounds,transactionKey,async()=>{await assertBundleCurrent(workspace,await loadTask(workspace,task.id),bundleId);});
      op.receipt=result;await updateCheckpoint(workspace,bundleId,b);return result;
    }catch(error:any){
      op.lastFailure={message:String(error.message),transactionId:error.transactionId??null,mutationStarted:Boolean(error.mutationStarted)};
      if(error.safeToRetry || String(error.message).startsWith('TASK_OPERATION_IN_PROGRESS:')){delete op.consumedAt;delete op.execution;}
      await updateCheckpoint(workspace,bundleId,b);throw error;
    }
  },workspace));
}
