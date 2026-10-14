import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {previewWorkerMaintenance,interruptWorkerForMaintenance,orchestrationProcesses,EXCLUSIVE_ATTESTATION} from '../dist/worker-maintenance.js';
import {workerBlockerNext,processIdentity} from '../dist/worker-lifecycle.js';
import {withStateLock} from '../dist/state-lock.js';
import {registerSupervisorFacade} from '../dist/supervisor-facade.js';
import {assertInstallationIdle} from './install-process-check.mjs';
import {buildFingerprint} from './build-fingerprint.mjs';
import {execFileSync} from 'node:child_process';
import {stageRealCandidate,finishRealCandidate} from './support/audit-fixture.mjs';
async function fixture(fn){const dir=await mkdtemp(path.join(os.tmpdir(),'orch-maintenance-'));try{return await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}}
const quiet=async()=>({processes:[],uncertain:[]});
async function setup(dir){const root=path.join(dir,'.orchestrator');await mkdir(path.join(root,'tasks'),{recursive:true});await writeFile(path.join(root,'tasks','T.json'),JSON.stringify({id:'T',workerSessions:['legacy'],requirementVersion:1}));const worker={sessionId:'legacy',taskId:'T',status:'running',updatedAt:'2026-10-07T22:55:36.546Z',lastRunId:'never-persisted'};const file=path.join(root,'workers.json');await writeFile(file,JSON.stringify({workers:[worker]}));const preview=await previewWorkerMaintenance(dir,'T','legacy');return {root,file,worker,input:{workspace:dir,taskId:'T',sessionId:'legacy',expectedDigest:preview.expectedDigest,attestation:EXCLUSIVE_ATTESTATION}};}
test('legacy recovery stops deterministically and never points back into reconcile',()=>{
 const args=['/fixture','T',[{sessionId:'legacy',ownerActivity:'unknown',recoverable:false}]];
 const next=workerBlockerNext(...args);assert.equal(next.stop,true);assert.equal(next.noAutomaticRetry,true);assert.equal(next.tool,undefined);assert.equal(next.maintenance.mode,'read_only_preview');assert.deepEqual(workerBlockerNext(...args),next);
 assert.equal(workerBlockerNext('/fixture','T',[{sessionId:'dead',recoverable:true}]).action,'reconcile');
 assert.equal(workerBlockerNext('/fixture','T',[{sessionId:'remote',ownerActivity:'alive'}]).reason,'worker_active_in_other_process');
 assert.equal(workerBlockerNext('/fixture','T',[{sessionId:'live',activeInProcess:true}]).tool,'work_wait');
});
test('preview is read-only; exact interruption is audited, timestamp-preserving and idempotent',()=>fixture(async dir=>{
 const {root,file,worker,input}=await setup(dir),before=await readFile(file,'utf8');
 const files=await readdir(root);await previewWorkerMaintenance(dir,'T','legacy');assert.deepEqual(await readdir(root),files);assert.equal(await readFile(file,'utf8'),before);
 await assert.rejects(interruptWorkerForMaintenance({...input,attestation:''},quiet),/ATTESTATION/);
 await assert.rejects(interruptWorkerForMaintenance({...input,expectedDigest:'0'.repeat(64)},quiet),/SNAPSHOT_CHANGED/);
 await assert.rejects(interruptWorkerForMaintenance(input,async()=>({processes:[{pid:1,program:'node'}],uncertain:[]})),/NOT_QUIESCENT/);
 await assert.rejects(interruptWorkerForMaintenance(input,async()=>({processes:[],uncertain:['1']})),/NOT_QUIESCENT/);
 assert.equal(await readFile(file,'utf8'),before);
 const result=await interruptWorkerForMaintenance(input,quiet);assert.equal(result.changed,true);
 const retired=JSON.parse(await readFile(file,'utf8')).workers[0];assert.equal(retired.status,'failed');assert.equal(retired.updatedAt,worker.updatedAt);
 const receipt=JSON.parse(await readFile(path.join(root,'maintenance',result.receiptId),'utf8'));assert.deepEqual(receipt.priorWorker,worker);assert.equal(receipt.attestation,EXCLUSIVE_ATTESTATION);
 assert.equal((await interruptWorkerForMaintenance(input,quiet)).changed,false);
}));
test('maintenance rejects concurrent task execution, live owners and changed snapshots',()=>fixture(async dir=>{
 const {file,worker,input}=await setup(dir);
 await withStateLock(dir,'execution:T',()=>assert.rejects(interruptWorkerForMaintenance(input,quiet),/IN_PROGRESS/));
 await writeFile(file,JSON.stringify({workers:[{...worker,ownerProcess:processIdentity()}]}));
 await assert.rejects(interruptWorkerForMaintenance(input,quiet),/SNAPSHOT_CHANGED/);
 const preview=await previewWorkerMaintenance(dir,'T','legacy');
 await assert.rejects(interruptWorkerForMaintenance({...input,expectedDigest:preview.expectedDigest},quiet),/OWNER_ALIVE/);
}));
test('process census detects runtime arguments and unreadable entries, not quoted shell text',()=>fixture(async dir=>{
 for(const id of ['101','102','103'])await mkdir(path.join(dir,id));
 await writeFile(path.join(dir,'101','cmdline'),'node\0/install/bin/mcp-launcher.mjs\0');
 await writeFile(path.join(dir,'102','cmdline'),'bash\0-c\0echo /install/bin/mcp-launcher.mjs hello\0');
 await mkdir(path.join(dir,'103','cmdline'));
 const result=await orchestrationProcesses(dir);assert.deepEqual(result.processes,[{pid:101,program:'node'}]);assert.deepEqual(result.uncertain,['103']);
}));
test('reconcile rejects guessed parameters with exact schema and telemetry reports blockages',()=>fixture(async workspace=>{
 const handlers=new Map();registerSupervisorFacade((name,config,handler)=>handlers.set(name,{config,handler}),async()=>{throw Error('must not dispatch invalid input');});
 const {config,handler}=handlers.get('work_decide');
 const input=config.inputSchema.parse({workspace,taskId:'T',requestId:'request',client:'fixture',action:'reconcile',parameters:{force:true,sessionId:'legacy'}});
 const result=JSON.parse((await handler(input,{})).content[0].text);assert.equal(result.blocked,true);assert.equal(result.parameterSchema.additionalProperties,false);assert.equal(result.issues[0].path.length,0);
 const action=JSON.parse((await handler(config.inputSchema.parse({...input,action:'terminate'}),{})).content[0].text);assert(action.allowedActions.enum.includes('reconcile'));
}));
test('content fingerprints change with dirty inputs and installer never kills active runtimes',()=>fixture(async dir=>{
 await mkdir(path.join(dir,'src'));await writeFile(path.join(dir,'src','a.ts'),'one');const before=await buildFingerprint(dir);assert.equal(before,await buildFingerprint(dir));await writeFile(path.join(dir,'src','a.ts'),'two');assert.notEqual(await buildFingerprint(dir),before);
 const installer=await readFile(new URL('../install.sh',import.meta.url),'utf8');assert(!/pkill|kill -KILL/.test(installer));assert.match(installer,/installed_inputs_sha256/);
 assert(!/pkill/.test(await readFile(new URL('./repair-antigravity.mjs',import.meta.url),'utf8')));
}));

