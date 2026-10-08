#!/usr/bin/env node
// Retained disposable fixtures. Never executes Git mutations against the source repository.
import {mkdtemp,mkdir,writeFile,readFile,appendFile,readdir} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const source=fileURLToPath(new URL('..',import.meta.url));
const options={client:'offline',target:'source',timeout:300};
for(let i=2;i<process.argv.length;i++){
  const key=process.argv[i].replace(/^--/,'');
  if(key==='help'){console.log('Usage: npm run lab -- [--client offline|codex|agy] [--target source|installed] [--timeout seconds]\nOffline: real sandbox and MCP/Git regression tests, no models. Live clients use existing login and calibrated model selection; artifacts and report.json remain under /tmp/orchestrator-lab-*.\nCodex supports the current source without installing it. agy tests the installed MCP and is labelled as such. Live prompts never authorize commit/push or resolve user decisions.');process.exit(0);}
  if(!Object.hasOwn(options,key)||!process.argv[i+1])throw new Error('Unknown/missing option: '+process.argv[i]);
  options[key]=key==='timeout'?Number(process.argv[++i]):process.argv[++i];
}
if(!['offline','codex','agy'].includes(options.client)||!['source','installed'].includes(options.target)||!Number.isFinite(options.timeout)||options.timeout<10||options.timeout>1800)throw new Error('Invalid lab options; use --help');
if(options.client==='agy'&&options.target!=='installed')throw new Error('agy has no advertised per-invocation MCP override. Use --target installed; global MCP configuration is never edited by this harness.');
const directory=await mkdtemp(path.join(os.tmpdir(),'orchestrator-lab-'));
await writeFile(path.join(directory,'lab.json'),JSON.stringify({kind:'ORCHESTRATOR_DISPOSABLE_LAB',source,...options}));
const repo=path.join(directory,'repo'),workspace=path.join(directory,'state');await mkdir(repo);await mkdir(workspace);
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
git('init','-q','-b','main');git('config','user.name','Orchestrator Lab');git('config','user.email','lab@localhost');
await writeFile(path.join(repo,'value.py'),'def value():\n    return 1\n');
await writeFile(path.join(repo,'check.py'),'from value import value\nassert value() == 2, "value must be two"\nprint("LAB_CHECK_OK")\n');
await writeFile(path.join(repo,'.gitignore'),'__pycache__/\n');
await writeFile(path.join(repo,'AGENTS.md'),'Use only copilot-workers work_* tools for this fixture. Do not edit using native tools. Keep the user goal and no-commit/no-push constraint. Follow structured next fields. Report blocked states honestly.\n');
git('add','value.py','check.py','.gitignore','AGENTS.md');git('commit','-qm','sandbox fixture');
const baseline=git('rev-parse','HEAD');
const version=JSON.parse(await readFile(path.join(source,'package.json'),'utf8')).version;
const sourceHash=createHash('sha256').update(await readFile(path.join(source,'dist/index.js'))).digest('hex');
const prompt=`Prueba de integración en el repositorio temporal ${repo}. Usa EXCLUSIVAMENTE las herramientas work_* de copilot-workers. Cambia value.py para que value() devuelva 2. Criterio de aceptación: ejecutar python3 check.py y observar LAB_CHECK_OK. Completa el flujo shadow, validación FINAL y work_publish con finalized=true. No hagas commit ni push. Reutiliza evidencia vigente, no adivines esquemas, no resuelvas decisiones humanas por tu cuenta. Si la implementación sigue activa, informa su taskId y estado. No consideres un texto de éxito prueba de que terminó.`;
await writeFile(path.join(directory,'prompt.txt'),prompt);
const env={...process.env,ORCHESTRATOR_SESSION_CWD:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_SPRINTS_ROOT:path.join(directory,'sprints'),ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(directory,'diagnostics')};
let command,args;
if(options.client==='offline'){
  command=process.execPath;args=['--test',path.join(source,'scripts/smoke-repairs.mjs'),path.join(source,'scripts/smoke-v61-sandbox.mjs')];
}else if(options.client==='codex'){
  command='codex-orchestrator';args=['exec','--json','--cd',repo];
  if(options.target==='source')args.push('-c',`mcp_servers.copilot-workers.command=${JSON.stringify(process.execPath)}`,'-c',`mcp_servers.copilot-workers.args=${JSON.stringify([path.join(source,'bin/mcp-launcher.mjs')])}`);
  for(const key of ['ORCHESTRATOR_SESSION_CWD','ORCHESTRATOR_WORKSPACE','ORCHESTRATOR_AUTO_WORKSPACE','ORCHESTRATOR_SPRINTS_ROOT','ORCHESTRATOR_DIAGNOSTICS_DIR'])args.push('-c',`mcp_servers.copilot-workers.env.${key}=${JSON.stringify(env[key])}`);
  args.push(prompt);
}else{
  command='agy-orchestrator';args=['--print',prompt,'--output-format','stream-json','--print-timeout',`${options.timeout}s`];
}
console.log(JSON.stringify({directory,client:options.client,target:options.target,repo,timeoutSeconds:options.timeout}));
const startedAt=new Date().toISOString(),start=Date.now();
const child=spawn(command,args,{cwd:options.client==='offline'?source:repo,env,stdio:['ignore','pipe','pipe'],detached:true});
const stdout=createWriteStream(path.join(directory,'stdout.jsonl')),stderr=createWriteStream(path.join(directory,'stderr.log'));
child.stdout.pipe(stdout);child.stderr.pipe(stderr);
let timedOut=false,launchError=null,killTimer;
const kill=signal=>{try{process.kill(-child.pid,signal);}catch{}};
const timer=setTimeout(()=>{timedOut=true;kill('SIGTERM');killTimer=setTimeout(()=>kill('SIGKILL'),3000);},options.timeout*1000);
const heartbeat=setInterval(()=>console.log(`Lab running: ${Math.round((Date.now()-start)/1000)}s; ${directory}`),15000);
let code=null,signal=null;
try{[code,signal]=await once(child,'exit');}catch(error){launchError=String(error);}finally{clearTimeout(timer);clearInterval(heartbeat);if(!timedOut)clearTimeout(killTimer);}
await Promise.all([new Promise(r=>stdout.writableFinished?r():stdout.once('finish',r)),new Promise(r=>stderr.writableFinished?r():stderr.once('finish',r))]);
const output=await readFile(path.join(directory,'stdout.jsonl'),'utf8');
let deterministicCheck=false;
try{deterministicCheck=execFileSync('python3',['check.py'],{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).includes('LAB_CHECK_OK');}catch{}
const {listTasks,listRuns}=await import('../dist/state.js');
const workspaces=[workspace];
try{for(const entry of await readdir(path.join(directory,'sprints'),{withFileTypes:true}))if(entry.isDirectory())workspaces.push(path.join(directory,'sprints',entry.name));}catch(error){if(error.code!=='ENOENT')throw error;}
const tasks=(await Promise.all(workspaces.map(w=>listTasks(w)))).flat(),runs=(await Promise.all(workspaces.map(w=>listRuns(w)))).flat();
const failures=runs.filter(r=>r.kind==='supervisor.facade.call'&&r.success===false);
const completed=tasks.some(t=>['completed','completed_with_deferred_validation'].includes(t.status));
const unchangedHead=git('rev-parse','HEAD')===baseline;
const report={client:options.client,target:options.target,source,version,sourceHash,sourceHashScope:'Checkout dist/index.js only; not a full-build or installed-server fingerprint',startedAt,finishedAt:new Date().toISOString(),durationMs:Date.now()-start,exitCode:code,signal,timedOut,launchError,repo,workspace,
  ok:code===0&&!timedOut&&(options.client==='offline'||(deterministicCheck&&completed&&unchangedHead)),
  checks:options.client==='offline'?{regressionsPassed:code===0&&!timedOut,unchangedHead}:{deterministicCheck,completed,unchangedHead},tasks:tasks.map(t=>({taskId:t.id,status:t.status})),
  facadeCalls:runs.filter(r=>r.kind==='supervisor.facade.call').length,contractFailures:failures.map(r=>({tool:r.tool,failureClass:r.failureClass,error:r.error})),
  nativeCommandEvents:options.client==='codex'?output.split('\n').filter(line=>{try{return JSON.parse(line)?.item?.type==='command_execution';}catch{return false;}}).length:null,
  nativeFileChangeEvents:options.client==='codex'?output.split('\n').filter(line=>{try{return JSON.parse(line)?.item?.type==='file_change';}catch{return false;}}).length:null,
  limitations:options.client==='agy'?['Installed client configuration may set a different workspace; empty task evidence fails the check.','Installed MCP is tested, not this source build.']:[]};
if(report.nativeCommandEvents>0){report.ok=false;report.limitations.push('Supervisor used native command tools; inspect transcript for violation of MCP-only workflow.');}
if(report.nativeFileChangeEvents>0){report.ok=false;report.limitations.push('Supervisor used native file editing; inspect transcript for violation of MCP-only workflow.');}
await writeFile(path.join(directory,'report.json'),JSON.stringify(report,null,2)+'\n');
if(!report.ok){
  const documented=new Date().toISOString();
  await appendFile(path.join(source,'ref/notes.md'),`\n## Lab ${options.client} / ${documented}\n\n- Documentation timestamp: ${documented}; incident: ${startedAt}–${report.finishedAt}.\n- Version: ${version}; target: ${options.target}; source build SHA-256: ${sourceHash}.\n- Evidence: ${path.join(directory,'report.json')}, stdout.jsonl, stderr.log.\n- Observed: exit=${code}; timeout=${timedOut}; checks=${JSON.stringify(report.checks)}; contract failures=${failures.length}. Cause unknown until the evidence is inspected.\n`);
}
console.log(JSON.stringify({ok:report.ok,report:path.join(directory,'report.json'),checks:report.checks}));
process.exitCode=report.ok?0:1;
