#!/usr/bin/env node
// Explicit operator command. Uses provider capacity; never runs during npm test/install.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {defineTool} from '@github/copilot-sdk';
import {createOrchestratorCopilotClient} from '../dist/copilot-runtime.js';
import {openAdapterCredential,openAdapterSessionProvider} from '../dist/balancer/provider.js';
import {balancerDirectory} from '../dist/balancer/config.js';
import {startBenchmarkMeter} from './lib/openadapter-benchmark-meter.mjs';
const [model]=process.argv.slice(2);
if(!model){console.error('Usage: node scripts/smoke-openadapter-live.mjs EXACT_CATALOG_MODEL_ID');process.exit(2);}
const providers=JSON.parse(await readFile(path.join(balancerDirectory(),'providers.json'),'utf8'));
const catalogModel=providers.openadapter?.catalog.find(m=>m.modelId===model);
if(!catalogModel)throw Error('MODEL_NOT_DISCOVERED');
if(catalogModel.usableOnPlan!==true)throw Error('PLAN_ACCESS_UNVERIFIED_OR_DENIED');
const meter=await startBenchmarkMeter({key:await openAdapterCredential(),directory:balancerDirectory(),purpose:'byok_protocol_benchmark'});
const {client,runtime}=createOrchestratorCopilotClient(),nonce=randomUUID(),sessionId='byok-smoke-'+randomUUID();
const toolCalls=[],streamed=[];
const tool=defineTool('benchmark_read',{description:'Return a fixed read-only sentinel.',parameters:{type:'object',properties:{},additionalProperties:false},handler:async()=>{toolCalls.push(Date.now());return nonce;}});
const config=id=>({sessionId:id,model,provider:{...openAdapterSessionProvider(),baseUrl:meter.baseUrl,bearerTokenProvider:async()=>meter.token},streaming:true,systemMessage:{mode:'replace',content:'Synthetic read-only protocol test. Follow the requested tool call count exactly. Output a single raw JSON object, never markdown fences or explanatory text. Do not claim tool results without executing the requested tool.'},tools:[tool],availableTools:['benchmark_read'],sessionLimits:{maxAiCredits:30},onPermissionRequest:async()=>({kind:'reject'}),hooks:{onPreToolUse:async i=>({permissionDecision:i.toolName==='benchmark_read'?'allow':'deny'})}});
let phase='startup';
let session,report={purpose:'benchmark',provider:'openadapter',modelId:model,infrastructure:providers.openadapter.catalog.find(m=>m.modelId===model).infrastructure,observedAt:new Date().toISOString(),sdk:'1.0.19',runtimeVersion:runtime.version,tools:false,streaming:false,resume:false,rollover:false,allowedModels:'unknown',certification:'UNTESTED'};
try{
 await client.start();phase='tools';session=await client.createSession(config(sessionId));
 session.on('assistant.message_delta',e=>streamed.push(e));
 const first=await session.sendAndWait({prompt:'Call benchmark_read once. Return only JSON {"sentinel":"the exact returned value"}.'},60000);
 report.tools=toolCalls.length===1&&JSON.parse(first.data.content).sentinel===nonce;
 report.streaming=streamed.length>0;
 phase='resume';await session.disconnect();session=await client.resumeSession(sessionId,config(sessionId));
 const resumed=await session.sendAndWait({prompt:'Without tools, repeat the previously returned sentinel as JSON {"sentinel":"value"}.'},60000);
 report.resume=JSON.parse(resumed.data.content).sentinel===nonce;
 phase='rollover';await session.disconnect();session=await client.createSession(config('byok-rollover-'+randomUUID()));
 const rolled=await session.sendAndWait({prompt:`Continuation checkpoint: sentinel=${nonce}. No tools. Return only JSON {"sentinel":"value"}.`},60000);
 report.rollover=JSON.parse(rolled.data.content).sentinel===nonce;
 // Configuration enforcement alone is not proof of the served wire model.
 report.allowedModels='exact_id_configured_served_identity_requires_provider_evidence';
 report.passed=report.tools&&report.streaming&&report.resume&&report.rollover;
}catch(error){report.passed=false;report.failedPhase=phase;report.errorType=error?.name??'Error';report.failureDetail=String(error?.message??error).replace(/(?:sk-|Bearer\s+)\S+/gi,'[REDACTED]').slice(0,500);report.failureClass=typeof error?.status==='number'?`http_${error.status}`:'runtime_or_contract';process.exitCode=1;}
finally{
 if(session)await session.disconnect().catch(()=>{});await client.stop().catch(()=>{});
 await meter.close();report.measurement={runId:meter.runId,ledger:meter.ledger,requests:meter.rows.length,requestsWithUsage:meter.rows.filter(r=>r.usage).length,usage:meter.rows.map(r=>({requestId:r.requestId,phase:r.purpose,status:r.httpStatus,usage:r.usage}))};
 const dir=path.join(balancerDirectory(),'evidence');await mkdir(dir,{recursive:true,mode:0o700});
 const file=path.join(dir,`byok-${randomUUID()}.json`);await writeFile(file,JSON.stringify(report,null,2)+'\n',{mode:0o600});
 console.log(JSON.stringify({evidence:file,...report},null,2));
}
