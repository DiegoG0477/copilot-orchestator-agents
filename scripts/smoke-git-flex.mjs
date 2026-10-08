import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,chmod} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {ensureSprint,createTask,loadTask} from '../dist/state.js';
import {flexGitEdit} from '../dist/git-flex.js';
import {recordGitIntent} from '../dist/git-intent.js';
import {compileAuthorizationBundle,executeBundleOperation,resolveBundleBounds} from '../dist/authorization.js';
import {loadArtifact} from '../dist/artifacts.js';
async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'orch-git-flex-'));try{
 const repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);const git=(...a)=>execFileSync('git',['-C',repo,...a],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');git('config','commit.gpgsign','false');
 await writeFile(path.join(repo,'a'),'one\n');await writeFile(path.join(repo,'b'),'base\n');git('add','.');git('commit','-m','initial');
 await ensureSprint({workspace});await createTask({workspace,repo,title:'Git',goal:'test',id:'T'});
 let count=0;const edit=(options)=>flexGitEdit({workspace,taskId:'T',repo,operation:'commit',expectedHead:git('rev-parse','HEAD'),message:'change',paths:['a'],transactionKey:'test-'+(++count),...options},async()=>{});
 await fn({root,repo,workspace,git,edit});
 }finally{await rm(root,{recursive:true,force:true});}}
