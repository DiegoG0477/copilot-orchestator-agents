import * as z from 'zod/v4';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { trustedProgram } from './commandpolicy.js';
import { loadArtifact, saveArtifact } from './artifacts.js';
import { consumeFreshAuthorizationDecision, loadTask } from './state.js';
import { currentWorkTurn, assertWorkTurn } from './turns.js';
import { redact } from './toolhealth.js';
const exec=promisify(execFile);
const cap=z.enum(['adb.read','adb.input','screenshot','docker.logs','localhost.http']);
export const deviceProfileSchema=z.object({
  device:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/),
  serial:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/).optional(),
  capabilities:z.array(cap).min(1).max(5),
  allowedPackages:z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/)).max(20).default([]),
  allowedContainers:z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/)).max(20).default([]),
  allowedHttp:z.array(z.object({origin:z.string(),pathPrefix:z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/)})).max(20).default([]),
  expiresAt:z.string().datetime(),
}).strict();
export const physicalOperationSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('adb.read'),property:z.enum(['ro.build.version.release','ro.build.version.sdk','ro.product.model','ro.product.cpu.abi'])}).strict(),
  z.object({kind:z.literal('adb.input'),package:z.string(),keyCode:z.enum(['19','20','21','22','23','66','85','126','127'])}).strict(),
  z.object({kind:z.literal('screenshot'),package:z.string()}).strict(),
  z.object({kind:z.literal('docker.logs'),container:z.string(),tail:z.number().int().min(1).max(200).default(100)}).strict(),
  z.object({kind:z.literal('localhost.http'),url:z.string().url()}).strict(),
]);
type Profile=z.infer<typeof deviceProfileSchema>;
type Operation=z.infer<typeof physicalOperationSchema>;
export function validateDeviceProfile(input:unknown,now=Date.now()):Profile {
  const profile=deviceProfileSchema.parse(input),expires=Date.parse(profile.expiresAt);
  if(expires<=now||expires>now+86400000)throw new Error('DEVICE_PROFILE_EXPIRED: grant must expire within 24 hours');
  if(profile.capabilities.some(c=>c.startsWith('adb')||c==='screenshot')&&!profile.serial)throw new Error('DEVICE_SERIAL_REQUIRED');
  if(profile.capabilities.some(c=>c==='adb.input'||c==='screenshot')&&!profile.allowedPackages.length)throw new Error('DEVICE_PACKAGE_BOUNDS_REQUIRED');
  for(const bound of profile.allowedHttp) {const u=new URL(bound.origin);if(u.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(u.hostname)||u.origin!==bound.origin||u.username||u.password)throw new Error('DEVICE_NETWORK_BOUNDS: only exact loopback HTTP origins are supported');}
  return profile;
}
export function physicalCommand(profile:Profile,input:unknown) {
  const op=physicalOperationSchema.parse(input);
  if(!profile.capabilities.includes(op.kind))throw new Error('PHYSICAL_CAPABILITY_DENIED');
  if(op.kind==='localhost.http') {
    const u=new URL(op.url);
    if(u.username||u.password||u.hash||u.search||/%|\\/.test(u.pathname)||!profile.allowedHttp.some(b=>u.origin===b.origin&&(u.pathname===b.pathPrefix||u.pathname.startsWith(b.pathPrefix.endsWith('/')?b.pathPrefix:b.pathPrefix+'/'))))throw new Error('PHYSICAL_NETWORK_DENIED');
    return {kind:'http' as const,url:u.href};
  }
  if(op.kind==='docker.logs') {
    if(!profile.allowedContainers.includes(op.container))throw new Error('PHYSICAL_CONTAINER_DENIED');
    return {kind:'exec' as const,program:'docker',args:['--host','unix:///var/run/docker.sock','logs','--tail',String(op.tail),'--timestamps',op.container],binary:false};
  }
  if(!profile.serial)throw new Error('DEVICE_SERIAL_REQUIRED');
  if('package' in op&&!profile.allowedPackages.includes(op.package))throw new Error('PHYSICAL_PACKAGE_DENIED');
  const prefix=['-H','127.0.0.1','-P','5037','-s',profile.serial];
  const args=op.kind==='adb.read'?['shell','getprop',op.property]:op.kind==='screenshot'?['exec-out','screencap','-p']:['shell','input','keyevent',op.keyCode];
  return {kind:'exec' as const,program:'adb',args:[...prefix,...args],binary:op.kind==='screenshot',foregroundPackage:'package' in op?op.package:undefined,prefix};
}
async function fetchLoopback(url:string):Promise<{status:number;body:Buffer}> {
  return new Promise((resolve,reject)=>{
    const req=http.get(url,{agent:false,timeout:5000,headers:{Accept:'application/json,text/plain'}},res=>{
      // No redirects, proxies, credentials, external DNS or unbounded bodies.
      const chunks:Buffer[]=[];let bytes=0;
      if((res.statusCode??0)>=300&&(res.statusCode??0)<400){res.destroy();reject(new Error('PHYSICAL_REDIRECT_DENIED'));return;}
      res.on('data',(b:Buffer)=>{bytes+=b.length;if(bytes>256*1024){res.destroy(new Error('PHYSICAL_OUTPUT_LIMIT'));return;}chunks.push(b);});
      res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode??0,body:Buffer.concat(chunks)}));
    });req.on('timeout',()=>req.destroy(new Error('PHYSICAL_TIMEOUT')));req.on('error',reject);
  });
}
export type PhysicalRunner=(program:string,args:string[],binary:boolean)=>Promise<Buffer>;
export async function executePhysical(profile:Profile,operation:unknown,run:PhysicalRunner,httpGet=fetchLoopback) {
  const command=physicalCommand(validateDeviceProfile(profile),operation);
  if(command.kind==='http'){const result=await httpGet(command.url);return {status:'observed',httpStatus:result.status,output:redact(result.body.toString('utf8')),passed:result.status>=200&&result.status<300};}
  if(command.foregroundPackage){
    const foreground=(await run('adb',[...command.prefix!,'shell','dumpsys','activity','activities'],false)).toString('utf8');
    const resumed=foreground.split('\n').filter(line=>/(?:mResumedActivity|topResumedActivity|mFocusedActivity):/.test(line));
    if(!resumed.some(line=>line.includes(` ${command.foregroundPackage}/`)))throw new Error('PHYSICAL_FOREGROUND_DENIED: target package is not verifiably active');
  }
  const bytes=await run(command.program,command.args,command.binary);
  if(command.binary){if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('PHYSICAL_SCREENSHOT_INVALID');return {status:'observed',mimeType:'image/png',base64:bytes.toString('base64'),bytes:bytes.length};}
  return {status:'observed',output:redact(bytes.toString('utf8'))};
}
export function registerPhysicalTools(server:any) {
  const workspace=z.string().min(1),taskId=z.string().min(1);
  server.registerTool('register_device_profile',{description:'Register an exact task/version-scoped DEVICE_PROFILE using a fresh single-use validation decision. Decision answer must exactly equal {deviceProfile: profile}. No device call.',inputSchema:z.object({workspace,taskId,decisionId:z.string(),profile:deviceProfileSchema})},async(input:any)=>{
    const profile=validateDeviceProfile(input.profile),task=await loadTask(input.workspace,input.taskId);if(!task)throw new Error('Unknown task');
    await consumeFreshAuthorizationDecision({workspace:input.workspace,taskId:task.id,decisionId:input.decisionId,category:'validation',resolutionCode:'authorize_physical_validation',expectedAnswer:{deviceProfile:profile}});
    return {content:[{type:'text',text:JSON.stringify(await saveArtifact(input.workspace,'DEVICE_PROFILE',profile,{taskId:task.id,requirementVersion:task.requirementVersion||1,decisionId:input.decisionId}))}]};
  });
  server.registerTool('physical_validate',{description:'Collect bounded ADB/screenshot/Docker/loopback evidence using an authorized DEVICE_PROFILE. Never grants device access, executes arbitrary shell, installs apps, or equates command success with audio/video quality.',inputSchema:z.object({workspace,taskId,profileId:z.string(),operations:z.array(physicalOperationSchema).min(1).max(10)})},async(input:any)=>{
    const authority=currentWorkTurn();if(!authority)throw new Error('TURN_TOKEN_REQUIRED');await assertWorkTurn(authority);
    const task=await loadTask(input.workspace,input.taskId),artifact=await loadArtifact(input.workspace,input.profileId);
    if(!task||artifact.kind!=='DEVICE_PROFILE'||artifact.metadata.taskId!==task.id||artifact.metadata.requirementVersion!==(task.requirementVersion||1))throw new Error('DEVICE_PROFILE_STALE_OR_WRONG_TASK');
    const profile=validateDeviceProfile(artifact.payload);
    // Validate the entire batch before any physical side effect.
    for(const op of input.operations)physicalCommand(profile,op);
    const home=await mkdtemp(path.join(os.tmpdir(),'orchestrator-physical-'));
    const observations:any[]=[];
    try {
      const run:PhysicalRunner=async(program,args,binary)=>{
        await assertWorkTurn(authority);
        if((await loadTask(input.workspace,task.id))?.requirementVersion!==(task.requirementVersion||1))throw new Error('DEVICE_PROFILE_STALE');
        if(program==='adb')await new Promise<void>((resolve,reject)=>{const socket=net.connect({host:'127.0.0.1',port:5037});socket.setTimeout(1000);socket.once('connect',()=>{socket.destroy();resolve();});socket.once('error',reject);socket.once('timeout',()=>socket.destroy(new Error('ADB_SERVER_REQUIRED: connect the approved device before physical validation')));});
        const executable=trustedProgram(program,home);
        const result=await exec(executable,args,{cwd:home,timeout:10000,maxBuffer:binary?8*1024*1024:256*1024,encoding:'buffer',env:{PATH:'/usr/bin:/bin',HOME:home,LANG:'C.UTF-8'}});
        return result.stdout;
      };
      for(const op of input.operations){
        await assertWorkTurn(authority);validateDeviceProfile(profile);
        if((await loadTask(input.workspace,task.id))?.requirementVersion!==(task.requirementVersion||1))throw new Error("DEVICE_PROFILE_STALE");
        try{const result=await executePhysical(profile,op,run);const evidence=await saveArtifact(input.workspace,op.kind==='screenshot'?'PHYSICAL_SCREENSHOT':'PHYSICAL_OBSERVATION',result,{taskId:task.id,requirementVersion:task.requirementVersion||1,profileId:input.profileId,operation:op});observations.push({operation:op,evidenceArtifactId:evidence.artifactId,status:result.status});}
        catch(error){observations.push({operation:op,status:'blocked',error:redact(String(error))});break;}
      }
    } finally {await rm(home,{recursive:true,force:true});}
    const pack=await saveArtifact(input.workspace,'PHYSICAL_VALIDATION_PACK',{device:profile.device,profileId:input.profileId,observations,status:observations.length===input.operations.length&&observations.every(x=>x.status==='observed')?'evidence_collected':'incomplete',audioVideoVerdict:'NOT_EVALUATED',guidance:'A command or screenshot alone does not prove audio/video PASS. Interpret these exact evidence artifacts against the acceptance criteria.'},{taskId:task.id,requirementVersion:task.requirementVersion||1});
    return {content:[{type:'text',text:JSON.stringify(pack)}]};
  });
}
