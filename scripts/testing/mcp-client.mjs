import {spawn} from 'node:child_process';
import {once} from 'node:events';

export function launchMcp(command,args,{cwd,env,timeoutMs=15000}={}){
  const child=spawn(command,args,{cwd,env,stdio:['pipe','pipe','pipe']});
  const pending=new Map(),trace=[];let sequence=0,buffer='',stderr='';
  const fail=error=>{for(const job of pending.values())job.reject(error);pending.clear();};
  child.on('error',fail);child.on('exit',(code,signal)=>fail(new Error(`MCP exited (${code??signal}): ${stderr.slice(-2000)}`)));
  child.stdin.on('error',fail);
  child.stderr.on('data',data=>{stderr=(stderr+data).slice(-16000);});
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',data=>{
    buffer+=data;
    while(buffer.includes('\n')){
      const end=buffer.indexOf('\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+1);
      try{const value=JSON.parse(line);pending.get(value.id)?.resolve(value);pending.delete(value.id);}catch{}
    }
  });
  async function rpc(method,params){
    const id=++sequence,start=Date.now();let timer;
    try{
      const result=await new Promise((resolve,reject)=>{
        pending.set(id,{resolve,reject});
        timer=setTimeout(()=>{pending.delete(id);reject(new Error(`MCP timeout: ${method} ${params?.name??''}`));},timeoutMs);
        child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
      });
      trace.push({method,params,result,durationMs:Date.now()-start});
      if(result.error)throw new Error(JSON.stringify(result.error));
      return result.result;
    }finally{clearTimeout(timer);}
  }
  return {child,trace,rpc,
    async initialize(){const result=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'orchestrator-lab',version:'1'}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');return result;},
    async call(name,args){const result=await rpc('tools/call',{name,arguments:args});if(result.isError)throw new Error(result.content?.[0]?.text??'MCP tool error');return JSON.parse(result.content[0].text);},
    async close(){if(child.exitCode!==null||child.signalCode)return;const done=once(child,'exit');child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),2000);try{await done;}finally{clearTimeout(timer);}},
  };
}
