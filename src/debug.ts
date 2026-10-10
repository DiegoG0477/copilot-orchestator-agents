import {assertBlocker} from './intelligence.js';
import path from 'node:path';
import {commandFamily} from './commandpolicy.js';
import * as z from 'zod/v4';
import {defineTool} from '@github/copilot-sdk';
import {createHash} from 'node:crypto';
import {latestArtifact,saveArtifact,loadArtifact,listArtifacts} from './artifacts.js';
import {loadTask} from './state.js';
import {serialized} from './failures.js';
import {bugIntent} from './capability-router.js';
import {captureWorktree} from './progress.js';
export const debugSchema=z.object({revision:z.number().int().min(0).optional(),taskId:z.string(),requirementVersion:z.number().int().min(1),symptom:z.string().min(1),phase:z.enum(['OBSERVE','REPRODUCE','ISOLATE','HYPOTHESIS','FIX','VERIFY','ARCHITECTURE_REVIEW']),observations:z.array(z.object({artifactId:z.string(),component:z.string().optional(),boundary:z.enum(['input','output','config','failure']).optional()})),reproduction:z.object({status:z.enum(['not-attempted','reproduced','not-reproducible','blocked']),commandOrSteps:z.array(z.string()).optional(),evidence:z.array(z.string()).default([])}),recentChangesChecked:z.boolean(),recentChangesEvidenceId:z.string().optional(),sourceObservationFailed:z.boolean().optional(),fixSourceHash:z.string().optional(),lastFailedSourceHash:z.string().optional(),componentBoundariesChecked:z.array(z.string()),hypotheses:z.array(z.object({id:z.string(),statement:z.string().min(1),status:z.enum(['active','rejected','confirmed']),evidence:z.array(z.string()),boundedTest:z.string().optional()})),fixAttempts:z.number().int().min(0),confirmedRootCause:z.string().optional(),deterministicEvidenceId:z.string().optional(),architectureReviewEvidenceId:z.string().optional()});
export function localizedCompilerFailure(result:any){const text=String(result?.stderr??'')+'\n'+String(result?.stdout??'');return /(?:[^\s]+\(\d+,\d+\):\s*error TS\d+|[^\s]+:\d+:\d+[^\n]*error|[^\s]+\.java:\[\d+,\d+\])/.test(text)||(/SyntaxError/.test(text)&&/[^\s]+\.(?:js|mjs|cjs|py):\d+/.test(text));}
export type DebugPack=z.infer<typeof debugSchema>;
// Worker assertions and runtime observations have separate authority. There is
// no mapping from removed public fields to their private persisted equivalents.
export const workerDebugSchema=debugSchema.omit({revision:true,fixAttempts:true,fixSourceHash:true,lastFailedSourceHash:true,deterministicEvidenceId:true,sourceObservationFailed:true}).strict();
export async function currentDebug(workspace:string|undefined,task:any){const a=await latestArtifact(workspace,'DEBUG_PACK',task.id);return a?.metadata.requirementVersion===(task.requirementVersion||1)?a:null;}
function executionForbidden(task:any){return (task.executionPolicy?.runTests===false||task.workflowConstraints?.testsRequired===false)&&(task.executionPolicy?.runBuild===false||task.workflowConstraints?.buildRequired===false);}
export async function ensureDebugPack(workspace:string|undefined,task:any){if(!bugIntent(task.goal??'')||task.workKind==='documentation')return null;return serialized(`debug:${workspace}:${task.id}`,async()=>{
  const previous=await currentDebug(workspace,task);
  const legacyPolicyLimit=previous?.payload.reproduction.status==='blocked'&&(await Promise.all(previous.payload.reproduction.evidence.map((id:string)=>loadArtifact(workspace,id)))).some(a=>a.kind==='BLOCKER_PACK'&&a.payload.policyLimited===true);
  if(executionForbidden(task)&&(!previous||previous.payload.reproduction.status==='not-attempted'||legacyPolicyLimit)){
    const limit=await saveArtifact(workspace,'EXECUTION_POLICY_LIMIT',{reason:'USER_POLICY',testsAllowed:false,buildAllowed:false,runtimeVerification:'unavailable',executionPolicy:task.executionPolicy,workflowConstraints:task.workflowConstraints},{taskId:task.id,requirementVersion:task.requirementVersion||1});
    const blocked=await saveArtifact(workspace,'DEBUG_PACK',{...(previous?.payload??{taskId:task.id,requirementVersion:task.requirementVersion||1,symptom:task.goal,observations:[],recentChangesChecked:false,componentBoundariesChecked:[],hypotheses:[],fixAttempts:0}),revision:(previous?.payload.revision??0)+1,phase:'OBSERVE',reproduction:{status:'blocked',evidence:[limit.artifactId]}},{taskId:task.id,requirementVersion:task.requirementVersion||1});return loadArtifact(workspace,blocked.artifactId);
  }
  if(previous)return previous;
  const created=await saveArtifact(workspace,'DEBUG_PACK',{taskId:task.id,requirementVersion:task.requirementVersion||1,symptom:task.goal,phase:'OBSERVE',observations:[],reproduction:{status:'not-attempted',evidence:[]},recentChangesChecked:false,componentBoundariesChecked:[],hypotheses:[],fixAttempts:0},{taskId:task.id,requirementVersion:task.requirementVersion||1});return loadArtifact(workspace,created.artifactId);
});}
async function currentEvidence(workspace:string|undefined,task:any,id:string){const a=await loadArtifact(workspace,id);if(a.metadata.taskId!==task.id||a.metadata.requirementVersion!==(task.requirementVersion||1))throw new Error('DEBUG_EVIDENCE_STALE');return a;}
async function saveDebugPack(workspace:string|undefined,input:DebugPack){
  const pack=debugSchema.parse(input),task=await loadTask(workspace,pack.taskId);if(!task||pack.requirementVersion!==(task.requirementVersion||1))throw new Error('DEBUG_EVIDENCE_STALE');
  const prior=await currentDebug(workspace,task);if(pack.fixAttempts<(prior?.payload.fixAttempts??0))throw new Error('DEBUG_ATTEMPTS_CANNOT_RESET');
  if(pack.hypotheses.filter(h=>h.status==='active').length>1)throw new Error('DEBUG_SINGLE_HYPOTHESIS_REQUIRED');
  for(const id of [...pack.observations.map(o=>o.artifactId),...pack.reproduction.evidence,...pack.hypotheses.flatMap(h=>h.evidence)])await currentEvidence(workspace,task,id);
  if(pack.reproduction.status==='reproduced'){
    if(!pack.reproduction.evidence.length)throw new Error('DEBUG_REPRODUCTION_EVIDENCE_REQUIRED');
    const evidence=await Promise.all(pack.reproduction.evidence.map(id=>currentEvidence(workspace,task,id)));
    if(!evidence.some(a=>a.kind==='PROCESS_RESULT'&&typeof a.payload.sourceHash==='string'&&!a.payload.sourceChangedDuringExecution&&a.payload.result?.exitCode!==0&&Number.isFinite(a.payload.result?.exitCode)&&!a.payload.result?.timedOut))throw new Error('DEBUG_REPRODUCTION_PROCESS_REQUIRED');
  }
  if(pack.reproduction.status==='blocked'){
    const evidence=await Promise.all(pack.reproduction.evidence.map(id=>currentEvidence(workspace,task,id)));
    for(const a of evidence.filter(a=>a.kind==='BLOCKER_PACK'))assertBlocker(a.payload);
    if(evidence.some(a=>a.kind==='EXECUTION_POLICY_LIMIT')&&!executionForbidden(task))throw new Error('DEBUG_POLICY_LIMIT_STALE');
    if(!evidence.some(a=>a.kind==='EXECUTION_POLICY_LIMIT'&&a.payload.reason==='USER_POLICY'&&a.payload.testsAllowed===false&&a.payload.buildAllowed===false||a.kind==='BLOCKER_PACK'&&a.payload.confidence==='confirmed'))throw new Error('DEBUG_BLOCKER_EVIDENCE_REQUIRED');
  }
  if(pack.recentChangesChecked){if(!pack.recentChangesEvidenceId)throw new Error('DEBUG_RECENT_CHANGES_EVIDENCE_REQUIRED');const changes=await currentEvidence(workspace,task,pack.recentChangesEvidenceId);if(changes.kind!=='GIT_INSPECTION'||!['log','diff','show','status'].includes(changes.payload.operation))throw new Error('DEBUG_RECENT_CHANGES_EVIDENCE_REQUIRED');}
  if(pack.deterministicEvidenceId){const a=await currentEvidence(workspace,task,pack.deterministicEvidenceId);if(a.kind!=='PROCESS_RESULT'||!localizedCompilerFailure(a.payload.result)||a.payload.result?.exitCode===0||a.payload.result?.timedOut)throw new Error('DEBUG_DETERMINISTIC_LOCATION_REQUIRED');}
  if(pack.architectureReviewEvidenceId){const a=await currentEvidence(workspace,task,pack.architectureReviewEvidenceId);if(!['ADVISOR_PACK','CRITIC_PACK','ARCHITECTURE_REVIEW'].includes(a.kind)||a.payload.fixAttempts!==pack.fixAttempts)throw new Error('DEBUG_ARCHITECTURE_REVIEW_REQUIRED');}
  if(pack.fixAttempts>=3 && !pack.architectureReviewEvidenceId)pack.phase='ARCHITECTURE_REVIEW';
  pack.revision=(prior?.payload.revision??0)+1;
  return saveArtifact(workspace,'DEBUG_PACK',pack,{taskId:task.id,requirementVersion:pack.requirementVersion});
}
export async function recordDebugPack(workspace:string|undefined,input:DebugPack){return serialized(`debug:${workspace}:${input.taskId}`,()=>saveDebugPack(workspace,input));}
export async function recordWorkerDebug(workspace:string|undefined,input:z.infer<typeof workerDebugSchema>){
  const claims=workerDebugSchema.parse(input);
  return serialized(`debug:${workspace}:${claims.taskId}`,async()=>{
    const task=await loadTask(workspace,claims.taskId);if(!task)throw new Error('Unknown task');
    const prior=await currentDebug(workspace,task);
    const pack={...prior?.payload,...claims,fixAttempts:prior?.payload.fixAttempts??0} as DebugPack;
    for(const key of ['fixSourceHash','lastFailedSourceHash','deterministicEvidenceId','sourceObservationFailed'] as const){
      if(prior?.payload[key]!==undefined)(pack as any)[key]=prior.payload[key];else delete pack[key];
    }
    const observations=new Map((prior?.payload.observations??[]).map((o:any)=>[o.artifactId,o]));
    for(const o of claims.observations)observations.set(o.artifactId,o);
    pack.observations=[...observations.values()] as DebugPack['observations'];
    // A prose phase cannot erase an observed fix or an architecture gate.
    if(['FIX','VERIFY'].includes(prior?.payload.phase)||prior?.payload.phase==='ARCHITECTURE_REVIEW'&&!claims.architectureReviewEvidenceId&&!prior.payload.architectureReviewEvidenceId)pack.phase=prior!.payload.phase;
    if(prior?.payload.reproduction.status==='reproduced')pack.reproduction=prior.payload.reproduction;
    return saveDebugPack(workspace,pack);
  });
}
/** Account for invocation boundaries, including failed commands that edit files.
 * This is not a claim of mediation before arbitrary shell edits. */
