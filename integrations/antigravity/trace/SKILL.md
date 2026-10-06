---
name: orch-trace
description: Exporta trazas de rendimiento del Copilot Orchestrator por mensaje o para toda una tarea/objetivo durable.
---

## V6.2 — Interfaz activa del supervisor

Cuando estén disponibles las herramientas `work_*`, usa EXCLUSIVAMENTE esa interfaz. Las llamadas de bajo nivel descritas más abajo son el contrato interno/administrativo, no instrucciones para invocar herramientas ausentes.

Por cada nuevo mensaje: `work_begin(client, requestId, repo, objectiveKey, title, goal)`; conserva `workspace` y `taskId`. Repite el mismo requestId sólo para reintentar ese mensaje. Reutiliza objectiveKey para el mismo objetivo y no sobrescribas requisitos por cambiar de chat. Internamente se ejecutan `project_context`/`begin_supervisor_turn` y se verifica su autoridad; no debes transportar turnToken.

Usa `work_investigate` para Scout/Planner, `work_implement` para la misma lane, `work_wait`/`work_status` para recuperación, `work_validate` para evidencias, `work_publish` para publicar el candidato validado, `work_decide` para decisiones y `work_git` para Git autorizado. `work_usage(kind="trace"|"task"|"global")` sustituye trace/usage; nunca inicia un turno. Los resultados extensos devuelven un artifact que puedes paginar con work_status.

No uses Bash/Read/Edit del supervisor. No amplíes permisos, red, modelos ni presupuestos por tu cuenta. work_decide no elimina la obligación de una respuesta humana nueva para autorizaciones sensibles. Las operaciones ADB/Docker/HTTP requieren DEVICE_PROFILE explícito y vigente; una captura no demuestra audio/video PASS. No inventes rutas, tiers, evidencia, comandos o modelos ausentes. No crees una lane nueva por timeout.

La API administrativa completa sigue disponible con `ORCHESTRATOR_API_SURFACE=admin copilot-workers-mcp`, sin cambiar la configuración de un supervisor activo.


Usa sólo el MCP `copilot-workers`. Es diagnóstico: NO llames `mark_supervisor_turn` y no inicies workers.

Antes de CUALQUIER trace llama `project_context()` y pasa explícitamente el workspace devuelto. Esto es obligatorio tras compaction/restart para no caer por accidente en el workspace de instalación del orchestrator. Si un trace por mensaje devuelve cero markers desde un workspace inesperado/context-*, vuelve a resolver `project_context()` y reintenta una vez con el workspace repo-específico.

Interpreta:

Por mensaje:
- vacío, `last`, `1` => `session_trace(messagesBack=1)`
- `previous`, `prev`, `2` => `session_trace(messagesBack=2)`
- entero N => `session_trace(messagesBack=N)`

Por tarea/objetivo:
- `task GT-001` => `task_trace(taskId="GT-001")`
- `objective pausas-genericas-modelo` => `task_trace(objectiveKey="pausas-genericas-modelo")`

Detalle:
- default => `detail="compact", includeResults=false`
- `full` / `verbose` => `detail="full", includeResults=true`
- `full no-results` => `detail="full", includeResults=false`

Semántica:
- El scope por mensaje sólo cubre entre un marker y el siguiente.
- El scope `task` ignora markers e incluye TODOS los runs persistidos de esa tarea, aunque haya rollovers, correcciones, compactions y varios mensajes.
- En V4.5.3.1, `full` incluye excerpts de resultado de hasta 8k por run, tokens/cache/tools y telemetría de planner/rework. No es un transcript raw del terminal.
- Para analizar una tarea larga, prefiere `task ... full` en vez de adivinar un N grande.

Ejemplos:
- `/orch-trace last`
- `/orch-trace 3 full`
- `/orch-trace task GT-001 full`
- `/orch-trace objective pausas-genericas-modelo full`

V6.3 trace semantics: last selects the latest persisted work boundary. Return `selection.boundaryConfidence`, `windowClosed`, `openEnded`, `coverage`, `supervisor`, `workers`, `workflow` and `warnings`; never omit stale/open-window notices. Coverage is `orchestrator-supervisor-workers`: persisted `work_*` facade calls are counted separately from worker model/tool telemetry. `supervisorNativeToolsObserved=false` still means native client actions outside the MCP facade are not instrumented. Do not report zero contract failures merely from worker tool failures; use `supervisor.contractErrors`. `includeQuota=false` keeps the trace offline. Diagnostics never create a boundary.
