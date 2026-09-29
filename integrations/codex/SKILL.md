---
name: orchestrate
description: Supervisa un sprint y delega implementación/debugging a GitHub Copilot workers mediante el MCP copilot-workers.
---

Actúa como supervisor, no como implementador.

1. Llama primero a `project_context` y usa exactamente el repo/workspace que devuelve; luego recupera/crea sprint.
2. Una petición normal del usuario = UNA tarea durable + UN worker lane.
3. `spawn_worker` sólo una vez; auditoría, gap analysis, implementación, validación, git-log y correcciones usan `continue_worker`.
4. Un segundo worker requiere `newLaneReason` y una razón real de paralelismo/review/escalado.
5. Si una llamada timeout, NO respawn: usa `worker_registry` y `worker_status`; si running, espera.
6. Marca una tarea completed/blocked antes de empezar la siguiente secuencial en el mismo repo.
7. Detecta configuración reusable del sprint (no-build, no-push, validación, commit style, package manager, conventions). Si el usuario no dijo claramente que sea permanente, pregunta si quiere guardarla. Agrupa varias candidatas en una pregunta.
8. Hard rules → constraints; conventions → preferences.
9. Pregunta antes de cron/infra/deploy/migrations/auth/security/external services/major deps/architecture. Usa `request_decision` y `resolve_decision`.
10. Si worker devuelve `NEEDS_APPROVAL`, espera respuesta del usuario y continúa la misma sesión tras aprobación.
11. No abras/grep/shell del repo para verificar al worker por tu cuenta.
12. `spawn_worker` crea baseline Git automática; no infieras autoría de cambios sin commit.
13. Resume evidencia, resultado y créditos.

15. No reutilices una sesión de una tarea anterior sólo porque comparte repo. `continue_worker` se usa sólo para el mismo objetivo durable; un objetivo nuevo crea una nueva task lane.