test('installation preflight refuses active absolute and relative runtime paths before copying',()=>fixture(async dir=>{
 const proc=path.join(dir,'proc'),installation=path.join(dir,'install with spaces');await mkdir(proc);await mkdir(installation);
 for(const id of ['201','202'])await mkdir(path.join(proc,id));
 await writeFile(path.join(proc,'201','cmdline'),'node\0'+path.join(installation,'bin/mcp-launcher.mjs')+'\0');
 await writeFile(path.join(proc,'202','cmdline'),'node\0dist/index.js\0');await symlink(installation,path.join(proc,'202','cwd'));
 await assert.rejects(assertInstallationIdle(installation,proc),/201, 202/);
 await rm(path.join(proc,'201'),{recursive:true});await rm(path.join(proc,'202'),{recursive:true});await assertInstallationIdle(installation,proc);
 const installer=await readFile(new URL('../install.sh',import.meta.url),'utf8');assert(installer.indexOf('scripts/install-process-check.mjs')<installer.indexOf('tar -C'));
}));

test('maintenance retries safely after a receipt-only interruption and rejects foreign identity',()=>fixture(async dir=>{
 const {root,file,worker,input}=await setup(dir),receiptId=`worker-interruption-${input.expectedDigest}.json`;
 await mkdir(path.join(root,'maintenance'));await writeFile(path.join(root,'maintenance',receiptId),JSON.stringify({expectedDigest:input.expectedDigest,workspace:dir,sessionId:'legacy',priorWorker:worker,attestation:EXCLUSIVE_ATTESTATION}));
 assert.equal((await interruptWorkerForMaintenance(input,quiet)).changed,true);assert.equal((await interruptWorkerForMaintenance(input,quiet)).changed,false);
 const remote={...worker,ownerProcess:{...processIdentity(),machineId:'remote'}};await writeFile(file,JSON.stringify({workers:[remote]}));
 const preview=await previewWorkerMaintenance(dir,'T','legacy');await assert.rejects(interruptWorkerForMaintenance({...input,expectedDigest:preview.expectedDigest},quiet),/IDENTITY_AMBIGUOUS/);
}));
test('structured reconciliation blockages are failures in facade telemetry',()=>fixture(async workspace=>{
 const handlers=new Map();registerSupervisorFacade((name,config,handler)=>handlers.set(name,{config,handler}),async()=>({content:[{type:'text',text:JSON.stringify({blocked:true,reason:'worker_reconciliation_required'})}]}));
 const {config,handler}=handlers.get('work_usage');await handler(config.inputSchema.parse({workspace,kind:'trace'}),{});
 const files=await readdir(path.join(workspace,'.orchestrator','runs'));
 const call=JSON.parse(await readFile(path.join(workspace,'.orchestrator','runs',files[0]),'utf8'));assert.equal(call.success,false);assert.equal(call.failureClass,'policy');
}));

