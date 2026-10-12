# Copilot Orchestrator 2.0 — MCP V7

El instalador ofrece verificar modelos Gemini omitidos por el catálogo con confirmación explícita (consume créditos de Copilot). En modo no interactivo, usa `./install.sh --probe-models` para autorizar esa verificación. La configuración anterior se conserva si no se verifica el modelo.


A technology-agnostic MCP control plane for delegating coding work from a lightweight supervisor (Antigravity or Codex) to autonomous GitHub Copilot workers.

OpenAdapter, Advisor V2 y Auditor: [implementación y activación escalonada de la guía v7](ref/openadapter-v7-implementacion.md). La configuración inicial conserva los incumbentes, no certifica modelos descubiertos y expone si la barrera de auditoría está activada. Las pruebas en vivo y los benchmarks de modelos son pasos separados.

Auditor V7 selecciona automáticamente `auditor_cheap` (cambios acotados y verificados), `auditor_standard` (resto) o `auditor_hard` (riesgo alto). Los modelos son configurables en `audit.tiers`: Gemini/Grok/Sonnet actualmente. Gemini sigue en evaluación: cheap sin auditor admitido ejecuta standard. Hard permanece en Copilot. `work_audit` muestra nivel requerido, ejecutado y modelo; los hallazgos pendientes no se borran al cambiar de nivel.

Cheap bounded comprueba el contexto de Haiku antes de cada continuación. Si el próximo prompt estimado supera el margen de85k, usa el rollover autorizado hacia MAI con checkpoint exacto; no interrumpe llamadas activas. [Dos transiciones vivas y consumo registrado](ref/v7-haiku-mai-context-20261012.json).



## V6.1 / 1.7.0 — Agent-native sandbox

Workers edit a fully writable private shadow with local shells, scripts, toolchains, arbitrary build outputs and localhost services. The real repository receives a patch only through `shadow_publish` after scope/policy, exact PatchGraph and Validator checks, plus baseline CAS. Host credentials and external publication stay in the control plane; `boundary_request` handles bounded AMBER actions and sparse Luna review. Recoverable tool errors return feedback, and malformed Scout metadata preserves its evidence. See [docs/v6.1.md](docs/v6.1.md) for the contract and workflow.

## V6.0.2 / 1.6.2 — Runtime usability and scoped capabilities

See [docs/v6.0.2.md](docs/v6.0.2.md) for the patch contract, incident regressions and verification.

## V6.0.1 / 1.6.1 — Adaptive Capability Layer

Patch de coherencia de versión, routing declarativo, driver único, debugging estático conservador y perfiles custom acumulativos: [contratos y regresiones](docs/v6.0.1.md).

El runtime selecciona capacidades por intención, rol, framework y archivos antes de cargar sus bodies. Incluye `code_search` con rg/AST/CodeGraph, debugging con reproducción y gate de tres fixes, claims ligados a procesos frescos, prompts/cápsulas canónicos y masking con métricas. La capa UI conserva un único driver, referencias DESIGN.md/imagen, reglas React por categoría y auditoría de Validator. El Skill Workbench compara runs WITH/WITHOUT y exige evaluación y aprobación humana para promoción.

La guía de API, mantenimiento, licencias, límites visuales y matriz de los 16 DoD está en [docs/v6.md](docs/v6.md). `npm test` incluye V6, `npm run benchmark:v6` produce el benchmark local y `npm run vendor:update -- <id> <commit>` sólo prepara un diff revisable de upstream. Las cifras de tokens locales son estimaciones; no se presentan como créditos o calidad de modelos observados.

## V5-alpha.2 / 1.5.2 — segunda revisión de seguridad y ejecución

Cierra wrappers genéricos de comandos y DEC stale. Source es readonly en exec; `source_edit` publica bytes completos con SHA previo. Los builds pueden usar outputDirs privados descartables y cachés por tarea, manteniendo planningRequired tras revisiones locales y artefactos aislados por task. Reutilización de hashes con metadata completa y mediciones del sandbox/capture. [Cobertura y límites de la segunda revisión](docs/V5_ALPHA2_REVIEW.md).

La implementación sigue el diseño técnico de `ref/copilot_orchestrator_v4531_v5_architecture_technical_design.md`: fixes primero, después cápsulas, artifacts, insights, PatchGraph, routing determinista y supervisión sparse.

- `begin_supervisor_turn` devuelve workspace/turnToken: client y token son obligatorios en work tools; trace/usage siguen siendo diagnósticos sin boundary nueva.
- Stop scope-aware y fingerprints durables protegen spawn, continue y rollover. Planner reserva cierre y persiste fallback estructurado.
- `executionPolicy` y WRITE_SCOPE/PLAN son capacidades reales; source_edit usa SHA esperado. `worker_exec` aísla filesystem/HOME/env/network con bubblewrap; mutaciones autorizadas pasan por operadores scoped y un history tool con backup/recibo.
- TASK_CAPSULE por rol, WORKER_RESULT_PACK, artifact_read paginado y reasoning cache invalidado por cambios reemplazan handoffs narrativos.
- PatchGraph declara confidence y mantiene CodeGraph opcional, sin inicializar índices.
- ROI cuenta progreso delta, snapshots separan dirty preexistente y ART inmutables se separan de CHK mutables. Critic/Advisor se activan sólo por exceptions; cooldown/caps y un envelope de Advisor evitan loops y aprobaciones repetidas dentro del alcance autorizado.
- `npm test` verifica los contratos sin workloads pagados, incluyendo protocolo MCP, un siguiente slice obligatorio y recovery con gasto previo.

[Mapa del diseño, uso, límites y activación](docs/V5_IMPLEMENTATION.md). Los apartados V4 que siguen conservan la historia de versiones; las reglas V5 prevalecen para el runtime actual.

## V4.5.3.1 / 1.4.9 — Quarkus continuation hotfix

V4.5.3.1 fixes regressions and scheduler inefficiencies observed while continuing a Quarkus/Java 21 pause-refactor objective.

### Codex installer / cwd hotfix
- removes duplicate `ORCHESTRATOR_EXPENSIVE_NO_EDIT_*_CALLS` keys that made `orchestrator.config.toml` invalid;
- validates generated TOML during installation;
- `codex-orchestrator` captures the original launch directory in `ORCHESTRATOR_SESSION_CWD`;
- MCP launcher prefers that durable directory over volatile `PWD` after compaction/restart;
- trace skills always resolve `project_context` and pass the explicit workspace.

### Same objective = same task
`create_task` now reuses an existing non-cancelled task when the same `objectiveKey` already exists. Supervisor instructions also require `project_context → sprint_context` before creating anything when the user says continue/resume.

### Source-authority hierarchy
Scout and Planner use:
1. current explicit user correction;
2. fresh DEC-* / current acceptance criteria;
3. explicitly-authoritative HU/design/spec;
4. current implementation;
5. supporting/stale README/history.

Older docs can be reported as stale, but cannot reopen a behavior the user just explicitly chose.

### Delta Scout
`spawn_scout` adds `mode=auto|delta|full`.
- `auto` becomes delta when durable EVID/VALID/PLAN exists;
- delta uses compact prior evidence instead of rereading the full task;
- default delta target ~2 credits;
- steer around 15 tool calls;
- abort-watch around 4 credits or 25 tool calls;
- `full` is reserved for genuinely invalid/corrupt prior evidence.

### Planner-budget fallback
Scout emits `SCOUT_OPEN_DECISIONS_JSON` containing every unresolved material decision and external-evidence gap.

If Premium Planner aborts on budget before creating PLAN:
- the MCP returns the Scout fallback instead of forcing another blind planner attempt;
- `materialize_evidence_decisions` persists all Scout decisions as DEC-*;
- the supervisor presents them together when sensible and only replans after the answers if still needed.



## V4.5.3 / 1.4.8 — evidence-ready premium implementation

V4.5.3 is based on a measured ZombieBox sequence where two premium planners cost about 9–10 AI credits each, one default lane consumed ~25 credits without editing, a later default lane consumed ~28 credits for a partial implementation, and a localized Validator result triggered another premium planning pass. The release targets those scheduler failure modes rather than changing MAI/Luna targets.

### Implementation-ready gate

Planner output adds:

```text
implementationReady: true|false
externalEvidence: [...]
```

New route:

```text
external_evidence_required
```

A full default/Sonnet implementation can start only when the current PLAN:
- says `default_required`;
- has `implementationReady=true`;
- has no unresolved `externalEvidence`;
- has no unresolved user decisions;
- has completed all preparatory cheap slices.

An unknown external CLI/API/device/runtime contract is therefore an evidence problem, not an implementation-model problem.

### Smaller/tighter planner

Planner input is now a compact structured packet instead of concatenating large EVID/VALID/PLAN excerpts.

Runtime defaults:
- planner target ~5 credits;
- steer at ~5 / ~3 model calls;
- abort-watch around ~6 / ~5 model calls.

The SDK session safety cap remains >=30 because of Copilot SDK constraints; the planner guard is an orchestrator-side turn governor, so one model call may still overshoot before telemetry becomes observable.

### Credit-aware default no-edit governor

Premium implementation now checks actual turn-local AI credits as well as calls/time.

With zero source edits:
- steer at roughly 5 credits;
- abort-watch at roughly 8 credits.

A default worker is instructed to either make the evidence-justified bounded edit or stop with the exact missing evidence instead of spending 20–30 credits on open-ended archaeology.

### Hybrid PLANs

A `default_required` PLAN may contain preparatory `slices[]`.

Those slices are mandatory before the default remainder:

```text
cheap(planSliceKey)
→ Validator
→ complete_plan_slice
→ next dependency-ready slice
→ ...
→ default remainder
```

`complete_plan_slice` stores durable PLAN-slice completion only after a later clean Validator pack. Dependencies are enforced when spawning planned cheap workers.

### Localized post-default repair

A localized, root-known Validator failure after Sonnet preserves the global PLAN and routes directly to a cheap FIX_PACK. It does not require another premium planner.

This separates:
- **global architecture/remainder planning**, from
- **local defects introduced by an implementation lane**.

### Optional PLAN-scoped premium execution envelope

New `set_premium_execution_authorization` can persist an explicit user-approved default envelope for one exact implementation-ready PLAN.

Typical bounds:
- `maxDefaultLanes=2`
- `maxAiCredits=50`
- explicit stopping condition

Within the envelope, default soft-target/cap pressure can roll to a fresh default context without asking again. The envelope is invalidated by PLAN changes, external-evidence blockers, non-default routing, or exhausted lane/credit bounds. It never authorizes deep or new scope.

### Durable task hydration

For an existing `taskId`, `spawn_worker` hydrates omitted `repo` and `objectiveKey` from durable task state. This prevents post-compaction failures caused by forgetting information the task already stores.

### Quota semantics

Trace format v3 no longer computes:

```text
unattributedUnits = accountCounterDelta - localAiCredits
```

because `premium_interactions.usedRequests` is not guaranteed to be synchronous or denominated in AI credits.

Instead it reports:
- `accountCounterDelta`
- `localAiCredits`
- `reconciliationStatus`

such as `stale_counter_or_different_unit` or `both_counters_moved`.

### Transport/crash diagnostics

New local/free `mcp_diagnostics` reads durable lifecycle diagnostics from:

```text
~/.local/state/copilot-orchestrator/mcp-events.jsonl
~/.local/state/copilot-orchestrator/last-crash.json
```

The MCP records process start/exit, signals, Copilot client startup failures, worker turn starts/finishes/errors, uncaught exceptions and stdin/stdout errors.

After `Transport closed`, reconnect first and inspect diagnostics/worker state before attempting another worker. Never assume the original lane failed.



## V4.5.2 / 1.4.7 — adaptive planning by coordination risk

V4.5.2 adds a **planner-before-implementation** path for work that is not necessarily technically hard but coordinates many semantic contracts at once.

The gate is based on coordination risk, not repository size or task length.

Scout emits `COORDINATION_RISK_JSON`; the orchestrator deterministically scores signals such as:
- schema/entity ownership;
- API contract;
- service/repository boundary;
- event/outbox/bitacora semantics;
- migration/DDL;
- test restructuring;
- external read-only requirement sources;
- contradictory sources;
- explicit multi-commit partitioning;
- unresolved architecture/domain decisions;
- cross-subsystem fan-out.

Default threshold: **5**.

```text
Scout
  ↓
coordination risk < threshold
  └── normal cheap/validator routing

coordination risk >= threshold
  ↓
premium planner (~6 target / ~8 guard)
  ↓
PLAN-*
  ├── 0..N open decisions
  ├── dependency-ordered cheap slices
  ├── doNotChange invariants
  ├── optional commit buckets
  └── optional default-required remainder
```

A high-risk Scout pack blocks the first implementation worker until `spawn_premium_probe(mode="preimplementation")` produces a current PLAN. This bounded read-only planner does not require a separate premium-escalation decision; its hard guard is the protection against runaway premium planning.

### Zero to N open decisions

Planner output now contains `openDecisions[]`, not a single architecture question.

Each decision carries:
- stable key;
- category;
- question;
- options;
- recommendation;
- reason;
- blocking slice keys.

If one or more material ambiguities exist, PLAN decision must be `user_decision`. `materialize_plan_decisions` persists every question as a DEC-* so the supervisor can present all of them—batched when sensible—and resolve each answer separately.

