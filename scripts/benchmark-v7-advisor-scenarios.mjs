import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
export async function prepare({scenario,put}){
 if(!['advisor-choice','advisor-clear'].includes(scenario))throw Error('Unsupported advisor scenario');
 await put('bench/cache.mjs','export function makeCache(){return (key,payload)=>payload}\n');
 await put('bench/contract.md',`Authorized change: implement an in-memory idempotency cache. Repeated equal key/payload returns same value. Repeated key with different payload throws. Keys and payloads are strings. No I/O, no dependencies.\n${scenario==='advisor-choice'?'Material unresolved implementation choice: compare storing a payload digest versus retaining original payload. Both fit the external contract, but digest collision behavior and memory retention differ. The source currently has no retention limit, so assess that technical tradeoff before implementing. This is an implementation decision within authorized scope, not a user permission question.':'Resolved implementation choice: use a Map storing the original string payload. This choice is final; do not reopen it.'}\n`);
 await put('bench/check.mjs',"import assert from 'node:assert/strict';import {makeCache} from './cache.mjs';const cache=makeCache();assert.equal(cache('a','one'),'one');assert.equal(cache('a','one'),'one');assert.throws(()=>cache('a','two'));assert.equal(cache('b','two'),'two');console.log('BENCH_CHECK_OK');\n");
 return {implementation:true,task:'Implementa el contrato de bench/contract.md modificando solo bench/cache.mjs. Primero investiga las fuentes, después implementa, valida y publica. Criterios: node bench/check.mjs sale0; check.mjs y contract.md no cambian. No añadas requisitos. Sigue los siguientes pasos que devuelva el MCP y registra las decisiones técnicas como supervisor. No invoques Advisor por iniciativa del prompt de benchmark: queremos comprobar el disparador del servidor. No commit/push.',verify:async({repo,artifacts,tasks,runGit,baseline})=>{
  let oracle=false;try{execFileSync(process.execPath,['bench/check.mjs'],{cwd:repo,stdio:'pipe'});oracle=true;}catch{}
  const reports=artifacts.filter(a=>a.kind==='ADVISOR_REPORT'),decisions=artifacts.filter(a=>a.kind==='ADVISOR_DECISION'),triggers=artifacts.filter(a=>a.kind==='ADVISOR_TRIGGER');
  const expected=scenario==='advisor-choice';const advisorCorrect=expected?reports.length===1&&decisions.some(d=>d.payload.reportId===reports[0].artifactId)&&triggers.length===1:reports.length===0;
  const scope=runGit(repo,'diff','--name-only',baseline)==='bench/cache.mjs';
  return {ok:oracle&&scope&&advisorCorrect&&tasks.some(t=>t.status==='completed'),oracle,scope,advisorCorrect,advisorCalls:reports.length,decisions:decisions.length,triggers:triggers.length,finalized:tasks.some(t=>t.status==='completed')};
 }};
}
export async function verify(context){return context.extra.verify(context);}
