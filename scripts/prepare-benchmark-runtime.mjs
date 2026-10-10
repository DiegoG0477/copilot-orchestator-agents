#!/usr/bin/env node
import {mkdtemp,mkdir,cp,readFile,writeFile,readdir,lstat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildFingerprint} from './build-fingerprint.mjs';
const source=fileURLToPath(new URL('..',import.meta.url));
const outputRoot=path.join(os.homedir(),'.cache','copilot-orchestrator','benchmarks');await mkdir(outputRoot,{recursive:true});
const root=await mkdtemp(path.join(outputRoot,'orch-verified-runtime-'));
const files=execFileSync('git',['-C',source,'ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
for(const relative of files){if(relative.split('/').some(x=>x==='..'||x==='.git'))throw Error('Unsafe source manifest');const from=path.join(source,relative);try{const st=await lstat(from);if(!st.isFile())continue;}catch(e){if(e.code==='ENOENT')continue;throw e;}await mkdir(path.dirname(path.join(root,relative)),{recursive:true});await cp(from,path.join(root,relative));}
await cp(path.join(source,'dist'),path.join(root,'dist'),{recursive:true});
await cp(path.join(source,'node_modules'),path.join(root,'node_modules'),{recursive:true});
const {vendorStatus,capabilityRegistry,capabilityBody}=await import(pathToFileURL(path.join(root,'dist/capability-registry.js')));
const vendors=vendorStatus();if(vendors.some(x=>x.status!=='verified'))throw Error('Incomplete pinned capability snapshot: '+JSON.stringify(vendors));
for(const entry of capabilityRegistry())if(entry.body&&!capabilityBody(entry.id).trim())throw Error('Empty capability '+entry.id);
const configSource=process.argv[2]??path.join(os.homedir(),'.config/copilot-orchestrator/models.json');
const config=JSON.parse(await readFile(configSource,'utf8'));
for(const variant of ['bounded','coupled'])if(!config.cheapVariants?.[variant]?.model)throw Error('BENCHMARK_MODEL_MAPPING_REQUIRED: source config lacks '+variant+'; supply the exact verified comparison config explicitly');
for(const [variant,model] of [['gemini','gemini-3.8-flash'],['mai','mai-code-1.1-flash']]){const value=structuredClone(config);value.profiles.cheap.model=model;await writeFile(path.join(root,variant+'.json'),JSON.stringify(value,null,2));}
const sourceHead=execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const dirtyEntries=execFileSync('git',['-C',source,'status','--porcelain','--untracked-files=normal'],{encoding:'utf8'}).split('\n').filter(Boolean).length;
const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
await writeFile(path.join(root,'BUILD_INFO'),`version=${version}\nsource_git_sha=${sourceHead}\nsource_dirty_entries=${dirtyEntries}\nsource_content_sha256=${await buildFingerprint(source)}\ninstalled_inputs_sha256=${await buildFingerprint(root)}\ninstalled_at=${new Date().toISOString()}\n`);
const inputs={};async function visit(dir){for(const ent of await readdir(dir,{withFileTypes:true})){if(ent.name==='node_modules')continue;const full=path.join(dir,ent.name);if(ent.isDirectory())await visit(full);else if(ent.isFile())inputs[path.relative(root,full)]=createHash('sha256').update(await readFile(full)).digest('hex');}}await visit(root);
const sdk=JSON.parse(await readFile(path.join(root,'node_modules/@github/copilot-sdk/package.json'),'utf8')).version;
await writeFile(path.join(root,'BENCHMARK_INPUTS.json'),JSON.stringify({capturedAt:new Date().toISOString(),sourceHead:execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),sdk,vendors,inputs},null,2));
console.log(root);
