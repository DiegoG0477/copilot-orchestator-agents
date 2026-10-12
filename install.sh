#!/usr/bin/env bash
set -Eeuo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="${ORCH_HOME:-$HOME/.local/share/copilot-orchestrator-v4}"
SPRINTS_ROOT="${ORCHESTRATOR_SPRINTS_ROOT:-$HOME/ai-sprints}"
MODELS_CONFIG="${ORCHESTRATOR_MODELS_CONFIG:-$HOME/.config/copilot-orchestrator/models.json}"
DIAGNOSTICS_DIR="${ORCHESTRATOR_DIAGNOSTICS_DIR:-$HOME/.local/state/copilot-orchestrator/logs}"
export ORCHESTRATOR_DIAGNOSTICS_DIR="$DIAGNOSTICS_DIR"
mkdir -p "$DIAGNOSTICS_DIR"
BIN_DIR="${BIN_DIR:-$HOME/.local/bin}"
MCP_BIN="$BIN_DIR/copilot-workers-mcp"
ORCH_BIN="$BIN_DIR/copilot-orchestrator"
CODEX_BIN="$BIN_DIR/codex-orchestrator"
AGY_BIN="$BIN_DIR/agy-orchestrator"
COPILOT_CLI_BIN="$BIN_DIR/copilot-cli-orchestrator"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_ROOT="$HOME/.config/copilot-orchestrator/backups/$STAMP"
SOURCE_GIT_SHA="$(git -C "$SRC_DIR" rev-parse HEAD 2>/dev/null || printf unknown)"

