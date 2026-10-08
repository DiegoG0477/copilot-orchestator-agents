import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export function modeLaunch(mode,args){
 if(!['plan','danger'].includes(mode))throw Error('Mode must be plan or danger');
 let client='codex',cwd=process.cwd(),task=null,prompt='',print=false;const sources=[];
 for(let i=0;i<args.length;i++){
  const a=args[i];if(a==='--print'){print=true;continue;}
  if(!['--client','--repo','--task','--prompt','--source'].includes(a)||!args[i+1])throw Error('Use --client codex|agy|copilot --repo PATH --task ID --source PATH --prompt TEXT; --print previews without launching');
  const v=args[++i];if(a==='--client')client=v;else if(a==='--repo')cwd=path.resolve(v);else if(a==='--task')task=v;else if(a==='--source')sources.push(v);else prompt=v;
 }
 if(!['codex','agy','copilot'].includes(client))throw Error('Unknown client');
 const instruction=(client==='codex'?'$':'/')+'orch-'+mode+(task?'\nReanuda exactamente '+task+'.':'')+(sources.length?'\nFuentes explícitas: '+sources.map(s=>JSON.stringify(path.resolve(cwd,s))).join(', '):'')+(prompt?'\n'+prompt:'');
 const command=client==='codex'?'codex-orchestrator':client==='agy'?'agy-orchestrator':'copilot-cli-orchestrator';
 return {command,args:client==='codex'?[instruction]:[client==='agy'?'--prompt-interactive':'--interactive',instruction],cwd,print};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{const launch=modeLaunch(process.argv[2],process.argv.slice(3));if(launch.print)console.log(JSON.stringify(launch,null,2));else{const child=spawn(launch.command,launch.args,{cwd:launch.cwd,stdio:'inherit',env:process.env});child.on('error',e=>{console.error(e.message);process.exitCode=1;});child.on('exit',code=>{process.exitCode=code??1;});}}
 catch(e){console.error(e.message);process.exitCode=2;}
}
