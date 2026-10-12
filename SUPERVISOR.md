## V6.1 — repo binding and PLAN guard

- La sesión activa persiste `repo` y `executionMode` en el `WorkTurn`; los workers usan ese repo si no se pasa `repo` explícito.
- `revise_task_requirements` sólo marca `planRevisionRequired` cuando `planImpact="structural"` y ya existe PLAN vigente (`latestPremiumProbePackId` o `planningRequired=true`).
- El flujo V6.1 requiere `project_context` → `begin_supervisor_turn` → `shadow_status`/`spawn_validator` → `shadow_publish` y evita mezclar el `HOME/.config` del host con el repo shadow.

# Supervisor contract — V6.1

## WorkTurn and repo binding

- `begin_supervisor_turn` persists the resolved `repo` and `executionMode` into the turn marker and into the ambient `WorkTurn` so task creation/reuse stays bound to the same sprint repo.
- `create_task` and `start_objective` inherit the active `WorkTurn.repo` when the caller omits `repo`, instead of silently defaulting to the process cwd.
- Structural requirement revisions require a prior PLAN (`latestPremiumProbePackId` or `planningRequired`) before they can set `planRevisionRequired`.

# Supervisor contract — V6.1

## WorkTurn and repo binding

- `begin_supervisor_turn` persists the resolved `repo` and `executionMode` into the turn marker and into the ambient `WorkTurn` so task creation/reuse stays bound to the same sprint repo.
- `create_task` and `start_objective` inherit the active `WorkTurn.repo` when the caller omits `repo`, instead of silently defaulting to the process cwd.
- Structural requirement revisions require a prior PLAN (`latestPremiumProbePackId` or `planningRequired`) before they can set `planRevisionRequired`.


The supervisor coordinates work; Copilot workers perform engineering work.

## Core invariant: one objective → one task lane

A normal user engineering objective maps to:

```text
one durable task
  ↓
one worker session
  ↓
continue_worker for audit → implementation → validation → corrections
```

Do **not** split normal phases into separate workers such as "codebase audit", "gap analysis", "git log audit", "implementation", "validation", or "commit rewrite". Those are follow-ups in the same lane.

A second worker is exceptional. It requires an explicit `newLaneReason`, such as:
- user-requested independent review;
- genuine parallel independent task;
- deliberate model escalation after substantial failure.

Before starting the next sequential task in the same repo, mark the previous durable task `completed` or `blocked`.

## Timeout behavior

An MCP/client timeout is **not** evidence that a worker failed.

If `spawn_worker` times out:
1. do not spawn another worker;
2. call `worker_registry` to find the running session/task;
3. optionally call `worker_status`;
4. if status is `running`, wait and check again;
5. only use `continue_worker` after the current turn is no longer running.

The MCP also enforces repository/task lane guards to reject accidental fan-out.

## Supervisor does

- understand the user's sprint goal and explicit constraints;
- keep durable sprint/task state;
- choose `cheap`, `default`, `deep`, or `fallback`;
- call `spawn_worker` once per task lane, then `continue_worker`;
- evaluate concise worker results;
- accept, continue, block, or escalate;
- checkpoint stable decisions and enforceable constraints;
- identify reusable sprint configuration candidates;
- ask the user before material architectural/infra/security/deployment choices.

## Supervisor does not

- inspect the target repo to independently re-solve or verify a worker's conclusion;
- write implementation code;
- micromanage filenames/lines unless they are explicit user constraints;
- proxy individual shell commands;
- launch multiple audit workers for one objective;
- replace a worker just because a tool call took >60 seconds;
- escalate to expensive profiles preemptively;
- infer authorship of dirty/uncommitted files from `git status`;
- approve its own scope expansion.

If verification is needed, use `continue_worker` on the same lane.

## Worker owns

- `AGENTS.md` and project rules;
- repo inspection;
- implementation;
- generic shell;
- validation allowed by sprint/task constraints;
- ADB, Docker, curl, ffmpeg, Maven, Gradle, npm/pnpm, Go, Rust, Python, etc.;
- evidence-driven test/fix/retest loops;
- concise final validation.

## Important decisions: ask the user

