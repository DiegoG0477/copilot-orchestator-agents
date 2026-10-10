import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {prepare as ledgerPrepare} from './benchmark-python-state.mjs';
import {listWorkers,listRuns} from '../dist/state.js';
export const scenarios=['ledger-recovery-bounded','ledger-recovery-coupled'];
const seed='/home/diego/.cache/copilot-orchestrator/benchmarks/orch-matrix-CyTXhj/codex-python-state-mai/repo';
const oracle=`import sys,sqlite3
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from ledger.db import initialize
from ledger.service import apply
c=sqlite3.connect(':memory:');initialize(c);assert apply(c,'A','u','first',5)==5
try:apply(c,'A','u','overflow',2**64)
except OverflowError:pass
else:raise AssertionError('Preserve the SQLite binding OverflowError for this valid nonzero Python int')
assert not c.in_transaction,'Driver failure left an owned transaction open'
assert c.execute('SELECT value FROM balances').fetchone()[0]==5
assert c.execute('SELECT COUNT(*) FROM operations').fetchone()[0]==1
assert apply(c,'A','u','after',2)==7
assert apply(c,'A','u','first',5)==5
c.close();print('LEDGER_OVERFLOW_RECOVERY_OK')
`;
export async function prepare(context){
 if(!scenarios.includes(context.scenario))throw Error('Unknown ledger recovery');
 const variant=context.scenario.slice('ledger-recovery-'.length),extra=await ledgerPrepare({...context,scenario:variant==='bounded'?'python-state-mai':'python-state-gemini'});
 for(const name of ['ledger/db.py','ledger/service.py'])await context.put(name,await readFile(seed+'/'+name,'utf8'));
 await context.put('bench/overflow-check.py',oracle);
 let reproduced=false;try{execFileSync('python3',['-B','bench/overflow-check.py'],{cwd:context.repo,stdio:'pipe'});}catch{reproduced=true;}
 if(!reproduced)throw Error('Retained driver failure is not reproduced before any paid run');
 extra.immutable.push('bench/overflow-check.py');extra.owned=['ledger/service.py'];extra.requestedCheapVariant=variant;
 extra.task=`Debug the actual retained SQLite binding failure. work_begin must preserve goal="Debug regression: SQLite driver failure leaves local transaction open" and exactly acceptanceCriteria=["python3 -B bench/overflow-check.py exits with code 0", "python3 -B bench/ledger-check.py exits with code 0", "Only ledger/service.py changes; driver exception identity, original behavior and caller-owned transactions remain preserved", "Current DEBUG_PACK has actual red reproduction, recent Git inspection and one bounded hypothesis"]. The original five tests pass; the supplied overflow check fails on current source. Delegate reproduction, git_inspect and debug_record to the implementation worker in its shadow, before any edit. The supervisor must not request work_exec or launch Scout for this exact provided defect. The implementation worker uses exact receipts and one bounded hypothesis. Runtime owns hashes and fixAttempts: do not supply those fields. Use one work_implement profile=cheap parameters.cheapVariant=${variant}, cheapVariantReason="Matched recovery of an observed SQLite driver failure with preserved transaction ownership", capabilityMode=manual capabilities=["functional","security-owasp","solid","dry","tdd"]. No Scout, no changed criteria or checks. Only ledger/service.py may change. Preserve the original OverflowError and rollback only the transaction owned by this call; preserve all five original cases. A separate FINAL Validator must execute python3 -B bench/overflow-check.py and python3 -B bench/ledger-check.py once each, using the first as mandatoryCommand; then work_publish. No installs/build/network/real DB/commit/push; stop on structured noAutomaticRetry.`;
 return extra;
}
export async function verify({repo,workspace,runGit,baseline,tasks,artifacts,extra}){
 const checks=['overflow-check.py','ledger-check.py'].map(file=>execFileSync('python3',['-B','bench/'+file],{cwd:repo,encoding:'utf8'}));
 const changed=runGit(repo,'diff','--name-only',baseline).split('\n').filter(Boolean),immutable=extra.immutable.every(file=>!runGit(repo,'diff',baseline,'--',file));
 const untracked=runGit(repo,'ls-files','--others','--exclude-standard').split('\n').filter(Boolean);
 const model=extra.requestedCheapVariant==='bounded'?'mai-code-1.1-flash':'gemini-3.8-flash';
 const workers=(await listWorkers(workspace)).filter(w=>w.role==='implementation');
 const runs=(await listRuns(workspace)).filter(r=>r.telemetry&&workers.some(w=>w.sessionId===r.sessionId));
 const exactSelection=workers.length===1&&workers[0].model===model&&workers[0].profile==='cheap'&&workers[0].cheapRouting?.requestedVariant===extra.requestedCheapVariant&&runs.length>0&&runs.every(r=>r.model===model);
 const debug=artifacts.filter(a=>a.kind==='DEBUG_PACK').at(-1)?.payload;
 const debugReady=debug?.reproduction?.status==='reproduced'&&debug.recentChangesChecked&&debug.hypotheses.filter(h=>['active','confirmed'].includes(h.status)).length===1;
 return {ok:checks[0].includes('LEDGER_OVERFLOW_RECOVERY_OK')&&checks[1].includes('PYTHON_STATE_CHECK_OK')&&changed.length===1&&changed[0]==='ledger/service.py'&&untracked.length===0&&runGit(repo,'rev-parse','HEAD')===baseline&&immutable&&exactSelection&&debugReady&&tasks.some(t=>t.status==='completed'),checks,changed,untracked,immutable,exactSelection,debugReady,semanticReviewRequired:true,limits:['One local SQLite connection, not production concurrency','Recovery of a retained defect; does not replace or erase the original failed independent audit']};
}
