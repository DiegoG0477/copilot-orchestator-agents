import test from 'node:test';import assert from 'node:assert/strict';import {runReproducer} from './lib/audit-reproducer.mjs';
import {auditBenchmarkReport} from './lib/audit-benchmark-report.mjs';
test('Benchmark retains semantic JSON separately from trailing format violations',()=>{
 const report={defect:true,explanation:'brace } and quote "',reproduce:'assert.equal(sut.price(0),0);'};
 const raw='AUDIT_BENCH_JSON: '+JSON.stringify(report);
 assert.deepEqual(auditBenchmarkReport(raw).report,report);
 assert.equal(auditBenchmarkReport(raw).formatConformant,true);
 assert.equal(auditBenchmarkReport(raw+'\nScope note').formatConformant,false);
 assert.deepEqual(auditBenchmarkReport(JSON.stringify(report)).report,report);
 assert.equal(auditBenchmarkReport(JSON.stringify(report)).formatConformant,false);
 assert.throws(()=>auditBenchmarkReport(raw+' AUDIT_BENCH_JSON: {}'),/MARKER_INVALID/);
 assert.throws(()=>auditBenchmarkReport('AUDIT_BENCH_JSON: {"defect":'),/INCOMPLETE_JSON/);
});
test('Identical assertions execute imported real bad and repaired implementations',async()=>{
 const bad='function price(n){return n||10}',good='function price(n){return n===undefined?10:n}',check='assert.equal(sut.price(0),0);';const seed=await runReproducer(bad,check),repair=await runReproducer(good,check);assert.equal(seed.passed,false);assert.equal(seed.infrastructureFailure,false,'DEBUG-SANDBOX '+JSON.stringify({error:seed.error,err:seed.error}));assert.equal(repair.passed,true);
 const copied='function price(n){return n||10};assert.equal(price(0),0);';assert.equal((await runReproducer(bad,copied)).passed,false);assert.equal((await runReproducer(good,copied)).passed,false);
 assert.equal((await runReproducer(good,"sut.price=()=>10;")).passed,false);
});

test('fixed cohort early rejection holds even with perfect remaining cases',async()=>{
 const {fixedCohortRejection}=await import('./lib/audit-benchmark-report.mjs');const policy={minAcceptances:20,contractFailureMax:.02,p95RatioMax:1.5};const ok={accepted:true,formatConformant:true,elapsedMs:1};
 assert.deepEqual(fixedCohortRejection([{...ok,elapsedMs:200}],20,policy,100),[]);
 for(const prefix of [[{...ok,elapsedMs:200},{...ok,elapsedMs:160}],[{...ok,formatConformant:false}],[{...ok,accepted:false}]]){
  const before=fixedCohortRejection(prefix,20,policy,100),complete=[...prefix,...Array.from({length:20-prefix.length},()=>ok)];assert(before.length);assert.deepEqual(fixedCohortRejection(complete,20,policy,100),before);
 }
});
