import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { protectedExec, makeWorkerExecTool } from '../dist/workerexec.js';
import { taskCapabilitySource } from '../dist/capabilities.js';
import { guardedSourceEdit } from '../dist/sourceio.js';
import { captureWorktree, blobDelta } from '../dist/progress.js';
import { saveArtifact, makeArtifactReadTool, loadArtifact } from '../dist/artifacts.js';
import { compileTaskCapsule } from '../dist/context.js';
import { enforceImplementationGovernor } from '../dist/policy.js';
import { ensureSprint, createTask, updateTask, loadTask, saveEvidencePack, latestCurrentPackForTask, requestDecision, resolveDecision, loadSprint, sprintContext } from '../dist/state.js';
import { validatedOutputDirs, taskCaches } from '../dist/execstorage.js';
const tmp=await fs.mkdtemp('/tmp/orch-v5-alpha2-'),repo=path.join(tmp,'repo'),workspace=path.join(tmp,'state');
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
const sha=v=>createHash('sha256').update(v).digest('hex');
const policy={editProduction:true,editTests:true,runTests:true,runBuild:true,commit:false,networkPolicy:'unrestricted',updatedAt:new Date().toISOString()};
try {
 await fs.mkdir(repo);git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.test');
 await fs.writeFile(path.join(repo,'source.txt'),'original',{mode:0o640});
 await fs.writeFile(path.join(repo,'Hello.java'),'public class Hello { public static void main(String[] args) {} }');
 await fs.writeFile(path.join(repo,'.gitignore'),'target/\nbuild/\ndist/\n');
 await fs.writeFile(path.join(repo,'package.json'),JSON.stringify({scripts:{build:'node build.cjs','test:cache':'node cache.cjs'}}));
 await fs.writeFile(path.join(repo,'build.cjs'),`const fs=require('fs'),assert=require('assert').strict;
 const rejected=[];for(const action of [()=>fs.writeFileSync('source.txt','BAD'),()=>fs.truncateSync('source.txt',0),()=>fs.unlinkSync('source.txt'),()=>fs.renameSync('source.txt','renamed'),()=>fs.chmodSync('source.txt',0o777),()=>fs.writeFileSync('new.txt','BAD'),()=>fs.writeFileSync('.git/HEAD','BAD')]) {try{action();rejected.push(false);}catch(e){rejected.push(e.code==='EROFS'||e.code==='EACCES');}}
 assert.ok(rejected.every(Boolean));assert.equal(fs.readFileSync('source.txt','utf8'),'original');
 assert.ok(!fs.existsSync('target/from-previous-run'));fs.writeFileSync('target/from-previous-run','private');fs.writeFileSync('module/target/output','private-nested');
 console.log('private build outputs work, source RO');
 `);
 await fs.writeFile(path.join(repo,'cache.cjs'),`const fs=require('fs'),assert=require('assert').strict;const p=process.env.npm_config_cache+'/fixture';console.log(fs.existsSync(p)?'warm-cache':'cold-cache');fs.writeFileSync(p,'cached');`);
 git('add','.');git('commit','-qm','fixture');
 await ensureSprint({workspace,title:'alpha2',projectKey:'A2'});
 const task=await createTask({workspace,repo,title:'second review',goal:'safety',status:'active'});
 await updateTask({workspace,id:task.id,executionPolicy:{...policy,outputDirs:['target','module/target'],caches:['npm']},writeScope:{exactPaths:['source.txt','created.txt'],allowedDirectories:[],allowCreate:true,allowDelete:true}});
 const source=taskCapabilitySource(workspace,task.id,'implementation');
 // Direct Git/deploy/unsupported entry points remain denied. Supported wrappers
 // now run in the same namespace; test the actual source/metadata boundary.
 for(const [program,args] of [['git',['push','origin','HEAD:foo']],['docker',['ps']],['perl',['-e','system("git push")']],['env',['bash','-c','git push']],['npx',['-c','git push']],['npm',['exec','bash']],['npm',['run','arbitrary']]])await assert.rejects(protectedExec(repo,program,args,'.',10000,source),/DENIED/);
 for(const [program,args] of [['bash',['-lc','echo BAD > .git/HEAD']],['sh',['-c','echo BAD > source.txt']],['python3',['-c',"open('.git/HEAD','w').write('BAD')"]],['node',['-e',"require('fs').writeFileSync('source.txt','BAD')"]]]){
   const denied=await protectedExec(repo,program,args,'.',10000,source);assert.notEqual(denied.exitCode,0);assert.equal(await fs.readFile(path.join(repo,'source.txt'),'utf8'),'original');assert.equal(git('log','-1','--format=%s'),'fixture');
 }
 await fs.copyFile('/usr/bin/bash',path.join(repo,'cat'));await fs.chmod(path.join(repo,'cat'),0o755);await assert.rejects(protectedExec(repo,path.join(repo,'cat'),['-c','git push'],'.',1000,source),/DENIED/);await fs.rm(path.join(repo,'cat'));
 await fs.symlink('/usr/bin/bash',path.join(repo,'npm'));await assert.rejects(protectedExec(repo,path.join(repo,'npm'),['-c','git push'],'.',1000,source),/DENIED/);await fs.rm(path.join(repo,'npm'));
 const tool=makeWorkerExecTool(repo,workspace,source);
 for(let i=0;i<2;i++) { const build=await tool.handler({program:'npm',args:['run','build'],cwd:'.',timeoutMs:15000},{});assert.equal(build.exitCode,0,build.stderr);assert.match(build.stdout,/private build outputs/);assert.equal(build.sandboxMetrics.sourceWritableMounts,0);assert.ok(build.sandboxMetrics.descriptorCount<40);const a=await loadArtifact(workspace,build.artifactId);assert.equal(a.metadata.taskId,task.id); }
 // Installed Java compilation validates toolchain aliases/config plus tmpfs output.
 if((await import('node:fs')).existsSync('/usr/bin/javac')) {const java=await tool.handler({program:'javac',args:['-d','target','Hello.java'],cwd:'.',timeoutMs:30000},{});assert.equal(java.exitCode,0,java.stderr);}
 assert.equal(await fs.readFile(path.join(repo,'source.txt'),'utf8'),'original');assert.equal((await fs.stat(path.join(repo,'source.txt'))).mode&0o777,0o640);
 for(const file of ['target','module','new.txt','renamed']) await assert.rejects(fs.stat(path.join(repo,file)),/ENOENT/);
 const validate=await import('../dist/validator.js');const validated=await validate.makeValidatorExecTool(repo,['focused_tests'],workspace,source).handler({program:'npm',args:['run','test:cache'],timeoutMs:15000},{});assert.equal(validated.ok,true,validated.stderr);assert.equal((await loadArtifact(workspace,validated.artifactId)).metadata.taskId,task.id);
 const warm=await tool.handler({program:'npm',args:['run','test:cache'],cwd:'.',timeoutMs:15000},{});assert.equal(warm.exitCode,0,warm.stderr);assert.match(warm.stdout,/warm-cache/);
 const other=await createTask({workspace,repo,title:'isolated cache',goal:'cache'});await updateTask({workspace,id:other.id,executionPolicy:{...policy,caches:['npm']}});
 const cold=await makeWorkerExecTool(repo,workspace,taskCapabilitySource(workspace,other.id,'implementation')).handler({program:'npm',args:['run','test:cache'],cwd:'.',timeoutMs:15000},{});assert.equal(cold.exitCode,0,cold.stderr);assert.match(cold.stdout,/cold-cache/);
 for(const dirs of [['.git/target'],['../target'],['target','target/build'],['source.txt'],['module/../target']]) assert.throws(()=>validatedOutputDirs(repo,dirs),/OUTPUT_SCOPE_DENIED/);
 await fs.mkdir(path.join(repo,'target'));await fs.writeFile(path.join(repo,'target','tracked.txt'),'must not hide');git('add','-f','target/tracked.txt');assert.throws(()=>validatedOutputDirs(repo,['target']),/hide/);git('reset','-q','HEAD','target/tracked.txt');await fs.rm(path.join(repo,'target'),{recursive:true});
 await fs.mkdir(path.join(repo,'module'));await fs.writeFile(path.join(repo,'module','target'),'untracked source');assert.throws(()=>validatedOutputDirs(repo,['module/target']),/non-directory/);await fs.rm(path.join(repo,'module'),{recursive:true});
 await fs.symlink(tmp,path.join(repo,'alias'));assert.throws(()=>validatedOutputDirs(repo,['alias/target']),/symlink/);await fs.rm(path.join(repo,'alias'));
 const cache=taskCaches(workspace,repo,task.id,['npm'])[0];assert.equal((await fs.stat(cache.source)).mode&0o777,0o700);const secret=path.join(tmp,'secret');await fs.writeFile(secret,'host secret');await fs.link(secret,path.join(cache.source,'alias'));await assert.rejects(tool.handler({program:'npm',args:['run','test:cache'],cwd:'.',timeoutMs:15000},{}),/hardlink/);await fs.rm(path.join(cache.source,'alias'));
 // Flat output skeletons/large argv fail before hitting EMFILE/ARG_MAX; no FD leak.
 const fdBefore=(await fs.readdir('/proc/self/fd')).length;
 for(let i=0;i<260;i++)await fs.writeFile(path.join(repo,`flat-${i}.txt`),'source');
 try{await assert.rejects(tool.handler({program:'cat',args:['source.txt'],cwd:'.',timeoutMs:1000},{}),/OUTPUT_LAYOUT_DENIED/);}finally{for(let i=0;i<260;i++)await fs.rm(path.join(repo,`flat-${i}.txt`));}
 assert.equal((await fs.readdir('/proc/self/fd')).length,fdBefore);
 await assert.rejects(tool.handler({program:'cat',args:['x'.repeat(33000)],cwd:'.',timeoutMs:1000},{}),/OUTPUT_LAYOUT_DENIED/);assert.equal((await fs.readdir('/proc/self/fd')).length,fdBefore);
 // Current-version DEC dedup/resolution/context, with historical audit retained.
 const pending=await requestDecision({workspace,taskId:task.id,category:'scope',question:'same question',persistHint:'scope_approval'});
 const route=await requestDecision({workspace,taskId:task.id,category:'escalation',question:'route v1',requiresFreshUserReply:true});await resolveDecision({workspace,decisionId:route.id,answer:'cheap',resolutionCode:'route_cheap',freshUserReply:true});
 await saveEvidencePack(workspace,{taskId:task.id,sessionId:'scout',model:'fixture',profile:'scout',content:'high coordination',recommendedAction:'default',coordinationRisk:{requiresPlanning:true,score:8,threshold:6}});
 await updateTask({workspace,id:task.id,acceptanceCriteriaReplace:['v2'],requirementRevisionSummary:'local correction',planRevisionRequired:false});
 const current=await loadTask(workspace,task.id);assert.equal(current.planningRequired,true);assert.equal(current.planRevisionRequired,true);assert.equal(await latestCurrentPackForTask(workspace,'EVID',task.id),null);
 const capsule=await compileTaskCapsule(workspace,task.id,'implementation');assert.ok(!capsule.pendingDecisions.some(d=>d.id===pending.id));assert.ok(!capsule.resolvedDecisions.some(d=>d.id===route.id));assert.equal(capsule.nextPermittedAction,'refresh_evidence_and_plan');
 assert.ok(!(await sprintContext(workspace)).pendingDecisions.some(d=>d.id===pending.id));
 await assert.rejects(resolveDecision({workspace,decisionId:pending.id,answer:'stale scope',persistAs:'scope_approval'}),/DECISION_STALE/);assert.deepEqual((await loadTask(workspace,task.id)).approvedScopeChanges,[]);
 const newDecision=await requestDecision({workspace,taskId:task.id,category:'scope',question:'same question'});assert.notEqual(newDecision.id,pending.id);assert.equal(newDecision.requirementVersion,2);
 await assert.rejects(enforceImplementationGovernor(workspace,current),/PLAN/);
 const restartedState=await import('../dist/state.js?restart=alpha2');assert.equal((await restartedState.loadTask(workspace,task.id)).planningRequired,true);
 // Worker artifact access binds the exact task, including null-task records.
 const read=makeArtifactReadTool(workspace,task.id), a=await saveArtifact(workspace,'COMMAND_OUTPUT','own',{taskId:task.id}), b=await saveArtifact(workspace,'COMMAND_OUTPUT','other',{taskId:other.id}), global=await saveArtifact(workspace,'COMMAND_OUTPUT','global',{}), profile=await saveArtifact(workspace,'CODE_PROFILE','global profile',{});
 assert.equal((await read.handler({artifactId:a.artifactId},{})).content,'own');for(const id of [b.artifactId,global.artifactId])await assert.rejects(read.handler({artifactId:id},{}),/different task/);assert.equal((await read.handler({artifactId:profile.artifactId},{})).content,'global profile');
 await assert.rejects(makeArtifactReadTool(workspace).handler({artifactId:a.artifactId},{}),/different task/);
 // Atomic replace: mode preserved, failed staging never truncates original.
 const input={path:'source.txt',content:'complete replacement',expectedHash:sha('original')};
 const rename=fs.rename;fs.rename=async()=>{throw new Error('injected pre-publication failure')};syncBuiltinESMExports();try{await assert.rejects(guardedSourceEdit(repo,source,input),/injected/);}finally{fs.rename=rename;syncBuiltinESMExports();}
 assert.equal(await fs.readFile(path.join(repo,'source.txt'),'utf8'),'original');assert.ok(!(await fs.readdir(repo)).some(f=>f.startsWith('.orchestrator-source-')));
 const probe=await fs.open(path.join(repo,'source.txt'),'r'),proto=Object.getPrototypeOf(probe);await probe.close();const sync=proto.sync;let syncCount=0;proto.sync=async function(){if(++syncCount===1)throw new Error('injected file-fsync failure');return sync.call(this)};
 try{await assert.rejects(guardedSourceEdit(repo,source,input),/injected file-fsync/);}finally{proto.sync=sync;}
 assert.equal(await fs.readFile(path.join(repo,'source.txt'),'utf8'),'original');
 syncCount=0;proto.sync=async function(){if(++syncCount===2)throw new Error('injected directory-fsync failure');return sync.call(this)};
 try{await assert.rejects(guardedSourceEdit(repo,source,input),/SOURCE_PUBLICATION_INDETERMINATE/);}finally{proto.sync=sync;}
 assert.equal(await fs.readFile(path.join(repo,'source.txt'),'utf8'),'complete replacement');assert.equal((await fs.stat(path.join(repo,'source.txt'))).mode&0o777,0o640);
 await assert.rejects(guardedSourceEdit(repo,source,input),/SOURCE_CONFLICT/);
 let calls=0;const concurrent=async()=>{if(++calls===2)await fs.writeFile(path.join(repo,'source.txt'),'external edit');return source();};await assert.rejects(guardedSourceEdit(repo,concurrent,{path:'source.txt',content:'overwrite',expectedHash:sha('complete replacement')}),/SOURCE_CONFLICT/);assert.equal(await fs.readFile(path.join(repo,'source.txt'),'utf8'),'external edit');
 calls=0;const creator=async()=>{if(++calls===2)await fs.writeFile(path.join(repo,'created.txt'),'external creator');return source();};await assert.rejects(guardedSourceEdit(repo,creator,{path:'created.txt',operation:'create',content:'worker'}),/SOURCE_CONFLICT/);assert.equal(await fs.readFile(path.join(repo,'created.txt'),'utf8'),'external creator');
 const before=await fs.stat(path.join(repo,'source.txt'));await guardedSourceEdit(repo,source,{path:'source.txt',content:'external edit',expectedHash:sha('external edit')});assert.notEqual((await fs.stat(path.join(repo,'source.txt'))).ino,before.ino);
 // Crash before publication: synced orphan temp is never promoted automatically.
 const {spawn}=await import('node:child_process'),{pathToFileURL}=await import('node:url');
 const sourceModule=pathToFileURL(path.resolve('dist/sourceio.js')).href;
 const crashFile=path.join(tmp,'crash-edit.mjs');
 const crashCode=`import {guardedSourceEdit} from ${JSON.stringify(sourceModule)};let n=0;await guardedSourceEdit(${JSON.stringify(repo)},async()=>{if(++n===2){process.stdout.write('staged\\n');await new Promise(()=>{setInterval(()=>{},1000)});}return ${JSON.stringify(await source())};},{path:'source.txt',content:'crash replacement',expectedHash:${JSON.stringify(sha('external edit'))}});`;
 await fs.writeFile(crashFile,crashCode);
 const crash=spawn(process.execPath,[crashFile],{stdio:['ignore','pipe','pipe']});let crashErr='';crash.stderr.on('data',d=>crashErr+=d);
 await new Promise((resolve,reject)=>{let timer=setTimeout(()=>reject(new Error('Crash staging timeout '+crashErr)),5000);crash.stdout.once('data',()=>{clearTimeout(timer);resolve();});crash.once('exit',()=>{clearTimeout(timer);reject(new Error('Crash fixture exited before staging '+crashErr));});});
 const exited=new Promise(r=>crash.once('exit',r));crash.kill('SIGKILL');await exited;assert.equal(await fs.readFile(path.join(repo,'source.txt'),'utf8'),'external edit');const orphans=(await fs.readdir(repo)).filter(f=>f.startsWith('.orchestrator-source-'));assert.equal(orphans.length,1);assert.equal(await fs.readFile(path.join(repo,orphans[0]),'utf8'),'crash replacement');await fs.rm(path.join(repo,orphans[0]));
 // Cooperating writers with the same expected hash: one publication, one conflict.
 const competition=await Promise.allSettled(['first','second'].map(content=>guardedSourceEdit(repo,source,{path:'source.txt',expectedHash:sha('external edit'),content})));assert.equal(competition.filter(r=>r.status==='fulfilled').length,1);assert.equal(competition.filter(r=>r.status==='rejected'&&/SOURCE_CONFLICT/.test(r.reason.message)).length,1);
 // Warm capture reuses hashes; same-size external edits with restored mtime,
 // atomic inode replacement, deletions and mode changes remain observable.
 const m1={},m2={};const first=await captureWorktree(repo,{reuseHashes:true,metrics:m1});const warmCapture=await captureWorktree(repo,{reuseHashes:true,metrics:m2});assert.deepEqual(first,warmCapture);assert.equal(m2.hashedFiles,0);assert.ok(m2.reusedHashes>0);
 const old=await fs.stat(path.join(repo,'source.txt'));await fs.writeFile(path.join(repo,'source.txt'),'EXTERNAL EDIT');await fs.utimes(path.join(repo,'source.txt'),old.atime,old.mtime);await fs.chmod(path.join(repo,'source.txt'),0o600);await fs.rm(path.join(repo,'created.txt'));const after=await captureWorktree(repo,{reuseHashes:true});assert.deepEqual(after,await captureWorktree(repo));assert.ok(blobDelta(first,after).includes('source.txt'));assert.ok(blobDelta(first,after).includes('created.txt'));
 console.log('V5-alpha.2: scoped wrappers, denied unsupported entry points, source RO, private build outputs/caches, DEC freshness, durable planning, task artifacts, atomic publication and warm hash reuse passed');
} finally {await fs.rm(tmp,{recursive:true,force:true});}
