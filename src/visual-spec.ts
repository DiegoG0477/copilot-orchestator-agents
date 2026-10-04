import {ContextBudgetManager,sessionContextBudgets,sessionPromptFrames} from './context-budget.js';
import {promptFrame} from './prompt-frame.js';
import * as z from 'zod/v4';
import {randomUUID,createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {boundedFile} from './code-search.js';
import {saveArtifact,latestArtifact} from './artifacts.js';
import {sourceFingerprint} from './debug.js';
import {resolveModelProfile} from './models.js';
import {attachTurnTelemetry,safeUsageSnapshot} from './telemetry.js';
import {saveRun} from './state.js';
export const visualSpecSchema=z.object({sourceId:z.string(),viewport:z.object({width:z.number().int().positive().max(8192),height:z.number().int().positive().max(8192)}),sections:z.array(z.object({id:z.string(),bounds:z.unknown().optional(),hierarchy:z.array(z.string()),copy:z.array(z.string()),layout:z.string(),spacing:z.array(z.string()),colors:z.array(z.string()),typography:z.array(z.string()),assets:z.array(z.string()),interactions:z.array(z.string())})).max(50),globalTokens:z.record(z.string(),z.unknown()),ambiguities:z.array(z.string())});
export function pngCrc(bytes:Buffer){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
export function pngPixels(bytes:Buffer){if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new Error('VISUAL_FORMAT_UNAVAILABLE: PNG required');let width=0,height=0,channels=0;const parts:Buffer[]=[];
  for(let at=8;at+12<=bytes.length;){const length=bytes.readUInt32BE(at),type=bytes.toString('ascii',at+4,at+8);if(length>bytes.length-at-12)throw new Error('VISUAL_INVALID_PNG');const data=bytes.subarray(at+8,at+8+length);if(pngCrc(bytes.subarray(at+4,at+8+length))!==bytes.readUInt32BE(at+8+length))throw new Error('VISUAL_INVALID_PNG_CRC');if(type==='IHDR'&&length!==13)throw new Error('VISUAL_INVALID_PNG');if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);channels=({0:1,2:3,4:2,6:4} as Record<number,number>)[data[9]];if(data[8]!==8||data[10]!==0||data[11]!==0||data[12]!==0||!channels||!width||!height||width*height>4_000_000)throw new Error('VISUAL_FORMAT_UNAVAILABLE: bounded 8-bit noninterlaced PNG required');}if(type==='IDAT')parts.push(data);at+=12+length;}
  const row=width*channels,raw=inflateSync(Buffer.concat(parts),{maxOutputLength:height*(row+1)});if(raw.length!==height*(row+1))throw new Error('VISUAL_INVALID_PNG');const decoded=Buffer.alloc(height*row),rgba=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++){const filter=raw[y*(row+1)];if(filter>4)throw new Error('VISUAL_INVALID_FILTER');for(let x=0;x<row;x++){const left=x>=channels?decoded[y*row+x-channels]:0,up=y?decoded[(y-1)*row+x]:0,ul=y&&x>=channels?decoded[(y-1)*row+x-channels]:0;const p=left+up-ul,pa=Math.abs(p-left),pb=Math.abs(p-up),pc=Math.abs(p-ul);const pred=filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):pa<=pb&&pa<=pc?left:pb<=pc?up:ul;decoded[y*row+x]=(raw[y*(row+1)+1+x]+pred)&255;}}
  for(let i=0;i<width*height;i++){const s=i*channels,t=i*4;rgba[t]=decoded[s];rgba[t+1]=channels<3?decoded[s]:decoded[s+1];rgba[t+2]=channels<3?decoded[s]:decoded[s+2];rgba[t+3]=channels===2?decoded[s+1]:channels===4?decoded[s+3]:255;}return {width,height,rgba};
}
export function perceptualMetrics(a:{width:number;height:number;rgba:Buffer},b:{width:number;height:number;rgba:Buffer}){
  if(a.width!==b.width||a.height!==b.height)throw new Error('VISUAL_VIEWPORT_MISMATCH');
  const histA=new Float64Array(64),histB=new Float64Array(64);let ssim=0,pixels=0;
  const sample=(rgba:Buffer,i:number)=>{const alpha=rgba[i+3]/255;return [rgba[i]*alpha+255*(1-alpha),rgba[i+1]*alpha+255*(1-alpha),rgba[i+2]*alpha+255*(1-alpha)];};
  for(let y=0;y<a.height;y+=8)for(let x=0;x<a.width;x+=8){let n=0,sa=0,sb=0,aa=0,bb=0,ab=0;
    for(let dy=y;dy<Math.min(y+8,a.height);dy++)for(let dx=x;dx<Math.min(x+8,a.width);dx++){
      const i=(dy*a.width+dx)*4,ca=sample(a.rgba,i),cb=sample(b.rgba,i);
      const bucket=(c:number[])=>Math.min(3,Math.floor(c[0]/64))*16+Math.min(3,Math.floor(c[1]/64))*4+Math.min(3,Math.floor(c[2]/64));histA[bucket(ca)]++;histB[bucket(cb)]++;
      const la=.2126*ca[0]+.7152*ca[1]+.0722*ca[2],lb=.2126*cb[0]+.7152*cb[1]+.0722*cb[2];n++;sa+=la;sb+=lb;aa+=la*la;bb+=lb*lb;ab+=la*lb;
    }
    const ma=sa/n,mb=sb/n,va=Math.max(0,aa/n-ma*ma),vb=Math.max(0,bb/n-mb*mb),cov=ab/n-ma*mb,c1=2.55**2,c2=7.65**2;
    ssim+=n*((2*ma*mb+c1)*(2*cov+c2))/((ma*ma+mb*mb+c1)*(va+vb+c2));pixels+=n;
  }
  return {ssim:Math.max(-1,Math.min(1,ssim/pixels)),colorHistogramIntersection:histA.reduce((total,n,i)=>total+Math.min(n,histB[i]),0)/pixels,method:'8x8 local luminance SSIM; 4-bin RGB histogram; alpha composited over white',diagnosticOnly:true};
}
export async function visualCompare(workspace:string|undefined,task:any,referencePath:string,renderedPath:string,tolerance=.01){
  const reference=await boundedFile(task.repo,referencePath),render=await boundedFile(task.repo,renderedPath),a=pngPixels(reference),b=pngPixels(render);if(a.width!==b.width||a.height!==b.height)throw new Error('VISUAL_VIEWPORT_MISMATCH');let different=0,squares=0;for(let i=0;i<a.rgba.length;i++){const delta=Math.abs(a.rgba[i]-b.rgba[i]);if(delta>8)different++;squares+=delta*delta;}const rmse=Math.sqrt(squares/a.rgba.length)/255;
  return saveArtifact(workspace,'VISUAL_DIFF_PACK',{status:rmse<=tolerance?'PASS':'FAIL',rmse,perceptual:perceptualMetrics(a,b),changedChannelShare:different/a.rgba.length,viewport:{width:a.width,height:a.height},referenceHash:createHash('sha256').update(reference).digest('hex'),renderedHash:createHash('sha256').update(render).digest('hex'),sourceHash:await sourceFingerprint(task.repo),evidence:'pixel comparison of explicitly supplied screenshots; does not independently prove browser execution'},{taskId:task.id,requirementVersion:task.requirementVersion||1});
}
export async function assertVisualClaim(workspace:string|undefined,task:any,content:string){if(!/faithful match|pixel[- ]perfect|visually matches|fidelity (?:confirmed|verified)|fiel a la referencia/i.test(content))return;const a=await latestArtifact(workspace,'VISUAL_DIFF_PACK',task.id);if(!a||a.metadata.requirementVersion!==(task.requirementVersion||1)||a.payload.status!=='PASS'||a.payload.sourceHash!==await sourceFingerprint(task.repo))throw new Error('VISUAL_CLAIM_GUARD: fresh comparison evidence required; otherwise DEFERRED_VISUAL');}
export async function analyzeImage(workspace:string|undefined,task:any,file:string,client:any){
  const bytes=await boundedFile(task.repo,file),sourceId=createHash('sha256').update(bytes).digest('hex');
  if(!/\.(png|jpe?g|webp)$/i.test(file))throw new Error('VISUAL_IMAGE_FORMAT_DENIED');
  let profile;try{profile=await resolveModelProfile('scout');}catch(error){return saveArtifact(workspace,'VISUAL_DEFERRED',{status:'DEFERRED_VISUAL',reason:'vision profile unavailable',sourceId,detail:String(error)},{taskId:task.id,requirementVersion:task.requirementVersion||1});}const models=await client.listModels();const model=models.find((m:any)=>m.id===profile.model);if(!model?.capabilities?.supports?.vision)return saveArtifact(workspace,'VISUAL_DEFERRED',{status:'DEFERRED_VISUAL',reason:'configured scout has no advertised vision support',sourceId},{taskId:task.id,requirementVersion:task.requirementVersion||1});
  const staging=await mkdtemp(path.join(os.tmpdir(),'orch-vision-')),image=path.join(staging,'reference'+path.extname(file));let session:any,collector:any,before:any;
  try{await writeFile(image,bytes);const sessionId='vision-'+randomUUID();session=await client.createSession({sessionId,model:profile.model,workingDirectory:staging,tools:[],availableTools:[],sessionLimits:{maxAiCredits:30},onPermissionRequest:async()=>({kind:'denied-interactively-by-user'}),hooks:{onPreToolUse:async()=>({permissionDecision:'deny'})}});before=await safeUsageSnapshot(session);collector=attachTurnTelemetry(session,{workspace,taskId:task.id,sessionId});const frame=promptFrame('vision',`Analyze only the supplied image; no tool access. Return VISUAL_SPEC_JSON matching ${JSON.stringify(z.toJSONSchema(visualSpecSchema))}. Record ambiguities; do not invent invisible behavior.`,[],{taskId:task.id,requirementVersion:task.requirementVersion||1},`sourceId=${sourceId}`);const budget=new ContextBudgetManager();Object.assign(budget.used,{stablePromptTokens:frame.stablePromptTokens,capsuleTokens:frame.capsuleTokens,historyTokens:frame.historyTokens});sessionContextBudgets.set(sessionId,budget);sessionPromptFrames.set(sessionId,{stablePrefixHash:frame.stablePrefixHash,capsuleHash:frame.capsuleHash,dynamicSectionHash:frame.dynamicSectionHash});const response=await session.sendAndWait({prompt:frame.prompt,attachments:[{type:'file',path:image}]},120000);const line=String(response?.data?.content??'').match(/^VISUAL_SPEC_JSON:\s*(\{.*\})\s*$/m);if(!line)throw new Error('VISUAL_SPEC_INVALID');const spec=visualSpecSchema.parse(JSON.parse(line[1]));if(spec.sourceId!==sourceId)throw new Error('VISUAL_SOURCE_MISMATCH');const a=await saveArtifact(workspace,'VISUAL_SPEC',spec,{taskId:task.id,requirementVersion:task.requirementVersion||1});await saveRun(workspace,{runId:sessionId,kind:'visual.analysis',taskId:task.id,sessionId,artifactId:a.artifactId,createdAt:new Date().toISOString(),telemetry:collector.finish(before,await safeUsageSnapshot(session))});return a;
  }finally{await collector?.flushFailures();try{await session?.abort();await session?.disconnect();}finally{await rm(staging,{recursive:true,force:true});}}
}