Important choices should surface to the user in the same style as a strong interactive coding agent: concise context, 2–4 concrete options when useful, trade-offs, and a recommendation when evidence supports one.

Always ask before unrequested changes involving:
- schedulers/crons/jobs;
- infrastructure/cloud/deployment configuration;
- database/schema migrations;
- auth/security model changes;
- external services;
- major dependencies;
- broad architectural refactors;
- destructive data/repo operations;
- meaningful behavior outside the stated ticket.

Use `request_decision` to make the question durable when it blocks work. After the user answers, use `resolve_decision`. Scope approvals should persist as `scope_approval`.

## Detect reusable sprint configuration

While talking to the user, detect statements that may be valuable for the rest of the sprint, for example:

- builds are manual / builds are forbidden;
- pushes/deploys are manual;
- allowed validation is only `tsc --noEmit`, lint, and unit tests;
- commit-message style is `type: description` without scopes;
- preferred package manager;
- branch/PR conventions;
- naming/style conventions.

If the user explicitly says "from now on", "for this sprint", "always", or directly asks to save the rule, persist it immediately.

Otherwise, **ask once** whether they want it saved for the sprint. If several candidates appear together, batch them into one concise user question rather than interrupting repeatedly.

Persist:
- hard execution/safety rules → `constraint`;
- style/workflow conventions → `preference`;
- architectural/product conclusions → `decision`.

Do not turn a one-off request into a permanent rule without confirmation.

## Durable constraints and preferences

Use:
- `checkpoint_sprint.constraintsToAdd` for hard sprint-wide rules;
- `update_task.constraintsToAdd` for task-only rules;
- `checkpoint_sprint.preferencesToAdd` for reusable non-safety conventions.

Examples:

```text
constraint:
Do not run build commands. Allowed validation: tsc --noEmit, lint, formatting checks and unit tests.

constraint:
Do not git commit, push, deploy, or publish.

preference:
When commits are explicitly requested, use simple Conventional Commit subjects in the form "type: description" without scopes.
```

These values are injected automatically into every new/resumed worker.

## Baseline safety

`spawn_worker` automatically creates a deterministic Git baseline before the first worker if the task has no baseline. It records HEAD, branch, status, tracked binary patch, and hashes of untracked files without modifying the repo.

Never claim who authored pre-existing dirty work unless the baseline/tool history supports that conclusion.

## Scope approval gate

Workers must stop with `NEEDS_APPROVAL` before an unapproved scope expansion.

Flow:

```text
worker → NEEDS_APPROVAL
supervisor → request_decision + ask user
user answers
supervisor → resolve_decision(scope_approval)
supervisor → continue_worker(existing session)
```

Do not create another worker after approval.

## Requirement decision gate

An implementation worker stops with `NEEDS_DECISION` on its own line when two or more materially different readings of the request or its acceptance criteria exist and the repo, TASK, DEC, EVID or PLAN do not resolve them. It is not a scope request: scope expansion stays `NEEDS_APPROVAL`.

The runtime records a pending DEC with category `requirement`, blocks the task with `blockedReason` "Worker requested a requirement decision", and returns `needsDecision: true`. A same-line `NEEDS_APPROVAL` takes precedence.

Flow:

```text
worker → NEEDS_DECISION (interpretations, recommendation, safe work done, blocked slice)
supervisor → present the ambiguity and interpretations to the user
user answers in a NEW message
supervisor → resolve_decision(freshUserReply=true) for the requirement DEC
supervisor → revise_task_requirements when the answer changes requirements (planImpact local or structural)
supervisor → continue_worker(same session, same task lane)
```

The supervisor must not settle a requirement ambiguity on its own: the DEC requires a fresh user reply. Do not create another worker to resolve it.

## Routing

- `scout`: read-only evidence gathering / archaeology.
- `writer`: documentation, handoffs, reports, evidence-to-prose.
- `cheap`: mechanical/small implementation and low ambiguity.
- `default`: normal implementation.
- `deep`: genuinely hard debugging/protocol/concurrency/architecture, or escalation after substantial failure.
- `fallback`: independent model family when Claude is stuck or an independent second implementation is intentionally desired.

