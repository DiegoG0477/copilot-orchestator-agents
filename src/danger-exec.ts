import { buildResourceEnvironment, buildResourceMetrics } from './build-resource.js';
import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { currentAppMode } from './app-mode.js';
import { loadTask, resolveWorkspace } from './state.js';
import { saveArtifact } from './artifacts.js';
import { withStateLock } from './state-lock.js';
import { redact } from './toolhealth.js';
import type { HostExecutionPlan } from './host-exec.js';
const active=new Map<string,()=>void>();
const key=(w:string|undefined,t:string)=>resolveWorkspace(w)+':'+t;
// A dying MCP parent terminates the entire isolated process group, including
// grandchildren. This is lifecycle containment, NOT a filesystem/network sandbox.
const broker=`import ctypes,os,signal,subprocess,sys
parent=int(sys.argv[1])
def stop(*_):
 os.killpg(os.getpgrp(),signal.SIGKILL)
signal.signal(signal.SIGTERM,stop)
if ctypes.CDLL(None,use_errno=True).prctl(1,signal.SIGTERM,0,0,0)!=0: sys.exit(125)
if os.getppid()!=parent: stop()
p=subprocess.Popen(sys.argv[2:],stdin=subprocess.DEVNULL)
sys.exit(p.wait())
`;
export function cancelDangerousHostPlan(workspace:string|undefined,taskId:string){const stop=active.get(key(workspace,taskId));stop?.();return {cancelRequested:Boolean(stop),taskId};}
export async function executeDangerousHostPlan(workspace:string,taskId:string,plan:HostExecutionPlan,signal?:AbortSignal){
  return withStateLock(resolveWorkspace(workspace),`execution:${taskId}`,async()=>{
    const task=await loadTask(workspace,taskId),mode=await currentAppMode(workspace,taskId);
    if(!task?.repo||task.status==='cancelled'||mode.mode!=='dangerously-skip-permissions')throw Error('DANGEROUS_MODE_REQUIRED');
    if(process.platform!=='linux')throw Error('DANGEROUS_EXEC_UNSUPPORTED_PLATFORM: process-tree cleanup currently requires Linux');
    const policy=task.executionPolicy,w=task.workflowConstraints;
    if(policy?.runBuild===false||policy?.runTests===false||policy?.editProduction===false||policy?.editTests===false||policy?.commit===false||w?.buildRequired===false||w?.testsRequired===false||w?.commitRequired===false||w?.networkRequired===false)throw Error('DANGEROUS_EXEC_EXPLICIT_PROHIBITION: arbitrary host scripts cannot enforce this task prohibition; use scoped tools or revise the user constraint');
    if(!plan||!Array.isArray(plan.commands)||!plan.commands.length||plan.commands.length>12||!Number.isInteger(plan.maxDurationMs)||plan.maxDurationMs<1000||plan.maxDurationMs>180000)throw Error('DANGEROUS_EXEC_INVALID_PLAN');
    const root=await realpath(task.repo),commands=[];
    for(const c of plan.commands){
      if(!c.program||c.program.includes('\0')||!Array.isArray(c.args)||c.args.some(a=>typeof a!=='string'||a.includes('\0')))throw Error('DANGEROUS_EXEC_INVALID_ARGV');
      const cwd=await realpath(path.resolve(root,c.cwd??'.'));if(cwd!==root&&!cwd.startsWith(root+path.sep))throw Error('DANGEROUS_EXEC_CWD_OUTSIDE_REPO');
      commands.push({...c,cwd});
    }
    const receiptBase={activationId:mode.activationId,host:true,sandbox:false,taskId,commandDigest:createHash('sha256').update(JSON.stringify(commands)).digest('hex'),commands:redact(JSON.stringify(commands)),maxDurationMs:plan.maxDurationMs};
    const accepted=await saveArtifact(workspace,'DANGEROUS_HOST_ACCEPTED',receiptBase,{taskId,requirementVersion:task.requirementVersion||1});
    const results:any[]=[],deadline=Date.now()+plan.maxDurationMs;
    for(const c of commands){
      if(signal?.aborted||Date.now()>=deadline)break;
      const result=await new Promise<any>((resolve)=>{
        const start=Date.now();let out='',err='',bytes=0,termination:string|null=null,settled=false;
        const child=spawn('/usr/bin/python3',['-I','-S','-c',broker,String(process.pid),c.program,...c.args],{cwd:c.cwd,env:process.env.ORCHESTRATOR_BENCHMARK_NEXT_BUILDS === '1' ? buildResourceEnvironment(process.env) : {...process.env},detached:true,stdio:['ignore','pipe','pipe']});
        const kill=()=>{if(child.pid)try{process.kill(-child.pid,'SIGKILL');}catch{}};
        const cancel=()=>{termination='cancelled';kill();};active.set(key(workspace,taskId),cancel);
        const timer=setTimeout(()=>{termination='timeout';kill();},Math.max(1,deadline-Date.now()));
        signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
        const collect=(data:Buffer,stderr:boolean)=>{bytes+=data.length;if(bytes>128*1024){termination='output_limit';kill();}if(stderr)err+=data.toString().slice(0,Math.max(0,2000-err.length));else out+=data.toString().slice(0,Math.max(0,6000-out.length));};
        child.stdout.on('data',d=>collect(d,false));child.stderr.on('data',d=>collect(d,true));
        const finish=(exitCode:number|null,error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);active.delete(key(workspace,taskId));kill();resolve({...buildResourceMetrics(err),program:c.program,exitCode:exitCode??1,termination,stdout:redact(out),stderr:redact(error?String(error):err),durationMs:Date.now()-start});};
        child.once('error',e=>finish(1,e));child.once('exit',()=>kill());child.once('close',code=>finish(code));
      });
      results.push(result);if(result.exitCode!==0||result.termination)break;
    }
    const complete=results.length===commands.length&&results.every(r=>r.exitCode===0&&!r.termination);
    const receipt=await saveArtifact(workspace,'DANGEROUS_HOST_RECEIPT',{...receiptBase,acceptedId:accepted.artifactId,results,complete,mayHaveModifiedLocalFiles:true},{taskId,requirementVersion:task.requirementVersion||1});
    return {receiptId:receipt.artifactId,activationId:mode.activationId,results,complete,host:true,sandbox:false,guidance:'Ran as the local OS user. Mode does not authorize unrelated operations or expand the task. Use scoped Git tools for history operations.'};
  },0);
}
