#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const COPILOT_CLI_MIN_VERSION = '1.0.88';
export const COPILOT_CLI_TESTED_VERSION = '1.0.88';

export function parseVersion(text='') {
  const match=String(text).match(/\b(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?\b/);
  return match ? {raw:match[0],major:Number(match[1]),minor:Number(match[2]),patch:Number(match[3])} : null;
}
export function compareVersions(a,b) {
  const av=typeof a==='string'?parseVersion(a):a,bv=typeof b==='string'?parseVersion(b):b;
  if(!av||!bv)throw new Error('Invalid semantic version');
  return av.major-bv.major || av.minor-bv.minor || av.patch-bv.patch;
}
export function checkCopilotVersion(output) {
  const version=parseVersion(output);
  if(!version)return {ok:false,version:null,reason:'unparseable_version'};
  const ok=compareVersions(version,parseVersion(COPILOT_CLI_MIN_VERSION))>=0;
  return {ok,version:version.raw,reason:ok?'supported':`requires >= ${COPILOT_CLI_MIN_VERSION}`,futureMajor:version.major>1};
}
function serverFromConfig(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const table=value.mcpServers&&typeof value.mcpServers==='object'&&!Array.isArray(value.mcpServers)?value.mcpServers:value;
  return table?.['copilot-workers']??null;
}
function readJson(file) {
  try{return JSON.parse(readFileSync(file,'utf8'));}catch(error){return {__parseError:String(error?.message||error)};}
}
export function projectMcpOverrides(startDir=process.cwd()) {
  let current=path.resolve(startDir),root=current;
  const git=spawnSync('git',['-C',current,'rev-parse','--show-toplevel'],{encoding:'utf8'});
  if(git.status===0&&git.stdout.trim())root=path.resolve(git.stdout.trim());
  const found=[];
  while(true){
    for(const candidate of [path.join(current,'.mcp.json'),path.join(current,'.github','mcp.json')]){
      if(!existsSync(candidate))continue;
      const parsed=readJson(candidate),server=serverFromConfig(parsed);
      if(parsed.__parseError)found.push({path:candidate,invalid:true,error:parsed.__parseError});
      else if(server)found.push({path:candidate,invalid:false,server});
    }
    if(current===root||path.dirname(current)===current)break;
    current=path.dirname(current);
  }
  return found;
}
export function credentialHints(env=process.env,home=process.env.HOME||'') {
  const envSource=['COPILOT_GITHUB_TOKEN','GH_TOKEN','GITHUB_TOKEN'].find(key=>typeof env[key]==='string'&&env[key].trim());
  const configPath=home?path.join(home,'.copilot','config.json'):null;
  const configExists=Boolean(configPath&&existsSync(configPath));
  const gh=spawnSync('gh',['auth','status'],{encoding:'utf8'});
  return {environmentToken:envSource??null,copilotConfigExists:configExists,githubCliAuthenticated:gh.status===0,credentialHintPresent:Boolean(envSource||configExists||gh.status===0)};
}
export function inspectCopilotBinary(command='copilot') {
  const result=spawnSync(command,['--version'],{encoding:'utf8'});
  if(result.error||result.status!==0)return {installed:false,ok:false,error:String(result.error?.message||result.stderr||'copilot --version failed')};
  return {installed:true,...checkCopilotVersion(String(result.stdout||result.stderr||''))};
}
