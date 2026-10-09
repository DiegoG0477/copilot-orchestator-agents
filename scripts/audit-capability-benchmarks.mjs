#!/usr/bin/env node
import assert from 'node:assert/strict';import {writeFile} from 'node:fs/promises';
import {capabilityRegistry,capabilityBody,vendorStatus} from '../dist/capability-registry.js';
import {routeCapabilities} from '../dist/capability-router.js';
const records=[],vendors=vendorStatus();assert(vendors.every(x=>x.status==='verified'));
for(const c of capabilityRegistry()){
 const started=performance.now(),attempts=[];let selected=false;
 for(const role of c.roles){
  const input={intent:c.id==='brainstorming'?'greenfield explore architecture unspecified behavior':c.designDriver?'create new creative marketing landing page':c.id==='debug-pack'?'diagnose failing test bug':'inspect and implement scoped feature',role,capabilityMode:'manual',capabilities:[c.id],testsAllowed:true,hasTestHarness:true,visualReference:c.id==='image-to-code',hasDesignProfile:c.id==='design-profile',hasCodeProfile:c.id==='repo-style',...(c.designDriver?{designDriver:c.designDriver}:{})};
  try{const route=routeCapabilities(input);const present=[...route.builtins,...route.overlays,...route.workflows,...route.resources].includes(c.id);attempts.push({role,selected:present,phase:route.phase});selected ||= present;}catch(error){attempts.push({role,error:String(error.message)});}
 }
 assert(selected,'No valid explicit route for '+c.id);
 const body=capabilityBody(c.id);if(c.body)assert(body.trim(),'Empty body '+c.id);
 records.push({id:c.id,kind:c.kind,pinnedExternal:Boolean(c.source),bodyCharacters:body.length,routeAndIntegrity:'passed',durationMs:performance.now()-started,attempts,behavioralCoverage:'See smoke-v6-adaptive/smoke-v601/smoke-v602; route integrity does not prove live worker use or product quality',liveUse:'must be demonstrated from individual benchmark artifacts'});
}
const result={capturedAt:new Date().toISOString(),records,scope:'All registered capabilities, individually routed and pinned bodies checked; not all are independent tools or live model benchmarks',behavioralSuites:['scripts/smoke-v6-adaptive.mjs','scripts/smoke-v601-patch.mjs','scripts/smoke-v602-patch.mjs']};
await writeFile('ref/benchmark-capabilities-2026-10-09.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({count:records.length,passed:records.filter(x=>x.routeAndIntegrity==='passed').length,external:vendors.length}));
