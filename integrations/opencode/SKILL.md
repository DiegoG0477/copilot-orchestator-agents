---
name: orchestrate
description: Supervisa tareas con OpenCode y los workers del MCP copilot-workers.
---

Conserva la selección de modelo de OpenCode. Solo cuando no hay historial, el supervisor inicial es `openadapter/0G-Qwen3.7-max`. El modo del balanceador controla los workers; FALLBACK significa Copilot primero y PRIMARY significa OpenAdapter primero.

Usa exclusivamente `copilot-workers` `work_*` para ingeniería. No implementes mediante herramientas nativas del supervisor. Empieza con `work_begin(client:"opencode", repo, objectiveKey, title, goal, acceptanceCriteria)` y conserva literalmente el `workContext` recibido. Usa `work_investigate`, `work_implement`, `work_wait`, `work_validate` y `work_publish`, respetando bloqueos y decisiones. Conserva exactamente los criterios del usuario: no añadas condiciones de salida, archivos o comportamiento. Un comando exitoso puede no imprimir nada; salida vacía no implica fallo. No inventes PASS ni afirmes publicación antes del recibo. No hagas commit/push salvo petición del usuario.

`work_usage(kind:"runtime")` comprueba el MCP sin abrir una tarea. `work_balancer_status` consulta el modo con contexto válido. `work_set_mode` requiere la instrucción literal del usuario; conserva las sesiones activas. Para Advisor usa `work_advisor` assess/consult/read con evidencia actual; registra la decisión mediante `work_decide(action:"advisor")`. Para auditoría usa `work_audit`: las sospechas requieren comprobaciones independientes sobre el candidato exacto antes de confirmarlas o descartarlas.

Las herramientas MCP no son recursos MCP: no uses `list_mcp_resources` para descubrir `work_*`. Si no aparecen, informa el fallo de conexión y no sustituyas el flujo con shell o edición nativa. No llames herramientas administrativas, no promociones modelos y no infieras acceso real a partir del nombre del plan o del modelo.

Auditoría V7: la publicación ejecuta automáticamente el auditor si la barrera está activada. El auditor rutinario predeterminado es Grok4.7; el balanceador puede elegir una alternativa Go únicamente si está admitida para ese rol. Para seguridad crítica o arquitectura de alto impacto, declara `work_audit(action:"run", risk:"high")` antes de publicar: queda ligado a la versión del requisito y exige Sonnet5.5 en Copilot, sin sustitución Go. Una sospecha requiere evidencia ejecutada independiente antes de confirmarla; una auditoría incompleta no autoriza publicación. DEFAULT, DEEP, Planner y Advisor permanecen en Copilot/Sonnet.

Selección automática de auditor: `auditor_cheap` para una clasificación previa bounded/mechanical, hasta 3 archivos/150 líneas y comprobaciones ejecutadas sobre el candidato; `auditor_standard` para alcance desconocido, sensible o mayor; `auditor_hard` para riesgo alto. Son nombres de política, no modelos. `audit.tiers` configura los modelos Copilot actuales (Gemini/Grok/Sonnet). Gemini sigue candidato hasta admisión explícita y acotada, por lo que cheap sin modelo admitido ejecuta standard. El parámetro `tier` de `work_audit` solo puede subir el mínimo; `risk:high` siempre exige hard. Se guardan nivel requerido y ejecutado; un PASS antiguo sin nivel, de menor nivel o de otro candidato no se reutiliza. Subir de nivel no borra hallazgos pendientes. Hard nunca usa Go; las alternativas Go de rutina requieren admisión y las mismas restricciones de independencia y privacidad.

## Blocked states and worker stops

- `work_implement` may block with `reason=user_decision_required` (a Scout decision to answer) or `reason=advisor_decision_required` (record your own accept/reject with `work_decide(action="advisor")`). Neither is a failure; do not retry blindly.
- A worker stop with `NEEDS_DECISION` (`needsDecision`, requirement ambiguity) or `NEEDS_APPROVAL` (`needsApproval`, scope) leaves the task blocked with a pending DEC. Present the ambiguity and interpretations to the user, never choose one yourself, and resolve only after a NEW user message with `work_decide(action="resolve", parameters={decisionId, answer, resolutionCode, freshUserReply:true})`. Then continue the same task with `work_implement`.
