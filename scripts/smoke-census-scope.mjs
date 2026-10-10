import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {orchestrationProcesses} from '../dist/worker-maintenance.js';
async function proc(entries){
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-proc-'));
  for(const [pid,{args,ppid}] of Object.entries(entries)){
    await mkdir(path.join(root,pid));
    await writeFile(path.join(root,pid,'cmdline'),args.join('\0')+'\0');
    await writeFile(path.join(root,pid,'stat'),`${pid} (x) S ${ppid} 1 1 0 -1`);
  }
  return root;
}
test('a bwrap sandbox of a live desktop application is not orchestration',async()=>{
  const root=await proc({
    '100':{args:['bwrap','--unshare-all','--die-with-parent','valent'],ppid:50},
    '50':{args:['/usr/bin/gnome-shell'],ppid:1},
  });
  try{assert.deepEqual((await orchestrationProcesses(root)).processes,[]);}finally{await rm(root,{recursive:true,force:true});}
});
test('an orphaned or orchestrator-owned bwrap sandbox still blocks maintenance',async()=>{
  const root=await proc({
    '200':{args:['bwrap','--bind','/x','/y','node'],ppid:1},
    '300':{args:['bwrap','--bind','/x','/y','node'],ppid:310},
    '310':{args:['node','/opt/copilot-orchestrator-v4/dist/index.js'],ppid:1},
  });
  try{const pids=(await orchestrationProcesses(root)).processes.map(p=>p.pid).sort();assert.deepEqual(pids,[200,300,310]);}finally{await rm(root,{recursive:true,force:true});}
});