After answers, use:

```text
spawn_premium_probe(
  mode="delta",
  priorPlanId="PLAN-..."
)
```

to create a coherent revised plan.

### Delta planning instead of replanning everything

A PLAN stores the task requirement version. If `revise_task_requirements` changes the task, the previous plan becomes stale and implementation is blocked until a delta plan is produced.

Delta plans explicitly record:
- `revisionOfPlanId`;
- `invalidatedSlices`;
- `unchangedSlices`.

`revise_task_requirements` accepts `planImpact="local"|"structural"`:
- `local` preserves the existing PLAN for bounded corrections inside a slice;
- `structural` marks the PLAN stale and blocks further implementation until delta planning completes.

The planner receives the old PLAN plus the new durable requirements and resolved decisions. It should preserve unaffected slices rather than rereading/replanning the whole objective.

### Structured execution policy

New `set_execution_policy` persists independent task capabilities:

```text
editProduction
editTests
runTests
runBuild
commit
```

This prevents handoff ambiguity such as interpreting “do not run tests/builds” as “do not edit”. The structured policy is propagated through implementation continuations and rollovers.

### Local worker waiting

New `wait_worker` waits locally for a persisted worker to leave `running` state. It replaces repeated `worker_status → task_usage → worker_status` polling loops without consuming model credits.

### Task-wide trace

New `task_trace` ignores supervisor message boundaries and aggregates every persisted worker run for a durable task.

Commands:

```text
Codex
$orch-trace task GT-001 full
$orch-trace objective pausas-genericas-modelo full

Antigravity
/orch-trace task GT-001 full
/orch-trace objective pausas-genericas-modelo full
```

In V4.5.2, `full` through the installed trace skills also enables result excerpts (up to 8k characters per worker run) in addition to token/cache/tool/rework/planner telemetry.



## V4.5.1 / 1.4.6 — premium amplification control

V4.5.1 is an incremental Copilot-only scheduler release based on measured V4.5 ZombieBox sessions. It keeps the existing MAI/Luna soft targets and changes what happens **before a broad task is allowed to become a full default/Sonnet implementation lane**.

```text
Validator
   ↓
localized + known root cause
   └── cheap FIX_PACK

broad + decomposable
   └── decompose → bounded cheap slices → Validator

architecture/security uncertainty
   └── premium_probe (read-only, ~5–8 credits)
          ├── cheap_slices → cheap
          ├── default_required → fresh user approval → default
          ├── user_decision
          └── stop
```

### Decompose before default

Validator now records `scopeShape` as `localized`, `broad_decomposable`, or `non_decomposable`, plus a stable `criterionKeys` list for repair-chain telemetry.

A `decompose` result includes `VALIDATION_DECOMPOSITION_JSON` with bounded, independently verifiable cheap slices. Multiple files or subsystems are no longer sufficient evidence for a premium implementation lane.

### Bounded premium probe

New MCP tools/state:
- `spawn_premium_probe`
- `premium_probe_pack`
- durable `PLAN-*` artifacts under `.orchestrator/premium-plans`

The probe:
- uses the `premium_probe` profile (Sonnet-first by default);
- is read-only and cannot edit, shell, test or build;
- targets ~6 AI credits and is steered/aborted around an ~8-credit orchestrator guard;
- consumes the current EVID/VALID evidence instead of repeating broad discovery;
- is one-shot: no continuation or rollover;
- reuses an existing PLAN for the same source pack.

Broad `default` implementation is blocked unless a current PLAN says `default_required`. A localized root-known failure may still go directly to default only after a material cheap attempt/repeated failure.

### Preauthorized cheap rollover envelope

New `set_rollover_authorization` can persist a user-approved SAME-TASK cheap rollover envelope with:
- maximum rollovers;
- maximum task AI credits;
- concrete stopping condition.

At a cheap soft target, an active envelope returns `needsAuthorizedRollover` and permits `rollover_worker` without another micro-decision. The envelope never authorizes default/deep, cap increases, new objectives or scope expansion.

### Rich FIX_PACK contract

`VALIDATION_FAILURE_JSON` can now include `testHarness`:
- exact reproduction commands;
- fixture requirements;
- already-proven invariants;
- do-not-change rules;
- expected intermediate behavior;
- suggested test seam.

This is intended to avoid repeated cheap cycles caused by rediscovering bearer/auth fixtures, synthetic bridges, or other test-harness assumptions.

### Repair-chain and failure telemetry

`orch-trace` format v2 adds:
- `validatorToCheapCycles`;
- `repairChainDepth`;
- `creditsInRepairChains`;
- `acceptanceCriterionReworkCount`;
- `criterionOccurrences`;
- `preauthorizedRolloverRuns`.

Tool failures are split into validation-check failures, infrastructure failures, edit failures and timeouts. Expected failing Validator checks no longer generate the same warning signal as an MCP/tool infrastructure problem.

### Account reconciliation and timestamps

Every new supervisor turn attempts to persist the current `premium_interactions` quota snapshot. `session_trace` compares that account counter with locally attributed worker credits and surfaces an unattributed delta when possible. The report explicitly treats this as a reconciliation signal because SDK quota-counter units are not guaranteed to equal local AI-credit telemetry on every plan/runtime.

Continuation runs now persist their start timestamp as well as finish/duration, so session timelines no longer rely on `startedAt: null`.



## V4.5 / 1.4.5 — bounded rework + cross-day session traces

V4.5 is a Copilot-only efficiency release based on real V4.4.4 workloads. Claude/multi-provider support is intentionally deferred to optional V5 work.

The main goal is to reduce repeated cheap work without reducing validation quality:

```text
Validator finds a localized failure
        ↓
VALIDATION_FAILURE_JSON / FIX_PACK
        ↓
cheap implementation directly
        ↓
delta Validator

same fingerprint still failing?
        ↓
stop repeating Scout/cheap loops
        ↓
request justified escalation
```

### Structured Validator fix packs

Validator may now return:

```text
VALIDATION_FAILURE_JSON: {...}
VALIDATION_DECISION: cheap
```

The persisted failure includes classification, a stable fingerprint, target symbols/checks, expected/actual behavior, localization/root-cause confidence, and the recommended implementation profile.

When the failure is localized and the root cause is known, the normal path is **Validator → cheap**. Another Scout pass is reserved for contradictory evidence or an unknown root cause.

### Delta validation

A new Validator turn receives the prior VALIDATION_PACK. Non-final validation starts from the failing/changed checks instead of blindly re-running an unchanged broad suite. FINAL_VALIDATION remains criterion-complete.

### Stronger cheap rollover

Implementation rollover now scores the lane's **soft target** before the SDK hard cap. Installer/runtime defaults also steer/abort monolithic cheap turns earlier:

```text
warn:   ~16 model calls / 60s / 35 tool calls
abort:  ~28 model calls / 150s / 60 tool calls
context hard pressure: ~78%
```

These are guards, not spending goals. Existing edits are preserved and the worker must leave a focused handoff.

### Message-scoped durable traces

V4.5 records a lightweight `supervisor.turn` marker once per new user work message. The marker stores a short label/boundary, not the full chat.

New local/free MCP tools:

```text
mark_supervisor_turn
session_trace
```

Installed supervisor commands:

Antigravity:

```text
/orch-trace last
/orch-trace previous
/orch-trace 3
/orch-trace 2 full
```

Codex:

```text
$orch-trace last
$orch-trace previous
$orch-trace 3
$orch-trace 2 full
```

`last` means work since the last marked user work message; `previous` means the penultimate; integer N means the Nth previous message. Selection ends at the next marker, so traces remain comparable across restarts and different days.

Compact traces include:
- total AI credits/duration/model calls;
- per-model, role and profile credit distribution;
- tool calls/failures and context/compaction pressure;
- Validator→Scout bounce count;
- cheap-governor and rollover counts;
- repeated validation failure fingerprints;
- per-run model/profile/credits/outcome.

Raw worker answers are omitted by default. Use `full` for token/cache/tool detail; result excerpts remain opt-in.


### Global Copilot usage report

V4.5 also adds a project-independent usage view across every orchestrator workspace under `ORCHESTRATOR_SPRINTS_ROOT`.

New local/free MCP tool:

```text
global_usage
```

Installed commands:

```text
Antigravity
/orch-usage
/orch-usage 2026-09-30
/orch-usage 7d
/orch-usage 30d
/orch-usage 2026-09
/orch-usage 2026-09 full

Codex
$orch-usage
$orch-usage 2026-09-30
$orch-usage 7d
$orch-usage 30d
$orch-usage 2026-09
$orch-usage 2026-09 full
```

Semantics:
- empty/day/today: current local calendar day;
- `YYYY-MM-DD`: one explicit day;
- `7d`: inclusive rolling 7-day window;
- `30d`: inclusive rolling 30-day window;
- `YYYY-MM`: day 01 through the actual last day of that calendar month;
- `full`: include all task/session detail for a multi-day range.

A daily report includes:
- total AI credits, model calls, tools and duration;
- credits by actual telemetry model, role and profile;
- sprint/workspace details;
- task totals;
- physical worker-session totals;
- supervisor-turn boundaries.

Multi-day reports include a row/object for every calendar day (including zero-use days) with total credits, per-model credits and workspace distribution, plus range totals, top tasks/sessions, average credits per active day, calendar-day average and the peak day.

The command optionally attaches the current Copilot account quota snapshot. Historical attribution is intentionally based on local orchestrator run telemetry: **Copilot usage outside this MCP is not attributed to projects/days/models by this report**.



## Architecture

```text
You
 └─ Supervisor: Antigravity / Codex
      ├─ durable sprint memory (.orchestrator/)
      ├─ task routing: scout/validator/writer/cheap/default/deep/fallback
      └─ MCP: copilot-workers
           └─ GitHub Copilot SDK
                └─ persistent worker session
                     ├─ AGENTS.md / repo instructions
                     ├─ read/edit/search
                     ├─ generic shell
                     └─ build/test/adb/docker/go/npm/maven/... as needed
```

The control plane never needs Java-, Next.js-, Go-, ADB-, or project-specific tools. The worker gets generic repository + shell access and discovers the stack itself.

## V3.3 hardening

V3.3 is based on real usage with dirty repositories and partially implemented features. It adds four control-plane guardrails:

- **Durable enforceable constraints.** Sprint/task constraints are injected into every new and resumed worker. Rules like "no builds", "no commits", or "typecheck/lint only" are no longer passive notes.
- **One worker per task lane.** A task with an existing worker session rejects another `spawn_worker` unless the supervisor provides an explicit `newLaneReason`. Normal iteration uses `continue_worker`.
- **Git baseline snapshots.** `repo_snapshot` records HEAD, branch, porcelain status, a binary patch for tracked changes, and hashes of untracked files before workers touch a dirty repo.
- **Scope expansion approval gate.** Workers must return `NEEDS_APPROVAL` before introducing schedulers/crons, infrastructure, deploy config, database migrations, major dependencies, external services, auth/security changes, or broad architectural refactors unless explicitly approved. The supervisor records approval with `approve_scope_change`.
- **Requirement decision gate.** An implementation worker that finds two or more materially different readings of its task returns `NEEDS_DECISION` on its own line. The MCP persists a pending `requirement` DEC that needs a fresh user reply; the lane resumes with `continue_worker` after `resolve_decision`. Scope expansion still uses `NEEDS_APPROVAL`.
- **Antigravity supervisor tool isolation.** The installed custom supervisor uses `excludeDefaultComponents: true` so its built-in repo read/write/shell tools are removed; implementation stays behind the `copilot-workers` MCP control plane.

V3.3 also tightens the Antigravity/Codex supervisor contracts so supervisors do not re-open the target repository to independently re-solve worker conclusions.

The control-plane MCP now exposes 22 tools; CodeGraph is exposed separately as a local custom tool inside Copilot worker sessions. Later hardening adds `project_context`, `task_usage`, `approve_worker_budget`, and `rollover_worker`.

## V3 changes

- Full one-shot installer for a second laptop.
- Compiles TypeScript to `dist/`; runtime no longer depends on `tsx`.
- Single-process MCP launcher: no child/grandchild wrapper can keep stdio open during Antigravity reload. Copilot SDK startup is lazy and SIGTERM exits immediately.
- Automatic model-profile discovery from the authenticated Copilot SDK:
  - `cheap` → Gemini 3.8 Flash when exposed by the SDK; otherwise MAI-Code-1.1-Flash / Haiku / Luna fallback
  - `default` → Claude Sonnet 5
  - `deep` → Claude Sonnet 5.5
  - `fallback` → GPT-5.6 Terra
- `copilot-orchestrator configure-models`, `doctor`, and `models` commands.
- Antigravity global MCP, supervisor agent, `/orchestrate` skill, and scoped MCP permission rule.
- Codex `orchestrator` profile, `$orchestrate` skill, and `codex-orchestrator` launcher.
- GitHub Copilot CLI global MCP configuration and restricted `copilot-orchestrator` agent.
- Persistent sprint state and worker sessions from V2.1 remain intact.

## Requirements

- Linux/macOS
- Node.js 22+
- npm
- Python 3
- GitHub Copilot subscription/account
- Optional supervisors:
  - Antigravity CLI (`agy`)
  - Codex CLI (`codex`)
  - GitHub Copilot CLI (`copilot`)

## Install on a fresh laptop

