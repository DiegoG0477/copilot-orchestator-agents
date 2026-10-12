#!/usr/bin/env node
import {mkdir,lstat,readFile,writeFile,rename,chmod,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {withStateLock} from '../dist/state-lock.js';
import {mutateBalancer} from '../dist/balancer/state.js';

export function normalizeOpenAdapterCatalog(payload,observedAt=new Date().toISOString()) {
  if(!Array.isArray(payload?.data)||!payload.data.length)throw Error('OPENADAPTER_CATALOG_INVALID');
  return payload.data.filter(m=>typeof m?.id==='string'&&m.id.trim()).map(m=>({
    providerId:'openadapter',modelId:m.id,infrastructure:typeof m.infrastructure==='string'?m.infrastructure:null,
    usableOnPlan:typeof m.usable_on_plan==='boolean'?m.usable_on_plan:null,
    tier:typeof m.tier==='string'?m.tier:null,
    upstream:typeof m.owned_by==='string'?m.owned_by:null,servedVariant:typeof m.served_variant==='string'?m.served_variant:null,
    contextMax:Number.isFinite(m.context_length)?m.context_length:null,
    tools:typeof m.supports_tools==='boolean'?m.supports_tools:null,
    vision:typeof m.supports_vision==='boolean'?m.supports_vision:null,
    availability:'unknown',certification:'UNTESTED',observedAt,
  }));
}
export async function configureOpenAdapter({directory,key,plan,fetcher=fetch}) {
  return withStateLock(directory,'openadapter-configuration',()=>configureOpenAdapterLocked({directory,key,plan,fetcher}));
}
async function configureOpenAdapterLocked({directory,key,plan,fetcher}) {
  if(!['free','go','lite','pro','max'].includes(plan))throw Error('OPENADAPTER_PLAN_INVALID');
  if(!key?.trim()||/[\r\n]/.test(key.trim()))throw Error('OPENADAPTER_KEY_INVALID');
  // Do not follow a redirect with credentials or serialize provider error bodies.
  const response=await fetcher('https://api.openadapter.in/v1/models',{headers:{Authorization:`Bearer ${key.trim()}`},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error(`OPENADAPTER_CATALOG_HTTP_${response.status}`);
  const catalog=normalizeOpenAdapterCatalog(await response.json());
  if(!catalog.length)throw Error('OPENADAPTER_CATALOG_EMPTY');
  const limits=Object.fromEntries([...response.headers].filter(([name])=>/^(retry-after|x-ratelimit-[a-z-]+|ratelimit-[a-z-]+)$/.test(name)));
  await mkdir(directory,{recursive:true,mode:0o700});
  const secrets=path.join(directory,'secrets');await mkdir(secrets,{recursive:true,mode:0o700});
  const stat=await lstat(secrets);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('OPENADAPTER_SECRET_DIRECTORY_INVALID');
  await chmod(secrets,0o700);
  const file=path.join(secrets,'openadapter.key'),temporary=path.join(secrets,`.key-${randomUUID()}`);
  let oldKey=null,oldProviders=null;
  try{const priorStat=await lstat(file);if(priorStat.isSymbolicLink()||!priorStat.isFile())throw Error('OPENADAPTER_SECRET_FILE_INVALID');}catch(e){if(e.code!=='ENOENT')throw e;}
  try{oldKey=await readFile(file);}catch(e){if(e.code!=='ENOENT')throw e;}
  const providersPath=path.join(directory,'providers.json');
  try{oldProviders=await readFile(providersPath);}catch(e){if(e.code!=='ENOENT')throw e;}
  const prior=oldProviders?JSON.parse(oldProviders):{};
  const providers={...prior,openadapter:{planDeclared:plan,planObserved:'unknown',catalogStatus:'discovered_not_tested',credentialReference:'secrets/openadapter.key',baseUrl:'https://api.openadapter.in/v1',catalog,limitsObserved:limits}};
  const providerTemp=path.join(directory,`.providers-${randomUUID()}`);
  try{
    await writeFile(temporary,key.trim()+'\n',{flag:'wx',mode:0o600});
    await writeFile(providerTemp,JSON.stringify(providers,null,2)+'\n',{flag:'wx',mode:0o600});
    await rename(temporary,file);await rename(providerTemp,providersPath);
  }catch(error){
    if(oldKey)await writeFile(file,oldKey,{mode:0o600});else await rm(file,{force:true});
    if(oldProviders)await writeFile(providersPath,oldProviders,{mode:0o600});else await rm(providersPath,{force:true});
    throw error;
  }finally{await rm(temporary,{force:true});await rm(providerTemp,{force:true});}
  return {planDeclared:plan,planObserved:'unknown',models:catalog.length,credential:'stored (masked)',activation:'requires BYOK smoke and certification'};
}
async function secretPrompt(){
  process.stdout.write('API key (oculta): ');process.stdin.setRawMode(true);process.stdin.resume();
  try{return await new Promise((resolve,reject)=>{let value='';const onData=chunk=>{for(const char of chunk.toString()){if(char==='\r'||char==='\n'){process.stdin.off('data',onData);resolve(value);return;}if(char==='\u0003'){process.stdin.off('data',onData);reject(Error('CANCELLED'));return;}if(char==='\u007f')value=value.slice(0,-1);else if(char>=' ')value+=char;}};process.stdin.on('data',onData);});}
  finally{process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');}
}
export async function promptOpenAdapterSetup({question,existing=false}) {
  let answer;
  do {
    answer=(await question('¿Tienes un plan o deseas configurar OpenAdapter? [s/N]: ')).trim().toLowerCase();
  } while(!['','n','no','s','si','sí','y','yes'].includes(answer));
  if(['','n','no'].includes(answer))return {action:'skip'};
  if(existing){
    let action;
    do {
      action=(await question('OpenAdapter configurado. ¿Conservar, reemplazar o validar? [conservar]: ')).trim().toLowerCase()||'conservar';
    } while(!['conservar','reemplazar','validar'].includes(action));
    if(action==='conservar')return {action:'skip'};
    if(action==='validar')return {action:'validate'};
  }
  let plan,mode;
  do {
    plan=(await question('Plan declarado: free, go, lite, pro, max [go]: ')).trim().toLowerCase()||'go';
  } while(!['free','go','lite','pro','max'].includes(plan));
  do {
    mode=(await question('Estrategia inicial: HYBRID, PRIMARY o FALLBACK [HYBRID]: ')).trim().toUpperCase()||'HYBRID';
  } while(!['HYBRID','PRIMARY','FALLBACK'].includes(mode));
  return {action:'configure',plan,mode};
}
async function main(){
  const directory=process.env.ORCHESTRATOR_BALANCER_DIR||path.join(os.homedir(),'.config/copilot-orchestrator');
  if(!process.stdin.isTTY){console.log('OpenAdapter: sin cambios; el setup interactivo requiere una terminal. La instalación de Copilot continúa.');return;}
  let existing=false;try{await lstat(path.join(directory,'secrets/openadapter.key'));existing=true;}catch(e){if(e.code!=='ENOENT')throw e;}
  const rl=createInterface({input:process.stdin,output:process.stdout});let choice;
  try{choice=await promptOpenAdapterSetup({question:prompt=>rl.question(prompt),existing});}
  finally{rl.close();}
  if(choice.action==='skip'){
    console.log(existing?'Setup de OpenAdapter omitido; se conserva la configuración anterior. La instalación de Copilot continúa.':'OpenAdapter omitido. La instalación continúa solo con Copilot.');
    return;
  }
  if(choice.action==='validate'){
    const providers=JSON.parse(await readFile(path.join(directory,'providers.json'),'utf8'));
    console.log(await configureOpenAdapter({directory,key:(await readFile(path.join(directory,'secrets/openadapter.key'),'utf8')).trim(),plan:providers.openadapter.planDeclared}));return;
  }
  const {plan,mode}=choice;
  const key=await secretPrompt();
  console.log(await configureOpenAdapter({directory,key,plan}));
  await mutateBalancer((store,c)=>{store.state.mode=mode;store.state.strict=false;store.state.providers.openadapter.concurrencyLimit=c.go.concurrency[mode];store.state.providers.openadapter.credentialDisabled=false;});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{console.error('OpenAdapter setup stopped. Failed catalog validation preserves the previous key; inspect balance status before retrying. No credential details logged.');process.exitCode=1;});
