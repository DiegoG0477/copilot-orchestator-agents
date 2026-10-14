import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, readFile, rm, link, symlink, lstat, readlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { copySnapshot } from '../dist/snapshot-copy.js';
import { requiredChecks, assertRequiredReceipts } from '../dist/validation-profile.js';
import { ensureSprint, createTask, saveValidationPack, requestDecision, resolveDecision } from '../dist/state.js';
import { enforceImplementationGovernor } from '../dist/policy.js';
import { ensureShadow, stageShadow, certifyShadow, publishShadow, materializeShadow, rebaseShadowCandidate, shadowFingerprint, secretPath } from '../dist/shadow.js';
import { saveArtifact, loadArtifact, listArtifacts } from '../dist/artifacts.js';
import { buildPatchGraph } from '../dist/patchgraph.js';
import { assertWriteAllowed } from '../dist/capabilities.js';
import { passAuditGate } from './support/audit-fixture.mjs';
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',stdio:'pipe'});
async function fixture(run){const dir=await mkdtemp(path.join(os.tmpdir(),'orch-v62-core-'));try{return await run(dir);}finally{await rm(dir,{recursive:true,force:true});}}
async function put(root,file,text='fixture'){const full=path.join(root,file);await mkdir(path.dirname(full),{recursive:true});await writeFile(full,text);return full;}
async function init(root){await mkdir(root,{recursive:true});git(root,'init','-q');git(root,'config','user.name','Fixture');git(root,'config','user.email','fixture@localhost');}
async function commit(root){git(root,'add','--all');git(root,'commit','--allow-empty','-qm','fixture');}
test('Obsolete FINAL STOP blocks generic implementation but not an exact authenticated rebase FIX_PACK',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'workspace');await init(repo);await mkdir(workspace);
 await ensureSprint({workspace,title:'Policy guard',projectKey:'POLICY'});
 const task=await createTask({workspace,repo,title:'Policy exact repair',objectiveKey:'exact-repair',goal:'Resolve only existing candidate conflict'});
 await saveValidationPack(workspace,{taskId:task.id,sessionId:'validator-policy-fixture',model:'fixture',profile:'validator',content:'FINAL validation stop',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:0,criterion:'syntax',status:'pass',evidence:'fixture'}]}});
 await assert.rejects(enforceImplementationGovernor(workspace,task),/VALID .* stops this scope/);
 await enforceImplementationGovernor(workspace,task,null,null,true);
}));
test('Git snapshot: detached hardlinks, dirty/untracked, tracked ignored, deletion, repository .config',()=>fixture(async dir=>{
 const root=path.join(dir,'repo'),dest=path.join(dir,'copy');await init(root);
 await put(root,'.gitignore','ignored/\n');await put(root,'main.txt','baseline');await put(root,'delete.txt');await put(root,'ignored/keep.txt');git(root,'add','-f','ignored/keep.txt');await put(root,'.config/app.json','{}');await commit(root);
 await rm(path.join(root,'delete.txt'));await put(root,'main.txt','dirty');await link(path.join(root,'main.txt'),path.join(dir,'host-alias'));
 await put(root,'new.txt');await put(root,'ignored/omit.txt');await copySnapshot(root,dest,f=>f==='.git'||f.startsWith('.git/')||secretPath(f));
 assert.equal(await readFile(path.join(dest,'main.txt'),'utf8'),'dirty');assert.notEqual((await lstat(path.join(root,'main.txt'))).ino,(await lstat(path.join(dest,'main.txt'))).ino);assert.equal((await lstat(path.join(dest,'main.txt'))).nlink,1);
 await writeFile(path.join(dest,'main.txt'),'changed shadow');assert.equal(await readFile(path.join(dir,'host-alias'),'utf8'),'dirty');
 await assert.rejects(lstat(path.join(dest,'delete.txt')),{code:'ENOENT'});await assert.rejects(lstat(path.join(dest,'ignored/omit.txt')),{code:'ENOENT'});
 assert.equal(await readFile(path.join(dest,'ignored/keep.txt'),'utf8'),'fixture');assert.equal(await readFile(path.join(dest,'.config/app.json'),'utf8'),'{}');assert.equal(await readFile(path.join(dest,'new.txt'),'utf8'),'fixture');
}));
test('Selected Git subtree never expands to its parent repository',()=>fixture(async dir=>{
 const root=path.join(dir,'repo'),child=path.join(root,'child');await init(root);await put(root,'private.txt');await put(root,'child/source.txt');await commit(root);
 const dest=path.join(dir,'copy');await copySnapshot(child,dest,()=>false);assert.equal(await readFile(path.join(dest,'source.txt'),'utf8'),'fixture');await assert.rejects(lstat(path.join(dest,'private.txt')),{code:'ENOENT'});await assert.rejects(lstat(path.join(dest,'child')),{code:'ENOENT'});
}));
test('Symlinks cannot retain access to host source or external secrets',()=>fixture(async dir=>{
 const root=path.join(dir,'repo'),dest=path.join(dir,'copy');await init(root);await put(root,'source.txt');const outside=await put(dir,'secret.txt','host secret');await symlink(path.join(root,'source.txt'),path.join(root,'internal'));await symlink(outside,path.join(root,'outside'));await commit(root);
 await copySnapshot(root,dest,secretPath);assert.equal(path.isAbsolute(await readlink(path.join(dest,'internal'))),false);assert.equal(await readFile(path.join(dest,'internal'),'utf8'),'fixture');await assert.rejects(lstat(path.join(dest,'outside')),{code:'ENOENT'});
}));
test('Repository .config is source; actual HOME/.config remains secret',()=>{
 assert.equal(secretPath('.config/project.json'),false);assert.equal(secretPath(path.join(process.env.HOME,'.config/account.json')),true);assert.equal(secretPath('.env'),true);assert.equal(secretPath('.env.example'),false);
});
test('Language profiles cover only changed projects and include Python, Rust, Kotlin',()=>fixture(async root=>{
 for(const f of ['go/go.mod','java/pom.xml','kt/build.gradle.kts','rust/Cargo.toml','py/pyproject.toml'])await put(root,f);
 await put(root,'ts/package.json',JSON.stringify({scripts:{typecheck:'tsc --noEmit'}}));
 const files=['go/x.go','java/A.java','kt/A.kt','rust/lib.rs','py/app.py','ts/app.ts'];for(const f of files)await put(root,f);
 const checks=requiredChecks(root,files,files);assert.equal(checks.length,6);assert.deepEqual(checks.map(c=>c.command).sort(),['cargo','go','gradle','mvn','npm','python3']);
 assert.equal(requiredChecks(root,['README.md'],files).length,0);assert.deepEqual(requiredChecks(root,['go/go.mod'],files).map(c=>c.command),['go']);
}));
test('Standalone Python/JavaScript receive real syntax checks; unknown TS fails closed',()=>fixture(async root=>{
 await put(root,'a.py','x=1');await put(root,'a.js','let x=1');const checks=requiredChecks(root,['a.py','a.js']);assert.equal(checks.length,2);assert.deepEqual(checks.find(c=>c.command==='python3').args,['-m','py_compile','a.py']);assert.throws(()=>requiredChecks(root,['missing.ts']),/PROFILE_REQUIRED/);
}));
test('Mandatory evidence binds command, cwd, candidate, source hash, task, session and requirement version',()=>{
 const check={id:'check',command:'go',args:['test','-mod=readonly','.'],cwd:'pkg',kind:'test',files:['pkg/a.go'],reason:'fixture'};
 const receipt={kind:'PROCESS_RESULT',metadata:{taskId:'T',sessionId:'S',requirementVersion:2},payload:{program:'go',args:check.args,cwd:'pkg',candidateId:'C',sourceRoot:'/repo',sourceHash:'HASH',result:{ok:true,exitCode:0}}};
 const verify=r=>assertRequiredReceipts([check],[r],'/repo','HASH','T','S',2,'C');verify(receipt);
 for(const [key,value] of [['program','true'],['program','./go'],['program','/tmp/fake/go'],['args',[]],['cwd','.'],['candidateId','other'],['sourceHash','old'],['sourceRoot','/host'],['sourceChangedDuringExecution',true],['result',{exitCode:0,timedOut:true}],['result',{exitCode:1}]])assert.throws(()=>verify({...receipt,payload:{...receipt.payload,[key]:value}}),/MANDATORY_CHECK/);
 for(const [key,value] of [['taskId','OTHER'],['sessionId','OTHER'],['requirementVersion',1]])assert.throws(()=>verify({...receipt,metadata:{...receipt.metadata,[key]:value}}),/MANDATORY_CHECK/);
});
test('Real candidate: generic success cannot certify; exact syntax check can publish without modifying host hardlink alias',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);await put(repo,'main.js','const value = 1;\n');await commit(repo);await link(path.join(repo,'main.js'),path.join(dir,'host-alias'));
 await ensureSprint({workspace,title:'hardening',projectKey:'HARD'});const task=await createTask({workspace,title:'Change value',goal:'Change local value',repo,objectiveKey:'value',acceptanceCriteria:['syntax'],constraints:[]});
 const s=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);assert.notEqual((await lstat(path.join(s.root,'main.js'))).ino,(await lstat(path.join(repo,'main.js'))).ino);await writeFile(path.join(s.root,'main.js'),'const value = 2;\n');
 const candidate=await stageShadow(workspace,s);const graph=await buildPatchGraph(workspace,task.id,{repo:s.root,baselineCommit:s.baselineCommit,shadowPatchId:candidate.artifactId,queryGraph:false});const v=await ensureShadow(workspace,repo,task.id,'validator','validator',1,{root:s.root,artifactId:candidate.artifactId});
 const sourceHash=await shadowFingerprint(v.root,['main.js']);assert.equal(sourceHash,candidate.fingerprint);
 const metadata={taskId:task.id,sessionId:'validator',requirementVersion:1};const common={sourceHash,candidateId:candidate.artifactId,sourceRoot:v.root,cwd:'.',result:{ok:true,exitCode:0}};
 const generic=await saveArtifact(workspace,'PROCESS_RESULT',{...common,program:'true',args:[]},metadata);await assert.rejects(certifyShadow(workspace,v,candidate.artifactId,true,[generic.artifactId]),/MANDATORY_CHECK/);
 execFileSync('node',['--check','main.js'],{cwd:v.root,stdio:'pipe'});
 const exact=await saveArtifact(workspace,'PROCESS_RESULT',{...common,program:'node',args:['--check','main.js']},metadata);const proof=await certifyShadow(workspace,v,candidate.artifactId,true,[exact.artifactId]);
 await passAuditGate({workspace,taskId:task.id,candidate,shadow:v});
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.js'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 assert.throws(()=>assertWriteAllowed(repo,'main.js',caps),/hardlink/);await publishShadow(workspace,candidate.artifactId,proof.artifactId,graph.patchGraphId,caps);assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value = 2;\n');assert.equal(await readFile(path.join(dir,'host-alias'),'utf8'),'const value = 1;\n');
}));
test('Implementation candidate materializes locally before validation and validated publish reuses it',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);await put(repo,'main.js','const value = 1;\n');await commit(repo);
 await ensureSprint({workspace,title:'Local apply',projectKey:'LOCAL'});const task=await createTask({workspace,title:'Change',goal:'Visible local edit',repo,objectiveKey:'local-apply',acceptanceCriteria:['syntax'],constraints:[]});
 const shadow=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);await writeFile(path.join(shadow.root,'main.js'),'const value = 2;\n');const candidate=await stageShadow(workspace,shadow);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.js'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 const materialized=await materializeShadow(workspace,candidate.artifactId,caps);assert.equal(materialized.kind,'SHADOW_MATERIALIZATION');assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value = 2;\n');assert.equal(git(repo,'status','--short').trim(),'M main.js');
 const validator=await ensureShadow(workspace,repo,task.id,'validator','validator',1,{root:shadow.root,artifactId:candidate.artifactId});const sourceHash=candidate.fingerprint;const metadata={taskId:task.id,sessionId:'validator',requirementVersion:1};
 const receipt=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--check','main.js'],cwd:'.',candidateId:candidate.artifactId,sourceRoot:validator.root,sourceHash,result:{ok:true,exitCode:0}},metadata);const proof=await certifyShadow(workspace,validator,candidate.artifactId,true,[receipt.artifactId]);const graph=await buildPatchGraph(workspace,task.id,{repo:shadow.root,baselineCommit:shadow.baselineCommit,shadowPatchId:candidate.artifactId,queryGraph:false});
 await passAuditGate({workspace,taskId:task.id,candidate,shadow});const publication=await publishShadow(workspace,candidate.artifactId,proof.artifactId,graph.patchGraphId,caps);assert.equal(publication.kind,'SHADOW_PUBLICATION');assert.equal((await loadArtifact(workspace,publication.artifactId)).payload.publication,'validated-existing-local-materialization');assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value = 2;\n');
}));

