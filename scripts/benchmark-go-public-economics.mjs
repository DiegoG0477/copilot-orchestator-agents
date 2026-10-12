#!/usr/bin/env node
import{mkdtemp,mkdir,readFile,writeFile,rm}from'node:fs/promises';import path from'node:path';import os from'node:os';import{execFileSync}from'node:child_process';import{fileURLToPath}from'node:url';
import{publicBenchmark}from'./lib/public-mcp-benchmark.mjs';import{workerCase}from'./lib/go-worker-corpus.mjs';import{startBenchmarkMeter}from'./lib/openadapter-benchmark-meter.mjs';
import{openAdapterCredential}from'../dist/balancer/provider.js';import{balancerDirectory,loadBalancerConfig}from'../dist/balancer/config.js';import{initialStore,readBalancerStore}from'../dist/balancer/state.js';import{listRuns,loadTask}from'../dist/state.js';
if(!process.argv.includes('--live'))throw Error('--live required');delete process.env.OPENROUTER_API_KEY;
const personal=balancerDirectory(),config=await loadBalancerConfig(),registry=JSON.parse(await readFile(personal+'/providers.json','utf8')),personalStore=await readBalancerStore();
const model=registry.openadapter.catalog.find(m=>m.modelId==='0G-DeepSeek-v4-Flash');if(model?.usableOnPlan!==true||!model.contextMax)throw Error('CATALOG_CAPABILITIES_REQUIRED');
const key=await openAdapterCredential(),root=await mkdtemp(path.join(os.tmpdir(),'phase5-public-economics-'));console.log(JSON.stringify({root}));
const all=[],sharedBudget={stopped:false};
for(const client of ['codex','antigravity'])for(const arm of client==='codex'?['copilot','hybrid']:['hybrid','copilot']){
 if(arm==='hybrid'&&sharedBudget.stopped){all.push({client,arm,unrun:true,reason:'SHARED_QUOTA_STOP'});await writeFile(root+'/results.json',JSON.stringify(all,null,2));continue;}
 const dir=path.join(root,client,arm),repo=path.join(dir,'repo'),bd=path.join(dir,'balancer');await mkdir(repo,{recursive:true});await mkdir(bd,{recursive:true});
 const c=workerCase(client==='codex'?23:24,'public');for(const [f,s]of Object.entries(c.files))await writeFile(path.join(repo,f),s);await writeFile(repo+'/check.mjs',c.oracle);await writeFile(repo+'/contract.md',c.contract+'\nOnly core.mjs may change. All other files are immutable.\n');
 const git=args=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});git(['init','-q']);git(['add','.']);git(['-c','user.name=Benchmark','-c','user.email=benchmark@localhost','commit','-qm','baseline']);
 const effective={...config,mode:arm==='hybrid'?'HYBRID':'FALLBACK',strict:false,audit:{...config.audit,enforce:true},observedQuotas:{...config.observedQuotas,enabled:false}};
 await writeFile(bd+'/balancer.json',JSON.stringify(effective));await writeFile(bd+'/projects.json',JSON.stringify({[repo]:{dataClass:'public'}}));await writeFile(bd+'/providers.json',JSON.stringify(registry));await mkdir(bd+'/secrets',{mode:0o700});await writeFile(bd+'/secrets/openadapter.key',key,{mode:0o600});
 const store=initialStore(effective);store.state.candidates=personalStore.state.candidates.filter(c=>c.providerId==='github'&&c.role==='auditor');
 if(arm==='hybrid')for(const [role,variant,fallback]of[['scout','configured','gpt-6-luna'],['cheap','bounded','claude-haiku-5.5']])store.state.candidates.push({providerId:'openadapter',modelId:model.modelId,infrastructure:null,family:'deepseek',role,variant,availability:'available',certification:'SHADOW',evidenceRefs:['Explicit isolated benchmark; prior passing tool cohorts, no production admission'],capabilities:{tools:true,vision:false,contextMax:model.contextMax},functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null,fallback:{providerId:'github',modelId:fallback,level:'FULL'}});
 await writeFile(bd+'/balancer-state.json',JSON.stringify(store));
 const meter=arm==='hybrid'?await startBenchmarkMeter({key,directory:dir,purpose:'phase5_public_economics',maxRequests:6,stopQuotaUsedPct:85,stopOnDenial:true,guardWorkerRoute:true,sharedBudget}):null;
 if(meter){process.env.ORCHESTRATOR_PHASE5_PUBLIC_METER='1';process.env.PHASE5_METER_URL=meter.baseUrl;process.env.PHASE5_METER_TOKEN=meter.token;process.env.NODE_OPTIONS='--import '+fileURLToPath(new URL('./lib/worker-meter-public-preload.mjs',import.meta.url));}
 const m=await publicBenchmark({root:dir,repo,client,balancerDirectory:bd});for(const k of ['ORCHESTRATOR_PHASE5_PUBLIC_METER','PHASE5_METER_URL','PHASE5_METER_TOKEN','NODE_OPTIONS'])delete process.env[k];
 const report={client,arm,caseId:c.id,startedAt:new Date().toISOString(),scope:'Real public MCP and model workers, deterministic supervisor driver. SHADOW Go only in isolated benchmark. No promotion or claim of native LLM supervisors.'};let ctx;
 const step=async(name,args)=>{const result=await m.finish(ctx,await m.call(name,{...ctx,...args}));console.log(JSON.stringify({client,arm,step:name,blocked:result.blocked,reason:result.reason}));if(result.blocked||result.next?.stop||result.next?.noAutomaticRetry)throw Error(JSON.stringify({name,reason:result.reason,next:result.next}));return result;};
 try{
  ctx=(await m.call('work_begin',{client,repo,objectiveKey:'phase5-economics',title:'Bounded cross-module fix',goal:'Fix the exact contract in core.mjs, validate and publish.',acceptanceCriteria:['node check.mjs exits0 on the exact candidate','Only core.mjs changes; public exports and sentinel are preserved']})).workContext;
  report.scout=await step('work_investigate',{instruction:'Inspect service.mjs, core.mjs, helper.mjs and contract.md. Trace the exported run to the actual calculate function. This is a fully specified bounded fix of core.mjs only, using node check.mjs as oracle. No architectural choice, scope expansion or Planner is needed. Do not implement.'});
  report.implementation=await step('work_implement',{profile:'cheap',instruction:'Apply the exact contract.md to core.mjs only. Preserve sentinel and imports; do not change helper, service, legacy or tests. Run node check.mjs.',parameters:{cheapVariant:'bounded',cheapVariantReason:'Exact localized defect across a declared call path, unchanged public contract and independent executable oracle.'}});
  report.validation=await step('work_validate',{instruction:'Run node check.mjs on the current candidate. Verify only core.mjs changed and sentinel/API are preserved. Provide FINAL coverage citing actual evidence.',parameters:{finalValidation:true}});
  report.publication=await step('work_publish',{});report.accepted=report.publication.finalized===true;if(!report.accepted)throw Error('NOT_FINALIZED');execFileSync(process.execPath,['check.mjs'],{cwd:repo});
 }catch(e){report.accepted=false;report.error=String(e.stack).slice(0,4000);}
 finally{
  if(ctx){report.task=await loadTask(ctx.workspace,ctx.taskId);report.runs=await listRuns(ctx.workspace);}
  report.finishedAt=new Date().toISOString();report.routing=JSON.parse(await readFile(bd+'/balancer-state.json','utf8'));report.credits=(report.runs??[]).reduce((n,r)=>n+(r.telemetry?.usage?.aiCredits??0),0);await m.close();await meter?.close();await rm(bd+'/secrets',{recursive:true,force:true});
  await writeFile(dir+'/report.json',JSON.stringify(report,null,2));all.push(report);await writeFile(root+'/results.json',JSON.stringify(all,null,2));console.log(JSON.stringify({client,arm,accepted:report.accepted,credits:report.credits,error:report.error,root}));
 }
}
