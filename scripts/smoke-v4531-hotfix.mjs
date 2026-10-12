#!/usr/bin/env node
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { parseScoutDecisionFallback } from "../dist/scout.js";
import { ensureSprint, createTask, listTasks } from "../dist/state.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const install = await readFile(path.join(root, "install.sh"), "utf8");
const launcher = await readFile(path.join(root, "bin", "mcp-launcher.mjs"), "utf8");

const installPath = path.join(root, "install.sh");
const bashSyntax = spawnSync("bash", ["-n", installPath], { encoding: "utf8" });
assert.equal(
  bashSyntax.status,
  0,
  `install.sh failed bash -n:\n${bashSyntax.stderr || bashSyntax.stdout}`
);

const pythonHeredocs = [...install.matchAll(/<<'PY'\n([\s\S]*?)\nPY/g)].map((m) => m[1]);
assert.ok(pythonHeredocs.length >= 3, "expected Python heredocs in install.sh");
for (const [index, source] of pythonHeredocs.entries()) {
  const pythonSyntax = spawnSync(
    "python3",
    ["-c", "import sys; compile(sys.stdin.read(), sys.argv[1], 'exec')", `install.sh heredoc ${index + 1}`],
    { input: source, encoding: "utf8" },
  );
  assert.equal(
    pythonSyntax.status,
    0,
    `invalid Python heredoc #${index + 1} in install.sh:\n${pythonSyntax.stderr || pythonSyntax.stdout}`
  );
}

const heredoc = install.match(/cat > "\$CODEX_PROFILE" <<EOM\n([\s\S]*?)\nEOM/);
assert.ok(heredoc, "Codex profile heredoc not found");
const envSection = heredoc[1].split("[mcp_servers.copilot-workers.env]")[1] || "";
const tomlKeys = [...envSection.matchAll(/^([A-Z0-9_]+)\s*=/gm)].map((m) => m[1]);
assert.equal(new Set(tomlKeys).size, tomlKeys.length, "duplicate Codex TOML env key");
assert.match(heredoc[1], /env_vars = \["ORCHESTRATOR_SESSION_CWD", "ORCHESTRATOR_FAULT_INJECTION", "ORCHESTRATOR_PLAN_DRAFT_FAULT", "ORCHESTRATOR_BALANCER_DIR", "ORCHESTRATOR_BENCHMARK", "ORCHESTRATOR_BENCHMARK_NEXT_BUILDS"\]/);
assert.match(heredoc[1], /ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_CALLS = "3"/);
assert.match(heredoc[1], /ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_CALLS = "5"/);
assert.doesNotMatch(heredoc[1], /ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_CALLS = "4"/);
assert.doesNotMatch(heredoc[1], /ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_CALLS = "7"/);

const agEnv = install.match(/'env':\{\n([\s\S]*?)\n  \},/);
assert.ok(agEnv, "Antigravity env dictionary not found");
const agKeys = [...agEnv[1].matchAll(/'([A-Z0-9_]+)'\s*:/g)].map((m) => m[1]);
assert.equal(new Set(agKeys).size, agKeys.length, "duplicate Antigravity env key");

assert.match(install, /export ORCHESTRATOR_SESSION_CWD=/);
assert.match(launcher, /sessionCwd \|\| inheritedPwd \|\| processCwd/);

const fallback = parseScoutDecisionFallback(
  'SCOUT_OPEN_DECISIONS_JSON: {"decisions":[{"key":"event-contract","category":"architecture","question":"Use generic pause events?","options":["generic","scheduled+origin"],"recommendation":"generic","reason":"quick pause currently masquerades as scheduled"},{"key":"legacy-route","category":"workflow","question":"Remove legacy finalize route now?","options":["remove","defer"],"recommendation":"defer","reason":"client usage is not verified"}],"externalEvidence":[{"key":"realtime-consumer","question":"Which event fields does realtime consume?","acceptableSources":["source code","official contract"],"reason":"downstream source is outside current read roots"}]}'
);
assert.ok(fallback);
assert.equal(fallback.decisions.length, 2);
assert.equal(fallback.externalEvidence.length, 1);



const tmp = await mkdtemp(path.join(process.env.RUNNER_TEMP || "/tmp", "orch-v4531-"));
try {
  await ensureSprint({ workspace: tmp, title: "hotfix", projectKey: "GT", goal: "same objective" });
  const first = await createTask({
    workspace: tmp,
    title: "first",
    goal: "pause refactor",
    objectiveKey: "pausas-genericas-modelo",
    status: "active",
  });
  const second = await createTask({
    workspace: tmp,
    title: "duplicate attempt",
    goal: "same pause refactor continuation",
    objectiveKey: "PAUSAS-GENERICAS-MODELO",
    status: "active",
  });
  assert.equal(second.id, first.id, "same objectiveKey must reuse durable task");
  assert.equal((await listTasks(tmp)).length, 1, "duplicate objective task was created");
} finally {
  await rm(tmp, { recursive: true, force: true });
}

process.stdout.write("V4.5.3.1 hotfix smoke passed\n");