test('bug debug gate applies to local materialization, reuse, and already-materialized publication',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);await put(repo,'main.js','const value = 1;\n');await commit(repo);
 await ensureSprint({workspace,title:'Debug gate',projectKey:'DEBUG'});
 const task=await createTask({workspace,repo,title:'Bug fix',objectiveKey:'debug-materialization',goal:'Debug regression before local publication',acceptanceCriteria:['syntax']});
 const shadow=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);await put(shadow.root,'main.js','const value = 2;\n');const candidate=await stageShadow(workspace,shadow);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.js'],allowedDirectories:[],allowCreate:false,allowDelete:false}},guarded={...caps,debugAuthority:{workspace,taskId:task.id}};
 await assert.rejects(materializeShadow(workspace,candidate.artifactId,guarded),/DEBUG_REPRODUCTION_GATE/);
 assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value = 1;\n');
 // Simulate a prior runtime's local materialization, not a valid debug receipt.
 await materializeShadow(workspace,candidate.artifactId,caps);
 await assert.rejects(materializeShadow(workspace,candidate.artifactId,guarded),/DEBUG_REPRODUCTION_GATE/);
 const validator=await ensureShadow(workspace,repo,task.id,'validator','validator',1,{root:shadow.root,artifactId:candidate.artifactId});
 const receipt=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--check','main.js'],cwd:'.',candidateId:candidate.artifactId,sourceRoot:validator.root,sourceHash:candidate.fingerprint,result:{ok:true,exitCode:0}},{taskId:task.id,sessionId:'validator',requirementVersion:1});
 const proof=await certifyShadow(workspace,validator,candidate.artifactId,true,[receipt.artifactId]);
 const graph=await buildPatchGraph(workspace,task.id,{repo:shadow.root,baselineCommit:shadow.baselineCommit,shadowPatchId:candidate.artifactId,queryGraph:false});
 await passAuditGate({workspace,taskId:task.id,candidate,shadow});await assert.rejects(publishShadow(workspace,candidate.artifactId,proof.artifactId,graph.patchGraphId,guarded),/DEBUG_REPRODUCTION_GATE/);
 assert.equal((await listArtifacts(workspace,'SHADOW_PUBLICATION')).length,0);
}));

