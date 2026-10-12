#!/usr/bin/env node
import {createServer} from 'node:net';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {balancerDirectory} from '../dist/balancer/config.js';
import {openAdapterCredential} from '../dist/balancer/provider.js';
import {startBenchmarkMeter} from '../scripts/lib/openadapter-benchmark-meter.mjs';
const args=process.argv.slice(2);
let meter;

try{
 const directory=balancerDirectory(),providers=JSON.parse(await readFile(path.join(directory,'providers.json'),'utf8'));
 const catalog=providers.openadapter?.catalog??[];
 const positional=catalog.some(m=>m.modelId===args[0])?args.shift():undefined;
 const modelFlag=args.findIndex(arg=>arg==='--model'||arg==='-m');
 const inlineModel=args.find(arg=>arg.startsWith('--model='))?.slice('--model='.length);
 const explicitModel=(modelFlag>=0?args[modelFlag+1]:inlineModel)||positional||process.env.ORCHESTRATOR_OPENCODE_MODEL;
 let recent=[];
 try{recent=JSON.parse(await readFile(path.join(process.env.XDG_STATE_HOME||path.join(os.homedir(),'.local/state'),'opencode/model.json'),'utf8')).recent??[];}catch{}
 // Leave native model selection untouched when OpenCode already has history.
 // Qwen is only the first-launch fallback; explicit overrides remain supported.
 const modelId=explicitModel?.replace(/^openadapter\//,'')||(!recent.length?'0G-Qwen3.7-max':undefined);
 if(modelId){
  const model=catalog.find(m=>m.modelId===modelId);
  if(!model)throw Error('MODEL_NOT_DISCOVERED');
  if(model.usableOnPlan!==true)throw Error('PLAN_ACCESS_UNVERIFIED_OR_DENIED: refresh OpenAdapter catalog before launch');
 }
 const admitted=Object.fromEntries(catalog.filter(m=>m.usableOnPlan===true).map(m=>[m.modelId,{name:m.modelId}]));
 const key=await openAdapterCredential();
 if(process.env.ORCHESTRATOR_BENCHMARK==='1')meter=await startBenchmarkMeter({key,directory,purpose:'opencode_supervisor_benchmark'});
 const supervisorInstructions=(await readFile(new URL('../integrations/opencode/SKILL.md',import.meta.url),'utf8')).replace(/^---[\s\S]*?---\s*/, '');
 const configuration={
  '$schema':'https://opencode.ai/config.json',
  providers:{openadapter:{package:'aisdk:@ai-sdk/openai-compatible',name:'OpenAdapter',settings:{baseURL:meter?.baseUrl||'https://api.openadapter.in/v1',apiKey:'{env:OPENADAPTER_API_KEY}'},models:admitted}},
  agents:{build:{...(modelId?{model:`openadapter/${modelId}`} : {}),system:supervisorInstructions}},
  skills:[path.join(os.homedir(),'.config/opencode/skills'),fileURLToPath(new URL('../integrations/opencode',import.meta.url))],
  mcp:{servers:{'copilot-workers':{type:'local',command:[process.execPath,fileURLToPath(new URL('../bin/mcp-launcher.mjs',import.meta.url))],environment:{ORCHESTRATOR_API_SURFACE:'supervisor',XDG_CONFIG_HOME:process.env.XDG_CONFIG_HOME||path.join(os.homedir(),'.config')},disabled:false,codemode:false,timeout:{startup:30000,request:300000}}}},
 };
 await mkdir(directory,{recursive:true,mode:0o700});
 const configDirectory=path.join(directory,'opencode');
 await mkdir(configDirectory,{recursive:true,mode:0o700});
 const file=path.join(configDirectory,'opencode.json'),temporary=file+'.'+randomUUID();
 await writeFile(temporary,JSON.stringify(configuration,null,2)+'\n',{mode:0o600,flag:'wx'});await rename(temporary,file);
 const environment={...process.env,OPENADAPTER_API_KEY:meter?.token||key,XDG_CONFIG_HOME:directory,OPENCODE_CONFIG_DIR:configDirectory,OPENCODE_CONFIG:file,OPENCODE_CONFIG_CONTENT:JSON.stringify(configuration)};
 let server;
 try{
  // V2 snapshots the MCP tool catalog when the first turn starts. Connect it
  // before allowing that turn; no paid model warm-up and no shared daemon.
  if(!args.some(arg=>['--help','-h','--version','-v'].includes(arg))&&!args.includes('--server')&&(args[0]==='run'||!args.length||args[0]?.startsWith('-'))){
   const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
   const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
   const password=randomUUID(),url=`http://127.0.0.1:${port}`;
   environment.OPENCODE_PASSWORD=password;
   server=spawn('opencode',['serve','--hostname','127.0.0.1','--port',String(port)],{stdio:'ignore',env:environment});
   let spawnError;server.on('error',error=>{spawnError=error;});
   const headers={Authorization:'Basic '+Buffer.from('opencode:'+password).toString('base64')};
   const location='?location[directory]='+encodeURIComponent(process.cwd());
   let connected=false;
   const deadline=Date.now()+45000;
   for(let attempt=0;attempt<60&&Date.now()<deadline;attempt++){
    if(spawnError||server.exitCode!==null)throw Error('OPENCODE_SERVER_START_FAILED');
    try{
     const response=await fetch(url+'/api/experimental/mcp/copilot-workers/connect'+location,{method:'POST',headers,signal:AbortSignal.timeout(30000)});
     if(response.ok){
      const status=await fetch(url+'/api/mcp'+location,{headers,signal:AbortSignal.timeout(5000)}).then(r=>r.json());
      connected=status.data?.some(row=>row.name==='copilot-workers'&&row.status?.status==='connected')===true;
      if(connected)break;
     }
    }catch{/* Readiness only; never starts a model request. */}
    await new Promise(resolve=>setTimeout(resolve,500));
   }
   if(!connected)throw Error('OPENCODE_MCP_NOT_READY');
   const standalone=args.indexOf('--standalone');if(standalone>=0)args.splice(standalone,1);
   args.push('--server',url);
   if(modelId&&args[0]==='run'&&modelFlag<0&&!inlineModel)args.push('--model',`openadapter/${modelId}`);
  }
  const child=spawn('opencode',args,{stdio:'inherit',env:environment});
  const forward=signal=>{child.kill(signal);server?.kill(signal);};
  const interrupt=()=>forward('SIGINT'),terminate=()=>forward('SIGTERM');
  process.once('SIGINT',interrupt);process.once('SIGTERM',terminate);
  try{const [code]=await once(child,'exit');process.exitCode=code??1;}
  finally{process.off('SIGINT',interrupt);process.off('SIGTERM',terminate);}
 }finally{server?.kill('SIGTERM');}

}catch(error){console.error('OpenCode launch failed: '+(['MODEL_NOT_DISCOVERED','PLAN_ACCESS_UNVERIFIED_OR_DENIED','OPENCODE_SERVER_START_FAILED','OPENCODE_MCP_NOT_READY'].find(code=>String(error.message).startsWith(code))??'CONFIGURATION_OR_CREDENTIAL_ERROR')+'. Refresh catalog or check local setup.');process.exitCode=1;}
finally{await meter?.close();}
