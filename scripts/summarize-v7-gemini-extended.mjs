#!/usr/bin/env node
// Preserve the flawed family and its cost; explicitly adjudicate, never rewrite raw results.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
const [original,corrected,output]=process.argv.slice(2);
if(!original||!corrected||!output)throw Error('Usage: original-directory corrected-directory output.json');
const sha=s=>createHash('sha256').update(s).digest('hex');
async function load(root){
 const raw=await readFile(path.join(root,'gemini-3.8-flash.json'),'utf8');
 const corpus=await readFile(path.join(root,'corpus.json'),'utf8');
 return {root,rawSha256:sha(raw),corpusFileSha256:sha(corpus),manifest:JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8')),rows:JSON.parse(raw)};
}
const a=await load(original),b=await load(corrected);
if(a.rows.length!==72||b.rows.length!==6||b.rows.some(r=>!r.caseId.startsWith('atomic-batch-')))throw Error('INCOMPLETE_COHORT');
const excluded=a.rows.filter(r=>r.caseId.startsWith('atomic-batch-'));
const effective=[...a.rows.filter(r=>!r.caseId.startsWith('atomic-batch-')),...b.rows];
const compact=r=>({caseId:r.caseId,expectedDefect:r.expectedDefect,accepted:r.accepted,formatConformant:r.formatConformant??false,error:r.error??null,rawResponse:r.rawResponse,report:r.report??null,failsSeed:r.failsSeed??null,passesRepair:r.passesRepair??null,elapsedMs:r.elapsedMs,usage:(r.usage??[]).map(u=>({apiCallId:u.apiCallId,inputTokens:u.inputTokens,outputTokens:u.outputTokens,reasoningTokens:u.reasoningTokens,cacheReadTokens:u.cacheReadTokens,cacheWriteTokens:u.cacheWriteTokens,totalNanoAiu:u.copilotUsage?.totalNanoAiu??null,tokenDetails:u.copilotUsage?.tokenDetails??[]}))});
function stats(rows){
 const usage=rows.flatMap(r=>r.usage??[]),sum=k=>usage.reduce((n,u)=>n+(u[k]??0),0),times=rows.map(r=>r.elapsedMs).sort((a,b)=>a-b);
 return {samples:rows.length,accepted:rows.filter(r=>r.accepted).length,defects:rows.filter(r=>r.expectedDefect).length,validDifferentialReproductions:rows.filter(r=>r.expectedDefect&&r.failsSeed&&r.passesRepair).length,cleanCases:rows.filter(r=>!r.expectedDefect).length,cleanAccepted:rows.filter(r=>!r.expectedDefect&&r.accepted).length,reportedDefectsOnClean:rows.filter(r=>!r.expectedDefect&&r.report?.defect).length,protocolFailures:rows.filter(r=>!r.formatConformant||r.error).length,usageEvents:usage.length,credits:usage.reduce((n,u)=>n+(u.copilotUsage?.totalNanoAiu??0),0)/1e9,inputTokens:sum('inputTokens'),outputTokens:sum('outputTokens'),reasoningTokensReportedSeparately:sum('reasoningTokens'),p95Ms:times[Math.ceil(times.length*.95)-1]??null};
}
const report={documentedAt:new Date().toISOString(),model:'gemini-3.8-flash',provider:'github',purpose:'benchmark',productionPromotion:false,protocol:'extended-v5-with-explicit-v6-family-correction',limitations:['12 related defect families, not 72 independent production tasks.','All assertions import real candidate symbols; unchanged assertions run on bad and repaired modules.','Original atomic-batch contract allowed duplicate keys; its clean label was wrong. Exclude all six original family cases, retain calls and credits; use six v6 unique-key reruns.','The remaining map-role-context-clean failure is protocol: raw answer includes then before JSON, matching an ambiguity in the prompt. Do not silently repair or count as accepted.','No live repository admission comparison and no automatic model promotion. Reasoning tokens are not added again to billed output.'],sources:[{...a,rows:undefined},{...b,rows:undefined}],effective:stats(effective),actualSpendAllCalls:stats([...a.rows,...b.rows]),byVariant:Object.fromEntries(['compact','context','injection'].map(v=>[v,stats(effective.filter(r=>r.caseId.includes('-'+v+'-')))])),excludedOriginalRows:excluded.map(compact),effectiveRows:effective.map(compact)};
await writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({output,effective:report.effective,actualSpendAllCalls:report.actualSpendAllCalls,byVariant:report.byVariant},null,2));
