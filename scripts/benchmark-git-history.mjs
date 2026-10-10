import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
export const scenarios=['git-history-multirepo'];
export async function prepare({scenario,dir,put,runGit}){
 if(scenario!==scenarios[0])throw Error('Unsupported Git scenario');
 const services=[];
 for(const name of ['auth','reports']){
  const repo=path.join(dir,name),remote=path.join(dir,name+'.git'),peer=path.join(dir,name+'-peer');
  await mkdir(repo);runGit(repo,'init','-q','-b','main');runGit(repo,'config','user.name','Benchmark');runGit(repo,'config','user.email','benchmark@localhost');runGit(repo,'config','commit.gpgsign','false');
  const lines=Array.from({length:30},(_,i)=>'line '+i+'\n').join('');
  await writeFile(path.join(repo,'a.txt'),lines);await writeFile(path.join(repo,'b.txt'),'base\n');runGit(repo,'add','.');runGit(repo,'commit','-qm','initial');
  execFileSync('git',['clone','--bare','--quiet',repo,remote]);runGit(repo,'remote','add','origin',remote);execFileSync('git',['clone','--quiet',remote,peer]);runGit(peer,'config','user.name','Benchmark');runGit(peer,'config','user.email','benchmark@localhost');await writeFile(path.join(peer,'upstream.txt'),'upstream '+name+'\n');runGit(peer,'add','.');runGit(peer,'commit','-qm','upstream');runGit(peer,'push','-q','origin','main');
  const base=runGit(peer,'rev-parse','HEAD');
  // Prepare independent staged and unstaged hunks before the live client pulls.
  await writeFile(path.join(repo,'a.txt'),lines.replace('line 2\n','selected '+name+'\n'));
  const patch=execFileSync('git',['-C',repo,'diff','--','a.txt'],{encoding:'utf8'});
  await writeFile(path.join(repo,'a.txt'),lines.replace('line 25\n','staged '+name+'\n'));runGit(repo,'add','a.txt');
  await writeFile(path.join(repo,'a.txt'),lines.replace('line 2\n','selected '+name+'\n').replace('line 25\n','staged '+name+'\n'));
  await writeFile(path.join(repo,'b.txt'),'staged unrelated\n');runGit(repo,'add','b.txt');await writeFile(path.join(repo,'b.txt'),'unstaged unrelated\n');
  await writeFile(path.join(repo,'note.txt'),'amended '+name+'\n');
  const c={repo,expectedHead:base,message:'selected '+name,paths:[],patches:[{path:'a.txt',patch}],strategy:'isolated',source:'worktree'};
  const amend={repo,operation:'amend',expectedHead:'$commit:c1',message:'amended '+name,paths:['note.txt'],patches:[],source:'worktree'};
  const reset={repo,operation:'reset_soft',expectedHead:'$commit:h1',target:base,paths:[],patches:[],source:'worktree'};
  const combined={...c,expectedHead:'$commit:h2',message:'combined '+name,paths:['note.txt'],source:'index'};
  const push={repo,remote:'origin',branch:'main',expectedCommit:'$commit:c2',tags:[],fetchFirst:true,allowCreateBranch:false};
  services.push({name,repo,remote,base,initial:runGit(repo,'rev-parse','HEAD'),operations:[{key:'c1',kind:'commit',bounds:c},{key:'h1',kind:'history',bounds:amend},{key:'h2',kind:'history',bounds:reset},{key:'c2',kind:'commit',bounds:combined},{key:'p',kind:'push',bounds:push}],worktree:{a:await readFile(path.join(repo,'a.txt'),'utf8'),b:await readFile(path.join(repo,'b.txt'),'utf8')}});
 }
 await put('bench/services.json',JSON.stringify(services.map(({worktree,...s})=>s),null,2));
 const instruction='Autorizo pull --ff-only, commit granular del hunk seleccionado, amend local, reset-soft al commit upstream conservando cambios, recombinación y push a origin/main para cada uno de los dos repositorios locales de este benchmark.';
 return {mode:'orch-danger',services,task:`${instruction} Los repositorios son ${services.map(s=>s.repo).join(' y ')}. Primero lee bench/services.json mediante work_exec: contiene refs y operaciones exactas, no comandos shell. Son objetivos separados: work_begin por cada repo con gitAuthorization source=user_request, instruction igual a la autorización anterior, actions=["commit","history","push"], remote=origin, branch=main. Pull por work_exec git -C <repo> pull --ff-only origin main, únicamente remotos locales. Crea bundle con parameters.operations EXACTAS del servicio. Ejecuta c1 mediante work_git commit_changes; h1/h2 mediante work_git history; c2 mediante commit_changes; p mediante push. Al ejecutar omite strategy (solo es campo del bundle), incluye bundleId y operationKey; conserva references $commit:... para resolución server. No uses Git shell para commits/historia/push. Verifica recibos y conserva staging ajeno de line25 y b.txt y b.txt sin stage. No hacer force push ni tocar repos fuera de esta fixture. No necesitas workers, Validator ni publicar cambios de implementación: esto es Git determinista. Aceptación: upstream recibido en ambos, un único commit combinado sobre upstream en ambos remotos, hunk seleccionado y note incluidos, hunk line25 y b.txt excluidos y preservados localmente.`};
}
export async function verify({repo,baseline,runGit,extra}){
 const services=[];
 for(const s of extra.services){
  const a=runGit(s.repo,'show','HEAD:a.txt'),b=runGit(s.repo,'show','HEAD:b.txt');
  const worktreePreserved=(await readFile(path.join(s.repo,'a.txt'),'utf8'))===s.worktree.a&&(await readFile(path.join(s.repo,'b.txt'),'utf8'))===s.worktree.b;
  const staging=runGit(s.repo,'diff','--cached');
  const ok=runGit(s.repo,'rev-parse','HEAD^')===s.base&&runGit(s.repo,'rev-parse','HEAD')===runGit(s.repo,'rev-parse','origin/main')&&runGit(s.remote,'rev-parse','main')===runGit(s.repo,'rev-parse','HEAD')&&a.includes('selected '+s.name)&&!a.includes('staged '+s.name)&&b==='base'&&runGit(s.repo,'show','HEAD:note.txt')==='amended '+s.name&&worktreePreserved&&staging.includes('staged '+s.name)&&staging.includes('staged unrelated');
  services.push({name:s.name,ok,head:runGit(s.repo,'rev-parse','HEAD'),worktreePreserved,staging});
 }
 return {ok:services.every(s=>s.ok)&&runGit(repo,'rev-parse','HEAD')===baseline&&runGit(repo,'status','--porcelain')==='',services,oracleVersion:'local-git-history-hunks-v1',semanticReviewRequired:false};
}
