import {mkdtemp,mkdir,writeFile,symlink,rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const deps=process.argv[2];if(!deps)throw Error('Supply a private benchmark repository containing preinstalled React/esbuild dependencies');
const exec=promisify(execFile),root=await mkdtemp(path.join(os.tmpdir(),'orch-hydration-fixture-'));
try{
 const repos=[];
 for(const variant of ['safe','mismatch']){
  const repo=path.join(root,variant);repos.push(repo);await mkdir(path.join(repo,'src/components/expedientes'),{recursive:true});
  await writeFile(path.join(repo,'package.json'),'{"type":"module"}');await symlink(path.join(path.resolve(deps),'node_modules'),path.join(repo,'node_modules'));
  const initialization=variant==='safe'?"const [query,setQuery]=useState('');useEffect(()=>{setQuery(JSON.parse(localStorage.getItem('bench-tracking-preference')).query);},[]);":"const [query]=useState(()=>typeof window==='undefined'?'':JSON.parse(localStorage.getItem('bench-tracking-preference')).query);";
  await writeFile(path.join(repo,'src/components/expedientes/OfflineTrackingPanel.tsx'),"import React,{useState,useEffect} from 'react';export function OfflineTrackingPanel({records}){"+initialization+"return <div><label>Título<input value={query} readOnly/></label><table><tbody>{records.filter(r=>r.title.includes(query)).map(r=><tr key={r.id}><td>{r.title}</td></tr>)}</tbody></table></div>;}");
 }
 const result=await exec(process.execPath,[new URL('./audit-react-hydration.mjs',import.meta.url).pathname,...repos],{timeout:45000,maxBuffer:1024*1024}).catch(e=>{assert.equal(e.code,1);return e;});
 const report=JSON.parse(result.stdout);assert.equal(report.results[0].ok,true);assert.deepEqual(report.results[0].errors,[]);assert.equal(report.results[1].ok,false);assert(report.results[1].errors.some(e=>/Hydration failed/.test(e)));assert(report.results[1].errors.every(e=>!e.includes('TÃ')));
 console.log('Hydration audit detects persisted-state mismatch, accepts effect restoration, and preserves UTF-8.');
}finally{await rm(root,{recursive:true,force:true});}