test('Local materialization exposes edits before validation, then exact proof finalizes without another copy',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);await put(repo,'main.js','const value=1;\n');await commit(repo);
 await ensureSprint({workspace,title:'Apply',projectKey:'LOCAL'});const task=await createTask({workspace,repo,title:'Local apply',objectiveKey:'local-visible',goal:'modify local source',acceptanceCriteria:['syntax']});
 const shadow=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);await put(shadow.root,'main.js','const value=2;\n');const candidate=await stageShadow(workspace,shadow);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.js'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 const applied=await materializeShadow(workspace,candidate.artifactId,caps);assert.equal(applied.kind,'SHADOW_MATERIALIZATION');assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value=2;\n');assert.match(git(repo,'status','--short'),/M main.js/);
 const reused=await materializeShadow(workspace,candidate.artifactId,caps);assert.equal(reused.reused,true);
 const graph=await buildPatchGraph(workspace,task.id,{repo:shadow.root,baselineCommit:shadow.baselineCommit,shadowPatchId:candidate.artifactId,queryGraph:false});
 const v=await ensureShadow(workspace,repo,task.id,'validator','validator',1,{root:shadow.root,artifactId:candidate.artifactId});
 const sourceHash=await shadowFingerprint(v.root,['main.js']);const receipt=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--check','main.js'],cwd:'.',candidateId:candidate.artifactId,sourceRoot:v.root,sourceHash,result:{ok:true,exitCode:0}},{taskId:task.id,sessionId:'validator',requirementVersion:1});
 const proof=await certifyShadow(workspace,v,candidate.artifactId,true,[receipt.artifactId]);
 await passAuditGate({workspace,taskId:task.id,candidate,shadow}); await publishShadow(workspace,candidate.artifactId,proof.artifactId,graph.patchGraphId,caps);
 assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value=2;\n');assert.match(git(repo,'status','--short'),/M main.js/);
}));
test('Shadow apply accepts unrelated host commits and validates exact touched files only',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);
 await put(repo,'main.js','const value=1;\n');await put(repo,'unrelated.txt','before\n');await commit(repo);
 await ensureSprint({workspace,title:'Host drift',projectKey:'DRIFT'});
 const task=await createTask({workspace,repo,title:'Local drift',objectiveKey:'host-drift',goal:'modify one file',acceptanceCriteria:['syntax']});
 const shadow=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);
 await put(shadow.root,'main.js','const value=2;\n');
 const candidate=await stageShadow(workspace,shadow);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.js'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 await put(repo,'unrelated.txt','newer host commit\n');await commit(repo);
 const applied=await materializeShadow(workspace,candidate.artifactId,caps);
 assert.equal(applied.kind,'SHADOW_MATERIALIZATION');
 assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value=2;\n');
 assert.equal(await readFile(path.join(repo,'unrelated.txt'),'utf8'),'newer host commit\n');
 const graph=await buildPatchGraph(workspace,task.id,{repo:shadow.root,baselineCommit:shadow.baselineCommit,shadowPatchId:candidate.artifactId,queryGraph:false});
 const validator=await ensureShadow(workspace,repo,task.id,'validator','validator',1,{root:shadow.root,artifactId:candidate.artifactId});
 const sourceHash=candidate.fingerprint;
 const receipt=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--check','main.js'],cwd:'.',candidateId:candidate.artifactId,sourceRoot:validator.root,sourceHash,result:{ok:true,exitCode:0}},{taskId:task.id,sessionId:'validator',requirementVersion:1});
 const proof=await certifyShadow(workspace,validator,candidate.artifactId,true,[receipt.artifactId]);
 await passAuditGate({workspace,taskId:task.id,candidate,shadow}); await publishShadow(workspace,candidate.artifactId,proof.artifactId,graph.patchGraphId,caps);
 assert.equal(await readFile(path.join(repo,'unrelated.txt'),'utf8'),'newer host commit\n');
 assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value=2;\n');
}));
test('Shadow apply chains local candidates and restores reverted files',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);
 await put(repo,'main.js','const value=1;\n');await commit(repo);
 await ensureSprint({workspace,title:'Chain',projectKey:'CHAIN'});
 const task=await createTask({workspace,repo,title:'Chain',objectiveKey:'candidate-chain',goal:'modify and revert file'});
 const sh=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.js'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 await put(sh.root,'main.js','const value=2;\n');const first=await stageShadow(workspace,sh);
 await materializeShadow(workspace,first.artifactId,caps);
 await put(sh.root,'main.js','const value=3;\n');const second=await stageShadow(workspace,sh);
 await materializeShadow(workspace,second.artifactId,caps);
 assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value=3;\n');
 await put(sh.root,'main.js','const value=1;\n');const third=await stageShadow(workspace,sh);
 await materializeShadow(workspace,third.artifactId,caps);
 assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value=1;\n');
 assert.equal(git(repo,'status','--porcelain'),'');
}));
test('Shadow apply refuses true same-file conflicts and stale receipt reuse without overwriting',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);
 await put(repo,'main.js','const value=1;\n');await commit(repo);
 await ensureSprint({workspace,title:'Collision',projectKey:'COLL'});
 const task=await createTask({workspace,repo,title:'Collision',objectiveKey:'real-collision',goal:'do not overwrite external edits'});
 const sh=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.js'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 await put(sh.root,'main.js','const value=2;\n');const candidate=await stageShadow(workspace,sh);
 await put(repo,'main.js','const value=999;\n');
 await assert.rejects(materializeShadow(workspace,candidate.artifactId,caps),/SHADOW_CONFLICT_FILES.*main.js/);
 assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value=999;\n');
 await put(repo,'main.js','const value=1;\n');
 await materializeShadow(workspace,candidate.artifactId,caps);
 await put(repo,'main.js','const value=999;\n');
 await assert.rejects(materializeShadow(workspace,candidate.artifactId,caps),/SHADOW_CONFLICT_FILES.*main.js/);
 assert.equal(await readFile(path.join(repo,'main.js'),'utf8'),'const value=999;\n');
}));
test('Three-way rebases non-overlapping host changes into a NEW local candidate without touching original shadow',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);
 const base=Array.from({length:22},(_,i)=>`line-${i}\n`).join('');
 await put(repo,'main.txt',base);await commit(repo);
 await ensureSprint({workspace,title:'Rebase',projectKey:'REBASE'});
 const task=await createTask({workspace,repo,title:'Three way',objectiveKey:'three-way',goal:'merge independent changes'});
 const original=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);
 const desired=base.replace('line-2\n','agent-edited-2\n');
 await put(original.root,'main.txt',desired);const candidate=await stageShadow(workspace,original);
 const live=base.replace('line-19\n','human-edited-19\n');await put(repo,'main.txt',live);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.txt'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 await assert.rejects(materializeShadow(workspace,candidate.artifactId,caps),/SHADOW_CONFLICT_FILES/);
 const rebased=await rebaseShadowCandidate(workspace,candidate.artifactId,caps);
 assert.notEqual(rebased.candidateId,candidate.artifactId);
 assert.equal(await readFile(path.join(repo,'main.txt'),'utf8'),live,'rebase staging alone does not mutate host');
 assert.equal(await readFile(path.join(original.root,'main.txt'),'utf8'),desired,'original shadow preserved');
 await materializeShadow(workspace,rebased.candidateId,caps);
 assert.equal(await readFile(path.join(repo,'main.txt'),'utf8'),live.replace('line-2\n','agent-edited-2\n'));
}));
test('Three-way rebase refuses same-hunk conflicts and leaves host unchanged',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);
 const base=Array.from({length:22},(_,i)=>`line-${i}\n`).join('');
 await put(repo,'main.txt',base);await commit(repo);
 await ensureSprint({workspace,title:'Overlap',projectKey:'OVERLAP'});
 const task=await createTask({workspace,repo,title:'Overlap',objectiveKey:'overlap',goal:'reject competing edits'});
 const original=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);
 const desired=base.replace('line-2\n','agent-edited-2\n');
 await put(original.root,'main.txt',desired);const candidate=await stageShadow(workspace,original);
 const live=base.replace('line-2\n','human-edited-2\n');await put(repo,'main.txt',live);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.txt'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 await assert.rejects(rebaseShadowCandidate(workspace,candidate.artifactId,caps),/SHADOW_REBASE_CONFLICT_FILES.*main.txt/);
 assert.equal(await readFile(path.join(repo,'main.txt'),'utf8'),live);
 assert.equal(await readFile(path.join(original.root,'main.txt'),'utf8'),desired);
}));
test('Three-way overlap produces exact bounded FIX_PACK in a fresh shadow without overwriting host',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);
 const base=Array.from({length:22},(_,i)=>'line-'+i+'\\n').join('').replaceAll('\\n','\n');
 await put(repo,'main.txt',base);await commit(repo);
 await ensureSprint({workspace,title:'FIX_PACK',projectKey:'FIX'});
 const task=await createTask({workspace,repo,title:'Merge conflict',objectiveKey:'merge-fix-pack',goal:'repair overlapping source changes'});
 const old=await ensureShadow(workspace,repo,task.id,'implementation','implementation',1);
 const desired=base.replace('line-2\n','agent-edited-2\n');await put(old.root,'main.txt',desired);
 const candidate=await stageShadow(workspace,old);
 const host=base.replace('line-2\n','human-edited-2\n');await put(repo,'main.txt',host);
 const caps={taskId:task.id,requirementVersion:1,writeScope:{exactPaths:['main.txt'],allowedDirectories:[],allowCreate:false,allowDelete:false}};
 const prepared=await rebaseShadowCandidate(workspace,candidate.artifactId,caps,true);
 assert.equal(prepared.needsConflictResolution,true);assert.deepEqual(prepared.conflictPaths,['main.txt']);
 assert.notEqual(prepared.candidateId,candidate.artifactId);
 const pack=await loadArtifact(workspace,prepared.fixPackId);
 assert.equal(pack.kind,'SHADOW_REBASE_FIX_PACK');assert.equal(pack.payload.seedCandidateId,prepared.candidateId);
 assert.equal(pack.payload.conflicts[0].path,'main.txt');
 assert.equal(await readFile(path.join(repo,'main.txt'),'utf8'),host);
 assert.equal(await readFile(path.join(old.root,'main.txt'),'utf8'),desired);
 const seedShadow=await ensureShadow(workspace,repo,task.id,prepared.sessionId,'implementation',1);
 assert.equal(await readFile(path.join(seedShadow.root,'main.txt'),'utf8'),host);
 // A follow-up cheap worker edits ONLY the new seed; normal CAS applies it locally.
 const repair=host.replace('line-5\n','agent-new-repair-5\n');await put(seedShadow.root,'main.txt',repair);
 const repairedCandidate=await stageShadow(workspace,seedShadow);
 await materializeShadow(workspace,repairedCandidate.artifactId,caps);
 assert.equal(await readFile(path.join(repo,'main.txt'),'utf8'),repair);
 assert.equal(await readFile(path.join(old.root,'main.txt'),'utf8'),desired);
}));
test('Host command broker is one-shot, exact-batch, fresh-user and never Git/shell by default',()=>fixture(async dir=>{
 const {validateHostExecutionPlan,executeApprovedHostPlan}=await import('../dist/host-exec.js');
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);
 await ensureSprint({workspace,title:'Host commands',projectKey:'HOST'});const task=await createTask({workspace,repo,title:'Host command fixture',objectiveKey:'host-fixture',goal:'explicit local process'});
 const plan=validateHostExecutionPlan({commands:[{program:'printf',args:['hello-host'],cwd:'.'}],maxDurationMs:10000},repo);
 assert.throws(()=>validateHostExecutionPlan({commands:[{program:'git',args:['push']}],maxDurationMs:10000},repo),/HOST_EXEC_DENIED/);
 assert.throws(()=>validateHostExecutionPlan({commands:[{program:'bash',args:['-lc','echo unsafe']}],maxDurationMs:10000},repo),/HOST_EXEC_DENIED/);
 assert.throws(()=>validateHostExecutionPlan({commands:[{program:'printf',args:['bad'],cwd:'../'}],maxDurationMs:10000},repo),/HOST_EXEC_DENIED/);
 const dec=await requestDecision({workspace,taskId:task.id,category:'workflow',question:'Approve exact batch',context:'HOST_EXEC_PLAN_JSON:'+JSON.stringify(plan),requiresFreshUserReply:true,persistHint:'none'});
 await resolveDecision({workspace,decisionId:dec.id,answer:JSON.stringify(plan),resolutionCode:'host_exec',freshUserReply:true});
 const run=await executeApprovedHostPlan(workspace,task.id,dec.id,plan);assert.equal(run.complete,true);assert.equal(run.results[0].stdout,'hello-host');
 await assert.rejects(executeApprovedHostPlan(workspace,task.id,dec.id,plan),/AUTHORIZATION_DENIED/);
}));
test('Automatic toolchain caches: private writable caches plus narrowly scoped read-only seeds',()=>fixture(async dir=>{
 const {validatorToolchainCaches}=await import('../dist/execstorage.js');const repo=path.join(dir,'repo'),workspace=path.join(dir,'control'),home=path.join(dir,'home');await init(repo);await mkdir(workspace);await mkdir(home);await ensureSprint({workspace,title:'Caches',projectKey:'CACHE'});
 for(const file of ['nested/go.mod','pom.xml','build.gradle.kts'])await put(repo,file);await put(repo,'nested/package.json',JSON.stringify({scripts:{check:'tsc --noEmit'},devDependencies:{typescript:'latest'}}));
 for(const file of ['go/pkg/mod/example/version','.m2/repository/example/lib.jar','.gradle/caches/modules-2/files-2.1/lib.jar'])await put(home,file);
 const oldHome=process.env.HOME,oldMod=process.env.GOMODCACHE;process.env.HOME=home;delete process.env.GOMODCACHE;
 const shadow=path.join(dir,'shadow');await init(shadow);await mkdir(path.join(repo,'nested','node_modules','typescript','bin'),{recursive:true});await writeFile(path.join(repo,'nested','node_modules','typescript','bin','tsc'),'fixture');await mkdir(path.join(shadow,'nested'),{recursive:true});
 try{const mounts=validatorToolchainCaches(workspace,repo,'task-1',[],'nested',shadow);for(const target of ['/home/worker/.cache/go-build','/home/worker/.m2','/home/worker/.gradle'])assert(mounts.some(m=>m.destination===target&&!m.readonly));
 assert(mounts.some(m=>m.destination==='/home/worker/go/pkg/mod'&&m.readonly));assert(mounts.some(m=>m.destination==='/home/worker/.m2/repository'&&m.readonly));assert(mounts.some(m=>m.destination==='/home/worker/.gradle-readonly/modules-2'&&m.readonly));const npmTree=mounts.find(m=>m.destination===path.join(shadow,'nested','node_modules'));assert(npmTree?.readonly);assert.equal(npmTree.source,path.join(repo,'nested','node_modules'));assert(!mounts.some(m=>m.source===home));
 const other=validatorToolchainCaches(workspace,repo,'task-2',[],'nested');assert.notEqual(mounts.find(m=>!m.readonly).source,other.find(m=>!m.readonly).source);
 process.env.GOMODCACHE=home;assert.throws(()=>validatorToolchainCaches(workspace,repo,'task-1',[],'nested'),/CACHE_SCOPE_DENIED/);
 }finally{if(oldHome===undefined)delete process.env.HOME;else process.env.HOME=oldHome;if(oldMod===undefined)delete process.env.GOMODCACHE;else process.env.GOMODCACHE=oldMod;}
}));

