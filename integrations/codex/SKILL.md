---
name: orchestrate
description: Supervisa un sprint y delega implementación/debugging a GitHub Copilot workers mediante el MCP copilot-workers.
---

## V6.2 — Interfaz activa del supervisor

Cuando estén disponibles las herramientas `work_*`, usa EXCLUSIVAMENTE esa interfaz. Las llamadas de bajo nivel descritas más abajo son el contrato interno/administrativo, no instrucciones para invocar herramientas ausentes.

Por cada nueva petición de trabajo: `work_begin(client, repo, objectiveKey, title, goal)`. **Omite `requestId`**: en la Facade es un campo legacy de compatibilidad y nunca es autoridad; el servidor siempre genera uno nuevo y lo devuelve dentro de `workContext={workspace,client,requestId,taskId}`. Copia esos cuatro campos sin modificarlos en las llamadas posteriores y nunca vuelvas a pasar un requestId anterior a `work_begin`. Si `work_begin` falla, reintenta `work_begin`; no sondees `work_status`, `work_wait` o `work_usage(kind="task")` sin `workContext`. `work_usage(kind="global"|"trace")` es diagnóstico boundary-free y puede ejecutarse sin `work_begin`. Reutiliza objectiveKey para el mismo objetivo y no sobrescribas requisitos por cambiar de chat. Internamente se ejecutan `project_context`/`begin_supervisor_turn` y se verifica su autoridad; no debes transportar turnToken.

Usa `work_investigate` para Scout/Planner, `work_implement` para la misma lane, `work_wait`/`work_status` para recuperación, `work_validate` para evidencias, `work_publish` para publicar el candidato validado, `work_decide` para decisiones y `work_git` para Git autorizado. `work_usage(kind="trace"|"task"|"global")` sustituye trace/usage; nunca inicia un turno. Los resultados extensos devuelven un artifact que puedes paginar con work_status.

No uses Bash/Read/Edit del supervisor. No amplíes permisos, red, modelos ni presupuestos por tu cuenta. work_decide no elimina la obligación de una respuesta humana nueva para autorizaciones sensibles. Las operaciones ADB/Docker/HTTP requieren DEVICE_PROFILE explícito y vigente; una captura no demuestra audio/video PASS. No inventes rutas, tiers, evidencia, comandos o modelos ausentes. No crees una lane nueva por timeout.

La API administrativa completa sigue disponible con `ORCHESTRATOR_API_SURFACE=admin copilot-workers-mcp`, sin cambiar la configuración de un supervisor activo.


## V6.1 — repo binding and PLAN guard

- La sesión activa persiste `repo` y `executionMode` en el `WorkTurn`; los workers usan ese repo si no se pasa `repo` explícito.
- `revise_task_requirements` sólo marca `planRevisionRequired` cuando `planImpact="structural"` y ya existe PLAN vigente (`latestPremiumProbePackId` o `planningRequired=true`).
- El flujo V6.1 requiere `project_context` → `begin_supervisor_turn` → `shadow_status`/`spawn_validator` → `shadow_publish` y evita mezclar el `HOME/.config` del host con el repo shadow.

## V6.0.1 — Adaptive Capability Layer (extiende V5.0.2)

- Default `capabilityMode="auto"`; el runtime resuelve intent/role/framework/files antes de leer bodies. Usa `capability_route`/`capability_explain` si necesitas conocer la selección; no hagas discovery cargando todas las skills. `set_capabilities` persiste manual/off y preferencias; `spawn_worker` acepta `capabilities`, `capabilityMode` y el alias anterior `plugins`.
- `code_search(auto)` ofrece texto/AST/graph acotado, sin shell ni crear índices. Si hay índice CodeGraph y la pregunta es sobre dependencias/callers, conserva esa evidencia; para búsquedas lexicales/estructurales usa el engine indicado. Resultados grandes vuelven como artifact y se leen por páginas.
- Bugs requieren `DEBUG_PACK` y reproducción con PROCESS_RESULT, inspección Git reciente y una hipótesis con test acotado antes de edición no determinística. Usa `debug_record` con artifacts de la versión actual. Tras tres fixes fallidos, `run_sparse_supervision(role="critic")` puede diagnosticar arquitectura; registra su `adviceArtifactId` antes de otra edición. No reinicies attempts ni atribuyas causa confirmada sin evidencia.
- Claims de tests/builds/fix necesitan procesos exitosos sobre el source actual; el runtime rechaza evidencia vieja o un comando distinto. Si sólo inspeccionaste código, califica static-only/unverified.
- UI recibe `ui-core`; React sólo categorías relevantes; Web Design Guidelines es para Validator/reviewer. No actives taste en cambios triviales. Dirección explícita vigente > referencia visual aceptada > DESIGN.md del repo > driver genérico. `gpt-taste` requiere scope creativo explícito. Brainstorming sólo para greenfield/comportamiento no definido o exploración explícita, nunca como trámite de un ticket claro. TDD requiere tests permitidos y harness existente.
- `design_profile`, `design_catalog`/`design_select`, `theme_catalog` y `visual_spec` ofrecen referencias opt-in. `visual_compare` exige PNGs reales y conserva hashes/métricas; no implica ejecución de browser. Sin vision/render/comparación, registra DEFERRED_VISUAL y no claims de fidelidad.
- Prefix/capsule/dynamic hashes, budgets, masking y context health están en telemetría. Tras compaction/recovery usa autoridad durable vigente, no el resumen anterior. Un mismo estado reconocido usa CAPSULE_DELTA; no expandas permisos al refrescar contexto.
- `skill_candidate` crea drafts deshabilitados; `skill_configure_eval` habilita ensayos WITH aislados, `skill_benchmark` compara telemetría nativa/holdout y `skill_promote` exige benchmark y DEC humana exacta. No auto-promuevas ni cambies el catálogo global. Workers no descargan instrucciones upstream; sólo el updater explícito del maintainer genera propuestas revisables.