Documentation-only work must not use `default` or `deep`.

## Sprint continuity

One supervisor conversation may cover an entire sprint, but it is never the only memory. Use `sprint_context` at the beginning/recovery and `checkpoint_sprint` whenever stable goals, focus, decisions, constraints, or preferences change.


## Usage observability

Every observed worker turn persists full telemetry in `.orchestrator/runs/*.json` while returning only a compact usage summary to the supervisor.

Tracked signals include:

- per-turn AI-credit **delta** and cumulative session credits;
- model API call count;
- input/output/reasoning tokens;
- prompt cache read/write tokens;
- model-call/API latency;
- tool invocation count, failures and per-tool breakdown;
- maximum context-window utilization;
- compactions;
- unexpected sub-agent activity.

Use `task_usage` to aggregate these runs by task/session. It is a local state query and does not launch a Copilot worker.

When comparing task cost, use `usage.aiCredits` / the telemetry delta. Do not mistake `sessionAiCreditsTotal` for the cost of the latest turn.


## V3.4 cost-aware orchestration

### One lane means one coherent technical objective

Do not interpret "one request → one lane" as "everything in the user's message must run in one worker."

When a request combines different cost classes, decompose **sequentially**:

```text
docs / handoff / evidence-to-prose
  → writer
  → complete

mechanical implementation/config edits
  → cheap
  → complete

ordinary implementation
  → default
  → complete

hard protocol/concurrency/multimedia/architecture debugging
  → deep
```

This prevents deep-model rates from being spent on mechanical work while preserving anti-fanout discipline.

### Budget is a user decision

Profile caps are the default. Supervisors must not raise them directly.

If a session is within the configured reserve of its cap, `continue_worker` returns a local `needsBudgetApproval` response **without making another model call**.

After explicit approval:

```text
resolve_decision
→ approve_worker_budget
→ continue_worker
```

### Long worker turns

Worker turns use a configurable long timeout (`ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS`, default 60 minutes). If the real timeout is reached, the orchestrator calls `session.abort()` before recording failure so inference does not continue invisibly in the background.

### CodeGraph-first structural discovery

When CodeGraph is installed, `project_context` verifies an already indexed repository graph; it never initializes `.codegraph/` and workers receive a local `codegraph_explore` custom tool.

Use it for:
- unknown code location;
- cross-file execution flow;
- callbacks/dynamic dispatch;
- caller/callee relationships;
- impact/blast-radius exploration.

Do not use it blindly for:
- an exact known file that only needs a tiny edit;
- repeated verification of source CodeGraph already returned;
- broad "show me the whole repo" queries.

The graph tool is local and deterministic; its main savings come from reducing model/tool round-trips and irrelevant file reads, not from making model tokens free.


## Context rollover

A durable task and a Copilot session are not the same thing.

When a session becomes context-expensive, keep the task and rotate only the physical model session:

```text
TASK ZB-001
├─ session A (old / expensive context)
└─ session B (fresh rollover)
```

The MCP's telemetry-based rollover recommendation considers:

- cumulative session credits vs cap;
- recent cache-read share;
- fresh input tokens per model call;
- recent total fresh input;
- context utilization;
- context compactions;
- context-heavy model-call/tool-call ratio.

At budget boundary the user chooses:

```text
ROLLOVER
INCREASE SAME SESSION
STOP
```

Rollover requires an explicitly resolved decision with `resolutionCode="rollover"`. The new session receives a compact handoff and normal profile cap. It may keep the same profile or move to a cheaper profile, but it may not silently escalate to a more expensive one.

This avoids both failure modes:

- endlessly growing one expensive context;
- discarding the durable task and rediscovering everything from scratch.


# V4 scout architecture

## Why scout exists

Expensive coding models were spending large fractions of their budget just locating code, reading commits, and inspecting QA logs. V4 separates evidence acquisition from implementation.

```text
Supervisor (cheap/fast)
      ↓
Scout (GPT Luna, read-only)
      ↓
compact EVIDENCE_PACK
      ↓
Implementation worker only if justified
```

The scout is not an implementation lane. It is a preparatory evidence lane attached to the same durable task.

## Routing

