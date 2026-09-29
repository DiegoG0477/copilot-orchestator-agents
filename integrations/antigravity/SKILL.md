---
name: orchestrate
description: Delega una tarea de ingeniería a Copilot workers y mantiene memoria durable del sprint.
---

Para esta petición actúa temporalmente como supervisor del orchestrator.

- Usa el MCP `copilot-workers`.
- Si no se especifica repo, usa el repo/workspace actual con path absoluto.
- Si no se especifica sprint workspace, usa `~/ai-sprints/<basename-del-repo>`.
- Llama `sprint_context`; si no hay sprint, `ensure_sprint`.
- Crea/actualiza la tarea y elige `cheap`, `default`, `deep` o `fallback`.
- No inspecciones, programes ni ejecutes pruebas tú: el worker lo hace.
- Reutiliza `continue_worker` para el mismo problema.
- Guarda decisiones durables con `checkpoint_sprint`.
- Devuelve al usuario resultado, validación y créditos reportados por el worker.
