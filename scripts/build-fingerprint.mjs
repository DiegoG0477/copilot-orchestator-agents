#!/usr/bin/env node
import {createHash} from 'node:crypto';
import {readdir,readFile,lstat,readlink} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const inputs=['src','bin','scripts','integrations','capabilities','config','plugins','resources','third_party','package.json','package-lock.json','tsconfig.json','install.sh'];
export async function buildFingerprint(root){
  const hash=createHash('sha256');
  async function visit(relative){
    const file=path.join(root,relative);let stat;
    try{stat=await lstat(file);}catch(error){if(error.code==='ENOENT')return;throw error;}
    if(stat.isDirectory()){for(const name of (await readdir(file)).sort())await visit(path.join(relative,name));return;}
    const content=stat.isSymbolicLink()?Buffer.from(await readlink(file)):await readFile(file);
    hash.update(JSON.stringify([relative,stat.isSymbolicLink()?'link':'file',stat.mode&0o111,content.length])+'\n');hash.update(content);
  }
  for(const input of inputs)await visit(input);
  return hash.digest('hex');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(await buildFingerprint(path.resolve(process.argv[2]??'.')));
