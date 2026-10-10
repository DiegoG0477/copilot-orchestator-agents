/** Authoritative setup facts only: never candidate quality or execution approval. */
export function validatorControlFacts(task:any,runs:any[]){
  const settings=task.capabilitySettings??{};
  return {taskId:task.id,requirementVersion:task.requirementVersion??1,
    capabilitySettings:Object.fromEntries(['mode','capabilities','disabled','explicitDesign'].filter(k=>settings[k]!==undefined).map(k=>[k,settings[k]])),
    observedCalls:runs.filter(r=>r.kind==='supervisor.facade.call'&&r.taskId===task.id&&r.tool==='work_capabilities'&&r.success===true).map(r=>({runId:r.runId,action:r.action,createdAt:r.createdAt,finishedAt:r.finishedAt})),
    scope:'Current durable capability settings and historical successful capability actions. Calls do not attest their arguments, current resource effects, candidate quality, tests, permissions or publication. Inspect resource/source evidence separately.'};
}
