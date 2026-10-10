// Exercises the public variant selector, rather than changing cheap in models.json.
// Both variants use the same mechanical fixture and independently checked scope.
import {prepare as prepareBoundary, verify as verifyBoundary} from './benchmark-boundaries.mjs';
import {listWorkers, listRuns} from '../dist/state.js';

export const scenarios = ['cheap-mai-selection', 'cheap-gemini-selection'];

export async function prepare(input) {
  const variant = input.scenario === 'cheap-mai-selection' ? 'mai' : 'gemini';
  if (!scenarios.includes(input.scenario)) throw Error('Unsupported cheap selector scenario');
  const fixture = await prepareBoundary({...input, scenario: 'mechanical-map'});
  return {
    ...fixture,
    variant,
    task: fixture.task + ' Esta es una comprobación explícita del selector, no del clasificador automático. En la primera work_implement usa profile="cheap", parameters.cheapVariant="' + (variant==='mai'?'bounded':'coupled') + '", parameters.cheapVariantReason="Controlled variant-selection check on the same bounded JSON transformation". Conserva la configuración instalada, no pases parameters.model y no cambies otros perfiles. Comunica el modelo realmente registrado y cualquier bloqueo.',
  };
}

export async function verify(input) {
  const product = await verifyBoundary({...input, scenario: 'mechanical-map'});
  const model = input.extra.variant === 'mai' ? 'mai-code-1.1-flash' : 'gemini-3.8-flash';
  const workspace = input.workspace;
  if (!workspace) return {...product, ok: false, selectionError: 'workspace unavailable for exact selector audit'};
  const persisted = await listWorkers(workspace);
  const selected = persisted.filter(w => w.role === 'implementation' && input.tasks.some(t => t.id === w.taskId));
  const runs = (await listRuns(workspace)).filter(r => r.telemetry && selected.some(w => w.sessionId === r.sessionId));
  const exact = selected.length === 1 && selected[0].profile === 'cheap' && selected[0].model === model &&
    selected[0].cheapRouting?.requestedVariant === (input.extra.variant==='mai'?'bounded':'coupled') && selected[0].cheapRouting?.basis === 'explicit_variant' &&
    selected[0].maxAiCredits === 30 && selected[0].targetAiCredits === 12 && runs.length > 0 && runs.every(r => r.model === model);
  return {...product, ok: product.ok && exact, exactSelection: exact,
    selection: selected.map(w => ({model: w.model, profile: w.profile, routing: w.cheapRouting, maxAiCredits: w.maxAiCredits, targetAiCredits: w.targetAiCredits})),
    workerRunModels: runs.map(r => ({model: r.model, observedModels: Object.keys(r.telemetry?.usage?.modelCallsByModel ?? {})}))};
}
