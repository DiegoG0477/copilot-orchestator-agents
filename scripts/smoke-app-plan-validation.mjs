import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appPlanSchema} from '../dist/app-plan.js';
const base={objective:'o',outOfScope:[],requirements:[{id:'R1',text:'t',sources:['prompt']}],decisions:[],risks:[],openQuestions:[]};
test('phase validation accepts a single string as a one-item list',()=>{
  const parsed=appPlanSchema.parse({...base,phases:[{id:'P1',title:'t',details:'d',dependsOn:[],requirementIds:['R1'],validation:'npm test passes'}]});
  assert.deepEqual(parsed.phases[0].validation,['npm test passes']);
});
test('phase validation still rejects empty and non-string entries',()=>{
  assert.throws(()=>appPlanSchema.parse({...base,phases:[{id:'P1',title:'t',details:'d',dependsOn:[],requirementIds:['R1'],validation:[]}]}));
  assert.throws(()=>appPlanSchema.parse({...base,phases:[{id:'P1',title:'t',details:'d',dependsOn:[],requirementIds:['R1'],validation:[7]}]}));
});
