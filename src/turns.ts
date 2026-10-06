import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { listRuns, loadSprint, resolveWorkspace, saveRun, sprintContext } from "./state.js";
import { serialized } from "./failures.js";
import type { ExecutionMode } from "./intelligence.js";

// The marker contains the resolved project, so boundary and context cannot disagree.
// requestId provides explicit retry idempotency; equal labels are distinct turns.
export async function beginSupervisorTurn(projectContext: Record<string, any>, input: { client: string; label?: string; requestId?: string; detail?: "compact" | "full" }) {
  if (["codex", "antigravity", "copilot-cli"].includes(input.client.toLowerCase()) && !input.requestId?.trim()) throw new Error("Official clients require requestId for each user work message");
  if (projectContext.requiresRepoSelection || (!projectContext.repo && projectContext.executionMode !== "ADHOC_UTILITY" && projectContext.executionMode !== "ARTIFACT_TRANSFORM")) return { workspace: null, projectContext, markerId: null, markerCreated: false, requiresRepoSelection: true, reused: false };
  const workspace = resolveWorkspace(projectContext.workspace);
  const detail = input.detail ?? "compact";
  return serialized(`turn:${workspace}`, async () => {
    const markers = (await listRuns(workspace)).filter(x => x.kind === "supervisor.turn");
    const previous = markers.filter(r => r.boundarySource === "begin_supervisor_turn").at(-1);
    const existing = input.requestId ? markers.find(x => x.requestId === input.requestId && x.client === input.client) : null;
    const marker = existing ?? {
      runId: `turn-${randomUUID()}`, kind: "supervisor.turn", client: input.client,
      label: input.label?.trim() || null, requestId: input.requestId || null,
      boundarySource: "begin_supervisor_turn", projectContext,
      repo: projectContext.repo ?? null,
      executionMode: projectContext.executionMode ?? null,
      previousMarkerId: previous?.runId || null, createdAt: new Date(Math.max(Date.now(), (Date.parse(previous?.createdAt || "") || 0) + 1)).toISOString(),
    };
    if (!existing) await saveRun(workspace, marker);
    if (detail === "compact") {
      return {
        workspace,
        turnToken: marker.runId,
        markerId: marker.runId,
        repo: marker.repo ?? projectContext.repo ?? null,
        executionMode: marker.executionMode ?? projectContext.executionMode ?? null,
        sprintId: projectContext.repo ? (await loadSprint(workspace))?.id ?? null : null,
        active: !existing || previous?.runId === marker.runId,
        reused: !!existing,
        markerCreated: !existing,
        context: projectContext.repo ? await sprintContext(workspace, "compact") : null,
      };
    }
    return { workspace, turnToken: marker.runId, active: !existing || previous?.runId === marker.runId, markerId: marker.runId, projectContext, repo: marker.repo ?? projectContext.repo ?? null, executionMode: marker.executionMode ?? projectContext.executionMode ?? null,
      sprintId: projectContext.repo ? (await loadSprint(workspace))?.id ?? null : null,
      context: projectContext.repo ? await sprintContext(workspace, "full") : null, previousMarkerId: marker.previousMarkerId,
      markerCreated: !existing, reused: !!existing };
  });
}

export type WorkTurn = { workspace: string; turnToken: string; client: string; repo: string | null; executionMode: ExecutionMode | null };
export const workTurns = new AsyncLocalStorage<WorkTurn>();
export function currentWorkTurn() { return workTurns.getStore(); }
export async function assertWorkTurn(input: WorkTurn) {
  if (!input.turnToken || !input.client) throw new Error("TURN_TOKEN_REQUIRED");
  const markers = (await listRuns(input.workspace)).filter(r => r.kind === "supervisor.turn" && r.boundarySource === "begin_supervisor_turn");
  const active = markers.at(-1);
  if (!active || active.runId !== input.turnToken || active.client !== input.client) throw new Error("TURN_TOKEN_INVALID: missing, stale, cross-client or cross-workspace authority; call begin_supervisor_turn for the current work message");
  return active;
}
