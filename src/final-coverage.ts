/**
 * One shared, authoritative structural FINAL validation gate.
 *
 * The empty-set case is intentional: an old durable task may have NO explicit
 * acceptanceCriteria AND NO active authoritative RequirementItems.  A STOP
 * validation containing FINAL_COVERAGE_JSON with criteria:[]/requirements:[]
 * covers exactly that empty contract; it does not mean the feature's behavior
 * was independently proven. Exact SHADOW_VALIDATION and required source checks
 * remain separate mandatory publication gates.
 */
export function linkExactRequirementCoverage(task:any,coverage:any,validationId:string){
  if(!task || !coverage || coverage.requirementVersion!==(task.requirementVersion??1) || !Array.isArray(coverage.criteria))return coverage;
  if(coverage.requirements!==undefined&&!Array.isArray(coverage.requirements))return coverage;
  const items=task.requirementItems??[], rows=coverage.requirements??[], criteria=task.acceptanceCriteria??[];
  if(!Array.isArray(items)||!Array.isArray(criteria))return coverage;
  const ids=items.map((r:any)=>r?.id);
  if(new Set(ids).size!==ids.length || new Set(rows.map((r:any)=>r?.requirementId)).size!==rows.length || rows.some((r:any)=>!r||!ids.includes(r.requirementId)||!['pass','fail','deferred'].includes(r.status)||!String(r.evidence??'').trim()))return coverage;
  const derived=[];
  for(const req of items){
    if(req?.status!=='active'||!['USER_MESSAGE','USER_PROVIDED_SPEC'].includes(req.authority)||rows.some((r:any)=>r.requirementId===req.id))continue;
    // These are the complete obligation fields. Any independent source, deferral,
    // or future qualifying metadata makes the requirement ineligible.
    if(Object.keys(req).some(k=>!['id','authority','text','sourceLocation','status'].includes(k)))continue;
    const location=String(req.sourceLocation??'').match(/^TASK_CAPSULE\.acceptanceCriteria\[(0|[1-9]\d*)\]$/);
    if(!location)continue;
    const index=Number(location[1]);
    if(typeof criteria[index]!=='string'||req.text!==criteria[index])continue;
    const matches=coverage.criteria.filter((c:any)=>c?.index===index+1);
    if(matches.length!==1)continue;
    const check=matches[0];
    if(check.criterion!==req.text||check.status!=='pass'||!String(check.evidence??'').trim())continue;
    derived.push({requirementId:req.id,status:'pass',evidence:check.evidence,derivation:{method:'exact-criterion-identity-v1',taskId:task.id,validationId,requirementVersion:coverage.requirementVersion,criterionIndex:index+1,criterion:check.criterion}});
  }
  return derived.length?{...coverage,requirements:[...rows,...derived]}:coverage;
}

