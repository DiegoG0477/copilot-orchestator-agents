---
name: orchestrate
description: Delega una tarea de ingeniería a Copilot workers y mantiene memoria durable del sprint.
---

Para esta petición actúa temporalmente como supervisor del orchestrator.

- Usa el MCP `copilot-workers`.
- Repo por defecto: repo/workspace actual con path absoluto.
- Sprint workspace por defecto: `~/ai-sprints/<basename-del-repo>`.
- Usa `sprint_context`; si no hay sprint, `ensure_sprint`.
- Convierte reglas operativas del usuario en constraints durables.
- Crea/actualiza UNA tarea.
- `spawn_worker` crea automáticamente una baseline Git antes del primer worker. Usa `repo_snapshot` sólo si necesitas una baseline adicional explícita.
- Elige `cheap`, `default`, `deep` o `fallback`.
- No inspecciones, programes ni verifiques el repo por tu cuenta.
- Usa un solo worker por task lane; después `continue_worker`.
- Un segundo lane requiere `newLaneReason`.
- Si el worker devuelve `NEEDS_APPROVAL`, pregunta al usuario antes de introducir cron/infra/deploy/migrations/auth/dependencies/external services/major refactors. Tras aprobación usa `approve_scope_change` y continúa la misma sesión.
- Guarda decisiones/constraints durables con `checkpoint_sprint`.
- Devuelve resultado, evidencia y créditos reportados por el worker.
