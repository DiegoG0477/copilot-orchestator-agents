import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {ensureSprint,createTask} from '../dist/state.js';
import {setAppMode} from '../dist/app-mode.js';
import {importAppPlanSources,saveAppPlan} from '../dist/app-plan.js';
import {listArtifacts} from '../dist/artifacts.js';
import {aggregateSupervisorFacade} from '../dist/trace.js';

const run=promisify(execFile);

// Fixture: a git repo with one tracked file under src/docs and a bracketed Next.js route path.
async function fixture(fn){
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-v76-import-'));
  try{
    const repo=path.join(root,'repo'),workspace=path.join(root,'state');
    await mkdir(path.join(repo,'src/docs'),{recursive:true});
    await mkdir(path.join(repo,'app/[id]'),{recursive:true});
    await writeFile(path.join(repo,'src/docs/spec.md'),'# Spec\nFilter records.\n');
    await writeFile(path.join(repo,'app/[id]/page.tsx'),'export default function Page(){return null}\n');
    await run('git',['init','-q'],{cwd:repo});
    await run('git',['add','-A'],{cwd:repo});
    await ensureSprint({workspace});
    await createTask({workspace,repo,id:'T',goal:'Plan a change',title:'Plan'});
    await setAppMode(workspace,'T','plan','Plan only','request1','fixture');
    await fn({root,repo,workspace});
  }finally{await rm(root,{recursive:true,force:true});}
}

test('a batch with one invalid path imports nothing and lists every invalid path with suggestions',async()=>{
  await fixture(async({workspace})=>{
    const before=(await listArtifacts(workspace,'APP_PLAN_SOURCE','T')).length;
    const error=await importAppPlanSources(workspace,'T',[
      {name:'good-inline',text:'Requirement text'},
      {name:'missing-a',path:'docs/spec.md'},
      {name:'missing-b',path:'nope/none.md'},
    ]).then(()=>null,e=>e);
    assert.equal(error?.code,'APP_PLAN_IMPORT_INVALID');
    assert.deepEqual(error.invalid.map(i=>i.index),[1,2]);
    assert.deepEqual(error.invalid[0].suggestions,['src/docs/spec.md']);
    assert.deepEqual(error.invalid[1].suggestions,[]);
    assert.ok(error.invalid.every(i=>typeof i.reason==='string'&&i.reason.length>0));
    assert.equal((await listArtifacts(workspace,'APP_PLAN_SOURCE','T')).length,before,'no source may be saved from an invalid batch');
  });
});

test('a literal bracketed route path is read as text, not as a glob',async()=>{
  await fixture(async({workspace})=>{
    const {sources}=await importAppPlanSources(workspace,'T',[{name:'route',path:'app/[id]/page.tsx'}]);
    assert.equal(sources.length,1);
    assert.equal(sources[0].mimeType,'text/plain');
  });
});

test('a fully valid batch saves every source',async()=>{
  await fixture(async({workspace})=>{
    const {sources}=await importAppPlanSources(workspace,'T',[{name:'spec',path:'src/docs/spec.md'},{name:'note',text:'inline note'}]);
    assert.equal(sources.length,2);
  });
});

test('friction counters: blocked context, missing paths, repeated pagination, small pages and timing',()=>{
  const base={taskId:'T',client:'c',requestId:'r',success:true,createdAt:'2026-10-13T10:00:00.000Z',finishedAt:'2026-10-13T10:00:01.000Z',durationMs:1000};
  const runs=[
    {...base,tool:'work_status',operationClass:'polling',error:'work_context_required'},
    {...base,tool:'work_plan',action:'import',success:false,error:'ENOENT: no such file',operationClass:'operation'},
    {...base,tool:'work_plan',action:'read',artifactId:'A1',pageLimit:6000,operationClass:'artifact_pagination',createdAt:'2026-10-13T10:00:02.000Z',finishedAt:'2026-10-13T10:00:03.000Z'},
    {...base,tool:'work_plan',action:'read',artifactId:'A1',pageLimit:2000,operationClass:'artifact_pagination',createdAt:'2026-10-13T10:00:04.000Z',finishedAt:'2026-10-13T10:00:05.000Z'},
    {...base,tool:'work_plan',action:'read',artifactId:'A1',pageLimit:6000,operationClass:'artifact_pagination',createdAt:'2026-10-13T10:00:06.000Z',finishedAt:'2026-10-13T10:00:07.000Z'},
    {...base,tool:'work_plan',action:'read',artifactId:'A1',pageLimit:6000,operationClass:'artifact_pagination',createdAt:'2026-10-13T10:00:08.000Z',finishedAt:'2026-10-13T10:00:09.000Z'},
  ];
  const agg=aggregateSupervisorFacade(runs);
  assert.equal(agg.blockedContext,1);
  assert.equal(agg.pathNotFound,1);
  assert.equal(agg.repeatedRead,1,'only the fourth pagination of one artifact exceeds the budget of three');
  assert.equal(agg.smallPageReads,1);
  assert.equal(agg.durationMs.samples,6);
  assert.equal(agg.durationMs.mean,1000);
  assert.equal(agg.idleBetweenCallsMs.samples,4,'the first gap is negative (identical createdAt) and is not counted');
  assert.equal(agg.idleBetweenCallsMs.max,1000);
});