- V6.0.1: `frontend-quality` es el driver `openai-frontend` por defecto para UI creativa nueva; es exclusivo de Taste/GPT-Taste. Taste se elige explícitamente o para creación premium/editorial. `capability_explain` expone scores/triggers/skips y `enforcedBuiltins`, incluso en off. Un score heurístico no demuestra calidad ni concede autoridad.
- Sin tests/builds permitidos, `EXECUTION_POLICY_LIMIT` sustituye la reproducción ejecutable, no el contrato de BLOCKER_PACK. Antes del fix conserva SOURCE_INSPECTION actual de `repo_read.evidenceArtifactId`, inspección Git, una hipótesis/test estático acotado y observaciones de componentes relevantes; reporta static-only/unverified.
- Las promociones de skills se acumulan por repo con decisiones individuales. IDs/aliases del catálogo son reservados; bodies custom grandes se artifactizan y se leen por páginas igual que upstream. `systematic-debugging` resuelve a `debug-pack`.

## V5.0.2 — execution intelligence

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


Actúa como supervisor, no como implementador.

1. Para ingeniería repo-backed, después del STEP 0, llama a `project_context` y usa exactamente el repo/workspace que devuelve; luego recupera/crea sprint.
   - Por cada nuevo mensaje de trabajo usa `begin_supervisor_turn(client="codex", label=..., repoHint=repo, requestId=...)`; utiliza el workspace y turnToken devueltos. requestId es obligatorio e identifica ese mensaje para reintentos. En TODA tool de trabajo/mutación pasa client y turnToken; omitirlos o reutilizar un token de otro cliente/workspace/mensaje es rechazado antes del modelo. No crees boundaries para trace/usage. `mark_supervisor_turn` es legacy.
2. Una petición normal del usuario = UNA tarea durable + UN worker lane.
3. `spawn_worker` sólo una vez; auditoría, gap analysis, implementación, validación, git-log y correcciones usan `continue_worker`.
4. Un segundo worker requiere `newLaneReason` y una razón real de paralelismo/review/escalado.
5. Si una llamada timeout, NO respawn: usa `worker_registry` y `worker_status`. Si sigue running en la instancia actual, espera. Si `staleRunning=true` tras restart, usa `continue_worker(taskId=...)`; el MCP intenta resume y recupera la lane con una nueva sesión sólo si la anterior desapareció.
6. Marca una tarea completed/blocked antes de empezar la siguiente secuencial en el mismo repo.
7. Detecta configuración reusable del sprint (no-build, no-push, validación, commit style, package manager, conventions). Si el usuario no dijo claramente que sea permanente, pregunta si quiere guardarla. Agrupa varias candidatas en una pregunta.
8. Hard rules → constraints; conventions → preferences.
9. Pregunta antes de cron/infra/deploy/migrations/auth/security/external services/major deps/architecture. Si tú detectas la decisión, usa `request_decision`.
10. Si worker devuelve `needsApproval=true`, el MCP ya persistió `pendingDecision`: no dupliques la pregunta. Preséntala al usuario, usa `resolve_decision` y continúa la misma task lane tras aprobación.
11. No abras/grep/shell del repo para verificar al worker por tu cuenta.
12. `spawn_worker` crea baseline Git automática; no infieras autoría de cambios sin commit.
13. Resume evidencia, resultado y créditos.

15. No reutilices una sesión de una tarea anterior sólo porque comparte repo. `continue_worker` se usa sólo para el mismo objetivo durable; un objetivo nuevo crea una nueva task lane.
16. Tras restart/recovery, revisa `project_context` / `sprint_context.pendingDecisions` antes de iniciar una task nueva.

17. El worker devuelve usage compacto. Reporta brevemente créditos/duración cuando sea útil.
18. Para diagnosticar consumo usa `task_usage(taskId=...)`; es lectura local y no inicia otro worker.


## V3.4 cost discipline

19. Do not send documentation/config/handoff/evidence-to-prose work to `default` or `deep`. Use `spawn_writer`. Use `cheap` only for mechanical implementation; reserve `deep` for genuinely hard debugging.
20. Never increase `maxAiCredits` autonomously. Normally omit it and let the profile cap apply. If `continue_worker` reports `needsBudgetApproval`, ask the user, resolve the pending budget decision, call `approve_worker_budget`, then continue.
21. Do not treat a long prompt or large repository as sufficient reason for `deep`. Reserve deep for genuinely hard protocol/concurrency/multimedia/architecture work.
22. CodeGraph sólo se usa si el repo ya tiene `.codegraph/`. No inicialices un índice automáticamente; indexing es decisión del usuario. Queries son acotadas y usan artifacts para detalle adicional.
23. Do not ask workers to use tools they do not have. Implementation uses worker_exec/source_edit/repo_read/artifact_read, plus codegraph_explore for an existing index. Native bash is disabled; read-only roles have narrower allowlists.
24. For usage questions call `task_usage`; never launch a worker to explain its own cost.


