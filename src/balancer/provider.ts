import {constants} from 'node:fs';
import {open,lstat} from 'node:fs/promises';
import path from 'node:path';
import {balancerDirectory} from './config.js';
/** Credentials never enter models, traces, artifacts, or session metadata. */
export async function openAdapterCredential():Promise<string>{
  const dir=path.join(balancerDirectory(),'secrets'),file=path.join(dir,'openadapter.key');
  const stat=await lstat(dir);
  if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw Error('OPENADAPTER_SECRET_DIRECTORY_PERMISSIONS');
  const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {const info=await handle.stat();if(!info.isFile()||(info.mode&0o077)!==0)throw Error('OPENADAPTER_SECRET_PERMISSIONS');const key=(await handle.readFile('utf8')).trim();if(!key||key.startsWith('sk-or-')||/[\r\n]/.test(key))throw Error('OPENADAPTER_SECRET_INVALID');return key;}finally{await handle.close();}
}
export function openAdapterSessionProvider(){
  return {type:'openai' as const,wireApi:'completions' as const,baseUrl:'https://api.openadapter.in/v1',bearerTokenProvider:async()=>openAdapterCredential()};
}
