// Local/unpaid fixture: enforcement cost, not model quality or AI-credit savings.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { captureWorktree } from '../dist/progress.js';
import { protectedExec } from '../dist/workerexec.js';
const files=Number(process.argv[2]??1000), bytes=Number(process.argv[3]??65536);
if(!Number.isInteger(files)||files<1||files>10000||!Number.isInteger(bytes)||bytes<1||bytes>1048576)throw new Error('Use files 1..10000 and bytes 1..1048576');
const repo=await mkdtemp('/tmp/orch-enforcement-benchmark-');
try {
 execFileSync('git',['init','-q',repo]);await mkdir(path.join(repo,'src'));await mkdir(path.join(repo,'node_modules'));
 await writeFile(path.join(repo,'.gitignore'),'node_modules/');
 const data=Buffer.alloc(bytes,0x61);for(let i=0;i<files;i++){await writeFile(path.join(repo,'src',`f${i}.txt`),data);await writeFile(path.join(repo,'node_modules',`d${i}.txt`),'dependency');}
 const captures={};let baseline;
 for(const [name,reuseHashes]of [['full',false],['reuseCold',true],['reuseWarm',true]]){const metrics={};const blobs=await captureWorktree(repo,{reuseHashes,metrics});if(baseline)assert.deepEqual(blobs,baseline);else baseline=blobs;captures[name]=metrics;}
 const start=performance.now();const command=await protectedExec(repo,'cat',['src/f0.txt']);assert.equal(command.exitCode,0,command.stderr);assert.equal(command.stdout.length,bytes);assert.equal(command.sandboxMetrics.sourceWritableMounts,0);
 console.log(JSON.stringify({fixture:{sourceFiles:files,ignoredDependencyFiles:files,bytesPerSource:bytes},captures,workerExec:{wallMs:performance.now()-start,...command.sandboxMetrics},limits:'One local fixture; metadata scan remains O(N); no paid models, real Quarkus/ZombieBox or credit/speedup claims.'},null,2));
} finally {await rm(repo,{recursive:true,force:true});}