export async function observeDebugExecution(workspace:string|undefined,taskId:string,processId:string,beforeHash:string,afterHash:string){
  return serialized(`debug:${workspace}:${taskId}`,async()=>{
    const task=await loadTask(workspace,taskId);if(!task)return;
    const debug=await currentDebug(workspace,task);if(!debug)return;
    const process=await currentEvidence(workspace,task,processId);
    if(process.kind!=='PROCESS_RESULT')throw new Error('DEBUG_PROCESS_RESULT_REQUIRED');
    const pack={...debug.payload} as DebugPack,result=process.payload.result;
    delete pack.sourceObservationFailed;
    if(beforeHash!==afterHash){
      pack.fixSourceHash=afterHash;delete pack.deterministicEvidenceId;
      if(pack.phase!=='ARCHITECTURE_REVIEW')pack.phase='FIX';
      return saveDebugPack(workspace,pack);
    }
    if(!Number.isFinite(result?.exitCode)||result.exitCode===0||result.timedOut||result.outputIncomplete){if(debug.payload.sourceObservationFailed)return saveDebugPack(workspace,pack);return;}
    if(pack.observations.some(o=>o.artifactId===processId))return;
    pack.observations=[...pack.observations,{artifactId:processId,boundary:'failure'}];
    if(pack.fixSourceHash){
      if(pack.fixSourceHash!==pack.lastFailedSourceHash){pack.fixAttempts++;pack.lastFailedSourceHash=pack.fixSourceHash;delete pack.architectureReviewEvidenceId;}
      pack.phase=pack.fixAttempts>=3?'ARCHITECTURE_REVIEW':'HYPOTHESIS';
    }else{
      pack.reproduction={status:'reproduced',commandOrSteps:[process.payload.program,...(process.payload.args??[])],evidence:[processId]};pack.phase='ISOLATE';
    }
    if(localizedCompilerFailure(result))pack.deterministicEvidenceId=processId;
    return saveDebugPack(workspace,pack);
  });
}
export async function observeDebugSourceChange(workspace:string|undefined,taskId:string,afterHash:string){
  return serialized(`debug:${workspace}:${taskId}`,async()=>{
    const task=await loadTask(workspace,taskId);if(!task)return;
    const debug=await currentDebug(workspace,task);if(!debug)return;
    const pack={...debug.payload,fixSourceHash:afterHash} as DebugPack;delete pack.deterministicEvidenceId;delete pack.sourceObservationFailed;
    if(pack.phase!=='ARCHITECTURE_REVIEW')pack.phase='FIX';
    return saveDebugPack(workspace,pack);
  });
}
export async function observeDebugSourceUnknown(workspace:string|undefined,taskId:string){
  return serialized(`debug:${workspace}:${taskId}`,async()=>{
    const task=await loadTask(workspace,taskId);if(!task)return;
    const debug=await currentDebug(workspace,task);if(debug)return saveDebugPack(workspace,{...debug.payload,sourceObservationFailed:true});
  });
}
export async function assertDebugEdit(workspace:string|undefined,task:any){if(!bugIntent(task.goal??'')||task.workKind==='documentation')return;
  const a=await ensureDebugPack(workspace,task),p=a!.payload as DebugPack;
  if(p.sourceObservationFailed)throw new Error('DEBUG_SOURCE_OBSERVATION_REQUIRED: source provenance was unavailable after execution');
  if(p.fixAttempts>=3&&!p.architectureReviewEvidenceId)throw new Error('DEBUG_ARCHITECTURE_REVIEW_REQUIRED: three unsuccessful fixes; no fourth blind patch');
  if(p.deterministicEvidenceId)return;
  if(p.reproduction.status==='blocked'){
    const evidence=await Promise.all(p.reproduction.evidence.map(id=>currentEvidence(workspace,task,id)));
    if(evidence.some(a=>a.kind==='EXECUTION_POLICY_LIMIT')&&!executionForbidden(task))throw new Error('DEBUG_POLICY_LIMIT_STALE');
    if(!evidence.length)throw new Error('DEBUG_BLOCKER_EVIDENCE_REQUIRED');
    for(const a of evidence.filter(a=>a.kind==='BLOCKER_PACK'))assertBlocker(a.payload);
    const sourceHash=await sourceFingerprint(task.repo);
    const observations=await Promise.all(p.observations.map(o=>currentEvidence(workspace,task,o.artifactId)));
    if(!observations.some(a=>a.kind==='SOURCE_INSPECTION'&&a.payload.sourceHash===sourceHash&&a.payload.result?.sha256))throw new Error('DEBUG_SOURCE_EVIDENCE_REQUIRED: static-only edits require current source inspection');
  }
  if(/integration|multi-component|pipeline|frontend.*backend/i.test(task.goal??'')){const boundaries=new Set(p.observations.map(o=>o.boundary).filter(Boolean));if(p.componentBoundariesChecked.length<2||!boundaries.has('input')||!boundaries.has('output'))throw new Error('DEBUG_COMPONENT_EVIDENCE_REQUIRED: observe both sides of the failing integration boundary');}
  const active=p.hypotheses.filter(h=>h.status==='active'||h.status==='confirmed');
  if(!['reproduced','blocked'].includes(p.reproduction.status)||!p.recentChangesChecked||active.length!==1||!active[0].boundedTest||!['HYPOTHESIS','FIX','VERIFY'].includes(p.phase))throw new Error('DEBUG_REPRODUCTION_GATE: reproduce, inspect recent changes and isolate one bounded hypothesis before editing');
}
export async function sourceFingerprint(repo:string){return createHash('sha256').update(JSON.stringify(Object.entries(await captureWorktree(repo,{reuseHashes:true})).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex');}
/** Scope nonassertion qualifiers to the matching clause, never the whole report. */
function affirmativeClaim(content:string, pattern:RegExp) {
  return content.split(/(?<=[.!?;])\s+|\r?\n/).some(sentence=>{
    const matches=[...sentence.matchAll(new RegExp(pattern.source,'gi'))];
    return matches.some(match=>{
      const before=sentence.slice(0,match.index).split(/[,;]|\bbut\b|\bpero\b/i).at(-1)??'';
      if (/\?\s*$/.test(sentence)) return false;
      const conditional=/\b(?:whether|if|unless|when)\b[^.!?;]*$/i.test(before);
      const verification=/\b(?:verify|check|determine|ensure|comprobar|verificar)\s+(?:that\s+|whether\s+|si\s+)?(?:(?:the|las|los|offline)\s+)*$/i.test(before);
      const negated=/\b(?:no|not|ninguna?|sin)\s+$/i.test(before);
      return !conditional&&!verification&&!negated;
    });
  });
}
/** Literal argv only: this is evidence matching, never shell interpretation. */
function literalCheck(command:string):string[]|null {
  const argv=command.trim().split(/\s+/);
  return argv.length && argv.every(token=>/^[-A-Za-z0-9_./:=,@%+]+$/.test(token)) ? argv : null;
}
export function declaredChecks(task:any):string[][] {
  return (task.acceptanceCriteria??[]).flatMap((criterion:unknown)=>{
    if(typeof criterion!=='string')return [];
    const match=criterion.trim().match(/^(`?)([^`\r\n]+?)\1 exits with code 0\b/);
    const argv=match && literalCheck(match[2]);
    return argv ? [argv] : [];
  });
}
/** Give the runner the same eligibility list used by the claim guard. */
export function declaredCheckReporting(task:any):string {
  const checks=declaredChecks(task);
  if(!checks.length)return 'No current durable criterion declares literal argv followed by " exits with code 0". Do not emit a Declared check success line. Report the exact executed command, exitCode, PROCESS_RESULT handle and checked scope instead; do not change the criteria to make reporting eligible.';
  return 'Only these current durable argv declarations are eligible for a Declared check success line: '+JSON.stringify(checks)+'. Eligibility is not proof: use a current matching successful PROCESS_RESULT at cwd=".", with the exact actual handle and final period. Other commands must be reported as command/exitCode/scope. This rule applies EVERYWHERE, including CLAIMS_JSON and each FINAL_COVERAGE_JSON evidence string. Custom checker execution does not establish the global test/build family: even when it runs unit cases, report the exact checker argv, exitCode=0, observed case count and receipt; do not write "tests pass", "tests passed", "pruebas pasan" or "build passed" for that checker, including a named subset. A valid Declared check line does not qualify another free-text success assertion. Keep each coverage statement linked to its own exact process receipt; do not alter criteria or rerun checks to change the phrasing.';
}
function requirementDeclaredAt(task:any):number {
  const version=task.requirementVersion||1;
  if(version===1)return Date.parse(task.createdAt);
  const history=task.requirementHistory;
  return Array.isArray(history)&&history.length===version-1 ? Date.parse(history.at(-1)?.at) : NaN;
}
function assertDeclaredCheckClaims(task:any,content:string,results:any[]) {
  const declared=declaredChecks(task),declaredAt=requirementDeclaredAt(task);
  for(const line of content.split(/\r?\n/)) {
    // The evidence link belongs to this single claim. It cannot certify the
    // rest of the report, another command, or a whole test/build suite.
    if(!/^\s*(?:[-*] )?Declared check\s+`[^`\r\n]+`\s+passed\b/i.test(line))continue;
    const claim=line.match(/^\s*(?:[-*] )?Declared check `([^`\r\n]+)` passed \((ART-[a-f0-9]{24})\)\.(?=\s|$)/);
    if((line.match(/Declared check\s+`[^`\r\n]+`\s+passed\b/gi)??[]).length!==1)throw new Error('COMPLETION_CLAIM_GUARD: each declared check requires its own evidence-bearing line');
    const argv=claim && literalCheck(claim[1]);
    const receipt=claim && results.find(a=>a.artifactId===claim[2]);
    const matching=argv&&declared.some(d=>JSON.stringify(d)===JSON.stringify(argv))&&receipt&&
      receipt.payload.program===argv[0]&&JSON.stringify(receipt.payload.args??[])===JSON.stringify(argv.slice(1))&&
      receipt.payload.cwd==='.'&&receipt.payload.result?.ok!==false&&!receipt.payload.result?.outputIncomplete&&
      Number.isFinite(declaredAt)&&declaredAt<=Date.parse(receipt.createdAt);
    if(!matching)throw new Error('COMPLETION_CLAIM_GUARD: scoped declared check requires an exact predeclared argv and its current PROCESS_RESULT at cwd="."; use Declared check `command` passed (ART-...). This does not prove unrelated tests or builds.');
  }
}
export async function assertCompletionClaims(workspace:string|undefined,task:any,content:string){
  const claims:Array<{kind:string,pattern:RegExp}>=[{kind:'test',pattern:/\b(?:tests? (?:pass|passed|are passing)|pruebas (?:pasan|pasaron))\b/i},{kind:'build',pattern:/\b(?:build (?:passes|passed|succeeds|successful)|compilaci[oó]n (?:exitosa|correcta))\b/i}];
  const needs=claims.filter(c=>affirmativeClaim(content,c.pattern));const fixed=/\b(?:bug fixed|bug is fixed|regression fixed|fallo corregido)\b/i.test(content)&&!/static-only|unverified|not verified|sin verificar/i.test(content);
  const scoped=/^\s*(?:[-*] )?Declared check\s+`[^`\r\n]+`\s+passed\b/im.test(content);
  if(!needs.length&&!fixed&&!scoped)return;
  const sourceHash=task.repo?await sourceFingerprint(task.repo):null;
  const results=(await listArtifacts(workspace,'PROCESS_RESULT',task.id)).filter(a=>a.metadata.requirementVersion===(task.requirementVersion||1)&&a.payload.sourceHash===sourceHash&&a.payload.result?.exitCode===0&&!a.payload.result?.timedOut&&!a.payload.sourceChangedDuringExecution);
  assertDeclaredCheckClaims(task,content,results);
  const commands=[...content.matchAll(/`((?:npm|pnpm|yarn|mvn|gradle|go|cargo|pytest|jest|vitest) [^`\n]{1,200})`/g)].map(m=>m[1].trim().split(/\s+/));
  for(const command of commands){const family=commandFamily(command[0],command.slice(1));if(needs.some(c=>c.kind===family)&&!results.some(a=>path.basename(a.payload.program??'')===command[0]&&JSON.stringify(a.payload.args??[])===JSON.stringify(command.slice(1))))throw new Error('COMPLETION_CLAIM_GUARD: named command requires its own fresh result');}
  for(const claim of needs)if(!results.some(a=>a.payload.family===claim.kind))throw new Error('COMPLETION_CLAIM_GUARD: '+claim.kind+' success requires a fresh matching process result');
  if(fixed){const debug=await currentDebug(workspace,task);if(!debug||debug.payload.reproduction.status!=='reproduced'||!results.some(a=>JSON.stringify([a.payload.program,...(a.payload.args??[])])===JSON.stringify(debug.payload.reproduction.commandOrSteps)))throw new Error('COMPLETION_CLAIM_GUARD: reproduced failure and fresh post-fix verification required; otherwise qualify static-only');}
}
export function makeDebugTool(workspace:string|undefined,taskId:string){return defineTool('debug_record',{description:'Record evidence-backed symptom, reproduction, recent Git inspection and one bounded hypothesis. Required: symptom, phase, observations, reproduction, recentChangesChecked, componentBoundariesChecked, hypotheses. Use exact returned artifact handles. Runtime owns revision, fixAttempts and hashes: never supply them. OMIT unknown optional fields; no null or empty handles. recentChangesChecked=true requires actual GIT_INSPECTION in recentChangesEvidenceId; reproduction needs an actual failed PROCESS_RESULT. Three observed unsuccessful fixes require architecture review. Shell changes are accounted after execution; separate verification is required.',parameters:workerDebugSchema.omit({taskId:true,requirementVersion:true}),handler:async input=>{const task=await loadTask(workspace,taskId);if(!task)throw new Error('Unknown task');return recordWorkerDebug(workspace,{...input,taskId,requirementVersion:task.requirementVersion||1});}});}

/** Rejected prose remains inspectable but never becomes a valid result pack. */
export async function assertCompletionClaimsPreservingOutput(workspace:string|undefined,task:any,content:string,sessionId:string) {
  try { await assertCompletionClaims(workspace,task,content); }
  catch(error) {
    if(!String(error).includes('COMPLETION_CLAIM_GUARD'))throw error;
    const rejected=await saveArtifact(workspace,'WORKER_OUTPUT_REJECTED',{content,error:String(error),reason:'COMPLETION_CLAIM_GUARD',trusted:false},{taskId:task.id,sessionId,requirementVersion:task.requirementVersion||1});
    throw new Error(String(error)+'; rejectedArtifactId='+rejected.artifactId);
  }
}
