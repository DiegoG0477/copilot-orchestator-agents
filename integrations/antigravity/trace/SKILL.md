---
name: orch-trace
description: Exporta trazas de rendimiento del Copilot Orchestrator por mensaje o para toda una tarea/objetivo durable.
---

Usa sólo el MCP `copilot-workers`. Es diagnóstico: NO llames `mark_supervisor_turn` y no inicies workers.

Antes de CUALQUIER trace llama `project_context()` y pasa explícitamente el workspace devuelto. Esto es obligatorio tras compaction/restart para no caer por accidente en el workspace de instalación del orchestrator. Si un trace por mensaje devuelve cero markers desde un workspace inesperado/context-*, vuelve a resolver `project_context()` y reintenta una vez con el workspace repo-específico.

Interpreta:

Por mensaje:
- vacío, `last`, `1` => `session_trace(messagesBack=1)`
- `previous`, `prev`, `2` => `session_trace(messagesBack=2)`
- entero N => `session_trace(messagesBack=N)`

Por tarea/objetivo:
- `task GT-001` => `task_trace(taskId="GT-001")`
- `objective pausas-genericas-modelo` => `task_trace(objectiveKey="pausas-genericas-modelo")`

Detalle:
- default => `detail="compact", includeResults=false`
- `full` / `verbose` => `detail="full", includeResults=true`
- `full no-results` => `detail="full", includeResults=false`

Semántica:
- El scope por mensaje sólo cubre entre un marker y el siguiente.
- El scope `task` ignora markers e incluye TODOS los runs persistidos de esa tarea, aunque haya rollovers, correcciones, compactions y varios mensajes.
- En V4.5.3.1, `full` incluye excerpts de resultado de hasta 8k por run, tokens/cache/tools y telemetría de planner/rework. No es un transcript raw del terminal.
- Para analizar una tarea larga, prefiere `task ... full` en vez de adivinar un N grande.

Ejemplos:
- `/orch-trace last`
- `/orch-trace 3 full`
- `/orch-trace task GT-001 full`
- `/orch-trace objective pausas-genericas-modelo full`

V5 semantics: last selects the latest persisted work boundary. Return `selection.boundaryConfidence`, `windowClosed`, `openEnded`, `coverage` and `warnings`; never omit stale/open-window notices. Coverage is orchestrator-workers, supervisorNativeToolsObserved=false. Zero worker runs do not prove zero supervisor activity. `includeQuota=false` keeps the trace offline. Diagnostics never create a boundary.
