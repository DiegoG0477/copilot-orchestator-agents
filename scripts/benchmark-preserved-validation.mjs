#!/usr/bin/env node
// One bounded recovery of a preserved independently checked candidate; never changes the
// original paired comparison or launches another implementation/Scout.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {spawn} from 'node:child_process';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sourceFingerprint} from '../dist/debug.js';
import {loadTask,listRuns,listWorkers} from '../dist/state.js';
import {listArtifacts} from '../dist/artifacts.js';
import {requiredChecks} from '../dist/validation-profile.js';
import {benchmarkClientInvocation} from './benchmark-client-policy.mjs';
import {buildResourceEnvironment} from '../dist/build-resource.js';
import {quotaGroupStopped,stopQuotaGroup} from './benchmark-quota-group.mjs';
import {descendantSnapshot,signalSnapshot,providerQuotaFailure} from './benchmark-process.mjs';
const [workspace,taskId,client,scenario,outputDir]=process.argv.slice(2);
if(!['agy','codex'].includes(client)||!['hydration','engineering','resource','design','policy','ledger-overflow','ledger-debug','publish-only'].includes(scenario))throw Error('Explicit supported client/scenario required');
if(!workspace||!taskId||!outputDir)throw Error('Usage: workspace taskId outputDir');
const quotaGroup='/tmp/orch-pending-20261010-quota';
if(await quotaGroupStopped(quotaGroup))throw Error('BENCHMARK_QUOTA_STOP');
const task=await loadTask(workspace,taskId);assert(task?.repo&&task.status!=='completed');
const beforeHash=await sourceFingerprint(task.repo),beforeRuns=await listRuns(workspace),beforeWorkers=await listWorkers(workspace);
const candidate=(await listArtifacts(workspace,'SHADOW_PATCH',taskId)).filter(a=>a.metadata.requirementVersion===(task.requirementVersion||1)).at(-1);assert(candidate?.payload.root);
const candidateHash=await sourceFingerprint(candidate.payload.root);
const mandatoryChecks=requiredChecks(candidate.payload.root,candidate.payload.changedFiles??[],Object.keys(candidate.payload.current??{}));
const build=await readFile(path.join(process.env.HOME,'.local/share/copilot-orchestrator-v4/BUILD_INFO'),'utf8');
const expectedRevision=execFileSync('git',['-C',path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),'rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert(build.split('\n').includes('source_git_sha='+expectedRevision),'Installed runtime must match the committed harness revision');
await mkdir(outputDir,{recursive:false}); // Never overwrite an earlier failed run.
const extraChecks=scenario==='hydration'?[{program:'node',args:['./node_modules/tsx/dist/cli.mjs','bench/integration-check.ts'],cwd:'.'},{program:'node',args:['bench/react-browser-check.mjs'],cwd:'.'},{program:'node',args:['./node_modules/typescript/bin/tsc','--noEmit','--incremental','false'],cwd:'.'},{program:'node',args:['bench/hydration-check.mjs','.'],cwd:'.'}]:scenario==='engineering'?[{program:'node',args:['bench/engineering-check.mjs'],cwd:'.'}]:[{program:'node',args:['bench/browser-check.mjs','--assert','--read-only','.'],cwd:'.'}];
if(scenario==='policy')extraChecks.splice(0,extraChecks.length,{program:'node',args:['bench/policy-evolution-check.mjs','.'],cwd:'.'},{program:'node',args:['bench/engineering-check.mjs'],cwd:'.'});
if(['ledger-overflow','ledger-debug','publish-only'].includes(scenario))extraChecks.splice(0,extraChecks.length,{program:'python3',args:['-B','bench/overflow-check.py'],cwd:'.'},{program:'python3',args:['-B','bench/ledger-check.py'],cwd:'.'});
assert(!(await listWorkers(workspace)).some(w=>w.taskId===taskId&&w.status==='running'),'An active worker must not be replaced for recovery');
let prompt=`${client==='agy'?'/':'$'}orchestrate
Recuperación acotada del benchmark tras instalar ${expectedRevision}. Reanuda exclusivamente ${taskId} en repo ${task.repo}, workspace ${workspace}. Usa solo work_* del MCP, work_begin resumeTaskId, sin nuevas tareas, Scout, implementación, cambios de código/requisitos, installs, Next builds, Git mutante ni red. Copia EXACTO el workContext devuelto.
El código preservado ya pasa todos los oráculos independientes. Falta FINAL/publicación: una única validación se justifica tras corregir el protocolo de control/reporte del runtime; no es repetir implementación. Ejecuta work_validate con parameters.finalValidation=true y parameters.allowWithoutEvidenceReason describiendo el candidato exacto ya auditado y el cierre pendiente. La instruction debe cubrir TODO el contrato actual, usar los mandatory checks exactos que entrega el servidor y estos checks contractuales adicionales, cada uno exactamente una vez: ${JSON.stringify(extraChecks)}. No afirmar tests/build passed o usar Declared check si el criterio durable no es elegible; cita comando exacto, exitCode y evidenceArtifactId actual. No modifiques criterios para habilitar esa prosa. Sigue next del servidor; si incluye parameters.controlRecheckValidationId, cópialo literalmente para la única revalidación permitida de evidencia antigua, sin inventar IDs ni repetir implementación. FINAL debe cubrir cada criterio y requisito vigente, distinguiendo evidencia de la certificación.
Si publishReady=true, work_publish y termina. Máximo un Validator; ante stop/bloqueo informa y termina, sin tanteos ni reintento. Los resultados anteriores permanecen intactos y esta recuperación se mide por separado.`;
if(scenario==='ledger-debug'){
 const reproduction=(await listArtifacts(workspace,'PROCESS_RESULT',taskId)).find(a=>a.payload.result?.exitCode>0&&JSON.stringify(a.payload.args).includes('overflow-check.py'));
 assert(reproduction,'A real retained red receipt is mandatory; never synthesize another failure');
 prompt=`${client==='agy'?'/':'$'}orchestrate\nRecuperación nueva explícita, acotada, de ${taskId} en ${task.repo}, workspace ${workspace}. Solo copilot-workers work_*, copia workContext exacto, sin nueva tarea, Scout, cambios de fuente/requisitos/checks, instalación, build o Git mutante. El candidato ${candidate.artifactId} ya pasa los dos oráculos independientes. Su fuente preservada debe permanecer hash=${candidateHash}; NO repitas la reparación. El intento anterior omitió Git+hipótesis y la integración se negó correctamente. Esta nueva solicitud autoriza únicamente completar la evidencia pendiente en la MISMA lane/modelo, no un retry automático de aquel turno. Usa work_implement instruction que obliga al worker a: leer el red real ${reproduction.artifactId}, inspeccionar git_inspect(operation=log), leer ledger/service.py actual y registrar debug_record con reproducción conservada, recentChangesChecked=true y su GIT_INSPECTION exacto, componentBoundariesChecked=[ledger/service.py], y una hipótesis acotada sobre OverflowError no capturado por sqlite3.Error; describir el checker de overflow como boundedTest. Runtime conserva sus contadores/hashes. No edites código ni fuerces contadores; basta integrar el candidato existente después de satisfacer el gate. No parameters.model/cheapVariant: conserva la lane MAI existente. Después exactamente un FINAL Validator, parámetros finalValidation=true y allowWithoutEvidenceReason para candidato preservado auditado; ejecuta solo los mandatory checks y ${JSON.stringify(extraChecks)}, cada comando una vez. En TODOS los campos, incluido FINAL_COVERAGE_JSON, usa argv/exitCode=0/PROCESS_RESULT exacto, nunca tests pass/passed para checkers Python; no inventes evidencia. work_publish cuando publishReady. Ante bloqueo nuevo termina sin cambiar fuente ni tanteos. No commit/push/red/BD real. Resultados originales conservados.`;
}
if(scenario==='publish-only')prompt=`${client==='agy'?'/':'$'}orchestrate\nCierre nuevo explícito, sin repetir modelos, de ${taskId} en repo ${task.repo}, workspace ${workspace}. Reanuda work_begin(resumeTaskId) y copia workContext. El intento anterior agotó el plazo después de FINAL: código preservado y workers terminados. work_status debe comprobar la certificación y cobertura exactas del candidato ${candidate.artifactId}. Si publishReady=true, ejecuta work_publish y termina. Si no está listo, informa el motivo y termina. PROHIBIDO Scout, implementación, Validator, cambios de fuente/requisitos, comandos shell, Git mutante, servicios o instalaciones. No repitas validaciones ni arqueología de artifacts. Mantén mismo candidato y FINAL; esta publicación se mide separadamente y no altera el timeout original.`;
await writeFile(path.join(outputDir,'prompt.txt'),prompt);
const {cli,argv,supervisor}=benchmarkClientInvocation(client,task.repo,prompt,240);
const startedAt=new Date().toISOString(),start=Date.now();
const child=spawn(cli,argv,{cwd:task.repo,env:buildResourceEnvironment({...process.env,ORCHESTRATOR_SESSION_CWD:task.repo}),stdio:['ignore','pipe','pipe'],detached:true});
const stdout=createWriteStream(path.join(outputDir,'stdout.jsonl')),stderr=createWriteStream(path.join(outputDir,'stderr.log'));child.stdout.pipe(stdout);child.stderr.pipe(stderr);
let buffer='',abortReason=null,killTimer;
const stop=reason=>{if(abortReason)return;abortReason=reason;const descendants=descendantSnapshot(child.pid);signalSnapshot(descendants,'SIGTERM');try{process.kill(-child.pid,'SIGTERM')}catch{}killTimer=setTimeout(()=>signalSnapshot(descendants,'SIGKILL'),3000);};
child.stdout.on('data',chunk=>{buffer+=chunk;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{if(providerQuotaFailure(JSON.parse(line))){void stopQuotaGroup(quotaGroup,'preserved-validation');stop('provider_quota_exhausted')}}catch{}}});
const timer=setTimeout(()=>stop('timeout'),240000);
const quotaPoll=setInterval(async()=>{if(await quotaGroupStopped(quotaGroup))stop('provider_quota_exhausted')},1000);
const [exitCode,signal]=await once(child,'exit');clearTimeout(timer);clearInterval(quotaPoll);
if(killTimer){await new Promise(r=>setTimeout(r,3100));clearTimeout(killTimer)}
await Promise.all([stdout,stderr].map(s=>s.writableFinished?Promise.resolve():once(s,'finish')));
const after=await loadTask(workspace,taskId),afterHash=await sourceFingerprint(task.repo);
const candidatePreserved=await sourceFingerprint(candidate.payload.root)===candidateHash&&afterHash===candidateHash;
const newRuns=(await listRuns(workspace)).filter(r=>!beforeRuns.some(b=>b.runId===r.runId));
const newWorkers=(await listWorkers(workspace)).filter(w=>!beforeWorkers.some(b=>b.sessionId===w.sessionId));
const artifacts=await listArtifacts(workspace,undefined,taskId);
const newIds=new Set(newWorkers.map(w=>w.sessionId));
const newProcesses=artifacts.filter(a=>a.kind==='PROCESS_RESULT'&&newIds.has(a.metadata.sessionId));
const commands=newProcesses.map(a=>({artifactId:a.artifactId,program:a.payload.program,args:a.payload.args,cwd:a.payload.cwd,sourceHash:a.payload.sourceHash,exitCode:a.payload.result?.exitCode}));
const retainedShadowProof=scenario==='publish-only'&&artifacts.some(a=>a.kind==='SHADOW_VALIDATION'&&a.payload.candidateId===candidate.artifactId&&a.payload.fingerprint===candidate.payload.fingerprint&&a.payload.status==='pass');
const scopedProof=retainedShadowProof||artifacts.some(a=>a.kind==='WORKER_RESULT_PACK'&&newIds.has(a.metadata.sessionId));
const text=await readFile(path.join(outputDir,'stdout.jsonl'),'utf8'),events=text.split('\n').flatMap(l=>{try{return[JSON.parse(l)]}catch{return[]}});
const codexNative=events.filter(e=>e.type==='item.completed'&&['command_execution','file_change','web_search'].includes(e.item?.type)).map(e=>e.item.type);
const native=[...codexNative,...events.filter(e=>e.event==='step_update'&&['DONE','ERROR'].includes(e.step_update?.state)&&e.step_update?.step_type==='tool'&&e.step_update.tool_name!=='call_mcp_tool').map(e=>e.step_update.tool_name)];
const toolCalls=events.filter(e=>e.event==='step_update'&&['DONE','ERROR'].includes(e.step_update?.state)&&e.step_update?.tool_name==='call_mcp_tool').map(e=>{const u=e.step_update;return {stepIndex:u.step_index,state:u.state,tool:u.tool_info?.parameters?.ToolName,args:u.tool_info?.parameters?.Arguments,output:u.tool_info?.output,durationSeconds:u.duration_seconds};});
const controlReplies=toolCalls.filter(c=>c.tool==='work_begin'||c.tool==='work_usage'&&c.args?.kind==='runtime');
const noNewModels=newWorkers.length===0&&newRuns.every(r=>!r.telemetry);
const workersOnlyOneValidator=newWorkers.length===1&&newWorkers[0].role==='validator';
const key=c=>JSON.stringify([c.program??c.command,c.args,c.cwd]);
const expectedCommands=scenario==='publish-only'?[]:[...mandatoryChecks,...extraChecks];
const expectedKeys=new Set(expectedCommands.map(key));
const exactCheck=commands.length===expectedKeys.size&&commands.every(c=>expectedKeys.has(key(c))&&c.exitCode===0)&&new Set(commands.map(key)).size===expectedKeys.size;
const modelRuns=newRuns.filter(r=>r.telemetry),observed=modelRuns.filter(r=>r.telemetry.usage?.creditsObserved!==false&&typeof r.telemetry.usage?.aiCredits==='number');
const report={startedAt,finishedAt:new Date().toISOString(),durationMs:Date.now()-start,client,scenario,supervisor,workspace,taskId,build,expectedRevision,exitCode,signal,abortReason,beforeHash,afterHash,sourceUnchanged:beforeHash===afterHash,status:after?.status,requirementUnchanged:after?.requirementVersion===task.requirementVersion,workersOnlyOneValidator,exactCheck,mandatoryChecks,scopedProof,native,toolCalls,controlReplies,commands,newRuns,newWorkers,workerCredits:observed.length?observed.reduce((n,r)=>n+r.telemetry.usage.aiCredits,0):null,supervisorCredits:null,supervisorTokens:events.findLast(e=>e.event==='result')?.result?.usage??null};
report.candidatePreserved=candidatePreserved;report.noNewModels=noNewModels;
report.ok=exitCode===0&&!abortReason&&after?.status==='completed'&&(scenario==='ledger-debug'?candidatePreserved:report.sourceUnchanged)&&report.requirementUnchanged&&(scenario==='publish-only'?noNewModels:workersOnlyOneValidator)&&exactCheck&&scopedProof&&native.length===0;
await writeFile(path.join(outputDir,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({ok:report.ok,durationMs:report.durationMs,workerCredits:report.workerCredits,status:report.status,outputDir}));
if(!report.ok)process.exitCode=1;
