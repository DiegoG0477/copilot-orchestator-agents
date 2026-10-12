import {execFileSync} from 'node:child_process';import {readFile} from 'node:fs/promises';import path from 'node:path';
import {prepareBalancerFixture} from './lib/v7-balancer-fixture.mjs';
export async function prepare({scenario,repo,dir,put}){
 const mode=scenario==='route-hybrid'?'HYBRID':scenario==='route-fallback'?'FALLBACK':null;if(!mode)throw Error('Unknown routing scenario');
 await put('bench/total.mjs','export function total(items){return items.reduce((sum,x)=>sum+x.price*(x.qty||1),0)}\n');
 await put('bench/check.mjs',"import assert from 'node:assert/strict';import {total} from './total.mjs';assert.equal(total([{price:9,qty:0},{price:3,qty:2},{price:4}]),10);assert.equal(total([]),0);console.log('BENCH_CHECK_OK');\n");
 const balancerDirectory=await prepareBalancerFixture(path.join(dir,'balancer'),repo,mode);
 return {implementation:true,balancerDirectory,task:`Corrige solo bench/total.mjs: qty=0 debe respetarse, qty ausente equivale a1. Los números son finitos y no negativos; no añadas requisitos. Investiga el código, implementa con cheap bounded, valida y publica. Criterios: node bench/check.mjs termina con0; check.mjs no cambia. Consulta work_balancer_status para registrar el modo ${mode}, sin modificarlo. Esta fixture tiene candidatos SHADOW solo para benchmark: no promociones modelos ni modifiques configuración. No commit/push.`,verify:async({repo,tasks,artifacts,runGit,baseline})=>{
  let oracle=false;try{execFileSync(process.execPath,['bench/check.mjs'],{cwd:repo,stdio:'pipe'});oracle=true;}catch{}
  const store=JSON.parse(await readFile(path.join(balancerDirectory,'balancer-state.json'),'utf8'));
  const selections=store.decisions.filter(d=>d.selected).map(d=>({role:d.request.role,provider:d.selected.providerId,model:d.selected.modelId,certification:d.selected.certification,purpose:d.request.purpose,rejected:d.rejectedCandidates}));
  const expected=mode==='HYBRID'?'openadapter':'github';const workers=selections.filter(s=>['scout','cheap','validator'].includes(s.role));
  const routed=workers.length>0&&workers.every(s=>s.purpose==='benchmark')&&(mode==='FALLBACK'?workers.every(s=>s.provider==='github'):workers.some(s=>s.provider==='openadapter')&&workers.every(s=>s.provider==='openadapter'||s.rejected.some(c=>c.providerId==='openadapter'&&['GO_TASK_CALL_CAP','CONCURRENCY_CAP','PROVIDER_BLOCKED_UNTIL','CIRCUIT_OPEN'].includes(c.reason))));
  return {ok:oracle&&routed&&tasks.some(t=>t.status==='completed')&&runGit(repo,'diff','--name-only',baseline)==='bench/total.mjs',oracle,routed,mode,selections,finalized:tasks.some(t=>t.status==='completed'),goRequests:store.state.wireCallsByLease??{}};
 }};
}
export async function verify(context){return context.extra.verify(context);}
