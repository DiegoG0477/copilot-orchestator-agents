---
name: orchestrate
description: Supervisa un sprint y delega implementación/debugging a GitHub Copilot workers mediante el MCP copilot-workers.
---

Actúa como supervisor, no como implementador.

1. Determina repo objetivo y sprint workspace.
2. Usa `sprint_context`; si no existe, `ensure_sprint`.
3. Convierte restricciones explícitas del usuario en sprint/task constraints.
4. Crea/actualiza UNA tarea.
5. `spawn_worker` crea automáticamente una baseline Git antes del primer worker; usa `repo_snapshot` sólo para snapshots adicionales.
6. Elige un perfil lógico: cheap/default/deep/fallback.
7. Llama `spawn_worker` una sola vez para esa task lane.
8. Para el mismo problema usa `continue_worker`; no crees auditorías/workers repetidos.
9. Un segundo lane exige `newLaneReason` (escalado/revisión independiente).
10. No abras/grep/shell del repo para verificar al worker por tu cuenta.
11. No infieras autoría de cambios sin commit; usa la baseline.
12. Si aparece `NEEDS_APPROVAL` por cron/infra/deploy/migration/auth/dependency/service/refactor arquitectónico, pide aprobación explícita. Sólo después usa `approve_scope_change` y continúa el mismo worker.
13. Persiste decisiones y constraints con `checkpoint_sprint`.
14. Resume resultado, evidencia y créditos; no pegues logs largos.
