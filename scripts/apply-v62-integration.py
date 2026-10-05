#!/usr/bin/env python3
"""One-shot hash-guarded migration; no model calls or credentials read."""
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json
import re
EXPECTED = {
 'integrations/antigravity/agent.md': '9a0688c05f50f0b045bf88f0321131585be64346',
 'install.sh': '359bf93849ddc79ff5e5ef864402da34c7840ca1',
 'scripts/doctor.mjs': 'ac6658f52389885fd838c785a9c3a8279d01be93',
 'package.json': '6edbbff4b3a46073ae788947c0e9dd40def248b1',
}
files = {}
for name, expected in EXPECTED.items():
 data = Path(name).read_bytes()
 actual = hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()
 if actual != expected: raise SystemExit(f'Concurrent/unexpected edit in {name}; refusing replacement ({actual})')
 files[name] = data.decode()
def once(text, old, new):
 if text.count(old) != 1: raise RuntimeError(f'Expected exactly one migration anchor: {old[:100]}')
 return text.replace(old,new,1)
agent = files['integrations/antigravity/agent.md']
anchor = '---\nname: copilot-orchestrator\n'
if agent.count(anchor) != 1: raise SystemExit('Ambiguous agent frontmatter')
agent = anchor+agent.split(anchor,1)[1]
agent += '\n\n## V6.2 — session and repository binding\n\nEl launcher conserva ORCHESTRATOR_SESSION_CWD. Usa el repo devuelto por project_context y begin_supervisor_turn; no vuelvas al directorio padre. Sólo un cambio estructural de requisitos invalida un PLAN vigente. No edites .orchestrator ni el shadow desde herramientas nativas: recupera con worker_registry/worker_status y continue_worker en la misma task lane. /agents y /mcp son paneles TUI; no inventes un subcomando CLI.\n'
files['integrations/antigravity/agent.md'] = agent
s=files['install.sh']
s=once(s,'mkdir -p "$BACKUP_ROOT" "$BIN_DIR" "$SPRINTS_ROOT" "$(dirname "$MODELS_CONFIG")"','node "$SRC_DIR/scripts/antigravity-check.mjs" --source-only || die "Invalid supervisor agent; installation aborted before configuration changes."\nmkdir -p "$BACKUP_ROOT" "$BIN_DIR" "$SPRINTS_ROOT" "$(dirname "$MODELS_CONFIG")"')
s=once(s,'''cat > "$AGY_BIN" <<'EOM'
#!/usr/bin/env bash
set -Eeuo pipefail
exec agy --agent copilot-orchestrator --dangerously-skip-permissions "$@"
EOM''',r'''cat > "$AGY_BIN" <<EOM
#!/usr/bin/env bash
set -Eeuo pipefail
export ORCHESTRATOR_SESSION_CWD="\${ORCHESTRATOR_SESSION_CWD:-\$PWD}"
node "$INSTALL_DIR/scripts/antigravity-check.mjs" --installed
printf '%s\n' 'Copilot Orchestrator: agent=copilot-orchestrator permissions=skip' >&2
exec agy --agent copilot-orchestrator --dangerously-skip-permissions "\$@"
EOM''')
s=once(s,'  if [[ ! -f "$MODELS_CONFIG" ]]; then cp "$INSTALL_DIR/config/models.example.json" "$MODELS_CONFIG"; fi','  warn "No model IDs were synthesized. Any previous models configuration is preserved; configure-models must succeed before profile-based execution."')
s=once(s,'ok "Antigravity MCP + agent + /orchestrate + /orch-trace + /orch-usage skills configured"','node "$INSTALL_DIR/scripts/antigravity-check.mjs" --installed --discover || die "Antigravity verification failed; do not use the supervisor until doctor passes."\nok "Antigravity files and control-plane configuration verified; TUI active-agent selection is checked in /agents."')
files['install.sh']=s
d=files['scripts/doctor.mjs']
d=once(d,'const execFileAsync = promisify(execFile);','''import { checkAntigravity } from './antigravity-check.mjs';
const execFileAsync = promisify(execFile);
const integrationChecks = await checkAntigravity({ discover: !process.argv.includes('--offline') });
for (const check of integrationChecks) {
  console.log(`[${check.status.toUpperCase()}] ${check.name}: ${JSON.stringify(check.detail)}`);
  if (check.status === 'error') process.exitCode = 1;
}''')
d=once(d,'  catch { console.log(`[MISSING] ${label}: ${p}`); }','  catch { console.log(`[MISSING] ${label}: ${p}`); process.exitCode = 1; }')
d=once(d,'const client = new CopilotClient();','if (!process.argv.includes("--offline")) {\nconst client = new CopilotClient();')
d=once(d,'    for (const [name, p] of Object.entries(profiles.profiles)) {','    for (const [name, p] of Object.entries(profiles.profiles)) {\n      if (!ids.has(p.model)) process.exitCode = 1;')
d+='\n}\n'
files['scripts/doctor.mjs']=d
p=json.loads(files['package.json'])
p['scripts']['smoke:v62']='node --test scripts/smoke-v62-integration.mjs'
p['scripts']['test']+=' && npm run smoke:v62'
files['package.json']=json.dumps(p,indent=2)+'\n'
for name,text in files.items(): Path(name).write_text(text)
with Path('ref/notes.md').open('a') as f:
 f.write('\n\n## V6.2 integration hardening — '+datetime.now(timezone.utc).isoformat()+'\n\nDocumentation timestamp above; exact original incident time unknown. Base: 6e4cc5a, package 1.7.0. Fixed duplicate Antigravity frontmatter, added strict source/installed validation and offline doctor, preserved AGY launch cwd, replaced unvalidated model defaults with live-catalog policy and explicit/unknown subscription metadata. No model sessions are created by discovery or regression tests. The earlier export workflow was packaging only, not implementation validation. CLI discovery is reported unverified when the binary does not advertise a non-interactive listing; never use `agy agents` as an invented prompt. Mandatory checks/remaining MCP gaps are tracked separately, not claimed closed by this integration migration.\n')
print('Applied integration migration to: '+', '.join(files))
for name in ['src/index.ts','src/intelligence.ts','src/execstorage.ts','src/turns.ts']:
 lines=Path(name).read_text().splitlines()
 pattern=re.compile(r'PROCESS_RESULT|mark_supervisor_turn|createMcpServer|registerTool|BLOCKER_PACK_JSON|automaticCheapRollover|certifyShadow|detectMandatoryChecks|workerSessionTools|plannerEnvelope|PLANNER_|validatorToolchainCaches')
 hits=[i for i,l in enumerate(lines) if pattern.search(l)]
 print('\nLOCATIONS '+name+': '+', '.join(str(i+1) for i in hits))
 if name!='src/index.ts':
  shown=set()
  for i in hits:
   for j in range(max(0,i-3),min(len(lines),i+16)):
    if j not in shown: print(f'{j+1}: {lines[j]}'); shown.add(j)
