import {accessSync,constants,realpathSync} from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {CopilotClient,RuntimeConnection} from '@github/copilot-sdk';

export function resolveCopilotRuntime(env:NodeJS.ProcessEnv=process.env){
 const requested=env.COPILOT_CLI_PATH;
 const candidates=requested?[path.resolve(requested)]:(env.PATH??'').split(path.delimiter).filter(p=>path.isAbsolute(p)).map(p=>path.join(p,'copilot'));
 for(const candidate of candidates){
  try{accessSync(candidate,constants.X_OK);}catch{continue;}
  const executable=realpathSync(candidate);
  const versionOutput=execFileSync(candidate,['--version'],{encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']});
  const version=versionOutput.match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  if(!version||Number(version[1])<1||(Number(version[1])===1&&Number(version[2])===0&&Number(version[3])<95))throw Error('COPILOT_RUNTIME_UNSUPPORTED: require CLI >=1.0.95 for exact model constraints');
  return {path:candidate,executable,version:version[0],source:requested?'COPILOT_CLI_PATH':'PATH'};
 }
 throw Error('COPILOT_RUNTIME_NOT_FOUND: install Copilot CLI >=1.0.95 or set COPILOT_CLI_PATH; bundled fallback is disabled');
}
export function exactModelConfiguration<T extends {model?:string;allowedModels?:string[]}>(config:T):T{
 if(!config.model)return config;
 if(config.allowedModels&&!config.allowedModels.includes(config.model))throw Error('MODEL_POLICY_CONFLICT: requested model is outside allowedModels');
 return {...config,allowedModels:[config.model]};
}
export function workerSessionConfiguration<T extends {model?:string;allowedModels?:string[];disabledMcpServers?:string[]}>(config:T){
 return {...exactModelConfiguration(config),disabledMcpServers:[...new Set([...(config.disabledMcpServers??[]),'copilot-workers','github-mcp-server','githubiq'])]};
}
export function createOrchestratorCopilotClient(){
 const runtime=resolveCopilotRuntime();
 // SDK workers receive their scoped tools explicitly. Loading this same MCP
 // from the user's CLI config starts recursive idle servers in every shadow.
 const client=new CopilotClient({connection:RuntimeConnection.forStdio({path:runtime.path})});
 const create=client.createSession.bind(client),resume=client.resumeSession.bind(client);
 client.createSession=config=>create(workerSessionConfiguration(config));
 client.resumeSession=(id,config)=>resume(id,workerSessionConfiguration(config??{}));
 return {client,runtime};
}
