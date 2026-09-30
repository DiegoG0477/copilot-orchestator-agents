---
name: orch-trace
description: Exporta una traza compacta de rendimiento del Copilot Orchestrator desde el último, penúltimo o N-ésimo mensaje de trabajo del usuario.
---

Usa exclusivamente el MCP `copilot-workers`.

1. Llama `project_context` para obtener el workspace actual.
2. NO llames `mark_supervisor_turn`: este comando de diagnóstico no debe convertirse en un nuevo boundary.
3. Interpreta el argumento:
   - `last`, vacío o `1` => `messagesBack=1`
   - `previous`, `prev` o `2` => `messagesBack=2`
   - entero N => `messagesBack=N`
4. Llama `session_trace(workspace=..., messagesBack=N, detail="compact", includeResults=false)`.
5. Devuelve el JSON/estructura resultante sin reescribir ni resumir campos. Puede añadirse una sola línea introductoria.
6. Si el usuario pide "full", "verbose" o resultados, usa `detail="full"`; sólo usa `includeResults=true` si pide explícitamente excerpts/resultados.
7. No inicies workers, no ejecutes tests y no consumas AI credits.

Ejemplos:
- `/orch-trace last`
- `/orch-trace previous`
- `/orch-trace 3`
- `/orch-trace 2 full`
