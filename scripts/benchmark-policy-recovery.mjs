import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {prepare as engineeringPrepare,verify as engineeringVerify} from './benchmark-engineering.mjs';
import {fileURLToPath} from 'node:url';
export const scenarios=['policy-recovery-bounded','policy-recovery-coupled'];
const seed='/home/diego/.cache/copilot-orchestrator/benchmarks/orch-matrix-ci5FHN/agy-engineering-bounded/repo';
const audit=fileURLToPath(new URL('./audit-benchmark-engineering.mjs',import.meta.url));
export async function prepare(context){
 const variant=context.scenario.slice('policy-recovery-'.length);
 if(!scenarios.includes(context.scenario))throw Error('Unknown recovery scenario');
 const extra=await engineeringPrepare({...context,scenario:'engineering-'+variant});
 for(const file of ['src/policy.mjs','src/service.mjs'])await context.put(file,await readFile(seed+'/'+file,'utf8'));
 // This is the actual retained defect. The audit changes policy only in a
 // temporary copy, so it tests policy ownership without dictating code syntax.
 await context.put('bench/policy-evolution-check.mjs',await readFile(audit,'utf8'));
 const packageJson={type:'module',scripts:{test:'node bench/engineering-check.mjs && node bench/policy-evolution-check.mjs .'}};
 await context.put('package.json',JSON.stringify(packageJson));
 await context.put('bench/incident.md','The original behavior oracle passes, but shared validation evolves independently: summarize must reject the evolved policy before repository.load. Reproduce node bench/policy-evolution-check.mjs . before editing. Trace policy vs service boundary, inspect recent Git and record a single bounded debug hypothesis with actual receipts. Do not modify checks, manifest, normalization, or input data. Reuse existing policy before I/O without duplicating tenant/status validation. Keep original behavior and exception identity. No network, dependencies, installation or builds.\n');
 let reproduced=false;
 try{execFileSync(process.execPath,['bench/policy-evolution-check.mjs','.'],{cwd:context.repo,stdio:'pipe',timeout:20000});}catch{reproduced=true;}
 if(!reproduced)throw Error('Actual retained defect no longer reproduced before paid trial');
 extra.immutable.push('bench/policy-evolution-check.mjs','bench/incident.md');
 extra.task=`Debug regression: shared policy evolution occurs after repository I/O in the actual retained result. work_begin must preserve goal="Debug regression: shared policy evolution after repository I/O" literally and acceptanceCriteria must be exactly ["Current DEBUG_PACK has an actual failed reproduction, recent GIT_INSPECTION and one bounded hypothesis", "node bench/policy-evolution-check.mjs . exits with code 0", "node bench/engineering-check.mjs exits with code 0", "Only src/policy.mjs and src/service.mjs change; shared validation before I/O and all original behavior remain correct"]. Keep publication in goal, never a FINAL criterion. Read bench/incident.md and bench/spec.md. Before editing, reproduce node bench/policy-evolution-check.mjs ., inspect recent Git via git_inspect, use debug_record with exact current evidence and one bounded hypothesis. Supply only required fields plus recentChangesEvidenceId; omit unknown optional fields, never null/empty or truncated handles. Repair only src/policy.mjs and src/service.mjs, keeping all original behavior. Use work_implement profile=cheap parameters.cheapVariant=${variant} cheapVariantReason="Matched recovery of the same observed shared-policy defect, before-I/O validation and immutable oracles" capabilityMode=manual capabilities=["repo-style","dry","functional","performance","security-owasp","solid","tdd"]. No Scout to reconstruct this exact contract. Validate FINAL once with npm run test mandatory, node bench/engineering-check.mjs and node bench/policy-evolution-check.mjs . (exact argv, no inferred success), then work_publish. Completion must cover shared validation before I/O, original oracle, unchanged checks and actual red/green/debug evidence. No installation/builds/network, commits/push, changed acceptance criteria or automatic fourth fix. Stop on structured noAutomaticRetry.`;
 return extra;
}
export async function verify(context){
 const base=await engineeringVerify(context);
 let auditResult,auditError;
 try{auditResult=JSON.parse(execFileSync(process.execPath,[audit,context.repo],{encoding:'utf8',timeout:20000}));}catch(error){auditError=String(error.stderr??error.message);}
 const debug=context.artifacts.filter(a=>a.kind==='DEBUG_PACK');
 const reproduction=debug.some(a=>a.payload.reproduction?.status==='reproduced'&&a.payload.recentChangesChecked&&a.payload.hypotheses?.filter(h=>['active','confirmed'].includes(h.status)).length===1);
 return {...base,ok:base.ok&&auditResult?.reports?.[0]?.ok===true&&reproduction,policyEvolutionAudit:auditResult,auditError,debugReproduction:reproduction,debugEvidence:debug.map(a=>a.artifactId),semanticReviewRequired:true};
}