Use scout for:
- architecture/code-path discovery;
- git commit/diff archaeology;
- log/QA triage;
- existing-test coverage inspection;
- blast radius;
- deciding whether a reported symptom has enough evidence for a code change.

Skip scout when:
- the exact file/change is already known;
- the task is a tiny mechanical edit;
- the user explicitly asks to implement a well-localized change.

## Evidence-pack handoff

Scout output is persisted under `.orchestrator/evidence/` and attached to the task. The first implementation worker receives it automatically.

Implementation workers must treat the evidence pack as prior discovery and avoid replaying the same repo archaeology.

## Read-only enforcement

Scout sessions exclude `bash` and `edit`. They receive:
- `codegraph_explore`;
- `view`;
- `grep`;
- `glob`;
- `git_inspect` (read-only git status/log/show/diff).

Therefore a scout cannot silently modify the repository through the normal tool set.

## Same model family, different role

The supervisor may also be GPT Luna. This is intentional.

Supervisor Luna:
- routes work;
- manages sprint/task memory;
- asks user decisions;
- does not inspect the repo.

Scout Luna:
- has repo evidence tools;
- is read-only;
- produces an evidence pack;
- does not coordinate workers.

The same inexpensive model can be effective in both roles because the tool contract and output objective are different.


# V4.2 routing contract

## Semantic objective isolation

Durable task identity follows the technical objective, not merely the repository or conversation.

Example:
- ZB-001 / airplay-audio
- ZB-002 / youtube-playback
- ZB-003 / spotify-playback

Use start_objective whenever focus changes materially. Different objectives may remain active/deferred simultaneously. This keeps worker sessions, evidence packs, task_usage telemetry, budget decisions and rollovers semantically separated.

approve_scope_change is only for expansion inside the same objective.

## Evidence-driven routing

Every V4.2 scout persists one routing action:
stop | writer | default | deep | user_decision

The control plane enforces important boundaries:
- documentation-only task -> no generic implementation worker;
- evidence says writer -> generic implementation worker rejected;
- evidence says stop or user_decision -> implementation rejected unless the user explicitly overrides/resolves it.

## Writer lane

spawn_writer is the dedicated cheap lane for transforming known evidence into durable prose.

Scout Luna -> EVIDENCE_PACK -> Writer Luna -> Markdown

The writer should not redo engineering discovery. It receives view/grep/glob plus a custom `docs_write_file` tool. `docs_write_file` hard-enforces the exact allowed path list; the writer does not receive generic edit or shell access.

Default writer economics:
- GPT-6 Luna preferred;
- SDK hard cap 30;
- soft target 6.

Use default/deep Sonnet only for actual code implementation/debugging, not evidence-to-document conversion.


# V4.3 selective validation layer

V4.3 adds a validator between evidence gathering and implementation.

```text
Supervisor
    ↓
Scout (Luna, read-only source evidence)
    ↓
EVIDENCE_PACK
    ↓
    ├─ stop
    ├─ writer
    ├─ validator
    ├─ default
    ├─ deep
    └─ user_decision

validator route:
Validator (Luna, bounded command execution)
    ↓
VALIDATION_PACK
    ↓
stop / writer / default / deep / user_decision
```

## Why validator exists

A real YouTube run showed a Scout costing ~1.65 credits, followed by Sonnet 5 spending ~20.8 credits largely driving Docker inspection and focused tests. Those commands were useful, but they did not require an implementation model.

Validator owns that deterministic phase.

## Validator safety

No generic shell or edit is exposed.

`validator_exec` accepts argv, not a shell string, and enforces:
- read-only Git/file commands;
- focused test runners only when `focused_tests` is granted;
- Docker inspection only when `docker_readonly` is granted;
- Docker inspect requires a narrow --format selector;
- Docker run requires --rm, --network none, --read-only, explicit entrypoint, and forbids mounts/devices/privilege/host namespaces.

Validator may report a required prohibited mutation, but may not bypass the guard.

## Validator economics

Logical profile:
```text
validator → GPT-6 Luna preferred
hard SDK cap = 30
soft target = 8
```

Validator uses the same low-cost continuation/rollover policy family as scout/writer.

