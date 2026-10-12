import {readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
export function balancerDirectory() {return process.env.ORCHESTRATOR_BALANCER_DIR || path.join(os.homedir(), '.config/copilot-orchestrator');}
export async function loadBalancerConfig() {
  const defaults = JSON.parse(await readFile(new URL('../../config/balancer.json', import.meta.url), 'utf8')) as BalancerConfig;
  let overrides: Partial<BalancerConfig> = {};
  try {overrides = JSON.parse(await readFile(path.join(balancerDirectory(), 'balancer.json'), 'utf8'));}
  catch(error) {if((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;}
  const merge = (a: any, b: any): any => Object.fromEntries(Object.keys({...a,...b}).map(k => [k, a[k] && b[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k],b[k]) : b[k] ?? a[k]]));
  const result = merge(defaults,overrides) as BalancerConfig;
  if(!['HYBRID','PRIMARY','FALLBACK'].includes(result.mode) || typeof result.strict !== 'boolean' || result.authorizedOverageUsd !== 0) throw Error('BALANCER_CONFIG_INVALID: overage requires a separate bounded authorization');
  const validate = (o:any) => {for(const v of Object.values(o)){if(typeof v==='number' && (!Number.isFinite(v)||v<0))throw Error('BALANCER_CONFIG_INVALID');if(v&&typeof v==='object')validate(v);}};
  validate(result);
  const positive=[result.go.maxConcurrency,result.go.growEvery,result.go.taskCallCap,result.go.pressuredTaskCallCap,result.go.maxRequestBytes,result.go.requestTimeoutMs,result.guard.burnHalfLifeDays,result.breakers.window,result.breakers.consecutiveFailures,result.certification.minAcceptances,result.certification.demotionWindow,...Object.values(result.go.concurrency)];
  if(result.version!==1||positive.some(n=>!Number.isFinite(n)||n<=0)||result.go.maxConcurrency>4||Object.values(result.go.concurrency).some(n=>!Number.isInteger(n)||n>result.go.maxConcurrency)||result.guard.critical>=result.guard.restrict||result.guard.restrict>=result.guard.conserve||result.guard.conserve>1||typeof result.audit.enforce!=='boolean'||result.breakers.probeBackoffMinutes.length===0||result.canary.pct>100)throw Error('BALANCER_CONFIG_INVALID');
  if(result.audit.tiers&&['auditor_cheap','auditor_standard','auditor_hard'].some(t=>typeof (result.audit.tiers as any)[t]!=='string'||!(result.audit.tiers as any)[t].trim()))throw Error('BALANCER_AUDIT_TIERS_INVALID');
  const q=result.observedQuotas;
  if(q&&(typeof q.enabled!=='boolean'||!Number.isFinite(q.refreshMinutes)||q.refreshMinutes<1||!Number.isFinite(q.ttlMinutes)||q.ttlMinutes<q.refreshMinutes||q.ttlMinutes>1440||!Number.isFinite(q.minGoRemainingPct)||q.minGoRemainingPct>100))throw Error('BALANCER_QUOTA_CONFIG_INVALID');
  return result;
}
export interface BalancerConfig {
  observedQuotas?:{enabled:boolean;refreshMinutes:number;ttlMinutes:number;minGoRemainingPct:number};
  version:number; mode:'HYBRID'|'PRIMARY'|'FALLBACK'; strict:boolean; authorizedOverageUsd:number;
  guard:{conserve:number;restrict:number;critical:number;minLaunchCredits:number;hysteresisHours:number;minElapsedPct:number;minProdDays:number;runwayNormal:number;runwayConserve:number;runwayRestrict:number;reliefDays:number;reliefRemainingPct:number;burnHalfLifeDays:number;conserveCostCeiling:number};
  reserve:Record<'codex'|'antigravity',{enterPct:number;exitPct:number;ttlMinutes:number;minResetMinutes:number}>;
  go:{concurrency:Record<'PRIMARY'|'FALLBACK'|'HYBRID',number>;maxConcurrency:number;growEvery:number;taskCallCap:number;pressuredTaskCallCap:number;burstMaxSeconds:number;maxRequestBytes:number;requestTimeoutMs:number};
  breakers:{consecutiveFailures:number;window:number;failRatio:number;cooldownMinutes:number;affectedModels:number;providerWindowMinutes:number;probeBackoffMinutes:number[]};
  recovery:{maxModelChanges:number;maxProviderChanges:number;transientRetries:number;contractRetries:number};
  canary:{pct:number;dailyCap:number};context:{haikuSafeZoneTokens:number;toolOutputReserve:number;expectedOutputRatio:number};
  advisor:{autoConsultsPerTask:number;targetCredits:number;taskCredits:number};
  audit:{enforce:boolean;targetCredits:number;maxEvidenceBytes:number;tiers?:Record<'auditor_cheap'|'auditor_standard'|'auditor_hard',string>};
  certification:{minAcceptances:number;firstPassMargin:number;twoAttemptMargin:number;contractFailureMax:number;p95RatioMax:number;acceptanceP50RatioMax:number;demotionWindow:number;demotionFirstPassDrop:number;demotionContractRate:number};
}
