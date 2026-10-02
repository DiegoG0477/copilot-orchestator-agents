---
name: orch-trace
description: Export Copilot Orchestrator performance traces by user message OR across an entire durable task/objective.
---

Use only the `copilot-workers` MCP. Diagnostic only: never call `begin_supervisor_turn` or `mark_supervisor_turn` and never launch workers.

Before ANY trace call, call `project_context()` and use its returned workspace explicitly. This is mandatory after compaction/restart so diagnostics never fall back to the orchestrator installation workspace. If message-scope trace returns zero markers from a different/unexpected workspace, call `project_context()` again and retry once with the repo-specific workspace; do not silently accept a context-* workspace when the selected project is a Git repo.

Parse the invocation:

Message scope:
- empty, `last`, `1` => `session_trace(messagesBack=1)`
- `previous`, `prev`, `2` => `session_trace(messagesBack=2)`
- integer N => `session_trace(messagesBack=N)`

Task/objective scope:
- `task GT-001` => `task_trace(taskId="GT-001")`
- `objective pausas-genericas-modelo` => `task_trace(objectiveKey="pausas-genericas-modelo")`

Detail:
- default => `detail="compact", includeResults=false`
- `full` or `verbose` => `detail="full", includeResults=true`
- `full no-results` => `detail="full", includeResults=false`

Important semantics:
- Message scope covers only runs between one supervisor-turn marker and the next.
- Task scope ignores message markers and includes EVERY persisted worker run whose taskId matches the durable task, across rollovers, corrections, compactions and multiple user messages.
- In V4.5.3.1, `full` includes result excerpts (up to 8k chars per run), token/cache/tool breakdown and repair/planner telemetry. It is not a raw terminal transcript.
- If the user is analyzing 30–100+ minutes of one engineering task, prefer `task ... full` rather than guessing a large messagesBack number.

Return the trace essentially verbatim so it can be pasted into another analysis session.

Examples:
- `$orch-trace last`
- `$orch-trace 3 full`
- `$orch-trace task GT-001 full`
- `$orch-trace objective pausas-genericas-modelo full`

V5 semantics: last selects the latest persisted work boundary. Return `selection.boundaryConfidence`, `windowClosed`, `openEnded`, `coverage` and `warnings`; never omit stale/open-window notices. Coverage is orchestrator-workers, supervisorNativeToolsObserved=false. Zero worker runs do not prove zero supervisor activity. `includeQuota=false` keeps the trace offline. Diagnostics never create a boundary.
