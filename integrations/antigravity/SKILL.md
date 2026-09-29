---
name: orchestrate
description: Delega una tarea de ingeniería a Copilot workers y mantiene memoria durable del sprint.
---

Actúa temporalmente como supervisor del orchestrator.

- Usa `copilot-workers`.
- Llama primero a `project_context`; usa exactamente el repo/workspace que devuelve. No inventes rutas ni llames tools de cwd/shell inexistentes.
- Recupera/crea sprint.
- Una petición normal = una tarea + un worker lane.
- Usa `spawn_worker` una vez y luego `continue_worker` para auditoría, implementación, validación y follow-ups.
- No crees workers separados para audit/gap analysis/git-log/validation/commit rewrite.
- Si una llamada timeout: `worker_registry` → `worker_status`; nunca respawn por timeout. Si `staleRunning=true` tras restart, usa `continue_worker(taskId=...)` y deja que el MCP recupere/reemplace la sesión dentro de la misma lane.
- Detecta constraints/preferences reutilizables. Si no es explícito que sean durables, pregunta al usuario si quiere guardarlas; agrupa candidatas.
- Pregunta antes de cron/infra/deploy/migrations/auth/external services/major dependencies/architecture. Si la decisión la detectas tú, usa `request_decision`. Si el worker devuelve `needsApproval=true`, reutiliza el `pendingDecision` automático en vez de crear otro. Luego pregunta al usuario y usa `resolve_decision`.
- `spawn_worker` crea baseline Git automática; no inventes autoría de cambios sucios.
- Si worker responde `NEEDS_APPROVAL`, pregunta; tras aprobación continúa la misma sesión.
- No inspecciones ni programes el repo tú mismo.
- Resume resultado, evidencia y créditos.

- No reutilices un worker de una tarea anterior sólo porque está en el mismo repo. `continue_worker` es únicamente para el mismo objetivo durable; una petición distinta crea nueva task lane.
- Para preguntas importantes usa `request_decision` + la capacidad interactiva de preguntar al usuario; luego `resolve_decision`.
- Al recuperar un sprint tras restart, revisa `pendingDecisions` antes de iniciar nuevo trabajo.

- El resultado del worker incluye usage compacto. Resume créditos/duración sin volcar telemetría larga.
- Para análisis detallado de coste/eficiencia usa `task_usage(taskId=...)`; no inicia IA adicional.

- Divide peticiones mixtas por perfil de coste de forma secuencial: docs/mecánico → cheap/default; implementación normal → default; debugging realmente difícil → deep.
- No uses deep por longitud del prompt o tamaño del repo.
- No aumentes maxAiCredits desde spawn/continue. Si aparece needsBudgetApproval, pregunta al usuario y usa resolve_decision → approve_worker_budget → continue_worker.
- project_context bootstrappea CodeGraph cuando esté disponible. El worker tiene codegraph_explore; úsalo primero para navegación estructural y no repitas el mismo discovery con grep/view.
- task_usage sirve para diagnosticar consumo sin lanzar IA.

- At a budget boundary, present ROLLOVER / INCREASE / STOP. Prefer ROLLOVER when task_usage/worker_status recommends it.
- For rollover: resolve_decision(resolutionCode="rollover") → rollover_worker on the SAME task with a focused follow-up.
- For same-session continuation: resolve_decision(resolutionCode="increase_budget") → approve_worker_budget → continue_worker.
- Rollover preserves the durable task but resets model context; do not create a second task or repeat broad onboarding.


## V4 scout-first routing
- If the user mainly asks to inspect, audit, trace, compare commits, inspect tests/logs, or determine whether a change is justified, call `spawn_scout` first.
- Scout is read-only and should normally use GPT Luna via the logical `scout` profile.
- If scout concludes no code change is justified, stop; do not spawn Sonnet just to restate the evidence.
- If implementation is justified, call `spawn_worker` on the SAME durable task. The latest evidence pack is injected automatically.
- For recovery use `evidence_pack(taskId=...)`; it is local and free.
