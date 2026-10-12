import {readFile,writeFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {publicBenchmark} from './lib/public-mcp-benchmark.mjs';
import {listWorkers,listRuns,loadTask} from '../dist/state.js';import {listArtifacts} from '../dist/artifacts.js';import {loadShadow,shadowFingerprint} from '../dist/shadow.js';
if(!process.argv.includes('--live'))throw Error('--live required');
const client=process.argv.find(x=>x.startsWith('--client='))?.split('=')[1]??'codex';
const root=path.join(os.homedir(),'.cache/copilot-orchestrator/benchmarks/v7-closure-20261012','rollover-'+client);
const request=JSON.parse(await readFile(path.join(root,'authorization-request.json')));const grant=JSON.parse(await readFile(path.join(root,'authorization-granted.json')));
assert(grant.authorized.rolloverAuthorization.enabled);
const m=await publicBenchmark(request),report={startedAt:new Date().toISOString(),client,scope:'Public MCP driver using client identity; real workers, automatic Facade rollover. Pressure comes from a large next instruction, not fabricated metadata. Earlier SDK cohort covers accumulated context.'};let ctx;
async function step(name,args){const r=await m.finish(ctx,await m.call(name,{...ctx,...args}));console.log(JSON.stringify({step:name,blocked:r.blocked,reason:r.reason,sessionId:r.sessionId,automaticRollover:r.automaticRollover}));return r;}
try{
 // This is transport recovery of the same authorized task, never another objective.
 ctx=(await m.call('work_begin',{client,repo:request.repo,resumeTaskId:request.ctx.taskId})).workContext;
 report.investigation=await step('work_investigate',{instruction:'Inspect value.mjs and check.mjs. This exact task has two fixed phases: price default must preserve zero; cents rounds Number(s)*100; sentinel unchanged. No unresolved technical choice. Classify bounded cheap. Do not implement.'});assert(!report.investigation.blocked);
 report.first=await step('work_implement',{profile:'cheap',instruction:'Phase1 only: fix price so only undefined defaults to10; preserve0. Keep cents and sentinel unchanged for phase2. Edit only value.mjs. Do not run the combined final check yet; cents is intentionally deferred.',parameters:{cheapVariant:'bounded',cheapVariantReason:'Two exact localized transformations with independent check.mjs; phased context continuity benchmark'}});assert(!report.first.blocked,JSON.stringify(report.first));
 const source=(await listWorkers(ctx.workspace)).filter(w=>w.taskId===ctx.taskId&&w.role==='implementation').at(-1);assert.equal(source.model,'claude-haiku-5.5');report.source=source.sessionId;
 const shadow=await loadShadow(ctx.workspace,source.sessionId);report.sourceHash=await shadowFingerprint(shadow.root);
 execFileSync(process.execPath,['--input-type=module','-e',"import assert from 'node:assert/strict';import{price,sentinel}from'./value.mjs';assert.equal(price(0),0);assert.equal(price(undefined),10);assert.equal(sentinel,'preserve-74913')"],{cwd:shadow.root});
 const records=Array.from({length:3100},(_,i)=>`record ${i.toString().padStart(5,'0')}: account=A; balance=10; expected_status=ready; version=1.`).join('\n');
 report.pressureBytes=Buffer.byteLength(records);
 report.second=await step('work_implement',{instruction:'Phase2: fix cents(s) to round Number(s)*100. Preserve price and sentinel. Edit only value.mjs. The following synthetic input logs are read-only context for this same task; no new requirements, files or tools. Complete the exact cents fix and then return.\n'+records});
 assert.equal(report.second.automaticRollover,true,JSON.stringify(report.second).slice(0,1600));
 const target=(await listWorkers(ctx.workspace)).filter(w=>w.taskId===ctx.taskId&&w.role==='implementation'&&w.sessionId!==source.sessionId).at(-1);assert.equal(target.model,'mai-code-1.1-flash');report.target=target.sessionId;
 assert.equal(await shadowFingerprint(shadow.root),report.sourceHash);
 report.validation=await step('work_validate',{instruction:'Execute node check.mjs against this exact candidate and verify check.mjs is unchanged. FINAL coverage for both durable criteria. Cite actual executed evidence artifact IDs, never invented IDs.',parameters:{finalValidation:true}});assert(!report.validation.blocked,JSON.stringify(report.validation).slice(0,1500));
 report.publication=await step('work_publish',{summary:'Public Haiku to MAI rollover preserved phase1 and completed phase2, independently verified.'});assert(report.publication.finalized,JSON.stringify(report.publication).slice(0,2000));
 execFileSync(process.execPath,['check.mjs'],{cwd:request.repo});report.passed=true;
}catch(e){report.passed=false;report.error=String(e.stack);process.exitCode=1;}
finally{if(ctx){report.task=await loadTask(ctx.workspace,ctx.taskId);report.runs=await listRuns(ctx.workspace);report.artifacts=(await listArtifacts(ctx.workspace,undefined,ctx.taskId)).filter(a=>['ADVISOR_REPORT','AUDIT_SEMANTIC','SHADOW_PATCH','SHADOW_VALIDATION','WORK_IMPLEMENT_RESULT'].includes(a.kind));}report.finishedAt=new Date().toISOString();await writeFile(path.join(root,'report.json'),JSON.stringify(report,null,2));await m.close();console.log(JSON.stringify({root,passed:report.passed,error:report.error?.slice(0,1000)}));}
