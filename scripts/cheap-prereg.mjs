// Writes the calibration preregistration: frozen labels, predicted tier, rule fired, oracle hashes
// and the success/falsification criteria. Run once before any prospective cohort, then commit.
import {writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';import {fileURLToPath} from 'node:url';
import {pairedTasks,pairedFixture} from './benchmark-paired-fixtures.mjs';
import {predict,RUBRIC_FEATURES} from './cheap-rubric.mjs';

const source=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sha=s=>createHash('sha256').update(s).digest('hex');
const commit=execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const round=Number(process.argv[2]??1);
const selected=pairedTasks.filter(t=>round===1?t.round!==2:t.round===round);
const tasks=selected.map(t=>{
  const p=predict(t.labels),oracle=pairedFixture(t.id).files['bench/check.mjs'];
  return {id:t.id,family:t.family,retrospective:t.retrospective,labels:t.labels,predictedTier:p.tier,ruleFired:p.rule,oracleSha256:sha(oracle)};
});
const prereg={
  schemaVersion:1,
  round,
  createdAt:new Date().toISOString(),
  fixturesCommit:commit,
  client:'agy',
  supervisorModelObserved:'Gemini 3.8 Flash (High) via Antigravity log; not verified per run',
  costPrimary:'worker Copilot AI credits (failed arms, recoveries and repair turns included)',
  costSecondary:'supervisor tokens, reported separately, never summed',
  features:RUBRIC_FEATURES,
  prospectiveTasks:tasks.filter(t=>!t.retrospective).map(t=>t.id),
  retrospectiveTasks:tasks.filter(t=>t.retrospective).map(t=>t.id),
  orderRandomization:'armOrder drawn with randomInt per pair and recorded in each registration.json before execution (not seeded)',
  criteria:{
    adequate:'On scorable prospective tasks (predicted bounded or coupled): upper 95% bound of false-bounded rate <= 0.25; heuristic regret lower than the best constant baseline; oracle concordance >= 0.90.',
    falsified:'Lower 95% bound of false-bounded rate > 0.10, or heuristic regret not lower than always-coupled in a majority of families.',
    otherwise:'inconclusive; reported as such. No rule tuning on this data may be claimed as validation.',
  },
  limits:['single supervisor (Agy); no cross-client confirmation','oracles are local and validated only against reference solutions and stubs','ambiguous-spec tasks are a control: they abstain by rule 1 and are not scored for regret','retrospective tasks are reported separately and never pooled with prospective results'],
  tasks,
};
const out=round===1?`ref/cheap-prereg-${new Date().toISOString().slice(0,10)}.json`:`ref/cheap-prereg-round${round}-${new Date().toISOString().slice(0,10)}.json`;
await writeFile(path.join(source,out),JSON.stringify(prereg,null,2)+'\n');
console.log(JSON.stringify({written:out,fixturesCommit:commit,prospective:prereg.prospectiveTasks.length,retrospective:prereg.retrospectiveTasks.length}));
