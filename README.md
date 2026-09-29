# Copilot Orchestrator V3

A technology-agnostic MCP control plane for delegating coding work from a lightweight supervisor (Antigravity or Codex) to autonomous GitHub Copilot workers.

## Architecture

```text
You
 └─ Supervisor: Antigravity / Codex
      ├─ durable sprint memory (.orchestrator/)
      ├─ task routing: cheap/default/deep/fallback
      └─ MCP: copilot-workers
           └─ GitHub Copilot SDK
                └─ persistent worker session
                     ├─ AGENTS.md / repo instructions
                     ├─ read/edit/search
                     ├─ generic shell
                     └─ build/test/adb/docker/go/npm/maven/... as needed
```

The control plane never needs Java-, Next.js-, Go-, ADB-, or project-specific tools. The worker gets generic repository + shell access and discovers the stack itself.

## V3 changes

- Full one-shot installer for a second laptop.
- Compiles TypeScript to `dist/`; runtime no longer depends on `tsx`.
- Single-process MCP launcher: no child/grandchild wrapper can keep stdio open during Antigravity reload. Copilot SDK startup is lazy and SIGTERM exits immediately.
- Automatic model-profile discovery from the authenticated Copilot SDK:
  - `cheap` → Gemini 3.8 Flash when exposed by the SDK; otherwise MAI-Code-1.1-Flash / Haiku / Luna fallback
  - `default` → Claude Sonnet 5
  - `deep` → Claude Sonnet 5.5
  - `fallback` → GPT-5.6 Terra
- `copilot-orchestrator configure-models`, `doctor`, and `models` commands.
- Antigravity global MCP, supervisor agent, `/orchestrate` skill, and scoped MCP permission rule.
- Codex `orchestrator` profile, `$orchestrate` skill, and `codex-orchestrator` launcher.
- Persistent sprint state and worker sessions from V2.1 remain intact.

## Requirements

- Linux/macOS
- Node.js 22+
- npm
- Python 3
- GitHub Copilot subscription/account
- Optional supervisors:
  - Antigravity CLI (`agy`)
  - Codex CLI (`codex`)

## Install on a fresh laptop

Unzip and run:

```bash
cd copilot-orchestrator-v3
chmod +x install.sh
./install.sh
```

The installer writes the runtime to:

```text
~/.local/share/copilot-orchestrator-v3
```

and creates:

```text
~/.local/bin/copilot-workers-mcp
~/.local/bin/copilot-orchestrator
~/.local/bin/codex-orchestrator
```

If GitHub Copilot is not authenticated yet:

```bash
copilot
```

then run `/login`, exit Copilot, and execute:

```bash
copilot-orchestrator configure-models
copilot-orchestrator doctor
```

The installer does not need your model IDs hard-coded. It asks the Copilot SDK for the model IDs actually exposed to your account.

## Model profiles

Stored globally at:

```text
~/.config/copilot-orchestrator/models.json
```

The supervisor selects only a logical profile. It never needs to know the provider/model slug.

```text
cheap     trivial/mechanical work
          → Gemini 3.8 Flash when SDK-visible; otherwise a fast SDK-visible fallback

default   ordinary implementation
          → Claude Sonnet 5

deep      protocols, concurrency, hard debugging, delicate architecture
          → Claude Sonnet 5.5

fallback  independent second model family
          → GPT-5.6 Terra
```

Each session starts with a 30-credit safety cap. This is a ceiling, not a fixed charge.

## Antigravity

V3 configures:

```text
~/.gemini/config/mcp_config.json
~/.gemini/config/agents/copilot-orchestrator/agent.md
~/.gemini/antigravity-cli/skills/orchestrate/SKILL.md
~/.gemini/antigravity-cli/settings.json
```

After installation, fully close old `agy` sessions and start a new one in the target repo:

```bash
cd /path/to/repo
agy
```

Check:

```text
/mcp
```

For an entire sprint:

```text
/agents
```

select `copilot-orchestrator`.

For one delegated task while staying on the normal agent:

```text
/orchestrate Fix the refresh-token bug and validate the relevant tests.
```

