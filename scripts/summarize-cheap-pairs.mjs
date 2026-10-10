#!/usr/bin/env node
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';import {fileURLToPath} from 'node:url';
import {readRegistration,compareCheapPair} from './cheap-pair-protocol.mjs';
const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
export function summarizePairs(pairs){
 const familyNames=[...new Set(pairs.map(p=>p.family))];
 const result={generatedAt:new Date().toISOString(),pairs:pairs.length,distinctTaskKeys:new Set(pairs.map(p=>p.taskKey)).size,
  distinctDifficultyVectors:new Set(pairs.map(p=>JSON.stringify(p.assessment.features))).size,families:{},calibrated:false,
  policyChanged:false,scoreSelectsModel:false,
  limits:['Local finite oracles and declared comparisons still require source/receipt review.','Tasks within a family and shared clients are clustered, not independent replicas.','Unobserved supervisor credits prohibit total-cost regret.','A handful of tasks and repeated feature vectors cannot identify eight difficulty weights.','No automatic escalation on infrastructure, contract or oracle failures.']};
 for(const family of familyNames){const ps=pairs.filter(p=>p.family===family);const row={distinctTasks:new Set(ps.map(p=>p.taskKey)).size,clients:[...new Set(ps.map(p=>p.client))],discordance:{},variants:{}};
  for(const p of ps)row.discordance[p.oracleDiscordance]=(row.discordance[p.oracleDiscordance]??0)+1;
  for(const variant of ['bounded','coupled']){
   const arms=ps.flatMap(p=>p.arms.filter(a=>a.variant===variant)),observed=arms.filter(a=>a.workerCredits!==null),resolved=arms.filter(a=>a.oraclePassed===true&&a.durableClosed),supervised=arms.filter(a=>a.supervisorCredits!==null);
   const totalWorkerCredits=observed.reduce((n,a)=>n+a.workerCredits,0);
   row.variants[variant]={arms:arms.length,oraclePassed:arms.filter(a=>a.oraclePassed===true).length,resolved:resolved.length,unobservedQuality:arms.filter(a=>a.oraclePassed===null).length,
    observedModels:[...new Set(arms.map(a=>a.observedModel).filter(Boolean))],meanSeconds:mean(arms.map(a=>a.durationMs/1000)),meanWorkerCredits:mean(observed.map(a=>a.workerCredits)),observedWorkerCredits:totalWorkerCredits,workerCreditSamples:observed.length,
    workerCreditsPerResolvedTask:observed.length===arms.length&&resolved.length?totalWorkerCredits/resolved.length:null,meanSupervisorCredits:mean(supervised.map(a=>a.supervisorCredits)),supervisorCreditSamples:supervised.length,
    facadeFailures:arms.reduce((n,a)=>n+(a.friction?.failures??0),0),contractErrors:arms.reduce((n,a)=>n+(a.friction?.contractErrors??0),0),schemaProbes:arms.reduce((n,a)=>n+(a.friction?.schemaProbeLikeRetries??0),0),recoveries:arms.reduce((n,a)=>n+a.recoveries,0),
    failureCauses:arms.reduce((counts,a)=>{for(const cause of a.failureCauses)counts[cause]=(counts[cause]??0)+1;return counts;},{})};
  }
  row.modelAttributedDiscordances=ps.filter(p=>p.modelAttributionDeclared).length;
  row.totalCostRegretKnown=ps.filter(p=>p.regret!==null).length;
  row.interpretation='Descriptive paired outcomes only. Concordance does not prove equivalence, and a discordance needs attributed cause review.';
  result.families[family]=row;
 }
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const args=process.argv.slice(2),at=args.indexOf('--output'),output=at<0?null:args[at+1],files=at<0?args:args.slice(0,at);if(!files.length||at>=0&&!output)throw Error('Supply comparison files and optional --output FILE');const pairs=[];
 for(const file of files){const declared=JSON.parse(await readFile(file,'utf8')),registration=await readRegistration(path.join(path.dirname(file),'registration.json'));pairs.push(compareCheapPair(registration,{arms:declared.arms}));}
 const summary=summarizePairs(pairs),text=JSON.stringify(summary,null,2)+'\n';if(output)await writeFile(output,text,{flag:'wx'});else console.log(text);
 }catch(error){console.error(error.message);process.exitCode=1;}
}
