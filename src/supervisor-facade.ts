import {automaticAdvisorRequest} from './advisor-auto.js';
import { execFile } from 'node:child_process';
import { gitReadDetail } from './git-flex.js';
import { promisify } from 'node:util';
import {registerBalancerFacade} from './balancer/facade.js';
import { publicationAcceptanceIssues } from './acceptance-contract.js';
import { capabilityOperations, skillOperations, capabilityParameterContract, publicCapabilityCatalog } from './capability-facade.js';
const execFileAsync=promisify(execFile);
// Short start-of-work orientation (branch, changed files, top-level tree) so the supervisor does not spend calls rediscovering the repo.
export async function repoOrientation(repo:string|null|undefined){
  if(!repo)return null;
  const git=(args:string[])=>execFileAsync('git',args,{cwd:repo,maxBuffer:64*1024*1024}).then(r=>r.stdout,()=>'');
  const [branch,status,tracked]=await Promise.all([git(['rev-parse','--abbrev-ref','HEAD']),git(['status','--short']),git(['ls-files'])]);
  return {branch:branch.trim()||null,changedFiles:status.split('\n').filter(Boolean).slice(0,8),changedFileCount:status.split('\n').filter(Boolean).length,topLevel:[...new Set(tracked.split('\n').filter(Boolean).map(p=>p.split('/')[0]))].slice(0,20)};
}
// Read-only Git without a task (v7.6): the supervisor names the repository root explicitly; nothing is inferred or written.
const contextlessGitActions=new Set(['status','diff','log']);
async function contextlessGitRead(input:any){
  // work_git carries repo inside parameters (top-level keys other than the context fields are stripped by its schema).
  const options=input.parameters??{};
  const repo=path.resolve(options.repo);
  const top=await execFileAsync('git',['rev-parse','--show-toplevel'],{cwd:repo}).then(r=>path.resolve(r.stdout.trim()),()=>null);
  if(top!==repo)return text({blocked:true,reason:'repo_path_not_git',repo:options.repo,guidance:'Without a task, Git reads need the repository root itself as parameters.repo (one of repoCandidates from work_begin). Subdirectories and non-git folders are refused.'});
  if(input.action==='status'){const {stdout}=await execFileAsync('git',['status','--short','--branch'],{cwd:repo,maxBuffer:16*1024*1024});return text({action:'status',repo,readOnly:true,content:stdout});}
  return text({...gitReadDetail(repo,input.action,options),repo,readOnly:true});
}
export function facadeModelQuotaStop(error:unknown){
  const message=String((error as any)?.message??error);
  if((error as any)?.code!=='quota_exceeded'&&!/^You have exceeded your monthly quota(?:\s*\(|$)/i.test(message))return null;
  return {blocked:true,reason:'model_quota_exhausted',failureClass:'quota',message:message.slice(0,1200),next:{stop:true,noAutomaticRetry:true},guidance:'The model service rejected this call for exhausted quota. Preserve task/candidate/evidence. Do not retry workers, switch profiles, rerun validation or diagnose healthy tools to bypass it. Resume after account quota is actually restored; a quota metadata snapshot alone is not proof of availability.'};
}
import { assertNoShadowMaintenance, previewShadowCleanup } from './shadow-cleanup.js';
import { runtimeIdentity } from './runtime-identity.js';
import { readDiagnosticIncidents, recordDiagnosticIncident, writeDiagnosticIncident } from './diagnostics.js';
// A scout open decision is a material choice the user must make. "other" is not a user-decision category
// in requiresUserDecision, so it would be suppressed and the supervisor would have nothing to resolve.
export function scoutFallbackCategory(category: unknown) {
  return category === 'other' || category === undefined || category === null ? 'requirement' : category;
}
import { gitContractRepair } from './git-contract.js';
import { currentAppMode, setAppMode, assertAppModeAllows } from './app-mode.js';
import { importAppPlanSources, readAppPlanSource, readPlanDraft, saveAppPlan, saveAppPlanDraft, appPlanSourceSchema, appPlanSchema } from './app-plan.js';
import { executeDangerousHostPlan, cancelDangerousHostPlan } from './danger-exec.js';
import { gitIntentSchema, recordGitIntent } from './git-intent.js';
import { BundleAuthorizationError } from './authorization.js';
import { workerBlockerNext } from './worker-lifecycle.js';
import * as z from 'zod/v4';
import { serialized } from './failures.js';
import { assertCoverageDeferrals } from './requirements.js';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { listTasks, listRuns, listWorkers, listGitOperations, loadTask, loadSprint, latestCurrentPackForTask, decisionIsCurrent, saveRun, resolveWorkspace } from './state.js';
import { assertWorkTurn, type WorkTurn } from './turns.js';
import { artifactRead, listArtifacts, loadArtifact, saveArtifact, sourceEvidenceStatus } from './artifacts.js';
import { sourceFingerprint } from './debug.js';
import { loadShadow } from './shadow.js';
import { buildPatchGraph } from './patchgraph.js';
import { loadPlanHierarchy } from './plan-hierarchy.js';
import { loadModelProfiles } from './models.js';
import { cheapRoutingPolicy, cheapVariantLaneConflict, selectCheapVariant } from './cheap-routing.js';
import { validateHostExecutionPlan, executeApprovedHostPlan } from './host-exec.js';
import { cheapGovernorValidationRequired, facadeValidationRecheckEligibility } from './intelligence.js';
import { evaluateFinalCoverageContract, finalValidationFreshness } from './final-coverage.js';
export const SUPERVISOR_TOOLS = ['work_balancer_status','work_balancer_explain','work_set_mode','work_report_quota','work_advisor','work_audit','work_cleanup','work_report_issue','work_begin','work_investigate','work_implement','work_wait','work_validate','work_publish','work_decide','work_git','work_exec','work_plan','work_status','work_usage','work_capabilities','work_skills','work_utility'] as const;

/** Read a cross-trial comparison through the authorized current turn, retaining its owner. */
export async function projectSkillBenchmarkReply(result:any,input:{workspace:string;taskId:string}) {
  const benchmark=await loadArtifact(input.workspace,result.artifactId);
  const current=await loadTask(input.workspace,input.taskId),owner=await loadTask(input.workspace,benchmark.metadata.taskId);
  if(benchmark.kind!=='SKILL_BENCHMARK'||!current?.repo||owner?.repo!==current.repo)throw Error('SKILL_SOURCE_SCOPE_DENIED');
  const detail=await saveArtifact(input.workspace,'SUPERVISOR_RESULT',{result:benchmark.payload,benchmarkId:benchmark.artifactId,ownerTaskId:owner.id},{taskId:current.id,requirementVersion:current.requirementVersion||1});
  const b=benchmark.payload;
  return {benchmarkId:benchmark.artifactId,resultArtifactId:detail.artifactId,ownerTaskId:owner.id,candidateId:b.candidateId,
    withPassRate:b.withCapability.passRate,withoutPassRate:b.withoutCapability.passRate,qualityDelta:b.qualityDelta,
    costIncrease:b.costIncrease,latencyIncrease:b.latencyIncrease,promotionEligible:b.promotionEligible,automaticPromotion:false,
    retrieval:{tool:'work_status',workspace:input.workspace,taskId:input.taskId,artifactId:detail.artifactId,section:'result',offset:0,limit:4000},
    guidance:'The immutable benchmark retains its candidate owner. Read this current-task resultArtifactId for full native comparison; do not switch task/request authority or page the owner artifact through this trial. Worker-only metrics exclude external supervisor and validation cost.'};
}
export const SUPERVISOR_ARTIFACT_PAGE_DEFAULT=4000;
export const SUPERVISOR_ARTIFACT_PAGE_MAX=6000;
type Dispatch=(name:string,input:any,extra:any)=>Promise<any>;
type Register=(name:string,config:any,handler:(input:any,extra:any)=>Promise<any>)=>any;
const text=(value:any)=>({content:[{type:'text' as const,text:JSON.stringify(value)}]});
export const SUPERVISOR_CONTROL_REPLY_MAX=3200;
// Only these exact, repeated usage templates may be shortened. Unknown prose,
// action semantics, authority and stop fields remain verbatim in the envelope.
const controlProseTemplates:Record<string,string>={
  'Summarize the current user investigation request. mode=scout|planner; legacy Scout aliases mode=auto|delta|full are accepted. One completed Scout per server-issued requestId is reused by default; set refresh=true with a concrete refreshReason only when current evidence is materially insufficient.':'scout|planner; auto|delta|full=Scout. Reuse completed Scout per requestId. refresh=true requires concrete refreshReason and materially insufficient evidence.',
  'State the exact implementation slice; reuse current evidence instead of rediscovering it. Standard strategy auto-selects mechanical/cheap/agentic/default/deep from current Scout EVID. coding_strong is experimental and requires an explicit benchmarkReason.':'Exact slice, reuse evidence. Standard routes mechanical/cheap/agentic/default/deep via Scout EVID; experimental coding_strong requires explicit benchmarkReason.',
  'parameters.category + parameters.question are required; options/recommendation/context are optional':'Require category+question; optional options/recommendation/context.',
  'parameters.decisionId + parameters.answer are required; freshUserReply is true only for an actual new user reply':'Require decisionId+answer. freshUserReply=true only after an actual new user reply.',
};
// Explicit, user-approved repository setup. Creates git only in the named folder; never at HOME or /.
// Existing files are committed as the baseline, so the count is reported back.
function initGitBaseline(folder:string){
  const resolved=path.resolve(folder);
  if(resolved===path.resolve(os.homedir())||resolved===path.parse(resolved).root)return {ok:false,reason:'repo_init_refused',message:'Refusing to create a repository at HOME or the filesystem root.'};
  try{execFileSync('git',['-C',resolved,'rev-parse','--show-toplevel'],{stdio:'ignore'});return {ok:true,alreadyRepo:true,committedEntries:0};}catch{}
  execFileSync('git',['-C',resolved,'init','-q','-b','main']);
  execFileSync('git',['-C',resolved,'add','-A']);
  const entries=execFileSync('git',['-C',resolved,'status','--porcelain'],{encoding:'utf8'}).split('\n').filter(Boolean).length;
  execFileSync('git',['-C',resolved,'-c','user.name=copilot-orchestrator','-c','user.email=orchestrator@localhost','commit','-q','--allow-empty','-m','orchestrator: baseline (explicit initGit)']);
  return {ok:true,alreadyRepo:false,committedEntries:entries};
}
// Managed folder for direct-mode deliverables when the user did not name one. Override with ORCHESTRATOR_ARTIFACTS_ROOT.
function managedArtifactFolder(key:string){
  const slug=String(key).toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)||'deliverable';
  return path.join(process.env.ORCHESTRATOR_ARTIFACTS_ROOT||path.join(os.homedir(),'orchestrator-artifacts'),slug);
}
const suppliedWorkContext=(input:any)=>Object.fromEntries(['workspace','client','requestId','taskId'].map(k=>[k,input[k]]));
// In-flight operations are keyed by workspace and task, not request. A later request
// must never be told to copy another request's superseded workContext.
const contextForCaller=(stored:any,input:any)=>stored?.requestId===input.requestId?stored:suppliedWorkContext(input);
/** Preserve authority verbatim; omitted detail is never a partial contract. */
export function projectSupervisorControlReply(value:any,workspace:string,artifactId:string) {
  const pick=(from:any,keys:string[])=>Object.fromEntries(keys.filter(k=>from?.[k]!==undefined).map(k=>[k,from[k]]));
  const details={tool:'work_status',workspace,...(value.taskId?{taskId:value.taskId}:{}),artifactId,offset:0,limit:SUPERVISOR_ARTIFACT_PAGE_DEFAULT};
  const result:any={workspace,resultArtifactId:artifactId,truncated:true,details,
    ...pick(value,['taskId','workContext','objectiveKey','repo','created','resumed','status','requirementVersion','requestIdSource','requestIdRebased','next','appMode','acceptanceAssurance','pid','packageVersion','moduleRoot','capturedAt','buildInfo','sourceMetadataOnly','loadedBytesAttested','tools'])};
  if(value.operationId){
    Object.assign(result,pick(value,['operationId','accepted','alreadyRunning','alreadyAccepted','completedWait','state','startedAt','blocked','reason','failureClass','error']));
    if(value.result?.blocked===true)Object.assign(result,pick(value.result,['blocked','reason','failureClass','next']));
    if(value.result!==undefined)result.operationResult={summary:true,detailSection:'result',...pick(value.result,['localApplied','candidateProofReady','finalCoverageReady','evidencePackId','validationPackId','recommendedAction'])};
  }
  if(value.gitAuthorization)result.gitAuthorization={
    ...pick(value.gitAuthorization,['grantId','status','actions','repo','requirementVersion','source','remote','branch','destination','expiresAt','includesPostFinalizeGit']),
    summary:true,detailSection:'gitAuthorization',
  };
  if(value.cheapRoutingPolicy)result.cheapRoutingPolicy={
    ...pick(value.cheapRoutingPolicy,['version','mode','defaultModel','pinned','variants','decisionDimensions']),
    assessmentSummary:'Apply decisionRule in order: ambiguity→configured; well-specified, localized or interdependent work with a checkable oracle→bounded (default); coupled only as explicit escalation after observed bounded failures in this session (cite them); else configured. Tiers are model-agnostic; the model behind each tier is configured separately. State the matched rule in cheapVariantReason.',
    summary:true,detailSection:'cheapRoutingPolicy',
  };
  if(value.candidate)result.candidate={
    ...pick(value.candidate,['candidateId','sessionId','fingerprint','candidateProofReady','shadowValidationId','finalValidationPackId','finalCoverageReady','validationReady','publishReady','finalized','authoritativeCriteriaCount','authoritativeRequirementCount','localApplied','published']),
    ...(value.candidate.finalValidationFreshness?{finalValidationFreshness:pick(value.candidate.finalValidationFreshness,['ready','reason'])}:{}),
    summary:true,detailSection:'candidate',
  };
  result.guidance='Copy workContext unchanged and follow next. For full summaries call details.tool with details arguments plus section=detailSection. Client file:// links are not MCP resources.';
  // Prefer the exact current authority/route over optional advisory prose. The
  // full immutable policy and repository identity remain in details.
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX&&result.cheapRoutingPolicy)delete result.cheapRoutingPolicy.decisionDimensions;
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX&&result.cheapRoutingPolicy)delete result.cheapRoutingPolicy.assessmentSummary;
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX){delete result.repo;delete result.objectiveKey;}
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX&&result.next){
    result.next=structuredClone(result.next);
    let replaced=false;
    for(const name of ['investigate','implement']){
      const instruction=result.next[name]?.instruction;
      if(typeof instruction==='string'&&controlProseTemplates[instruction]){result.next[name].instruction=controlProseTemplates[instruction];replaced=true;}
    }
    for(const name of ['request','resolve']){
      const instruction=result.next.decide?.actions?.[name];
      if(typeof instruction==='string'&&controlProseTemplates[instruction]){result.next.decide.actions[name]=controlProseTemplates[instruction];replaced=true;}
    }
    if(replaced)result.controlProse={version:1,detailSection:'next'};
  }
  // Model-choice advice is not execution authority. Keep an explicit pointer,
  // rather than allowing it to displace the complete mode or Git constraints.
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX&&result.cheapRoutingPolicy)
    result.cheapRoutingPolicy={summary:true,detailSection:'cheapRoutingPolicy'};
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX)
    result.guidance='Copy workContext exactly. Full details: details.tool with section=detailSection. file:// links are not MCP resources.';
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX&&result.acceptanceAssurance?.evidence==='Criteria coverage is model assessed; inspect concrete tests and evidence.')
    result.acceptanceAssurance={...result.acceptanceAssurance,evidence:'Coverage is model assessed; inspect tests/evidence.'};
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX){
    // Creation/provenance hints are in the immutable original. They do not
    // authorize an action; the exact workContext, next and mode still do.
    delete result.created;delete result.resumed;delete result.requestIdSource;delete result.requestIdRebased;
  }
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX&&result.appMode?.kind==='APPLICATION_MODE'&&result.appMode.source==='supervisor_attested_user_request'&&typeof result.appMode.instruction==='string'){
    // setAppMode stores this as activation provenance; currentAppMode and
    // assertAppModeAllows never interpret it as an execution constraint. All
    // bindings, expiry, source and unknown fields remain exact. Never shorten
    // an unknown mode/constraint by guessing its meaning.
    result.appMode={...result.appMode,summary:true,detailSection:'appMode'};
    delete result.appMode.instruction;
  }
  if(JSON.stringify(result).length>SUPERVISOR_CONTROL_REPLY_MAX){const failure:any={
    blocked:true,reason:'work_control_reply_too_large',resultArtifactId:artifactId,details,
    next:{stop:true,noAutomaticRetry:true},guidance:'Required control fields exceed the reply budget. Authority was not truncated or inferred; report this transport limitation. No new execution is authorized by this response.',
  };if(JSON.stringify(failure).length>SUPERVISOR_CONTROL_REPLY_MAX)delete failure.details;return failure;}
  return result;
}
const PREPARATION_ROLES = new Set(['scout','validator','writer','planner','critic','advisor']);
export function implementationHandoffState(taskWorkers:Array<{role?:string|null;status?:string|null}>){
  const isPreparation=(worker:{role?:string|null})=>PREPARATION_ROLES.has(String(worker.role||''));
  const hasImplementation=taskWorkers.some(worker=>!isPreparation(worker));
  const hasRunningPreparation=taskWorkers.some(worker=>isPreparation(worker)&&worker.status==='running');
  const hasCompletedPreparation=taskWorkers.some(worker=>isPreparation(worker)&&worker.status==='completed');
  return {hasImplementation,hasRunningPreparation,hasCompletedPreparation,canSpawnFirstImplementation:!hasImplementation&&!hasRunningPreparation&&hasCompletedPreparation};
}
const STANDARD_AUTO_IMPLEMENTATION_PROFILES = new Set(['mechanical','cheap','agentic','coding_strong','default','deep']);
export function selectFacadeImplementationProfile(input:{modelPreset?:string|null;evidenceProfile?:string|null;requestedProfile?:string|null;benchmarkReason?:string|null;existingProfile?:string|null;availableProfiles?:string[]|null}){
  const requested=String(input.requestedProfile??'').trim()||null;
  const existing=String(input.existingProfile??'').trim()||null;
  const available=new Set(input.availableProfiles??[]);
  if(existing){
    if(requested&&requested!==existing)throw new Error(`WORK_PROFILE_CHANGE_REQUIRES_NEW_LANE: existing implementation lane uses '${existing}'. Continue/recover it; profile changes require the normal validated escalation/rollover path.`);
    return {profile:existing,source:'existing_lane'};
  }
  if(requested&&available.size&&!available.has(requested))throw new Error(`WORK_PROFILE_UNAVAILABLE: profile '${requested}' is not configured by the current model strategy/catalog.`);
  const evidence=String(input.evidenceProfile??'unknown');
  const standard=String(input.modelPreset??'').startsWith('standard_');
  const evidenceCandidate=standard&&STANDARD_AUTO_IMPLEMENTATION_PROFILES.has(evidence)?evidence:null;
  const profile=requested??(evidenceCandidate&&(!available.size||available.has(evidenceCandidate))?evidenceCandidate:'cheap');
  if(profile==='coding_strong'&&evidence!=='coding_strong'&&!String(input.benchmarkReason??'').trim())throw new Error('WORK_CODING_STRONG_BENCHMARK_REASON_REQUIRED: coding_strong needs current Scout complexity evidence or an explicit bounded comparison reason; architecture and escalation gates still apply.');
  return {profile,source:requested?'explicit':profile===evidenceCandidate?'scout_evidence':'safe_default'};
}
export function requiresRebasedImplementationLane(candidate:any,latest:any){
  return Boolean(latest&&candidate?.sessionId?.startsWith('rebase-')&&candidate.sessionId!==latest.sessionId);
}
export function selectFacadeWorkerSession(workers:any[]){
  // Work on the MOST RECENT turn, not on an arbitrarily old "running"
  // implementation. Persisted running status is not proof that the process
  // still owns an active SDK turn. worker_status verifies activeInProcess.
  const scoped=[...(workers??[])].sort((a,b)=>String(a.createdAt??a.updatedAt??'').localeCompare(String(b.createdAt??b.updatedAt??''))||
    String(a.updatedAt??'').localeCompare(String(b.updatedAt??'')));
  return scoped.at(-1)??null;
}

export function facadeAuthorizedRollover(result:any,latest:any,instruction:string){
  if(!latest||!(result?.needsAuthorizedRollover===true||result?.needsAuthorizedPremiumRollover===true))return null;
  return {
    sourceSessionId:result.sessionId??latest.sessionId,
    message:instruction,
    profile:latest.profile,
    reason:result?.reason==='CONTEXT_ROLLOVER_REQUIRED'?'Facade absorbed an authorized context-pressure rollover preserving the candidate':'Facade absorbed an already-authorized same-lane rollover after soft-target pressure',
  };
}

export function selectFacadeFreshRoutingDecision(decisions:any[]){
  const eligible=(decisions??[]).filter(d=>d?.status==='resolved'&&d?.freshUserReplyConfirmed===true&&['scope','architecture','workflow','requirement'].includes(String(d?.category||'')));
  return eligible.length===1?eligible[0]:null;
}

export function selectFacadeFreshStopOverrideDecision(decisions:any[]){
  const eligible=(decisions??[]).filter(d=>d?.status==='resolved'&&d?.freshUserReplyConfirmed===true&&d?.resolutionCode==='route_cheap'&&['scope','workflow','architecture'].includes(String(d?.category||'')));
  return eligible.length===1?eligible[0]:null;
}

export function facadeWorkerOutputRepair(tool:'work_implement'|'work_validate',message:string,parameters:any={}){
  if(/COMPLETION_CLAIM_GUARD/.test(String(message||'')))return {...facadeCompletionClaimFailure(message),tool};
  if(!/EXECUTION_OWNERSHIP_GUARD/.test(String(message||'')))return null;
  if(tool==='work_validate')return {blocked:true,reason:'validator_output_invalid',failureClass:'execution_ownership',tool,next:{stop:true,noAutomaticRetry:true},guidance:'Validator prose failed its ownership contract. Preserve command results and inspect the raw output once as untrusted text. Do not rerun tests or Validator merely to repair prose; no FINAL acceptance was granted.'};
  return {blocked:true,reason:'worker_output_invalid',failureClass:'execution_ownership',tool,next:{tool:'work_implement',instruction:'Continue the SAME implementation lane from preserved edits. Do not hand executable work to the user when the system has the capability. If human action is genuinely unavoidable, emit a valid USER_ACTION_REQUIRED_JSON with an allowed reason, concrete inability evidence, action, and resumeCondition. Do not run another Scout.'},guidance:'Worker output violated the execution-ownership contract. Repair in the same implementation lane; do not investigate orchestrator internals or spawn a replacement lane.'};
}

export function facadeValidationStopTransition(validation:any,options:{publicationProofReady?:boolean}={}){
  if(!validation||validation.recommendedAction!=='stop')return null;
  const scope=validation.stopScope??null;
  const recheck=facadeValidationRecheckEligibility(validation,validation.id);
  if(recheck.allowed)return {blocked:true,reason:'validation_recheck_required',validationPackId:validation.id,next:{tool:'work_validate',instruction:'Re-run bounded validation against the CURRENT staged candidate because the previous Validator stop was caused by validation infrastructure/fixture/stale-evidence conditions, not a product implementation route.',parameters:{controlRecheckValidationId:validation.id}},guidance:'Do not continue implementation or start Scout/Planner. Re-bind Validator once to the current candidate; the internal control plane verifies this exact VALID id and caps repeated rechecks.'};
  if(scope?.kind==='stop_repairing_current_slice'&&scope.planId&&scope.sliceKey)return {blocked:true,reason:'validation_slice_complete',validationPackId:validation.id,next:{tool:'work_decide',action:'complete_slice',parameters:{planId:scope.planId,sliceKey:scope.sliceKey,validationPackId:validation.id}},guidance:'Validator closed this PLAN slice. Mark that exact slice complete through the facade, then follow the current PLAN for the next group/slice; do not repair the closed slice again.'};
  if(scope?.kind==='stop_pending_user_decision')return {blocked:true,reason:'validation_user_decision_required',validationPackId:validation.id,next:{tool:'work_status'},guidance:'Validator stopped pending a material user decision. Read current task status/pendingDecisions and present the existing decision to the user; do not create a routing workaround.'};
  if(validation.finalCoverage&&options.publicationProofReady===true)return {blocked:true,reason:'validation_ready_to_publish',validationPackId:validation.id,next:{tool:'work_publish'},guidance:'Current FINAL validation covers the durable contract AND the exact staged candidate has a passing SHADOW_VALIDATION proof. Publish/finalize through work_publish; no further implementation is justified.'};
  if(validation.finalCoverage)return {blocked:true,reason:'candidate_proof_required',validationPackId:validation.id,next:{tool:'work_validate',instruction:'Re-run FINAL validation against the exact current staged candidate and satisfy every mandatory candidate check needed for SHADOW_VALIDATION. Do not claim completion or publishability until candidateProofReady=true.',parameters:{finalValidation:true}},guidance:'FINAL coverage exists, but the exact current SHADOW_PATCH has no passing SHADOW_VALIDATION proof. The real repository is still unchanged.'};
  return {blocked:true,reason:'validation_stop_requires_final_check',validationPackId:validation.id,next:{tool:'work_validate',instruction:'Run FINAL validation on the current candidate with complete durable acceptance/requirement coverage.',parameters:{finalValidation:true}},guidance:'Validator says no further implementation is justified, but completion-grade coverage is not yet present. Run FINAL validation; do not start another implementation/Scout lane.'};
}

