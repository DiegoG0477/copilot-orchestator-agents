import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {publicBenchmark} from './lib/public-mcp-benchmark.mjs';
import {listRuns} from '../dist/state.js';
import {listArtifacts} from '../dist/artifacts.js';
const root=process.argv[2];const implementationOnly=process.argv.includes('--implementation-only'),publishOnly=process.argv.includes('--publish-only');const previous=JSON.parse(await readFile(root+'/report.json','utf8'));
const m=await publicBenchmark({root,repo:root+'/repo',client:previous.client});let ctx;const result={startedAt:new Date().toISOString(),recoveryOf:'root-only PLAN was correctly blocked; expand group before implementation'};
try{
ctx=(await m.call('work_begin',{client:previous.client,resumeTaskId:'TASK-001',repo:root+'/repo'})).workContext;
async function step(name,args){const value=await m.finish(ctx,await m.call(name,{...ctx,...args}));console.log(JSON.stringify({name,value}));if(value.blocked||value.boundedAbort)throw Error(JSON.stringify(value));return value;}
if(!publishOnly){
result.group=implementationOnly?JSON.parse(await readFile(root+'/recovery-report.json','utf8')).group:await step('work_investigate',{mode:'planner',plannerPhase:'next_group',instruction:'Expand the next planned group into executable slices for value.mjs only. Preserve the exact Advisor resolution and EVID binding already recorded in root PLAN. Use bounded cheap implementation followed by FINAL node check.mjs.'});
result.implementation=await step('work_implement',{profile:'cheap',instruction:'Implement the executable planned slice in value.mjs: only undefined defaults to10, preserve zero and null. Do not change tests or contract.',parameters:{planSliceKey:result.group.plan?.slices.find(s=>s.allowedPaths.length)?.key,cheapVariant:'bounded',cheapVariantReason:'Bounded exact contract in one pure function'}});
}else result.materialization=await m.expand(ctx,await m.call('work_publish',ctx));
result.validation=await step('work_validate',{instruction:'Run node check.mjs and verify only value.mjs changed. Give FINAL validation of the current candidate.',parameters:{finalValidation:true}});
result.publication=await step('work_publish',{});if(!result.publication.finalized)throw Error('NOT_FINALIZED');execFileSync(process.execPath,['check.mjs'],{cwd:root+'/repo'});
result.advisors=await listArtifacts(ctx.workspace,'ADVISOR_REPORT',ctx.taskId);if(result.advisors.length)throw Error('REDUNDANT_ADVISOR');result.passed=true;
}catch(error){result.error=String(error.stack);result.passed=false;}finally{if(ctx)result.runs=await listRuns(ctx.workspace);result.finishedAt=new Date().toISOString();await writeFile(root+(publishOnly?'/final-recovery-report.json':implementationOnly?'/publication-recovery-report.json':'/recovery-report.json'),JSON.stringify(result,null,2));await m.close();}
