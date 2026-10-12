import {spawn} from 'node:child_process';
import {mkdir,writeFile,appendFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
// Real public stdio transport. Fixture setup and independent verification stay
// outside this client; it never invokes internal/admin tools.
export async function publicBenchmark({root,repo,client='codex',balancerDirectory=path.join(root,'balancer')}){
 await mkdir(root,{recursive:true});
 const source=fileURLToPath(new URL('../..',import.meta.url));
 const env={...process.env,ORCHESTRATOR_API_SURFACE:'supervisor',ORCHESTRATOR_BENCHMARK:'1',ORCHESTRATOR_SESSION_CWD:repo,ORCHESTRATOR_LAUNCH_CWD:repo,ORCHESTRATOR_SPRINTS_ROOT:path.join(root,'sprints'),ORCHESTRATOR_BALANCER_DIR:balancerDirectory,ORCHESTRATOR_MODELS_CONFIG:path.join(os.homedir(),'.config/copilot-orchestrator/models.json')};delete env.OPENROUTER_API_KEY;
 const child=spawn(process.execPath,[path.join(source,'dist/index.js')],{cwd:repo,env,stdio:['pipe','pipe','pipe']});
 let id=0,buffer='',stderr='';const pending=new Map();
 child.stderr.on('data',b=>stderr+=b);
 child.stdout.on('data',b=>{buffer+=b;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{const r=JSON.parse(line);pending.get(r.id)?.resolve(r);pending.delete(r.id);}catch{}}});
 child.on('exit',()=>{for(const p of pending.values())p.reject(Error('MCP_EXIT'));pending.clear();});
 async function rpc(method,params){const n=++id;let timer;try{return await Promise.race([new Promise((resolve,reject)=>{pending.set(n,{resolve,reject});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('MCP_TIMEOUT:'+method)),390000);})]);}finally{clearTimeout(timer);pending.delete(n);}}
 await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:client,version:'v7-closure'}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const listed=await rpc('tools/list',{}),names=new Set(listed.result.tools.map(t=>t.name));await writeFile(path.join(root,'tools.json'),JSON.stringify(listed.result,null,2));
 async function call(name,args){if(!name.startsWith('work_')||!names.has(name))throw Error('NONPUBLIC_TOOL:'+name);const r=await rpc('tools/call',{name,arguments:args});await appendFile(path.join(root,'public-calls.jsonl'),JSON.stringify({at:new Date().toISOString(),name,args,response:r})+'\n');if(r.error||r.result?.isError)throw Error('PUBLIC_CALL_FAILED:'+JSON.stringify(r).slice(0,1800));return JSON.parse(r.result.content[0].text);}
 async function expand(ctx,value){if(value.truncated&&value.resultArtifactId){let content='',offset=0;for(let n=0;n<200;n++){const page=await call('work_status',{...ctx,artifactId:value.resultArtifactId,offset,limit:12000});content+=page.content;if(page.nextOffset===null)return JSON.parse(content);offset=page.nextOffset;}throw Error('ARTIFACT_PAGE_LIMIT');}return value;}
 async function finish(ctx,value){value=await expand(ctx,value);for(let n=0;value.operationId&&['running','accepted'].includes(value.state??(value.accepted?'accepted':''));n++){if(n>=30)throw Error('OPERATION_WAIT_LIMIT');value=await expand(ctx,await call('work_wait',{...ctx,operationId:value.operationId,timeoutSeconds:20}));}return value.completedWait&&value.result&&typeof value.result==='object'?await expand(ctx,value.result):value;}
 async function close(){await writeFile(path.join(root,'stderr.log'),stderr);child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),2000);timer.unref();}
 return {call,finish,expand,close,root,repo,client};
}
