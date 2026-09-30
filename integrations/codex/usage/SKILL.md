---
name: orch-usage
description: Global Copilot AI-credit usage report for the MCP across all projects, for a day, rolling 7/30 days, or calendar month.
---

Use only the `copilot-workers` MCP. This is diagnostic: do not mark a supervisor turn and do not start any worker.

Parse arguments:
- empty, `day`, `today` => `global_usage(period="day", detail="auto")`
- `YYYY-MM-DD` => `global_usage(period="day", date="YYYY-MM-DD", detail="auto")`
- `7d` => `global_usage(period="7d", detail="summary")`
- `7d YYYY-MM-DD` => 7-day range ending on that date
- `30d` => `global_usage(period="30d", detail="summary")`
- `30d YYYY-MM-DD` => 30-day range ending on that date
- `YYYY-MM` or `month YYYY-MM` => `global_usage(period="month", month="YYYY-MM", detail="summary")`
- add `full` for complete task/session detail on multi-day ranges.

Keep `includeQuota=true`.

Preserve tool numbers. For one day emphasize total credits, models, sprints/workspaces, tasks, sessions (role/profile/model, credits, duration/model/tool calls), and supervisor turns.

For 7d/30d/month, lead with a per-day summary containing date, total credits, per-model credits and main workspaces; then show range totals, models, roles/profiles and top tasks/sessions.

Always state that historical attribution comes from local orchestrator telemetry and excludes Copilot usage outside this MCP. `quotaNow` is only a current account snapshot.

Examples:
- `$orch-usage`
- `$orch-usage 2026-09-30`
- `$orch-usage 7d`
- `$orch-usage 30d`
- `$orch-usage 2026-09`
- `$orch-usage 2026-09 full`
