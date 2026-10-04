#!/usr/bin/env node
// Explicit maintainer operation: stage a reviewable pinned update outside the repo.
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir,cp,rm,lstat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [id,revision]=process.argv.slice(2);
if(!/^[a-z0-9-]+$/.test(id??'')||!/^[a-f0-9]{40}$/.test(revision??''))throw new Error('Usage: node scripts/vendor-update.mjs <capability-id> <exact-40-character-commit>');
const manifestPath=path.join(root,'capabilities/manifests',id+'.json');
const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
if(!manifest.source||!/^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(manifest.source.repository))throw new Error('Pinned licensed upstream required');
const stage=await mkdtemp(path.join(os.tmpdir(),'orch-vendor-update-'));
const upstream=path.join(stage,'upstream'),proposal=path.join(stage,'proposal');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024});
await mkdir(upstream);git('-C',upstream,'init','-q');git('-C',upstream,'-c','core.hooksPath=/dev/null','fetch','--depth=1',manifest.source.repository,revision);
if(git('-C',upstream,'rev-parse','FETCH_HEAD').trim()!==revision)throw new Error('Revision mismatch');
git('-C',upstream,'-c','core.hooksPath=/dev/null','checkout','--detach','-q','FETCH_HEAD');
const source=path.join(upstream,manifest.source.path),stat=await lstat(source);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>256000)throw new Error('Unsafe or oversized upstream body');
const bytes=await readFile(source),dest=path.join(proposal,manifest.body);await mkdir(path.dirname(dest),{recursive:true});
await cp(path.dirname(path.join(root,manifest.body)),path.dirname(dest),{recursive:true});await writeFile(dest,bytes);
manifest.source={...manifest.source,commit:revision,sha256:createHash('sha256').update(bytes).digest('hex'),importedAt:new Date().toISOString()};
// Retain an actual compatible upstream notice; require explicit review if license moved.
let license;try{license=await readFile(path.join(upstream,'LICENSE'),'utf8');}catch{license=await readFile(path.join(upstream,id==='frontend-quality'?'plugins/build-web-apps/.codex-plugin/plugin.json':'README.md'),'utf8').catch(()=>null);}
if(!license||!/(MIT|Apache License)/i.test(license))throw new Error('Compatible license evidence not found at new revision; review upstream manually');
await writeFile(path.join(path.dirname(dest),'UPDATE-LICENSE-EVIDENCE.txt'),license);
if(id==='react-best-practices'){
 const rules=path.join(upstream,'skills/react-best-practices/rules');await rm(path.join(path.dirname(dest),'rules'),{recursive:true,force:true});await cp(rules,path.join(path.dirname(dest),'rules'),{recursive:true});
 const {readdir}=await import('node:fs/promises');const checks={};for(const file of await readdir(rules)){const st=await lstat(path.join(rules,file));if(!st.isFile()||st.isSymbolicLink())throw new Error('Unsafe rule');checks['rules/'+file]=createHash('sha256').update(await readFile(path.join(rules,file))).digest('hex');}await writeFile(path.join(path.dirname(dest),'CHECKSUMS.json'),JSON.stringify(checks,null,2)+'\n');
}
await writeFile(path.join(path.dirname(dest),'SOURCE.json'),JSON.stringify(manifest.source,null,2)+'\n');await mkdir(path.join(proposal,'capabilities/manifests'),{recursive:true});await writeFile(path.join(proposal,'capabilities/manifests',id+'.json'),JSON.stringify(manifest,null,2)+'\n');
let diff;try{diff=git('diff','--no-index','--',path.join(root,manifest.body),dest);}catch(error){if(error.status!==1)throw error;diff=error.stdout;}
await writeFile(path.join(stage,'upstream.diff'),diff);
// Verify the proposal itself and the local regression harness; never apply or commit.
if(createHash('sha256').update(await readFile(dest)).digest('hex')!==manifest.source.sha256)throw new Error('Proposal integrity failure');
execFileSync('npm',['run','check'],{cwd:root,stdio:'inherit',timeout:120000});
execFileSync('npm',['run','build'],{cwd:root,stdio:'inherit',timeout:120000});
execFileSync('node',['scripts/smoke-v6-adaptive.mjs'],{cwd:root,stdio:'inherit',timeout:120000});
console.log(JSON.stringify({status:'staged-for-human-review',stage,proposal,diff:path.join(stage,'upstream.diff'),revision,tests:'local harness passed; proposal bytes verified',applied:false,committed:false},null,2));
