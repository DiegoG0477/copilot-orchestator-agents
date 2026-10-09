#!/usr/bin/env node
import { readFile, mkdir, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { MODEL_PRESETS, choosePreset, normalizePreset } from './model-presets.mjs';
export async function selectModelPreset({requested,previous='current',interactive=false,question,log=()=>{}}={}) {
  const fixed=choosePreset({requested,previous,interactive});if(fixed)return fixed;
  log('Baraja de modelos (independiente de tu suscripción; no garantiza ahorro):');
  log('  1) Legacy: baraja histórica estable');
  log('  2) Estándar: Gemini 3.8→3.7→MAI cheap + MAI mechanical + Grok agentic + 5.3-Codex candidate + Sonnet/Opus');
  log('  3) Cheap: baraja anterior Nueva — MAI cheap + recovery Gemini/Haiku + premium Sonnet');
  log(`  Enter) Conservar: ${MODEL_PRESETS[normalizePreset(previous)]?.label??'baraja instalada actual'}`);
  let family;
  while(true){
    const answer=(await question('Selecciona [1/2/3/Enter]: ')).trim();
    if(!answer)return normalizePreset(previous);
    if(answer==='1')return 'legacy';
    if(answer==='2'){family='standard';break;}
    if(answer==='3'){family='cheap';break;}
    log('Opción inválida.');
  }
  if(family==='standard')log('Variante Estándar: 1) Pro — deep Sonnet 5.5; 2) Pro+ — deep Opus 5.5 (sin Sol en auto-route).');
  else log('Variante Cheap: 1) Pro — MAI cheap + Sonnet deep; 2) Pro+ — Sol deep coding + Opus arquitectura (comportamiento anterior).');
  while(true){
    const answer=(await question('Selecciona [1/2]: ')).trim();
    if(answer==='1')return family==='standard'?'standard_pro':'cheap_pro';
    if(answer==='2')return family==='standard'?'standard_pro_plus':'cheap_pro_plus';
    log('Elige 1 o 2. No se infiere la suscripción.');
  }
}
export async function readSelection(configPath) {
  for(const p of [configPath+'.selection.json',configPath]) {
    try{const value=JSON.parse(await readFile(p,'utf8'));return normalizePreset(value.modelPreset??'current');}
    catch(error){if(error.code!=='ENOENT')throw new Error(`Invalid model selection at ${p}: ${error.message}`);}
  }
  return 'current';
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  let rl;try{
    const args=process.argv.slice(2);let requested=process.env.ORCHESTRATOR_MODEL_PRESET,nonInteractive=false;
    for(let i=0;i<args.length;i++){if(args[i]==='--model-preset'){requested=args[++i];if(!requested)throw new Error('--model-preset requires a value');}else if(args[i].startsWith('--model-preset='))requested=args[i].slice(15);else if(args[i]==='--non-interactive')nonInteractive=true;else if(args[i]==='--probe-models'){}else throw new Error(`Unknown install option: ${args[i]}`);}
    const config=path.resolve(process.env.ORCHESTRATOR_MODELS_CONFIG||path.join(os.homedir(),'.config/copilot-orchestrator/models.json'));
    const previous=await readSelection(config),interactive=!nonInteractive&&Boolean(process.stdin.isTTY&&process.stderr.isTTY);
    if(interactive)rl=createInterface({input:process.stdin,output:process.stderr});
    const modelPreset=await selectModelPreset({requested,previous,interactive,question:q=>rl.question(q),log:m=>console.error(m)});
    await mkdir(path.dirname(config),{recursive:true,mode:0o700});
    const tmp=config+'.selection.'+randomUUID()+'.tmp';
    try{await writeFile(tmp,JSON.stringify({modelPreset,selectedAt:new Date().toISOString(),source:requested?'explicit_option':interactive?'installer_menu':'preserved'})+'\n',{mode:0o600,flag:'wx'});await rename(tmp,config+'.selection.json');}finally{await rm(tmp,{force:true});}
    console.error(`Baraja seleccionada: ${modelPreset}. No se han invocado modelos.`);console.log(modelPreset);
  }catch(error){console.error(error.message);process.exitCode=2;}finally{rl?.close();}
}