// Failed executions remain authoritative: a different passing command cannot erase one.
test('failed certification exposes exact receipts without weakening the command gate',()=>fixture(async dir=>{
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);await put(repo,'main.js','const value = 1;\n');await commit(repo);
 await ensureSprint({workspace,title:'receipt failure',projectKey:'FAIL'});const task=await createTask({workspace,title:'receipt failure',goal:'test evidence',repo,objectiveKey:'receipt-failure',acceptanceCriteria:['syntax']});
 const s=await ensureShadow(workspace,repo,task.id,'impl','implementation',1);await writeFile(path.join(s.root,'main.js'),'const value = 2;\n');const candidate=await stageShadow(workspace,s);const v=await ensureShadow(workspace,repo,task.id,'vd','validator',1,{root:s.root,artifactId:candidate.artifactId});
 const meta={taskId:task.id,sessionId:'vd',requirementVersion:1},common={sourceHash:candidate.fingerprint,candidateId:candidate.artifactId,sourceRoot:v.root,cwd:'.'};
 const failure=await saveArtifact(workspace,'PROCESS_RESULT',{...common,program:'node',args:['bench/security.mjs'],result:{ok:false,exitCode:1}},meta);
 const syntax=await saveArtifact(workspace,'PROCESS_RESULT',{...common,program:'node',args:['--check','main.js'],result:{ok:true,exitCode:0}},meta);
 await assert.rejects(certifyShadow(workspace,v,candidate.artifactId,true,[syntax.artifactId]),e=>{assert.equal(e.failedCommandCount,1);assert.equal(e.failedCommands[0].artifactId,failure.artifactId);assert.deepEqual(e.failedCommands[0].args,['bench/security.mjs']);assert.equal(e.failedCommands[0].sourceHash,candidate.fingerprint);return /SHADOW_VALIDATION_FAILED/.test(e.message);});
 const fixed=await saveArtifact(workspace,'PROCESS_RESULT',{...common,program:'node',args:['bench/security.mjs'],result:{ok:true,exitCode:0}},meta);
 assert.equal((await certifyShadow(workspace,v,candidate.artifactId,true,[syntax.artifactId,fixed.artifactId])).kind,'SHADOW_VALIDATION');
}));

