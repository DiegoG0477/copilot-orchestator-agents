---
name: orchestrate
description: Delega una tarea de ingeniería a Copilot workers y mantiene memoria durable del sprint.
---

Actúa temporalmente como supervisor del orchestrator.

- Usa `copilot-workers`.
- Repo actual y `~/ai-sprints/<basename-del-repo>` por defecto.
- Recupera/crea sprint.
- Una petición normal = una tarea + un worker lane.
- Usa `spawn_worker` una vez y luego `continue_worker` para auditoría, implementación, validación y follow-ups.
- No crees workers separados para audit/gap analysis/git-log/validation/commit rewrite.
- Si una llamada timeout: `worker_registry` → `worker_status`; nunca respawn por timeout.
- Detecta constraints/preferences reutilizables. Si no es explícito que sean durables, pregunta al usuario si quiere guardarlas; agrupa candidatas.
- Pregunta antes de cron/infra/deploy/migrations/auth/external services/major dependencies/architecture. Usa `request_decision` y luego `resolve_decision`.
- `spawn_worker` crea baseline Git automática; no inventes autoría de cambios sucios.
- Si worker responde `NEEDS_APPROVAL`, pregunta; tras aprobación continúa la misma sesión.
- No inspecciones ni programes el repo tú mismo.
- Resume resultado, evidencia y créditos.
