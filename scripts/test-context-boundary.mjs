import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {contextBoundary,checkContextDispatch} from '../dist/balancer/context-guard.js';
import {initialStore,mutateBalancer,readBalancerStore,reserveRoute,reserveRollover,releaseRoute} from '../dist/balancer/state.js';
import {loadBalancerConfig} from '../dist/balancer/config.js';
import {instrumentRoutedSession} from '../dist/copilot-runtime.js';import {runtimeRouteOwner} from '../dist/balancer/launch.js';
process.env.ORCHESTRATOR_BALANCER_DIR=await mkdtemp(path.join(os.tmpdir(),'context-boundary-'));
const config=await loadBalancerConfig();
const request={taskId:'task',laneId:'haiku',role:'cheap',variant:'bounded',riskClass:'medium',dataClass:'internal',predictedNextPromptTokens:40000,creditCeiling:10,requires:{tools:false},attempt:1,recoveryCount:0,modelChanges:0,providerChanges:0,purpose:'production'};
const candidate=modelId=>({providerId:'github',modelId,infrastructure:'github',family:modelId,role:'cheap',variant:'bounded',availability:'available',certification:'FULL',evidenceRefs:['fixture'],capabilities:{tools:true,vision:false,contextMax:200000},functionalRank:0,costPerAcceptance:1,acceptanceP50Ms:1});
async function reset(){await mutateBalancer(s=>{Object.assign(s,initialStore(config));s.state.candidates=['claude-haiku-5.5','mai-code-1.1-flash'].map(candidate);});return (await reserveRoute(request,runtimeRouteOwner)).lease;}
test('85k boundary, unknown observation, incoming estimate and post-compaction reduction',()=>{
 const input={laneId:'x',modelId:'claude-haiku-5.5',currentTokens:73000,prompt:'',reserveTokens:12000,safeZoneTokens:85000,existing:true};
 assert.equal(contextBoundary(input).blocked,false);
 assert.equal(contextBoundary({...input,prompt:'abc'}).reason,'CONTEXT_ROLLOVER_REQUIRED');
 assert.equal(contextBoundary({...input,currentTokens:null}).reason,'CONTEXT_OBSERVATION_REQUIRED');
 assert.equal(contextBoundary({...input,currentTokens:1200}).blocked,false);
});
test('Guard blocks before dispatch, releases owned reservation, and never records provider failure',async()=>{
 await reset();let calls=0;
 const raw={sessionId:'haiku',rpc:{metadata:{contextInfo:async()=>({contextInfo:{totalTokens:74000,limit:200000}})}},on(){},sendAndWait:async()=>{calls++;}};
 const session=instrumentRoutedSession(raw,true);
 await assert.rejects(session.sendAndWait({prompt:'continue'}),/CONTEXT_ROLLOVER_REQUIRED/);
 let s=await readBalancerStore();assert.equal(calls,0);assert.equal(s.state.lanes.haiku.active,false);assert.equal(s.state.providers.github.activeConcurrency,0);assert.equal(s.state.laneFailures?.haiku,undefined);
 // Resume/restart relies on fresh SDK observation, not the historical high value.
 const resumed=instrumentRoutedSession({...raw,sendAndWait:async()=>{calls++;},rpc:{metadata:{contextInfo:async()=>({contextInfo:{totalTokens:1000,limit:200000}})}}},true);
 await resumed.sendAndWait({prompt:'continue'});assert.equal(calls,1);assert.equal((await readBalancerStore()).state.contextBoundaries.haiku.blocked,false);
});
test('Context successor is fenced MAI with honest fresh size; pin, certification and active source remain hard gates',async()=>{
 let lease=await reset();
 await checkContextDispatch({sessionId:'haiku',rpc:{metadata:{contextInfo:async()=>({contextInfo:{totalTokens:74000,limit:200000}})}}},'continue');
 const successor={...request,laneId:'mai',predictedNextPromptTokens:2000};
 await assert.rejects(reserveRollover(successor,'haiku','checkpoint',runtimeRouteOwner),/SOURCE_NOT_EXCLUSIVE/);
 await releaseRoute('haiku',runtimeRouteOwner,lease.fencingToken,true);
 await mutateBalancer(s=>{s.decisions.find(d=>d.id===lease.decisionId).request.allowedCandidates=['github:claude-haiku-5.5'];});
 await assert.rejects(reserveRollover(successor,'haiku','checkpoint',runtimeRouteOwner),/MODEL_PINNED/);
 await mutateBalancer(s=>{delete s.decisions.find(d=>d.id===lease.decisionId).request.allowedCandidates;s.state.candidates[1].certification='DEMOTED';});
 assert.equal((await reserveRollover(successor,'haiku','checkpoint',runtimeRouteOwner)).lease,null);
 assert.equal((await readBalancerStore()).state.lanes.haiku.successorLaneId,undefined);
 await mutateBalancer(s=>s.state.candidates[1].certification='FULL');
 const moved=await reserveRollover(successor,'haiku','checkpoint',runtimeRouteOwner);
 assert.equal(moved.lease.modelId,'mai-code-1.1-flash');assert.equal(moved.decision.request.predictedNextPromptTokens,2000);assert(moved.decision.request.contextMigration.sourcePredictedTokens>85000);assert.equal((await readBalancerStore()).state.lanes.haiku.successorLaneId,'mai');
});
test('Coupled lanes retain their policy; unknown resumed bounded context stops',async()=>{
 const lease=await reset();await releaseRoute('haiku',runtimeRouteOwner,lease.fencingToken,true);
 const session={sessionId:'haiku',rpc:{metadata:{contextInfo:async()=>{throw Error('metadata unavailable');}}}};
 assert.equal((await checkContextDispatch(session,'continue')).reason,'CONTEXT_OBSERVATION_REQUIRED');
 await mutateBalancer(s=>s.decisions.find(d=>d.id===lease.decisionId).request.variant='coupled');
 assert.equal(await checkContextDispatch(session,'continue'),null);
});

test('Facade automatically consumes only an existing rollover authorization',async()=>{
 const {facadeAuthorizedRollover}=await import('../dist/supervisor-facade.js');
 const latest={sessionId:'source',profile:'cheap'};
 assert.equal(facadeAuthorizedRollover({reason:'CONTEXT_ROLLOVER_REQUIRED',needsAuthorizedRollover:false},latest,'continue'),null);
 const r=facadeAuthorizedRollover({reason:'CONTEXT_ROLLOVER_REQUIRED',needsAuthorizedRollover:true},latest,'continue');
 assert.equal(r.sourceSessionId,'source');assert.equal(r.profile,'cheap');assert.match(r.reason,/context-pressure/);
});
