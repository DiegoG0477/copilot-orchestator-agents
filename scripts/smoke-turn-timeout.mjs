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
