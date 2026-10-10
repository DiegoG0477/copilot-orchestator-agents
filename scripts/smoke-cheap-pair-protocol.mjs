import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {assessCheapTaskDifficulty,DIFFICULTY_DIMENSIONS} from '../dist/cheap-assessment.js';
import {cheapFamilyRecommendations,selectCheapVariant} from '../dist/cheap-routing.js';
import {registerCheapPair,readRegistration,verifyCheapPairInputs,compareCheapPair} from './cheap-pair-protocol.mjs';

const features = Object.fromEntries(DIFFICULTY_DIMENSIONS.map(k => [k,null]));
const config = {modelPreset:'standard_pro_plus',profiles:{cheap:{model:'gemini-3.8-flash'}},cheapVariants:{bounded:{model:'mai-code-1.1-flash'},coupled:{model:'gemini-3.8-flash'}},discovery:{catalog:[{id:'mai-code-1.1-flash'},{id:'gemini-3.8-flash'}]}};
test('unknown is an interval, never zero, a failure probability or an inferred model choice',()=>{
  const unknown = assessCheapTaskDifficulty(features);
  assert.deepEqual(unknown.range,{min:0,max:1});assert.equal(unknown.score,null);
  const partial = assessCheapTaskDifficulty({...features,surface:3});
  assert.deepEqual(partial.range,{min:1/8,max:1});assert.equal(partial.unknown.length,7);
  const known = assessCheapTaskDifficulty(Object.fromEntries(DIFFICULTY_DIMENSIONS.map(k => [k,3])));
  assert.equal(known.score,1);assert.equal(known.modelSelection,false);
  assert.equal(selectCheapVariant(config,{}).cheapRouting.requestedVariant,'configured');
  for(const invalid of [{}, {...features,surface:undefined}, {...features,surface:4}, {...features,state:3}, {...features,surface:'?'}])assert.throws(()=>assessCheapTaskDifficulty(invalid),/INVALID/);
  assert.throws(()=>assessCheapTaskDifficulty(features,Object.fromEntries(DIFFICULTY_DIMENSIONS.map(k=>[k,0]))),/positive/);
});
test('family evidence does not transfer to rotated models, unavailable models or pinned profiles',()=>{
  const rows=cheapFamilyRecommendations(config);
  assert.equal(rows.find(r=>r.family==='shared-policy-evolution').recommendation,'bounded');
  assert.equal(rows.find(r=>r.family==='sqlite-state-original').recommendation,'coupled');
  assert.equal(rows.find(r=>r.family==='persisted-preference-hydration').recommendation,'configured');
  const rotated={...config,cheapVariants:{...config.cheapVariants,coupled:{model:'future-model'}}};
  // Tier recommendations are model-agnostic; a changed mapping is flagged as provenance, never a silent downgrade.
  assert(cheapFamilyRecommendations(rotated).every(r=>r.recommendation===r.tier&&r.currentMappingMatchesObserved===false));
  const unavailable={...config,discovery:{catalog:[]}};
  assert(cheapFamilyRecommendations(unavailable).every(r=>r.recommendation===r.tier&&r.available===false));
  const pinned={...config,profiles:{cheap:{model:'gemini-3.8-flash',pinned:true}}};
  const pinnedRow=cheapFamilyRecommendations(pinned).find(r=>r.family==='shared-policy-evolution');assert.equal(pinnedRow.recommendation,'bounded');assert.equal(pinnedRow.available,false);
});

async function fixture(run) {
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-cheap-pair-'));
  try {
    const paths={};
    for(const key of ['prompt','fixtureManifest','oracle','runtimeManifest','configuration']){
      paths[key]=path.join(root,key+'.json');
      await writeFile(paths[key],JSON.stringify(key==='configuration'?config:{key,fixtureOnly:true}));
    }
    const spec={client:'codex',family:'synthetic-regression-only',taskKey:'fixture-1',features,expectedChoice:'bounded',gapEvidence:'Synthetic test; not benchmark evidence.',paths,armOrder:['bounded','coupled']};
    await run({root,spec,file:path.join(root,'registration.json')});
  }finally{await rm(root,{recursive:true,force:true});}
}
const arms = r => ['bounded','coupled'].map((variant,i)=>({variant,client:r.client,registrationSha256:r.sha256,observedModel:r.models[variant],
  inputHashes:Object.fromEntries(Object.entries(r.inputs).map(([k,v])=>[k,v.sha256])),startedAt:r.createdAt,finishedAt:new Date(Date.parse(r.createdAt)+1000+i).toISOString(),
  oraclePassed:true,durableClosed:true,oracleResultSha256:'a'.repeat(64),workerCredits:i+1,supervisorCredits:null,durationMs:1000+i,recoveries:0,recoveryCostIncluded:true,failureCauses:[]}));

