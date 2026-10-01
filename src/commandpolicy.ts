import path from "node:path";
import { existsSync, realpathSync } from "node:fs";
import type { WorkerCapabilities } from "./capabilities.js";
export function commandFamily(program: string, args: string[]) {
  const name = path.basename(program).toLowerCase(), words = args.join(" ").toLowerCase();
  if (name === "git") return "git";
  if (/^(kubectl|helm|terraform|ansible|aws|gcloud|ssh|scp|docker|podman)$/.test(name)) return "deploy";
  if (/^(pytest|jest|vitest|mocha|ava|tap)$/.test(name) || /(?:^|\s)(?:test|tests|check|verify|integration-test)(?:\s|$)/.test(words)) return "test";
  if (/^(mvn|mvnw|gradle|gradlew|make|npm|pnpm|yarn|npx|go|cargo|dotnet|cmake|javac)$/.test(name) && /(?:^|\s)(?:build|package|install|compile|assemble|publish|deploy|dist|bundle|jar|war)(?:\s|$)/.test(words)) return "build";
  if (/^(cat|head|tail|wc|echo|true|false|pwd|uname|ls)$/.test(name)) return "inspection";
  return "generic";
}
export function enforceCommandPolicy(program: string, args: string[], caps: WorkerCapabilities) {
  const family = commandFamily(program, args), policy = caps.executionPolicy;
  if (caps.internalReadonlyInspection && path.basename(program) === "codegraph" && args.length === 2 && args[0] === "explore") return "inspection";
  if (family === "git" && caps.internalReadonlyGit) return family;
  if (family === "git") throw new Error("GIT_MUTATION_DENIED: use deterministic Git control-plane tools");
  if (family === "deploy") throw new Error("EXECUTION_POLICY_DENIED: deployment/service tools are outside worker capabilities");
  if (family === "test" && policy?.runTests === false) throw new Error("EXECUTION_POLICY_DENIED: tests prohibited");
  if (family === "build" && policy?.runBuild === false) throw new Error("EXECUTION_POLICY_DENIED: build/package prohibited");
  // Arbitrary runners may transitively do either operation. A family label,
  // wrapper or script name cannot waive a semantic prohibition.
  if ((policy?.runTests === false || policy?.runBuild === false) && family !== "inspection") throw new Error("EXECUTION_POLICY_DENIED: opaque execution cannot enforce the current tests/build restrictions; use repo_read/source_edit");
  if (family === "inspection" && args.some(a => a.includes("\0"))) throw new Error("EXECUTION_POLICY_DENIED: invalid argument");
  return family;
}
export function trustedProgram(program: string, repo: string) {
  const candidates = path.isAbsolute(program) ? [program] : program.includes("/") ? [path.resolve(repo, program)] : ["/usr/bin", "/bin", "/usr/local/bin"].map(p => path.join(p, program));
  const found = candidates.find(p => existsSync(p)); if (!found) return program; // sandbox will report unavailable
  const resolved = realpathSync(found);
  if (!["/usr/", "/bin/", "/sbin/"].some(p => resolved.startsWith(p)) && !resolved.startsWith(realpathSync(repo) + path.sep)) throw new Error("EXECUTION_POLICY_DENIED: executable outside trusted toolchain/repository");
  return resolved;
}