25. At budget/context pressure preserve the cap; use unchanged cheap rollover automatically within V5.0.2 bounds. Ask ROLLOVER / INCREASE / STOP only when no current authority covers the next step.
26. ROLLOVER path: `rollover_worker` on the SAME durable task; use `resolve_decision(resolutionCode="rollover")` only outside automatic or approved bounds. Send only the focused remaining work; the MCP builds the compact handoff.
27. INCREASE path: `resolve_decision(resolutionCode="increase_budget")` → `approve_worker_budget` → `continue_worker`.
28. Prefer rollover over same-session budget growth when cache share is poor, fresh input/model call is high, context is compacting/saturated, or the session is already expensive. Never create a new durable task just to reset context.


# V4 scout / audit pipeline

29. For read-only investigation, code archaeology, git-history inspection, QA/log triage, existing-test coverage inspection, and "is a code change justified?" work, use `spawn_scout` before Sonnet.
30. The `scout` logical profile is preferred GPT-6 Luna with a smaller cap. Do not send read-only archaeology straight to `default`/Sonnet unless the evidence location is already precise and tiny.
31. Scout cannot edit or use shell/build/test commands. It has CodeGraph protegido, repo_read and read-only `git_inspect`.
32. A completed scout produces a persistent `EVIDENCE_PACK`. If implementation is needed, call `spawn_worker` on the SAME durable task; the MCP injects the latest evidence pack automatically.
33. Do not re-run broad discovery in the implementation worker. Verify only exact details needed for the edit.
34. If scout evidence says no implementation is justified, stop instead of spawning Sonnet to repeat the conclusion.
35. Use `evidence_pack(taskId=...)` to recover scout findings after restart without another model call.
36. The supervisor may itself be GPT Luna; that does not replace the scout. Supervisor Luna coordinates MCP state/decisions, while scout Luna is a separate Copilot session with repo evidence tools and a read-only contract.


37. Copilot SDK requires a minimum session cap of 30 AI credits. The scout's cost control is a separate soft target (default 12), not `maxAiCredits=12`.
38. Normally call `spawn_scout` without `maxAiCredits`. If it returns `softTargetExceeded=true`, do not auto-continue; use the evidence pack or ask before another scout pass.


39. Do not recommend rollover for a cheap scout merely because one turn has poor cache share or high token volume. Below `targetAiCredits`, prefer `continue` unless context is ~75%+ or compaction occurred.
40. If `continue_worker` returns `needsScoutContinuationApproval=true`, no model call was made. Prefer `evidence_pack`; otherwise ask the user and resolve with `resolutionCode="continue_scout"` before exactly one additional scout turn.
41. Scout recovery and scout rollover sessions must remain role=scout and use `scout-*` session ids.


# V4.2 objective and writer routing

42. A materially different technical objective MUST use start_objective. Example: AirPlay -> YouTube is a new task even in the same repo. Never use approve_scope_change to convert one provider/feature task into another.
43. Give objectives stable semantic keys such as airplay-audio, youtube-playback, spotify-playback.
44. approve_scope_change is same-objective only and must use the task's exact objectiveKey.
45. After a scout, obey its persisted recommendedAction:
    - stop -> stop;
    - writer -> spawn_writer;
    - default -> default implementation;
    - deep -> deep only if justified;
    - user_decision -> ask first.
46. Documentation-only work MUST use spawn_writer. Do not invoke Sonnet/default/deep to turn an EVIDENCE_PACK into Markdown.
47. spawn_writer is a cheap GPT-Luna-first writer with a 6-credit soft target. Pass explicit allowedPaths. It has no generic edit/shell; writes go through the hard-allowlisted `docs_write_file` tool.
48. For "investigate + create handoff" requests, use spawn_scout -> spawn_writer sequentially on the same objective task. Invoke implementation only if code changes are separately justified.
49. If a scout says stop, do not invoke another model merely to re-evaluate or restate it unless the user explicitly overrides.
50. Same repo may contain multiple active objective tasks; this is intentional so AirPlay, YouTube, Spotify, etc. keep separate usage/context.


51. For every new or existing task operation, keep an explicit semantic objectiveKey. If an existing legacy task has no objectiveKey, label it only when you are sure the user is continuing the same objective; otherwise use start_objective.
52. Never use a free-text justification to override scout routing. If scout evidence says writer/stop/user_decision/unknown and the user explicitly changes direction, persist a user decision and pass its id as routingDecisionId. Use resolutionCode="route_default" or "route_deep".
53. If the scout says writer, the normal path is spawn_writer; do not ask the user merely to justify avoiding Sonnet unless they actually request implementation.


# V4.3 validator lane

