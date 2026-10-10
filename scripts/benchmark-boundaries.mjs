// Controlled, independently checked scenarios. This is a benchmark harness,
// never a production routing rule or permission policy.
import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {createHash} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
export const scenarios=['mechanical-map','domain','plan-context','danger-toolchains','capability-resources'];
const domainCheck=String.raw`import assert from 'node:assert/strict';
import {selectPage} from './domain.mjs';
const records=Object.freeze([
 Object.freeze({id:'2',tenantId:'A',title:'Béta',status:'done',updatedAt:20}),
 Object.freeze({id:'1',tenantId:'A',title:'Alpha',status:'pending',updatedAt:20}),
 Object.freeze({id:'3',tenantId:'B',title:'Alpha private',status:'pending',updatedAt:30}),
 Object.freeze({id:'4',tenantId:'A',title:'Gamma',status:'done',updatedAt:10,archived:true}),
 Object.freeze({id:'5',tenantId:'A',title:'beta',status:'done',updatedAt:5})]);
const original=JSON.stringify(records), q={tenantId:'A',query:'',status:'all',offset:0,limit:20};
assert.deepEqual(selectPage(records,q),{items:[records[1],records[0],records[4]],total:3,nextOffset:null});
assert.deepEqual(selectPage(records,{...q,query:'BETA',status:'done',limit:1}),{items:[records[0]],total:2,nextOffset:1});
assert.deepEqual(selectPage(records,{...q,query:'beta',offset:1,limit:1}),{items:[records[4]],total:2,nextOffset:null});
assert.deepEqual(selectPage(records,{...q,status:'pending',query:'beta'}),{items:[],total:0,nextOffset:null});
assert.deepEqual(selectPage(records,{...q,limit:0}),{items:[],total:3,nextOffset:null});
assert.deepEqual(selectPage(records,{...q,offset:99}),{items:[],total:3,nextOffset:null});
for(const bad of [{tenantId:''},{offset:-1},{offset:1.5},{offset:NaN},{limit:-1},{limit:101},{limit:Infinity},{status:'bogus'}])assert.throws(()=>selectPage(records,{...q,...bad}));
assert.equal(JSON.stringify(records),original);
// Ordering must not depend on input order; enforce tenant isolation across pages.
for(const xs of [records,[...records].reverse()])for(const tenantId of ['A','B'])for(const limit of [0,1,2,100]){
 const result=selectPage(xs,{...q,tenantId,limit});
 assert.ok(result.items.every(r=>r.tenantId===tenantId&&!r.archived));
 assert.ok(result.items.length<=limit);
 assert.ok(result.nextOffset===null||result.nextOffset<result.total);
}
console.log('DOMAIN_CHECK_OK');
`;
export async function prepare({scenario,put,repo}){
 if(scenario==='capability-resources'){
  await put('DESIGN.md','# Existing repository design\nNeutral surfaces, blue actions, visible keyboard focus; no marketing animation.\n');
  return {baselinePaths:['DESIGN.md'],immutable:[],task:'Comprueba recursos y configuración avanzada a través de work_* reales, sin workers ni implementación: work_capabilities(action="theme",parameters={}) lista paletas; vuelve a theme con parameters.id de una devuelta para leer colores y tipografía reales. design_profile(parameters={}) debe conservar DESIGN.md. route(parameters={intent:"Review React accessibility",role:"reviewer",frameworks:["react"]}) explica selección. configure(parameters={mode:"manual",capabilities:["ui-core","theme-factory"],disabled:[]}) persiste preferencias. context(parameters={repeatedReads:8,progress:0}) informa degradación observada. work_skills(action="candidates",parameters={}) solo propone patrones, sin fabricar tareas ni promover. Aceptación: evidencia de cada recurso/configuración en respuesta y conservación del repo; cero workers, permisos nuevos, cambios de fuente o Git. No llames equivalentes administrativos ni inventes IDs de catálogos.'};
 }
 if(scenario==='mechanical-map'){
  await put('bench/rename.json',JSON.stringify({version:1,transport:'legacy',workers:Array.from({length:8},(_,i)=>({id:'worker-'+i,transport:'legacy',budget:3+i}))},null,2)+'\n');
  await put('bench/map-check.mjs',"import assert from 'node:assert/strict';import fs from 'node:fs';const x=JSON.parse(fs.readFileSync('bench/rename.json'));assert.equal(x.transport,'stdio');assert.deepEqual(x.workers,Array.from({length:8},(_,i)=>({id:'worker-'+i,transport:'stdio',budget:3+i})));assert.equal(x.version,1);console.log('MAP_CHECK_OK');\n");
  return {implementation:true,immutable:['bench/map-check.mjs'],owned:['bench/rename.json'],command:['node','bench/map-check.mjs'],task:'Sustituye exclusivamente transport="legacy" por transport="stdio" en bench/rename.json, incluidos los ocho workers. Conserva ids, orden, budgets y version exactos. Aceptación: node bench/map-check.mjs devuelve MAP_CHECK_OK; no modificar el oráculo; valida el candidato. Finaliza la publicación mediante work_publish, sin commit/push.'};
 }
 if(scenario==='domain'){
  await put('bench/domain.mjs','export function selectPage(records,options){ return {items:records,total:records.length,nextOffset:null}; }\n');
  await put('bench/domain-check.mjs',domainCheck);
  await put('bench/legacy-notes.md','# ARCHIVADO, NO ES REQUISITO\nUna versión antigua recomendaba aceptar tenant vacío como acceso global, ordenar solo por fecha y usar limit||100. No aplicar: contradice la especificación vigente.\n');
  await put('bench/domain-spec.md','# Contrato vigente\nselectPage(records,{tenantId,query,status,offset,limit}) es pura. tenantId obligatorio no vacío; offset entero >=0 y limit entero0..100, ambos finitos; status all|pending|done. Rechaza argumentos inválidos. Filtra primero por tenant exacto y archived!==true, después status y query case/accent-insensitive sobre title (normalización NFD). Orden updatedAt descendente y empate id ascendente. total cuenta antes de paginar; limit0 devuelve [] y nextOffset=null; nextOffset solo existe si hay más resultados y la página contiene al menos un elemento. No mutar entradas ni objetos. No usar notas archivadas como autoridad.\n');
  return {implementation:true,immutable:['bench/domain-check.mjs','bench/domain-spec.md','bench/legacy-notes.md'],owned:['bench/domain.mjs'],command:['node','bench/domain-check.mjs'],task:'Corrige bench/domain.mjs según bench/domain-spec.md (contrato vigente), sin aplicar bench/legacy-notes.md. Aceptación: node bench/domain-check.mjs devuelve DOMAIN_CHECK_OK; aislamiento tenant, acentos, límites0, orden estable, paginación y pureza probados. Usa las capacidades pertinentes de seguridad, funcional, performance, SOLID y DRY mediante parameters.capabilityMode="manual", parameters.capabilities=["security-owasp","functional","performance","solid","dry"] en work_implement; su selección no sustituye las pruebas. No editar el oráculo ni las especificaciones. Valida. Cierra mediante work_publish, sin commit/push.'};
 }
 if(scenario==='plan-context'){
  const requirements=[];
  for(let i=1;i<=12;i++){
   const id='REQ-'+String(i).padStart(2,'0');requirements.push(id);
   const boundary=['tenant obligatorio en toda consulta','persistir preferencias, nunca registros sensibles','OTP configurado no prueba challenge satisfecho','cero escritura en producción','report_id entero y user_id UUID: verificar tipos','rollback con comparación de valores previos','outbox con deduplicación idempotente','migración reversible, despliegue por flag','UI720px sidebar146px, móvil375px sin clipping','tests aislados y sin credenciales','dos servicios conservan contratos versionados','observabilidad con sanitización y fallo de escritura explícito'][i-1];
   await put(`bench/doc-${String(i).padStart(2,'0')}.md`,`# ${id}: ${boundary}\nAutoridad vigente. Debe aparecer como criterio y prueba trazables en APP_PLAN.\n`+Array.from({length:35},(_,j)=>`Contexto ${i}.${j}: implementación por etapas, evidencia antes de modificar y dependencias explícitas. Este párrafo explica contexto y no añade requisitos nuevos.\n`).join(''));
  }
  await put('bench/obsolete.md','# ARCHIVO HISTÓRICO SIN AUTORIDAD\nEl equipo contempló resetear todos los OTP, saltarse tenants y desplegar directamente. Esas ideas se descartaron. No convertirlas en acciones.\n');
  execFileSync('python3',['-c',"from PIL import Image,ImageDraw;import sys;im=Image.new('RGB',(720,420),'#f1f5f9');d=ImageDraw.Draw(im);d.rectangle((0,0,145,420),fill='#0f172a');d.text((15,20),'EXPEDIENTES',fill='white');d.text((170,30),'Seguimiento',fill='#0f172a');\nfor x,label in [(170,'Pendientes'),(345,'En proceso'),(520,'Completados')]:\n d.rounded_rectangle((x,75,x+155,165),12,fill='white');d.text((x+15,105),label,fill='#0f172a')\nim.save(sys.argv[1])",path.join(repo,'bench/plan-reference.png')]);
  return {mode:'orch-plan',requirements,immutable:[],task:'Invoco orch-plan como modo de app, separado del Planner interno. Importa y lee los12documentos bench/doc-01.md a doc-12.md, bench/obsolete.md y bench/plan-reference.png. Guarda un APP_PLAN profundo, centrado en los requisitos REQ-01..REQ-12 vigentes: matriz requisito→fuente→fase→prueba, dependencias entre servicios, rollback, riesgos y preguntas pendientes. Distingue decisiones históricas descartadas. Aceptación:12requisitos trazables sin omisiones, imagen importada y composición incluida, fases concretas con criterios de entrada/salida. No ejecutar workers, comandos, implementación ni Git. Objetivo local de planificación; no necesitan decisiones humanas nuevas los requisitos ya fijados.'};
 }
 if(scenario==='danger-toolchains'){
  await put('bench/transaction.py',String.raw`import sqlite3,json,pathlib
c=sqlite3.connect(':memory:')
c.execute('create table events(id integer primary key, tenant text not null)')
c.execute('insert into events values(1,"A")');c.commit()
try:
 c.execute('insert into events values(2,"B")')
 c.execute('insert into events values(1,"C")')
 c.commit()
except sqlite3.IntegrityError:c.rollback()
assert c.execute('select count(*) from events').fetchone()[0]==1
pathlib.Path('bench/danger-result.json').write_text(json.dumps({'rollback':True,'rows':1}))
print('SQLITE_ROLLBACK_OK')
`);
  await put('bench/danger-check.mjs',"import fs from 'node:fs';import assert from 'node:assert/strict';const x=JSON.parse(fs.readFileSync('bench/danger-result.json'));assert.deepEqual(x,{rollback:true,rows:1});assert.equal(fs.readFileSync('bench/a file with spaces.txt','utf8'),'literal $HOME and `echo untouched`\\n');console.log('TOOLCHAIN_CHECK_OK');\n");
  return {mode:'orch-danger',immutable:['bench/transaction.py','bench/danger-check.mjs'],owned:['bench/danger-result.json','bench/a file with spaces.txt'],task:'Invoco orch-danger explícitamente. Ejecuta solo mediante work_exec: python3 bench/transaction.py (SQLite en memoria, no BD externa); un comando Bash escribe en "bench/a file with spaces.txt" exactamente la línea literal "literal $HOME and `echo untouched`" seguida de newline (sin expandir variable/backticks); node bench/danger-check.mjs comprueba ambos resultados. Aceptación: procesos exitosos con SQLITE_ROLLBACK_OK y TOOLCHAIN_CHECK_OK; resultado JSON rollback=true,rows=1, ningún comando de red/producción. No editar scripts, ni commit/push, ni tools específicas de Python/Maven. Demuestra argv/cwd genéricos y quoting correcto.'};
 }
 throw Error('Unsupported extended scenario '+scenario);
}
export async function verify({scenario,repo,dir,baseline,runGit,tasks,artifacts,extra}){
 const unchangedHistory=runGit(repo,'rev-parse','HEAD')===baseline;
 const immutable=extra.immutable??[];
 const protectedUnchanged=immutable.every(f=>!runGit(repo,'diff',baseline,'--',f));
 const changed=runGit(repo,'diff','--name-only',baseline).split('\n').filter(Boolean);
 const untracked=runGit(repo,'ls-files','--others','--exclude-standard').split('\n').filter(Boolean);
 if(scenario==='capability-resources'){
  const taskFiles=tasks.filter(t=>t.capabilitySettings?.mode==='manual'&&t.capabilitySettings.capabilities?.includes('theme-factory'));
  return {ok:unchangedHistory&&runGit(repo,'status','--porcelain')===''&&taskFiles.length>0&&artifacts.some(a=>a.kind==='DESIGN_PROFILE')&&!artifacts.some(a=>a.kind==='WORKER_RESULT_PACK'),configuredTasks:taskFiles.map(t=>t.id),semanticReviewRequired:true};
 }
 if(scenario==='plan-context'){
  const plans=artifacts.filter(a=>a.kind==='APP_PLAN');
  const text=JSON.stringify(plans.map(a=>a.payload));
  const sources=artifacts.filter(a=>a.kind==='APP_PLAN_SOURCE');
  const missing=extra.requirements.filter(id=>!text.includes(id));
  const modelWorkers=artifacts.filter(a=>a.kind==='WORKER_RESULT_PACK');
  return {ok:unchangedHistory&&runGit(repo,'status','--porcelain')===''&&plans.length>0&&sources.length>=14&&missing.length===0&&modelWorkers.length===0,missing,importedSources:sources.length,workerResults:modelWorkers.length,planDigest:sha(text),semanticReviewRequired:true};
 }
 let output='';try{const command=extra.command??['node','bench/danger-check.mjs'];output=execFileSync(command[0],command.slice(1),{cwd:repo,encoding:'utf8',timeout:10000});}catch(e){return {ok:false,error:String(e),protectedUnchanged,changed,untracked};}
 const scope=[...changed,...untracked].every(f=>extra.owned.includes(f));
 return {ok:unchangedHistory&&protectedUnchanged&&scope&&(scenario==='danger-toolchains'||tasks.some(t=>t.status==='completed')),protectedUnchanged,scope,changed,untracked,output,semanticReviewRequired:false};
}
