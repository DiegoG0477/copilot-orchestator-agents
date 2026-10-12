---
name: orch-retro
description: Retrospective of a Copilot Orchestrator session: suggests environment improvements from traces, usage and incidents, ordered by severity.
---

## What it does

Read-only diagnosis of the agent environment. It reviews traces, usage and incidents already recorded and proposes environment changes: navigation, automatic checks, standards, steering files, tool economy and no-ops.

Use only the `copilot-workers` MCP. This is diagnostic: do NOT call `mark_supervisor_turn`, do NOT open work turns, do NOT start workers, do NOT edit files. Do not use the supervisor's Bash, Read or Edit tools.

## Allowed sources

- `work_usage(kind="global", parameters={period:"7d"})`: global usage by day, model and role.
- `work_usage(kind="trace", parameters={...})`: session traces with `warnings`, repeated validation fingerprints, `cacheReadShare` and per-tool failures.
- `work_usage(kind="incidents")`: recent incidents reported with `work_report_issue` (read-only, bounded).
- `work_usage(kind="runtime")`: runtime identity and tool names.
- `work_status(workspace, taskId)`: only when the user names a concrete task; requires `workContext`.

## Categories to review

1. **Navigation:** repeated reads, compactions, CodeGraph use when an index existed.
2. **Automatic checks:** repeated validation fingerprints, declared checks that never ran.
3. **Standards:** gaps in `CODE_PROFILE` or `AGENTS.md` that caused failures.
4. **Steering files:** size of `AGENTS.md` and the worker policy when they look truncated or ignored.
5. **Tool economy:** per-tool failures, low `cacheReadShare`, outlier durations.
6. **No-ops:** selected capabilities that did not change the result.

## Output format

A list ordered from highest to lowest severity (high, medium, low). Each suggestion includes:

- Category and observed symptom, with figures.
- Linkable evidence: `taskId`, `runId` or `incidentId`.
- The file that would change (for example `AGENTS.md`, `SUPERVISOR.md`, `install.sh`, or the affected capability).

If evidence is insufficient, say so and propose no change. An empty sample is a valid result: report that there is no data.

Attribution: inspired by `retro` in mattpocock/skills (MIT), commit `49dd158`.
