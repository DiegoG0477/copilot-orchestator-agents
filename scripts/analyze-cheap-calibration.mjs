// Calibration statistics for the cheap-tier decision rule. Pure functions over per-pair records;
// the CLI reads the prereg and the comparison.json files of a prospective cohort.
// Criteria are the frozen ones in ref/cheap-prereg-*.json; nothing here tunes the rule.
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

// ---- exact and interval statistics -------------------------------------------------
function logChoose(n,k){let s=0;for(let i=1;i<=k;i++)s+=Math.log(n-k+i)-Math.log(i);return s;}
export function binomCdf(k,n,p=0.5){let s=0;for(let i=0;i<=k;i++)s+=Math.exp(logChoose(n,i)+i*Math.log(p)+(n-i)*Math.log(1-p));return Math.min(1,s);}
// Exact two-sided McNemar (binomial) on discordant counts b (bounded only) and c (coupled only).
export function mcnemarExact(b,c){const n=b+c;if(n===0)return {n,p:1};return {n,p:Math.min(1,2*binomCdf(Math.min(b,c),n,0.5))};}
// Exact two-sided sign test on cost differences (positive = bounded cheaper).
export function signTest(pos,neg){return mcnemarExact(pos,neg);}
// Wilson score interval, 95 percent.
export function wilson(k,n,z=1.959964){if(n===0)return {lo:0,hi:1};const p=k/n,d=1+z*z/n,c=(p+z*z/(2*n))/d,h=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;return {lo:Math.max(0,c-h),hi:Math.min(1,c+h)};}
// Clopper-Pearson exact interval, 95 percent, by bisection on the binomial tail.
export function clopperPearson(k,n,alpha=0.05){
  if(n===0)return {lo:0,hi:1};
  // Lower bound: P(X>=k | p) is increasing in p, solve it equal to alpha/2 (k>0).
  // Upper bound: P(X<=k | p) is decreasing in p, solve it equal to alpha/2 (k<n).
  const bisectIncreasing=(f,target)=>{let lo=0,hi=1;for(let i=0;i<80;i++){const mid=(lo+hi)/2;if(f(mid)>target)hi=mid;else lo=mid;}return (lo+hi)/2;};
  const bisectDecreasing=(f,target)=>{let lo=0,hi=1;for(let i=0;i<80;i++){const mid=(lo+hi)/2;if(f(mid)>target)lo=mid;else hi=mid;}return (lo+hi)/2;};
  const lo=k===0?0:bisectIncreasing(p=>1-binomCdf(k-1,n,p),alpha/2);
  const hi=k===n?1:bisectDecreasing(p=>binomCdf(k,n,p),alpha/2);
  return {lo,hi};
}

// ---- per-pair decisions --------------------------------------------------------------
// record: {id,family,predictedTier,retrospective,arms:{bounded:{pass,credits},coupled:{pass,credits}}}
// pass: true|false|null (null = unobserved, excluded from quality metrics)
export function observedBest(arms){
  const b=arms.bounded,c=arms.coupled;
  if(b.pass===null||c.pass===null)return {best:null,reason:'unobserved'};
  if(b.pass&&c.pass){
    if(b.credits==null||c.credits==null)return {best:'tie',reason:'cost_unknown'};
    if(b.credits===c.credits)return {best:'tie',reason:'equal_cost'};
    return {best:b.credits<c.credits?'bounded':'coupled',reason:'both_pass_cheaper'};
  }
  if(b.pass)return {best:'bounded',reason:'bounded_only'};
  if(c.pass)return {best:'coupled',reason:'coupled_only'};
  return {best:'none',reason:'both_fail'};
}
// Regret in credits for choosing `tier`: its cost minus the cheapest passing arm. Null if the
// chosen arm failed or costs are unknown; quality regret is flagged separately.
export function regretFor(tier,arms){
  const chosen=arms[tier];
  const passing=['bounded','coupled'].filter(t=>arms[t].pass===true&&arms[t].credits!=null);
  if(chosen.pass===null)return {credits:null,qualityRegret:false,scorable:false};
  if(chosen.pass===false){const other=['bounded','coupled'].find(t=>t!==tier&&arms[t].pass===true);return {credits:null,qualityRegret:Boolean(other),scorable:true};}
  if(!passing.length)return {credits:null,qualityRegret:false,scorable:false};
  const min=Math.min(...passing.map(t=>arms[t].credits));
  return {credits:chosen.credits==null?null:chosen.credits-min,qualityRegret:false,scorable:chosen.credits!=null};
}
export function oracleConcordance(records){
  const obs=records.filter(r=>r.arms.bounded.pass!==null&&r.arms.coupled.pass!==null);
  return {n:obs.length,concordant:obs.filter(r=>r.arms.bounded.pass===r.arms.coupled.pass).length};
}

