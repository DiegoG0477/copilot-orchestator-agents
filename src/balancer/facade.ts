import * as z from 'zod/v4';
import {mutateBalancer,readBalancerStore,explainDecisions} from './state.js';
import {loadBalancerConfig} from './config.js';
import {refreshObservedQuotas} from './quota-refresh.js';
import {currentSupervisorReserve} from './quota.js';
const reply=(value:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(value)}]});
export function registerBalancerFacade(register:(name:string,config:any,handler:(input:any,extra:any)=>Promise<any>)=>unknown,work:Record<string,any>,authority:(input:any)=>Promise<any>){
  register('work_balancer_status',{description:'Read provider health, official/unknown Copilot quota, supervisor reservation and informational Go usage. No prompts or credentials.',inputSchema:z.object(work)},async input=>{
    await authority(input);await refreshObservedQuotas();const store=await readBalancerStore(),s=store.state,now=Date.now(),config=await loadBalancerConfig();
    s.reserveGoActive=currentSupervisorReserve(store,now,config);
    const usage=(duration:number)=>{const rows=store.attempts.filter(r=>r.provider==='openadapter'&&now-r.at<=duration);return {requests:rows.reduce((n,r)=>n+(r.goRequests??0),0),tokens:rows.reduce((n,r)=>n+(r.tokensIn??0)+(r.tokensOut??0),0),confidence:'estimated',excludesOpenCode:true,usedForRouting:false};};
    return reply({mode:s.mode,strict:s.strict,auditEnforced:(await loadBalancerConfig()).audit.enforce,guard:s.guard,providers:s.providers,reserveGoActive:s.reserveGoActive,supervisor:store.supervisor,observedQuotas:s.observedQuotas??null,quotaRefreshStatus:store.quotaRefreshStatus??null,certifications:s.candidates.map(c=>({providerId:c.providerId,modelId:c.modelId,role:c.role,variant:c.variant,status:c.certification,admissionKind:c.admissionKind??null})),goUsage:{fiveHours:usage(5*3600000),sevenDays:usage(7*86400000)}});
  });
  register('work_balancer_explain',{description:'Replay recorded routing decisions for this authorized task.',inputSchema:z.object(work)},async input=>{await authority(input);return reply(explainDecisions(await readBalancerStore(),input.taskId,await loadBalancerConfig()));});
  register('work_set_mode',{description:'Persist an explicit user-requested mode for future launches. Active lanes retain affinity.',inputSchema:z.object({...work,mode:z.enum(['HYBRID','PRIMARY','FALLBACK']),strict:z.boolean().default(false),userInstruction:z.string().min(1)})},async input=>{
    await authority(input);
    return reply(await mutateBalancer((store,c)=>{store.state.mode=input.mode;store.state.strict=input.mode==='HYBRID'?false:input.strict;store.state.providers.openadapter.concurrencyLimit=c.go.concurrency[input.mode as keyof typeof c.go.concurrency];return {mode:store.state.mode,strict:store.state.strict,activeLanesUnchanged:true,authority:'supervisor_attested_user_request',instruction:input.userInstruction};}));
  });
  register('work_report_quota',{description:'Record a timestamped, expiring manual supervisor quota observation. Never infer quota from requests.',inputSchema:z.object({...work,supervisor:z.enum(['codex','antigravity']),remainingPct:z.number().min(0).max(100),observedAt:z.string().datetime(),nextResetAt:z.string().datetime().nullable(),expiresAt:z.string().datetime()})},async input=>{
    await authority(input);const now=Date.now(),observedAt=Date.parse(input.observedAt),expiresAt=Date.parse(input.expiresAt);
    if(observedAt>now||expiresAt<=now||expiresAt<=observedAt)throw Error('QUOTA_OBSERVATION_INVALID');
    return reply(await mutateBalancer((store,c)=>{
      const client=input.supervisor as 'codex'|'antigravity';
      store.supervisor={client,remainingPct:input.remainingPct,observedAt,expiresAt:Math.min(expiresAt,observedAt+c.reserve[client].ttlMinutes*60000),nextResetAt:input.nextResetAt?Date.parse(input.nextResetAt):null,confidence:'manual'};
      store.state.observedQuotas??={};
      const prior=store.state.observedQuotas[client];
      if(!prior||prior.observedAt<observedAt)store.state.observedQuotas[client]={source:'work_report_quota',observedAt,expiresAt:store.supervisor.expiresAt,selectionKnown:true,selectedGroup:null,windows:[{id:'manual',group:null,windowMinutes:null,remainingPct:input.remainingPct,resetAt:store.supervisor.nextResetAt}]};
      store.state.reserveGoActive=currentSupervisorReserve(store,now,c);
      return {observation:store.supervisor,reserveGoActive:store.state.reserveGoActive};
    }));
  });
}
