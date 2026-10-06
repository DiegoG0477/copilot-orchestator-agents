# GitHub Copilot CLI integration

Supported Copilot CLI contract: **>= 1.0.92**. The installer and `copilot-cli-orchestrator` launcher run a preflight before use. The preflight validates the binary version, an observable authentication source, and whether a project-level `.mcp.json` / `.github/mcp.json` shadows the user-level `copilot-workers` definition with an incompatible server.

The installer registers the `copilot-workers` stdio MCP in the active Copilot config directory (`COPILOT_HOME` when set, otherwise `~/.copilot/mcp-config.json`) and installs the `copilot-orchestrator` custom agent under `agents/`. The agent is intentionally restricted to the ten `work_*` supervisor tools.

Start from the target repository with:

```bash
copilot-cli-orchestrator
# or
copilot --agent copilot-orchestrator
```

Every engineering request starts with `work_begin(client="copilot-cli", requestId=...)`. The response returns `workContext` and a `next` contract. Copy all `workContext` fields unchanged and provide every operation-specific required field; do not issue invalid calls to discover schemas. `work_decide(action="request")` requires `parameters.category` and `parameters.question`; `action="resolve"` requires `parameters.decisionId` and `parameters.answer`.

## MCP precedence and trust

Copilot CLI loads project MCP configuration while walking from the current directory to the Git root. A closer project definition named `copilot-workers` overrides the user-level server. The launcher therefore fails closed on a conflicting definition instead of silently using the wrong MCP. Project-level MCP still depends on Copilot folder trust.

Inspect the effective server with:

```bash
copilot mcp get copilot-workers --json
```

## Authentication

The preflight accepts an observable supported credential source: BYOK configuration, `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`, stored Copilot login state, or authenticated GitHub CLI fallback. The installer also requires model-catalog discovery to succeed; it no longer completes an unusable profile-based installation after SDK authentication/catalog failure.

## Real E2E validation

Model-free CI continues to validate contracts. A separate live test exercises the real binary, custom agent, user MCP, supervisor facade, worker implementation, Validator and publication in a temporary Git repository:

```bash
ORCHESTRATOR_LIVE_COPILOT_E2E=1 npm run smoke:v63:copilot-cli:live
```

This test is intentionally opt-in because it performs authenticated real model calls (minimum session ceiling 30 AI credits). It never commits, pushes or creates a PR.

Official setup references:
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
- https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/create-custom-agents-for-cli
- https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference
- https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli
