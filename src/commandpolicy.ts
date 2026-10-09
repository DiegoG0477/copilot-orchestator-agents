import path from "node:path";
import { existsSync, realpathSync, lstatSync } from "node:fs";
import type { WorkerCapabilities } from "./capabilities.js";
const inspection = /^(cat|head|tail|wc|echo|true|false|pwd|uname|ls|sleep|diff|rg|grep)$/;
const hosts = /^(?:ba|da|a|k|z|fi|tc|c)?sh$|^(?:busybox|env|xargs|find|parallel|timeout|sudo|su|chroot|bwrap|nsenter|unshare|python[\d.]*|node(?:js)?(?:-\d+(?:\.\d+)*)?|perl|ruby|php|lua[\d.]*|deno|bun|java|jshell|npx|tsx|ts-node|powershell|pwsh)$/;
const toolchains = /^(mvn|gradle|make|npm|npm-cli\.js|pnpm|pnpm\.cjs|yarn|yarn\.js|go|cargo|dotnet|cmake|javac|gofmt)$/;
export function commandFamily(program: string, args: string[]) {
  const name = path.basename(program).toLowerCase();
  // Direct test runners hosted by an interpreter still produce test evidence.
  if (/^node(?:js)?(?:-\d+(?:\.\d+)*)?$/.test(name) && (args[0]==='--test'||args.length===1&&/(?:^|\/)[^/]+\.(?:test|spec)\.[cm]?js$/.test(args[0]))) return "test";
  if (/^python[\d.]*$/.test(name)&&args[0]==='-m'&&['pytest','unittest'].includes(args[1])) return "test";
  if (hosts.test(name)||name==='sed') return "host";
  if (name === "git") return "git";
  if (/^(kubectl|helm|terraform|ansible|aws|gcloud|ssh|scp|curl|wget|docker|podman)$/.test(name)) return "deploy";
  if (inspection.test(name)) return "inspection";
  if (/^(pytest|py\.test|jest|vitest|mocha|ava|tap)$/.test(name)) return "test";
  if (toolchains.test(name)) {
    const targets = args.filter(a => !a.startsWith("-"));
    if (targets.some(a => /^(?:[\w-]+:)*(test|tests|check|verify|lint|typecheck|integration-test)(?::[\w-]+)?$/.test(a))) return "test";
    if (name === "gofmt" || name === "javac" || targets.some(a => /^(?:[\w-]+:)*(build|package|compile|assemble|dist|bundle|jar|war|format-check|architecture-check|workspace-check)(?::[\w-]+)?$/.test(a))) return "build";
  }
  return "generic";
}
export function enforceCommandPolicy(program: string, args: string[], caps: WorkerCapabilities) {
  if (args.some(a => a.includes("\0"))) throw new Error("EXECUTION_POLICY_DENIED: invalid argument");
  const family = commandFamily(program, args), policy = caps.executionPolicy, name = path.basename(program).toLowerCase();
  if(caps.sandboxMode){
    if(/^(sudo|su|nsenter|docker|podman)$/.test(name))throw new Error('POLICY_DENIAL: host privilege/container access requires a bounded control-plane broker');
    if(family==='git'&&caps.internalReadonlyGit)return family;
    if(family==='test'&&policy?.runTests===false||family==='build'&&policy?.runBuild===false)throw new Error('EXECUTION_POLICY_DENIED: current explicit task prohibition');
    if((policy?.runTests===false||policy?.runBuild===false)&&family!=='inspection'&&family!=='git')throw new Error('EXECUTION_POLICY_DENIED: opaque scripts under explicit test/build prohibition');
    // OS namespaces enforce filesystem and network boundaries across all descendants.
    // Local Git metadata remains RO; broker local mutations rather than parsing shell.
    return family;
  }
  if (caps.utilityExecution && /^python3(?:\.\d+)?$/.test(name) && args.length === 4 && args[0] === "-I" && args[1] === "-S" && args[2] === "-c" && caps.networkPolicy === "none") return "utility";
  if (caps.internalReadonlyInspection && name === "codegraph" && args.length === 2 && args[0] === "explore") return "inspection";
  if (family === "git" && caps.internalReadonlyGit) return family;
  if (family === "git") throw new Error("GIT_MUTATION_DENIED: use deterministic Git control-plane tools");
  if (family === "deploy") throw new Error("EXECUTION_POLICY_DENIED: deployment/network tools are outside worker entry-point capabilities");
  if(family==='host'&&/^(?:bash|sh|dash|zsh|node(?:js)?(?:-\d+(?:\.\d+)*)?|python3(?:\.\d+)?|sed)$/.test(name)){
    if(policy?.runTests===false||policy?.runBuild===false)throw new Error('EXECUTION_POLICY_DENIED: shell/interpreter cannot enforce tests/build prohibitions; use repo_read/code_search/source_edit');
    return 'host';
  }
  if (family === "host" || family === "generic") throw new Error("EXECUTION_POLICY_DENIED: arbitrary execution hosts, wrappers and project scripts are forbidden; use a supported direct executable and argv");
  if (name === "rg" && args.some(a => /^--(?:pre|pre-glob)(?:=|$)/.test(a))) throw new Error("EXECUTION_POLICY_DENIED: inspection cannot launch preprocessors");
  if (toolchains.test(name) && args.some(a => /^(?:exec|exec:.*|run-script|install|publish|deploy|execfile|--eval(?:=.*)?|--require(?:=.*)?|-e|-c)$/.test(a))) throw new Error("EXECUTION_POLICY_DENIED: unsupported toolchain execution mode");
  if (/^(npm|npm-cli\.js|pnpm|pnpm\.cjs|yarn|yarn\.js)$/.test(name)) {
    const first = args[0] === "run" ? args[1] : args[0];
    if (!first || !/^(?:test|tests|check|verify|lint|typecheck|build|dist|bundle)(?::[\w-]+)*$/.test(first)) throw new Error("EXECUTION_POLICY_DENIED: only named build/test/check scripts are supported");
  }
  if (family === "test" && policy?.runTests === false) throw new Error("EXECUTION_POLICY_DENIED: tests prohibited");
  if (family === "build" && policy?.runBuild === false) throw new Error("EXECUTION_POLICY_DENIED: build/package prohibited");
  // Toolchains execute project code transitively: under either prohibition only
  // trusted inspections can enforce that prohibition without interpreting scripts.
  if ((policy?.runTests === false || policy?.runBuild === false) && family !== "inspection") throw new Error("EXECUTION_POLICY_DENIED: opaque execution cannot enforce the current tests/build restrictions; use repo_read/source_edit");
  return family;
}
export function trustedProgram(program: string, _repo: string, sandboxMode?:string, cwd='.', supportRoots:string[]=[]) {
  if(!program || program.includes('\0'))throw new Error('EXECUTION_POLICY_DENIED: invalid executable');
  if(sandboxMode){
    const root=realpathSync(_repo), working=realpathSync(path.resolve(root,cwd));
    const inside=(p:string,r:string)=>p===r||p.startsWith(r+path.sep);
    if(!inside(working,root))throw new Error('EXECUTION_POLICY_DENIED: cwd escapes repository');
    const roots=[root,...supportRoots.map(p=>realpathSync(p)),...['/usr','/bin','/sbin','/lib','/lib64'].filter(existsSync).map(p=>realpathSync(p))];
    const candidates=program.includes('/')?[path.resolve(working,program)]:['/usr/local/bin','/usr/bin','/bin'].map(dir=>path.join(dir,program));
    const found=candidates.find(p=>existsSync(p));
    if(!found)throw new Error('EXECUTION_POLICY_DENIED: executable is absent from the mounted task environment; use an explicit repo-relative or support-root path');
    const resolved=realpathSync(found);
    if(!roots.some(r=>inside(resolved,r))||!roots.some(r=>inside(path.resolve(found),r))||!lstatSync(resolved).isFile())throw new Error('EXECUTION_POLICY_DENIED: executable resolves outside mounted task roots');
    // Preserve the invocation path: virtualenv interpreters use it to locate pyvenv.cfg.
    return found;
  }
  // Resolve from the same fixed toolchain PATH exposed to the namespace. Repo
  // binaries (including renamed interpreters) never become trusted by basename.
  const locations = ["/usr/bin", "/bin", "/usr/local/bin"];
  const candidates = path.isAbsolute(program) ? [program] : program.includes("/") ? [] : locations.map(p => path.join(p, program));
  const found = candidates.find(p => existsSync(p));
  if (!found) throw new Error("EXECUTION_POLICY_DENIED: executable is not an installed trusted entry point");
  const resolved = realpathSync(found), name = path.basename(program);
  if (!locations.some(p => { const known = path.join(p, name); return existsSync(known) && realpathSync(known) === resolved; })) throw new Error("EXECUTION_POLICY_DENIED: repository executables and renamed wrappers are not trusted entry points");
  let check = resolved;
  while (check !== "/") {
    const st = lstatSync(check);
    // System toolchains in this sandbox are not guaranteed to be root-owned; they are
    // nevertheless trusted when they live in fixed system locations and are not writable.
    if ((st.mode & 0o022)) throw new Error("EXECUTION_POLICY_DENIED: toolchain entry point or parent is writable/untrusted: " + check);
    check = path.dirname(check);
  }
  return resolved;
}
