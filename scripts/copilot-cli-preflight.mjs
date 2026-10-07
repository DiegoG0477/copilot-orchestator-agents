#!/usr/bin/env node
import path from 'node:path';
import { runCopilotPreflight, MIN_COPILOT_CLI_VERSION } from './copilot-cli-contract.mjs';

const args=process.argv.slice(2);
const at=args.indexOf('--project');
const projectDir=path.resolve(at>=0&&args[at+1]?args[at+1]:process.env.ORCHESTRATOR_SESSION_CWD||process.cwd());
const tools=['work_begin','work_investigate','work_implement','work_wait','work_validate','work_publish','work_decide','work_git','work_exec','work_status','work_usage'];
const command=path.resolve(process.env.ORCHESTRATOR_COPILOT_MCP_BIN||path.join(process.env.HOME||'','.local','bin','copilot-workers-mcp'));
try{
  const result=runCopilotPreflight({projectDir,expectedServer:{command,tools},strictAuth:process.env.ORCHESTRATOR_COPILOT_STRICT_AUTH!=='0'});
  console.log(`Copilot CLI preflight OK: version=${result.version} (min ${MIN_COPILOT_CLI_VERSION}), auth=${result.auth.source}, projectOverride=${result.projectOverride.path??'none'}`);
}catch(error){
  console.error(String(error?.message||error));process.exitCode=1;
}
