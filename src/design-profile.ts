import * as z from 'zod/v4';
import {createHash} from 'node:crypto';
import {boundedFile} from './code-search.js';
import {saveArtifact,latestArtifact,loadArtifact} from './artifacts.js';
export const designProfileSchema=z.object({source:z.enum(['repo-design-md','derived','selected-reference']),sourceHash:z.string(),atmosphere:z.array(z.string()).default([]),palette:z.array(z.object({token:z.string(),value:z.string(),role:z.string()})).default([]),typography:z.object({families:z.array(z.string()).default([]),scale:z.record(z.string(),z.string()).optional(),rules:z.array(z.string()).default([])}).default({families:[],rules:[]}),spacing:z.array(z.string()).default([]),radii:z.array(z.string()).default([]),elevation:z.array(z.string()).default([]),componentRules:z.array(z.string()).default([]),layoutRules:z.array(z.string()).default([]),responsiveRules:z.array(z.string()).default([]),motionRules:z.array(z.string()).default([]),do:z.array(z.string()).default([]),dont:z.array(z.string()).default([]),pathOverrides:z.record(z.string(),z.unknown()).optional(),confidence:z.enum(['high','medium','low'])});
export type DesignProfile=z.infer<typeof designProfileSchema>;
export function parseDesignProfile(text:string){const sections:Record<string,string[]>={};let title='atmosphere';for(const line of text.split('\n')){if(/^#+\s/.test(line)){title=line.replace(/^#+\s*/,'').toLowerCase();continue;}if(line.trim())(sections[title]??=[]).push(line.replace(/^[-*]\s*/,''));}
  const pick=(regex:RegExp)=>Object.entries(sections).filter(([key])=>regex.test(key)).flatMap(([,lines])=>lines).slice(0,16);
  const palette=[...text.matchAll(/(?:--)?([\w-]+)\s*[:=]\s*(#[a-f\d]{3,8}|(?:rgb|hsl)a?\([^\n)]+\))/gi)].slice(0,32).map(m=>({token:m[1],value:m[2],role:'declared token'}));
  return designProfileSchema.parse({source:'repo-design-md',sourceHash:createHash('sha256').update(text).digest('hex'),atmosphere:pick(/atmosphere|visual|identity|brand/),palette,typography:{families:pick(/font|typograph|typeface/),rules:pick(/typograph/)},spacing:pick(/spac/),radii:pick(/radi|radius/),elevation:pick(/shadow|elevation/),componentRules:pick(/component/),layoutRules:pick(/layout|grid/),responsiveRules:pick(/responsive|breakpoint/),motionRules:pick(/motion|animation/),do:pick(/^do$|principle/),dont:pick(/don't|dont|avoid|anti-pattern/),confidence:'high'});
}
export async function discoverDesignProfile(workspace:string|undefined,task:any){
  if(!task.repo)return null;
  const existing=await latestArtifact(workspace,'DESIGN_PROFILE',task.id);
  try{const bytes=await boundedFile(task.repo,'DESIGN.md');if(bytes.length>64000)throw new Error('DESIGN_PROFILE_BOUNDED: narrow large design reference');const hash=createHash('sha256').update(bytes).digest('hex');if(existing?.payload.source==='repo-design-md'&&existing.payload.sourceHash===hash&&existing.metadata.requirementVersion===(task.requirementVersion||1))return existing;
    const saved=await saveArtifact(workspace,'DESIGN_PROFILE',parseDesignProfile(bytes.toString('utf8')),{taskId:task.id,requirementVersion:task.requirementVersion||1,repo:task.repo});return loadArtifact(workspace,saved.artifactId);
  }catch(error:any){if(error.code!=='ENOENT')throw error;return existing?.metadata.requirementVersion===(task.requirementVersion||1)&&existing.payload.source!=='repo-design-md'?existing:null;}
}
