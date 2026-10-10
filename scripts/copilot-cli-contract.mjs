import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

export const MIN_COPILOT_CLI_VERSION = '1.0.95';
export const COPILOT_SUPERVISOR_TOOLS = Object.freeze(['work_cleanup','work_report_issue','work_begin','work_investigate','work_implement','work_wait','work_validate','work_publish','work_decide','work_git','work_exec','work_plan','work_status','work_usage','work_capabilities','work_skills']);

export function parseCopilotCliVersion(value) {
  const match=String(value??'').match(/(?:^|[\s vV])(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?(?=$|[\s.,;:()[\]{}])/);
  return match ? [Number(match[1]),Number(match[2]),Number(match[3])] : null;
}
export function compareVersions(a,b) {
  for(let i=0;i<3;i++){const d=(a?.[i]??0)-(b?.[i]??0);if(d)return Math.sign(d);}
  return 0;
}
export function assertSupportedCopilotVersion(output,min=MIN_COPILOT_CLI_VERSION) {
  const actual=parseCopilotCliVersion(output),required=parseCopilotCliVersion(min);
  if(!actual||!required)throw new Error(`COPILOT_CLI_VERSION_UNREADABLE: expected semantic version; output=${String(output).trim().slice(0,200)}`);
  if(compareVersions(actual,required)<0)throw new Error(`COPILOT_CLI_VERSION_UNSUPPORTED: found ${actual.join('.')}; require >=${required.join('.')}`);
  return actual.join('.');
}
function readJson(file) {
  try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}
}
function serverMap(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  if('mcpServers' in value)return value.mcpServers&&typeof value.mcpServers==='object'&&!Array.isArray(value.mcpServers)?value.mcpServers:null;
  return value;
}
function sameServer(actual,expected) {
  if(!actual||typeof actual!=='object')return false;
  const command=path.resolve(String(actual.command??''));
  const expectedCommand=path.resolve(String(expected.command??''));
  if(command!==expectedCommand)return false;
  if(actual.disabled===true)return false;
  if(actual.env?.ORCHESTRATOR_API_SURFACE!=='supervisor')return false;
  if(actual.type!==undefined&&actual.type!=='local')return false;
  if(actual.args!==undefined&&(!Array.isArray(actual.args)||actual.args.length))return false;
  if(expected.disableToolCache===true&&actual.disableToolCache!==true)return false;
  const tools=Array.isArray(actual.tools)?actual.tools:[];
  return !expected.tools?.length || expected.tools.every(tool=>tools.includes(tool));
}
export function projectMcpOverrideStatus(startDir, expectedServer) {
  let root=startDir;
  try{root=execFileSync('git',['-C',startDir,'rev-parse','--show-toplevel'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()||startDir;}catch{}
  const candidates=[];
  let current=path.resolve(startDir),boundary=path.resolve(root);
  while(true){
    candidates.push(path.join(current,'.mcp.json'),path.join(current,'.github','mcp.json'));
    if(current===boundary)break;
    const parent=path.dirname(current);if(parent===current||!current.startsWith(boundary+path.sep))break;current=parent;
  }
  // Walk from closest to root; .mcp.json wins over .github/mcp.json at each level.
  for(const file of candidates){
    if(!fs.existsSync(file))continue;
    const data=readJson(file),servers=serverMap(data);
    if(!servers)return {found:true,path:file,compatible:false,server:null,reason:'invalid_workspace_mcp_config'};
    const server=servers?.['copilot-workers'];
    if(server!=null){
      return {found:true,path:file,compatible:sameServer(server,expectedServer),server};
    }
  }
  return {found:false,path:null,compatible:true,server:null};
}
export function authPreflight({env=process.env,home=process.env.COPILOT_HOME||path.join(process.env.HOME||'','.copilot')}={}) {
  if(env.COPILOT_PROVIDER_API_KEY||env.COPILOT_PROVIDER_BASE_URL)return {usable:true,source:'byok_env'};
  for(const key of ['COPILOT_GITHUB_TOKEN','GH_TOKEN','GITHUB_TOKEN'])if(env[key])return {usable:true,source:`env:${key}`};
  const providers=readJson(env.COPILOT_PROVIDERS_CONFIG||path.join(home,'providers.json'));
  if((providers?.providers&&Object.keys(providers.providers).length)||(providers?.models&&Object.keys(providers.models).length))return {usable:true,source:'providers_json_byok'};
  try{execFileSync('gh',['auth','status','--hostname','github.com'],{stdio:'ignore',timeout:10000});return {usable:true,source:'gh_auth'};}catch{}
  const config=readJson(path.join(home,'config.json'));
  // Do not inspect or expose tokens. loggedInUsers is non-secret managed state documented by GitHub.
  if(Array.isArray(config?.loggedInUsers)&&config.loggedInUsers.length)return {usable:true,source:'copilot_oauth_state'};
  return {usable:false,source:'none_observed'};
}
export function runCopilotPreflight({binary='copilot',projectDir=process.cwd(),expectedServer,strictAuth=true}={}) {
  const version=spawnSync(binary,['--version'],{encoding:'utf8',timeout:10000});
  if(version.status!==0)throw new Error(`COPILOT_CLI_NOT_AVAILABLE: ${String(version.stderr||version.error||'unknown error').trim()}`);
  const actualVersion=assertSupportedCopilotVersion(version.stdout||version.stderr);
  const override=projectMcpOverrideStatus(projectDir,expectedServer??{command:process.env.ORCHESTRATOR_COPILOT_MCP_BIN||path.join(process.env.HOME||'','.local/bin/copilot-workers-mcp'),tools:[]});
  if(override.found&&!override.compatible)throw new Error(`COPILOT_PROJECT_MCP_OVERRIDE_CONFLICT: ${override.path} overrides user copilot-workers with an incompatible server/config (${override.reason??'tools, cache or launch settings differ'})`);
  const auth=authPreflight();
  if(strictAuth&&!auth.usable)throw new Error('COPILOT_CLI_AUTH_UNVERIFIED: no BYOK/env/GitHub CLI/stored-login signal was observed; run copilot login or authenticate gh');
  return {version:actualVersion,minVersion:MIN_COPILOT_CLI_VERSION,projectOverride:override,auth};
}
