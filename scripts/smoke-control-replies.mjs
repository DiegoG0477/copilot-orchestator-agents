import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {cheapRoutingPolicy} from '../dist/cheap-routing.js';
import {projectSupervisorControlReply,SUPERVISOR_CONTROL_REPLY_MAX,facadeCandidateNext,facadeWorkerOutputRepair} from '../dist/supervisor-facade.js';
import {saveArtifact,loadArtifact,listArtifactMetadata,listCheckpoints,latestArtifact} from '../dist/artifacts.js';
import {launchMcp} from './testing/mcp-client.mjs';
const config={modelPreset:'standard_pro_plus',profiles:{cheap:{model:'gemini-3.8-flash',maxAiCredits:30,targetAiCredits:12}},cheapVariants:{bounded:{model:'mai-code-1.1-flash'},coupled:{model:'gemini-3.8-flash'}},discovery:{catalog:[{id:'gemini-3.8-flash'},{id:'mai-code-1.1-flash'}]}};
const assurance={explicitContract:true,semanticCompletenessGuaranteed:false,evidence:'Criteria coverage is model assessed; inspect concrete tests and evidence.'};
test('resume candidate routing retains current control gates and claim errors do not manufacture ownership failures',()=>{
 const task={status:'active'},candidate={localApplied:true,validationReady:false,candidateProofReady:false};
 assert.equal(facadeCandidateNext(task,candidate).tool,'work_validate');
 assert.equal(facadeCandidateNext(task,{...candidate,validationRepair:{next:{tool:'work_implement',parameters:{fix:'exact'}}}}).tool,'work_implement');
 assert.equal(facadeCandidateNext(task,{...candidate,validationBlocker:{classification:'infrastructure',retriable:false}}).reason,'validation_infrastructure_blocked');
 assert.equal(facadeCandidateNext(task,{...candidate,validationReady:true,publishReady:true}).tool,'work_publish');
 assert.equal(facadeCandidateNext({status:'completed'},{...candidate,validationReady:true,publishReady:true}),null);
 const repair=facadeWorkerOutputRepair('work_implement','COMPLETION_CLAIM_GUARD: named command requires its own fresh result');assert.equal(repair.failureClass,'completion_claim');assert.equal(repair.next.noAutomaticRetry,true);
});
test('real danger plus Git regression preserves complete authority, mode, stop and unknown fields',async()=>{
 const value=JSON.parse(await readFile(new URL('./testing/control-danger-fixture.json',import.meta.url),'utf8'));
 const brief=projectSupervisorControlReply(value,value.workspace,'ART-'+ '1'.repeat(24));
 assert(!brief.blocked,JSON.stringify(brief));assert(JSON.stringify(brief).length<=SUPERVISOR_CONTROL_REPLY_MAX);
 assert.deepEqual(brief.workContext,value.workContext);assert.deepEqual(brief.appMode,value.appMode);
 assert.equal(brief.gitAuthorization.status,value.gitAuthorization.status);assert.deepEqual(brief.gitAuthorization.actions,value.gitAuthorization.actions);
 for(const name of ['investigate','implement','validate','decide'])for(const key of ['tool','required','optional'])assert.deepEqual(brief.next[name][key],value.next[name][key]);
 assert.equal(brief.controlProse.version,1);assert.match(brief.next.investigate.instruction,/materially insufficient evidence/);assert.match(brief.next.decide.actions.resolve,/actual new user reply/);
 const longActivation={...value,appMode:{...value.appMode,instruction:'Explicitly activate orch-danger for the local fixture. '+ 'Original activation provenance. '.repeat(600)}};
 const summarized=projectSupervisorControlReply(longActivation,value.workspace,'ART-'+ '5'.repeat(24));
 assert(!summarized.blocked,JSON.stringify(summarized));assert(JSON.stringify(summarized).length<=SUPERVISOR_CONTROL_REPLY_MAX);assert.equal(summarized.appMode.summary,true);assert.equal(summarized.appMode.detailSection,'appMode');assert.equal(summarized.appMode.instruction,undefined);
 for(const [key,entry]of Object.entries(value.appMode).filter(([k])=>k!=='instruction'))assert.deepEqual(summarized.appMode[key],entry);
 assert.equal(longActivation.appMode.instruction.length>10000,true);assert.deepEqual(summarized.workContext,value.workContext);
 const unknown={...value,next:{...value.next,stop:true,noAutomaticRetry:true,unrecognized:{permission:'must not be omitted'}},appMode:{...value.appMode,unrecognizedConstraint:'explicitly deny unrelated shell commands'}};
 const stop=projectSupervisorControlReply(unknown,value.workspace,'ART-'+ '2'.repeat(24));
 if(stop.blocked){assert.equal(stop.reason,'work_control_reply_too_large');assert.deepEqual(stop.next,{stop:true,noAutomaticRetry:true});}
 else{assert.equal(stop.next.stop,true);assert.equal(stop.next.noAutomaticRetry,true);assert.deepEqual(stop.next.unrecognized,unknown.next.unrecognized);assert.deepEqual(stop.appMode,unknown.appMode);}
 const changed={...value,next:{...value.next,investigate:{...value.next.investigate,instruction:'New governing condition '+ 'do not call workers. '.repeat(250)}}};
 assert.equal(projectSupervisorControlReply(changed,value.workspace,'ART-'+ '3'.repeat(24)).reason,'work_control_reply_too_large');
});
test('large resume keeps exact authority, candidate gates and policy selection inline after wrapper assurance',()=>{
 const workspace='/home/fixture/ai-sprints/repo-main-eeb1ae9d',workContext={workspace,client:'antigravity',requestId:'facade-msg-87ec4897-948e-401d-b2e1-8d70167b39e9',taskId:'TASK-001'};
 const candidate={candidateId:'ART-'+'1'.repeat(24),sessionId:'worker-2b3b3cf8-3c28-4613-aa90-c1fd9c4d46dd',fingerprint:'8'.repeat(64),candidateProofReady:false,finalCoverageReady:false,validationReady:false,publishReady:false,finalized:false,localApplied:true,published:false,shadowValidationId:null,finalValidationPackId:null,authoritativeCriteriaCount:2,authoritativeRequirementCount:0,finalValidationFreshness:{ready:false,reason:'validation_timestamp_missing',message:'Final validation has no valid creation timestamp.'},changedFiles:Array.from({length:100},(_,i)=>'src/module-'+i+'.py')};
 const value={workspace,taskId:workContext.taskId,workContext,objectiveKey:'python-state-contract',repo:'/home/fixture/.cache/copilot-orchestrator/benchmarks/orch-matrix/case/repo',created:false,resumed:true,status:'active',requirementVersion:1,requestIdSource:'server_generated',requestIdRebased:false,next:{status:{tool:'work_status'},validate:{tool:'work_validate',required:['instruction'],optional:['mode','parameters']},publish:{tool:'work_publish'}},appMode:{mode:'standard'},acceptanceAssurance:assurance,cheapRoutingPolicy:cheapRoutingPolicy(config),candidate,goal:'Long input context '.repeat(1000)};
 assert(JSON.stringify(value).length>6000);
 const brief=projectSupervisorControlReply(value,workspace,'ART-'+'2'.repeat(24));
 assert(!brief.blocked,JSON.stringify(brief));assert(JSON.stringify(brief).length<=SUPERVISOR_CONTROL_REPLY_MAX);
 assert.deepEqual(brief.workContext,workContext);assert.deepEqual(brief.next,value.next);assert.deepEqual(brief.acceptanceAssurance,assurance);
 assert.equal(brief.requestIdSource,value.requestIdSource);assert.equal(brief.resumed,true);
 for(const key of ['candidateId','fingerprint','candidateProofReady','finalCoverageReady','publishReady','finalized','localApplied'])assert.equal(brief.candidate[key],candidate[key]);
 assert.equal(brief.details.taskId,workContext.taskId);assert.equal(brief.cheapRoutingPolicy.defaultModel,config.profiles.cheap.model);assert.deepEqual(brief.cheapRoutingPolicy.variants,value.cheapRoutingPolicy.variants);
 assert.equal(brief.cheapRoutingPolicy.summary,true);assert.equal(brief.cheapRoutingPolicy.detailSection,'cheapRoutingPolicy');assert.equal(brief.candidate.detailSection,'candidate');
 const impossible=projectSupervisorControlReply({...value,workContext:{...workContext,requestId:'facade-msg-'+ 'a'.repeat(4000)}},workspace,'ART-'+'3'.repeat(24));
 assert.equal(impossible.reason,'work_control_reply_too_large');assert.deepEqual(impossible.next,{stop:true,noAutomaticRetry:true});assert.equal(impossible.workContext,undefined);
 const hugeIdentity=projectSupervisorControlReply({...value,workspace:'x'.repeat(4000),taskId:'t'.repeat(4000)},'x'.repeat(4000),'ART-'+'4'.repeat(24));assert.equal(hugeIdentity.reason,'work_control_reply_too_large');assert(JSON.stringify(hugeIdentity).length<=SUPERVISOR_CONTROL_REPLY_MAX);
});
test('stdio runtime and large resume remain readable with no SDK; full details are exact and old/missing authority stays rejected',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-control-')),repo=path.join(root,'repo'),workspace=path.join(root,'state');await mkdir(repo);
 execFileSync('git',['init','-q',repo]);execFileSync('git',['-C',repo,'-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','--allow-empty','-qm','fixture']);
 const models=path.join(root,'models.json');await writeFile(models,JSON.stringify(config));
 const server=path.join(root,'server.mjs');await writeFile(server,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};import {buildServer} from ${JSON.stringify(pathToFileURL(path.resolve('dist/index.js')).href)};serveStdio(()=>buildServer({surface:'supervisor',getClient:async()=>{throw Error('NO_SDK_ALLOWED')}}));`);
 const client=launchMcp(process.execPath,[server],{cwd:repo,env:{...process.env,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_SPRINTS_ROOT:root,ORCHESTRATOR_MODELS_CONFIG:models,ORCHESTRATOR_DIAGNOSTICS_DIR:path.join(root,'logs')}});
 const checkSize=name=>{const entry=client.trace.findLast(t=>t.params?.name===name);assert(entry.result.result.content[0].text.length<=SUPERVISOR_CONTROL_REPLY_MAX);};
 const readSection=async(reply,section)=>{const {tool,...args}=reply.details;let content='',offset=0;do{const page=await client.call(tool,{...args,section,offset});assert(!page.blocked,JSON.stringify(page));content+=page.content;if(page.nextOffset===null)break;offset=page.nextOffset;}while(true);return JSON.parse(content);};
 try{
  await client.initialize();
  const runtime=await client.call('work_usage',{kind:'runtime'});checkSize('work_usage');assert(runtime.truncated);assert.equal(runtime.cheapRoutingPolicy.variants.bounded.available,true);
  assert.deepEqual(await readSection(runtime,'cheapRoutingPolicy'),cheapRoutingPolicy(config));
  const opened=await client.call('work_begin',{client:'antigravity',repo,objectiveKey:'bounded-resume',title:'Control transport fixture',goal:'Large input '.repeat(1000),acceptanceCriteria:['Check exact candidate']});checkSize('work_begin');assert(opened.workContext);assert.deepEqual(opened.acceptanceAssurance,assurance);
  const patch=await saveArtifact(opened.workspace,'SHADOW_PATCH',{sessionId:'worker-transport-fixture',fingerprint:'a'.repeat(64),changedFiles:Array.from({length:100},(_,i)=>'src/module-'+i+'.py')},{taskId:opened.taskId,requirementVersion:1});
  const resumed=await client.call('work_begin',{client:'antigravity',resumeTaskId:opened.taskId,repo,requestId:opened.workContext.requestId});checkSize('work_begin');assert(!resumed.blocked,JSON.stringify(resumed));assert.equal(resumed.resumed,true);assert.equal(resumed.requestIdRebased,true);assert.notEqual(resumed.workContext.requestId,opened.workContext.requestId);assert.equal(resumed.candidate.candidateId,patch.artifactId);assert.equal(resumed.candidate.publishReady,false);
  const original=await loadArtifact(resumed.workspace,resumed.resultArtifactId);assert.deepEqual(original.payload.workContext,resumed.workContext);assert.deepEqual(original.payload.acceptanceAssurance,resumed.acceptanceAssurance);
  assert.deepEqual(await readSection(resumed,'candidate'),original.payload.candidate);
  assert.deepEqual(await readSection(resumed,'cheapRoutingPolicy'),cheapRoutingPolicy(config));
  const good=await client.call('work_git',{...resumed.workContext,action:'status',parameters:{repo}});assert(!good.blocked,JSON.stringify(good));
  const stale=await client.call('work_git',{...opened.workContext,action:'status',parameters:{repo}});assert.equal(stale.reason,'work_context_invalid');
  const missing=await client.call('work_validate',{workspace:resumed.workspace,client:'antigravity',taskId:resumed.taskId,instruction:'Do not execute without authority'});assert.equal(missing.reason,'work_context_required');assert(missing.missing.includes('requestId'));
  const wrongClient=await client.call('work_git',{...resumed.workContext,client:'codex',action:'status',parameters:{repo}});assert.equal(wrongClient.reason,'work_context_invalid');
  const longAuthorized=await client.call('work_begin',{client:'antigravity',repo,resumeTaskId:opened.taskId,gitAuthorization:{source:'user_request',instruction:'Commit the scoped fixture after checking it. '+ 'Long user context. '.repeat(800),actions:['commit']}});checkSize('work_begin');assert(!longAuthorized.blocked,JSON.stringify(longAuthorized));assert(longAuthorized.workContext);assert.equal(longAuthorized.gitAuthorization.status,'active');assert.deepEqual(longAuthorized.gitAuthorization.actions,['commit']);assert.equal(longAuthorized.gitAuthorization.summary,true);
  const fullGrant=await readSection(longAuthorized,'gitAuthorization');assert.equal(fullGrant.grantId,longAuthorized.gitAuthorization.grantId);assert(fullGrant.instruction.length>10000);
  const remote=path.join(root,'local-remote.git');execFileSync('git',['init','--bare','-q',remote]);execFileSync('git',['-C',repo,'remote','add','origin',remote]);
  const danger=await client.call('work_begin',{client:'codex',repo,objectiveKey:'danger-with-git-grant',title:'Danger and granular Git',goal:'Perform exact local Git operations. '+ 'Input context '.repeat(800),acceptanceCriteria:['Preserve unrelated staging'],appMode:'dangerously-skip-permissions',modeInstruction:'Invoco orch-danger para este benchmark local de commit, amend y reset-soft.',gitAuthorization:{source:'user_request',instruction:'Autorizo commit, history y push para este repositorio local.',actions:['commit','history','push'],remote:'origin',branch:execFileSync('git',['-C',repo,'branch','--show-current'],{encoding:'utf8'}).trim()}});
  checkSize('work_begin');assert(!danger.blocked,JSON.stringify(danger));assert(danger.workContext);
  const fullNext=await readSection(danger,'next'),mode=await readSection(danger,'appMode');
  assert.deepEqual(danger.appMode,mode);assert.equal(danger.appMode.mode,'dangerously-skip-permissions');assert(danger.appMode.activationId);assert(danger.appMode.expiresAt);
  for(const key of ['investigate','implement','validate','decide'])for(const field of ['tool','required','optional'])assert.deepEqual(danger.next[key][field],fullNext[key][field]);
  assert.deepEqual(danger.gitAuthorization.actions,['commit','history','push']);
  const badWait=await client.call('work_wait',{...danger.workContext,workspace:workspace+'-misspelled',operationId:'IMPLEMENT-fixture'});
  await assert.rejects(stat(workspace+'-misspelled'),/ENOENT/);assert.equal(badWait.reason,'work_context_invalid');assert.equal(badWait.workContext,undefined);assert.equal(badWait.next.tool,'work_wait');assert.deepEqual(badWait.invalid,['workspace','taskId']);
 }finally{await client.close();await rm(root,{recursive:true,force:true});}
});


test('large operation receipts retain context, completion and nested stop authority without externalizing them',()=>{
 const workspace='/home/fixture/workspace',workContext={workspace,taskId:'TASK-001',client:'codex',requestId:'facade-msg-fixture'};
 const value={operationId:'IMPLEMENT-fixture',workContext,completedWait:true,result:{blocked:true,reason:'model_quota_exhausted',failureClass:'quota',next:{stop:true,noAutomaticRetry:true},result:'Long diagnostic '.repeat(5000)},next:{tool:'work_status'}};
 const brief=projectSupervisorControlReply(value,workspace,'ART-'+'9'.repeat(24));
 assert.deepEqual(brief.workContext,workContext);assert.equal(brief.operationId,value.operationId);assert.equal(brief.completedWait,true);assert.equal(brief.blocked,true);assert.equal(brief.reason,'model_quota_exhausted');assert.deepEqual(brief.next,value.result.next);assert.equal(brief.operationResult.detailSection,'result');assert(JSON.stringify(brief).length<=SUPERVISOR_CONTROL_REPLY_MAX);
});


test('metadata/checkpoint reads never create missing workspaces and later writes remain visible in warm indexes',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-read-context-')),workspace=path.join(root,'missing');
 try{assert.deepEqual(await listArtifactMetadata(workspace),[]);assert.deepEqual(await listCheckpoints(workspace),[]);assert.equal(await latestArtifact(workspace,'FIXTURE'),null);await assert.rejects(stat(workspace),/ENOENT/);
 const saved=await saveArtifact(workspace,'FIXTURE',{ok:true},{taskId:'TASK-001'});assert.equal((await listArtifactMetadata(workspace)).length,1);assert.equal((await latestArtifact(workspace,'FIXTURE')).artifactId,saved.artifactId);
 }finally{await rm(root,{recursive:true,force:true});}
});
