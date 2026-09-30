---
name: orch-trace
description: Export a compact Copilot Orchestrator performance trace from the last, previous, or Nth previous marked user work message.
---

Use only the `copilot-workers` MCP.

1. Call `project_context` to obtain the current workspace.
2. DO NOT call `mark_supervisor_turn`; this diagnostic request must not create a new work-message boundary.
3. Parse the invocation:
   - `last`, empty, or `1` => `messagesBack=1`
   - `previous`, `prev`, or `2` => `messagesBack=2`
   - integer N => `messagesBack=N`
4. Call `session_trace(workspace=..., messagesBack=N, detail="compact", includeResults=false)`.
5. Return the trace structure essentially verbatim so it can be pasted into another analysis session.
6. For "full"/"verbose", use `detail="full"`. Set `includeResults=true` only when the user explicitly asks for result excerpts.
7. Do not start workers, tests, or any AI-backed operation.

Examples:
- `$orch-trace last`
- `$orch-trace previous`
- `$orch-trace 3`
- `$orch-trace 2 full`