test('git diff reads expose name-only and stat summaries without patch bodies',async()=>{
  const {gitReadDetail}=await import('../dist/git-flex.js');
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-v76-git-'));
  try{
    await run('git',['init','-q'],{cwd:root});
    await run('git',['-c','user.email=t@t','-c','user.name=t','commit','--allow-empty','-qm','init'],{cwd:root});
    await writeFile(path.join(root,'a.txt'),'one\n');await writeFile(path.join(root,'b.txt'),'two\n');
    await run('git',['add','-A'],{cwd:root});await run('git',['-c','user.email=t@t','-c','user.name=t','commit','-qm','files'],{cwd:root});
    await writeFile(path.join(root,'a.txt'),'one changed\n');await writeFile(path.join(root,'b.txt'),'two changed\n');
    const names=gitReadDetail(root,'diff',{nameOnly:true}).content;
    assert.match(names,/^a\.txt$/m);assert.match(names,/^b\.txt$/m);assert.doesNotMatch(names,/^@@|^\+/m);
    const stat=gitReadDetail(root,'diff',{stat:true}).content;
    assert.match(stat,/a\.txt \|/);assert.doesNotMatch(stat,/^\+one/m);
    const patch=gitReadDetail(root,'diff',{paths:['a.txt']}).content;
    assert.match(patch,/^\+one changed$/m);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('gitRange imports every file changed in the range, and a bad range is refused before saving',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'orch-v76-range-'));
  try{
    const repo=path.join(root,'repo'),workspace=path.join(root,'state');
    await mkdir(repo);await mkdir(workspace);
    const git=(...args)=>run('git',['-c','user.email=t@t','-c','user.name=t',...args],{cwd:repo});
    await run('git',['init','-q'],{cwd:repo});
    await writeFile(path.join(repo,'base.md'),'base\n');await git('add','-A');await git('commit','-qm','base');
    await writeFile(path.join(repo,'feature.md'),'feature change\n');await git('add','-A');await git('commit','-qm','feature');
    await ensureSprint({workspace});
    await createTask({workspace,repo,id:'T',goal:'Plan a change',title:'Plan'});
    await setAppMode(workspace,'T','plan','Plan only','request1','fixture');
    const {sources}=await importAppPlanSources(workspace,'T',[{name:'changes',gitRange:'HEAD~1..HEAD'}]);
    assert.deepEqual(sources.map(s=>s.name),['HEAD~1..HEAD:feature.md']);
    await assert.rejects(importAppPlanSources(workspace,'T',[{name:'x',gitRange:'--output=/tmp/x'}]),error=>/APP_PLAN_GIT_RANGE_INVALID/.test(error.message));
    await assert.rejects(importAppPlanSources(workspace,'T',[{name:'x',gitRange:'HEAD..HEAD'}]),error=>/APP_PLAN_GIT_RANGE_EMPTY/.test(error.message));
  }finally{await rm(root,{recursive:true,force:true});}
});

test('a small text file is returned complete with a delivery receipt; a large one is not inlined',async()=>{
  await fixture(async({workspace})=>{
    const {sources}=await importAppPlanSources(workspace,'T',[{name:'note',text:'short note'},{name:'big',text:'x'.repeat(3001)}]);
    assert.equal(sources[0].complete,true);assert.equal(sources[0].content,'short note');
    assert.equal(sources[1].complete,undefined);assert.equal(sources[1].content,undefined);
    const receipts=await listArtifacts(workspace,'APP_PLAN_SOURCE_READ','T');
    assert.equal(receipts.length,1,'only the inlined source gets a receipt');
    assert.equal(receipts[0].payload.sourceId,sources[0].artifactId);
    assert.equal(receipts[0].payload.end,'short note'.length);
  });
});

test('a plan citing an unknown source id is refused and the message lists the valid ids',async()=>{
  await fixture(async({workspace})=>{
    const {sources}=await importAppPlanSources(workspace,'T',[{name:'spec',text:'Filter records by status.'}]);
    const plan={objective:'o',outOfScope:[],requirements:[{id:'R1',text:'Filter',sources:['ART-not-imported']}],phases:[{id:'P1',title:'t',details:'d',dependsOn:[],requirementIds:['R1'],validation:['tests pass']}],decisions:[],risks:[],openQuestions:[]};
    await assert.rejects(saveAppPlan(workspace,'T',plan),error=>/APP_PLAN_SOURCE_MISSING/.test(error.message)&&error.message.includes('ART-not-imported')&&error.message.includes(sources[0].artifactId));
  });
});
