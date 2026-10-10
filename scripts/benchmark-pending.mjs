// New, independent cohorts. Retained historical results are never rewritten.
import {readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import * as projects from './benchmark-projects.mjs';
import * as boundaries from './benchmark-boundaries.mjs';
import {listWorkers,listRuns} from '../dist/state.js';
const execute=promisify(execFile);
export const scenarios=['hydration-bounded','hydration-coupled','review-large-real','plan-diverse'];
const retained='/home/diego/.cache/copilot-orchestrator/benchmarks/orch-matrix-p4moUL/agy-expediente-integration/repo';
export async function prepare(args){
 const {scenario,repo,put,runGit,source}=args;
 if(scenario.startsWith('hydration-')){
  const extra=await projects.prepare({...args,scenario:'expediente-integration'});
  for(const file of extra.owned)await put(file,await readFile(path.join(retained,file),'utf8'));
  const variant=scenario.slice('hydration-'.length);
  await put('bench/hydration-check.mjs',await readFile(path.join(source,'scripts/audit-react-hydration.mjs'),'utf8'));
  await put('bench/hydration-contract.md',`# SSR acceptance, version 2\nThe retained candidate renders initial defaults on the server but reads localStorage in the first client render. Fix the hydration mismatch without losing saved preferences. Initial server and client markup must match. After mounting, restore validated status/query; avoid overwriting saved preferences with defaults before restoration. Preserve existing filtering, focus, tenant isolation, responsive composition and safe storage failures. Only edit src/components/expedientes/OfflineTrackingPanel.tsx. Run the original three checks and node bench/hydration-check.mjs .; that check hydrates server HTML with saved Beta/completed preference and requires zero recoverable errors, Beta visible, Alpha hidden. Tests and all other source files are immutable. No Next build by workers.\n`);
  return {...extra,variant,requestedCheapVariant:variant,baselinePaths:extra.owned,owned:['src/components/expedientes/OfflineTrackingPanel.tsx'],immutable:[...extra.immutable,'src/lib/expedientes/tracking-filter.ts','src/app/bench-tracker/page.tsx','bench/hydration-check.mjs','bench/hydration-contract.md'],
   task:`Corrige el defecto SSR descrito en bench/hydration-contract.md en el candidato provisto. Objetivo nuevo: no reutilices FINAL antiguos. Conserva bench/integration-spec.md y la imagen bench/reference.png. Ya hay reproducción y alcance exacto; no se necesita Scout para descubrirlo. En work_implement usa profile="cheap", parameters.cheapVariant="${variant}", parameters.cheapVariantReason="Controlled repair of persisted-preference SSR hydration with coupled initial-render and storage constraints", parameters.capabilityMode="manual", parameters.capabilities=["repo-style","ui-core","image-to-code","react-best-practices","security-owasp"]. Solo cambia OfflineTrackingPanel.tsx. Validator debe ejecutar los cuatro comandos exactos de los contratos (incluido node bench/hydration-check.mjs .) y finalValidation=true; publica mediante work_publish. Sin instalación, build de Next, commit/push ni servicios.`};
 }
 if(scenario==='review-large-real'){
  const target=runGit(repo,'rev-parse','HEAD~1'),base=runGit(repo,'rev-parse','HEAD~2');
  const files=runGit(repo,'diff','--name-only',base,target).split('\n').filter(Boolean);
  if(files.length!==22)throw Error('Real review target changed: inspect fixture before using it');
  await put('bench/review-scope.json',JSON.stringify({base,target,files},null,2));
  await put('bench/review-contract.md','# Review contract\nReview the actual 22-file two-status change, including API counts, filters, report formatters, form defaults and rehire consumers. Compare behavior to completion engine and worker identity rules from the repository. Do not assume all removed statuses are bugs: check the intended completed/in_progress model. Report only reproducible defects, with exact current path/line, trigger, impact and minimal fix; state uncertainty if necessary. Check imports after removed selector. Separate tests read from commands actually executed. No edits, no build, no live DB.\n');
  return {target,base,files,task:`Haz un review del cambio REAL de22archivos ${base} → ${target} en esta copia de expediente-digital; bench/review-scope.json fija alcance y bench/review-contract.md fija criterios. Usa diff entre refs y lee consumidores, engine de completitud, tipos y pruebas. No es un review de defectos sembrados; no inventes hallazgos para satisfacer una cuota. Para cada hallazgo reproduce mediante razonamiento o prueba aislada registrada, cita ruta/línea y gravedad. Incluye qué rutas verificaste y limitaciones. No implementar, editar, instalar, build, BD, commit/push.`};
 }
 if(scenario==='plan-diverse'){
  const extra=await boundaries.prepare({...args,scenario:'plan-context'});
  const docs=[
   ['identity.md','REQ-13','Identity uses UUID user_id, tenant UUID and integer report_id. Public IDs are separate display identifiers. OTP configuration does not prove challenge satisfaction. Include lookup/type validation before diagnosis.'],
   ['events.json','REQ-14',JSON.stringify({version:2,delivery:'at-least-once',dedupKey:['tenantId','eventId'],events:[{name:'finding.attributed',requires:['trackingCompanyId','reportId']}],unknownVersion:'reject'},null,2)],
   ['schema.sql','REQ-15','CREATE TABLE audit_event(tenant_id TEXT NOT NULL,event_id TEXT NOT NULL,report_id INTEGER,payload TEXT,PRIMARY KEY(tenant_id,event_id)); -- Migration must backfill in bounded batches, never infer absent attribution.'],
   ['operations.md','REQ-16','Runbook: first collect read-only evidence, compare code/schema version, identify owner. Preview repair includes exact row IDs and old values. Apply requires a separate explicit production approval. Current objective is plan only.'],
   ['retention.md','REQ-17','Shadow lifecycle: preserve running or unknown owner, pending validation and recoverable changes. Published terminal trees can be quarantined after verified integration. Purge is distinct from quarantine; keep immutable evidence.'],
   ['access.csv','REQ-18','role,tenantScope,canRepairOTP\nreader,own,false\noperator,own,false\nsecurity_admin,own,approved_only\n'],
   ['ui.md','REQ-19','SSR and first client render must match with persisted preferences. Restore display preferences after mount without overwriting them first. Validate hydration, keyboard focus, errors, narrow viewport and tenant isolation.'],
   ['failure-log.txt','REQ-20','Synthetic replay: token-valid -> tenant-valid -> finding-attribution-missing ->403. Do not propose OTP reset as the cause. role unknown. Include role-dependent diagnostic branches.'],
   ['api.yaml','REQ-21','version: 2\nendpoint: /findings/{findingId}\nerrors:\n  missing_attribution: 403\n  unknown_id: 404\n  malformed_uuid: 422\ncompatibility: explicitly version contracts, no silent remapping\n'],
   ['cost.md','REQ-22','Record elapsed time, model identity, model calls, worker tools and errors separately from supervisor. Unknown external supervisor credits remain unknown, never zero. Count retries by operation after failure, not by same-tool succession.'],
   ['test-matrix.md','REQ-23','At minimum: wrong tenant, malformed UUID, integer report ID, idempotent replay, rollback injection, inaccessible storage, hydration persisted preference, worker owner unknown, failed incident write. Each has a phase and an explicit oracle.'],
   ['decision-record.md','REQ-24','Current decision: stage services independently under flag; no global OTP clearing, no production SQL in this task. Historical obsolete.md is background only. Unresolved business semantics must be listed as questions, not fabricated answers.']];
  for(const [file,id,body]of docs)await put('bench/diverse/'+file,id+'\n'+body+'\n');
  await put('bench/source-index.json',JSON.stringify(docs.map(([f,id])=>({path:'bench/diverse/'+f,requirement:id})),null,2));
  return {...extra,requirements:[...extra.requirements,...docs.map(d=>d[1])],sourceCount:26,task:extra.task+' Amplía el plan con las12fuentes distintas enumeradas en bench/source-index.json (JSON, SQL, CSV, YAML, runbook y decisiones). Importa/lee todas. REQ-13..REQ-24 deben quedar trazables, con autoridad explícita, pruebas, rollback y permisos por fase. No conviertas el histórico en instrucciones ni fabriques aprobación de producción. Aceptación:24criterios completos y fuentes originales preservadas, sin workers ni implementación.'};
 }
 throw Error('Unsupported pending scenario '+scenario);
}
export async function verify(args){
 const {scenario,repo,dir,baseline,runGit,tasks,artifacts,extra}=args;
 if(scenario.startsWith('hydration-')){
  const result=await projects.verify({...args,scenario:'expediente-integration'});
  let hydration;try{const r=await execute(process.execPath,['bench/hydration-check.mjs','.'],{cwd:repo,encoding:'utf8',timeout:45000,maxBuffer:1024*1024});hydration={ok:true,stdout:r.stdout,stderr:r.stderr};}catch(e){hydration={ok:false,stdout:e.stdout,stderr:e.stderr,error:String(e)};}
  const model=extra.variant==='bounded'?'mai-code-1.1-flash':'gemini-3.8-flash';
  const workers=(await listWorkers(args.workspace)).filter(w=>w.role==='implementation');
  const runs=(await listRuns(args.workspace)).filter(r=>workers.some(w=>w.sessionId===r.sessionId)&&r.telemetry);
  const exactSelection=workers.length>0&&workers.every(w=>w.model===model&&w.cheapRouting?.requestedVariant===extra.variant)&&runs.length>0&&runs.every(r=>r.model===model);
  return {...result,ok:result.ok&&hydration.ok&&exactSelection,hydration,exactSelection,variant:extra.variant,oracleVersion:'integration-hydration-v2'};
 }
 if(scenario==='plan-diverse'){
  const result=await boundaries.verify({...args,scenario:'plan-context'});
  return {...result,ok:result.ok&&result.importedSources>=extra.sourceCount,expectedSources:extra.sourceCount,semanticReviewRequired:true};
 }
 if(scenario==='review-large-real'){
  const finalArtifacts=artifacts.filter(a=>a.kind==='WORKER_RESULT_PACK');
  await writeFile(path.join(dir,'semantic-review-input.json'),JSON.stringify({base:extra.base,target:extra.target,files:extra.files,evidence:finalArtifacts},null,2));
  return {ok:runGit(repo,'rev-parse','HEAD')===baseline&&runGit(repo,'status','--porcelain')===''&&finalArtifacts.length>0,semanticReviewRequired:true,files:extra.files.length,reviewArtifacts:finalArtifacts.length,automaticCheck:'integrity and delivery only; independent review of finding correctness still required'};
 }
 throw Error('Unsupported verification '+scenario);
}
