import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {ensureSprint,createTask,loadTask,updateTask} from '../dist/state.js';
import {loadArtifact,updateCheckpoint} from '../dist/artifacts.js';
import {recordGitIntent} from '../dist/git-intent.js';
import {affirmativeBundleReply,compileAuthorizationBundle,confirmAuthorizationBundle,consumeBundleOperation} from '../dist/authorization.js';
import {prepareScopedCommit,commitScoped} from '../dist/gitops.js';
async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'orch-git-intent-'));try{
 const repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);const git=(...a)=>execFileSync('git',['-C',repo,...a],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');await writeFile(path.join(repo,'a'),'one\n');git('add','a');git('commit','-m','initial');git('remote','add','origin',path.join(root,'remote.git'));
 await ensureSprint({workspace});const task=await createTask({workspace,repo,title:'Git',goal:'test',id:'T'});
 const bounds={repo,expectedHead:git('rev-parse','HEAD'),message:'change',paths:['a'],patches:[]};const op={key:'c',kind:'commit',bounds};
 await fn({root,repo,workspace,git,task,bounds,op});
 }finally{await rm(root,{recursive:true,force:true});}}
test('natural confirmation accepts the reported typo and rejects negative, conditional and narrower replies',()=>{
 for(const answer of ['confirmoconfirmo que hagas el commit','Sí, autorizar.','I confirm']){
  assert.equal(affirmativeBundleReply(answer,['commit']),true,answer);
 }
 for(const answer of ['no confirmo','yes but do not push','sí, si funciona','"sí" es un ejemplo','maybe','confirmo el commit pero no push'])assert.equal(affirmativeBundleReply(answer,['commit','push']),false,answer);
 assert.equal(affirmativeBundleReply('confirmo que hagas el commit',['commit','push']),false);
});
test('invalid replies remain pending and reasons distinguish expiry and missing new reply',()=>fixture(async({workspace,op})=>{
 const b=await compileAuthorizationBundle(workspace,'T',[op]);
 await assert.rejects(confirmAuthorizationBundle(workspace,b.bundleId,'sí',false),e=>e.reason==='bundle_reply_required');
 await assert.rejects(confirmAuthorizationBundle(workspace,b.bundleId,'no',true),e=>e.reason==='bundle_reply_not_understood');
 assert.equal((await loadArtifact(workspace,b.bundleId)).payload.status,'pending');
 assert.equal((await confirmAuthorizationBundle(workspace,b.bundleId,'confirmoconfirmo que hagas el commit',true)).status,'approved');
 assert.equal((await confirmAuthorizationBundle(workspace,b.bundleId,'sí',true)).alreadyApproved,true);
 const a=await loadArtifact(workspace,b.bundleId);await updateCheckpoint(workspace,b.bundleId,{...a.payload,expiresAt:'2000-01-01T00:00:00Z'});
 await assert.rejects(confirmAuthorizationBundle(workspace,b.bundleId,'sí',true),e=>e.reason==='bundle_expired');
}));
test('initial authorization covers exact task Git including after finalization, revocation survives a new bundle',()=>fixture(async({workspace,repo,task,op,bounds})=>{
 const input={source:'user_request',instruction:'Haz commit y push al final',actions:['commit','push']};
 const grant=await recordGitIntent(workspace,'T','server-request','fixture',input);
 assert.equal(grant.source,'supervisor_attested_user_request');
 await updateTask({workspace,id:'T',status:'completed'});
 const b=await compileAuthorizationBundle(workspace,'T',[op]);assert.equal(b.status,'approved');assert.equal(b.grantId,grant.grantId);
 await recordGitIntent(workspace,'T','new-request','fixture',{...input,actions:[],instruction:'No hagas commit ni push'});
 await assert.rejects(consumeBundleOperation(workspace,task,b.bundleId,'c','commit',bounds),e=>e.reason==='bundle_grant_inactive');
 assert.equal((await compileAuthorizationBundle(workspace,'T',[op])).status,'pending');
}));
test('changed remote, branch or requirements do not inherit authorization',()=>fixture(async({workspace,repo,git,op})=>{
 await recordGitIntent(workspace,'T','r','fixture',{source:'user_request',instruction:'Commit and push',actions:['commit','push']});
 const push={key:'p',kind:'push',bounds:{repo,remote:'origin',branch:'other',expectedCommit:git('rev-parse','HEAD')}};
 assert.equal((await compileAuthorizationBundle(workspace,'T',[push])).status,'pending');
 git('remote','set-url','origin','/different/destination');push.bounds.branch='main';
 assert.equal((await compileAuthorizationBundle(workspace,'T',[push])).status,'pending');
 await updateTask({workspace,id:'T',goal:'Changed goal',requirementRevisionSummary:'new contract'});
 assert.equal((await compileAuthorizationBundle(workspace,'T',[op])).status,'pending');
}));
test('only one concurrent bundle reservation wins; revoked authority blocks a prepared commit',()=>fixture(async({workspace,repo,task,op,bounds,git})=>{
 await recordGitIntent(workspace,'T','r','fixture',{source:'user_request',instruction:'Commit',actions:['commit']});
 const b=await compileAuthorizationBundle(workspace,'T',[op]);
 const results=await Promise.allSettled([consumeBundleOperation(workspace,task,b.bundleId,'c','commit',bounds),consumeBundleOperation(workspace,task,b.bundleId,'c','commit',bounds)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 await writeFile(path.join(repo,'a'),'two\n');
 const prep=await prepareScopedCommit({workspace,taskId:'T',...bounds,bundleId:b.bundleId});
 await recordGitIntent(workspace,'T','r2','fixture',{source:'user_request',instruction:'Do not commit',actions:[]});
 await assert.rejects(commitScoped({workspace,taskId:'T',repo,prepareId:prep.prepareId}),e=>e.reason==='bundle_grant_inactive');
 assert.equal(git('rev-parse','HEAD'),bounds.expectedHead);assert.match(git('diff','--cached'),/two/);
}));