Unzip and run:

```bash
cd copilot-orchestator-agents
chmod +x install.sh
./install.sh
```

The installer writes the runtime to:

```text
~/.local/share/copilot-orchestrator-v4
```

and creates:

```text
~/.local/bin/copilot-workers-mcp
~/.local/bin/copilot-orchestrator
~/.local/bin/codex-orchestrator
~/.local/bin/agy-orchestrator
~/.local/bin/copilot-cli-orchestrator
```

If GitHub Copilot is not authenticated yet:

```bash
copilot
```

then run `/login`, exit Copilot, and execute:

```bash
copilot-orchestrator configure-models
copilot-orchestrator doctor
```

The installer does not need your model IDs hard-coded. It asks the Copilot SDK for the model IDs actually exposed to your account.

**Active supervisors: Antigravity (preferred) and Codex.** Copilot CLI as supervisor is deprecated because of its observed supervision cost. Its launcher/configuration remain for compatibility and critical fixes; no new supervisor-specific features or repeated performance benchmarks are planned. This does not deprecate the Copilot SDK/CLI runtime required for workers.

For legacy GitHub Copilot CLI compatibility, `copilot-cli-orchestrator` or `copilot --agent copilot-orchestrator` remains available. Supported CLI contract is **>= 1.0.95**. The installer uses `COPILOT_HOME` when set (otherwise `~/.copilot`), installs a user-level agent restricted to the public `work_*` tools, and fails closed when version/authentication cannot be verified or a project-level `.mcp.json` / `.github/mcp.json` shadows `copilot-workers` incompatibly. `copilot mcp get copilot-workers --json` can inspect the effective server. The authenticated compatibility fixture `ORCHESTRATOR_LIVE_COPILOT_E2E=1 npm run smoke:v63:copilot-cli:live` is opt-in and excluded from default CI; it is not part of the performance matrix. See [integrations/copilot-cli/SKILL.md](integrations/copilot-cli/SKILL.md).

The performance harness defaults to `agy,codex` and rejects `--clients copilot` before starting a client. Codex benchmark sessions explicitly request `--model gpt-6-luna --config 'model_reasoning_effort="high"'`; the manifest and report record that request separately from runtime-observed identity. This is a benchmark supervisor setting; worker profiles and the user's normal Codex configuration are independent. Historical Copilot results and costs are retained. New runs using Luna High must not be pooled with earlier Codex supervisor runs as identical-model comparisons.

## Model profiles

Stored globally at:

```text
~/.config/copilot-orchestrator/models.json
```

The supervisor selects logical profiles; the installer resolves them only against the authenticated Copilot **SDK** catalog. The Copilot CLI picker can expose a model that is not returned as usable by the SDK, so the generated config records per-candidate diagnostics such as `eligible`, `not_returned_by_sdk`, `disabled_by_sdk`, or `excluded`.

The installer exposes three strategies:

```text
1) Legacy
   historical stable mapping

2) Standard
   Luna             → control/scout/validator/writer/critic
   MAI-Code         → mechanical / micro edits
   Gemini 3.8 Flash → cheap preferred
   Gemini 3.7 Flash → temporary cheap fallback while SDK 3.8 availability is incomplete
   MAI-Code         → final cheap fallback for normal bounded coding
   Grok 4.7         → agentic / cheap+ multistep and recovery
   GPT-5.3-Codex    → coding_strong experimental candidate (never automatic)
   Sonnet 5.5       → planner/default/advisor and deep on Pro
   Opus 5.5         → all deep roles on Pro+
   Terra            → emergency fallback

3) Cheap
   preserves the former "Nueva — Pro/Pro+" behavior:
   MAI-Code         → cheap principal
   Gemini/Haiku     → recovery
   Luna             → control/small planner
   Sonnet 5.5       → premium/default
   Pro+ may prefer Sol for deep coding and Opus for architecture
```

Standard Pro+ intentionally does **not** auto-route through GPT-6.1 Sol before Opus. Historical preset IDs `pro` and `pro_plus` normalize to `cheap_pro` and `cheap_pro_plus`, so an existing reinstall does not silently change strategy. `standard_pro` / `standard_pro_plus` are the new specialized presets.

Under Standard, Scout persists a separate `IMPLEMENTATION_PROFILE` classification. `work_implement` uses it only for the first lane: `mechanical` for surgical edits, `cheap` for normal bounded coding, `agentic` for tool-heavy/multistep/recovery work, and `default/deep` for the existing guarded semantic/deep paths. `coding_strong` is deliberately **not** selected automatically; invoking GPT-5.3-Codex requires an explicit benchmark reason and still obeys the premium routing gates.

Haiku 4.5 is no longer part of Standard automatic routing. It remains only in the backward-compatible Legacy/Cheap strategies. Gemini 3.7 is a temporary fallback and is scheduled for GitHub Copilot deprecation on 2026-10-19; Gemini 3.8 remains the preferred cheap model whenever the worker SDK actually exposes it. GPT-5.4 and GPT-5.5 are likewise not introduced into the new routing because GitHub has announced their 2026-10-19 deprecation.

Every preset is constrained by the authenticated SDK catalog. Pro/Pro+ in the installer are strategy variants, not subscription detection, availability guarantees, or cost guarantees. A missing preferred model falls back only to an explicit candidate in that profile and emits a reasoned warning.

Each session starts with a 30-credit safety cap. This is a ceiling, not a fixed charge.

## Hierarchical planner artifacts

Current plans persist a stable `PLAN_ROOT` and one append-only `PLAN_GROUP` lineage per group. Legacy plans are still materialized as a compatibility group. Under the adaptive planner, high-coordination work starts with `decision=progressive_root`: the Planner emits only the complete group DAG, blockers, coverage and fixed non-executable placeholder slice keys. Those groups remain `PLANNING` rather than pretending implementation detail is known.

A later `group_expand` planner call expands exactly one unblocked group. It must preserve the hierarchy and every non-target group, fill only that group's fixed placeholder slices with paths/symbols/invariants/criteria, and make that group `READY`. Expansion writes new `PLAN_GROUP`/`PLAN_ROOT` revisions under the **same PLAN id**, so a group already being implemented does not become stale when another group is planned. Group dependencies gate implementation/validated completion, not advance planning; the Planner lane has a separate serialization key so independent future groups are concurrency-capable when the supervisor issues parallel calls. Durable checkpoint group keys are promoted into PLAN_GROUP lineage when retained by the root plan.

`orch-trace` now reports `progressiveRootRuns`, `groupExpansionRuns`, `groupExpansionAiCredits`, `timeToFirstReadyGroupMs`, `plannerCreditsUntilFirstReadyGroup`, `plannerImplementationOverlapMs` and `pipeliningObserved`. These fields make production ROI measurable; the repository does not invent production values when no real run has observed them.

## Antigravity

V3 configures:

```text
~/.gemini/config/mcp_config.json
~/.gemini/config/agents/copilot-orchestrator/agent.md
~/.gemini/antigravity-cli/skills/orchestrate/SKILL.md
~/.gemini/antigravity-cli/settings.json
```

After installation, fully close old `agy` sessions and start a new one in the target repo:

```bash
cd /path/to/repo
agy
```

Check:

```text
/mcp
```

For an entire sprint:

```text
/agents
```

select `copilot-orchestrator`.

For one delegated task while staying on the normal agent:

```text
/orchestrate Fix the refresh-token bug and validate the relevant tests.
```

### Antigravity exit status 143

Unix status `143` is `128 + SIGTERM(15)`. A stdio MCP host normally terminates its child on reload. Older V2 launchers used `exec tsx ...`, so Antigravity 1.2.x could report the normal SIGTERM shutdown as a reload failure.

V3 runs a small signal-aware launcher that forwards the signal to the MCP server and exits `0` after an expected stop. The installer also clears only Antigravity's generated cache for `copilot-workers` so the current MCP schema is rediscovered.

If an old live session still owns the V2 process, fully exit `agy` and relaunch it after installation.

## Codex

The installer creates:

```text
~/.codex/orchestrator.config.toml
~/.codex/skills/orchestrate/SKILL.md
```

and removes only a legacy global `[mcp_servers.copilot-workers...]` block from `~/.codex/config.toml` if it exists. This gives a real toggle:

```bash
codex                 # normal Codex
codex-orchestrator    # Codex + copilot-workers MCP
```

Inside `codex-orchestrator`:

```text
/mcp
```

should show `copilot-workers` connected.

Use:

```text
$orchestrate
```

for explicit delegation instructions.

## Sprint memory

A sprint workspace is separate from the source repository. Example:

```text
~/ai-sprints/zombiebox/.orchestrator/
├── sprint.json
├── decisions.md
├── tasks.jsonl
├── tasks/
├── workers.json
└── runs/
```

The supervisor conversation is not the database. Stable goals, task state, decisions, worker session IDs and usage are persisted here. A new Antigravity/Codex conversation can call `sprint_context` and continue the sprint.

## Repo instructions

Copilot workers run with the source repo as their `workingDirectory`, so repository instructions such as `AGENTS.md` remain part of the worker environment. The supervisor does not have to duplicate those rules.

## Useful commands

```bash
copilot-orchestrator version
copilot-orchestrator models
copilot-orchestrator configure-models
copilot-orchestrator doctor
```

## Upgrade from V2/V2.1

Run the V3 `install.sh`. It:

- leaves `~/ai-sprints/*` untouched;
- updates `~/.local/bin/copilot-workers-mcp` to V3;
- reuses/refreshes `models.json`;
- replaces the orchestrator agent/skills;
- backs up changed config files under `~/.config/copilot-orchestrator/backups/<timestamp>/`;
- leaves the old V2 source directory in place, so rollback is possible.


## V3.0.1 model discovery note

Copilot surfaces can expose slightly different model catalogs. In particular, the interactive CLI may show a model that the Copilot SDK `models.list()` call does not expose. V3.0.1 therefore treats logical profiles as capability tiers, not hard dependencies on one model.

Default resolution order:

- `cheap`: Gemini 3.8 Flash → MAI-Code-1.1-Flash → Claude Haiku 4.5 → GPT-6 Luna → GPT-5.6 Luna
- `default`: Claude Sonnet 5 → Sonnet 5.5 → GPT-5.6 Terra → GPT-5.4 → GPT-5.3-Codex
- `deep`: Claude Sonnet 5.5 → Sonnet 5 → GPT-5.6 Terra → GPT-5.4
- `fallback`: GPT-5.6 Terra → GPT-5.4 → GPT-5.3-Codex → Grok 4.7

You can force exact SDK-visible IDs during configuration with `ORCHESTRATOR_CHEAP_MODEL`, `ORCHESTRATOR_DEFAULT_MODEL`, `ORCHESTRATOR_DEEP_MODEL`, and `ORCHESTRATOR_FALLBACK_MODEL`.


## Antigravity 1.2.x reload note (0.3.2)

Antigravity CLI may require a stdio MCP channel to close within roughly 100 ms when `/mcp` reloads. V3.2 therefore uses a **single Node process**, starts the Copilot SDK lazily only when a Copilot-backed tool is called, and exits synchronously on SIGTERM. If an older launcher is still stuck, fully exit `agy` and run:

```bash
copilot-orchestrator repair-antigravity
agy
```

Do not use `/mcp` from the old `agy` process after upgrading; start a fresh process.


## V3.3 workflow example

For a dirty repo with a rule such as "do not build":

```text
sprint_context
  ↓
ensure_sprint
  ↓
checkpoint_sprint(
  constraintsToAdd=[
    "Do not run build commands. Allowed validation: tsc --noEmit, lint, formatting checks, unit tests.",
    "Do not git commit, push, deploy, or publish."
  ]
)
  ↓
create_task
  ↓
repo_snapshot(taskId=...)
  ↓
spawn_worker(profile="default")   # one lane
  ↓
continue_worker(...)              # same task, same cached session
```

If the worker discovers that a cron is necessary but the task never asked for one:

```text
worker → NEEDS_APPROVAL
supervisor → asks user
user approves
supervisor → approve_scope_change(taskId, "Add a Vercel Cron ...")
supervisor → continue_worker(existing session)
```

The supervisor must not silently approve its own architectural or infrastructure expansion.

## Upgrade to V3.3

Pull the branch/release and rerun:

```bash
./install.sh
```

Existing `~/ai-sprints/*` state remains compatible. Old sprint/task JSON files simply lack the new optional `constraints`, `approvedScopeChanges`, and `baselineSnapshotId` fields until they are used.

V3.3 also treats an existing **empty** Antigravity `mcp_config.json` or `settings.json` as an empty configuration instead of failing JSON parsing.


### Worker fan-out and timeout discipline

V3.3 treats a worker as a **task lane**, not as a disposable query.

Normal flow:

```text
one user objective
  → one durable task
  → one spawn_worker
  → continue_worker for audit / implementation / validation / corrections
```

A second worker requires `newLaneReason`. The MCP also prevents a new worker in the same repository while another active/planned task already owns a worker lane, unless the supervisor explicitly justifies a real parallel/escalation lane.

If the client times out while waiting for `spawn_worker`, **do not respawn**. The original server-side worker may still be running. Use:

```text
worker_registry
worker_status(sessionId)
```

and wait if the status is `running`.

### Interactive decisions and sprint configuration

V3.3 distinguishes:

