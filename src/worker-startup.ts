import {listWorkers, saveRun, updateTask, upsertWorker} from './state.js';

/** Wrap preparation only, before send/sendAndWait can start a model turn.
 * An allocation error must not leave a durable running worker. This never
 * terminates an existing SDK turn or claims its unobserved billing is zero.
 */
export async function prepareWorkerSession<T>(
  context: {workspace?: string; taskId: string; sessionId: string; runId: string; kind: string},
  prepare: () => Promise<T>,
): Promise<T> {
  try {
    return await prepare();
  } catch (error) {
    const worker = (await listWorkers(context.workspace)).find(w => w.sessionId === context.sessionId);
    if (worker?.status === 'running' && worker.lastRunId === context.runId) {
      const message = error instanceof Error ? error.message : String(error);
      const finishedAt = new Date().toISOString();
      await upsertWorker(context.workspace, {
        ...worker, status: 'failed', updatedAt: finishedAt,
        startupFailure: {phase: 'before_first_turn', error: message, creditsObserved: false},
      });
      await updateTask({workspace: context.workspace, id: context.taskId, latestResult: `Worker setup failed before first turn: ${message}`});
      await saveRun(context.workspace, {
        runId: context.runId, kind: context.kind, taskId: context.taskId,
        sessionId: worker.sessionId, repo: worker.repo, role: worker.role,
        profile: worker.profile, model: worker.model, cheapRouting: worker.cheapRouting,
        aiCredits: null, creditsObserved: false, phase: 'before_first_turn',
        error: message, createdAt: worker.createdAt, finishedAt,
      });
    }
    throw error;
  }
}
