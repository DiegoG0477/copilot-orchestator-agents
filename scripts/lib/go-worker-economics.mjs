// Offline paired accounting. Never convert tokens or Gateway quota into Copilot credits.
export const median=xs=>{const a=xs.toSorted((a,b)=>a-b),n=a.length;return n?(n%2?a[n>>1]:(a[n/2-1]+a[n/2])/2):null;};
export const p95=xs=>xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*.95)-1]??null;
export const quotaCensored=r=>(r.errors??[]).some(e=>e.includes("Benchmark budget or provider stop"));
export function workerMetrics(rows){
 const accepted=rows.filter(r=>r.accepted),tools=rows.flatMap(r=>r.tools??[]);
 return {samples:rows.length,quotaCensored:rows.filter(quotaCensored).length,acceptances:accepted.length,firstPass:rows.length?rows.filter(r=>r.accepted&&r.attempts===1).length/rows.length:null,withinTwo:rows.length?rows.filter(r=>r.accepted&&r.attempts<=2).length/rows.length:null,toolCalls:tools.length,toolContractFailures:tools.filter(t=>!t.success).length,contractFailureRate:tools.length?tools.filter(t=>!t.success).length/tools.length:null,reportFormatFailures:rows.filter(r=>(r.errors??[]).some(e=>e.startsWith('FORMAT'))).length,p95Ms:p95(rows.map(r=>r.e2eMs)),acceptanceP50Ms:median(accepted.map(r=>r.e2eMs)),credits:rows.every(r=>r.creditsKnown)?rows.reduce((n,r)=>n+r.credits,0):null};
}
export function compareWorkers(rows,incumbentModel,candidateModel,policy,plannedCases){
 const baseline=rows.filter(r=>r.model===incumbentModel),candidate=rows.filter(r=>r.model===candidateModel),byCase=new Map(baseline.map(r=>[r.caseId,r]));
 if(byCase.size!==baseline.length||new Set(candidate.map(r=>r.caseId)).size!==candidate.length)throw Error('DUPLICATE_CASE');
 const pairs=candidate.map(r=>{const b=byCase.get(r.caseId);if(!b||r.promptHash!==b.promptHash||r.toolsHash!==b.toolsHash||r.role!==b.role||r.variant!==b.variant)throw Error('UNPAIRED_CASE');return{candidate:r,incumbent:b};});
 const c=workerMetrics(candidate),b=workerMetrics(pairs.map(p=>p.incumbent)),reasons=[];
 if(candidate.length<plannedCases)reasons.push('INCOMPLETE_COHORT');if(candidate.some(quotaCensored))reasons.push('QUOTA_CENSORED');if(c.acceptances<policy.minAcceptances)reasons.push('SAMPLES');
 if(c.firstPass<b.firstPass-policy.firstPassMargin)reasons.push('FIRST_PASS');if(c.withinTwo<b.withinTwo-policy.twoAttemptMargin)reasons.push('TWO_ATTEMPTS');
 if(c.contractFailureRate===null||c.contractFailureRate>policy.contractFailureMax||c.reportFormatFailures)reasons.push('CONTRACT');
 if(c.p95Ms===null||b.p95Ms===null||c.p95Ms>b.p95Ms*policy.p95RatioMax)reasons.push('LATENCY');
 if(c.acceptanceP50Ms===null||b.acceptanceP50Ms===null||c.acceptanceP50Ms>b.acceptanceP50Ms*policy.acceptanceP50RatioMax)reasons.push('ACCEPTANCE_TIME');
 const routes={};for(const r of candidate){const ids=[...new Set(r.wireRequests.map(w=>JSON.stringify([w.routeProvider,w.routeModel])))];const k=ids.length===1?ids[0]:'mixed-or-unknown';routes[k]??=[];routes[k].push(r);}
 if(Object.keys(routes).length!==1||routes['mixed-or-unknown']||candidate.some(r=>!r.routeGuardPassed))reasons.push('ROUTE_IDENTITY');
 const successful=pairs.filter(p=>p.candidate.accepted&&p.incumbent.accepted&&p.candidate.creditsKnown&&p.incumbent.creditsKnown);
 const familySavings={};for(const p of successful){(familySavings[p.candidate.family]??=[]).push(p.incumbent.credits-p.candidate.credits);}
 const known=pairs.every(p=>p.incumbent.creditsKnown&&p.candidate.creditsKnown&&p.incumbent.accepted);
 // This is a stated counterfactual, not an observed fallback execution.
 const restartedFallbackScenario=known?{assumption:'Each unsuccessful Go task is restarted in Copilot at its independently measured baseline cost; no claim this recovery was executed.',baselineCredits:pairs.reduce((n,p)=>n+p.incumbent.credits,0),hybridCopilotCredits:pairs.reduce((n,p)=>n+p.candidate.credits+(p.candidate.accepted?0:p.incumbent.credits),0)}:null;
 if(restartedFallbackScenario)restartedFallbackScenario.avoidedCredits=restartedFallbackScenario.baselineCredits-restartedFallbackScenario.hybridCopilotCredits;
 return{role:candidate[0]?.role??baseline[0]?.role,variant:candidate[0]?.variant??baseline[0]?.variant,incumbentModel,candidateModel,plannedCases,incumbent:b,candidate:c,reasons,productionCertified:false,uncensoredQuality:{scope:'Excludes externally stopped cases; operational metrics above retain them. Not certification evidence for missing cases.',candidate:workerMetrics(candidate.filter(r=>!quotaCensored(r))),incumbent:workerMetrics(pairs.filter(p=>!quotaCensored(p.candidate)).map(p=>p.incumbent))},routeGroups:Object.entries(routes).map(([route,rows])=>({route,...workerMetrics(rows)})),economics:{scope:'Worker-only controlled SDK tasks. Does not include supervisor, Validator, Auditor or real fallback overhead. Successful-pair savings are conditional on acceptance.',successfulPairs:successful.length,conditionalAvoidedCredits:successful.reduce((n,p)=>n+p.incumbent.credits-p.candidate.credits,0),familySavings:Object.fromEntries(Object.entries(familySavings).map(([f,x])=>[f,{n:x.length,mean:x.reduce((a,b)=>a+b,0)/x.length,min:Math.min(...x),max:Math.max(...x)}])),restartedFallbackScenario}};
}
export function monthlySensitivity({scout,cheap,goMonthlyUsd=6.99,usdPerCredit=.01}){
 const perTask=c=>c?.economics.restartedFallbackScenario?.avoidedCredits/c.candidate.samples;
 const s=perTask(scout),c=perTask(cheap);if(!Number.isFinite(s)||!Number.isFinite(c))return{available:false,reason:'PAIRED_COSTS_INCOMPLETE'};
 const mixes=[{name:'balanced-user-preference',scout:1/3,cheap:1/3,premium:1/3},{name:'routine-heavy',scout:.25,cheap:.65,premium:.10},{name:'premium-heavy',scout:.15,cheap:.15,premium:.70}];
 return {available:true,goMonthlyUsd,usdPerCredit,breakEvenCredits:goMonthlyUsd/usdPerCredit,scope:'Conditional scenario for tasks matching measured tiny repository families. Premium work stays Copilot. No claim of representative monthly savings, available Go capacity, or bill reduction inside included Copilot allowance.',mixes:mixes.map(m=>{const avoidedPerTask=m.scout*s+m.cheap*c;return{...m,avoidedCreditsPerTask:avoidedPerTask,breakEvenMonthlyTasks:avoidedPerTask>0?Math.ceil(goMonthlyUsd/usdPerCredit/avoidedPerTask):null,volumes:[100,500,1000].map(tasks=>({tasks,avoidedCredits:tasks*avoidedPerTask,equivalentOverageUsd:tasks*avoidedPerTask*usdPerCredit,netVersusGoFeeUsd:tasks*avoidedPerTask*usdPerCredit-goMonthlyUsd}))};})};
}
