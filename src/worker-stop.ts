// Classifies a worker reply that asks the supervisor to stop the lane.
// NEEDS_APPROVAL keeps its historical unanchored match. NEEDS_DECISION must start a line,
// so a worker that only cites the word in prose does not block its task.
export type WorkerStop = "approval" | "decision";

export function classifyWorkerStop(answer: string): WorkerStop | null {
  if (/\bNEEDS_APPROVAL\b/.test(answer)) return "approval";
  if (/^NEEDS_DECISION\b/m.test(answer)) return "decision";
  return null;
}