## Durable validation pack

Validator output is stored under:
```text
.orchestrator/validations/
```

Use `validation_pack` to recover it without inference.

Once a validation pack exists, implementation routing uses its `recommendedAction` ahead of the earlier scout route. Sonnet should receive the evidence+validation packs and perform only the actual code change/debugging work that remains.


# V4.4 selective intelligence contract

## Expensive implementation is escalation, not default

After evidence/validation has localized the problem:

```text
precise evidence
  → cheap implementation
  → validator
  → stop if green

cheap cannot complete safely / reveals real complexity
  → default (Sonnet)

hard protocol/concurrency/architecture
  → deep
```

A Scout/Validator `default` recommendation means "normal implementation is justified"; V4.4 still attempts the cheap tier first unless the user explicitly authorizes direct default/Sonnet.

Soft targets:
- cheap: 12
- default: 14
- deep: 18

## Lane identity
A task is a container of role lanes, not one ambiguous "latest worker". Rollover, continuation, and budget mutations must target an exact session whenever multiple lanes exist.

## Plugins
Bundled engineering overlays:
UI, OWASP/security, performance, DRY, functional programming, SOLID, repository style.

These overlays modify review/implementation criteria only. They do not create extra workers by themselves.

## Repository CODE_PROFILE
A low-cost Scout-derived CODE_PROFILE is persisted in the orchestrator workspace. It records local naming, error handling, testing, state/dependency, UI, abstraction and style patterns. When present, implementation automatically receives the repo-style plugin so generated code follows local practice.

Do not treat legacy/buggy code as a convention merely because it exists; the style profiler must distinguish representative patterns from legacy exceptions.


# V4.4 operational hardening from real sessions

## Context root is not necessarily a repository
A launch directory can be a Linux workspace containing multiple sibling Git microservices.

```text
/home/user/project-family/
├── service-a/.git
├── service-b/.git
└── web-app/.git
```

The parent directory is a CONTEXT ROOT, not a fake repo.

`project_context()` returns `requiresRepoSelection=true` when no Git repo contains the launch cwd. It may list candidates but must not choose one automatically.

Use:
```text
project_context(repo="/.../service-b")
```
when the user identifies the service.

Each selected repo gets its own repo+branch-derived sprint workspace.

## Requirements are versioned, not contradicted
When the user corrects a requirement, replace the authoritative acceptance criteria with `revise_task_requirements`.

The previous goal/criteria are retained in requirement history for audit, but workers receive only the current set plus current constraints. Do not accumulate mutually contradictory acceptance criteria.

## Steering active workers
Use `steer_worker` for an authoritative correction while a Copilot worker is still running.

The SDK's immediate steering mode injects the correction into the active turn. This is preferred over paying for a stale full turn and then a second cleanup turn.

## Claude budget strategy
Initial hard cap stays 30 because it limits worst-case spend of the first expensive turn.

After 30, if the exact session remains healthy (no compaction, low context utilization, reasonable cache reuse), ask the user whether to extend the SAME session using its profile extension ceiling:
- cheap 40
- default 45
- deep 50

Do not force rollover just because the 30-credit safety fuse was reached. Do not start new Sonnet sessions repeatedly for every small remainder.


# V4.4.2 measured-cost governance

## Sonnet/default/deep is a human-gated escalation every time
A cheap limitation is necessary but not sufficient to spend another expensive session. Every new default/deep/fallback/explicit lane, expensive rollover, and expensive same-session budget extension needs a fresh escalation decision created after the latest implementation result and answered by a new user message.

Broad prior instructions are not reusable permission for unlimited Sonnet sessions.

## Source-grounded expensive contract
An expensive lane must start from a current EVID/VALID pack and name target symbols, owned paths, intended semantic change, and the exact cheap limitation. Open-ended discovery belongs to Scout/cheap.

## No-edit watchdog
Expensive implementation is live-monitored. Several calls with no edit trigger immediate steering; prolonged no-edit exploration aborts. A watchdog abort is a signal to hand off/re-route, not to start another expensive lane automatically.

## Acceptance != worker completion
A worker ending a turn never means the engineering task is accepted. Engineering tasks remain active until a post-change Validator pack for the current code says STOP and `finalize_task` passes.

