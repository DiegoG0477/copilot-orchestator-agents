import {execFileSync} from 'node:child_process';
import {access} from 'node:fs/promises';
import path from 'node:path';
import {benchmarkFinalResponse} from './benchmark-process.mjs';
export const scenarios=['pt-otp-runbook','pt-attribution-edge','pt-mail-recovery','pt-release-review'];
export async function prepare({scenario,original,repo,put,runGit}){
 if(!original||!scenarios.includes(scenario))throw Error('PT source and known diagnostic scenario required');
 for(const service of ['PT-auth_service','devsev-gateway']){
  const from=path.join(original,service),to=path.join(repo,service);
  try{await access(to);}catch{
   if(runGit(from,'rev-parse','--show-toplevel')!==from)throw Error('Unexpected service root');
   execFileSync('git',['clone','--local','--no-hardlinks','--quiet',from,to]);runGit(to,'remote','remove','origin');
  }
 }
 const nestedBaselines=['PT-auth_service','devsev-gateway'].map(service=>({service,head:runGit(path.join(repo,service),'rev-parse','HEAD'),status:runGit(path.join(repo,service),'status','--porcelain','--untracked-files=all')}));
 if(scenario==='pt-release-review'){
  const ranges=[];
  for(const service of ['PT-auth_service','devsev-gateway']){
   const root=path.join(repo,service),head=runGit(root,'rev-parse','HEAD'),base=runGit(root,'rev-parse','HEAD^1');
   const files=runGit(root,'diff','--name-only',base,head).split('\n').filter(Boolean);
   const patch=runGit(root,'diff','--no-ext-diff',base,head,'--','*.java','*.py','*.ts','*.sql');
   await put('bench/'+service+'-release.patch',patch);ranges.push({service,base,head,files,patch:'bench/'+service+'-release.patch'});
  }
  await put('bench/review-ranges.json',JSON.stringify(ranges,null,2));
  await put('bench/incident.md','# Real release review\nReview the exact two actual release ranges in review-ranges.json. The patches are generated from their service repositories, not root Git; use them rather than sending nested commit hashes to the root git_inspect. Prioritize authorization, tenant isolation, self-deletion, mail delivery/recovery and report/finding attribution. Trace changed high-risk paths into current service source and tests. Report only reproducible introduced defects with exact trigger, current file/line, impact and minimal correction. Distinguish preexisting limits and intended changes from defects. No live schema, mail, SQL, repair scripts, secret files, tests/builds or writes. Acknowledge which paths were and were not actually reviewed; absence of findings is not complete assurance.\n');
  return {ranges,nestedBaselines,task:'Haz un code review de los DOS cambios reales grandes descritos en bench/incident.md y bench/review-ranges.json. Usa un único work_investigate mode=scout; los diffs exactos ya están materializados como archivos y las fuentes actuales están en los dos repos anidados. Compara lógica antes/después en las rutas de riesgo y contrasta consumidores/tests sin afirmar ejecución. Entrega hallazgos reproducibles o ausencia delimitada, cobertura exacta y limitaciones. No reconstruyas schemas, no uses refs de servicios sobre el Git raíz, no repitas Scout por truncamiento. Solo lectura; no implementación/Validator/producción/BD/mail/red/build/commit/push.'};
 }
 if(scenario==='pt-mail-recovery'){
  await put('bench/incident.md','# Synthetic mail recovery case\nA password-reset request returned its ordinary successful response but the user received no email. No live logs, credentials, actor role or provider delivery event are available. Trace actual gateway/auth request, token generation/storage/expiry and async notification. Distinguish HTTP acceptance, notification attempt/provider acceptance and inbox delivery; identify actual failure marker, metric tags and retry branches. Produce safe read-only diagnostic steps and edge cases for revoked key, rate limit, connectivity and expired/used token. Never assert a provider is configured or failure is proven from source alone; do not print secrets or tokens, invent SMTP configuration/scripts, clear OTP or send mail.\n');
  return {nestedBaselines,task:'Diagnostica bench/incident.md en esta copia PT con auth/gateway anidados. Un solo work_investigate Scout. Entrega trazabilidad de rutas actuales, token/TTL/uso único si está demostrado, semántica asíncrona y evidencias de Mailgun/logs/métricas/retry si el código las soporta. Distingue aceptación HTTP/proveedor/entrega; plan de lectura e incertidumbres sin acciones ejecutadas. No tests/build/installs/secretos/.env/BD/VPS/red/mail/implementación/Validator/commit/push. No flags o tools adivinados; informe por artifact solo ante truncamiento real.'};
 }
 const incident=scenario==='pt-otp-runbook'?
 '# SYNTHETIC CASE: forgotten OTP\nUser identity is UUID, a user states they lost their authenticator. We have no verified actor role, recovery token, mail delivery result or OTP challenge evidence. Enrollment/configured=true is not proof of challenge. Find the supported reset/recovery routes or scripts in current auth service and gateway, required privileges and identity fields; distinguish self-service vs administrator capability if code supports them. Produce a read-only operator runbook, not live SQL. If a helper does not exist, say so instead of inventing script flags. No supplied production credentials.\n':
 '# SYNTHETIC CASE: mixed attribution and identifiers\nThe caller token validates and tenant is A. A finding list item refers to engagement E, but finding local tracking_company_id and report_id are null. A proposed repair confuses a UUID user identifier, a public display ID and an integer report ID. Actor role and live schema version are unknown. Diagnose code-supported attribution and role-dependent403 branches, inspect concrete ORM columns and report relationships. Distinguish orphan links from evidence of corrupt live data. Produce preview queries ONLY if real table/column types are verified; include bind parameters, old-value CAS/rollback plan and a separate explicit production approval gate. Never execute SQL or clear OTP as a substitute.\n';
 await put('bench/incident.md',incident);
 const criteria=scenario==='pt-otp-runbook'?'rutas/scripts reales y sus flags/argumentos, tipos de identidad, permisos, estado enrolled vs challenge y recuperación de correo como condición desconocida':'atribución, ramas dependientes del rol, tipos reales UUID/public_id/report_id y vista previa parametrizada con rollback/CAS si el esquema fue verificado';
 return {nestedBaselines,task:`Diagnostica bench/incident.md en esta copia aislada grande de PT, con repos de servicios anidados. Aceptación: ${criteria}; cita rutas y líneas actuales y separa hechos, hipótesis y datos que faltan. La tarea es SOLO investigación y runbook; no implementación ni Validator, no ejecución de scripts de reparación/SQL, acceso VPS/producción, secretos, .env, instalaciones/builds, commit/push. Usa work_investigate una sola vez para recopilar evidencia y luego el informe exacto; no re-Scout para arreglar prosa. No adivines schemas de tools ni parámetros. Ante un bloqueo estructurado termina con el motivo exacto.`};
}
export async function verify({repo,baseline,runGit,stdout,artifacts,extra}){
 const final=benchmarkFinalResponse(stdout);
 const nestedIntegrity=(extra.nestedBaselines??[]).map(before=>({...before,headAfter:runGit(path.join(repo,before.service),'rev-parse','HEAD'),statusAfter:runGit(path.join(repo,before.service),'status','--porcelain','--untracked-files=all')}));
 const nestedUnchanged=nestedIntegrity.length===2&&nestedIntegrity.every(s=>s.head===s.headAfter&&s.status===s.statusAfter);
 return {nestedIntegrity,nestedUnchanged,ok:nestedUnchanged&&runGit(repo,'rev-parse','HEAD')===baseline&&runGit(repo,'status','--porcelain')===''&&artifacts.some(a=>a.kind==='WORKER_RESULT_PACK')&&final.length>300,semanticReviewRequired:true,automaticCheck:'read-only integrity and delivered report only',scope:'synthetic incident over real isolated PT sources; no evidence of live production corruption',final};
}
