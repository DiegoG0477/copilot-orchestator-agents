# v0.2.1 logical model profiles

This patch adds profile-based routing while preserving explicit `model` support.

Global config path by default:

```text
~/.config/copilot-orchestrator/models.json
```

1. Call MCP tool `copilot_models` and copy the exact IDs returned by the SDK.
2. Copy `config/models.example.json` to the global config path and replace placeholders.
3. Call `validate_model_profiles`.
4. Use `spawn_worker(profile="default")`, `cheap`, `deep`, or `fallback`.

`maxAiCredits` remains at least 30 because the current SDK session limit requires that minimum.

Workers persist both `profile` and exact `model` in `workers.json`.
