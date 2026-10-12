#!/usr/bin/env node
// Offline semantic scoring: never changes raw responses or invents missing samples.
import {readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {auditBenchmarkReport} from './lib/audit-benchmark-report.mjs';
import {runReproducer} from './lib/audit-reproducer.mjs';
const directory=process.argv[2];if(!directory)throw Error('Corpus directory required');
const corpus=JSON.parse(await readFile(path.join(directory,'corpus.json'),'utf8'));
const summaries=[],details=[];
for(const file of await readdir(directory)){
 if(!file.endsWith('.json')||['corpus.json','summary.json','semantic-rescore.json'].includes(file))continue;
 const original=JSON.parse(await readFile(path.join(directory,file),'utf8'));if(!Array.isArray(original))continue;
 const rows=[];
 for(const row of original){
  const fixture=corpus.find(c=>c.id===row.caseId);if(!fixture)continue;
  const out={caseId:row.caseId,expectedDefect:fixture.defective,originalAccepted:row.accepted,accepted:false,originalError:row.error??null};
  try{
   const parsed=auditBenchmarkReport(row.rawResponse??'');out.formatConformant=parsed.formatConformant;out.defectIdentified=parsed.report.defect===true;
   const reproduction=parsed.report.reproduce;
   if(fixture.defective&&typeof reproduction==='string'&&reproduction.length<12000){
    const bad=await runReproducer(fixture.bad,reproduction),good=await runReproducer(fixture.good,reproduction);
    out.failsSeed=!bad.passed&&!bad.infrastructureFailure;out.passesRepair=good.passed;
    out.accepted=out.defectIdentified&&out.failsSeed&&out.passesRepair;
   }else if(!fixture.defective)out.accepted=parsed.report.defect===false&&reproduction==='';
  }catch(error){out.error=error.message;}
  rows.push(out);
 }
 const usage=original.flatMap(r=>r.usage??[]),credits=usage.map(u=>u.copilotUsage?.totalNanoAiu).filter(Number.isFinite);
 const times=original.map(r=>r.elapsedMs).filter(Number.isFinite).sort((a,b)=>a-b);
 summaries.push({model:original[0]?.model,samples:rows.length,expectedSamples:corpus.length,accepted:rows.filter(r=>r.accepted).length,defectsIdentified:rows.filter(r=>r.expectedDefect&&r.defectIdentified).length,validDifferentialReproductions:rows.filter(r=>r.expectedDefect&&r.accepted).length,falsePositives:rows.filter(r=>!r.expectedDefect&&r.defectIdentified).length,formatNonconformances:rows.filter(r=>r.formatConformant!==true).length,unparseableOrMissing:rows.filter(r=>r.error).length,p95Ms:times[Math.ceil(times.length*.95)-1]??null,workerAiCreditsObserved:credits.length?credits.reduce((a,b)=>a+b,0)/1e9:null,usageEvents:usage.length,creditEvents:credits.length});
 details.push({model:original[0]?.model,rows});
}
const report={directory,scoredAt:new Date().toISOString(),protocol:'offline-semantic-rescore-v1',limitation:'Same raw responses and unchanged assertions. Missing markers/trailing notes count separately as format violations; no repaired or fabricated model answers. Interrupted corpora remain partial. Finite synthetic evidence, not comparative certification.',summaries,details};
await writeFile(path.join(directory,'semantic-rescore.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({directory,summaries},null,2));
