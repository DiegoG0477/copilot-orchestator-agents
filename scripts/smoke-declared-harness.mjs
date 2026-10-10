import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {existingDeclaredCheck,adaptiveContext} from '../dist/adaptive.js';
import {ensureSprint,createTask,updateTask} from '../dist/state.js';

test('TDD accepts an actual predeclared Python checker without Node manifest and rejects missing or unsafe entries',async()=>{
 const root=await mkdtemp('/tmp/orch-declared-harness-'),repo=root+'/repo',workspace=root+'/state';
 try{
  await mkdir(repo+'/bench',{recursive:true});await writeFile(repo+'/bench/check.py','assert 1 == 1\n');
  execFileSync('git',['init','-q',repo]);await ensureSprint({workspace,title:'Declared harness',projectKey:'HARNESS'});
  let task=await createTask({workspace,repo,title:'debug driver',goal:'Debug regression in driver transaction',acceptanceCriteria:['python3 -B bench/check.py exits with code 0'],status:'active',capabilitySettings:{mode:'manual',capabilities:['tdd'],disabled:[]}});
  task=await updateTask({workspace,id:task.id,capabilitySettings:{mode:'manual',capabilities:['tdd'],disabled:[]}});
  assert.equal(await existingDeclaredCheck(repo,task),true);
  assert.ok((await adaptiveContext(workspace,task,'implementation')).route.overlays.includes('tdd'));
  await assert.rejects(adaptiveContext(workspace,{...task,executionPolicy:{runTests:false}},'implementation'),/TDD requires/);
  for(const criterion of ['python3 -B bench/missing.py exits with code 0','python3 -B ../outside.py exits with code 0','python3 -B /etc/passwd exits with code 0','Run python3 -B bench/check.py exits with code 0','bash -lc "python3 -B bench/check.py" exits with code 0'])assert.equal(await existingDeclaredCheck(repo,{...task,acceptanceCriteria:[criterion]}),false,criterion);
  await symlink('/etc/passwd',repo+'/bench/escape.py');assert.equal(await existingDeclaredCheck(repo,{...task,acceptanceCriteria:['python3 -B bench/escape.py exits with code 0']}),false);
  await writeFile(repo+'/bench/empty.py','');assert.equal(await existingDeclaredCheck(repo,{...task,acceptanceCriteria:['python3 -B bench/empty.py exits with code 0']}),false);
 }finally{await rm(root,{recursive:true,force:true});}
});
