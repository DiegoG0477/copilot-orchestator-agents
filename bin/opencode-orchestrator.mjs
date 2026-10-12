#!/usr/bin/env node
import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {balancerDirectory} from '../dist/balancer/config.js';
import {openAdapterCredential} from '../dist/balancer/provider.js';
const [modelId,...args]=process.argv.slice(2);
if(!modelId||modelId.startsWith('-')){console.error('Usage: opencode-orchestrator EXACT_OPENADAPTER_MODEL_ID [opencode arguments]');process.exit(2);}
try{
 const directory=balancerDirectory(),providers=JSON.parse(await readFile(path.join(directory,'providers.json'),'utf8'));
 if(!providers.openadapter?.catalog.some(m=>m.modelId===modelId))throw Error('MODEL_NOT_DISCOVERED');
 const key=await openAdapterCredential();
 const configuration={
  '$schema':'https://opencode.ai/config.json',
  provider:{openadapter:{npm:'@ai-sdk/openai-compatible',name:'OpenAdapter',options:{baseURL:'https://api.openadapter.in/v1',apiKey:'{env:OPENADAPTER_API_KEY}'},models:{[modelId]:{name:modelId}}}},
  model:`openadapter/${modelId}`,
  mcp:{'copilot-workers':{type:'local',command:['copilot-workers-mcp'],environment:{ORCHESTRATOR_API_SURFACE:'supervisor'},enabled:true}},
 };
 await mkdir(directory,{recursive:true,mode:0o700});
 const file=path.join(directory,'opencode-orchestrator.json'),temporary=file+'.'+randomUUID();
 await writeFile(temporary,JSON.stringify(configuration,null,2)+'\n',{mode:0o600,flag:'wx'});await rename(temporary,file);
 const child=spawn('opencode',args,{stdio:'inherit',env:{...process.env,OPENADAPTER_API_KEY:key,OPENCODE_CONFIG:file}});
 child.on('error',()=>{console.error('Could not launch OpenCode. Check that opencode is installed.');process.exitCode=1;});
 child.on('exit',code=>{process.exitCode=code??1;});
}catch(error){console.error('OpenCode launch requires configured OpenAdapter credentials and an exact discovered model. No credential was printed.');process.exitCode=1;}
