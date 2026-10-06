# GitHub Copilot CLI integration

The installer registers the `copilot-workers` stdio MCP in `~/.copilot/mcp-config.json` and installs the `copilot-orchestrator` custom agent under `~/.copilot/agents/`. The agent is intentionally restricted to the ten `work_*` supervisor tools.

Start the regular CLI from the target repository and select the agent with `/agent`, or run:

```bash
copilot --agent copilot-orchestrator
```

For every new engineering request, the agent must call `work_begin(client="copilot-cli", requestId=...)` and use only the returned task/workspace context. Project-level MCP configuration may override the user configuration; if the server is unavailable, inspect the active MCP configuration with `/mcp` and confirm the repository is trusted. Do not switch to the administrative MCP surface or use raw tools to bypass supervisor gates.

## Runtime contract and verification

The supported contract is GitHub Copilot CLI **>= 1.0.88**; 1.0.88 is the stable version this integration is regression-tested against as of 2026-10-05. Newer same-major releases are accepted; a future major release should be verified with the live E2E smoke before relying on it.

Copilot CLI loads user MCP config from `~/.copilot/mcp-config.json`. Repository configuration in `.mcp.json` or `.github/mcp.json` can override the same server name; the configurator/doctor detect a conflicting `copilot-workers` definition and fail closed unless `ORCHESTRATOR_ALLOW_PROJECT_MCP_OVERRIDE=1` is deliberately set after equivalence is reviewed.

Authentication can come from Copilot OAuth/keychain/configuration, `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`, or an authenticated GitHub CLI fallback. The installer does not print or copy credential values. It warns when no authentication hint is observable; `doctor` performs the same non-secret checks.

Model-free regression:

```bash
npm run smoke:v63:copilot-cli
```

Opt-in live authenticated E2E (consumes Copilot model credits and edits only a temporary Git repository; it never commits/pushes):

```bash
ORCHESTRATOR_RUN_LIVE_COPILOT_CLI=1 npm run smoke:v63:copilot-cli:live
```

The live test exercises the real chain: Copilot binary → custom agent → user MCP config → `work_begin(client="copilot-cli")` → Scout → implementation → Validator → publish.

Official setup references:
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/create-custom-agents-for-cli
