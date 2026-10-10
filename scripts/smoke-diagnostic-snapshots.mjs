import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,lstat,symlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {ensureShadow,stageShadow,certifyShadow} from '../dist/shadow.js';
import {protectedExec} from '../dist/workerexec.js';
import {publicationAcceptanceIssues} from '../dist/acceptance-contract.js';
import {registerSupervisorFacade,facadeModelQuotaStop} from '../dist/supervisor-facade.js';
const git=(repo,...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
test('nested diagnostic snapshots are isolated, secret-free and cannot become writable candidates',async()=>{
 const base=await mkdtemp(path.join(os.tmpdir(),'orch-diag-')),repo=path.join(base,'repo'),nested=path.join(repo,'service'),workspace=path.join(base,'workspace');
 try{
  await mkdir(nested,{recursive:true});
  for(const dir of [repo,nested]){git(dir,'init','-q');await writeFile(path.join(dir,'file.txt'),'original');git(dir,'add','.');git(dir,'-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','baseline');}
  await writeFile(path.join(nested,'.env'),'must not copy');await writeFile(path.join(nested,'.gitignore'),'ignored/\n');await mkdir(path.join(nested,'ignored'));await writeFile(path.join(nested,'ignored','generated'),'excluded');await symlink('/etc/passwd',path.join(nested,'escape'));
  const ignored=path.join(repo,'ignored-service');await mkdir(ignored);git(ignored,'init','-q');await writeFile(path.join(ignored,'source.txt'),'service source');git(ignored,'add','.');git(ignored,'-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','service');await writeFile(path.join(repo,'.gitignore'),'ignored-service/\n');
  git(repo,'add','service');git(repo,'-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','nested');
  for(const role of ['scout','planner','critic','advisor','reviewer']){
   const s=await ensureShadow(workspace,repo,'T',role,role,1);
   assert.equal(s.snapshotKind,'readonly-diagnostic');assert.equal(s.snapshotPolicyVersion,1);assert(s.nestedRepositories.some(r=>r.path==='service'));assert(s.nestedRepositories.some(r=>r.path==='ignored-service'));assert(s.baseline['ignored-service/source.txt']);
   assert.equal(await readFile(path.join(s.root,'service/file.txt'),'utf8'),'original');
   assert.notEqual((await lstat(path.join(s.root,'service/file.txt'))).ino,(await lstat(path.join(nested,'file.txt'))).ino);
   for(const item of ['.git','.env','ignored/generated','escape'])await assert.rejects(lstat(path.join(s.root,'service',item)),{code:'ENOENT'});
   await assert.rejects(stageShadow(workspace,s),/DIAGNOSTIC_READ_ONLY/);
   await assert.rejects(certifyShadow(workspace,s,'invalid',true,[]),/DIAGNOSTIC_READ_ONLY/);
   await assert.rejects(ensureShadow(workspace,repo,'T',role,'implementation',1),/DIAGNOSTIC_READ_ONLY/);
   if(role==='scout'){
    const denied=await protectedExec(s.root,'bash',['-c','echo changed > service/file.txt'],'.',20000,{sandboxMode:'readonly'});assert.notEqual(denied.exitCode,0);
    assert.equal(await readFile(path.join(s.root,'service/file.txt'),'utf8'),'original');
   }
  }
  for(const role of ['implementation','validator','writer'])await assert.rejects(ensureShadow(workspace,repo,'T',role,role,1),/nested repository/);
  await rm(nested,{recursive:true});await mkdir(nested);
  await assert.rejects(ensureShadow(workspace,repo,'T','uninitialized','scout',1),/unavailable/);
 }finally{await rm(base,{recursive:true,force:true});}
});
test('publication criteria require disambiguation without dropping product requirements',()=>{
 const criteria=['value returns 2','work_publish returns finalized=true'];
 assert.deepEqual(publicationAcceptanceIssues(criteria).map(x=>x.path),['acceptanceCriteria.1']);
 assert.equal(publicationAcceptanceIssues(criteria,'product-test').length,0);
 assert.equal(publicationAcceptanceIssues(['A fixture verifies work_publish returns finalized=true'],'product-test').length,0);
 assert.equal(publicationAcceptanceIssues(['Do not publish','work_publish rejects missing validation']).length,0);
 assert.equal(publicationAcceptanceIssues(['After successful final validation, work_publish records completion.']).length,1);
 assert.equal(publicationAcceptanceIssues(['work_publish finalizes the current task','work_publish registra finalización']).length,2);
 assert.equal(publicationAcceptanceIssues(['work_publish rejects incomplete validation and does not finalize']).length,0);
 assert.deepEqual(criteria,['value returns 2','work_publish returns finalized=true']);
});
test('circular ambiguity stops work_begin before boundary/task/worker side effects',async()=>{
 const handlers=new Map();let dispatched=0;
 registerSupervisorFacade((name,config,handler)=>handlers.set(name,{config,handler}),async()=>{dispatched++;throw Error('unexpected dispatch');});
 const tool=handlers.get('work_begin');
 const input=tool.config.inputSchema.parse({client:'codex',objectiveKey:'small',title:'Small',goal:'Change value and publish',acceptanceCriteria:['value returns 2','work_publish returns finalized=true']});
 const result=JSON.parse((await tool.handler(input,{})).content[0].text);
 assert.equal(result.reason,'publication_acceptance_scope_required');assert.equal(result.issues[0].path,'acceptanceCriteria.1');assert.equal(dispatched,0);
 assert.equal(result.next.productRegression.publicationAcceptance,'product-test');
});

test('provider quota errors return an explicit stop instead of a tool-repair loop',async()=>{
 assert.equal(facadeModelQuotaStop(Error('a local quota file is missing')),null);
 assert.equal(facadeModelQuotaStop({code:'quota_exceeded',message:'provider refusal'}).next.noAutomaticRetry,true);
 const handlers=new Map();registerSupervisorFacade((name,config,handler)=>handlers.set(name,{config,handler}),async()=>{throw Error('You have exceeded your monthly quota (Request ID: synthetic)')});
 const tool=handlers.get('work_begin'),input=tool.config.inputSchema.parse({client:'codex',objectiveKey:'quota',title:'Fixture',goal:'Fixture',acceptanceCriteria:['Fixture output']});
 const result=JSON.parse((await tool.handler(input,{})).content[0].text);assert.equal(result.reason,'model_quota_exhausted');assert.equal(result.next.stop,true);assert.equal(result.next.noAutomaticRetry,true);
});

test('the same work boundary cannot spend another worker after provider quota rejection',async()=>{
 const {saveRun}=await import('../dist/state.js');const workspace=await mkdtemp(path.join(os.tmpdir(),'orch-quota-boundary-'));
 try{
  await saveRun(workspace,{runId:'quota-fixture',kind:'supervisor.facade.call',requestId:'request',taskId:'T',success:false,error:'You have exceeded your monthly quota (Request ID: fixture)'});
  const handlers=new Map();let dispatches=0;registerSupervisorFacade((name,config,handler)=>handlers.set(name,{config,handler}),async()=>{dispatches++;throw Error('must not start another worker')});
  for(const name of ['work_investigate','work_implement','work_validate']){
   const tool=handlers.get(name),input=tool.config.inputSchema.parse({workspace,client:'codex',taskId:'T',requestId:'request',instruction:'retry'});
   const result=JSON.parse((await tool.handler(input,{})).content[0].text);assert.equal(result.reason,'model_quota_exhausted');assert.equal(result.reusedFailure,true);
  }
  const tool=handlers.get('work_investigate');
  const fresh=JSON.parse((await tool.handler(tool.config.inputSchema.parse({workspace,client:'codex',taskId:'T',requestId:'new-request',instruction:'fresh request'}),{})).content[0].text);assert.notEqual(fresh.reason,'model_quota_exhausted');
  assert.equal(dispatches,0);
 }finally{await rm(workspace,{recursive:true,force:true});}
});
