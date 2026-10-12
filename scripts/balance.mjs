#!/usr/bin/env node
import {enrollOpenAdapter,enrollCopilot,enrollBoundedAuditor} from '../dist/balancer/enroll.js';
import {verifyAuditProbe} from '../dist/balancer/audit-admission.js';
import {readFile} from 'node:fs/promises';
import {readBalancerStore,mutateBalancer,explainDecisions} from '../dist/balancer/state.js';
import {loadBalancerConfig} from '../dist/balancer/config.js';
import {evaluateCertification} from '../dist/balancer/certify.js';
import {runHealthProbe} from '../dist/balancer/probe.js';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import path from 'node:path';
const [command,argument,...flags]=process.argv.slice(2);
try {
  const config=await loadBalancerConfig();
  if(command==='status'){
    const {state}=await readBalancerStore();
    console.log(JSON.stringify({mode:state.mode,strict:state.strict,guard:state.guard,providers:state.providers,certifications:state.candidates},null,2));
  } else if(command==='probe'){
    const modelId=flags[0];if(!['github','openadapter'].includes(argument)||!modelId)throw Error('Usage: balance probe github|openadapter EXACT_MODEL_ID');
    const {createOrchestratorCopilotClient}=await import('../dist/copilot-runtime.js');
    const {openAdapterSessionProvider}=await import('../dist/balancer/provider.js');
    console.log(JSON.stringify(await runHealthProbe(argument,modelId,async()=>{
      const {client}=createOrchestratorCopilotClient();let session;
      try{await client.start();session=await client.createSession({model:modelId,...(argument==='openadapter'?{provider:openAdapterSessionProvider()}:{}),tools:[],availableTools:[],sessionLimits:{maxAiCredits:30},onPermissionRequest:async()=>({kind:'reject'})});const response=await session.sendAndWait({prompt:'Return exactly OK.'},15000);return response?.data?.content?.trim()==='OK';}
      finally{if(session)await session.disconnect().catch(()=>{});await client.stop().catch(()=>{});}
    }),null,2));
  } else if(command==='enroll')console.log(JSON.stringify(await enrollOpenAdapter(JSON.parse(await readFile(argument,'utf8'))),null,2));
  else if(command==='enroll-auditor')console.log(JSON.stringify(await enrollBoundedAuditor(JSON.parse(await readFile(argument,'utf8'))),null,2));
  else if(command==='enroll-copilot')console.log(JSON.stringify(await enrollCopilot(JSON.parse(await readFile(argument,'utf8'))),null,2));
  else if(command==='mode'){
    const mode=argument?.toUpperCase();if(!['HYBRID','PRIMARY','FALLBACK'].includes(mode))throw Error('INVALID_MODE');
    console.log(JSON.stringify(await mutateBalancer((store,c)=>{store.state.mode=mode;store.state.strict=mode!=='HYBRID'&&flags.includes('--strict');store.state.providers.openadapter.concurrencyLimit=c.go.concurrency[mode];return {mode,strict:store.state.strict,activeLanesUnchanged:true};}),null,2));
  }
  else if(command==='explain')console.log(JSON.stringify(explainDecisions(await readBalancerStore(),argument,config),null,2));
  else if(command==='certify'){
    const evidenceBytes=await readFile(argument,'utf8'),evidence=JSON.parse(evidenceBytes);
    const result=evaluateCertification(evidence,config);
    const stage=flags.includes('--stage')?flags[flags.indexOf('--stage')+1]:'FULL';
    if(!['FULL','CANARY','LIMITED'].includes(stage))throw Error('CERTIFICATION_STAGE_INVALID');
    if(stage==='CANARY'&&['default','deep','planner','app_planner','advisor','advisor_deep','auditor','premium_probe'].includes(evidence.role))throw Error('CANARY_ROLE_DENIED');
    if(flags.includes('--approve')){
      if(!result.eligible)throw Error('CERTIFICATION_THRESHOLDS_NOT_MET');
      if(evidence.providerId==='openadapter'&&evidence.role==='auditor')await verifyAuditProbe(evidence);
      await mutateBalancer(store=>{
        const rows=store.state.candidates.filter(c=>c.providerId===evidence.providerId&&c.modelId===evidence.modelId&&c.infrastructure===evidence.infrastructure&&c.role===evidence.role&&c.variant===evidence.variant);
        if(!rows.length)throw Error('REGISTER_DISCOVERED_CANDIDATE_FIRST');
        if(evidence.auditEnvelope&&rows.some(row=>!isDeepStrictEqual(row.auditEnvelope,evidence.auditEnvelope)))throw Error('AUDIT_ENVELOPE_CHANGED');
        if(rows.some(row=>row.availability!=='available'||row.runtimeDeniedAt!==undefined||row.certification==='UNTESTED'))throw Error('VERIFIED_SMOKE_REQUIRED');
        for(const row of rows){row.certification=stage;row.admissionKind='comparative_certified';row.certificationReceipt={evidencePath:path.resolve(argument),evidenceSha256:createHash('sha256').update(evidenceBytes).digest('hex'),approvedAt:new Date().toISOString()};row.certifiedFirstPass=evidence.firstPass;row.acceptanceP50Ms=evidence.acceptanceP50Ms;if(Number.isFinite(evidence.costPerAcceptance)&&evidence.costPerAcceptance>=0)row.costPerAcceptance=evidence.costPerAcceptance;row.evidenceRefs=[...new Set([...row.evidenceRefs,...evidence.evidenceRefs])];}
      });
    }
    console.log(JSON.stringify({...result,stage,approved:flags.includes('--approve')},null,2));
  }else throw Error('Usage: balance status | mode HYBRID|PRIMARY|FALLBACK [--strict] | explain TASK_ID | enroll MANIFEST.json | enroll-copilot MANIFEST.json | enroll-auditor EVIDENCE.json | certify EVIDENCE.json [--approve] | probe github|openadapter MODEL_ID');
}catch(error){console.error(error.message);process.exitCode=1;}
