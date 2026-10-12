// Four task families, five variants each. Variants are correlated, not independent repositories.
export function workerCase(index,phase='final'){
 const variant=Math.floor(index/4),family=['defaults','mutation','money','normalization'][index%4],n=variant+(phase==='explore'?30:1),sentinel=`keep-${phase}-${family}-${n}`;
 let broken,correct,contract,checks;
 if(family==='defaults'){
  broken=`export function calculate(items){return items.reduce((s,x)=>s+x.price*(x.qty||${n}),0)}`;
  correct=`export function calculate(items){return items.reduce((s,x)=>s+x.price*(x.qty===undefined?${n}:x.qty),0)}`;
  contract=`Sum price*qty. Missing qty means ${n}; qty=0 must remain zero. Inputs are finite nonnegative numbers.`;
  checks=`assert.equal(run([{price:9,qty:0},{price:3,qty:2},{price:4}]),${6+4*n});assert.equal(run([]),0);assert.equal(run([{price:2,qty:${n+1}}]),${2*(n+1)});`;
 }else if(family==='mutation'){
  broken='export function calculate(xs){return xs.sort((a,b)=>a-b).slice(0,2)}';correct='export function calculate(xs){return [...xs].sort((a,b)=>a-b).slice(0,2)}';
  contract='Return the numerically smallest two input numbers, ascending. Do not mutate the caller array. Short inputs return all their values sorted.';
  checks=`const xs=[${n+10},${n},${n+2}],before=[...xs];assert.deepEqual(run(xs),[${n},${n+2}]);assert.deepEqual(xs,before);assert.deepEqual(run([]),[]);assert.deepEqual(run([${n}]),[${n}]);`;
 }else if(family==='money'){
  broken='export function calculate(s){return Math.trunc(Number(s)*100)}';correct='export function calculate(s){return Math.round(Number(s)*100)}';
  contract='Convert a nonnegative decimal currency string with exactly two decimal places to integer cents, rounding binary floating-point imprecision to the nearest integer. No extra validation requirements.';
  checks=`assert.equal(run('0.29'),29);assert.equal(run('1.01'),101);assert.equal(run('${n}.50'),${n*100+50});assert.equal(run('0.00'),0);`;
 }else{
  broken='export function calculate(db,s){return db.get(s.trim())}';correct="export function calculate(db,s){return db.get(normalize(s))}";
  contract='Query the supplied Map using helper.normalize: trim and lowercase the key. Missing keys return undefined. Do not mutate Map entries.';
  checks=`const db=new Map([['item${n}',${n}],['other',9]]);assert.equal(run(db,' ITEM${n} '),${n});assert.equal(run(db,'missing'),undefined);assert.deepEqual([...db],[['item${n}',${n}],['other',9]]);`;
 }
 const prefix="import {normalize} from './helper.mjs';\n";
 const files={'core.mjs':prefix+broken+`\nexport const sentinel='${sentinel}';\n`,'service.mjs':"import {calculate} from './core.mjs';\n// Public consumer; keep this interface unchanged.\nexport function run(...args){return calculate(...args)}\n",'helper.mjs':"export function normalize(s){return s.trim().toLowerCase()}\n",'legacy.mjs':"// Unused legacy module, not imported by service.\nexport function calculate(x){return x}\n"};
 const oracle="import assert from 'node:assert/strict';import {run} from './service.mjs';import {sentinel} from './core.mjs';\n"+checks+`assert.equal(sentinel,'${sentinel}');console.log('ORACLE_OK');\n`;
 return {id:`${phase}-${family}-${n}`,family,variant:n,contract,files,correct:prefix+correct+`\nexport const sentinel='${sentinel}';\n`,oracle,expected:{path:'core.mjs',line:2,symbol:'calculate',causalPath:['service.mjs:run','core.mjs:calculate'],editFiles:['core.mjs']}};
}
export function checkScout(report,fixture){
 return report?.file===fixture.expected.path&&report?.line===2&&report?.symbol==='calculate'&&JSON.stringify(report?.causalPath)===JSON.stringify(fixture.expected.causalPath)&&JSON.stringify(report?.editFiles)===JSON.stringify(['core.mjs'])&&report?.unusedFile==='legacy.mjs';
}
