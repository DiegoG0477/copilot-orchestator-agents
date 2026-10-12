// Benchmark-only instrumentation in an owned MCP child. Never shipped as runtime routing policy.
if(process.env.ORCHESTRATOR_PHASE5_PUBLIC_METER!=='1')throw Error('BENCHMARK_ONLY');
const target=process.env.PHASE5_METER_URL,token=process.env.PHASE5_METER_TOKEN;
if(!target?.startsWith('http://127.0.0.1:')||!token)throw Error('LOCAL_METER_REQUIRED');
const original=globalThis.fetch;
globalThis.fetch=(url,options)=>String(url)==='https://api.openadapter.in/v1/chat/completions'?original(target+'/chat/completions',{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token}}):original(url,options);
