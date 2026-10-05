#!/usr/bin/env python3
from pathlib import Path
import hashlib
p=Path('scripts/smoke-v502-execution.mjs');data=p.read_bytes()
if hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()!='9061a34a653f485b2bb82b14f8991fc717282e11':raise SystemExit('Unexpected historical fixture edit')
s=data.decode();old='        credits=4e9;'
if s.count(old)!=1:raise SystemExit('Ambiguous fixture anchor')
s=s.replace(old,"        const packet=JSON.parse(prompt.split('COMPACT PLANNING PACKET\\n')[1].split('\\n\\nREAD-ONLY SUPPORT ROOTS')[0]);\n        assert.ok(packet.budget.reserve>=2);\n        credits=packet.budget.discoveryCeiling*1e9;")
i=Path('src/index.ts');index=i.read_text();old='- Abort-watch threshold: approximately ${PREMIUM_PROBE_ABORT_AI_CREDITS} AI credits (one model call may overshoot'
if index.count(old)!=1:raise SystemExit('Ambiguous planner prompt anchor')
index=index.replace(old,'- Abort-watch threshold: approximately ${envelope.ceiling} AI credits (one model call may overshoot')
p.write_text(s);i.write_text(index)
with Path('ref/notes.md').open('a') as f:f.write('\nThe first complete phase-three CI run exposed a historical fixture hardcoding the four-credit discovery boundary. The fixture now reads the actual planning packet and still asserts discovery is denied at its boundary. The production prompt now reports the actual adaptive abort-watch instead of the old constant. New adaptive epoch tests remained passing; no assertion or policy gate was removed.\n')
