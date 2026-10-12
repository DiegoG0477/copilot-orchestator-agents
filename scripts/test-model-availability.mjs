import test from 'node:test';import assert from 'node:assert/strict';
import {copilotAccountScope,candidateAvailabilityAdmitted,routeAvailabilityAdmitted} from '../dist/balancer/availability.js';
const account={isAuthenticated:true,login:'User',host:'https://github.com',authType:'gh-cli'};const scope=copilotAccountScope(account);
const candidate={providerId:'github',modelId:'gemini-3.8-flash',role:'auditor',variant:'auditor_cheap',availability:'unknown',catalogObservation:'omitted',certification:'FULL',admissionKind:'comparative_certified',certificationReceipt:{evidenceSha256:'fixture'},omissionAdmissionScope:scope,lastSuccessfulCallAt:0};
test('certified configured omission remains routable after idle, without asserting availability',()=>{
 assert(candidateAvailabilityAdmitted(candidate,scope));assert.equal(candidate.availability,'unknown');
 assert(routeAvailabilityAdmitted(candidate,{copilotAccountScope:scope,allowedCandidates:['github:gemini-3.8-flash']}));
 assert(!routeAvailabilityAdmitted(candidate,{copilotAccountScope:scope}));
 for(const patch of [{runtimeDeniedAt:Date.now()},{availability:'unavailable'},{catalogObservation:'denied'},{certification:'DEMOTED'},{certification:'SHADOW'},{certificationReceipt:undefined},{admissionKind:'selected_incumbent'},{variant:'critical'},{providerId:'openadapter'}])assert(!candidateAvailabilityAdmitted({...candidate,...patch},scope),JSON.stringify(patch));
});
test('account, host and authentication-source changes cannot reuse omitted-model admission',()=>{
 for(const patch of [{login:'Other'},{host:'https://enterprise.example'},{authType:'env'},{isAuthenticated:false},{login:undefined},{host:undefined}]){
 const changed=copilotAccountScope({...account,...patch});assert.notEqual(changed,scope);assert(!candidateAvailabilityAdmitted(candidate,changed));assert(!candidateAvailabilityAdmitted({...candidate,availability:'available'},changed));
 }
 assert.equal(scope,copilotAccountScope({...account,login:'user'}));assert.equal(copilotAccountScope(null),undefined);
});
test('omitted-model enrollment rejects stale, wrong-identity and unrequested probes before any runtime starts',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');const {enrollCopilot}=await import('../dist/balancer/enroll.js');
 const directory=await mkdtemp(join(tmpdir(),'omitted-enrollment-')),prior=process.env.ORCHESTRATOR_MODELS_CONFIG;process.env.ORCHESTRATOR_MODELS_CONFIG=join(directory,'models.json');
 try{
 await writeFile(process.env.ORCHESTRATOR_MODELS_CONFIG,JSON.stringify({discovery:{catalog:[]}}));
 const smokeEvidencePath=join(directory,'proof.json'),input={modelId:'gemini-3.8-flash',role:'auditor',variant:'auditor_cheap',allowOmittedModel:true,smokeEvidencePath};
 const probe={id:input.modelId,status:'verified',toolCalls:1,nonceMatched:true,observedModels:[input.modelId],capturedAt:new Date().toISOString()};
 for(const patch of [{capturedAt:new Date(Date.now()-300001).toISOString()},{observedModels:['grok-4.7']},{observedModels:[]},{toolCalls:0},{nonceMatched:false}]){
 await writeFile(smokeEvidencePath,JSON.stringify({provider:'github',modelId:input.modelId,passed:true,accountScope:scope,probe:{...probe,...patch}}));await assert.rejects(enrollCopilot(input),/FRESH_EXACT_MODEL_CANARY_REQUIRED/);
 }
 await writeFile(smokeEvidencePath,JSON.stringify({provider:'github',modelId:input.modelId,passed:true,accountScope:scope,probe}));await assert.rejects(enrollCopilot({...input,allowOmittedModel:false}),/FRESH_EXACT_MODEL_CANARY_REQUIRED/);
 await writeFile(process.env.ORCHESTRATOR_MODELS_CONFIG,JSON.stringify({discovery:{catalog:[{id:input.modelId,policy:{state:'disabled'}}]}}));await assert.rejects(enrollCopilot(input),/MODEL_EXPLICITLY_DENIED/);
 }finally{if(prior===undefined)delete process.env.ORCHESTRATOR_MODELS_CONFIG;else process.env.ORCHESTRATOR_MODELS_CONFIG=prior;await rm(directory,{recursive:true,force:true});}
});

test('runtime catalog denial survives later omission and recent success observations',async()=>{
 const {observeFailure}=await import('../dist/balancer/breakers.js');const {initialStore}=await import('../dist/balancer/state.js');const {loadBalancerConfig}=await import('../dist/balancer/config.js');
 const config=await loadBalancerConfig(),state=initialStore(config).state;state.candidates=[{...candidate}];observeFailure(state,'github',candidate.modelId,{status:403},12345,config);
 const denied=state.candidates[0];assert.equal(denied.runtimeDeniedAt,12345);assert(!candidateAvailabilityAdmitted({...denied,availability:'unknown',catalogObservation:'omitted'},scope));assert(!candidateAvailabilityAdmitted({...denied,availability:'available',lastSuccessfulCallAt:Date.now()},scope));
});

test('exact SDK model admission rejection is recognized without persisting its message',async()=>{
 const {observedModelDenial}=await import('../dist/balancer/telemetry.js');const model='gemini-3.8-flash';
 assert(observedModelDenial(Error('Model "'+model+'" is not available'),model));assert(observedModelDenial(Error('Request session.create failed with message: Model "'+model+'" is not available'),model));
 assert(!observedModelDenial(Error('Model "grok-4.7" is not available'),model));assert(!observedModelDenial(Error('timeout'),model));
});