export function evaluateFinalCoverageContract(task:any,validation:any,candidate:any=null){
  const version=Number(task?.requirementVersion??1);
  const expected:Array<string>=Array.isArray(task?.acceptanceCriteria)?task.acceptanceCriteria:[];
  const active=Array.isArray(task?.requirementItems)
    ?task.requirementItems.filter((r:any)=>r?.status==='active'&&r?.authority!=='DERIVED'):[];
  const base={criteriaCount:expected.length,requirementCount:active.length,zeroExplicitContract:expected.length===0&&active.length===0};
  const denied=(reason:string)=>({...base,ready:false,reason});
  if(!task)return denied('task_missing');
  if(!validation)return denied('validation_missing');
  if(validation.recommendedAction!=='stop')return denied('validation_not_stop');
  const coverage=validation.finalCoverage;
  if(!coverage||coverage.requirementVersion!==version)return denied('final_coverage_version_missing_or_stale');
  if(!Array.isArray(coverage.criteria)||coverage.criteria.length!==expected.length)return denied('acceptance_criterion_count_mismatch');
  for(let index=0;index<expected.length;index++){
    const matches=coverage.criteria.filter((c:any)=>c?.index===index+1);
    if(matches.length!==1)return denied('acceptance_criterion_index_mismatch');
    const item=matches[0];
    if(item.criterion!==expected[index])return denied('acceptance_criterion_changed');
    if(!['pass','deferred'].includes(item.status)||!String(item.evidence??'').trim())return denied('acceptance_criterion_not_proven');
    if(item.status==='deferred'&&!String(item.reason??'').trim())return denied('acceptance_deferral_reason_missing');
  }
  const requirements=coverage.requirements??[];
  if(!Array.isArray(requirements))return denied('requirement_coverage_invalid');
  for(const req of active){
    const matches=requirements.filter((c:any)=>c?.requirementId===req.id);
    if(matches.length!==1)return denied('active_requirement_coverage_missing');
    const item=matches[0];
    if(!['pass','deferred'].includes(item.status)||!String(item.evidence??'').trim())return denied('active_requirement_not_proven');
    if(item.status==='deferred'&&!String(item.reason??'').trim())return denied('requirement_deferral_reason_missing');
  }
  if(candidate){
    const validationAt=Date.parse(String(validation.createdAt??''));
    const candidateAt=Date.parse(String(candidate.createdAt??''));
    if(!Number.isFinite(validationAt)||!Number.isFinite(candidateAt)||validationAt<candidateAt)return denied('validation_predates_candidate');
  }
  return {...base,ready:true,reason:base.zeroExplicitContract?'zero_authoritative_criteria_covered':'explicit_contract_covered'};
}

/** Historic shadow checkpoints are superseded only by a receipt for the exact
 * newest candidate. Unpublished shadows from earlier worker sessions must not
 * permanently block completion of a successfully published replacement.
 */
export function currentShadowPublicationStatus(candidates:any[],publications:any[],requirementVersion:number){
  const current=(candidates??[]).filter(a=>a?.metadata?.requirementVersion===requirementVersion)
    .sort((a,b)=>String(a.createdAt??'').localeCompare(String(b.createdAt??'')));
  const latest=current.at(-1)??null;
  if(!latest)return {ready:true,latestCandidateId:null,reason:'no_candidate'};
  const published=(publications??[]).some(p=>p?.payload?.candidateId===latest.artifactId &&
    p?.metadata?.requirementVersion===requirementVersion);
  return {ready:published||!latest?.payload?.changedFiles?.length,latestCandidateId:latest.artifactId,
    reason:published?'current_candidate_published':!latest?.payload?.changedFiles?.length?'no_source_changes':'latest_candidate_unpublished'};
}

/** Shared execution/Git freshness check used by both readiness and finalization. */
export function finalValidationFreshness(validation:any,runs:any[],gitOps:any[]){
  const validationAt=Date.parse(String(validation?.createdAt??''));
  if(!Number.isFinite(validationAt))return {ready:false,reason:'validation_timestamp_missing',message:'Final validation has no valid creation timestamp.'};
  const implementation=[...runs].filter(run=>run.role==='implementation'||String(run.kind||'').startsWith('worker.spawn')||['worker.continue','worker.rollover'].includes(String(run.kind||''))).sort((a,b)=>Date.parse(String(b.finishedAt||b.createdAt||''))-Date.parse(String(a.finishedAt||a.createdAt||'')))[0];
  if(implementation&&validationAt<Date.parse(String(implementation.finishedAt||implementation.createdAt||'')))return {ready:false,reason:'validation_predates_implementation',message:`Validation ${validation.id} predates the latest implementation run ${implementation.runId}. Revalidate current code before finalizing.`};
  const mutation=[...gitOps].filter(op=>['prepare_commit','commit','tag','push'].includes(op.kind)).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0];
  if(mutation&&validationAt<Date.parse(mutation.createdAt))return {ready:false,reason:'validation_predates_git',message:`Validation ${validation.id} predates Git operation ${mutation.id} (${mutation.kind}). Run a final integration validation after all scoped commit/tag/push mutations.`};
  return {ready:true,reason:'validation_current',message:null};
}