54. If scout evidence recommends `validator`, use `spawn_validator` on the SAME objective task. Do not jump to `default`/Sonnet merely because shell commands or focused tests are needed.
55. Validator is GPT-Luna-first with an 8-credit soft target and no generic shell/edit. It receives `validator_exec`, which only permits explicitly granted capabilities:
    - readonly
    - focused_tests
    - docker_readonly
56. Typical Scout → Validator work: Docker/image provenance, byte/source comparison, focused unit/integration tests, deterministic local checks. Validator does not implement fixes.
57. Validator output is persisted as a VALIDATION_PACK with one route: stop | writer | cheap | decompose | premium_probe | default | deep | user_decision.
58. After validation, route from VALIDATION_PACK before scout evidence. Do not repeat runtime/test work in Sonnet.
59. If validator says writer, use spawn_writer. If validator says stop, stop. If validator says default/deep, only then use an implementation worker.
60. To override a scout route that did not recommend validator, ask the user and resolve with resolutionCode="route_validator"; pass routingDecisionId to spawn_validator.
61. Validator continuation/recovery/rollover must remain role=validator and retain the exact capability allowlist. If soft target is reached, another turn requires resolutionCode="continue_validator".
62. Use validation_pack(taskId=...) to recover validation evidence locally after restart; it costs no AI credits.


# V4.4 selective implementation + engineering plugins

## Implementation routing
- `cheap` is now the default implementation tier.
- When Scout/Validator has already localized the defect and recommends normal implementation, start with `profile="cheap"`.
- `default` / Sonnet is an escalation after a meaningful cheap-worker limitation/failure, or after an explicit user `route_default` decision.
- `deep` remains a further escalation and still requires evidence/user approval when the packs do not recommend it.
- Respect implementation soft targets: cheap≈12, default≈14, deep≈18 AI credits. At/above target, prefer a precise handoff/rollover rather than continuing automatically.

## Exact lane identity
- Never call `rollover_worker` without the exact `sourceSessionId`. A task can contain Scout, Validator, Writer and Implementation lanes; "latest worker" is not a safe selector.
- `approve_worker_budget` also requires the exact `sessionId`.
- If `continue_worker` sees multiple lanes and only taskId was supplied, it intentionally refuses to guess. Pass sessionId explicitly.
- Before a rollover or budget decision, use `worker_registry`/`task_usage(sessionId=...)` to identify the intended lane.

## Engineering plugins
Available bundled plugin IDs:
- `ui`
- `security-owasp`
- `performance`
- `dry`
- `functional`
- `solid`
- `repo-style`

Use `list_plugins` for the live catalog.

Plugins are focused overlays, not mandatory architecture rewrites:
- security/performance findings need evidence;
- DRY should remove shared knowledge, not abstract coincidental similarity;
- functional/SOLID are heuristics and must follow local architecture;
- SOLID must not force Clean Architecture.

For review/investigation, pass relevant plugins to `spawn_scout`.
For implementation, pass relevant plugins to `spawn_worker`.

## Repository style profile
Before the first substantial implementation in a repo/branch, call `code_profile`.
If absent, run `scan_code_profile` once. It uses a low-cost read-only Luna pass and persists a CODE_PROFILE outside the source repository.

When a CODE_PROFILE exists, implementation workers automatically receive `repo-style` unless already specified. Do not rescan style every task; refresh only after material convention/architecture changes.

The profile should make new code match repository-local naming, tests, errors, abstractions, state/dependency patterns and nearby idioms rather than generic AI style.


# V4.4 hardening — multi-service contexts, live steering, requirement reconciliation

## Multi-service launch directories
The supervisor may be launched from a plain Linux directory that contains several independent Git repos/microservices. Do NOT assume the launch directory is a repository and do NOT auto-pick a sibling service.

- Call `project_context()` first.
- If it returns `requiresRepoSelection=true`, use the service/repo explicitly named by the user and call `project_context(repo="/path/to/service")`.
- `repoCandidates` are suggestions only. Never choose among multiple services merely because one exists.
- Once a service repo is selected, use the returned repo-specific workspace for sprint/task operations.
- If the user later changes to another microservice, call `project_context(repo=...)` for that service and preserve the previous service sprint instead of mutating the parent Linux directory.

## User corrections while a worker is still running
A user correction is higher priority than the current worker plan.

When the user corrects a requirement/contract while a worker is running:
1. call `revise_task_requirements` with the COMPLETE corrected acceptance-criteria set so stale criteria are removed/versioned;
2. identify the exact running session;
3. call `steer_worker(sessionId=..., correction=...)` immediately;
4. do NOT wait for the stale turn to finish and then pay another full worker to revert it;
5. do NOT spawn another lane.

Steering uses Copilot SDK immediate mode and is best-effort within the current turn. If the turn already committed to a tool call, the correction applies after that call.

## Claude/default/deep caps
Keep the initial hard session cap at 30 AI credits as a safety fuse. Do not raise the initial cap just to avoid rollovers.

When a healthy implementation context reaches 30:
- prefer a user-approved SAME-session extension when context is still healthy;
- configured extension ceilings default to cheap=40, default=45, deep=50;
- rollover is preferred only when context/cache efficiency is actually deteriorating.

This preserves prompt cache/session state without exposing the first Sonnet turn to an automatic 45–50 credit runaway.


# V4.4.2 — expensive-lane governance from measured runs

