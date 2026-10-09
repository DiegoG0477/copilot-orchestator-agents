import {readdir,lstat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import path from 'node:path';
import os from 'node:os';

// Only inspect the benchmark's own rollout, never auth/config or other prompts.
export async function observeCodexSupervisor(events,repo,startedAt,sessionsRoot=path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'sessions')){
 const threadId=events.find(e=>e.type==='thread.started')?.thread_id;
 const absent=reason=>({observed:false,reason,threadId:threadId??null});
 if(typeof threadId!=='string'||!/^[-a-f0-9]{36}$/.test(threadId))return absent('thread_identity_missing');
 const timestamp=Date.parse(startedAt);if(!Number.isFinite(timestamp))return absent('timestamp_missing');
 const files=[];
 for(const delta of [-1,0,1]){
  const date=new Date(timestamp+delta*86400000).toISOString().slice(0,10).replaceAll('-','/'),dir=path.join(sessionsRoot,date);
  let entries;try{entries=await readdir(dir);}catch(e){if(e.code==='ENOENT')continue;throw e;}
  for(const name of entries)if(name.endsWith('-'+threadId+'.jsonl'))files.push(path.join(dir,name));
 }
 if(files.length!==1)return absent('rollout_missing_or_ambiguous');
 const stat=await lstat(files[0]);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>50000000)return absent('rollout_unreadable');
 const stream=createReadStream(files[0]),lines=createInterface({input:stream,crlfDelay:Infinity});let meta=null;const contexts=[];
 try{for await(const line of lines){let row;try{row=JSON.parse(line);}catch{return absent('rollout_incomplete');}
  if(row.type==='session_meta')meta=row.payload;
  if(row.type==='turn_context')contexts.push({model:row.payload?.model,reasoningEffort:row.payload?.effort,cwd:row.payload?.cwd});
 }}finally{lines.close();stream.destroy();}
 if(meta?.id!==threadId||!contexts.length)return absent('runtime_context_missing');
 if(contexts.some(c=>c.cwd!==repo))return absent('runtime_workspace_mismatch');
 const model=contexts[0].model,reasoningEffort=contexts[0].reasoningEffort;
 if(typeof model!=='string'||typeof reasoningEffort!=='string')return absent('runtime_model_missing');
 return {observed:true,threadId,model,reasoningEffort,contextsObserved:contexts.length,identityConsistent:contexts.every(c=>c.model===model&&c.reasoningEffort===reasoningEffort),provenance:'benchmark-specific local Codex rollout turn_context'};
}
