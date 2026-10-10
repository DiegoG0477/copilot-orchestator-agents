import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {protectedExec,sandboxEnvironment} from '../dist/workerexec.js';
import {sourceFingerprint,assertCompletionClaims} from '../dist/debug.js';
import {ensureSprint,createTask} from '../dist/state.js';
import {saveArtifact} from '../dist/artifacts.js';
test('mandatory Python compile leaves exact source identity intact; caches stay disposable and guard remains strict',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-validator-cache-')),repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);await mkdir(path.join(repo,'ledger'));await mkdir(path.join(repo,'bench'));
 try{
  execFileSync('git',['init','-q',repo]);await writeFile(path.join(repo,'ledger/db.py'),'value = 42\n');await writeFile(path.join(repo,'bench/check.py'),'import sys\nsys.path.insert(0, ".")\nfrom ledger.db import value\nassert value == 42\n');
  execFileSync('git',['-C',repo,'add','.']);execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','-qm','fixture']);
  await ensureSprint({workspace,title:'Validator cache',projectKey:'validator-cache'});
  const task=await createTask({workspace,repo,title:'Exact declared check',goal:'Verify without generated-source contamination',objectiveKey:'validator-cache',acceptanceCriteria:['python3 -B bench/check.py exits with code 0']});
  const before=await sourceFingerprint(repo),caps={taskId:task.id,requirementVersion:1,sandboxMode:'validator',readonlySourcePaths:['ledger/db.py','bench/check.py'],networkPolicy:'none',executionPolicy:{runTests:true,runBuild:true},writeScope:{exactPaths:[],allowedDirectories:[],allowCreate:false,allowDelete:false}};
  const compiled=await protectedExec(repo,'python3',['-m','py_compile','ledger/db.py'],'.',20000,caps);assert.equal(compiled.exitCode,0,compiled.stderr);assert.equal(await sourceFingerprint(repo),before);
  const cache=await protectedExec(repo,'python3',['-c','import pathlib,sys; assert sys.pycache_prefix == "/tmp/orchestrator-python-cache"; assert not list(pathlib.Path(sys.pycache_prefix).rglob("*.pyc")); print("fresh-disposable-cache")'],'.',20000,caps);assert.equal(cache.exitCode,0,cache.stderr);assert.match(cache.stdout,/fresh-disposable-cache/);
  const result=await protectedExec(repo,'python3',['-B','bench/check.py'],'.',20000,caps);assert.equal(result.exitCode,0,result.stderr);assert.equal(await sourceFingerprint(repo),before);
  const receipt=await saveArtifact(workspace,'PROCESS_RESULT',{program:'python3',args:['-B','bench/check.py'],cwd:'.',family:'host',sourceHash:before,sourceChangedDuringExecution:false,result:{...result,ok:true}},{taskId:task.id,requirementVersion:1});
  const claim='Declared check `python3 -B bench/check.py` passed ('+receipt.artifactId+').';await assertCompletionClaims(workspace,task,claim);
  await writeFile(path.join(repo,'injected.py'),'value = 0\n');await assert.rejects(assertCompletionClaims(workspace,task,claim),/COMPLETION_CLAIM_GUARD/);await rm(path.join(repo,'injected.py'));await assertCompletionClaims(workspace,task,claim);
  await writeFile(path.join(repo,'ledger/db.py'),'value = 0\n');await assert.rejects(assertCompletionClaims(workspace,task,claim),/COMPLETION_CLAIM_GUARD/);
  assert.equal(sandboxEnvironment('implementation').PYTHONPYCACHEPREFIX,undefined);assert.equal(sandboxEnvironment('readonly').PYTHONPYCACHEPREFIX,undefined);
 }finally{await rm(root,{recursive:true,force:true});}
});