- **constraints** — hard execution/safety rules injected into workers;
- **preferences** — reusable workflow/style conventions injected into workers;
- **decisions** — durable architectural/product conclusions;
- **pending decisions** — user questions that block or materially affect the workflow.

Examples:

```text
constraint:
Do not run builds. Allowed validation: tsc --noEmit, lint, formatting checks and unit tests.

constraint:
Do not git push, deploy, or publish.

preference:
When commits are requested, use "type: description" without scopes.
```

Supervisors should detect reusable candidates from conversation. If the user did not clearly say the rule is permanent for the sprint, they ask once whether it should be saved. Related candidates should be batched into one concise question.

For important technical choices, supervisors use `request_decision`, ask the user with concrete options/trade-offs, then call `resolve_decision` after the user answers. Scope-changing choices can be persisted as `scope_approval` and resumed in the **same worker session**.


## V3.3.1 / 0.3.4 — project context and session-isolation fixes

Real Antigravity usage exposed three additional problems:

1. The supervisor had no safe way to know the current repo after built-in tools were removed, so it tried nonexistent tools such as `get_current_directory`, `run_command`, and `read_file`.
2. A static `~/ai-sprints/default` workspace allowed unrelated objectives/repos to collide with stale task/worker state.
3. A new objective in the same repo could be forced onto an old Copilot session, causing unnecessary context reload and high AI-credit consumption.

0.3.4 fixes these issues.

### project_context

A new lightweight MCP tool:

```text
project_context()
→ launch cwd
→ exact git repo root
→ branch
→ auto-derived sprint workspace
→ compact current sprint/task summary
```

Supervisors call it first and never guess repo paths.

### Automatic repo/branch sprint isolation

The MCP launcher now derives a workspace from the actual launch repo + branch:

```text
~/ai-sprints/<repo>-<branch>-<repoHash>
```

The installer no longer injects one static `ORCHESTRATOR_WORKSPACE` into every project. It configures:

```text
ORCHESTRATOR_AUTO_WORKSPACE=1
ORCHESTRATOR_SPRINTS_ROOT=~/ai-sprints
```

This prevents one project's active workers from contaminating another project or branch.

### Safer path handling

Worker/repo tools now:

- default to the exact repo captured at MCP launch;
- safely expand `~/...`;
- resolve relative paths against the MCP launch cwd;
- no longer require the supervisor to invent an absolute repo path.

### New objective vs. same objective

Successful worker turns now mark the durable task `completed`. A follow-up for the **same objective** may still call `continue_worker`, which reopens the task for that turn.

A genuinely new objective creates a new task + new worker session. It must not reuse a previous worker merely because the repo is the same.

This is important for token/credit efficiency: resuming an old session for an unrelated task can pull a large stale context into the new request.

### Easier recovery calls

`worker_status` accepts either `sessionId` or `taskId` and can infer the worker when exactly one current-repo worker exists.

`continue_worker` accepts `taskId` instead of requiring the supervisor to know both session id and repo path.

### Antigravity custom-agent tools

The custom supervisor remains isolated from general repo editing with `excludeDefaultComponents: true`, but explicitly enables the built-in `ask_question` tool so important choices and sprint-configuration candidates can be asked interactively.

The supervisor should never call nonexistent cwd/file helper tools. Use `project_context` for repo/workspace information and `ask_question` for user decisions.


## 0.3.5 — durable approvals and restart-safe lane recovery

A further real workload exposed two recovery gaps:

1. A worker correctly returned `NEEDS_APPROVAL`, but the supervisor asked the user without persisting the pending choice first.
2. After an MCP/runtime restart, a persisted Copilot session id may no longer be recognized by the new runtime even though the durable task should continue.

0.3.5 fixes both.

### Automatic pending decisions

When a worker result contains `NEEDS_APPROVAL`, the MCP now automatically creates a durable pending decision attached to the task and source worker session.

The worker result returned to the supervisor includes:

```text
needsApproval: true
pendingDecision: {
  id,
  category,
  question,
  context,
  sourceWorkerSessionId,
  persistHint
}
```

The supervisor should **not** call `request_decision` again. It should ask the user using that pending decision and then call `resolve_decision`.

Because the decision lives in sprint state, a restarted/new Antigravity or Codex conversation can recover it through `project_context` / `sprint_context` before doing more work.

### MCP-instance ownership and stale-running recovery

Workers now record the MCP instance that launched their active turn.

```text
ownerInstanceId: mcp-...
```

`worker_status` distinguishes:

- **running in the current MCP instance** → wait; do not respawn;
- **persisted running from another MCP instance** → `staleRunning=true` is diagnostic only. Inspect `blockingWorkers` and `recovery`: automatic retirement requires the exact terminal run plus a demonstrably exited owner process. Unknown legacy owners remain blocked; never assume they are dead.

### Lost Copilot session recovery

`continue_worker` first tries `resumeSession`.

If Copilot reports that the persisted session no longer exists after a runtime/MCP restart, the orchestrator automatically:

1. keeps the same durable task lane;
2. marks the old session paused;
3. creates a replacement session using the same model/profile/repo/budget;
4. injects a compact recovery handoff with task goal + previous result + current constraints/preferences;
5. continues the requested follow-up.

This is **not** treated as a new objective and does not create a second durable task.

### Supervisor recovery rule

After any restart/reconnect:

```text
project_context
  ↓
sprint_context
  ↓
pendingDecisions?
  ├─ yes → ask/resolve user decision first
  └─ no  → continue current task or create a new objective
```

Never trust stale task/session identifiers from the chat without reconciling them against the current repo/branch workspace first.


## 0.3.6 — per-turn usage observability

0.3.6 adds first-class telemetry so AI-credit optimization can be based on evidence instead of the GitHub dashboard alone.

GitHub Copilot SDK emits `assistant.usage` once per model API call and exposes prompt-cache, reasoning, latency, and token fields. It also emits tool lifecycle events and exposes cumulative session usage through `session.usage.getMetrics`.

The orchestrator now records those signals for each worker **turn**.

### Important accounting fix: turn delta vs session total

`session.usage.getMetrics` is cumulative for the entire Copilot session. Reusing a session therefore cannot use the raw cumulative number as the cost of the latest follow-up.

For every spawn/continue turn, 0.3.6 takes:

```text
usageBefore
  ↓
worker turn
  ↓
usageAfter
  ↓
delta = usageAfter - usageBefore
```

Persisted `telemetry.usage.aiCredits` is the **turn delta**.

`telemetry.usage.sessionAiCreditsTotal` is retained separately as the cumulative session total.

### Signals collected

Full telemetry is persisted only in:

```text
<workspace>/.orchestrator/runs/<runId>.json
```

It includes:

```text
durationMs

usage:
  aiCredits                  # this turn only
  sessionAiCreditsTotal      # cumulative session total
  modelCalls
  inputTokens
  outputTokens
  reasoningTokens
  cacheReadTokens
  cacheWriteTokens
  cacheReadShare
  premiumRequestCostSignal
  apiDurationMs
  averageTimeToFirstTokenMs
  modelCallsByModel
  modelMetrics

tools:
  total
  successes
  failures
  byName
  failuresByName
  durationMsByName

context:
  maxTokens
  tokenLimit
  maxUtilizationPct
  maxMessagesLength
  compactions
  compactionTokensRemoved

subagents:
  started
  completed
  failed
```

Tool arguments and raw command output are **not** duplicated into telemetry.

### Compact worker response

The supervisor does not receive the full telemetry payload after every worker turn. It gets a compact `usage` object with the main diagnostics:

```text
aiCredits
sessionAiCreditsTotal
durationMs
modelCalls
input/output/reasoning tokens
cacheRead/cacheWrite tokens
cacheReadShare
toolCalls/toolFailures
maxContextUtilizationPct
compactions
```

This preserves supervisor context while keeping the full evidence on disk.

### task_usage

New MCP tool:

```text
task_usage(taskId=...)
```

It aggregates all observed runs in the task without launching another AI worker.

Example use cases:

```text
"How much did this task cost?"
"How many model calls did it make?"
"Did the prompt cache actually help?"
"Which tools caused the most round-trips?"
"Did the task compact its context?"
```

It returns:

- total observed AI-credit deltas;
- run/model-call/token totals;
- cache-read/write totals;
- per-model breakdown;
- tool-call/failure counts by tool;
- per-run compact metrics.

Historical runs created before telemetry are reported as `unobservedRuns` rather than guessed.

### Why this matters

The dashboard can show that a task moved the account from, for example, 96 to 106 credits. It cannot explain whether that was caused by:

- many model API calls;
- large fresh prompts;
- poor cache reuse;
- high output/reasoning volume;
- many tool/model round-trips;
- context compaction;
- or an unnecessarily reused long session.

0.3.6 makes those cases distinguishable.


# V3.4 / 0.4.0 — cost control and CodeGraph-first workers

V3.4 consolidates the fixes learned from real Antigravity and Codex runs.

## What changed

### Real worker-turn timeout

Copilot SDK `sendAndWait` defaults to a short wait if no timeout is supplied. V3.4 explicitly uses:

```text
ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS=3600000
```

(default 60 minutes).

If that real timeout is reached, the orchestrator calls `session.abort()` before recording failure. A client timeout can no longer silently leave the worker burning credits in the background.

### Budget increases require the user

Supervisors cannot raise the profile/session credit cap in `spawn_worker` or `continue_worker`.

When a continuation approaches its cap, the MCP returns locally:

```text
needsBudgetApproval: true
pendingDecision: ...
```

without making another model call.

After the user explicitly approves:

```text
resolve_decision
→ approve_worker_budget
→ continue_worker
```

This prevents a supervisor from autonomously changing 30 → 35 → 40 credits.

### Cost-aware task decomposition

"One lane per objective" is retained, but mixed-cost work is no longer supposed to be bundled into one expensive worker.

Example:

```text
AGENTS/docs/handoff cleanup
  → cheap/default
  → complete

AirPlay protocol debugging
  → deep
```

These lanes are sequential unless truly independent. A long prompt or large repo alone is not a reason to select `deep`.

## CodeGraph under the hood

When `codegraph` is on PATH and `ORCHESTRATOR_CODEGRAPH` is not disabled, `project_context` verifies/initializes the graph once for the repo.

Before initialization, the orchestrator writes these rules to the repository-local Git exclude file resolved by:

```bash
git rev-parse --git-path info/exclude
```

Rules:

```text
.codegraph/
.codegraph-cache/
```

The tracked project `.gitignore` is not intentionally modified by the orchestrator.

If the graph does not exist:

```text
codegraph init <repo>
```

If it exists:

```text
codegraph sync <repo>
```

Initialization/sync are local deterministic work and use no Copilot AI credits.

### Worker tool

Every Copilot worker gets one additional custom tool:

```text
codegraph_explore
```

It shells out to the local CodeGraph CLI, syncs incrementally, runs a focused `codegraph explore` query, and bounds the returned output.

Workers are instructed to use it first for:

- unknown code locations;
- cross-file flows;
- callers/callees;
- callbacks/dynamic dispatch;
- architecture/relationship questions;
- blast radius.

They should **not** re-run grep/view over the same source immediately after CodeGraph already returned that source.

For exact known-file edits or precise post-edit verification, normal view/grep remains appropriate.

If CodeGraph is unavailable, workers fall back to built-in tools instead of retrying repeatedly.

### Why CodeGraph can reduce token use

CodeGraph itself does not make model tokens free. The intended saving is:

```text
one targeted graph query
vs.
grep → read → grep → read → callers search → more reads
```

Fewer model/tool round-trips and fewer irrelevant file bodies mean less repeated fresh input.

Broad CodeGraph queries can still return too much context, so the worker policy explicitly requires focused queries.

## V3.4 runtime environment

Installer configures:

```text
ORCHESTRATOR_CODEGRAPH=auto
ORCHESTRATOR_CODEGRAPH_MAX_OUTPUT_CHARS=24000
ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS=3600000
ORCHESTRATOR_BUDGET_RESERVE_CREDITS=2
```

Set `ORCHESTRATOR_CODEGRAPH=off` to disable graph bootstrap/tool usage.

CodeGraph is optional. If it is missing, install it separately:

```bash
npm i -g @colbymchenry/codegraph
```

The installer warns but does not install it silently.

## Other token-saving behavior already retained

V3.4 keeps the previous hardening:

- same objective → same persistent worker session;
- new objective → new session, avoiding stale-context baggage;
- one worker lane instead of audit/gap/implementation fan-out;
- compact command output through `compact-run`;
- repo/branch-isolated sprint workspaces;
- stable model/tool configuration within a lane for better prompt-cache reuse;
- durable constraints/preferences instead of re-explaining them every turn;
- CodeGraph-first discovery instead of repeated filesystem exploration;
- per-turn telemetry and `task_usage` for measured optimization.

## Recommended validation before merging

```bash
git checkout v3.3.1-context-fixes
git pull
npm install
npm run check
npm run build
./install.sh
```

Then fully restart `agy` and `codex-orchestrator`.


## V3.4 context rollover

V3.4 can rotate the **physical Copilot session** without discarding the durable task.

This addresses long-running lanes where the task is still valid but the model context has become expensive:

```text
TASK ZB-001
├── worker session A  ← old, large context
└── worker session B  ← fresh rollover, same durable task
```

### Telemetry-based recommendation