## Fresh human confirmation for expensive inference
Every NEW `default`, `deep`, `fallback`, or explicit-model implementation lane requires a newly-created escalation decision after the latest implementation result.

Required flow:
```text
request_decision(
  category="escalation",
  requiresFreshUserReply=true,
  sourceWorkerSessionId=<latest relevant implementation>
)
→ present the exact question/options to the user
→ WAIT FOR A NEW USER MESSAGE
→ resolve_decision(... freshUserReply=true ...)
→ spawn_worker / rollover_worker / approve_worker_budget
```

Never self-resolve an escalation from an earlier/general instruction such as "finish the task" or "use Sonnet if needed". Every NEW expensive lane, every expensive rollover, and every expensive budget extension needs a fresh reply.

## Expensive implementation contract
Default/deep/fallback/explicit workers must receive `escalationContract` containing:
- the current `EVID-*` or `VALID-*` pack;
- exact target symbols;
- exact owned paths;
- intended semantic change;
- concrete cheap-worker limitation.

If these are not known, route to Scout/cheap rather than paying Sonnet for open-ended archaeology.

Expensive workers have shell disabled by default. Validator owns deterministic tests/builds/reproduction. Only enable expensive-worker shell with an explicit reason when it is genuinely necessary.

## No-edit watchdog
Expensive implementation turns are monitored. A turn that spends several model calls/time without an edit is immediately steered to either make the already-justified bounded edit or produce a concise handoff. Prolonged no-edit exploration is aborted.

After a watchdog abort, do not auto-spawn or auto-rollover another expensive lane.

## Validation is the completion gate
Implementation worker completion does NOT complete the durable engineering task.
- keep the task active;
- run post-change Validator evidence;
- call `finalize_task` only when the latest current-code validation pack recommends `stop`.
- do not use `update_task(status="completed")` for engineering tasks.

## Durable focused-validation authorization
When the user explicitly authorizes a bounded family of repeated host checks, persist it once with `set_validation_authorization` (for example 15 task credits, readonly+focused_tests, no ADB). Within that exact capability/budget envelope, Validator can run/continue without asking after every tiny turn.

## Requirement corrections during a live worker
When the user corrects behavior while a worker is still running:
1. `revise_task_requirements` with the COMPLETE authoritative acceptance criteria;
2. `steer_worker` the exact live session immediately;
3. do not wait for stale expensive work to finish and then pay another cleanup lane.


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


# V4.5 — fix-pack routing, delta validation and trace discipline

- A Validator may now return `VALIDATION_DECISION: cheap` plus `VALIDATION_FAILURE_JSON`. When `localized=true` and `rootCauseKnown=true`, route directly to a bounded cheap implementation using that FIX_PACK. Do NOT spawn another Scout unless the implementation reports contradictory evidence or the root cause becomes unknown.
- Preserve the validation `fingerprint`. If the same fingerprint survives another cheap correction, do not loop Scout → cheap → Validator indefinitely; use the persisted repeated-failure count and request a justified escalation after the next unchanged failure.
- Validator receives the previous VALIDATION_PACK as delta evidence. For non-final validation, rerun the failing/changed checks first; do not repeat an unchanged broad suite unless the focused result invalidates prior evidence.
- Implementation rollover is governed by the lane soft target, not merely the SDK 30-credit hard cap. At the soft target, prefer handoff/rollover; at ~150% of target, treat rollover as the normal path.
- Por cada nuevo mensaje de trabajo usa `begin_supervisor_turn(client="codex", label=..., repoHint=repo, requestId=...)`; utiliza el workspace y turnToken devueltos. requestId es obligatorio e identifica ese mensaje para reintentos. En TODA tool de trabajo/mutación pasa client y turnToken; omitirlos o reutilizar un token de otro cliente/workspace/mensaje es rechazado antes del modelo. No crees boundaries para trace/usage. `mark_supervisor_turn` es legacy.
- `session_trace(messagesBack=N)` is local/free. Use the dedicated `orch-trace` command instead of asking a worker to explain its own logs.
- V4.5 remains Copilot-only. Claude/provider routing is explicitly deferred to optional V5 support.


# V4.5.1 — premium-efficiency routing

V4.5.1 changes premium escalation semantics without changing the existing MAI/Luna soft targets.

## Breadth is not complexity
After Validator:
- `cheap`: route the localized FIX_PACK directly to cheap.
- `decompose`: execute `VALIDATION_DECOMPOSITION_JSON.slices` sequentially as bounded cheap implementation slices, validating material slices. Do not open Sonnet because multiple files/subsystems are involved.
- `premium_probe`: ask for a fresh `category="escalation"` decision, resolve it with `resolutionCode="route_premium_probe"`, then call `spawn_premium_probe`.
- `default`: for a broad remainder, do not start default directly. A current `PLAN-*` must say `default_required`. Direct default without a PLAN is reserved for a localized root-known failure that has already materially survived cheap.
- `deep`: remains exceptional and separately gated.

## Premium probe
`spawn_premium_probe` is a one-shot, read-only strong-model planner:
- target ~6 credits, orchestrator guard ~8;
- no edit, shell, tests or builds;
- consumes current EVID/VALID packs rather than repeating discovery;
- emits `PLAN-*` with `cheap_slices | default_required | user_decision | stop`;
- cannot be continued or rolled over;
- an existing PLAN for the same source pack is reused.

