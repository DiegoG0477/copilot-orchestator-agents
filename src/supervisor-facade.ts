import * as z from 'zod/v4';
import { randomUUID } from 'node:crypto';
import { listRuns, listWorkers, loadTask, loadSprint, decisionIsCurrent, saveRun } from './state.js';
import { assertWorkTurn, type WorkTurn } from './turns.js';
import { artifactRead, listArtifacts, saveArtifact } from './artifacts.js';
import { loadShadow } from './shadow.js';
import { buildPatchGraph } from './patchgraph.js';
export const SUPERVISOR_TOOLS = ['work_begin','work_investigate','work_implement','work_wait','work_validate','work_publish','work_decide','work_git','work_status','work_usage'] as const;
type Dispatch=(name:string,input:any,extra:any)=>Promise<any>;
type Register=(name:string,config:any,handler:(input:any,extra:any)=>Promise<any>)=>any;
const text=(value:any)=>({content:[{type:'text' as const,text:JSON.stringify(value)}]});
const PREPARATION_ROLES = new Set(['scout','validator','writer','planner','critic','advisor']);
export function implementationHandoffState(taskWorkers:Array<{role?:string|null;status?:string|null}>){
  const isPreparation=(worker:{role?:string|null})=>PREPARATION_ROLES.has(String(worker.role||''));
  const hasImplementation=taskWorkers.some(worker=>!isPreparation(worker));
  const hasRunningPreparation=taskWorkers.some(worker=>isPreparation(worker)&&worker.status==='running');
  const hasCompletedPreparation=taskWorkers.some(worker=>isPreparation(worker)&&worker.status==='completed');
  return {hasImplementation,hasRunningPreparation,hasCompletedPreparation,canSpawnFirstImplementation:!hasImplementation&&!hasRunningPreparation&&hasCompletedPreparation};
}
export function unpack(result:any):any {
  const content=result?.content?.find((c:any)=>c.type==='text')?.text;
  if(result?.isError) throw new Error(content || 'Control operation failed');
  if(typeof content!=='string') return result;
  try{return JSON.parse(content);}catch{return {message:content};}
}
export async function facadeAuthority(input:{workspace:string;client:string;requestId:string;taskId?:string}) {
  const marker=(await listRuns(input.workspace)).filter(r=>r.kind==='supervisor.turn'&&r.boundarySource==='begin_supervisor_turn'&&r.client===input.client&&r.requestId===input.requestId).at(-1);
  if(!marker) throw new Error('WORK_BEGIN_REQUIRED: this client/message has no active work boundary');
  const authority:WorkTurn={workspace:input.workspace,client:input.client,turnToken:marker.runId,repo:marker.repo??null,executionMode:marker.executionMode??null};
  await assertWorkTurn(authority);
  const task=input.taskId?await loadTask(input.workspace,input.taskId):null;
  if(input.taskId&&(!task||task.repo!==authority.repo)) throw new Error('WORK_TASK_MISMATCH: select the task repository in work_begin');
  return {authority,task};
}
export function registerSupervisorFacade(register:Register,dispatch:Dispatch) {
  const work={workspace:z.string().min(1),client:z.string().min(1),requestId:z.string().min(1),taskId:z.string().min(1)};
  const read={workspace:z.string().min(1),taskId:z.string().min(1)};
  const facadeRegister=(name:string,config:any,handler:(input:any,extra:any)=>Promise<any>)=>register(name,config,async(input:any,extra:any)=>{
    const startedAt=new Date().toISOString();
    let workspace=typeof input?.workspace==='string'?input.workspace:null;
    let taskId=typeof input?.taskId==='string'?input.taskId:null;
    try{
      const result=await handler(input,extra);
      if(!workspace){try{const raw=result?.content?.find((item:any)=>item.type==='text')?.text;const parsed=raw?JSON.parse(raw):null;workspace=parsed?.workspace??parsed?.workContext?.workspace??null;taskId=parsed?.taskId??parsed?.workContext?.taskId??taskId;}catch{}}
      if(workspace)await saveRun(workspace,{runId:`facade-${randomUUID()}`,kind:'supervisor.facade',tool:name,taskId,client:input?.client??null,requestId:input?.requestId??null,status:'success',createdAt:startedAt,finishedAt:new Date().toISOString()});
      return result;
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      const classification=/Invalid arguments|expected .*received|ZodError|(?:WORK|TURN|TASK)_[A-Z_]+_REQUIRED|Unknown action/i.test(message)?'contract':'policy_or_runtime';
      if(workspace)await saveRun(workspace,{runId:`facade-${randomUUID()}`,kind:'supervisor.facade',tool:name,taskId,client:input?.client??null,requestId:input?.requestId??null,status:'error',classification,error:message,schemaProbeLike:classification==='contract',createdAt:startedAt,finishedAt:new Date().toISOString()});
      throw error;
    }
  });
  const bounded=async(value:any,input:any)=>{
    if(JSON.stringify(value).length<=3200)return text(value);
    const task=input.taskId?await loadTask(input.workspace,input.taskId):null;
    const handle=await saveArtifact(input.workspace,'SUPERVISOR_RESULT',value,{taskId:input.taskId,requirementVersion:task?.requirementVersion||1});
    return text({taskId:input.taskId,resultArtifactId:handle.artifactId,truncated:true,summary:handle.summary.slice(0,1600),guidance:'Read the full result with work_status(artifactId, offset). Resolve any pending decision before continuing.'});
  };
  const invoke=async(name:string,input:any,extra:any,parameters:any={})=>{
    const {authority,task}=await facadeAuthority(input);
    return unpack(await dispatch(name,{...parameters,workspace:authority.workspace,taskId:input.taskId,repo:task?.repo??authority.repo,turnToken:authority.turnToken,client:authority.client},extra));
  };
  facadeRegister('work_begin',{description:'Start/reuse one objective for this user message. Resolves repository, boundary and durable task. Call once per new message; retry with the same requestId. Returns workContext; copy all of its fields unchanged into later mutating work_* calls. No model.',inputSchema:z.object({client:work.client,requestId:work.requestId,repo:z.string().optional(),objectiveKey:z.string().min(1),title:z.string().min(1),goal:z.string().min(1),acceptanceCriteria:z.array(z.string()).default([]),constraints:z.array(z.string()).default([])})},async(input,extra)=>{
    const boundary=unpack(await dispatch('begin_supervisor_turn',{client:input.client,requestId:input.requestId,repoHint:input.repo,label:input.title,detail:'compact'},extra));
    if(!boundary.workspace||!boundary.turnToken) return text({requiresRepoSelection:true,guidance:'Provide the exact repository path to work_begin.'});
    if(boundary.active===false)throw new Error('WORK_MESSAGE_SUPERSEDED: use the current user message requestId');
    const bound={...input,workspace:boundary.workspace};
    await invoke('ensure_sprint',bound,extra,{title:input.title,goal:input.goal,supervisorClient:input.client});
    const result=await invoke('start_objective',bound,extra,{objectiveKey:input.objectiveKey,title:input.title,goal:input.goal,acceptanceCriteria:input.acceptanceCriteria,constraints:input.constraints});
    return text({workspace:boundary.workspace,taskId:result.task.id,objectiveKey:result.task.objectiveKey,repo:result.task.repo,created:result.created,requirementVersion:result.task.requirementVersion||1,workContext:{workspace:boundary.workspace,client:input.client,requestId:input.requestId,taskId:result.task.id},next:{investigate:{required:['instruction'],optional:['mode','parameters'],instruction:'Summarize the current investigation request; omit only to reuse the durable task goal.'},implement:{required:['instruction'],optional:['parameters']},validate:{required:['instruction'],optional:['mode','parameters']},decide:{request:{required:['category','question'],optional:['options','recommendation','context','requiresFreshUserReply','persistHint']},resolve:{required:['decisionId','answer'],optional:['persistAs','persistedText','resolutionCode','freshUserReply']}}},guidance:'Copy every workContext field unchanged. Prefer the explicit next contract; never probe a tool schema with intentionally invalid calls. Read truncated results through work_status instead of launching duplicate investigation.'});
  });
  facadeRegister('work_investigate',{description:'Investigate or plan within the same objective. Required context: workspace, client, requestId and taskId copied from work_begin.workContext. instruction should summarize the current request; if omitted, the durable task goal is reused. Modes: scout, planner (legacy/full), planner_root (root-only group DAG), planner_group (on-demand exact group expansion). For planner_group pass parameters.rootArtifactId and parameters.groupId. NEVER probe schemas with invalid calls.',inputSchema:z.object({...work,instruction:z.string().min(1).optional(),mode:z.enum(['scout','planner','planner_root','planner_group']).default('scout'),parameters:z.record(z.string(),z.unknown()).default({})})},async(input,extra)=>{
    const {task}=await facadeAuthority(input);
    const instruction=String(input.instruction??task?.goal??'').trim();
    if(!instruction)throw new Error('WORK_INSTRUCTION_REQUIRED: provide instruction or a durable task goal');
    const decisions=(await loadSprint(input.workspace))?.pendingDecisions?.filter(d=>decisionIsCurrent(d,task!)&&d.status==='resolved'&&d.resolutionCode==='route_premium_probe')??[];
    const planningMode=input.mode==='planner_root'?'root':input.mode==='planner_group'?'group':input.mode==='planner'?(task!.latestPremiumProbePackId?'delta':decisions.length===1?'escalation':'preimplementation'):null;
    const parameters={...(planningMode?{mode:planningMode,...(planningMode==='delta'?{priorPlanId:task!.latestPremiumProbePackId??undefined}:{}),...(planningMode==='escalation'&&decisions.length===1?{resolvedRoutingDecisionId:decisions[0].id}:{})}:{}),...input.parameters,instruction,question:instruction,objectiveKey:task!.objectiveKey};
    let result=await invoke(input.mode==='scout'?'spawn_scout':'spawn_premium_probe',input,extra,parameters);
    if(input.mode!=='scout'&&result.plannerState==='YIELD'&&result.canResume===true){
      const checkpointId=result.checkpointId;
      result=await invoke('spawn_premium_probe',input,extra,parameters);
      result={...result,resumedFromCheckpoint:checkpointId};
    }
    return bounded(result,input);
  });
  facadeRegister('work_implement',{description:'Spawn or continue the existing implementation lane. REQUIRED: copy workspace/client/requestId/taskId from work_begin.workContext unchanged. Preserves all evidence, PLAN, scope, budget and escalation gates; never grants itself a premium route.',inputSchema:z.object({...work,instruction:z.string().min(1),parameters:z.record(z.string(),z.unknown()).default({})})},async(input,extra)=>{
    const {task}=await facadeAuthority(input);
    const workers=(await listWorkers(input.workspace)).filter(w=>w.taskId===input.taskId&&w.role==='implementation');
    const latest=workers.sort((a,b)=>String(a.updatedAt).localeCompare(String(b.updatedAt))).at(-1);
    if(latest?.status==='running') return bounded(await dispatch('worker_status',{workspace:input.workspace,taskId:input.taskId,sessionId:latest.sessionId},extra).then(unpack),input);
    try{
      return bounded(await invoke(latest?'continue_worker':'spawn_worker',input,extra,{...input.parameters,...(latest?{sessionId:latest.sessionId,message:input.instruction}:{task:input.instruction}),objectiveKey:task!.objectiveKey}),input);
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      if(!latest&&/recommends 'stop'|PLAN .* says stop|no implementation .*justified/i.test(message)){
        const existing=(await loadSprint(input.workspace))?.pendingDecisions?.find(d=>d.taskId===input.taskId&&d.status==='pending'&&d.category==='workflow'&&d.question.includes('current evidence recommends stopping'));
        const decision=existing??await invoke('request_decision',input,extra,{category:'workflow',question:'The current evidence recommends stopping, but this user message requested implementation. Proceed with a bounded cheap implementation override for the current objective?',options:['Proceed with bounded cheap implementation','Keep STOP / no implementation'],recommendation:'Keep STOP unless the requested change is intentionally new or the evidence is stale.',context:message,requiresFreshUserReply:true,persistHint:'none'});
        return bounded({blocked:true,reason:'current_evidence_stop',message,pendingDecision:decision,next:{tool:'work_decide',action:'resolve',required:['decisionId','answer'],decisionId:decision.id,guidance:'Present this exact choice to the user. Do not probe schemas or synthesize approval. After a fresh reply, resolve the decision; if proceeding, use the resulting route_cheap authorization only within the current objective.'}},input);
      }
      throw error;
    }
  });
  facadeRegister('work_wait',{description:'Wait locally for the objective worker; no model, new lane or boundary.',inputSchema:z.object({...read,timeoutSeconds:z.number().int().min(1).max(300).default(60)})},async(input,extra)=>{
    const task=await loadTask(input.workspace,input.taskId);if(!task)throw new Error('Unknown task');
    if(!task.workerSessions?.at(-1))return text({taskId:task.id,status:task.status,worker:null});
    return bounded(unpack(await dispatch('wait_worker',{workspace:input.workspace,sessionId:task.workerSessions?.at(-1),timeoutSeconds:input.timeoutSeconds},extra)),input);
  });
  facadeRegister('work_validate',{description:'Validate the current candidate through the bounded Validator. REQUIRED: copy workspace/client/requestId/taskId from work_begin.workContext unchanged. Physical mode requires an explicitly authorized device profile.',inputSchema:z.object({...work,instruction:z.string().min(1),mode:z.enum(['source','physical']).default('source'),parameters:z.record(z.string(),z.unknown()).default({})})},async(input,extra)=>bounded(await invoke(input.mode==='physical'?'physical_validate':'spawn_validator',input,extra,{...input.parameters,instruction:input.instruction}),input));
  facadeRegister('work_publish',{description:'Resolve the latest exact candidate, Validator proof and PatchGraph internally, then apply the existing atomic publication gate. REQUIRED: copy workspace/client/requestId/taskId from work_begin.workContext unchanged. Does not commit, push or merge.',inputSchema:z.object(work)},async(input,extra)=>{
    const {task}=await facadeAuthority(input);
    const candidate=(await listArtifacts(input.workspace,'SHADOW_PATCH',input.taskId)).filter(a=>a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1);
    if(!candidate)throw new Error('WORK_CANDIDATE_REQUIRED: no current shadow candidate');
    const published=(await listArtifacts(input.workspace,'SHADOW_PUBLICATION',input.taskId)).find(a=>a.payload.candidateId===candidate.artifactId);
    if(published)return bounded({alreadyPublished:true,receipt:published.artifactId},input);
    const proof=(await listArtifacts(input.workspace,'SHADOW_VALIDATION',input.taskId)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.payload.status==='pass'&&a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1);
    if(!proof)throw new Error('WORK_VALIDATION_REQUIRED: validate the current candidate first');
    const shadow=await loadShadow(input.workspace,candidate.payload.sessionId);if(!shadow)throw new Error('Missing candidate shadow');
    const graph=await buildPatchGraph(input.workspace,input.taskId,{repo:shadow.root,baselineCommit:shadow.baselineCommit,shadowPatchId:candidate.artifactId,queryGraph:false});
    return bounded(await invoke('shadow_publish',input,extra,{candidateId:candidate.artifactId,validationId:proof.artifactId,patchGraphId:graph.patchGraphId}),input);
  });
  const decisions={request:'request_decision',resolve:'resolve_decision',revise:'revise_task_requirements',write_scope:'set_write_scope',execution:'set_execution_policy',validation:'set_validation_authorization',rollover:'set_rollover_authorization',reconcile:'state_reconcile',device:'register_device_profile',complete_slice:'complete_plan_slice',finalize:'finalize_task'} as const;
  const decisionActions=['request','resolve','revise','write_scope','execution','validation','rollover','reconcile','device','complete_slice','finalize'] as const;
  const decisionCategories=['scope','workflow','architecture','validation','git','deployment','budget','escalation','other'] as const;
  facadeRegister('work_decide',{description:'Persist a human decision or an explicitly requested scope/policy change. Do NOT probe schemas. For action=request pass category + question directly. For action=resolve pass decisionId + answer directly. Other actions may use parameters. Fresh-reply and exact authorization checks are never bypassed.',inputSchema:z.object({...work,action:z.enum(decisionActions),category:z.enum(decisionCategories).optional(),question:z.string().min(1).optional(),options:z.array(z.string()).optional(),recommendation:z.string().optional(),context:z.string().optional(),requiresFreshUserReply:z.boolean().optional(),persistHint:z.enum(['decision','constraint','preference','none']).optional(),decisionId:z.string().min(1).optional(),answer:z.string().min(1).optional(),persistAs:z.enum(['decision','constraint','preference','none']).optional(),persistedText:z.string().optional(),resolutionCode:z.string().optional(),freshUserReply:z.boolean().optional(),parameters:z.record(z.string(),z.unknown()).default({})})},async(input,extra)=>{
    const decisions={request:'request_decision',resolve:'resolve_decision',revise:'revise_task_requirements',write_scope:'set_write_scope',execution:'set_execution_policy',validation:'set_validation_authorization',rollover:'set_rollover_authorization',reconcile:'state_reconcile',device:'register_device_profile',complete_slice:'complete_plan_slice',finalize:'finalize_task'} as const;
    let parameters={...input.parameters};
    if(input.action==='request'){
      if(!input.category||!input.question)throw new Error('WORK_DECIDE_REQUEST_REQUIRED: action=request requires category and question');
      parameters={...parameters,category:input.category,question:input.question,options:input.options??[],recommendation:input.recommendation,context:input.context,requiresFreshUserReply:input.requiresFreshUserReply??false,persistHint:input.persistHint??'none'};
    }else if(input.action==='resolve'){
      if(!input.decisionId||!input.answer)throw new Error('WORK_DECIDE_RESOLVE_REQUIRED: action=resolve requires decisionId and answer');
      parameters={...parameters,decisionId:input.decisionId,answer:input.answer,persistAs:input.persistAs,persistedText:input.persistedText,resolutionCode:input.resolutionCode,freshUserReply:input.freshUserReply??false};
    }
    return bounded(await invoke(decisions[input.action as keyof typeof decisions],input,extra,parameters),input);
  });
  const git={branch:'git_create_branch',prepare:'git_prepare_commit',commit:'git_commit_scoped',tag:'git_tag_annotated',push:'git_push_scoped',pull_request:'git_create_pull_request',receipt:'git_release_receipt',bundle:'authorization_bundle',confirm:'confirm_authorization_bundle'} as const;
  facadeRegister('work_git',{description:'Run exactly authorized deterministic Git operations. Retains existing fresh-user, expected-HEAD, scoped-path and bundle constraints; never force pushes.',inputSchema:z.object({...work,action:z.enum(Object.keys(git) as [keyof typeof git,...(keyof typeof git)[]]),parameters:z.record(z.string(),z.unknown()).default({})})},async(input,extra)=>bounded(await invoke(git[input.action as keyof typeof git],input,extra,input.parameters),input));
  facadeRegister('work_status',{description:'Read task/worker/decision state or a bounded task artifact. Diagnostics never create a turn or model session.',inputSchema:z.object({...read,artifactId:z.string().optional(),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(2500).default(2000)})},async(input,extra)=>{
    const task=await loadTask(input.workspace,input.taskId);if(!task)throw new Error('Unknown task');
    if(input.artifactId)return text(await artifactRead(input.workspace,input.artifactId,{taskId:input.taskId,offset:input.offset,limit:input.limit}));
    const pendingDecisions=(await loadSprint(input.workspace))?.pendingDecisions?.filter(d=>d.taskId===task.id&&d.status!=='resolved')??[];
    return bounded({taskId:task.id,status:task.status,requirementVersion:task.requirementVersion||1,pendingDecisions,worker:unpack(await dispatch('worker_status',{workspace:input.workspace,taskId:task.id},extra))},input);
  });
  facadeRegister('work_usage',{description:'Read usage or traces without creating boundaries, workers or paid calls.',inputSchema:z.object({workspace:read.workspace,taskId:z.string().optional(),kind:z.enum(['task','global','trace']).default('task'),parameters:z.record(z.string(),z.unknown()).default({})})},async(input,extra)=>{
    if(input.kind==='task'&&!input.taskId)throw new Error('taskId is required for task usage');
    return bounded(unpack(await dispatch(input.kind==='trace'?'session_trace':input.kind==='global'?'global_usage':'task_usage',{...input.parameters,workspace:input.workspace,taskId:input.taskId},extra)),input);
  });
}
