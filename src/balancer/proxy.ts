import {createServer,type Server,type IncomingMessage,type ServerResponse} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {loadBalancerConfig} from './config.js';
import {openAdapterCredential} from './provider.js';
import {mutateBalancer} from './state.js';
import {openAdapterQuota} from './quota.js';
import {usageTap,recordWireUsage} from './wire-usage.js';
import {observeFailure} from './breakers.js';
import type {LaneLease} from './types.js';
const bindings=new Map<string,{laneId:string;ownerId:string}>();
let proxy:Promise<{server:Server;baseUrl:string}>|undefined;
export async function reserveWireRequest(binding:{laneId:string;ownerId:string},modelId:string){
 return mutateBalancer((store,config)=>{
  const s=store.state,lane=s.lanes[binding.laneId],p=s.providers.openadapter;
  if(!lane||!lane.active||lane.ownerId!==binding.ownerId||lane.providerId!=='openadapter'||lane.modelId!==modelId)throw Error('WIRE_LANE_AFFINITY_REQUIRED');
  if(s.models[`openadapter:${modelId}`]?.state&&s.models[`openadapter:${modelId}`].state!=='closed')throw Error('WIRE_MODEL_BLOCKED');
  if(p.credentialDisabled||p.circuit.state!=='closed'||p.blockedUntil!==null&&p.blockedUntil>Date.now())throw Error('WIRE_PROVIDER_BLOCKED');
  const pressured=s.reserveGoActive&&s.guard.level==='RESTRICT',cap=pressured?config.go.pressuredTaskCallCap:config.go.taskCallCap;
  const key=String(lane.fencingToken),prior=s.wireCallsByLease?.[key]??0;
  if((s.goCallsByTask[lane.taskId]??0)+(prior?1:0)>cap)throw Error('GO_TASK_CALL_CAP');
  if((s.wireConcurrency??0)>=(pressured?1:p.concurrencyLimit))throw Error('GO_WIRE_CONCURRENCY_CAP');
  const requestId=randomUUID();s.wireRequests??={};s.wireRequests[requestId]={laneId:lane.laneId,fencingToken:lane.fencingToken};
  s.wireCallsByLease??={};s.wireCallsByLease[key]=prior+1;s.wireConcurrency=Object.keys(s.wireRequests).length;
  if(prior)s.goCallsByTask[lane.taskId]=(s.goCallsByTask[lane.taskId]??0)+1;
  const decision=store.decisions.find(d=>d.id===lane.decisionId);
  return {modelId:lane.modelId,taskId:lane.taskId,requestId,purpose:decision?.request.purpose??'production'};
 });
}
async function handler(req:IncomingMessage,res:ServerResponse){
 let requestId:string|undefined,modelId:string|undefined;const started=Date.now();let measured:Record<string,unknown>|undefined;
 try{
  const auth=req.headers.authorization,token=auth?.startsWith('Bearer ')?auth.slice(7):'';
  const binding=bindings.get(token);if(!binding){res.writeHead(401);res.end();return;}
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404);res.end();return;}
  const config=await loadBalancerConfig(),chunks:Buffer[]=[];let length=0;
  for await(const chunk of req){length+=chunk.length;if(length>config.go.maxRequestBytes){res.writeHead(413);res.end();return;}chunks.push(Buffer.from(chunk));}
  const body=Buffer.concat(chunks),parsed=JSON.parse(body.toString('utf8'));
  if(typeof parsed.model!=='string')throw Error('WIRE_MODEL_REQUIRED');
  const route=await reserveWireRequest(binding,parsed.model);requestId=route.requestId;modelId=route.modelId;
  measured={requestId,purpose:route.purpose==='benchmark'?'worker_benchmark':'worker',provider:'openadapter',requestedModel:modelId,taskId:route.taskId,startedAt:new Date(started).toISOString(),usage:null,httpStatus:null};
  await recordWireUsage({...measured,event:'request_started'});
  const credential=await openAdapterCredential();
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),config.go.requestTimeoutMs);
  res.on('close',()=>{if(!res.writableFinished)controller.abort();});
  try{
   const upstream=await fetch('https://api.openadapter.in/v1/chat/completions',{method:'POST',body,headers:{'Content-Type':'application/json',Authorization:`Bearer ${credential}`},redirect:'error',signal:controller.signal});
   Object.assign(measured,{httpStatus:upstream.status,routeProvider:upstream.headers.get('x-route-provider'),routeModel:upstream.headers.get('x-route-model'),quota:Object.fromEntries(['x-quota-5h','x-quota-week','x-quota-month','retry-after'].map(k=>[k,upstream.headers.get(k)]).filter(([,v])=>v!==null))});
   const observed=openAdapterQuota(upstream.headers);
   if(observed)await mutateBalancer(store=>{store.state.observedQuotas??={};store.state.observedQuotas.openadapter=observed;});
   const retryAfter=upstream.headers.get('retry-after');
   if(!upstream.ok){
    let quotaExplicit=false;
    if(upstream.status===429&&upstream.body){
      const reader=upstream.body.getReader();let size=0,text='';
      try{while(size<16384){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size<=16384)text+=Buffer.from(next.value).toString('utf8');}if(size<=16384){try{const error=JSON.parse(text)?.error;quotaExplicit=['insufficient_quota','quota_exceeded','budget_exhausted'].includes(error?.code??error?.type);}catch{}}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    }
    await mutateBalancer((store,c)=>{
      const at=Date.now(),failure=observeFailure(store.state,'openadapter',route.modelId,{status:upstream.status,retryAfter,quotaExplicit},at,c);
      store.state.laneFailures??={};const prior=store.state.laneFailures[binding.laneId];
      store.state.laneFailures[binding.laneId]={failureClass:failure.failureClass,count:(prior?.count??0)+1,at};
    });
    // Provider error bodies are intentionally not logged or replayed: they can echo secrets or prompts.
    await upstream.body?.cancel();
    res.writeHead(upstream.status,{'Content-Type':'application/json',...(retryAfter?{'Retry-After':retryAfter}:{})});
    res.end(JSON.stringify({error:{message:'OpenAdapter request rejected; preserved task and provider observation.',code:`provider_http_${upstream.status}`}}));return;
   }
   res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type')??'application/json'});
   if(upstream.body)await pipeline(Readable.fromWeb(upstream.body as any),usageTap(upstream.headers.get('content-type')?.includes('text/event-stream')??false,usage=>{measured!.usage=usage;}),res);else res.end();
  }finally{clearTimeout(timer);}
 }catch(error){
  if(measured)measured.error=(error as Error).name;
  if(modelId&&(error as Error).name==='AbortError')await mutateBalancer((store,c)=>observeFailure(store.state,'openadapter',modelId!,{kind:'timeout'},Date.now(),c));
  if(!res.headersSent){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'Provider bridge stopped safely',code:'BALANCER_WIRE_STOP'}}));}else res.destroy();
 }finally{if(measured)await recordWireUsage({...measured,event:'request_finished',elapsedMs:Date.now()-started}).catch(()=>{});if(requestId)await mutateBalancer(store=>{delete store.state.wireRequests?.[requestId!];store.state.wireConcurrency=Object.keys(store.state.wireRequests??{}).length;});}
}
async function startProxy(){
 const server=createServer((req,res)=>{void handler(req,res).catch(()=>res.destroy());});
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 server.unref();const address=server.address();if(!address||typeof address==='string')throw Error('PROXY_BIND_FAILED');
 return {server,baseUrl:`http://127.0.0.1:${address.port}/v1`};
}
export async function routedOpenAdapterProvider(lease:LaneLease){
 proxy??=startProxy();const {baseUrl}=await proxy;
 const token=randomBytes(32).toString('hex');bindings.set(token,{laneId:lease.laneId,ownerId:lease.ownerId});
 return {type:'openai' as const,wireApi:'completions' as const,baseUrl,bearerTokenProvider:async()=>token};
}
