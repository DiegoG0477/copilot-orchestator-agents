import {readFile,writeFile,readdir,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {readRegistration,verifyCheapPairInputs} from './cheap-pair-protocol.mjs';
import {buildFingerprint} from './build-fingerprint.mjs';
import {benchmarkClientInvocation} from './benchmark-client-policy.mjs';
const fail=m=>{throw Error('PAIRED_PREFLIGHT: '+m);};
export const sha256=b=>createHash('sha256').update(b).digest('hex');
export const compiledRuntimeFingerprint=async root=>sha256(JSON.stringify(await treeManifest(path.join(root,'dist'))));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function treeManifest(repo) {
 const files=[];
 async function visit(relative){for(const name of (await readdir(path.join(repo,relative))).sort()){
  if(!relative&&name==='.git')continue;
  const rel=path.join(relative,name),file=path.join(repo,rel),st=await lstat(file);
  if(st.isSymbolicLink())fail('symlink in baseline: '+rel);
  if(st.isDirectory()){if(!(await readdir(file)).length)fail('unexpected empty directory: '+rel);await visit(rel);}
  else if(st.isFile())files.push({path:rel,sha256:sha256(await readFile(file)),executable:st.mode&0o111});
  else fail('nonregular baseline file: '+rel);
 }}await visit('');return files;
}
function validateManifest(manifest){
 if(manifest.schemaVersion!==1||!Array.isArray(manifest.files)||!manifest.files.length||new Set(manifest.files.map(f=>f.path)).size!==manifest.files.length)fail('invalid baseline manifest');
 for(const f of manifest.files)if(typeof f.path!=='string'||path.isAbsolute(f.path)||f.path.split(/[\\/]/).some(p=>!p||p==='.'||p==='..'||p==='.git')||!/^[a-f0-9]{64}$/.test(f.sha256))fail('escaping or malformed manifest path');
}
export function armPrompt(template,repo,variant){
 if(!['bounded','coupled'].includes(variant))fail('invalid arm variant');
 if(!template.includes('{{REPO}}')||!template.includes('{{VARIANT}}'))fail('prompt must have both controlled substitutions');
 return template.replaceAll('{{REPO}}',repo).replaceAll('{{VARIANT}}',variant);
}
export async function verifyPreparedPairCase(file,{client,scenario,runtimeRoot,modelsConfig,timeout,scenarioModule,registrationSha256}={}){
 const prepared=JSON.parse(await readFile(file,'utf8'));
 const record=await readRegistration(prepared.registrationPath);await verifyCheapPairInputs(record);
 if(record.sha256!==registrationSha256)fail('registration differs from controller launch commitment');
 if(record.client!==(client==='agy'?'antigravity':client)||prepared.scenario!==scenario||!record.armOrder.includes(prepared.variant))fail('client/scenario/variant mismatch');
 const repo=path.resolve(prepared.repo),dir=path.resolve(prepared.dir);
 if(await realpath(repo)!==repo||await realpath(dir)!==dir||path.dirname(repo)!==dir)fail('repo must be a real independent arm directory');
 const manifest=JSON.parse(await readFile(record.inputs.fixtureManifest.path,'utf8'));validateManifest(manifest);
 const gitDir=await lstat(path.join(repo,'.git'));if(!gitDir.isDirectory()||gitDir.isSymbolicLink())fail('independent clone Git metadata required');
 if(!same(await treeManifest(repo),manifest.files))fail('extra/missing/changed baseline files');
 const head=execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
 if(head!==manifest.commit||head!==prepared.baseline)fail('baseline commit mismatch');
 if(execFileSync('git',['-C',repo,'status','--porcelain'],{encoding:'utf8'}).trim())fail('baseline staging or worktree is dirty');
 const frozen=JSON.parse(await readFile(record.inputs.runtimeManifest.path,'utf8'));
 if(path.resolve(runtimeRoot??'')!==frozen.root||path.resolve(modelsConfig??'')!==record.inputs.configuration.path||timeout!==frozen.timeout||path.resolve(scenarioModule??'')!==frozen.scenarioModule)fail('launch configuration mismatch');
 if(await compiledRuntimeFingerprint(runtimeRoot)!==frozen.compiledFingerprint)fail('compiled runtime drift');
 if(await buildFingerprint(runtimeRoot)!==frozen.fingerprint)fail('runtime drift');
 for(const item of frozen.harnessFiles){if(sha256(await readFile(item.path))!==item.sha256)fail('harness drift: '+item.path);}
 const template=await readFile(record.inputs.prompt.path,'utf8'),prompt=armPrompt(template,repo,prepared.variant);
 if(prepared.prompt!==prompt)fail('prompt differs from registered substitutions');
 const invocation=benchmarkClientInvocation(client,repo,prompt,timeout);
 if(!same(invocation.supervisor,frozen.supervisor))fail('supervisor request mismatch');
 const launcher=execFileSync('which',[invocation.cli],{encoding:'utf8'}).trim();
 if(launcher!==frozen.launcher.path||sha256(await readFile(launcher))!==frozen.launcher.sha256)fail('launcher drift');
 const boundConfig=JSON.parse(await readFile(modelsConfig,'utf8'));
 for(const variant of ['bounded','coupled'])if(boundConfig.cheapVariants?.[variant]?.model!==record.models[variant])fail('model mapping drift');
 // Never take scope, capabilities or checker path from a mutable arm declaration.
 const extra={...manifest.extra,variant:prepared.variant,requestedCheapVariant:prepared.variant,registrationPath:prepared.registrationPath,registeredOracle:record.inputs.oracle.path};
 return {dir,repo,prompt,baseline:head,extra,record,frozen,
  receipt:{schemaVersion:1,registrationSha256:record.sha256,variant:prepared.variant,client:record.client,verifiedAt:new Date().toISOString(),actualBaselineCommit:head,
   baselineFiles:manifest.files,actualPromptSha256:sha256(prompt),inputHashes:Object.fromEntries(Object.entries(record.inputs).map(([k,v])=>[k,v.sha256])),runtimeFingerprint:frozen.fingerprint,compiledRuntimeFingerprint:frozen.compiledFingerprint,
   invocation:{launcher,argv:invocation.argv,requestedSupervisor:invocation.supervisor},attestation:'Local runner-owned prelaunch checks. Model identity is still unobserved until worker telemetry.'}};
}
export async function writePairPrelaunch(prepared){
 await writeFile(path.join(prepared.dir,'prelaunch.json'),JSON.stringify(prepared.receipt,null,2)+'\n',{flag:'wx',mode:0o600});
}