test('completed status keeps durable validation readable after tree retirement; active reuse stays denied',()=>fixture(async dir=>{
 const {facadeCandidateState}=await import('../dist/supervisor-facade.js');const {updateTask,loadTask}=await import('../dist/state.js');
 const repo=path.join(dir,'repo'),workspace=path.join(dir,'control');await init(repo);await mkdir(workspace);await put(repo,'main.js','const value = 1;\n');await commit(repo);await ensureSprint({workspace,title:'retired status',projectKey:'RET'});
 const task=await createTask({workspace,title:'retired status',goal:'test completed status',repo,objectiveKey:'retired-status',acceptanceCriteria:['syntax']});const s=await ensureShadow(workspace,repo,task.id,'impl','implementation',1);await writeFile(path.join(s.root,'main.js'),'const value = 2;\n');const candidate=await stageShadow(workspace,s);const v=await ensureShadow(workspace,repo,task.id,'vd','validator',1,{root:s.root,artifactId:candidate.artifactId});
 const proof=await saveArtifact(workspace,'SHADOW_VALIDATION',{candidateId:candidate.artifactId,fingerprint:candidate.fingerprint,status:'pass',validationRoot:v.root},{taskId:task.id,sessionId:'vd',requirementVersion:1});
 const pack=await saveValidationPack(workspace,{taskId:task.id,sessionId:'vd',profile:'validator',model:'fixture',content:'synthetic syntax proof',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'syntax',status:'pass',evidence:proof.artifactId}]}});
 await writeFile(path.join(path.dirname(v.root),'lifecycle.json'),JSON.stringify({status:'quarantined'}));await rm(v.root,{recursive:true});
 await assert.rejects(facadeCandidateState(workspace,await loadTask(workspace,task.id)),/SHADOW_RETIRED/);
 await updateTask({workspace,id:task.id,status:'completed'});const status=await facadeCandidateState(workspace,await loadTask(workspace,task.id));assert.equal(status.finalized,true);assert.equal(status.shadowValidationId,proof.artifactId);assert.equal(status.finalValidationPackId,pack.id);assert.equal(status.validationRepair,null);assert.equal(status.candidateProofReady,true);
 await assert.rejects(ensureShadow(workspace,repo,task.id,'vd','validator',1),/SHADOW_RETIRED/);
}));
