import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,writeFile,symlink,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {makeRepoReadTool} from '../dist/sourceio.js';
import {commandFamily,enforceCommandPolicy} from '../dist/commandpolicy.js';
import {facadeValidationContinuation} from '../dist/supervisor-facade.js';

test('a paired live benchmark refuses a missing explicit variant before paying a supervisor',async()=>{
 const {assertBenchmarkCheapVariant,benchmarkAgentInstructions}=await import('./benchmark-client-policy.mjs');
 assert.throws(()=>assertBenchmarkCheapVariant({profiles:{cheap:{model:'gemini-3.8-flash'}},cheapVariants:{bounded:{model:'mai-code-1.1-flash'}}},'coupled'),/BENCHMARK_MODEL_MAPPING_REQUIRED/);
 assertBenchmarkCheapVariant({cheapVariants:{coupled:{model:'fixture'}}},'coupled');
 assert.match(benchmarkAgentInstructions,/External supervisor ONLY/);assert.match(benchmarkAgentInstructions,/validator_exec/);
 assert.match(benchmarkAgentInstructions,/supervisor restriction does not prohibit those worker checks/);
});

test('an explicit debug_record obligation retains bug routing even if the supervisor paraphrases regression out of the goal',async()=>{
 const {bugIntent}=await import('../dist/capability-router.js');
 assert.equal(bugIntent('Reproduce the check before edits; record current evidence and one hypothesis with debug_record'),true);
 assert.equal(bugIntent('documentation-only: describe debug_record fields'),false);
 assert.equal(bugIntent('Inspect existing conventions without edits'),false);
});

