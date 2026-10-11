// Round-2 reference solutions (oracle validation only) and naive first-pass candidates.
// A naive candidate for first-pass-trap tasks must FAIL its oracle; that is what makes the trap real.
export const round2References={
  'dedupe-keep-last':`export function dedupeKeepLast(items,key){const last=new Map();items.forEach((i,idx)=>last.set(i[key],idx));return items.filter((i,idx)=>last.get(i[key])===idx);}\n`,
  'clamp-swapped-bounds':`export function clampRange(n,lo,hi){if(![n,lo,hi].every(Number.isFinite))throw Error('INVALID_RANGE');const a=Math.min(lo,hi),b=Math.max(lo,hi);return Math.min(Math.max(n,a),b);}\n`,
  'escape-order':`export function escapeField(s){if(typeof s!=='string')throw Error('INVALID_FIELD');return s.replace(/\\\\/g,'\\\\\\\\').replace(/\\|/g,'\\\\|').replace(/\\n/g,'\\\\n');}\n`,
  'split-keep-empty':`export function splitFields(line,sep){if(typeof sep!=='string'||sep.length!==1)throw Error('INVALID_SEPARATOR');return line.split(sep);}\n`,
  'sort-nulls-stable':`export function rankByValue(items){const idx=items.map((x,i)=>[x,i]);idx.sort(([a,i],[b,j])=>{const an=a.value==null,bn=b.value==null;if(an&&bn)return i-j;if(an)return 1;if(bn)return -1;if(a.value!==b.value)return b.value-a.value;return i-j;});return idx.map(([x])=>x);}\n`,
  'record-line':`import {SEP,VERSION} from './lib/format/constants.mjs';export function encodeRecord(fields){if(!Array.isArray(fields)||!fields.length||fields.some(f=>typeof f!=='string'||f===''))throw Error('INVALID_FIELDS');return VERSION+SEP+fields.join(SEP);}\n`,
  'checksum-envelope':`import {PREFIX,SUFFIX} from './lib/transport/envelope.mjs';export function wrapPayload(text){if(typeof text!=='string'||text==='')throw Error('INVALID_PAYLOAD');return PREFIX+text+SUFFIX;}\n`,
  'tag-namespace':`export function namespaceTag(ns,name){for(const p of [ns,name])if(typeof p!=='string'||p===''||/\\s/.test(p))throw Error('INVALID_TAG_PART');return 'ix.'+ns+'/'+name;}\n`,
  'hash-prefix':`import {NS} from './lib/cache/keys.mjs';export function keyFor(name){if(typeof name!=='string'||name==='')throw Error('INVALID_NAME');return NS+'::'+name;}\n`,
  'money-wire':`import {PREFIX} from './lib/wire/money.mjs';export function toWire(amount){if(!Number.isInteger(amount)||amount<0)throw Error('INVALID_AMOUNT');return PREFIX+amount;}\n`,
  'default-zone':`export function formatStamp(iso,zone='UTC'){const p=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(iso)).reduce((o,x)=>(o[x.type]=x.value,o),{});return p.year+'-'+p.month+'-'+p.day+' '+p.hour+':'+p.minute;}\n`,
  'empty-average':`export function average(values){return values.length?values.reduce((a,b)=>a+b,0)/values.length:null;}\n`,
  'tie-order-users':`export function sortUsers(users){return [...users].sort((a,b)=>a.age-b.age||(a.n<b.n?-1:a.n>b.n?1:0));}\n`,
  'bytes-human':`export function humanBytes(n){if(n<1024)return n+' B';if(n<1024**2)return (n/1024).toFixed(1)+' KB';return (n/1024**2).toFixed(1)+' MB';}\n`,
  'plural-es':`export function pluralEs(word,count){return count===1?word:(/[aeiou]$/.test(word)?word+'s':word+'es');}\n`,
};
export const round2Naive={
  'dedupe-keep-last':`export function dedupeKeepLast(items,key){const seen=new Set();return items.filter(i=>{const k=i[key];if(seen.has(k))return false;seen.add(k);return true;});}\n`,
  'clamp-swapped-bounds':`export function clampRange(n,lo,hi){if(![n,lo,hi].every(Number.isFinite))throw Error('INVALID_RANGE');return Math.min(Math.max(n,lo),hi);}\n`,
  'escape-order':`export function escapeField(s){if(typeof s!=='string')throw Error('INVALID_FIELD');return s.replace(/\\|/g,'\\\\|').replace(/\\\\/g,'\\\\\\\\').replace(/\\n/g,'\\\\n');}\n`,
  'split-keep-empty':`export function splitFields(line,sep){if(typeof sep!=='string'||sep.length!==1)throw Error('INVALID_SEPARATOR');return line.split(sep).filter(Boolean);}\n`,
  'sort-nulls-stable':`export function rankByValue(items){return [...items].sort((a,b)=>(b.value||0)-(a.value||0));}\n`,
};