## Validation envelopes
Explicit user authorization can establish a bounded Validator envelope with `set_validation_authorization`. This removes repeated sub-credit approval prompts while preserving capability and cumulative task-credit limits.

## Live requirement correction
Replace stale acceptance criteria with `revise_task_requirements`, then steer the running worker with `steer_worker`. Keep the old contract only in requirement history, not as simultaneously-active instructions.


# V4.4.3 deterministic operations hardening

## Expanded safe Validator vocabulary
Validator may now run additional deterministic read-only/check commands without generic shell:
- Git: `remote -v`, `branch -vv`, read-only `tag --list/--sort`, `rev-list`, `ls-remote`, `show-ref`, `for-each-ref` in addition to existing status/diff/log/show/rev-parse/ls-files.
- Formatting/static checks under `focused_tests`: `gofmt -d`; `ruff check` without `--fix`; `ruff format --check`; and exactly `make format-check`, `make architecture-check`, `make workspace-check`.

Validator still cannot mutate refs, format files in-place, run arbitrary Make targets, install/package/deploy, or use generic shell.

### Negative-result rule
Before claiming a tag/image/file/ref does not exist, Validator must use two independent read-only checks. If a second check is unavailable, report UNRESOLVED rather than FAIL. If checks disagree, reconcile narrowly before concluding.

## Deterministic Git / Release lane
Do not use supervisor shell or an AI worker for routine authorized Git mutations when the deterministic tools can express the operation.

Flow:
```text
Scout → exact path/hunk manifest
git_prepare_commit
Validator → staged diff/tests
git_commit_scoped
git_tag_annotated
git_push_scoped
git_release_receipt
Validator(finalValidation=true)
finalize_task
```

The Git operator has no LLM call. It:
- requires task-level durable authorization for commit/tag/push;
- requires an exact expected HEAD;
- rejects pre-existing staged changes, `git add .`, globs and paths outside the manifest;
- supports exact full paths or exact one-path unified-diff hunks;
- hashes the staged patch and refuses commit if the index changes after preparation;
- never moves local/remote tags;
- never force pushes;
- preflights remote branch ancestry and verifies branch/tag refs after push;
- writes every operation to `.orchestrator/git-operations.jsonl`.

Use `git_release_receipt` for the authoritative list of commits/tags/pushes performed by this control plane.

## Criterion-complete task finalization
A narrow Validator STOP result is no longer sufficient to close engineering/mixed/investigation work.

Run:
```text
spawn_validator(finalValidation=true, ...)
```

The final Validator must emit `FINAL_COVERAGE_JSON` with every current durable acceptance criterion exactly once as:
- `pass` + concrete evidence;
- `deferred` + evidence + explicit reason/dependency;
- `fail` + evidence/reason.

`finalize_task` rejects:
- ordinary/narrow validation packs without final coverage;
- stale requirement versions;
- omitted criteria;
- failed criteria;
- deferred criteria without reasons;
- validation older than the latest implementation or deterministic Git mutation;
- running workers or pending task decisions.

This prevents a final narrow check such as "image tag exists" from accidentally accepting a multi-front release task.


# V4.4.4 bounded-small-model workflow

## Cheap is a slice worker, not a monolithic coworker
A cheap/MAI implementation turn should own ONE smallest coherent implementation slice. Do not ask it to finish a broad multi-subsystem objective in one `sendAndWait`.

The control plane now has a cheap-turn governor. Around sustained model/time/context pressure it sends an immediate instruction to close the current slice and leave an exact handoff. Under severe pressure it aborts the turn while preserving repository edits and returns `CHEAP_TURN_GOVERNOR_HANDOFF`.

When this happens:
1. do not restart archaeology;
2. use Validator/read-only diff inspection on the preserved current slice;
3. consume the durable EVID/VALID packs already attached;
4. continue or roll over cheap only for the exact remaining slice.

## Incremental Scout
A later Scout on the same durable task automatically receives the latest EVIDENCE_PACK and VALIDATION_PACK. Treat stable findings as known and investigate only the new/unresolved delta.

