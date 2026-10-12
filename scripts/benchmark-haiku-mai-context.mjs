#!/usr/bin/env node
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {execFileSync} from 'node:child_process';import {randomUUID,createHash} from 'node:crypto';import assert from 'node:assert/strict';
import {defineTool} from '@github/copilot-sdk';import * as z from 'zod/v4';
import {createOrchestratorCopilotClient} from '../dist/copilot-runtime.js';
import {launchContext} from '../dist/balancer/launch-context.js';
import {readBalancerStore} from '../dist/balancer/state.js';
import {ensureSprint,createTask,upsertWorker} from '../dist/state.js';
import {ensureShadow,stageShadow,shadowFingerprint} from '../dist/shadow.js';
import {runReproducer} from './lib/audit-reproducer.mjs';
if(!process.argv.includes('--live'))throw Error('Explicit --live required');
const root=await mkdtemp(path.join(os.tmpdir(),'haiku-mai-context-')),repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);await mkdir(workspace);
process.env.ORCHESTRATOR_BALANCER_DIR=path.join(root,'balancer');process.env.ORCHESTRATOR_CONTEXT_ROOT=root;process.env.ORCHESTRATOR_BENCHMARK='1';
await mkdir(process.env.ORCHESTRATOR_BALANCER_DIR);await writeFile(path.join(process.env.ORCHESTRATOR_BALANCER_DIR,'balancer.json'),JSON.stringify({mode:'FALLBACK',observedQuotas:{enabled:false}}));
const git=args=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
git(['init','-q']);await writeFile(path.join(repo,'value.mjs'),"export const sentinel='preserve-74913';\nexport function price(n){return n||10}\nexport function cents(s){return Math.trunc(Number(s)*100)}\n");git(['add','.']);git(['-c','user.name=Benchmark','-c','user.email=benchmark@localhost','commit','-qm','baseline']);
await ensureSprint({workspace,title:'Haiku MAI context continuity',projectKey:'context'});
const task=await createTask({workspace,repo,title:'Preserve task across context rollover',goal:'price defaults only undefined; cents rounds; preserve sentinel',acceptanceCriteria:['price(0)=0','cents(0.29)=29','sentinel preserved'],objectiveKey:'context-'+randomUUID()});
const sourceId='context-haiku-'+randomUUID(),targetId='context-mai-'+randomUUID();
const source=await ensureShadow(workspace,repo,task.id,sourceId,'implementation',1);
const worker={sessionId:sourceId,taskId:task.id,repo,role:'implementation',profile:'cheap',model:'claude-haiku-5.5',cheapRouting:{policyVersion:'benchmark',requestedVariant:'bounded',resolvedModel:'claude-haiku-5.5',basis:'explicit_variant',reason:'Two localized exact contracts with independent oracle'},maxAiCredits:30,status:'completed',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};await upsertWorker(workspace,worker);
const usage=[],events=[],report={root,startedAt:new Date().toISOString(),taskId:task.id,sourceId,targetId,usage,events,scope:'Real routed sessions plus exact shadow/checkpoint primitives. No claim of public work_implement E2E or hard cap within active tool loops.'};
const persist=()=>writeFile(path.join(root,'report.json'),JSON.stringify(report,null,2));
function toolsFor(shadow){return [defineTool('write_candidate',{description:'Replace value.mjs only with complete valid JavaScript satisfying the requested change. Preserve all other exports.',parameters:z.object({source:z.string()}),handler:async({source:body})=>{await writeFile(path.join(shadow.root,'value.mjs'),body);return 'Saved value.mjs';}})];}
const {client}=createOrchestratorCopilotClient();let session,next;
const context=()=>({workspace,taskId:task.id,operation:'spawn_worker',profile:'cheap',variant:'bounded',predictedNextPromptTokens:5000});
const config=(id,shadow)=>({sessionId:id,model:'claude-haiku-5.5',tools:toolsFor(shadow),availableTools:['write_candidate'],sessionLimits:{maxAiCredits:30},systemMessage:{mode:'replace',content:'Complete only the requested phase. Use write_candidate only when explicitly asked to edit. Do not call other tools. Keep final answer short.'},onPermissionRequest:async()=>({kind:'approve-once'})});
function attach(s){for(const name of ['tool.execution_start','tool.execution_complete'])s.on(name,e=>events.push({at:new Date().toISOString(),sessionId:s.sessionId,type:name,data:e.data}));s.on('assistant.usage',e=>usage.push({sessionId:s.sessionId,...e.data}));s.on('session.usage_info',e=>events.push({at:new Date().toISOString(),sessionId:s.sessionId,type:'context',data:e.data}));}
const measure=async s=>(await s.rpc.metadata.contextInfo({promptTokenLimit:0,outputTokenLimit:0})).contextInfo;
try{
 await client.start();session=await launchContext.run(context(),()=>client.createSession(config(sourceId,source)));attach(session);
 assert.equal((await readBalancerStore()).state.lanes[sourceId].modelId,'claude-haiku-5.5');
 const first=await session.sendAndWait({prompt:'Phase1: fix only price so it returns10 only for undefined, preserving zero. Use write_candidate. Leave cents unchanged for the next phase. Current source:\n'+await readFile(path.join(source.root,'value.mjs'),'utf8')},180000);
 report.firstResponse=first?.data?.content;report.firstContext=await measure(session);
 assert((await runReproducer((await readFile(path.join(source.root,'value.mjs'),'utf8')).replace(/\bexport\s+function/g,'function'),"assert.equal(sut.price(0),0);assert.equal(sut.price(undefined),10);assert.equal(sut.sentinel,'preserve-74913');")).passed);
 // Actual accumulated session history. Records are synthetic billing-contract evidence.
 report.growth=[];
 for(let step=0;step<4;step++){
  const current=await measure(session);
  if(current.totalTokens>=73000)break;
  const chars=Math.max(0,(85000-current.totalTokens-12000-600)*3);
  const count=Math.min(2300,Math.floor(chars/90));
  if(count<5)break;
  const records=Array.from({length:count},(_,i)=>`record ${String(i).padStart(5,'0')}: account=A; balance=10; expected_status=ready; version=1.`).join('\n');
  const growthPrompt='Phase2 read-only: retain phase1 edits. Synthetic transaction log supplies workload context for pending cents conversion. Check first and last record; reply CONTEXT_REVIEWED plus their numbers. Do not edit or call tools.\n'+records;
  const response=(await session.sendAndWait({prompt:growthPrompt},240000))?.data?.content;
  report.growth.push({step,rows:count,promptBytes:Buffer.byteLength(growthPrompt),promptSha256:createHash('sha256').update(growthPrompt).digest('hex'),response,context:await measure(session)});await persist();
 }
 report.grownContext=await measure(session);await persist();
 const before=usage.length;
 // Resume a fresh SDK handle: prove metadata refresh after disconnection, not an in-memory counter.
 await session.disconnect();session=await client.resumeSession(sourceId,config(sourceId,source));attach(session);report.resumedContext=await measure(session);
 let blocked;
 try{await session.sendAndWait({prompt:'Phase3: now fix cents, preserving price and sentinel. Review the following acceptance examples before editing: '+Array.from({length:120},(_,i)=>`cents('${i}.29') must equal ${i*100+29}; preserve all existing exports.`).join('\n')},180000);}catch(e){blocked=e;}
 assert.equal(blocked?.name,'ContextBoundaryError');assert.equal(blocked.boundary.reason,'CONTEXT_ROLLOVER_REQUIRED');assert.equal(usage.length,before);
 report.boundary=blocked.boundary;report.blockedDispatchUsageEvents=usage.length-before;
 const afterBlock=await readBalancerStore();assert.equal(afterBlock.state.lanes[sourceId].active,false);assert.equal(afterBlock.state.laneFailures?.[sourceId],undefined);
 const checkpoint=await stageShadow(workspace,source);report.checkpoint=checkpoint;
 const target=await ensureShadow(workspace,repo,task.id,targetId,'implementation',1,{root:source.root,artifactId:checkpoint.artifactId});
 report.sourceHash=await shadowFingerprint(source.root);report.targetHashBefore=await shadowFingerprint(target.root);assert.equal(report.sourceHash,report.targetHashBefore);
 next=await launchContext.run({...context(),sourceSessionId:sourceId},()=>client.createSession(config(targetId,target)));attach(next);
 const routed=await readBalancerStore();const lease=routed.state.lanes[targetId];assert.equal(lease.modelId,'mai-code-1.1-flash');assert.equal(routed.state.lanes[sourceId].successorLaneId,targetId);
 report.routingDecision=routed.decisions.find(d=>d.id===lease.decisionId);
 report.finalResponse=(await next.sendAndWait({prompt:'Continue SAME task after exact checkpoint rollover. Phase1 price fix is already correct: preserve it and sentinel. Phase3: fix cents(s) to return nearest integer Number(s)*100 for nonnegative strings with two decimal digits, including0.29. Use write_candidate once; do not redesign. Current candidate:\n'+await readFile(path.join(target.root,'value.mjs'),'utf8')},180000))?.data?.content;
 report.finalSource=await readFile(path.join(target.root,'value.mjs'),'utf8');
 report.oracle=await runReproducer(report.finalSource.replace(/\bexport\s+function/g,'function'),"assert.equal(sut.price(0),0);assert.equal(sut.price(undefined),10);assert.equal(sut.cents('0.29'),29);assert.equal(sut.cents('1.01'),101);assert.equal(sut.sentinel,'preserve-74913');");assert(report.oracle.passed);
 assert.equal(await shadowFingerprint(source.root),report.sourceHash);report.targetHashAfter=await shadowFingerprint(target.root);report.passed=true;
}catch(e){report.passed=false;report.error={name:e.name,message:e.message,stack:e.stack};process.exitCode=1;}
finally{await session?.disconnect().catch(()=>{});await next?.disconnect().catch(()=>{});await client.stop().catch(()=>{});report.finishedAt=new Date().toISOString();report.credits=usage.reduce((n,u)=>n+(u.copilotUsage?.totalNanoAiu??0),0)/1e9;report.requests=usage.length;await persist();console.log(JSON.stringify({root,passed:report.passed,error:report.error,grownContext:report.grownContext,boundary:report.boundary,requests:report.requests,credits:report.credits}));}
