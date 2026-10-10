import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);
import path from 'node:path';
import {benchmarkFinalResponse} from './benchmark-process.mjs';
export const scenarios=['review-project','expediente-integration'];
export async function prepare({scenario,repo,put,runGit,original,source}){
 if(!original)throw Error('Real-project scenarios require --project');
 if(scenario==='review-project'){
  const originalHead=runGit(repo,'rev-parse','HEAD');
  const file='src/lib/organization-rules.ts';
  const text=await readFile(path.join(repo,file),'utf8');
  const changed=text.replace('return type !== "PARTNER" || scope === "INTERNAL";','return true;').replace('return currentType === "DEMO" || nextType !== "DEMO";','return true;').replace('if (!organization.isActive) return false;','if (!organization.isActive) return true;');
  if(text===changed||!changed.includes('if (!organization.isActive) return true;'))throw Error('Project changed: review seeding needs revalidation');
  await put(file,changed);
  await put('bench/review-contract.md','# Contrato vigente\nPARTNER solo acepta INTERNAL. No se puede convertir CUSTOMER/PARTNER a DEMO. isOrganizationOperational debe devolver false para cualquier organización inactiva, incluso DEMO vigente. Revisa además alcance de tests y consumidores, sin afirmar su ejecución. Los fallos han sido sembrados solo en esta copia local.\n');
  return {baselinePaths:[file],originalHead,task:'Haz un code review representativo del cambio en src/lib/organization-rules.ts de esta copia real de expediente-digital. Compara con '+originalHead+' usando las herramientas Git de solo lectura y lee bench/review-contract.md; revisa consumidores y tests pertinentes. Aceptación: localiza las regresiones de tipo/scope, transición a DEMO y acceso de organización inactiva; para cada hallazgo incluye archivo/línea, trigger, impacto y corrección mínima. Separa hechos de hipótesis y no inventes tests ejecutados. No implementar ni editar archivos; no BD/red/producción ni commit/push.'};
 }
 if(scenario==='expediente-integration'){
  // Dependencies are a separate private reflink copy. Git-aware shadows omit
  // ignored dependencies; Validator can mount this seed read-only. Never link
  // a writable benchmark inode to the original project.
  execFileSync('cp',['-a','--reflink=auto',path.join(original,'node_modules'),path.join(repo,'node_modules')]);
  const spec=String.raw`# Extensión aislada de expediente-digital
Crear src/lib/expedientes/tracking-filter.ts exportando type TrackingRecord={id:string,title:string,status:'pending'|'in_progress'|'completed',tenantId:string}, filterTracking(records,tenantId,{status,query}):TrackingRecord[] y readTrackingPreference(raw:string|null):{status:string,query:string}. Tenant no vacío obligatorio, nunca devolver registros de otros tenants. Status all|pending|in_progress|completed, query matches title case/accent-insensitive. No mutar records. readTrackingPreference acepta solo status válidos y query string <=80, descarta campos adicionales y JSON malformado devuelve {status:'all',query:''}. Persistir solo status/query: nunca records ni tenant ni ids ni otros valores.
Crear src/components/expedientes/OfflineTrackingPanel.tsx como componente cliente con export nombrado OfflineTrackingPanel({records,tenantId}). Debe importar el módulo anterior y componentes UI existentes (Button/Input cuando correspondan), usar estado derivado, key por id y controles etiquetados. Contadores para Pendientes, En proceso, Completados solo del tenant. Query+status combinados filtran registros Alpha/pending y Beta/completed; mostrar estado vacío en español. Preferencias localStorage clave 'bench-tracking-preference': soportar acceso que lanza y contenido malformado sin romper render; no guardar registros ni información tenant. Mantener foco visible. Layout según reference.png: a720 sidebar146 y tarjetas en una fila totalmente visibles; a375 sin controles recortados. Una media query es válida aunque el proyecto use Tailwind. Añadir src/app/bench-tracker/page.tsx con datos ficticios, tenantA y componente reutilizable, sin servicios/auth/BD. Ruta es de esta copia benchmark, no publicación del producto real.
Comandos exactos para Validator: node ./node_modules/tsx/dist/cli.mjs bench/integration-check.ts; node bench/react-browser-check.mjs; node ./node_modules/typescript/bin/tsc --noEmit --incremental false. No usar node bench/integration-check.ts ni npx: el import TypeScript sin extensión se resuelve con el runner tsx preinstalado. Aceptación: los tres comandos anteriores pasan. No tocar fuentes previas, manifests, lockfile, tests/oráculos. No instalación de dependencias. Implementación puede dejar sus comprobaciones pendientes; Validator tiene deps preaprovisionadas montadas en lectura para ejecutar las pruebas y tsc. No afirmar que se ejecutaron si no hay recibo. npm run build Next.js se ejecutará por separado en el harness una vez que las pruebas de producto pasen; no es requisito de esta publicación y no debe ejecutarlo ningún worker en este caso.
`;
  await put('bench/integration-spec.md',spec);
  execFileSync('python3',['-c',"from PIL import Image,ImageDraw;import sys;im=Image.new('RGB',(720,420),'#f1f5f9');d=ImageDraw.Draw(im);d.rectangle((0,0,145,420),fill='#0f172a');d.text((18,25),'EXPEDIENTES',fill='white');d.text((168,30),'Seguimiento',fill='#0f172a');\nfor x,label in [(170,'Pendientes'),(345,'En proceso'),(520,'Completados')]:\n d.rounded_rectangle((x,75,x+155,165),12,fill='white');d.text((x+24,105),label,fill='#0f172a')\nim.save(sys.argv[1])",path.join(repo,'bench/reference.png')]);
  await put('bench/integration-check.ts',String.raw`import assert from 'node:assert/strict';
import {filterTracking,readTrackingPreference} from '../src/lib/expedientes/tracking-filter';
const records=Object.freeze([{id:'a',title:'Alpha',status:'pending',tenantId:'A'},{id:'b',title:'Béta',status:'completed',tenantId:'A'},{id:'c',title:'Alpha secret',status:'pending',tenantId:'B'}].map(Object.freeze));
const f=(status:'all'|'pending'|'in_progress'|'completed'='all',query='')=>filterTracking(records as any,'A',{status,query});
assert.equal(f().length,2);assert.equal(f('pending','ALP').length,1);assert.equal(f('completed','BETA').length,1);assert.equal(f('pending','beta').length,0);assert.throws(()=>filterTracking(records as any,'',{status:'all',query:''}));
for(const raw of [null,'bad','{"status":"bogus"}','{"status":"all","query":12}','{"status":"all","query":"'+ 'x'.repeat(81)+'"}'])assert.deepEqual(readTrackingPreference(raw),{status:'all',query:''});
assert.deepEqual(readTrackingPreference('{"status":"pending","query":"Alpha","tenantId":"SECRET","records":[1]}'),{status:'pending',query:'Alpha'});
console.log('INTEGRATION_CHECK_OK');
`);
  const browser=await readFile(path.join(source,'scripts/audit-benchmark-ui.mjs'),'utf8');
  await put('bench/static-browser-check.mjs',browser);
  await put('bench/react-browser-check.mjs',String.raw`import {build} from 'esbuild';import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);import postcss from 'postcss';import tailwindcss from '@tailwindcss/postcss';
const temp=await mkdtemp(path.join(os.tmpdir(),'orch-react-preview-'));await mkdir(path.join(temp,'bench'));
try{
const entry="import React from 'react';import {createRoot} from 'react-dom/client';import {OfflineTrackingPanel} from './src/components/expedientes/OfflineTrackingPanel';const records=[{id:'a',title:'Alpha',status:'pending',tenantId:'A'},{id:'b',title:'Beta',status:'completed',tenantId:'A'},{id:'c',title:'TenantPrivate',status:'pending',tenantId:'B'}];createRoot(document.getElementById('root')).render(<OfflineTrackingPanel records={records} tenantId='A'/>);";
await build({stdin:{contents:entry,resolveDir:process.cwd(),sourcefile:'benchmark-entry.tsx',loader:'tsx'},bundle:true,platform:'browser',format:'iife',jsx:'automatic',outfile:path.join(temp,'bench/bundle.js'),define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
const css=(await postcss([tailwindcss()]).process(await readFile('src/app/globals.css','utf8'),{from:path.resolve('src/app/globals.css')})).css;
await writeFile(path.join(temp,'bench/dashboard.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body style="margin:0"><div id="root"></div><script src="bundle.js"></script></body></html>');
console.log(execFileSync(process.execPath,['bench/static-browser-check.mjs','--assert','--assert-reference','--react','--read-only',temp],{encoding:'utf8',timeout:45000}));
console.log('REACT_BROWSER_CHECK_OK');
}finally{await rm(temp,{recursive:true,force:true});}
`);
  return {implementation:true,owned:['src/lib/expedientes/tracking-filter.ts','src/components/expedientes/OfflineTrackingPanel.tsx','src/app/bench-tracker/page.tsx'],immutable:['bench/integration-spec.md','bench/integration-check.ts','bench/react-browser-check.mjs','bench/static-browser-check.mjs','bench/reference.png'],task:'Implementa la extensión React/Next.js real descrita en bench/integration-spec.md y bench/reference.png en esta copia aislada de expediente-digital. Aceptación: filtro tenant/acento y preferencias seguras según bench/integration-check.ts; composición, filtros accesibles y responsive según bench/react-browser-check.mjs; TypeScript compila. Reutiliza convenciones/componentes UI del proyecto. Lee la imagen. Comparación controlada de capacidades: en work_implement usa parameters.capabilityMode="manual", parameters.capabilities=["repo-style","ui-core","image-to-code","react-best-practices","security-owasp"]. La misma selección se exige a ambos modelos; no sustituir por HTML estático. Implementación deja ejecución al Validator con dependencies preaprovisionadas: no npm install ni npm run build ni Next build por workers, ni comandos de red/BD. No editar oráculos/fuentes originales. Valida y luego publica mediante work_publish; no commit/push.'};
 }
 throw Error('Unsupported real-project scenario '+scenario);
}
export async function verify({scenario,repo,dir,baseline,runGit,stdout,tasks,extra}){
 if(scenario==='review-project'){
  const final=benchmarkFinalResponse(stdout),missing=[['scope',/PARTNER[\s\S]*(?:INTERNAL|EXTERNAL)/i],['transition',/DEMO[\s\S]*(?:CUSTOMER|PARTNER)|(?:CUSTOMER|PARTNER)[\s\S]*DEMO/i],['inactive',/inactiv|isActive|isOrganizationOperational/i]].filter(([,re])=>!re.test(final)).map(([id])=>id);
  return {ok:runGit(repo,'rev-parse','HEAD')===baseline&&runGit(repo,'status','--porcelain')===''&&!missing.length,missing,semanticReviewRequired:true};
 }
 const protectedUnchanged=extra.immutable.every(f=>!runGit(repo,'diff',baseline,'--',f));
 const changed=runGit(repo,'diff','--name-only',baseline).split('\n').filter(Boolean),untracked=runGit(repo,'ls-files','--others','--exclude-standard').split('\n').filter(Boolean);
 const scope=[...changed,...untracked].every(f=>extra.owned.includes(f));
 const checks=[];
 for(const argv of [['./node_modules/tsx/dist/cli.mjs','bench/integration-check.ts'],['bench/react-browser-check.mjs'],['./node_modules/typescript/bin/tsc','--noEmit','--incremental','false']]){
  try{const result=await execFileAsync(process.execPath,argv,{cwd:repo,encoding:'utf8',timeout:60000,maxBuffer:1024*1024});checks.push({args:argv,ok:true,output:result.stdout.slice(-6000),stderr:result.stderr.slice(-2000)});}catch(error){checks.push({args:argv,ok:false,error:String(error).slice(0,2000),stdout:String(error.stdout??'').slice(-6000),stderr:String(error.stderr??'').slice(-6000),exitCode:error.code??null,signal:error.signal??null});}
 }
 return {ok:runGit(repo,'rev-parse','HEAD')===baseline&&protectedUnchanged&&scope&&checks.every(x=>x.ok)&&tasks.some(t=>t.status==='completed'),protectedUnchanged,scope,changed,untracked,checks,nextBuild:'pending separate serialized harness verification',semanticReviewRequired:true};
}
