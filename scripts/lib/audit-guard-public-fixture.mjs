// Test-only SDK and Gateway substitute. Loaded explicitly by the public MCP test.
// Never sends credentials, prompts, or requests to a real provider.
import {CopilotClient} from '@github/copilot-sdk';
if(process.env.ORCHESTRATOR_PUBLIC_GUARD_FIXTURE!=='1')throw Error('TEST_FIXTURE_ONLY');
const models=['grok-4.7','claude-sonnet-5.5'].map(id=>({id,capabilities:{supports:{tool_calls:true},limits:{max_context_window_tokens:200000}}}));
Object.defineProperty(CopilotClient.prototype,'rpc',{get(){return this.fixtureRpc??={models:{list:async()=>({models})},account:{getQuota:async()=>({})}};}});
CopilotClient.prototype.start=async function(){};CopilotClient.prototype.stop=async function(){return[];};CopilotClient.prototype.forceStop=async function(){};
CopilotClient.prototype.getAuthStatus=async()=>({isAuthenticated:true,authType:'fixture',login:'fixture'});CopilotClient.prototype.listSessions=async()=>[];
const report=JSON.stringify({findings:[],reviewedFiles:['value.mjs'],limitations:[]});
const nativeFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
 if(url==='https://api.openadapter.in/v1/chat/completions'){
  const p=JSON.parse(options.body),mode=process.env.AUDIT_GUARD_CASE;
  const content=mode==='oversize-response'?'UNTRUSTED'.repeat(20000):'AUDIT_JSON: '+report;
  return new Response(JSON.stringify({model:p.model,choices:[{index:0,message:{content},finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:30,total_tokens:130}}),{headers:{'Content-Type':'application/json','x-route-provider':mode==='mismatch'?'unadmitted-route':'fixture-route','x-route-model':'fixture-model'}});
 }
 if(String(url).startsWith('http://127.0.0.1:'))return nativeFetch(url,options);
 throw Error('FIXTURE_EXTERNAL_NETWORK_DENIED');
};
CopilotClient.prototype.createSession=async function(config){
 const events=new Map();let metrics={totalNanoAiu:0};
 const session={sessionId:config.sessionId,on(name,fn){const items=events.get(name)??[];items.push(fn);events.set(name,items);return()=>{};},rpc:{usage:{getMetrics:async()=>metrics},metadata:{contextInfo:async()=>({currentTokens:100,contextLimit:200000})}},disconnect:async()=>{},abort:async()=>{for(const f of events.get('session.idle')??[])f({data:{}});},sendAndWait:async({prompt})=>{
  let answer='AUDIT_JSON: '+report;
  try{
   if(config.provider){const r=await fetch(config.provider.baseUrl+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+await config.provider.bearerTokenProvider()},body:JSON.stringify({model:config.model,messages:[{role:'system',content:config.systemMessage.content},{role:'user',content:prompt}],max_tokens:config.provider.maxOutputTokens,stream:false})});const b=await r.json();if(!r.ok)throw Error(b.error.code);answer=b.choices[0].message.content;}
   metrics={totalNanoAiu:0,modelMetrics:{[config.model]:{inputTokens:100,outputTokens:30}}};
   return{data:{content:answer}};
  }finally{for(const f of events.get('session.idle')??[])f({data:{}});}
 }};return session;
};
