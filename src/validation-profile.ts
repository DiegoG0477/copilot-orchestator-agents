import path from 'node:path';
import { trustedProgram } from './commandpolicy.js';
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
export type RequiredCheck={id:string;kind:'compile'|'test';files:string[];command:string;args:string[];cwd:string;reason:string};
const sourceExtension=/\.(?:[cm]?[jt]sx?|java|kt|kts|go|rs|py)$/i;
function has(root:string,file:string) { try {const full=path.resolve(root,file); return lstatSync(full).isFile() && realpathSync(full)===full;} catch{return false;} }
function nearest(root:string,file:string,manifests:string[]) {
  let relative=path.posix.dirname(file);
  while(true) {
    for(const manifest of manifests) if(has(root,path.posix.join(relative,manifest))) return {cwd:relative,manifest};
    if(relative==='.') return null;
    relative=path.posix.dirname(relative);
  }
}
function pkg(root:string,cwd:string):any { try{return JSON.parse(readFileSync(path.join(root,cwd,'package.json'),'utf8'));}catch{return {};}}
export function requiredChecks(root:string, changedFiles:string[], knownFiles:string[]=changedFiles):RequiredCheck[] {
  const checks=new Map<string,RequiredCheck>();
  const add=(file:string,cwd:string,kind:'compile'|'test',command:string,args:string[],reason:string)=>{
    const key=JSON.stringify([cwd,command,args]);
    const prior=checks.get(key);
    if(prior) prior.files.push(file); else checks.set(key,{id:`shadow:${checks.size+1}:${kind}`,kind,files:[file],command,args,cwd,reason});
  };
  const code=changedFiles.filter(f=>sourceExtension.test(f));
  // Manifest/lockfile changes invalidate the same ecosystem's dependency validation.
  for(const file of changedFiles) if(/(?:^|\/)(?:go\.(?:mod|sum)|pom\.xml|Cargo\.(?:toml|lock)|package(?:-lock)?\.json|tsconfig(?:\.[^/]+)?\.json|build\.gradle(?:\.kts)?|gradle\.lockfile|pyproject\.toml)$/.test(file)) {
    const prefix=path.posix.dirname(file);
    for(const known of knownFiles) if(sourceExtension.test(known) && (prefix==='.'||known.startsWith(prefix+'/')) && !code.includes(known)) code.push(known);
  }
  for(const file of code.sort()) {
    if(path.isAbsolute(file)||file.split('/').includes('..')) throw new Error('SHADOW_VALIDATION_PROFILE_INVALID: unsafe changed path');
    if(/\.go$/.test(file)) {
      const project=nearest(root,file,['go.mod']);
      if(!project) throw new Error(`SHADOW_VALIDATION_PROFILE_REQUIRED: no go.mod for ${file}`);
      const dir=path.posix.relative(project.cwd,path.posix.dirname(file));
      const remains=knownFiles.some(f=>f!==file&&/\.go$/.test(f)&&path.posix.dirname(f)===path.posix.dirname(file)) || has(root,file);
      add(file,project.cwd,'test','go',['test','-mod=readonly',remains ? (dir ? './'+dir : '.') : './...'],'Validate the changed Go package without modifying module metadata.');
    } else if(/\.(?:java|kt|kts)$/.test(file)) {
      const project=nearest(root,file,['pom.xml','build.gradle','build.gradle.kts']);
      if(!project) throw new Error(`SHADOW_VALIDATION_PROFILE_REQUIRED: no Maven/Gradle manifest for ${file}`);
      if(project.manifest==='pom.xml') add(file,project.cwd,'test',has(root,path.join(project.cwd,'mvnw'))?'./mvnw':'mvn',['-o','test'],'Run Maven tests offline.');
      else add(file,project.cwd,'test',has(root,path.join(project.cwd,'gradlew'))?'./gradlew':'gradle',['--offline','--no-daemon','test'],'Run Gradle/Kotlin tests offline.');
    } else if(/\.rs$/.test(file)) {
      const project=nearest(root,file,['Cargo.toml']);
      if(!project) throw new Error(`SHADOW_VALIDATION_PROFILE_REQUIRED: no Cargo.toml for ${file}`);
      add(file,project.cwd,'test','cargo',['test','--offline','--locked'],'Run the changed Rust crate tests with locked dependencies.');
    } else if(/\.py$/.test(file)) {
      const project=nearest(root,file,['pyproject.toml','pytest.ini','setup.cfg']);
      if(project) add(file,project.cwd,'test','python3',['-m','pytest'],'Run Python tests in the nearest project.');
      else if(has(root,file)) add(file,'.','compile','python3',['-m','py_compile',file],'Compile the changed standalone Python source.');
      else throw new Error(`SHADOW_VALIDATION_PROFILE_REQUIRED: deleted Python source ${file} requires an explicit project test profile`);
    } else {
      const ts=/\.(?:[cm]?ts|tsx)$/.test(file);
      const project=nearest(root,file,ts?['tsconfig.json','package.json']:['package.json']);
      if(!project){if(!ts&&has(root,file)&&/\.(?:[cm]?js)$/.test(file)){add(file,'.','compile','node',['--check',file],'Check standalone JavaScript syntax.');continue;}throw new Error(`SHADOW_VALIDATION_PROFILE_REQUIRED: no JS/TS project manifest for ${file}`);}
      const data=pkg(root,project.cwd);
      const script=['typecheck','check','test'].find(key=>typeof data.scripts?.[key]==='string'&&data.scripts[key].trim());
      if(script) {
        const manager=typeof data.packageManager==='string'&&/^(?:pnpm|yarn)@/.test(data.packageManager)?data.packageManager.split('@')[0]:'npm';
        add(file,project.cwd,script==='test'?'test':'compile',manager,['run',script],'Run the project-declared validation script.');
      } else if(ts&&has(root,path.join(project.cwd,'tsconfig.json'))) add(file,project.cwd,'compile','node',['./node_modules/typescript/bin/tsc','--noEmit'],'TypeScript must compile without emitting source outputs.');
      else if(has(root,file)&&/\.(?:[cm]?js)$/.test(file)) add(file,'.','compile','node',['--check',file],'Check standalone JavaScript syntax.');
      else throw new Error(`SHADOW_VALIDATION_PROFILE_REQUIRED: no supported check script for ${file}`);
    }
  }
  return [...checks.values()].map(c=>({...c,files:[...new Set(c.files)].sort()}));
}
export function matchesRequiredCheck(check:RequiredCheck,payload:any,root:string):boolean {
  if(!payload||typeof payload.program!=='string'||!Array.isArray(payload.args)) return false;
  const expected=check.command.startsWith('./')?path.resolve(root,check.cwd,check.command):check.command;
  let program=check.command.startsWith('./') ? (payload.program===check.command||payload.program===expected) : payload.program===check.command;
  if(!program&&!check.command.includes('/')&&path.isAbsolute(payload.program)){try{program=trustedProgram(payload.program,root)===trustedProgram(check.command,root);}catch{return false;}}
  const cwd=typeof payload.cwd==='string'?path.resolve(root,payload.cwd):null;
  return program && JSON.stringify(payload.args)===JSON.stringify(check.args) && cwd===path.resolve(root,check.cwd);
}
export function assertRequiredReceipts(checks:RequiredCheck[],receipts:any[],root:string,fingerprint:string,taskId:string,sessionId:string,requirementVersion:number,candidateId:string) {
  for(const check of checks) {
    const match=receipts.some(a=>a.kind==='PROCESS_RESULT'&&a.metadata?.taskId===taskId&&a.metadata?.sessionId===sessionId&&a.metadata?.requirementVersion===requirementVersion&&a.payload?.sourceHash===fingerprint&&a.payload?.candidateId===candidateId&&a.payload?.sourceRoot===root&&matchesRequiredCheck(check,a.payload,root)&&a.payload.result?.exitCode===0&&a.payload.result?.ok!==false&&!a.payload.result?.timedOut&&!a.payload.result?.outputIncomplete&&!a.payload.sourceChangedDuringExecution);
    if(!match) throw new Error(`SHADOW_MANDATORY_CHECK_MISSING: ${check.cwd}: ${check.command} ${check.args.join(' ')}`);
  }
}
