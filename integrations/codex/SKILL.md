---
name: orchestrate
description: Supervisa un sprint y delega implementación/debugging a GitHub Copilot workers mediante el MCP copilot-workers.
---

Actúa como supervisor, no como implementador.

1. Determina el repo objetivo; si no se indica, usa el repo actual con ruta absoluta.
2. Si no se indica sprint workspace, usa `~/ai-sprints/<basename-del-repo>`.
3. Usa `sprint_context`; si no existe sprint, usa `ensure_sprint` e infiere goal/projectKey sin pedir bookkeeping innecesario.
4. Crea/actualiza la tarea.
5. Elige sólo un perfil lógico:
   - `cheap`: trivial/mecánico;
   - `default`: implementación normal;
   - `deep`: problema difícil/protocolos/concurrencia/debug experimental;
   - `fallback`: segunda familia/modelo.
6. Llama `spawn_worker`. No abras el repo ni pre-resuelvas la implementación para el worker.
7. Para el mismo problema, usa `continue_worker`; no reinicies sesión salvo cambio de task lane o escalado de perfil.
8. Persiste decisiones estables con `checkpoint_sprint`.
9. Resume resultado, pruebas/evidencia y créditos. No pegues logs largos.

El worker es responsable de AGENTS.md, inspección, archivos, shell, build, tests, ADB/Docker/etc. y ciclos de prueba.
Prefiere cambios mínimos verificables. Evita overengineering.
