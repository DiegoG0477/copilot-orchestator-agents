import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';import path from 'node:path';import os from 'node:os';
const exec=promisify(execFile);
// The sandbox binds /usr only. A Node installed elsewhere (CI tool cache) must be bound explicitly, or bwrap cannot exec it.
const nodeDirectory=path.dirname(realpathSync(process.execPath));
const nodeBinds=nodeDirectory.startsWith('/usr/')||nodeDirectory==='/usr'?[]:['--ro-bind',nodeDirectory,nodeDirectory];
export const reproducerTemplate="import * as sut from './candidate.mjs';\nimport assert from 'node:assert/strict';\n// ASSERTIONS supplied by the auditor follow. Use sut.<exportedSymbol>.\n";
export async function runReproducer(source,assertions){
 const directory=await mkdtemp(path.join(os.tmpdir(),'audit-reproducer-'));
 try{
  await writeFile(path.join(directory,'candidate.mjs'),source.replace(/\bfunction (\w+)\(/g,'export function $1('));
  await writeFile(path.join(directory,'check.mjs'),reproducerTemplate+assertions+'\n');
  try{await exec('bwrap',['--unshare-all','--die-with-parent','--new-session','--ro-bind','/usr','/usr','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64','--proc','/proc','--dev','/dev','--tmpfs','/tmp',...nodeBinds,'--ro-bind',directory,'/case','--chdir','/case',process.execPath,'--disable-proto=throw','check.mjs'],{timeout:3000,maxBuffer:32000,env:{PATH:'/usr/bin',LANG:'C.UTF-8'}});return {passed:true};}
  catch(error){return {passed:false,infrastructureFailure:!!error.killed||error.code==='ENOENT'||String(error.stderr).startsWith('bwrap:'),error:String(error.stderr||error.message).slice(0,1500)};}
 }finally{await rm(directory,{recursive:true,force:true});}
}
