import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {admitAuditBaseline,highAuditRisk,classifyAuditTier,auditTierSatisfies} from '../dist/audit-policy.js';import {readBalancerStore,mutateBalancer} from '../dist/balancer/state.js';import {saveArtifact} from '../dist/artifacts.js';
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

test('Automatic tiers use positive classification and proof, with upward-only requests',()=>{
 const bounded={highRisk:false,profile:'cheap',variant:'bounded',reason:'localized transformation with oracle',files:['src/format.js'],changedLines:12,validated:true};
 assert.equal(classifyAuditTier(bounded).requiredTier,'auditor_cheap');
 for(const patch of [{variant:'coupled'},{reason:''},{validated:false},{changedLines:151},{changedLines:null},{files:['src/permissions.js']},{profile:'default'}])assert.equal(classifyAuditTier({...bounded,...patch}).requiredTier,'auditor_standard');
 assert.equal(classifyAuditTier({...bounded,highRisk:true,requested:'auditor_cheap'}).requiredTier,'auditor_hard');
 assert.equal(classifyAuditTier({...bounded,requested:'auditor_standard'}).requiredTier,'auditor_standard');
 assert.equal(classifyAuditTier({...bounded,requested:'auditor_hard'}).requiredTier,'auditor_hard');
});
test('Legacy and lower-tier PASS cannot satisfy a current tier',()=>{
 assert.equal(auditTierSatisfies({},'auditor_standard'),false);
 assert.equal(auditTierSatisfies({requiredTier:'auditor_cheap',executedTier:'auditor_cheap'},'auditor_standard'),false);
 assert.equal(auditTierSatisfies({requiredTier:'auditor_cheap',executedTier:'auditor_standard'},'auditor_cheap'),true);
 assert.equal(auditTierSatisfies({requiredTier:'auditor_standard',executedTier:'auditor_standard'},'auditor_hard'),false);
});
