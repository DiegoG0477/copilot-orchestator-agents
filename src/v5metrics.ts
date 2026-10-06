import { latestCurrentPackForTask } from "./state.js";
import { listRuns, listTasks } from "./state.js";
import { latestArtifact, listArtifacts } from "./artifacts.js";
import { failureHistory, repairGovernor } from "./failures.js";
import { contextRoi } from "./supervision.js";
export async function orchestrationMetrics(workspace: string | undefined, taskId?: string) {
  const tasks = (await listTasks(workspace)).filter(t => !taskId || t.id === taskId);
  const allRuns = await listRuns(workspace), rows = [];
  const artifacts=await listArtifacts(workspace);
  for (const task of tasks) {
    const taskRuns=allRuns.filter(r=>r.taskId===task.id);
    const facadeRuns=taskRuns.filter(r=>r.kind==="supervisor.facade");
    const taskArtifacts=artifacts.filter(a=>a.metadata.taskId===task.id);
    const claims=taskArtifacts.filter(a=>a.kind==="CLAIMS").flatMap(a=>a.payload);
    const blockers=taskArtifacts.filter(a=>a.kind==="BLOCKER_PACK");
    const usefulMs=(r:any)=>r.telemetry?.tools?.timeToFirstUsefulExecutionMs ?? r.telemetry?.tools?.timeToFirstSuccessfulEditMs;
    const firstExecution=taskRuns.find(r=>usefulMs(r) != null);
    const firstAt=firstExecution?Date.parse(firstExecution.createdAt)+usefulMs(firstExecution):null;
    const orchestrationTax=firstAt==null?null:allRuns.filter(r=>r.kind==="control.call" && (!r.taskId||r.taskId===task.id) && Date.parse(r.createdAt)>=Date.parse(task.createdAt) && Date.parse(r.createdAt)<firstAt).length;
    const runs = allRuns.filter(r => r.taskId === task.id && String(r.kind).startsWith("worker."));
    const history = await failureHistory(workspace, task.id);
    const coverage = (await latestCurrentPackForTask(workspace, "VALID", task.id))?.finalCoverage;
    const accepted = coverage?.requirementVersion === (task.requirementVersion || 1) ? coverage.criteria.filter((c: any) => c.status === "pass").length : 0;
    const roi = contextRoi(runs, accepted);
    const creditRuns = runs.filter(r => r.telemetry?.usage?.creditsObserved !== false && (typeof r.aiCredits === "number" || typeof r.telemetry?.usage?.aiCredits === "number"));
    const credits = creditRuns.reduce((sum,r) => sum + Number(r.aiCredits ?? r.telemetry?.usage?.aiCredits),0);
    const premium = creditRuns.filter(r => ["default", "deep", "premium_probe", "advisor"].includes(r.profile) || r.role === "advisor").reduce((sum,r) => sum + Number(r.aiCredits ?? r.telemetry?.usage?.aiCredits),0);
    const manifest = await latestArtifact(workspace, "CHANGE_MANIFEST", task.id);
    const duplicates = Object.values(runs.reduce((acc: Record<string, number>, r) => { if (r.sessionId && ["worker.spawn", "worker.rollover"].includes(r.kind)) acc[r.sessionId] = (acc[r.sessionId] || 0) + 1; return acc; }, {})).filter((n: any) => n > 1).length;
    const captures = runs.flatMap(r => r.progress?.captureMetrics ?? []);
    const taskStart=Date.parse(task.createdAt||"");const taskEnd=Math.max(taskStart,...taskRuns.map(r=>Date.parse(r.finishedAt||r.createdAt||"")||0));
    const taskWallClockMs=Number.isFinite(taskStart)&&taskEnd>=taskStart?taskEnd-taskStart:null;
    const workerActiveMs=runs.reduce((sum,r)=>sum+Math.max(0,Number(r.telemetry?.durationMs)||Math.max(0,(Date.parse(r.finishedAt||"")||0)-(Date.parse(r.createdAt||"")||0))),0);
    const interval=(r:any)=>({start:Date.parse(r.createdAt||"")||0,end:Date.parse(r.finishedAt||r.createdAt||"")||0});
    const plannerRuns=runs.filter(r=>r.role==="planner"||r.profile==="premium_probe"),implementationRuns=runs.filter(r=>r.role==="implementation");
    const planningImplementationOverlapMs=plannerRuns.reduce((sum,p)=>{const a=interval(p);return sum+implementationRuns.reduce((inner,w)=>{const b=interval(w);return inner+Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start));},0);},0);
    const creditsFor=(predicate:any)=>creditRuns.filter(predicate).reduce((sum,r)=>sum+Number(r.aiCredits??r.telemetry?.usage?.aiCredits??0),0);
    rows.push({ supervisorFacade:{calls:facadeRuns.length,failures:facadeRuns.filter(r=>r.status==="error").length,contractErrors:facadeRuns.filter(r=>r.classification==="contract").length,schemaProbeLike:facadeRuns.filter(r=>r.schemaProbeLike===true).length},taskWallClockMs,workerActiveMs,orchestrationObservedGapMs:taskWallClockMs==null?null:Math.max(0,taskWallClockMs-workerActiveMs),planningImplementationOverlapMs,progressivePlanning:{rootRuns:plannerRuns.filter(r=>r.planningMode==="root").length,groupRuns:plannerRuns.filter(r=>r.planningMode==="group").length},creditsByExecutionRole:{planner:creditsFor((r:any)=>r.role==="planner"||r.profile==="premium_probe"),implementation:creditsFor((r:any)=>r.role==="implementation"),validator:creditsFor((r:any)=>r.role==="validator"||r.profile==="validator"),scout:creditsFor((r:any)=>r.role==="scout"||r.profile==="scout")}, worktreeCapture: captures.length ? { samples:captures.length, wallMs:captures.reduce((s,m)=>s+m.wallMs,0), hashedFiles:captures.reduce((s,m)=>s+m.hashedFiles,0), reusedHashes:captures.reduce((s,m)=>s+m.reusedHashes,0), hashedBytes:captures.reduce((s,m)=>s+m.hashedBytes,0) } : null, taskId: task.id, status: task.status, workerRuns: runs.length, ...roi,
      executionMode:task.executionMode ?? "REPO_ENGINEERING",orchestrationEligible:true,
      avoidableUserActionCount:taskRuns.reduce((n,r)=>n+Number(r.avoidableUserActionCount??0),0),
      requiredUserActionCount:taskRuns.reduce((n,r)=>n+Number(r.requiredUserActionCount??0),0)+taskArtifacts.filter(a=>a.kind==="USER_ACTION_REQUIRED" && !taskRuns.some(r=>r.artifactId===a.artifactId)).length,
      blockerClaims:blockers.length+taskRuns.reduce((n,r)=>n+Number(r.prematureBlockerClaims??0),0),confirmedBlockers:blockers.filter(a=>a.payload.confidence==="confirmed").length,prematureBlockerClaims:taskRuns.reduce((n,r)=>n+Number(r.prematureBlockerClaims??0),0),
      claimsByConfidence:{observed:claims.filter(c=>c.confidence==="OBSERVED").length,correlated:claims.filter(c=>c.confidence==="CORRELATED").length,hypothesis:claims.filter(c=>c.confidence==="HYPOTHESIS").length,confirmed:claims.filter(c=>c.confidence==="CONFIRMED_ROOT_CAUSE").length},
      automaticRollovers:taskRuns.filter(r=>r.kind==="rollover.automatic_reserved").length,userApprovedRollovers:runs.filter(r=>r.userApprovedRollover).length,
      plannerOvershootCredits:runs.reduce((n,r)=>n+Number(r.plannerOvershootCredits??0),0),plannerFallbackCount:taskRuns.filter(r=>r.kind==="planner.fallback").length,
      orchestrationTax,orchestrationTaxCoverage:"Calls after durable task creation, before first observed edit or bounded process execution; null if useful execution is unobserved",
      timeToFirstUsefulExecutionMs:firstExecution?usefulMs(firstExecution):null,
      aiCreditsPerCompletedTask: ["completed","completed_with_deferred_validation"].includes(task.status) && creditRuns.length ? credits : null,
      repairChainDepth: repairGovernor(history).related, repeatedFingerprintAttempts: history.filter((f,i) => i && history[i-1].fingerprint === f.fingerprint && f.progress !== "criterion-closed").length,
      advisorInvocations: runs.filter(r => r.role === "advisor").length, criticInvocations: runs.filter(r => r.role === "critic").length,
      premiumShare: credits > 0 ? premium / credits : null,
      timeToFirstMeaningfulEditMs: runs.find(r => r.telemetry?.tools?.timeToFirstSuccessfulEditMs != null)?.telemetry.tools.timeToFirstSuccessfulEditMs ?? null,
      timeToFirstEditCoverage: "Successful source tool timestamps when observed; shell blob changes have only turn-boundary attribution",
      metricCoverage: { aiCreditsPerCompletedTask: { observedRuns: creditRuns.length, totalRuns: runs.length }, toolResponseTokensEstimate: { observedRuns: runs.filter(r => typeof r.telemetry?.tools?.outputCharacters === "number").length, totalRuns: runs.length }, premiumShare: { observedRuns: creditRuns.length, totalRuns: runs.length }, timeToFirstMeaningfulEditMs: { observedRuns: runs.filter(r => r.telemetry?.tools?.timeToFirstSuccessfulEditMs != null).length, totalRuns: runs.length } },
      toolResponseTokensEstimate: runs.some(r => r.telemetry?.tools?.outputCharacters != null) ? runs.reduce((s,r) => s + Number(r.telemetry?.tools?.outputCharacters ?? 0),0) / 4 : null,
      changedFiles: manifest?.payload.changedFiles.length ?? null, workerChangedFiles: manifest?.payload.workerChangedFiles?.length ?? null, workerDeltaCoverage: manifest?.payload.workerDeltaCoverage ?? "absent", taskRecoveryDuplication: duplicates,
      destructiveGitMutationsByWorkers: runs.length && runs.every(r => r.gitProtection === "readonly-metadata") ? 0 : null,
    });
  }
  const markers = allRuns.filter(r => r.kind === "supervisor.turn");
  const utilities=allRuns.filter(r=>r.kind==="utility.run");
  return { executionMetrics:{utilityRuns:utilities.length,repoEngineeringRuns:allRuns.filter(r=>r.role==="implementation" && r.kind.startsWith("worker.")).length,automaticRollovers:allRuns.filter(r=>r.kind==="rollover.automatic_reserved").length,avoidableUserActionCount:allRuns.reduce((n,r)=>n+Number(r.avoidableUserActionCount??0),0)},utilities:utilities.map(r=>({sessionId:r.sessionId??r.runId,executionMode:r.executionMode,orchestrationEligible:false,orchestrationTax:r.orchestrationTax??null,avoidableUserActionCount:0,status:r.error?"failed":"completed",aiCredits:r.telemetry?.usage?.aiCredits??r.aiCredits??null})),telemetryScope: "orchestrator-supervisor-workers", taskCount: tasks.length,
    traceBoundaryKnownShare: markers.length ? markers.filter(r => r.boundarySource === "begin_supervisor_turn").length / markers.length : null,
    tasks: rows, acceptanceTargets: { localizedRepairDepthP95: 2, repeatedFingerprintThirdRepair: 0, destructiveWorkerGitMutations: 0, recoveryDuplication: 0 },
    note: "Observed metrics only; null denotes unavailable measurements. Supervisor facade calls and worker runs are measured separately. taskWallClockMs and planner/implementation overlap become production ROI evidence only when generated by real executions; fixture/synthetic runs must not be presented as production measurements." };
}
