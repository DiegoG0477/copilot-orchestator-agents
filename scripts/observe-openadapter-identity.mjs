#!/usr/bin/env node
// Explicit live request: retain provider-declared routing identity, never credentials.
import {mkdir,readFile,writeFile} from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {openAdapterCredential} from '../dist/balancer/provider.js';import {balancerDirectory} from '../dist/balancer/config.js';
const model=process.argv[2];if(!model)throw Error('Exact model required');
const dir=balancerDirectory(),catalog=JSON.parse(await readFile(path.join(dir,'providers.json'),'utf8')).openadapter?.catalog;
if(catalog?.find(m=>m.modelId===model)?.usableOnPlan!==true)throw Error('PLAN_ACCESS_UNVERIFIED_OR_DENIED');
const at=new Date().toISOString();const r=await fetch('https://api.openadapter.in/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+await openAdapterCredential(),'Content-Type':'application/json'},body:JSON.stringify({model,messages:[{role:'user',content:'Reply exactly OK.'}],max_tokens:32}),redirect:'error',signal:AbortSignal.timeout(45000)});
const j=await r.json();const report={purpose:'benchmark',observedAt:at,requestedModel:model,httpStatus:r.status,publicModel:j.model??null,routeProvider:r.headers.get('x-route-provider'),routeModel:r.headers.get('x-route-model'),sameModelId:r.headers.get('x-route-model')===model,usage:j.usage??null,identitySource:'authenticated provider response headers',quotaHeaders:Object.fromEntries([...r.headers].filter(([k])=>/^x-quota-|^retry-after$/.test(k)))};
await mkdir(path.join(dir,'evidence'),{recursive:true,mode:0o700});const file=path.join(dir,'evidence','identity-'+randomUUID()+'.json');await writeFile(file,JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify({evidence:file,...report},null,2));if(!r.ok)process.exitCode=1;
