#!/usr/bin/env node
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {balancerDirectory} from '../dist/balancer/config.js';
const files=process.argv.slice(2);
if(!files.length)files.push(path.join(balancerDirectory(),'evidence/benchmark-usage.jsonl'));
const requests=new Map();
for(const file of files){
 for(const line of (await readFile(file,'utf8')).split('\n').filter(Boolean)){
  const row=JSON.parse(line);if(!row.requestId)continue;
  const existing=requests.get(row.requestId);
  if(!existing||row.event==='request_finished')requests.set(row.requestId,row);
 }
}
const groups=new Map();
for(const row of requests.values()){
 const key=JSON.stringify([row.purpose,row.requestedModel]);
 const group=groups.get(key)??{purpose:row.purpose,model:row.requestedModel,requests:0,finished:0,httpErrors:0,requestsWithUsage:0,inputTokensObserved:0,outputTokensObserved:0,totalTokensObserved:0,servedRoutes:[]};
 group.requests++;if(row.event==='request_finished')group.finished++;
 if(row.httpStatus>=400||row.error)group.httpErrors++;
 if(row.usage){group.requestsWithUsage++;group.inputTokensObserved+=row.usage.prompt_tokens??0;group.outputTokensObserved+=row.usage.completion_tokens??0;group.totalTokensObserved+=row.usage.total_tokens??0;}
 if(row.routeProvider||row.routeModel){const route=JSON.stringify([row.routeProvider,row.routeModel]);if(!group.servedRoutes.includes(route))group.servedRoutes.push(route);}
 groups.set(key,group);
}
console.log(JSON.stringify({scope:'Measured benchmark HTTP only; excludes older unmetered and other user traffic',requests:requests.size,groups:[...groups.values()],copilotCreditsAvoided:null,savingsStatus:'Requires comparable accepted tasks; supervisor traffic is not worker credit savings'},null,2));
