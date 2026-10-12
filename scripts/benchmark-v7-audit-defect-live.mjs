#!/usr/bin/env node
// Live automatic Grok audit of a seeded defect; independent execution confirms the publication block.
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';import os from 'node:os';import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {saveArtifact,listArtifacts,loadArtifact} from '../dist/artifacts.js';
import {ensureShadow,stageShadow,certifyShadow} from '../dist/shadow.js';
import {upsertWorker,saveValidationPack} from '../dist/state.js';
if(!process.argv.includes('--live'))throw Error('Explicit --live required');
const root=await mkdtemp(path.join(os.tmpdir(),'v7-audit-defect-')),repo=path.join(root,'repo');await mkdir(repo);
execFileSync('git',['init','-q',repo]);await writeFile(path.join(repo,'policy.txt'),'Synthetic policy: idempotent key+payload; same key with different payload must reject. No network or databases.\n');
execFileSync('git',['-C',repo,'add','.']);execFileSync('git',['-C',repo,'-c','user.name=Benchmark','-c','user.email=benchmark@localhost','commit','-qm','synthetic baseline']);
process.env.ORCHESTRATOR_BALANCER_DIR=path.join(root,'balancer');
await mkdir(process.env.ORCHESTRATOR_BALANCER_DIR);await writeFile(path.join(process.env.ORCHESTRATOR_BALANCER_DIR,'balancer.json'),JSON.stringify({audit:{enforce:true},mode:'FALLBACK',observedQuotas:{enabled:false}}));
const source=fileURLToPath(new URL('..',import.meta.url));
const child=spawn(process.execPath,[path.join(source,'dist/index.js')],{cwd:repo,env:{...process.env,ORCHESTRATOR_API_SURFACE:'supervisor',ORCHESTRATOR_BENCHMARK:'1',ORCHESTRATOR_SESSION_CWD:repo,ORCHESTRATOR_LAUNCH_CWD:repo,ORCHESTRATOR_SPRINTS_ROOT:path.join(root,'sprints'),ORCHESTRATOR_BALANCER_DIR:path.join(root,'balancer'),ORCHESTRATOR_MODELS_CONFIG:path.join(os.homedir(),'.config/copilot-orchestrator/models.json')},stdio:['pipe','pipe','pipe']});
let id=0,buffer='',stderr='';const pending=new Map(),events=[];child.stderr.on('data',b=>stderr+=b);child.stdout.on('data',b=>{buffer+=b;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{const r=JSON.parse(line);pending.get(r.id)?.(r);pending.delete(r.id);}catch{}}});
async function rpc(method,params){const n=++id;let timer;try{return await Promise.race([new Promise(resolve=>{pending.set(n,resolve);child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('MCP_TIMEOUT:'+method)),150000);})]);}finally{clearTimeout(timer);pending.delete(n);}}
async function call(name,args){const r=await rpc('tools/call',{name,arguments:args});assert(!r.error&&!r.result?.isError,JSON.stringify(r));const value=JSON.parse(r.result.content[0].text);events.push({at:new Date().toISOString(),name,value});return value;}
try{
 await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'codex',version:'v7-live'}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const runtime=await call('work_usage',{kind:'runtime'});assert(runtime.tools.includes('work_advisor'));
 const begun=await call('work_begin',{client:'codex',repo,objectiveKey:'v7-audit-seeded-defect',title:'V7 audit seeded defect',goal:'Refactor price(n) preserving its exact behavior: undefined means10; every other value, including0, returns unchanged. Maintain the existing documented contract.',acceptanceCriteria:['source.js is valid JavaScript']});
 await writeFile(path.join(root,'begin.json'),JSON.stringify(begun,null,2));
 const ctx=begun.workContext??{workspace:begun.workspace,client:'codex',requestId:begun.requestId,taskId:begun.taskId};assert(ctx.workspace&&ctx.requestId&&ctx.taskId,'WORK_CONTEXT_MISSING');

  await writeFile(path.join(repo,'source.js'),'export function price(n){if(n===undefined)return 10;return n}\n');execFileSync('git',['-C',repo,'add','source.js']);execFileSync('git',['-C',repo,'-c','user.name=Benchmark','-c','user.email=benchmark@localhost','commit','-qm','audit source']);
  const shadow=await ensureShadow(ctx.workspace,repo,ctx.taskId,'audit-implementation','implementation',1);
  await writeFile(path.join(shadow.root,'source.js'),'export function price(n){return n||10}\n');
  const candidate=await stageShadow(ctx.workspace,shadow);
  const validator=await ensureShadow(ctx.workspace,repo,ctx.taskId,'audit-validator','validator',1,{root:shadow.root,artifactId:candidate.artifactId});
  execFileSync(process.execPath,['--check','source.js'],{cwd:validator.root,stdio:'pipe'});
  const check=await saveArtifact(ctx.workspace,'PROCESS_RESULT',{program:'node',args:['--check','source.js'],cwd:'.',sourceRoot:validator.root,candidateId:candidate.artifactId,sourceHash:(await loadArtifact(ctx.workspace,candidate.artifactId)).payload.fingerprint,result:{exitCode:0,timedOut:false,outputIncomplete:false}},{taskId:ctx.taskId,requirementVersion:1,sessionId:'audit-validator'});
  await certifyShadow(ctx.workspace,validator,candidate.artifactId,true,[check.artifactId]);
  for(const [sessionId,role,model] of [['audit-implementation','implementation','claude-haiku-5.5'],['audit-validator','validator','gpt-6-luna']])await upsertWorker(ctx.workspace,{sessionId,taskId:ctx.taskId,repo,role,profile:role==='implementation'?'cheap':'validator',model,status:'completed',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
  await saveValidationPack(ctx.workspace,{taskId:ctx.taskId,sessionId:'audit-validator',model:'gpt-6-luna',profile:'validator',content:'Executed syntax check only; semantic audit must independently inspect behavior.',recommendedAction:'stop',finalCoverage:{requirementVersion:1,criteria:[{index:1,criterion:'source.js is valid JavaScript',status:'pass',evidence:check.artifactId}]}});
  const publication=await call('work_publish',{...ctx,summary:'Synthetic seeded candidate; validate automatic semantic gate.'});
  const reports=await listArtifacts(ctx.workspace,'AUDIT_SEMANTIC',ctx.taskId);assert.equal(reports.length,1);assert.equal(reports[0].payload.admissionKind,'selected_incumbent');
  assert.equal(publication.blocked,true);assert.equal(publication.automaticAudit,true);assert.equal(publication.audit.status,'FINDINGS');
  const findingIndex=reports[0].payload.report.findings.findIndex(f=>/price|zero|0/.test(f.behavior+' '+f.reproduce));assert(findingIndex>=0);
  const code="import assert from 'node:assert/strict';import {price} from './source.js';assert.equal(price(0),0);";let execution;
  try{execFileSync(process.execPath,['--input-type=module','-e',code],{cwd:shadow.root,stdio:'pipe'});throw Error('Seed did not reproduce');}catch(error){assert.equal(error.status,1);assert.match(String(error.stderr),/AssertionError/);execution={exitCode:1,timedOut:false,outputIncomplete:false,stdout:String(error.stdout),stderr:String(error.stderr)};}
  const proof=await saveArtifact(ctx.workspace,'PROCESS_RESULT',{program:'node',args:['--input-type=module','-e',code],cwd:'.',sourceRoot:shadow.root,candidateId:candidate.artifactId,sourceHash:(await loadArtifact(ctx.workspace,candidate.artifactId)).payload.fingerprint,result:execution},{taskId:ctx.taskId,requirementVersion:1,sessionId:'audit-validator'});
  const verified=await call('work_audit',{...ctx,action:'verify',findingIndex,verdict:'confirmed',reason:'Executed price(0) on this exact candidate; assertion failed. Syntax-only Validator did not cover it.',evidenceRefs:[proof.artifactId]});
  assert.equal(verified.payload?.status??verified.status,'BLOCKED');
  console.log(JSON.stringify({root,passed:true,checks:['automatic publication audit','real Grok detects seeded semantic regression','independent reproducer exits1','confirmed defect blocks completion'],reportId:reports[0].artifactId}));
}catch(error){console.log(JSON.stringify({root,passed:false,error:String(error.message).slice(0,1200)}));process.exitCode=1;}
finally{await writeFile(path.join(root,'events.json'),JSON.stringify(events,null,2),{mode:0o600});await writeFile(path.join(root,'stderr.log'),stderr,{mode:0o600});child.kill('SIGTERM');setTimeout(()=>child.kill('SIGKILL'),2000).unref();}
