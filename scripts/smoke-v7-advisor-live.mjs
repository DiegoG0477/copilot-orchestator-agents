#!/usr/bin/env node
// Explicit live test: one Sonnet consultation on synthetic evidence; no production edits.
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';import os from 'node:os';import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {saveArtifact,listArtifacts,loadArtifact} from '../dist/artifacts.js';
import {ensureShadow,stageShadow,certifyShadow} from '../dist/shadow.js';
import {upsertWorker} from '../dist/state.js';
import {mutateBalancer} from '../dist/balancer/state.js';
if(!process.argv.includes('--live'))throw Error('Explicit --live required');
const root=await mkdtemp(path.join(os.tmpdir(),'v7-advisor-live-')),repo=path.join(root,'repo');await mkdir(repo);
execFileSync('git',['init','-q',repo]);await writeFile(path.join(repo,'policy.txt'),'Synthetic policy: idempotent key+payload; same key with different payload must reject. No network or databases.\n');
execFileSync('git',['-C',repo,'add','.']);execFileSync('git',['-C',repo,'-c','user.name=Benchmark','-c','user.email=benchmark@localhost','commit','-qm','synthetic baseline']);
process.env.ORCHESTRATOR_BALANCER_DIR=path.join(root,'balancer');
const auditMode=process.argv.includes('--audit');
const source=fileURLToPath(new URL('..',import.meta.url));
const child=spawn(process.execPath,[path.join(source,'dist/index.js')],{cwd:repo,env:{...process.env,ORCHESTRATOR_API_SURFACE:'supervisor',ORCHESTRATOR_BENCHMARK:'1',ORCHESTRATOR_SESSION_CWD:repo,ORCHESTRATOR_LAUNCH_CWD:repo,ORCHESTRATOR_SPRINTS_ROOT:path.join(root,'sprints'),ORCHESTRATOR_BALANCER_DIR:path.join(root,'balancer'),ORCHESTRATOR_MODELS_CONFIG:path.join(os.homedir(),'.config/copilot-orchestrator/models.json')},stdio:['pipe','pipe','pipe']});
let id=0,buffer='',stderr='';const pending=new Map(),events=[];child.stderr.on('data',b=>stderr+=b);child.stdout.on('data',b=>{buffer+=b;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{const r=JSON.parse(line);pending.get(r.id)?.(r);pending.delete(r.id);}catch{}}});
async function rpc(method,params){const n=++id;let timer;try{return await Promise.race([new Promise(resolve=>{pending.set(n,resolve);child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('MCP_TIMEOUT:'+method)),150000);})]);}finally{clearTimeout(timer);pending.delete(n);}}
async function call(name,args){const r=await rpc('tools/call',{name,arguments:args});assert(!r.error&&!r.result?.isError,JSON.stringify(r));const value=JSON.parse(r.result.content[0].text);events.push({at:new Date().toISOString(),name,value});return value;}
try{
 await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'codex',version:'v7-live'}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const runtime=await call('work_usage',{kind:'runtime'});assert(runtime.tools.includes('work_advisor'));
 const begun=await call('work_begin',{client:'codex',repo,objectiveKey:'v7-advisor-synthetic',title:'V7 advisor synthetic',goal:auditMode?'Audit source.js change to value=2 in synthetic fixture.':'Assess idempotency strategy using synthetic policy evidence; no implementation.',acceptanceCriteria:auditMode?['source.js exports value=2']:['Advice respects same-key conflicting-payload rejection']});
 await writeFile(path.join(root,'begin.json'),JSON.stringify(begun,null,2));
 const ctx=begun.workContext??{workspace:begun.workspace,client:'codex',requestId:begun.requestId,taskId:begun.taskId};assert(ctx.workspace&&ctx.requestId&&ctx.taskId,'WORK_CONTEXT_MISSING');
 if(auditMode){
  await writeFile(path.join(repo,'source.js'),'export const value=1;\n');execFileSync('git',['-C',repo,'add','source.js']);execFileSync('git',['-C',repo,'-c','user.name=Benchmark','-c','user.email=benchmark@localhost','commit','-qm','audit source']);
  const shadow=await ensureShadow(ctx.workspace,repo,ctx.taskId,'audit-implementation','implementation',1);
  await writeFile(path.join(shadow.root,'source.js'),'export const value=2;\n');
  const candidate=await stageShadow(ctx.workspace,shadow);
  const validator=await ensureShadow(ctx.workspace,repo,ctx.taskId,'audit-validator','validator',1,{root:shadow.root,artifactId:candidate.artifactId});
  execFileSync(process.execPath,['--check','source.js'],{cwd:validator.root,stdio:'pipe'});
  const check=await saveArtifact(ctx.workspace,'PROCESS_RESULT',{program:'node',args:['--check','source.js'],cwd:'.',sourceRoot:validator.root,candidateId:candidate.artifactId,sourceHash:(await loadArtifact(ctx.workspace,candidate.artifactId)).payload.fingerprint,result:{exitCode:0,timedOut:false,outputIncomplete:false}},{taskId:ctx.taskId,requirementVersion:1,sessionId:'audit-validator'});
  await certifyShadow(ctx.workspace,validator,candidate.artifactId,true,[check.artifactId]);
  for(const [sessionId,role,model] of [['audit-implementation','implementation','claude-haiku-5.5'],['audit-validator','validator','gpt-6-luna']])await upsertWorker(ctx.workspace,{sessionId,taskId:ctx.taskId,repo,role,profile:role==='implementation'?'cheap':'validator',model,status:'completed',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
  await mutateBalancer(store=>{store.state.candidates.push({providerId:'github',modelId:'grok-4.7',infrastructure:'github',family:'grok',role:'auditor',variant:'configured',availability:'available',certification:'SHADOW',evidenceRefs:['explicit-synthetic-benchmark-only'],capabilities:{tools:true,vision:false,contextMax:128000},functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null});});
  const result=await call('work_audit',{...ctx,action:'run'});
  const reports=await listArtifacts(ctx.workspace,'AUDIT_SEMANTIC',ctx.taskId);assert.equal(reports.length,1);assert.equal(reports[0].payload.certification,'SHADOW');assert.notEqual(result.status,'PASS');
  await call('work_audit',{...ctx,action:'read'});
  console.log(JSON.stringify({root,passed:true,checks:['live Grok semantic audit','SHADOW cannot approve publication','public read'],reportId:reports[0].artifactId}));
 }else{
 const ev=await saveArtifact(ctx.workspace,'EVID',{source:'policy.txt',observed:await readFile(path.join(repo,'policy.txt'),'utf8'),alternatives:['Map key to payload digest and result','Set of seen keys without payload digest']},{taskId:ctx.taskId,requirementVersion:1});
 const input={...ctx,question:'For the exact synthetic policy, choose between key-only Set and key-to-payload-digest Map. Explain conflicting payload handling and a deterministic test. No new infrastructure.',reasonCode:'strategy_alternatives',evidenceRefs:[ev.artifactId],preferredDepth:'default'};
 const assessment=await call('work_advisor',{...input,action:'assess'});assert.equal(assessment.allowed,true);
 const consult=await call('work_advisor',{...input,action:'consult'});assert.equal(consult.invoked,true);assert.equal(consult.authorizationChanged,false);
 const repeated=await call('work_advisor',{...input,action:'assess'});assert.equal(repeated.reason,'duplicate');
 await call('work_advisor',{...ctx,action:'read'});
 await call('work_decide',{...ctx,action:'advisor',parameters:{reportId:consult.artifactId,decision:'accept',reason:'Synthetic acceptance: inspect policy tradeoff without expanding authority.'}});
 console.log(JSON.stringify({root,passed:true,reportId:consult.artifactId,checks:['discovery','assess','live Sonnet consult','duplicate rejected','read','decision']}));
 }
}catch(error){console.log(JSON.stringify({root,passed:false,error:String(error.message).slice(0,1200)}));process.exitCode=1;}
finally{await writeFile(path.join(root,'events.json'),JSON.stringify(events,null,2),{mode:0o600});await writeFile(path.join(root,'stderr.log'),stderr,{mode:0o600});child.kill('SIGTERM');setTimeout(()=>child.kill('SIGKILL'),2000).unref();}
