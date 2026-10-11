// Observes the Antigravity supervisor model for one benchmark run from the CLI log.
// Agy writes one cli-YYYYMMDD_HHMMSS.log per process (local time). A run is attributed
// only when exactly one log starts inside its window and that log names exactly one model label.
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export const agyLogDir=path.join(os.homedir(),'.gemini','antigravity-cli','log');
const LOG_NAME=/^cli-(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})\.log$/;
const MODEL_LABEL=/Propagating selected model override to backend: label="([^"]+)"/g;

// 'Gemini 3.8 Flash (High)' -> { model: 'gemini-3.8-flash', reasoningEffort: 'high' }
export function parseAgyLabel(label){
  const match=/^(.*?)\s*\(([^)]+)\)\s*$/.exec(label.trim());
  const name=(match?match[1]:label).trim().toLowerCase().replace(/\s+/g,'-');
  return {model:name,reasoningEffort:match?match[2].trim().toLowerCase():null};
}

export async function observeAgySupervisor(report,{logDir=agyLogDir,slackMs=5000}={}){
  const start=Date.parse(report.startedAt)-slackMs,end=Date.parse(report.finishedAt)+slackMs;
  if(!Number.isFinite(start)||!Number.isFinite(end))return {observed:false,reason:'run_window_missing'};
  const names=await readdir(logDir).catch(()=>[]);
  const candidates=names.flatMap(file=>{
    const m=LOG_NAME.exec(file);if(!m)return [];
    const at=new Date(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]).getTime();
    return at>=start&&at<=end?[{file,at}]:[];
  });
  if(candidates.length!==1)return {observed:false,reason:candidates.length?'ambiguous_log_window':'no_log_in_window',candidates:candidates.map(c=>c.file)};
  const text=await readFile(path.join(logDir,candidates[0].file),'utf8');
  const labels=[...new Set([...text.matchAll(MODEL_LABEL)].map(m=>m[1]))];
  if(labels.length!==1)return {observed:false,reason:labels.length?'multiple_model_labels':'no_model_label',labels,log:candidates[0].file};
  return {observed:true,label:labels[0],...parseAgyLabel(labels[0]),log:candidates[0].file};
}
