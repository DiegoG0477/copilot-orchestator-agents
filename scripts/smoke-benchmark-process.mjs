import {test} from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {once} from 'node:events';import {descendantSnapshot,signalSnapshot,providerQuotaFailure,benchmarkFinalResponse,rootcauseFinalCheck} from './benchmark-process.mjs';
test('benchmark deadline terminates detached descendants without signaling the test runner',async()=>{
 const child=spawn(process.execPath,['-e',"const {spawn}=require('child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'}); console.log(c.pid);setInterval(()=>{},1000)"],{stdio:['ignore','pipe','ignore'],detached:true});
 const [chunk]=await once(child.stdout,'data'),grandchild=Number(chunk.toString().trim()),targets=descendantSnapshot(child.pid);assert(targets.some(r=>r.pid===grandchild));assert(!targets.some(r=>r.pid===process.pid));
 const exited=once(child,'exit');signalSnapshot(targets,'SIGTERM');await exited;signalSnapshot(targets,'SIGKILL');
 // Killing the exited snapshot is idempotent, and PID identities remain bound.
 signalSnapshot(targets,'SIGKILL');
});

test('offline fixtures do not leak the deliberately failing small-task test into visual work',async()=>{
 const {mkdtemp,readFile,access,rm}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 const dir=await mkdtemp(path.join(os.tmpdir(),'orch-fixture-isolation-'));
 try{
  const {stdout}=await promisify(execFile)(process.execPath,['scripts/benchmark-clients.mjs','--prepare-only','--scenarios','small,visual','--clients','codex','--output-root',dir]);
  const root=JSON.parse(stdout.trim().split('\n').at(-1)).root;
  assert.match(await readFile(path.join(root,'codex-small/repo/bench/check.mjs'),'utf8'),/BENCH_CHECK_OK/);
  await assert.rejects(access(path.join(root,'codex-visual/repo/bench/check.mjs')),/ENOENT/);
  await assert.rejects(access(path.join(root,'codex-small/repo/bench/reference.png')),/ENOENT/);
  await access(path.join(root,'codex-visual/repo/bench/reference.png'));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('quota abort recognizes real client failures without matching prompt/documentation mentions',()=>{
 for(const event of [
  {type:'session.error',data:{errorCode:'quota_exceeded'}},
  {step_update:{step_type:'tool',state:'ERROR',tool_info:{output:'You have exceeded your monthly quota (Request ID: fixture)'}}},
  {step_update:{step_type:'tool',state:'DONE',tool_info:{output:JSON.stringify({blocked:true,reason:'model_quota_exhausted'})}}},
  {item:{type:'mcp_tool_call',result:{content:[{type:'text',text:'You have exceeded your monthly quota (Request ID: fixture)'}]}}}
 ])assert.equal(providerQuotaFailure(event),true);
 assert(!providerQuotaFailure({type:'user',message:'quota_exceeded'}));
 assert(!providerQuotaFailure({item:{type:'mcp_tool_call',result:{content:[{text:'Documentation explains model_quota_exhausted errors.'}]}}}));
});


test('diagnostic benchmarks grade the final answer, never keyword echoes in prompts or late artifacts',()=>{
 const events=[{type:'user.message',data:{content:'OTP metadata rollback scope_helpers'}},{type:'assistant.message',data:{content:'No pude completar el diagnóstico; no tengo evidencia sobre OTP metadata.'}}].map(JSON.stringify).join('\n');
 assert(!rootcauseFinalCheck(benchmarkFinalResponse(events)));
 assert(!rootcauseFinalCheck('Diagnóstico **incompleto y bloqueado**. scope_helpers.require_finding_access, OTP metadata y rollback siguen pendientes.'));
 assert(!rootcauseFinalCheck('OTP metadata rollback require_finding_access: su cuerpo no quedó legible.'));
 assert(rootcauseFinalCheck('scope_helpers.require_finding_access rejects missing metadata. OTP reset is unjustified; rollback uses the preimage.'));
 assert(providerQuotaFailure({item:{type:'mcp_tool_call',result:{content:[{text:JSON.stringify({result:{reason:'model_quota_exhausted'}})}]}}}));
});

 test("Copilot nested MCP quota errors stop the matrix",()=>{assert(providerQuotaFailure({type:"tool.execution_complete",data:{result:{content:[{text:JSON.stringify({result:{reason:"model_quota_exhausted"}})}]}}}));});
