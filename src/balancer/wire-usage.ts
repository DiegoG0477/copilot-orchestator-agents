import {Transform} from 'node:stream';
import {StringDecoder} from 'node:string_decoder';
import {mkdir,appendFile} from 'node:fs/promises';
import path from 'node:path';
import {balancerDirectory} from './config.js';
/** Observe provider usage while forwarding the original bytes unchanged. Never retain content. */
export function usageTap(sse:boolean,onUsage:(usage:Record<string,number>)=>void){
 const decoder=new StringDecoder('utf8');let buffer='',overflow=false;
 const inspect=(text:string)=>{try{const u=JSON.parse(text)?.usage;if(!u)return;const safe:Record<string,number>={};for(const k of ['prompt_tokens','completion_tokens','total_tokens'])if(typeof u[k]==='number'&&Number.isFinite(u[k])&&u[k]>=0)safe[k]=u[k];if(Object.keys(safe).length)onUsage(safe);}catch{}};
 const consume=(text:string)=>{buffer+=text;if(sse){let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i).trim();buffer=buffer.slice(i+1);if(!overflow&&line.startsWith('data:'))inspect(line.slice(5));overflow=false;}}if(buffer.length>1024*1024){buffer='';overflow=true;}};
 return new Transform({transform(chunk,_encoding,done){consume(decoder.write(chunk));done(null,chunk);},flush(done){consume(decoder.end());if(!overflow){if(sse&&buffer.trim().startsWith('data:'))inspect(buffer.trim().slice(5));else if(!sse)inspect(buffer);}buffer='';done();}});
}
export async function recordWireUsage(row:Record<string,unknown>){
 const directory=path.join(balancerDirectory(),'evidence');await mkdir(directory,{recursive:true,mode:0o700});
 await appendFile(path.join(directory,'benchmark-usage.jsonl'),JSON.stringify(row)+'\n',{mode:0o600});
}
