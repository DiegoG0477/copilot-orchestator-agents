import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {admitAuditBaseline,highAuditRisk} from '../dist/audit-policy.js';import {readBalancerStore,mutateBalancer} from '../dist/balancer/state.js';import {saveArtifact} from '../dist/artifacts.js';
process.env.ORCHESTRATOR_BALANCER_DIR=await mkdtemp(path.join(os.tmpdir(),'audit-policy-'));
const catalog=['grok-4.7','claude-sonnet-5.5'].map(id=>({id,capabilities:{supports:{tool_calls:true},limits:{max_context_window_tokens:200000}}}));
test('Selected baseline admission is explicit and does not promote or rehabilitate existing candidates',async()=>{
 await admitAuditBaseline(catalog,false);await admitAuditBaseline(catalog,true);let s=await readBalancerStore();assert.deepEqual(s.state.candidates.map(c=>[c.modelId,c.variant,c.admissionKind]),[['grok-4.7','configured','selected_incumbent'],['claude-sonnet-5.5','critical','selected_incumbent']]);
 await mutateBalancer(store=>{store.state.candidates[0].certification='SHADOW';store.state.candidates[1].certification='DEMOTED';});await admitAuditBaseline(catalog,false);await admitAuditBaseline(catalog,true);s=await readBalancerStore();assert.deepEqual(s.state.candidates.map(c=>c.certification),['SHADOW','DEMOTED']);
 await admitAuditBaseline([],false);assert.equal((await readBalancerStore()).state.candidates[0].availability,'unavailable');
});
test('High risk is sticky for the requirement version and includes deep implementation',async()=>{
 const workspace=await mkdtemp(path.join(os.tmpdir(),'audit-risk-')),task={id:'TASK-001',requirementVersion:1};assert.equal(await highAuditRisk(workspace,task,'cheap'),false);assert.equal(await highAuditRisk(workspace,task,'deep_coding'),true);
 await saveArtifact(workspace,'AUDIT_RISK',{risk:'high'},{taskId:task.id,requirementVersion:1});assert.equal(await highAuditRisk(workspace,task,'cheap'),true);assert.equal(await highAuditRisk(workspace,{...task,requirementVersion:2},'cheap'),false);
});
