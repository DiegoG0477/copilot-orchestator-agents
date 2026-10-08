import {mkdir,cp,access} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function installAppSkills({home=os.homedir(),codexHome=process.env.CODEX_HOME||path.join(home,'.codex'),copilotHome=process.env.ORCHESTRATOR_COPILOT_HOME||process.env.COPILOT_HOME||path.join(home,'.copilot'),backupRoot}={}){
 const targets=[path.join(codexHome,'skills'),path.join(home,'.gemini','antigravity-cli','skills'),path.join(copilotHome,'skills')];
 for(const target of targets)for(const name of ['orch-plan','orch-danger']){
  const dest=path.join(target,name);
  let exists=false;try{await access(dest);exists=true;}catch(e){if(e.code!=='ENOENT')throw e;}
  if(exists&&backupRoot)await cp(dest,path.join(backupRoot,'app-skills',String(targets.indexOf(target)),name),{recursive:true});
  await mkdir(dest,{recursive:true});await cp(path.join(root,'integrations','app-modes',name),dest,{recursive:true});
 }
 return targets;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const flag=process.argv.indexOf('--backup-root');await installAppSkills({backupRoot:flag<0?undefined:process.argv[flag+1]});console.log('[OK] orch-plan and orch-danger skills installed for Codex, Antigravity and Copilot');}
