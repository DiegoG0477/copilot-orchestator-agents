#!/usr/bin/env node
import {previewWorkerMaintenance,interruptWorkerForMaintenance,EXCLUSIVE_ATTESTATION} from '../dist/worker-maintenance.js';
const options={};
try{
  for(let i=2;i<process.argv.length;i++){
    const key=process.argv[i];
    if(key==='--apply'||key==='--exclusive-local-workspace'){options[key]=true;continue;}
    if(!['--workspace','--task','--session','--expected-digest'].includes(key)||!process.argv[i+1]||process.argv[i+1].startsWith('--'))throw Error('Unknown or incomplete option: '+key);
    options[key]=process.argv[++i];
  }
  if(!options['--workspace']||!options['--task']||!options['--session'])throw Error('Usage: copilot-orchestrator repair-workers --workspace PATH --task ID --session ID [--apply --expected-digest SHA256 --exclusive-local-workspace]');
  const input={workspace:options['--workspace'],taskId:options['--task'],sessionId:options['--session']};
  const result=options['--apply']?await interruptWorkerForMaintenance({...input,expectedDigest:options['--expected-digest']??'',attestation:options['--exclusive-local-workspace']?EXCLUSIVE_ATTESTATION:''}):await previewWorkerMaintenance(input.workspace,input.taskId,input.sessionId);
  console.log(JSON.stringify(result,null,2));
}catch(error){console.error(String(error.message??error));process.exitCode=1;}
