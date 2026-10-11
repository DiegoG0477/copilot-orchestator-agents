// Validates round-3 graded oracles: stub grade < 1, complete reference grade == 1 and passes the
// binary oracle, partial grade strictly between 0 and 1. Exit 1 on any violation.
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';import path from 'node:path';
import {pairedFixture,pairedTasks} from './benchmark-paired-fixtures.mjs';
import {round3Full,round3Partial} from './calibration-reference-solutions-round3.mjs';
import {round4Full,round4Partial} from './calibration-reference-solutions-round4.mjs';
const ROUND=Number(process.argv[2]??3);
const REFS=ROUND===4?{full:round4Full,partial:round4Partial}:{full:round3Full,partial:round3Partial};
const asFiles=v=>typeof v==='string'?{'src/main.mjs':v}:v;
import {gradeRepo} from './grade-calibration-quality.mjs';

async function materialize(id,overrides={}){
  const f=pairedFixture(id);const root=await mkdtemp(path.join(os.tmpdir(),'orch-graded-'));
  for(const [rel,body] of Object.entries({...f.files,...overrides})){const file=path.join(root,rel);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,body);}
  return {root,check:f.files['bench/check.mjs']};
}
const binary=root=>spawnSync(process.execPath,['bench/check.mjs',root],{cwd:root,encoding:'utf8'});
let broken=0;const report=[];
for(const task of pairedTasks.filter(t=>t.round===ROUND)){
  const full=REFS.full[task.id],partial=REFS.partial[task.id];
  if(!full||!partial){report.push({id:task.id,status:'MISSING_REFERENCE'});broken++;continue;}
  const s=await materialize(task.id);const stubGrade=await gradeRepo(s.root,s.check);await rm(s.root,{recursive:true,force:true});
  const f=await materialize(task.id,asFiles(full));const fullBinary=binary(f.root).status===0;const fullGrade=await gradeRepo(f.root,f.check);await rm(f.root,{recursive:true,force:true});
  const p=await materialize(task.id,asFiles(partial));const partialGrade=await gradeRepo(p.root,p.check);await rm(p.root,{recursive:true,force:true});
  const ok=stubGrade.grade<1&&fullBinary&&fullGrade.grade===1&&partialGrade.grade>0&&partialGrade.grade<1;
  if(!ok)broken++;
  report.push({id:task.id,stub:+stubGrade.grade.toFixed(2),full:+fullGrade.grade.toFixed(2),partial:+partialGrade.grade.toFixed(2),partialAssertions:`${partialGrade.passed}/${partialGrade.total}`,fullAssertions:`${fullGrade.passed}/${fullGrade.total}`,status:ok?'OK':'BROKEN'});
}
console.log(JSON.stringify(report,null,1));
console.log(broken?`BROKEN_GRADED_ORACLES: ${broken}`:'ALL_GRADED_ORACLES_VALID');
process.exitCode=broken?1:0;
