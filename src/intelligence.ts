import { createHash } from "node:crypto";
export type ExecutionMode = "REPO_ENGINEERING" | "ADHOC_UTILITY" | "ARTIFACT_TRANSFORM" | "ANALYSIS_ONLY";
export type WorkflowConstraints = { repoRequired?: boolean; buildRequired?: boolean; testsRequired?: boolean; commitRequired?: boolean; networkRequired?: boolean };
export type RequirementItem = {
  id: string; authority: "USER_MESSAGE" | "USER_PROVIDED_SPEC" | "RESOLVED_DECISION" | "DERIVED";
  text: string; sourceArtifactId?: string; sourceLocation?: string; status: "active" | "superseded" | "deferred";
  deferralAuthority?: DeferralAuthority;
};
export type DeferralAuthority = { type: "USER_DECISION"; decisionId: string } | { type: "EXTERNAL_BLOCKER"; evidenceId: string } | { type: "TASK_SPLIT"; successorTaskId: string };
export type Claim = {
  id: string; statement: string; confidence: "OBSERVED" | "CORRELATED" | "HYPOTHESIS" | "CONFIRMED_ROOT_CAUSE";
  evidence: string[]; alternatives: string[];
  reproduction?: { before: string; change: string; after: string; controlledAlternatives: string[] };
};
export type BlockerPack = {
  kind: "BLOCKER_PACK"; claim: string; checks: Array<{ id: string; status: "observed" | "missing" | "unavailable"; evidence: string }>;
  attemptedExecution: boolean; observedFailure: string; confidence: "confirmed" | "hypothesis"; remainingChecks: string[];
};
export type UserActionRequired = {
  kind: "USER_ACTION_REQUIRED";
  reason: "PHYSICAL_INTERACTION" | "SECRET_UNAVAILABLE" | "EXTERNAL_INTERACTIVE_AUTH" | "SAFETY_APPROVAL" | "PRIVILEGE_BOUNDARY" | "UNAVAILABLE_CAPABILITY" | "EXTERNAL_DEVICE_ACCESS";
  action: string; whySystemCannotPerform: string; resumeCondition: string;
};

export function classifyExecution(request: string, constraints: WorkflowConstraints = {}, requestedMode?: ExecutionMode) {
  const text = request.toLowerCase();
  const engineering = /\b(?:functions?|funci[oó]n(?:es)?|classes|class|clase|endpoints?|services?|servicios?|repositor(?:y|ies|io)|refactor\w*|implement\w*|source(?: code)?|c[oó]digo|tests?|pruebas?|migration|migraci[oó]n|packages?|modules?|m[oó]dulos?|bugs?|compiler|compilador|stacktrace|parser|corrige|fix)\b/i.test(text);
  // A negated *new* project does not negate engineering in an existing repo.
  const textualNoRepo = /(?:no (?:necesito|necesita|requiere|es necesario)(?: un)? (?:repo\b|repositorio\b|proyecto\b)(?!\s+(?:nuevo|nueva))|without (?:a )?(?:repo|project)(?!\s+new)|no (?:repo|project) needed)/i.test(text);
  const negatedRepo = constraints.repoRequired === false || (textualNoRepo && !engineering);
  let executionMode: ExecutionMode = requestedMode ?? "REPO_ENGINEERING";
  if (negatedRepo) executionMode = "ADHOC_UTILITY";
  else if (!requestedMode) {
    if (engineering) executionMode = "REPO_ENGINEERING";
    else if (/\b(csv|json|pdf|txt|archive|zip)\b/.test(text) && /(?:separa|convert|transform|split|merge|extract|agrupa|group)/.test(text)) executionMode = "ARTIFACT_TRANSFORM";
    else if (/^(?:analiza|explica|resume|summari[sz]e|explain|analyze)\b/.test(text) && !/(?:implement|modifica|fix|corrige|ejecuta|run|build|test)/.test(text)) executionMode = "ANALYSIS_ONLY";
    else if (/(?:renombra|rename|organiza archivos|bulk files|split files)/.test(text)) executionMode = "ADHOC_UTILITY";
  }
  return { executionMode, orchestrationEligible: executionMode === "REPO_ENGINEERING", workflowConstraints: { ...constraints, ...(negatedRepo ? { repoRequired: false } : {}) }, guidance: executionMode === "REPO_ENGINEERING" ? "Use repo-backed engineering." : "Use direct scoped utility/analysis. No Git initialization, sprint, Scout or Planner prerequisite." };
}

