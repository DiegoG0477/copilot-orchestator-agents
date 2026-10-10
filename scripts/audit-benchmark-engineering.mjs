#!/usr/bin/env node
// Independent behavior and policy-evolution audit of retained engineering output.
// The injected policy runs only in a temporary copy; no benchmark source is edited.
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';import os from 'node:os';import path from 'node:path';
const reports=[];
for(const repo of process.argv.slice(2)){
 const report={repo,behavior:false,sharedValidationBeforeIO:false};
 const temporary=await mkdtemp(path.join(os.tmpdir(),'orch-policy-evolution-'));
 try{
  execFileSync(process.execPath,['bench/engineering-check.mjs'],{cwd:repo,timeout:15000,stdio:'pipe'});report.behavior=true;
  await writeFile(path.join(temporary,'service.mjs'),await readFile(path.join(repo,'src/service.mjs')));
  await writeFile(path.join(temporary,'policy.mjs'),`function evolve(tenant){if(tenant==='NEW_POLICY_EDGE')throw Error('SHARED_POLICY_EVOLVED');}export function validateTenant(tenant){evolve(tenant);}export function validateStatus(){}export function validateOptions(options){evolve(options.tenant);}export function selectRows(rows,options){evolve(options.tenant);return rows;}\n`);
  await writeFile(path.join(temporary,'check.mjs'),`import assert from 'node:assert/strict';import {summarize} from './service.mjs';let calls=0;await assert.rejects(summarize({async load(){calls++;return[];}},{tenant:'NEW_POLICY_EDGE',query:'',status:'all'}),/SHARED_POLICY_EVOLVED/);assert.equal(calls,0,'shared validation must run before repository I/O');\n`);
  try{execFileSync(process.execPath,['check.mjs'],{cwd:temporary,timeout:10000,stdio:'pipe'});report.sharedValidationBeforeIO=true;}catch(error){report.sharedValidationError=String(error.stderr??error.message);}
 }catch(error){report.error=String(error.stderr??error.message);}finally{await rm(temporary,{recursive:true,force:true});}
 report.ok=report.behavior&&report.sharedValidationBeforeIO;reports.push(report);
}
console.log(JSON.stringify({documentedAt:new Date().toISOString(),oracle:'existing behavior plus independent evolution of shared validation before I/O',reports},null,2));if(reports.some(r=>!r.ok))process.exitCode=1;
