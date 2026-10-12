import assert from 'node:assert/strict';import {test} from 'node:test';
import {probeModel,canaryVerified,missingProbeTargets} from './model-canary.mjs';
import {buildModelConfiguration} from './model-policy.mjs';
import {MODEL_PRESETS} from './model-presets.mjs';
import {exactModelConfiguration,workerSessionConfiguration} from '../dist/copilot-runtime.js';
function client(mode='valid'){return {createSession:async config=>{let on;return {on:(event,fn)=>{on=fn},sendAndWait:async({prompt})=>{if(mode==='timeout')throw Error('timeout');const nonce=prompt.split(': ')[1];if(mode!=='no-tool')await config.tools[0].handler({nonce});if(mode!=='no-usage')on({data:{model:mode==='fallback'?'claude-sonnet-5':config.model,copilotUsage:{totalNanoAiu:1000}}});return {data:{content:mode==='wrong-nonce'?'wrong':nonce}}},abort:async()=>{},disconnect:async()=>{}}}};}
for(const mode of ['valid','timeout','no-tool','no-usage','fallback','wrong-nonce'])test('model canary '+mode,async()=>{const p=await probeModel(client(mode),'gemini-3.8-flash');assert.equal(canaryVerified(p),mode==='valid');});
test('verified absence is eligible, explicit catalog denial and exclusions win',async()=>{
 const probe=await probeModel(client(),'gemini-3.8-flash');
 const models=[...new Set(Object.values(MODEL_PRESETS.standard_pro.candidates).flat())].filter(x=>!x.startsWith('gemini-')&&x!=='claude-haiku-5.5').map(id=>({id}));
 const base={models,env:{ORCHESTRATOR_MODEL_PRESET:'standard_pro'},probes:[probe]};
 assert.equal(buildModelConfiguration(base).profiles.cheap.model,probe.id);
 assert.equal(buildModelConfiguration({...base,models:[...models,{id:probe.id,available:false}]}).profiles.cheap.model,'mai-code-1.1-flash');
 assert.equal(buildModelConfiguration({...base,previous:{excludedModels:[probe.id]}}).profiles.cheap.model,'mai-code-1.1-flash');
 assert.equal(buildModelConfiguration({...base,probes:[{...probe,observedModels:['claude-sonnet-5']}]}).profiles.cheap.model,'mai-code-1.1-flash');
 const config=exactModelConfiguration({model:probe.id,allowedModels:[probe.id,'other']});assert.deepEqual(config.allowedModels,[probe.id]);assert.throws(()=>exactModelConfiguration({model:probe.id,allowedModels:['other']}),/MODEL_POLICY_CONFLICT/);
});

test('worker create/resume configurations exclude recursive MCP without losing scoped exclusions',()=>{
 const result=workerSessionConfiguration({model:'gemini-3.8-flash',disabledMcpServers:['custom-disabled']});
 assert.deepEqual(result.allowedModels,['gemini-3.8-flash']);
 for(const name of ['copilot-workers','github-mcp-server','githubiq','custom-disabled'])assert(result.disabledMcpServers.includes(name));
 assert(workerSessionConfiguration({}).disabledMcpServers.includes('copilot-workers'));
});

test('reinstall preserves configured Gemini on omission without promoting historical proofs to current availability',async()=>{
 const probe=await probeModel(client(),'gemini-3.8-flash');
 const models=[...new Set(Object.values(MODEL_PRESETS.standard_pro_plus.candidates).flat())].filter(id=>!id.startsWith('gemini-')&&id!=='claude-haiku-5.5').map(id=>({id}));
 const env={ORCHESTRATOR_MODEL_PRESET:'standard_pro_plus'},previous=buildModelConfiguration({models,env,probes:[probe]});
 const before=JSON.stringify(previous);
 assert.equal(previous.cheapVariants.coupled.model,probe.id);assert.equal(previous.profiles.deep.model,'claude-sonnet-5.5');
 assert.throws(()=>buildModelConfiguration({models,env,previous}),/MODEL_CATALOG_OMISSION/);
 assert.equal(JSON.stringify(previous),before,'no prior bytes/state mutated');
 assert.throws(()=>buildModelConfiguration({models,env,previous,probes:[{...probe,observedModels:['wrong-model']}]}),/MODEL_CATALOG_OMISSION/);
 const fresh=buildModelConfiguration({models,env,previous,probes:[probe]});assert.equal(fresh.cheapVariants.coupled.model,probe.id);assert.deepEqual(fresh.profiles.cheap,previous.profiles.cheap);
 const listed=buildModelConfiguration({models:[...models,{id:probe.id}],env,previous});assert.equal(listed.cheapVariants.coupled.model,probe.id);
 for(const extra of [{models:[...models,{id:probe.id,available:false}]},{previous:{...previous,excludedModels:[probe.id]}}]){
  const denied=buildModelConfiguration({models,env,previous,...extra,probes:[probe]});
  assert(!denied.cheapVariants.coupled);assert.equal(denied.profiles.cheap.model,'mai-code-1.1-flash');
  assert(!buildModelConfiguration({models,env,previous:denied}).cheapVariants.coupled,'historical positive cannot revive denied/excluded availability');
 }
});

test('missing probes cover retained coupled Gemini even when cheap MAI is listed',()=>{
 const input={models:[{id:'mai-code-1.1-flash'}],candidates:['mai-code-1.1-flash'],previous:{profiles:{cheap:{model:'mai-code-1.1-flash'}},cheapVariants:{coupled:{model:'gemini-3.8-flash',source:'preset'}}}};
 assert.deepEqual(missingProbeTargets(input),['gemini-3.8-flash']);
 assert.deepEqual(missingProbeTargets({...input,excluded:new Set(['gemini-3.8-flash'])}),[]);
 assert.deepEqual(missingProbeTargets({...input,models:[...input.models,{id:'gemini-3.8-flash',available:false}]}),[]);
});
test('missing probes deduplicate retained models and cover both Gemini versions',()=>{
 assert.deepEqual(missingProbeTargets({models:[],candidates:['gemini-3.8-flash','gemini-3.7-flash'],previous:{profiles:{cheap:{model:'gemini-3.8-flash'}},cheapVariants:{coupled:{model:'gemini-3.7-flash'}}}}),['gemini-3.8-flash','gemini-3.7-flash']);
});
