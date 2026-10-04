export const CAPABILITY_PHASES = ['discovery','planning','implementation','validation','documentation','supervision'] as const;
export type CapabilityPhase = typeof CAPABILITY_PHASES[number];
export function capabilityPhaseForRole(role:string):CapabilityPhase {
  const phases:Record<string,CapabilityPhase>={scout:'discovery',planner:'planning',implementation:'implementation',validator:'validation',reviewer:'validation',writer:'documentation',critic:'supervision',advisor:'supervision'};
  const phase=phases[role];if(!phase)throw new Error('CAPABILITY_ROLE_UNKNOWN: '+role);return phase;
}