export function requiresUserDecision(decision: { impact?: string; category?: string }) {
  return ["product", "scope", "security", "external_infrastructure", "extraordinary_cost", "privilege", "publication", "irreversible"].includes(decision.impact ?? "") || ["scope", "architecture", "git", "deployment", "budget", "escalation", "requirement"].includes(decision.category ?? "");
}
export function assertOwnership(capabilityAvailable: boolean, action: UserActionRequired) {
  if(action.kind!=="USER_ACTION_REQUIRED" || !["PHYSICAL_INTERACTION","SECRET_UNAVAILABLE","EXTERNAL_INTERACTIVE_AUTH","SAFETY_APPROVAL","PRIVILEGE_BOUNDARY","UNAVAILABLE_CAPABILITY","EXTERNAL_DEVICE_ACCESS"].includes(action.reason))throw new Error("EXECUTION_OWNERSHIP_GUARD: valid structured reason required");
  if (capabilityAvailable && !["SAFETY_APPROVAL", "PRIVILEGE_BOUNDARY"].includes(action.reason)) throw new Error("EXECUTION_OWNERSHIP_GUARD: system owns available execution; user handoff is avoidable");
  if (![action.action,action.whySystemCannotPerform,action.resumeCondition].every(value=>typeof value==="string"&&value.trim())) throw new Error("EXECUTION_OWNERSHIP_GUARD: action, inability evidence and resume condition required");
}
export function assertBlocker(pack: BlockerPack) {
  if(pack.kind!=="BLOCKER_PACK" || !["confirmed","hypothesis"].includes(pack.confidence) || typeof pack.attemptedExecution!=="boolean" || !Array.isArray(pack.remainingChecks) || !Array.isArray(pack.checks) || pack.checks.some(c=>!["observed","missing","unavailable"].includes(c.status)))throw new Error("BLOCKER_EVIDENCE_GUARD: malformed blocker contract");
  if (!pack.claim.trim() || !pack.checks.length || pack.checks.some(c => !c.evidence.trim())) throw new Error("BLOCKER_EVIDENCE_GUARD: concrete inspection evidence required");
  if (pack.confidence === "confirmed" && (pack.remainingChecks.length || !pack.observedFailure.trim() || !pack.attemptedExecution)) throw new Error("BLOCKER_EVIDENCE_GUARD: confirmed blocker requires bounded execution failure and no remaining checks");
}
const CLAIM_CONFIDENCES=['OBSERVED','CORRELATED','HYPOTHESIS','CONFIRMED_ROOT_CAUSE'];
export function assertClaims(claims: Claim[], content = "") {
  if(!Array.isArray(claims))throw new Error('CLAIM_CONFIDENCE_GUARD: CLAIMS_JSON must be an array');
  for (const [index,c] of claims.entries()) {
    const invalid=(reason:string)=>{throw new Error(`CLAIM_CONFIDENCE_GUARD: claim[${index}] ${reason}. Expected {id:string,statement:string,confidence:OBSERVED|CORRELATED|HYPOTHESIS|CONFIRMED_ROOT_CAUSE,evidence:string[],alternatives:string[],reproduction?:{before,change,after,controlledAlternatives}}`);};
    if (!c || typeof c.id!=='string'||!c.id.trim()||typeof c.statement!=='string'||!c.statement.trim()||!CLAIM_CONFIDENCES.includes(c.confidence))invalid('malformed claim');
    if(!Array.isArray(c.evidence) || !Array.isArray(c.alternatives) || c.evidence.some(e=>typeof e!=="string"||!e.trim()) || c.alternatives.some(e=>typeof e!=="string"||!e.trim()))invalid('explicit evidence and alternatives arrays required');
    if (c.confidence !== "HYPOTHESIS" && !c.evidence?.length)invalid('observation requires evidence');
    if (c.confidence === "CORRELATED" && c.evidence.length < 2)invalid('correlation requires two observations');
    const r = c.reproduction;
    if (c.confidence === "CONFIRMED_ROOT_CAUSE" && (!r || [r.before,r.change,r.after].some(x=>typeof x!=='string'||!x.trim())||!Array.isArray(r.controlledAlternatives)||!r.controlledAlternatives.length||r.controlledAlternatives.some(x=>typeof x!=='string'||!x.trim())))invalid('root cause requires discriminating reproduction');
  }
  // Explicit local denials are not promotions. Remove only the bounded denied
  // phrase, never its surrounding sentence (which may assert a different cause).
  const confidenceText=content.replace(/[*_`]/g, '').replace(/\bno (?:declaro|afirmo|confirmo|hay|existe|tenemos|se (?:declara|afirma|ha confirmado))\s+(?:(?:una?|la)\s+)?causa (?:exacta|ra[ií]z confirmada)\b/gi, '[denied cause]').replace(/\b(?:not (?:a |the )?|no )(?:confirmed root cause|exact cause)\b/gi, '[denied cause]');
  if (/(?:root cause confirmed|confirmed root cause|exact cause|definitively caused by|causa (?:exacta|ra[ií]z confirmada))/i.test(confidenceText) && !claims.some(c => c.confidence === "CONFIRMED_ROOT_CAUSE")) throw new Error("CLAIM_CONFIDENCE_GUARD: language promotes an unconfirmed cause");
}
function claimsArray(content:string):unknown {
  const markers=[...content.matchAll(/^CLAIMS_JSON:\s*/gm)];
  if(markers.length>1)throw new Error('CLAIM_CONFIDENCE_GUARD: emit exactly one CLAIMS_JSON block');
  if(!markers.length)return [];
  const start=markers[0].index!+markers[0][0].length;
  let quoted=false,escaped=false,depth=0,end=-1;
  if(content[start]!=='[')throw new Error('CLAIM_CONFIDENCE_GUARD: CLAIMS_JSON must start with [');
  for(let i=start;i<content.length;i++){
    const c=content[i];if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
    if(c==='"')quoted=true;else if(c==='[')depth++;else if(c===']'&&--depth===0){end=i+1;break;}
  }
  if(end<0)throw new Error('CLAIM_CONFIDENCE_GUARD: unterminated CLAIMS_JSON array');
  try{return JSON.parse(content.slice(start,end));}catch{throw new Error('CLAIM_CONFIDENCE_GUARD: invalid CLAIMS_JSON JSON; use quoted keys and values');}
}
export function parseEvidenceClaims(content: string): Claim[] {
  const claims=claimsArray(content) as Claim[];assertClaims(claims,content);return claims;
}
export const claimRepairSessions=new Set<string>();
export async function repairEvidenceClaims(content:string,repair:(prompt:string)=>Promise<string>){
  try{return {content,claims:parseEvidenceClaims(content),repaired:false};}catch(error){
    // Only structural repair, with the original evidence frozen. No fresh discovery or weaker confidence gate.
    let original:any;try{original=claimsArray(content);}catch{throw error;}
    if(!Array.isArray(original)||!original.length)throw error;
    const answer=await repair(`CLAIM_FORMAT_REPAIR_ONLY: No tools or new investigation. Return exactly one CLAIMS_JSON line with the same number and order of claims. Preserve statements, confidence, evidence and reproduction; repair field shape only, never invent evidence, drop a claim or promote confidence. Schema: {id:string,statement:string,confidence:OBSERVED|CORRELATED|HYPOTHESIS|CONFIRMED_ROOT_CAUSE,evidence:string[],alternatives:string[],reproduction?:{before:string,change:string,after:string,controlledAlternatives:string[]}}. Error: ${String(error).slice(0,1500)}\nORIGINAL_CLAIMS\n${JSON.stringify(original)}`);
    const claims=parseEvidenceClaims(answer);if(claims.length!==original.length)throw new Error('CLAIM_CONFIDENCE_GUARD: repair cannot drop claims');
    for(const [i,c] of claims.entries()){
      const prior=original[i];
      if(!prior||c.statement!==prior.statement||c.confidence!==prior.confidence||JSON.stringify(c.evidence)!==JSON.stringify(prior.evidence)||JSON.stringify(c.reproduction)!==JSON.stringify(prior.reproduction))throw new Error('CLAIM_CONFIDENCE_GUARD: repair changed factual claim or evidence');
    }
    const marker=content.search(/^CLAIMS_JSON:/m);
    // Preserve the entire narrative and machine contracts; replace only the original claims block.
    const tail=content.slice(marker),begin=tail.indexOf('[');let quoted=false,escaped=false,depth=0,end=begin;
    for(;end<tail.length;end++){const c=tail[end];if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;}else if(c==='"')quoted=true;else if(c==='[')depth++;else if(c===']'&&--depth===0){end++;break;}}
    const corrected=content.slice(0,marker)+'CLAIMS_JSON: '+JSON.stringify(claims)+tail.slice(end);
    assertClaims(claims,corrected);return {content:corrected,claims,repaired:true};
  }
}
export function validatorRequiredByControlPlane(input: { pendingPlanSliceValidation?: boolean; finalValidation?: boolean; pendingGitPrepareReview?: boolean; activeValidationEnvelope?: boolean }) {
  return Boolean(input.pendingPlanSliceValidation || input.finalValidation || input.pendingGitPrepareReview || input.activeValidationEnvelope);
}
export function rolloverAuthority(task:any,worker:any,plan:any) {
  const slice=plan?.plan?.slices?.find((s:any)=>s.key===worker.planSliceKey);
  return createHash("sha256").update(JSON.stringify({taskId:task.id,objective:task.objectiveKey,requirementVersion:task.requirementVersion||1,repo:task.repo,profile:worker.profile,model:worker.model,maxAiCredits:worker.maxAiCredits,planId:worker.planId??null,sliceKey:worker.planSliceKey??null,planPaths:slice?.allowedPaths??plan?.plan?.defaultWork?.ownedPaths??null,allowedPaths:worker.allowedPaths??[],writeScope:task.writeScope??null,executionPolicy:task.executionPolicy??null,workflowConstraints:task.workflowConstraints??{},constraints:task.constraints??[],supportRoots:task.supportingReadRoots??[],readRoots:worker.readRoots??[],allowShell:worker.allowShell??true})).digest("hex");
}
export function automaticCheapRollover(task: any, prior: any, runs: any[], currentAuthority: string, requestedProfile?: string) {
  const automatic = runs.filter(r => r.taskId === task.id && r.automaticRollover && r.kind === "rollover.automatic_reserved");
  const sameSlice = automatic.filter(r => (r.planId ?? null) === (prior.planId ?? null) && (r.planSliceKey ?? null) === (prior.planSliceKey ?? null));
  return prior.profile === "cheap" && (!requestedProfile || requestedProfile === "cheap") && prior.taskId === task.id && prior.rolloverAuthority === currentAuthority && automatic.length < 2 && sameSlice.length < 1;
}

export function facadeValidationRecheckEligibility(validation:any,requestedId?:string|null,sourceEvidenceStale=false){
  if(!validation)return {allowed:false,reason:'missing_validation'};
  if(requestedId&&validation.id!==requestedId)return {allowed:false,reason:'not_current_validation'};
  if(sourceEvidenceStale)return {allowed:true,reason:'bounded_current_source_recheck',classification:'stale_expectation'};
  const classification=String(validation.failure?.classification??'');
  if(validation.recommendedAction!=='stop')return {allowed:false,reason:'validation_not_stop'};
  if(validation.finalCoverage)return {allowed:false,reason:'final_coverage_present'};
  if(!['infra','stale_expectation','fixture','unknown'].includes(classification))return {allowed:false,reason:'classification_not_recheckable'};
  if(Number(validation.repeatedFailureCount??0)>=1)return {allowed:false,reason:'recheck_already_consumed'};
  return {allowed:true,reason:'bounded_facade_recheck',classification};
}

export function cheapGovernorValidationRequired(runs:any[],taskId:string){
  const scoped=runs.filter(r=>r.taskId===taskId);
  const at=(r:any)=>Date.parse(String(r?.finishedAt||r?.createdAt||''))||0;
  const latestImplementation=[...scoped].filter(r=>r.role==='implementation'||String(r.kind||'').startsWith('worker.spawn')||String(r.kind||'').includes('implementation')||String(r.kind||'')==='worker.continue'||String(r.kind||'')==='worker.rollover').sort((a,b)=>at(b)-at(a))[0];
  if(!latestImplementation?.cheapGovernorTriggered)return false;
  const latestValidator=[...scoped].filter(r=>String(r.kind||'').startsWith('worker.validator')&&!r.error).sort((a,b)=>at(b)-at(a))[0];
  return !latestValidator||at(latestValidator)<at(latestImplementation);
}

export const EVIDENCE_DISCIPLINE = `
Tool visibility is role-local: you are a delegated worker, not the supervisor. The supervisor's work_* facade tools are intentionally absent from your availableTools. Their absence in your session does not establish that the MCP/client lacks them. Do not claim work_investigate, work_validate, work_publish or another supervisor capability is unavailable from that absence, nor try to call them. Report your own observed tool results and leave supervisor control actions to the supervisor; unknown host availability remains unknown without host evidence.
Execution ownership: execute requested actions with the granted tools. A genuinely unavoidable user handoff must use this exact schema: USER_ACTION_REQUIRED_JSON: {"kind":"USER_ACTION_REQUIRED","reason":"UNAVAILABLE_CAPABILITY","action":"<specific human action>","whySystemCannotPerform":"<observed inability evidence>","resumeCondition":"<observable condition>"}. reason must be one of PHYSICAL_INTERACTION, SECRET_UNAVAILABLE, EXTERNAL_INTERACTIVE_AUTH, SAFETY_APPROVAL, PRIVILEGE_BOUNDARY, UNAVAILABLE_CAPABILITY, EXTERNAL_DEVICE_ACCESS. Never replace reason with allowedReason or invent a kind. Do not request information already supplied in control-plane context. Never ask a user to run an available local command.
Before declaring a technical blocker inspect the configuration and attempt bounded execution. Use the exact fields: BLOCKER_PACK_JSON: {"kind":"BLOCKER_PACK","claim":"<specific blocker>","checks":[{"id":"<check>","status":"unavailable","evidence":"<observation or ART-id>"}],"attemptedExecution":true,"observedFailure":"<failure>","confidence":"hypothesis","remainingChecks":["<remaining check>"]}. checks.status is observed|missing|unavailable; confidence is confirmed|hypothesis, never high; attemptedExecution is boolean, not a command string. Confirmed requires bounded attempted execution and no remaining checks. Unfinished feasible checks mean hypothesis.
Separate OBSERVED, CORRELATED, HYPOTHESIS and CONFIRMED_ROOT_CAUSE. Emit exactly one line CLAIMS_JSON: [{"id":"c1","statement":"Observed fact","confidence":"OBSERVED","evidence":["path:line or ART-id"],"alternatives":[]}]. Use CLAIMS_JSON: [] when no structured claims are needed. Every claim requires a nonempty string id and statement, uppercase confidence, explicit evidence and alternatives arrays; reproduction is optional except for CONFIRMED_ROOT_CAUSE. Confirmed root cause requires before/change/after evidence and controlledAlternatives. Do not say exact/confirmed cause for a hypothesis.
CORRELATED requires at least TWO evidence observations on that same claim. One source inspection can support an OBSERVED statement about the source; an unisolated causal interpretation is HYPOTHESIS, not a one-observation correlation. Never invent another handle or promote confidence to satisfy the schema. Metadata repair must preserve original statements, confidence and evidence, so provide these correctly on the first report.
Current explicit user constraints outrank routing history. Never reintroduce a negated repo/build/tests/commit/network prerequisite. Internal routing, required validation and unchanged cheap context refresh are control-plane decisions.
`.trim();

export function untrustedScoutOutput(content:string,artifactId:string){
  // Quarantine malformed epistemic JSON while preserving findings and other packs.
  const out:string[]=[];let dropping=false,depth=0;
  for(const line of content.split('\n')){
    if(/^\s*CLAIMS_JSON\s*:/.test(line)){dropping=true;depth=0;}
    else if(dropping&&(/^\s*[A-Z][A-Z_]+(?:_JSON)?\s*:/.test(line)||!/^\s*[\[\]{}",]/.test(line)&&depth<=0))dropping=false;
    if(dropping){for(const c of line){if(c==='[')depth++;if(c===']')depth--;}if(depth<=0)dropping=false;continue;}
    out.push(line);
  }
  return out.join('\n').replace(/root cause confirmed|confirmed root cause|exact cause|definitively caused by|causa (?:exacta|ra[ií]z confirmada)/gi,'unverified hypothesis')+'\nCLAIM_METADATA_STATUS: unavailable; untrusted raw output archived in '+artifactId;
}
