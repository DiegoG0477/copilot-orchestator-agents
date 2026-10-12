import test from 'node:test';import assert from 'node:assert/strict';import {parseAdvisorTrigger,plannerResolvedAdvisor} from '../dist/advisor-auto.js';
test('Observed Qwen empty sentinel is equivalent to null without suppressing technical decisions',()=>{
 for(const value of [null,{reasonCode:null,question:null,evidence:[]}])assert.equal(parseAdvisorTrigger('ADVISOR_TRIGGER_JSON: '+JSON.stringify(value)),null);
 const decision={reasonCode:'unknown_contract',question:'Which existing contract applies?',evidence:['two incompatible interfaces']};assert.deepEqual(parseAdvisorTrigger('ADVISOR_TRIGGER_JSON: '+JSON.stringify(decision)),decision);
 for(const value of [{...decision,question:null},{reasonCode:null,question:null,evidence:['unresolved']},{reasonCode:null,question:null,evidence:[],extra:'bad'}])assert.throws(()=>parseAdvisorTrigger('ADVISOR_TRIGGER_JSON: '+JSON.stringify(value)));
 assert.throws(()=>parseAdvisorTrigger('ADVISOR_TRIGGER_JSON: null\nADVISOR_TRIGGER_JSON: null'),/AMBIGUOUS/);
});
test('Planner suppresses only the exact current question with a substantive Sonnet resolution',()=>{
 const question='Which existing contract applies?',id='EVID-1';
 const marker='ADVISOR_RESOLVED_JSON: '+JSON.stringify({question,evidencePackId:id,resolution:'Use the explicitly documented Map contract.'});
 const plan={model:'claude-sonnet-5.5',content:marker};
 assert.equal(plannerResolvedAdvisor(plan,question,id),true);
 for(const [p,q,e] of [[plan,question,'EVID-2'],[plan,'Another question',id],[{...plan,model:'gpt-6-luna'},question,id],[{...plan,content:marker+'\n'+marker},question,id],[{...plan,content:marker.replace('Use the explicitly documented Map contract.','done')},question,id]])assert.equal(plannerResolvedAdvisor(p,q,e),false);
});