test('selected commit preserves unrelated staging, unstaged and untracked bytes; replay is idempotent',()=>fixture(async({repo,git,edit})=>{
 await writeFile(path.join(repo,'a'),'changed\n');await writeFile(path.join(repo,'b'),'staged\n');git('add','b');await writeFile(path.join(repo,'b'),'unstaged\n');await writeFile(path.join(repo,'loose'),'loose\n');
 const expectedHead=git('rev-parse','HEAD'),r=await edit({expectedHead,transactionKey:'same'});
 assert.equal(git('show','HEAD:a'),'changed');assert.equal(git('show','HEAD:b'),'base');assert.equal(git('show',':b'),'staged');assert.equal(await readFile(path.join(repo,'b'),'utf8'),'unstaged\n');assert.equal(await readFile(path.join(repo,'loose'),'utf8'),'loose\n');assert.equal(git('diff','--cached','--name-only'),'b');
 const replay=await edit({expectedHead,transactionKey:'same'});assert.equal(replay.commit,r.commit);assert.equal(replay.replayed,true);assert.equal(git('rev-list','--count','HEAD'),'2');
}));
test('partial hunks in one file preserve independently staged hunks',()=>fixture(async({repo,git,edit})=>{
 const base=Array.from({length:30},(_,i)=>'line '+i+'\n').join('');await writeFile(path.join(repo,'a'),base);git('add','a');git('commit','-m','lines');
 const selected=base.replace('line 2\n','selected\n');await writeFile(path.join(repo,'a'),selected);const patch=execFileSync('git',['-C',repo,'diff','--','a'],{encoding:'utf8'});
 const staged=base.replace('line 25\n','staged\n');await writeFile(path.join(repo,'a'),staged);git('add','a');await writeFile(path.join(repo,'a'),selected.replace('line 25\n','staged\n'));
 await edit({paths:[],patches:[{path:'a',patch}]});assert.equal(git('show','HEAD:a'),selected.trim());assert.equal(git('show',':a'),selected.replace('line 25\n','staged\n').trim());assert.equal(git('diff','--','a'),'');assert.match(git('diff','--cached'),/staged/);assert.doesNotMatch(git('diff','--cached'),/^[+-]selected/m);
}));
test('amend keeps author and parents; soft reset preserves bytes and recombines staged changes',()=>fixture(async({repo,git,edit})=>{
 const initial=git('rev-parse','HEAD');await writeFile(path.join(repo,'a'),'first\n');await edit({});const author=git('show','-s','--format=%an %ae %aI');
 await writeFile(path.join(repo,'a'),'amended\n');const amended=await edit({operation:'amend',message:'amended'});assert.equal(git('show','-s','--format=%P'),initial);assert.equal(git('show','-s','--format=%an %ae %aI'),author);assert.equal(git('rev-parse',amended.backupRef),amended.previousHead);
 await writeFile(path.join(repo,'b'),'staged\n');git('add','b');await writeFile(path.join(repo,'b'),'dirty\n');const index=await readFile(path.join(repo,'.git/index'));
 await edit({operation:'reset_soft',target:initial,paths:[],message:undefined});assert.deepEqual(await readFile(path.join(repo,'.git/index')),index);assert.equal(await readFile(path.join(repo,'b'),'utf8'),'dirty\n');
 await edit({source:'index',paths:['a','b'],message:'combined'});assert.equal(git('show','HEAD:a'),'amended');assert.equal(git('show','HEAD:b'),'staged');assert.equal(await readFile(path.join(repo,'b'),'utf8'),'dirty\n');assert.equal(git('rev-list','--count','HEAD'),'2');
}));
test('index overlap and foreign index lock preserve state; known remote history is rejected',()=>fixture(async({repo,git,edit})=>{
 await writeFile(path.join(repo,'a'),'staged\n');git('add','a');await writeFile(path.join(repo,'a'),'different\n');const head=git('rev-parse','HEAD'),index=await readFile(path.join(repo,'.git/index'));
 await assert.rejects(edit({}),/GIT_INDEX_OVERLAP/);assert.equal(git('rev-parse','HEAD'),head);assert.deepEqual(await readFile(path.join(repo,'.git/index')),index);
 await writeFile(path.join(repo,'.git/index.lock'),'foreign');await assert.rejects(edit({}),/GIT_INDEX_LOCK_BUSY/);assert.equal(await readFile(path.join(repo,'.git/index.lock'),'utf8'),'foreign');await rm(path.join(repo,'.git/index.lock'));
 git('update-ref','refs/remotes/origin/main',head);await assert.rejects(edit({operation:'amend',paths:[]}),/GIT_EDIT_PUBLISHED_HISTORY/);
}));
test('deletions, binary content and exact rename paths work without sweeping staging',()=>fixture(async({repo,git,edit})=>{
 await rm(path.join(repo,'a'));await writeFile(path.join(repo,'renamed'),Buffer.from([0,1,255,7]));await edit({paths:['a','renamed']});assert.equal(git('ls-tree','--name-only','HEAD'),'b\nrenamed');assert.deepEqual(execFileSync('git',['-C',repo,'show','HEAD:renamed']),Buffer.from([0,1,255,7]));
}));
test('hooks are honored and failed hooks never move HEAD or replace real index',()=>fixture(async({repo,git,edit})=>{
 await writeFile(path.join(repo,'a'),'changed\n');const head=git('rev-parse','HEAD'),index=await readFile(path.join(repo,'.git/index'));const hook=path.join(repo,'.git/hooks/pre-commit');await writeFile(hook,'#!/bin/sh\nexit 1\n');await chmod(hook,0o755);
 await assert.rejects(edit({}));assert.equal(git('rev-parse','HEAD'),head);assert.deepEqual(await readFile(path.join(repo,'.git/index')),index);
}));
test('bundle chained commits resolve predecessor HEAD, history is separate, and completed calls replay',()=>fixture(async({repo,workspace,git})=>{
 await recordGitIntent(workspace,'T','request','fixture',{source:'user_request',instruction:'Commit changes',actions:['commit']});const task=await loadTask(workspace,'T');
 const bounds={repo,expectedHead:git('rev-parse','HEAD'),message:'first',paths:['a'],patches:[],source:'worktree',strategy:'isolated'};
 const second={...bounds,expectedHead:'$commit:first',message:'second',paths:['b']};const ops=[{key:'first',kind:'commit',bounds},{key:'second',kind:'commit',bounds:second}];
 await assert.rejects(compileAuthorizationBundle(workspace,'T',[ops[1],ops[0]]),/predecessors/);
 const bundle=await compileAuthorizationBundle(workspace,'T',ops);assert.equal(bundle.status,'approved');
 const call=(key,request)=>executeBundleOperation(workspace,task,bundle.bundleId,key,'commit',request,(resolved,transactionKey,check)=>flexGitEdit({workspace,taskId:'T',repo,operation:'commit',expectedHead:resolved.expectedHead,message:resolved.message,paths:resolved.paths,patches:resolved.patches,source:resolved.source,transactionKey},check));
 await writeFile(path.join(repo,'a'),'first\n');await writeFile(path.join(repo,'b'),'second\n');const first=await call('first',bounds);const secondResult=await call('second',second);assert.equal(git('rev-parse','HEAD^'),first.commit);assert.equal((await call('second',second)).commit,secondResult.commit);
 const b=(await loadArtifact(workspace,bundle.bundleId)).payload;assert.equal((await resolveBundleBounds(workspace,'T',b,{expectedCommit:'$commit:second'})).expectedCommit,secondResult.commit);
 const history=await compileAuthorizationBundle(workspace,'T',[{key:'h',kind:'history',bounds:{repo,expectedHead:secondResult.commit,operation:'amend',message:'rename'}}]);assert.equal(history.status,'pending');
}));
test('killed process after branch CAS recovers its owned lock and exact transaction without duplicate commit',()=>fixture(async({root,repo,workspace,git,edit})=>{
 await writeFile(path.join(repo,'a'),'crash recovery\n');const expectedHead=git('rev-parse','HEAD'),transactionKey='crash';const proxy=path.join(root,'bin');await mkdir(proxy);const realGit=execFileSync('which',['git'],{encoding:'utf8'}).trim();
 await writeFile(path.join(proxy,'git'),`#!/bin/sh\n'${realGit}' "$@"\nresult=$?\ncase " $* " in *" update-ref -m orchestrator commit refs/heads/main "*) kill -KILL "$PPID";; esac\nexit "$result"\n`);await chmod(path.join(proxy,'git'),0o755);
 const input={workspace,taskId:'T',repo,operation:'commit',expectedHead,message:'change',paths:['a'],transactionKey};const module=new URL('../dist/git-flex.js',import.meta.url).href;
 const child=spawnSync(process.execPath,['--input-type=module','-e',`import {flexGitEdit} from ${JSON.stringify(module)};await flexGitEdit(${JSON.stringify(input)},async()=>{});`],{env:{...process.env,PATH:proxy+':'+process.env.PATH},timeout:15000,stdio:'ignore'});
 assert.equal(child.signal,'SIGKILL');assert.notEqual(git('rev-parse','HEAD'),expectedHead);
 const result=await edit({expectedHead,transactionKey});assert.equal(result.commit,git('rev-parse','HEAD'));assert.equal(git('rev-list','--count','HEAD'),'2');assert.equal(git('status','--porcelain'),'');assert.equal((await edit({expectedHead,transactionKey})).replayed,true);
}));
test('MCP facade performs granular commit and push with initial intent, without SDK or another confirmation',()=>fixture(async({root,repo,workspace,git})=>{
 const {pathToFileURL}=await import('node:url');const {launchMcp}=await import('./testing/mcp-client.mjs');
 const remote=path.join(root,'remote.git');execFileSync('git',['init','--bare','-q',remote]);git('remote','add','origin',remote);git('push','-u','origin','main');
 const server=path.join(root,'server.mjs');await writeFile(server,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};import {buildServer} from ${JSON.stringify(pathToFileURL(path.resolve('dist/index.js')).href)};serveStdio(()=>buildServer({surface:'supervisor',getClient:async()=>{throw Error('NO_SDK_ALLOWED')}}));`);
 const client=launchMcp(process.execPath,[server],{cwd:repo,env:{...process.env,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_SPRINTS_ROOT:root,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(root,'diagnostics')}});
 try{
  await client.initialize();let opened=await client.call('work_begin',{client:'fixture',repo,objectiveKey:'git-granular',title:'Git granular',goal:'Commit and push prepared work',acceptanceCriteria:['Selected changes reach the disposable remote and unrelated staging is preserved'],gitAuthorization:{source:'user_request',instruction:'Commit and push at the end',actions:['commit','push']}});
  assert.ok(opened.workContext,JSON.stringify(opened));
  const call=(action,parameters={})=>client.call('work_git',{...opened.workContext,action,parameters});
  const bounds={repo,expectedHead:git('rev-parse','HEAD'),message:'facade change',paths:['a'],patches:[],strategy:'isolated',source:'worktree'};
  const push={repo,remote:'origin',branch:'main',expectedCommit:'$commit:c',tags:[],fetchFirst:true,allowCreateBranch:false};
  await writeFile(path.join(repo,'a'),'facade\n');await writeFile(path.join(repo,'b'),'unrelated staged\n');git('add','b');
  const noOperations=await call('bundle');assert.equal(noOperations.reason,'work_arguments_required');assert.ok(noOperations.inputTemplate.operations[0].key);assert.ok(Buffer.byteLength(JSON.stringify(noOperations))<6000);
  const wrongKey=await call('bundle',{operations:[{operationKey:'c',kind:'commit',bounds}]});assert.equal(wrongKey.reason,'work_arguments_invalid');assert.ok(wrongKey.issues.some(i=>i.path.join('.')==='parameters.operations.0.key'),JSON.stringify(wrongKey));assert.equal(wrongKey.next.stop,true);assert.ok(Buffer.byteLength(JSON.stringify(wrongKey))<6000);assert.equal(git('rev-parse','HEAD'),bounds.expectedHead);
  for(const parameters of [{kind:'commit',bounds},{operations:[]},{operations:[{key:'c',kind:'wrong',bounds}]},{operations:[{key:'c',kind:'commit',bounds:{...bounds,paths:'not an array',message:'x'.repeat(20000)}}]}]){
    const repair=await call('bundle',parameters);assert.equal(repair.blocked,true);assert.ok(repair.issues.length);assert.ok(Buffer.byteLength(JSON.stringify(repair))<6000);assert.equal(git('rev-parse','HEAD'),bounds.expectedHead);
  }
  const bundle=await call('bundle',{operations:[{key:'c',kind:'commit',bounds},{key:'p',kind:'push',bounds:push}]});assert.equal(bundle.status,'approved',JSON.stringify(bundle));
  await writeFile(path.join(repo,'.git/index.lock'),'foreign');const blocked=await call('commit_changes',{...bounds,bundleId:bundle.bundleId,operationKey:'c'});assert.equal(blocked.reason,'git_state_conflict');await rm(path.join(repo,'.git/index.lock'));
  const result=await call('commit_changes',{...bounds,bundleId:bundle.bundleId,operationKey:'c'});assert.equal(result.verified,true,JSON.stringify(result));assert.equal(git('show',':b'),'unrelated staged');
  const pushed=await call('push',{...push,expectedCommit:result.commit,bundleId:bundle.bundleId,operationKey:'p'});assert.ok(!pushed.blocked,JSON.stringify(pushed));assert.equal(execFileSync('git',['--git-dir',remote,'rev-parse','refs/heads/main'],{encoding:'utf8'}).trim(),result.commit);
  const replay=await call('commit_changes',{...bounds,bundleId:bundle.bundleId,operationKey:'c'});assert.equal(replay.replayed,true);
  await writeFile(path.join(repo,'a'),'local followup\n');git('commit','--only','-m','local followup','--','a');
  opened=await client.call('work_begin',{client:'fixture',repo,resumeTaskId:opened.taskId,gitAuthorization:{source:'user_request',instruction:'Amend then undo the local commit preserving changes',actions:['history']}});assert.ok(opened.workContext);
  await writeFile(path.join(repo,'a'),'amended through facade\n');const amend={repo,operation:'amend',expectedHead:git('rev-parse','HEAD'),message:'amended',paths:['a'],patches:[],source:'worktree'};
  const ab=await call('bundle',{operations:[{key:'h',kind:'history',bounds:amend}]});assert.equal(ab.status,'approved',JSON.stringify(ab));
  const ar=await call('history',{...amend,bundleId:ab.bundleId,operationKey:'h'});assert.equal(ar.verified,true,JSON.stringify(ar));assert.equal(git('show','HEAD:a'),'amended through facade');
  const index=await readFile(path.join(repo,'.git/index'));const reset={repo,operation:'reset_soft',expectedHead:ar.commit,target:result.commit,paths:[],patches:[],source:'index'};const rb=await call('bundle',{operations:[{key:'r',kind:'history',bounds:reset}]});assert.equal(rb.status,'approved');
  const rr=await call('history',{...reset,bundleId:rb.bundleId,operationKey:'r'});assert.equal(rr.verified,true,JSON.stringify(rr));assert.equal(git('rev-parse','HEAD'),result.commit);assert.deepEqual(await readFile(path.join(repo,'.git/index')),index);
 }finally{await client.close();}
}));
test('linked worktrees share the transaction lock, and inherited Git paths cannot redirect edits',()=>fixture(async({root,repo,workspace,git})=>{
 const {withStateLock}=await import('../dist/state-lock.js');const linked=path.join(root,'linked');git('worktree','add','-b','other',linked);await createTask({workspace,repo:linked,title:'Linked',goal:'test',id:'L'});await writeFile(path.join(linked,'a'),'linked\n');
 const input={workspace,taskId:'L',repo:linked,operation:'commit',expectedHead:git('rev-parse','HEAD'),message:'linked change',paths:['a'],transactionKey:'linked'};
 await withStateLock(path.join(repo,'.git'),'git-flex',async()=>{await assert.rejects(flexGitEdit(input,async()=>{}),/TASK_OPERATION_IN_PROGRESS/);});
 const saved={GIT_DIR:process.env.GIT_DIR,GIT_WORK_TREE:process.env.GIT_WORK_TREE,GIT_INDEX_FILE:process.env.GIT_INDEX_FILE};
 try{process.env.GIT_DIR=path.join(repo,'.git');process.env.GIT_WORK_TREE=repo;process.env.GIT_INDEX_FILE=path.join(root,'foreign-index');await flexGitEdit(input,async()=>{});}
 finally{for(const [k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
 assert.equal(git('show','HEAD:a'),'one');assert.equal(execFileSync('git',['-C',linked,'show','HEAD:a'],{encoding:'utf8'}).trim(),'linked');
}));
