import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdir,appendFile} from 'node:fs/promises';
import path from 'node:path';

// Local, authenticated measurement of actual HTTP calls, including SDK retries.
// Never persist prompts, completions, credentials or authorization headers.
export async function startBenchmarkMeter({key,directory,purpose,upstream='https://api.openadapter.in',requestTimeoutMs=180000,onHeaders,stopOnDenial=false,maxRequests=Infinity,stopQuotaUsedPct=100}){
 const runId=randomUUID(),token=randomUUID(),ledger=path.join(directory,'evidence','benchmark-usage.jsonl');
 await mkdir(path.dirname(ledger),{recursive:true,mode:0o700});
 const rows=[];let pending=Promise.resolve(),deniedStatus=null,startedRequests=0;
 const record=row=>{pending=pending.then(()=>appendFile(ledger,JSON.stringify(row)+'\n',{mode:0o600}));return pending;};
 const server=createServer(async(req,res)=>{
  if(req.headers.authorization!==`Bearer ${token}`){res.writeHead(401).end();return;}
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
  if(deniedStatus||startedRequests>=maxRequests){req.resume();res.writeHead(deniedStatus??429,{'Content-Type':'application/json'}).end(JSON.stringify({error:{code:'benchmark_provider_stopped',message:'Benchmark budget or provider stop; no further Gateway request was sent.'}}));return;}
  startedRequests++;
  const start=Date.now(),requestId=randomUUID();let row;
  const controller=new AbortController();res.on('close',()=>{if(!res.writableFinished)controller.abort();});
  try{
   let body='';for await(const chunk of req){body+=chunk;if(body.length>16*1024*1024)throw Error('REQUEST_TOO_LARGE');}
   const payload=JSON.parse(body);
   row={runId,requestId,purpose,provider:'openadapter',requestedModel:payload.model,startedAt:new Date(start).toISOString(),httpStatus:null,usage:null,routeProvider:null,routeModel:null};
   await record({...row,event:'request_started'});
   const response=await fetch(upstream+'/v1/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(requestTimeoutMs)])});
   if(onHeaders){try{await onHeaders(response.headers);}catch{row.quotaObservationError='PERSIST_FAILED';}}
   row.httpStatus=response.status;row.routeProvider=response.headers.get('x-route-provider');row.routeModel=response.headers.get('x-route-model');
   if(stopOnDenial&&[401,403,429].includes(response.status))deniedStatus=response.status;
   row.quota=Object.fromEntries(['x-quota-5h','x-quota-week','x-quota-month','retry-after'].map(h=>[h,response.headers.get(h)]).filter(([,v])=>v!==null));
   if(['x-quota-5h','x-quota-week','x-quota-month'].some(h=>{const value=row.quota[h];return typeof value==='string'&&/^\d+(?:\.\d+)?%$/.test(value)&&Number(value.slice(0,-1))>=stopQuotaUsedPct;}))deniedStatus=429;
   res.writeHead(response.status,{'Content-Type':response.headers.get('content-type')||'application/json',...(response.headers.has('retry-after')?{'Retry-After':response.headers.get('retry-after')}:{})});
   const sse=response.headers.get('content-type')?.includes('text/event-stream');let buffer='',decoder=new TextDecoder();
   const inspect=text=>{try{const value=JSON.parse(text);if(value.usage)row.usage=value.usage;}catch{}};
   for await(const chunk of response.body){
    res.write(chunk);buffer+=decoder.decode(chunk,{stream:true});
    if(sse){let newline;while((newline=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,newline).trim();buffer=buffer.slice(newline+1);if(line.startsWith('data:'))inspect(line.slice(5).trim());}}
   }
   buffer+=decoder.decode();if(sse){if(buffer.trim().startsWith('data:'))inspect(buffer.trim().slice(5).trim());}else inspect(buffer);
   res.end();
  }catch(error){if(row)row.error=error?.name??'Error';if(!res.headersSent)res.writeHead(502);res.end();}
  finally{if(row){row.elapsedMs=Date.now()-start;rows.push(row);await record({...row,event:'request_finished'});}}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {baseUrl:`http://127.0.0.1:${server.address().port}/v1`,token,ledger,runId,rows,get stopped(){return !!deniedStatus||startedRequests>=maxRequests;},async close(){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await pending;}};
}
