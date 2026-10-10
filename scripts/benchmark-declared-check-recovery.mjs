#!/usr/bin/env node
// One bounded recovery of the preserved Python candidate; never changes the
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
import {descendantSnapshot,signalSnapshot,providerQuotaFailure} from './benchmark-process.mjs';
const [workspace,taskId,outputDir]=process.argv.slice(2);
if(!workspace||!taskId||!outputDir)throw Error('Usage: workspace taskId outputDir');
const task=await loadTask(workspace,taskId);assert(task?.repo&&task.status!=='completed');
const beforeHash=await sourceFingerprint(task.repo),beforeRuns=await listRuns(workspace),beforeWorkers=await listWorkers(workspace);
const candidate=(await listArtifacts(workspace,'SHADOW_PATCH',taskId)).filter(a=>a.metadata.requirementVersion===(task.requirementVersion||1)).at(-1);assert(candidate?.payload.root);
const mandatoryChecks=requiredChecks(candidate.payload.root,candidate.payload.changedFiles??[],Object.keys(candidate.payload.current??{}));
const build=await readFile(path.join(process.env.HOME,'.local/share/copilot-orchestrator-v4/BUILD_INFO'),'utf8');
const expectedRevision=execFileSync('git',['-C',path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),'rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert(build.split('\n').includes('source_git_sha='+expectedRevision),'Installed runtime must match the committed harness revision');
await mkdir(outputDir,{recursive:false}); // Never overwrite an earlier failed run.
const prompt=`/orchestrate
Benchmark de recuperación acotada después de instalar ${expectedRevision}. Reanuda exclusivamente ${taskId} en ${task.repo}, workspace ${workspace}; misma versión de requisitos, candidato y código. Usa solo copilot-workers work_*; no herramientas nativas, Scout, implementación, plan, Git mutante ni builds. No crees otra tarea. Comprueba runtime y reanuda con work_begin.
La auditoría independiente ya confirmó el código y las invariantes. El FINAL anterior nunca se generó porque el informe Validator fue rechazado por COMPLETION_CLAIM_GUARD con family host. Conserva los informes rechazados como no confiables. Una única validación FINAL está justificada por esta corrección del guard; no reutilices esos informes como FINAL ni repitas implementación.
Usa work_validate instruction="Comprueba únicamente el contrato actual y el candidato preservado. Ejecuta los checks obligatorios suministrados por el servidor, y además python3 args [-B,bench/ledger-check.py], cwd punto, una sola vez; después cita su evidenceArtifactId con una línea independiente exactamente: Declared check BACKTICKpython3 -B bench/ledger-check.pyBACKTICK passed (ART-handle-exacto). Sustituye BACKTICK por el carácter de comilla invertida, el handle por el PROCESS_RESULT real e incluye el punto final. No digas tests passed, build passed o all tests passed en narrativa ni CLAIMS_JSON; describe en esos claims el comando concreto y exitCode0. El script no demuestra suites ajenas. Verifica también que solo cambiaron los dos módulos; cubre los dos criterios actuales en FINAL_COVERAGE_JSON y el contrato completo. No comandos Git dentro del shadow ni builds/pruebas adicionales fuera de los checks obligatorios y del comando declarado." parameters={finalValidation:true,capabilities:[readonly,focused_tests],allowWithoutEvidenceReason:"Exact preserved two-module candidate; previous focused check passed but FINAL report was rejected by a now corrected tool-independent declared-check guard; source unchanged and no Scout rediscovery required"}.
Si work_validate certifica candidateProofReady y finalCoverageReady, work_publish y termina. Máximo un Validator. Ante bloqueo o stop/noAutomaticRetry informa y termina sin tantear parámetros ni reintentos. No commit/push/red/BD real. Distingue esta recuperación de los resultados originales de la pareja.`;
await writeFile(path.join(outputDir,'prompt.txt'),prompt);
const {cli,argv,supervisor}=benchmarkClientInvocation('agy',task.repo,prompt,180);
const startedAt=new Date().toISOString(),start=Date.now();
const child=spawn(cli,argv,{cwd:task.repo,env:{...process.env,ORCHESTRATOR_SESSION_CWD:task.repo},stdio:['ignore','pipe','pipe'],detached:true});
const stdout=createWriteStream(path.join(outputDir,'stdout.jsonl')),stderr=createWriteStream(path.join(outputDir,'stderr.log'));child.stdout.pipe(stdout);child.stderr.pipe(stderr);
let buffer='',abortReason=null,killTimer;
const stop=reason=>{if(abortReason)return;abortReason=reason;const descendants=descendantSnapshot(child.pid);signalSnapshot(descendants,'SIGTERM');try{process.kill(-child.pid,'SIGTERM')}catch{}killTimer=setTimeout(()=>signalSnapshot(descendants,'SIGKILL'),3000);};
child.stdout.on('data',chunk=>{buffer+=chunk;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{if(providerQuotaFailure(JSON.parse(line)))stop('provider_quota_exhausted')}catch{}}});
const timer=setTimeout(()=>stop('timeout'),180000);
const [exitCode,signal]=await once(child,'exit');clearTimeout(timer);
if(killTimer){await new Promise(r=>setTimeout(r,3100));clearTimeout(killTimer)}
await Promise.all([stdout,stderr].map(s=>s.writableFinished?Promise.resolve():once(s,'finish')));
const after=await loadTask(workspace,taskId),afterHash=await sourceFingerprint(task.repo);
const newRuns=(await listRuns(workspace)).filter(r=>!beforeRuns.some(b=>b.runId===r.runId));
const newWorkers=(await listWorkers(workspace)).filter(w=>!beforeWorkers.some(b=>b.sessionId===w.sessionId));
const artifacts=await listArtifacts(workspace,undefined,taskId);
const newIds=new Set(newWorkers.map(w=>w.sessionId));
const newProcesses=artifacts.filter(a=>a.kind==='PROCESS_RESULT'&&newIds.has(a.metadata.sessionId));
const commands=newProcesses.map(a=>({artifactId:a.artifactId,program:a.payload.program,args:a.payload.args,cwd:a.payload.cwd,sourceHash:a.payload.sourceHash,exitCode:a.payload.result?.exitCode}));
const scopedProof=artifacts.some(a=>a.kind==='WORKER_RESULT_PACK'&&newIds.has(a.metadata.sessionId)&&String(a.payload.content).includes('Declared check `python3 -B bench/ledger-check.py` passed (ART-'));
const text=await readFile(path.join(outputDir,'stdout.jsonl'),'utf8'),events=text.split('\n').flatMap(l=>{try{return[JSON.parse(l)]}catch{return[]}});
const native=events.filter(e=>e.event==='step_update'&&['DONE','ERROR'].includes(e.step_update?.state)&&e.step_update?.step_type==='tool'&&e.step_update.tool_name!=='call_mcp_tool').map(e=>e.step_update.tool_name);
const toolCalls=events.filter(e=>e.event==='step_update'&&['DONE','ERROR'].includes(e.step_update?.state)&&e.step_update?.tool_name==='call_mcp_tool').map(e=>{const u=e.step_update;return {stepIndex:u.step_index,state:u.state,tool:u.tool_info?.parameters?.ToolName,args:u.tool_info?.parameters?.Arguments,output:u.tool_info?.output,durationSeconds:u.duration_seconds};});
const controlReplies=toolCalls.filter(c=>c.tool==='work_begin'||c.tool==='work_usage'&&c.args?.kind==='runtime');
const workersOnlyOneValidator=newWorkers.length===1&&newWorkers[0].role==='validator';
const key=c=>JSON.stringify([c.program??c.command,c.args,c.cwd]);
const expectedCommands=[...mandatoryChecks,{program:'python3',args:['-B','bench/ledger-check.py'],cwd:'.'}];
const expectedKeys=new Set(expectedCommands.map(key));
const exactCheck=commands.length===expectedKeys.size&&commands.every(c=>expectedKeys.has(key(c))&&c.exitCode===0)&&new Set(commands.map(key)).size===expectedKeys.size;
const modelRuns=newRuns.filter(r=>r.telemetry),observed=modelRuns.filter(r=>r.telemetry.usage?.creditsObserved!==false&&typeof r.telemetry.usage?.aiCredits==='number');
const report={startedAt,finishedAt:new Date().toISOString(),durationMs:Date.now()-start,client:'agy',supervisor,workspace,taskId,build,expectedRevision,exitCode,signal,abortReason,beforeHash,afterHash,sourceUnchanged:beforeHash===afterHash,status:after?.status,requirementUnchanged:after?.requirementVersion===task.requirementVersion,workersOnlyOneValidator,exactCheck,mandatoryChecks,scopedProof,native,toolCalls,controlReplies,commands,newRuns,newWorkers,workerCredits:observed.length?observed.reduce((n,r)=>n+r.telemetry.usage.aiCredits,0):null,supervisorCredits:null,supervisorTokens:events.findLast(e=>e.event==='result')?.result?.usage??null};
report.ok=exitCode===0&&!abortReason&&after?.status==='completed'&&report.sourceUnchanged&&report.requirementUnchanged&&workersOnlyOneValidator&&exactCheck&&scopedProof&&native.length===0;
await writeFile(path.join(outputDir,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({ok:report.ok,durationMs:report.durationMs,workerCredits:report.workerCredits,status:report.status,outputDir}));
if(!report.ok)process.exitCode=1;
