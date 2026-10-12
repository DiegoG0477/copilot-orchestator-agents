import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {loadBalancerConfig} from './config.js';
import {mutateBalancer,readBalancerStore} from './state.js';
import {codexQuota,agyQuota,combinedSupervisorReserve} from './quota.js';
const exec=promisify(execFile);
export async function readCodexQuota():Promise<any>{
 const child=spawn('codex',['app-server','--stdio'],{stdio:['pipe','pipe','pipe']});child.stderr.resume();
 let buffer='',id=0;const pending=new Map<number,(value:any)=>void>();
 let rejectFailure:(error:Error)=>void=()=>{};
 const failure=new Promise<never>((_,reject)=>{rejectFailure=reject;});
 child.stdin.on('error',rejectFailure);child.on('error',rejectFailure);child.on('exit',()=>rejectFailure(Error('CODEX_QUOTA_PROCESS_EXIT')));
 const timer=setTimeout(()=>rejectFailure(Error('CODEX_QUOTA_TIMEOUT')),25000);
 child.stdout.on('data',chunk=>{buffer+=chunk;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{const response=JSON.parse(line);pending.get(response.id)?.(response);pending.delete(response.id);}catch{}}});
 const rpc=async(method:string,params:any)=>{const n=++id;const response:any=await Promise.race([new Promise(resolve=>{pending.set(n,resolve);child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');}),failure]);if(response.error)throw Error('CODEX_QUOTA_RPC_REJECTED');return response.result;};
 try{await rpc('initialize',{clientInfo:{name:'orchestrator_quota',version:'2.0.0'},capabilities:{experimentalApi:true}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'initialized'})+'\n');return await rpc('account/rateLimits/read',{});}
 finally{clearTimeout(timer);child.kill('SIGTERM');}
}
export async function refreshObservedQuotas(force=false){
 const config=await loadBalancerConfig();if(!force&&!config.observedQuotas?.enabled)return;
 const now=Date.now(),claimed=await mutateBalancer(store=>{if(!force&&(store.quotaRefreshAfter??0)>now)return false;store.quotaRefreshAfter=now+(config.observedQuotas?.refreshMinutes??5)*60000;return true;});
 if(!claimed)return;
 const ttl=(config.observedQuotas?.ttlMinutes??10)*60000;
 const results=await Promise.allSettled([readCodexQuota(),(async()=>{
  const [usage,model]=await Promise.all([exec('agy',['--print','/usage','--output-format','json'],{timeout:25000,maxBuffer:1024*1024}),exec('agy',['--print','/model','--output-format','json'],{timeout:25000,maxBuffer:1024*1024})]);
  return {usage:JSON.parse(usage.stdout),model:JSON.parse(model.stdout)?.command?.data?.id??null};
 })()]);
 await mutateBalancer(store=>{
  store.state.observedQuotas??={};const observedAt=Date.now();
  if(results[0].status==='fulfilled')store.state.observedQuotas.codex=codexQuota(results[0].value,observedAt,ttl);
  if(results[1].status==='fulfilled'){const result=results[1].value;store.state.observedQuotas.antigravity=agyQuota(result.usage,result.model,observedAt,ttl);}
  store.quotaRefreshStatus={at:observedAt,codex:results[0].status,antigravity:results[1].status};
  store.state.reserveGoActive=combinedSupervisorReserve(store.state.observedQuotas,store.state.reserveGoActive,observedAt,config);
 });
 return (await readBalancerStore()).state.observedQuotas;
}