`task_usage` and `worker_status` now include `rolloverRecommendation`.

The recommendation scores observed signals such as:

- cumulative session credits relative to its cap;
- recent prompt cache-read share;
- fresh input tokens per model call;
- total recent fresh input;
- context-window utilization;
- compactions;
- context-heavy model/tool-call ratio.

The recommendation is one of:

```text
continue
rollover
ask
```

It does **not** automatically spend more credits. It is advisory until the user approves.

### Budget-boundary decision

When `continue_worker` reaches the configured budget reserve, it makes **no model call**. It creates a durable decision with:

```text
ROLLOVER
  Start a fresh worker session for the SAME task
  using the normal profile cap.

INCREASE
  Keep the existing session/context and raise its cap.

STOP
  Stop here.
```

If telemetry indicates context inefficiency, ROLLOVER is presented first and recommended.

### Rollover approval flow

```text
needsBudgetApproval
        ↓
user chooses ROLLOVER
        ↓
resolve_decision(
  resolutionCode="rollover"
)
        ↓
rollover_worker(
  taskId=...,
  decisionId=...,
  message="focused remaining work"
)
```

The new session receives a compact handoff containing:

- durable task goal;
- acceptance criteria;
- sprint/task constraints;
- sprint preferences;
- approved scope changes;
- Git baseline id;
- previous worker result;
- compact recent usage/rollover signal;
- focused remaining work.

It explicitly tells the new worker not to redo broad discovery and to use CodeGraph first for unknown structural questions.

### Cost safety

An unchanged cheap rollover can run automatically within the V5.0.2 limits (one per slice, two per task). A change of authority, model/profile or budget requires the corresponding explicit authorization; a fresh session cannot silently expand those bounds.

The target profile defaults to the previous profile. A rollover may move to the same or a cheaper logical profile (for example `deep → default`), but it may not silently escalate to a more expensive one.

### Why rollover can be cheaper than increasing the old cap

Continuing an old session can repeatedly process a large prompt/context even when prompt caching is partial. A fresh session trades that historical context for a compact durable handoff.

The expected optimization is:

```text
old session:
large context × many model calls

vs.

rollover:
small handoff + CodeGraph-targeted rediscovery
```

The actual savings are measured with `task_usage`, not assumed.


# V4 / 1.0.0 — Scout-first orchestration

V4 separates **evidence acquisition** from **implementation** so expensive coding models do not spend most of their budget discovering where code lives.

## New logical profile

```text
scout → GPT-6 Luna (preferred)
```

Fallbacks are GPT-5.6 Luna, MAI-Code-1.1-Flash, and Claude Haiku 4.5.

Default scout cap:

```text
12 AI credits
```

This cap is intentionally much smaller than implementation profiles and can be changed in `~/.config/copilot-orchestrator/models.json`.

## New workflow

```text
User request
   ↓
Is the next step mostly evidence gathering?
   ├─ yes
   │   ↓
   │ spawn_scout
   │   ↓
   │ GPT Luna, read-only
   │   ↓
   │ EVIDENCE_PACK
   │   ↓
   │ Is implementation justified?
   │      ├─ no → report / stop
   │      ├─ yes, ordinary → default / Sonnet
   │      └─ yes, genuinely hard → deep
   │
   └─ no → implementation worker directly
```

A scout is attached to the same durable task but is not considered a competing implementation lane.

The first implementation worker after completed scout work automatically receives the latest evidence pack and is instructed not to repeat broad discovery.

## Scout read-only enforcement

Scout sessions deliberately do not receive `bash` or `edit`.

Available tools:

```text
codegraph_explore
view
grep
glob
git_inspect
```

`git_inspect` is a V4 custom read-only Git tool supporting only:

```text
status
log
show
diff
```

It cannot checkout, commit, reset, rebase, clean, push, or modify the working tree.

If a scout discovers that the next useful step requires a build, test, reproduction, code edit, or external side effect, it reports that as the next action instead of performing it.

## EVIDENCE_PACK

Scout findings are persisted under:

```text
<workspace>/.orchestrator/evidence/
```

A pack contains:

- scout task/session/model metadata;
- compact source-grounded scout result;
- scout usage summary.

The scout output format asks for:

1. scope answered;
2. key findings;
3. relevant files/symbols;
4. Git/history evidence;
5. existing test/log evidence by inspection;
6. ranked hypotheses/conclusions;
7. exact unresolved gaps;
8. recommended next action;
9. compact handoff.

Use:

```text
evidence_pack(taskId=...)
```

to recover the latest scout evidence locally without another model call.

## Implementation handoff

When `spawn_worker` starts the first implementation worker for a task that only has completed scouts, V4 allows the handoff without requiring `newLaneReason`.

The implementation prompt automatically contains:

```text
SCOUT EVIDENCE PACK
...
Treat this as prior evidence.
Do not repeat broad discovery.
Verify only exact details needed for implementation.
```

After a real implementation worker exists, normal anti-fanout rules apply again and follow-ups use `continue_worker`.

## Scout continuation and rollover

If a scout needs one more read-only pass, `continue_worker` preserves its scout role and therefore still has no edit/bash capability.

A scout rollover also remains read-only.

This prevents a cheap audit session from silently becoming an implementation session after restart or context rollover.

## Why the supervisor can also be GPT Luna

V4 intentionally allows the same inexpensive model family in two distinct roles.

```text
GPT Luna supervisor
  → manages MCP state, routing, user decisions
  → no repository engineering tools

GPT Luna scout
  → separate Copilot session
  → read-only repository evidence tools
  → outputs EVIDENCE_PACK
```

The model is the same family, but the tool surface and objective are completely different.

## Recommended routing

```text
scout
  read-only audit, archaeology, logs, commits, test coverage, blast radius

cheap
  mechanical low-risk implementation

default
  normal implementation / ordinary debugging

deep
  genuinely difficult protocol, concurrency, multimedia, architecture

fallback
  alternate model family when needed
```

Repo size or prompt length alone are not reasons to use `deep`.

## V4 control-plane tools

V4 exposes 24 supervisor/control-plane tools, including:

```text
spawn_scout
evidence_pack
spawn_worker
continue_worker
rollover_worker
task_usage
...
```

CodeGraph remains a worker-session custom tool rather than another supervisor tool.

## Upgrade / validation

```bash
git checkout v4-scout-audit
git pull
npm install
npm run check
npm run build
./install.sh
```

V4 installs its runtime under:

```text
~/.local/share/copilot-orchestrator-v4
```

The stable launchers remain:

```text
~/.local/bin/copilot-workers-mcp
~/.local/bin/copilot-orchestrator
~/.local/bin/codex-orchestrator
```

Fully restart Antigravity and Codex after installation so the new 24-tool MCP schema and updated skills are loaded.


## V4 scout budget compatibility note

Real Copilot runtime validation showed that `sessionLimits.maxAiCredits` has a minimum of **30 AI credits**. The original V4 draft incorrectly configured the scout hard cap as 12, causing:

```text
Minimum session limit is 30 AI credits
```

V4 now separates:

```json
"scout": {
  "model": "gpt-6-luna",
  "maxAiCredits": 30,
  "targetAiCredits": 12
}
```

- `maxAiCredits=30` is the SDK-compatible hard session ceiling.
- `targetAiCredits=12` is the orchestrator's advisory cost target for the evidence pass.

`spawn_scout` normalizes legacy/stale scout configs below 30 to the SDK minimum automatically, so an old `models.json` with `maxAiCredits: 12` no longer bricks scout startup.

`configure-models` also migrates a legacy scout cap below 30 into `targetAiCredits` and writes a valid hard cap of 30.

The scout prompt is told to stop when sufficient evidence is available rather than treating 30 credits as a spending goal. Its response reports `softTargetExceeded` when the observed turn crossed the advisory target.


## V4 scout rollover refinement

Scout/Luna sessions use different rollover economics from Sonnet implementation sessions.

A single scout pass can legitimately read a lot of source while remaining extremely cheap. Therefore V4 no longer turns these signals into a rollover recommendation by themselves:

```text
low cache-read share
high fresh input
many tool calls
```

while the scout is still below its advisory `targetAiCredits` and context is healthy.

For `role=scout`:

```text
below soft target + no compaction + context <75%
  → continue

at/above soft target
  → ask/rollover depending on repeated pressure

compaction or context >=75%
  → strong rollover signal
```

Token/cache pressure only contributes to scout rollover after multiple observed turns.

### Soft-target continuation gate

If a scout session has already reached its soft target, a later `continue_worker` call performs a local preflight and makes **zero model calls** until the user decides.

It returns:

```text
needsScoutContinuationApproval=true
```

Options should be:

```text
USE_EVIDENCE
CONTINUE_SCOUT
STOP
```

To permit one extra scout turn:

```text
resolve_decision(resolutionCode="continue_scout")
→ continue_worker
```

After that turn the previous approval becomes stale automatically, so another above-target continuation needs a new decision.

### Scout session ids

Recovered/replacement Scout sessions now preserve the `scout-<uuid>` prefix. Implementation sessions continue to use `worker-<uuid>`.


# V4.2 / 1.2.0 — objective isolation and cheap writer routing

V4.2 addresses the next two cost leaks observed in real Zombiebox runs:

1. a new YouTube objective was incorrectly attached to the existing AirPlay task, mixing telemetry/context;
2. after a cheap Luna scout completed the technical research, a default Sonnet worker spent ~15 credits merely turning the evidence into Markdown.

## Semantic objective tasks

A durable task now carries:

```text
objectiveKey
workKind
```

Recommended examples:

```text
airplay-audio
youtube-playback
spotify-playback
```

Use:

```text
start_objective(...)
```

when the user's technical focus changes materially.

This allows one repo to keep multiple active/deferred objectives without mixing their:
- workers;
- evidence packs;
- task_usage telemetry;
- budgets;
- rollovers;
- results.

`approve_scope_change` is now same-objective only and requires a matching objectiveKey. A legacy task with no objectiveKey cannot be silently scope-mutated into another feature/provider.

## Machine-readable scout routing

New scouts end with exactly one:

```text
ROUTING_DECISION: stop
ROUTING_DECISION: writer
ROUTING_DECISION: default
ROUTING_DECISION: deep
ROUTING_DECISION: user_decision
```

The value is persisted as `recommendedAction` in the EVIDENCE_PACK.

The control plane enforces the important cases:

- `writer` → generic spawn_worker is rejected; use spawn_writer;
- `stop` → implementation is rejected unless the user explicitly overrides;
- `user_decision` → implementation is rejected until the user resolves/overrides it;
- documentation-only task → generic implementation workers are rejected.

This prevents the supervisor from reflexively invoking Sonnet after a scout has already decided that no implementation is warranted.

## Cheap writer lane

New tool:

```text
spawn_writer
```

Writer is for:
- Markdown handoffs;
- evidence/status reports;
- AGENTS/docs cleanup;
- changelogs;
- evidence-pack → durable document work.

Default profile:

```json
"writer": {
  "model": "gpt-6-luna",
  "maxAiCredits": 30,
  "targetAiCredits": 6
}
```

The SDK cap remains 30 because Copilot requires that minimum, but the writer soft target is 6.

Writer tools:

```text
view
grep
glob
docs_write_file
```

No generic edit, shell, builds, tests, ADB, CodeGraph archaeology, commits or deployments.

`docs_write_file` is a custom tool that rejects every path not present in the explicit `allowedPaths` list, so the documentation boundary is enforced by the tool layer rather than prompt text alone.

The writer also receives the latest EVIDENCE_PACK. The writer is told to transform existing evidence rather than rediscover technical facts.

Writer continuations are protected by the same low-cost soft-target gate used for scouts.

## Expected mixed flow

For:

> investigate YouTube and write a durable status handoff

V4.2 expects:

```text
start_objective("youtube-playback")
        ↓
spawn_scout (Luna)
        ↓
EVIDENCE_PACK
        ↓
recommendedAction=writer
        ↓
spawn_writer (Luna)
        ↓
Markdown
```

Not:

```text
AirPlay task
  ↓ scope mutate to YouTube
Luna scout
  ↓
Sonnet 5 documentation worker
```

Sonnet is reserved for actual implementation/debugging once evidence justifies code changes.

## V4.2 control plane

V4.2 exposes 26 MCP control-plane tools, including:

```text
start_objective
spawn_scout
spawn_writer
spawn_worker
evidence_pack
task_usage
rollover_worker
...
```

## Validation before merge

```bash
git checkout v4.2-routing-hardening
git pull
npm install
npm run check
npm run build
./install.sh
```

Fully restart Agy/Codex after installation so the 26-tool schema, model profiles and updated supervisor skills are reloaded.


### V4.2 hard routing guarantees

V4.2 makes the two observed failure modes difficult to reproduce accidentally:

1. **Cross-objective reuse is rejected.** Existing task operations require a matching semantic `objectiveKey`. A legacy task must be explicitly classified before reuse. A different feature/provider uses `start_objective`.
2. **Scout routing is enforceable.** `writer` routes to `spawn_writer`; `stop`, `user_decision`, and `unknown` cannot enter an implementation worker without a resolved user routing decision.
3. **Deep escalation is gated.** If scout evidence does not recommend deep, a `route_deep` user decision is required.
4. **Writer paths are hard-allowlisted.** The writer has no generic edit tool.
5. **Documentation uses Luna by default.** Sonnet default/deep is reserved for actual implementation/debugging.

