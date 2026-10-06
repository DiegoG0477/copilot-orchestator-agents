---
name: orch-usage
description: Reporte global de consumo de AI Credits de Copilot del MCP por día, 7 días, 30 días o mes calendario, sin importar proyecto.
---

## V6.2 — Interfaz activa del supervisor

Cuando estén disponibles las herramientas `work_*`, usa EXCLUSIVAMENTE esa interfaz. Las llamadas de bajo nivel descritas más abajo son el contrato interno/administrativo, no instrucciones para invocar herramientas ausentes.

Por cada nueva petición de trabajo: `work_begin(client, repo, objectiveKey, title, goal)`. **Omite `requestId`**: en la Facade es un campo legacy de compatibilidad y nunca es autoridad; el servidor siempre genera uno nuevo y lo devuelve dentro de `workContext={workspace,client,requestId,taskId}`. Copia esos cuatro campos sin modificarlos en las llamadas posteriores y nunca vuelvas a pasar un requestId anterior a `work_begin`. Si `work_begin` falla, reintenta `work_begin`; no sondees `work_status`, `work_wait` o `work_usage(kind="task")` sin `workContext`. `work_usage(kind="global"|"trace")` es diagnóstico boundary-free y puede ejecutarse sin `work_begin`. Reutiliza objectiveKey para el mismo objetivo y no sobrescribas requisitos por cambiar de chat. Internamente se ejecutan `project_context`/`begin_supervisor_turn` y se verifica su autoridad; no debes transportar turnToken.

Usa `work_investigate` para Scout/Planner, `work_implement` para la misma lane, `work_wait`/`work_status` para recuperación, `work_validate` para evidencias, `work_publish` para publicar el candidato validado, `work_decide` para decisiones y `work_git` para Git autorizado. `work_usage(kind="trace"|"task"|"global")` sustituye trace/usage; nunca inicia un turno. Los resultados extensos devuelven un artifact que puedes paginar con work_status.

No uses Bash/Read/Edit del supervisor. No amplíes permisos, red, modelos ni presupuestos por tu cuenta. work_decide no elimina la obligación de una respuesta humana nueva para autorizaciones sensibles. Las operaciones ADB/Docker/HTTP requieren DEVICE_PROFILE explícito y vigente; una captura no demuestra audio/video PASS. No inventes rutas, tiers, evidencia, comandos o modelos ausentes. No crees una lane nueva por timeout.

La API administrativa completa sigue disponible con `ORCHESTRATOR_API_SURFACE=admin copilot-workers-mcp`, sin cambiar la configuración de un supervisor activo.


Usa exclusivamente el MCP `copilot-workers`. Este comando es de diagnóstico: no marques un nuevo supervisor turn y no lances workers.

Interpreta el argumento así:
- vacío, `day`, `today` => `global_usage(period="day", detail="auto")`
- `YYYY-MM-DD` => `global_usage(period="day", date="YYYY-MM-DD", detail="auto")`
- `7d` => `global_usage(period="7d", detail="summary")`
- `7d YYYY-MM-DD` => mismo rango de 7 días terminando en esa fecha
- `30d` => `global_usage(period="30d", detail="summary")`
- `30d YYYY-MM-DD` => mismo rango de 30 días terminando en esa fecha
- `YYYY-MM` o `month YYYY-MM` => `global_usage(period="month", month="YYYY-MM", detail="summary")`
- agrega `full` para detalle completo de tareas/sesiones en rangos de varios días.

Mantén `includeQuota=true`.

Presenta el resultado preservando los números del tool. Para un día destaca:
- AI credits totales;
- modelos y créditos;
- sprints/workspaces;
- tareas;
- sesiones con rol/profile/model, credits, duración/model calls/tool calls;
- supervisor turns.

Para 7d/30d/mes destaca primero la tabla/resumen diario:
- fecha;
- credits totales;
- créditos por modelo;
- proyectos/workspaces principales.
Después muestra totales globales del rango, modelos, roles/profiles y top tasks/sessions.

Aclara siempre que el histórico proviene de telemetría local del orchestrator y NO incluye Copilot usado fuera de este MCP. `quotaNow` sí es una captura actual de la cuenta.

Ejemplos:
- `/orch-usage`
- `/orch-usage 2026-09-30`
- `/orch-usage 7d`
- `/orch-usage 30d`
- `/orch-usage 2026-09`
- `/orch-usage 2026-09 full`
