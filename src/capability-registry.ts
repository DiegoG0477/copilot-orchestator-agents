import {readFileSync,readdirSync,realpathSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as z from 'zod/v4';
import {CAPABILITY_PHASES} from './capability-phase.js';
export const CAPABILITY_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const manifestSchema=z.object({id:z.string().regex(/^[a-z0-9-]+$/),kind:z.enum(['builtin','overlay','workflow','resource']),version:z.string(),designDriver:z.enum(['openai-frontend','taste','gpt-taste']).optional(),description:z.string(),roles:z.array(z.string()),phases:z.array(z.enum(CAPABILITY_PHASES)).optional(),body:z.string().optional(),priority:z.number(),contextCost:z.enum(['tiny','small','medium','large']),autoApply:z.enum(['always','high-confidence','explicit']),conflicts:z.array(z.string()).default([]),requires:z.array(z.string()).default([]),triggers:z.object({intents:z.array(z.string()).default([]),negativeIntents:z.array(z.string()).optional(),fileGlobs:z.array(z.string()).optional(),frameworks:z.array(z.string()).optional(),languages:z.array(z.string()).optional(),signals:z.array(z.string()).optional()}).default({intents:[]}),source:z.object({repository:z.string(),path:z.string(),commit:z.string().regex(/^[a-f0-9]{40}$/),license:z.enum(['MIT','Apache-2.0']),sha256:z.string().regex(/^[a-f0-9]{64}$/),importedAt:z.string()}).optional()});
export type CapabilityManifest=z.infer<typeof manifestSchema>;
export function loadCapabilityManifests(dir:string){const catalog=readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>manifestSchema.parse(JSON.parse(readFileSync(path.join(dir,f),'utf8')))).sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id));
  if(new Set(catalog.map(c=>c.id)).size!==catalog.length)throw new Error('CAPABILITY_MANIFEST_INVALID: duplicate ID');
  for(const c of catalog)for(const id of [...c.requires,...c.conflicts])if(!catalog.some(x=>x.id===id))throw new Error('CAPABILITY_MANIFEST_INVALID: missing relationship '+id);
  return catalog;
}
let cached:CapabilityManifest[]|undefined;
const bodyReads=new Map<string,number>();
export function capabilityReadCounts(){return Object.fromEntries(bodyReads);}
export function capabilityRegistry(){
  if(!cached)cached=loadCapabilityManifests(path.join(CAPABILITY_ROOT,'capabilities/manifests'));
  return cached;
}
export const CAPABILITY_ALIASES:Record<string,string>={'systematic-debugging':'debug-pack',ui:'ui-core','frontend-design':'frontend-quality','design-taste-frontend':'taste','web-design-audit':'web-design-guidelines','react-next-best-practices':'react-best-practices'};
export function canonicalCapabilityIds(ids:string[]){const catalog=capabilityRegistry();const resolved=[...new Set(ids.map(id=>CAPABILITY_ALIASES[id]??id))];for(const id of resolved)if(!catalog.some(c=>c.id===id))throw new Error('Unknown orchestrator plugin/capability '+id);return catalog.filter(c=>resolved.includes(c.id)).map(c=>c.id);}
export function capabilityBody(id:string){const c=capabilityRegistry().find(c=>c.id===id);if(!c)throw new Error('Unknown capability '+id);if(!c.body)return '';
  const target=realpathSync(path.resolve(CAPABILITY_ROOT,c.body));if(!target.startsWith(CAPABILITY_ROOT+path.sep))throw new Error('CAPABILITY_SOURCE_DENIED');const text=readFileSync(target,'utf8');bodyReads.set(id,(bodyReads.get(id)??0)+1);
  if(c.source && createHash('sha256').update(text).digest('hex')!==c.source.sha256)throw new Error('CAPABILITY_CHECKSUM_MISMATCH: '+id);return text;
}
export function vendorStatus(){return capabilityRegistry().filter(c=>c.source).map(c=>{try{capabilityBody(c.id);if(c.id==='react-best-practices'){const dir=path.join(CAPABILITY_ROOT,'third_party/react-best-practices');const checks=JSON.parse(readFileSync(path.join(dir,'CHECKSUMS.json'),'utf8'));for(const [file,expected] of Object.entries(checks)){if(file.includes('..')||path.isAbsolute(file))throw new Error('Invalid rule path');if(createHash('sha256').update(readFileSync(path.join(dir,file))).digest('hex')!==expected)throw new Error('CAPABILITY_CHECKSUM_MISMATCH: '+file);}}return {id:c.id,source:c.source,status:'verified'};}catch(e){return {id:c.id,source:c.source,status:'invalid',error:String(e)};}});}