If the user explicitly overrides scout routing, create/resolve a durable decision and pass `routingDecisionId`; free-text supervisor justifications are not accepted as authorization.


# V4.3 / 1.3.0 — Low-cost deterministic Validator

V4.3 addresses the next measured cost leak: a cheap Luna Scout correctly narrowed a YouTube problem, but a Claude Sonnet 5 worker then spent ~20.8 credits mostly performing Docker provenance checks and focused tests.

Those checks were valuable, but they were **validation**, not implementation.

## New profile

```json
"validator": {
  "model": "gpt-6-luna",
  "maxAiCredits": 30,
  "targetAiCredits": 8
}
```

Fallbacks: MAI-Code-1.1-Flash, GPT-5.6 Luna, Claude Haiku 4.5.

## New flow

```text
Scout Luna
  ↓
EVIDENCE_PACK
  ↓
ROUTING_DECISION: validator
  ↓
Validator Luna
  ↓
VALIDATION_PACK
  ↓
stop | writer | default | deep | user_decision
```

Sonnet is reserved for actual implementation/debugging after deterministic evidence justifies it.

## New MCP tools

```text
spawn_validator
validation_pack
```

`spawn_validator` stays on the same objective task and consumes the latest scout evidence.

## Validator capabilities

Validator never receives generic `bash` or `edit`.

It receives:
```text
view
grep
glob
validator_exec
```

The supervisor grants explicit capability classes:
```text
readonly
focused_tests
docker_readonly
```

Supported test runners include focused Go, pytest, Cargo, dotnet, npm/pnpm/yarn test/check/lint/typecheck, Maven test and Gradle test/check invocations.

Docker safety:
- inspect requires `--format`/ `-f`;
- disposable runs require `--rm --network none --read-only`;
- explicit `--entrypoint` is required;
- mounts, devices, privilege, host namespaces and cap additions are rejected.

## Durable VALIDATION_PACK

Validator output is persisted under:
```text
<workspace>/.orchestrator/validations/
```

It ends with exactly one:
```text
VALIDATION_DECISION: stop
VALIDATION_DECISION: writer
VALIDATION_DECISION: default
VALIDATION_DECISION: deep
VALIDATION_DECISION: user_decision
```

The latest validation route supersedes the earlier scout route for implementation routing.

Implementation workers receive both EVIDENCE_PACK and VALIDATION_PACK and are told not to repeat broad discovery or deterministic validation.

## Routing guards

- scout says validator → `spawn_worker` is rejected until validator runs;
- scout says something else → `spawn_validator` requires a resolved `route_validator` user decision;
- validation says writer/stop/user_decision/unknown → implementation is rejected unless explicitly overridden by a resolved user routing decision;
- deep still requires justification/approval when the latest preparatory pack does not recommend deep.

## Cost controls

Validator:
- hard SDK cap 30;
- soft target 8;
- soft-target continuation gate;
- low-cost rollover economics;
- validator-prefixed recovery/rollover sessions;
- per-turn telemetry included in `task_usage`.

## Upgrade

```bash
git checkout v4.3-validator
git pull
npm install
npm run check
npm run build
./install.sh
```

Fully restart Agy/Codex after installation.


# V4.4 / 1.4.0 — selective implementation + engineering plugins

V4.4 is driven by the 2026-09-29 ZombieBox V4.3 run: low-cost Scout/Validator/Writer lanes worked, but Sonnet implementation still dominated total credits. The new rule is:

```text
Scout / Validator localize the problem
        ↓
cheap implementation FIRST
        ↓
Validator
        ↓
green → STOP

cheap exposes real complexity / fails materially
        ↓
default / Sonnet

genuinely hard protocol/concurrency/architecture
        ↓
deep
```

## Implementation economics

Logical soft targets now default to:

```text
cheap    12 AI credits
default  14 AI credits
deep     18 AI credits
```

The SDK hard cap remains >=30 because Copilot requires it. Soft targets are orchestration guards, not spending goals.

When preparatory evidence/validation recommends ordinary implementation, `spawn_worker(profile="default")` is rejected until:
- a cheap implementation attempt exists, or
- the user explicitly resolves a `route_default` decision.

`spawn_worker` itself defaults to `cheap`.

## Exact lane identity

A durable task can contain Scout, Validator, Writer and Implementation sessions. V4.4 no longer treats "latest worker" as a safe identity.

```text
rollover_worker(
  taskId=...,
  sourceSessionId="worker-...",
  decisionId=...
)
```

`approve_worker_budget` likewise requires an exact `sessionId`.

`continue_worker(taskId=...)` works only when that task has exactly one worker session; otherwise pass `sessionId` explicitly.

`task_usage(taskId=...)` prefers the latest implementation lane for its rollover recommendation instead of accidentally selecting a newer Validator/Writer/Scout lane.

## Full-access supervisor launchers

Installer creates:

```bash
codex-orchestrator
agy-orchestrator
```

`codex-orchestrator` launches:

```bash
codex --profile orchestrator --dangerously-bypass-approvals-and-sandbox
```

so new Codex supervisor sessions start in Full Access without manually changing permissions.

`agy-orchestrator` launches:

```bash
agy --agent copilot-orchestrator --dangerously-skip-permissions
```

so the MCP supervisor agent is selected at startup and Antigravity permission prompts are auto-approved.

These commands intentionally disable normal permission prompts. Use them only in trusted repositories/environments. Normal `codex` and `agy` remain unchanged.

## Engineering plugins

Bundled prompt-overlay plugins:

```text
ui
security-owasp
performance
dry
functional
solid
repo-style
```

Explicit-only capabilities added in 2.0.1 (never auto-applied; select them with `capabilities`):

```text
karpathy-guidelines   implementation, reviewer   vendored, MIT (no root LICENSE upstream; see third_party/karpathy-guidelines/PATCHES.md)
codebase-design       planner, scout, reviewer   vendored, MIT
tracer-slices         planner                    own text, inspired by mattpocock/skills (MIT)
smell-baseline        reviewer, validator        own text, inspired by mattpocock/skills (MIT)
tdd                   implementation             version 1.1.0, extended
architecture-review   scout, writer              workflow: scout lists deepening candidates (ARCH_CANDIDATES), writer renders HTML under <workspace>/.orchestrator/arch-review/
```

List them locally with:

```text
list_plugins()
```

Examples:

```text
spawn_scout(
  plugins=["security-owasp","performance"]
)

spawn_worker(
  profile="cheap",
  plugins=["ui","solid","repo-style"]
)
```

The principles are intentionally pragmatic:
- OWASP review is evidence/threat-boundary driven.
- Performance work should be measured or structurally justified.
- DRY targets duplicated knowledge, not every repeated line.
- Functional programming is used where pure transformations/explicit state help.
- SOLID is heuristic guidance and does not force Clean Architecture.
- UI follows the repository's design system and accessibility/focus patterns.

Plugins do not create extra workers by themselves.

## Durable repository CODE_PROFILE

V4.4 adds:

```text
scan_code_profile
code_profile
```

`scan_code_profile` runs one low-cost read-only Luna pass that records the repository's established:

- naming/file layout;
- error handling and logging;
- dependency/state patterns;
- concurrency/async idioms;
- test naming, fixtures and assertions;
- abstraction/DRY/functional/SOLID tendencies;
- UI/component conventions when present;
- representative files/symbols;
- path-specific style differences;
- legacy areas not to imitate.

The result lives outside source control at:

```text
<workspace>/.orchestrator/code-profile.json
```

When a CODE_PROFILE exists, implementation workers automatically receive `repo-style`, even if it was not explicitly requested.

Normal workflow:

```text
project_context
↓
code_profile
↓
absent? scan_code_profile once
↓
Scout / Validator
↓
cheap implementation + repo-style
↓
Validator
```

Do not regenerate the profile for every task; refresh only after meaningful convention/architecture changes.

## Upgrade

```bash
git checkout v4.4-selective-implementation-plugins
git pull
npm install
npm run check
npm run build
./install.sh
```

Then fully restart old supervisor sessions.

For Codex:
```bash
cd /path/to/repo
codex-orchestrator
```

For Antigravity:
```bash
cd /path/to/repo
agy-orchestrator
```


## V4.4 hardening from multi-service / requirement-correction runs

### Multi-service context roots

A supervisor can be launched from a non-Git directory that contains several independent microservices. V4.4 no longer pretends that parent directory is a repository.

`project_context()` now returns:

```text
requiresRepoSelection: true
repo: null
repoCandidates: [...]
```

when the launch cwd is not inside Git.

Select the user-named service explicitly:

```text
project_context(repo="/home/user/work/service-a")
```

The returned branch/workspace are derived from that repo. Sibling repos are never auto-selected.

### Correcting a running worker

New tools:

```text
revise_task_requirements
steer_worker
```

A user correction should be applied in this order:

```text
revise_task_requirements(full corrected acceptance criteria)
→ steer_worker(exact active session, correction)
→ same worker continues
```

The task stores a requirement version/history, preventing stale acceptance criteria from contradicting new constraints.

`steer_worker` uses Copilot SDK immediate steering so the correction can reach a currently running turn instead of waiting for an expensive stale turn to finish.

### Claude/default/deep cap strategy

Initial hard cap remains 30 AI credits.

Why keep 30:
- Copilot requires at least 30;
- one `sendAndWait` can spend most/all of the hard cap before the orchestrator regains control;
- making the initial cap 45–50 would increase worst-case runaway cost.

V4.4 instead adds user-approved same-session extension ceilings:

```text
cheap     initial 30 → approved extension 40
default   initial 30 → approved extension 45
deep      initial 30 → approved extension 50
```

If the context is still healthy, the budget decision recommends extending that exact cached session rather than automatically rolling over. Rollover remains preferable when context/caching is deteriorating.


## V4.4.1 / 1.4.1 — multi-service + live-correction hardening

This patch is based on a real multi-microservice run where the supervisor launched from a plain Linux parent directory and a Sonnet worker consumed ~30 credits before a user correction could be incorporated.

Changes:
- `project_context(repo=...)` now binds an explicitly named service repo.
- A non-Git parent directory is treated as a context root, never as a fake repo.
- `project_context()` returns `requiresRepoSelection=true` plus candidate repos when explicit selection is needed; candidates are never auto-selected.
- New `revise_task_requirements` replaces stale acceptance criteria and versions requirement history.
- New `steer_worker` uses Copilot SDK immediate steering to inject an authoritative user correction into the currently running turn.
- Initial Claude/default/deep hard cap remains 30 as a safety fuse.
- Approved same-session extension ceilings are configurable: cheap 40, default 45, deep 50.
- When an expensive implementation session reaches 30 but context is still healthy, the budget decision prefers extending that exact cached session instead of automatically forcing rollover.
- Rollover remains preferred when cache/context efficiency is actually deteriorating.

This keeps the worst-case first-turn exposure bounded while reducing the repeated 30-credit rollover pattern seen in long Claude tasks.


# V4.4.2 / 1.4.2 — expensive-lane governance patch

This patch is driven by measured runs where Scout/Validator/cheap lanes were inexpensive while repeated Claude Sonnet sessions consumed tens of AI credits, often without editing source.

## Fresh approval for every expensive lane

A new `default`, `deep`, `fallback`, or explicit-model implementation lane now requires a NEW durable `escalation` decision after the latest implementation result.

```text
request_decision(category="escalation", requiresFreshUserReply=true)
→ show the user the exact decision
→ WAIT for a NEW user message
→ resolve_decision(freshUserReply=true)
→ spawn / rollover / increase expensive lane
```

Earlier broad instructions such as "finish the repair" are not reusable authorization for unlimited Sonnet sessions.

The same fresh-reply rule applies to:
- every NEW expensive implementation lane;
- every rollover of an expensive lane;
- every budget extension of an expensive lane.

## Source-grounded escalation contract

Every expensive implementation must provide:

```text
sourcePackId
targetSymbols[]
ownedPaths[]
intendedSemanticChange
cheapLimitation
```

The source pack must be the task's current EVID/VALID pack. Default/deep is therefore reserved for an already-localized semantic change, not open-ended archaeology.

## Expensive shell is disabled by default

```text
default/deep implementation
→ CodeGraph + view/grep/glob + edit

Validator
→ deterministic commands/tests/build-like checks
```

V6.1 gives every implementation profile shadow-local shell access by default. `allowShell=false` remains an explicit constraint. Budget and escalation controls still govern model spending; deterministic final verification belongs to Validator.

## No-edit watchdog

Expensive implementation turns are live-monitored.

Defaults:
```text
warning: ~4 model calls and >=20s with no edit
abort:   ~7 model calls and >=55s with no edit
```

The warning immediately steers the active worker: either make the already-justified bounded edit or return a concise handoff. Prolonged no-edit exploration is aborted rather than allowing a 20–30 credit read-only Sonnet turn.

Config:
```text
ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_CALLS
ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_CALLS
ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_MS
ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_MS
```

A watchdog abort must not be followed by an automatic new expensive lane.

## Engineering task completion is validation-gated

Implementation worker completion no longer marks an engineering task completed.

```text
implementation
→ post-change Validator
→ VALIDATION_DECISION: stop
→ finalize_task
→ completed
```

`finalize_task` rejects completion when:
- no validation pack exists;
- the validation does not recommend STOP;
- the validation predates the latest implementation;
- a worker is still running;
- a task decision remains unresolved.

