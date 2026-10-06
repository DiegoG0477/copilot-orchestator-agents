#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { inspectCopilotBinary, projectMcpOverrides, credentialHints, COPILOT_CLI_MIN_VERSION } from './copilot-cli-contract.mjs';

if(process.env.ORCHESTRATOR_RUN_LIVE_COPILOT_CLI!=='1'){
  console.log('SKIP live Copilot CLI E2E. Set ORCHESTRATOR_RUN_LIVE_COPILOT_CLI=1 to run; this uses authenticated Copilot model credits.');
  process.exit(0);
}
const binary=process.env.ORCHESTRATOR_COPILOT_BIN||'copilot';
const runtime=inspectCopilotBinary(binary);
assert(runtime.installed&&runtime.ok,`Copilot CLI >= ${COPILOT_CLI_MIN_VERSION} required: ${JSON.stringify(runtime)}`);
const auth=credentialHints(process.env,os.homedir());
assert(auth.credentialHintPresent,'No observable Copilot authentication hint. Login with Copilot CLI/GitHub CLI or provide a supported token environment variable.');
const tmp=await mkdtemp(path.join(os.tmpdir(),'copilot-cli-live-'));
try{
  const repo=path.join(tmp,'repo');await mkdir(repo,{recursive:true});
  const git=(...args)=>{const r=spawnSync('git',['-C',repo,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  git('init','-q');git('config','user.name','Copilot E2E Fixture');git('config','user.email','fixture@localhost');
  await writeFile(path.join(repo,'fixture.js'),'export const value = 1;\n');git('add','fixture.js');git('commit','-qm','fixture baseline');
  assert.equal(projectMcpOverrides(repo).length,0,'Temporary E2E repo must not override copilot-workers MCP.');
  const prompt=[
    'Use the copilot-orchestrator custom agent and only its work_* MCP tools.',
    'This is an authorized temporary-repository E2E test.',
    'Start with work_begin(client="copilot-cli") for this message.',
    'Investigate only enough to identify fixture.js, then implement exactly: change export const value = 1 to export const value = 2.',
    'Validate the exact candidate with the bounded Validator and publish the validated shadow back to this temporary repository.',
    'Do not commit, push, create a PR, change dependencies, or edit any other file.',
    'When the published file is verified, finish your answer with COPILOT_E2E_OK.'
  ].join(' ');
  const result=spawnSync(binary,['--agent','copilot-orchestrator','-p',prompt,'--allow-all-tools','--no-ask-user'],{
    cwd:repo,encoding:'utf8',timeout:Number(process.env.ORCHESTRATOR_LIVE_E2E_TIMEOUT_MS||600000),
    env:{...process.env,ORCHESTRATOR_SESSION_CWD:repo},
  });
  assert.equal(result.status,0,`Copilot CLI failed:\n${result.stderr}\n${result.stdout}`);
  const source=await readFile(path.join(repo,'fixture.js'),'utf8');
  assert.equal(source,'export const value = 2;\n',`Published fixture mismatch. CLI output:\n${result.stdout}`);
  assert.match(String(result.stdout)+String(result.stderr),/COPILOT_E2E_OK/,'Agent did not emit the E2E success marker.');
  assert.equal(git('status','--porcelain'),' M fixture.js','E2E must publish source but never commit it.');
  console.log(`LIVE Copilot CLI E2E passed with ${runtime.version}: work_begin -> Scout -> implementation -> Validator -> publish.`);
} finally {
  await rm(tmp,{recursive:true,force:true});
}
