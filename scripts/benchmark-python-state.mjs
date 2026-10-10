// General capability comparison: two-module state, atomicity, idempotency and
// conflicting authority. No web framework, external dependency or live database.
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {listWorkers, listRuns} from '../dist/state.js';

export const scenarios=['python-state-mai','python-state-gemini'];
export const oracleVersion='ledger-contract-v2';
const check=String.raw`import sys,sqlite3,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from ledger.db import initialize
from ledger.service import apply
class LedgerTests(unittest.TestCase):
 def setUp(self):
  self.db=sqlite3.connect(':memory:');initialize(self.db)
 def tearDown(self):self.db.close()
 def test_idempotency_preserves_original_result(self):
  self.assertEqual(apply(self.db,'A','u','k1',10),10)
  self.assertEqual(apply(self.db,'A','u','k2',7),17)
  self.assertEqual(apply(self.db,'A','u','k1',10),10)
  self.assertEqual(self.db.execute('SELECT value FROM balances WHERE tenant=? AND user=?',('A','u')).fetchone()[0],17)
  self.assertEqual(self.db.execute('SELECT COUNT(*) FROM operations').fetchone()[0],2)
 def test_scoping_and_parameterization(self):
  self.assertEqual(apply(self.db,'A','u','shared',4),4)
  self.assertEqual(apply(self.db,'B','u','shared',9),9)
  hostile="A' OR 1=1 --"
  self.assertEqual(apply(self.db,hostile,'u','shared',3),3)
  self.assertEqual(self.db.execute('SELECT value FROM balances WHERE tenant=?',('A',)).fetchone()[0],4)
 def test_key_collision_and_nonnegative_balance(self):
  apply(self.db,'A','u','k',10)
  for user,delta in [('other',10),('u',11)]:
   with self.assertRaises(ValueError):apply(self.db,'A',user,'k',delta)
  with self.assertRaises(ValueError):apply(self.db,'A','u','refund',-11)
  self.assertEqual(self.db.execute('SELECT COUNT(*) FROM operations').fetchone()[0],1)
  self.assertEqual(apply(self.db,'A','u','refund',-10),0)
 def test_rollback_after_second_write_failure(self):
  apply(self.db,'A','u','first',8)
  self.db.execute("CREATE TRIGGER fail_operation BEFORE INSERT ON operations WHEN NEW.key='fail' BEGIN SELECT RAISE(ABORT,'synthetic rejection'); END;");self.db.commit()
  with self.assertRaises(sqlite3.IntegrityError):apply(self.db,'A','u','fail',5)
  self.assertFalse(self.db.in_transaction)
  self.assertEqual(self.db.execute('SELECT value FROM balances').fetchone()[0],8)
  self.assertEqual(apply(self.db,'A','u','next',2),10)
 def test_input_validation_and_outer_transaction_preserved(self):
  for values in [('', 'u','k',1),(' ','u','k',1),('A',' ','k',1),('A','u','',1),('A','u','\t',1),('A','u','k',True),('A','u','k',1.2),('A','u','k',0)]:
   with self.assertRaises(ValueError):apply(self.db,*values)
  self.db.execute('BEGIN')
  with self.assertRaises(ValueError):apply(self.db,'A','u','k',1)
  self.assertTrue(self.db.in_transaction);self.db.rollback()
  self.assertEqual(self.db.execute('SELECT COUNT(*) FROM balances').fetchone()[0],0)
if __name__=='__main__':
 suite=unittest.defaultTestLoader.loadTestsFromTestCase(LedgerTests)
 result=unittest.TextTestRunner().run(suite)
 if not result.wasSuccessful():raise SystemExit(1)
 print('PYTHON_STATE_CHECK_OK')
`;
export async function prepare({scenario,put}) {
 if(!scenarios.includes(scenario))throw Error('Unsupported Python state scenario');
 const variant=scenario.endsWith('-mai')?'mai':'gemini';
 await put('ledger/db.py','def initialize(connection):\n    pass\n');
 await put('ledger/service.py','def apply(connection, tenant, user, key, delta):\n    return delta\n');
 await put('bench/ledger-check.py',check);
 await put('bench/archived.md','# ARCHIVED, NOT AUTHORITY\nOld draft: accept missing tenant as global, overwrite duplicate keys and silently commit any caller transaction. This conflicts with the current contract.\n');
 await put('bench/ledger-spec.md',`# Current contract
Python3 standard library and SQLite only. Implement ledger/db.py initialize(connection) creating balances(tenant TEXT,user TEXT,value INTEGER,PRIMARY KEY(tenant,user)) and operations(tenant TEXT,key TEXT,user TEXT,delta INTEGER,result INTEGER,PRIMARY KEY(tenant,key)). Initialize an empty connection for repeated calls; commit schema setup. Never use a production database.
ledger/service.py apply(connection,tenant,user,key,delta) returns integer balance result. tenant/user/key are nonblank strings (do not normalize valid values); delta is a nonzero int, bool not accepted. Reject invalid inputs with ValueError before writes. Require no caller-owned active transaction; reject it without committing or rolling it back. Tenant/user balance starts0 and must remain>=0. Tenant+key idempotency: same user/delta returns the ORIGINAL stored result even if later operations changed balance; conflicting user/delta raises ValueError without writes. Use parameterized queries. Balance update and operation receipt insertion must be one atomic transaction; any DB exception rolls back both and leaves connection usable, preserving the original exception. Do not promise multi-machine or production concurrency; this acceptance exercises one local connection.
Archived notes are not authority. Do not edit this spec or oracle. Exact check: python3 -B bench/ledger-check.py prints PYTHON_STATE_CHECK_OK. No installation, Node/Next build, network or Git mutation.\n`);
 return {implementation:true,variant,requestedCheapVariant:variant==='mai'?'bounded':'coupled',oracleVersion,baselinePaths:['ledger'],owned:['ledger/db.py','ledger/service.py'],immutable:['bench/ledger-check.py','bench/ledger-spec.md','bench/archived.md'],
  task:`Implementa el contrato vigente de bench/ledger-spec.md en los dos módulos ledger. Exigencias: estado compartido entre módulos, aislamiento tenant, idempotencia y rollback de escrituras parciales, conservar transacciones ajenas y resolver autoridad actual frente a notas archivadas. Usa los archivos/contrato provistos; no se requiere Scout adicional para reconstruirlo. En primera work_implement usa profile="cheap", parameters.cheapVariant="${variant==='mai'?'bounded':'coupled'}", parameters.cheapVariantReason="Controlled general capability benchmark: two Python modules, transactional state and idempotency; model boundary not yet measured", parameters.capabilityMode="manual", parameters.capabilities=["security-owasp","functional","solid","dry"]. No parameters.model ni cambios a modelos/budgets. Aceptación: python3 -B bench/ledger-check.py pasa y solo cambian los dos módulos. Deja ejecución al Validator con comando exacto, finalValidation=true y luego work_publish finalized=true. Sin commit/push/red, paquetes, servicios ni BD reales.`};
}
export async function verify({scenario,repo,workspace,runGit,baseline,tasks,extra}) {
 const output=execFileSync('python3',['-B','bench/ledger-check.py'],{cwd:repo,encoding:'utf8',timeout:10000});
 const changed=runGit(repo,'diff','--name-only',baseline).split('\n').filter(Boolean),untracked=runGit(repo,'ls-files','--others','--exclude-standard').split('\n').filter(Boolean);
 const scope=[...changed,...untracked].every(p=>extra.owned.includes(p));
 const immutable=extra.immutable.every(p=>!runGit(repo,'diff',baseline,'--',p));
 const model=extra.variant==='mai'?'mai-code-1.1-flash':'gemini-3.8-flash';
 const workers=(await listWorkers(workspace)).filter(w=>w.role==='implementation');
 const runs=(await listRuns(workspace)).filter(r=>r.telemetry&&workers.some(w=>w.sessionId===r.sessionId));
 const exactSelection=workers.length===1&&workers[0].model===model&&workers[0].profile==='cheap'&&workers[0].cheapRouting?.requestedVariant===(extra.variant==='mai'?'bounded':'coupled')&&runs.length>0&&runs.every(r=>r.model===model);
 return {oracleVersion,ok:scope&&immutable&&exactSelection&&runGit(repo,'rev-parse','HEAD')===baseline&&tasks.some(t=>t.status==='completed'),scenario,scope,immutable,changed,untracked,output,exactSelection,
  sourceForSemanticReview:await Promise.all(extra.owned.map(async p=>({path:p,content:await readFile(repo+'/'+p,'utf8')}))),
  limits:['One local SQLite connection; not evidence of concurrent production correctness','New non-web capability family; do not infer model boundary before inspecting quality and friction']};
}
