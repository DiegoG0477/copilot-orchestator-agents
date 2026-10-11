import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const dist=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../dist/turn-timeout.js');
function read(env){return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',`const m=await import(${JSON.stringify(dist)});console.log(JSON.stringify({scout:m.workerTurnTimeoutMs('scout'),implementation:m.workerTurnTimeoutMs('implementation'),none:m.workerTurnTimeoutMs(null)}))`],{env:{...process.env,...env},encoding:'utf8'}));}
test('scout turns get a short ceiling while other roles keep the worker ceiling',()=>{
  const v=read({ORCHESTRATOR_SCOUT_TURN_TIMEOUT_MS:'',ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS:''});
  assert.equal(v.scout,10*60*1000);assert.equal(v.implementation,60*60*1000);assert.equal(v.none,60*60*1000);
});
test('scout ceiling is configurable and never below one minute',()=>{
  assert.equal(read({ORCHESTRATOR_SCOUT_TURN_TIMEOUT_MS:'90000'}).scout,90000);
  assert.equal(read({ORCHESTRATOR_SCOUT_TURN_TIMEOUT_MS:'5000'}).scout,60000);
  assert.equal(read({ORCHESTRATOR_SCOUT_TURN_TIMEOUT_MS:'90000'}).implementation,60*60*1000);
});
import {withTurnDeadline} from '../dist/turn-timeout.js';
test('a drafter turn that never answers is aborted at its deadline with DRAFT_TIMEOUT',async()=>{
  let expired=0;
  await assert.rejects(withTurnDeadline(()=>new Promise(()=>{}),40,()=>{expired++;}),error=>error.code==='DRAFT_TIMEOUT'&&/40 ms/.test(error.message));
  assert.equal(expired,1);
});
test('a drafter turn that answers in time returns its value and does not expire',async()=>{
  let expired=0;
  const value=await withTurnDeadline(async()=>{await new Promise(r=>setTimeout(r,5));return 'APP_PLAN_JSON: {}';},500,()=>{expired++;});
  assert.equal(value,'APP_PLAN_JSON: {}');assert.equal(expired,0);
});
import {draftFaultMode} from '../dist/turn-timeout.js';
test('drafter fault injection is off unless explicitly enabled and names a known mode',()=>{
  const saved={f:process.env.ORCHESTRATOR_FAULT_INJECTION,m:process.env.ORCHESTRATOR_PLAN_DRAFT_FAULT};
  try{
    delete process.env.ORCHESTRATOR_FAULT_INJECTION;process.env.ORCHESTRATOR_PLAN_DRAFT_FAULT='invalid';
    assert.equal(draftFaultMode(),null);
    process.env.ORCHESTRATOR_FAULT_INJECTION='1';process.env.ORCHESTRATOR_PLAN_DRAFT_FAULT='invalid';assert.equal(draftFaultMode(),'invalid');
    process.env.ORCHESTRATOR_PLAN_DRAFT_FAULT='timeout';assert.equal(draftFaultMode(),'timeout');
    process.env.ORCHESTRATOR_PLAN_DRAFT_FAULT='explode';assert.equal(draftFaultMode(),null);
  }finally{
    if(saved.f===undefined)delete process.env.ORCHESTRATOR_FAULT_INJECTION;else process.env.ORCHESTRATOR_FAULT_INJECTION=saved.f;
    if(saved.m===undefined)delete process.env.ORCHESTRATOR_PLAN_DRAFT_FAULT;else process.env.ORCHESTRATOR_PLAN_DRAFT_FAULT=saved.m;
  }
});
