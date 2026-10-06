---
name: orch-trace
description: Export Copilot Orchestrator performance traces by user message OR across an entire durable task/objective.
---

## V6.2 — Interfaz activa del supervisor

Cuando estén disponibles las herramientas `work_*`, usa EXCLUSIVAMENTE esa interfaz. Las llamadas de bajo nivel descritas más abajo son el contrato interno/administrativo, no instrucciones para invocar herramientas ausentes.

Por cada nuevo mensaje: `work_begin(client, requestId, repo, objectiveKey, title, goal)`; conserva `workspace` y `taskId`. Repite el mismo requestId sólo para reintentar ese mensaje. Reutiliza objectiveKey para el mismo objetivo y no sobrescribas requisitos por cambiar de chat. Internamente se ejecutan `project_context`/`begin_supervisor_turn` y se verifica su autoridad; no debes transportar turnToken.

Usa `work_investigate` para Scout/Planner, `work_implement` para la misma lane, `work_wait`/`work_status` para recuperación, `work_validate` para evidencias, `work_publish` para publicar el candidato validado, `work_decide` para decisiones y `work_git` para Git autorizado. `work_usage(kind="trace"|"task"|"global")` sustituye trace/usage; nunca inicia un turno. Los resultados extensos devuelven un artifact que puedes paginar con work_status.

No uses Bash/Read/Edit del supervisor. No amplíes permisos, red, modelos ni presupuestos por tu cuenta. work_decide no elimina la obligación de una respuesta humana nueva para autorizaciones sensibles. Las operaciones ADB/Docker/HTTP requieren DEVICE_PROFILE explícito y vigente; una captura no demuestra audio/video PASS. No inventes rutas, tiers, evidencia, comandos o modelos ausentes. No crees una lane nueva por timeout.

La API administrativa completa sigue disponible con `ORCHESTRATOR_API_SURFACE=admin copilot-workers-mcp`, sin cambiar la configuración de un supervisor activo.


Use only the `copilot-workers` MCP. Diagnostic only: never call `begin_supervisor_turn` or `mark_supervisor_turn` and never launch workers.

Before ANY trace call, call `project_context()` and use its returned workspace explicitly. This is mandatory after compaction/restart so diagnostics never fall back to the orchestrator installation workspace. If message-scope trace returns zero markers from a different/unexpected workspace, call `project_context()` again and retry once with the repo-specific workspace; do not silently accept a context-* workspace when the selected project is a Git repo.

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

V6.3 trace semantics: last selects the latest persisted work boundary. Return `selection.boundaryConfidence`, `windowClosed`, `openEnded`, `coverage`, `supervisor`, `workers`, `workflow` and `warnings`; never omit stale/open-window notices. Coverage is `orchestrator-supervisor-workers`: persisted `work_*` facade calls are counted separately from worker model/tool telemetry. `supervisorNativeToolsObserved=false` still means native client actions outside the MCP facade are not instrumented. Do not report zero contract failures merely from worker tool failures; use `supervisor.contractErrors`. `includeQuota=false` keeps the trace offline. Diagnostics never create a boundary.
