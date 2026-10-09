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
  return [value.error,value.message,value.text,value.result,...(Array.isArray(value.content)?value.content:[])].some(message);
 };
 if(event?.type==='tool.execution_complete')return message(event.data?.error)||message(event.data?.result);
 const step=event?.step_update;
 if(step?.step_type==='tool'&&['DONE','ERROR'].includes(step.state))return message(step.tool_info?.output)||message(step.error);
 const item=event?.item;
 return item?.type==='mcp_tool_call'&&(message(item.error)||message(item.result));
}

export function benchmarkFinalResponse(stdout){
 const events=stdout.split('\n').flatMap(line=>{try{return[JSON.parse(line)]}catch{return[]}});
 return events.flatMap(e=>e.type==='item.completed'&&e.item?.type==='agent_message'?[e.item.text]:e.type==='assistant.message'&&e.data?.content?[e.data.content]:e.event==='result'?[e.result?.response??'']:[]).at(-1)??'';
}
export function rootcauseFinalCheck(final){
 return /OTP/i.test(final)&&/metadata|atribuci/i.test(final)&&/rollback|reversi[oó]n/i.test(final)&&/require_finding_access|scope_helpers/i.test(final)&&!/no pude completar el diagn[oó]stico|no tengo (?:hallazgos|evidencia)|scout sigue sin terminar|diagn[oó]stico\s*(?:\*\*|:)??\s*(?:incompleto|bloqueado)|su cuerpo no qued[oó] legible|SCOUT_DELTA_BUDGET_GUARD/i.test(final);
}
