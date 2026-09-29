# Durable sprint memory

The supervisor may remain open for a whole sprint, but continuity must not depend on one model context window.

## On-disk layout

```text
<control-workspace>/.orchestrator/
├── sprint.json
├── decisions.md
├── tasks.jsonl
├── tasks/
│   ├── ZB-001.json
│   ├── ZB-002.json
│   └── ...
├── workers.json
└── runs/
    ├── run-....json
    └── commands/
        └── cmd-.../
            ├── meta.json
            ├── stdout.log
            └── stderr.log
```

The control workspace can be something like:

```text
~/ai-sprints/zombiebox-mvp/
~/ai-sprints/work-sept-2026/
```

It does **not** have to be a source repository. This lets one sprint coordinate multiple microservice repos without polluting them with orchestration files.

## Canonical identity

`sprint.json` contains an orchestrator-generated id, for example:

```json
{
  "id": "SPR-20260928-4f12ab90",
  "projectKey": "ZB",
  "title": "Zombiebox MVP stabilization",
  "goal": "Stabilize playback/casting MVP and finish critical protocol flows",
  "currentFocus": "YouTube playback/audio",
  "active": ["ZB-004"],
  "blocked": ["ZB-006"],
  "completed": ["ZB-001", "ZB-002", "ZB-003"],
  "decisions": [
    "Prefer minimal protocol fixes over architectural refactors",
    "Workers own local reproduction and shell execution"
  ]
}
```

This id is more reliable than trying to depend on an Antigravity or Codex chat id. Standard MCP calls do not guarantee that a server can discover the host conversation id. If a client exposes one, `bind_supervisor` stores it as optional metadata.

## Conversation → durable state

The **supervisor model performs the inference** because it can see the conversation. The MCP server cannot magically read the host chat.

Example:

```text
User: "This sprint I want to finish AirPlay and avoid touching the playback abstraction."

Supervisor infers:
  goal/focus change
  durable decision

checkpoint_sprint({
  currentFocus: "AirPlay stabilization",
  decisionsToAdd: [
    "Do not modify playback abstraction without explicit escalation"
  ]
})
```

Do not checkpoint every sentence. Checkpoint information that a new supervisor conversation would need tomorrow.

## Context recovery

A fresh supervisor chat begins with:

```text
sprint_context()
```

which returns a deliberately compact context pack:

- sprint id/goal/current focus;
- recent stable decisions;
- active/planned tasks;
- blockers;
- recently completed task summaries;
- supervisor bindings.

The new conversation can continue without loading worker transcripts, logs or every previous tool call.

## Why this increases effective context

A worker can spend hundreds of thousands of tokens solving one task. The sprint supervisor should receive only the compressed result, often hundreds of tokens. Therefore the supervisor's context window is used for sprint-level state rather than implementation detail.

This does not increase the model's literal context-window size; it increases the amount of **useful sprint history** that fits in it.