// ---- policy metrics ------------------------------------------------------------------
export function policyMetrics(records){
  const scorable=records.filter(r=>r.predictedTier==='bounded'||r.predictedTier==='coupled');
  const predBounded=scorable.filter(r=>r.predictedTier==='bounded'&&r.arms.bounded.pass!==null);
  const falseBoundedK=predBounded.filter(r=>r.arms.bounded.pass===false).length;
  const predCoupled=scorable.filter(r=>r.predictedTier==='coupled'&&r.arms.coupled.pass!==null);
  const cost=(tier)=>scorable.reduce((s,r)=>{const g=regretFor(tier,r.arms);return s+(g.credits??0);},0);
  const heuristicRegret=scorable.reduce((s,r)=>{const g=regretFor(r.predictedTier,r.arms);return s+(g.credits??0);},0);
  const qualityRegrets=scorable.filter(r=>regretFor(r.predictedTier,r.arms).qualityRegret).length;
  const discordant=records.map(r=>observedBest(r.arms).reason);
  const bOnly=discordant.filter(x=>x==='bounded_only').length,cOnly=discordant.filter(x=>x==='coupled_only').length;
  const bothPass=records.filter(r=>r.arms.bounded.pass===true&&r.arms.coupled.pass===true&&r.arms.bounded.credits!=null&&r.arms.coupled.credits!=null);
  const pos=bothPass.filter(r=>r.arms.bounded.credits<r.arms.coupled.credits).length,neg=bothPass.filter(r=>r.arms.bounded.credits>r.arms.coupled.credits).length;
  const solved=records.filter(r=>r.arms.bounded.pass===true||r.arms.coupled.pass===true);
  const totalCost=records.reduce((s,r)=>s+(r.arms.bounded.credits??0)+(r.arms.coupled.credits??0),0);
  return {
    scorable:scorable.length,
    falseBounded:{k:falseBoundedK,n:predBounded.length,rate:predBounded.length?falseBoundedK/predBounded.length:null,wilson:wilson(falseBoundedK,predBounded.length),clopperPearson:clopperPearson(falseBoundedK,predBounded.length)},
    falseCoupledQuality:{k:predCoupled.filter(r=>r.arms.coupled.pass===false).length,n:predCoupled.length},
    regretCredits:{heuristic:heuristicRegret,alwaysBounded:cost('bounded'),alwaysCoupled:cost('coupled'),qualityRegretTasks:qualityRegrets},
    mcnemar:mcnemarExact(bOnly,cOnly),
    costSignTest:signTest(pos,neg),
    concordance:oracleConcordance(records),
    costPerSolvedTask:solved.length?totalCost/solved.length:null,
    discordance:{bounded_only:bOnly,coupled_only:cOnly,both_pass:discordant.filter(x=>x==='both_pass_cheaper').length,both_fail:discordant.filter(x=>x==='both_fail').length,unobserved:discordant.filter(x=>x==='unobserved').length},
  };
}
// Cluster bootstrap by family: resample families, then tasks within each sampled family.
export function clusterBootstrap(records,{iterations=2000,seed=1}={}){
  let s=seed;const rnd=()=>{s=(s*1103515245+12345)&0x7fffffff;return s/0x7fffffff;};
  const families=[...new Set(records.map(r=>r.family))];
  const diffs=[];
  for(let i=0;i<iterations;i++){
    const sample=[];
    for(let f=0;f<families.length;f++){
      const fam=families[Math.floor(rnd()*families.length)];
      const rows=records.filter(r=>r.family===fam);
      for(let j=0;j<rows.length;j++)sample.push(rows[Math.floor(rnd()*rows.length)]);
    }
    const m=policyMetrics(sample);
    diffs.push(m.regretCredits.heuristic-m.regretCredits.alwaysCoupled);
  }
  diffs.sort((a,b)=>a-b);
  return {lo:diffs[Math.floor(0.025*iterations)],hi:diffs[Math.floor(0.975*iterations)],iterations};
}
// Leave-one-family-out: the rule is not refit; each family is removed in turn.
export function leaveOneFamilyOut(records){
  const families=[...new Set(records.map(r=>r.family))];
  return families.map(f=>({removed:f,metrics:policyMetrics(records.filter(r=>r.family!==f))}));
}
// Per-family regret of the heuristic against always-coupled, for the falsification majority rule.
export function familyRegretComparison(records){
  return [...new Set(records.map(r=>r.family))].map(f=>{
    const rows=records.filter(r=>r.family===f);const m=policyMetrics(rows);
    return {family:f,heuristic:m.regretCredits.heuristic,alwaysCoupled:m.regretCredits.alwaysCoupled,heuristicLower:m.regretCredits.heuristic<m.regretCredits.alwaysCoupled};
  });
}
// Frozen verdict from the prereg criteria (see cheap-prereg criteria.adequate / falsified).
export function verdict(records){
  const m=policyMetrics(records);
  const fb=m.falseBounded;
  const fam=familyRegretComparison(records);
  const majority=fam.filter(f=>f.heuristicLower).length>fam.length/2;
  const adequate=fb.n>0&&fb.clopperPearson.hi<=0.25&&m.regretCredits.heuristic<Math.min(m.regretCredits.alwaysBounded,m.regretCredits.alwaysCoupled)&&m.concordance.n>0&&m.concordance.concordant/m.concordance.n>=0.9;
  const falsified=fb.n>0&&fb.clopperPearson.lo>0.10||(!majority&&fam.length>0);
  return {verdict:adequate&&!falsified?'adequate':falsified?'falsified':'inconclusive',adequate,falsified,familiesWhereHeuristicBeatsAlwaysCoupled:fam.filter(f=>f.heuristicLower).length,families:fam.length};
}

