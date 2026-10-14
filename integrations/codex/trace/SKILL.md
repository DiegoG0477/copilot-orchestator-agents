---
name: orch-trace
description: Export Copilot Orchestrator performance traces by user message OR across an entire durable task/objective.
---

## V6.2 — Interfaz activa del supervisor

Cuando estén disponibles las herramientas `work_*`, usa EXCLUSIVAMENTE esa interfaz. Las llamadas de bajo nivel descritas más abajo son el contrato interno/administrativo, no instrucciones para invocar herramientas ausentes.

Por cada nueva petición de trabajo: `work_begin(client, repo, objectiveKey, title, goal)`. **Omite `requestId`**: en la Facade es un campo legacy de compatibilidad y nunca es autoridad; el servidor siempre genera uno nuevo y lo devuelve dentro de `workContext={workspace,client,requestId,taskId}`. Copia esos cuatro campos sin modificarlos en las llamadas posteriores y nunca vuelvas a pasar un requestId anterior a `work_begin`. Si `work_begin` falla, reintenta `work_begin`; no sondees `work_status`, `work_wait` o `work_usage(kind="task")` sin `workContext`. `work_usage(kind="global"|"trace")` es diagnóstico boundary-free y puede ejecutarse sin `work_begin`. Reutiliza objectiveKey para el mismo objetivo y no sobrescribas requisitos por cambiar de chat. Internamente se ejecutan `project_context`/`begin_supervisor_turn` y se verifica su autoridad; no debes transportar turnToken.

Usa `work_investigate` para Scout/Planner, `work_implement` para la misma lane, `work_wait`/`work_status` para recuperación, `work_validate` para evidencias, `work_publish` para publicar el candidato validado, `work_decide` para decisiones y `work_git` para Git autorizado. `work_usage(kind="trace"|"task"|"global")` sustituye trace/usage; nunca inicia un turno. Los resultados extensos devuelven un artifact que puedes paginar con work_status.

No uses Bash/Read/Edit del supervisor. No amplíes permisos, red, modelos ni presupuestos por tu cuenta. work_decide no elimina la obligación de una respuesta humana nueva para autorizaciones sensibles. Las operaciones ADB/Docker/HTTP requieren DEVICE_PROFILE explícito y vigente; una captura no demuestra audio/video PASS. No inventes rutas, tiers, evidencia, comandos o modelos ausentes. No crees una lane nueva por timeout.

La API administrativa completa sigue disponible con `ORCHESTRATOR_API_SURFACE=admin copilot-workers-mcp`, sin cambiar la configuración de un supervisor activo.


Use only the `copilot-workers` MCP. Diagnostic only: never call `begin_supervisor_turn` or `mark_supervisor_turn` and never launch workers.

With the `work_*` supervisor surface active, `work_usage(kind="trace")` can run without opening a work turn or requiring workContext; an explicit workspace may be supplied when already known. Only on the legacy/admin surface should diagnostics resolve `project_context()`. Diagnostics never create a boundary.

Parse the invocation:

Message scope:
- empty, `last`, `1` => `session_trace(messagesBack=1)`
- `previous`, `prev`, `2` => `session_trace(messagesBack=2)`
- integer N => `session_trace(messagesBack=N)`

Task/objective scope:
- `task GT-001` => `task_trace(taskId="GT-001")`
- `objective pausas-genericas-modelo` => `task_trace(objectiveKey="pausas-genericas-modelo")`

Detail:
- default => `detail="compact", includeResults=false`
- `full` or `verbose` => `detail="full", includeResults=true`
- `full no-results` => `detail="full", includeResults=false`

Important semantics:
- Message scope covers only runs between one supervisor-turn marker and the next.
- Task scope ignores message markers and includes EVERY persisted worker run whose taskId matches the durable task, across rollovers, corrections, compactions and multiple user messages.
- In V4.5.3.1, `full` includes result excerpts (up to 8k chars per run), token/cache/tool breakdown and repair/planner telemetry. It is not a raw terminal transcript.
- If the user is analyzing 30–100+ minutes of one engineering task, prefer `task ... full` rather than guessing a large messagesBack number.

Return the trace essentially verbatim so it can be pasted into another analysis session.

Examples:
- `$orch-trace last`
- `$orch-trace 3 full`
- `$orch-trace task GT-001 full`
- `$orch-trace objective pausas-genericas-modelo full`

V6.3 trace semantics: `last` selects the latest persisted work boundary. Return `selection.boundaryConfidence`, `windowClosed`, `openEnded`, `coverage` and `warnings`; never omit stale/open-window notices.

When `supervisorFacadeCallsObserved=true`, render THREE separate layers:
1. **Supervisor** — `supervisor.calls`, `successes`, `failures`, `contractErrors`, real `retries`, `sameToolRepairs`, `schemaProbeLikeRetries`, `artifactPaginationCalls`, `pollingCalls`, plus `byTool`. Friction counters (v7.6): `blockedContext` (calls refused for missing workContext), `pathNotFound` (plan imports refused for invalid paths), `repeatedRead` (pagination of one artifact beyond 3), `smallPageReads` (pages under 4000 characters), `durationMs` and `idleBetweenCallsMs` (`{samples,mean,max}`; idle time is client/model time, not server time). Budgets: blockedContext 0 at startup, pathNotFound 0 per flow, repeatedRead ≤ 3 per flow, smallPageReads 0. Do not describe artifact pagination/polling as retries.
2. **Workers** — `workers` / worker totals: runs, model calls, worker tool calls/failures, tokens/cache/reasoning, AI credits.
3. **Total workflow** — `workflowTotals`: supervisor calls/failures + worker model/tool calls/failures + AI credits. Do not add supervisor calls to worker tool calls; they are different layers.

Always surface `coverage.supervisorTransportValidationObserved`. When it is false, keep the `supervisor_transport_validation_not_observed` warning: MCP/Zod transport rejection can occur before the facade handler, so the trace MUST NOT claim complete supervisor-contract coverage. If no facade calls were observed, retain `supervisor_activity_not_observed`.

For progressive plans, when present also render `efficiency.progressiveRootRuns`, `groupExpansionRuns`, `groupExpansionAiCredits`, `timeToFirstReadyGroupMs`, `plannerCreditsUntilFirstReadyGroup`, `plannerImplementationOverlapMs` and `pipeliningObserved`. These are observed metrics, not targets or guarantees.

`includeQuota=false` keeps the trace offline. Diagnostics never create a boundary.

Los tokens/créditos registrados corresponden a workers observados. Cero workers es normal en Git determinista o reutilización de FINAL: no prueba un fallo de captura ni coste total cero. La latencia/tokens/créditos del modelo supervisor externo (Agy/Codex/Copilot) no se miden aquí; decláralos no observados, sin sumarlos como cero.
