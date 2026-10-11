#!/usr/bin/env node
import {mkdir,mkdtemp,writeFile,readFile,cp,readdir} from 'node:fs/promises';
import {spawn,execFileSync} from 'node:child_process';
import {createWriteStream} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {registerCheapPair,readRegistration,compareCheapPair} from './cheap-pair-protocol.mjs';
import {treeManifest,armPrompt,sha256,compiledRuntimeFingerprint} from './benchmark-pair-harness.mjs';
import {pairedTasks,pairedFixture} from './benchmark-paired-fixtures.mjs';
import {benchmarkAgentInstructions,benchmarkClientInvocation} from './benchmark-client-policy.mjs';
import {buildFingerprint} from './build-fingerprint.mjs';
import {quotaGroupStopped} from './benchmark-quota-group.mjs';
import {descendantSnapshot,signalSnapshot} from './benchmark-process.mjs';

const source=fileURLToPath(new URL('..',import.meta.url)),moduleFile=path.join(source,'scripts/benchmark-paired-fixtures.mjs');
const git=(repo,...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
export async function preparePairedCohort({outputRoot,runtimeRoot,modelsConfig,timeout=300,taskIds=pairedTasks.map(t=>t.id),clients=['agy','codex']}){
 runtimeRoot=path.resolve(runtimeRoot);modelsConfig=path.resolve(modelsConfig);
 if(!taskIds.length||taskIds.some(id=>!pairedTasks.some(t=>t.id===id))||new Set(taskIds).size!==taskIds.length)throw Error('Unknown/duplicate paired tasks');
 if(!Number.isInteger(timeout)||timeout<1)throw Error('Invalid timeout');
 if(!clients.length||clients.some(c=>!['agy','codex'].includes(c)))throw Error('Invalid paired clients');
 await mkdir(outputRoot,{recursive:true});const root=await mkdtemp(path.join(path.resolve(outputRoot),'orch-prospective-'));
 const configuration=path.join(root,'models.json');await cp(modelsConfig,configuration,{errorOnExist:true,force:false});
 const fingerprint=await buildFingerprint(runtimeRoot),compiledFingerprint=await compiledRuntimeFingerprint(runtimeRoot),harnessFiles=[];
 for(const name of ['benchmark-clients.mjs','benchmark-pair-harness.mjs','benchmark-paired.mjs','benchmark-paired-fixtures.mjs','cheap-pair-protocol.mjs','benchmark-client-policy.mjs','benchmark-process.mjs','benchmark-quota-group.mjs','build-fingerprint.mjs','analyze-client-benchmarks.mjs','benchmark-codex-identity.mjs']){
  const file=path.join(source,'scripts',name);harnessFiles.push({path:file,sha256:sha256(await readFile(file))});
 }
 const plan={schemaVersion:1,createdAt:new Date().toISOString(),root,runtimeRoot,configuration,timeout,pairs:[],sampling:'Distinct frozen synthetic tasks, not independent replications of every model capability. No score calibration claim.'};
 for(const id of taskIds){
  const task=pairedTasks.find(t=>t.id===id),client=clients[pairedTasks.findIndex(t=>t.id===id)%clients.length];
  const dir=path.join(root,id),baselineRepo=path.join(dir,'baseline'),common=path.join(dir,'common');await mkdir(baselineRepo,{recursive:true});await mkdir(common);
  const f=pairedFixture(id);f.files['AGENTS.md']=benchmarkAgentInstructions;
  for(const [relative,body]of Object.entries(f.files)){const file=path.join(baselineRepo,relative);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,body);}
  git(baselineRepo,'init','-q','-b','main');git(baselineRepo,'config','user.name','Prospective Benchmark');git(baselineRepo,'config','user.email','benchmark@localhost');git(baselineRepo,'add','.');git(baselineRepo,'commit','-qm','test: frozen prospective '+id);
  const commit=git(baselineRepo,'rev-parse','HEAD');
  const fixtureManifest=path.join(common,'fixture.json');
  await writeFile(fixtureManifest,JSON.stringify({schemaVersion:1,commit,files:await treeManifest(baselineRepo),extra:{taskId:id,implementation:true,owned:f.owned,immutable:Object.keys(f.files).filter(k=>!f.owned.includes(k))}},null,2));
  const oracle=path.join(common,'check.mjs');await cp(path.join(baselineRepo,'bench/check.mjs'),oracle);
  const promptFile=path.join(common,'prompt.txt');
  const template=(client==='codex'?'$':'/')+'orchestrate\nBenchmark en {{REPO}}. Objetivo nuevo, implementación autorizada: cumple exactamente bench/spec.md y conserva sin cambios bench/check.mjs y bench/spec.md. Usa únicamente copilot-workers work_* como supervisor. Selección experimental fijada: primera work_implement con profile="cheap", parameters.cheapVariant="{{VARIANT}}", parameters.cheapVariantReason="Prospective paired task '+id+': frozen oracle and inputs; experimental assignment, not inferred superiority", parameters.capabilityMode="manual", parameters.capabilities=["functional","dry"]. No reclasifiques la variante por tu cuenta. En work_begin, acceptanceCriteria debe contener solo pruebas verificables del producto antes de publicar; deja work_publish/finalización en goal, nunca como criterio de su propia FINAL. Contrato preciso ya provisto: evita Scout redundante; si el MCP exige evidencia, obtén solo la necesaria una vez. Validator debe ejecutar node bench/check.mjs . y finalValidation=true; publica mediante work_publish. Solo edita las rutas autorizadas en bench/spec.md. No instalación, builds, red, servicios, DB, commit/push ni cambio de oráculo. No herramientas nativas del supervisor, no inventes esquemas. Conserva la lane/candidato; ante stop/noAutomaticRetry termina con el bloqueo exacto. No repitas workers para reparar solo prosa. Distingue ejecución real de pruebas leídas.';
  await writeFile(promptFile,template);
  const invocation=benchmarkClientInvocation(client,baselineRepo,'unused',timeout),launcher=execFileSync('which',[invocation.cli],{encoding:'utf8'}).trim();
  const runtimeManifest=path.join(common,'runtime.json');await writeFile(runtimeManifest,JSON.stringify({root:runtimeRoot,fingerprint,compiledFingerprint,timeout,scenarioModule:moduleFile,harnessFiles,supervisor:invocation.supervisor,launcher:{path:launcher,sha256:sha256(await readFile(launcher))},capabilities:['functional','dry'],baselineCheck:'node bench/check.mjs .'},null,2));
  const registrationPath=path.join(dir,'registration.json');
  const registration=await registerCheapPair({client:client==='agy'?'antigravity':client,family:task.family,taskKey:id,features:task.features,expectedChoice:task.expectedChoice,gapEvidence:task.expectedChoice==='bounded'?'Limited analogy to measured exact transformations; this task has not run.':'Unmeasured state/shared-contract family; difficulty is not model advantage.',paths:{prompt:promptFile,fixtureManifest,oracle,runtimeManifest,configuration}},registrationPath);
  const arms={};
  for(const variant of registration.armOrder){const armDir=path.join(dir,'arms',variant);await mkdir(armDir,{recursive:true});const repo=path.join(armDir,'repo');execFileSync('git',['clone','--local','--no-hardlinks','--quiet',baselineRepo,repo]);git(repo,'remote','remove','origin');
   const caseFile=path.join(armDir,'case.json');await writeFile(caseFile,JSON.stringify({registrationPath,variant,scenario:'paired-'+id,dir:armDir,repo,baseline:commit,prompt:armPrompt(template,repo,variant)},null,2));arms[variant]={dir:armDir,caseFile};
  }
  plan.pairs.push({id,family:task.family,client,dir,registrationPath,registrationSha256:registration.sha256,armOrder:registration.armOrder,arms});
 }
 await writeFile(path.join(root,'plan.json'),JSON.stringify(plan,null,2),{flag:'wx',mode:0o600});return plan;
}
const alive=new Set();let interrupted=false;
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{interrupted=true;for(const child of alive)signalSnapshot(descendantSnapshot(child.pid),signal);process.exitCode=128;});
async function command(command,args,log){
 const out=createWriteStream(log),err=createWriteStream(log+'.stderr');const child=spawn(command,args,{cwd:source,stdio:['ignore','pipe','pipe']});alive.add(child);child.stdout.pipe(out);child.stderr.pipe(err);
 const [code,signal]=await once(child,'exit');alive.delete(child);await Promise.all([out,err].map(s=>s.writableFinished?Promise.resolve():once(s,'finish')));return {code,signal};
}
// The supervisor client (Codex) reports account limits as a failed turn, not as a
// report.abortReason. Classify them as provider causes, never as unknown model failures.
export function supervisorTurnLimit(stdoutText){return /"type":"turn\.failed"[^\n]*(usage limit|monthly quota|quota_exceeded)/i.test(stdoutText);}
export async function runPairedCohort(plan,{ids=plan.pairs.map(p=>p.id),concurrency=2}={}){
 if(!Number.isInteger(concurrency)||concurrency<1||concurrency>8)throw Error('Invalid concurrency');
 const selected=plan.pairs.filter(p=>ids.includes(p.id));if(selected.length!==ids.length)throw Error('Unknown requested pair');
 const quota=path.join(plan.root,'quota-group');let next=0;
 const statuses=[];
 async function pair(p){
  const record=await readRegistration(p.registrationPath);if(record.sha256!==p.registrationSha256)throw Error('Registration changed after cohort commitment');
  for(const variant of p.armOrder){
   if(interrupted||await quotaGroupStopped(quota)){const status={id:p.id,status:interrupted?'interrupted':'quota-stop',variant};statuses.push(status);console.log(JSON.stringify({event:'quota-stop',...status}));return;}
   const arm=p.arms[variant];try{await readFile(path.join(arm.dir,'report.json'));throw Error('Pair already launched; never overwrite original reports');}catch(e){if(e.code!=='ENOENT')throw e;}
   console.log(JSON.stringify({event:'arm-start',pair:p.id,client:p.client,variant,registration:record.sha256}));
   const result=await command(process.execPath,[path.join(source,'scripts/benchmark-clients.mjs'),'--live','--clients',p.client,'--scenarios','paired-'+p.id,'--scenario-module',moduleFile,'--prepared-case',arm.caseFile,'--registration-sha256',p.registrationSha256,'--runtime-root',plan.runtimeRoot,'--models-config',plan.configuration,'--timeout',String(plan.timeout),'--quota-group',quota,'--output-root',path.join(p.dir,'runner-records')],path.join(arm.dir,'runner.log'));
   if(result.code!==0){const status={id:p.id,status:'runner-failed',variant,...result};statuses.push(status);await writeFile(path.join(p.dir,'control-failure.json'),JSON.stringify(status,null,2),{flag:'wx'});console.log(JSON.stringify({event:'runner-failed',...status}));return;}
  }
  const analyzed=await command(process.execPath,[path.join(source,'scripts/analyze-client-benchmarks.mjs'),path.join(p.dir,'arms')],path.join(p.dir,'analysis.log'));
  if(analyzed.code!==0)throw Error('Pair analyzer failed: '+p.dir);
  const outcomes=[];
  for(const variant of p.armOrder){
   const dir=p.arms[variant].dir,report=JSON.parse(await readFile(path.join(dir,'report.json'),'utf8')),check=JSON.parse(await readFile(path.join(dir,'independent-check.json'),'utf8')),analysis=JSON.parse(await readFile(path.join(dir,'analysis.json'),'utf8'));
   const receipt=JSON.parse(await readFile(path.join(dir,'prelaunch.json'),'utf8'));
   if(receipt.registrationSha256!==record.sha256||receipt.variant!==variant||receipt.client!==record.client||Date.parse(receipt.verifiedAt)>Date.parse(report.startedAt))throw Error('Invalid prelaunch receipt');
   const observed=check.observedModels??[],actual=observed.length===1?observed[0]:null;
   const failureCauses=[];
   if(report.abortReason==='provider_quota_exhausted'||supervisorTurnLimit(await readFile(path.join(dir,'stdout.jsonl'),'utf8').catch(()=>'')))failureCauses.push('provider');
   if(report.failures.length||analysis.clientStructuredFailures?.length||analysis.clientToolErrors?.length)failureCauses.push('mcp');
   const oraclePassed=actual===null||analysis.nativeCalls?.length||analysis.supervisorIdentityMatchesRequest===false||check.controlledInputsMatch===false?null:check.oraclePassed;
   const durableClosed=report.tasks.some(t=>t.status==='completed')&&!report.timedOut&&report.exitCode===0;
   if((oraclePassed!==true||!durableClosed)&&!failureCauses.length)failureCauses.push('unknown');
   outcomes.push({variant,client:record.client,registrationSha256:record.sha256,observedModel:actual,
    inputHashes:receipt.inputHashes,startedAt:report.startedAt,finishedAt:report.finishedAt,
    oraclePassed,durableClosed,oracleResultSha256:sha256(await readFile(path.join(dir,'independent-check.json'))),durationMs:report.durationMs,
    workerCredits:analysis.unobservedWorkerSessions?.length?null:report.workerAiCredits,supervisorCredits:analysis.supervisorCredits??null,recoveries:durableClosed?Math.max(report.failures.length,(analysis.clientStructuredFailures?.length??0)+(analysis.clientToolErrors?.length??0)):0,recoveryCostIncluded:true,failureCauses,
    workerUsage:report.modelUsage,supervisorTokens:analysis.supervisorTokens,supervisorModel:analysis.supervisorModel,supervisorRuntimeIdentity:analysis.supervisorRuntimeIdentity,
    compliance:{controlledInputsMatch:check.controlledInputsMatch,capabilityEvidence:check.capabilityEvidence,nativeCalls:analysis.nativeCalls,supervisorIdentityMatchesRequest:analysis.supervisorIdentityMatchesRequest},friction:analysis.supervisorScenarioMetricsAtReport,
    toolTimes:analysis.byTool,workerTools:analysis.workerTools,largestGapMs:analysis.largestGapBetweenFacadeCallsMs,sourceHashes:check.sourceHashes,reportPath:path.join(dir,'report.json')});
  }
  const result=compareCheapPair(record,{arms:outcomes});await writeFile(path.join(p.dir,'comparison.json'),JSON.stringify(result,null,2),{flag:'wx'});
  statuses.push({id:p.id,status:'paired',comparison:path.join(p.dir,'comparison.json')});
  console.log(JSON.stringify({event:'pair-done',pair:p.id,discordance:result.oracleDiscordance,arms:outcomes.map(a=>({variant:a.variant,quality:a.oraclePassed,closed:a.durableClosed,seconds:a.durationMs/1000,credits:a.workerCredits,causes:a.failureCauses}))}));
 }
 await Promise.all(Array.from({length:Math.min(concurrency,selected.length)},async()=>{while(!interrupted&&next<selected.length){const p=selected[next++];await pair(p);}}));
 const summary={finishedAt:new Date().toISOString(),requested:ids,statuses,complete:statuses.length===ids.length&&statuses.every(s=>s.status==='paired')};
 await writeFile(path.join(plan.root,'execution-'+Date.now()+'.json'),JSON.stringify(summary,null,2),{flag:'wx'});return summary;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const args=process.argv.slice(2),opt=(key,fallback)=>args.includes('--'+key)?args[args.indexOf('--'+key)+1]:fallback;
  if(args.includes('--live')===args.includes('--prepare-only'))throw Error('Choose exactly one: --prepare-only or --live');
  const existing=opt('cohort',null);let plan;
  if(existing)plan=JSON.parse(await readFile(path.join(path.resolve(existing),'plan.json'),'utf8'));
  else plan=await preparePairedCohort({outputRoot:opt('output-root',path.join(os.homedir(),'.cache/copilot-orchestrator/benchmarks')),runtimeRoot:opt('runtime-root',path.join(os.homedir(),'.local/share/copilot-orchestrator-v4')),modelsConfig:opt('models-config',path.join(os.homedir(),'.config/copilot-orchestrator/models.json')),timeout:Number(opt('timeout','300')),taskIds:opt('tasks',pairedTasks.map(t=>t.id).join(',')).split(','),clients:opt('clients','agy,codex').split(',')});
  console.log(JSON.stringify({event:'cohort',root:plan.root,pairs:plan.pairs.length,registeredBeforeExecution:true}));
  if(args.includes('--live')){const result=await runPairedCohort(plan,{ids:opt('run-tasks',plan.pairs.map(p=>p.id).join(',')).split(','),concurrency:Number(opt('concurrency','2'))});if(!result.complete)process.exitCode=1;}
  else if(!args.includes('--prepare-only'))throw Error('Use --prepare-only or --live');
 }catch(error){console.error(error.stack);process.exitCode=1;}
}
