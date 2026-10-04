import path from 'node:path';
import type {CapabilityManifest} from './capability-registry.js';
export type TriggerContext={intent:string;files?:string[];frameworks?:string[];languages?:string[];signals?:string[]};
const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[-_]+/g,' ');
function phraseMatches(intent:string,phrase:string){const value=normalize(phrase).trim();if(!value)return false;const escaped=value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+');return new RegExp('(?:^|[^a-z0-9])'+escaped+'(?=$|[^a-z0-9])','i').test(normalize(intent));}
function globMatches(file:string,glob:string){let pattern='';for(let i=0;i<glob.length;i++){const c=glob[i];if(c==='*'){if(glob[i+1]==='*'){i++;if(glob[i+1]==='/'){i++;pattern+='(?:.*/)?';}else pattern+='.*';}else pattern+='[^/]*';}else if(c==='?')pattern+='[^/]';else pattern+=c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}const target=glob.includes('/')?file.replace(/\\/g,'/'):path.posix.basename(file.replace(/\\/g,'/'));return new RegExp('^'+pattern+'$','i').test(target);}
export function matchCapabilityTriggers(manifest:CapabilityManifest,input:TriggerContext){
  const t=manifest.triggers,evidence:Record<string,string[]>={};
  const intents=t.intents.filter(p=>phraseMatches(input.intent,p));if(intents.length)evidence.intent=intents;
  const files=(input.files??[]).filter(f=>(t.fileGlobs??[]).some(g=>globMatches(f,g)));if(files.length)evidence.path=files;
  const frameworks=(input.frameworks??[]).filter(f=>(t.frameworks??[]).some(x=>normalize(x)===normalize(f)));if(frameworks.length)evidence.framework=frameworks;
  const languages=(input.languages??[]).filter(l=>(t.languages??[]).some(x=>normalize(x)===normalize(l)));if(languages.length)evidence.language=languages;
  const signals=(input.signals??[]).filter(s=>(t.signals??[]).includes(s));if(signals.length)evidence.signal=signals;
  const dimensions=Object.keys(evidence).length;
  let confidence=0;
  if(dimensions){confidence=.55;if(evidence.intent?.some(p=>normalize(p).trim().split(/\s+/).length>=2))confidence=.70;
    if(evidence.framework||evidence.language||evidence.path)confidence=.70;
    if(evidence.signal||dimensions>=2)confidence=.85;
    if(evidence.framework&&evidence.path&&evidence.intent)confidence=.95;
  }
  return {matched:dimensions>0,confidence,evidence};
}
