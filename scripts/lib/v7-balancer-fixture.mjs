import {mkdir,readFile,writeFile,copyFile,chmod,readdir} from 'node:fs/promises';
import path from 'node:path';import os from 'node:os';
import {initialStore} from '../../dist/balancer/state.js';
import {loadBalancerConfig} from '../../dist/balancer/config.js';
export async function prepareBalancerFixture(directory,repo,mode='HYBRID'){
 const personal=path.join(os.homedir(),'.config/copilot-orchestrator'),catalog=JSON.parse(await readFile(path.join(personal,'providers.json'),'utf8'));
 await mkdir(path.join(directory,'secrets'),{recursive:true,mode:0o700});await copyFile(path.join(personal,'secrets/openadapter.key'),path.join(directory,'secrets/openadapter.key'));await chmod(path.join(directory,'secrets/openadapter.key'),0o600);
 await writeFile(path.join(directory,'providers.json'),JSON.stringify(catalog));await writeFile(path.join(directory,'projects.json'),JSON.stringify({[repo]:{dataClass:'public'}}));
 const config=await loadBalancerConfig();config.mode=mode;config.strict=false;config.audit.enforce=false;config.observedQuotas={enabled:false,refreshMinutes:5,ttlMinutes:10,minGoRemainingPct:10};
 await writeFile(path.join(directory,'balancer.json'),JSON.stringify(config));const store=initialStore(config);
 const evidence=[];for(const name of await readdir(path.join(personal,'evidence'))){if(!name.startsWith('byok-')||!name.endsWith('.json'))continue;const file=path.join(personal,'evidence',name);try{const value=JSON.parse(await readFile(file,'utf8'));if(value.passed)evidence.push({file,value});}catch{}}
 for(const [role,variant,modelId] of [['scout','configured','0G-Qwen3.7-max'],['cheap','bounded','0G-DeepSeek-v4-Flash'],['cheap','coupled','0G-Qwen3.7-max'],['mechanical','configured','0G-DeepSeek-v4-Flash'],['validator','configured','0G-DeepSeek-v4-Flash'],['writer','configured','0G-DeepSeek-v4-Flash'],['critic','configured','0G-GLM-5.1'],['agentic','configured','0G-Qwen3.7-max']]){
  const model=catalog.openadapter.catalog.find(m=>m.modelId===modelId),smoke=evidence.find(e=>e.value.modelId===modelId&&e.value.tools===true);
  if(model?.usableOnPlan!==true||!smoke)throw Error('BENCHMARK_CANDIDATE_UNVERIFIED:'+modelId);
  store.state.candidates.push({providerId:'openadapter',modelId,infrastructure:model.infrastructure,family:modelId.includes('DeepSeek')?'deepseek':modelId.includes('Qwen')?'qwen':'glm',role,variant,availability:'available',certification:'SHADOW',evidenceRefs:[smoke.file],capabilities:{tools:true,vision:model.vision,contextMax:model.contextMax},functionalRank:0,costPerAcceptance:null,acceptanceP50Ms:null,fallback:{providerId:'github',modelId:role==='cheap'?'claude-haiku-5.5':role==='mechanical'?'mai-code-1.1-flash':role==='agentic'?'grok-4.7':'gpt-6-luna',level:'FULL'}});
 }
 await writeFile(path.join(directory,'balancer-state.json'),JSON.stringify(store),{mode:0o600});
 return directory;
}
