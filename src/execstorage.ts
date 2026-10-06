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

export function validatorToolchainCaches(workspace: string | undefined, repo: string, taskId: string | undefined, explicitCaches: string[] = []): Array<{ source: string; destination: string; readonly?: boolean }> {
  const explicit = taskId ? taskCaches(workspace, repo, taskId, explicitCaches) : [];
  const mounts: Array<{ source: string; destination: string; readonly?: boolean }> = [...explicit];

  // Toolchain discovery:
  // 1. Go: go.mod detected -> host GOMODCACHE mounted readonly
  const isGo = existsSync(path.join(repo, "go.mod")) || explicitCaches.includes("go");
  if (isGo) {
    const hostGoMod = process.env.GOMODCACHE || (process.env.HOME ? path.join(process.env.HOME, "go", "pkg", "mod") : null);
    if (hostGoMod && existsSync(hostGoMod)) {
      try {
        const real = realpathSync(hostGoMod);
        if (!mounts.some(m => m.destination === "/home/worker/go/pkg/mod")) {
          mounts.push({ source: real, destination: "/home/worker/go/pkg/mod", readonly: true });
        }
      } catch {}
    }
  }

  // 2. Maven: pom.xml detected -> host ~/.m2/repository mounted readonly
  const isMaven = existsSync(path.join(repo, "pom.xml")) || explicitCaches.includes("maven");
  if (isMaven) {
    const hostM2Repo = process.env.HOME ? path.join(process.env.HOME, ".m2", "repository") : null;
    if (hostM2Repo && existsSync(hostM2Repo)) {
      try {
        const real = realpathSync(hostM2Repo);
        if (!mounts.some(m => m.destination === "/home/worker/.m2/repository" || m.destination === "/home/worker/.m2")) {
          mounts.push({ source: real, destination: "/home/worker/.m2/repository", readonly: true });
        }
      } catch {}
    }
  }

  // 3. Gradle: build.gradle/build.gradle.kts detected -> host ~/.gradle/caches mounted readonly
  const isGradle = existsSync(path.join(repo, "build.gradle")) || existsSync(path.join(repo, "build.gradle.kts")) || explicitCaches.includes("gradle");
  if (isGradle) {
    const hostGradleCaches = process.env.HOME ? path.join(process.env.HOME, ".gradle", "caches") : null;
    if (hostGradleCaches && existsSync(hostGradleCaches)) {
      try {
        const real = realpathSync(hostGradleCaches);
        if (!mounts.some(m => m.destination === "/home/worker/.gradle/caches" || m.destination === "/home/worker/.gradle")) {
          mounts.push({ source: real, destination: "/home/worker/.gradle/caches", readonly: true });
        }
      } catch {}
    }
  }

  return mounts;
}
