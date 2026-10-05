#!/usr/bin/env python3
"""One-shot migration. Verify original and result hashes; never invoke a model."""
from pathlib import Path
import hashlib,json
from datetime import datetime,timezone
def blob(data):return hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()
updates={}
for name,spec in json.loads(Path('scripts/v62-facade-ops.json').read_text()).items():
 data=Path(name).read_bytes()
 if blob(data)!=spec['before']:raise SystemExit('Concurrent/unexpected source edit: '+name)
 lines=data.decode().splitlines(keepends=True)
 for start,end,text in reversed(spec['ops']):lines[start:end]=[text]
 data=''.join(lines).encode()
 if blob(data)!=spec['after']:raise SystemExit('Migration result hash mismatch: '+name)
 updates[name]=data
expected={'integrations/antigravity/SKILL.md':'7b8982891c354a079db2847dedec6827bfd23631','integrations/antigravity/agent.md':'dd4958a8fb75f8ae0e8af98966d6944f33c556ec','integrations/antigravity/trace/SKILL.md':'be2ceec1391987262be5e45d5cc6bd5d701cc878','integrations/antigravity/usage/SKILL.md':'9e32e1047b07f114f3348fd53fcfdcef2b4b2417','integrations/codex/SKILL.md':'001a035d1d833275398fbe1c26ea3b6196fa13fc','integrations/codex/trace/SKILL.md':'2e213583efbe4a0c1367643acd6b5ee77e9a905b','integrations/codex/usage/SKILL.md':'d83d926aab876d0b8ec5d75f0c3c8d4998175b62'}
intro='''
## V6.2 — Interfaz activa del supervisor

Cuando estén disponibles las herramientas `work_*`, usa EXCLUSIVAMENTE esa interfaz. Las llamadas de bajo nivel descritas más abajo son el contrato interno/administrativo, no instrucciones para invocar herramientas ausentes.

Por cada nuevo mensaje: `work_begin(client, requestId, repo, objectiveKey, title, goal)`; conserva `workspace` y `taskId`. Repite el mismo requestId sólo para reintentar ese mensaje. Reutiliza objectiveKey para el mismo objetivo y no sobrescribas requisitos por cambiar de chat. Internamente se ejecutan `project_context`/`begin_supervisor_turn` y se verifica su autoridad; no debes transportar turnToken.

Usa `work_investigate` para Scout/Planner, `work_implement` para la misma lane, `work_wait`/`work_status` para recuperación, `work_validate` para evidencias, `work_publish` para publicar el candidato validado, `work_decide` para decisiones y `work_git` para Git autorizado. `work_usage(kind="trace"|"task"|"global")` sustituye trace/usage; nunca inicia un turno. Los resultados extensos devuelven un artifact que puedes paginar con work_status.

No uses Bash/Read/Edit del supervisor. No amplíes permisos, red, modelos ni presupuestos por tu cuenta. work_decide no elimina la obligación de una respuesta humana nueva para autorizaciones sensibles. Las operaciones ADB/Docker/HTTP requieren DEVICE_PROFILE explícito y vigente; una captura no demuestra audio/video PASS. No inventes rutas, tiers, evidencia, comandos o modelos ausentes. No crees una lane nueva por timeout.

La API administrativa completa sigue disponible con `ORCHESTRATOR_API_SURFACE=admin copilot-workers-mcp`, sin cambiar la configuración de un supervisor activo.
'''
for name,sha in expected.items():
 data=Path(name).read_bytes()
 if blob(data)!=sha:raise SystemExit('Concurrent integration edit: '+name)
 text=data.decode()
 if not text.startswith('---\n'):
  start=text.find('---\nname: ')
  if start<0:raise SystemExit('Missing skill frontmatter: '+name)
  text=text[start:]
 end=text.find('\n---',4)
 if end<0:raise SystemExit('Unclosed skill frontmatter: '+name)
 updates[name]=(text[:end+4]+'\n'+intro+text[end+4:]).encode()
p=json.loads(Path('package.json').read_text())
if p['version']!='1.7.0' or 'smoke:v62:facade' in p['scripts']:raise SystemExit('Unexpected package version/scripts')
p['version']='1.7.1';p['scripts']['smoke:v62:facade']='node --test scripts/smoke-v62-facade.mjs';p['scripts']['test']+=' && npm run smoke:v62:facade'
updates['package.json']=(json.dumps(p,indent=2)+'\n').encode()
lock=json.loads(Path('package-lock.json').read_text())
if lock['version']!='1.7.0':raise SystemExit('Unexpected lockfile version')
lock['version']='1.7.1';lock['packages']['']['version']='1.7.1'
updates['package-lock.json']=(json.dumps(lock,indent=2)+'\n').encode()
for name,data in updates.items():Path(name).write_bytes(data)
with Path('ref/notes.md').open('a') as f:
 f.write('\n\n## V6.2 supervisor, device and planner hardening — '+datetime.now(timezone.utc).isoformat()+'\n\nDocumentation timestamp; original incident time unknown. Version 1.7.1, base 0769aa4. Added ten-tool supervisor facade with task/message authority, exact dispatch to existing guarded schemas, candidate publication and durable-result paging. Added expiring task/version DEVICE_PROFILE grants and bounded ADB, PNG, local Docker logs and loopback HTTP evidence collection. No arbitrary shell, device install, external HTTP or automatic audio/video PASS. Added adaptive Planner bands, completion reserve, per-version observed aggregate budget, maximum three epochs, durable partial checkpoint groups and bounded same-model rollover with no-progress rejection. A YIELD is not an implementation failure or valid PLAN. Updated installer and seven integration instructions, repairing Codex skill preamble. Local 49 new tests passed, including real stdio MCP with SDK fixtures; protected full suite runs in Actions. No paid model requests. Live AGY/device/account verification is not claimed. Plan detection remains unknown when explicit subscription metadata is not available. Abort watches are not absolute spend caps: one SDK request can overshoot. Full hierarchical PLAN_ROOT/PLAN_GROUP specification and production ROI benchmarks are not certified by these changes.\n')
print('Applied guarded native supervisor/device/planner integration; version 1.7.1')
