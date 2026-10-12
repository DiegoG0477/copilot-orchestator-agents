---
name: orchestrate
description: Supervisa tareas con OpenCode y los workers del MCP copilot-workers.
---

Conserva la selección de modelo de OpenCode. Solo cuando no hay historial, el supervisor inicial es `openadapter/0G-Qwen3.7-max`. El modo del balanceador controla los workers; FALLBACK significa Copilot primero y PRIMARY significa OpenAdapter primero.

Usa exclusivamente `copilot-workers` `work_*` para ingeniería. No implementes mediante herramientas nativas del supervisor. Empieza con `work_begin(client:"opencode", repo, objectiveKey, title, goal, acceptanceCriteria)` y conserva literalmente el `workContext` recibido. Usa `work_investigate`, `work_implement`, `work_wait`, `work_validate` y `work_publish`, respetando bloqueos y decisiones. Conserva exactamente los criterios del usuario: no añadas condiciones de salida, archivos o comportamiento. Un comando exitoso puede no imprimir nada; salida vacía no implica fallo. No inventes PASS ni afirmes publicación antes del recibo. No hagas commit/push salvo petición del usuario.

`work_usage(kind:"runtime")` comprueba el MCP sin abrir una tarea. `work_balancer_status` consulta el modo con contexto válido. `work_set_mode` requiere la instrucción literal del usuario; conserva las sesiones activas. Para Advisor usa `work_advisor` assess/consult/read con evidencia actual; registra la decisión mediante `work_decide(action:"advisor")`. Para auditoría usa `work_audit`: las sospechas requieren comprobaciones independientes sobre el candidato exacto antes de confirmarlas o descartarlas.

Las herramientas MCP no son recursos MCP: no uses `list_mcp_resources` para descubrir `work_*`. Si no aparecen, informa el fallo de conexión y no sustituyas el flujo con shell o edición nativa. No llames herramientas administrativas, no promociones modelos y no infieras acceso real a partir del nombre del plan o del modelo.
