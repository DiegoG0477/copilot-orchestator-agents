import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,writeFile,symlink,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {makeRepoReadTool} from '../dist/sourceio.js';
import {commandFamily,enforceCommandPolicy} from '../dist/commandpolicy.js';
import {facadeValidationContinuation} from '../dist/supervisor-facade.js';

test('passing FINAL stop points to publication, while missing proof or blockers retain their route',()=>{
 const result={recommendedAction:'stop',guidance:'Stop unless the user changes direction.'};
 const ready={publishReady:true,candidateProofReady:true,finalCoverageReady:true};
 assert.equal(facadeValidationContinuation(result,ready,true).next.tool,'work_publish');
 assert.equal(facadeValidationContinuation(result,ready,true).workerRecommendedAction,'stop');
 for(const state of [{...ready,publishReady:false},{...ready,candidateProofReady:false},{...ready,finalCoverageReady:false},null])assert.deepEqual(facadeValidationContinuation(result,state,true),result);
 assert.deepEqual(facadeValidationContinuation(result,ready,false),result);
});

test('repo image reaches the SDK as image bytes; escaped and secret reads remain denied',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-image-read-'));
 try{
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  await writeFile(path.join(root,'reference.png'),bytes);const tool=makeRepoReadTool(root);
  for(const operation of ['image','read']){const r=await tool.handler({operation,path:'reference.png'});assert.equal(r.resultType,'success');assert.equal(r.binaryResultsForLlm[0].mimeType,'image/png');assert.deepEqual(Buffer.from(r.binaryResultsForLlm[0].data,'base64'),bytes);assert.match(r.textResultForLlm,/does not prove/);}
  await writeFile(path.join(root,'fake.png'),'plain text');await assert.rejects(tool.handler({operation:'image',path:'fake.png'}),/extension/);
  await writeFile(path.join(root,'.env.png'),bytes);await assert.rejects(tool.handler({operation:'image',path:'.env.png'}),/READ_SCOPE_DENIED/);
  await symlink('/etc/passwd',path.join(root,'escape.png'));await assert.rejects(tool.handler({operation:'image',path:'escape.png'}));
  await assert.rejects(tool.handler({operation:'image',path:'/etc/passwd'}),/READ_SCOPE_DENIED/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('interpreter test receipts do not become opaque host evidence, without granting prohibited tests',()=>{
 for(const [program,args] of [['node',['--test','bench/filter.test.mjs']],['node',['bench/filter.test.mjs']],['python3',['-m','pytest','tests/']]]){
  assert.equal(commandFamily(program,args),'test');assert.throws(()=>enforceCommandPolicy(program,args,{sandboxMode:'validator',executionPolicy:{runTests:false}}),/DENIED/);
 }
 assert.equal(commandFamily('node',['server.mjs']),'host');
 assert.equal(commandFamily('node',['-e','console.log("test pass")']),'host');
 assert.equal(commandFamily('bash',['-c','node --test x.test.mjs']),'host');
});

test('nested Scout inspects a diagnostic snapshot and finishes without host writes',async()=>{
 const {spawn,execFileSync}=await import('node:child_process');const {mkdir}=await import('node:fs/promises');const {once}=await import('node:events');const {listWorkers}=await import('../dist/state.js');
 const dir=await mkdtemp(path.join(os.tmpdir(),'orch-nested-prep-')),repo=path.join(dir,'repo'),nested=path.join(repo,'service'),models=path.join(dir,'models.json');await mkdir(nested,{recursive:true});
 const git=(cwd,...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
 for(const cwd of [repo,nested]){git(cwd,'init','-q');git(cwd,'config','user.name','Fixture');git(cwd,'config','user.email','fixture@localhost');await writeFile(path.join(cwd,'file.txt'),'fixture');git(cwd,'add','file.txt');git(cwd,'commit','-qm','baseline');}git(repo,'add','service');git(repo,'commit','-qm','nested');
 await writeFile(models,JSON.stringify({profiles:{scout:{model:'fixture',maxAiCredits:30}}}));
 const child=spawn(process.execPath,['scripts/smoke-v502-execution.mjs','--serve'],{cwd:process.cwd(),env:{...process.env,ORCHESTRATOR_MODELS_CONFIG:models,ORCHESTRATOR_API_SURFACE:'supervisor',ORCHESTRATOR_SESSION_CWD:repo,ORCHESTRATOR_LAUNCH_CWD:repo,ORCHESTRATOR_CONTEXT_ROOT:repo,ORCHESTRATOR_SPRINTS_ROOT:path.join(dir,'sprints'),ORCHESTRATOR_WORKSPACE:path.join(dir,'workspace')},stdio:['pipe','pipe','pipe']});
 let buffer='',id=0;const pending=new Map();child.stderr.resume();child.stdout.on('data',chunk=>{buffer+=chunk;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);try{const message=JSON.parse(line);pending.get(message.id)?.(message);}catch{}}});
 const rpc=(method,params)=>new Promise((resolve,reject)=>{const key=++id,timer=setTimeout(()=>{pending.delete(key);reject(Error('fixture RPC timeout '+method));},15000);pending.set(key,message=>{clearTimeout(timer);pending.delete(key);message.error?reject(Error(JSON.stringify(message.error))):resolve(message.result)});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:key,method,params})+'\n');});
 const call=async(name,args)=>{const r=await rpc('tools/call',{name,arguments:args});assert(!r.isError,JSON.stringify(r));return JSON.parse(r.content[0].text);};
 try{await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'nested-fixture',version:'1'}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');const begin=await call('work_begin',{client:'codex',repo,objectiveKey:'nested-readonly',title:'Inspect nested root',goal:'Review this root without editing',acceptanceCriteria:['Report evidence or exact boundary blocker']});const result=await call('work_investigate',{...begin.workContext,instruction:'NESTED_READONLY_FIXTURE Inspect the nested root without editing'});assert.notEqual(result.blocked,true,JSON.stringify(result));assert.equal((await listWorkers(begin.workspace))[0].status,'completed');assert.equal(git(repo,'status','--porcelain'),'');assert.equal(git(nested,'status','--porcelain'),'');
 }finally{child.kill('SIGTERM');if(child.exitCode===null)await once(child,'exit');await rm(dir,{recursive:true,force:true});}
});

{
 const {facadeValidationContinuation}=await import('../dist/supervisor-facade.js');
 const result={recommendedAction:'stop'};
 const next=facadeValidationContinuation(result,{candidateProofReady:true,finalCoverageReady:false},false);
 assert.equal(next.next.tool,'work_validate');assert.equal(next.next.parameters.finalValidation,true);assert.equal(next.publishReady,false);
 assert.equal(facadeValidationContinuation(result,{candidateProofReady:true,finalCoverageReady:false,validationBlocker:{classification:'infrastructure'}},false),result);
}
