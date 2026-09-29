# Minimal demo conversation

Give the supervisor this after connecting the MCP server:

> We are testing the orchestrator on `/home/me/dev/small-service`. Create/reuse a sprint called "Orchestrator smoke test" with project key DEMO. Fix the existing failing test with the smallest correct change and validate it. Do not inspect the repo yourself; delegate implementation to one Copilot worker with a 30-credit cap. Persist the task/result in sprint memory.

Expected control-plane sequence:

```text
sprint_context
  ↓ absent
ensure_sprint
  ↓
create_task (optional; spawn_worker can create it)
  ↓
spawn_worker
  ↓
worker: inspect/edit/shell/test loop
  ↓
concise result
  ↓
update_task completed if accepted
  ↓
checkpoint_sprint if a durable decision/focus changed
```
