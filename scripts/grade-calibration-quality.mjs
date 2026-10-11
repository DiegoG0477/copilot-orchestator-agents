// Graded quality for a finished arm: runs the REGISTERED oracle with a non-throwing assert that
// counts passed assertions. grade = passed / total. A module that fails to load grades 0.
// Usage: node scripts/grade-calibration-quality.mjs <arm-dir>   (prints JSON)
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const shimSource=`import nodeAssert from 'node:assert/strict';
export let total=0,passed=0;
const run=(fn)=>{total++;try{fn();passed++;}catch{}};
const assert={
  equal:(a,b)=>run(()=>nodeAssert.equal(a,b)),
  strictEqual:(a,b)=>run(()=>nodeAssert.strictEqual(a,b)),
  notEqual:(a,b)=>run(()=>nodeAssert.notEqual(a,b)),
  deepEqual:(a,b)=>run(()=>nodeAssert.deepEqual(a,b)),
  ok:(v)=>run(()=>nodeAssert.ok(v)),
  match:(s,re)=>run(()=>nodeAssert.match(s,re)),
  throws:(fn,re)=>run(()=>nodeAssert.throws(fn,re)),
};
export default assert;
export function report(){return {total,passed};}
`;

export async function gradeArm(armDir){
  const oracle=path.join(armDir,'..','..','common','check.mjs');
  return gradeRepo(path.join(armDir,'repo'),await readFile(oracle,'utf8'));
}
export async function gradeRepo(repo,src){
  const dir=await mkdtemp(path.join(os.tmpdir(),'orch-grade-'));
  try{
    const shim=path.join(dir,'soft-assert.mjs');await writeFile(shim,shimSource);
    const graded=src.replace("import assert from 'node:assert/strict';",`import assert,{report} from '${shim}';`);
    if(graded===src)throw Error('GRADER_IMPORT_NOT_FOUND');
    const file=path.join(dir,'graded-check.mjs');await writeFile(file,graded+"\nconst r=report();console.log('GRADE_JSON '+JSON.stringify(r));\n");
    const run=spawnSync(process.execPath,[file,repo],{cwd:dir,encoding:'utf8',timeout:60000});
    const line=(run.stdout||'').split('\n').find(l=>l.startsWith('GRADE_JSON '));
    if(!line)return {grade:0,passed:0,total:null,reason:'oracle_failed_to_load'};
    const r=JSON.parse(line.slice('GRADE_JSON '.length));
    return {grade:r.total?r.passed/r.total:0,passed:r.passed,total:r.total,reason:null};
  }finally{await rm(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(JSON.stringify(await gradeArm(path.resolve(process.argv[2]))));
}
