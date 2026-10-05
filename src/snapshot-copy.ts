import path from 'node:path';
import { constants } from 'node:fs';
import { open, lstat, realpath, readlink, symlink, mkdir, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const inside = (root:string, value:string) => value === root || value.startsWith(root + path.sep);
const normalized = (value:string) => value.split(path.sep).join('/');
export async function copySnapshot(source:string, destination:string, excluded:(relative:string)=>boolean):Promise<void> {
  const root = await realpath(source);
  await mkdir(destination, { recursive:true, mode:0o700 });
  const dest = await realpath(destination);
  if (inside(root,dest) || inside(dest,root)) throw new Error('SHADOW_COPY_DENIED: source and destination overlap');
  const options = { env:{PATH:'/usr/bin:/bin',HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}, maxBuffer:32*1024*1024 };
  let git = false;
  try { await exec('git',['-C',root,'rev-parse','--show-toplevel'],options); git = true; } catch {}
  let files:string[];
  if (git) {
    // No --full-name: a selected subtree is relative to its own root, not its parent repository.
    const { stdout } = await exec('git',['-C',root,'-c','core.fsmonitor=false','ls-files','--cached','--others','--exclude-standard','-z'],options);
    files = [...new Set(stdout.split('\0').filter(Boolean))];
  } else {
    files=[];
    const walk=async(relative:string):Promise<void>=>{
      for(const entry of await readdir(path.join(root,relative),{withFileTypes:true})) {
        const file=relative ? `${relative}/${entry.name}` : entry.name;
        if(excluded(file)) continue;
        if(entry.isDirectory()) await walk(file); else files.push(file);
      }
    };
    await walk('');
  }
  for (const input of files.sort()) {
    const file=normalized(input).replace(/\/$/,'');
    if (!file || path.isAbsolute(file) || file.split('/').some(x=>x==='..'||x==='') || file.includes('\\')) throw new Error('SHADOW_COPY_DENIED: unsafe manifest path');
    if (excluded(file)) continue;
    const from=path.join(root,file), to=path.join(dest,file);
    let info;
    try { info=await lstat(from); } catch(e:any) { if(e.code==='ENOENT') continue; throw e; } // tracked deletion
    if (!inside(root, await realpath(path.dirname(from)))) throw new Error('SHADOW_COPY_DENIED: aliased source ancestor');
    if (info.isDirectory()) throw new Error(`SHADOW_COPY_DENIED: nested repository/submodule ${file}; select its exact repository`);
    await mkdir(path.dirname(to),{recursive:true,mode:0o755});
    if (!inside(dest,await realpath(path.dirname(to)))) throw new Error('SHADOW_COPY_DENIED: aliased destination ancestor');
    if (info.isSymbolicLink()) {
      const link=await readlink(from);
      const resolved=await realpath(from).catch(()=>null);
      if (!resolved || !inside(root,resolved) || excluded(normalized(path.relative(root,resolved)))) continue;
      // Absolute in-repo links must not retain authority over the host source.
      const target=path.isAbsolute(link) ? path.relative(path.dirname(to),path.join(dest,path.relative(root,resolved))) : link;
      if (!inside(dest,path.resolve(path.dirname(to),target))) throw new Error('SHADOW_COPY_DENIED: escaping symlink');
      await symlink(target,to); continue;
    }
    if (!info.isFile()) throw new Error('SHADOW_COPY_DENIED: non-regular source');
    const handle=await open(from,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {
      const before=await handle.stat();
      if (!before.isFile() || before.dev!==info.dev || before.ino!==info.ino) throw new Error('SHADOW_INPUT_CHANGED: source replaced during snapshot');
      const output=await open(to,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,before.mode&0o777);
      try {
        // Copy bytes, never link or reuse the host inode. Bound memory independently of file size.
        const buffer=Buffer.allocUnsafe(1024*1024);
        let position=0;
        while(true) {
          const {bytesRead}=await handle.read(buffer,0,buffer.length,position);
          if(!bytesRead) break;
          let written=0;
          while(written<bytesRead) { const r=await output.write(buffer,written,bytesRead-written,position+written); if(!r.bytesWritten) throw new Error('SHADOW_COPY_FAILED: zero-byte write'); written+=r.bytesWritten; }
          position+=bytesRead;
        }
        const after=await handle.stat(), current=await lstat(from);
        if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||after.ino!==current.ino||after.dev!==current.dev) throw new Error('SHADOW_INPUT_CHANGED: source changed during snapshot');
      } finally {await output.close();}
    } finally {await handle.close();}
  }
}
