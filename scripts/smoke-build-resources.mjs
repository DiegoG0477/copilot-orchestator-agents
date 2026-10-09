import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { buildResourceEnvironment, buildResourceMetrics } from '../dist/build-resource.js';
import { protectedExec, sandboxArgs } from '../dist/workerexec.js';

const run = (program,args,options={}) => {
 const child=spawn(program,args,{...options,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
 child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>resolve({code,stdout,stderr}));});
 return {child,done,output:()=>stdout};
};
const waitFor=async predicate=>{const end=Date.now()+10000;while(!predicate()){assert(Date.now()<end,'fixture readiness timeout');await new Promise(r=>setTimeout(r,20));}};

test('Next build lock spans host and sandbox; unrelated Node proceeds and SIGKILL releases it',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-build-resource-test-'));
 const cli=path.join(root,'node_modules/next/dist/bin/next');
 const live=[];
 const previous=process.env.ORCHESTRATOR_BENCHMARK_NEXT_BUILDS;
 try{
  await mkdir(path.dirname(cli),{recursive:true});
  await writeFile(cli,"console.log('START '+Date.now());setTimeout(()=>console.log('END '+Date.now()),Number(process.argv[3]||100));\n");
  await writeFile(path.join(root,'package.json'),JSON.stringify({scripts:{build:'node node_modules/next/dist/bin/next build 200'}}));
  execFileSync('git',['init','-q',root]);
  delete process.env.ORCHESTRATOR_BENCHMARK_NEXT_BUILDS;
  const normalArgs=sandboxArgs(root,'.',[],process.execPath,['-e','0'],{sandboxMode:'implementation'});
  assert(!normalArgs.includes('NODE_OPTIONS'),'normal MCP must not inject a build lock');
  assert(!normalArgs.some(x=>x.includes('/run/orchestrator-resources')),'normal MCP must not mount benchmark resources');
  process.env.ORCHESTRATOR_BENCHMARK_NEXT_BUILDS='1';
  const env=buildResourceEnvironment({...process.env,NODE_OPTIONS:'--no-warnings'});assert.match(env.NODE_OPTIONS,/--no-warnings/);
  const holder=run(process.execPath,[cli,'build','10000'],{env});live.push(holder.child);await waitFor(()=>holder.output().includes('START'));
  const ordinary=await run(process.execPath,['-e',"console.log('UNRELATED_OK')"],{env}).done;
  assert.equal(ordinary.code,0);assert.match(ordinary.stdout,/UNRELATED_OK/);assert.deepEqual(buildResourceMetrics(ordinary.stderr).buildResourceWaits,[]);
  const other=path.join(root,'other-project');await mkdir(other);
  await writeFile(path.join(other,'package.json'),JSON.stringify({scripts:{build:'node -e "console.log(123)"'}}));
  const otherBuild=await run('npm',['run','build'],{cwd:other,env}).done;
  assert.equal(otherBuild.code,0,otherBuild.stderr);assert.match(otherBuild.stdout,/123/);assert.equal(buildResourceMetrics(otherBuild.stderr).buildResourceWaits.length,0);
  const dev=await run(process.execPath,[cli,'dev','1'],{env}).done;assert.equal(dev.code,0);assert.equal(buildResourceMetrics(dev.stderr).buildResourceWaits.length,0);
  const waiter=run(process.execPath,[cli,'build','100'],{env});live.push(waiter.child);
  await new Promise(r=>setTimeout(r,150));assert.equal(waiter.output(),'');waiter.child.kill('SIGKILL');await waiter.done;
  const expired=await protectedExec(root,'node',[cli,'build','1'],'.',1000,{sandboxMode:'implementation',networkPolicy:'none'});
  assert.equal(expired.timedOut,true);assert.doesNotMatch(expired.stdout,/START/);
  // This process uses a different PID namespace and readonly preload mount.
  let sandboxDone=false;
  const sandbox=protectedExec(root,'bash',['-c','npm run build'],'.',10000,{sandboxMode:'implementation',networkPolicy:'none'}).then(r=>{sandboxDone=true;return r;});
  await new Promise(r=>setTimeout(r,400));assert.equal(sandboxDone,false);
  holder.child.kill('SIGKILL');await holder.done;
  const result=await sandbox;assert.equal(result.exitCode,0,result.stderr);assert.match(result.stdout,/START.*\nEND/s);
  assert.equal(buildResourceMetrics(result.stderr).buildResourceWaits.length,1);
  const subsequent=await run(process.execPath,[cli,'build','1'],{env}).done;assert.equal(subsequent.code,0,subsequent.stderr);
 }finally{if(previous===undefined)delete process.env.ORCHESTRATOR_BENCHMARK_NEXT_BUILDS;else process.env.ORCHESTRATOR_BENCHMARK_NEXT_BUILDS=previous;for(const child of live)if(child.exitCode===null)child.kill('SIGKILL');await rm(root,{recursive:true,force:true});}
});

test('concurrent independent build processes never overlap their execution intervals',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orch-build-overlap-'));const cli=path.join(root,'next/dist/bin/next');
 try{await mkdir(path.dirname(cli),{recursive:true});await writeFile(cli,"console.log('START '+Date.now());setTimeout(()=>console.log('END '+Date.now()),200);\n");
 const results=await Promise.all(Array.from({length:3},()=>run(process.execPath,[cli,'build'],{env:buildResourceEnvironment(process.env)}).done));
 const intervals=results.map(r=>{assert.equal(r.code,0,r.stderr);assert.equal(buildResourceMetrics(r.stderr).buildResourceWaits.length,1);return [...r.stdout.matchAll(/(?:START|END) (\d+)/g)].map(m=>Number(m[1]));}).sort((a,b)=>a[0]-b[0]);
 assert.equal(intervals.length,3);for(let i=1;i<intervals.length;i++)assert(intervals[i][0]>=intervals[i-1][1],JSON.stringify(intervals));
 }finally{await rm(root,{recursive:true,force:true});}
});