test('masked search advertises only sections valid for its wrapper handle, and preserves original retrieval',async()=>{
 const {ContextBudgetManager}=await import('../dist/context-budget.js');
 const {saveArtifact,artifactRead}=await import('../dist/artifacts.js');
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-masked-search-sections-'));
 try{
  const matches=Array.from({length:35},(_,i)=>({path:'source.py',line:i+1,content:'x'.repeat(180)}));
  const original=await saveArtifact(root,'CODE_SEARCH',{matches},{taskId:'TASK-search'});
  const result={matches,artifactId:original.artifactId,availableSections:['matches'],retrieval:{tool:'artifact_read',artifactId:original.artifactId,section:'matches',offset:0,limit:2000}};
  const budget=new ContextBudgetManager();
  const masked=await budget.observation(root,{taskId:'TASK-search'},'code_search',result);
  assert.equal(masked.masked,true);assert.notEqual(masked.artifactId,original.artifactId);
  assert.deepEqual(masked.availableSections,['tool','result']);
  for(const section of masked.availableSections)await artifactRead(root,masked.artifactId,{section,taskId:'TASK-search'});
  const page=await artifactRead(root,masked.retrieval.artifactId,{section:masked.retrieval.section,limit:12000,taskId:'TASK-search'});
  assert.deepEqual(JSON.parse(page.content),result);
  const originalPage=await artifactRead(root,original.artifactId,{section:'matches',limit:12000,taskId:'TASK-search'});assert.deepEqual(JSON.parse(originalPage.content),matches);
  const source=await budget.observation(root,{taskId:'TASK-search'},'repo_read',{output:'z'.repeat(5000),path:'source.py',root:'repo'});
  assert(source.availableSections.includes('sourceText'));
  assert.equal((await artifactRead(root,source.artifactId,{section:'sourceText',limit:12000,taskId:'TASK-search'})).content,'z'.repeat(5000));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('passing FINAL stop points to publication, while missing proof or blockers retain their route',()=>{
 const result={recommendedAction:'stop',guidance:'Stop unless the user changes direction.'};
 const ready={publishReady:true,candidateProofReady:true,finalCoverageReady:true};
 assert.equal(facadeValidationContinuation(result,ready,true).next.tool,'work_publish');
 assert.equal(facadeValidationContinuation(result,ready,true).workerRecommendedAction,'stop');
 for(const state of [{...ready,publishReady:false},{...ready,candidateProofReady:false},null])assert.deepEqual(facadeValidationContinuation(result,state,true),result);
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
 for(const cwd of [repo,nested]){git(cwd,'init','-q');git(cwd,'config','user.name','Fixture');git(cwd,'config','user.email','fixture@localhost');await writeFile(path.join(cwd,'file.txt'),'fixture');if(cwd===nested){await writeFile(path.join(cwd,'reference.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));git(cwd,'add','reference.png');}git(cwd,'add','file.txt');git(cwd,'commit','-qm','baseline');}git(repo,'add','service');git(repo,'commit','-qm','nested');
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


test('FINAL with passing proof but missing requirement coverage gives a concrete metadata repair',()=>{
 const r=facadeValidationContinuation({recommendedAction:'stop'},{candidateProofReady:true,finalCoverageReady:false,finalCoverageReason:'active_requirement_coverage_missing'},true);
 assert.equal(r.reason,'final_coverage_incomplete');assert.equal(r.next.tool,'work_validate');assert.equal(r.publishReady,false);assert.match(r.next.instruction,/every active authoritative requirement ID/);
});

test('only exact unqualified duplicate requirements inherit current PASS evidence, with durable provenance',async()=>{
 const {linkExactRequirementCoverage,evaluateFinalCoverageContract}=await import('../dist/final-coverage.js');
 const task={id:'TASK-identity',requirementVersion:2,acceptanceCriteria:['specific behavior'],requirementItems:[{id:'R1',authority:'USER_PROVIDED_SPEC',text:'specific behavior',sourceLocation:'TASK_CAPSULE.acceptanceCriteria[0]',status:'active'}]};
 const coverage={requirementVersion:2,criteria:[{index:1,criterion:'specific behavior',status:'pass',evidence:'ART-exact-command'}]};
 const linked=linkExactRequirementCoverage(task,coverage,'VALID-exact');assert.equal(linked.requirements[0].evidence,'ART-exact-command');assert.equal(linked.requirements[0].derivation.validationId,'VALID-exact');assert.equal(linked.requirements[0].derivation.taskId,task.id);assert.deepEqual(linkExactRequirementCoverage(task,linked,'VALID-exact'),linked);
 assert(evaluateFinalCoverageContract(task,{recommendedAction:'stop',finalCoverage:linked}).ready);
 for(const change of [{text:'specific behavior '},{sourceLocation:'TASK_CAPSULE.acceptanceCriteria[00]'},{sourceLocation:'external.md:0'},{sourceArtifactId:'ART-independent'},{independentCheck:true},{authority:'RESOLVED_DECISION'}])assert.equal(linkExactRequirementCoverage({...task,requirementItems:[{...task.requirementItems[0],...change}]},coverage,'VALID').requirements,undefined);
 for(const bad of [{...coverage,requirementVersion:1},{...coverage,requirements:null},{...coverage,requirements:{}},{...coverage,requirements:[{requirementId:'unknown',status:'pass',evidence:'ART'}]},{...coverage,criteria:[...coverage.criteria,...coverage.criteria]}])assert.deepEqual(linkExactRequirementCoverage(task,bad,'VALID'),bad);
 for(const status of ['fail','deferred']){const explicit={...coverage,requirements:[{requirementId:'R1',status,evidence:'observed',reason:'pending'}]};assert.deepEqual(linkExactRequirementCoverage(task,explicit,'VALID'),explicit);}
 const tmp=await mkdtemp(path.join(os.tmpdir(),'orch-coverage-link-'));
 try{const {ensureSprint,createTask,saveValidationPack,loadTask}=await import('../dist/state.js');await ensureSprint({workspace:tmp,title:'identity',projectKey:'identity'});const t=await createTask({workspace:tmp,title:'identity',goal:'test',status:'active',acceptanceCriteria:task.acceptanceCriteria,requirementItems:task.requirementItems});const pack=await saveValidationPack(tmp,{taskId:t.id,sessionId:'fixture',model:'fixture',profile:'validator',content:'coverage',recommendedAction:'stop',finalCoverage:{...coverage,requirementVersion:t.requirementVersion}});assert.equal(pack.finalCoverage.requirements[0].derivation.validationId,pack.id);assert(evaluateFinalCoverageContract(await loadTask(tmp,t.id),pack).ready);assert(!evaluateFinalCoverageContract({...t,requirementVersion:t.requirementVersion+1},pack).ready);}finally{await rm(tmp,{recursive:true,force:true});}
});

test('source ranges reach large-file symbols with complete hash and bounded resumable pages',async()=>{
 const {createHash}=await import('node:crypto');const {makeContextReadTool}=await import('../dist/readroots.js');
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-source-ranges-'));
 try{
  const content=Array.from({length:2500},(_,i)=>`line ${i+1}: ${'x'.repeat(100)}`).join('\n');await writeFile(path.join(root,'large.py'),content);
  const tool=makeRepoReadTool(root),wholeHash=createHash('sha256').update(content).digest('hex');
  const first=await tool.handler({operation:'read',path:'large.py',startLine:1330,endLine:1350,maxLines:300});assert(first.output.startsWith('line 1330:'));assert(first.output.endsWith('x'.repeat(100)));assert.equal(first.endLine,1350);assert.equal(first.nextStartLine,null);assert.equal(first.sha256,wholeHash);
  const capped=await tool.handler({operation:'read',path:'large.py',startLine:1,maxLines:1200});assert(capped.output.length<=32000);assert(capped.nextStartLine>1);assert(capped.nextStartLine<=1201);assert.equal(capped.truncatedByCharacters,true);
  const next=await tool.handler({operation:'read',path:'large.py',startLine:capped.nextStartLine,maxLines:10});assert(next.output.startsWith(`line ${capped.nextStartLine}:`));assert.equal(next.sha256,wholeHash);
  const external=makeContextReadTool([{id:'ctx',path:root,kind:'directory'}]);assert.equal((await external.handler({root:'ctx',operation:'read',path:'large.py',startLine:2495,endLine:2500,maxLines:300})).endLine,2500);
  await assert.rejects(tool.handler({operation:'read',path:'large.py',startLine:100,endLine:99,maxLines:300}),/startLine/);
  const beyond=await tool.handler({operation:'read',path:'large.py',startLine:3000,maxLines:10});assert.equal(beyond.output,'');assert.equal(beyond.nextStartLine,null);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('a missing search path does not erase valid scoped results or masquerade as a complete search',async()=>{
 const {codeSearch}=await import('../dist/code-search.js');const root=await mkdtemp(path.join(os.tmpdir(),'orch-search-missing-'));
 try{await writeFile(path.join(root,'source.py'),'def relevant():\n    return True\n');const r=await codeSearch(root,root,{query:'relevant',mode:'text',root:'repo',paths:['missing','source.py'],maxResults:10,contextLines:1});assert.equal(r.totalMatches,1);assert.deepEqual(r.missingPaths,['missing']);assert.equal(r.scopeBounded,true);assert.match(r.guidance,/only existing/);await assert.rejects(codeSearch(root,root,{query:'relevant',mode:'text',root:'repo',paths:['../escape','source.py'],maxResults:10,contextLines:1}),/SEARCH_SCOPE_DENIED/);}finally{await rm(root,{recursive:true,force:true});}
});

test('literal source fragments search without regex guessing; invalid regex returns bounded repair guidance',async()=>{
 const {codeSearch,codeSearchSchema}=await import('../dist/code-search.js');const root=await mkdtemp(path.join(os.tmpdir(),'orch-search-literal-'));
 try{await writeFile(path.join(root,'source.py'),'require_finding_access(db, user, finding_uuid)\nother_call(db)\n');
  const input=codeSearchSchema.parse({query:'require_finding_access(db, user',mode:'text',paths:['source.py'],fixedStrings:true});
  const r=await codeSearch(root,root,input);assert.equal(r.totalMatches,1);assert.equal(r.queryInterpretation,'literal');
  const auto=await codeSearch(root,root,{...input,mode:'auto',query:'catch ('});assert.equal(auto.modeUsed,'text');assert.equal(auto.queryInterpretation,'literal');
  await assert.rejects(codeSearch(root,root,{...input,fixedStrings:false}),error=>error.message.includes('fixedStrings=true')&&error.message.length<1000&&!error.message.includes('Command failed:'));
  assert.equal((await codeSearch(root,root,{...input,fixedStrings:false,query:'require_finding_access\\('})).totalMatches,1);
 }finally{await rm(root,{recursive:true,force:true});}
});


test('worker observation fingerprints reuse only unchanged file identities; publication fingerprints still perform a full capture',async()=>{
 const {execFileSync}=await import('node:child_process');const {shadowFingerprint}=await import('../dist/shadow.js');const {stat,utimes}=await import('node:fs/promises');const root=await mkdtemp(path.join(os.tmpdir(),'orch-observation-hash-'));
 try{execFileSync('git',['init','-q',root]);await writeFile(path.join(root,'source.py'),'return 1\n');const firstMetrics={},warmMetrics={},fullMetrics={};
  const first=await shadowFingerprint(root,undefined,{reuseHashes:true,metrics:firstMetrics});const warm=await shadowFingerprint(root,undefined,{reuseHashes:true,metrics:warmMetrics});assert.equal(first,warm);assert.equal(warmMetrics.hashedFiles,0);assert(warmMetrics.reusedHashes>0);
  const before=await stat(path.join(root,'source.py'));await writeFile(path.join(root,'source.py'),'return 2\n');await utimes(path.join(root,'source.py'),before.atime,before.mtime);const changed=await shadowFingerprint(root,undefined,{reuseHashes:true});assert.notEqual(first,changed);
  const full=await shadowFingerprint(root,undefined,{metrics:fullMetrics});assert.equal(changed,full);assert.equal(fullMetrics.reusedHashes,0);assert(fullMetrics.hashedFiles>0);
 }finally{await rm(root,{recursive:true,force:true});}
});


test('broad text search retains bounded partial matches instead of failing on the existing stdout cap',async()=>{
 const {codeSearch,codeSearchSchema}=await import('../dist/code-search.js');const root=await mkdtemp(path.join(os.tmpdir(),'orch-search-cap-'));
 try{for(let i=0;i<4;i++)await writeFile(path.join(root,`source-${i}.txt`),Array.from({length:5000},(_,n)=>`needle-${n} ${'x'.repeat(200)}`).join('\n'));
  const r=await codeSearch(root,root,codeSearchSchema.parse({query:'needle',fixedStrings:true,mode:'text'}));assert.equal(r.outputTruncated,true);assert.equal(r.scopeBounded,true);assert.equal(r.matchCountIsLowerBound,true);assert(r.returned>0);assert(r.artifactId);assert.match(r.guidance,/partial results/);assert(r.totalMatches<20000);
 }finally{await rm(root,{recursive:true,force:true});}
});
