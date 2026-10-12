import type {BalancerConfig} from './config.js';
import type {AttemptRecord, GuardLevel, GuardState, QuotaObservation} from './types.js';
const levels: GuardLevel[] = ['NORMAL','CONSERVE','RESTRICT','CRITICAL'];
const day = 86400000;
export function productionBurn(records: AttemptRecord[], now: number, halfLifeDays: number) {
  const daily = new Map<number,number>();
  for(const r of records) if(r.at<=now && r.purpose==='production' && r.provider==='github' && r.copilotCreditsObserved!==null) {
    const d=Math.floor(r.at/day);daily.set(d,(daily.get(d)??0)+r.copilotCreditsObserved);
  }
  if(!daily.size)return {burnEwma:0, productionDays:0};
  let total=0,weight=0;
  for(const [d,credits] of daily){const w=2**(-(Math.floor(now/day)-d)/halfLifeDays);total+=w*credits;weight+=w;}
  return {burnEwma:total/weight, productionDays:daily.size};
}
export function computeGuard(input:{remainingCredits:number;includedCredits:number;periodStart:number|null;periodEnd:number|null;burnEwma:number;productionDays:number}|null, previous:GuardState, now:number, config:BalancerConfig):GuardState {
  if(!input || !Object.values(input).every(v=>v===null||Number.isFinite(v)) || input.includedCredits<=0 || input.periodEnd!==null&&input.periodEnd<=now || input.periodStart!==null&&input.periodStart>now || input.remainingCredits<0)return {...previous,remainingCredits:null,remainingPct:null,runwayRatio:null};
  const c=config.guard,pct=input.remainingCredits/input.includedCredits,days=input.periodEnd===null?Infinity:(input.periodEnd-now)/day;
  const elapsed=input.periodStart!==null&&input.periodEnd!==null?(now-input.periodStart)/(input.periodEnd-input.periodStart):0;
  const runway=input.burnEwma>0&&Number.isFinite(days)?input.remainingCredits/input.burnEwma/days:null;
  let severity=input.remainingCredits<c.minLaunchCredits || pct<c.critical?3:pct<c.restrict?2:pct<=c.conserve?1:0;
  if(elapsed>=c.minElapsedPct&&input.productionDays>=c.minProdDays&&runway!==null)severity=Math.max(severity,runway<c.runwayRestrict?3:runway<c.runwayConserve?2:runway<c.runwayNormal?1:0);
  if(days<=c.reliefDays&&pct>=c.reliefRemainingPct&&input.remainingCredits>=c.minLaunchCredits)severity=Math.max(0,severity-1);
  const desired=levels[severity],old=levels.indexOf(previous.level);
  const since=previous.improvingTo===desired?previous.improvingSince:now;
  const hold=severity<old && previous.periodStart===input.periodStart && now-(since??now)<c.hysteresisHours*3600000;
  return {level:hold?previous.level:desired,remainingCredits:input.remainingCredits,remainingPct:pct,runwayRatio:runway,periodStart:input.periodStart,...(hold?{improvingSince:since,improvingTo:desired}:{})};
}
export function supervisorReserve(observation:QuotaObservation|null, previous:boolean, now:number, expectedSliceMs:number, config:BalancerConfig):boolean {
  if(!observation)return false;
  const c=config.reserve[observation.client];
  if(!c || !Number.isFinite(observation.remainingPct)||observation.remainingPct<0||observation.remainingPct>100||observation.observedAt>now||now>=Math.min(observation.expiresAt,observation.observedAt+c.ttlMinutes*60000))return false;
  if(observation.nextResetAt!==null && observation.nextResetAt-now<=Math.max(c.minResetMinutes*60000,expectedSliceMs))return false;
  if(observation.client==='antigravity'&&observation.nextResetAt===null)return false;
  return observation.remainingPct<=(previous?c.exitPct:c.enterPct) && (!previous || observation.remainingPct<c.exitPct);
}
