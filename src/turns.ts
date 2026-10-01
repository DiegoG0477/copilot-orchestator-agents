import { randomUUID } from "node:crypto";
import { listRuns, loadSprint, resolveWorkspace, saveRun, sprintContext } from "./state.js";
import { serialized } from "./failures.js";

// The marker contains the resolved project, so boundary and context cannot disagree.
// requestId provides explicit retry idempotency; equal labels are distinct turns.
export async function beginSupervisorTurn(projectContext: Record<string, any>, input: { client: string; label?: string; requestId?: string }) {
  if (projectContext.requiresRepoSelection || !projectContext.repo) return { workspace: null, projectContext, markerId: null, markerCreated: false, requiresRepoSelection: true, reused: false };
  const workspace = resolveWorkspace(projectContext.workspace);
  return serialized(`turn:${workspace}`, async () => {
    const markers = (await listRuns(workspace)).filter(x => x.kind === "supervisor.turn");
    const previous = markers.at(-1);
    const existing = input.requestId ? markers.find(x => x.requestId === input.requestId && x.client === input.client) : null;
    const marker = existing ?? {
      runId: `turn-${randomUUID()}`, kind: "supervisor.turn", client: input.client,
      label: input.label?.trim() || null, requestId: input.requestId || null,
      boundarySource: "begin_supervisor_turn", projectContext,
      previousMarkerId: previous?.runId || null, createdAt: new Date(Math.max(Date.now(), (Date.parse(previous?.createdAt || "") || 0) + 1)).toISOString(),
    };
    if (!existing) await saveRun(workspace, marker);
    return { workspace, markerId: marker.runId, projectContext, sprintId: (await loadSprint(workspace))?.id ?? null,
      context: await sprintContext(workspace), previousMarkerId: marker.previousMarkerId,
      markerCreated: !existing, reused: !!existing };
  });
}
