import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, realpathSync, mkdirSync, readdirSync, readlinkSync, readFileSync } from "node:fs";
import path from "node:path";
import { statePaths } from "./state.js";
export const cacheDestinations = { maven: "/home/worker/.m2", gradle: "/home/worker/.gradle", npm: "/home/worker/.npm", go: "/home/worker/.cache/go-build", cargo: "/home/worker/.cargo" };
export function validatedOutputDirs(repo: string, values: string[] = []) {
  const root = realpathSync(repo);
  if (values.length > 8) throw new Error("OUTPUT_SCOPE_DENIED: at most eight output directories");
  const dirs = values.map(v => {
    if (!v || v.includes("\\") || path.isAbsolute(v) || v !== path.posix.normalize(v) || v === "." || v.split("/").some(s => !s || s === ".." || /^(?:\.git|\.orchestrator|\.codegraph|\.codegraph-cache)$/.test(s))) throw new Error("OUTPUT_SCOPE_DENIED: explicit safe relative directories required");
    // Only output conventions are supported, never arbitrary source directories.
    if (!/^(target|build|dist|\.next|coverage|\.pytest_cache)$/.test(path.basename(v))) throw new Error("OUTPUT_SCOPE_DENIED: supported output names are target/build/dist/.next/coverage/.pytest_cache");
    let target = path.join(root, v);
    while (target !== root) {
      if (existsSync(target)) { const st = lstatSync(target); if (!st.isDirectory() || realpathSync(target) !== target) throw new Error("OUTPUT_SCOPE_DENIED: symlink/non-directory output ancestor"); }
      else { try { lstatSync(target); throw new Error("OUTPUT_SCOPE_DENIED: dangling symlink output ancestor"); } catch(e: any) { if (e.code !== "ENOENT") throw e; } }
      target = path.dirname(target);
    }
    return v;
  });
  if (dirs.some((d,i) => dirs.some((other,j) => i !== j && (d === other || d.startsWith(other + "/"))))) throw new Error("OUTPUT_SCOPE_DENIED: duplicate/overlapping output directories");
  if (dirs.length) {
    const source = execFileSync("git", ["-C", root, "-c", "core.fsmonitor=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding:"utf8", maxBuffer:32*1024*1024 }).split("\0").filter(Boolean);
    if (source.some(f => dirs.some(d => f === d || f.startsWith(d + "/") || d.startsWith(f + "/")))) throw new Error("OUTPUT_SCOPE_DENIED: outputs cannot hide tracked or untracked source");
  }
  return dirs;
}
export function inferredOutputDirs(repo:string){
  const candidates=new Set<string>();
  try{const config=JSON.parse(readFileSync(path.join(repo,'tsconfig.json'),'utf8'));if(typeof config.compilerOptions?.outDir==='string')candidates.add(config.compilerOptions.outDir.replace(/^\.\//,''));}catch{}
  try{const pkg=JSON.parse(readFileSync(path.join(repo,'package.json'),'utf8'));if(pkg.dependencies?.next||pkg.devDependencies?.next)candidates.add('.next');if(Object.values(pkg.scripts??{}).some(s=>typeof s==='string'&&/\b(?:vite|tsup)\s+build\b/.test(s)))candidates.add('dist');}catch{}
  if(existsSync(path.join(repo,'pom.xml')))candidates.add('target');
  if(existsSync(path.join(repo,'build.gradle'))||existsSync(path.join(repo,'build.gradle.kts')))candidates.add('build');
  if(existsSync(path.join(repo,'Cargo.toml')))candidates.add('target');
  const safe:string[]=[];for(const dir of candidates){try{validatedOutputDirs(repo,[dir]);safe.push(dir);}catch{ /* Source or unsupported outputs remain read-only. */ }}
  return safe;
}
function privateDirectory(target: string) {
  if (!existsSync(target)) mkdirSync(target, { mode:0o700 });
  const st = lstatSync(target);
  if (!st.isDirectory() || realpathSync(target) !== target || st.uid !== process.getuid?.() || (st.mode & 0o077)) throw new Error("CACHE_SCOPE_DENIED: cache must be an owned private directory without aliases");
}
export function taskCaches(workspace: string | undefined, repo: string, taskId: string | undefined, kinds: string[] = []) {
  if (!kinds.length) return [];
  if (!taskId || kinds.length > 5 || kinds.some(k => !Object.hasOwn(cacheDestinations,k))) throw new Error("CACHE_SCOPE_DENIED: known task-scoped caches required");
  const base = path.resolve(statePaths(workspace).root);
  // State is already initialized. Never create through an aliased state root.
  if (realpathSync(base) !== base) throw new Error("CACHE_SCOPE_DENIED: aliased orchestrator state root");
  const storage = path.join(base,"exec-cache"); privateDirectory(storage);
  const taskRoot = path.join(storage,createHash("sha256").update(realpathSync(repo)+":"+taskId).digest("hex")); privateDirectory(taskRoot);
  return [...new Set(kinds)].map(kind => { const source=path.join(taskRoot,kind); privateDirectory(source); return { source, destination:cacheDestinations[kind as keyof typeof cacheDestinations] }; });
}
// A sparse namespace skeleton supplies missing mount points without creating
// anything in host source. Every non-output entry is RO; skeleton dirs are then
// remounted RO. This visits only ancestors of the configured output paths.
export function outputRepoMounts(root: string, dirs: string[], mount:(s:string,d:string,ro:boolean)=>string[]) {
  if (!dirs.length) return mount(root,root,true);
  const out: string[]=[];
  const walk=(relative:string)=>{
    const target=path.join(root,relative); out.push("--tmpfs",target);
    const entries=existsSync(target)?readdirSync(target,{withFileTypes:true}):[];
    const names=new Set(entries.map(e=>e.name));
    for(const d of dirs) if(!relative || d.startsWith(relative+"/")) names.add(d.slice(relative?relative.length+1:0).split("/")[0]);
    for(const name of names) {
      const rel=relative?relative+"/"+name:name, dest=path.join(root,rel);
      if(dirs.includes(rel)) out.push("--tmpfs",dest);
      else if(dirs.some(d=>d.startsWith(rel+"/"))) walk(rel);
      else if(lstatSync(dest).isSymbolicLink()) {
        // Mount symlink text, never its host target.
        out.push("--symlink",readlinkSync(dest),dest);
      } else out.push(...mount(dest,dest,true));
    }
    out.push("--remount-ro",target);
  };
  walk("");return out;
}

export function validatorToolchainCaches(workspace: string | undefined, repo: string, taskId: string | undefined, explicitCaches: string[] = [], cwd = ".", executionRepo?: string): Array<{ source: string; destination: string; readonly?: boolean }> {
  const root=realpathSync(repo), selected=path.resolve(root,cwd);
  if(selected!==root&&!selected.startsWith(root+path.sep))throw new Error("CACHE_SCOPE_DENIED: toolchain cwd escapes repo");
  const at=(name:string)=>existsSync(path.join(selected,name))||existsSync(path.join(root,name));
  const kinds=[...new Set([...explicitCaches,...(at("go.mod")?["go"]:[]),...(at("pom.xml")?["maven"]:[]),...(at("build.gradle")||at("build.gradle.kts")?["gradle"]:[]),...(at("package.json")?["npm"]:[]),...(at("Cargo.toml")?["cargo"]:[])])];
  const mounts:Array<{source:string;destination:string;readonly?:boolean}>=taskId?taskCaches(workspace,root,taskId,kinds):[];
  const home=process.env.HOME?path.resolve(process.env.HOME):null;
  const seed=(candidate:string|null,destination:string)=>{
    if(!candidate||!existsSync(candidate))return;
    const source=path.resolve(candidate);
    if(!lstatSync(source).isDirectory()||realpathSync(source)!==source)throw new Error("CACHE_SCOPE_DENIED: cache seed must be a real directory");
    if(source==="/"||source===home||(home&&[".config",".ssh",".aws",".azure",".kube",".gnupg"].some(p=>source===path.join(home,p)||source.startsWith(path.join(home,p)+path.sep))))throw new Error("CACHE_SCOPE_DENIED: secret/host root cannot be a cache seed");
    if(!mounts.some(m=>m.destination===destination))mounts.push({source,destination,readonly:true});
  };
  if(kinds.includes("go"))seed(process.env.GOMODCACHE||(home?path.join(home,"go/pkg/mod"):null),"/home/worker/go/pkg/mod");
  // No settings.xml/settings-security.xml: only dependency repository contents.
  if(kinds.includes("maven"))seed(home?path.join(home,".m2/repository"):null,"/home/worker/.m2/repository");
  // Gradle's read-only dependency cache is separate from writable locks/transforms.
  if(kinds.includes("gradle"))seed(home?path.join(home,".gradle/caches/modules-2"):null,"/home/worker/.gradle-readonly/modules-2");
  // Node projects often already have a fully materialized dependency tree in the
  // real repo while the Git-aware shadow intentionally omits ignored node_modules.
  // Reuse that tree read-only for Validator only: source remains host repo-scoped,
  // destination is the shadow's matching project directory, and no network/install
  // step or source mutation is introduced.
  if(kinds.includes("npm")&&executionRepo){
    const executionRoot=realpathSync(executionRepo), executionCwd=path.resolve(executionRoot,cwd);
    if(executionCwd!==executionRoot&&!executionCwd.startsWith(executionRoot+path.sep))throw new Error("CACHE_SCOPE_DENIED: validator execution cwd escapes shadow");
    const sourceNodeModules=[path.join(selected,"node_modules"),path.join(root,"node_modules")].find(existsSync)??null;
    if(sourceNodeModules){
      const destination=path.join(executionCwd,"node_modules");
      if(!existsSync(destination))mkdirSync(destination,{recursive:true,mode:0o700});
      const st=lstatSync(destination);
      if(!st.isDirectory()||realpathSync(destination)!==destination)throw new Error("CACHE_SCOPE_DENIED: validator node_modules destination must be a real directory");
      if(realpathSync(sourceNodeModules)!==destination)seed(sourceNodeModules,destination);
    }
  }
  return mounts;
}
