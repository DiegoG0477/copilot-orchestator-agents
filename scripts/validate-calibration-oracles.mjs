// Validates each prospective calibration oracle: the stub must fail and the reference must pass.
// Usage: node scripts/validate-calibration-oracles.mjs   (exit 1 on any broken oracle)
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';import path from 'node:path';
import {pairedFixture,pairedTasks} from './benchmark-paired-fixtures.mjs';
import {referenceSolutions} from './calibration-reference-solutions.mjs';
import {round2References,round2Naive} from './calibration-reference-solutions-round2.mjs';
const references={...referenceSolutions,...round2References};

async function materialize(id,overrides={}){
  const f=pairedFixture(id);const root=await mkdtemp(path.join(os.tmpdir(),'orch-oracle-'));
  for(const [rel,body] of Object.entries({...f.files,...overrides})){const file=path.join(root,rel);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,body);}
  return {root,owned:f.owned};
}
const run=root=>spawnSync(process.execPath,['bench/check.mjs',root],{cwd:root,encoding:'utf8'});

let broken=0;const report=[];
for(const task of pairedTasks.filter(t=>!t.retrospective)){
  const ref=references[task.id];
  if(!ref){report.push({id:task.id,status:'MISSING_REFERENCE'});broken++;continue;}
  const stubRun=await materialize(task.id);
  const stub=run(stubRun.root);
  await rm(stubRun.root,{recursive:true,force:true});
  const refRun=await materialize(task.id,{'src/main.mjs':ref});
  const pass=run(refRun.root);
  await rm(refRun.root,{recursive:true,force:true});
  const stubFails=stub.status!==0, refPasses=pass.status===0&&/PROSPECTIVE_CHECK_OK/.test(pass.stdout);
  let naiveFails=null;
  if(task.family==='first-pass-trap'){const naive=round2Naive[task.id];if(!naive){report.push({id:task.id,status:'MISSING_NAIVE'});broken++;continue;}const nr=await materialize(task.id,{'src/main.mjs':naive});const nrun=run(nr.root);await rm(nr.root,{recursive:true,force:true});naiveFails=nrun.status!==0;}
  const ok=stubFails&&refPasses&&(naiveFails===null||naiveFails);if(!ok)broken++;
  report.push({id:task.id,family:task.family,stubFails,refPasses,naiveFails,status:ok?'OK':'BROKEN',detail:ok?undefined:(pass.stderr||pass.stdout||stub.stdout).slice(0,300)});
}
console.log(JSON.stringify(report,null,1));
console.log(broken?`BROKEN_ORACLES: ${broken}`:'ALL_PROSPECTIVE_ORACLES_VALID');
process.exitCode=broken?1:0;
