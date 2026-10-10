import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {listWorkers,listRuns} from '../dist/state.js';
export const scenarios=['engineering-bounded','engineering-coupled'];
export const capabilities=['repo-style','dry','functional','performance','security-owasp','solid','tdd'];
const check=String.raw`import assert from 'node:assert/strict';
import {selectRows} from '../src/policy.mjs';import {summarize} from '../src/service.mjs';
const rows=Object.freeze([{id:'2',tenant:'A',title:'Béta',status:'done'},{id:'1',tenant:'A',title:'Alpha',status:'pending'},{id:'3',tenant:'B',title:'Secret',status:'done'}].map(Object.freeze));
assert.deepEqual(selectRows(rows,{tenant:'A',query:'BETA',status:'done'}),[rows[0]]);
assert.deepEqual(selectRows(rows,{tenant:'A',query:'',status:'all'}),[rows[1],rows[0]]);
assert.deepEqual(selectRows(rows,{tenant:'A',query:'beta',status:'pending'}),[]);
for(const tenant of ['', ' ',null,undefined])assert.throws(()=>selectRows(rows,{tenant,query:'',status:'all'}),/INVALID_TENANT/);
for(const status of ['bogus',null])assert.throws(()=>selectRows(rows,{tenant:'A',query:'',status}),/INVALID_STATUS/);
let calls=0;const repository={async load(tenant){calls++;assert.equal(tenant,'A');return rows;}};
assert.deepEqual(await summarize(repository,{tenant:'A',query:'beta',status:'all'}),{total:1,pending:0,done:1,ids:['2']});assert.equal(calls,1);
assert.deepEqual(await summarize(repository,{tenant:'A',query:'no match',status:'all'}),{total:0,pending:0,done:0,ids:[]});assert.equal(calls,2);
await assert.rejects(summarize(repository,{tenant:' ',query:'',status:'all'}),/INVALID_TENANT/);assert.equal(calls,2);
const failure=Error('READ_FAILED');await assert.rejects(summarize({async load(){throw failure;}},{tenant:'A',query:'',status:'all'}),e=>e===failure);
// Counter-based performance acceptance is deterministic, not a laptop speed threshold.
const large=Object.freeze(Array.from({length:10000},(_,i)=>Object.freeze({id:String(i).padStart(5,'0'),tenant:i%2?'B':'A',title:'Alpha',status:i%3?'pending':'done'})));
let largeCalls=0;const result=await summarize({async load(){largeCalls++;return large;}},{tenant:'A',query:'alpha',status:'all'});
assert.equal(largeCalls,1);assert.equal(result.total,5000);assert.equal(result.pending+result.done,result.total);
assert.equal(JSON.stringify(rows),'[{"id":"2","tenant":"A","title":"Béta","status":"done"},{"id":"1","tenant":"A","title":"Alpha","status":"pending"},{"id":"3","tenant":"B","title":"Secret","status":"done"}]');
console.log('ENGINEERING_CHECK_OK');
`;
export async function prepare({scenario,put}){
 if(!scenarios.includes(scenario))throw Error('Unsupported engineering scenario');
 const variant=scenario.slice('engineering-'.length);
 await put('package.json',JSON.stringify({type:'module',scripts:{test:'node bench/engineering-check.mjs'}}));
 await put('src/normalize.mjs','// Repository convention: shared normalization lives here, errors are stable codes.\nexport const normalizeTitle = value => value.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();\n');
 await put('src/policy.mjs','export function selectRows(rows,options){return [...rows];}\n');
 await put('src/service.mjs','export async function summarize(repository,options){return {total:0,pending:0,done:0,ids:[]};}\n');
 await put('bench/engineering-check.mjs',check);
 await put('bench/spec.md','# Current policy\nselectRows(rows,{tenant,query,status}) validates nonblank string tenant (preserve valid value), status all|pending|done; query string uses existing normalizeTitle for case/accent insensitive title matching. Filter tenant exact before all other operations; never mutate input. Sort lexicographic id ascending. Errors INVALID_TENANT / INVALID_STATUS. summarize(repository,options) validates before I/O, awaits exactly one repository.load(tenant), reuses selectRows (single shared policy), returns {total,pending,done,ids}. Propagate original read exception. No dependencies, network, DB, installation or build. Explicit TDD: reproduce failing node bench/engineering-check.mjs once before source edit, then smallest fix, then same check. Keep exact test unchanged.\n');
 return {implementation:true,variant,requestedCheapVariant:variant,baselinePaths:['package.json','src'],owned:['src/policy.mjs','src/service.mjs'],immutable:['package.json','src/normalize.mjs','bench/engineering-check.mjs','bench/spec.md'],task:`Corrige los dos módulos provistos según bench/spec.md. TDD solicitado explícitamente: un fallo inicial documentado, cambio mínimo, mismo check exitoso. Reutiliza normalizeTitle y selectRows, sin duplicar política ni crear capas abstractas ajenas al caso. Usa búsqueda acotada de código, y debugging basado en reproducción sin hipótesis inventadas. En work_implement usa profile="cheap", parameters.cheapVariant="${variant}", parameters.cheapVariantReason="Controlled nonvisual engineering: shared policy, dependency injection, batch I/O, tenant isolation, explicit TDD and immutable input", parameters.capabilityMode="manual", parameters.capabilities=${JSON.stringify(capabilities)}. Aceptación: node bench/engineering-check.mjs pasa (10000filas y un solo load), solo cambian los dos módulos, error/inmutabilidad y tenant correctos. Validator confirma FINAL; work_publish. No Scout adicional para reconstruir contrato exacto, instalación/build/red/BD, commit/push ni cambios de oráculo.`};
}
export async function verify({repo,workspace,runGit,baseline,tasks,artifacts,extra}){
 let output,checkError;try{output=execFileSync(process.execPath,['bench/engineering-check.mjs'],{cwd:repo,encoding:'utf8',timeout:15000});}catch(e){checkError=String(e);}
 const sources=await Promise.all(extra.owned.map(p=>readFile(repo+'/'+p,'utf8')));
 const reuse=/normalizeTitle/.test(sources[0])&&/selectRows/.test(sources[1]);
 const changed=runGit(repo,'diff','--name-only',baseline).split('\n').filter(Boolean),untracked=runGit(repo,'ls-files','--others','--exclude-standard').split('\n').filter(Boolean);
 const scope=[...changed,...untracked].every(p=>extra.owned.includes(p));const immutable=extra.immutable.every(p=>!runGit(repo,'diff',baseline,'--',p));
 const workers=(await listWorkers(workspace)).filter(w=>w.role==='implementation'),runs=(await listRuns(workspace)).filter(r=>r.telemetry&&workers.some(w=>w.sessionId===r.sessionId));
 const model=extra.variant==='bounded'?'mai-code-1.1-flash':'gemini-3.8-flash';const selection=workers.length>0&&workers.every(w=>w.model===model&&w.cheapRouting?.requestedVariant===extra.variant)&&runs.length>0&&runs.every(r=>r.model===model);
 const processes=artifacts.filter(a=>a.kind==='PROCESS_RESULT'||a.kind==='COMMAND_OUTPUT');
 const checks=processes.filter(a=>JSON.stringify(a.metadata??{}).includes('engineering-check')||JSON.stringify(a.payload?.args??[]).includes('engineering-check'));
 const red=checks.some(a=>(a.payload.result?.exitCode??a.payload.exitCode)>0),green=checks.some(a=>(a.payload.result?.exitCode??a.payload.exitCode)===0);
 return {ok:!checkError&&scope&&immutable&&reuse&&selection&&tasks.some(t=>t.status==='completed'),variant:extra.variant,oracleVersion:'batch-policy-v1',output,checkError,scope,immutable,reuse,selection,tdd:{red,green,evidence:checks.map(a=>a.artifactId),orderingRequiresAudit:true},capabilityFunctionalChecks:{functional:'frozen input oracle',performance:'single batch load for10000rows',security:'tenant and validation before I/O oracle',solid:'injected repository success/failure oracle',dry:reuse?'shared policy observed':'not observed','repo-style':reuse?'existing normalization reused':'not observed',tdd:red&&green?'red/green receipts; ordering still audited':'not demonstrated'},limits:['Shared worker cost, no per-overlay double counting','Selection is not causal evidence that an overlay improved the model','Code-search/context/debug need their own tool/artifact evidence'],semanticReviewRequired:true};
}
