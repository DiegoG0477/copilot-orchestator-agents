# GitHub Copilot CLI integration

The installer registers the `copilot-workers` stdio MCP in `~/.copilot/mcp-config.json` and installs the `copilot-orchestrator` custom agent under `~/.copilot/agents/`. The agent is intentionally restricted to the ten `work_*` supervisor tools.

Start the regular CLI from the target repository and select the agent with `/agent`, or run:

```bash
copilot --agent copilot-orchestrator
```

For every new engineering request, the agent must call `work_begin(client="copilot-cli", requestId=...)` and use only the returned task/workspace context. Project-level MCP configuration may override the user configuration; if the server is unavailable, inspect the active MCP configuration with `/mcp` and confirm the repository is trusted. Do not switch to the administrative MCP surface or use raw tools to bypass supervisor gates.

Official setup references:
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/create-custom-agents-for-cli
