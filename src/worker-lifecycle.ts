import { readFileSync } from 'node:fs';
import os from 'node:os';
import type { WorkerState } from './state.js';

export type ProcessIdentity = { host: string; machineId: string; bootId: string; pid: number; startTicks: string };
function startTicks(pid: number): string {
  // comm may contain spaces and parentheses; field 22 follows the last ')'.
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}
export function processIdentity(): ProcessIdentity | undefined {
  try { return {host: os.hostname(), machineId: readFileSync('/etc/machine-id','utf8').trim(), bootId: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(), pid: process.pid, startTicks: startTicks(process.pid)}; }
  catch { return undefined; }
}
export function ownerActivity(owner?: ProcessIdentity): 'alive' | 'dead' | 'unknown' {
  if (!owner || !owner.machineId || owner.host !== os.hostname() || !Number.isSafeInteger(owner.pid) || owner.pid <= 0 || !/^\d+$/.test(owner.startTicks) || typeof owner.bootId!=='string' || !owner.bootId.trim()) return 'unknown';
  try {
    if(!owner.machineId||owner.machineId!==readFileSync('/etc/machine-id','utf8').trim())return 'unknown';
    const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    if (owner.bootId !== boot) return 'dead';
  } catch { return 'unknown'; }
  try { return startTicks(owner.pid) === owner.startTicks ? 'alive' : 'dead'; }
  catch (error: any) { return error.code === 'ENOENT' ? 'dead' : 'unknown'; }
}
export function workerRecovery(worker: WorkerState, runs: Record<string, any>[], live: boolean) {
  const owner = ownerActivity(worker.ownerProcess);
  const terminal = runs.find(run => run.runId === worker.lastRunId && run.sessionId === worker.sessionId && run.taskId === worker.taskId &&
    String(run.kind).startsWith('worker.') && Number.isFinite(Date.parse(run.finishedAt)) && Date.parse(run.finishedAt) >= Date.parse(worker.updatedAt));
  const recoverable = worker.status === 'running' && !live && owner === 'dead' && Boolean(terminal);
  return {ownerActivity: owner, recoverable, terminalRunId: terminal?.runId ?? null,
    reason: live ? 'active_in_process' : owner === 'alive' ? 'owner_process_alive' : owner === 'unknown' ? 'owner_activity_unverifiable' : !terminal ? 'terminal_run_evidence_missing' : 'terminal_run_owner_exited'};
}

/** One deterministic recovery outcome; unknown ownership must not form a status/reconcile loop. */
export function workerBlockerNext(workspace:string,taskId:string,workers:Array<{sessionId:string;activeInProcess?:boolean;ownerActivity?:string;recoverable?:boolean}>) {
  const live=workers.find(w=>w.activeInProcess);
  if(live)return {tool:'work_wait',sessionId:live.sessionId,reason:'worker_live'};
  if(workers.some(w=>w.recoverable))return {tool:'work_decide',action:'reconcile',parameters:{},reason:'worker_reconciliation_required'};
  const active=workers.find(w=>w.ownerActivity==='alive');
  if(active)return {reason:'worker_active_in_other_process',noAutomaticRetry:true,sessionId:active.sessionId,guidance:'Wait for the owning client to finish; inspect status only after new progress. Do not reconcile, duplicate a lane, or repeat FINAL validation.'};
  return {reason:'worker_maintenance_required',noAutomaticRetry:true,stop:true,
    maintenance:{command:'copilot-orchestrator repair-workers',arguments:['--workspace',workspace,'--task',taskId,'--session',workers[0]?.sessionId??''],mode:'read_only_preview',applyRequires:'An operator must stop all clients/descendants and explicitly attest exclusive local workspace access; the supervisor must not invent that attestation.'},
    guidance:'Automatic recovery lacks evidence. Stop this turn and report the blocker and maintenance preview command. Do not repeat reconcile/status, guess force/terminate parameters, request another Validator, or call unlisted tools.'};
}
