import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,lstat,symlink} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {ensureShadow,loadShadow} from '../dist/shadow.js';
import {previewShadowCleanup,quarantineShadows,restoreShadow,purgeShadow,assertNoShadowMaintenance} from '../dist/shadow-cleanup.js';
import {processIdentity} from '../dist/worker-lifecycle.js';
import {EXCLUSIVE_ATTESTATION} from '../dist/worker-maintenance.js';
import {saveArtifact} from '../dist/artifacts.js';
import {registerSupervisorFacade} from '../dist/supervisor-facade.js';
const quiet=async()=>({processes:[],uncertain:[]});
const git=(repo,...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
async function fixture(fn){
 const base=await mkdtemp(path.join(os.tmpdir(),'orch-shadow-life-'));
 try{
  const repo=path.join(base,'repo'),workspace=path.join(base,'workspace');await mkdir(repo);await mkdir(workspace);
  git(repo,'init','-q');await writeFile(path.join(repo,'a.txt'),'original\n');await writeFile(path.join(repo,'.gitignore'),'ignored/\n');git(repo,'add','.');git(repo,'-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','baseline');
  const shadow=await ensureShadow(workspace,repo,'T','session','scout',1),root=path.join(workspace,'.orchestrator');
  await mkdir(path.join(root,'tasks'),{recursive:true});
  const task={id:'T',repo,status:'completed',updatedAt:'2020-01-01T00:00:00.000Z',workerSessions:['session'],requirementVersion:1};
  const worker={sessionId:'session',taskId:'T',status:'completed',updatedAt:task.updatedAt,ownerProcess:{...processIdentity(),pid:99999999,startTicks:'1'}};
  const taskFile=path.join(root,'tasks','T.json'),workerFile=path.join(root,'workers.json');
  const json=(file,data)=>writeFile(file,JSON.stringify(data));await json(taskFile,task);await json(workerFile,{workers:[worker]});
  const id=createHash('sha256').update('session').digest('hex'),journal=path.join(root,'shadows',id,'lifecycle.json');
  const input={workspace,id,attestation:EXCLUSIVE_ATTESTATION};
  const plan=()=>previewShadowCleanup(workspace,{olderThanDays:7,cutoff:'2021-01-01T00:00:00.000Z'});
  const apply=async()=>{const p=await plan();return quarantineShadows({...input,...p},quiet);};
  await fn({repo,workspace,root,shadow,task,worker,taskFile,workerFile,json,id,journal,input,plan,apply});
 }finally{await rm(base,{recursive:true,force:true});}
}
test('preview preserves active/unknown owners, ignored content, unmerged edits and current candidate',()=>fixture(async f=>{
 assert.equal((await f.plan()).summary.eligible,1);
 await f.json(f.workerFile,{workers:[{...f.worker,ownerProcess:processIdentity()}]});assert((await f.plan()).rows[0].reasons.includes('owner_not_proven_exited'));
 await f.json(f.workerFile,{workers:[{...f.worker,ownerProcess:undefined}]});assert.equal((await f.plan()).summary.eligible,0);
 await f.json(f.workerFile,{workers:[f.worker]});await f.json(f.taskFile,{...f.task,status:'active'});assert.equal((await f.plan()).summary.eligible,0);await f.json(f.taskFile,f.task);
 await writeFile(path.join(f.shadow.root,'a.txt'),'recover me');assert((await f.plan()).rows[0].reasons.includes('unmerged_or_post_publication_source_changes'));await writeFile(path.join(f.shadow.root,'a.txt'),'original\n');
 await mkdir(path.join(f.shadow.root,'ignored'));await writeFile(path.join(f.shadow.root,'ignored','unknown-data'),'preserve');assert((await f.plan()).rows[0].reasons.includes('ignored_content_requires_preservation'));await rm(path.join(f.shadow.root,'ignored'),{recursive:true});
 await saveArtifact(f.workspace,'SHADOW_PATCH',{root:f.shadow.root},{taskId:'T',requirementVersion:1});assert((await f.plan()).rows[0].reasons.includes('current_candidate_or_proof_pinned'));
}));
test('quarantine requires quiescence and exact plan, preserves evidence, blocks reuse and restores bytes',()=>fixture(async f=>{
 const p=await f.plan(),args={...f.input,...p};
 await assert.rejects(quarantineShadows({...args,attestation:''},quiet),/ATTESTATION/);
 await assert.rejects(quarantineShadows(args,async()=>({processes:[{pid:1}],uncertain:[]})),/NOT_QUIESCENT/);
 await writeFile(path.join(f.shadow.root,'a.txt'),'changed');await assert.rejects(quarantineShadows(args,quiet),/PLAN_CHANGED/);await writeFile(path.join(f.shadow.root,'a.txt'),'original\n');
 const authority=await readFile(path.join(path.dirname(f.shadow.root),'authority.json'),'utf8');
 const retired=await f.apply();assert.equal(retired.retired.length,1);assert.equal(retired.reclaimedBytes,0);
 await assert.rejects(loadShadow(f.workspace,'session'),/SHADOW_RETIRED/);
 await assert.rejects(ensureShadow(f.workspace,f.repo,'T','session','scout',1),/SHADOW_RETIRED/);
 assert.equal(await readFile(path.join(path.dirname(f.shadow.root),'authority.json'),'utf8'),authority);
 await assert.rejects(purgeShadow({...f.input,recoveryDays:1},quiet),/WINDOW_ACTIVE/);
 await restoreShadow(f.input,quiet);assert.equal(await readFile(path.join(f.shadow.root,'a.txt'),'utf8'),'original\n');assert.equal((await f.plan()).summary.eligible,1);
}));
test('purge detects post-quarantine files and recovers partial deletion without deleting new work',()=>fixture(async f=>{
 await f.apply();const entry=JSON.parse(await readFile(f.journal,'utf8'));entry.quarantinedAt='2020-01-01T00:00:00.000Z';await f.json(f.journal,entry);
 await writeFile(path.join(entry.quarantineTree,'new-work'),'keep');await assert.rejects(purgeShadow({...f.input,recoveryDays:7},quiet),/CONTENT_CHANGED/);await rm(path.join(entry.quarantineTree,'new-work'));
 await f.json(f.journal,{...entry,status:'purging'});await rm(path.join(entry.quarantineTree,'a.txt'));
 assert.equal((await purgeShadow({...f.input,recoveryDays:7},quiet)).status,'purged');assert.equal((await purgeShadow({...f.input,recoveryDays:7},quiet)).reused,true);
 await assert.rejects(loadShadow(f.workspace,'session'),/SHADOW_RETIRED/);
}));
test('restore recovers interrupted rename and refuses collisions or path aliases',()=>fixture(async f=>{
 await f.apply();const entry=JSON.parse(await readFile(f.journal,'utf8'));await f.json(f.journal,{...entry,status:'quarantining'});
 await mkdir(f.shadow.root);await assert.rejects(restoreShadow(f.input,quiet),/LOCATION_AMBIGUOUS/);await rm(f.shadow.root,{recursive:true});
 await restoreShadow(f.input,quiet);await f.json(f.journal,{...entry,status:'restoring'});await restoreShadow(f.input,quiet);
 await f.json(f.journal,{...entry,status:'quarantined',quarantineTree:'/wrong'});await assert.rejects(restoreShadow(f.input,quiet),/IDENTITY_INVALID/);
}));
test('creation failure cleans only its new partial tree; pre-existing unknown tree is preserved',()=>fixture(async f=>{
 const id=createHash('sha256').update('failed').digest('hex'),tree=path.join(f.root,'shadows',id,'tree');
 await assert.rejects(ensureShadow(f.workspace,f.repo,'T','failed','scout',1,{root:f.repo,artifactId:'ART-missing'}));await assert.rejects(lstat(tree),/ENOENT/);
 await mkdir(tree,{recursive:true});await writeFile(path.join(tree,'recover'),'valuable');
 await assert.rejects(ensureShadow(f.workspace,f.repo,'T','failed','scout',1),/CREATION_RECOVERY_REQUIRED/);assert.equal(await readFile(path.join(tree,'recover'),'utf8'),'valuable');
}));
test('maintenance barrier and public cleanup tool are non-mutating; unknown mode rejected',()=>fixture(async f=>{
 const handlers=new Map();registerSupervisorFacade((name,config,handler)=>handlers.set(name,{config,handler}),async()=>{throw Error('no dispatch');});
 const {config,handler}=handlers.get('work_cleanup');assert(!config.inputSchema.safeParse({workspace:f.workspace,mode:'apply'}).success);
 const response=JSON.parse((await handler(config.inputSchema.parse({workspace:f.workspace}),{})).content[0].text);assert.equal(response.summary.eligible,1);assert.equal(response.reclaimableBytes,null);
 await f.json(path.join(f.root,'shadow-maintenance.json'),{owner:processIdentity()});await assert.rejects(assertNoShadowMaintenance(f.workspace),/MAINTENANCE_ACTIVE/);await assert.rejects(loadShadow(f.workspace,"session"),/MAINTENANCE_ACTIVE/);
 await assert.rejects(handler(config.inputSchema.parse({workspace:f.workspace}),{}),/MAINTENANCE_ACTIVE/);
}));
test('detached commits are recoverable even when branch still points to baseline',()=>fixture(async f=>{
 git(f.shadow.root,'checkout','--detach','-q');git(f.shadow.root,'-c','user.name=Test','-c','user.email=test@localhost','commit','--allow-empty','-qm','recoverable');
 assert((await f.plan()).rows[0].reasons.includes('additional_git_history'));
}));

test('purge rechecks durable task changes and crash after complete deletion',()=>fixture(async f=>{
 await f.apply();const entry=JSON.parse(await readFile(f.journal,'utf8'));entry.quarantinedAt='2020-01-01T00:00:00.000Z';await f.json(f.journal,entry);
 await f.json(f.taskFile,{...f.task,requirementVersion:2});await assert.rejects(purgeShadow({...f.input,recoveryDays:7},quiet),/REFERENCES_CHANGED/);await f.json(f.taskFile,f.task);
 await f.json(f.journal,{...entry,status:'purging'});await rm(entry.quarantineTree,{recursive:true});assert.equal((await purgeShadow({...f.input,recoveryDays:7},quiet)).status,'purged');
}));
test('symlink substitution never deletes its target',()=>fixture(async f=>{
 await f.apply();const entry=JSON.parse(await readFile(f.journal,'utf8'));entry.quarantinedAt='2020-01-01T00:00:00.000Z';await f.json(f.journal,entry);
 await rm(entry.quarantineTree,{recursive:true});await symlink(f.repo,entry.quarantineTree);await assert.rejects(purgeShadow({...f.input,recoveryDays:7},quiet),/PATH_ALIAS/);assert.equal(await readFile(path.join(f.repo,'a.txt'),'utf8'),'original\n');
}));
