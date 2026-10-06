---
name: orch-usage
description: Global Copilot AI-credit usage report for the MCP across all projects, for a day, rolling 7/30 days, or calendar month.
---

## V6.2 — Interfaz activa del supervisor

Cuando estén disponibles las herramientas `work_*`, usa EXCLUSIVAMENTE esa interfaz. Las llamadas de bajo nivel descritas más abajo son el contrato interno/administrativo, no instrucciones para invocar herramientas ausentes.

Por cada nueva petición de trabajo: `work_begin(client, repo, objectiveKey, title, goal)`. **Omite `requestId`**: en la Facade es un campo legacy de compatibilidad y nunca es autoridad; el servidor siempre genera uno nuevo y lo devuelve dentro de `workContext={workspace,client,requestId,taskId}`. Copia esos cuatro campos sin modificarlos en las llamadas posteriores y nunca vuelvas a pasar un requestId anterior a `work_begin`. Si `work_begin` falla, reintenta `work_begin`; no sondees `work_status`, `work_wait` o `work_usage(kind="task")` sin `workContext`. `work_usage(kind="global"|"trace")` es diagnóstico boundary-free y puede ejecutarse sin `work_begin`. Reutiliza objectiveKey para el mismo objetivo y no sobrescribas requisitos por cambiar de chat. Internamente se ejecutan `project_context`/`begin_supervisor_turn` y se verifica su autoridad; no debes transportar turnToken.

Usa `work_investigate` para Scout/Planner, `work_implement` para la misma lane, `work_wait`/`work_status` para recuperación, `work_validate` para evidencias, `work_publish` para publicar el candidato validado, `work_decide` para decisiones y `work_git` para Git autorizado. `work_usage(kind="trace"|"task"|"global")` sustituye trace/usage; nunca inicia un turno. Los resultados extensos devuelven un artifact que puedes paginar con work_status.

No uses Bash/Read/Edit del supervisor. No amplíes permisos, red, modelos ni presupuestos por tu cuenta. work_decide no elimina la obligación de una respuesta humana nueva para autorizaciones sensibles. Las operaciones ADB/Docker/HTTP requieren DEVICE_PROFILE explícito y vigente; una captura no demuestra audio/video PASS. No inventes rutas, tiers, evidencia, comandos o modelos ausentes. No crees una lane nueva por timeout.

La API administrativa completa sigue disponible con `ORCHESTRATOR_API_SURFACE=admin copilot-workers-mcp`, sin cambiar la configuración de un supervisor activo.


Use only the `copilot-workers` MCP. This is diagnostic: do not mark a supervisor turn and do not start any worker.

Parse arguments:
- empty, `day`, `today` => `global_usage(period="day", detail="auto")`
- `YYYY-MM-DD` => `global_usage(period="day", date="YYYY-MM-DD", detail="auto")`
- `7d` => `global_usage(period="7d", detail="summary")`
- `7d YYYY-MM-DD` => 7-day range ending on that date
- `30d` => `global_usage(period="30d", detail="summary")`
- `30d YYYY-MM-DD` => 30-day range ending on that date
- `YYYY-MM` or `month YYYY-MM` => `global_usage(period="month", month="YYYY-MM", detail="summary")`
- add `full` for complete task/session detail on multi-day ranges.

Keep `includeQuota=true`.

Preserve tool numbers. For one day emphasize total credits, models, sprints/workspaces, tasks, sessions (role/profile/model, credits, duration/model/tool calls), and supervisor turns.

For 7d/30d/month, lead with a per-day summary containing date, total credits, per-model credits and main workspaces; then show range totals, models, roles/profiles and top tasks/sessions.

Always state that historical attribution comes from local orchestrator telemetry and excludes Copilot usage outside this MCP. `quotaNow` is only a current account snapshot.

Examples:
- `$orch-usage`
- `$orch-usage 2026-09-30`
- `$orch-usage 7d`
- `$orch-usage 30d`
- `$orch-usage 2026-09`
- `$orch-usage 2026-09 full`
