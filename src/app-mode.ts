import { listCheckpoints, saveCheckpoint } from './artifacts.js';
import { loadTask, listWorkers, resolveWorkspace } from './state.js';
import { withStateLock } from './state-lock.js';
export type AppMode='standard'|'plan'|'dangerously-skip-permissions';
export async function currentAppMode(workspace:string|undefined,taskId:string){
  const records=(await listCheckpoints(workspace,taskId)).filter(a=>a.payload.kind==='APPLICATION_MODE').sort((a,b)=>String(a.payload.createdAt).localeCompare(String(b.payload.createdAt)));
  const record=records.at(-1);if(!record)return {mode:'standard' as AppMode};
  const task=await loadTask(workspace,taskId),p=record.payload;
  if(p.mode==='dangerously-skip-permissions'&&(!task||p.requirementVersion!==(task.requirementVersion||1)||task.status==='cancelled'||!(Date.parse(p.expiresAt)>Date.now())))return {...p,mode:'standard' as AppMode,expired:true};
  return {...p,activationId:record.artifactId};
}
export async function setAppMode(workspace:string,taskId:string,mode:AppMode,instruction:string,requestId:string,client:string){
  if(!['standard','plan','dangerously-skip-permissions'].includes(mode)||!instruction.trim())throw Error('APP_MODE_EXPLICIT_INSTRUCTION_REQUIRED');
  return withStateLock(resolveWorkspace(workspace),`execution:${taskId}`,async()=>{
    const task=await loadTask(workspace,taskId);if(!task?.repo||task.status==='cancelled')throw Error('APP_MODE_TASK_REQUIRED');
    const running=(await listWorkers(workspace)).filter(w=>w.status==='running'&&(w.taskId===taskId||task.workerSessions.includes(w.sessionId)));
    if(running.length)throw Error('APP_MODE_WORKERS_RUNNING: finish/reconcile workers before switching modes');
    const previous=await currentAppMode(workspace,taskId);
    const payload={kind:'APPLICATION_MODE',taskId,repo:task.repo,mode,previousMode:previous.mode,instruction,source:'supervisor_attested_user_request',client,requestId,requirementVersion:task.requirementVersion||1,createdAt:new Date(Math.max(Date.now(),(Date.parse(previous.createdAt??'')||0)+1)).toISOString(),expiresAt:mode==='dangerously-skip-permissions'?new Date(Date.now()+4*60*60*1000).toISOString():null};
    const r=await saveCheckpoint(workspace,payload,{taskId});return {...payload,activationId:r.artifactId};
  },0);
}
const planReads=new Set(['technical_advisor','work_advisor','work_balancer_status','work_balancer_explain','work_begin','work_plan','work_status','work_wait','work_usage','begin_supervisor_turn','project_context','ensure_sprint','start_objective','sprint_context','task_capsule','artifact_read','git_status','git_diff','git_log','git_release_receipt','git_operation_read','authorization_bundle_read','worker_status','worker_registry','session_trace','task_trace','task_usage','global_usage','shadow_status','read_app_plan']);
export async function assertAppModeAllows(workspace:string|undefined,taskId:string|undefined,tool:string,action?:string){
  if(!taskId)return;
  const mode=await currentAppMode(workspace,taskId);
  // Planning can inspect already-existing metadata/resources, but cannot
  // configure workers, create candidates, promote skills or run image models.
  if(mode.mode==='plan'&&(tool==='code_profile'||(tool==='work_capabilities'&&['catalog','route','code_profile','design_profile','design_catalog','theme','context','debug'].includes(action??''))||(tool==='work_skills'&&['catalog','candidates'].includes(action??''))))return;
  // Read-only Scout evidence is allowed in plan mode; the planner mode stays blocked (v7.6).
  if(mode.mode==='plan'&&tool==='work_investigate'&&['scout','auto','delta','full'].includes(action??''))return;
  if(mode.mode==='plan'&&!(tool==='work_exec'&&action==='cancel')&&!planReads.has(tool)&&!(tool==='work_git'&&['status','diff','log','receipt','bundle_read'].includes(action??'')))throw Error('APP_PLAN_READ_ONLY: planning mode allows source/plan reads and planning artifacts only; explicitly exit with work_begin(appMode="standard") when the user requests implementation. The internal Planner is separate.');
}
