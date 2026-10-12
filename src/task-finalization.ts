import {enforceAuditReadiness} from './audit.js';
import { withStateLock } from './state-lock.js';
import { loadTask, updateTask, listWorkers, reconcileTaskWorkers, loadValidationPack, latestCurrentPackForTask, listRuns, listGitOperations, loadSprint, decisionIsCurrent, resolveWorkspace } from './state.js';
import { listArtifacts, assertCurrentSourceEvidence } from './artifacts.js';
import { sourceFingerprint } from './debug.js';
import { assertCoverageDeferrals } from './requirements.js';
import { evaluateFinalCoverageContract, finalValidationFreshness, currentShadowPublicationStatus } from './final-coverage.js';
function clip(text:unknown,max:number){const value=String(text??'');return value.length<=max?value:`${value.slice(0,max)}\n...[truncated by orchestrator]`;}

/** Domain finalization shared by the MCP and local maintenance. No model or transport dependency. */
export async function finalizeTask(input:{workspace?:string;taskId:string;validationId?:string;summary?:string},liveSessions=new Set<string>()) {
  const {workspace,taskId,validationId,summary}=input;
  return withStateLock(resolveWorkspace(workspace),`execution:${taskId}`,async()=>{
      const task = await loadTask(workspace, taskId);
      if (!task) throw new Error(`Unknown task ${taskId}`);
      const pendingShadows=await listArtifacts(workspace,'SHADOW_PATCH',taskId);
      const publishedShadows=await listArtifacts(workspace,'SHADOW_PUBLICATION',taskId);
      const publicationStatus=currentShadowPublicationStatus(pendingShadows,publishedShadows,task.requirementVersion||1);
      if(!publicationStatus.ready)
        throw new Error('SHADOW_PUBLICATION_REQUIRED: publish the CURRENT exact candidate '+publicationStatus.latestCandidateId+' before finalizing (older shadow checkpoints are superseded)');
      if(publicationStatus.latestCandidateId)await enforceAuditReadiness(workspace,taskId,publicationStatus.latestCandidateId);
      await reconcileTaskWorkers(workspace, taskId, liveSessions);
      const workers = await listWorkers(workspace);
      const running = workers.filter(w => w.status === "running" && (w.taskId === taskId || task.workerSessions.includes(w.sessionId)));
      if (running.length) {
        throw new Error(`WORKER_RECONCILIATION_REQUIRED: Cannot finalize while workers are still running: ${running.map((w) => w!.sessionId).join(", ")}`);
      }
      if (task.workKind === "documentation") {
        const completed = await updateTask({
          workspace,
          id: taskId,
          status: "completed",
          blockedReason: null,
          latestResult: summary || task.latestResult || "Documentation task completed.",
        });
        return ({ task: completed, validationRequired: false });
      }

      const validation = validationId
        ? await loadValidationPack(workspace, validationId)
        : await latestCurrentPackForTask(workspace, "VALID", taskId);
      if (!validation) {
        throw new Error("Cannot finalize engineering task without a validation pack. Run Validator after the latest implementation changes.");
      }
      if (validation.taskId !== taskId) {
        throw new Error(`Validation pack ${validation.id} belongs to ${validation.taskId}, not ${taskId}.`);
      }
      if (validation.recommendedAction !== "stop") {
        throw new Error(`Validation ${validation.id} recommends '${validation.recommendedAction}', not stop. Task remains active.`);
      }

      const coverage = validation.finalCoverage;
      if (!coverage) {
        throw new Error(`Validation ${validation.id} is a narrow validation pack without FINAL_COVERAGE_JSON. Run spawn_validator(finalValidation=true) so every current acceptance criterion is covered before finalizing.`);
      }
      const requirementVersion = task.requirementVersion || 1;
      if (coverage.requirementVersion !== requirementVersion) {
        throw new Error(`Final validation covers requirement version ${coverage.requirementVersion}, but task ${taskId} is now version ${requirementVersion}. Revalidate the current contract.`);
      }
      if (!Array.isArray(coverage.criteria) || coverage.criteria.length !== task.acceptanceCriteria.length) {
        throw new Error(`Final validation covers ${coverage.criteria?.length || 0} criteria, but task ${taskId} currently has ${task.acceptanceCriteria.length}.`);
      }
      for (let i = 0; i < task.acceptanceCriteria.length; i++) {
        const item = coverage.criteria.find((x: any) => x.index === i + 1);
        if (!item) throw new Error(`Final validation omitted acceptance criterion ${i + 1}.`);
        if (item.criterion !== task.acceptanceCriteria[i]) {
          throw new Error(`Final validation criterion ${i + 1} no longer matches the durable task contract. Revalidate after requirement changes.`);
        }
        if (!item.evidence?.trim()) throw new Error(`Final validation criterion ${i + 1} has no concrete evidence.`);
        if (item.status === "fail") throw new Error(`Acceptance criterion ${i + 1} failed: ${item.reason || item.evidence}`);
        if (item.status === "deferred" && !item.reason?.trim()) {
          throw new Error(`Deferred acceptance criterion ${i + 1} requires an explicit reason/dependency.`);
        }
        if (!["pass", "deferred"].includes(item.status)) {
          throw new Error(`Acceptance criterion ${i + 1} has unsupported final status '${item.status}'.`);
        }
      }

      await assertCoverageDeferrals(workspace,task,coverage.criteria);
      await assertCurrentSourceEvidence(workspace,task,coverage,()=>task.repo?sourceFingerprint(task.repo):Promise.resolve(''));
      const requirements=(task.requirementItems ?? []).filter(r=>r.status==="active" && r.authority!=="DERIVED");
      const requirementCoverage=coverage.requirements ?? [];
      for(const requirement of requirements) {
        const entries=requirementCoverage.filter((r:any)=>r.requirementId===requirement.id);
        if(entries.length!==1 || !["pass","deferred"].includes(entries[0].status) || !entries[0].evidence?.trim())throw new Error(`FINAL_REQUIREMENT_COVERAGE_INCOMPLETE: ${requirement.id}`);
        if(entries[0].status === "deferred" && !entries[0].reason?.trim())throw new Error(`FINAL_REQUIREMENT_COVERAGE_INCOMPLETE: ${requirement.id} deferred without reason`);
      }
      await assertCoverageDeferrals(workspace,task,requirementCoverage);
      const coverageStatus=evaluateFinalCoverageContract(task,validation);
      if(!coverageStatus.ready)throw new Error('FINAL_COVERAGE_INCOMPLETE: '+coverageStatus.reason);


      const taskRuns = (await listRuns(workspace)).filter((run) => run.taskId === taskId);
      const freshness=finalValidationFreshness(validation,taskRuns,await listGitOperations(workspace,taskId));
      if(!freshness.ready)throw new Error(freshness.message!);

      const sprint = await loadSprint(workspace);
      const pending = (sprint?.pendingDecisions || []).filter((d) => decisionIsCurrent(d, task) && d.status === "pending");
      if (pending.length) {
        throw new Error(`Cannot finalize with pending task decisions: ${pending.map((d) => d.id).join(", ")}`);
      }

      const completed = await updateTask({
        workspace,
        id: taskId,
        status: [...coverage.criteria,...(coverage.requirements ?? []),...(task.requirementItems ?? [])].some((c:any)=>c.status === "deferred") ? "completed_with_deferred_validation" : "completed",
        blockedReason: null,
        latestResult: summary || `Accepted by ${validation.id}: ${clip(validation.content || "", 4000)}`,

      });
      if(completed.status==='completed'&&publicationStatus.latestCandidateId){
        const candidate=pendingShadows.find(a=>a.artifactId===publicationStatus.latestCandidateId);
        if(candidate){const {recordTaskAcceptance}=await import('./balancer/telemetry.js');await recordTaskAcceptance(taskId,candidate.payload.sessionId,validation.id);}
      }
      return ({
        task: completed,
        validationRequired: true,
        validationId: validation.id,
        validationCreatedAt: validation.createdAt,
        finalCoverage: coverage,
        guidance: "Task finalized only after a criterion-complete FINAL_VALIDATION_PACK for the current requirement version and after the latest implementation/Git mutations.",
      });
  },0);
}