test('freeze is write-once; revised assessment preserves original and drift is rejected before launch',async()=>fixture(async({root,spec,file})=>{
  const initial=await registerCheapPair(spec,file);
  const before=await readFile(file,'utf8');
  await assert.rejects(registerCheapPair(spec,file),/EEXIST/);
  assert((await verifyCheapPairInputs(await readRegistration(file))).inputsUnchanged);
  const revised=await registerCheapPair({...spec,features:{...features,context:1},revisionReason:'Read-only fixture inspection clarified context.'},path.join(root,'revised.json'),file);
  assert.equal(revised.parent.sha256,initial.sha256);assert.equal(revised.assessment.features.context,1);
  assert.equal(await readFile(file,'utf8'),before);
  await assert.rejects(registerCheapPair({...spec,revisionReason:'Changed order',armOrder:['coupled','bounded']},path.join(root,'wrong-order.json'),file),/arm order/);
  await writeFile(spec.paths.oracle,'changed oracle');
  await assert.rejects(verifyCheapPairInputs(initial),/input drift/);
  await assert.rejects(registerCheapPair({...spec,revisionReason:'Changed oracle'},path.join(root,'bad.json'),file),/frozen experiment inputs/);
}));
test('paired audit rejects contamination, pre-registration execution, absent arms and requested instead of observed identity',async()=>fixture(async({spec,file})=>{
  const record=await registerCheapPair(spec,file),actual=arms(record);
  assert.equal(compareCheapPair(record,{arms:actual}).oracleDiscordance,'concordant');
  for(const changes of [
    {observedModel:'future-model'}, {registrationSha256:'0'.repeat(64)}, {inputHashes:{}}, {client:'antigravity'},
    {startedAt:'2000-01-01T00:00:00.000Z'}, {supervisorCredits:undefined}, {oraclePassed:false,failureCauses:[]}, {recoveryCostIncluded:false},
  ])assert.throws(()=>compareCheapPair(record,{arms:[{...actual[0],...changes},actual[1]]}),/PROTOCOL/);
  assert.throws(()=>compareCheapPair(record,{arms:[actual[0]]}),/both actual arms/);
  assert.throws(()=>compareCheapPair(record,{arms:[actual[0],actual[0]]}),/each canonical arm/);
}));
test('unknown total cost cannot fabricate regret; infrastructure discordance is not model advantage',async()=>fixture(async({spec,file})=>{
  const record=await registerCheapPair(spec,file),actual=arms(record);
  const unobserved=compareCheapPair(record,{arms:actual});
  assert.deepEqual(unobserved.totalCredits,{bounded:null,coupled:null});assert.equal(unobserved.regret,null);
  const provider=compareCheapPair(record,{arms:[{...actual[0],oraclePassed:false,durableClosed:false,failureCauses:['provider']},actual[1]]});
  assert.equal(provider.oracleDiscordance,'coupled-only');assert.equal(provider.modelAttributionDeclared,false);assert.equal(provider.falseBounded.observed,true);
  const quotaUnobserved=compareCheapPair(record,{arms:[{...actual[0],observedModel:null,oraclePassed:null,durableClosed:false,failureCauses:['provider']},actual[1]]});
  assert.equal(quotaUnobserved.oracleDiscordance,'unobserved');
  assert.throws(()=>compareCheapPair(record,{arms:[{...actual[0],observedModel:null},actual[1]]}),/unobserved model/);
  const unknown=compareCheapPair(record,{arms:[{...actual[0],oraclePassed:null,durableClosed:false,failureCauses:['unknown']},actual[1]]});
  assert.equal(unknown.oracleDiscordance,'unobserved');assert.equal(unknown.falseBounded.observed,null);
  const full=compareCheapPair(record,{arms:actual.map(a=>({...a,supervisorCredits:1}))});
  assert.equal(full.strictDominance,'bounded');assert.equal(full.regret,false);
}));