test('published legacy candidate retains proof but cannot advertise publishReady with a running worker',()=>fixture(async workspace=>{
 const {ensureSprint,createTask,saveValidationPack,loadTask,statePaths}=await import('../dist/state.js');
 const {saveArtifact}=await import('../dist/artifacts.js');const {facadeCandidateState}=await import('../dist/supervisor-facade.js');
 await ensureSprint({workspace});const repo=path.join(workspace,'repo');await mkdir(repo);execFileSync('git',['init','-q',repo]);await writeFile(path.join(repo,'seed.txt'),'seed\n');execFileSync('git',['-C',repo,'add','.']);execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','-qm','fixture']);const task=await createTask({workspace,id:'T',title:'Legacy',goal:'Existing task',repo,acceptanceCriteria:['a exports a']});
 const staged=await stageRealCandidate({workspace,repo,taskId:task.id,sessionId:'impl',file:'a.mjs',content:'export const a = 1;\n'});const candidate=staged.candidate;
 await saveArtifact(workspace,'SHADOW_VALIDATION',{candidateId:candidate.artifactId,status:'pass',fingerprint:'wrong'},{taskId:task.id,requirementVersion:1});
 const current=await loadTask(workspace,task.id);assert.equal((await facadeCandidateState(workspace,current)).candidateProofReady,false);
 const real=await finishRealCandidate(staged);const proof=real.proof;
 const validation=await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'fixture',profile:'validator',content:'FINAL',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'a exports a',status:'pass',evidence:'a.mjs passes node --check with exit 0'}],requirements:[]}});
 const worker={sessionId:'legacy',taskId:task.id,status:'running',updatedAt:'2026-01-01T00:00:00Z'};
 await writeFile(statePaths(workspace).workers,JSON.stringify({workers:[worker]}));
 const blocked=await facadeCandidateState(workspace,current);assert.equal(blocked.published,true);assert.equal(blocked.validationReady,true);assert.equal(blocked.publishReady,false);assert.equal(blocked.finalized,false);assert.equal(blocked.finalizationBlockers[0].sessionId,'legacy');
 await writeFile(statePaths(workspace).workers,JSON.stringify({workers:[{...worker,status:'failed'}]}));
 const recovered=await facadeCandidateState(workspace,current);assert.equal(recovered.publishReady,true);assert.equal(recovered.shadowValidationId,proof.artifactId);assert.equal(recovered.finalValidationPackId,validation.id);assert.equal(recovered.finalized,false);
 const {finalizeTask}=await import('../dist/task-finalization.js');
 await withStateLock(workspace,'execution:T',()=>assert.rejects(finalizeTask({workspace,taskId:task.id}),/IN_PROGRESS/));
 const {requestDecision,resolveDecision}=await import('../dist/state.js');
 const decision=await requestDecision({workspace,taskId:task.id,category:'workflow',question:'Fixture pending decision',requiresFreshUserReply:false});
 const pending=await facadeCandidateState(workspace,current);
 assert.equal(pending.validationReady,true);assert.equal(pending.publishReady,false);
 assert(pending.finalizationBlockers.some(b=>b.decisionId===decision.id));
 await assert.rejects(finalizeTask({workspace,taskId:task.id,validationId:validation.id}),/pending task decisions/);
 await resolveDecision({workspace,decisionId:decision.id,answer:'Resolved fixture decision'});
 assert.equal((await facadeCandidateState(workspace,current)).publishReady,true);
 const finalized=await finalizeTask({workspace,taskId:task.id,validationId:validation.id});
 assert.equal(finalized.task.status,'completed');assert.equal(finalized.validationId,validation.id);
 assert.equal((await facadeCandidateState(workspace,await loadTask(workspace,task.id))).finalized,true);

}));
test('readiness and finalization share the same implementation and Git freshness rules',async()=>{
 const {finalValidationFreshness}=await import('../dist/final-coverage.js');
 const validation={id:'V',createdAt:'2026-10-08T01:00:00Z'};
 assert.equal(finalValidationFreshness(validation,[],[]).ready,true);
 assert.equal(finalValidationFreshness(validation,[{role:'implementation',runId:'R',finishedAt:'2026-10-08T02:00:00Z'}],[]).reason,'validation_predates_implementation');
 assert.equal(finalValidationFreshness(validation,[],[{id:'G',kind:'commit',createdAt:'2026-10-08T02:00:00Z'}]).reason,'validation_predates_git');
 assert.equal(finalValidationFreshness({createdAt:'invalid'},[],[]).ready,false);
});

test('offline census blocks surviving bwrap sessions even without their original parent',()=>fixture(async dir=>{
 await mkdir(path.join(dir,'104'));await writeFile(path.join(dir,'104','cmdline'),'bwrap\0--new-session\0node\0worker.js\0');
 assert.deepEqual((await orchestrationProcesses(dir)).processes,[{pid:104,program:'bwrap'}]);
}));
