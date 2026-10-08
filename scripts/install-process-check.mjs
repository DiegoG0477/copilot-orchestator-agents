#!/usr/bin/env node
import {readdir,readFile,readlink} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export async function assertInstallationIdle(installation,procRoot='/proc'){
  installation=path.resolve(installation);const active=[];
  const isRuntime=file=>{const relative=path.relative(installation,path.resolve(file));return ['bin/mcp-launcher.mjs','dist/index.js','src/index.ts'].includes(relative)||relative.startsWith('node_modules'+path.sep);};
  for(const pid of await readdir(procRoot)){
    if(!/^\d+$/.test(pid)||Number(pid)===process.pid)continue;
    try{
      const args=(await readFile(path.join(procRoot,pid,'cmdline'))).toString().split('\0').filter(Boolean);
      if(args.some(arg=>path.isAbsolute(arg)&&isRuntime(arg))){active.push(Number(pid));continue;}
      const relative=args.filter(arg=>/^(?:\.\/)?(?:bin\/mcp-launcher\.mjs|dist\/index\.js|src\/index\.ts|node_modules\/)/.test(arg));
      if(relative.length){const cwd=await readlink(path.join(procRoot,pid,'cwd'));if(relative.some(arg=>isRuntime(path.resolve(cwd,arg))))active.push(Number(pid));}
    }catch(error){if(!['ENOENT','ESRCH'].includes(error.code))throw new Error('Cannot verify installation is idle: PID '+pid+' '+error.code);}
  }
  if(active.length)throw new Error('Installation is in use by processes '+active.join(', ')+'. Finish active work and close its clients before installing; no processes were killed and no installation files were replaced.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{if(!process.argv[2])throw Error('Installation path required');await assertInstallationIdle(process.argv[2]);}
  catch(error){console.error(error.message);process.exitCode=1;}
}
