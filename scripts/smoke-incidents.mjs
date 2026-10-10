import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchMcp} from './testing/mcp-client.mjs';
import {buildSessionTrace,aggregateSupervisorFacade} from '../dist/trace.js';

test('public issue discovery, sanitized durable append, failed write and explicit new acceptance contract without SDK',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'orch-incidents-')),repo=path.join(root,'repo'),workspace=path.join(root,'workspace'),logs=path.join(root,'logs');
 await mkdir(repo);execFileSync('git',['init','-q',repo]);
 const server=path.join(root,'server.mjs');await writeFile(server,`import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};import {buildServer} from ${JSON.stringify(pathToFileURL(path.resolve('dist/index.js')).href)};serveStdio(()=>buildServer({surface:'supervisor',getClient:async()=>{throw Error('NO_SDK_ALLOWED')}}));`);
 const client=launchMcp(process.execPath,[server],{cwd:repo,env:{...process.env,ORCHESTRATOR_REPO:repo,ORCHESTRATOR_WORKSPACE:workspace,ORCHESTRATOR_AUTO_WORKSPACE:'0',ORCHESTRATOR_SPRINTS_ROOT:root,ORCHESTRATOR_DIAGNOSTICS_DIR:logs}});
 try {
  await client.initialize();assert((await client.rpc('tools/list',{})).tools.some(t=>t.name==='work_report_issue'));
  const runtime=await client.call('work_usage',{kind:'runtime'});assert.equal(runtime.sourceMetadataOnly,true);assert.equal(runtime.loadedBytesAttested,false);assert.ok(runtime.tools.includes('work_report_issue'));assert.equal(path.resolve(runtime.moduleRoot),path.resolve('.'));assert.equal(typeof runtime.pid,'number');
  const input={category:'authorization=private',tool:'token=private',message:'failed Bearer secret123',details:{apiKey:'secretValue',evidence:'password=private'}};
  const result=await client.call('work_report_issue',input);assert.equal(result.recorded,true);assert.ok(result.incidentId);
  const content=await readFile(path.join(logs,'mcp-incidents.jsonl'),'utf8');assert(!/private|secret123|secretValue/.test(content));assert.equal(JSON.parse(content.trim()).incidentId,result.incidentId);
  const begin={client:'fixture',repo,objectiveKey:'public-tool',title:'Public issue reporting',goal:'Register and persist incidents'};
  for(const acceptanceCriteria of [undefined,[],[' '],['valid','']]) {
   const repair=await client.call('work_begin',{...begin,acceptanceCriteria});assert.equal(repair.reason,'work_begin_arguments_required');assert.deepEqual(repair.missing,['acceptanceCriteria']);assert(JSON.stringify(repair).length<2000);
  }
  assert((await readFile(path.join(logs,'mcp-incidents.jsonl'),'utf8')).includes('facade_blocked'));
  const criteria=['tools/list includes work_report_issue; calling it persists a sanitized incident'];
  const opened=await client.call('work_begin',{...begin,acceptanceCriteria:criteria});assert.ok(opened.taskId,JSON.stringify(opened));assert.equal(opened.acceptanceAssurance.explicitContract,true);
  const task=JSON.parse(await readFile(path.join(opened.workspace,'.orchestrator/tasks',opened.taskId+'.json'),'utf8'));assert.deepEqual(task.acceptanceCriteria,criteria);
  for(const severity of ['fatal','critical','warn']){
   const result=await client.call('work_report_issue',{category:'synthetic-severity',message:'fixture',severity});assert.equal(result.recorded,true);
   const saved=(await readFile(path.join(logs,'mcp-incidents.jsonl'),'utf8')).trim().split('\n').map(JSON.parse).find(row=>row.incidentId===result.incidentId);assert.equal(saved.severity,severity==='warn'?'warning':'error');
  }
  // A failed public append cannot be acknowledged as success, even though internal logging is fail-safe.
  await rm(logs,{recursive:true});await writeFile(logs,'not a directory');
  const failed=await client.call('work_report_issue',{category:'storage',message:'cannot write'});assert.equal(failed.recorded,false);assert.equal(failed.reason,'incident_persistence_failed');assert.equal(failed.next.stop,true);
 } finally {await client.close();await rm(root,{recursive:true,force:true});}
});

test('Git sequence has one failed-push retry, not four repeated-tool retries',()=>{
 const marker={kind:'supervisor.turn',runId:'turn',boundarySource:'begin_supervisor_turn',createdAt:'2026-10-08T00:00:00Z'};
 const calls=['status','bundle','commit_changes','push','push'].map((action,i)=>({kind:'supervisor.facade.call',tool:'work_git',action,client:'fixture',taskId:'T',requestId:'R',success:i!==3,failureClass:i===3?'contract':null,createdAt:`2026-10-08T00:00:0${i+1}Z`}));
 calls[4].operationKey='push-1';
 const report=buildSessionTrace([marker,...calls]);assert.equal(report.supervisor.retries,1);assert.equal(report.supervisor.sameToolRepairs,1);assert.equal(report.supervisor.schemaProbeLikeRetries,1);
 const distinct=buildSessionTrace([marker,...calls.map((c,i)=>({...c,action:i===4?'log':c.action}))]);assert.equal(distinct.supervisor.retries,0);
 const legacy=buildSessionTrace([marker,...calls.map(({action,...c})=>c)]);assert.equal(legacy.supervisor.retries,1);
});

test('whole scenario retains failures from an earlier objective; latest boundary is not scenario scope',()=>{
 const call=(action,second,taskId,requestId,success=true)=>({kind:'supervisor.facade.call',tool:'work_git',action,taskId,requestId,client:'fixture',success,failureClass:success?null:'contract',createdAt:`2026-10-08T00:00:${String(second).padStart(2,'0')}Z`});
 const first=[call('status',1,'T1','R1'),call('push',2,'T1','R1',false),call('push',3,'T1','R1')];
 const second=[call('push',5,'T2','R2'),call('status',6,'T2','R2')];
 const markers=[{kind:'supervisor.turn',runId:'turn1',createdAt:'2026-10-08T00:00:00Z'},{kind:'supervisor.turn',runId:'turn2',createdAt:'2026-10-08T00:00:04Z'}];
 const last=buildSessionTrace([...markers,...first,...second]);
 assert.equal(last.supervisor.calls,2);assert.equal(last.supervisor.failures,0);assert.equal(last.supervisor.retries,0);
 const whole=aggregateSupervisorFacade([...first,...second]);
 assert.equal(whole.calls,5);assert.equal(whole.failures,1);assert.equal(whole.contractErrors,1);assert.equal(whole.retries,1);
 assert.equal(aggregateSupervisorFacade([first[1],second[0]]).retries,0,'different task/request is not a retry');
});
