import { listRuns, listTasks, latestValidationPackForTask } from "./state.js";
import { listArtifacts } from "./artifacts.js";
import { failureHistory, repairGovernor } from "./failures.js";
import { contextRoi } from "./supervision.js";
export async function orchestrationMetrics(workspace: string | undefined, taskId?: string) {
  const tasks = (await listTasks(workspace)).filter(t => !taskId || t.id === taskId);
  const allRuns = await listRuns(workspace), rows = [];
  for (const task of tasks) {
    const runs = allRuns.filter(r => r.taskId === task.id && String(r.kind).startsWith("worker."));
    const history = await failureHistory(workspace, task.id);
    const coverage = (await latestValidationPackForTask(workspace, task.id))?.finalCoverage;
    const accepted = coverage?.requirementVersion === (task.requirementVersion || 1) ? coverage.criteria.filter((c: any) => c.status === "pass").length : 0;
    const roi = contextRoi(runs, accepted);
    const creditRuns = runs.filter(r => r.telemetry?.usage?.creditsObserved !== false && (typeof r.aiCredits === "number" || typeof r.telemetry?.usage?.aiCredits === "number"));
    const credits = creditRuns.reduce((sum,r) => sum + Number(r.aiCredits ?? r.telemetry?.usage?.aiCredits),0);
    const premium = creditRuns.filter(r => ["default", "deep", "premium_probe", "advisor"].includes(r.profile) || r.role === "advisor").reduce((sum,r) => sum + Number(r.aiCredits ?? r.telemetry?.usage?.aiCredits),0);
    const manifests = await listArtifacts(workspace, "CHANGE_MANIFEST", task.id);
    const duplicates = Object.values(runs.reduce((acc: Record<string, number>, r) => { if (r.sessionId && ["worker.spawn", "worker.rollover"].includes(r.kind)) acc[r.sessionId] = (acc[r.sessionId] || 0) + 1; return acc; }, {})).filter((n: any) => n > 1).length;
    rows.push({ taskId: task.id, status: task.status, workerRuns: runs.length, ...roi,
      aiCreditsPerCompletedTask: task.status === "completed" && creditRuns.length ? credits : null,
      repairChainDepth: repairGovernor(history).related, repeatedFingerprintAttempts: history.filter((f,i) => i && history[i-1].fingerprint === f.fingerprint && f.progress !== "criterion-closed").length,
      advisorInvocations: runs.filter(r => r.role === "advisor").length, criticInvocations: runs.filter(r => r.role === "critic").length,
      premiumShare: credits > 0 ? premium / credits : null,
      timeToFirstMeaningfulEditMs: runs.find(r => r.telemetry?.tools?.timeToFirstSuccessfulEditMs != null)?.telemetry.tools.timeToFirstSuccessfulEditMs ?? null,
      timeToFirstEditCoverage: "successful native edit tools; shell edits have no timestamp attribution",
      toolResponseTokensEstimate: runs.some(r => r.telemetry?.tools?.outputCharacters != null) ? runs.reduce((s,r) => s + Number(r.telemetry?.tools?.outputCharacters ?? 0),0) / 4 : null,
      changedFiles: manifests.at(-1)?.payload.changedFiles.length ?? 0, taskRecoveryDuplication: duplicates,
      destructiveGitMutationsByWorkers: runs.length && runs.every(r => r.gitProtection === "readonly-metadata") ? 0 : null,
    });
  }
  const markers = allRuns.filter(r => r.kind === "supervisor.turn");
  return { telemetryScope: "orchestrator-workers", taskCount: tasks.length,
    traceBoundaryKnownShare: markers.length ? markers.filter(r => r.boundarySource === "begin_supervisor_turn").length / markers.length : null,
    tasks: rows, acceptanceTargets: { localizedRepairDepthP95: 2, repeatedFingerprintThirdRepair: 0, destructiveWorkerGitMutations: 0, recoveryDuplication: 0 },
    note: "Observed metrics only; null denotes unavailable measurements. Partial-telemetry ratios use observed runs and are not bounds on full-task ratios. Edit counts are native-tool calls, not lines changed." };
}
