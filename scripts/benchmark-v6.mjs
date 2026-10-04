import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {routeCapabilities} from '../dist/capability-router.js';
import {promptFrame} from '../dist/prompt-frame.js';
import {ContextBudgetManager} from '../dist/context-budget.js';
import {stats} from '../dist/capability-evals.js';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
const cases=[
 ['Quarkus exception',{intent:'fix NullPointerException in Quarkus service',role:'implementation'},r=>r.builtins.includes('debug-pack')&&!r.overlays.includes('ui-core')],
 ['Quarkus integration failure',{intent:'integration failure in Quarkus',role:'implementation'},r=>r.builtins.includes('debug-pack')],
 ['ZombieBox dispatch',{intent:'ZombieBox helper runtime regression',role:'implementation',files:['launcher.ts']},r=>r.builtins.includes('debug-pack')&&r.designDriver==='none'],
 ['Next performance',{intent:'fix Next frontend rendering regression',frameworks:['next'],role:'implementation'},r=>r.overlays.includes('react-best-practices')&&r.reactCategories.includes('rerender')],
 ['new landing',{intent:'create new landing page',frameworks:['next'],role:'implementation'},r=>r.designDriver==='openai-frontend'],
 ['reference landing',{intent:'create new landing page',frameworks:['next'],visualReference:true,role:'implementation'},r=>r.designDriver==='visual-reference'&&r.workflows.includes('image-to-code')],
 ['repo design',{intent:'redesign frontend',hasDesignProfile:true,role:'implementation'},r=>r.designDriver==='repo-design'],
 ['explicit direction',{intent:'redesign frontend',hasDesignProfile:true,visualReference:true,explicitDesign:true,role:'implementation'},r=>r.designDriver==='explicit-user'],
 ['tiny overflow',{intent:'small CSS overflow fix',files:['x.css'],role:'implementation'},r=>r.designDriver==='none'&&r.overlays.includes('ui-core')],
 ['aria',{intent:'fix aria-label on button',role:'implementation'},r=>r.designDriver==='none'],
 ['backend feature',{intent:'add Quarkus endpoint',role:'implementation'},r=>!r.builtins.includes('debug-pack')&&r.designDriver==='none'],
 ['CSV utility',{intent:'split CSV by OC',role:'implementation',executionMode:'ADHOC_UTILITY'},r=>r.overlays.length===0&&r.enforcedBuiltins.join(',')==='context-budget'],
 ['analysis only',{intent:'analyze frontend design',role:'scout',executionMode:'ANALYSIS_ONLY'},r=>r.workflows.length===0],
 ['manual backend',{intent:'add service',role:'implementation',capabilityMode:'manual',capabilities:['solid']},r=>r.overlays.join(',')==='solid'],
 ['off',{intent:'redesign landing page',role:'implementation',capabilityMode:'off'},r=>r.overlays.length===0],
 ['UI audit',{intent:'audit landing page',frameworks:['next'],role:'validator'},r=>r.overlays.includes('web-design-guidelines')&&r.designDriver==='none'],
 ['writer',{intent:'document new landing page',role:'writer'},r=>!r.overlays.includes('taste')&&!r.overlays.includes('web-design-guidelines')],
 ['scout',{intent:'inspect React rendering bug',frameworks:['react'],role:'scout'},r=>r.overlays.length===0],
 ['existing style',{intent:'add backend handler',role:'implementation',hasCodeProfile:true},r=>r.overlays.includes('repo-style')],
 ['security',{intent:'fix credential injection vulnerability',role:'implementation'},r=>r.overlays.includes('security-owasp')],
 ['performance',{intent:'reduce service latency',role:'implementation'},r=>r.overlays.includes('performance')],
 ['bundles',{intent:'reduce frontend bundle imports',role:'implementation',frameworks:['react']},r=>r.reactCategories.includes('bundle')],
 ['fetch',{intent:'frontend async server fetch waterfall',role:'implementation',frameworks:['next']},r=>r.reactCategories.includes('async')&&r.reactCategories.includes('server')],
 ['CSS last path',{intent:'update tokens',role:'implementation',files:['style.css','service.java']},r=>r.overlays.includes('ui-core')],
 ['mechanical',{intent:'mechanical rename failing_test field',role:'implementation'},r=>!r.builtins.includes('debug-pack')],
 ['docs only',{intent:'docs-only explain regression',role:'implementation'},r=>!r.builtins.includes('debug-pack')],
 ['TDD explicit',{intent:'add feature',role:'implementation',capabilities:['tdd'],testsAllowed:true,hasTestHarness:true},r=>r.overlays.includes('tdd')],
 ['gpt creative',{intent:'create marketing landing page',role:'implementation',designDriver:'gpt-taste',capabilities:['gpt-taste']},r=>r.designDriver==='gpt-taste'&&!r.overlays.includes('taste')],
 ['reference overrides taste',{intent:'redesign landing',role:'implementation',visualReference:true,capabilities:['taste']},r=>r.designDriver==='visual-reference'&&!r.overlays.includes('taste')],
 ['greenfield discovery',{intent:'greenfield unspecified behavior',role:'planner'},r=>r.workflows.includes('brainstorming')],
 ['explicit bug skips brainstorming',{intent:'fix bug in greenfield feature',role:'implementation'},r=>!r.workflows.includes('brainstorming')],
 ['conservative trivial',{intent:'fix dashboard click handler',role:'implementation'},r=>r.designDriver==='none'],
];
const routes=cases.map(([name,input,check])=>{const start=performance.now(),result=routeCapabilities(input);return {name,pass:check(result),modelCalls:result.modelCalls,durationMs:performance.now()-start};});
assert.ok(routes.every(c=>c.pass),JSON.stringify(routes.filter(c=>!c.pass)));assert.ok(routes.filter(c=>c.modelCalls===0).length/routes.length>=.9);
const tmp=await mkdtemp('/tmp/orch-v6-benchmark-');
try{
 const workloads=[];
 for(const name of ['ZombieBox','Quarkus']){
  const sample=[];
  for(let i=0;i<3;i++){
   const evidence=`${name}: known component boundaries and exact reproduction output. `.repeat(300);
   // Controlled baseline reflects repeated evidence in a V5-style continuation; it is not a paid V5.0.1 model replay.
   const baseline='WORKER CONTRACT\n'+evidence+'\nTASK\nrepair bounded component\n'+evidence;
   const budget=new ContextBudgetManager();const start=performance.now();const observation=await budget.observation(tmp,{taskId:name},'repo_read',{output:evidence});
   const first=promptFrame('implementation','WORKER CONTRACT',[],{taskId:name,objective:'repair bounded component'},JSON.stringify(observation));
   const next=promptFrame('implementation','WORKER CONTRACT',[],{taskId:name,objective:'repair bounded component'},'validate exact repair',first.capsuleHash);
   assert.equal(first.stablePrefixHash,next.stablePrefixHash);assert.ok(next.continuationDelta);assert.ok(budget.maskedObservations>0);
   sample.push({baselineEstimatedInputTokens:Math.ceil(baseline.length/4),adaptiveEstimatedInputTokens:Math.ceil((first.prompt+next.prompt).length/4),wallMs:performance.now()-start,maskedCharacters:budget.maskedCharacters});
  }
  workloads.push({name,configuration:'controlled local V5-style repeated-evidence baseline vs Adaptive Context; 3 repetitions',estimatedInputTokens:{baseline:stats(sample.map(s=>s.baselineEstimatedInputTokens)),adaptive:stats(sample.map(s=>s.adaptiveEstimatedInputTokens))},wallMs:stats(sample.map(s=>s.wallMs)),masking:stats(sample.map(s=>s.maskedCharacters)),stablePrefixVerified:true,cacheReadShare:null,aiCredits:null,rollovers:null,acceptedCriteria:null,nativeModelWorkloadExecuted:false});
 }
 const report={kind:'V6_INTERNAL_BENCHMARK',router:{cases:routes.length,passed:routes.filter(c=>c.pass).length,zeroModelRate:routes.filter(c=>c.modelCalls===0).length/routes.length,results:routes},workloads,limitations:'Token counts are consistent character-based estimates. No model savings, cache hit rate or production quality inferred from local fixtures.'};
 const at=process.argv.indexOf('--output');if(at>=0){if(!process.argv[at+1])throw new Error('Output path required');await writeFile(process.argv[at+1],JSON.stringify(report,null,2)+'\n');}
 console.log(JSON.stringify(report,null,2));
}finally{await rm(tmp,{recursive:true,force:true});}
