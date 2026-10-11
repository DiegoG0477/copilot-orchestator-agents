// Turn budgets. A Scout is bounded read-only discovery, so a silent turn is a
// hang rather than legitimate work; it gets a much shorter ceiling than other
// roles. The ceiling is configurable and never below one minute.
export const WORKER_TURN_TIMEOUT_MS = Math.max(60_000, Number(process.env.ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS || 60 * 60 * 1000));
export const SCOUT_TURN_TIMEOUT_MS = Math.max(60_000, Number(process.env.ORCHESTRATOR_SCOUT_TURN_TIMEOUT_MS || 10 * 60 * 1000));
export function workerTurnTimeoutMs(profile?: string | null): number {
  return profile === "scout" ? SCOUT_TURN_TIMEOUT_MS : WORKER_TURN_TIMEOUT_MS;
}
// Progress watchdog for scout turns. A scout is alive while it makes model or tool
// calls or compacts context. Silence beyond the stall window is a hang; a tool-call
// ceiling catches exploration loops that still emit events.
export const SCOUT_STALL_MS = Math.max(60_000, Number(process.env.ORCHESTRATOR_SCOUT_STALL_MS || 6 * 60 * 1000));
export const SCOUT_MAX_TOOL_CALLS = Math.max(20, Number(process.env.ORCHESTRATOR_SCOUT_MAX_TOOL_CALLS || 80));
// Drafting a plan is one tool-less turn over imported sources. A hung drafter is abandoned
// after this ceiling and its session is destroyed.
export const DRAFTER_TURN_TIMEOUT_MS = Math.max(60_000, Number(process.env.ORCHESTRATOR_PLAN_DRAFTER_TIMEOUT_MS || 240_000));
// Races one drafter turn against its deadline. On expiry the turn is abandoned through
// onExpire (which aborts the session) and the failure carries the stable DRAFT_TIMEOUT code.
export async function withTurnDeadline<T>(run:()=>Promise<T>,ms:number,onExpire:()=>void):Promise<T>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      run(),
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>{onExpire();reject(Object.assign(new Error(`DRAFT_TIMEOUT: drafter turn exceeded ${ms} ms and was aborted`),{code:"DRAFT_TIMEOUT"}));},ms);}),
    ]);
  }finally{if(timer)clearTimeout(timer);}
}
// Fault injection for live verification of drafter failure paths. Off unless both
// ORCHESTRATOR_FAULT_INJECTION=1 and ORCHESTRATOR_PLAN_DRAFT_FAULT are set.
// invalid: the drafter answers with prose and no plan. timeout: the drafter turn never answers.
export function draftFaultMode(): "invalid" | "timeout" | null {
  if (process.env.ORCHESTRATOR_FAULT_INJECTION !== "1") return null;
  const mode = process.env.ORCHESTRATOR_PLAN_DRAFT_FAULT;
  return mode === "invalid" || mode === "timeout" ? mode : null;
}
