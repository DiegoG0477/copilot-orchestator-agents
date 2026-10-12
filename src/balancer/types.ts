export type ProviderId = 'github' | 'openadapter';
export type Mode = 'HYBRID' | 'PRIMARY' | 'FALLBACK';
export type GuardLevel = 'NORMAL' | 'CONSERVE' | 'RESTRICT' | 'CRITICAL';
export type Certification = 'UNTESTED' | 'SHADOW' | 'CANARY' | 'LIMITED' | 'FULL' | 'DEMOTED';
export type Confidence = 'observed' | 'estimated' | 'unattributable' | 'unknown';
export interface Candidate {
  auditEnvelope?:import('./audit-envelope.js').AuditEnvelope;
  admissionKind?: 'selected_incumbent' | 'comparative_certified';
  certificationReceipt?: {evidencePath:string;evidenceSha256:string;approvedAt:string};
  providerId: ProviderId; modelId: string; infrastructure: string | null; family: string;
  role: string; variant: string; availability: 'available' | 'unavailable' | 'unknown';
  lastSuccessfulCallAt?: number;
  catalogObservation?: 'present' | 'omitted' | 'denied';
  omissionAdmissionScope?: string;
  runtimeDeniedAt?: number;
  certification: Certification; evidenceRefs: string[];
  capabilities: {tools: boolean | null; vision: boolean | null; contextMax: number | null};
  prices?: {input: number; output: number; cacheRead: number | null; cacheWrite: number | null; aboveTokens?: number; longInput?: number; longOutput?: number};
  functionalRank: number; costPerAcceptance: number | null; acceptanceP50Ms: number | null;
  certifiedFirstPass?:number;
  fallback?: {providerId: ProviderId; modelId: string; level: 'FULL' | 'LIMITED' | 'BLOCKED'};
}
export interface RouteRequest {
  auditEvidenceHash?:string;
  allowedAuditCandidates?:string[];
  copilotAccountScope?: string;
  taskId: string; laneId: string; role: string; variant: string;
  riskClass: 'low' | 'medium' | 'critical'; dataClass: 'public' | 'internal' | 'confidential';
  confidentialGoOptIn?: boolean; predictedNextPromptTokens: number | null;
  requires: {tools?: boolean; vision?: boolean; context?: number};
  attempt: number; recoveryCount: number; modelChanges: number; providerChanges: number;
  purpose: 'production' | 'benchmark'; independentValidator?: boolean; limitedAssistance?: boolean;
  contextMigration?:{sourceLaneId:string;checkpointId:string;observedAt:number;sourcePredictedTokens:number};
  expectedOutputTokens?: number; essential?: boolean;
  creditCeiling?: number;
  excludedFamilies?: string[];
  allowedCandidates?: string[];
  copilotApproval?: {taskId: string; maxCredits: number; expiresAt: number};
}
export interface Circuit {state: 'closed' | 'half_open' | 'open'; openedAt?: number; probeAt?: number; probeOwner?:string; probeAttempt?:number; failures: Array<{at: number; failed: boolean; modelId: string}>; consecutive: number}
export interface ProviderState {circuit: Circuit; blockedUntil: number | null; credentialDisabled: boolean; concurrencyLimit: number; activeConcurrency: number; successes: number}
export interface GuardState {level: GuardLevel; remainingCredits: number | null; remainingPct: number | null; runwayRatio: number | null; periodStart: number | null; improvingSince?: number; improvingTo?: GuardLevel}
export interface QuotaObservation {client: 'codex' | 'antigravity'; remainingPct: number; observedAt: number; expiresAt: number; nextResetAt: number | null; confidence: 'observed' | 'manual'}
export interface LaneLease {taskId: string; laneId: string; providerId: ProviderId; modelId: string; fencingToken: number; ownerId: string; active: boolean; decisionId: string; successorLaneId?:string}
export interface RoutingState {
  auditGoDeferrals?:Record<string,{evidenceHash:string;reason:string;at:number}>;
  auditWireReceipts?:import('./audit-envelope.js').AuditWireReceipt[];
  contextBoundaries?:Record<string,import('./context-guard.js').ContextBoundary>;
  observedQuotas?:import('./quota.js').QuotaSnapshots;
  mode: Mode; strict: boolean; guard: GuardState; reserveGoActive: boolean;
  providers: Record<ProviderId, ProviderState>; models: Record<string, Circuit>;
  candidates: Candidate[]; lanes: Record<string, LaneLease>; goCallsByTask: Record<string, number>;
  reservedCredits: number; canariesToday: number; nextFencingToken: number;
  canaryDay?: number; crossCreditsByTask?: Record<string,number>;
  wireCallsByLease?: Record<string,number>; wireConcurrency?: number;
  wireRequests?:Record<string,{laneId:string;fencingToken:number}>;
  healthEvents?:Array<{at:number;provider:ProviderId;modelId:string;event:string}>;
  laneFailures?:Record<string,{failureClass:string;count:number;at:number}>;
}
export interface RoutingDecision {
  policySnapshot: import('./config.js').BalancerConfig;
  id: string; request: RouteRequest; snapshot: RoutingState; at: number;
  bias: 'GO_FIRST' | 'COPILOT_FIRST' | 'COPILOT_ONLY';
  rejectedCandidates: Array<{providerId: ProviderId; modelId: string; reason: string}>;
  selected: Candidate | null; reason: string; expectedCredits: number | null;
  reservedCredits:number;
}
export interface AttemptRecord {
  runId?: string;
  acceptanceEvidence?:string;
  taskId: string; laneId: string; attempt: number; purpose: 'production' | 'benchmark';
  provider: ProviderId; modelId: string; infrastructure: string | null; servedVariant: string | null;
  role: string; variant: string; riskClass: string; dataClass: string;
  mode: Mode; strict: boolean; guardLevel: GuardLevel; reserveGoActive: boolean;
  tokensIn: number | null; tokensOut: number | null; tokensCacheRead: number | null; tokensCacheWrite: number | null;
  copilotCreditsObserved: number | null; goRequests: number | null; confidence: Confidence;
  ttftMs: number | null; e2eMs: number; toolCalls: number; toolFailures: number; contractFailures: number;
  outcome: 'accepted' | 'repaired' | 'failed' | 'aborted' | 'deferred';
  failureClass?: string; attributedTo?: 'model' | 'provider' | 'mcp' | 'sdk' | 'supervisor';
  routingDecisionId: string; at: number;
}
