// Round-4 complete and partial solutions (two owned files each), used only to validate graded oracles.
// Partial = one module complete, the other incomplete; it must score strictly between 0 and 1.
export const round4Full={
  'ledger-pipeline':{
    'src/parse.mjs':`export function parseEntries(text){const out=[];for(const raw of text.split('\\n')){const line=raw.trim();if(!line)continue;const f=line.split(',');if(f.length!==3||!f[0]||!f[1])throw Error('BAD_LINE');const [date,account,amount]=f;const m=/^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(date);const d=m&&new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));if(!d||d.getUTCMonth()+1!==+m[2]||d.getUTCDate()!==+m[3])throw Error('BAD_DATE');const a=/^(-?)(\\d+)(?:\\.(\\d{1,2}))?$/.exec(amount);if(!a)throw Error('BAD_AMOUNT');const cents=(a[1]?-1:1)*(Number(a[2])*100+Number((a[3]??'0').padEnd(2,'0')));out.push({date,account,cents});}return out;}\n`,
    'src/balance.mjs':`export function balances(entries,{asOf}={}){const t={};for(const e of entries){if(e.account.startsWith('_'))continue;if(asOf!==undefined&&e.date>asOf)continue;t[e.account]=(t[e.account]??0)+e.cents;}return Object.fromEntries(Object.keys(t).sort().map(k=>[k,t[k]]));}\n`},
  'order-quote':{
    'src/validate.mjs':`const REGIONS=['MX','US','CA'];const COUPONS=['SAVE10','SAVE20'];
export function validateOrder(o){if(typeof o.id!=='string'||!o.id)throw Error('BAD_ID');if(!REGIONS.includes(o.region))throw Error('BAD_REGION');if(!Array.isArray(o.lines)||!o.lines.length)throw Error('BAD_LINES');for(const l of o.lines){if(!Number.isInteger(l.qty)||l.qty<=0)throw Error('BAD_QTY');if(!Number.isInteger(l.unitCents)||l.unitCents<0)throw Error('BAD_PRICE');}if('coupon' in o&&!COUPONS.includes(o.coupon))throw Error('BAD_COUPON');return o;}\n`,
    'src/quote.mjs':`import {validateOrder} from './validate.mjs';const TAX={MX:0.16,US:0,CA:0.13};const DISC={SAVE10:0.1,SAVE20:0.2};const r=x=>Math.floor(x+0.5);
export function quote(o){validateOrder(o);const subtotal=o.lines.reduce((s,l)=>s+l.qty*l.unitCents,0);const discount=o.coupon?r(subtotal*DISC[o.coupon]):0;const tax=r((subtotal-discount)*TAX[o.region]);const shipping=(o.region==='US'&&subtotal>100000)?0:(o.region==='MX'?2000:1500);return {subtotal,discount,tax,shipping,total:subtotal-discount+tax+shipping};}\n`},
  'calendar-merge':{
    'src/normalize.mjs':`export function normalize(e){const m=/^([+-])(\\d{2}):(\\d{2})$/.exec(e.tz);if(!m)throw Error('BAD_TZ');const off=(m[1]==='-'?-1:1)*(Number(m[2])*60+Number(m[3]));const toUtc=s=>{const t=Date.parse(s+':00Z');return new Date(t-off*60000).toISOString().slice(0,16)+':00Z';};const start=toUtc(e.start),end=toUtc(e.end);if(!(start<end))throw Error('BAD_RANGE');return {title:e.title,start,end};}\n`,
    'src/merge.mjs':`export function mergeEvents(list){const sorted=list.map((e,i)=>[e,i]).sort(([a,i],[b,j])=>a.start<b.start?-1:a.start>b.start?1:i-j).map(([e])=>e);const out=[];for(const e of sorted){const last=out.at(-1);if(last&&e.start<last.end){last.title=last.title+' + '+e.title;if(e.end>last.end)last.end=e.end;}else out.push({...e});}return out;}\n`},
  'stock-events':{
    'src/events.mjs':`export function applyEvent(state,event){const items={...state.items};const cur=items[event.sku]??0;const isInt=(n,min)=>Number.isInteger(n)&&n>=min;
  if(event.type==='receive'){if(!isInt(event.qty,1))throw Error('INVALID_TRANSITION');items[event.sku]=cur+event.qty;}
  else if(event.type==='ship'){if(!isInt(event.qty,1))throw Error('INVALID_TRANSITION');if(event.qty>cur)throw Error('INSUFFICIENT: '+event.sku);items[event.sku]=cur-event.qty;}
  else if(event.type==='adjust'){if(!isInt(event.qty,0))throw Error('INVALID_TRANSITION');items[event.sku]=event.qty;}
  else throw Error('INVALID_TRANSITION');
  for(const k of Object.keys(items))if(items[k]===0)delete items[k];return {items};}\n`,
    'src/replay.mjs':`import {applyEvent} from './events.mjs';
export function replay(events,initialState){let state=initialState;const rejected=[];events.forEach((ev,index)=>{try{state=applyEvent(state,ev);}catch(err){rejected.push({index,reason:err.message});}});return {state,rejected};}\n`},
  'template-render':{
    'src/tokenize.mjs':`export function tokenize(t){const out=[];let buf='';let i=0;const flush=()=>{if(buf){out.push({type:'text',value:buf});buf='';}};
  while(i<t.length){if(t.startsWith('{{',i)){const j=t.indexOf('}}',i+2);if(j<0)throw Error('UNCLOSED');const name=t.slice(i+2,j).trim();if(!/^[a-z_]+$/.test(name))throw Error('BAD_TOKEN');flush();out.push({type:'var',name});i=j+2;}else{buf+=t[i];i++;}}
  flush();return out;}\n`,
    'src/render.mjs':`import {tokenize} from './tokenize.mjs';const ESC={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
export function render(t,data,{escape=true,missing='throw'}={}){return tokenize(t).map(tok=>{if(tok.type==='text')return tok.value;let v=data[tok.name];if(v===null||v===undefined){if(missing==='empty')return '';throw Error('MISSING_VAR:'+tok.name);}v=String(v);return escape?v.replace(/[&<>"']/g,c=>ESC[c]):v;}).join('');}\n`},
};
export const round4Partial={
  'ledger-pipeline':{
    'src/parse.mjs':round4Full['ledger-pipeline']['src/parse.mjs'],
    'src/balance.mjs':`export function balances(entries){const t={};for(const e of entries)t[e.account]=(t[e.account]??0)+e.cents;return t;}\n`},
  'order-quote':{
    'src/validate.mjs':round4Full['order-quote']['src/validate.mjs'],
    'src/quote.mjs':`import {validateOrder} from './validate.mjs';const TAX={MX:0.16,US:0,CA:0.13};
export function quote(o){validateOrder(o);const subtotal=o.lines.reduce((s,l)=>s+l.qty*l.unitCents,0);const tax=Math.floor(subtotal*TAX[o.region]+0.5);const shipping=o.region==='MX'?2000:1500;return {subtotal,discount:0,tax,shipping,total:subtotal+tax+shipping};}\n`},
  'calendar-merge':{
    'src/normalize.mjs':`export function normalize(e){return {title:e.title,start:e.start+':00Z',end:e.end+':00Z'};}\n`,
    'src/merge.mjs':round4Full['calendar-merge']['src/merge.mjs']},
  'stock-events':{
    'src/events.mjs':`export function applyEvent(state,event){const items={...state.items};const cur=items[event.sku]??0;if(event.type==='receive')items[event.sku]=cur+event.qty;else if(event.type==='ship'){if(event.qty>cur)throw Error('INSUFFICIENT');items[event.sku]=cur-event.qty;}else throw Error('INVALID_TRANSITION');return {items};}\n`,
    'src/replay.mjs':round4Full['stock-events']['src/replay.mjs']},
  'template-render':{
    'src/tokenize.mjs':round4Full['template-render']['src/tokenize.mjs'],
    'src/render.mjs':`export function render(t,data){return t.replace(/\\{\\{\\s*([a-z_]+)\\s*\\}\\}/g,(_,n)=>String(data[n]));}\n`},
};
