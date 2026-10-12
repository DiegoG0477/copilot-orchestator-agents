import test from 'node:test';import assert from 'node:assert/strict';
import {codexQuota,agyQuota,openAdapterQuota,effectiveQuota,combinedSupervisorReserve} from '../dist/balancer/quota.js';
import {loadBalancerConfig} from '../dist/balancer/config.js';
const now=Date.now(),future=now+86400000,config=await loadBalancerConfig();
const codex=used=>codexQuota({rateLimitsByLimitId:{codex:{primary:{usedPercent:used,windowDurationMins:10080,resetsAt:future/1000}}}},now);
const agy=(remaining,model='gemini-3.8-flash-high')=>agyQuota({command:{data:{groups:[{name:'Gemini Models',buckets:[{id:'gemini-weekly',window:'weekly',remaining_fraction:remaining,reset_time:new Date(future).toISOString()}]},{name:'Claude and GPT models',buckets:[{id:'3p-weekly',window:'weekly',remaining_fraction:1,reset_time:new Date(future).toISOString()}]}]}}},model,now);
const go=used=>openAdapterQuota(new Headers({'x-quota-5h':used+'%','x-quota-week':'8%'}),now);
test('Actual API window types, percentages and Agy group are preserved',()=>{assert.equal(codex(24).windows[0].windowMinutes,10080);assert.equal(effectiveQuota(codex(24),now).remainingPct,76);assert.equal(effectiveQuota(agy(.64),now).remainingPct,64);assert.equal(effectiveQuota(agy(.02,'unknown-model'),now),null);assert.equal(effectiveQuota(go(36),now).remainingPct,64);});
test('Both supervisors must be low, with fresh OpenAdapter headroom',()=>{for(const [c,a,g,expected] of [[99,.01,36,true],[24,.01,36,false],[99,.64,36,false],[99,.01,99,false]])assert.equal(combinedSupervisorReserve({codex:codex(c),antigravity:agy(a),openadapter:go(g)},false,now,config),expected);assert.equal(combinedSupervisorReserve({codex:codex(99),openadapter:go(36)},false,now,config),false);});
test('Expired, future and reset snapshots become unknown; malformed headers are not balances',()=>{const s=codex(99);assert.equal(effectiveQuota(s,s.expiresAt),null);assert.equal(effectiveQuota({...s,observedAt:now+1},now),null);assert.equal(effectiveQuota({...s,windows:[{...s.windows[0],resetAt:now}]},now),null);assert.equal(openAdapterQuota(new Headers({'x-quota-5h':'unknown'}),now),null);assert.equal(openAdapterQuota(new Headers({'x-quota-5h':'101%'}),now),null);});
test('Freshness and hysteresis do not confuse remaining with consumed',()=>{const snap={codex:codex(99),antigravity:agy(.01),openadapter:go(36)};assert.equal(combinedSupervisorReserve(snap,true,now+600001,config),false);assert.equal(effectiveQuota(go(100),now).remainingPct,0);});

test('Every nonpremium role follows provider policy; premium roles never cross on provider failure',async()=>{
 const {route}=await import('../dist/balancer/route.js');const {initialStore}=await import('../dist/balancer/state.js');
 const {auditInfrastructure,auditCandidateKey}=await import('../dist/balancer/audit-envelope.js');
 const cfg=structuredClone(config);cfg.observedQuotas={enabled:true,refreshMinutes:5,ttlMinutes:10,minGoRemainingPct:10};
 for(const role of ['cheap','scout','mechanical','writer','critic','validator','auditor','agentic','coding_strong','default','deep','planner','app_planner','advisor','advisor_deep']){
  const premium=['default','deep','planner','app_planner','advisor','advisor_deep'].includes(role);
  for(const mode of ['HYBRID','PRIMARY','FALLBACK'])for(const pressure of ['healthy','go_low','github_down']){
   const s=initialStore(cfg).state;s.mode=mode;s.observedQuotas={openadapter:go(pressure==='go_low'?95:36)};
   s.candidates=['github','openadapter'].map(providerId=>({providerId,modelId:providerId==='github'?(premium?'claude-sonnet-5.5':'grok-4.7'):'0G-Qwen3.7-max',infrastructure:providerId,family:providerId,role,variant:'configured',availability:'available',certification:'FULL',evidenceRefs:['synthetic-policy-fixture'],capabilities:{tools:true,vision:false,contextMax:262144},functionalRank:0,costPerAcceptance:1,acceptanceP50Ms:1000,fallback:{providerId:'github',modelId:'grok-4.7',level:'FULL'}}));
   if(pressure==='github_down')s.providers.github.blockedUntil=now+60000;
   const req={taskId:'policy',laneId:'policy',role,variant:'configured',riskClass:'medium',dataClass:'public',predictedNextPromptTokens:1000,requires:{tools:false},attempt:1,recoveryCount:0,modelChanges:0,providerChanges:0,purpose:'benchmark',essential:true,copilotApproval:{taskId:'policy',maxCredits:30,expiresAt:now+60000}};
   if(role==='auditor'){
    const c=s.candidates.find(c=>c.providerId==='openadapter');
    c.auditEnvelope={version:1,routeProvider:'fixture',routeModel:'fixture',maxRequestBytes:4096,maxResponseBytes:8192,maxOutputTokens:4096,responseTimeoutMs:10000,probe:{requestBytes:8192,inputTokens:4000,outputTokens:100,passed:true,tailMarkerVerified:true,reference:'synthetic-policy-fixture',sha256:'a'.repeat(64)}};
    c.infrastructure=auditInfrastructure(c.auditEnvelope);c.capabilities.contextMax=null;req.allowedAuditCandidates=[auditCandidateKey(c)];
   }
   const result=route(req,s,cfg,now);
   const expected=premium?(pressure==='github_down'?null:'github'):pressure==='github_down'?'openadapter':pressure==='go_low'||mode==='FALLBACK'?'github':'openadapter';
   assert.equal(result.selected?.providerId??null,expected,JSON.stringify({role,mode,pressure,reason:result.reason}));
   if(role==='auditor'){
    req.riskClass='critical';s.candidates.find(c=>c.providerId==='github').modelId='claude-sonnet-5.5';
    const critical=route(req,s,cfg,now);
    assert.equal(critical.selected?.modelId??null,pressure==='github_down'?null:'claude-sonnet-5.5');
    assert.ok(critical.rejectedCandidates.some(c=>c.providerId==='openadapter'));
   }
  }
 }
});
