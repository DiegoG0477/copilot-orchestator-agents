// Reference solutions used only to validate calibration oracles (scripts/validate-calibration-oracles.mjs).
// They are never shown to any benchmark client.
export const referenceSolutions={
  'csv-line':`export function parseCsvLine(line){
  if(typeof line!=='string')throw Error('INVALID_CSV');
  const out=[];let cur='',q=false;
  for(let i=0;i<line.length;i++){const c=line[i];
    if(q){if(c==='"'){if(line[i+1]==='"'){cur+='"';i++;}else q=false;}else cur+=c;}
    else{if(c==='"')q=true;else if(c===','){out.push(cur);cur='';}else cur+=c;}}
  if(q)throw Error('INVALID_CSV');out.push(cur);return out;}\n`,
  'roman-numerals':`const pairs=[[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']];
export function toRoman(n){if(!Number.isInteger(n)||n<1||n>3999)throw Error('INVALID_NUMBER');let r='';for(const [v,s] of pairs)while(n>=v){r+=s;n-=v;}return r;}
export function fromRoman(text){
  if(typeof text!=='string'||!/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(text)||text==='')throw Error('INVALID_ROMAN');
  let i=0,total=0;for(const [v,s] of pairs){while(text.startsWith(s,i)){total+=v;i+=s.length;}}return total;}\n`,
  'duration-format':`export function formatDuration(ms){
  if(!Number.isSafeInteger(ms)||ms<0)throw Error('INVALID_DURATION');
  const s=Math.floor(ms/1000),h=Math.floor(s/3600),m=Math.floor((s%3600)/60),sec=s%60;
  const p=n=>String(n).padStart(2,'0');
  if(h>0)return h+'h '+p(m)+'m '+p(sec)+'s';if(m>0)return m+'m '+p(sec)+'s';return sec+'s';}\n`,
  'semver-compare':`const core=/^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$/;
function parse(v){const m=typeof v==='string'&&core.exec(v);if(!m)throw Error('INVALID_VERSION');return {nums:[Number(m[1]),Number(m[2]),Number(m[3])],pre:m[4]?m[4].split('.'):null};}
function cmpId(a,b){const na=/^\\d+$/.test(a),nb=/^\\d+$/.test(b);if(na&&nb)return Math.sign(Number(a)-Number(b));if(na)return -1;if(nb)return 1;return a<b?-1:a>b?1:0;}
export function compareSemver(a,b){const x=parse(a),y=parse(b);
  for(let i=0;i<3;i++)if(x.nums[i]!==y.nums[i])return x.nums[i]<y.nums[i]?-1:1;
  if(!x.pre&&!y.pre)return 0;if(!x.pre)return 1;if(!y.pre)return -1;
  for(let i=0;i<Math.min(x.pre.length,y.pre.length);i++){const c=cmpId(x.pre[i],y.pre[i]);if(c)return c;}
  return Math.sign(x.pre.length-y.pre.length);}\n`,
  'wrap-text':`export function wrapText(text,width){
  if(!Number.isInteger(width)||width<1)throw Error('INVALID_WIDTH');
  const words=String(text).split(/\\s+/).filter(Boolean);const lines=[];let cur='';
  for(let w of words){
    while(w.length>width){if(cur){lines.push(cur);cur='';}lines.push(w.slice(0,width));w=w.slice(width);}
    if(!cur)cur=w;else if((cur+' '+w).length<=width)cur+=' '+w;else{lines.push(cur);cur=w;}}
  if(cur)lines.push(cur);return lines;}\n`,
  'price-rounding':`export function roundPrice(amount){return Number(Math.round(Number(amount+'e2'))+'e-2');}\n`,
  'greeting-message':`export function greetingFor(name){return name?'Hola, '+name+'!':'Hola!';}\n`,
  'result-ranking':`export function rankResults(items){return [...items].sort((a,b)=>((b.score??b.hits)-(a.score??a.hits))||(a.id<b.id?-1:a.id>b.id?1:0));}\n`,
  'retry-backoff':`export function retryDelay(attempt){return Math.min(100*2**attempt,5000);}\n`,
  'display-name':`export function displayName(u){if(u.first!==undefined)return (u.first.trim()+' '+u.last.trim()).trim();return u.name;}\n`,
  'key-codec':`export function buildKey(tenant,id){if(!tenant||!id)throw Error('INVALID_KEY_PART');return tenant+'|'+id;}\n`,
  'path-codec':`export function buildPath(folder,name){if(!folder||!name)throw Error('INVALID_PATH_PART');return folder+'/'+name;}\n`,
  'ref-codec':`export function encodeRef(kind,id){if(!kind||!id)throw Error('INVALID_REF_PART');return kind+'~'+id;}\n`,
  'token-codec':`export function makeToken(userId,scope){if(!userId||!scope)throw Error('INVALID_TOKEN_PART');return userId+'.'+scope;}\n`,
  'slug-codec':`export function toSlug(title){const w=String(title??'').toLowerCase().match(/[a-z0-9]+/g);if(!w)throw Error('INVALID_TITLE');return w.join('_');}\n`,
};