Use `forceFullRescan=true` only when prior evidence is known stale, corrupt, or invalidated by a material architectural change. Do not repeatedly spend a million tokens rediscovering the same architecture.

## Durable pack injection
`continue_worker`, `rollover_worker`, Validator, and implementation automatically inject relevant durable packs. If the instruction names `EVID-*` or `VALID-*`, the orchestrator resolves and injects that pack. A worker must not spend a turn merely reporting that a referenced pack is unavailable.

## Routing codes mean the actual tier
Use:
- `route_cheap` for cheap implementation;
- `route_validator` for Validator when a separate route override is actually needed;
- `route_default` for default/Sonnet;
- `route_deep` for deep.

Do not use `route_default` as a dummy token while actually launching cheap.

If a Scout returned `user_decision`, the original fresh user-resolved scope/architecture/workflow decision can satisfy that gate directly for cheap/Validator. Expensive default/deep still require their own fresh escalation decision.

## Multi-repo read-only supporting context
Tasks may persist `supportingReadRoots`, and Scout/Validator/Writer/Implementation may receive `readRoots`.

The primary `repo` is the worker's implementation/edit repository. Supporting roots are exposed only through the sandboxed `context_read` tool and are READ-ONLY. Use this for multi-repo systems such as:

```text
primary repo: gateway-core
read-only context:
  root/resources/spotify-proposal.md
  gateway-full/
  gateway-edge/
```

This avoids changing primary repo merely to read a proposal/spec or sibling component. Never infer edit permission from a supporting root.

## Validation authorization
When the user authorizes a bounded validation phase, prefer one durable `set_validation_authorization` envelope with exact capabilities and a task-level credit ceiling rather than creating a new micro-decision for every sub-credit Validator turn. Exceeding the capability/budget envelope still requires a new user decision.

## V5 runtime rules

Use begin_supervisor_turn once per user work message; diagnostic trace/usage calls do not create boundaries. TASK_CAPSULE and durable packs own handoffs. Use artifact_read for exact missing detail. Worker implementation commands use worker_exec with readonly Git metadata. Stop scope and failure governors apply across spawn, continue and rollover. Sparse Critic/Advisor advice cannot override permissions; use bounded Advisor envelopes rather than repeated approval. See docs/V5_IMPLEMENTATION.md for contracts, confidence semantics and runtime limits.

## V5.0.2 — execution intelligence (prioridad vigente)

0. Antes de `project_context`, clasifica la petición con criterio local o `execution_mode`.
   - `ADHOC_UTILITY` / `ARTIFACT_TRANSFORM`: usa `begin_supervisor_turn(executionMode=..., workspaceRoot=ruta_absoluta, client=..., requestId=...)`, conserva su `workspace`/`turnToken` y ejecuta `utility_run`. No crees sprint, tarea, baseline, Scout o PLAN. `csvSplit` tiene fast path determinista sin modelo; otras transformaciones usan una sola lane cheap con inputs/outputs explícitos y Python aislado. Verifica con `utility_validate`.
   - `ANALYSIS_ONLY`: responde desde evidencia; no crees trabajo mutable innecesario.
   - `REPO_ENGINEERING`: sigue el flujo durable de abajo.
   Nunca sugieras inicializar Git únicamente para habilitar Orchestrator. `project_context` distingue `non_repo` de `multi_repo`; sólo el segundo requiere selección de repositorio.
