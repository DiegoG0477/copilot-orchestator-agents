// Round-3 reference (complete) and partial solutions, used only to validate graded oracles.
// Partial = satisfies some assertions but not all; it must score strictly between 0 and 1.
export const round3Full={
  'stock-reserve':`export function reserveStock(stock,qty,opts={}){
  if(!Number.isInteger(stock)||stock<0)throw Error('INVALID_STOCK');
  if(!Number.isInteger(qty)||qty<=0)throw Error('INVALID_QTY');
  if(qty<=stock)return {reserved:qty,remaining:stock-qty};
  if(opts.partial===true)return {reserved:stock,remaining:0};
  throw Error('INSUFFICIENT');}\n`,
  'invoice-totals':`export function invoiceTotal(lines,{taxRate=0,discount=0}={}){
  const r=x=>Math.floor(x+0.5);let sub=0;
  for(const l of lines){if(!Number.isInteger(l.qty)||l.qty<=0||!Number.isInteger(l.unitCents)||l.unitCents<0)throw Error('INVALID_LINE');sub+=l.qty*l.unitCents;}
  const afterDisc=sub-r(sub*discount);return afterDisc+r(afterDisc*taxRate);}\n`,
  'free-slots':`export function freeSlots(busy,dayStart,dayEnd,minLen){
  for(const [s,e] of busy)if(!Number.isInteger(s)||!Number.isInteger(e)||s>=e)throw Error('INVALID_BUSY');
  const iv=busy.map(([s,e])=>[Math.max(s,dayStart),Math.min(e,dayEnd)]).filter(([s,e])=>s<e).sort((a,b)=>a[0]-b[0]);
  const merged=[];for(const [s,e] of iv){const last=merged.at(-1);if(last&&s<=last[1])last[1]=Math.max(last[1],e);else merged.push([s,e]);}
  const gaps=[];let cur=dayStart;for(const [s,e] of merged){if(s>cur)gaps.push([cur,s]);cur=Math.max(cur,e);}
  if(cur<dayEnd)gaps.push([cur,dayEnd]);return gaps.filter(([s,e])=>e-s>=minLen);}\n`,
  'password-rules':`export function checkPassword(pw,user){
  if(typeof pw!=='string')throw Error('INVALID_INPUT');const v=[];
  if(pw.length<8)v.push('TOO_SHORT');if(!/\\d/.test(pw))v.push('NO_DIGIT');if(!/[A-Z]/.test(pw))v.push('NO_UPPER');if(!/[a-z]/.test(pw))v.push('NO_LOWER');
  if(user&&pw.toLowerCase().includes(String(user).toLowerCase()))v.push('CONTAINS_USER');
  if(/(.)\\1\\1/.test(pw))v.push('TRIPLE_REPEAT');return v.sort();}\n`,
  'route-normalize':`export function normalizeRoute(path){
  if(typeof path!=='string'||!path.startsWith('/'))throw Error('INVALID_PATH');const out=[];
  for(const seg of path.split('/')){
    if(seg===''||seg==='.')continue;if(seg==='..'){out.pop();continue;}
    if(seg.startsWith(':')){if(!/^:[A-Za-z0-9_-]+$/.test(seg))throw Error('INVALID_SEGMENT');out.push(seg);continue;}
    if(!/^[A-Za-z0-9_-]+$/.test(seg))throw Error('INVALID_SEGMENT');out.push(seg.toLowerCase());}
  return '/'+out.join('/');}\n`,
  'string-utils-set':`export function capitalize(s){if(typeof s!=='string')throw Error('INVALID_STRING');return s.charAt(0).toUpperCase()+s.slice(1).toLowerCase();}
export function truncate(s,n,suffix='...'){if(n<suffix.length)throw Error('INVALID_LENGTH');if(s.length<=n)return s;return s.slice(0,n-suffix.length)+suffix;}
export function slugify(s){return s.normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');}
export function countWords(s){return s.split(/\\s+/).filter(Boolean).length;}
export function reverseWords(s){return s.split(/\\s+/).filter(Boolean).reverse().join(' ');}\n`,
  'date-helpers-set':`export function isLeapYear(y){return (y%4===0&&y%100!==0)||y%400===0;}
export function daysInMonth(y,m){if(!Number.isInteger(m)||m<1||m>12)throw Error('INVALID_MONTH');return [31,isLeapYear(y)?29:28,31,30,31,30,31,31,30,31,30,31][m-1];}
function parse(iso){const m=/^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(iso);if(!m)throw Error('INVALID_DATE');return new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));}
export function addDays(iso,n){const d=parse(iso);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export function weekdayEs(iso){const names=['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];return names[parse(iso).getUTCDay()];}\n`,
  'number-format-set':`export function formatThousands(n){if(!Number.isInteger(n))throw Error('INVALID_NUMBER');return (n<0?'-':'')+String(Math.abs(n)).replace(/\\B(?=(\\d{3})+(?!\\d))/g,',');}
export function clampPercent(n){if(!Number.isFinite(n))throw Error('INVALID_NUMBER');return Math.min(100,Math.max(0,n));}
export function parseIntStrict(s){if(typeof s!=='string'||!/^-?\\d+$/.test(s))throw Error('INVALID_INT');return Number(s);}
export function roundTo(n,d){if(!Number.isInteger(d)||d<0||d>10)throw Error('INVALID_DECIMALS');const f=10**d;return Math.sign(n)*Math.round(Math.abs(n)*f+1e-9)/f;}\n`,
  'array-utils-set':`export function chunk(a,n){if(!Number.isInteger(n)||n<1)throw Error('INVALID_SIZE');const out=[];for(let i=0;i<a.length;i+=n)out.push(a.slice(i,i+n));return out;}
export function zipShort(a,b){const n=Math.min(a.length,b.length);return Array.from({length:n},(_,i)=>[a[i],b[i]]);}
export function flattenDepth(a,d){return d<=0?[...a]:a.reduce((acc,x)=>Array.isArray(x)?acc.concat(flattenDepth(x,d-1)):acc.concat([x]),[]);}
export function uniqueBy(a,f){const seen=new Set();return a.filter(x=>{const k=f(x);if(seen.has(k))return false;seen.add(k);return true;});}\n`,
  'math-set':`function intArg(n){if(!Number.isSafeInteger(n)||n<0)throw Error('INVALID_INT');return n;}
export function gcd(a,b){a=intArg(a);b=intArg(b);while(b){[a,b]=[b,a%b];}return a;}
export function lcm(a,b){a=intArg(a);b=intArg(b);if(a===0||b===0)return 0;return a/gcd(a,b)*b;}
export function isPrime(n){n=intArg(n);if(n<2)return false;for(let d=2;d*d<=n;d++)if(n%d===0)return false;return true;}
export function factorial(n){n=intArg(n);if(n>20)throw Error('OVERFLOW');let r=1;for(let i=2;i<=n;i++)r*=i;return r;}
export function fibonacci(n){n=intArg(n);let a=0,b=1;for(let i=0;i<n;i++)[a,b]=[b,a+b];return a;}\n`,
  'order-status-map':`import {STATUS} from './lib/contract.mjs';
export function mapOrder(order){if(typeof order!=='object'||order===null)throw Error('INVALID_ORDER');
  if(!Object.hasOwn(STATUS,order.code))throw Error('UNKNOWN_CODE');
  if(!Number.isInteger(order.qty)||order.qty<=0)throw Error('INVALID_QTY');
  const s=STATUS[order.code];return {status:s.status,label:s.label,shippable:s.shippable&&order.qty>0};}\n`,
  'event-routing':`import {REGISTRY} from './lib/contract.mjs';
export function routeEvent(event){if(event.type==='ping')return {queue:'health',key:null,value:null};
  if(!Object.hasOwn(REGISTRY,event.type))throw Error('UNKNOWN_EVENT');const r=REGISTRY[event.type];
  if(!(r.key in (event.payload??{})))throw Error('MISSING_KEY');return {queue:r.queue,key:r.key,value:event.payload[r.key]};}\n`,
  'price-tiers':`import {TIERS} from './lib/contract.mjs';
export function priceFor(units,customerTier){
  if(!['standard','vip'].includes(customerTier))throw Error('UNKNOWN_TIER');
  if(!Number.isInteger(units)||units<0)throw Error('INVALID_UNITS');
  const t=[...TIERS].sort((a,b)=>a.minUnits-b.minUnits).filter(x=>x.minUnits<=units).at(-1);
  const afterTier=Math.floor(units*t.unitCents*(100-t.discount)/100+0.5);
  return customerTier==='vip'?Math.floor(afterTier*0.95+0.5):afterTier;}\n`,
  'permission-inherit':`import {ROLES} from './lib/contract.mjs';
export function can(role,action){if(!Object.hasOwn(ROLES,role))throw Error('UNKNOWN_ROLE');
  for(let r=role;r;r=ROLES[r].parent){const a=ROLES[r].actions;if(a.includes('*')||a.includes(action))return true;}return false;}\n`,
  'unit-scale':`import {FACTORS} from './lib/contract.mjs';
export function convert(value,from,to){if(!Number.isFinite(value))throw Error('INVALID_VALUE');
  if(!Object.hasOwn(FACTORS,from)||!Object.hasOwn(FACTORS,to))throw Error('UNKNOWN_UNIT');
  const f=FACTORS[from],t=FACTORS[to];if(f.family!==t.family)throw Error('INCOMPATIBLE');
  const p=10**t.digits;return Math.round(value*f.base/t.base*p)/p;}\n`,
};
// Partial solutions: each satisfies a strict subset of its oracle's assertions.
export const round3Partial={
  'stock-reserve':`export function reserveStock(stock,qty){if(qty<=stock)return {reserved:qty,remaining:stock-qty};throw Error('INSUFFICIENT');}\n`,
  'invoice-totals':`export function invoiceTotal(lines,{taxRate=0}={}){let sub=0;for(const l of lines)sub+=l.qty*l.unitCents;return sub+Math.floor(sub*taxRate+0.5);}\n`,
  'free-slots':`export function freeSlots(busy,dayStart,dayEnd){const s=[...busy].sort((a,b)=>a[0]-b[0]);const gaps=[];let cur=dayStart;for(const [a,b] of s){if(a>cur)gaps.push([cur,a]);cur=b;}if(cur<dayEnd)gaps.push([cur,dayEnd]);return gaps;}\n`,
  'password-rules':`export function checkPassword(pw,user){const v=[];if(pw.length<8)v.push('TOO_SHORT');if(!/\\d/.test(pw))v.push('NO_DIGIT');if(!/[A-Z]/.test(pw))v.push('NO_UPPER');if(!/[a-z]/.test(pw))v.push('NO_LOWER');return v;}\n`,
  'route-normalize':`export function normalizeRoute(path){if(!path.startsWith('/'))throw Error('INVALID_PATH');return '/'+path.split('/').filter(Boolean).join('/');}\n`,
  'string-utils-set':`export function capitalize(s){return s.charAt(0).toUpperCase()+s.slice(1).toLowerCase();}
export function truncate(s,n){return s.slice(0,n);}
export function slugify(s){return s.toLowerCase();}
export function countWords(s){return s.split(/\\s+/).filter(Boolean).length;}
export function reverseWords(s){return s.split(/\\s+/).filter(Boolean).reverse().join(' ');}\n`,
  'date-helpers-set':`export function isLeapYear(y){return (y%4===0&&y%100!==0)||y%400===0;}
export function daysInMonth(y,m){return [31,isLeapYear(y)?29:28,31,30,31,30,31,31,30,31,30,31][m-1];}
export function addDays(iso){return iso;}
export function weekdayEs(){return 'lunes';}\n`,
  'number-format-set':`export function formatThousands(n){return String(n).replace(/\\B(?=(\\d{3})+(?!\\d))/g,',');}
export function clampPercent(n){return Math.min(100,Math.max(0,n));}
export function parseIntStrict(s){return Number(s);}
export function roundTo(n,d){const f=10**d;return Math.round(n*f)/f;}\n`,
  'array-utils-set':`export function chunk(a,n){if(n<1)throw Error('INVALID_SIZE');const out=[];for(let i=0;i<a.length;i+=n)out.push(a.slice(i,i+n));return out;}
export function zipShort(a,b){return a.map((x,i)=>[x,b[i]]);}
export function flattenDepth(a){return a.flat(Infinity);}
export function uniqueBy(a,f){const seen=new Set();return a.filter(x=>{const k=f(x);if(seen.has(k))return false;seen.add(k);return true;});}\n`,
  'math-set':`export function gcd(a,b){while(b){[a,b]=[b,a%b];}return a;}
export function lcm(a,b){if(a===0||b===0)return 0;return a/gcd(a,b)*b;}
export function isPrime(n){return n>=2&&n%2!==0;}
export function factorial(n){let r=1;for(let i=2;i<=n;i++)r*=i;return r;}
export function fibonacci(n){return n;}\n`,
  'order-status-map':`import {STATUS} from './lib/contract.mjs';
export function mapOrder(order){const s=STATUS[order.code];return {status:s.status,label:s.label,shippable:s.shippable};}\n`,
  'event-routing':`import {REGISTRY} from './lib/contract.mjs';
export function routeEvent(event){const r=REGISTRY[event.type];if(!r)throw Error('UNKNOWN_EVENT');return {queue:r.queue,key:r.key,value:event.payload[r.key]};}\n`,
  'price-tiers':`export function priceFor(units){return units*1000;}\n`,
  'permission-inherit':`import {ROLES} from './lib/contract.mjs';
export function can(role,action){return ROLES[role].actions.includes(action)||ROLES[role].actions.includes('*');}\n`,
  'unit-scale':`import {FACTORS} from './lib/contract.mjs';
export function convert(value,from,to){return value*FACTORS[from].base/FACTORS[to].base;}\n`,
};