export function facadeFinalCoverageReady(validation:any,candidate:any,version:number,task:any=null){
  // When task is unavailable (legacy tests only), require at least one
  // explicit criterion; real task-specific paths MUST supply task.
  if(!task)return Boolean(validation?.finalCoverage?.criteria?.length)&&
    evaluateFinalCoverageContract({requirementVersion:version,acceptanceCriteria:validation.finalCoverage.criteria.map((c:any)=>c.criterion),requirementItems:[]},validation,candidate).ready;
  return evaluateFinalCoverageContract(task,validation,candidate).ready;
}
export function compactFacadeWorkerStatus(value:any){
  const w=value?.worker;
  return {found:typeof value?.found==='boolean'?value.found:Boolean(w),
    staleRunning:Boolean(value?.staleRunning),
    activeInProcess:Boolean(value?.activeInProcess),
    orphanedRunning:Boolean(value?.orphanedRunning),
    ...(w?{worker:{sessionId:w.sessionId??null,role:w.role??null,profile:w.profile??null,model:w.model??null,...(w.cheapRouting?{cheapRouting:w.cheapRouting}:{}),status:w.status??null,lastRunId:w.lastRunId??null,updatedAt:w.updatedAt??null}}:{}),
    ...(value?.recovery?{recovery:value.recovery}:{}),
  };
}
export function parseShadowConflictFiles(message:string):string[]{
  const found=String(message).match(/SHADOW_(?:REBASE_)?CONFLICT_FILES:[^\n]*?(\[[^\]\n]*\])/);
  if(!found)return [];
  try{const files=JSON.parse(found[1]);return Array.isArray(files)?files.filter((f:any)=>typeof f==='string'):[];}catch{return [];}
}
async function materializationConflict(workspace:string,task:any,candidateId:string,error:unknown){
  const message=String((error as any)?.message??error);
  const conflictPaths=parseShadowConflictFiles(message);
  const blocked=await saveArtifact(workspace,'SHADOW_MATERIALIZATION_BLOCKED',{candidateId,conflictPaths,message:message.slice(0,1600),requiresRebase:true},{taskId:task.id,requirementVersion:task.requirementVersion||1});
  return {blocked:true,reason:'local_materialization_conflict',taskId:task.id,candidateId,conflictPaths,blockerArtifactId:blocked.artifactId,localApplied:false,message:message.slice(0,1600),next:{requiresFreshRebase:true,conflictPaths},guidance:conflictPaths.length?'Only these target paths changed since the shadow baseline. Unrelated host changes are preserved. The original shadow candidate remains intact. A fresh, explicitly rebased candidate against these current target paths is required; do not repeat the same implementation or overwrite local changes.':'Shadow materialization could not be authorized. Preserve both trees and inspect the exact blocker; do not retry broad implementation. No commit/push occurred.'};
}
export function facadeValidationRepairTransition(validation:any,shadow:any,candidate:any,version:number){
  if(!validation||!candidate||shadow?.role!=='validator'||shadow.candidateId!==candidate.artifactId||shadow.taskId!==validation.taskId||validation.taskId!==candidate.metadata.taskId||shadow.requirementVersion!==version||validation.requirementVersion!==version||candidate.metadata.requirementVersion!==version)return null;
  if(!['cheap','default','deep'].includes(validation.recommendedAction)||validation.finalCoverage?.requirementVersion!==version)return null;
  const failures=[...(validation.finalCoverage.criteria??[]),...(validation.finalCoverage.requirements??[])].filter(row=>row.status==='fail'&&typeof row.evidence==='string'&&row.evidence.trim());
  if(!failures.length)return null;
  return {blocked:true,reason:'validation_product_repair_required',validationPackId:validation.id,candidateId:candidate.artifactId,recommendedAction:validation.recommendedAction,publishReady:false,
    failedCriteria:failures.map(row=>({...(row.requirementId?{requirementId:row.requirementId}:{index:row.index}),evidence:row.evidence.slice(0,500),reason:typeof row.reason==='string'?row.reason.slice(0,300):null})).slice(0,8),
    next:{tool:'work_implement',profile:validation.recommendedAction,instruction:'Repair only the explicit failed criteria in '+validation.id+' on the existing implementation lane. Preserve passing behavior and checks. Then validate the new exact candidate; do not repeat Validator on this unchanged failed candidate.'},
    guidance:'Current candidate validation found an explicit product defect. Missing certification is a consequence of that failure, not a reason to validate the same defect again. Existing implementation authority and all publication proof gates remain required.'};
}
export async function facadeCandidateState(workspace:string|undefined,task:any){
  if(!task)return null;
  const version=task.requirementVersion||1;
  const candidate=(await listArtifacts(workspace,'SHADOW_PATCH',task.id)).filter(a=>a.metadata.requirementVersion===version).at(-1);
  if(!candidate)return null;
  const proofs=(await listArtifacts(workspace,'SHADOW_VALIDATION',task.id)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.metadata.requirementVersion===version);
  const proof=proofs.filter(a=>a.payload.status==='pass'&&a.payload.fingerprint===candidate.payload.fingerprint).at(-1)??null;
  const rejected=(await listArtifacts(workspace,'SHADOW_VALIDATION_REJECTED',task.id)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.metadata.requirementVersion===version).at(-1)??null;
  const materialization=(await listArtifacts(workspace,'SHADOW_MATERIALIZATION',task.id)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.metadata.requirementVersion===version).at(-1)??null;
  const materializationBlocked=(await listArtifacts(workspace,'SHADOW_MATERIALIZATION_BLOCKED',task.id)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.metadata.requirementVersion===version).at(-1)??null;
  const conflictFixPack=(await listArtifacts(workspace,'SHADOW_REBASE_FIX_PACK',task.id)).filter(a=>a.payload.seedCandidateId===candidate.artifactId&&a.metadata.requirementVersion===version).at(-1)??null;
  const publication=(await listArtifacts(workspace,'SHADOW_PUBLICATION',task.id)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.metadata.requirementVersion===version).at(-1)??null;
  const validation=await latestCurrentPackForTask(workspace,'VALID',task);
  // Completed tasks consult durable proof/coverage, never reopen a retired tree
  // merely to calculate an implementation repair transition.
  const validationShadow=!['completed','completed_with_deferred_validation'].includes(task.status)&&validation?.sessionId?await loadShadow(workspace,validation.sessionId):null;
  const sourceEvidence=validation?.finalCoverage?await sourceEvidenceStatus(workspace,task,validation.finalCoverage,()=>task.repo?sourceFingerprint(task.repo):Promise.resolve('')):{ready:true,stale:false,message:null};
  const sourceRecheckConsumed=Boolean(validation&&(await listRuns(workspace)).some(r=>r.kind==='validation.source_recheck_reserved'&&r.taskId===task.id&&r.controlRecheckValidationId===validation.id));
  const validationRepair=!sourceEvidence.ready?{blocked:true,reason:'validation_source_evidence_invalid',validationPackId:validation?.id,message:sourceEvidence.message,next:sourceEvidence.stale&&!sourceRecheckConsumed?{tool:'work_validate',required:['instruction'],instruction:'Reread the CURRENT candidate source with repo_read. The prior FINAL cites stale source and is not evidence of a current product defect. Recheck the unchanged candidate once; do not reimplement or reuse historical source text.',parameters:{finalValidation:true,controlRecheckValidationId:validation!.id}}:{stop:true,noAutomaticRetry:true},guidance:'Source citation freshness is checked by the server. Preserve code and rejected/prior evidence; stale source does not authorize implementation repair.'}:rejected?.payload?.blocker?.classification==='infrastructure'?null:facadeValidationRepairTransition(validation,validationShadow,candidate,version);
  const finalCoverageStatus=await facadeCoverageStatus(workspace,task,validation,candidate);
  const finalCoverageReady=finalCoverageStatus.ready&&sourceEvidence.ready;
  const workers=(await listWorkers(workspace)).filter(w=>w.status==='running'&&(w.taskId===task.id||task.workerSessions?.includes(w.sessionId)));
  const pendingDecisions=((await loadSprint(workspace))?.pendingDecisions??[]).filter(d=>d.status==='pending'&&decisionIsCurrent(d,task));
  const freshness=finalValidationFreshness(validation,(await listRuns(workspace)).filter(r=>r.taskId===task.id),await listGitOperations(workspace,task.id));
  const validationReady=Boolean(proof)&&finalCoverageReady&&freshness.ready;
  const finalizationBlockers=[...workers.map(w=>({reason:'worker_running',sessionId:w.sessionId})),...pendingDecisions.map(d=>({reason:'pending_decision',decisionId:d.id})),...(!freshness.ready?[{reason:freshness.reason}]:[]),...(task.status==='cancelled'?[{reason:'task_cancelled'}]:[])];
  return {
    candidateId:candidate.artifactId,
    sessionId:candidate.payload.sessionId??candidate.metadata.sessionId??null,
    changedFiles:Array.isArray(candidate.payload.changedFiles)?candidate.payload.changedFiles:[],
    fingerprint:candidate.payload.fingerprint??null,
    candidateProofReady:Boolean(proof),
    shadowValidationId:proof?.artifactId??null,
    finalValidationPackId:validation?.id??null,
    finalCoverageReady,
    validationRepair,
    finalCoverageReason:finalCoverageStatus.reason,
    authoritativeCriteriaCount:finalCoverageStatus.criteriaCount,
    authoritativeRequirementCount:finalCoverageStatus.requirementCount,
    zeroExplicitContract:finalCoverageStatus.zeroExplicitContract,
    validationReady,
    publishReady:validationReady&&finalizationBlockers.length===0,
    finalized:['completed','completed_with_deferred_validation'].includes(task.status),
    finalizationBlockers,
    finalValidationFreshness:freshness,
    rejectedProofArtifactId:rejected?.artifactId??null,
    rejectedProofError:rejected?.payload?.error??null,
    rejectedProofFailedCommands:rejected?.payload?.failedCommands??[],
    rejectedProofFailedCommandCount:rejected?.payload?.failedCommandCount??0,
    validationBlocker:rejected?.payload?.blocker??null,
    localApplied:Boolean(materialization),
    materializationId:materialization?.artifactId??null,
    materializationConflict:!materialization?materializationBlocked?.payload??null:null,
    conflictFixPack:!materialization&&conflictFixPack?{fixPackId:conflictFixPack.artifactId,conflictPaths:conflictFixPack.payload.conflictPaths,seedCandidateId:candidate.artifactId}:null,
    published:Boolean(publication),
    publicationId:publication?.artifactId??null,
  };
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
  return {authority,task,marker};
}
function resultObject(result:any){
  const raw=result?.content?.find((item:any)=>item?.type==='text')?.text;
  if(typeof raw!=='string')return null;
  try{return JSON.parse(raw);}catch{return null;}
}
function facadeFailureClass(error:any){
  const message=String(error?.message??error??'');
  if(facadeModelQuotaStop(error))return 'quota';
  if(error?.name==='ZodError'||Array.isArray(error?.issues)||/^TOOL_ARGUMENT_INVALID:|Invalid arguments|Invalid input|expected (?:string|number|boolean|one of)|unrecognized key/i.test(message))return 'contract';
  if(/(?:DENIED|REQUIRED|BLOCKED|STALE|MISMATCH|PLAN_|WORK_|AUTHORIZATION_|route_|evidence .* recommends)/i.test(message))return 'policy';
  return 'infrastructure';
}
export function registerSupervisorFacade(registerBase:Register,dispatch:Dispatch,controlSchema?:(name:string)=>any,planDrafter?:(input:{workspace:string;taskId:string;sourceIds?:string[];instructions?:string})=>Promise<any>) {
  const planDraftInFlight=new Map<string,{operationId:string;workContext:Record<string,any>;promise:Promise<any>}>();
  // Direct-mode file work runs in the background: clients cut a single MCP call off after ~180 s.
  const utilityInFlight=new Map<string,{promise:Promise<any>;workspace:string;startedAt:string}>();
  const utilityFailures=new Map<string,number>();
  const missingContextPrefix='__WORK_CONTEXT_MISSING_';
  const repairReasons=new Set(['publication_acceptance_scope_required','work_context_required','work_context_invalid','work_arguments_required','work_arguments_invalid','work_begin_arguments_required','work_artifact_invalid','work_artifact_section_invalid','work_resume_task_invalid','work_resume_task_repo_mismatch','work_resume_task_mismatch']);
  const facadeOperationClass=(name:string,input:any)=>(name==='work_status'&&input?.artifactId)||(name==='work_plan'&&input?.action==='read'&&Number(input?.offset??0)>0)?'artifact_pagination':name==='work_status'||name==='work_wait'?'polling':'operation';
  const register:Register=(name,config,handler)=>registerBase(name,config,async(input:any,extra:any)=>{
    const started=Date.now(),createdAt=new Date().toISOString();
    let workspace=typeof input?.workspace==='string'&&input.workspace&&!input.workspace.startsWith(missingContextPrefix)?input.workspace:null;
    // Reject damaged server-issued context before any state access or repair
    // persistence. A leading space otherwise resolves relative to MCP's cwd.
    if(workspace&&(workspace!==workspace.trim()||!path.isAbsolute(workspace)||workspace!==path.resolve(workspace)))return text({blocked:true,reason:'work_context_invalid',tool:name,invalid:['workspace'],next:{tool:name},guidance:'Copy the exact absolute workspace from work_begin.workContext, without added spaces or path rewriting. Repair this same call; do not open another work_begin to escape the existing boundary.'});
    // Invalid read context must not materialize a fabricated workspace merely
    // to record its rejection: only an existing directory receives telemetry.
    // Central diagnostics still retain the incident.
    const knownWorkspace=async()=>{if(!workspace)return false;try{return (await stat(workspace)).isDirectory();}catch{return false;}};
    const persistRepair=async(payload:any)=>{
      recordDiagnosticIncident({timestamp:new Date().toISOString(),source:'supervisor',category:'facade_contract',tool:name,message:String(payload.reason),details:{missing:payload.missing,invalid:payload.invalid}});
      if(await knownWorkspace())await saveRun(workspace,{runId:`facade-${randomUUID()}`,kind:'supervisor.facade.call',tool:name,action:typeof input?.action==='string'?input.action:null,artifactId:typeof input?.artifactId==='string'?input.artifactId:null,pageLimit:Number.isInteger(input?.limit)?input.limit:null,operationKey:typeof input?.parameters?.operationKey==='string'?input.parameters.operationKey:null,operationClass:facadeOperationClass(name,input),taskId:typeof input?.taskId==='string'&&!input.taskId.startsWith(missingContextPrefix)?input.taskId:null,client:input?.client??null,requestId:input?.requestId??null,success:false,failureClass:'contract',error:`${payload.reason}:${JSON.stringify(payload.missing??payload.invalid??payload.issues??[])}`.slice(0,1200),durationMs:Date.now()-started,createdAt,finishedAt:new Date().toISOString()}).catch(()=>{});
      return text(payload);
    };
    const missingContext=Object.entries(input??{}).filter(([,value])=>typeof value==='string'&&value.startsWith(missingContextPrefix)).map(([key])=>key);
    if(name==='work_status'&&!input?.artifactId&&!input?.taskId&&!missingContext.includes('taskId'))missingContext.push('taskId');
    // Direct-mode operations (UTIL-) are task-less: waiting on them needs only the operationId.
    const directWait=name==='work_wait'&&String(input?.operationId??'').startsWith('UTIL-');
    if(missingContext.length&&name==='work_git'&&contextlessGitActions.has(input?.action)&&typeof input?.parameters?.repo==='string'&&!input.parameters.repo.startsWith(missingContextPrefix))return contextlessGitRead(input);
    if(missingContext.length&&!directWait){
      const repoOnly=['work_exec','work_git','work_capabilities','work_validate','work_implement','work_publish'].includes(name);
      return persistRepair({blocked:true,reason:'work_context_required',tool:name,missing:missingContext,next:{tool:'work_begin'},...(repoOnly?{directAlternative:{tool:'work_utility',note:'Repository tools need a repository boundary. For file work in a direct folder use work_utility after a direct work_begin; use your native tools for anything else. Never ask the user to run commands.'}}:{}),guidance:'This call has no valid workContext yet. Call work_begin once for the current user request, then copy the server-issued workspace/client/requestId/taskId unchanged. For a taskless global/trace SUPERVISOR_RESULT, work_status needs only workspace+artifactId. Do not probe internal tools.'});
    }
    const missingArguments=Object.entries(input??{}).filter(([,value])=>typeof value==='string'&&value.startsWith('__WORK_ARGUMENT_MISSING_')).map(([key])=>key);
    if(missingArguments.length){
      return persistRepair({blocked:true,reason:'work_arguments_required',tool:name,missing:missingArguments,allowedActions:z.toJSONSchema(config.inputSchema,{unrepresentable:'any'}).properties?.action,next:{tool:name},nextCall:{tool:name,arguments:{...Object.fromEntries(Object.entries(input??{}).filter(([,v])=>!(typeof v==='string'&&v.startsWith('__WORK_ARGUMENT_MISSING_')))),...Object.fromEntries(missingArguments.map(k=>[k,'<required>']))}},guidance:'Retry this same facade tool once with the missing semantic arguments. Do not probe internal tools or schemas.'});
    }
    const invalidArguments=Object.entries(input??{}).filter(([,value])=>typeof value==='string'&&value.startsWith('__WORK_ARGUMENT_INVALID_')).map(([key])=>key);
    if(invalidArguments.length){
      return persistRepair({blocked:true,reason:'work_arguments_invalid',tool:name,invalid:invalidArguments,next:{tool:name},guidance:'Retry this same facade tool with one of the values advertised by its schema. Do not probe alternate/internal tools.'});
    }
    try{
      if(workspace)await assertNoShadowMaintenance(workspace);
      await assertAppModeAllows(workspace??undefined,input.taskId,name,name==='work_investigate'?input.mode:input.action);
      const priorQuota=workspace&&input.requestId&&['work_investigate','work_implement','work_validate'].includes(name)
        ? (await listRuns(workspace)).find(run=>['supervisor.facade.call','supervisor.operation.result'].includes(run.kind)&&run.requestId===input.requestId&&run.taskId===input.taskId&&run.success===false&&(run.failureClass==='quota'||facadeModelQuotaStop(run.error))) : undefined;
      let result=priorQuota?text({...facadeModelQuotaStop({code:'quota_exceeded',message:priorQuota.error})!,reusedFailure:true}):await handler(input,extra);
      const parsed=resultObject(result);
      // Accepted operations can fail later. Surface the nested failure without
      // conflating a completed wait with successful work or hiding its stop route.
      if(parsed?.result?.blocked===true&&['work_wait','work_implement'].includes(name)){
        Object.assign(parsed,{blocked:true,reason:parsed.result.reason,message:parsed.result.message,failureClass:parsed.result.failureClass,next:parsed.result.next??parsed.next});
        result=text(parsed);
      }
      if (parsed?.blocked && name !== 'work_report_issue') recordDiagnosticIncident({timestamp:new Date().toISOString(),source:'supervisor',category:'facade_blocked',tool:name,message:String(parsed.reason??'blocked'),taskId:input.taskId,requestId:input.requestId});
      const assuranceTaskId = input.taskId ?? parsed?.taskId;
      const assuranceWorkspace = workspace ?? parsed?.workspace;
      if (parsed && assuranceWorkspace && assuranceTaskId && ['work_begin','work_status','work_publish'].includes(name) && !input.artifactId) {
        const assuranceTask = await loadTask(assuranceWorkspace, assuranceTaskId);
        if (assuranceTask) {
          const empty = !assuranceTask.acceptanceCriteria?.length && !(assuranceTask.requirementItems??[]).some(r=>r.status==='active'&&r.authority!=='DERIVED');
          parsed.acceptanceAssurance = {explicitContract:!empty,semanticCompletenessGuaranteed:false,...(empty?{warning:'Legacy empty acceptance contract: finalization does not establish functional completeness.'}:{evidence:'Criteria coverage is model assessed; inspect concrete tests and evidence.'})};
          result=text(parsed);
        }
      }
      if(parsed?.appMode?.mode==='plan'){parsed.next={tool:"work_plan",actions:["import","draft","read","save"],preferred:"import then draft; save reviewed draftArtifactId"};parsed.guidance="Dedicated app planning is active. Import sources, prefer work_plan draft (a Copilot-quota drafter writes the plan) and review it before save; read all sources yourself only when you need to edit or verify. No internal Planner or implementation. Exit only on an explicit user request.";result=text(parsed);}
      if(!workspace&&name==='work_begin')workspace=parsed?.workspace??null;
      // Bound only after acceptanceAssurance and all other wrapper metadata.
      // A client may externalize a large reply into a file it cannot expose as
      // an MCP resource, so authority must stay in the inline envelope.
      if(parsed&&((name==='work_begin'&&parsed.workContext)||(name==='work_usage'&&input.kind==='runtime')))
        result=await bounded(parsed,{...input,workspace:assuranceWorkspace??input.workspace,taskId:assuranceTaskId??input.taskId});
      const reply=resultObject(result);
      if(reply?.reason==='work_control_reply_too_large'){
        // Telemetry must describe the delivered stop, not the saved full reply.
        Object.assign(parsed,{blocked:true,reason:reply.reason,next:reply.next});
        recordDiagnosticIncident({timestamp:new Date().toISOString(),source:'supervisor',category:'facade_blocked',tool:name,message:reply.reason,taskId:assuranceTaskId,requestId:parsed?.workContext?.requestId??input.requestId});
      }
      const effectiveRequestId=name==='work_begin'?(parsed?.workContext?.requestId??input?.requestId??null):(input?.requestId??null);
      const structuredFailureClass=parsed?.blocked===true
        ? parsed.reason==='model_quota_exhausted'?'quota':['incident_persistence_failed','investigation_background_failure','implementation_background_failure','work_control_reply_too_large'].includes(parsed.reason)?'infrastructure':repairReasons.has(String(parsed?.reason??''))?'contract'
          : ['worker_output_invalid','validator_output_invalid','worker_output_invalid_but_candidate_preserved','validator_output_invalid_but_evidence_preserved','implementation_interrupted_candidate_preserved'].includes(String(parsed?.reason??''))?'worker_output'
          : ['app_plan_sources_unread','final_validation_required','finalization_required','current_evidence_stop','validation_required_after_cheap_governor','validation_recheck_required','validation_slice_complete','validation_user_decision_required','validation_ready_to_publish','validation_stop_requires_final_check','candidate_proof_required','planning_not_required','user_decision_required','validation_route_not_authorized','fresh_user_reply_required','git_authorization_required','work_resume_task_closed','prior_stop_override_not_consumed','validation_infrastructure_blocked','local_materialization_conflict','worker_reconciliation_required','worker_orphaned_running','worker_maintenance_required','worker_active_in_other_process','validation_contract_invalid','validation_evidence_required'].includes(String(parsed?.reason??''))?'policy'
          : null
        : null;
      if(await knownWorkspace())await saveRun(workspace,{runId:`facade-${randomUUID()}`,kind:'supervisor.facade.call',tool:name,action:typeof input?.action==='string'?input.action:null,artifactId:typeof input?.artifactId==='string'?input.artifactId:null,pageLimit:Number.isInteger(input?.limit)?input.limit:null,operationKey:typeof input?.parameters?.operationKey==='string'?input.parameters.operationKey:null,operationClass:facadeOperationClass(name,input),taskId:input?.taskId??parsed?.taskId??null,client:input?.client??null,requestId:effectiveRequestId,success:!structuredFailureClass,failureClass:structuredFailureClass,...(structuredFailureClass?{error:`${parsed.reason}:${JSON.stringify(parsed.missing??parsed.invalid??parsed.issues??parsed.message??[])}`.slice(0,1200)}:{}),durationMs:Date.now()-started,createdAt,finishedAt:new Date().toISOString()}).catch(()=>{});
      return result;
    }catch(error){
      const message=String((error as any)?.message??error);
      if(name!=='work_report_issue')recordDiagnosticIncident({timestamp:new Date().toISOString(),source:'supervisor',category:'facade_error',tool:name,message,taskId:input.taskId,requestId:input.requestId});
      const contextInvalid=/(?:WORK_BEGIN_REQUIRED|TURN_TOKEN_INVALID|WORK_TASK_MISMATCH|WORK_BOUNDARY_RECOVERY_FAILED|WORK_MESSAGE_SUPERSEDED)/.test(message);
      const failureClass=contextInvalid?'contract':facadeFailureClass(error);
      if(await knownWorkspace())await saveRun(workspace,{runId:`facade-${randomUUID()}`,kind:'supervisor.facade.call',tool:name,action:typeof input?.action==='string'?input.action:null,artifactId:typeof input?.artifactId==='string'?input.artifactId:null,pageLimit:Number.isInteger(input?.limit)?input.limit:null,operationKey:typeof input?.parameters?.operationKey==='string'?input.parameters.operationKey:null,operationClass:facadeOperationClass(name,input),taskId:input?.taskId??null,client:input?.client??null,requestId:input?.requestId??null,success:false,failureClass,error:message.slice(0,1200),durationMs:Date.now()-started,createdAt,finishedAt:new Date().toISOString()}).catch(()=>{});
      const quotaStop=facadeModelQuotaStop(error);if(quotaStop)return text(quotaStop);
      if(message.startsWith('APP_PLAN_READ_ONLY'))return text({blocked:true,reason:'app_plan_read_only',message,next:{awaitUser:true},guidance:'Stay in the dedicated application planning workflow. Do not call the internal Planner or implement. Switch appMode only when explicitly requested by the user.'});
      if(message.startsWith('SHADOW_COPY_DENIED: nested repository/submodule '))return text({blocked:true,reason:'nested_repository_boundary',message:message.slice(0,1200),next:{stop:true,noAutomaticRetry:true},guidance:'This repository contains an independent repository/submodule that cannot enter a writable snapshot. Do not retry Scout, Validator or implementation on this same root. Report the exact blocked repository. A separately scoped service objective must select its own Git root; no production mutation or recursive snapshot bypass is authorized.'});
      if(contextInvalid)return text({blocked:true,reason:'work_context_invalid',tool:name,message:message.slice(0,1200),next:{tool:'work_begin'},guidance:'The supplied workContext is stale, cross-client, cross-workspace, or no longer authoritative. Call work_begin for the current user request and copy the newly returned workContext unchanged. Do not probe internal tools.'});
      throw error;
    }
  });
  const contextRequired=(field:string)=>z.string().min(1).catch(`${missingContextPrefix}${field}__`).describe(`REQUIRED: copy ${field} from work_begin.workContext`);
  const work={workspace:contextRequired('workspace'),client:contextRequired('client'),requestId:contextRequired('requestId'),taskId:contextRequired('taskId')};
  const read={workspace:contextRequired('workspace'),taskId:contextRequired('taskId')};
  const beginRequired=(field:string)=>z.string().min(1).catch(`__WORK_BEGIN_MISSING_${field}__`).describe(`REQUIRED work_begin string: ${field}`);
  const argumentRequired=(field:string)=>z.string().min(1).catch(`__WORK_ARGUMENT_MISSING_${field}__`).describe(`REQUIRED semantic argument: ${field}`);
  const bounded=async(value:any,input:any)=>{
    if(JSON.stringify(value).length<=SUPERVISOR_CONTROL_REPLY_MAX)return text(value);
    const effectiveWorkspace=resolveWorkspace(input.workspace);
    const task=input.taskId?await loadTask(effectiveWorkspace,input.taskId):null;
    const handle=await saveArtifact(effectiveWorkspace,'SUPERVISOR_RESULT',value,{taskId:input.taskId,requirementVersion:task?.requirementVersion||1});
    if(value.workContext||(value.packageVersion&&value.tools&&value.cheapRoutingPolicy))
      return text(projectSupervisorControlReply(value,effectiveWorkspace,handle.artifactId));
    const taskBound=Boolean(input.taskId);
    if(value.profileId!==undefined&&value.found!==undefined)return text({workspace:effectiveWorkspace,taskId:input.taskId,found:value.found,profileId:value.profileId,repo:value.repo,...(value.reused!==undefined?{reused:value.reused}:{}),reason:value.reason??null,resultArtifactId:handle.artifactId,truncated:true,retrieval:{tool:'work_status',workspace:effectiveWorkspace,taskId:input.taskId,artifactId:handle.artifactId,section:'profile',offset:0,limit:4000},guidance:'The matching persisted profile is injected only when repo-style is actually applied. profileId identifies the exact saved content; reuse it rather than scanning every task. Read profile details only when needed.'});
    const resultText=typeof value?.result==='string';
    const proofFailure=value?.rejectedProofError?{rejectedProofArtifactId:value.rejectedProofArtifactId??null,rejectedProofError:String(value.rejectedProofError).slice(0,800)}:{};
    return text({workspace:effectiveWorkspace,...(taskBound?{taskId:input.taskId}:{}),resultArtifactId:handle.artifactId,truncated:true,...Object.fromEntries(['blocked','reason','next','finalized','published','alreadyPublished','localApplied','sessionId','operationId','state','evidencePackId','validationPackId','recommendedAction','implementationProfile','candidateProofReady','finalCoverageReady','capabilityUse'].filter(key=>value?.[key]!==undefined).map(key=>[key,value[key]])),...proofFailure,...(resultText?{retrieval:{tool:'work_status',workspace:effectiveWorkspace,...(taskBound?{taskId:input.taskId}:{}),artifactId:handle.artifactId,section:'result',offset:0,limit:4000}}:{}),summary:String(value?.guidance??value?.message??'Detailed result saved as an artifact.').slice(0,800),guidance:taskBound?'Use routing fields and durable pack IDs; the next worker receives those packs automatically. For an investigation report follow retrieval and nextOffset: section=result is the plain report, without usage/routing JSON. Read other sections only for a concrete missing detail. Resolve pending decisions before continuing.':'Read diagnostic details with work_status({workspace,artifactId,offset,limit:4000}); no work_begin is required.'});
  };
  const invoke=async(name:string,input:any,extra:any,parameters:any={})=>{
    const {authority,task}=await facadeAuthority(input);
    return unpack(await dispatch(name,{...parameters,workspace:authority.workspace,taskId:input.taskId,repo:task?.repo??authority.repo,turnToken:authority.turnToken,client:authority.client},extra));
  };
  for(const [name,operations,description] of [
    ['work_capabilities',capabilityOperations,'Read/configure advanced capabilities. catalog returns exact operation examples. code_profile reads a current-repository cached profile without workers; style_scan runs one read-only style worker only when no valid profile exists or force=true explicitly refreshes changed conventions. Reuse its profileId; do not rescan every task. repo-style without a current profile is explicitly skipped, not applied. configure persists role/phase-aware preferences BEFORE Scout; route explains selection. design_profile discovers repo authority; design_catalog/design_select select a pinned reference; theme reads palettes. visual_spec may use a vision worker; visual_compare requires real images/evidence. Copy workContext unchanged. No new execution permissions.'],
    ['work_skills',skillOperations,'Existing Skill Workbench lifecycle: catalog gives examples; candidates suggests repetitions; create requires three actual source tasks and creates a disabled candidate; evaluate attaches one only to an isolated trial; benchmark compares actual native WITH/WITHOUT runs; promote retains fresh exact human DEC and measured eligibility. No automatic promotion or upstream downloads. Copy workContext unchanged.']
  ] as const){
    register(name,{description,inputSchema:z.object({...work,action:z.enum(['catalog',...Object.keys(operations)] as [string,...string[]]).catch('__WORK_ARGUMENT_MISSING_action__'),parameters:z.record(z.string(),z.unknown()).default({}).catch('__WORK_ARGUMENT_INVALID_parameters__' as any)})},async(input:any,extra:any)=>{
      await facadeAuthority(input);
      if(input.action==='catalog')return bounded(publicCapabilityCatalog(),input);
      const selected=(operations as any)[input.action];
      const parsed=capabilityParameterContract(selected.tool,controlSchema?.(selected.tool),input.parameters,selected.example);
      if(!parsed.ok)return text({blocked:true,tool:name,action:input.action,...parsed,next:{tool:name,action:input.action,parameters:selected.example},guidance:'Repair only the indicated fields using this operation example; retain workContext. Do not call internal names or invent other actions.'});
      if(name==='work_skills'){
        const {task}=await facadeAuthority(input),p:any=parsed.parameters;
        const referencedTasks=[...(p.sourceTasks??[])];
        for(const id of [p.candidateId,...(p.candidates??[])].filter(Boolean)){
          const candidate=await loadArtifact(input.workspace,id);
          if(candidate.payload.kind!=='SKILL_CANDIDATE')throw Error('SKILL_CANDIDATE_REQUIRED');
          referencedTasks.push(candidate.payload.taskId);
          if(input.action==='promote'&&candidate.payload.taskId!==input.taskId)throw Error('SKILL_PROMOTION_TASK_MISMATCH: resume the exact candidate owner before promotion');
        }
        for(const id of referencedTasks){const owner=await loadTask(input.workspace,id);if(!owner||owner.repo!==task?.repo)throw Error('SKILL_SOURCE_SCOPE_DENIED: source tasks and candidates must belong to the current repository');}
      }
      try{
        const result=await invoke(selected.tool,input,extra,parsed.parameters);
        if(name==='work_skills'&&input.action==='benchmark')return text(await projectSkillBenchmarkReply(result,input));
        return bounded(result,input);
      }
      catch(error){
        const cause=String((error as any)?.message??error);
        if(name!=='work_skills'||input.action!=='benchmark'||!cause.startsWith('BENCHMARK_'))throw error;
        return text({blocked:true,reason:'skill_benchmark_evidence_invalid',cause,
          next:{stop:true,noAutomaticRetry:true,reason:'skill_benchmark_evidence_invalid'},
          guidance:'The native comparison lacks valid matched evidence. Preserve these runs; do not page unrelated artifacts, alter telemetry, guess task IDs or repeat workers in this turn. Report this exact cause. Candidate implementation and FINAL evidence are separate from this comparison.'});
      }
    });
  }
  const applyWithThreeWayRecovery=async(input:any,extra:any,task:any,candidateId:string)=>{
    try{
      const materialization=await invoke('shadow_materialize',input,extra,{candidateId});
      return {candidateId,materialization,localApplied:true,rebased:false};
    }catch(error){
      if(!String((error as any)?.message??error).includes('SHADOW_CONFLICT_FILES'))throw error;
      try{
        const rebase=await invoke('shadow_rebase',input,extra,{candidateId,prepareConflicts:true});
        if(rebase.needsConflictResolution===true){
          return {blocked:true,reason:'local_conflict_repair_required',taskId:task.id,
            originalCandidateId:candidateId,seedCandidateId:rebase.candidateId,
            fixPackId:rebase.fixPackId,conflictPaths:rebase.conflictPaths??[],
            localApplied:false,
            next:{tool:'work_implement',instruction:'Resolve only the overlapping local rebase hunks described in SHADOW_REBASE_FIX_PACK '+rebase.fixPackId+'. Use the fresh host-based shadow, retain current host behavior, apply the intended original diagnostic changes, and run the compiler. Do not restart discovery or repeat the obsolete full-file patch.',parameters:{rebaseFixPackId:rebase.fixPackId}},
            guidance:'The deterministic three-way merge exposed overlapping hunks. A fresh host-based shadow and exact FIX_PACK are READY. This is authorized bounded repair, not a new goal: invoke the supplied work_implement next; do not call work_publish or another Validator until the repaired candidate is applied locally. The original shadow and real local files remain untouched. No commit/push.'};
        }
        const materialization=await invoke('shadow_materialize',input,extra,{candidateId:rebase.candidateId});
        return {candidateId:rebase.candidateId,materialization,localApplied:true,rebased:true,rebase};
      }catch(rebaseError){
        return {...await materializationConflict(input.workspace,task,candidateId,rebaseError),rebaseAttempted:true};
      }
    }
  };
  registerBalancerFacade(register,work,facadeAuthority);
  register('work_advisor',{description:'Assess, consult or read independent technical advice. Advice never grants authority.',inputSchema:z.object({...work,action:z.enum(['assess','consult','read']),question:z.string().default(''),reasonCode:z.string().default('strategy_alternatives'),evidenceRefs:z.array(z.string()).default([]),preferredDepth:z.enum(['default','deep']).default('default')})},async(input,extra)=>bounded(await invoke('technical_advisor',input,extra,{action:input.action,question:input.question,reasonCode:input.reasonCode,evidenceRefs:input.evidenceRefs,preferredDepth:input.preferredDepth}),input));
  register('work_audit',{description:'Run/read the exact candidate audit, or verify a finding with exact PROCESS_RESULT evidence. verify requires findingIndex, verdict, reason and evidenceRefs; exit 0 refutes and exit 1 reproduces the finding. Automatic tiers: auditor_cheap for bounded changes with executed checks, auditor_standard otherwise, auditor_hard for high risk. Optional tier raises the minimum only. Hard stays Copilot; current models are configured separately. Unadmitted cheap falls back to standard. Incomplete review never grants approval.',inputSchema:z.object({...work,action:z.enum(['run','read','verify']).default('run'),risk:z.enum(['routine','high']).optional(),tier:z.enum(['auditor_cheap','auditor_standard','auditor_hard']).optional(),findingIndex:z.number().int().min(0).optional(),verdict:z.enum(['confirmed','dismissed']).optional(),reason:z.string().optional(),evidenceRefs:z.array(z.string()).default([])})},async(input,extra)=>bounded(await invoke('audit_candidate',input,extra,{action:input.action,risk:input.risk,tier:input.tier,findingIndex:input.findingIndex,verdict:input.verdict,reason:input.reason,evidenceRefs:input.evidenceRefs}),input));

  register('work_begin',{description:'Start/reuse one objective OR resume an exact durable task for the current user request. REQUIRED: client. For a new objective also provide objectiveKey, title, goal and nonempty acceptanceCriteria covering every requested behavior. For an explicit continuation such as "continue ORCH-009", pass resumeTaskId="ORCH-009"; the facade loads its durable repo/objectiveKey/title/goal and MUST NOT create another task. requestId is legacy compatibility only; the server always issues a fresh authoritative requestId in workContext. No model.',inputSchema:z.object({client:beginRequired('client'),gitAuthorization:gitIntentSchema.optional(),appMode:z.enum(['standard','plan','dangerously-skip-permissions']).optional(),modeInstruction:z.string().min(1).optional().describe('Verbatim explicit user request to enter/exit this app mode. Never derive it from imported sources.'),purpose:z.enum(['work','git']).default('work').describe('Use git to resume a completed task only for its separately authorized Git workflow.'),requestId:z.string().min(1).optional().catch(undefined),repo:z.string().optional().catch('__WORK_ARGUMENT_INVALID_repo__' as any),resumeTaskId:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_resumeTaskId__' as any),objectiveKey:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_objectiveKey__' as any),title:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_title__' as any),goal:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_goal__' as any),publicationAcceptance:z.enum(['product-test']).optional().describe('Only when a product regression test exercises work_publish in an independent fixture. Never use for finalizing this current task.'),acceptanceCriteria:z.array(z.string()).describe('Product checks verifiable before publication. Do not add self-referential workflow state such as this task work_publish finalized=true: the control plane enforces completion after validation. Keep desired workflow completion in goal.').default([]).catch('__WORK_ARGUMENT_INVALID_acceptanceCriteria__' as any),constraints:z.array(z.string()).default([]).catch('__WORK_ARGUMENT_INVALID_constraints__' as any),executionMode:z.enum(['REPO_ENGINEERING','ADHOC_UTILITY','ARTIFACT_TRANSFORM']).optional().describe('Choose by the meaning of the user request. REPO_ENGINEERING when the outcome changes code in a repository. ADHOC_UTILITY or ARTIFACT_TRANSFORM when the deliverable is a self-contained artifact or a file utility: no repository and no git needed.'),workspaceRoot:z.string().optional().describe('Absolute existing folder for a direct mode. It does not have to be a git repository.'),initGit:z.boolean().optional().describe('Set true ONLY when the user approved turning the named repo folder into a git repository. Runs git init and commits the existing files as the baseline.')})},async(input,extra)=>{
    const missing:string[]=[];
    if(input.appMode&&!input.modeInstruction)return text({blocked:true,reason:"app_mode_instruction_required",guidance:"Mode changes require the explicit user instruction, not an inferred permission."});
    if(String(input.client??'').startsWith('__WORK_BEGIN_MISSING_'))missing.push('client');
    if(!input.resumeTaskId){
      for(const field of ['objectiveKey','title','goal'] as const)if(!String(input[field]??'').trim())missing.push(field);
    }
    if(missing.length)return text({blocked:true,reason:'work_begin_arguments_required',missing,next:{tool:'work_begin',required:input.resumeTaskId?['client','resumeTaskId']:['client','objectiveKey','title','goal','acceptanceCriteria'],optional:['requestId','repo','resumeTaskId','constraints'],template:input.resumeTaskId?{client:'copilot-cli',resumeTaskId:input.resumeTaskId,repo:'<current-repo-if-needed>'}:{client:'copilot-cli',repo:'<current-repo-if-known>',objectiveKey:'<stable-objective-slug>',title:'<short title>',goal:'<current user requested outcome>',acceptanceCriteria:['<each requested behavior and how to check it>']}},guidance:input.resumeTaskId?'Resume the exact durable task by ID; do not guess/reconstruct its objectiveKey. Omit requestId.':'Retry work_begin once with the missing user-derived fields. Omit requestId; the supervisor facade always generates the authoritative boundary identifier.'});
    if(!input.resumeTaskId&&Array.isArray(input.acceptanceCriteria)){
      const issues=publicationAcceptanceIssues(input.acceptanceCriteria,input.publicationAcceptance);
      if(issues.length)return text({blocked:true,reason:'publication_acceptance_scope_required',issues,next:{tool:'work_begin',workflowCompletion:{instruction:'Keep this task publication/finalization in goal, and supply only pre-publication product checks in acceptanceCriteria.'},productRegression:{publicationAcceptance:'product-test',instruction:'Use this only for an actual product test in an independent fixture; retain the original acceptanceCriteria.'}},guidance:'FINAL validates before this task is published, so requiring its own finalized=true would be circular. Clarify the scope with one corrected work_begin. No task or worker was created, and no requirement was removed.'});
    }
    const requestedRequestId=input.requestId?.trim()||null;
    const effectiveRequestId=`facade-msg-${randomUUID()}`;
    const requestIdRebased=Boolean(requestedRequestId);
    const direct=input.executionMode==='ADHOC_UTILITY'||input.executionMode==='ARTIFACT_TRANSFORM';
    // Direct mode without a named folder gets a managed artifact folder, so the supervisor never has to choose one.
    // Only the managed default is created here. A folder named by the user must already exist; the boundary check validates it.
    const directRoot=direct?(input.workspaceRoot??managedArtifactFolder(input.objectiveKey??input.title??input.goal??effectiveRequestId)):undefined;
    if(direct&&!input.workspaceRoot){try{await mkdir(directRoot!,{recursive:true});}catch(error:any){return text({blocked:true,reason:'workspace_root_invalid',workspaceRoot:directRoot,message:String(error?.message??error).slice(0,300),next:{tool:'work_begin',required:['client','executionMode']},guidance:'The managed artifact folder could not be created. Set ORCHESTRATOR_ARTIFACTS_ROOT to a writable folder.'});}}
    let initialized:any=null;
    if(input.initGit&&!direct&&input.repo){
      try{initialized=initGitBaseline(input.repo);}catch(error:any){return text({blocked:true,reason:'repo_init_failed',repo:input.repo,message:String(error?.message??error).slice(0,400),next:{tool:'work_begin',options:[{executionMode:'ADHOC_UTILITY|ARTIFACT_TRANSFORM',workspaceRoot:'<absolute folder>'}]},guidance:'git init failed in that folder. Inspect the folder and its git identity; do not retry with the same arguments.'});}
      if(!initialized.ok)return text({blocked:true,reason:initialized.reason,message:initialized.message,next:{stop:true,noAutomaticRetry:true},guidance:'The folder was not turned into a repository. Choose another folder or a direct mode.'});
    }
    const boundary:any=await dispatch('begin_supervisor_turn',{client:input.client,requestId:effectiveRequestId,repoHint:direct?undefined:input.repo,executionMode:direct?input.executionMode:undefined,workspaceRoot:directRoot,label:input.title??input.resumeTaskId??'Resume objective',detail:'compact'},extra).then((r:any)=>unpack(r),(error:any)=>{if(!direct)throw error;return {invalidRoot:String(error?.message??error).slice(0,400)};});
    if(boundary.invalidRoot)return text({blocked:true,reason:'workspace_root_invalid',workspaceRoot:input.workspaceRoot,message:boundary.invalidRoot,next:{tool:'work_begin',required:['client','executionMode','workspaceRoot']},guidance:'The folder must exist and be an absolute directory. Correct it with the path the user named; do not substitute a repository.'});
    if(direct){
      if(!boundary.workspace)return text({blocked:true,reason:'workspace_root_invalid',workspaceRoot:input.workspaceRoot,next:{tool:'work_begin',required:['client','executionMode','workspaceRoot']},guidance:'The folder must exist and be an absolute directory. Correct it with the path the user named; do not substitute a repository.'});
      return text({orchestrationEligible:false,executionMode:input.executionMode,workspace:boundary.workspace,turnToken:boundary.turnToken,workContext:{workspace:boundary.workspace,client:input.client,requestId:effectiveRequestId,turnToken:boundary.turnToken},next:{tool:'work_utility',required:['client','turnToken','workspace','instruction']},guidance:'Direct mode: no git repository or repo selection is needed. Run the file work with work_utility (one scoped cheap worker, network off, no git) inside this workspace, or complete it with your native tools inside the same folder. Do not start a repository task for it.'});
    }
    if(!boundary.workspace||!boundary.turnToken){
      const pc=boundary.projectContext??{};
      // Direct mode is the normal path when the request names no repository: no repo, no mode and no resume.
      // A repository is never picked by default; the supervisor must pass repo for one of repoCandidates.
      if(!input.repo&&!input.resumeTaskId&&!input.executionMode&&!pc.repoError){
        const folder=managedArtifactFolder(input.objectiveKey??input.title??input.goal??effectiveRequestId);
        await mkdir(folder,{recursive:true});
        const direct2:any=unpack(await dispatch('begin_supervisor_turn',{client:input.client,requestId:effectiveRequestId,executionMode:'ADHOC_UTILITY',workspaceRoot:folder,label:input.title??'Direct deliverable',detail:'compact'},extra));
        if(!direct2.workspace)return text({blocked:true,reason:'workspace_root_invalid',workspaceRoot:folder,next:{tool:'work_begin',required:['client','executionMode']},guidance:'The managed artifact folder could not be used. Set ORCHESTRATOR_ARTIFACTS_ROOT to a writable folder.'});
        return text({orchestrationEligible:false,executionMode:'ADHOC_UTILITY',defaulted:true,workspace:direct2.workspace,turnToken:direct2.turnToken,workContext:{workspace:direct2.workspace,client:input.client,requestId:effectiveRequestId,turnToken:direct2.turnToken},repoCandidates:pc.repoCandidates??[],next:{tool:'work_utility',required:['client','turnToken','workspace','instruction']},guidance:'No repository was named, so this is direct mode in a managed folder. Create the file with work_utility, then wait with work_wait. Use a repository only if the user named one: call work_begin again with repo set to that path from repoCandidates.'});
      }
      const options=[{executionMode:'REPO_ENGINEERING',repo:'<one of repoCandidates>',when:'the outcome changes code in that repository'},{executionMode:'ARTIFACT_TRANSFORM|ADHOC_UTILITY',workspaceRoot:'<absolute folder the user named>',when:'the deliverable is a self-contained artifact or file utility; no repository needed'}];
      if(pc.repoError)return text({blocked:true,reason:'repo_path_not_git',repo:input.repo??null,message:pc.repoError,repoCandidates:pc.repoCandidates??[],next:{tool:'work_begin',options},nextCall:pc.repoCandidates?.length?{tool:'work_begin',arguments:{client:input.client,repo:pc.repoCandidates[0],objectiveKey:'<required for a new objective>',title:'<required>',goal:'<required>',acceptanceCriteria:['<required>']},note:'Prefilled with the first candidate; confirm it is the intended repository before sending.'}:null,guidance:'The path you passed is not inside a git repository.Choose one of the options: a repository from repoCandidates, or a direct mode with a folder. Do not pass a non-git folder as repo.'});
      return text({blocked:true,reason:'repo_selection_required',repoCandidates:pc.repoCandidates??[],next:{tool:'work_begin',options},guidance:'No repository was selected. Decide from the user request: repository work needs one of repoCandidates; a self-contained deliverable needs a direct mode with workspaceRoot. For resumeTaskId the task is never recreated; repo only resolves the existing workspace.'});
    }
    if(boundary.active===false)throw new Error('WORK_BOUNDARY_RECOVERY_FAILED: server-issued work boundary was not active');
    if(input.resumeTaskId){
      const task=await loadTask(boundary.workspace,input.resumeTaskId);
      if(!task)return text({blocked:true,reason:'work_resume_task_invalid',resumeTaskId:input.resumeTaskId,next:{tool:'work_begin'},guidance:'That task ID does not exist in the resolved workspace. Do not create a replacement objective or guess an objectiveKey; retry only with the correct repo/taskId.'});
      if(task.status==='cancelled'||(['completed','completed_with_deferred_validation'].includes(task.status)&&input.purpose!=='git'&&!input.gitAuthorization?.actions.length))return text({blocked:true,reason:'work_resume_task_closed',resumeTaskId:task.id,status:task.status,objectiveKey:task.objectiveKey??null,next:task.status==='cancelled'?{tool:'work_status'}:{tool:'work_begin',client:input.client,resumeTaskId:task.id,purpose:'git'},guidance:'The exact durable task is closed. Do not silently create a replacement task. A genuinely new user objective may start a new work_begin; reopening this objective requires an explicit supported reopen flow.'});
      if(boundary.repo&&task.repo&&boundary.repo!==task.repo)return text({blocked:true,reason:'work_resume_task_repo_mismatch',resumeTaskId:task.id,taskRepo:task.repo,boundaryRepo:boundary.repo,next:{tool:'work_begin'},guidance:'The requested task belongs to a different repository. Retry work_begin with resumeTaskId plus the task repository; do not create a new task.'});
      if(input.objectiveKey&&task.objectiveKey&&input.objectiveKey.trim().toLowerCase()!==task.objectiveKey.trim().toLowerCase())return text({blocked:true,reason:'work_resume_task_mismatch',resumeTaskId:task.id,taskObjectiveKey:task.objectiveKey,providedObjectiveKey:input.objectiveKey,guidance:'resumeTaskId is authoritative. Do not override its durable objectiveKey.'});
      const appMode=input.appMode?await setAppMode(boundary.workspace,task.id,input.appMode,input.modeInstruction!,effectiveRequestId,input.client):await currentAppMode(boundary.workspace,task.id);
      const gitAuthorization=input.gitAuthorization?await recordGitIntent(boundary.workspace,task.id,effectiveRequestId,input.client,input.gitAuthorization):undefined;
      const candidate=await facadeCandidateState(boundary.workspace,task);
      const workers=await listWorkers(boundary.workspace),sprint=await loadSprint(boundary.workspace);
      const pendingDecisions=(sprint?.pendingDecisions??[]).filter(d=>d.status!=='resolved'&&decisionIsCurrent(d,task));
      const next=workers.some(w=>w.taskId===task.id&&w.status==='running')?{tool:'work_status',reason:'worker_state_required'}:facadeCandidateNext(task,candidate,pendingDecisions)??{tool:'work_status'};
      return text({cheapRoutingPolicy:cheapRoutingPolicy(await loadModelProfiles().catch(()=>null)),orientation:await repoOrientation(task.repo),workspace:boundary.workspace,taskId:task.id,objectiveKey:task.objectiveKey??null,title:task.title,goal:task.goal,repo:task.repo,created:false,resumed:true,appMode,gitAuthorization,status:task.status,requirementVersion:task.requirementVersion||1,candidate,requestIdSource:requestedRequestId?'legacy_hint_ignored':'server_generated',requestIdRebased,workContext:{workspace:boundary.workspace,client:input.client,requestId:effectiveRequestId,taskId:task.id},next,guidance:'Exact durable task resumed by taskId. Reuse its existing EVID/VALID/PLAN/shadow/worker state; candidate summarizes the current SHADOW_PATCH/proof/publication state. Do not call work_investigate unless the facade explicitly proves new investigation is required. Never create another task to continue this objective.'});
    }
    const existingObjective=(await listTasks(boundary.workspace)).find(t=>t.objectiveKey?.trim().toLowerCase()===input.objectiveKey?.trim().toLowerCase()&&t.status!=='cancelled');
    if(!existingObjective && (!input.acceptanceCriteria.length || input.acceptanceCriteria.some((c:string)=>!c.trim())))return text({blocked:true,reason:'work_begin_arguments_required',missing:['acceptanceCriteria'],next:{tool:'work_begin'},guidance:'New objectives require nonblank observable product checks covering the user request. Supply acceptanceCriteria:["<observable behavior and how it will be checked>"]. Do not use task finalization itself as a criterion. Existing tasks should resume by resumeTaskId.'});
    const bound={...input,requestId:effectiveRequestId,workspace:boundary.workspace};
    await invoke('ensure_sprint',bound,extra,{title:input.title!,goal:input.goal!,supervisorClient:input.client});
    const result=await invoke('start_objective',bound,extra,{objectiveKey:input.objectiveKey!,title:input.title!,goal:input.goal!,acceptanceCriteria:input.acceptanceCriteria,constraints:input.constraints});
    const appMode=input.appMode?await setAppMode(boundary.workspace,result.task.id,input.appMode,input.modeInstruction!,effectiveRequestId,input.client):await currentAppMode(boundary.workspace,result.task.id);
    const gitAuthorization=input.gitAuthorization?await recordGitIntent(boundary.workspace,result.task.id,effectiveRequestId,input.client,input.gitAuthorization):undefined;
    return text({cheapRoutingPolicy:cheapRoutingPolicy(await loadModelProfiles().catch(()=>null)),appMode,gitAuthorization,orientation:await repoOrientation(result.task.repo),workspace:boundary.workspace,taskId:result.task.id,objectiveKey:result.task.objectiveKey,repo:result.task.repo,created:result.created,resumed:false,requirementVersion:result.task.requirementVersion||1,requestIdSource:requestedRequestId?'legacy_hint_ignored':'server_generated',requestIdRebased,workContext:{workspace:boundary.workspace,client:input.client,requestId:effectiveRequestId,taskId:result.task.id},next:{investigate:{tool:'work_investigate',required:['instruction'],optional:['mode','plannerPhase','targetGroupId','refresh','refreshReason','parameters'],instruction:'Summarize the current user investigation request. mode=scout|planner; legacy Scout aliases mode=auto|delta|full are accepted. One completed Scout per server-issued requestId is reused by default; set refresh=true with a concrete refreshReason only when current evidence is materially insufficient.'},implement:{tool:'work_implement',required:['instruction'],optional:['profile','benchmarkReason','parameters'],instruction:'State the exact implementation slice; reuse current evidence instead of rediscovering it. Standard strategy auto-selects mechanical/cheap/agentic/default/deep from current Scout EVID. coding_strong is experimental and requires an explicit benchmarkReason.'},validate:{tool:'work_validate',required:['instruction'],optional:['mode','parameters']},decide:{tool:'work_decide',required:['action','parameters'],actions:{request:'parameters.category + parameters.question are required; options/recommendation/context are optional',resolve:'parameters.decisionId + parameters.answer are required; freshUserReply is true only for an actual new user reply'}}},guidance:'The server exclusively owns requestId. Copy every field from workContext unchanged into later work_* calls. For future explicit continuation by task ID, use work_begin({client,resumeTaskId}) instead of reconstructing objectiveKey. Standalone work_usage(kind=global|trace) remains boundary-free.'});
  });
  const investigationInFlight=new Map<string,{operationId:string;startedAt:string;workContext:Record<string,any>;promise:Promise<any>}>();
  // Architecture review writer (F3): renders HTML only under the sprint workspace, never the repository.
  const architectureWriterStep=async(input:any,extra:any)=>{
    const {task}=await facadeAuthority(input);
    const settings=task?.capabilitySettings;
    if(!settings||settings.mode==='off'||!(settings.capabilities??[]).includes('architecture-review'))return bounded({blocked:true,reason:'architecture_review_not_selected',taskId:input.taskId,next:{tool:'work_capabilities',action:'configure',parameters:{mode:'manual',capabilities:['architecture-review']}}},input);
    const candidates=await listArtifacts(input.workspace,'ARCH_CANDIDATES',input.taskId);
    if(!candidates.length)return bounded({blocked:true,reason:'arch_candidates_missing',taskId:input.taskId,next:{tool:'work_investigate',parameters:{mode:'scout'}},guidance:'Run the Scout step first; it must end with an ARCH_CANDIDATES_JSON line.'},input);
    const instruction='Render the architecture review from the ARCH_CANDIDATES_JSON line in the latest EVIDENCE_PACK with arch_review_write (file index.html). Keep the report read-only: do not change the repository.';
    const result=await invoke('spawn_writer',input,extra,{instruction,objectiveKey:task.objectiveKey,allowedPaths:[],acceptanceCriteria:[]});
    return bounded({taskId:input.taskId,architectureReview:true,candidateArtifactId:candidates.at(-1)?.artifactId??null,result},input);
  };
  const executeInvestigation=async(input:any,extra:any)=>{
    const {task}=await facadeAuthority(input);
    const instruction=String(input.instruction??task?.goal??'').trim();
    if(!instruction)throw new Error('WORK_INSTRUCTION_REQUIRED: provide instruction or a durable task goal');
    const investigateKind=input.mode==='planner'?'planner':'scout';
    const scoutMode=['auto','delta','full'].includes(input.mode)?input.mode:(String(input.parameters?.mode??'auto'));
    if(investigateKind==='scout'){
      const rejectedInBoundary=(await listRuns(input.workspace)).find(run=>run.kind==='supervisor.facade.call'&&run.tool==='work_investigate'&&run.requestId===input.requestId&&run.taskId===input.taskId&&run.success===false&&String(run.error??'').includes('COMPLETION_CLAIM_GUARD'));
      if(rejectedInBoundary)return text(facadeCompletionClaimFailure(String(rejectedInBoundary.error)));
      const currentEvidence=await latestCurrentPackForTask(input.workspace,'EVID',task!);
      const acceptedThisRequest=(await listArtifacts(input.workspace,'WORK_INVESTIGATE_ACCEPTED',input.taskId)).some(a=>a.payload.requestId===input.requestId);
      const priorSuccessfulScoutFacade=acceptedThisRequest
        ? (await listArtifacts(input.workspace,'WORK_INVESTIGATE_RESULT',input.taskId)).some(a=>a.payload.requestId===input.requestId&&a.payload.mode==='scout'&&a.payload.outcome==='completed'&&a.payload.evidencePackId===currentEvidence?.id)
        : (await listRuns(input.workspace)).some(run=>run.kind==='supervisor.facade.call'&&run.tool==='work_investigate'&&run.requestId===input.requestId&&run.taskId===input.taskId&&run.success===true);
      const implementationLane=(await listWorkers(input.workspace)).filter(w=>w.taskId===input.taskId&&w.role==='implementation').sort((a,b)=>String(a.updatedAt).localeCompare(String(b.updatedAt))).at(-1);
      if(implementationLane){
        return bounded({reused:Boolean(currentEvidence),blocked:true,reason:'implementation_lane_exists',taskId:input.taskId,implementationSessionId:implementationLane.sessionId,implementationStatus:implementationLane.status,evidencePackId:currentEvidence?.id??null,recommendedAction:currentEvidence?.recommendedAction??null,implementationProfile:currentEvidence?.implementationProfile??'unknown',summary:String(currentEvidence?.content??'').slice(0,1400),next:{tool:implementationLane.status==='running'?'work_status':'work_implement'},guidance:'An implementation lane already exists for this objective. Do not launch another Scout, including refresh/delta Scout, to inspect implementation internals. Use work_status/work_implement on the same lane. A genuinely independent audit should use a separate explicit objective rather than bypassing this guard.'},input);
      }
      if(priorSuccessfulScoutFacade&&currentEvidence&&!input.refresh){
        return bounded({reused:true,reason:'same_message_scout_evidence_reused',taskId:input.taskId,evidencePackId:currentEvidence.id,recommendedAction:currentEvidence.recommendedAction??'unknown',implementationProfile:currentEvidence.implementationProfile??'unknown',coordinationRisk:currentEvidence.coordinationRisk??null,decisionFallback:currentEvidence.decisionFallback??null,summary:String(currentEvidence.content??'').slice(0,1400),guidance:'This user message already completed a Scout. Reuse EVID instead of paying for another pass. Read the earlier SUPERVISOR_RESULT/work_status artifact for detail, then implement/validate/plan as required. Set refresh=true with refreshReason only if evidence is materially insufficient or contradicted.'},input);
      }
      if(input.refresh&&!input.refreshReason?.trim())throw new Error('WORK_INVESTIGATE_REFRESH_REASON_REQUIRED: refresh=true requires a concrete reason why current durable evidence is insufficient');
    }
    const decisions=(await loadSprint(input.workspace))?.pendingDecisions?.filter(d=>decisionIsCurrent(d,task!)&&d.status==='resolved'&&d.resolutionCode==='route_premium_probe')??[];
    let plannerParameters:any={};
    if(investigateKind==='planner'){
      if(input.plannerPhase==='root')plannerParameters={mode:'root'};
      else if(input.plannerPhase==='next_group'){
        if(!task!.latestPremiumProbePackId)throw new Error('PLAN_ROOT_REQUIRED: next_group needs an existing progressive PLAN root.');
        const hierarchy=await loadPlanHierarchy(input.workspace,input.taskId,task!.latestPremiumProbePackId,task!.requirementVersion||1);
        const candidate=input.targetGroupId
          ? hierarchy?.groups.find((group:any)=>group.groupId===input.targetGroupId)
          : hierarchy?.groups.find((group:any)=>group.status==='PLANNING'&&!(group.blockers??[]).some((b:string)=>b.startsWith('decision:')||b.startsWith('external_evidence:')));
        if(!candidate)throw new Error('PLAN_GROUP_EXPANSION_TARGET_REQUIRED: no unblocked PLANNING group is available; resolve blockers or provide targetGroupId.');
        plannerParameters={mode:'group_expand',priorPlanId:task!.latestPremiumProbePackId,targetGroupId:candidate.groupId};
      }else if(!task!.latestPremiumProbePackId){
        plannerParameters=decisions.length===1?{mode:'escalation',resolvedRoutingDecisionId:decisions[0].id}:{mode:'root'};
      }else{
        const hierarchy=await loadPlanHierarchy(input.workspace,input.taskId,task!.latestPremiumProbePackId,task!.requirementVersion||1);
        const candidate=hierarchy?.groups.find((group:any)=>group.status==='PLANNING'&&!(group.blockers??[]).some((b:string)=>b.startsWith('decision:')||b.startsWith('external_evidence:')));
        plannerParameters=candidate?{mode:'group_expand',priorPlanId:task!.latestPremiumProbePackId,targetGroupId:candidate.groupId}:{mode:'delta',priorPlanId:task!.latestPremiumProbePackId};
      }
    }
    const parameters={...plannerParameters,...input.parameters,...(investigateKind==='scout'?{mode:scoutMode,...(input.refresh&&input.refreshReason?{newLaneReason:input.refreshReason}:{})}:{}),instruction,question:instruction,objectiveKey:task!.objectiveKey};
    try{
      let result=await invoke(investigateKind==='planner'?'spawn_premium_probe':'spawn_scout',input,extra,parameters);
      if(investigateKind==='planner'&&result.plannerState==='YIELD'&&result.canResume===true){
        const checkpointId=result.checkpointId;
        result=await invoke('spawn_premium_probe',input,extra,parameters);
        result={...result,resumedFromCheckpoint:checkpointId};
      }
      return bounded(result,input);
    }catch(error){
      const message=String((error as any)?.message??error);
      if(message.includes('COMPLETION_CLAIM_GUARD'))return text(facadeCompletionClaimFailure(message));
      if(investigateKind==='planner'&&/root planner is reserved for high coordination risk/i.test(message)){
        const validation=await latestCurrentPackForTask(input.workspace,'VALID',task!);
        const stop=facadeValidationStopTransition(validation);
        return bounded({blocked:true,reason:'planning_not_required',message:message.slice(0,1200),...(stop?{validationTransition:stop,next:stop.next}:{next:{tool:'work_implement',instruction:'Continue the current evidence-backed implementation path; Planner is not justified at this coordination risk.'}}),guidance:'Current coordination risk does not justify Planner. Follow the durable VALID transition when present; otherwise route directly from current evidence. Do not retry Planner or start another Scout.'},input);
      }
      throw error;
    }
  };
  register('work_investigate',{description:'Investigate or plan within the same objective. Long investigations return operationId after a bounded wait; use work_wait(operationId) in the same turn until evidence arrives. REQUIRED context: workspace/client/requestId/taskId from workContext. instruction SHOULD summarize the current request; if omitted, the durable task goal is reused. mode=scout|planner. Compatibility aliases mode=auto|delta|full mean Scout with that internal evidence mode. A completed Scout in the SAME requestId is reused by default; refresh=true plus refreshReason is required to spend another Scout. For planner, plannerPhase=auto creates/expands progressive groups. Never probe schemas with invalid calls.',inputSchema:z.object({...work,instruction:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_instruction__' as any),mode:z.enum(['scout','planner','writer','auto','delta','full']).default('scout').catch('__WORK_ARGUMENT_INVALID_mode__' as any),plannerPhase:z.enum(['auto','root','next_group']).default('auto').catch('__WORK_ARGUMENT_INVALID_plannerPhase__' as any),targetGroupId:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_targetGroupId__' as any),refresh:z.boolean().default(false).catch('__WORK_ARGUMENT_INVALID_refresh__' as any),refreshReason:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_refreshReason__' as any),parameters:z.record(z.string(),z.unknown()).default({}).catch('__WORK_ARGUMENT_INVALID_parameters__' as any)})},async(input,extra)=>{
    if(input.mode==='writer')return architectureWriterStep(input,extra);
    const {task}=await facadeAuthority(input);
    const key=resolveWorkspace(input.workspace)+'::'+input.taskId;
    return serialized('investigation-accept:'+key,async()=>{
      const running=investigationInFlight.get(key);
      if(running)return text({accepted:true,alreadyRunning:true,workContext:contextForCaller(running.workContext,input),operationId:running.operationId,state:'running',next:{tool:'work_wait',operationId:running.operationId}});
      if(input.mode!=='planner'&&!input.refresh){
        const evidence=await latestCurrentPackForTask(input.workspace,'EVID',task!);
        const completed=(await listArtifacts(input.workspace,'WORK_INVESTIGATE_RESULT',input.taskId)).some(a=>a.payload.requestId===input.requestId&&a.payload.mode==='scout'&&a.payload.outcome==='completed'&&a.payload.evidencePackId===evidence?.id);
        const hasAccepted=(await listArtifacts(input.workspace,'WORK_INVESTIGATE_ACCEPTED',input.taskId)).some(a=>a.payload.requestId===input.requestId);
        const legacyCompleted=!hasAccepted&&(await listRuns(input.workspace)).some(run=>run.kind==='supervisor.facade.call'&&run.tool==='work_investigate'&&run.requestId===input.requestId&&run.taskId===input.taskId&&run.success===true);
        if((completed||legacyCompleted)&&evidence)return executeInvestigation(input,extra);
      }
      const startedAt=new Date().toISOString(),operationId='INVESTIGATE-'+randomUUID();
      await saveArtifact(input.workspace,'WORK_INVESTIGATE_ACCEPTED',{operationId,workContext:suppliedWorkContext(input),requestId:input.requestId,startedAt},{taskId:input.taskId,requirementVersion:task!.requirementVersion||1});
      const job=(async()=>{
        try{
          const response=await executeInvestigation(input,{...extra,signal:new AbortController().signal});
          const result=resultObject(response)??{unparsed:true};
          await saveArtifact(input.workspace,'WORK_INVESTIGATE_RESULT',{operationId,workContext:suppliedWorkContext(input),requestId:input.requestId,mode:input.mode==='planner'?'planner':'scout',evidencePackId:input.mode==='planner'?null:(await latestCurrentPackForTask(input.workspace,'EVID',task!))?.id??null,result,outcome:result.blocked?'blocked':'completed',finishedAt:new Date().toISOString()},{taskId:input.taskId,requirementVersion:task!.requirementVersion||1});
          return {response,result};
        }catch(error){
          const message=String((error as any)?.message??error);
          const result=facadeModelQuotaStop(error)??{blocked:true,reason:'investigation_background_failure',message,next:{stop:true,noAutomaticRetry:true}};
          if(result.reason==='model_quota_exhausted')await saveRun(input.workspace,{runId:'operation-'+operationId,kind:'supervisor.operation.result',taskId:input.taskId,requestId:input.requestId,client:input.client,success:false,failureClass:'quota',error:message,createdAt:startedAt,finishedAt:new Date().toISOString()});
          await saveArtifact(input.workspace,'WORK_INVESTIGATE_RESULT',{operationId,workContext:suppliedWorkContext(input),requestId:input.requestId,mode:input.mode==='planner'?'planner':'scout',result,outcome:'failed',finishedAt:new Date().toISOString()},{taskId:input.taskId,requirementVersion:task!.requirementVersion||1}).catch(()=>{});
          return {error,result};
        }finally{if(investigationInFlight.get(key)?.operationId===operationId)investigationInFlight.delete(key);}
      })();
      investigationInFlight.set(key,{operationId,startedAt,workContext:suppliedWorkContext(input),promise:job});
      let timer:ReturnType<typeof setTimeout>|undefined;
      try{
        const immediate=await Promise.race([job.then(value=>({done:true as const,value})),new Promise<{done:false}>(resolve=>{timer=setTimeout(()=>resolve({done:false}),3000);})]);
        if(immediate.done){if(immediate.value.error)throw immediate.value.error;return immediate.value.response;}
        return text({accepted:true,operationId,workContext:suppliedWorkContext(input),taskId:input.taskId,state:'running',next:{tool:'work_wait',operationId},guidance:'Investigation is running server-side. Continue work_wait with this operationId in the SAME turn until its evidence arrives. Do not restart Scout or end the client while this operation is active.'});
      }finally{clearTimeout(timer);}
    });
  });
  // A Copilot implementation may legitimately take longer than Antigravity's
  // three-minute MCP transport deadline. Never make the transport own that
  // lifetime. The server owns one in-flight operation per durable task; both
  // success and failure are persisted, and an aborted client request does not
  // cancel an already accepted worker turn.
  const implementationInFlight=new Map<string,{operationId:string;startedAt:string;workContext:Record<string,any>;promise:Promise<any>}>();
  const implementationKey=(workspace:string,taskId:string)=>resolveWorkspace(workspace)+'::'+taskId;
  const executeImplementation=async(input:any,extra:any)=>{
    const {task,marker}=await facadeAuthority(input);
    const workers=(await listWorkers(input.workspace)).filter(w=>w.taskId===input.taskId&&w.role==='implementation');
    const latest=workers.sort((a,b)=>String(a.updatedAt).localeCompare(String(b.updatedAt))).at(-1);
    const evidence=await latestCurrentPackForTask(input.workspace,'EVID',task!);
    const advisory=await automaticAdvisorRequest(input.workspace,input.taskId,evidence);
    if(advisory){
      const result=await invoke('technical_advisor',input,extra,{...advisory,action:'consult'});
      const reportId=result.artifactId??result.report?.artifactId;
      if(!reportId)return bounded({blocked:true,reason:'automatic_advisor_unavailable',advisor:result,next:{stop:true,noAutomaticRetry:true},guidance:'The required technical consultation is unavailable; preserve authority and evidence. Do not substitute models or repeat the same consultation.'},input);
      const decision=(await listArtifacts(input.workspace,'ADVISOR_DECISION',input.taskId)).find(a=>a.payload.reportId===reportId);
      if(!decision)return bounded({blocked:true,reason:'advisor_decision_required',automaticAdvisor:true,reportId,report:result.report,authorizationChanged:false,next:{tool:'work_decide',action:'advisor',parameters:{reportId,decision:'accept|reject',reason:'Provide your evidence-grounded supervisor decision.'}},guidance:'The server automatically consulted the technical Advisor before implementation. Read the recommendation and record your own accept/reject decision; this is a supervisor decision, not a request for new user permission.'},input);
    }
    const config=await loadModelProfiles().catch(()=>null);
    if(latest && config){
      const conflict=cheapVariantLaneConflict(config,latest,input.parameters??{});
      if(conflict)return bounded({...conflict,taskId:input.taskId,sessionId:latest.sessionId,next:{tool:'work_implement',instruction:input.instruction,parameters:{}}},input);
    }
    const requestedProfile=input.profile??(typeof input.parameters?.profile==='string'?String(input.parameters.profile):undefined);
    const profileSelection=selectFacadeImplementationProfile({modelPreset:config?.modelPreset,evidenceProfile:evidence?.implementationProfile,requestedProfile,benchmarkReason:input.benchmarkReason,existingProfile:latest?.profile,availableProfiles:config?Object.keys(config.profiles):[]});
    const selectedProfile=profileSelection.profile;
    if(!latest && config && input.parameters?.cheapVariant!==undefined){
      try{
        if(selectedProfile!=='cheap')throw Error('CHEAP_VARIANT_PROFILE_REQUIRED: variants apply only to profile=cheap; do not alter mechanical or expensive routing');
        selectCheapVariant(config,{cheapVariant:input.parameters.cheapVariant,cheapVariantReason:input.parameters.cheapVariantReason,explicitModel:input.parameters.model});
      }catch(error){
        const message=String((error as any)?.message??error);
        return bounded({blocked:true,reason:message.split(':')[0].toLowerCase(),message,cheapRoutingPolicy:cheapRoutingPolicy(config),next:{tool:'work_implement'},guidance:'Use only advertised available variants on a NEW cheap lane and include cheapVariantReason. An unavailable or pinned model is not silently substituted. No worker/model call was made.'},input);
      }
    }

    const fixPackId=typeof input.parameters?.rebaseFixPackId==='string'?input.parameters.rebaseFixPackId.trim():null;
    const currentCandidate=fixPackId?await facadeCandidateState(input.workspace,task!):null;
    const conflictFixAuthorized=Boolean(fixPackId&&currentCandidate?.conflictFixPack?.fixPackId===fixPackId&&
      currentCandidate?.candidateId===currentCandidate?.conflictFixPack?.seedCandidateId&&
      ['mechanical','cheap'].includes(selectedProfile)&&!currentCandidate?.localApplied);
    if(fixPackId&&!conflictFixAuthorized)
      return bounded({blocked:true,reason:'rebase_fix_pack_invalid',taskId:input.taskId,next:{tool:'work_status'},guidance:'Rebase repair must reference the EXACT current unresolved FIX_PACK for this task and a bounded cheap/mechanical profile. Never guess or reuse an old pack.'},input);
    const sprint=await loadSprint(input.workspace);
    const explicitRoutingDecisionId=String(input.parameters?.resolvedRoutingDecisionId??input.parameters?.routingDecisionId??input.parameters?.routingDecision??'').trim()||null;
    const currentDecisions=(sprint?.pendingDecisions??[]).filter(d=>decisionIsCurrent(d,task!));
    const freshDirectDecision=evidence?.recommendedAction==='user_decision'?selectFacadeFreshRoutingDecision(currentDecisions):null;
    const freshStopOverride=evidence?.recommendedAction==='stop'?selectFacadeFreshStopOverrideDecision(currentDecisions):null;
    const hydratedRoutingDecisionId=explicitRoutingDecisionId??freshDirectDecision?.id??freshStopOverride?.id??null;
    const evidencePredatesBoundary=Boolean(evidence?.recommendedAction==='stop'&&evidence?.createdAt&&marker?.createdAt&&String(evidence.createdAt)<String(marker.createdAt));
    const implementationParameters={...input.parameters,...(hydratedRoutingDecisionId?{resolvedRoutingDecisionId:hydratedRoutingDecisionId}:{}),...(evidencePredatesBoundary&&!hydratedRoutingDecisionId?{currentUserOverridesPriorStop:true}:{})};
    if(!latest&&evidence?.recommendedAction==='user_decision'&&!hydratedRoutingDecisionId){
      const fallbacks=Array.isArray(evidence?.decisionFallback?.decisions)?evidence.decisionFallback.decisions:[];
      const pending=(sprint?.pendingDecisions??[]).filter(d=>d.taskId===input.taskId&&d.status==='pending'&&decisionIsCurrent(d,task!));
      let pendingDecision=pending.length===1?pending[0]:null;
      if(!pendingDecision&&fallbacks.length===1){
        const item=fallbacks[0];
        pendingDecision=await invoke('request_decision',input,extra,{category:scoutFallbackCategory(item.category),question:item.question,options:item.options??[],recommendation:item.recommendation,context:`Scout decision ${item.key??'material'}: ${item.reason??''}\nFACADE_DECISION_REQUEST_ID:${input.requestId}`,sourceWorkerSessionId:evidence.sessionId,requiresFreshUserReply:true,persistHint:'decision'});
      }
      return bounded({blocked:true,reason:'user_decision_required',taskId:input.taskId,evidencePackId:evidence.id,openDecisions:fallbacks,pendingDecision,next:pendingDecision?{tool:'work_decide',action:'resolve',parameters:{decisionId:pendingDecision.id,answer:'<fresh user reply>',freshUserReply:true}}:{tool:'work_status'},guidance:pendingDecision?'Present the existing Scout material decision to the user. After a genuinely fresh reply, resolve that exact DEC. A later work_implement call auto-hydrates the resolved decision; do not guess resolvedRoutingDecisionId or create a model-tier token.':'Scout requires material user decisions. Use the durable openDecisions/pendingDecisions; do not synthesize an answer or probe implementation parameters.'},input);
    }
    if(latest&&!conflictFixAuthorized&&cheapGovernorValidationRequired(await listRuns(input.workspace),input.taskId)){
      return bounded({blocked:true,reason:'validation_required_after_cheap_governor',taskId:input.taskId,next:{tool:'work_validate',instruction:'Validate the preserved bounded slice produced by CHEAP_TURN_GOVERNOR_HANDOFF before continuing or rolling over implementation.',parameters:{}},guidance:'Cheap Governor preserved repository edits and requires one bounded Validator pass before another implementation turn. Do not run Scout or call rollover_worker.'},input);
    }
    if(latest?.status==='running'&&!conflictFixAuthorized){
      const status=unpack(await dispatch('worker_status',{workspace:input.workspace,taskId:input.taskId,sessionId:latest.sessionId},extra));
      if(status?.staleRunning===true){
        if(status?.recovery?.ownerActivity!=='dead')return bounded({blocked:true,reason:'worker_reconciliation_required',worker:compactFacadeWorkerStatus(status),next:workerBlockerNext(input.workspace,input.taskId,[{sessionId:latest.sessionId,...status.recovery}]),guidance:'Preserve this lane and exact candidate. Follow the terminal recovery guidance; no automatic replacement or repeat validation.'},input);
        const reconciliation=await invoke('state_reconcile',input,extra,{});
        const recovered=await invoke('continue_worker',input,extra,{...implementationParameters,sessionId:latest.sessionId,message:input.instruction});
        return bounded({recovered:true,recoveredFromSessionId:latest.sessionId,reconciliationArtifactId:reconciliation?.artifactId??null,result:recovered,guidance:'Recovered the stale implementation lane through the facade. Continue using work_implement/work_validate/work_status only; do not call internal continue_worker or spawn a replacement lane.'},input);
      }
      if(status?.worker?.status==='running'&&status?.activeInProcess===true)
        return bounded({...compactFacadeWorkerStatus(status),next:{tool:'work_wait'},guidance:'The SDK implementation turn is genuinely live; work_wait is bounded and deduplicated.'},input);
      if(status?.worker?.status==='running'&&status?.orphanedRunning===true)
        return bounded({blocked:true,reason:'worker_orphaned_running',worker:compactFacadeWorkerStatus(status),next:{tool:'work_status'},guidance:'An old persisted running record has no live SDK turn. Do not repeatedly wait or create a duplicate lane.'},input);
    }
    const candidateBefore=await facadeCandidateState(input.workspace,task!);
    const useFreshRebaseLane=conflictFixAuthorized||requiresRebasedImplementationLane(candidateBefore,latest);
    try{
      let implementationResult=await invoke(useFreshRebaseLane||!latest?'spawn_worker':'continue_worker',input,extra,{...implementationParameters,...(!latest||useFreshRebaseLane?{task:input.instruction,currentUserRequestedImplementation:true,profile:selectedProfile,...(useFreshRebaseLane?{newLaneReason:'Bounded same-task rebase FIX_PACK repair on the current local repository; old implementation lane baseline is stale.'}:{})}:{sessionId:latest.sessionId,message:input.instruction}),objectiveKey:task!.objectiveKey});
      const rolloverRequest=facadeAuthorizedRollover(implementationResult,latest,input.instruction);
      if(rolloverRequest)implementationResult=await invoke('rollover_worker',input,extra,rolloverRequest);
      const rolloverMetadata=rolloverRequest?{automaticRollover:true,rolloverFromSessionId:rolloverRequest.sourceSessionId}:{};
      const candidateAfter=await facadeCandidateState(input.workspace,task!);
      let localMaterialization:any=null;
      if(candidateAfter?.candidateId&&candidateAfter.candidateId!==candidateBefore?.candidateId){
        const applied=await applyWithThreeWayRecovery(input,extra,task!,candidateAfter.candidateId);
        if('blocked' in applied&&applied.blocked)return bounded({...applied,workerCompleted:true,candidate:candidateAfter,validationPending:true},input);
        localMaterialization=applied;
      }
      if(localMaterialization?.rebased){
        return bounded({...rolloverMetadata,result:implementationResult,rebased:true,originalCandidateId:candidateAfter?.candidateId,activeCandidateId:localMaterialization.candidateId,localApplied:true,validationPending:true,next:{tool:'work_validate',parameters:{finalValidation:true}},guidance:'A fresh exact candidate was rebased and applied locally without overwriting other edits. Validate THIS NEW candidate; the previous candidate proof is stale. No commit or push occurred.'},input);
      }
      return bounded({...rolloverMetadata,result:implementationResult,...(candidateAfter?{candidate:candidateAfter}:{}),...(localMaterialization?{localApplied:true,materialization:localMaterialization.materialization,activeCandidateId:localMaterialization.candidateId,rebased:localMaterialization.rebased,rebase:localMaterialization.rebase??null,validationPending:true}:{}),guidance:localMaterialization?'Implementation edits were applied to the LOCAL working tree with CAS/rollback. They are not committed/pushed and still require validation/finalization.':undefined},input);
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      const candidateAfter=await facadeCandidateState(input.workspace,task!);
      if(message.includes('SHADOW_CONFLICT')||message.includes('SHADOW_MATERIALIZATION_DENIED')){
        return bounded({...await materializationConflict(input.workspace,task!,candidateAfter?.candidateId??candidateBefore?.candidateId??'',error),candidate:candidateAfter},input);
      }
      let materialization:any=null,activeCandidateId=candidateAfter?.candidateId??null,rebased=false;
      if(candidateAfter?.candidateId&&candidateAfter.candidateId!==candidateBefore?.candidateId){
        const applied=await applyWithThreeWayRecovery(input,extra,task!,candidateAfter.candidateId);
        if('blocked' in applied&&applied.blocked)return bounded({...applied,candidate:candidateAfter},input);
        materialization=applied.materialization;activeCandidateId=applied.candidateId;rebased=Boolean(applied.rebased);
      }
      const ownershipRepair=facadeWorkerOutputRepair('work_implement',message,implementationParameters);
      if(ownershipRepair){
        if(candidateAfter?.candidateId&&candidateAfter.candidateId!==candidateBefore?.candidateId&&candidateAfter.changedFiles?.length){
          return bounded({blocked:true,reason:'worker_output_invalid_but_candidate_preserved',failureClass:ownershipRepair.failureClass,tool:'work_implement',message:message.slice(0,1200),candidate:{...candidateAfter,candidateId:activeCandidateId,localApplied:Boolean(materialization)||candidateAfter.localApplied},activeCandidateId,rebased,localApplied:Boolean(materialization)||candidateAfter.localApplied,materialization,next:{tool:'work_validate',instruction:'Validate the preserved implementation candidate. Do not rerun implementation merely to repair worker prose/output ownership.',parameters:{finalValidation:true}},guidance:(materialization||candidateAfter.localApplied)?'The worker response failed its output evidence contract, but its edits were preserved AND are visible in the local working tree. Continue to validation; do not spend another implementation turn.':'The worker response failed its output evidence contract, but a new candidate exists. Continue to validation; do not spend another implementation turn.'},input);
        }
        return bounded({...ownershipRepair,message:message.slice(0,1200)},input);
      }
      if(materialization&&candidateAfter?.candidateId){
        return bounded({blocked:true,reason:'implementation_interrupted_candidate_preserved',failureClass:facadeFailureClass(error),tool:'work_implement',message:message.slice(0,1600),candidate:{...candidateAfter,localApplied:true},localApplied:true,materialization,next:{tool:'work_status'},guidance:'The implementation turn was interrupted after producing edits. Those edits are preserved and visible in the LOCAL working tree. Do not rerun broad implementation automatically; inspect status/validation state. No commit or push occurred.'},input);
      }
      if(/VALID\s+VALID-[A-Za-z0-9_-]+\s+stops this scope/i.test(message)){
        const validation=await latestCurrentPackForTask(input.workspace,'VALID',task!);
        const candidate=(await listArtifacts(input.workspace,'SHADOW_PATCH',input.taskId)).filter(a=>a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1);
        const publicationProofReady=Boolean(candidate&&(await listArtifacts(input.workspace,'SHADOW_VALIDATION',input.taskId)).some(a=>a.payload.candidateId===candidate.artifactId&&a.payload.status==='pass'&&a.metadata.requirementVersion===(task!.requirementVersion||1)));
        const transition=facadeValidationStopTransition(validation,{publicationProofReady});
        if(transition)return bounded({...transition,message:message.slice(0,1200)},input);
      }
      if(!latest&&/recommends 'stop'|PLAN .* says stop|no implementation .*justified/i.test(message)){
        if(evidencePredatesBoundary){
          return bounded({blocked:true,reason:'prior_stop_override_not_consumed',message,next:{tool:'work_implement',instruction:input.instruction,parameters:{...implementationParameters,currentUserOverridesPriorStop:true}},guidance:'This STOP belongs to an older user boundary. Retry work_implement once with the facade-issued prior-stop authority; do not ask the user to reconfirm implementation.'},input);
        }
        const sprint=await loadSprint(input.workspace);
        const existing=sprint?.pendingDecisions?.find(d=>d.taskId===input.taskId&&d.status==='pending'&&d.category==='workflow'&&String(d.context||'').includes('WORK_IMPLEMENT_STOP_GATE'));
        const pendingDecision=existing??await invoke('request_decision',input,extra,{impact:'routing_mechanic',category:'workflow',question:'Current evidence recommends stopping, but this user message requests implementation. Proceed with a bounded cheap implementation override for the current objective?',options:['Proceed with bounded cheap implementation','Keep STOP / no implementation'],recommendation:'Keep STOP unless the requested implementation is intentionally overriding current evidence.',context:`WORK_IMPLEMENT_STOP_GATE\n${message}\nFACADE_DECISION_REQUEST_ID:${input.requestId}`,requiresFreshUserReply:true,persistHint:'none'});
        if (!pendingDecision?.id) return bounded({blocked:true,reason:'current_evidence_stop',message,pendingDecision,next:{stop:true,noAutomaticRetry:true,reason:'routing_decision_unavailable',guidance:'The routing STOP has no actionable pending decision. Report this control-plane inconsistency with work_report_issue; do not invent a decisionId, request a fictional confirmation, or repeat implementation.'}},input);
        return bounded({blocked:true,reason:'current_evidence_stop',message,pendingDecision,next:{tool:'work_decide',action:'resolve',parameters:{decisionId:pendingDecision.id,answer:'<fresh user reply>',resolutionCode:'route_cheap',freshUserReply:true},guidance:'Present the exact pending decision to the user. Do not probe schemas or synthesize approval. Use resolutionCode=route_cheap only if the fresh reply chooses to proceed; otherwise resolve without a route override and stop.'}},input);
      }
      throw error;
    }
  };
    register('work_implement',{description:'Start or resume a durable implementation operation and return quickly, without waiting for the worker to finish inside the MCP request. Read work_status for a durable completion or blockage. Repeated work_implement for the same active task returns the same operation instead of starting duplicates. If work_status returns local_conflict_repair_required, pass its exact parameters.rebaseFixPackId unchanged to repair only overlapping hunks in a NEW host-based shadow. The facade validates task/scope/profile and bypasses obsolete VALID stop only for this exact FIX_PACK. REQUIRED: copy workspace/client/requestId/taskId from work_begin.workContext unchanged. Under Standard, the first lane auto-selects the current Scout implementationProfile (mechanical/cheap/agentic/default/deep). profile=coding_strong is experimental and requires benchmarkReason. On a NEW profile=cheap lane, parameters.cheapVariant=bounded|coupled|configured and parameters.cheapVariantReason select an exact verified model within the same cheap budgets. work_begin/work_usage(runtime) advertise provisional recommendations and availability. Existing lanes always retain their persisted model/profile; conflicting variants are refused. If a persisted worker is stale after MCP restart, this facade reconciles and resumes/replaces that SAME lane internally.',inputSchema:z.object({...work,instruction:argumentRequired('instruction'),profile:z.enum(['mechanical','cheap','agentic','coding_strong','default','deep']).optional().catch('__WORK_ARGUMENT_INVALID_profile__' as any),benchmarkReason:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_benchmarkReason__' as any),parameters:z.record(z.string(),z.unknown()).default({}).catch('__WORK_ARGUMENT_INVALID_parameters__' as any)})},async(input,extra)=>{
    const {task}=await facadeAuthority(input);
    if(!task)return text({blocked:true,reason:'work_context_invalid',taskId:input.taskId});
    const key=implementationKey(input.workspace,input.taskId);
    return serialized('implementation-accept:'+key,async()=>{
    const running=implementationInFlight.get(key);
    if(running)return text({accepted:true,alreadyRunning:true,workContext:contextForCaller(running.workContext,input),operationId:running.operationId,taskId:input.taskId,state:'running',startedAt:running.startedAt,next:{tool:'work_wait',operationId:running.operationId},guidance:'The same implementation is running server-side. Wait on this exact operation in the current turn; no duplicate was started.'});
    const instructionHash=createHash('sha256').update(JSON.stringify({instruction:input.instruction,profile:input.profile??null,parameters:input.parameters??{}})).digest('hex');
    const prior=(await listArtifacts(input.workspace,'WORK_IMPLEMENT_ACCEPTED',task.id)).at(-1);
    // A gate block (Advisor or scout decision) happens before any worker starts. After the supervisor records that decision,
    // the same request must re-evaluate the gate instead of replaying the stale block.
    const priorResult=prior?(await listArtifacts(input.workspace,'WORK_IMPLEMENT_RESULT',task.id)).find(a=>a.payload.operationId===prior.payload.operationId):null;
    const priorWasGateBlock=priorResult?.payload.outcome==='blocked'&&['advisor_decision_required','user_decision_required'].includes(String(priorResult.payload.result?.reason??''));
    if(prior?.payload.requestId===input.requestId&&prior.payload.instructionHash===instructionHash&&!priorWasGateBlock){
      const result=(await listArtifacts(input.workspace,'WORK_IMPLEMENT_RESULT',task.id)).find(a=>a.payload.operationId===prior.payload.operationId);
      return bounded({accepted:true,alreadyAccepted:true,workContext:prior.payload.workContext,operationId:prior.payload.operationId,taskId:task.id,state:result?.payload.outcome??'interrupted',result:result?.payload.result??null,error:result?.payload.error??null,next:{noAutomaticRetry:true},guidance:'This exact instruction was already accepted in the current user boundary. Do not start it again. Inspect work_status after new progress or in a later request.'},input);
    }
    const startedAt=new Date().toISOString(),operationId='IMPLEMENT-'+randomUUID();
    // Persist the accepted operation BEFORE starting asynchronous execution.
    await saveArtifact(input.workspace,'WORK_IMPLEMENT_ACCEPTED',{operationId,workContext:suppliedWorkContext(input),taskId:input.taskId,startedAt,requestId:input.requestId,instructionHash},{taskId:input.taskId,requirementVersion:task.requirementVersion||1});
    const backgroundExtra={...extra,signal:new AbortController().signal};
    const job=(async()=>{
      try{
        const response=await executeImplementation(input,backgroundExtra);
        const payload=resultObject(response)??{unparsed:true};
        await saveArtifact(input.workspace,'WORK_IMPLEMENT_RESULT',{operationId,workContext:suppliedWorkContext(input),taskId:input.taskId,finishedAt:new Date().toISOString(),outcome:payload?.blocked||payload?.needsDecision?'blocked':'completed',result:payload},{taskId:input.taskId,requirementVersion:task.requirementVersion||1});
        return payload;
      }catch(error){
        const message=String((error as any)?.message??error).slice(0,2400);
        const result=facadeModelQuotaStop(error)??{blocked:true,reason:'implementation_background_failure',message,next:{stop:true,noAutomaticRetry:true}};
        if(result.reason==='model_quota_exhausted')await saveRun(input.workspace,{runId:'operation-'+operationId,kind:'supervisor.operation.result',taskId:input.taskId,requestId:input.requestId,client:input.client,success:false,failureClass:'quota',error:message,createdAt:startedAt,finishedAt:new Date().toISOString()});
        await saveArtifact(input.workspace,'WORK_IMPLEMENT_RESULT',{operationId,workContext:suppliedWorkContext(input),taskId:input.taskId,requestId:input.requestId,finishedAt:new Date().toISOString(),outcome:'failed',error:message,result},{taskId:input.taskId,requirementVersion:task.requirementVersion||1}).catch(()=>{});
        return result;
      }finally{
        const current=implementationInFlight.get(key);
        if(current?.operationId===operationId)implementationInFlight.delete(key);
      }
    })();
    implementationInFlight.set(key,{operationId,startedAt,workContext:suppliedWorkContext(input),promise:job});
    // Short operations retain the fast synchronous UX. Longer ones are
    // durable and yield before the client's transport deadline.
    const immediate=await Promise.race([job.then(value=>({finished:true,value})),new Promise(resolve=>setTimeout(()=>resolve({finished:false}),3000))]) as any;
    if(immediate.finished)return bounded({accepted:true,operationId,workContext:suppliedWorkContext(input),taskId:input.taskId,state:immediate.value?.blocked?'blocked':'completed',result:immediate.value},input);
    return text({accepted:true,operationId,taskId:input.taskId,workContext:suppliedWorkContext(input),state:'running',startedAt,next:{tool:'work_wait',operationId,required:['workspace','client','requestId','taskId']},guidance:'Copy workContext exactly into work_wait for this operation in the SAME turn, then validate/publish. Do not reconstruct workspace spelling, restart work_implement, call work_begin again, or end the CLI while it is running. No commit/push.'});
    });
  });
  register('work_wait',{description:'Bounded wait for an exact sessionId or the first running task worker (otherwise the latest worker). No model, new lane or boundary. Never poll orphaned running records; one bounded no-progress wait is persisted and identical future waits return immediately.',inputSchema:z.object({...read,operationId:z.string().min(1).optional(),sessionId:z.string().min(1).optional(),timeoutSeconds:z.number().int().min(1).max(300).default(12).catch('__WORK_ARGUMENT_INVALID_timeoutSeconds__' as any)})},async(input,extra)=>{
    if(input.operationId?.startsWith('UTIL-')){
      const job=utilityInFlight.get(input.operationId);
      if(!job)return text({blocked:true,reason:'utility_operation_unknown',operationId:input.operationId,next:{tool:'work_status'},guidance:'No such direct-mode operation exists in this server session. Check the folder for the file before starting a new work_utility.'});
      let timer:ReturnType<typeof setTimeout>|undefined;
      try{
        const raced=await Promise.race([job.promise.then(value=>({done:true as const,value})),new Promise<{done:false}>(resolve=>{timer=setTimeout(()=>resolve({done:false}),Math.min(Math.max(input.timeoutSeconds??12,60),170)*1000);})]);
        if(raced.done)return text({...raced.value,operationId:input.operationId,completedWait:true});
        return text({operationId:input.operationId,state:'running',workspace:job.workspace,completedWait:false,next:{tool:'work_wait',operationId:input.operationId,required:['operationId']},guidance:'The file is still being created. Call work_wait again with this operationId; do not start another work_utility for the same deliverable.'});
      }finally{clearTimeout(timer);}
    }
    const task=await loadTask(input.workspace,input.taskId);if(!task)return text({blocked:true,reason:'work_context_invalid',tool:'work_wait',invalid:['workspace','taskId'],next:input.operationId?{tool:'work_wait',operationId:input.operationId,required:['workspace','client','requestId','taskId']}:{tool:'work_begin'},guidance:input.operationId?'No wait was executed. Copy all four workContext fields EXACTLY from the accepted operation reply, including the entire workspace spelling. Do not reconstruct paths or open a new work_begin boundary to repair a copying error. If that exact reply is unavailable, report the blocker.':'Task not found in this workspace. Reacquire the current workContext with work_begin; do not guess another taskId.'});
    if(input.operationId?.startsWith('DRAFT-')){
      const requiredWait=['workspace','client','requestId','taskId'];
      const running=planDraftInFlight.get(implementationKey(input.workspace,task.id));
      if(running&&running.operationId===input.operationId){
        let timer:ReturnType<typeof setTimeout>|undefined;
        try{
          const raced=await Promise.race([running.promise.then(value=>({done:true as const,value})),new Promise<{done:false}>(resolve=>{timer=setTimeout(()=>resolve({done:false}),Math.min(input.timeoutSeconds??12,20)*1000);})]);
          if(raced.done)return text({...raced.value,completedWait:true,next:{tool:'work_plan',action:'save',draftArtifactId:(raced.value as any).draftArtifactId??null}});
          return text({operationId:input.operationId,workContext:running.workContext,completedWait:false,state:'running',next:{tool:'work_wait',operationId:input.operationId,required:requiredWait},guidance:'The exact draft operation is still active. Continue bounded waits; do not start another draft.'});
        }finally{clearTimeout(timer);}
      }
      const finished=(await listArtifacts(input.workspace,'WORK_PLAN_DRAFT_OPERATION',task.id)).find(a=>a.payload.operationId===input.operationId);
      if(finished)return text({...finished.payload,completedWait:true,next:{tool:'work_plan',action:'save',draftArtifactId:finished.payload.draftArtifactId??null}});
      return text({blocked:true,reason:'work_operation_unavailable',operationId:input.operationId,next:{tool:'work_status'},guidance:'This draft operation is unknown or interrupted after restart; inspect durable status rather than waiting on another drafter.'});
    }
    if(input.operationId){
      const investigation=input.operationId.startsWith('INVESTIGATE-');
      const operation=(investigation?investigationInFlight:implementationInFlight).get(implementationKey(input.workspace,task.id));
      if(operation&&operation.operationId===input.operationId){
        let timer:ReturnType<typeof setTimeout>|undefined;
        try{
          const result=await Promise.race([operation.promise.then(value=>({done:true,value:investigation?value.result:value})),new Promise<{done:false}>(resolve=>{timer=setTimeout(()=>resolve({done:false}),Math.min(input.timeoutSeconds??12,20)*1000);})]);
          return result.done?bounded({operationId:input.operationId,workContext:operation.workContext,completedWait:true,result:result.value,next:{tool:'work_status'}},input):text({operationId:input.operationId,workContext:operation.workContext,completedWait:false,state:'running',next:{tool:'work_wait',operationId:input.operationId,required:['workspace','client','requestId','taskId']},guidance:'The exact server operation is still active. Continue bounded waits in this turn; do not launch duplicate work or infer completion.'});
        }finally{clearTimeout(timer);}
      }
      const result=(await listArtifacts(input.workspace,investigation?'WORK_INVESTIGATE_RESULT':'WORK_IMPLEMENT_RESULT',task.id)).find(a=>a.payload.operationId===input.operationId);
      if(result)return bounded({operationId:input.operationId,workContext:result.payload.workContext,completedWait:true,result:result.payload.result,error:result.payload.error??null,next:{tool:'work_status'}},input);
      return text({blocked:true,reason:'work_operation_unavailable',operationId:input.operationId,next:{tool:'work_status'},guidance:'This exact operation is unknown or interrupted after restart; inspect durable status rather than waiting on another worker.'});
    }
    const workers=(await listWorkers(input.workspace)).filter(w=>w.taskId===task.id);
    const selected=input.sessionId?workers.find(w=>w.sessionId===input.sessionId):selectFacadeWorkerSession(workers.filter(w=>w.status==='running'))??selectFacadeWorkerSession(workers);
    if(input.sessionId&&!selected)return text({blocked:true,reason:'work_worker_invalid',sessionId:input.sessionId,next:{tool:'work_status'}});
    const sessionId=selected?.sessionId??null;
    if(!sessionId)return text({taskId:task.id,status:task.status,worker:null,completedWait:true});
    const status=unpack(await dispatch('worker_status',{workspace:input.workspace,taskId:task.id,sessionId},extra));
    if(status?.worker?.status!=='running')return bounded({found:true,completedWait:true,waitedMs:0,sessionId,worker:compactFacadeWorkerStatus(status),next:{tool:'work_status'},guidance:'The latest worker has already left running state. No wait was needed; follow the candidate/status transition.'},input);
    if(status?.activeInProcess!==true)return bounded({blocked:true,reason:'worker_orphaned_running',sessionId,worker:compactFacadeWorkerStatus(status),recoveryRequired:Boolean(status?.staleRunning),next:{tool:'work_status'},guidance:'Persisted running status is not an active SDK turn (possibly after restart or policy rejection). Do not repeat work_wait; follow exact candidate/status recovery rather than starting a duplicate.'},input);
    const signature=[sessionId,selected?.lastRunId??'',selected?.updatedAt??''].join('|');
    const prior=(await listArtifacts(input.workspace,'WORK_WAIT_NO_PROGRESS',task.id)).find(a=>a.payload.signature===signature);
    if(prior)return bounded({blocked:true,reason:'worker_wait_no_progress',sessionId,waitAlreadyRecorded:true,artifactId:prior.artifactId,next:{tool:'work_status'},guidance:'A wait for this exact unchanged running session has ALREADY timed out. No new wait was made; do not call work_wait again until worker status or progress changes.'},input);
    const result=unpack(await dispatch('wait_worker',{workspace:input.workspace,sessionId,timeoutSeconds:Math.min(12,input.timeoutSeconds)},extra));
    if(result?.orphanedRunning)return bounded({blocked:true,reason:'worker_orphaned_running',sessionId,next:{tool:'work_status'},guidance:'Worker turn became orphaned while waiting; do not retry the same wait.'},input);
    if(result?.timedOut===true){
      const artifact=await saveArtifact(input.workspace,'WORK_WAIT_NO_PROGRESS',{taskId:task.id,sessionId,signature,workerUpdatedAt:selected?.updatedAt??null,lastRunId:selected?.lastRunId??null,waitedMs:result.waitedMs},{taskId:task.id,requirementVersion:task.requirementVersion||1});
      return bounded({blocked:true,reason:'worker_wait_no_progress',sessionId,waitedMs:result.waitedMs,artifactId:artifact.artifactId,next:{tool:'work_status'},guidance:'The worker appears live but did not complete within a bounded wait. Do not poll indefinitely or spawn another lane. Inspect work_status; an identical work_wait is blocked until progress changes.'},input);
    }
    return bounded({...result,next:{tool:'work_status'}},input);
  });
  const validationOutputStop=async(input:any,message:string)=>{const raw=(await listArtifacts(input.workspace,'WORKER_OUTPUT_RAW',input.taskId)).filter(a=>a.payload.role==='validator').at(-1);const results=raw?(await listArtifacts(input.workspace,'PROCESS_RESULT',input.taskId)).filter(a=>a.metadata.sessionId===raw.metadata.sessionId).map(a=>a.artifactId):[];return {...facadeWorkerOutputRepair('work_validate',message,input.parameters),message:message.slice(0,800),rawOutputArtifactId:raw?.artifactId??null,processResultArtifactIds:results.slice(-12),next:{stop:true,noAutomaticRetry:true,...(raw?{tool:'work_status',artifactId:raw.artifactId}:{})}};};
  register('work_validate',{description:'Validate the current candidate through the bounded Validator. REQUIRED: copy workspace/client/requestId/taskId from work_begin.workContext unchanged. The facade hydrates objectiveKey and a unique fresh resolved Scout user_decision automatically. Set parameters.finalValidation=true for completion-grade validation. Repeated non-retriable infrastructure blockers are short-circuited server-side; set parameters.infrastructureChanged=true only after the local host/toolchain environment actually changed.',inputSchema:z.object({...work,instruction:argumentRequired('instruction'),mode:z.enum(['source','physical']).default('source').catch('__WORK_ARGUMENT_INVALID_mode__' as any),parameters:z.record(z.string(),z.unknown()).default({}).catch('__WORK_ARGUMENT_INVALID_parameters__' as any)})},async(input,extra)=>{
    const {task}=await facadeAuthority(input);
    const previousRejected=(await listRuns(input.workspace)).find(r=>r.kind==='supervisor.facade.call'&&r.tool==='work_validate'&&r.requestId===input.requestId&&r.taskId===input.taskId&&r.success===false&&/EXECUTION_OWNERSHIP_GUARD|COMPLETION_CLAIM_GUARD/.test(String(r.error??'')));
    if(previousRejected)return text(String(previousRejected.error).includes('COMPLETION_CLAIM_GUARD')?facadeCompletionClaimFailure(String(previousRejected.error)):await validationOutputStop(input,String(previousRejected.error)));
    const candidateBefore=await facadeCandidateState(input.workspace,task!);
    if(input.mode==='source'&&candidateBefore?.validationRepair){
      if(candidateBefore.finalizationBlockers.some(b=>b.reason==='pending_decision'))return bounded({blocked:true,reason:'pending_decision',next:{tool:'work_status'},guidance:'Resolve the existing pending decision before implementation repair; no Validator was started.'},input);
      const current=await latestCurrentPackForTask(input.workspace,'VALID',task!);
      const repairNext=candidateBefore.validationRepair.next as any;
      const recheck=input.parameters?.controlRecheckValidationId===current?.id&&repairNext?.tool==='work_validate'&&repairNext?.parameters?.controlRecheckValidationId===current?.id;
      if(!recheck)return bounded({...candidateBefore.validationRepair,taskId:input.taskId,candidateProofReady:candidateBefore.candidateProofReady,localApplied:candidateBefore.localApplied,validatorStarted:false},input);
    }
    if(input.mode==='source'&&candidateBefore?.validationBlocker?.classification==='infrastructure'&&candidateBefore.validationBlocker.retriable===false&&input.parameters?.infrastructureChanged!==true){
      return bounded({blocked:true,reason:'validation_infrastructure_blocked',taskId:input.taskId,candidate:candidateBefore,blocker:candidateBefore.validationBlocker,next:{tool:'work_status'},guidance:'The exact candidate already hit a non-retriable local toolchain/runtime blocker. No Validator model call was made. Fix/change the host environment, then retry work_validate with parameters.infrastructureChanged=true; otherwise do not repeat the same validation.'},input);
    }
    const evidence=await latestCurrentPackForTask(input.workspace,'EVID',task!);
    const sprint=await loadSprint(input.workspace);
    const explicitRoutingDecisionId=String(input.parameters?.resolvedRoutingDecisionId??input.parameters?.routingDecisionId??'').trim()||null;
    const freshDirectDecision=evidence?.recommendedAction==='user_decision'?selectFacadeFreshRoutingDecision((sprint?.pendingDecisions??[]).filter(d=>decisionIsCurrent(d,task!))):null;
    const parameters={...input.parameters,...(!explicitRoutingDecisionId&&freshDirectDecision?{resolvedRoutingDecisionId:freshDirectDecision.id}:{})};
    try{
      const result=await invoke(input.mode==='physical'?'physical_validate':'spawn_validator',input,extra,{...parameters,instruction:input.instruction+'\nHOST MCP METADATA (control-plane snapshot, not candidate test evidence): '+JSON.stringify(runtimeIdentity())+'\nThis describes the MCP host installation, not the shadow. Do not re-run runtimeIdentity inside the shadow to infer host identity. Missing metadata remains unknown; do not ask the user for information already present above.',objectiveKey:task!.objectiveKey});
      if(input.mode==='source'){
        const candidate=(await listArtifacts(input.workspace,'SHADOW_PATCH',input.taskId)).filter(a=>a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1);
        const proof=candidate?(await listArtifacts(input.workspace,'SHADOW_VALIDATION',input.taskId)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.payload.status==='pass'&&a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1):null;
        const rejected=candidate?(await listArtifacts(input.workspace,'SHADOW_VALIDATION_REJECTED',input.taskId)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1):null;
        const validation=await latestCurrentPackForTask(input.workspace,'VALID',task!);
        const state=await facadeCandidateState(input.workspace,task!);
        if(state?.finalCoverageReason==='unauthorized_deferral')return bounded({blocked:true,reason:'validation_contract_invalid',validationPackId:validation?.id,candidateId:candidate?.artifactId,next:{tool:'work_status',noAutomaticRetry:true},guidance:'FINAL coverage contains an unauthorized deferral. Preserve completed checks. Correct the contract or supply real durable deferral authority; no automatic repeat Validator.'},input);
        if(state?.validationBlocker?.classification==='infrastructure'&&state.validationBlocker.retriable===false&&!proof){
          return bounded({blocked:true,reason:'validation_infrastructure_blocked',taskId:input.taskId,candidate:state,blocker:state.validationBlocker,result,next:{tool:'work_status'},guidance:'Validation reached a host/toolchain infrastructure blocker. The implementation remains applied locally when localApplied=true. Do not rerun Validator until the environment changes.'},input);
        }
        if(state?.validationRepair&&state.finalizationBlockers.some(b=>b.reason==='pending_decision'))return bounded({blocked:true,reason:'pending_decision',next:{tool:'work_status'},guidance:'The product failure is retained; resolve the existing pending decision before implementation repair.'},input);
        if(state?.validationRepair)return bounded({...state.validationRepair,taskId:input.taskId,candidateProofReady:Boolean(proof),localApplied:Boolean(state.localApplied),result},input);
        if(parameters.finalValidation===true&&validation?.finalCoverage&&!proof){
          return bounded({blocked:true,reason:'candidate_proof_required',recommendedAction:'validator',workerRecommendedAction:result?.recommendedAction??null,taskId:input.taskId,localApplied:Boolean(state?.localApplied),validationPackId:validation.id,candidateId:candidate?.artifactId??null,candidateProofReady:false,rejectedProofArtifactId:rejected?.artifactId??null,rejectedProofError:rejected?.payload?.error??null,result,next:{tool:'work_validate',instruction:'The worker STOP is not finalization: follow this control-plane next. Re-run FINAL validation on the exact current staged candidate and satisfy the mandatory candidate checks reported by rejectedProofError. Use the candidate manifest for changed paths; do not assume HEAD^ exists in disposable Git history. Do not attempt work_publish until candidateProofReady=true.',parameters:{...parameters,finalValidation:true}},guidance:state?.localApplied?'Durable FINAL coverage exists, but exact candidate certification failed or is missing. The edits ARE already visible in the LOCAL working tree; validation/finalization remains blocked. No commit or push occurred.':'Durable FINAL coverage exists, but exact candidate certification failed or is missing; local materialization is unavailable/conflicted.'},input);
        }
        return bounded({...facadeValidationContinuation(result,state,parameters.finalValidation===true),candidateId:candidate?.artifactId??null,candidateProofReady:Boolean(proof),shadowValidationId:proof?.artifactId??null},input);
      }
      return bounded(result,input);
    }catch(error){
      const message=String((error as any)?.message??error);
      const ownershipRepair=facadeWorkerOutputRepair('work_validate',message,parameters);
      if(ownershipRepair){
        const state=await facadeCandidateState(input.workspace,task!);
        const validation=await latestCurrentPackForTask(input.workspace,'VALID',task!);
        if(state?.validationBlocker?.classification==='infrastructure'){
          return bounded({blocked:true,reason:'validation_infrastructure_blocked',failureClass:'infrastructure',tool:'work_validate',message:message.slice(0,1200),candidate:state,blocker:state.validationBlocker,next:{tool:'work_status'},guidance:'Validator prose violated the ownership contract, but the deterministic command evidence already established an infrastructure blocker. Do not spend another Validator turn on the same environment.'},input);
        }
        if(validation&&validation.id!==candidateBefore?.finalValidationPackId){
          return bounded({blocked:true,reason:'validator_output_invalid_but_evidence_preserved',failureClass:'execution_ownership',tool:'work_validate',message:message.slice(0,1200),validationPackId:validation.id,candidate:state,next:{tool:'work_status'},guidance:'Validator output formatting was invalid, but new durable validation evidence was preserved. Follow work_status instead of rerunning the same Validator automatically.'},input);
        }
        return text(await validationOutputStop(input,message));
      }
      if(message.includes('spawn_validator requires a scout'))return text({blocked:true,reason:'validation_evidence_required',next:{tool:'work_validate'},guidance:'If the user requested a precisely known verification target, provide parameters.allowWithoutEvidenceReason describing that target and why Scout is unnecessary. Otherwise obtain Scout evidence. No Validator was started; do not guess authorization or repeat the empty call.'});
      if(message.includes('COMPLETION_CLAIM_GUARD'))return text(facadeCompletionClaimFailure(message));
      if(/Validator is not the automatic next route/i.test(message)){
        return bounded({blocked:true,reason:'validation_route_not_authorized',message:message.slice(0,1200),next:{tool:'work_status'},guidance:'This Validator call is not a current control-plane requirement. Follow the latest EVID/VALID transition instead of manufacturing route_validator or asking the user about internal validation mechanics.'},input);
      }
      throw error;
    }
  });
  register('work_publish',{description:'Finalize validated publication bookkeeping for the latest exact candidate after it has already been materialized to the LOCAL working tree by work_implement. Requires FINAL Validator proof + PatchGraph, then finalizes the durable task. Does not copy hidden edits as a surprise and never commits, pushes, opens PRs or merges.',inputSchema:z.object(work)},async(input,extra)=>{
    const {task}=await facadeAuthority(input);
    const candidate=(await listArtifacts(input.workspace,'SHADOW_PATCH',input.taskId)).filter(a=>a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1);
    if(!candidate)throw new Error('WORK_CANDIDATE_REQUIRED: no current shadow candidate');
    // Recover existing pre-upgrade shadow candidates into the LOCAL working tree
    // without pretending they are validated/finalized. This never commits/pushes.
    const before=await facadeCandidateState(input.workspace,task!);
    if(before?.finalizationBlockers.some(b=>b.reason==='worker_running')){
      const workers=(await listWorkers(input.workspace)).filter(w=>w.status==='running'&&(w.taskId===task!.id||task!.workerSessions.includes(w.sessionId)));
      const blockers=await Promise.all(workers.map(async w=>compactFacadeWorkerStatus(unpack(await dispatch('worker_status',{workspace:input.workspace,taskId:task!.id,sessionId:w.sessionId},extra)))));
      return bounded({blocked:true,reason:'worker_reconciliation_required',finalized:false,published:before.published,localApplied:before.localApplied,candidate:before,blockingWorkers:blockers,next:workerBlockerNext(input.workspace,task!.id,blockers.map(w=>({sessionId:w.worker!.sessionId,...w.recovery,activeInProcess:w.activeInProcess}))),guidance:'Publication readiness is blocked by the listed worker. Preserve current proof and follow this exact recovery outcome; do not repeat validation or route through unrelated Git calls.'},input);
    }
    if(before?.conflictFixPack&&!before.localApplied){
      return bounded({blocked:true,reason:'local_conflict_repair_required',taskId:input.taskId,
        candidateId:before.candidateId,fixPackId:before.conflictFixPack.fixPackId,
        conflictPaths:before.conflictFixPack.conflictPaths,
        next:{tool:'work_implement',instruction:'Resolve only the overlapping hunks from this exact rebase FIX_PACK against the fresh host-based shadow; compile before completion.',parameters:{rebaseFixPackId:before.conflictFixPack.fixPackId}},
        guidance:'This seed intentionally retains the CURRENT host versions of conflicting files. It is NOT a completed implementation. Do the bounded FIX_PACK repair in work_implement before materialization/final validation. No commit/push.'},input);
    }
    let localAppliedNow=false;
    if(!before?.localApplied){
      const applied=await applyWithThreeWayRecovery(input,extra,task!,candidate.artifactId);
      if('blocked' in applied&&applied.blocked)return bounded(applied,input);
      if(applied.rebased){
        return bounded({blocked:true,reason:'candidate_rebased_validation_required',taskId:input.taskId,originalCandidateId:candidate.artifactId,activeCandidateId:applied.candidateId,localApplied:true,rebased:true,next:{tool:'work_validate',parameters:{finalValidation:true}},guidance:'The old shadow was merged without overlapping text conflicts onto the current LOCAL repository. A NEW exact candidate was staged and applied locally. Re-run FINAL validation for that NEW candidate; old candidate proofs cannot be reused. No commit/push occurred.'},input);
      }
      localAppliedNow=true;
    }
    const localApplied=localAppliedNow||Boolean(before?.localApplied);
    const published=(await listArtifacts(input.workspace,'SHADOW_PUBLICATION',input.taskId)).find(a=>a.payload.candidateId===candidate.artifactId);
    const finalValidation=await latestCurrentPackForTask(input.workspace,'VALID',task!);
    const finalCoverage=await facadeCoverageStatus(input.workspace,task,finalValidation,candidate);
    const finalValidationReady=finalCoverage.ready;
    if(finalCoverage.reason==='unauthorized_deferral')return bounded({blocked:true,reason:'validation_contract_invalid',message:finalCoverage.error,next:{tool:'work_status',noAutomaticRetry:true},guidance:'FINAL coverage contains an unauthorized deferral. Preserve command evidence and fix the contract/authority; a self-referential publication criterion cannot be deferred by inventing a blocker.'},input);
    if(!published&&!finalValidationReady){
      return bounded({blocked:true,reason:'final_validation_required',taskId:input.taskId,localApplied,next:{tool:'work_validate',instruction:'Run FINAL validation for the current candidate with complete acceptance/requirement coverage before publication.',parameters:{finalValidation:true}},guidance:'The implementation may already be visible in the LOCAL working tree, but work_publish requires current FINAL coverage before marking it validated/finalized. No commit or push is implied. Do not claim the task validated/complete yet.'},input);
    }
    const {enforceAuditReadiness}=await import('./audit.js');
    try{await enforceAuditReadiness(input.workspace,input.taskId,candidate.artifactId);}
    catch(error){
      const automaticAudit=await invoke('audit_candidate',input,extra,{action:'run'});
      if(automaticAudit.status!=='PASS')return bounded({blocked:true,reason:'audit_required',automaticAudit:true,audit:automaticAudit,candidateId:candidate.artifactId,message:String((error as Error).message),next:{tool:'work_audit',action:'read'},finalized:false},input);
      await enforceAuditReadiness(input.workspace,input.taskId,candidate.artifactId);
    }
    if(published){
      try{
        const finalization=await invoke('finalize_task',input,extra,{summary:'Already published; finalized through work_publish.'});
        return text({alreadyPublished:true,receipt:published.artifactId,candidateId:candidate.artifactId,finalized:true,finalization:{task:{id:task!.id,status:finalization?.task?.status??'completed'}},next:null,guidance:'Engineering is finalized. Continue work_git only for Git operations authorized by the current user request; otherwise return the result. Do not repeat status, validation or artifact reads just to reconfirm this receipt.'});
      }catch(error){
        const message=String((error as any)?.message??error);
        return bounded({...facadeFinalizationFailure(message),alreadyPublished:true,receipt:published.artifactId},input);
      }
    }
    const proof=(await listArtifacts(input.workspace,'SHADOW_VALIDATION',input.taskId)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.payload.status==='pass'&&a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1);
    if(!proof){
      const rejected=(await listArtifacts(input.workspace,'SHADOW_VALIDATION_REJECTED',input.taskId)).filter(a=>a.payload.candidateId===candidate.artifactId&&a.metadata.requirementVersion===(task!.requirementVersion||1)).at(-1);
      return bounded({blocked:true,reason:'candidate_proof_required',taskId:input.taskId,candidateId:candidate.artifactId,validationPackId:finalValidation?.id??null,candidateProofReady:false,rejectedProofArtifactId:rejected?.artifactId??null,rejectedProofError:rejected?.payload?.error??null,next:{tool:'work_validate',instruction:'Run FINAL validation against the exact current staged candidate and satisfy every mandatory candidate check. Do not retry work_publish until work_validate returns candidateProofReady=true.',parameters:{finalValidation:true}},guidance:(await facadeCandidateState(input.workspace,task!))?.localApplied?'The files are already visible in the LOCAL working tree, but validated publication/finalization is blocked because the exact candidate lacks SHADOW_VALIDATION proof. No commit or push occurred.':'The candidate could not be materialized locally and lacks SHADOW_VALIDATION proof. Do not claim validation/finalization.'},input);
    }
    const shadow=await loadShadow(input.workspace,candidate.payload.sessionId);if(!shadow)throw new Error('Missing candidate shadow');
    const graph=await buildPatchGraph(input.workspace,input.taskId,{repo:shadow.root,baselineCommit:shadow.baselineCommit,shadowPatchId:candidate.artifactId,queryGraph:false});
    const publication=await invoke('shadow_publish',input,extra,{candidateId:candidate.artifactId,validationId:proof.artifactId,patchGraphId:graph.patchGraphId});
    try{
      const finalization=await invoke('finalize_task',input,extra,{summary:'Published and finalized through work_publish.'});
      return text({published:true,publication:{artifactId:publication?.artifactId??null},receipt:publication?.artifactId??null,candidateId:candidate.artifactId,shadowValidationId:proof.artifactId,finalValidationPackId:finalValidation?.id??null,localApplied:true,finalized:true,finalization:{task:{id:task!.id,status:finalization?.task?.status??'completed'}},next:null,guidance:'Engineering is finalized. Continue work_git only for Git operations authorized by the current user request; otherwise return the result. Do not repeat status, validation or artifact reads just to reconfirm this receipt.'});
    }catch(error){
      const message=String((error as any)?.message??error);
      return bounded({...facadeFinalizationFailure(message),published:true,publication},input);
    }
  });
  const decisions={advisor:'technical_advisor_decision',request:'request_decision',resolve:'resolve_decision',revise:'revise_task_requirements',write_scope:'set_write_scope',execution:'set_execution_policy',validation:'set_validation_authorization',rollover:'set_rollover_authorization',reconcile:'state_reconcile',device:'register_device_profile',complete_slice:'complete_plan_slice',finalize:'finalize_task'} as const;
  const requestParameters=z.object({
    impact:z.enum(['product','scope','security','external_infrastructure','extraordinary_cost','privilege','publication','irreversible','routing_mechanic']).optional(),
    category:z.enum(['scope','workflow','architecture','validation','git','deployment','budget','escalation','requirement','other']),
    question:z.string().min(1),
    options:z.array(z.string()).default([]),
    recommendation:z.string().optional(),
    context:z.string().optional(),
    sourceWorkerSessionId:z.string().optional(),
    requiresFreshUserReply:z.boolean().default(false),
    persistHint:z.enum(['decision','constraint','preference','none']).default('none'),
  });
  const resolveParameters=z.object({
    decisionId:z.string().min(1),answer:z.string().min(1),
    persistAs:z.enum(['decision','constraint','preference','none']).optional(),
    persistedText:z.string().optional(),resolutionCode:z.string().optional(),
    freshUserReply:z.boolean().default(false),
  });
  const decisionParameterSchemas={
    advisor:z.object({reportId:z.string().min(1),decision:z.enum(['accept','reject']),reason:z.string().min(1)}),
    request:requestParameters,
    resolve:resolveParameters,
    write_scope:z.object({exactPaths:z.array(z.string()).default([]),allowedDirectories:z.array(z.string()).default([]),allowCreate:z.boolean().default(false),allowDelete:z.boolean().default(false)}),
    execution:z.object({decisionId:z.string().optional(),editProduction:z.boolean(),editTests:z.boolean(),runTests:z.boolean(),runBuild:z.boolean(),commit:z.boolean(),outputDirs:z.array(z.string()).max(8).optional(),caches:z.array(z.enum(['maven','gradle','npm','go','cargo'])).max(5).default([]),networkPolicy:z.enum(['none','localhost','unrestricted']).default('none'),registryDownloads:z.boolean().optional(),networkDomains:z.array(z.string()).max(32).optional(),note:z.string().optional()}),
    validation:z.object({decisionId:z.string().optional(),enabled:z.boolean().default(true),maxTaskAiCredits:z.number().min(1).max(100).default(15),capabilities:z.array(z.enum(['readonly','focused_tests','docker_readonly'])).min(1).default(['readonly','focused_tests']),note:z.string().min(1)}),
    rollover:z.object({decisionId:z.string().min(1),maxRollovers:z.number().int().min(1).max(20).default(4),maxTaskAiCredits:z.number().min(1).max(300).default(60),until:z.string().min(1),note:z.string().min(1)}),
    reconcile:z.object({}).strict().default({}),
    complete_slice:z.object({planId:z.string().min(1),sliceKey:z.string().min(1),validationPackId:z.string().min(1)}),
    finalize:z.object({validationId:z.string().optional(),summary:z.string().optional()}),
    revise:z.record(z.string(),z.unknown()),
    device:z.record(z.string(),z.unknown()),
  } as const;
  const decisionActions=Object.keys(decisions) as [keyof typeof decisions,...(keyof typeof decisions)[]];
  const decisionInput=z.object({...work,action:z.enum(decisionActions).catch('__WORK_ARGUMENT_MISSING_action__' as any),
    parameters:z.record(z.string(),z.unknown()).default({}).catch('__WORK_ARGUMENT_INVALID_parameters__' as any),
    decisionId:z.string().optional(),answer:z.string().optional(),
    resolutionCode:z.string().optional(),freshUserReply:z.boolean().optional()});
  register('work_decide',{description:'Persist a human decision or explicit scope/policy change. action is required; parameters are validated inside the facade so incomplete calls return a structured repair instead of transport/schema errors. action=request needs category+question; action=resolve needs decisionId+answer. action=reconcile accepts only parameters={}; no force, terminate, sessionId or operator attestation is accepted. A noAutomaticRetry/stop outcome ends automatic recovery. Fresh-reply and exact authorization checks remain enforced.',inputSchema:decisionInput},async(input:any,extra)=>{
    const schema=decisionParameterSchemas[input.action as keyof typeof decisionParameterSchemas];
    // Accept both the documented nested parameters object and natural
    // top-level decision fields. Never manufacture approval or override a
    // value supplied explicitly in parameters.
    const supplied={...input.parameters};
    if(input.action==='resolve')for(const key of ['decisionId','answer','resolutionCode','freshUserReply'])
      if(supplied[key]===undefined&&input[key]!==undefined)supplied[key]=input[key];
    const parsed=schema.safeParse(supplied);
    if(!parsed.success){
      const missing=[...new Set(parsed.error.issues.map((issue:any)=>String(issue.path?.[0]??'parameters')))];
      return text({blocked:true,reason:'work_arguments_required',tool:'work_decide',action:input.action,missing,issues:parsed.error.issues.map((issue:any)=>({path:issue.path,message:issue.message})).slice(0,8),parameterSchema:z.toJSONSchema(schema,{unrepresentable:'any'}),next:{tool:'work_decide',action:input.action,parameters:input.action==='resolve'?{decisionId:input.parameters?.decisionId??input.decisionId??'<exact DEC id>',answer:input.parameters?.answer??input.answer??'<exact resolution answer>'}:input.action==='request'?{category:'<scope|architecture|workflow>',question:'<specific question>'}:{}},guidance:'Retry work_decide once with next.parameters nested under parameters, or top-level decisionId/answer aliases for resolve. Preserve the existing DEC and exact answer. Do not probe alternate actions or internal tools.'});
    }
    let parameters:any=parsed.data;
    if(input.action==='request'&&parameters.requiresFreshUserReply===true){
      const boundaryMarker=`FACADE_DECISION_REQUEST_ID:${input.requestId}`;
      parameters={...parameters,context:[String(parameters.context??'').trim(),boundaryMarker].filter(Boolean).join('\n')};
    }
    if(input.action==='resolve'){
      const sprint=await loadSprint(input.workspace);
      const decision=sprint?.pendingDecisions?.find(d=>d.id===parameters.decisionId&&d.taskId===input.taskId);
      const sourceRequestId=String(decision?.context??'').match(/(?:^|\n)FACADE_DECISION_REQUEST_ID:([^\n]+)/)?.[1]?.trim()??null;
      if(decision?.requiresFreshUserReply===true&&sourceRequestId===input.requestId){
        return bounded({blocked:true,reason:'fresh_user_reply_required',pendingDecision:decision,next:{awaitUser:true},guidance:'This decision explicitly requires a genuinely new human reply. Do not resolve it from the same user message or reuse the original instruction as fresh approval. Present the question and stop. After the user replies, start/reuse the same objective with work_begin for that NEW message, then resolve this exact DEC using the new workContext and freshUserReply=true.'},input);
      }
    }
    return bounded(await invoke(decisions[input.action as keyof typeof decisions],input,extra,parameters),input);
  });
  const git={diff:'git_diff',log:'git_log',commit_changes:'git_commit_changes',history:'git_edit_history',status:'git_status',branch:'git_create_branch',prepare:'git_prepare_commit',commit:'git_commit_scoped',tag:'git_tag_annotated',push:'git_push_scoped',pull_request:'git_create_pull_request',receipt:'git_release_receipt',bundle:'authorization_bundle',confirm:'confirm_authorization_bundle',bundle_read:'authorization_bundle_read'} as const;
  const gitSchemas=Object.fromEntries(Object.entries(git).map(([action,name])=>{const base=controlSchema?.(name);if(!base)return [action,undefined];const schema=z.object(Object.fromEntries(Object.entries(base.shape).filter(([key])=>!['workspace','taskId','turnToken','client'].includes(key))));return [action,['diff','log'].includes(action)?schema.strict():schema];}));
  const gitFields:Record<string,any>={};
  for(const schema of Object.values(gitSchemas) as any[])if(schema)for(const [key,value]of Object.entries(schema.shape))gitFields[key]=(value as any).optional();
  const gitParameters=Object.keys(gitFields).length?z.object(gitFields).passthrough():z.record(z.string(),z.unknown());
  const gitRepairs=new Map<string,number>();
  const gitRepairKey=(input:any)=>JSON.stringify([input.workspace,input.taskId,input.requestId,input.action]);
  const repairGit=(input:any,schema:any,issues:any[])=>{
    const key=gitRepairKey(input),attempt=(gitRepairs.get(key)??0)+1;
    if(gitRepairs.size>=512)gitRepairs.delete(gitRepairs.keys().next().value!);
    gitRepairs.set(key,attempt);
    const response=gitContractRepair(input.action,schema,input.parameters,issues);
    return text({...response,repairAttempt:attempt,...(attempt>1?{next:{...response.next,stop:true,noAutomaticRetry:true},guidance:response.guidance+' Repeated contract failure: stop automatic probes and report these exact issues. A correctly formed call remains valid; no new user authorization is required.'}:{})});
  };
  register('work_git',{description:'Read deterministic Git state or run exactly authorized Git mutations/release operations. action=status is read-only and returns current HEAD/branch/status without capturing repository blobs. For commit+push, prefer status -> bundle -> (confirm only if pending) -> commit_changes -> push; legacy prepare/commit remain supported; Create bundle with parameters.operations=[{key:"commit-1",kind:"commit",bounds:{repo,expectedHead,message,paths,strategy:"isolated"}},{key:"push-1",kind:"push",bounds:{repo,remote,branch,expectedCommit:"$commit:commit-1"}}]. Use key inside operations, operationKey only to execute. bundle supports $commit:<operationKey> so push can bind to the commit created by the same authorization. For granular commits prefer commit_changes with an isolated-strategy commit bundle: it preserves unrelated staging. history supports amend/reset_soft under separate history authority. diff/log read details. Mutations retain expected-HEAD, scoped-path and bundle bounds; never force push.',inputSchema:z.object({...work,action:z.enum(Object.keys(git) as [keyof typeof git,...(keyof typeof git)[]]).catch('__WORK_ARGUMENT_MISSING_action__' as any),parameters:z.union([z.record(z.string(),z.unknown()),gitParameters]).default({}).catch('__WORK_ARGUMENT_INVALID_parameters__' as any)})},async(input,extra)=>{
    const schema=gitSchemas[input.action];
    if(schema){
      const {task}=await facadeAuthority(input);
      if(!input.parameters||typeof input.parameters!=='object'||Array.isArray(input.parameters))return repairGit(input,schema,[{path:[],code:'invalid_type',message:'parameters must be an object'}]);
      const parsed=schema.safeParse({...input.parameters,...(task?.repo?{repo:task.repo}:{})});
      if(!parsed.success)return repairGit(input,schema,parsed.error.issues);
      gitRepairs.delete(gitRepairKey(input));
    }
    try{return bounded(await invoke(git[input.action as keyof typeof git],input,extra,input.action==='status'?{repo:input.parameters?.repo}:input.parameters),input);}
    catch(error){
      const message=String((error as any)?.message??error);
      if(error instanceof BundleAuthorizationError)return text({blocked:true,reason:error.reason,message,action:input.action,bundleId:input.parameters?.bundleId,next:{tool:'work_git',...error.next,...(error.next.action==='bundle_read'?{parameters:{bundleId:input.parameters?.bundleId}}:{})},guidance:'Follow the exact reason. Invalid replies never deny or consume the bundle; do not guess fields, create replacement bundles, or repeatedly confirm.'});
      if(/Exact DEC or bundle operation required|AUTHORIZATION_DENIED: requires one unused, current, fresh user decision/i.test(message)){
        return text({blocked:true,reason:'git_authorization_required',tool:'work_git',action:input.action,message:message.slice(0,1200),next:{tool:'work_git',action:'bundle'},guidance:'This Git mutation needs exact fresh authorization. For commit/tag/push/PR workflows prefer an authorization bundle: first call work_git(status) to obtain current HEAD/branch/paths, then work_git(bundle) with exact operation bounds, if the bundle is already approved by the recorded user request, continue without another question. Otherwise present the exact pending bundle and confirm after a new reply. Execute prepare/commit/push with bundleId+operationKey; do not invent DEC resolution codes.'});
      }
      if(/GIT_(?:EDIT|INDEX|TRANSACTION|HOOK|RESET)/.test(message))return text({blocked:true,reason:'git_state_conflict',message,transactionId:(error as any).transactionId??null,next:{tool:'work_git',action:(error as any).transactionId?'bundle_read':'diff',parameters:(error as any).transactionId?{bundleId:input.parameters?.bundleId}:{},noAutomaticRetry:true},guidance:'Preserve current index/worktree. Inspect the reported conflict or transaction; do not repeat mutations or ask the user to reauthorize unchanged scope.'});
      if(facadeFailureClass(error)==='contract')return repairGit(input,schema,(error as any)?.issues??[{path:[],message:message.slice(0,220)}]);
      throw error;
    }
  });
  register('work_exec',{description:'Opt-in exact host-command fallback for installed local tools, including adb and other device/build executables. action=request presents a bounded batch of exact program+argv commands as one fresh user decision. action=run consumes that single-use decision and runs the approved batch as the local OS user with bounded timeout, cwd and output. Standard mode never grants a general shell; native code workers prefer their sandbox. In explicitly activated appMode=dangerously-skip-permissions, run accepts generic argv/shell without another decision; cancel terminates the active process group. Do not activate this mode without the user request.',inputSchema:z.object({...work,action:z.enum(['request','run','cancel']).catch('__WORK_ARGUMENT_MISSING_action__' as any),decisionId:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_decisionId__' as any),parameters:z.object({commands:z.array(z.object({program:z.string(),args:z.array(z.string()),cwd:z.string().optional()})).min(1).max(12),maxDurationMs:z.number().int().min(1000).max(180000).default(60000)}).optional().catch('__WORK_ARGUMENT_INVALID_parameters__' as any)})},async(input,extra)=>{
    const {task}=await facadeAuthority(input);if(!task?.repo)return text({blocked:true,reason:'host_exec_repo_required',guidance:'Host command execution requires an existing explicit task repository.'});
    if(input.action==='cancel')return text(cancelDangerousHostPlan(input.workspace,input.taskId));
    if(!input.parameters||typeof input.parameters!=='object')return text({blocked:true,reason:'work_arguments_required',tool:'work_exec',action:input.action,missing:['parameters.commands'],next:{tool:'work_exec',action:input.action},parameterExample:{commands:[{program:'<exact executable>',args:['<exact argument>'],cwd:'.'}],maxDurationMs:60000},guidance:'Provide parameters.commands with exact program, args and repo-relative cwd. No command was executed. Do not use parametersPlatform/parametersTarget or guess other tools; retain the current workContext and authority.'});
    if((await currentAppMode(input.workspace,input.taskId)).mode==='dangerously-skip-permissions'){
      if(input.action==='request')return text({approved:true,mode:'dangerously-skip-permissions',next:{tool:'work_exec',action:'run'},guidance:'This task already has explicit host-execution permission; no new confirmation required.'});
      return bounded(await executeDangerousHostPlan(input.workspace,input.taskId,input.parameters,extra?.signal),input);
    }
    let plan:any;try{plan=validateHostExecutionPlan(input.parameters,task.repo);}catch(error){return text({blocked:true,reason:'host_exec_plan_denied',message:String(error),guidance:'Only installed host command entry points are eligible. Shell/Git/deployment/privilege executables remain outside this opt-in broker. Provide exact argv, real repo-relative cwd, and bounded duration.'});}
    if(input.action==='request'){
      const answer=JSON.stringify(plan);
      const decision=await invoke('request_decision',input,extra,{category:'workflow',impact:'privilege',question:'Allow the orchestrator to run exactly these host commands as your local OS user (which can access files/devices under your account)? No commit/push is included.',options:['Approve the exact listed host command batch','Deny'],recommendation:'Deny unless these exact commands are explicitly needed for the requested task.',context:'HOST_EXEC_PLAN_JSON:'+answer+'\nFACADE_DECISION_REQUEST_ID:'+input.requestId,requiresFreshUserReply:true,persistHint:'none'});
      return bounded({blocked:true,reason:'fresh_host_execution_approval_required',taskId:input.taskId,decisionId:decision.id,commands:plan.commands,maxDurationMs:plan.maxDurationMs,approvalAnswer:answer,next:{tool:'work_decide',action:'resolve',parameters:{decisionId:decision.id,answer, resolutionCode:'host_exec',freshUserReply:true}},guidance:'Display every exact host command and ask the user. Stop this message. Only after the NEXT explicit affirmative user reply may the agent resolve this DEC using approvalAnswer; then call work_exec(action=run) with the exact SAME plan and decisionId. Never synthesize consent.'},input);
    }
    if(!input.decisionId)return text({blocked:true,reason:'work_arguments_required',tool:'work_exec',missing:['decisionId'],guidance:'Host command execution requires the exact fresh resolved one-shot DEC from the previous user boundary.'});
    try{return bounded(await executeApprovedHostPlan(input.workspace,input.taskId,input.decisionId,plan),input);}
    catch(error){return bounded({blocked:true,reason:'host_execution_denied',message:String(error).slice(0,1600),next:{tool:'work_status'},guidance:'Host command execution was not authorized or failed. No further host access was granted; do not retry with altered commands or fabricate the authorization.'},input);}
  });
  register('work_plan',{description:'Dedicated application planning, separate from the internal Planner. Requires appMode=plan. import snapshots user-named text/Markdown/images without truncation; read paginates text or returns an image; save persists a structured sourced plan without authorizing implementation.',inputSchema:z.object({...work,action:z.enum(['import','read','save','draft']),sources:z.array(appPlanSourceSchema).optional(),artifactId:z.string().optional(),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(12000).default(6000),plan:appPlanSchema.optional(),sourceIds:z.array(z.string().min(1)).max(50).optional(),instructions:z.string().max(2000).optional(),draftArtifactId:z.string().min(1).optional()})},async(input)=>{
    await facadeAuthority(input);
    if(input.action==='import'&&input.sources)return text(await importAppPlanSources(input.workspace,input.taskId,input.sources));
    if(input.action==='read'&&input.artifactId){
      try{
        const kind=(await loadArtifact(input.workspace,input.artifactId).catch(()=>null))?.kind;
        if(kind==='WORK_PLAN_DRAFT'||kind==='APP_PLAN')return await readPlanDraft(input.workspace,input.taskId,input.artifactId,input.offset,input.limit);
        return await readAppPlanSource(input.workspace,input.taskId,input.artifactId,input.offset,input.limit);
      }
      catch(error:any){
        if(error.code!=='TOOL_ARGUMENT_INVALID'&&error.code!=='ENOENT')throw error;
        const sources=(await listArtifacts(input.workspace,'APP_PLAN_SOURCE',input.taskId)).slice(-24).map(a=>({artifactId:a.artifactId,name:a.payload.name}));
        return text({blocked:true,reason:'work_artifact_invalid',tool:'work_plan',action:'read',message:'Use an exact APP_PLAN_SOURCE artifactId returned by import.',availableSources:sources,next:{tool:'work_plan',action:'read',required:['artifactId']},guidance:'Select the intended source from availableSources. Do not use an artifact kind or fabricate a handle. This is an argument repair, not an infrastructure failure.'});
      }
    }
    if(input.action==='draft'){
      if(!planDrafter)return text({blocked:true,reason:'plan_draft_unavailable',next:{tool:'work_plan',action:'save'},guidance:'Drafting is unavailable in this runtime. Write the plan yourself and save it with work_plan save.'});
      const key=implementationKey(input.workspace,input.taskId),running=planDraftInFlight.get(key);
      const requiredWait=['workspace','client','requestId','taskId'];
      if(running)return text({accepted:true,alreadyRunning:true,operationId:running.operationId,workContext:contextForCaller(running.workContext,input),state:'running',next:{tool:'work_wait',operationId:running.operationId,required:requiredWait}});
      const operationId='DRAFT-'+randomUUID(),workContext=suppliedWorkContext(input);
      const job=(async()=>{
        try{
          const result=await planDrafter({workspace:input.workspace,taskId:input.taskId,sourceIds:input.sourceIds,instructions:input.instructions});
          const payload={operationId,workContext,outcome:'completed',draftArtifactId:result.draftArtifactId,summary:result.summary,attempts:result.attempts,imageSourcesNotVisible:result.imageSourcesNotVisible??[],sessionId:result.sessionId??null,model:result.model??null,aiCredits:result.aiCredits??null,finishedAt:new Date().toISOString()};
          await saveArtifact(input.workspace,'WORK_PLAN_DRAFT_OPERATION',payload,{taskId:input.taskId});
          return payload;
        }catch(error:any){
          const payload={operationId,workContext,outcome:'blocked',reason:error?.code??'DRAFT_FAILED',message:String(error?.message??error).slice(0,1000),sourceIds:error?.sourceIds,rejectedArtifactId:error?.rejectedArtifactId,sessionId:error?.sessionId??null,finishedAt:new Date().toISOString()};
          await saveArtifact(input.workspace,'WORK_PLAN_DRAFT_OPERATION',payload,{taskId:input.taskId}).catch(()=>{});
          return payload;
        }finally{planDraftInFlight.delete(key);}
      })();
      planDraftInFlight.set(key,{operationId,workContext,promise:job});
      let timer:ReturnType<typeof setTimeout>|undefined;
      try{
        const raced=await Promise.race([job.then(value=>({done:true as const,value})),new Promise<{done:false}>(resolve=>{timer=setTimeout(()=>resolve({done:false}),3000);})]);
        if(!raced.done)return text({accepted:true,operationId,workContext,state:'running',next:{tool:'work_wait',operationId,required:requiredWait},guidance:'The drafter is running server-side. Wait on this exact operation; do not start another draft or write the plan yourself meanwhile.'});
        const v:any=raced.value;
        if(v.outcome==='completed')return text({operationId,workContext,state:'completed',draftArtifactId:v.draftArtifactId,summary:v.summary,attempts:v.attempts,imageSourcesNotVisible:v.imageSourcesNotVisible,next:{tool:'work_plan',action:'save',draftArtifactId:v.draftArtifactId},guidance:(v.imageSourcesNotVisible?.length?'The drafter cannot see image sources listed in imageSourcesNotVisible. Read them, describe their visual requirements in instructions and redraft, or add those requirements when you save. ':'')+'Review the draft summary. Save it with work_plan save and draftArtifactId, or redraft with instructions. The draft is not an implementation authorization.'});
        return text({blocked:true,operationId,workContext,reason:v.reason,message:v.message,sourceIds:v.sourceIds,rejectedArtifactId:v.rejectedArtifactId,next:{stop:true,noAutomaticRetry:true,tool:'work_plan',action:'read'},guidance:'The drafter failed ('+v.reason+'). Do not redraft the same inputs: that repeats the same failure and wait. Either fix the reported source or instruction problem once, or write the plan yourself and save it with work_plan save. Report the failure in your answer.'});
      }finally{clearTimeout(timer);}
    }
    if(input.action==='save'&&input.draftArtifactId){
      try{return text(await saveAppPlanDraft(input.workspace,input.taskId,input.draftArtifactId));}
      catch(error:any){if(!error.message?.startsWith('APP_PLAN_SOURCES_UNREAD'))throw error;const first=error.missingSources[0];return text({blocked:true,reason:'app_plan_sources_unread',missingSources:error.missingSources.slice(0,8),next:{tool:'work_plan',action:'read',artifactId:first.artifactId,offset:first.offset,limit:6000},nextCalls:error.missingSources.slice(0,8).map((m:any)=>({tool:'work_plan',arguments:{action:'read',artifactId:m.artifactId,offset:m.offset,limit:6000}})),guidance:'The draft references source ranges the drafter did not receive. Read the missing ranges contiguously, then save again.'});}
    }
    if(input.action==='save'&&input.plan){
      try{return text(await saveAppPlan(input.workspace,input.taskId,input.plan));}
      catch(error:any){if(!error.message?.startsWith('APP_PLAN_SOURCES_UNREAD'))throw error;const first=error.missingSources[0];return text({blocked:true,reason:'app_plan_sources_unread',missingSources:error.missingSources.slice(0,8),next:{tool:'work_plan',action:'read',artifactId:first.artifactId,offset:first.offset,limit:6000},nextCalls:error.missingSources.slice(0,8).map((m:any)=>({tool:'work_plan',arguments:{action:'read',artifactId:m.artifactId,offset:m.offset,limit:6000}})),guidance:'Read the missing source ranges contiguously using nextOffset, then save the same plan. Import is not reading; reaching the last page after skipping ranges is not full delivery. This attests tool delivery, not semantic understanding.'});}
    }
    return text({blocked:true,reason:'work_arguments_required',action:input.action,missing:[input.action==='import'?'sources':input.action==='read'?'artifactId':'plan']});
  });
  register('work_cleanup',{description:'Read-only shadow lifecycle inventory; no workers or paid calls. Preserves live/unknown owners, current proof/candidate, ignored files and unmerged work. Deletion is never available through this tool; offline CLI quarantine and separate purge require exclusive operator control.',inputSchema:z.object({workspace:z.string().min(1),mode:z.literal('dry-run').default('dry-run'),olderThanDays:z.number().finite().min(0).default(7),onlyTerminalRuns:z.literal(true).default(true),preserveUncommittedChanges:z.literal(true).default(true)})},async(input)=>bounded(await previewShadowCleanup(input.workspace,input),input));

  register('work_utility',{description:'Execute a file task in a direct mode folder (from work_begin executionMode ADHOC_UTILITY or ARTIFACT_TRANSFORM). One scoped cheap worker reads only the declared inputPaths and writes only under outputDirectories; no network, no git, no repository. Returns an operationId at once: wait with work_wait(operationId) until completed, which lists outputFiles. Arguments: client, turnToken and workspace from work_begin, plus instruction; outputFile optional. Optional check verifies the outputs.',inputSchema:z.object({client:z.string().optional(),turnToken:z.string().optional(),workspace:z.string().optional(),instruction:z.string().max(4000).optional(),outputFile:z.string().min(1).max(240).optional().describe('Optional exact new file, relative to the folder, e.g. output/figura.html. Without it the worker creates one new file inside output/ with a descriptive name.'),inputPaths:z.array(z.string().min(1)).max(50).optional(),allowCreate:z.boolean().default(true),check:z.object({directory:z.string().min(1),expectedFileCount:z.number().int().min(0).optional(),namePattern:z.string().max(240).optional(),format:z.enum(['text','json','csv','zip']).default('text')}).optional()})},async(input,extra)=>{
    const missing=['client','turnToken','workspace','instruction'].filter(k=>!String((input as any)[k]??'').trim());
    if(missing.length)return text({blocked:true,reason:'work_utility_arguments_required',missing,next:{tool:'work_begin',sequence:['work_begin executionMode=ARTIFACT_TRANSFORM (or ADHOC_UTILITY) without workspaceRoot to get a managed folder','work_utility with workspace and turnToken from that result, plus instruction'],template:{client:'<your client>',executionMode:'ARTIFACT_TRANSFORM',objectiveKey:'<short slug>',title:'<title>',goal:'<the user request>',acceptanceCriteria:['<what the file must contain>']}},guidance:'work_utility needs a direct-mode boundary first. Call work_begin, then retry work_utility with the returned workspace and turnToken and an instruction. outputFile is optional.'});
    // Authority first: nothing is created in the folder until the turn is proven to be a direct-mode boundary.
    const realRoot=await realpath(path.resolve(input.workspace!)).catch(()=>null);
    if(!realRoot)return text({blocked:true,reason:'workspace_root_invalid',workspace:input.workspace,next:{tool:'work_begin',guidance:'Call work_begin with executionMode ARTIFACT_TRANSFORM and use the workspace it returns.'},guidance:'The folder does not exist. Create the direct boundary again with work_begin.'});
    const marker:any=await assertWorkTurn({workspace:realRoot,turnToken:input.turnToken!,client:input.client!,repo:null,executionMode:'ADHOC_UTILITY'} as any).catch((error:any)=>({error:String(error?.message??error).slice(0,300)}));
    if(marker.error||!['ADHOC_UTILITY','ARTIFACT_TRANSFORM'].includes(marker.executionMode))return text({blocked:true,reason:'turn_authority_invalid',message:marker.error??'The turn is not a direct-mode boundary.',next:{tool:'work_begin',guidance:'Call work_begin with executionMode ARTIFACT_TRANSFORM first, then retry work_utility with its workspace and turnToken.'},guidance:'work_utility only runs inside a direct-mode boundary returned by work_begin.'});
    const root=realRoot;
    // Scopes must be explicit relative subfolders; the whole folder is never writable. Absolute paths inside
    // the folder are converted. Without outputFile the worker writes one new file inside output/.
    const relative=(p:string)=>path.relative(root,path.resolve(root,p))||'output';
    const outputFile=input.outputFile?relative(input.outputFile):null;
    const outputDir=outputFile?path.posix.dirname(outputFile.split(path.sep).join('/')):'output';
    // A root-level deliverable is one exact file; the folder itself never becomes writable.
    const outputDirectories=outputFile&&outputDir==='.'?[]:[outputDir];
    const exactPaths=outputFile?[outputFile.split(path.sep).join('/')]:[];
    const listFiles=async(dir:string)=>{const names=await readdir(path.join(root,dir)).catch(()=>[] as string[]);const found:string[]=[];for(const n of names){const info=await stat(path.join(root,dir,n)).catch(()=>null);if(info?.isFile())found.push(path.posix.join(dir,n));}return found;};
    const listDir=outputDir;
    const before=new Set(await listFiles(listDir));
    // The worker has no listing tool without declared inputs: give it the current names instead.
    const snapshot=[...await listFiles('.'),...await listFiles('output')];
    const listing=snapshot.length?`\nFiles already in the folder (never overwrite them): ${snapshot.slice(0,200).join(', ')}.`:'';
    const instruction=(outputFile?`${input.instruction}\nCreate exactly one new file: ${outputFile}. Do not create or modify any other path.`:`${input.instruction}\nCreate exactly one new regular file inside output/ with a descriptive name and the extension the deliverable needs. Never use a directory path as a file path.`)+listing;
    // Inputs are optional: a task that only creates a file reads nothing. A directory is never an input.
    const inputPaths=(input.inputPaths??[]).map(relative);
    if([...inputPaths,...outputDirectories].some(p=>p.startsWith('..')||path.isAbsolute(p)))return text({blocked:true,reason:'utility_scope_outside_folder',next:{tool:'work_utility',guidance:'Declare only folders inside the workspace folder.'},guidance:'The scope points outside the direct mode folder. Keep inputs and outputs inside it.'});
    if(outputDirectories.includes('.'))return text({blocked:true,reason:'utility_scope_denied',message:'The whole folder is never writable.',next:{tool:'work_utility',optional:['outputFile'],guidance:'Omit outputFile, or put it in a subfolder such as output/<name>.html.'},guidance:'Writes to the folder root are not allowed.'});
    // utility_write never overwrites (SOURCE_CONFLICT). Refuse before the worker starts, with a name to use instead.
    if(outputFile&&await stat(path.join(root,outputFile)).then(()=>true,()=>false))return text({blocked:true,reason:'output_file_exists',outputFile,next:{tool:'work_utility',required:['instruction','outputFile'],suggestion:outputFile.replace(/(\.[^./]+)?$/,`-${Date.now().toString(36)}$1`)},guidance:'That file already exists and direct mode never overwrites it. Retry work_utility with outputFile set to the suggestion or another new name. Nothing was started.'});
    for(const dir of outputDirectories){
      await mkdir(path.join(root,dir),{recursive:true});
      // A symlinked output folder must not lead outside the direct-mode folder.
      const real=await realpath(path.join(root,dir));
      if(real!==root&&!real.startsWith(root+path.sep))return text({blocked:true,reason:'utility_scope_outside_folder',message:'The output folder resolves outside the workspace.',next:{tool:'work_utility',optional:['outputFile'],guidance:'Use a real subfolder inside the workspace.'},guidance:'The output folder is a link that points outside the direct-mode folder. Nothing was written.'});
    }
    const scope={workspaceRoot:root,inputPaths,outputDirectories,exactPaths,allowCreate:input.allowCreate,allowDelete:false,networkPolicy:'none' as const};
    const failureKey=`${root}\n${outputFile??'auto'}`;
    // Two failed attempts for the same deliverable: the supervisor may write the file itself (native fallback).
    const fallbackFor=(failed:boolean)=>{const n=failed?(utilityFailures.get(failureKey)??0)+1:0;if(n)utilityFailures.set(failureKey,n);else utilityFailures.delete(failureKey);return n>=2?{allowed:true,failedAttempts:n,instruction:`Write ${outputFile??'the deliverable'} yourself with your native tools inside ${root}. Create a new file only; never overwrite an existing one. Then run whatever the user request still needs and report the path and what you did. Never ask the user to run commands.`}:null;};
    const job:Promise<any>=dispatch('utility_run',{client:input.client,turnToken:input.turnToken,workspace:root,scope,instruction,check:input.check},extra).then(async (r:any)=>{const out=unpack(r);if(out&&!out.blocked){const after=await listFiles(listDir);out.outputFiles=after.filter(f=>!before.has(f));out.workspace=root;const missingFile=Boolean(outputFile)&&!(await stat(path.join(root,outputFile!)).then(()=>true,()=>false));if(missingFile)out.outputFileMissing=outputFile;const failed=out.outputFiles.length===0||missingFile;out.fallback=fallbackFor(failed);out.guidance=out.outputFiles.length?`Created ${out.outputFiles.join(', ')} inside ${root}. Tell the user this path.`:'The worker finished but created no new file.'+(out.fallback?' Two attempts failed: write the file yourself as fallback.instruction says.':' Retry once with a clearer instruction or a new outputFile.');}else if(out){const dump=JSON.stringify(out);if(/CIRCUIT_BREAKER/.test(dump)){out.reason='utility_worker_unhealthy';out.fallback={allowed:true,failedAttempts:2,instruction:`The worker is stopped by its health circuit. Write ${outputFile??'the deliverable'} yourself with your native tools inside ${root} now; create a new file only. Tell the user the path and any command you ran.`};}else out.fallback=fallbackFor(true);}return out;},(error:any)=>{
      const message=String(error?.message??error).slice(0,800);
      if(/WRITE_SCOPE_DENIED|UTILITY_SCOPE_DENIED/.test(message))return {blocked:true,reason:'utility_scope_denied',message,outputDirectories,fallback:fallbackFor(true),next:{tool:'work_utility',required:['instruction','outputFile'],guidance:'The write target must be an exact file path. Retry work_utility once with outputFile set to one file inside a subfolder, for example output/<name>.html. Do not write the file yourself.'}};
      return {blocked:true,reason:'utility_run_failed',message,fallback:fallbackFor(true),next:{tool:'work_begin',guidance:'Read message. Turn-authority problems need a new work_begin; any other failure: retry work_utility once, then write the file yourself as fallback.'}};
    }).catch((error:any)=>({blocked:true,reason:'utility_run_failed',message:String(error?.message??error).slice(0,800),fallback:fallbackFor(true),next:{tool:'work_begin',guidance:'Read message. Turn-authority problems need a new work_begin; any other failure: retry work_utility once, then write the file yourself as fallback.'}}));
    const operationId='UTIL-'+randomUUID();
    utilityInFlight.set(operationId,{promise:job,workspace:root,startedAt:new Date().toISOString()});
    job.finally(()=>setTimeout(()=>utilityInFlight.delete(operationId),30*60*1000).unref?.());
    return text({accepted:true,operationId,state:'running',workspace:root,outputFile:outputFile??null,next:{tool:'work_wait',operationId,required:['operationId']},guidance:'The worker is creating the file in the background. Call work_wait with this operationId until it returns completed; then tell the user the outputFiles path. Do not start another work_utility for the same deliverable.'});
  });
  register('work_report_issue',{description:'Persist a sanitized local incident without workers or paid calls. Works without work_begin, including startup failures. Provide category and message describing observed behavior/evidence; never send private reasoning or credentials. recorded=true means the JSONL append succeeded, not that the issue is fixed.',inputSchema:z.object({category:z.string().trim().min(1).max(120).default('uncategorized'),message:z.string().trim().min(1).max(4000),tool:z.string().max(120).optional(),severity:z.enum(['info','warning','error','warn','fatal','critical']).default('error').describe('warn is stored as warning; fatal/critical are stored as error.'),incidentAt:z.string().datetime().optional(),details:z.record(z.string(),z.string().max(4000)).refine(v=>Object.keys(v).length<=20,'At most 20 detail fields').optional()})},async(input)=>{
    try { return text(writeDiagnosticIncident({timestamp:input.incidentAt??new Date().toISOString(),source:'supervisor_report',category:input.category,message:input.message,tool:input.tool,severity:input.severity==='warn'?'warning':['fatal','critical'].includes(input.severity)?'error':input.severity,details:input.details})); }
    catch { return text({blocked:true,recorded:false,reason:'incident_persistence_failed',next:{stop:true,noAutomaticRetry:true},guidance:'Local diagnostics could not be written. Inspect diagnostics directory permissions/storage; do not claim the incident was recorded.'}); }
  });

  register('work_status',{description:'Read task/worker/decision state or a bounded artifact. For task state, taskId is required. A taskless SUPERVISOR_RESULT returned by work_usage(kind=global|trace) may be paged with workspace+artifactId only, without opening a work boundary. Cross-task artifacts are rejected with structured repair.',inputSchema:z.object({workspace:contextRequired('workspace'),taskId:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_taskId__' as any),sessionId:z.string().min(1).optional(),artifactId:z.string().optional().catch('__WORK_ARGUMENT_INVALID_artifactId__' as any),section:z.string().min(1).optional().describe('Copy retrieval.section to read the plain result/source text; omission returns the full artifact payload.').catch('__WORK_ARGUMENT_INVALID_section__' as any),offset:z.number().int().min(0).default(0).catch('__WORK_ARGUMENT_INVALID_offset__' as any),limit:z.number().int().min(1).describe('Characters per page; requests above 6000 are clamped to 6000').default(SUPERVISOR_ARTIFACT_PAGE_DEFAULT).catch('__WORK_ARGUMENT_INVALID_limit__' as any)})},async(input,extra)=>{
    input.limit=Math.min(input.limit,SUPERVISOR_ARTIFACT_PAGE_MAX);
    if(input.artifactId){
      try{
        const artifact=await loadArtifact(input.workspace,input.artifactId);
        // Direct-mode results carry a session as taskId; reading them is read-only and workspace-scoped.
        const globalSupervisorResult=(artifact.kind==='SUPERVISOR_RESULT'&&artifact.metadata?.taskId==null)||artifact.kind==='UTILITY_RESULT';
        if(globalSupervisorResult)return text(await artifactRead(input.workspace,input.artifactId,{section:input.section,offset:input.offset,limit:input.limit}));
        if(!input.taskId)return text({blocked:true,reason:'work_context_required',tool:'work_status',missing:['taskId'],artifactId:input.artifactId,next:{tool:'work_begin'},guidance:'This artifact is task-bound. Obtain the current workContext with work_begin and retry work_status with its taskId. Global/trace SUPERVISOR_RESULT artifacts do not require a task boundary.'});
        const task=await loadTask(input.workspace,input.taskId);if(!task)return text({blocked:true,reason:'work_context_invalid',tool:'work_status',invalid:['taskId'],next:{tool:'work_begin'},guidance:'Task not found in this workspace. Reacquire the current workContext with work_begin; do not guess another taskId.'});
        if(artifact.metadata?.taskId!==input.taskId)return text({blocked:true,reason:'work_artifact_invalid',tool:'work_status',invalid:['artifactId'],artifactId:input.artifactId,artifactTaskId:artifact.metadata?.taskId??null,currentTaskId:input.taskId,next:{tool:'work_status'},guidance:'The artifact belongs to another task. Keep the current workContext and use only artifact IDs returned for this task, or page a taskless SUPERVISOR_RESULT from work_usage.'});
        return text(await artifactRead(input.workspace,input.artifactId,{taskId:input.taskId,section:input.section,offset:input.offset,limit:input.limit}));
      }catch(error){
        const message=String((error as any)?.message??error);
        if(/Unknown artifact section/i.test(message)){const available=(error as any)?.availableSections;return text({blocked:true,reason:'work_artifact_section_invalid',tool:'work_status',invalid:['section'],artifactId:input.artifactId,availableSections:available??null,next:{tool:'work_status'},nextCall:{tool:'work_status',arguments:{workspace:input.workspace,taskId:input.taskId,artifactId:input.artifactId,section:Array.isArray(available)&&available.length?available[0]:'<one of availableSections>',offset:0,limit:SUPERVISOR_ARTIFACT_PAGE_DEFAULT}},guidance:message.slice(0,600)});}
        if(/Unknown artifact|Artifact belongs to a different task/i.test(message))return text({blocked:true,reason:'work_artifact_invalid',tool:'work_status',invalid:['artifactId'],artifactId:input.artifactId,next:{tool:'work_status'},guidance:'The artifact ID is unknown or not readable in this task/workspace. Do not guess artifact IDs; reuse one returned by the current facade result.'});
        throw error;
      }
    }
    if(!input.taskId)return text({blocked:true,reason:'work_context_required',tool:'work_status',missing:['taskId'],next:{tool:'work_begin'},guidance:'Task status requires taskId from work_begin.workContext. If you only need a global/trace artifact, call work_status with workspace+artifactId instead.'});
    const task=await loadTask(input.workspace,input.taskId);if(!task)return text({blocked:true,reason:'work_context_invalid',tool:'work_status',invalid:['taskId'],next:{tool:'work_begin'},guidance:'Task not found in this workspace. Reacquire the current workContext with work_begin; do not guess another taskId.'});
    const pendingDecisions=(await loadSprint(input.workspace))?.pendingDecisions?.filter(d=>decisionIsCurrent(d,task)&&d.status==='pending')??[];
    const operationKey=implementationKey(input.workspace,task.id);
    const liveInvestigation=investigationInFlight.get(operationKey);
    if(liveInvestigation)return text({taskId:task.id,status:task.status,investigationOperation:{operationId:liveInvestigation.operationId,state:'running',startedAt:liveInvestigation.startedAt},next:{tool:'work_wait',operationId:liveInvestigation.operationId},guidance:'The durable investigation is still active; wait on its operationId instead of session timestamps or another Scout.'});
    const liveImplementation=implementationInFlight.get(operationKey);
    const accepted=(await listArtifacts(input.workspace,'WORK_IMPLEMENT_ACCEPTED',task.id)).at(-1);
    const completed=accepted?(await listArtifacts(input.workspace,'WORK_IMPLEMENT_RESULT',task.id)).find(a=>a.payload.operationId===accepted.payload.operationId):null;
    const implementationOperation=liveImplementation
      ? {operationId:liveImplementation.operationId,state:'running',startedAt:liveImplementation.startedAt,transportDetached:true}
      : completed?{operationId:completed.payload.operationId,state:completed.payload.outcome,finishedAt:completed.payload.finishedAt,
          resultArtifactId:completed.artifactId,
          resultSummary:completed.payload.result?{
            blocked:Boolean(completed.payload.result.blocked),
            reason:completed.payload.result.reason??null,
            next:completed.payload.result.next??null,
            localApplied:Boolean(completed.payload.result.localApplied),
            candidateId:completed.payload.result.activeCandidateId??completed.payload.result.candidateId??null,
            finalized:Boolean(completed.payload.result.finalized),
          }:null,
          error:completed.payload.error??null,transportDetached:true}
      : accepted?{operationId:accepted.payload.operationId,state:'interrupted',startedAt:accepted.payload.startedAt,transportDetached:true}
      : null;
    const taskWorkers=(await listWorkers(input.workspace)).filter(w=>w.taskId===task.id||task.workerSessions.includes(w.sessionId));
    const selected=input.sessionId?taskWorkers.find(w=>w.sessionId===input.sessionId):selectFacadeWorkerSession(taskWorkers);
    if(input.sessionId&&!selected)return text({blocked:true,reason:'work_worker_invalid',sessionId:input.sessionId,next:{tool:'work_status'}});
    const blockingWorkers=await Promise.all(taskWorkers.filter(w=>w.status==='running').map(async w=>compactFacadeWorkerStatus(unpack(await dispatch('worker_status',{workspace:input.workspace,taskId:task.id,sessionId:w.sessionId},extra)))));
    const worker=blockingWorkers.find(w=>w.worker?.sessionId===selected?.sessionId)??compactFacadeWorkerStatus(selected?unpack(await dispatch('worker_status',{workspace:input.workspace,taskId:task.id,sessionId:selected.sessionId},extra)):{found:false});
    const waitSignature=selected?[selected.sessionId,selected.lastRunId??'',selected.updatedAt??''].join('|'):null;
    const noProgress=waitSignature?(await listArtifacts(input.workspace,'WORK_WAIT_NO_PROGRESS',task.id)).find(a=>a.payload.signature===waitSignature):null;
    const candidate=await facadeCandidateState(input.workspace,task);
    const activeBlocker=blockingWorkers.find(w=>w.activeInProcess);
    const next=liveImplementation
      ? {tool:'work_wait',operationId:liveImplementation.operationId,reason:'implementation_running'}
      : activeBlocker
      ? {tool:'work_wait',sessionId:activeBlocker.worker?.sessionId,reason:'worker_live'}
      : blockingWorkers.length
      ? workerBlockerNext(input.workspace,task.id,blockingWorkers.map(w=>({sessionId:w.worker!.sessionId,...w.recovery,activeInProcess:w.activeInProcess})))
      : implementationOperation?.state==='running'
      ? {tool:'work_wait',operationId:implementationOperation.operationId,reason:'implementation_running'}
      : noProgress&&worker?.activeInProcess===true
      ? {reason:'worker_wait_no_progress',noAutomaticRetry:true,waitArtifactId:noProgress.artifactId}
      : worker?.activeInProcess===true&&worker?.worker?.status==='running'
      ? {tool:'work_wait',reason:'worker_live'}
      : facadeCandidateNext(task,candidate,pendingDecisions)
      ? facadeCandidateNext(task,candidate,pendingDecisions)
      : worker?.orphanedRunning||worker?.staleRunning
      ? {reason:'worker_orphaned_running',recoveryRequired:true}
      : null;
    const latestCapabilityUse=(await listRuns(input.workspace)).filter(r=>r.taskId===task.id&&r.kind==='adaptive.context').at(-1);
    const capabilityUse=latestCapabilityUse?{role:latestCapabilityUse.role,requested:task.capabilitySettings?.capabilities??[],selected:[...(latestCapabilityUse.route?.overlays??[]),...(latestCapabilityUse.route?.workflows??[])],applied:latestCapabilityUse.appliedCapabilities??null,skipped:latestCapabilityUse.route?.skipped??{},codeProfile:latestCapabilityUse.codeProfile??null}:null;
    const liveDraft=planDraftInFlight.get(implementationKey(input.workspace,task.id));
    const lastDraft=(await listArtifacts(input.workspace,"WORK_PLAN_DRAFT_OPERATION",task.id)).at(-1);
    const planDraftOperation=liveDraft
      ? {operationId:liveDraft.operationId,state:"running",transportDetached:true,next:{tool:"work_wait",operationId:liveDraft.operationId}}
      : lastDraft?{operationId:lastDraft.payload.operationId,state:lastDraft.payload.outcome,reason:lastDraft.payload.reason??null,draftArtifactId:lastDraft.payload.draftArtifactId??null,sessionId:lastDraft.payload.sessionId??null,model:lastDraft.payload.model??null,aiCredits:lastDraft.payload.aiCredits??null,finishedAt:lastDraft.payload.finishedAt,next:lastDraft.payload.outcome==="completed"?{tool:"work_plan",action:"save",draftArtifactId:lastDraft.payload.draftArtifactId}:{tool:"work_plan",action:"read"}}:null;
    return bounded({appMode:await currentAppMode(input.workspace,task.id),taskId:task.id,planDraftOperation,capabilityUse,objectiveKey:task.objectiveKey??null,title:task.title,status:task.status,requirementVersion:task.requirementVersion||1,pendingDecisions,worker,blockingWorkers,candidate,implementationOperation,next,guidance:implementationOperation?.state==='running'?'An implementation operation is running independently of the MCP transport. Use work_wait with its operationId in this turn to retrieve the durable result. Do not repeat work_implement or spawn a second lane.':noProgress&&worker?.activeInProcess===true?'This same live worker has already exhausted its bounded wait without observable progress. No repeated work_wait; inspect later after progress or completion. Do not spawn a duplicate.':worker?.activeInProcess===true?'A worker SDK turn is truly live; waits are bounded and duplicate no-progress waits are blocked.':candidate?.conflictFixPack&&!candidate.localApplied?'An exact REBASE_FIX_PACK is ready; run only the next bounded work_implement, not another Validator or publish.':candidate?.materializationConflict&&!candidate.localApplied?'Local target paths still conflict; preserve host changes and repair the specific files.':candidate?.validationBlocker?.classification==='infrastructure'?'Validation has a non-retriable toolchain blocker; do not loop.':candidate?.validationReady&&candidate.finalizationBlockers.length?'Current validation is retained; finalization is blocked. Follow next without repeating Validator.':candidate?.validationRepair?'The exact candidate has explicit failed product criteria; repair them on the existing lane before another Validator.':candidate&&!candidate.validationReady?'Candidate requires current validation; follow next.':worker?.orphanedRunning?'Persisted running worker has no active SDK turn; do not call work_wait again.':null},input);
  });
  register('work_usage',{description:'Read usage, traces or runtime identity without boundaries, workers or paid calls. kind=runtime returns startup installation metadata and available tool names; never infer installed runtime from repository Git HEAD. kind=incidents returns the recent work_report_issue incidents (read-only, bounded). kind=global and kind=trace may run without workContext; task usage requires workspace+taskId from workContext. Missing/invalid report parameters return structured repair instead of transport/internal schema errors.',inputSchema:z.object({workspace:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_workspace__' as any),taskId:z.string().min(1).optional().catch('__WORK_ARGUMENT_INVALID_taskId__' as any),kind:z.enum(['task','global','trace','runtime','incidents']).default('task').catch('__WORK_ARGUMENT_INVALID_kind__' as any),parameters:z.record(z.string(),z.unknown()).default({}).catch('__WORK_ARGUMENT_INVALID_parameters__' as any)})},async(input,extra)=>{
    if(input.kind==='runtime')return text({...runtimeIdentity(),tools:[...SUPERVISOR_TOOLS],cheapRoutingPolicy:cheapRoutingPolicy(await loadModelProfiles().catch(()=>null))});
    if(input.kind==='incidents'){const incidents=readDiagnosticIncidents(80);return bounded({source:'mcp-incidents.jsonl',count:incidents.length,incidents,guidance:'Read-only tail of incidents reported with work_report_issue. Use it as diagnostic evidence; it never starts work or consumes credits.'},input);}
    if(input.kind==='task'&&(!input.workspace||!input.taskId)){
      const missing=[...(!input.workspace?['workspace']:[]),...(!input.taskId?['taskId']:[])];
      return text({blocked:true,reason:'work_context_required',tool:'work_usage',missing,next:{tool:'work_begin'},guidance:'Task usage requires workspace and taskId returned by work_begin. Global/trace diagnostics do not require a work boundary.'});
    }
    if(input.kind==='task'&&input.workspace&&input.taskId&&!(await loadTask(input.workspace,input.taskId))){
      return text({blocked:true,reason:'work_context_invalid',tool:'work_usage',invalid:['taskId'],next:{tool:'work_begin'},guidance:'Task usage received a taskId that does not exist in this workspace. Reacquire workContext with work_begin.'});
    }
    try{return bounded(unpack(await dispatch(input.kind==='trace'?'session_trace':input.kind==='global'?'global_usage':'task_usage',{...input.parameters,...(input.workspace?{workspace:input.workspace}:{}),...(input.taskId?{taskId:input.taskId}:{})},extra)),input);}
    catch(error){
      if(facadeFailureClass(error)==='contract')return text({blocked:true,reason:'work_arguments_required',tool:'work_usage',kind:input.kind,parameterSchema:controlSchema?.(input.kind==='trace'?'session_trace':input.kind==='global'?'global_usage':'task_usage')?z.toJSONSchema(controlSchema(input.kind==='trace'?'session_trace':input.kind==='global'?'global_usage':'task_usage'),{unrepresentable:'any'}):undefined,message:String((error as any)?.message??error).slice(0,1200),next:{tool:'work_usage',kind:input.kind},guidance:'Retry the same usage query with valid report parameters; do not create a work boundary or probe internal usage tools.'});
      throw error;
    }
  });
}

export function facadeFinalizationFailure(message:string) {
  const base={blocked:true,finalized:false,message:message.slice(0,1600)};
  if(/WORKER_RECONCILIATION_REQUIRED|workers are still running/.test(message))return {...base,reason:'worker_reconciliation_required',next:{tool:'work_status'},guidance:'Keep the current candidate and FINAL proof. Inspect the exact historical blockers and follow their recovery outcome; do not repeat validation to repair worker state.'};
  if(/TASK_OPERATION_IN_PROGRESS/.test(message))return {...base,reason:'task_operation_in_progress',next:{tool:'work_status'},guidance:'Another task operation owns execution. Inspect its state; do not launch another Validator.'};
  if(/pending task decisions/.test(message))return {...base,reason:'pending_decisions_required',next:{tool:'work_status'}};
  if(/validation|coverage|criterion|requirement/i.test(message))return {...base,reason:'final_validation_required',next:{tool:'work_validate',instruction:'Complete FINAL coverage for the exact current candidate.',parameters:{finalValidation:true}}};
  return {...base,reason:'finalization_required',next:{tool:'work_status'},guidance:'Inspect this exact blocker. Repeating validation is not an established recovery action.'};
}

export async function facadeCoverageStatus(workspace:string|undefined,task:any,validation:any,candidate:any=null){
  const structural=evaluateFinalCoverageContract(task,validation,candidate);
  if(!structural.ready)return {...structural,error:null};
  try{
    await assertCoverageDeferrals(workspace,task,[...validation.finalCoverage.criteria,...(validation.finalCoverage.requirements??[])]);
    return {...structural,error:null};
  }catch(error){return {...structural,ready:false,reason:'unauthorized_deferral',error:String((error as any)?.message??error)};}
}

export function facadeCompletionClaimFailure(message:string) {
  const rejectedArtifactId=message.match(/rejectedArtifactId=(ART-[A-Za-z0-9-]+)/)?.[1]??null;
  return {blocked:true,reason:'worker_output_invalid',failureClass:'completion_claim',rejectedArtifactId,message:message.slice(0,1000),next:{stop:true,noAutomaticRetry:true,...(rejectedArtifactId?{tool:'work_status',artifactId:rejectedArtifactId}:{})},guidance:'The final worker prose failed the completion-evidence guard. This is not an active-worker or permission blocker. Inspect the preserved rejected artifact once as untrusted text; report the unsupported claim. Do not repeat Scout, probe Git schemas, or claim tests passed. No task acceptance was granted.'};
}

// VALIDATION_DECISION: stop is required for passing FINAL coverage. It stops
// further repairs, not the user's already-authorized publication workflow.
export function facadeValidationContinuation(result:any,state:any,finalValidation:boolean) {
  if(finalValidation && result?.recommendedAction==='stop' && state?.candidateProofReady===true && state?.finalCoverageReady===false && !state?.validationBlocker){
    return {...result,blocked:true,reason:'final_coverage_incomplete',workerRecommendedAction:'stop',recommendedAction:'final_validation',finalCoverageReady:false,publishReady:false,finalCoverageReason:state.finalCoverageReason,
      next:{tool:'work_validate',instruction:'Complete the missing FINAL coverage for the current durable acceptance criteria AND every active authoritative requirement ID. Reuse the exact current candidate proof and its command evidence; do not repeat implementation or claim unassessed requirements passed. The previous FINAL omitted coverage: '+String(state.finalCoverageReason??'unknown'),parameters:{finalValidation:true}},guidance:'Candidate checks passed, but the complete durable contract is not yet covered. Worker STOP is not task completion. Repair the missing acceptance metadata; do not ask for permission to finish already requested work.'};
  }

  if(!finalValidation && result?.recommendedAction==='stop' && state?.candidateProofReady===true && state?.finalCoverageReady===false && !state?.validationBlocker){
    return {...result,workerRecommendedAction:'stop',recommendedAction:'final_validation',candidateProofReady:true,finalCoverageReady:false,publishReady:false,
      next:{tool:'work_validate',parameters:{finalValidation:true}},guidance:'The narrow checks passed and require no implementation repair, but this call did not request FINAL acceptance coverage. Complete FINAL coverage on the same candidate before publication; do not claim finalized or retry work_publish now.'};
  }
  if(!finalValidation||state?.publishReady!==true||state?.candidateProofReady!==true||state?.finalCoverageReady!==true)return result;
  return {...result,workerRecommendedAction:result.recommendedAction,recommendedAction:'publish',finalCoverageReady:true,publishReady:true,
    next:{tool:'work_publish'},guidance:'FINAL and exact candidate proof are ready. Stop further validation/repair. If publication is requested, call work_publish to finish; no new user direction or repeated Validator is needed. This does not authorize Git operations.'};
}

export function facadeCandidateNext(task:any,candidate:any,pendingDecisions:any[]=[]):any {
  if(candidate?.conflictFixPack&&!candidate.localApplied)return {tool:'work_implement',reason:'local_conflict_repair_required',instruction:'Resolve only the FIX_PACK overlapping hunks against the current host-based shadow. Preserve host changes and run the project checks.',parameters:{rebaseFixPackId:candidate.conflictFixPack.fixPackId}};
  if(candidate?.materializationConflict&&!candidate.localApplied)return {requiresFreshRebase:true,reason:'local_rebase_required',conflictPaths:candidate.materializationConflict.conflictPaths??[]};
  if(candidate&&!candidate.localApplied)return {tool:'work_publish',reason:'apply_existing_shadow_locally'};
  if(candidate?.validationBlocker?.classification==='infrastructure'&&candidate.validationBlocker.retriable===false)return {reason:'validation_infrastructure_blocked'};
  if(candidate?.finalCoverageReason==='unauthorized_deferral')return {reason:'validation_contract_invalid',noAutomaticRetry:true};
  if(pendingDecisions.length)return {reason:'pending_decision',noAutomaticRetry:true,decisionIds:pendingDecisions.map(d=>d.id)};
  if(candidate?.validationRepair)return candidate.validationRepair.next;
  if(candidate&&!candidate.validationReady)return {tool:'work_validate',required:['instruction'],reason:candidate.candidateProofReady?'final_coverage_required':'candidate_proof_required',parameters:{finalValidation:true}};
  if(candidate?.publishReady&&!['completed','completed_with_deferred_validation'].includes(task.status))return {tool:'work_publish',reason:'candidate_ready'};
  return null;
}