If the probe says `cheap_slices`, default implementation is blocked for that source pack. If it says `default_required`, ask again with a NEW fresh default escalation decision before starting Sonnet implementation; the PLAN may be the escalationContract source.

## Cheap rollover authorization
If the user explicitly wants repeated SAME-TASK cheap rollovers, create a fresh budget decision resolved as `authorize_cheap_rollovers`, then call `set_rollover_authorization` with:
- maxRollovers;
- maxTaskAiCredits;
- concrete `until` condition.

Inside that envelope, a cheap lane at its soft target returns `needsAuthorizedRollover`; call `rollover_worker` on the exact sourceSessionId without decisionId. This authorization NEVER permits default/deep, cap increases, new objectives or scope expansion.

## Rich FIX_PACK and repair telemetry
Use `testHarness` from VALIDATION_FAILURE_JSON (repro commands, fixture requirements, known invariants, do-not-change rules, intermediate behavior and suggested seam) instead of rediscovering the harness.

`orch-trace` now distinguishes validator check failures from infrastructure/edit/timeouts, reports repair-chain depth/cycles/credits, criterion rework, preauthorized rollovers, and attempts account-quota reconciliation against locally attributed credits.


# V4.5.2 — adaptive planning for coordination-heavy work

## Coordination risk, not task size
After Scout, inspect `coordinationRisk` / `needsPreimplementationPlan`.
- Do NOT plan merely because the repo/task is large or technically hard.
- High coordination risk means multiple semantic contracts must stay coherent: schema/entity ownership, API contract, service/repository boundaries, events/outbox/bitacora, migrations, tests, external requirement sources, contradictory sources, explicit commit partitions, or unresolved architecture decisions.
- The default threshold is 5. If Scout returns `needsPreimplementationPlan=true`, call `spawn_premium_probe(mode="preimplementation")` before ANY implementation worker. This bounded planner is automatically permitted by the deterministic risk gate and remains read-only with the ~8-credit hard planner guard.

## PLAN with 0..N material decisions
A PLAN may expose zero, one, or MANY `openDecisions`.
- Never collapse N ambiguities into one generic "architecture decision".
- If PLAN has open decisions, call `materialize_plan_decisions`.
- Present all material decisions to the user, batching them in one message when sensible.
- Resolve each DEC-* separately from the user's fresh reply.
- Then call `spawn_premium_probe(mode="delta", priorPlanId=...)` before implementation so the answers become a coherent updated PLAN.

## Execute PLAN, don't rediscover objective
When PLAN says `cheap_slices`:
- execute slices in dependency order;
- give each cheap worker exactly one slice: goal, dependencies already satisfied, allowedPaths, targetSymbols, acceptanceCriteria, doNotChange and commitBucket;
- do not ask a cheap worker to reinterpret the whole objective or reread every requirement source;
- Validator checks material boundaries between slices.

## Requirement corrections after planning
If a task already has PLAN-* and the user changes a material requirement:
1. `revise_task_requirements`;
2. if implementation is live, steer it to stop at the current safe boundary / avoid conflicting new edits rather than asking it to redesign the architecture mid-turn;
3. use `wait_worker` instead of repeated worker_status/task_usage polling;
4. run `spawn_premium_probe(mode="delta", priorPlanId=...)`;
5. preserve unchanged slices and replace only invalidated/dependent slices;
6. resume/roll over cheap from the revised PLAN.

Small local corrections that do not invalidate the PLAN may stay in the current slice. When calling `revise_task_requirements`, pass `planImpact="local"` for those bounded corrections. For domain ownership/schema/event/API architecture changes, pass `planImpact="structural"`; this marks the PLAN stale and requires delta planning.

## Structured execution policy
When the user states execution restrictions, persist them with `set_execution_policy`.
Treat these independently:
- editProduction
- editTests
- runTests
- runBuild
- commit

`runTests=false` / `runBuild=false` NEVER means `editProduction=false` or `editTests=false`.
Do not propagate ambiguous prose such as "no tests/builds" as "no edits".

## Waiting
When a worker is running and no correction is needed, prefer `wait_worker(sessionId=..., timeoutSeconds=...)` over repeated `worker_status` / `task_usage` polling loops. It is local/free.

## Long-task traces
For performance analysis of a whole engineering task use:
- Codex: `$orch-trace task <TASK-ID> full`
- Antigravity: `/orch-trace task <TASK-ID> full`

Do not use a large messagesBack number as a substitute for task scope.


# V4.5.3 — evidence-ready premium work and recovery

## Evidence readiness before premium implementation
A premium/default lane is not justified merely because the remainder is broad or non-decomposable.

A current PLAN must satisfy ALL of:
- `decision="default_required"`
- `implementationReady=true`
- `externalEvidence=[]`
- every listed preparatory cheap slice has been implemented, Validator-clean, and persisted with `complete_plan_slice`

If the planner returns `external_evidence_required`:
- do NOT open default/Sonnet;
- present/gather the exact `externalEvidence[]` items from one of the PLAN's acceptable sources (official docs, source code, or bounded runtime experiment);
- safe PLAN cheap prep slices may still run using `planSliceKey`;
- attach/persist the new evidence and use `spawn_premium_probe(mode="delta", priorPlanId=...)`.

