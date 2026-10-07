import { execFile } from 'node:child_process';
import { realpathSync, existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { loadTask, loadSprint, consumeFreshAuthorizationDecision } from './state.js';
import { saveArtifact } from './artifacts.js';

const execFileAsync=promisify(execFile);
const deniedPrograms=/^(?:sudo|su|doas|pkexec|ssh|scp|sftp|curl|wget|git|gh|hub|rsync|docker|podman|kubectl|helm|systemctl|mount|umount|dd|mkfs|fdisk|sh|bash|dash|zsh|fish|powershell|pwsh|python|python3|node|nodejs|perl|ruby|eval)$/i;
const allowedRoots=['/usr/bin','/bin','/usr/local/bin'];
export type HostCommand={program:string;args:string[];cwd?:string};
export type HostExecutionPlan={commands:HostCommand[];maxDurationMs:number};

export function validateHostExecutionPlan(input:HostExecutionPlan,repo:string):HostExecutionPlan{
  if(!Array.isArray(input.commands)||!input.commands.length||input.commands.length>12)throw new Error('HOST_EXEC_DENIED: provide 1..12 exact argv commands');
  if(!Number.isInteger(input.maxDurationMs)||input.maxDurationMs<1000||input.maxDurationMs>180000)throw new Error('HOST_EXEC_DENIED: maxDurationMs must be between 1000 and 180000');
  const root=realpathSync(repo);
  const commands=input.commands.map(item=>{
    if(!item||typeof item.program!=='string'||!Array.isArray(item.args)||item.args.some(a=>typeof a!=='string'||a.includes('\0')||a.length>4096))throw new Error('HOST_EXEC_DENIED: exact argv strings required');
    const program=path.basename(item.program),cwd=path.resolve(root,item.cwd??'.');
    if(!/^[a-zA-Z0-9][a-zA-Z0-9_.+\-]*$/.test(program)||deniedPrograms.test(program)||item.program!==program)throw new Error('HOST_EXEC_DENIED: shell, Git, network/deploy and privilege entry points are not eligible for generic host execution');
    const candidates=allowedRoots.map(dir=>path.join(dir,program));
    if(!candidates.some(existsSync))throw new Error('HOST_EXEC_DENIED: executable must already be installed in trusted host PATH');
    if(cwd!==root&&!cwd.startsWith(root+path.sep))throw new Error('HOST_EXEC_DENIED: cwd must be inside the selected repository');
    if(!existsSync(cwd)||!lstatSync(cwd).isDirectory()||realpathSync(cwd)!==cwd)throw new Error('HOST_EXEC_DENIED: cwd must be a real existing repository directory');
    return {program,args:item.args,cwd:path.relative(root,cwd)||'.'};
  });
  return {commands,maxDurationMs:input.maxDurationMs};
}

export async function executeApprovedHostPlan(workspace:string|undefined,taskId:string,decisionId:string,plan:HostExecutionPlan){
  const task=await loadTask(workspace,taskId);
  if(!task?.repo)throw new Error('HOST_EXEC_DENIED: current task and repository required');
  const validated=validateHostExecutionPlan(plan,task.repo);
  const payload=JSON.stringify(validated);
  const decision=(await loadSprint(workspace))?.pendingDecisions?.find(d=>d.id===decisionId);
  if(!decision||!String(decision.context??'').includes('HOST_EXEC_PLAN_JSON:'+payload))throw new Error('HOST_EXEC_DENIED: exact previously presented command plan does not match the decision');
  await consumeFreshAuthorizationDecision({workspace,taskId,decisionId,category:'workflow',resolutionCode:'host_exec',expectedAnswer:validated as unknown as Record<string,unknown>});
  const results:any[]=[];
  for(const command of validated.commands){
    const executable=allowedRoots.map(dir=>path.join(dir,command.program)).find(existsSync)!;
    const cwd=path.resolve(task.repo,command.cwd??'.');
    const started=Date.now();
    try{
      const {stdout,stderr}=await execFileAsync(executable,command.args,{cwd,timeout:validated.maxDurationMs,maxBuffer:128*1024,windowsHide:true,env:{PATH:allowedRoots.join(':'),HOME:process.env.HOME??'/nonexistent',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',NO_COLOR:'1',GIT_CONFIG_NOSYSTEM:'1'}});
      results.push({program:command.program,args:command.args,cwd,exitCode:0,stdout:String(stdout).slice(0,6000),stderr:String(stderr).slice(0,2000),durationMs:Date.now()-started});
    }catch(error:any){
      results.push({program:command.program,args:command.args,cwd,exitCode:typeof error?.code==='number'?error.code:1,stdout:String(error?.stdout??'').slice(0,6000),stderr:String(error?.stderr??error?.message??'').slice(0,2000),durationMs:Date.now()-started});
      break;
    }
  }
  const receipt=await saveArtifact(workspace,'HOST_EXEC_RECEIPT',{decisionId,commands:validated.commands,results,hostExecution:true,mayHaveModifiedLocalFiles:true,gitMutationAuthorized:false,credentialExposureWarning:'Host commands ran with the current local user privileges; output is clipped and execution was individually approved.'},{taskId,requirementVersion:task.requirementVersion||1,sessionId:'host-exec-'+randomUUID()});
  return {taskId,receiptId:receipt.artifactId,results,complete:results.length===validated.commands.length&&results.every(r=>r.exitCode===0),host:true,gitMutationAuthorized:false,commit:false,push:false};
}
