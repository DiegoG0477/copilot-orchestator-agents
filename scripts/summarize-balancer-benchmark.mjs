#!/usr/bin/env node
// Pure offline aggregation. Input outcomes must come from independent executed
// acceptance checks; this script never treats a model's prose as acceptance.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
export function summarizeBenchmark(input){
  const {providerId,modelId,infrastructure,role,variant,client,rows,incumbent}=input;
  if(!['github','openadapter'].includes(providerId)||!modelId||!infrastructure||!role||!variant||!['codex','antigravity'].includes(client)||!Array.isArray(rows)||!Array.isArray(incumbent)||!rows.length||rows.length!==incumbent.length)throw Error('BENCHMARK_CONTRACT_INVALID');
  const key=r=>JSON.stringify([r.caseId,r.repetition,r.promptHash,r.toolsHash,r.client]);
  const keys=new Set(incumbent.map(key));
  if(keys.size!==incumbent.length||new Set(rows.map(key)).size!==rows.length||rows.some(r=>!keys.has(key(r))))throw Error('BENCHMARK_UNPAIRED_CORPUS');
  for(const r of [...rows,...incumbent])if(r.purpose!=='benchmark'||r.client!==client||!r.evidenceRefs?.length||typeof r.accepted!=='boolean'||!Number.isInteger(r.attempts)||r.attempts<1||!['e2eMs','acceptanceMs','toolCalls','contractFailures'].every(k=>Number.isFinite(r[k])&&r[k]>=0)||r.contractFailures>r.toolCalls)throw Error('BENCHMARK_OUTCOME_INVALID');
  const quantile=(xs,q)=>{const sorted=xs.toSorted((a,b)=>a-b);return sorted[Math.max(0,Math.ceil(sorted.length*q)-1)]??0;};
  const metrics=rs=>({acceptances:rs.filter(r=>r.accepted).length,firstPass:rs.filter(r=>r.accepted&&r.attempts===1).length/rs.length,withinTwo:rs.filter(r=>r.accepted&&r.attempts<=2).length/rs.length,contractFailureRate:rs.reduce((n,r)=>n+r.contractFailures,0)/Math.max(1,rs.reduce((n,r)=>n+r.toolCalls,0)),p95Ms:quantile(rs.map(r=>r.e2eMs),.95),acceptanceP50Ms:quantile(rs.filter(r=>r.accepted).map(r=>r.acceptanceMs),.5)});
  const result={providerId,modelId,infrastructure,role,variant,client,purpose:'benchmark',evidenceRefs:[...new Set([...rows,...incumbent].flatMap(r=>r.evidenceRefs))],...metrics(rows),incumbent:metrics(incumbent)};
  const costField=providerId==='github'?'copilotCreditsObserved':'goRequests';
  if(result.acceptances&&rows.every(r=>Number.isFinite(r[costField])&&r[costField]>=0))result.costPerAcceptance=rows.reduce((n,r)=>n+r[costField],0)/result.acceptances;
  if(role==='auditor'){
    const defects=rs=>{let expected=0,detected=0,falsePositives=0,reported=0;for(const r of rs){if(!Array.isArray(r.expectedDefects)||!Array.isArray(r.confirmedFindings))throw Error('SEEDED_DEFECT_EVIDENCE_REQUIRED');expected+=r.expectedDefects.length;detected+=r.expectedDefects.filter(id=>r.confirmedFindings.includes(id)).length;falsePositives+=r.confirmedFindings.filter(id=>!r.expectedDefects.includes(id)).length;reported+=r.confirmedFindings.length;}return {recall:detected/Math.max(1,expected),falsePositiveRate:falsePositives/Math.max(1,reported),seededDefects:expected};};
    const measured=defects(rows),baseline=defects(incumbent);result.auditor={...measured,incumbentRecall:baseline.recall,incumbentFalsePositiveRate:baseline.falsePositiveRate};
  }
  return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{console.log(JSON.stringify(summarizeBenchmark(JSON.parse(await readFile(process.argv[2],'utf8'))),null,2));}catch(error){console.error(error.message);process.exitCode=1;}}
