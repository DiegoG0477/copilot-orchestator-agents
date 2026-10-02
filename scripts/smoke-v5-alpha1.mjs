import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, link, lstat, stat } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:net';
import { protectedExec, workerSafetyHooks, revokeWorkerExecution } from '../dist/workerexec.js';
import { makeRepoReadTool, guardedSourceEdit } from '../dist/sourceio.js';
import { makeValidatorExecTool } from '../dist/validator.js';
import { makeWriterFileTool } from '../dist/writer.js';
import { taskCapabilitySource } from '../dist/capabilities.js';
import { ensureSprint, createTask, updateTask, saveEvidencePack, saveValidationPack, savePremiumProbePack, latestCurrentPackForTask, loadTask, upsertWorker, saveRun, listRuns, requestDecision, resolveDecision, listGitOperations } from '../dist/state.js';
import { snapshotRepo } from '../dist/git.js';
import { buildPatchGraph } from '../dist/patchgraph.js';
import { contextRoi, supervisorPacket } from '../dist/supervision.js';
import { compileTaskCapsule } from '../dist/context.js';
import { saveArtifact, loadArtifact, updateArtifact, updateCheckpoint, latestArtifact, listArtifactMetadata, saveCheckpoint } from '../dist/artifacts.js';
import { captureWorktree, beginRunProgress, finishRunProgress } from '../dist/progress.js';
import { authorizedHistoryOperation, rollbackHistoryHead } from '../dist/gitops.js';
const tmp=await mkdtemp('/tmp/orch-v5-alpha1-'), repo=path.join(tmp,'repo'), workspace=path.join(tmp,'state');
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
const sha=v=>createHash('sha256').update(v).digest('hex');
const policy={editProduction:true,editTests:false,runTests:false,runBuild:false,commit:false,updatedAt:new Date().toISOString()};
let listener; const originalHome=process.env.HOME;
try {
 await mkdir(repo);git('init','-q');git('config','user.email','fixture@example.test');git('config','user.name','Fixture');
 await writeFile(path.join(repo,'source.txt'),'source');await writeFile(path.join(repo,'source.test.ts'),'test');await writeFile(path.join(repo,'outside.txt'),'outside');
 git('add','source.txt','source.test.ts','outside.txt');git('commit','-qm','baseline');
 await ensureSprint({workspace,title:'V5-alpha.1',projectKey:'ALPHA'});
 const task=await createTask({workspace,repo,title:'hard capabilities',goal:'guard scoped source',acceptanceCriteria:['safe source','no host leak'],status:'active'});
 await updateTask({workspace,id:task.id,executionPolicy:policy,writeScope:{exactPaths:['source.txt','source.test.ts'],allowedDirectories:[],allowCreate:false,allowDelete:false}});
 const caps=taskCapabilitySource(workspace,task.id,'implementation');
 const reader=makeRepoReadTool(repo);
 const first=await reader.handler({operation:'read',path:'source.txt',maxLines:20},{});assert.equal(first.sha256,sha('source'));
 await guardedSourceEdit(repo,caps,{path:'source.txt',content:'allowed',expectedHash:first.sha256});
 await assert.rejects(guardedSourceEdit(repo,caps,{path:'source.txt',content:'stale',expectedHash:first.sha256}),/SOURCE_CONFLICT/);
 await assert.rejects(guardedSourceEdit(repo,caps,{path:'outside.txt',content:'bad',expectedHash:sha('outside')}),/WRITE_SCOPE_DENIED/);
 await assert.rejects(guardedSourceEdit(repo,caps,{path:'source.test.ts',content:'bad',expectedHash:sha('test')}),/tests? edits prohibited/);
 await assert.rejects(guardedSourceEdit(repo,caps,{path:'source.txt',operation:'delete',expectedHash:sha('allowed')}),/deletion not authorized/);
 const large='unchanged prefix\n'.repeat(5000)+'TARGET OLD\n'+'unchanged suffix\n'.repeat(5000);await writeFile(path.join(repo,'large.txt'),large);
 await updateTask({workspace,id:task.id,writeScope:{exactPaths:['source.txt','source.test.ts','large.txt'],allowedDirectories:[],allowCreate:false,allowDelete:false}});
 const largeRead=await reader.handler({operation:'read',path:'large.txt',maxLines:20},{});assert.equal(largeRead.sha256,sha(large));assert.ok(largeRead.output.length<large.length);
 await guardedSourceEdit(repo,caps,{path:'large.txt',expectedHash:largeRead.sha256,edits:[{oldText:'TARGET OLD',newText:'TARGET NEW'}]});const largeAfter=large.replace('TARGET OLD','TARGET NEW');assert.equal(await readFile(path.join(repo,'large.txt'),'utf8'),largeAfter);
 await assert.rejects(guardedSourceEdit(repo,caps,{path:'large.txt',expectedHash:sha(largeAfter),edits:[{oldText:'unchanged prefix',newText:'bad'}]}),/SOURCE_PATCH_AMBIGUOUS/);assert.equal(await readFile(path.join(repo,'large.txt'),'utf8'),largeAfter);await rm(path.join(repo,'large.txt'));

 for(const [program,args] of [['bash',['-lc','touch marker']],['npm',['test']],['npm',['run','build']],['python3',['-c','print(1)']],['mvn',['test']],['mvn',['package']],['docker',['ps']]]) await assert.rejects(protectedExec(repo,program,args,'.',1000,caps),/EXECUTION_POLICY_DENIED/);
 assert.equal((await protectedExec(repo,'cat',['source.txt'],'.',1000,caps)).stdout,'allowed');
 await assert.rejects(makeValidatorExecTool(repo,['focused_tests'],workspace,caps).handler({program:'npm',args:['test'],timeoutMs:1000},{}),/EXECUTION_POLICY_DENIED/);
 await assert.rejects(makeWriterFileTool(repo,['outside.txt'],caps).handler({path:'outside.txt',content:'bad'},{}),/WRITE_SCOPE_DENIED/);
 assert.equal((await workerSafetyHooks(repo,caps).onPreToolUse({toolName:'read_file',toolArgs:{path:'/etc/shadow'}})).permissionDecision,'deny');
 // Manifest narrowing and operation flags apply to native source creation/deletion.
 await updateTask({workspace,id:task.id,writeScope:{exactPaths:['new/nested.txt'],allowedDirectories:[],allowCreate:true,allowDelete:true}});
 await guardedSourceEdit(repo,caps,{path:'new/nested.txt',operation:'create',content:'new'});
 await guardedSourceEdit(repo,caps,{path:'new/nested.txt',operation:'delete',expectedHash:sha('new')});
 const secret=path.join(tmp,'host-secret');await writeFile(secret,'host-sentinel');await symlink(secret,path.join(repo,'escape'));
 await assert.rejects(reader.handler({operation:'read',path:'escape',maxLines:20},{}),/escapes/);
 await assert.rejects(guardedSourceEdit(repo,caps,{path:'escape',content:'bad',expectedHash:sha('host-sentinel')}),/symlink/);
 await link(secret,path.join(repo,'hardlink'));
 await assert.rejects(reader.handler({operation:'read',path:'hardlink',maxLines:20},{}),/hardlink/);
 await assert.rejects(protectedExec(repo,'cat',['hardlink'],'.',1000,caps),/hardlink/);await rm(path.join(repo,'hardlink'));
 await mkdir(path.join(repo,'node_modules'));await link(secret,path.join(repo,'node_modules','hidden-hardlink'));await assert.rejects(protectedExec(repo,'cat',['node_modules/hidden-hardlink'],'.',1000,caps),/hardlink/);await rm(path.join(repo,'node_modules'),{recursive:true});
 const hostSocket=path.join(tmp,'host.sock'),socketServer=createServer();await new Promise(r=>socketServer.listen(hostSocket,r));try{await link(hostSocket,path.join(repo,'host-service.sock'));await assert.rejects(protectedExec(repo,'cat',['source.txt'],'.',1000,caps),/non-regular host entry/);}finally{await new Promise(r=>socketServer.close(r));await rm(path.join(repo,'host-service.sock'));}

 // Minimal mounts, host environment and host loopback isolation, including a live listener.
 process.env.ORCH_HOST_SECRET='private-env';
 const hostModules=path.join(tmp,'host-modules');await mkdir(hostModules);await writeFile(path.join(hostModules,'orchestrator-host-sentinel.cjs'),'module.exports="host-secret"');process.env.NODE_PATH=hostModules;
 const hostHome=path.join(tmp,'host-home');await mkdir(path.join(hostHome,'.ssh'),{recursive:true});await writeFile(path.join(hostHome,'.ssh','fixture-key'),'host-HOME-sentinel');process.env.HOME=hostHome;
 const openCaps={executionPolicy:{...policy,editTests:true,runTests:true,runBuild:true},writeScope:{exactPaths:['source.txt'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 await writeFile(path.join(repo,'package.json'),JSON.stringify({scripts:{'test:fixture':'node fixture.cjs'}}));
 await writeFile(path.join(repo,'fixture.cjs'),`const fs=require('fs'),cp=require('child_process'),net=require('net'); const mode=process.argv[2];
 if(mode==='env'){if(process.env.HOME!=='/home/worker'||process.env.ORCH_HOST_SECRET||['/etc/shadow',${JSON.stringify(secret)},${JSON.stringify(path.join(hostHome,'.ssh','fixture-key'))},${JSON.stringify(path.join(tmp,'state'))}].some(p=>fs.existsSync(p)))process.exit(2);}
 if(mode==='env'){try{require('orchestrator-host-sentinel.cjs');process.exit(2);}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;}if(process.env.NODE_PATH===${JSON.stringify(hostModules)})process.exit(2);}
 if(mode==='fds') process.stdout.write(cp.execFileSync('/usr/bin/python3',['-I','-S','-c',"import os; print([n for n in os.listdir('/proc/self/fd') if n not in ('0','1','2') and os.path.exists('/proc/self/fd/'+n)])"]));
 if(mode==='scope') for(const p of ['outside.txt','source.test.ts','created.txt','source.txt']){try{fs.writeFileSync(p,'bad');process.exitCode=2;}catch(e){if(e.code!=='EROFS'&&e.code!=='EACCES')throw e;}}
 if(mode==='network'){const s=net.connect(+process.argv[3],'127.0.0.1');s.on('connect',()=>{s.end();});s.on('error',()=>process.exit(2));setTimeout(()=>{s.destroy();process.exit(3);},200).unref();}
 if(mode==='sleep') setTimeout(()=>{},20000);
 `);
 const invoke=(mode,extra=[],more={})=>protectedExec(repo,'npm',['run','test:fixture','--',mode,...extra],'.',10000,{...openCaps,...more});
 const envResult=await invoke('env');assert.equal(envResult.exitCode,0,envResult.stderr);
 const fds=await invoke('fds');assert.match(fds.stdout,/\[\]/);
 // Inspect the direct command process, before a child runner can close its own inherited FDs.
 const directFds=await protectedExec(repo,'ls',['-1','/proc/self/fd'],'.',1000,openCaps);assert.equal(directFds.exitCode,0,directFds.stderr);assert.deepEqual(directFds.stdout.trim().split(/\s+/),['0','1','2','3']); // 3 is ls's directory iterator

 assert.equal((await invoke('scope')).exitCode,0);assert.equal(await readFile(path.join(repo,'outside.txt'),'utf8'),'outside');assert.equal(await readFile(path.join(repo,'source.test.ts'),'utf8'),'test');assert.equal(await readFile(path.join(repo,'source.txt'),'utf8'),'allowed');
 listener=createServer(s=>s.end());await new Promise(r=>listener.listen(0,'127.0.0.1',r));
 const port=listener.address().port;
 for(const networkPolicy of ['none','localhost']) assert.notEqual((await invoke('network',[String(port)],{networkPolicy})).exitCode,0);
 assert.equal((await invoke('network',[String(port)],{networkPolicy:'unrestricted'})).exitCode,0);
 await rm(path.join(repo,'package.json'));await rm(path.join(repo,'fixture.cjs'));
 // Current task and PLAN scope are an intersection, including empty slice authority.
 const plan=await savePremiumProbePack(workspace,{taskId:task.id,sessionId:'planner',model:'fixture',sourcePackId:'EVID-fixture',content:'plan',plan:{slices:[{key:'only',allowedPaths:['source.txt']},{key:'empty',allowedPaths:[]}]}});
 await updateTask({workspace,id:task.id,writeScope:{exactPaths:['source.txt','outside.txt'],allowedDirectories:[],allowCreate:false,allowDelete:false}});
 const worker={sessionId:'scoped',taskId:task.id,repo,role:'implementation',profile:'cheap',model:'fixture',status:'completed',planId:plan.id,planSliceKey:'only',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};await upsertWorker(workspace,worker);
 const scoped=taskCapabilitySource(workspace,task.id,'implementation',[],'scoped');await assert.rejects(guardedSourceEdit(repo,scoped,{path:'outside.txt',content:'bad',expectedHash:sha('outside')}),/WRITE_SCOPE_DENIED/);
 await upsertWorker(workspace,{...worker,planSliceKey:'empty'});assert.deepEqual((await scoped()).writeScope.exactPaths,[]);await assert.rejects(guardedSourceEdit(repo,scoped,{path:'source.txt',content:'bad',expectedHash:sha('allowed')}),/WRITE_SCOPE_DENIED/);
 await upsertWorker(workspace,worker);
 await saveEvidencePack(workspace,{taskId:task.id,sessionId:'scout',model:'fixture',profile:'scout',content:'old route',recommendedAction:'deep'});
 await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator',model:'fixture',profile:'validator',content:'stop',recommendedAction:'stop'});
 await updateTask({workspace,id:task.id,acceptanceCriteriaReplace:['current criterion'],requirementRevisionSummary:'v2 requirements'});
 for(const kind of ['EVID','VALID','PLAN'])assert.equal(await latestCurrentPackForTask(workspace,kind,task.id),null);
 const capsule=await compileTaskCapsule(workspace,task.id,'implementation');assert.equal(capsule.knownEvidence,null);assert.equal(capsule.nextPermittedAction,'refresh_evidence_and_plan');await assert.rejects(compileTaskCapsule(workspace,task.id,'implementation','only'),/Unknown PLAN slice/);
 await assert.rejects(scoped(),/stale PLAN authority/);
 const late=await saveEvidencePack(workspace,{taskId:task.id,requirementVersion:1,sessionId:'old-running',model:'fixture',profile:'scout',content:'late stale result',recommendedAction:'deep'});assert.equal(await latestCurrentPackForTask(workspace,'EVID',task.id),null);
 await updateTask({workspace,id:task.id,latestEvidencePackId:late.id});assert.equal(await latestCurrentPackForTask(workspace,'EVID',task.id),null);
 // Dirty baseline attribution subtracts existing tracked/untracked work by bytes, type and mode.
 await writeFile(path.join(repo,'source.txt'),'pre-existing dirty');await writeFile(path.join(repo,'user.txt'),'pre-existing untracked');
 const baseline=await snapshotRepo(workspace,repo);await updateTask({workspace,id:task.id,baselineSnapshotId:baseline.snapshotId});
 await writeFile(path.join(repo,'outside.txt'),'worker change');const graph=await buildPatchGraph(workspace,task.id,{queryGraph:false});assert.ok(graph.manifest.changedFiles.includes('source.txt'));assert.deepEqual(graph.manifest.workerChangedFiles,['outside.txt']);
 // Window progress uses actual blobs rather than edit tool telemetry or historical acceptance.
 await upsertWorker(workspace,{...worker,planId:null,planSliceKey:null});await updateTask({workspace,id:task.id,executionPolicy:{...policy,editTests:true},writeScope:{exactPaths:['source.txt'],allowedDirectories:[],allowCreate:false,allowDelete:false}});
 await beginRunProgress(workspace,{...worker,planId:null,planSliceKey:null});await writeFile(path.join(repo,'source.txt'),'blob progress');await finishRunProgress(workspace,worker.sessionId);await saveRun(workspace,{runId:'observed',kind:'worker.continue',taskId:task.id,sessionId:worker.sessionId,createdAt:new Date().toISOString()});assert.equal((await listRuns(workspace)).find(r=>r.runId==='observed').progress.changedBlobCountDelta,1);
 const idle={telemetry:{usage:{inputTokens:90000},tools:{byName:{}},context:{maxUtilizationPct:0}},progress:{coverage:'observed-turn-boundaries',criteriaClosedInWindow:0,changedBlobCountDelta:0,newEvidenceDelta:0,newDecisionDelta:0}};
 await beginRunProgress(workspace,{...worker,planId:null,planSliceKey:null});await writeFile(path.join(repo,'outside.txt'),'unexpected SDK change');await assert.rejects(finishRunProgress(workspace,worker.sessionId),/WORKER_POSTCONDITION_FAILED/);assert.equal(await readFile(path.join(repo,'outside.txt'),'utf8'),'unexpected SDK change');await saveRun(workspace,{runId:'postcondition-error',kind:'worker.continue',taskId:task.id,sessionId:worker.sessionId,error:'scope violation',createdAt:new Date().toISOString()});
 assert.equal(contextRoi([idle],7).action,'diagnose');assert.equal(contextRoi([{...idle,progress:{...idle.progress,changedBlobCountDelta:1}}],7).action,'continue');assert.equal(contextRoi([{...idle,progress:{...idle.progress,newEvidenceDelta:1}}],7).action,'continue');assert.equal(contextRoi([{telemetry:{}}],7).fieldCoverage.inputTokens.completeness,'absent');assert.equal(contextRoi([{telemetry:{}}],7).inputTokens,null);
 // Immutable ART IDs and UUID checkpoint state; latest lookup avoids loading old payloads after warmup.
 const art=await saveArtifact(workspace,'TEST_ART',{content:'immutable'},{taskId:task.id});const original=await loadArtifact(workspace,art.artifactId);assert.equal((await saveArtifact(workspace,'TEST_ART',{content:'immutable'},{taskId:task.id})).artifactId,art.artifactId);assert.equal((await loadArtifact(workspace,art.artifactId)).createdAt,original.createdAt);await assert.rejects(updateArtifact(workspace,art.artifactId,{content:'mutation'}),/immutable/);
 const checkpoint=await saveCheckpoint(workspace,{status:'reserved'},{taskId:task.id});assert.match(checkpoint.artifactId,/^CHK-/);await updateCheckpoint(workspace,checkpoint.artifactId,{status:'complete'});assert.equal((await loadArtifact(workspace,checkpoint.artifactId)).payload.status,'complete');
 for(let i=0;i<20;i++)await saveArtifact(workspace,'TEST_LATEST',{content:'history-'+i+'x'.repeat(10000)},{taskId:task.id});const newest=await latestArtifact(workspace,'TEST_LATEST',task.id);const metas=await listArtifactMetadata(workspace,'TEST_LATEST',task.id);assert.equal(metas.length,20);assert.equal('payload' in metas[0],false);await writeFile(path.join(workspace,'.orchestrator','artifacts',metas[0].artifactId+'.json'),'corrupt historical payload');assert.equal((await latestArtifact(workspace,'TEST_LATEST',task.id)).artifactId,newest.artifactId);
 const restartedArtifacts=await import('../dist/artifacts.js?restart=alpha1');assert.equal((await restartedArtifacts.latestArtifact(workspace,'TEST_LATEST',task.id)).artifactId,newest.artifactId);
 // Revocation aborts a running broader process before the policy mutation is acknowledged.
 const authorityKey=`${workspace}:${task.id}`;const started=Date.now();const running=protectedExec(repo,'sleep',['20'],'.',30000,{...openCaps,authorityKey});await new Promise(r=>setTimeout(r,150));let changed=false;await revokeWorkerExecution(authorityKey,async()=>{changed=true;});assert.ok(changed);assert.ok(Date.now()-started<5000);assert.notEqual((await running).exitCode,0);
 // Safe CAS recovery restores only the captured branch; concurrent index/worktree and ref mutations survive.
 await rm(path.join(repo,'escape'));await rm(path.join(repo,'user.txt'));git('add','source.txt','outside.txt');git('commit','-qm','before rollback');
 const previousHead=git('rev-parse','HEAD'),branchRef=git('symbolic-ref','HEAD');
 const worktreeHash=sha(JSON.stringify(Object.entries(await captureWorktree(repo)).sort(([a],[b])=>a.localeCompare(b))));const indexHash=sha(await readFile(git('rev-parse','--path-format=absolute','--git-path','index')));
 const producedHead=git('commit-tree',git('rev-parse','HEAD^{tree}'),'-p',previousHead,'-m','temporary');git('update-ref',branchRef,producedHead,previousHead);
 assert.equal((await rollbackHistoryHead(repo,{branchRef,previousHead,producedHead,before:{indexHash,worktreeHash}})).verified,true);assert.equal(git('rev-parse','HEAD'),previousHead);
 git('update-ref',branchRef,producedHead,previousHead);await writeFile(path.join(repo,'source.txt'),'concurrent user work');const preserve=await rollbackHistoryHead(repo,{branchRef,previousHead,producedHead,before:{indexHash,worktreeHash}});assert.equal(preserve.verified,false);assert.equal(await readFile(path.join(repo,'source.txt'),'utf8'),'concurrent user work');assert.equal(git('rev-parse','HEAD'),previousHead);
 const otherHead=git('commit-tree',git('rev-parse','HEAD^{tree}'),'-p',previousHead,'-m','concurrent ref');git('update-ref',branchRef,otherHead,previousHead);assert.equal((await rollbackHistoryHead(repo,{branchRef,previousHead,producedHead,before:{indexHash,worktreeHash}})).attempted,false);assert.equal(git('rev-parse','HEAD'),otherHead);
 // Inject a postcondition failure through a local Git fixture, exercising automatic recovery inside the operator.
 git('restore','source.txt');await updateTask({workspace,id:task.id,executionPolicy:{...policy,commit:true}});
 const amendDecision=await requestDecision({workspace,taskId:task.id,category:'git',question:'Exactly amend the fixture message',requiresFreshUserReply:true});
 const amendAuthorization={repo,operation:'amend_message',expectedHead:otherHead,target:null,message:'fixture amendment',until:new Date(Date.now()+60000).toISOString()};
 await resolveDecision({workspace,decisionId:amendDecision.id,answer:JSON.stringify(amendAuthorization),resolutionCode:'authorize_git_history',freshUserReply:true});
 const shimDir=path.join(tmp,'git-shim'), marker=path.join(tmp,'fault-once');await mkdir(shimDir);
 const realGit=execFileSync('which',['git'],{encoding:'utf8'}).trim();
 const shim=`#!${process.execPath}
const fs=require('fs');const cp=require('child_process');const args=process.argv.slice(2);const marker=${JSON.stringify(marker)};const previous=${JSON.stringify(otherHead)};if(args[2]==='rev-parse'&&args[3]==='HEAD'&&fs.existsSync(marker)){fs.unlinkSync(marker);process.stdout.write(previous+String.fromCharCode(10));process.exit(0);}try{const result=cp.execFileSync(${JSON.stringify(realGit)},args,{stdio:['pipe','pipe','pipe']});if(args[2]==='update-ref'&&args[3]===${JSON.stringify(branchRef)}&&args[4]!==previous)fs.writeFileSync(marker,'fault');process.stdout.write(result);}catch(e){process.stderr.write(e.stderr||e.message);process.exit(e.status||1);}
`;
 await writeFile(path.join(shimDir,'git'),shim,{mode:0o755});const oldPath=process.env.PATH;process.env.PATH=shimDir+path.delimiter+oldPath;
 try {await assert.rejects(authorizedHistoryOperation({workspace,taskId:task.id,repo,decisionId:amendDecision.id,operation:'amend_message',expectedHead:otherHead,message:'fixture amendment'}),/GIT_HISTORY_ROLLED_BACK/);}finally{process.env.PATH=oldPath;}
 assert.equal(git('rev-parse','HEAD'),otherHead);assert.ok((await listGitOperations(workspace,task.id)).some(r=>r.data.status==='rolled_back'&&r.data.rollback.verified));
 console.log('V5-alpha.1: hard policies/scopes, host isolation, freshness, real blob progress, immutable artifacts, lazy metadata, revocation and CAS recovery passed');
} finally { if(listener)await new Promise(r=>listener.close(r));delete process.env.ORCH_HOST_SECRET;if(originalHome==null)delete process.env.HOME;else process.env.HOME=originalHome;await rm(tmp,{recursive:true,force:true}); }