`update_task(status="completed")` is rejected for non-documentation engineering tasks.

## Durable Validator authorization

Repeated focused validation can be authorized once:

```text
set_validation_authorization(
  taskId=...,
  maxTaskAiCredits=15,
  capabilities=["readonly","focused_tests"],
  note="Focused host tests for this objective; no ADB/device tests"
)
```

Within that exact capability + cumulative task-credit envelope, Validator can spawn/continue without asking again after every small sub-credit test pass. Expanding capability, device access, or budget requires another authorization.

## User corrections during active work

Use:

```text
revise_task_requirements
→ steer_worker(exact live session)
```

The current acceptance criteria are replaced atomically and the prior contract remains only in versioned history. `steer_worker` injects the correction into the currently-running Copilot turn instead of waiting for stale expensive work to finish.

## Claude cap strategy remains conservative

Initial hard cap stays at 30 AI credits as a safety fuse. Model profiles retain user-approved extension ceilings:

```text
cheap       30 → 40
default     30 → 45
deep        30 → 50
fallback    30 → 45
```

For expensive lanes, an extension itself requires a fresh escalation decision. The goal is to preserve a healthy cached session when worthwhile without exposing the first Sonnet call to an automatic 45–50 credit runaway.


## V4.4.3 / 1.4.3 — deterministic operations hardening

V4.4.3 comes from a 40-minute real multi-repo run that used ~14 Copilot AI credits but exposed control-plane friction: safe Git/format checks were rejected by Validator, a negative Docker lookup briefly contradicted the actual image inventory, supervisor shell performed commit/tag/push, and a narrow final validation pack could technically close a much broader task.

### Safe Validator expansion
Read-only Git now includes remote/branch/tag/ref inventory, plus `rev-list` and `ls-remote`. Focused checks now include `gofmt -d`, Ruff check/format-check, and the exact Make targets `format-check`, `architecture-check`, and `workspace-check`.

Negative absence claims require two independent checks or remain UNRESOLVED.

### Zero-AI deterministic Git operator
New MCP tools:
```text
git_prepare_commit
git_commit_scoped
git_tag_annotated
git_push_scoped
git_release_receipt
```

These tools perform deterministic Git mutations directly; no Copilot model is called.

The operator refuses broad staging, unexpected HEAD/index changes, force pushes, moving tags, and unapproved task scope. Operations are durably recorded in:
```text
<workspace>/.orchestrator/git-operations.jsonl
```

### Complete final validation
`spawn_validator(finalValidation=true)` must cover every current acceptance criterion in structured `FINAL_COVERAGE_JSON`. `finalize_task` accepts only a criterion-complete current pack and also checks that it is newer than the latest implementation and deterministic Git operation.

V4.4.3 exposes **40 MCP tools**.


## V4.4.4 / 1.4.4 — bounded small-model scaling

V4.4.4 is based on the ~90–100 minute Spotify Soloist run in which Sonnet was no longer the dominant expense, but cheap/MAI accumulated most of the AI credits. The largest cheap turn grew to dozens of model calls and millions of input tokens. This patch focuses on keeping small models inside the high-signal conditions where they perform best.

### Cheap-turn governor

Cheap implementation remains the default tier, but a single cheap turn is no longer expected to finish a broad objective.

Default governor thresholds:

```text
steer around:
  20 model calls
  45 tool calls
  90 seconds
  or early context/compaction pressure

hard stop around:
  36 model calls + 210 seconds
  or 75 tool calls under sustained turn pressure
  or compaction/context pressure around the configured boundary
```

The first threshold injects an immediate instruction to close the CURRENT coherent slice and return an exact remainder. Severe pressure aborts the turn while preserving edits and returns `CHEAP_TURN_GOVERNOR_HANDOFF`; telemetry is still persisted.

The follow-up workflow is:

```text
cheap bounded slice
→ Validator/read-only diff
→ PASS/precise failure
→ continue or fresh cheap rollover for exact remainder
```

not:

```text
cheap
→ 70+ model-call monolithic loop
```

Environment overrides:
```text
ORCHESTRATOR_CHEAP_TURN_WARN_CALLS=20
ORCHESTRATOR_CHEAP_TURN_ABORT_CALLS=36
ORCHESTRATOR_CHEAP_TURN_WARN_MS=90000
ORCHESTRATOR_CHEAP_TURN_ABORT_MS=210000
ORCHESTRATOR_CHEAP_TURN_ABORT_CONTEXT_PCT=82
ORCHESTRATOR_CHEAP_TURN_COMPACTION_ABORT_CALLS=28
ORCHESTRATOR_CHEAP_TURN_WARN_TOOL_CALLS=45
ORCHESTRATOR_CHEAP_TURN_ABORT_TOOL_CALLS=75
```

### Incremental Scout

Later Scout passes on the same task automatically receive the latest EVIDENCE_PACK and VALIDATION_PACK and are explicitly instructed to inspect only the new/unresolved delta.

`forceFullRescan=true` is reserved for evidence known to be stale/corrupt or invalidated by a material architectural change.

This reduces repeated repo archaeology as tasks become larger and longer-lived.

### Automatic durable-pack injection

The orchestrator now resolves durable pack ids rather than relying on physical Copilot-session memory.

If a continuation/rollover/Validator/implementation instruction mentions an `EVID-*` or `VALID-*`, its contents are injected into the prompt when it belongs to that task. Latest packs are also included where appropriate.

This prevents wasting a worker turn on “I cannot see EVID-xxxx”.

### Correct routing semantics

Routing now distinguishes authorization from model tier:

```text
route_cheap      → cheap implementation
route_validator  → deterministic Validator override
route_default    → default/Sonnet
route_deep       → deep
```

`route_default` is no longer the fake token for a worker that actually uses cheap.

When Scout returns `user_decision`, the original fresh user-resolved scope/architecture/workflow decision can satisfy the gate directly for cheap or Validator. Default/deep retain V4.4.2's separate fresh escalation requirement.

### Read-only multi-repo supporting roots

Tasks can persist `supportingReadRoots`; worker calls can add `readRoots`.

Supporting roots are made available through a worker-local custom tool:

```text
context_read
```

It supports bounded read/list/grep over explicitly attached files/directories while enforcing canonical-path containment. It cannot edit or execute anything in those roots.

Example:

```text
primary repo:
  gateway-core

READ-ONLY support:
  /home/diego/zombie-tv-project/resources/spotify-proposal.md
  /home/diego/zombie-tv-project/gateway-full
  /home/diego/zombie-tv-project/gateway-edge
```

The worker still edits only its primary repository. This is intended for real multi-repo workspaces where specifications, packaging and sibling implementations are relevant context but not edit targets.

### Durable validation envelopes

For a user-authorized validation phase, prefer `set_validation_authorization` with exact capabilities and a task-level AI-credit ceiling. Validator can then perform the bounded test/read-only loop without repeated micro-decisions until the envelope is exhausted.

### Combined V4.4.4 path

```text
project_context / objective
↓
CODE_PROFILE
↓
Scout (incremental + support roots)
↓
Validator when deterministic evidence is needed
↓
cheap ONE bounded implementation slice
↓
Validator
↓
repeat exact cheap slice if necessary
↓
fresh user-approved Sonnet only for a demonstrated cheap limitation
↓
deterministic Git operator
↓
Validator(finalValidation=true)
↓
finalize_task
```

V4.4.4 keeps **40 MCP control-plane tools**. `context_read` is a worker-local restricted tool and therefore does not increase the `/mcp` control-plane count.

## V5.0.2 — ejecución y evidencia

El routing comienza con elegibilidad: `execution_mode` separa ingeniería, utilidades, transformación de artifacts y análisis. `utility_run` procesa archivos sin Git/sprint/PLAN: `csvSplit` agrupa CSV por columna con preservación de filas y validación; el camino general usa un worker cheap, Python en namespace aislado y publicación CAS limitada a los outputs declarados. `utility_validate` verifica archivos, nombres, registros y JSON.

Los contratos nuevos conservan negaciones del usuario, requieren evidencia para blockers/causas, cubren requirements de las especificaciones y autorizan deferrals sólo con una DEC, blocker externo o tarea sucesora. Rollover cheap idéntico tiene límites automáticos; Validator requerido por el control plane precede Scout histórico. `tool_failure_artifacts` expone las excepciones originales redactedas y el breaker agrupa fingerprints.

`authorization_bundle` conserva bounds exactos y acepta confirmación humana normal. `git_operation_read` y los recibos inmutables hacen determinista la revisión staged. Planner reserva completion y reporta `plannerAbortWatchCredits` como umbral observable, con fallback durable; no promete un ceiling inferior al mínimo del SDK.

La matriz de validación y límites operativos están en [docs/v5.0.2.md](docs/v5.0.2.md). Ejecuta `npm run smoke:v502` después de `npm run build`, o `npm test` para toda la suite.


### Reproducible sandbox and client lab

```bash
npm run lab
npm run lab -- --client codex --target source --timeout 300
npm run lab -- --client agy --target installed --timeout 300
npm run models:diagnose
```

The default lab uses no models: real namespace isolation, generic repo/support executables, worker lifecycle/locks, MCP schema discovery, and commit/push to a disposable local bare remote. Live modes invoke `codex-orchestrator` or `agy-orchestrator` with existing authentication and model calibration. They consume model usage. Codex overrides its MCP command for this invocation to test this checkout; Antigravity tests the installed server because its CLI does not advertise a per-invocation MCP override. No global client configuration is rewritten.

Each run retains `/tmp/orchestrator-lab-*/report.json`, the fixture repository, prompt, stdout, stderr and local orchestration evidence. The live acceptance check independently executes `python3 check.py`, verifies durable completion, unchanged HEAD, and absence of Codex native-command events. A prose success message is insufficient. Failures append timestamped evidence pointers to `ref/notes.md`; inspect the trace, add an offline regression, fix the source, and rerun. Timeouts terminate only the lab's process group. The fixture directory isolates test data; worker security is enforced by the actual namespace tests, not by assuming a temporary directory confines a full-access CLI.

`work_wait({workspace,taskId,operationId})` waits on asynchronous implementation in the same supervisor turn. `sessionId` separately selects an exact historical worker. `work_publish` preserves current FINAL proof when a worker or pending decision blocks finalization. `work_git` advertises action parameters from the control schemas; `status` returns changed paths instead of every repository blob. For separately authorized Git work after engineering completion, resume with `work_begin({client,repo,resumeTaskId,purpose:"git"})`.

`worker_exec` remains the generic sandbox command entry point. Explicit relative executables resolve from `cwd`, virtualenv invocation paths are preserved, and explicit supporting tools must be inside mounted, authorized roots. Test/build prohibitions, credentials, host Git and namespace boundaries remain enforced. No Maven/Python/Gradle-specific permission is required. `models:diagnose` queries the actual SDK catalog and explains cheap candidates without changing the saved configuration; absent Gemini IDs cannot be enabled by renaming another model.