// ---- CLI -----------------------------------------------------------------------------
async function loadRecords(cohortRoots,prereg){
  const byId=new Map(prereg.tasks.map(t=>[t.id,t]));const records=[];
  for(const root of cohortRoots){
    for(const entry of await readdir(root,{withFileTypes:true})){
      if(!entry.isDirectory()||!byId.has(entry.name))continue;
      let cmp;try{cmp=JSON.parse(await readFile(path.join(root,entry.name,'comparison.json'),'utf8'));}catch{continue;}
      const t=byId.get(entry.name);const arms={bounded:{pass:null,credits:null},coupled:{pass:null,credits:null}};
      for(const a of cmp.arms){arms[a.variant]={pass:a.oraclePassed===null||a.oraclePassed===undefined?null:a.oraclePassed===true,closed:a.durableClosed===true,causes:a.failureCauses??[],credits:a.workerCredits??null};}
      records.push({id:t.id,family:t.family,predictedTier:t.predictedTier,retrospective:t.retrospective,arms});
    }
  }
  return records;
}
if(process.argv[1]&&path.resolve(process.argv[1])===new URL(import.meta.url).pathname){
  const prereg=JSON.parse(await readFile(process.argv[2],'utf8'));
  const roots=process.argv.slice(3);
  const records=await loadRecords(roots,prereg);
  const prospective=records.filter(r=>!r.retrospective);
  const out={generatedAt:new Date().toISOString(),prereg:process.argv[2],pairsProspective:prospective.length,pairsRetrospective:records.length-prospective.length,
    closure:{bounded:prospective.filter(r=>r.arms.bounded.closed).length,coupled:prospective.filter(r=>r.arms.coupled.closed).length,n:prospective.length},
    prospective:{metrics:policyMetrics(prospective),verdict:verdict(prospective),bootstrap:clusterBootstrap(prospective),leaveOneFamilyOut:leaveOneFamilyOut(prospective),familyRegret:familyRegretComparison(prospective)},
    retrospective:{metrics:policyMetrics(records.filter(r=>r.retrospective))}};
  console.log(JSON.stringify(out,null,2));
}
