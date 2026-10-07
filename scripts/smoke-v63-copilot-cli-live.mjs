import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { runCopilotPreflight } from './copilot-cli-contract.mjs';

if(process.env.ORCHESTRATOR_LIVE_COPILOT_E2E!=='1'){
  console.error('Live Copilot CLI E2E is opt-in. Set ORCHESTRATOR_LIVE_COPILOT_E2E=1; this test performs real authenticated model calls.');
  process.exit(2);
}
const root=await mkdtemp(path.join(os.tmpdir(),'orch-copilot-live-'));
try{
  await mkdir(path.join(root,'src'),{recursive:true});
  await writeFile(path.join(root,'src','value.js'),'export const value = 1;\n');
  await writeFile(path.join(root,'package.json'),JSON.stringify({name:'copilot-orchestrator-live-e2e',private:true,type:'module',scripts:{check:'node --check src/value.js'}},null,2)+'\n');
  execFileSync('git',['init','-q',root]);
  execFileSync('git',['-C',root,'config','user.name','Copilot E2E']);
  execFileSync('git',['-C',root,'config','user.email','e2e@localhost']);
  execFileSync('git',['-C',root,'add','--all']);
  execFileSync('git',['-C',root,'commit','-qm','fixture']);
  const home=process.env.HOME||os.homedir();
  const mcpCommand=path.join(home,'.local','bin','copilot-workers-mcp');
  const tools=['work_begin','work_investigate','work_implement','work_wait','work_validate','work_publish','work_decide','work_git','work_exec','work_status','work_usage'];
  const preflight=runCopilotPreflight({projectDir:root,expectedServer:{command:mcpCommand,tools},strictAuth:true});
  const mcp=spawnSync('copilot',['mcp','get','copilot-workers','--json'],{cwd:root,encoding:'utf8',timeout:30000,env:{...process.env,ORCHESTRATOR_SESSION_CWD:root}});
  assert.equal(mcp.status,0,mcp.stderr||mcp.stdout);
  assert.match(String(mcp.stdout),/copilot-workers/i);
  const prompt=[
    'This is a live integration fixture for Copilot Orchestrator.',
    'Use ONLY the copilot-workers work_* tools exposed by the copilot-orchestrator custom agent.',
    'Change src/value.js so it exports value = 2 instead of 1.',
    'Use work_begin, one focused investigation only if necessary, work_implement, work_validate, and work_publish.',
    'Do not commit, push, create a PR, or ask the user. Reuse durable evidence and do not probe tool schemas.',
    'After the validated shadow is published, answer exactly E2E_COPILOT_OK.'
  ].join(' ');
  const run=spawnSync('copilot',[
    '--agent=copilot-orchestrator','--prompt',prompt,'--silent','--output-format=json',
    '--allow-all-tools','--no-ask-user','--max-ai-credits=30'
  ],{cwd:root,encoding:'utf8',timeout:15*60*1000,env:{...process.env,ORCHESTRATOR_SESSION_CWD:root,GITHUB_COPILOT_PROMPT_MODE_EXTENSIONS:'true'}});
  assert.equal(run.status,0,run.stderr||run.stdout);
  assert.match(run.stdout,/E2E_COPILOT_OK/);
  assert.match(await readFile(path.join(root,'src','value.js'),'utf8'),/value\s*=\s*2/);
  console.log(JSON.stringify({ok:true,version:preflight.version,auth:preflight.auth.source,mcpVerified:true,repoPublished:true}));
} finally {
  await rm(root,{recursive:true,force:true});
}