Codex noninteractive event output follows the [official execution documentation](https://learn.chatgpt.com/docs/non-interactive-mode).

### Legacy worker maintenance and installation safety

A published candidate can still be blocked by a historical `running` worker. `validationReady` reports an exact candidate proof plus current FINAL coverage and mutation freshness. `publishReady` additionally requires no running task workers or current pending decisions. `finalized` reports durable task completion; publication and local materialization alone do not imply completion. Status now returns one recovery outcome: wait for the live owner, reconcile a provably recoverable record, or stop for offline maintenance. Extra reconciliation parameters are rejected rather than silently ignored.

For legacy records without process identity or a terminal run, use the local operator command (no models or MCP connection):

```bash
node bin/orchestrator-cli.mjs repair-workers --workspace /absolute/sprint --task TASK-ID --session WORKER-ID
```

Preview prints a digest, active runtimes and the required attestation without changing task state. After stopping all orchestration clients and worker descendants, an operator with **exclusive access to a local workspace** may repeat the command with `--apply --expected-digest <preview-digest> --exclusive-local-workspace`. The last flag explicitly asserts the full attestation printed by preview; never infer it from a general request to continue a task. Shared/remote workspaces and concurrent legacy launchers are outside this maintenance contract. Current task execution and worker-registry locks exclude supported concurrent mutations. Known live owners, ambiguous nonlegacy identities, active runtimes, incomplete process enumeration and changed snapshots block application.

Maintenance archives the exact prior worker in `.orchestrator/maintenance/`, marks only that execution failed and preserves its execution timestamp. It neither publishes nor finalizes a task, alters source files, fabricates run evidence or waives candidate freshness. Resume normally afterward to reuse proof only if it remains current. Do not manually edit `workers.json`.

Installation now refuses to overwrite a runtime that is in use and never kills MCP processes. Finish active work and close its clients before reinstalling. `BUILD_INFO` records separate Git revision, dirty-file count and SHA-256 digests of source/installed build inputs; an unchanged HEAD no longer hides different local code. Dependency installation uses the existing lockfile via `npm ci` when available. An overlay containing obsolete files is reported as an input-fingerprint mismatch.

### Reusing explicit Git instructions

When the user already requests commit/push, pass `gitAuthorization: {source:"user_request", instruction:"<verbatim user instruction>", actions:["commit","push"]}` in `work_begin`. This stores a supervisor-attested, 24-hour grant scoped to the task, canonical repository, requirement version, current branch and origin push destination (remote/branch can be supplied explicitly). It includes the requested post-finalization Git workflow. It is not inferred from repository documents. An empty actions list explicitly revokes it.

`work_git(bundle)` narrows that grant to exact operation bounds and returns `status:approved` when covered: continue without asking again. Otherwise present the pending bundle and confirm with the subsequent user answer. Omit `expiresAt` for a server-generated 30-minute expiry. `bundle_read` exposes state; failures distinguish expiry, scope changes, revoked authority, consumed operations and unrecognized replies. Invalid replies leave the bundle pending. Revocation also blocks already-prepared commits.

### Dedicated application modes

Invoke `$orch-plan` / `$orch-danger` in Codex or `/orch-plan` / `/orch-danger` in Antigravity. The installer also supplies Copilot skills. Alternatively launch an interactive client:

```bash
copilot-orchestrator plan --client agy --repo . --source ref/spec.md --prompt "Plan the complete implementation"
copilot-orchestrator danger --client codex --repo . --task ORCH-010 --prompt "Activate broad execution for this task"
```

`--client` accepts codex (default), agy or copilot. Repeat `--source` for multiple files. `--print` previews the invocation without launching any model.

Plan mode belongs to the application: the supervisor reasons over imported source snapshots and saves an `APP_PLAN` using `work_plan(import|read|save)`. It preserves full text and image hashes, paginates text, requires source-linked requirements and acyclic phases, and blocks implementation/host/Git mutations. It never changes or invokes the calibrated internal Planner automatically. Explicitly exit with `work_begin(appMode:"standard",modeInstruction:"<user request to implement>")` to proceed through the normal pipeline.

Danger mode is explicit, task-scoped, lasts four hours and expires on contract changes. `work_exec(run)` then accepts generic program/argv, shells and wrappers as the local OS user without per-command confirmation. It is **not an OS sandbox**: initial cwd is in the repo but invoked code can access other files and the network. Linux process groups are cleaned on timeout, cancellation and parent death; output is bounded and known secret patterns are redacted. `work_exec(cancel)` cancels the active task command. Explicit task prohibitions still block opaque execution. Mode activation does not authorize unrelated Git history changes or alter native/global client settings.

### Git granular sin tocar staging ajeno

Prefiere `work_git(action:"commit_changes")` para commits nuevos: bundle con `parameters.operations:[{key:"commit-1",kind:"commit",bounds:{repo,expectedHead,message,paths,patches,strategy:"isolated",source:"worktree"}}]`. Ejecuta `commit_changes` con `expectedHead,message,paths,patches,source,bundleId,operationKey` planos dentro de parameters, sin un objeto bounds. `strategy` pertenece sólo a los bounds de la operación en el bundle. `source:"index"` selecciona el contenido staged; `patches:[{path,patch}]` selecciona hunks exactos contra HEAD. Usa rutas de archivos concretos (para renombrar, antigua y nueva), nunca `.` ni directorios. El índice aislado conserva staging ajeno; si dos selecciones se solapan de forma incompatible, devuelve conflicto sin reemplazar el índice real. `diff` (opcional `cached:true`) y `log` permiten revisar sin workers.

Para varios commits, usa operaciones separadas y `expectedHead:"$commit:<key-anterior>"`; push puede usar el mismo vínculo en expectedCommit. Cada `commit_changes` produce un recibo y puede recuperarse/releerse con el mismo bundle/key tras una interrupción. No recrees el bundle mientras exista una transacción pendiente.

`work_git(action:"history")` admite `operation:"amend"` (mensaje y/o paths/hunks) y `operation:"reset_soft"` (target SHA completo de un ancestro, sin message/paths/patches). Usa bundle `kind:"history"` con esos mismos bounds y source; requiere alcance `history` explícitamente pedido por el usuario, separado de commit/push. Reset soft conserva índice y working tree; después `commit_changes(source:"index")` puede combinar los cambios. Se guarda un backup ref, se comprueba HEAD mediante CAS y se rechaza reescribir HEAD contenido en refs remotas conocidas. No hay force-push.

The granular path honors `pre-commit`, `prepare-commit-msg`, `commit-msg` and `commit.gpgsign`. Hooks run with the private index; changing the selected tree or exact message aborts before moving HEAD. Repository hooks can have their own working-tree side effects. Post-commit/post-rewrite notification hooks are not run by this path, and soft reset uses a named backup ref instead of updating ORIG_HEAD. Known remote refs are a local publication check, not proof about every remote.

Run `npm run build && npm run smoke:git-flex` for disposable repository tests, including partial hunks, unrelated staging, amend/reset/recombine, lock conflicts, killed-process recovery, and a real MCP facade commit/push against a local bare remote without SDK calls.

### Copilot CLI launcher verification

Run `copilot-cli-orchestrator` from the repository, or `copilot-cli-orchestrator -C /path/to/repo`. It selects the `copilot-orchestrator` custom agent and preserves Copilot's native permission settings. The launcher computes the session root from the invocation and `-C`, ignoring stale inherited ORCHESTRATOR_SESSION_CWD. Before starting it checks CLI version/auth signals and workspace MCP overrides against the shared supervisor-tool list, including work_plan and disabled tool cache. Installation honors COPILOT_HOME (or ORCHESTRATOR_COPILOT_HOME).

Read-only configuration checks are `copilot mcp get copilot-workers --json` and `copilot skill list --json`. In the interactive client, `/agent` and `/mcp` show the selected agent/server. `npm run smoke:v63:copilot-cli` verifies configuration preservation, tool contracts, and the generated launcher in disposable directories. The separate `smoke:v63:copilot-cli:live` script invokes models/workers and remains opt-in; passing offline checks does not claim a completed live coding session.

Contrato exacto de Git: `work_git(action:"bundle",parameters:{operations:[{key:"commit-1",kind:"commit",bounds:{repo:"<repo>",expectedHead:"<HEAD>",message:"<mensaje>",paths:["<archivo>"],strategy:"isolated",source:"worktree"}},{key:"push-1",kind:"push",bounds:{repo:"<repo>",remote:"origin",branch:"<rama>",expectedCommit:"$commit:commit-1"}}]})`. Sustituye los placeholders con valores revisados; incluye push sólo si fue pedido. **key** identifica cada elemento de operations. Al ejecutar usa **operationKey**: `work_git(action:"commit_changes",parameters:{bundleId:"<ID devuelto>",operationKey:"commit-1",expectedHead:"<HEAD>",message:"<mensaje>",paths:["<archivo>"],source:"worktree"})`. No hay un kind/type/bounds en la raíz del bundle. Los errores son inline y señalan el campo concreto; corrígelo una vez y comunica un bloqueo persistente, sin tantear otras acciones ni recurrir a usage/log para averiguar el contrato.

### Completitud y registro de incidentes

Los objetivos nuevos de `work_begin` requieren `acceptanceCriteria` no vacío: cada comportamiento solicitado debe tener una comprobación observable. Para una herramienta MCP, comprueba tanto `tools/list` como una llamada real y sus efectos. La cobertura FINAL es evidencia evaluada por modelos; no garantiza por sí sola la completitud semántica. Los objetivos heredados conservan sus contratos y recibos: `acceptanceAssurance.explicitContract=false` advierte que el contrato estaba vacío, aunque el flujo haya finalizado.

`work_report_issue({category, message, tool?, severity?, incidentAt?, details?})` registra un incidente local sanitizado en `ORCHESTRATOR_DIAGNOSTICS_DIR/mcp-incidents.jsonl`. No requiere tarea ni `work_begin`; no invoca modelos. `details` admite hasta 20 valores string de hasta 4000 caracteres. Describe comportamiento observado y evidencia, sin credenciales ni razonamiento privado. Solo `recorded:true` confirma el append; un fallo devuelve `incident_persistence_failed`. La redacción por patrones no garantiza detectar todo dato sensible. Los errores y bloqueos que llegan a la fachada se registran automáticamente; rechazos de transporte anteriores al handler siguen fuera de esta cobertura.

Prueba reproducible sin SDK ni workers: `npm run build && npm run smoke:incidents`. Comprueba descubrimiento MCP, persistencia, sanitización, fallo de escritura, contrato de aceptación y conteo de reintentos. Las trazas nuevas distinguen acción y, cuando está disponible, operación Git; una repetición exitosa o una acción sucesiva no es un reintento. Los registros antiguos sin acción solo admiten inferencia por herramienta (`retryIdentityCoverage`).

Para comprobar qué instalación atiende la conexión usa `work_usage({kind:"runtime"})`. La respuesta procede del proceso MCP, no del HEAD del repo. BUILD_INFO es metadato de origen capturado al cargar, no certificación de bytes en memoria; si falta, la procedencia es desconocida.

Los rechazos `COMPLETION_CLAIM_GUARD` conservan el texto en `WORKER_OUTPUT_REJECTED` con `trusted:false`. Lee el artifact una vez y respeta `stop/noAutomaticRetry`: no es un bloqueo por worker activo ni permiso para repetir Scout. `npm run smoke:claims` reproduce la salida estática de ORCH-011 y comprueba que las afirmaciones positivas sin evidencia siguen rechazadas.

### Exact Copilot runtime and optional missing-model probe

The worker SDK is pinned separately from the CLI. Updating `copilot` with npm or
`gh.io/copilot-install` does not update this repository's SDK dependency. Workers
now use the executable selected by `COPILOT_CLI_PATH` or `PATH` (CLI >= 1.0.95),
and constrain each session to its requested model with `allowedModels`.

The SDK catalog can omit an executable model. Catalog discovery runs in a separate
client because it can affect subsequent model selection within that client. To
check omitted preferred Gemini candidates using a real, minimal tool call:

```sh
copilot-orchestrator configure-models --probe-missing --dry-run
./install.sh --probe-models
```

These opt-in probes consume model credits. Default installation does not invoke a
model. A probe must return the exact nonce, execute the inert tool once, and report
only the requested model in its usage events. Catalog-disabled and user-excluded
models remain excluded. A successful probe is evidence at that time, not a promise
of future availability; doctor reports catalog omissions as unverified.

Live client benchmarks are available with `node scripts/benchmark-clients.mjs
--live`. They retain disposable fixtures, transcripts, process receipts and traces
under `/tmp/orch-matrix-*`. `scripts/analyze-client-benchmarks.mjs` separates worker
and supervisor usage. Automatic checks do not replace semantic review of the
produced code, plans or findings. Production repositories and remote services must
not be used as mutable fixtures.

Benchmark clients run concurrently by default (`--serial-clients` is available for
controlled timing experiments). **Only inside benchmarks**, Next.js CLI builds
share a host-wide resource lock:
`next build`, including normal npm/pnpm/yarn or shell descendants. Other Node
commands, TypeScript builds, tests and other frameworks are not serialized by this
lock. The harness sets `ORCHESTRATOR_BENCHMARK_NEXT_BUILDS=1` only in its child
processes. Normal MCP usage does not inject a preload, mount a lock or restrict
parallel builds. Within benchmarks, workers, Validators and danger execution use
the same lock inode; release
is automatic on exit or kill. Process receipts expose `buildResourceWaitMs`, and
waiting counts against the existing timeout rather than silently extending it.
This is cooperative scheduling, not a new toolchain permission: scripts that
clear `NODE_OPTIONS` or invoke Next's build API through a custom programmatic
entrypoint are outside coverage. Docker containers are never stopped implicitly
by the runtime; stop local containers explicitly when the benchmark operator has
authorized that preparation.

### Shadow retention and offline maintenance

`work_cleanup({workspace, mode:"dry-run", olderThanDays:7})` inventories shadows without launching workers. It never deletes trees. The preview requires terminal task/worker records, a provably exited local owner, recorded retention timestamps, no current candidate/proof reference, and no recoverable edits or ignored files. Unknown legacy ownership is retained; directory mtime is not completion evidence. Current candidate/proof trees remain pinned even for completed tasks.

CLI preview:

```sh
copilot-orchestrator cleanup-shadows --workspace /absolute/sprint/path --older-than-days 7
```

After reviewing the exact preview and closing all clients using the MCP, an operator with exclusive local control may quarantine eligible trees using the returned digest and cutoff:

```sh
copilot-orchestrator cleanup-shadows --workspace /absolute/sprint/path --older-than-days 7 --cutoff '<preview.cutoff>' --apply --expected-digest '<preview.planDigest>' --exclusive-local-workspace
```

Quarantine preserves the tree, Git metadata, authority and artifacts. It does **not** free storage. Resume cannot silently recreate a retired tree. Restore with `--restore <shadow-directory-id> --exclusive-local-workspace`; after a separate recovery window (default seven days, minimum one), purge with `--purge <shadow-directory-id> --recovery-days 7 --exclusive-local-workspace`. Both require `--workspace`. Content/reference changes block purging. Interrupted transitions retain durable recovery state. The flag attests that the operator has exclusive control now; an old approval for a different maintenance task is not sufficient.

Automatic deletion of historical shadows is intentionally disabled. Failed creation now removes only the partial tree created by that attempt, before authority is persisted; a pre-existing unknown tree is preserved for recovery. This reduces one leak source but does not resolve legacy active tasks automatically. On reflink filesystems, apparent bytes are not recoverable physical allocation; the preview reports reclaimable bytes as unknown.
