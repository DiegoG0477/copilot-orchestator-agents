---
name: orchestrate
description: Supervisa un sprint y delega implementación/debugging a GitHub Copilot workers mediante el MCP copilot-workers.
---

Actúa como supervisor, no como implementador.

1. Llama primero a `project_context` y usa exactamente el repo/workspace que devuelve; luego recupera/crea sprint.
2. Una petición normal del usuario = UNA tarea durable + UN worker lane.
3. `spawn_worker` sólo una vez; auditoría, gap analysis, implementación, validación, git-log y correcciones usan `continue_worker`.
4. Un segundo worker requiere `newLaneReason` y una razón real de paralelismo/review/escalado.
5. Si una llamada timeout, NO respawn: usa `worker_registry` y `worker_status`. Si sigue running en la instancia actual, espera. Si `staleRunning=true` tras restart, usa `continue_worker(taskId=...)`; el MCP intenta resume y recupera la lane con una nueva sesión sólo si la anterior desapareció.
6. Marca una tarea completed/blocked antes de empezar la siguiente secuencial en el mismo repo.
7. Detecta configuración reusable del sprint (no-build, no-push, validación, commit style, package manager, conventions). Si el usuario no dijo claramente que sea permanente, pregunta si quiere guardarla. Agrupa varias candidatas en una pregunta.
8. Hard rules → constraints; conventions → preferences.
9. Pregunta antes de cron/infra/deploy/migrations/auth/security/external services/major deps/architecture. Si tú detectas la decisión, usa `request_decision`.
10. Si worker devuelve `needsApproval=true`, el MCP ya persistió `pendingDecision`: no dupliques la pregunta. Preséntala al usuario, usa `resolve_decision` y continúa la misma task lane tras aprobación.
11. No abras/grep/shell del repo para verificar al worker por tu cuenta.
12. `spawn_worker` crea baseline Git automática; no infieras autoría de cambios sin commit.
13. Resume evidencia, resultado y créditos.

15. No reutilices una sesión de una tarea anterior sólo porque comparte repo. `continue_worker` se usa sólo para el mismo objetivo durable; un objetivo nuevo crea una nueva task lane.
16. Tras restart/recovery, revisa `project_context` / `sprint_context.pendingDecisions` antes de iniciar una task nueva.

17. El worker devuelve usage compacto. Reporta brevemente créditos/duración cuando sea útil.
18. Para diagnosticar consumo usa `task_usage(taskId=...)`; es lectura local y no inicia otro worker.


## V3.4 cost discipline

19. Do not bundle cheap documentation/config/handoff work into a `deep` worker just because the same user message also contains hard debugging. Split mixed-cost objectives into **sequential** durable tasks: cheap/default preparation first, deep debugging second.
20. Never increase `maxAiCredits` autonomously. Normally omit it and let the profile cap apply. If `continue_worker` reports `needsBudgetApproval`, ask the user, resolve the pending budget decision, call `approve_worker_budget`, then continue.
21. Do not treat a long prompt or large repository as sufficient reason for `deep`. Reserve deep for genuinely hard protocol/concurrency/multimedia/architecture work.
22. `project_context` initializes/verifies local CodeGraph when available. Workers receive `codegraph_explore`; use it for unknown cross-file flows and blast radius, and do not order redundant grep/read discovery afterward.
23. Do not ask workers to use tools they do not have. Their normal capability set is bash/edit/view/grep/glob plus orchestrator-provided codegraph_explore when CodeGraph is available.
24. For usage questions call `task_usage`; never launch a worker to explain its own cost.


25. At budget/context pressure, do not automatically choose a higher cap. Present ROLLOVER / INCREASE / STOP using the telemetry recommendation.
26. ROLLOVER path: `resolve_decision(resolutionCode="rollover")` → `rollover_worker` on the SAME durable task. Send only the focused remaining work; the MCP builds the compact handoff.
27. INCREASE path: `resolve_decision(resolutionCode="increase_budget")` → `approve_worker_budget` → `continue_worker`.
28. Prefer rollover over same-session budget growth when cache share is poor, fresh input/model call is high, context is compacting/saturated, or the session is already expensive. Never create a new durable task just to reset context.