### Antigravity exit status 143

Unix status `143` is `128 + SIGTERM(15)`. A stdio MCP host normally terminates its child on reload. Older V2 launchers used `exec tsx ...`, so Antigravity 1.2.x could report the normal SIGTERM shutdown as a reload failure.

V3 runs a small signal-aware launcher that forwards the signal to the MCP server and exits `0` after an expected stop. The installer also clears only Antigravity's generated cache for `copilot-workers` so the 14-tool schema is rediscovered.

If an old live session still owns the V2 process, fully exit `agy` and relaunch it after installation.

## Codex

The installer creates:

```text
~/.codex/orchestrator.config.toml
~/.codex/skills/orchestrate/SKILL.md
```

and removes only a legacy global `[mcp_servers.copilot-workers...]` block from `~/.codex/config.toml` if it exists. This gives a real toggle:

```bash
codex                 # normal Codex
codex-orchestrator    # Codex + copilot-workers MCP
```

Inside `codex-orchestrator`:

```text
/mcp
```

should show `copilot-workers` connected.

Use:

```text
$orchestrate
```

for explicit delegation instructions.

## Sprint memory

A sprint workspace is separate from the source repository. Example:

```text
~/ai-sprints/zombiebox/.orchestrator/
├── sprint.json
├── decisions.md
├── tasks.jsonl
├── tasks/
├── workers.json
└── runs/
```

The supervisor conversation is not the database. Stable goals, task state, decisions, worker session IDs and usage are persisted here. A new Antigravity/Codex conversation can call `sprint_context` and continue the sprint.

## Repo instructions

Copilot workers run with the source repo as their `workingDirectory`, so repository instructions such as `AGENTS.md` remain part of the worker environment. The supervisor does not have to duplicate those rules.

## Useful commands

```bash
copilot-orchestrator version
copilot-orchestrator models
copilot-orchestrator configure-models
copilot-orchestrator doctor
```

## Upgrade from V2/V2.1

Run the V3 `install.sh`. It:

- leaves `~/ai-sprints/*` untouched;
- updates `~/.local/bin/copilot-workers-mcp` to V3;
- reuses/refreshes `models.json`;
- replaces the orchestrator agent/skills;
- backs up changed config files under `~/.config/copilot-orchestrator/backups/<timestamp>/`;
- leaves the old V2 source directory in place, so rollback is possible.


## V3.0.1 model discovery note

Copilot surfaces can expose slightly different model catalogs. In particular, the interactive CLI may show a model that the Copilot SDK `models.list()` call does not expose. V3.0.1 therefore treats logical profiles as capability tiers, not hard dependencies on one model.

Default resolution order:

- `cheap`: Gemini 3.8 Flash → MAI-Code-1.1-Flash → Claude Haiku 4.5 → GPT-6 Luna → GPT-5.6 Luna
- `default`: Claude Sonnet 5 → Sonnet 5.5 → GPT-5.6 Terra → GPT-5.4 → GPT-5.3-Codex
- `deep`: Claude Sonnet 5.5 → Sonnet 5 → GPT-5.6 Terra → GPT-5.4
- `fallback`: GPT-5.6 Terra → GPT-5.4 → GPT-5.3-Codex → Grok 4.7

You can force exact SDK-visible IDs during configuration with `ORCHESTRATOR_CHEAP_MODEL`, `ORCHESTRATOR_DEFAULT_MODEL`, `ORCHESTRATOR_DEEP_MODEL`, and `ORCHESTRATOR_FALLBACK_MODEL`.


## Antigravity 1.2.x reload note (0.3.2)

Antigravity CLI may require a stdio MCP channel to close within roughly 100 ms when `/mcp` reloads. V3.2 therefore uses a **single Node process**, starts the Copilot SDK lazily only when a Copilot-backed tool is called, and exits synchronously on SIGTERM. If an older launcher is still stuck, fully exit `agy` and run:

```bash
copilot-orchestrator repair-antigravity
agy
```

Do not use `/mcp` from the old `agy` process after upgrading; start a fresh process.
