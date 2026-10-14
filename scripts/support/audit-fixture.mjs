// Test seam for the publication audit gate. The real policy computes the required tier and the real
// auditCandidate decides PASS. Only the auditor's semantic report is supplied by the fixture: a clean,
// independent FULL report that reviews every changed file. Tests using this must still prove the
// deterministic evidence (validation proof, fingerprint, scope) that the gate checks.
import {auditCandidate,auditFingerprint} from '../../dist/audit.js';
import {requiredAuditTier} from '../../dist/audit-policy.js';
import {saveArtifact,loadArtifact} from '../../dist/artifacts.js';
import {loadTask} from '../../dist/state.js';
export async function passAuditGate({workspace,taskId,candidate:handle,shadow,implementation=null,validated=true}){
  const candidate=handle.payload?handle:await loadArtifact(workspace,handle.artifactId);
  const task=await loadTask(workspace,taskId);
  const version=task.requirementVersion||1;
  const tier=await requiredAuditTier(workspace,task,implementation,candidate,shadow,validated);
  const fingerprint=auditFingerprint(candidate,version);
  await saveArtifact(workspace,'AUDIT_SEMANTIC',{audit_fingerprint:fingerprint,certification:'FULL',independent:true,providerId:'fixture-auditor',model:'fixture-auditor',requestedTier:tier.requestedTier??null,requiredTier:tier.requiredTier,executedTier:tier.requiredTier,report:{findings:[],reviewedFiles:candidate.payload.changedFiles??[],limitations:[]}},{taskId,requirementVersion:version});
  const pack=await loadArtifact(workspace,(await auditCandidate(workspace,taskId,candidate.artifactId)).artifactId);
  if(pack.payload.status!=='PASS')throw Error('fixture audit did not pass: '+pack.payload.status+' '+JSON.stringify(pack.payload.reasons??[]));
  return pack;
}
// A real candidate end to end: shadow edit, staged patch, independent validator proof, audit PASS through
// the real gate, and a real CAS publication into the host repository. Legacy-state tests use this instead of
// hand-written SHADOW_PATCH/SHADOW_PUBLICATION records, which the gate correctly rejects.
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {ensureShadow,stageShadow,certifyShadow,shadowFingerprint,publishShadow} from '../../dist/shadow.js';
import {buildPatchGraph} from '../../dist/patchgraph.js';
export async function stageRealCandidate({workspace,repo,taskId,sessionId,file,content}){
  const task=await loadTask(workspace,taskId);const version=task.requirementVersion||1;
  const shadow=await ensureShadow(workspace,repo,taskId,sessionId,'implementation',version);
  await mkdir(path.dirname(path.join(shadow.root,file)),{recursive:true});await writeFile(path.join(shadow.root,file),content);
  const candidate=await stageShadow(workspace,shadow);
  const validator=await ensureShadow(workspace,repo,taskId,sessionId+'-validator','validator',version,{root:shadow.root,artifactId:candidate.artifactId});
  return {workspace,repo,taskId,file,version,shadow,candidate,validator};
}
export async function finishRealCandidate(ctx){
  const {workspace,taskId,file,version,candidate,validator}=ctx;
  // The product fingerprints every key of the candidate's current tree, so the evidence must hash the same keys.
  const sourceHash=await shadowFingerprint(validator.root,Object.keys((await loadArtifact(workspace,candidate.artifactId)).payload.current));
  const check=await saveArtifact(workspace,'PROCESS_RESULT',{program:'node',args:['--check',file],cwd:'.',candidateId:candidate.artifactId,sourceRoot:validator.root,sourceHash,result:{ok:true,exitCode:0}},{taskId,sessionId:validator.sessionId,requirementVersion:version});
  execFileSync('node',['--check',file],{cwd:validator.root,stdio:'pipe'});
  const proof=await certifyShadow(workspace,validator,candidate.artifactId,true,[check.artifactId]);
  const handle=await loadArtifact(workspace,candidate.artifactId);
  await passAuditGate({workspace,taskId,candidate:handle,shadow:validator});
  const graph=await buildPatchGraph(workspace,taskId,{repo:ctx.shadow.root,baselineCommit:ctx.shadow.baselineCommit,shadowPatchId:candidate.artifactId,queryGraph:false});
  const publication=await publishShadow(workspace,candidate.artifactId,proof.artifactId,graph.patchGraphId,{taskId,requirementVersion:version,writeScope:{exactPaths:[file],allowedDirectories:[],allowCreate:true,allowDelete:false}});
  return {candidate:handle,proof,check,publication,shadow:ctx.shadow};
}
export async function realPublishedCandidate(args){return finishRealCandidate(await stageRealCandidate(args));}