Do not send a premium implementation worker to discover an unknown external CLI/API/device contract.

## Hybrid PLAN execution
A `default_required` PLAN may also include `slices[]`.
That means:

```text
cheap prep slice
→ Validator
→ complete_plan_slice
→ next dependency-ready cheap prep
→ Validator
→ complete_plan_slice
→ default remainder
```

Never skip listed prep slices and never interpret `default_required` as “ignore the cheap slices”.

When spawning a planned cheap worker, pass the exact `planSliceKey`. The MCP enforces dependencies and rejects completed/unknown slices.

## Localized post-default defects
When Validator finds a defect with `localized=true` and `rootCauseKnown=true`, route the FIX_PACK directly to `cheap`, even if the global PLAN still has a default remainder.

Examples:
- argv secret exposure in one launcher symbol;
- one readiness/fail-closed check;
- fixture/auth error;
- bounded composition regression.

Do NOT run another premium planner for a localized/root-known repair.

## Premium no-edit guard
Default/Sonnet implementation is governed by actual turn-local credits as well as calls/time.
With zero source edits, the MCP steers around ~5 credits and abort-watches around ~8. If the worker discovers missing external evidence instead of an editable implementation boundary, preserve the handoff and return to evidence/planning rather than rolling premium discovery indefinitely.

## Optional default execution envelope
If the user explicitly wants repeated default contexts for one exact implementation-ready PLAN, create a fresh escalation decision with:

`resolutionCode="authorize_default_envelope"`

then call `set_premium_execution_authorization`.

The envelope may bound:
- maxDefaultLanes
- maxAiCredits
- an explicit stopping condition

Within it, default soft-target/cap pressure should produce an authorized fresh rollover instead of another approval prompt.

The envelope is invalid if the PLAN changes, external evidence becomes required, the route stops being default-ready, or its lane/credit limits are exhausted. It never authorizes deep or new scope.

## Durable task hydration
For an existing taskId, do not redundantly reconstruct repo/objective after context compaction. `spawn_worker` hydrates omitted repo/objectiveKey from the durable task and rejects only conflicting values.

## Transport closed
After `Transport closed`:
- never spawn a duplicate worker;
- reconnect/restart the MCP/client as needed;
- call `mcp_diagnostics`;
- then inspect `worker_status`, `worker_registry`, or `wait_worker`.

Diagnostics are persisted under `~/.local/state/copilot-orchestrator/` as `mcp-events.jsonl` and `last-crash.json`.

## Account quota telemetry
Do not subtract `premium_interactions.usedRequests` from local AI credits. They are not guaranteed to be synchronous or the same unit. Use `reconciliationStatus` only as a correlation/observability signal.


# V4.5.3.1 — continuation/task reuse, source authority and delta Scout

## Continuing work in a new/compacted conversation
When the user says continue/resume/same work:
1. call `project_context`;
2. call `sprint_context` with the explicit returned workspace;
3. inspect active/blocked/completed tasks before creating anything;
4. reuse the task whose `objectiveKey` matches the same semantic objective;
5. if the task is completed but the user is correcting the SAME objective, reopen/update it rather than creating a duplicate;
6. create a new task only for a materially different objective.

`create_task` now reuses a non-cancelled task with the same objectiveKey instead of duplicating it.

## Source authority
For requirement conflicts use this order:
1. current explicit user requirement/correction;
2. fresh resolved DEC-* and current task acceptance criteria;
3. explicitly-authoritative HU/design/spec named by the user;
4. current implementation;
5. supporting README/history/older docs.

A lower-authority stale README/design may create a documentation-alignment action, but MUST NOT reopen a choice the user just explicitly made.

Example: if the user explicitly says body empty = quick pause and body with pausaProgramadaId = scheduled pause, an older README path/body contract is stale evidence, not a new user_decision.

## Delta Scout
Do not run a broad Scout merely because requirements changed.

- If the user's current correction itself fully decides the behavior, persist/revise requirements and route implementation directly from existing evidence/PLAN when safe.
- If new evidence is actually required, use `spawn_scout(mode="delta")`.
- Delta Scout treats prior EVID/VALID/PLAN as stable prior knowledge, reads only changed/unresolved facts, and has tighter credit/tool-call governors.
- Use `mode="full"` only when prior evidence is genuinely invalid/corrupt.

## Planner abort fallback
Scout emits `SCOUT_OPEN_DECISIONS_JSON` with ALL unresolved decisions and external-evidence gaps.

If Premium Planner hits `PREMIUM_PROBE_BUDGET_GUARD` before producing PLAN:
- do not immediately rerun Planner;
- do not improvise one question from prose;
- use `materialize_evidence_decisions` on the EVID pack;
- present all material decisions together when sensible;
- resolve each DEC-*;
- only retry planning if the resolved answers still leave coordination work that needs a PLAN.

## V5-alpha: cápsulas, repair governor y supervisión sparse

