#!/usr/bin/env node
import assert from 'node:assert/strict';import {readFile,readdir,writeFile} from 'node:fs/promises';import path from 'node:path';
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
// Only extract routing metadata from retained local runs, never source text,
// prompts or private diagnostic payloads. Selection is not proof of behavior.
const report=JSON.parse(await readFile('ref/benchmark-restored-quota-2026-10-09.json','utf8'));
const workspaces=[...new Set(report.records.map(r=>r.workspace).filter(Boolean))];
// Public reports intentionally omit private workspace paths. Resolve their
// retained analyses locally without publishing paths or diagnostic results.
for(const r of report.records)try{const a=JSON.parse(await readFile(path.join(process.env.HOME,'.cache/copilot-orchestrator/benchmarks',r.matrix,`${r.client}-${r.scenario}`,'analysis.json'),'utf8'));for(const w of a.workspaces??[a.workspace])if(w&&!workspaces.includes(w))workspaces.push(w);}catch(e){if(e.code!=='ENOENT')throw e;}
const observed=new Map(records.map(r=>[r.id,[]])),seen=new Set();
for(const workspace of workspaces){let files;try{files=await readdir(path.join(workspace,'.orchestrator/runs'));}catch(e){if(e.code==='ENOENT')continue;throw e;}
 for(const file of files.filter(f=>f.endsWith('.json'))){const run=JSON.parse(await readFile(path.join(workspace,'.orchestrator/runs',file),'utf8'));if(run.kind!=='adaptive.context'||!run.route||seen.has(run.runId))continue;seen.add(run.runId);
  for(const id of [...run.route.builtins??[],...run.route.overlays??[],...run.route.workflows??[],...run.route.resources??[]])observed.get(id)?.push({runId:run.runId,role:run.role,phase:run.route.phase,designDriver:run.route.designDriver});
 }
}
for(const record of records){record.liveRoutingSamples=observed.get(record.id).length;record.liveRoutingEvidence=observed.get(record.id).slice(0,3);record.liveUse=record.liveRoutingSamples?'Selected in actual worker context; behavior and result quality require separate evidence':'No live routing selection observed in retained benchmark runs';}
const result={capturedAt:new Date().toISOString(),records,scope:'All registered capabilities, individually routed and pinned bodies checked; not all are independent tools or live model benchmarks',liveEvidenceScope:'Persisted adaptive.context routing metadata only; selecting an overlay/workflow is not proof that it executed or worked. No per-capability AI credit attribution: capabilities share worker turns and must not be double-counted.',behavioralSuites:['scripts/smoke-v6-adaptive.mjs','scripts/smoke-v601-patch.mjs','scripts/smoke-v602-patch.mjs']};
await writeFile('ref/benchmark-capabilities-2026-10-09.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({count:records.length,passed:records.filter(x=>x.routeAndIntegrity==='passed').length,external:vendors.length}));
