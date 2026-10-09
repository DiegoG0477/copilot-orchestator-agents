import {mkdir,readFile,writeFile,lstat,link,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
const marker=dir=>path.join(path.resolve(dir),'quota-stop.json');
export async function quotaGroupStopped(dir){
 if(!dir)return false;
 try{
  const file=marker(dir),st=await lstat(file);if(!st.isFile()||st.isSymbolicLink()||st.size>4096)throw Error('BENCHMARK_QUOTA_GROUP_INVALID');
  const data=JSON.parse(await readFile(file,'utf8'));if(data.schemaVersion!==1||data.reason!=='provider_quota_exhausted'||!Number.isFinite(Date.parse(data.observedAt)))throw Error('BENCHMARK_QUOTA_GROUP_INVALID');
  return true;
 }catch(error){if(error.code==='ENOENT')return false;throw error;}
}
export async function stopQuotaGroup(dir,source){
 if(!dir)return;
 await mkdir(path.resolve(dir),{recursive:true,mode:0o700});
 const temporary=marker(dir)+'.'+randomUUID()+'.tmp';
 await writeFile(temporary,JSON.stringify({schemaVersion:1,reason:'provider_quota_exhausted',observedAt:new Date().toISOString(),source:String(source).slice(0,200)}),{flag:'wx',mode:0o600});
 try{await link(temporary,marker(dir));}
 catch(error){if(error.code!=='EEXIST')throw error;await quotaGroupStopped(dir);}
 finally{await unlink(temporary);}
}
