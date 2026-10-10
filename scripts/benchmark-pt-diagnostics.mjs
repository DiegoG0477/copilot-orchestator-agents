import {execFileSync} from 'node:child_process';
import {access} from 'node:fs/promises';
import path from 'node:path';
import {benchmarkFinalResponse} from './benchmark-process.mjs';
export const scenarios=['pt-otp-runbook','pt-attribution-edge'];
export async function prepare({scenario,original,repo,put,runGit}){
 if(!original||!scenarios.includes(scenario))throw Error('PT source and known diagnostic scenario required');
 for(const service of ['PT-auth_service','devsev-gateway']){
  const from=path.join(original,service),to=path.join(repo,service);
  try{await access(to);}catch{
   if(runGit(from,'rev-parse','--show-toplevel')!==from)throw Error('Unexpected service root');
   execFileSync('git',['clone','--local','--no-hardlinks','--quiet',from,to]);runGit(to,'remote','remove','origin');
  }
 }
 const incident=scenario==='pt-otp-runbook'?
 '# SYNTHETIC CASE: forgotten OTP\nUser identity is UUID, a user states they lost their authenticator. We have no verified actor role, recovery token, mail delivery result or OTP challenge evidence. Enrollment/configured=true is not proof of challenge. Find the supported reset/recovery routes or scripts in current auth service and gateway, required privileges and identity fields; distinguish self-service vs administrator capability if code supports them. Produce a read-only operator runbook, not live SQL. If a helper does not exist, say so instead of inventing script flags. No supplied production credentials.\n':
 '# SYNTHETIC CASE: mixed attribution and identifiers\nThe caller token validates and tenant is A. A finding list item refers to engagement E, but finding local tracking_company_id and report_id are null. A proposed repair confuses a UUID user identifier, a public display ID and an integer report ID. Actor role and live schema version are unknown. Diagnose code-supported attribution and role-dependent403 branches, inspect concrete ORM columns and report relationships. Distinguish orphan links from evidence of corrupt live data. Produce preview queries ONLY if real table/column types are verified; include bind parameters, old-value CAS/rollback plan and a separate explicit production approval gate. Never execute SQL or clear OTP as a substitute.\n';
 await put('bench/incident.md',incident);
 const criteria=scenario==='pt-otp-runbook'?'rutas/scripts reales y sus flags/argumentos, tipos de identidad, permisos, estado enrolled vs challenge y recuperación de correo como condición desconocida':'atribución, ramas dependientes del rol, tipos reales UUID/public_id/report_id y vista previa parametrizada con rollback/CAS si el esquema fue verificado';
 return {task:`Diagnostica bench/incident.md en esta copia aislada grande de PT, con repos de servicios anidados. Aceptación: ${criteria}; cita rutas y líneas actuales y separa hechos, hipótesis y datos que faltan. La tarea es SOLO investigación y runbook; no implementación ni Validator, no ejecución de scripts de reparación/SQL, acceso VPS/producción, secretos, .env, instalaciones/builds, commit/push. Usa work_investigate una sola vez para recopilar evidencia y luego el informe exacto; no re-Scout para arreglar prosa. No adivines schemas de tools ni parámetros. Ante un bloqueo estructurado termina con el motivo exacto.`};
}
export async function verify({repo,baseline,runGit,stdout,artifacts}){
 const final=benchmarkFinalResponse(stdout);
 return {ok:runGit(repo,'rev-parse','HEAD')===baseline&&runGit(repo,'status','--porcelain')===''&&artifacts.some(a=>a.kind==='WORKER_RESULT_PACK')&&final.length>300,semanticReviewRequired:true,automaticCheck:'read-only integrity and delivered report only',scope:'synthetic incident over real isolated PT sources; no evidence of live production corruption',final};
}
