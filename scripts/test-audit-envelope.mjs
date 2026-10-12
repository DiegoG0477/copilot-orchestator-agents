import test from 'node:test';import assert from 'node:assert/strict';
import{mkdtemp,mkdir,writeFile}from'node:fs/promises';import os from'node:os';import path from'node:path';import{randomUUID}from'node:crypto';
import{auditInfrastructure,auditCandidateKey,checkAuditRequest,inspectAuditResponse,validAuditReceipt}from'../dist/balancer/audit-envelope.js';
import{initialStore,reserveRoute,readBalancerStore,mutateBalancer}from'../dist/balancer/state.js';
import{loadBalancerConfig}from'../dist/balancer/config.js';
import{routedOpenAdapterProvider}from'../dist/balancer/proxy.js';
import{evaluateCertification}from'../dist/balancer/certify.js';
const dir=await mkdtemp(path.join(os.tmpdir(),'audit-envelope-'));process.env.ORCHESTRATOR_BALANCER_DIR=dir;
await mkdir(path.join(dir,'secrets'),{mode:0o700});await writeFile(path.join(dir,'secrets/openadapter.key'),'fixture-gateway-only',{mode:0o600});
const e={version:1,routeProvider:'featherless',routeModel:'zai-org/GLM-5.2',maxRequestBytes:4096,maxResponseBytes:1024,maxOutputTokens:512,responseTimeoutMs:2000,probe:{requestBytes:8192,inputTokens:4000,outputTokens:10,passed:true,tailMarkerVerified:true,reference:'unit-fixture-not-production',sha256:'a'.repeat(64)}};
const model='0G-GLM-5.2';
const payload={model,messages:[{role:'user',content:'audit'}],max_tokens:512};
const content='AUDIT_JSON: {"findings":[],"reviewedFiles":["x.mjs"],"limitations":[]}';
const response=()=>({model,choices:[{index:0,message:{content},finish_reason:'stop'}],usage:{prompt_tokens:3,completion_tokens:1,total_tokens:4}});
const nativeFetch=globalThis.fetch;
async function setup(){
 const config=await loadBalancerConfig();config.mode='HYBRID';const s=initialStore(config);
 const c={providerId:'openadapter',modelId:model,infrastructure:auditInfrastructure(e),family:'glm',role:'auditor',variant:'configured',availability:'available',certification:'FULL',evidenceRefs:['unit-fixture'],auditEnvelope:e,capabilities:{tools:false,vision:false,contextMax:null},functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null,fallback:{providerId:'github',modelId:'grok-4.7',level:'FULL'}};s.state.candidates.push(c);
 await writeFile(path.join(dir,'balancer-state.json'),JSON.stringify(s));
 const request={taskId:'fixture',laneId:randomUUID(),role:'auditor',variant:'configured',riskClass:'medium',dataClass:'public',predictedNextPromptTokens:20,requires:{tools:false},purpose:'benchmark',attempt:1,recoveryCount:0,modelChanges:0,providerChanges:0,allowedAuditCandidates:[auditCandidateKey(c)]};
 const reserved=await reserveRoute(request,'owner');assert(reserved.lease,reserved.decision.reason);
 const provider=await routedOpenAdapterProvider(reserved.lease),token=await provider.bearerTokenProvider();
 return {...reserved,call:body=>nativeFetch(provider.baseUrl+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)})};
}
async function scenario(body,reply){
 let calls=0;globalThis.fetch=async(url,options)=>{if(url==='https://api.openadapter.in/v1/chat/completions'){calls++;assert.equal(options.headers.Authorization,'Bearer fixture-gateway-only');return reply();}return nativeFetch(url,options);};
 try{const f=await setup(),r=await f.call(body),text=await r.text();const again=await f.call(payload);await again.text();const s=await readBalancerStore();return {status:r.status,text,calls,again:again.status,receipts:s.state.auditWireReceipts??[],f};}finally{globalThis.fetch=nativeFetch;}
}
const headers=()=>({'Content-Type':'application/json','x-route-provider':e.routeProvider,'x-route-model':e.routeModel});
test('Actual proxy admits exactly one complete route-bound response and persists receipt before content',async()=>{
 const r=await scenario(payload,()=>new Response(JSON.stringify(response()),{headers:headers()}));assert.equal(r.status,200);assert(r.text.includes(content.replaceAll('"','\\"')));assert.equal(r.calls,1);assert.equal(r.again,400);assert(validAuditReceipt(r.receipts,r.f.lease.laneId,r.f.lease.fencingToken,r.f.lease.decisionId));
 assert.equal(validAuditReceipt(r.receipts,r.f.lease.laneId,r.f.lease.fencingToken+1,r.f.lease.decisionId),null);
});
test('A bearer token from a replaced auditor lease cannot dispatch against its successor',async()=>{
 const f=await setup();await mutateBalancer(s=>{s.state.lanes[f.lease.laneId].fencingToken++;});
 const response=await f.call(payload);assert.equal(response.status,400);assert.match(await response.text(),/AUDIT_WIRE_FENCE_MISMATCH/);
 const state=await readBalancerStore();assert.equal(state.state.wireConcurrency??0,0);assert.equal(state.state.auditWireReceipts?.length??0,0);
});
test('Wrong or missing route, invalid model, missing usage and truncation never forward model content',async()=>{
 for(const kind of ['wrong-route','missing-route','model','usage','finish','oversize']){
  const r=await scenario(payload,()=>{const h=headers(),b=response();if(kind==='wrong-route')h['x-route-provider']='Z.AI';if(kind==='missing-route')delete h['x-route-model'];if(kind==='model')b.model='other-model';if(kind==='usage')delete b.usage;if(kind==='finish')b.choices[0].finish_reason='length';if(kind==='oversize')b.choices[0].message.content='UNTRUSTED'.repeat(1000);return new Response(JSON.stringify(b),{headers:h});});
  assert.equal(r.status,400,kind);assert(!r.text.includes('findings'),kind);assert.equal(r.calls,1,kind);assert.equal(r.again,400);assert.equal(r.receipts[0].accepted,false,kind);
  if(kind==='wrong-route')assert.equal(r.receipts[0].usage.total_tokens,4);
 }
});
test('Oversize, tool, vision and unbounded output requests are rejected before any Gateway call and retire that lease',async()=>{
 for(const body of [{...payload,messages:[{role:'user',content:'x'.repeat(5000)}]},{...payload,tools:[{type:'function'}]},{...payload,messages:[{role:'user',content:[{type:'image_url',image_url:{url:'data:secret'}}]}]},{...payload,max_tokens:undefined},{...payload,max_tokens:513}]){
  const r=await scenario(body,()=>{throw Error('UPSTREAM_MUST_NOT_BE_CALLED');});assert.equal(r.status,400);assert.equal(r.calls,0);assert.equal(r.again,400);assert.equal(r.receipts[0].accepted,false);
 }
});
test('Streaming complete stop accepted, malformed later chunk fails instead of leaking early text',()=>{
 const valid='data: '+JSON.stringify({model,choices:[{index:0,delta:{content:'answer'},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({model,choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:3,completion_tokens:1,total_tokens:4}})+'\n\ndata: [DONE]\n\n';
 assert.equal(inspectAuditResponse(Buffer.from(valid),true,e,model).total_tokens,4);
 assert.throws(()=>inspectAuditResponse(Buffer.from(valid+'data: broken\n'),true,e,model),/AUDIT_RESPONSE_INVALID/);
 assert.throws(()=>inspectAuditResponse(Buffer.from(valid+'data: '+JSON.stringify({choices:[{index:0,delta:{content:'late'}}]})+'\n'),true,e,model),/AUDIT_RESPONSE_AFTER_FINISH/);
 const multiple=response();multiple.choices.push(multiple.choices[0]);assert.throws(()=>inspectAuditResponse(Buffer.from(JSON.stringify(multiple)),false,e,model),/AUDIT_RESPONSE_MULTIPLE_CHOICES/);
 assert.throws(()=>checkAuditRequest(Buffer.from(JSON.stringify({...payload,n:2})),e,model),/CAPABILITY_DENIED/);
});
test('Certification cannot pool routes, omit probe, claim critical or omit fixed-case coverage',()=>{
 const evidence={providerId:'openadapter',modelId:model,infrastructure:auditInfrastructure(e),role:'auditor',variant:'configured',incumbentModelId:'grok-4.7',evidenceRefs:['unit'],auditEnvelope:e,routeCases:{required:Array.from({length:20},(_,i)=>String(i)),accepted:Array.from({length:20},(_,i)=>String(i)),attempts:20},acceptances:20,firstPass:1,withinTwo:1,contractFailureRate:0,p95Ms:100,acceptanceP50Ms:50,incumbent:{firstPass:1,withinTwo:1,p95Ms:100,acceptanceP50Ms:50},auditor:{recall:1,falsePositiveRate:0,incumbentRecall:1,incumbentFalsePositiveRate:0,seededDefects:10}};
 return loadBalancerConfig().then(config=>{assert(evaluateCertification(evidence,config).eligible);for(const patch of [{auditEnvelope:undefined},{infrastructure:'gateway-pool'},{variant:'critical'},{routeCases:undefined},{routeCases:{...evidence.routeCases,accepted:['0']}}])assert(!evaluateCertification({...evidence,...patch},config).eligible);});
});
