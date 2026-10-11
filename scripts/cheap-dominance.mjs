import fs from 'node:fs';import path from 'node:path';
const roots=process.argv.slice(2);
const pairs=[];
for(const root of roots)for(const d of fs.readdirSync(root,{withFileTypes:true}).filter(e=>e.isDirectory())){
  const f=path.join(root,d.name,'comparison.json');if(!fs.existsSync(f))continue;
  const c=JSON.parse(fs.readFileSync(f,'utf8'));
  const arm=v=>{const a=c.arms.find(x=>x.variant===v);return {q:a.oraclePassed===true?1:0,t:a.durationMs/1000,c:a.workerCredits};};
  pairs.push({id:d.name,b:arm('bounded'),c:arm('coupled')});
}
// dominance: X dominates Y if q>=, t<=, c<= with at least one strict
const dom=(x,y)=>x.q>=y.q&&x.t<=y.t&&x.c<=y.c&&(x.q>y.q||x.t<y.t||x.c<y.c);
const out=pairs.map(p=>{
  const cls=dom(p.b,p.c)?'bounded dominates':dom(p.c,p.b)?'coupled dominates':'trade-off';
  return {id:p.id,cls,b:`q${p.b.q} ${Math.round(p.b.t)}s ${p.b.c?.toFixed(2)}cr`,c:`q${p.c.q} ${Math.round(p.c.t)}s ${p.c.c?.toFixed(2)}cr`};
});
console.log(out.map(o=>`${o.id.padEnd(20)} ${o.cls.padEnd(18)} B:${o.b.padEnd(18)} C:${o.c}`).join('\n'));
const tally={};for(const o of out)tally[o.cls]=(tally[o.cls]||0)+1;console.log(tally);
