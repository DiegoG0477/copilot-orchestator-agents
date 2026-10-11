import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wilson,clopperPearson,mcnemarExact,observedBest,regretFor,policyMetrics,verdict} from './analyze-cheap-calibration.mjs';
const close=(a,b,t=1e-3)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
test('interval estimates match their closed forms for 0 of 10',()=>{
  close(wilson(0,10).hi,0.2776,1e-3);
  close(clopperPearson(0,10).hi,1-Math.pow(0.025,0.1),1e-3);
  assert.equal(clopperPearson(0,10).lo,0);
});
test('exact McNemar gives the binomial tail for one-sided discordance',()=>{
  close(mcnemarExact(0,10).p,2*Math.pow(0.5,10),1e-6);
  assert.equal(mcnemarExact(5,5).p,1);
});
test('observed best follows oracle pass status and then cost',()=>{
  assert.equal(observedBest({bounded:{pass:true,credits:1},coupled:{pass:true,credits:3}}).best,'bounded');
  assert.equal(observedBest({bounded:{pass:false,credits:1},coupled:{pass:true,credits:3}}).best,'coupled');
  assert.equal(observedBest({bounded:{pass:true,credits:1},coupled:{pass:false,credits:3}}).best,'bounded');
  assert.equal(observedBest({bounded:{pass:false,credits:1},coupled:{pass:false,credits:3}}).best,'none');
  assert.equal(observedBest({bounded:{pass:null,credits:null},coupled:{pass:true,credits:3}}).best,null);
});
test('regret is the chosen arm cost above the cheapest passing arm; quality misses are flagged',()=>{
  const arms={bounded:{pass:true,credits:1},coupled:{pass:true,credits:3}};
  assert.equal(regretFor('bounded',arms).credits,0);
  assert.equal(regretFor('coupled',arms).credits,2);
  const miss={bounded:{pass:false,credits:1},coupled:{pass:true,credits:3}};
  assert.equal(regretFor('bounded',miss).qualityRegret,true);
});
test('policy metrics count false-bounded cases among predicted-bounded tasks',()=>{
  const rec=(id,pred,b,c,family='f')=>({id,family,predictedTier:pred,retrospective:false,arms:{bounded:{pass:b,credits:1},coupled:{pass:c,credits:3}}});
  const records=[rec('a','bounded',true,true),rec('b','bounded',false,true),rec('c','bounded',true,true),rec('d','coupled',true,true)];
  const m=policyMetrics(records);
  assert.equal(m.falseBounded.k,1);assert.equal(m.falseBounded.n,3);
  assert.equal(m.mcnemar.p,1);
});
test('verdict is inconclusive when the sample is too small to bound the rate',()=>{
  const rec=(id)=>({id,family:id.slice(0,1),predictedTier:'bounded',retrospective:false,arms:{bounded:{pass:true,credits:1},coupled:{pass:true,credits:3}}});
  const v=verdict(['a1','a2','b1','b2','c1','c2'].map(rec));
  assert.notEqual(v.verdict,'falsified');
});
