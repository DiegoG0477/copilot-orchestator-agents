import {createHash} from 'node:crypto';
export function canonicalJson(value:any):string{return JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);}
export const contentHash=(v:any)=>createHash('sha256').update(typeof v==='string'?v:canonicalJson(v)).digest('hex');
export function promptFrame(role:string,contracts:string,plugins:Array<{id:string;priority:number;text:string}>,capsule:any,dynamic:string,priorCapsuleHash?:string){
  const stable=`ROLE ${role}\n${contracts}\nCAPABILITY OVERLAYS\n${[...plugins].sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id)).map(p=>`[${p.id}]\n${p.text}`).join('\n\n')}\nOUTPUT CONTRACT: preserve structured evidence; current task/DEC/PLAN/VALID outrank handoff narrative.`;
  const {instruction:_instruction,...durable}=capsule??{};
  const capsuleHash=contentHash(durable),unchanged=priorCapsuleHash===capsuleHash;
  const task=unchanged?`CAPSULE_DELTA unchanged; capsuleHash=${capsuleHash}`:`CURRENT DURABLE TASK\n${canonicalJson(durable)}`;
  const variable=task+'\nEXACT NEXT ACTION\n'+dynamic;
  return {prompt:stable+'\n'+variable,stablePrefixHash:contentHash(stable),capsuleHash,dynamicSectionHash:contentHash(variable),continuationDelta:unchanged,stablePromptTokens:Math.ceil(stable.length/4),capsuleTokens:unchanged?0:Math.ceil(canonicalJson(durable).length/4),retrievalTokens:0,historyTokens:Math.ceil(dynamic.length/4)};
}