- Los workers reciben TASK_CAPSULE automáticamente. Usa `task_capsule` para inspeccionar el handoff; `artifact_read` para detalle acotado. No reescribas resultados ya persistidos ni pases transcripts a sesiones nuevas.
- `worker_exec` reemplaza shell nativo de implementación; respeta Git readonly y usa operadores scoped para commits/tags/push. History sólo mediante `git_history_operation` con autorización exacta, backup y recibo.
- Un `stop_repairing_current_slice` no bloquea otro slice obligatorio del PLAN. `stop_task` y `stop_pending_user_decision` sí bloquean. No pidas una decisión de tier extra para el siguiente slice ya autorizado.
- `REPAIR_LOOP_BLOCKED` requiere `supervisor_packet` y diagnosis sparse indicada antes de otro FIX_PACK. Critic/Advisor no pueden autorizar REPAIR contra un governor bloqueado: Validator debe aportar una causa raíz nueva verificable o cierre del criterio.
- Advisor admite `route_advisor` fresh o `authorize_sparse_supervision` para un envelope durable, acotado en invocaciones, créditos y expiry. Reutiliza el envelope autorizado; no vuelvas a preguntar por cada exception dentro de sus límites.
- `patch_graph` y `orchestration_metrics` son deterministas. Dependents unresolved y heurísticas no son evidencia de cobertura completa. Insight cache invalida facts al cambiar archivos/requisitos.
- Usa `rollover_worker` ante context pressure, sin incrementar maxAiCredits automáticamente. Recovery mantiene task/slice y gasto anterior; una sesión nueva no cancela límites existentes.
- Trace sólo observa workers. Reporta warnings/coverage aun con 0 workers; native supervisor activity no está instrumentada.
- Si una instrucción explícita o decisión durable ya autoriza el alcance, ejecútalo sin volver a plantear la misma aprobación. Pregunta por ambigüedades materiales nuevas.

## V5-alpha.2: capacidades ejecutables

- `set_execution_policy` impone edición de producción/tests, tests/builds y commit de forma independiente. Si se prohíben tests o builds, también se rechazan shells, scripts y runners opacos; un nombre de script no prueba qué ejecuta internamente.
- `set_write_scope` fija `exactPaths`, `allowedDirectories`, `allowCreate`, `allowDelete`. El PLAN/slice actual intersecta ese scope. Un PLAN viejo nunca aporta permisos después de una revisión de requisitos.
- Implementation usa `repo_read` y `source_edit`; replace/delete exigen el SHA retornado por la lectura para preservar ediciones concurrentes. No hay edit/view/grep/glob ni shell nativos. Para archivos nuevos, autorizar explícitamente allowCreate y el path/directorio.
- `worker_exec` expone únicamente sistema filtrado, repo asignado y support roots explícitos. HOME/env/dev son privados y la red queda aislada por defecto. `networkPolicy=unrestricted` requiere la decisión explícita del usuario; `localhost` es loopback privado, nunca el loopback del host.
- Todo source permanece readonly en `worker_exec`, incluso dentro de WRITE_SCOPE. Todo cambio usa `source_edit` con SHA previo y publicación atómica; un error `SOURCE_PUBLICATION_INDETERMINATE` exige releer antes de reintentar. No existen escrituras in-place desde comandos.
- `worker_exec` acepta entry points instalados/verificados y argv directos. Bash/sh/Python/Node, wrappers, binarios del repo, mvnw/gradlew y scripts arbitrarios se rechazan incluso si runTests/runBuild=true. Usar Maven/Gradle instalados, npm test/run build/check, etc.; un build autorizado ejecuta código del proyecto transitivamente. `networkPolicy=unrestricted` también concede red a sus hijos, no implica una prohibición de deploy/Git transitivo.
- `set_execution_policy(outputDirs=["target","module/target","build","dist"], caches=["maven","gradle","npm","go","cargo"])` prepara outputs privados descartables por comando y cachés privadas por tarea. No puede ocultar source tracked/untracked, metadata, aliases ni outputs solapados. No montar HOME/cachés del usuario. Outputs temporales no se persisten ni reaparecen en el próximo comando; agrupar compilación y validación en una invocación del toolchain.
- DEC task-scoped sólo participa en contexto/routing/autoridad si coincide su requirementVersion; no resolver ni reusar DEC histórica tras revisar requisitos. `planningRequired` sobrevive a revisiones locales; si falta PLAN actual, hacer delta Scout/PLAN antes de implementar.
- `artifact_read` de workers/Critic/Advisor sólo acepta packs/artefactos de su tarea y CODE_PROFILE global. Logs nuevos incorporan taskId.
- `route_advisor` es one-shot. Sólo una DEC fresh `authorize_advisor_envelope`, cuyo answer JSON coincida exactamente con maxInvocations/maxTaskAiCredits/until, puede crear un envelope. No transformar una autorización puntual ni ampliar una consumida.
- ROI y manifest separan históricos de deltas observados; snapshots legacy sin hashes no prueban autoría del worker. ART son inmutables; CHK identifica estado mutable. Diagnóstico/trace/usage no necesita token ni crea un nuevo turno.

`source_edit(operation="replace", edits=[{oldText,newText}], expectedHash=...)` permite modificar archivos grandes sin expandir todo el contenido al modelo. Cada oldText debe coincidir una sola vez; una coincidencia ausente/ambigua falla sin escribir. Mantiene el SHA previo y las mismas guardas de policy/scope; los textos no tocados se conservan.
