import { readdir, readFile, realpath, lstat, mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { withStateLock } from './state-lock.js';
import { ownerActivity } from './worker-lifecycle.js';

// Operator-only maintenance. A quiet local census is not proof of exclusive remote access.
export const EXCLUSIVE_ATTESTATION = 'I confirm this workspace is local, exclusively controlled by me, and all orchestration clients and worker descendants are stopped.';
// A bwrap sandbox belongs to orchestration when it is orphaned or its lineage is unknown,
// when its argv names orchestrator paths, or when an ancestor is an orchestrator process.
// Live desktop sandboxes (parent is a non-orchestrator app) are not orchestration; they must
// not block maintenance. Unknown evidence stays blocking.
async function parentPid(procRoot:string,pid:number):Promise<number|null> {
  try { const stat=await readFile(path.join(procRoot,String(pid),'stat'),'utf8'); return Number(stat.slice(stat.lastIndexOf(')')+2).split(' ')[1]); } catch { return null; }
}
async function orchestrationSandbox(procRoot:string,name:string,args:string[]):Promise<boolean> {
  if (args.some(arg => /orch-bwrap-|copilot-orchestrator|ai-sprints/.test(arg))) return true;
  let ppid = await parentPid(procRoot, Number(name));
  if (ppid === null || ppid <= 1) return true;
  for (let depth = 0; depth < 32; depth++) {
    const cmd = await readFile(path.join(procRoot,String(ppid),'cmdline')).then(b => b.toString().split('\0').filter(Boolean), () => null);
    if (!cmd) return true;
    if (cmd.some(arg => /(?:^|\/)(?:bin\/mcp-launcher\.mjs|dist\/index\.js|src\/index\.ts)$/.test(arg) || /^(?:copilot-workers-mcp|agy-orchestrator|codex-orchestrator|copilot-cli-orchestrator)$/.test(path.basename(arg)))) return true;
    const next = await parentPid(procRoot, ppid);
    if (next === null) return true;
    if (next <= 1) return false;
    ppid = next;
  }
  return true;
}
export async function orchestrationProcesses(procRoot = '/proc') {
  const processes: Array<{pid:number;program:string}> = [];
  const uncertain: string[] = [];
  for (const name of await readdir(procRoot)) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try {
      const args = (await readFile(path.join(procRoot,name,'cmdline'))).toString().split('\0').filter(Boolean);
      const program = path.basename(args[0] ?? '');
      // Match executable arguments, never shell command text or another process's environment.
      const orchestratorProgram=/^(?:copilot(?:-.*)?|copilot-workers-mcp|agy-orchestrator|codex-orchestrator|copilot-cli-orchestrator)$/.test(program) || args.some(arg => /(?:^|\/)(?:bin\/mcp-launcher\.mjs|dist\/index\.js|src\/index\.ts)$/.test(arg));
      if (orchestratorProgram || (program === 'bwrap' && await orchestrationSandbox(procRoot,name,args))) processes.push({pid:Number(name),program});
    } catch (error:any) { if (!['ENOENT','ESRCH'].includes(error.code)) uncertain.push(name); }
  }
  return {processes,uncertain};
}
async function snapshot(workspace:string,taskId:string,sessionId:string) {
  if (!/^[\w.-]+$/.test(taskId) || !sessionId) throw new Error('MAINTENANCE_INVALID_ID');
  workspace = await realpath(workspace);
  const root=path.join(workspace,'.orchestrator'),file=path.join(root,'workers.json');
  if (!(await lstat(file)).isFile()) throw new Error('MAINTENANCE_REGISTRY_NOT_REGULAR');
  const task=JSON.parse(await readFile(path.join(root,'tasks',taskId+'.json'),'utf8'));
  const registry=JSON.parse(await readFile(file,'utf8'));
  const matches=registry.workers.filter((w:any)=>w.sessionId===sessionId && (w.taskId===taskId || task.workerSessions?.includes(sessionId)));
  if (matches.length!==1 || task.id!==taskId) throw new Error('MAINTENANCE_WORKER_SELECTION_INVALID');
  const worker=matches[0];
  const digest=createHash('sha256').update(JSON.stringify({workspace,task,worker})).digest('hex');
  return {workspace,root,file,registry,task,worker,digest};
}
export async function previewWorkerMaintenance(workspace:string,taskId:string,sessionId:string) {
  const s=await snapshot(workspace,taskId,sessionId);
  const census=await orchestrationProcesses();
  return {workspace:s.workspace,taskId,sessionId,expectedDigest:s.digest,status:s.worker.status,ownerActivity:ownerActivity(s.worker.ownerProcess),...census,
    requiredAttestation:EXCLUSIVE_ATTESTATION,
    guidance:'Close all clients and descendants first. Apply is a human maintenance action, never automatic recovery or evidence of successful execution. Existing candidate and FINAL checks still apply.'};
}
export async function interruptWorkerForMaintenance(input:{workspace:string;taskId:string;sessionId:string;expectedDigest:string;attestation:string}, census=orchestrationProcesses) {
  if(input.attestation!==EXCLUSIVE_ATTESTATION || !/^[a-f0-9]{64}$/.test(input.expectedDigest)) throw new Error('MAINTENANCE_EXPLICIT_ATTESTATION_AND_DIGEST_REQUIRED');
  const workspace=await realpath(input.workspace);
  return withStateLock(workspace,`execution:${input.taskId}`,()=>withStateLock(workspace,'workers',async()=>{
    const s=await snapshot(workspace,input.taskId,input.sessionId);
    const receiptId=`worker-interruption-${input.expectedDigest}.json`;
    if(s.worker.status==='failed' && s.worker.maintenanceReceipt===receiptId) return {changed:false,receiptId};
    if(s.digest!==input.expectedDigest) throw new Error('MAINTENANCE_SNAPSHOT_CHANGED');
    if(s.worker.status!=='running') throw new Error('MAINTENANCE_WORKER_NOT_RUNNING');
    if(ownerActivity(s.worker.ownerProcess)==='alive') throw new Error('MAINTENANCE_OWNER_ALIVE');
    // Non-legacy ambiguous identities might be remote: do not override them with local attestation.
    if(s.worker.ownerProcess && ownerActivity(s.worker.ownerProcess)==='unknown') throw new Error('MAINTENANCE_OWNER_IDENTITY_AMBIGUOUS');
    const observed=await census();
    if(observed.processes.length || observed.uncertain.length) throw new Error('MAINTENANCE_NOT_QUIESCENT: '+JSON.stringify(observed));
    const dir=path.join(s.root,'maintenance');await mkdir(dir,{recursive:true});
    const receipt={kind:'OPERATOR_INTERRUPTED_WORKER',workspace,taskId:input.taskId,sessionId:input.sessionId,expectedDigest:input.expectedDigest,attestation:input.attestation,documentedAt:new Date().toISOString(),priorWorker:s.worker};
    // Write the prior record before mutation. A crash here can safely retry the same digest.
    try{await writeFile(path.join(dir,receiptId),JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});}
    catch(error:any){if(error.code!=='EEXIST')throw error;const prior=JSON.parse(await readFile(path.join(dir,receiptId),'utf8'));if(prior.expectedDigest!==input.expectedDigest||prior.workspace!==workspace||prior.sessionId!==input.sessionId||JSON.stringify(prior.priorWorker)!==JSON.stringify(s.worker)||prior.attestation!==input.attestation)throw new Error('MAINTENANCE_RECEIPT_MISMATCH');}
    const updated={...s.worker,status:'failed',maintenanceReceipt:receiptId};
    s.registry.workers[s.registry.workers.indexOf(s.worker)]=updated;
    const tmp=s.file+'.'+randomUUID()+'.tmp';await writeFile(tmp,JSON.stringify(s.registry,null,2)+'\n',{mode:0o600});await rename(tmp,s.file);
    return {changed:true,receiptId,status:'failed',executionTimestampPreserved:s.worker.updatedAt};
  },0),0);
}
