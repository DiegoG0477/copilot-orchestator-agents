import {test} from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {once} from 'node:events';import {descendantSnapshot,signalSnapshot,providerQuotaFailure,benchmarkFinalResponse,rootcauseFinalCheck} from './benchmark-process.mjs';
import {quotaGroupStopped,stopQuotaGroup} from './benchmark-quota-group.mjs';
import {benchmarkClients,benchmarkClientInvocation} from './benchmark-client-policy.mjs';
import {observeCodexSupervisor} from './benchmark-codex-identity.mjs';

test('Codex identity is observed from only its own runtime and exposes drift or missing evidence',async()=>{
 const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');const root=await mkdtemp(path.join(os.tmpdir(),'orch-model-identity-'));
 const id='00000000-0000-0000-0000-000000000001',events=[{type:'thread.started',thread_id:id}],repo='/isolated/repo',start='2026-10-09T23:00:00Z',dir=path.join(root,'2026/10/09');
 try{
  assert.equal((await observeCodexSupervisor(events,repo,start,root)).observed,false);await mkdir(dir,{recursive:true});const file=path.join(dir,'rollout-fixture-'+id+'.jsonl');
  const meta={type:'session_meta',payload:{id}},turn={type:'turn_context',payload:{model:'gpt-6-luna',effort:'high',cwd:repo}};
  const save=rows=>writeFile(file,rows.map(JSON.stringify).join('\n')+'\n');await save([meta,turn]);
  const actual=await observeCodexSupervisor(events,repo,start,root);assert.equal(actual.model,'gpt-6-luna');assert.equal(actual.reasoningEffort,'high');assert.equal(actual.identityConsistent,true);
  await save([meta,turn,{...turn,payload:{...turn.payload,model:'another-model'}}]);assert.equal((await observeCodexSupervisor(events,repo,start,root)).identityConsistent,false);
  assert.equal((await observeCodexSupervisor(events,'/other/repo',start,root)).reason,'runtime_workspace_mismatch');
  await save([{...meta,payload:{id:'another-thread'}},turn]);assert.equal((await observeCodexSupervisor(events,repo,start,root)).observed,false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('active supervisor clients exclude Copilot and pin Codex Luna High without changing worker profiles',async()=>{
 assert.deepEqual(benchmarkClients,['agy','codex']);
 const call=benchmarkClientInvocation('codex','/tmp/repo with spaces','Literal prompt',420);
 assert.equal(call.cli,'codex-orchestrator');assert.deepEqual(call.supervisor,{model:'gpt-6-luna',reasoningEffort:'high'});
 assert.deepEqual(call.argv,['exec','--json','--model','gpt-6-luna','--config','model_reasoning_effort="high"','--cd','/tmp/repo with spaces','Literal prompt']);
 assert.throws(()=>benchmarkClientInvocation('copilot','.','',1),/DEPRECATED/);
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 await assert.rejects(promisify(execFile)(process.execPath,['scripts/benchmark-clients.mjs','--live','--clients','copilot']),/BENCHMARK_CLIENT_DEPRECATED/);
});

test('separate harness processes share one quota stop without paid exhaustion or exposing provider output',async()=>{
 const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');const dir=await mkdtemp(path.join(os.tmpdir(),'orch-quota-group-'));
 try{
  assert.equal(await quotaGroupStopped(dir),false);await Promise.all([stopQuotaGroup(dir,'A'),stopQuotaGroup(dir,'B')]);assert.equal(await quotaGroupStopped(dir),true);
  const child=spawn(process.execPath,['--input-type=module','-e',`import {quotaGroupStopped} from ${JSON.stringify(new URL('./benchmark-quota-group.mjs',import.meta.url).href)};process.exit(await quotaGroupStopped(${JSON.stringify(dir)})?0:2);`],{stdio:'ignore'});assert.equal((await once(child,'exit'))[0],0);
  const data=JSON.parse(await readFile(path.join(dir,'quota-stop.json'),'utf8'));assert.equal(data.reason,'provider_quota_exhausted');assert(['A','B'].includes(data.source));
  const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');
  const result=await promisify(execFile)(process.execPath,['scripts/benchmark-clients.mjs','--live','--clients','codex,agy','--scenarios','small','--quota-group',dir,'--output-root',dir]);
  const events=result.stdout.trim().split('\n').map(JSON.parse);assert.equal(events.filter(e=>e.event==='skipped'&&e.reason==='provider_quota_exhausted').length,2);assert.equal(events.filter(e=>e.event==='start').length,0);
  await writeFile(path.join(dir,'quota-stop.json'),'{}');await assert.rejects(quotaGroupStopped(dir),/INVALID/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('benchmark deadline terminates detached descendants without signaling the test runner',async()=>{
 const child=spawn(process.execPath,['-e',"const {spawn}=require('child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'}); console.log(c.pid);setInterval(()=>{},1000)"],{stdio:['ignore','pipe','ignore'],detached:true});
 const [chunk]=await once(child.stdout,'data'),grandchild=Number(chunk.toString().trim()),targets=descendantSnapshot(child.pid);assert(targets.some(r=>r.pid===grandchild));assert(!targets.some(r=>r.pid===process.pid));
 const exited=once(child,'exit');signalSnapshot(targets,'SIGTERM');await exited;signalSnapshot(targets,'SIGKILL');
 // Killing the exited snapshot is idempotent, and PID identities remain bound.
 signalSnapshot(targets,'SIGKILL');
});

test('offline fixtures do not leak the deliberately failing small-task test into visual work',async()=>{
 const {mkdtemp,readFile,access,rm}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 const dir=await mkdtemp(path.join(os.tmpdir(),'orch-fixture-isolation-'));
 try{
  const {stdout}=await promisify(execFile)(process.execPath,['scripts/benchmark-clients.mjs','--prepare-only','--scenarios','small,visual','--clients','codex','--output-root',dir]);
  const root=JSON.parse(stdout.trim().split('\n').at(-1)).root;
  assert.match(await readFile(path.join(root,'codex-small/repo/bench/check.mjs'),'utf8'),/BENCH_CHECK_OK/);
  await assert.rejects(access(path.join(root,'codex-visual/repo/bench/check.mjs')),/ENOENT/);
  await assert.rejects(access(path.join(root,'codex-small/repo/bench/reference.png')),/ENOENT/);
  await access(path.join(root,'codex-visual/repo/bench/reference.png'));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('quota abort recognizes real client failures without matching prompt/documentation mentions',()=>{
 for(const event of [
  {type:'session.error',data:{errorCode:'quota_exceeded'}},
  {step_update:{step_type:'tool',state:'ERROR',tool_info:{output:'You have exceeded your monthly quota (Request ID: fixture)'}}},
  {step_update:{step_type:'tool',state:'DONE',tool_info:{output:JSON.stringify({blocked:true,reason:'model_quota_exhausted'})}}},
  {item:{type:'mcp_tool_call',result:{content:[{type:'text',text:'You have exceeded your monthly quota (Request ID: fixture)'}]}}}
 ])assert.equal(providerQuotaFailure(event),true);
 assert(!providerQuotaFailure({type:'user',message:'quota_exceeded'}));
 assert(!providerQuotaFailure({item:{type:'mcp_tool_call',result:{content:[{text:'Documentation explains model_quota_exhausted errors.'}]}}}));
});


test('diagnostic benchmarks grade the final answer, never keyword echoes in prompts or late artifacts',()=>{
 const events=[{type:'user.message',data:{content:'OTP metadata rollback scope_helpers'}},{type:'assistant.message',data:{content:'No pude completar el diagnóstico; no tengo evidencia sobre OTP metadata.'}}].map(JSON.stringify).join('\n');
 assert(!rootcauseFinalCheck(benchmarkFinalResponse(events)));
 assert(!rootcauseFinalCheck('Diagnóstico **incompleto y bloqueado**. scope_helpers.require_finding_access, OTP metadata y rollback siguen pendientes.'));
 assert(!rootcauseFinalCheck('OTP metadata rollback require_finding_access: su cuerpo no quedó legible.'));
 assert(rootcauseFinalCheck('scope_helpers.require_finding_access rejects missing metadata. OTP reset is unjustified; rollback uses the preimage.'));
 assert(providerQuotaFailure({item:{type:'mcp_tool_call',result:{content:[{text:JSON.stringify({result:{reason:'model_quota_exhausted'}})}]}}}));
});

 test("Copilot nested MCP quota errors stop the matrix",()=>{assert(providerQuotaFailure({type:"tool.execution_complete",data:{result:{content:[{text:JSON.stringify({result:{reason:"model_quota_exhausted"}})}]}}}));});

test('browser viewport checks isolate persisted search preferences without changing source',async t=>{
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),{mkdtemp,mkdir,writeFile,readFile,rm}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const run=promisify(execFile);try{await run('chromium-browser',['--version']);}catch{t.skip('local Chromium unavailable');return;}
 // The Ubuntu chromium-browser package is a snap shim; where it cannot expose DevTools the audit cannot run, so skip visibly.
 if(!await chromiumExposesDevTools()){t.skip('chromium-browser does not expose DevTools in this environment (snap shim or missing D-Bus)');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'orch-ui-prefs-'));await mkdir(path.join(dir,'bench'));
 const html=`<!doctype html><meta charset="utf-8"><title>Fixture</title><style>*{box-sizing:border-box}body{margin:0;display:flex;font:14px sans-serif}aside{width:146px;min-height:100vh;flex-shrink:0}main{flex:1;min-width:0;padding:8px}.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}input,select{max-width:100%}@media(max-width:719px){body{display:block}aside{width:100%;min-height:0}}</style><aside>EXPEDIENTES</aside><main><div class="cards"><div>Pendientes</div><div>En proceso</div><div>Completados</div></div><label for="q">Buscar</label><input id="q" type="search"><label for="s">Estado</label><select id="s"><option value="all">Todos</option><option value="pending">Pendientes</option><option value="completed">Completados</option></select><table><tbody id="rows"></tbody></table><p id="empty"></p></main><script type="module">const q=document.querySelector('#q');q.value=localStorage.getItem('q')||'';function render(){const status=document.querySelector('#s').value;const values=['Alpha','Beta'].filter(x=>x.toLowerCase().includes(q.value.toLowerCase())&&(status==='all'||status==='pending'&&x==='Alpha'||status==='completed'&&x==='Beta'));document.querySelector('#rows').innerHTML=values.map(x=>'<tr><td>'+x+'</td></tr>').join('');document.querySelector('#empty').textContent=values.length?'':'Sin resultados';}q.addEventListener('input',()=>{localStorage.setItem('q',q.value);render()});document.querySelector('#s').addEventListener('change',render);render();</script>`;
 try{
  await writeFile(path.join(dir,'bench/dashboard.html'),html);
  const {stdout}=await run(process.execPath,['scripts/audit-benchmark-ui.mjs','--assert','--assert-reference','--read-only',dir],{timeout:30000});
  const rows=JSON.parse(stdout)[0].viewports;assert.equal(rows.length,2);assert(rows.every(r=>r.initialDemoRecordsPresent&&r.filterConnected));assert(rows.every(r=>r.rows===2));assert(rows.every(r=>r.statusFilters.every(s=>s.pass)));
  const disconnected=html.replace("document.querySelector('#s').addEventListener('change',render);",'');await writeFile(path.join(dir,'bench/dashboard.html'),disconnected);await assert.rejects(run(process.execPath,['scripts/audit-benchmark-ui.mjs','--assert','--read-only',dir],{timeout:30000}));await writeFile(path.join(dir,'bench/dashboard.html'),html);
  assert.equal(await readFile(path.join(dir,'bench/dashboard.html'),'utf8'),html);
  // A row of filter buttons must not stand in for a broken statistics row.
  const falseCards=html.replace('<div class="cards">','<nav style="display:flex;gap:100px"><button>Pendientes</button><button>En proceso</button><button>Completados</button></nav><div class="cards" style="display:block">');
  await writeFile(path.join(dir,'bench/dashboard.html'),falseCards);
  let falseCardError;try{await run(process.execPath,['scripts/audit-benchmark-ui.mjs','--assert-reference','--read-only',dir],{timeout:30000});}catch(e){falseCardError=e;}
  assert(falseCardError,'filter row must not conceal stacked statistics cards');
  assert.equal(JSON.parse(falseCardError.stdout)[0].viewports.find(r=>r.width===720).referenceComposition.cardsInReferenceRow,false);
  // Hiding overflow must not make offscreen cards/controls count as responsive.
  const clipped=html.replace('</style>','body{overflow-x:hidden}.cards{grid-template-columns:repeat(3,200px)}input{position:relative;left:650px}</style>');
  await writeFile(path.join(dir,'bench/dashboard.html'),clipped);
  let rejection;try{await run(process.execPath,['scripts/audit-benchmark-ui.mjs','--assert','--assert-reference','--read-only',dir],{timeout:30000});}catch(e){rejection=e;}
  assert(rejection,'clipped fixture must fail');const bad=JSON.parse(rejection.stdout)[0].viewports;
  assert.equal(bad.find(r=>r.width===720).referenceComposition.cardsFitViewport,false);
  assert(bad.some(r=>r.clippedControls.length));assert.equal(await readFile(path.join(dir,'bench/dashboard.html'),'utf8'),clipped);

 }finally{await rm(dir,{recursive:true,force:true});}
});

// Probes the exact launch the UI audit uses, with a bounded wait.
async function chromiumExposesDevTools(){
 const {spawn}=await import('node:child_process'),{mkdtemp,rm}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const profile=await mkdtemp(path.join(os.tmpdir(),'orch-cdp-probe-'));const child=spawn('chromium-browser',['--headless','--no-first-run','--no-sandbox','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
 let debug='';child.stderr.on('data',b=>{debug+=b.toString();});
 try{for(let n=0;n<100&&!/DevTools listening on/.test(debug);n++)await new Promise(r=>setTimeout(r,100));return /DevTools listening on/.test(debug);}
 finally{child.kill('SIGKILL');await rm(profile,{recursive:true,force:true}).catch(()=>{});}
}
