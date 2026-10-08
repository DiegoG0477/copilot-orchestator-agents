import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {makeReadonlyGitTool} from '../dist/scout.js';
import {captureToolExceptions} from '../dist/toolhealth.js';
import {attachTurnTelemetry} from '../dist/telemetry.js';
import {gitReadDetail} from '../dist/git-flex.js';
import {assertOwnership,assertBlocker,EVIDENCE_DISCIPLINE} from '../dist/intelligence.js';

test('Scout ref:-8 is a repairable argument error and cannot open infrastructure circuit',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch012-'));const listeners=new Map();
 const telemetry=attachTurnTelemetry({sessionId:'fixture',on:(n,h)=>listeners.set(n,h),abort:async()=>{throw Error('MUST_NOT_ABORT')}},{workspace:root,taskId:'T'});
 try {
  const tool=captureToolExceptions(makeReadonlyGitTool(root,root),{workspace:root,taskId:'T',sessionId:'fixture',recoverable:true});
  assert.equal(tool.parameters.shape.path.parse(null),null);assert.equal(tool.parameters.shape.maxCount.parse(8),8);
  for(let i=0;i<3;i++){
   const id='bad-'+i;listeners.get('tool.execution_start')({data:{toolCallId:id,toolName:'git_inspect'}});
   const result=await tool.handler({operation:'log',ref:'-8',path:'ref/notes.md',maxLines:80},{toolCallId:id});
   assert.equal(result.errorClass,'MODEL_ARGUMENT_ERROR');assert.match(result.reason,/maxCount/);
   listeners.get('tool.execution_complete')({data:{toolCallId:id,success:true,result:{content:JSON.stringify(result)}}});
  }
  const stats=telemetry.liveSnapshot();assert.equal(stats.toolContractFailures,3);assert.equal(stats.infrastructureFailuresInTurn,0);assert.equal(stats.circuitBreakerTriggered,false);
 } finally {await telemetry.flushFailures();await rm(root,{recursive:true,force:true});}
});

test('Git history separates commit count, character pages, path and revision selection',async()=>{
 const repo=await mkdtemp(path.join(os.tmpdir(),'orch012-git-'));const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
 try {
  git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@localhost');
  await writeFile(path.join(repo,'a'),'one\n');git('add','a');git('commit','-qm','first');const first=git('rev-parse','HEAD');
  await writeFile(path.join(repo,'b'),'two\n');git('add','b');git('commit','-qm','second');
  assert.equal(gitReadDetail(repo,'log',{maxCount:1}).content.trim().split('\n').length,1);
  assert.match(gitReadDetail(repo,'log',{paths:['a']}).content,/first/);assert.doesNotMatch(gitReadDetail(repo,'log',{paths:['a']}).content,/second/);
  assert.match(gitReadDetail(repo,'diff',{ref:first+'..HEAD'}).content,/two/);assert.equal(gitReadDetail(repo,'diff').content,'');
  const tiny=gitReadDetail(repo,'log',{limit:5});assert.equal(tiny.content.length,5);assert.equal(tiny.limitUnit,'characters');assert.match(tiny.guidance,/maxCount/);
  assert.throws(()=>gitReadDetail(repo,'log',{ref:'-8'}),/TOOL_ARGUMENT_INVALID/);
 } finally {await rm(repo,{recursive:true,force:true});}
});

test('documented handoff contracts match guards and malformed fields stay domain errors',()=>{
 const handoff=JSON.parse(EVIDENCE_DISCIPLINE.match(/USER_ACTION_REQUIRED_JSON: (\{[^\n]*?\})/)[1]);
 const blocker=JSON.parse(EVIDENCE_DISCIPLINE.match(/BLOCKER_PACK_JSON: (\{[^\n]*?\})\./)[1]);
 assert.doesNotThrow(()=>assertOwnership(false,handoff));
 assert.doesNotThrow(()=>assertBlocker(blocker));
 assert.throws(()=>assertOwnership(true,handoff),/system owns available execution/);
 assert.throws(()=>assertOwnership(false,{...handoff,action:undefined}),/EXECUTION_OWNERSHIP_GUARD: action/);
 assert.throws(()=>assertOwnership(false,{...handoff,kind:'provide_runtime_provenance',reason:undefined,allowedReason:'cannot inspect'}),/valid structured reason required/);
});