log(){ printf '\033[1;36m==>\033[0m %s\n' "$*"; }
ok(){ printf '\033[1;32m[OK]\033[0m %s\n' "$*"; }
warn(){ printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
die(){ printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }
backup(){ local p="$1"; [[ -e "$p" ]] || return 0; local rel="${p#$HOME/}"; mkdir -p "$BACKUP_ROOT/$(dirname "$rel")"; cp -a "$p" "$BACKUP_ROOT/$rel"; }

command -v node >/dev/null || die "Node.js is required (22+)."
VERSION="$(node -p 'require(process.argv[1]).version' "$SRC_DIR/package.json")"
command -v npm >/dev/null || die "npm is required."
command -v python3 >/dev/null || die "python3 is required for safe config merging."
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
(( NODE_MAJOR >= 22 )) || die "Node 22+ required; found $(node -v)."
node "$SRC_DIR/scripts/antigravity-check.mjs" --source-only || die "Invalid supervisor agent; installation aborted before configuration changes."
export ORCHESTRATOR_MODELS_CONFIG="$MODELS_CONFIG"
ORCHESTRATOR_MODEL_PRESET="$(node "$SRC_DIR/scripts/select-model-preset.mjs" "$@")" || die "Model selection failed; installation aborted."
export ORCHESTRATOR_MODEL_PRESET
MODEL_PROBE_ARGS=()
MODEL_INTERACTIVE_ARGS=(--interactive)
for install_arg in "$@"; do
  if [[ "$install_arg" == "--probe-models" ]]; then MODEL_PROBE_ARGS=(--probe-missing); fi
  if [[ "$install_arg" == "--non-interactive" ]]; then MODEL_INTERACTIVE_ARGS=(); fi
done
mkdir -p "$BACKUP_ROOT" "$BIN_DIR" "$SPRINTS_ROOT" "$(dirname "$MODELS_CONFIG")"

node "$SRC_DIR/scripts/install-process-check.mjs" "$INSTALL_DIR" || die "Installation aborted before replacing code; existing sessions were preserved."

log "1/10 Installing Copilot Orchestrator $VERSION (MCP V7)"
if [[ "$SRC_DIR" != "$INSTALL_DIR" ]]; then
  mkdir -p "$INSTALL_DIR"
  tar -C "$SRC_DIR" --exclude='./node_modules' --exclude='./dist' --exclude='./.git' -cf - . | tar -C "$INSTALL_DIR" -xf -
fi
(
  cd "$INSTALL_DIR"
  if [[ -f package-lock.json ]]; then npm ci; else npm install; fi
  npm run build
  npm run check >/dev/null
)
SOURCE_CONTENT_SHA="$(node "$SRC_DIR/scripts/build-fingerprint.mjs" "$SRC_DIR")"
INSTALLED_CONTENT_SHA="$(node "$INSTALL_DIR/scripts/build-fingerprint.mjs" "$INSTALL_DIR")"
SOURCE_DIRTY="$(git -C "$SRC_DIR" status --porcelain --untracked-files=normal 2>/dev/null | wc -l | tr -d ' ')" || SOURCE_DIRTY=unknown
cat > "$INSTALL_DIR/BUILD_INFO" <<EOM
version=$VERSION
source_git_sha=$SOURCE_GIT_SHA
source_dirty_entries=$SOURCE_DIRTY
source_content_sha256=$SOURCE_CONTENT_SHA
installed_inputs_sha256=$INSTALLED_CONTENT_SHA
installed_at=$(date -Iseconds)
source_dir=$SRC_DIR
EOM
ok "Installed and compiled at $INSTALL_DIR"
ok "Build inputs SHA-256: $INSTALLED_CONTENT_SHA (Git $SOURCE_GIT_SHA; dirty entries=$SOURCE_DIRTY)"
if [[ "$SOURCE_CONTENT_SHA" != "$INSTALLED_CONTENT_SHA" ]]; then warn "Installed build inputs differ from source; the installation may contain files from an older release."; fi

node "$INSTALL_DIR/scripts/configure-openadapter.mjs" || warn "OpenAdapter setup failed; Copilot installation continues."

log "2/10 Installing stable launchers"
backup "$BIN_DIR/opencode-orchestrator"
cat > "$BIN_DIR/opencode-orchestrator" <<EOM
#!/usr/bin/env bash
set -Eeuo pipefail
exec node "$INSTALL_DIR/bin/opencode-orchestrator.mjs" "\$@"
EOM
chmod +x "$BIN_DIR/opencode-orchestrator"
backup "$MCP_BIN"; backup "$ORCH_BIN"; backup "$CODEX_BIN"; backup "$AGY_BIN"; backup "$COPILOT_CLI_BIN"
cat > "$MCP_BIN" <<EOM
#!/usr/bin/env bash
set -Eeuo pipefail
exec node "$INSTALL_DIR/bin/mcp-launcher.mjs"
EOM
cat > "$ORCH_BIN" <<EOM
#!/usr/bin/env bash
set -Eeuo pipefail
exec node "$INSTALL_DIR/bin/orchestrator-cli.mjs" "\$@"
EOM
cat > "$CODEX_BIN" <<'EOM'
#!/usr/bin/env bash
set -Eeuo pipefail
# Capture the user's launch directory once. Codex may recreate/restart MCP
# processes after compaction from a different cwd; the MCP must keep the
# original conversation/project root.
export ORCHESTRATOR_SESSION_CWD="${ORCHESTRATOR_SESSION_CWD:-$PWD}"
exec codex --profile orchestrator --dangerously-bypass-approvals-and-sandbox "$@"
EOM
cat > "$AGY_BIN" <<EOM
#!/usr/bin/env bash
set -Eeuo pipefail
export ORCHESTRATOR_SESSION_CWD="\${ORCHESTRATOR_SESSION_CWD:-\$PWD}"
BIN_DIR="$BIN_DIR" node "$INSTALL_DIR/scripts/antigravity-check.mjs" --installed
printf '%s\n' 'Copilot Orchestrator: agent=copilot-orchestrator permissions=skip' >&2
exec agy --agent copilot-orchestrator --dangerously-skip-permissions "\$@"
EOM
chmod +x "$MCP_BIN" "$ORCH_BIN" "$CODEX_BIN" "$AGY_BIN"
ok "Launchers: copilot-workers-mcp, copilot-orchestrator, codex-orchestrator (Full Access), agy-orchestrator, copilot-cli-orchestrator"
warn "codex-orchestrator and agy-orchestrator intentionally disable normal permission prompts. Use them only in repositories/environments you trust."

log "3/10 Copilot CLI prerequisite"
if ! command -v copilot >/dev/null; then
  warn "GitHub Copilot CLI is not installed. Trying npm install -g @github/copilot@latest ..."
  if npm install -g @github/copilot@latest; then ok "Copilot CLI installed"; else warn "Could not install it globally. Install manually, authenticate, then run: copilot-orchestrator configure-models"; fi
else
  ok "Copilot CLI found: $(command -v copilot)"
fi
ORCHESTRATOR_COPILOT_MCP_BIN="$MCP_BIN" ORCHESTRATOR_COPILOT_STRICT_AUTH=1 ORCHESTRATOR_SESSION_CWD="${ORCHESTRATOR_SESSION_CWD:-$PWD}" \
  node "$INSTALL_DIR/scripts/copilot-cli-preflight.mjs" --project "${ORCHESTRATOR_SESSION_CWD:-$PWD}" || die "Copilot CLI preflight failed. Upgrade/authenticate Copilot CLI or remove a conflicting project-level copilot-workers MCP definition."
ok "Copilot CLI version/auth/project MCP precedence verified"

if command -v codegraph >/dev/null; then
  ok "CodeGraph found: $(command -v codegraph)"
else
  warn "CodeGraph is optional but recommended for lower-token structural discovery. Install with: npm i -g @colbymchenry/codegraph"
fi

log "4/10 Discovering Copilot worker model IDs"
backup "$MODELS_CONFIG"
if ORCHESTRATOR_MODELS_CONFIG="$MODELS_CONFIG" node "$INSTALL_DIR/scripts/configure-models.mjs" "${MODEL_PROBE_ARGS[@]}" "${MODEL_INTERACTIVE_ARGS[@]}"; then
  ok "Model profiles configured"
else
  warn "No model IDs were synthesized. Any previous models configuration is preserved."
  die "Model configuration could not be verified; previous configuration was preserved. For omitted model IDs, rerun with --probe-models; see the reported cause above."
fi

log "5/10 Configuring Antigravity CLI"
AG_MCP="$HOME/.gemini/config/mcp_config.json"
AG_AGENT="$HOME/.gemini/config/agents/copilot-orchestrator/agent.md"
AG_SKILL="$HOME/.gemini/antigravity-cli/skills/orchestrate/SKILL.md"
AG_TRACE_SKILL="$HOME/.gemini/antigravity-cli/skills/orch-trace/SKILL.md"
AG_USAGE_SKILL="$HOME/.gemini/antigravity-cli/skills/orch-usage/SKILL.md"
AG_SETTINGS="$HOME/.gemini/antigravity-cli/settings.json"
mkdir -p "$(dirname "$AG_MCP")" "$(dirname "$AG_AGENT")" "$(dirname "$AG_SKILL")" "$(dirname "$AG_TRACE_SKILL")" "$(dirname "$AG_USAGE_SKILL")" "$(dirname "$AG_SETTINGS")" "$DIAGNOSTICS_DIR"
backup "$AG_MCP"; backup "$AG_AGENT"; backup "$AG_SKILL"; backup "$AG_TRACE_SKILL"; backup "$AG_USAGE_SKILL"; backup "$AG_SETTINGS"
python3 - "$AG_MCP" "$MCP_BIN" "$SPRINTS_ROOT" "$MODELS_CONFIG" "$DIAGNOSTICS_DIR" <<'PY'
import json, os, sys
p, command, sprints_root, models, diagnostics_dir = sys.argv[1:]
try:
    if not os.path.exists(p) or os.path.getsize(p) == 0:
        data={}
    else:
        data=json.load(open(p,encoding='utf-8'))
except Exception as e:
    raise SystemExit(f"Invalid non-empty Antigravity mcp_config.json; not modified: {e}")
server=data.setdefault('mcpServers', {}).setdefault('copilot-workers', {})
server.update({
  'command':command,
  'args':[],
  'env':{
    'ORCHESTRATOR_AUTO_WORKSPACE':'1',
    'ORCHESTRATOR_API_SURFACE':'supervisor',
    'ORCHESTRATOR_PLANNER_GOVERNOR':'adaptive',
    'ORCHESTRATOR_SPRINTS_ROOT':sprints_root,
    'ORCHESTRATOR_MODELS_CONFIG':models,
    'ORCHESTRATOR_DIAGNOSTICS_DIR': diagnostics_dir,
    'ORCHESTRATOR_CODEGRAPH':'auto',
    'ORCHESTRATOR_CODEGRAPH_MAX_OUTPUT_CHARS':'24000',
    'ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS':'3600000',
    'ORCHESTRATOR_BUDGET_RESERVE_CREDITS':'2',
    'ORCHESTRATOR_CODE_PROFILE_TARGET_AI_CREDITS':'6',
    'ORCHESTRATOR_PREMIUM_PROBE_TARGET_AI_CREDITS':'5',
    'ORCHESTRATOR_PREMIUM_PROBE_ABORT_AI_CREDITS':'6',
    'ORCHESTRATOR_PREMIUM_PROBE_WARN_CALLS':'3',
    'ORCHESTRATOR_PREMIUM_PROBE_ABORT_CALLS':'5',
    'ORCHESTRATOR_COORDINATION_PLANNER_THRESHOLD':'5',
    'ORCHESTRATOR_SCOUT_DELTA_TARGET_AI_CREDITS':'2',
    'ORCHESTRATOR_SCOUT_DELTA_ABORT_AI_CREDITS':'4',
    'ORCHESTRATOR_SCOUT_DELTA_WARN_TOOL_CALLS':'15',
    'ORCHESTRATOR_SCOUT_DELTA_ABORT_TOOL_CALLS':'25',
    'ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_AI_CREDITS':'5',
    'ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_AI_CREDITS':'8',
    'ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_CALLS':'3',
    'ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_CALLS':'5',
    'ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_MS':'20000',
    'ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_MS':'55000',
    'ORCHESTRATOR_CHEAP_TURN_WARN_CALLS':'16',
    'ORCHESTRATOR_CHEAP_TURN_ABORT_CALLS':'28',
    'ORCHESTRATOR_CHEAP_TURN_WARN_MS':'60000',
    'ORCHESTRATOR_CHEAP_TURN_ABORT_MS':'150000',
    'ORCHESTRATOR_CHEAP_TURN_ABORT_CONTEXT_PCT':'78',
    'ORCHESTRATOR_CHEAP_TURN_COMPACTION_ABORT_CALLS':'22',
    'ORCHESTRATOR_CHEAP_TURN_WARN_TOOL_CALLS':'35',
    'ORCHESTRATOR_CHEAP_TURN_ABORT_TOOL_CALLS':'60'
  },
  'disabled':False
})
server.get('env', {}).pop('ORCHESTRATOR_WORKSPACE', None)
os.makedirs(os.path.dirname(p),exist_ok=True)
json.dump(data,open(p,'w',encoding='utf-8'),indent=2,ensure_ascii=False); open(p,'a').write('\n')
PY
cp "$INSTALL_DIR/integrations/antigravity/agent.md" "$AG_AGENT"
cp "$INSTALL_DIR/integrations/antigravity/SKILL.md" "$AG_SKILL"
cp "$INSTALL_DIR/integrations/antigravity/trace/SKILL.md" "$AG_TRACE_SKILL"
cp "$INSTALL_DIR/integrations/antigravity/usage/SKILL.md" "$AG_USAGE_SKILL"
for feature in openadapter advisor retro; do
  feature_dir="$HOME/.gemini/antigravity-cli/skills/orch-$feature"
  mkdir -p "$feature_dir"
  backup "$feature_dir/SKILL.md"
  cp "$INSTALL_DIR/integrations/antigravity/$feature/SKILL.md" "$feature_dir/SKILL.md"
done
python3 - "$AG_SETTINGS" <<'PY'
import json, os, sys
p=sys.argv[1]
try:
    data={} if (not os.path.exists(p) or os.path.getsize(p) == 0) else json.load(open(p,encoding='utf-8'))
except Exception as e: raise SystemExit(f"Invalid non-empty Antigravity settings.json; not modified: {e}")
perms=data.setdefault('permissions',{})
allow=perms.setdefault('allow',[])
rule='mcp(copilot-workers/*)'
if rule not in allow: allow.append(rule)
os.makedirs(os.path.dirname(p),exist_ok=True)
with open(p,'w',encoding='utf-8') as f: json.dump(data,f,indent=2,ensure_ascii=False); f.write('\n')
if 'mcp(*)' in perms.get('ask',[]):
    print('WARNING: settings contains ask rule mcp(*); Ask has precedence over Allow, so MCP may still prompt.', file=sys.stderr)
PY
# Generated MCP schemas are only a cache; delete this server's old cache so the current server schema is rediscovered.
rm -rf "$HOME/.gemini/antigravity-cli/mcp/copilot-workers" 2>/dev/null || true
BIN_DIR="$BIN_DIR" node "$INSTALL_DIR/scripts/antigravity-check.mjs" --installed --discover || die "Antigravity verification failed; do not use the supervisor until doctor passes."
ok "Antigravity files and control-plane configuration verified; TUI active-agent selection is checked in /agents."

log "6/10 Configuring Codex profile-only mode"
CODEX_HOME_DIR="${CODEX_HOME:-$HOME/.codex}"
CODEX_MAIN="$CODEX_HOME_DIR/config.toml"
CODEX_PROFILE="$CODEX_HOME_DIR/orchestrator.config.toml"
CODEX_SKILL="$CODEX_HOME_DIR/skills/orchestrate/SKILL.md"
CODEX_TRACE_SKILL="$CODEX_HOME_DIR/skills/orch-trace/SKILL.md"
CODEX_USAGE_SKILL="$CODEX_HOME_DIR/skills/orch-usage/SKILL.md"
mkdir -p "$(dirname "$CODEX_PROFILE")" "$(dirname "$CODEX_SKILL")" "$(dirname "$CODEX_TRACE_SKILL")" "$(dirname "$CODEX_USAGE_SKILL")"
backup "$CODEX_MAIN"; backup "$CODEX_PROFILE"; backup "$CODEX_SKILL"; backup "$CODEX_TRACE_SKILL"; backup "$CODEX_USAGE_SKILL"
# Remove only a legacy global copilot-workers definition so `codex` is normal and
# `codex-orchestrator` is the explicit toggle.
if [[ -f "$CODEX_MAIN" ]]; then
python3 - "$CODEX_MAIN" <<'PY'
import re,sys
p=sys.argv[1]; lines=open(p,encoding='utf-8').read().splitlines(keepends=True)
out=[]; skip=False; section_re=re.compile(r'^\s*\[([^]]+)\]\s*(?:#.*)?$')
for line in lines:
    m=section_re.match(line.rstrip('\n'))
    if m:
        sec=m.group(1).strip(); skip=(sec=='mcp_servers.copilot-workers' or sec.startswith('mcp_servers.copilot-workers.'))
        if skip: continue
    if not skip: out.append(line)
open(p,'w',encoding='utf-8').writelines(out)
PY
fi
cat > "$CODEX_PROFILE" <<EOM
[mcp_servers.copilot-workers]
command = "$MCP_BIN"
cwd = "$INSTALL_DIR"
env_vars = ["ORCHESTRATOR_SESSION_CWD", "ORCHESTRATOR_FAULT_INJECTION", "ORCHESTRATOR_PLAN_DRAFT_FAULT", "ORCHESTRATOR_BALANCER_DIR", "ORCHESTRATOR_BENCHMARK", "ORCHESTRATOR_BENCHMARK_NEXT_BUILDS"]
enabled = true
startup_timeout_sec = 20
tool_timeout_sec = 21600

[mcp_servers.copilot-workers.env]
ORCHESTRATOR_AUTO_WORKSPACE = "1"
ORCHESTRATOR_API_SURFACE = "supervisor"
ORCHESTRATOR_PLANNER_GOVERNOR = "adaptive"
ORCHESTRATOR_SPRINTS_ROOT = "$SPRINTS_ROOT"
ORCHESTRATOR_MODELS_CONFIG = "$MODELS_CONFIG"
ORCHESTRATOR_DIAGNOSTICS_DIR = "$DIAGNOSTICS_DIR"
ORCHESTRATOR_CODEGRAPH = "auto"
ORCHESTRATOR_CODEGRAPH_MAX_OUTPUT_CHARS = "24000"
ORCHESTRATOR_WORKER_TURN_TIMEOUT_MS = "3600000"
ORCHESTRATOR_BUDGET_RESERVE_CREDITS = "2"
ORCHESTRATOR_CODE_PROFILE_TARGET_AI_CREDITS = "6"
ORCHESTRATOR_PREMIUM_PROBE_TARGET_AI_CREDITS = "5"
ORCHESTRATOR_PREMIUM_PROBE_ABORT_AI_CREDITS = "6"
ORCHESTRATOR_PREMIUM_PROBE_WARN_CALLS = "3"
ORCHESTRATOR_PREMIUM_PROBE_ABORT_CALLS = "5"
ORCHESTRATOR_COORDINATION_PLANNER_THRESHOLD = "5"
ORCHESTRATOR_SCOUT_DELTA_TARGET_AI_CREDITS = "2"
ORCHESTRATOR_SCOUT_DELTA_ABORT_AI_CREDITS = "4"
ORCHESTRATOR_SCOUT_DELTA_WARN_TOOL_CALLS = "15"
ORCHESTRATOR_SCOUT_DELTA_ABORT_TOOL_CALLS = "25"
ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_AI_CREDITS = "5"
ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_AI_CREDITS = "8"
ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_CALLS = "3"
ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_CALLS = "5"
ORCHESTRATOR_EXPENSIVE_NO_EDIT_WARN_MS = "20000"
ORCHESTRATOR_EXPENSIVE_NO_EDIT_ABORT_MS = "55000"
ORCHESTRATOR_CHEAP_TURN_WARN_CALLS = "16"
ORCHESTRATOR_CHEAP_TURN_ABORT_CALLS = "28"
ORCHESTRATOR_CHEAP_TURN_WARN_MS = "60000"
ORCHESTRATOR_CHEAP_TURN_ABORT_MS = "150000"
ORCHESTRATOR_CHEAP_TURN_ABORT_CONTEXT_PCT = "78"
ORCHESTRATOR_CHEAP_TURN_COMPACTION_ABORT_CALLS = "22"
ORCHESTRATOR_CHEAP_TURN_WARN_TOOL_CALLS = "35"
ORCHESTRATOR_CHEAP_TURN_ABORT_TOOL_CALLS = "60"
EOM
python3 - "$CODEX_PROFILE" <<'PY'
import re, sys
p=sys.argv[1]
lines=open(p,encoding='utf-8').read().splitlines()
section=None
seen={}
for n,line in enumerate(lines,1):
    m=re.match(r'^\s*\[([^]]+)\]\s*(?:#.*)?$', line)
    if m:
        section=m.group(1).strip()
        seen.setdefault(section,set())
        continue
    m=re.match(r'^\s*([A-Za-z0-9_.-]+)\s*=', line)
    if not m or section is None:
        continue
    key=m.group(1)
    bucket=seen.setdefault(section,set())
    if key in bucket:
        raise SystemExit(f"Duplicate TOML key in [{section}] at line {n}: {key}")
    bucket.add(key)
required='mcp_servers.copilot-workers.env'
if required not in seen:
    raise SystemExit(f"Missing TOML section [{required}]")
print(f"Validated generated TOML keys: {p}")
PY
cp "$INSTALL_DIR/integrations/codex/SKILL.md" "$CODEX_SKILL"
cp "$INSTALL_DIR/integrations/codex/trace/SKILL.md" "$CODEX_TRACE_SKILL"
cp "$INSTALL_DIR/integrations/codex/usage/SKILL.md" "$CODEX_USAGE_SKILL"
mkdir -p "$HOME/.config/opencode/skills/orchestrate"
backup "$HOME/.config/opencode/skills/orchestrate/SKILL.md"
cp "$INSTALL_DIR/integrations/opencode/SKILL.md" "$HOME/.config/opencode/skills/orchestrate/SKILL.md"
for feature in openadapter advisor retro; do
  feature_dir="$CODEX_HOME_DIR/skills/orch-$feature"
  mkdir -p "$feature_dir"
  backup "$feature_dir/SKILL.md"
  cp "$INSTALL_DIR/integrations/codex/$feature/SKILL.md" "$feature_dir/SKILL.md"
  opencode_feature_dir="$HOME/.config/opencode/skills/orch-$feature"
  mkdir -p "$opencode_feature_dir"
  backup "$opencode_feature_dir/SKILL.md"
  cp "$INSTALL_DIR/integrations/opencode/$feature/SKILL.md" "$opencode_feature_dir/SKILL.md"
done
ok "Codex profile + \$orchestrate + \$orch-trace + \$orch-usage + \$orch-retro skills configured"

log "7/10 Configuring legacy GitHub Copilot CLI supervisor compatibility"
warn "Copilot CLI as supervisor is deprecated; prefer agy-orchestrator or codex-orchestrator. Copilot SDK workers remain supported."
COPILOT_HOME_DIR="${ORCHESTRATOR_COPILOT_HOME:-${COPILOT_HOME:-$HOME/.copilot}}"
COPILOT_MCP_CONFIG="$COPILOT_HOME_DIR/mcp-config.json"
COPILOT_AGENT="$COPILOT_HOME_DIR/agents/copilot-orchestrator.agent.md"
backup "$COPILOT_MCP_CONFIG"; backup "$COPILOT_AGENT"; backup "$COPILOT_CLI_BIN"
cat > "$COPILOT_CLI_BIN" <<EOM
#!/usr/bin/env bash
set -Eeuo pipefail
export ORCHESTRATOR_SESSION_CWD
ORCHESTRATOR_SESSION_CWD="\$(node "$INSTALL_DIR/scripts/copilot-cli-cwd.mjs" "\$@")"
export COPILOT_HOME="\${COPILOT_HOME:-$COPILOT_HOME_DIR}"
export ORCHESTRATOR_COPILOT_MCP_BIN="$MCP_BIN"
ORCHESTRATOR_COPILOT_STRICT_AUTH=1 node "$INSTALL_DIR/scripts/copilot-cli-preflight.mjs" --project "\$ORCHESTRATOR_SESSION_CWD"
exec copilot --agent copilot-orchestrator "\$@"
EOM
chmod +x "$COPILOT_CLI_BIN"
ORCHESTRATOR_COPILOT_HOME="$COPILOT_HOME_DIR" \
ORCHESTRATOR_COPILOT_MCP_BIN="$MCP_BIN" \
ORCHESTRATOR_SPRINTS_ROOT="$SPRINTS_ROOT" \
ORCHESTRATOR_MODELS_CONFIG="$MODELS_CONFIG" \
ORCHESTRATOR_SESSION_CWD="${ORCHESTRATOR_SESSION_CWD:-$PWD}" \
ORCHESTRATOR_COPILOT_STRICT_AUTH=1 \
  node "$INSTALL_DIR/scripts/configure-copilot-cli.mjs" || die "Copilot CLI configuration failed; existing MCP configuration was preserved."
if command -v copilot >/dev/null; then
  ok "Copilot CLI MCP and copilot-orchestrator agent configured"
else
  warn "Copilot CLI is not installed. Install/authenticate it before running copilot-cli-orchestrator."
fi

CODEX_HOME="$CODEX_HOME_DIR" ORCHESTRATOR_COPILOT_HOME="$COPILOT_HOME_DIR" \
  node "$INSTALL_DIR/scripts/install-app-skills.mjs" --backup-root "$BACKUP_ROOT"

log "8/10 Clearing copilot-workers schema cache"
# A matching path does not prove a process is stale. SIGKILL here orphaned workers.
rm -rf "$HOME/.gemini/antigravity-cli/mcp/copilot-workers" 2>/dev/null || true
ok "Cleared only the copilot-workers Antigravity schema cache; active processes were preserved"
warn "Restart client sessions after their work finishes to load the installed build."

log "9/10 Local smoke checks"
python3 -m json.tool "$AG_MCP" >/dev/null
python3 -m json.tool "$AG_SETTINGS" >/dev/null
(
 cd "$INSTALL_DIR"
 npm run smoke:compact >/dev/null
 npm run smoke:v451 >/dev/null
 npm run smoke:v452 >/dev/null
 npm run smoke:v453 >/dev/null
 npm run smoke:v4531 >/dev/null
)
ok "JSON/TOML configs and installation regression smokes are valid"

log "10/10 Finished"
printf '\nCopilot Orchestrator %s (MCP V7) installed.\n' "$VERSION"
printf '  Code:           %s\n' "$INSTALL_DIR"
printf '  MCP:            %s\n' "$MCP_BIN"
printf '  Profiles:       %s\n' "$MODELS_CONFIG"
printf '  Model preset:   %s\n' "$ORCHESTRATOR_MODEL_PRESET"
printf '  Sprint root:    %s\n' "$SPRINTS_ROOT"
printf '  Backups:        %s\n' "$BACKUP_ROOT"
printf '\nNext steps on a NEW laptop:\n'
printf '  1) If Copilot is not logged in: run `copilot`, then `/login`.\n'
printf '  2) Run: copilot-orchestrator configure-models\n'
printf '  3) Run: copilot-orchestrator doctor\n'
printf '  4) Fully restart `agy`, Codex, and Copilot CLI sessions.\n'
printf '\nAntigravity: launch `agy-orchestrator` for copilot-orchestrator + auto-approved permissions, or use normal agy + /agents.\n'
printf 'Codex:       launch `codex-orchestrator` (Full Access), verify /mcp, then use $orchestrate for explicit delegation.\n'
printf 'Copilot CLI supervisor (deprecated; compatibility only): `copilot-cli-orchestrator`. Copilot SDK workers remain supported.\n'
printf '\nIf Antigravity hits the old exit-status-143 reload bug, the current release uses the signal-aware launcher and clears only the copilot-workers MCP schema cache.\n'
