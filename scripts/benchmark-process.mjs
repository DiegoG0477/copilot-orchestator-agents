import {readdirSync,readFileSync} from 'node:fs';
function identity(pid){try{const text=readFileSync(`/proc/${pid}/stat`,'utf8'),fields=text.slice(text.lastIndexOf(')')+2).split(' ');return {pid,ppid:Number(fields[1]),start:fields[19]};}catch{return null;}}
// Capture host PIDs before terminating bwrap: --new-session descendants are not
// members of the wrapper's process group. Never signal a reused PID.
export function descendantSnapshot(rootPid){
 const rows=readdirSync('/proc').filter(x=>/^\d+$/.test(x)).map(x=>identity(Number(x))).filter(Boolean),wanted=new Set([rootPid]);
 for(let change=true;change;){change=false;for(const row of rows)if(wanted.has(row.ppid)&&!wanted.has(row.pid)){wanted.add(row.pid);change=true;}}
 return rows.filter(r=>wanted.has(r.pid));
}
export function signalSnapshot(rows,signal){for(const row of [...rows].reverse())if(identity(row.pid)?.start===row.start){try{process.kill(row.pid,signal);}catch{}}}
export function providerQuotaFailure(event){
 if(event?.type==='session.error')return event.data?.errorCode==='quota_exceeded'||event.data?.errorType==='quota';
 const message=value=>{
  if(typeof value==='string'){
   if(/^You have exceeded your monthly quota(?:\s*\(|$)/i.test(value.trim()))return true;
   try{return message(JSON.parse(value));}catch{return false;}
  }
  if(!value||typeof value!=='object')return false;
  if(value.reason==='model_quota_exhausted'||value.code==='quota_exceeded')return true;
  return [value.error,value.message,value.text,...(Array.isArray(value.content)?value.content:[])].some(message);
 };
 const step=event?.step_update;
 if(step?.step_type==='tool'&&['DONE','ERROR'].includes(step.state))return message(step.tool_info?.output)||message(step.error);
 const item=event?.item;
 return item?.type==='mcp_tool_call'&&(message(item.error)||message(item.result));
}
