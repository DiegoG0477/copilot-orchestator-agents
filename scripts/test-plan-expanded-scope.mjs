import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {ensureSprint,createTask,savePremiumProbePack,upsertWorker} from '../dist/state.js';
import {saveArtifact} from '../dist/artifacts.js';import {taskCapabilitySource,assertWriteAllowed} from '../dist/capabilities.js';import {compileTaskCapsule} from '../dist/context.js';
test('expanded progressive slice supplies the same scope to worker capsule and publication capabilities',async()=>{
 const workspace=await mkdtemp(path.join(os.tmpdir(),'plan-expanded-scope-'));const repo=path.join(workspace,'repo');await mkdir(repo);await writeFile(repo+'/value.mjs','export const value=1;');await writeFile(repo+'/other.mjs','export const other=1;');
 try{
 await ensureSprint({workspace,title:'test',projectKey:'test'});const task=await createTask({workspace,repo,objectiveKey:'scope',title:'scope',goal:'Change value only',acceptanceCriteria:['value is2']});
 const placeholder={key:'fix',allowedPaths:[],targetSymbols:[],doNotChange:[],acceptanceCriteria:['value is2']};
 const pack=await savePremiumProbePack(workspace,{taskId:task.id,sessionId:'planner',model:'claude-sonnet-5.5',sourcePackId:'EVID-fixture',content:'fixture',planningMode:'root',plan:{decision:'progressive_root',slices:[placeholder]}});
 const meta={taskId:task.id,planId:pack.id,requirementVersion:1};await saveArtifact(workspace,'PLAN_ROOT',{groupIds:['fix']},meta);
 await saveArtifact(workspace,'PLAN_GROUP',{groupId:'fix',slices:[{...placeholder,allowedPaths:['value.mjs'],targetSymbols:['value'],doNotChange:['other.mjs']}]},meta);
 await upsertWorker(workspace,{sessionId:'worker',taskId:task.id,role:'implementation',planId:pack.id,planSliceKey:'fix',model:'claude-haiku-5.5',status:'completed',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
 const caps=await taskCapabilitySource(workspace,task.id,'implementation',[],'worker')();
 assert.deepEqual(caps.writeScope.exactPaths,['value.mjs']);assert.doesNotThrow(()=>assertWriteAllowed(repo,'value.mjs',caps));assert.throws(()=>assertWriteAllowed(repo,'other.mjs',caps),/outside current manifest/);
 const capsule=await compileTaskCapsule(workspace,task.id,'implementation','fix');assert.deepEqual(capsule.currentSlice.allowedPaths,['value.mjs']);assert(capsule.hardInvariants.includes('other.mjs'));
 }finally{await rm(workspace,{recursive:true,force:true});}
});
