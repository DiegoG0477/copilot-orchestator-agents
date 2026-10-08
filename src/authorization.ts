import { createHash } from "node:crypto";
import { loadArtifact, saveCheckpoint, updateCheckpoint } from "./artifacts.js";
import { loadTask, listGitOperations } from "./state.js";
import { serialized } from "./failures.js";
import * as z from 'zod/v4';
const repoBound=z.string().min(1);
const commitBound=z.string().min(4);
export const bundleOperationSchema=z.discriminatedUnion('kind',[
  z.object({key:z.string().min(1),kind:z.literal('commit'),bounds:z.object({repo:repoBound,message:z.string().min(1),expectedHead:commitBound,paths:z.array(z.string().min(1)).default([]),patches:z.array(z.object({path:z.string().min(1),patch:z.string().min(1)})).default([])})}),
  z.object({key:z.string().min(1),kind:z.literal('push'),bounds:z.object({repo:repoBound,remote:z.string().min(1),branch:z.string().min(1),expectedCommit:commitBound.describe('Exact commit hash or $commit:<key> of a preceding commit in this bundle.'),tags:z.array(z.object({name:z.string().min(1),expectedCommit:commitBound})).default([]),fetchFirst:z.boolean().default(true),allowCreateBranch:z.boolean().default(false)})}),
  z.object({key:z.string().min(1),kind:z.literal('tag'),bounds:z.object({repo:repoBound,tag:z.string().min(1),message:z.string().min(1),expectedCommit:commitBound})}),
  z.object({key:z.string().min(1),kind:z.literal('pull_request'),bounds:z.object({repo:repoBound,remote:z.string().min(1),branch:z.string().min(1),base:z.string().min(1),title:z.string().min(1),body:z.string(),expectedCommit:commitBound})}),
]);
export type BundleOperation = { key: string; kind: "commit" | "tag" | "push" | "pull_request"; bounds: Record<string, unknown>; consumedAt?: string; receipt?: any };
const canonical = (v: any): string => JSON.stringify(v, (_key,value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])) : value);
export async function compileAuthorizationBundle(workspace: string | undefined, taskId: string, operations: BundleOperation[], expiresAt: string) {
  const task=await loadTask(workspace,taskId);
  if(!task?.repo || !operations.length || operations.length > 20 || Date.parse(expiresAt)<=Date.now() || !Number.isFinite(Date.parse(expiresAt)))throw new Error("AUTHORIZATION_BUNDLE_INVALID: current task, bounded operations and future expiry required");
  operations=operations.map(op=>({...op,bounds:op.kind==="commit"?{paths:[],patches:[],...op.bounds}:op.kind==="push"?{tags:[],fetchFirst:true,allowCreateBranch:false,...op.bounds}:op.bounds}));
  const keys=new Set<string>();
  for(const op of operations) {
    if(!op.key || keys.has(op.key) || !["commit","tag","push","pull_request"].includes(op.kind) || op.bounds.repo!==task.repo)throw new Error("AUTHORIZATION_BUNDLE_INVALID: unique operations bound to task repository required");
    keys.add(op.key);
    if(op.kind==="commit" && (!op.bounds.message || !op.bounds.expectedHead || (!Array.isArray(op.bounds.paths) && !Array.isArray(op.bounds.patches))))throw new Error("AUTHORIZATION_BUNDLE_INVALID: exact commit bounds required");
    if(op.kind==="push" && (!op.bounds.remote || !op.bounds.branch || !op.bounds.expectedCommit))throw new Error("AUTHORIZATION_BUNDLE_INVALID: exact push bounds required");
    if(op.kind==="tag" && (!op.bounds.tag || !op.bounds.message || !op.bounds.expectedCommit))throw new Error("AUTHORIZATION_BUNDLE_INVALID: exact tag bounds required");
    if(op.kind==="pull_request" && (!op.bounds.base || !op.bounds.branch || !op.bounds.remote || !op.bounds.title || typeof op.bounds.body!=="string" || !op.bounds.expectedCommit))throw new Error("AUTHORIZATION_BUNDLE_INVALID: exact PR bounds required");
    if(task.workflowConstraints?.commitRequired===false || task.executionPolicy?.commit===false)if(op.kind==="commit")throw new Error("EXECUTION_POLICY_DENIED: commits prohibited");
    if(task.workflowConstraints?.networkRequired===false && ["push","pull_request"].includes(op.kind))throw new Error("EXECUTION_POLICY_DENIED: network prohibited by explicit workflow constraint");
  }
  const summary=operations.map(op=>op.kind==="commit"?`commit de ${(op.bounds.paths as any[])?.length ?? 0} archivos: ${op.bounds.message}`:op.kind==="push"?`push de ${op.bounds.branch} a ${op.bounds.remote}`:op.kind==="pull_request"?`PR de ${op.bounds.branch} a ${op.bounds.base}`:`tag ${op.bounds.tag}`).join(", ");
  const payload={kind:"AUTHORIZATION_BUNDLE",taskId,requirementVersion:task.requirementVersion||1,operations:operations.map(op=>({key:op.key,kind:op.kind,bounds:op.bounds})),expiresAt,summary,status:"pending",createdAt:new Date().toISOString()};
  const result=await saveCheckpoint(workspace,payload,{taskId,kind:"AUTHORIZATION_BUNDLE"});
  return {bundleId:result.artifactId,...payload,confirmation:`Autorizar ${summary}.`};
}
export async function confirmAuthorizationBundle(workspace: string | undefined,bundleId:string,answer:string,freshUserReply:boolean) {
  return serialized(`bundle:${workspace}:${bundleId}`,async()=>{
    const artifact=await loadArtifact(workspace,bundleId), b=artifact.payload;
    const task=await loadTask(workspace,b.taskId);
    if(b.kind!=="AUTHORIZATION_BUNDLE" || b.status!=="pending" || !task || b.requirementVersion!==(task.requirementVersion||1) || Date.parse(b.expiresAt)<=Date.now() || !freshUserReply || !/^(?:s[ií](?:[, .]+autorizar)?|autorizar|yes|approve|approved)[.!]?$/i.test(answer.trim()))throw new Error("AUTHORIZATION_BUNDLE_DENIED: fresh affirmative reply to exact current pending bundle required");
    await updateCheckpoint(workspace,bundleId,{...b,status:"approved",approvedAt:new Date().toISOString(),boundsHash:createHash("sha256").update(canonical(b.operations)).digest("hex")});
    return {bundleId,status:"approved",summary:b.summary};
  });
}
export async function consumeBundleOperation(workspace:string|undefined,task:any,bundleId:string,key:string,kind:string,request:Record<string,unknown>) {
  if(task.workflowConstraints?.networkRequired===false && ["push","pull_request"].includes(kind))throw new Error("EXECUTION_POLICY_DENIED: network prohibited by explicit workflow constraint");
  return serialized(`bundle:${workspace}:${bundleId}`,async()=>{
    const artifact=await loadArtifact(workspace,bundleId),b=artifact.payload;
    if(b.kind!=="AUTHORIZATION_BUNDLE" || b.taskId!==task.id || b.requirementVersion!==(task.requirementVersion||1) || b.status!=="approved" || Date.parse(b.expiresAt)<=Date.now() || b.boundsHash!==createHash("sha256").update(canonical(b.operations.map((op:any)=>({key:op.key,kind:op.kind,bounds:op.bounds})))).digest("hex"))throw new Error("AUTHORIZATION_BUNDLE_DENIED: expired/stale/changed/unapproved bundle");
    const op=b.operations.find((op:BundleOperation)=>op.key===key && op.kind===kind);
    if(!op || op.consumedAt)throw new Error("AUTHORIZATION_BUNDLE_DENIED: unknown or consumed operation");
    const bounds={...op.bounds};
    if(typeof bounds.expectedCommit==="string" && bounds.expectedCommit.startsWith("$commit:")) {
      const prior=b.operations.find((o:BundleOperation)=>o.key===bounds.expectedCommit.slice(8) && o.kind==="commit" && o.receipt?.prepareId);
      const commit=(await listGitOperations(workspace,task.id)).find(o=>o.kind==="commit" && o.data.prepareId===prior?.receipt?.prepareId);
      if(!prior || !commit)throw new Error("AUTHORIZATION_BUNDLE_DENIED: referenced commit not completed");
      bounds.expectedCommit=commit.data.commit;
    }
    if(canonical(bounds)!==canonical(request))throw new Error("AUTHORIZATION_BUNDLE_DENIED: operation exceeds persisted exact bounds");
    op.consumedAt=new Date().toISOString();await updateCheckpoint(workspace,bundleId,b);return op;
  });
}
export async function recordBundleReceipt(workspace:string|undefined,bundleId:string,key:string,receipt:any) {
  return serialized(`bundle:${workspace}:${bundleId}`,async()=>{const a=await loadArtifact(workspace,bundleId),b=a.payload;const op=b.operations.find((op:BundleOperation)=>op.key===key);if(!op?.consumedAt || op.receipt)throw new Error("AUTHORIZATION_BUNDLE_DENIED: receipt binding invalid");op.receipt=receipt;await updateCheckpoint(workspace,bundleId,b);});
}
