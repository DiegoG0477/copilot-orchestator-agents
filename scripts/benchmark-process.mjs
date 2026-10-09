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
