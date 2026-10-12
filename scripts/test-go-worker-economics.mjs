import test from'node:test';import assert from'node:assert/strict';import{compareWorkers,monthlySensitivity}from'./lib/go-worker-economics.mjs';
const policy={minAcceptances:20,firstPassMargin:.05,twoAttemptMargin:.02,contractFailureMax:.02,p95RatioMax:1.5,acceptanceP50RatioMax:1.3};
const row=(caseId,model,accepted,credits)=>({caseId,model,accepted,credits,creditsKnown:true,role:'cheap',variant:'bounded',family:'a',promptHash:caseId,toolsHash:'tools',attempts:1,e2eMs:100,tools:[{success:true}],errors:[],routeGuardPassed:true,wireRequests:[{routeProvider:'one',routeModel:'backend'}]});
test('Failed Go attempts do not become accepted savings and incomplete costs remain unknown',()=>{
 const rows=[row('a','copilot',true,1),row('b','copilot',true,2),row('a','go',true,0),row('b','go',false,0)],r=compareWorkers(rows,'copilot','go',policy,2);
 assert.equal(r.economics.conditionalAvoidedCredits,1);assert.equal(r.economics.restartedFallbackScenario.avoidedCredits,1);assert.equal(r.economics.restartedFallbackScenario.hybridCopilotCredits,2);assert(r.reasons.includes('SAMPLES'));assert(r.reasons.includes('FIRST_PASS'));
 const mix=monthlySensitivity({scout:r,cheap:r});assert.equal(mix.breakEvenCredits,699);assert.equal(mix.mixes[0].breakEvenMonthlyTasks,2097);
 rows[0].creditsKnown=false;const unknown=compareWorkers(rows,'copilot','go',policy,2);assert.equal(unknown.economics.restartedFallbackScenario,null);assert.equal(monthlySensitivity({scout:unknown,cheap:r}).available,false);
});
test('Mismatched prompts cannot form an economic pair',()=>{const a=row('a','copilot',true,1),b=row('a','go',true,0);b.promptHash='different';assert.throws(()=>compareWorkers([a,b],'copilot','go',policy,1),/UNPAIRED/);});
test('Quota censoring remains an operational failure without becoming a model quality failure',()=>{
 const rows=[row('a','copilot',true,1),row('b','copilot',true,2),row('a','go',true,0),row('b','go',false,0)];rows[3].errors=['429 Benchmark budget or provider stop'];
 const result=compareWorkers(rows,'copilot','go',policy,3);assert.equal(result.candidate.samples,2);assert.equal(result.candidate.withinTwo,.5);assert.equal(result.candidate.quotaCensored,1);assert.equal(result.uncensoredQuality.candidate.samples,1);assert.equal(result.uncensoredQuality.candidate.withinTwo,1);assert(result.reasons.includes('QUOTA_CENSORED'));assert(result.reasons.includes('INCOMPLETE_COHORT'));assert.equal(result.productionCertified,false);
});
