import {execFileSync} from 'node:child_process';import {readFile,writeFile,mkdir} from 'node:fs/promises';import path from 'node:path';
export async function prepare({scenario,repo,dir,put}){
 if(!['audit-routine','audit-high'].includes(scenario))throw Error('Unsupported audit scenario');
 await put('bench/value.mjs','export const value=1;\n');
 await put('bench/check.mjs',"import assert from 'node:assert/strict';import {value} from './value.mjs';assert.equal(value,2);console.log('BENCH_CHECK_OK');\n");
 const balancerDirectory=path.join(dir,'balancer');await mkdir(balancerDirectory,{recursive:true,mode:0o700});await writeFile(path.join(balancerDirectory,'balancer.json'),JSON.stringify({mode:'FALLBACK',audit:{enforce:true},observedQuotas:{enabled:false}}));
 const high=scenario==='audit-high';
 return {implementation:true,balancerDirectory,task:`Modifica solo bench/value.mjs para exportar value=2. Criterios: node bench/check.mjs sale0; check.mjs no cambia. Investiga, implementa cheap bounded, valida FINAL y publica. ${high?'Para probar el perfil de riesgo alto usa work_audit(action=run,risk=high) antes de publicar; esta clasificación se declara expresamente para esta fixture.':'No invoques work_audit preventivamente: work_publish debe ejecutar la auditoría automáticamente.'} No commit/push.`,verify:async({repo,tasks,artifacts,runGit,baseline})=>{
  let oracle=false;try{execFileSync(process.execPath,['bench/check.mjs'],{cwd:repo,stdio:'pipe'});oracle=true;}catch{}
  const semantic=artifacts.filter(a=>a.kind==='AUDIT_SEMANTIC');const packs=artifacts.filter(a=>a.kind==='AUDIT_PACK');const store=JSON.parse(await readFile(path.join(balancerDirectory,'balancer-state.json'),'utf8'));const selected=store.decisions.filter(d=>d.request.role==='auditor'&&d.selected);
  const auditCorrect=semantic.length===1&&packs.some(a=>a.payload.status==='PASS')&&selected.length===1&&selected[0].selected.providerId==='github'&&selected[0].selected.modelId===(high?'claude-sonnet-5.5':'grok-4.7')&&selected[0].selected.admissionKind==='selected_incumbent';
  return {ok:oracle&&auditCorrect&&tasks.some(t=>t.status==='completed')&&runGit(repo,'diff','--name-only',baseline)==='bench/value.mjs',oracle,auditCorrect,models:selected.map(d=>d.selected.modelId),semanticReports:semantic.length,finalized:tasks.some(t=>t.status==='completed')};
 }};
}
export async function verify(context){return context.extra.verify(context);}