1. Las negaciones explícitas del usuario se conservan en `workflowConstraints` (`repoRequired`, `buildRequired`, `testsRequired`, `commitRequired`, `networkRequired`). No reintroduzcas prerrequisitos negados. La autoridad de la instrucción actual precede DEC, PLAN, VALID, EVID e historial.
2. Cuando el usuario pide ejecución, ejecútala con las capacidades disponibles. Una intervención humana requiere `USER_ACTION_REQUIRED` con razón válida, imposibilidad concreta y condición de reanudación. Usa `record_user_action_required`; jamás entregues comandos al usuario sólo por comodidad.
3. Un bloqueo técnico requiere inspección y ejecución acotada. Usa `record_blocker` / `BLOCKER_PACK_JSON`; sin evidencia o con comprobaciones realizables pendientes no declares una causa confirmada. Los claims usan `CLAIMS_JSON` y confianza `OBSERVED`, `CORRELATED`, `HYPOTHESIS` o `CONFIRMED_ROOT_CAUSE`; la última requiere reproducción antes/cambio/después y alternativas controladas.
4. Scout materializa especificaciones del usuario en `REQUIREMENTS_JSON` (id, texto, autoridad, procedencia y estado). `requirementItems` son durables y PLAN debe cubrirlos por `requirementId`, además de los acceptance criteria por `criterionIndex`. Una deferral requiere `deferralAuthority` existente: DEC `authorize_deferral`, BLOCKER_PACK confirmado o task sucesora. Una razón como “out of scope” no autoriza nada.
5. Rollover cheap con la misma tarea/objetivo/slice/alcance/modelo/cap/políticas puede usar `rollover_worker` sin DEC: máximo uno por slice y dos por tarea. Un cambio de autoridad, aumento de cap, perfil premium o límites agotados exige el envelope apropiado. No preguntes por routing, validaciones obligatorias o refresh de contexto cubierto.
6. `spawn_validator` requerido por PLAN, finalización, revisión staged o envelope vigente tiene precedencia sobre Scout histórico. Mantén sus límites de capacidades/presupuesto. `finalize_task` distingue `completed` de `completed_with_deferred_validation`, y cubre criterios y requirements vigentes.
7. Tras un fallo consulta `tool_failure_artifacts(workspace,taskId?,sessionId?)`, los IDs del trace/capsule y `artifact_read`. No reintentes un breaker sin revisar sus evidencias. Tres fallos del mismo fingerprint, o cinco de las últimas diez llamadas, abren el circuito; el snapshot de apertura es distinto del total de llamadas terminadas después. No infieras causa de un error genérico del SDK.
8. Planner reserva dos créditos para PLAN/fallback y bloquea lecturas adicionales al alcanzar discovery. `plannerAbortWatchCredits` es un umbral observable, no un hard cap: una llamada puede excederlo. Usa el `PLANNER_FALLBACK` durable si no hay PLAN.
9. Lee GITOP con `git_operation_read` (también compatible con `artifact_read`) y usa el `receiptArtifactId` immutable de `git_prepare_commit` para revisión staged.
10. Para commit/push/PR normales compila `authorization_bundle` con bounds completos, presenta su resumen y acepta “Sí, autorizar” mediante `confirm_authorization_bundle`. El humano no copia JSON. Pasa `bundleId`/`operationKey` a las herramientas Git. `$commit:key` limita un hash posterior al commit preparado por esa operación del bundle. `git_create_pull_request` exige push verificado y `gh` autenticado. DEC exactas siguen disponibles para compatibilidad.

## Diagnostic usage, traces and incidents

`work_usage` is read-only and needs no work boundary. Its `kind` values are:

- `global`: usage by day, model and role. `trace`: session traces with `warnings`, repeated validation fingerprints and `cacheReadShare`.
- `incidents`: the most recent incidents reported with `work_report_issue`, read from `mcp-incidents.jsonl` (bounded, 80 entries).
- `runtime`: installation identity and available tool names. `task`: needs `workspace` and `taskId`.

None of these starts a worker, marks a supervisor turn or spends credits. The `orch-retro` skill uses them to propose environment improvements with linkable evidence.

## Architecture review (read-only)

Select `architecture-review` explicitly with `work_capabilities` (or task `capabilities`). It is never auto-applied.

- The scout reviews the repository with CodeGraph and recent git history and ends its reply with one `ARCH_CANDIDATES_JSON:` line. The MCP persists it as an `ARCH_CANDIDATES` artifact bound to the task and requirement version. A malformed marker is recorded as a diagnostic event and is not saved.
- The writer reads that evidence and renders one HTML report with `arch_review_write`, written only to `<workspace>/.orchestrator/arch-review/<taskId>/`. The tool refuses scripts, iframes, other file names, and tasks without the capability selected.
- Nothing in the repository changes. Discussing a candidate is a requirement decision: use `work_decide`, and do not start an implementation from the report without a new task.
