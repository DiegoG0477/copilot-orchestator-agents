import { defineTool } from '@github/copilot-sdk';
import * as z from 'zod/v4';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveCapabilities, safeRepoPath, type CapabilitySource } from './capabilities.js';
import { saveArtifact } from './artifacts.js';
import { protectedExec, revocableOperation } from './workerexec.js';
import { trustedProgram } from './commandpolicy.js';
import { taskCaches } from './execstorage.js';
import { serialized } from './failures.js';
import { secretPath } from './shadow.js';

export type BoundaryClass='GREEN'|'AMBER'|'RED';
export type AmberReviewer=(request:Record<string,unknown>)=>Promise<{allow:boolean;reason:string}>;
const exec=promisify(execFile),registries=['registry.npmjs.org','repo.maven.apache.org','plugins.gradle.org','services.gradle.org','pypi.org','files.pythonhosted.org','crates.io','static.crates.io'];
export function classifyBoundary(action:string):BoundaryClass{
  if(['local_exec','read','edit','test','build','localhost'].includes(action))return 'GREEN';
  if(['fetch','dependency_install','local_git','large_operation','local_docker','attached_read'].includes(action))return 'AMBER';
  return 'RED';
}
export function makeBoundaryTool(repo:string,workspace:string|undefined,source:CapabilitySource,reviewer?:AmberReviewer){
  return defineTool('boundary_request',{description:'Control-plane broker for AMBER: credential-free HTTPS GET to granted exact domains, lockfile npm dependencies, bounded local Git and isolated local Docker. Uncertain AMBER gets one sparse Luna review; RED (push/PR/deploy/credentials/outside filesystem/privilege/external writes) always requires existing fresh exact control-plane authorization. No secret is returned to the worker. Network defaults none; localhost remains isolated.',parameters:z.object({action:z.string(),url:z.string().optional(),path:z.string().optional(),operation:z.string().optional(),value:z.string().optional(),args:z.array(z.string()).max(64).default([]),allowScripts:z.boolean().default(false),reason:z.string().optional()}),handler:async input=>serialized('boundary:'+repo,async()=>{
    const caps=await resolveCapabilities(source),tier=classifyBoundary(input.action);
    const finish=async(result:Record<string,unknown>)=>{const a=await saveArtifact(workspace,'BOUNDARY_RECEIPT',{action:input.action,tier,...result},{taskId:caps.taskId,requirementVersion:caps.requirementVersion});return {...result,tier,artifactId:a.artifactId};};
    const deny=(reason:string)=>finish({ok:false,errorClass:'POLICY_DENIAL',reason,correctedSuggestion:tier==='RED'?'Use a fresh exact DEC and the authorized control-plane operation; RED cannot be approved by Luna.':'Use a bounded supported broker operation within current task authority.'});
    if(tier==='RED')return deny('RED requires external authority; no automatic approval');
    if(caps.sandboxMode!=='implementation')return deny('This lane cannot perform mutable AMBER actions');
    const write=async(file:string,data:Buffer)=>serialized('source:'+repo,async()=>{await resolveCapabilities(source);const dest=safeRepoPath(repo,file);await mkdir(path.dirname(dest),{recursive:true});safeRepoPath(repo,file);await writeFile(dest,data,{mode:0o600,flag:'w'});});
    const download=async(url:string)=>{
      const fresh=await resolveCapabilities(source);
      let u:URL;try{u=new URL(url);}catch{throw new Error('TOOL_ARGUMENT_INVALID: valid absolute HTTPS URL required');}const domains=fresh.executionPolicy?.networkDomains??registries;
      if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443'||!domains.includes(u.hostname)||secretPath(u.pathname))throw new Error('POLICY_DENIAL: HTTPS GET requires an exact granted public domain and no credentials');
      const automatic=registries.includes(u.hostname)&&fresh.registryDownloads===true&&!u.search&&!u.hash&&u.pathname.length<=2048;
      if(fresh.networkPolicy!=='unrestricted'&&!automatic)throw new Error('POLICY_DENIAL: no current network grant');
      if(automatic)await finish({grant:true,grantKind:'AUTO_REGISTRY_READ',method:'GET',domain:u.hostname,path:u.pathname,maxBytes:32*1024*1024});

      // No redirect, cookies, inherited headers or host credentials. Bounded response.
      return revocableOperation(fresh,async signal=>{
      const response=await fetch(u,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),headers:{'user-agent':'copilot-orchestrator-public-fetch'}});
      if(!response.ok)throw new Error('PRODUCT_COMMAND_FAILURE: download HTTP '+response.status);
      if(Number(response.headers.get('content-length')??0)>32*1024*1024)throw new Error('POLICY_DENIAL: download exceeds 32 MiB');
      const chunks:Buffer[]=[];let bytes=0;for await(const chunk of response.body??[]){bytes+=chunk.length;if(bytes>32*1024*1024)throw new Error('POLICY_DENIAL: download exceeds 32 MiB');chunks.push(Buffer.from(chunk));}
      await resolveCapabilities(source);return Buffer.concat(chunks);
      });
    };
    if(input.action==='fetch'){
      if(!input.url||!input.path)return deny('url and shadow destination path required');
      const target=safeRepoPath(repo,input.path);if(secretPath(input.path))return deny('Credential file destinations are unavailable');
      const data=await download(input.url);await write(input.path,data);return finish({ok:true,path:input.path,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});
    }
    if(input.action==='local_git'){
      if(caps.executionPolicy?.commit===false)return deny('Current explicit task policy forbids local Git mutation');
      const value=input.value??'';let args:string[];
      if(input.operation==='branch'&&/^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/.test(value)&&!value.includes('..')&&!value.endsWith('/'))args=['branch',value];
      else if(input.operation==='commit'&&value.trim()&&value.length<=1000)args=['-c','user.name=Sandbox','-c','user.email=sandbox@localhost','commit','-am',value];
      else return deny('Local Git permits branch creation or commit of tracked shadow files only');
      const result=await serialized('source:'+repo,async()=>{await resolveCapabilities(source);return exec('git',['-C',repo,'-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false',...args],{timeout:30000,env:{PATH:'/usr/bin:/bin',HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'}});});return finish({ok:true,stdout:result.stdout.slice(0,2000)});
    }
    if(input.action==='local_docker'){
      if(caps.executionPolicy?.runTests===false||caps.executionPolicy?.runBuild===false)return deny('Docker execution under explicit tests/build prohibition');
      if(/[:,\n\r]/.test(repo))return deny('Shadow path cannot be represented safely by local Docker volume syntax');
      const docker=trustedProgram('docker',repo),env={PATH:'/usr/bin:/bin',HOME:'/nonexistent',DOCKER_HOST:'unix:///var/run/docker.sock'};
      const image=input.value??'';if(!/^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,200}$/.test(image))return deny('Exact local image required');
      // Only existing local images; never pull, expose the daemon socket, mount
      // host directories, publish ports, pass secrets or use host namespaces.
      const info=JSON.parse((await exec(docker,['image','inspect',image],{env,timeout:10000,maxBuffer:2*1024*1024})).stdout)[0];
      if((info.Config?.Env??[]).some((e:string)=>/^(?:.*TOKEN|.*SECRET|.*PASSWORD|.*API_KEY)=/i.test(e)))return deny('Image contains credential environment; use a credential-free local image');
      if(input.operation==='inspect')return finish({ok:true,imageId:info.Id,architecture:info.Architecture});
      if(input.operation!=='run')return deny('Local Docker supports inspect/run only');
      const name='orch-shadow-'+randomUUID();
      return serialized('source:'+repo,()=>revocableOperation(caps,async signal=>{
        try{await resolveCapabilities(source);const result=await exec(docker,['run','--rm','--pull=never','--name',name,'--network=none','--cap-drop=ALL','--security-opt=no-new-privileges','--read-only','--pids-limit=128','--memory=1g','--cpus=2','--user',`${process.getuid?.()??1000}:${process.getgid?.()??1000}`,'--tmpfs','/tmp:rw,nosuid,nodev,size=128m','--volume',`${repo}:/workspace:rw`,'--volume',`${path.join(repo,'.git')}:/workspace/.git:ro`,'--workdir','/workspace',info.Id,...input.args],{env,signal,timeout:120000,maxBuffer:8*1024*1024});return finish({ok:true,stdout:result.stdout.slice(0,3000),stderr:result.stderr.slice(0,2000)});}
        finally{await exec(docker,['rm','-f',name],{env,timeout:10000}).catch(()=>{});}
      }));
    }
    if(input.action==='dependency_install'){
      if(caps.executionPolicy?.runTests===false||caps.executionPolicy?.runBuild===false)return deny('Opaque dependency scripts under current execution prohibition');
      if(input.allowScripts){if(!reviewer)return deny('Sparse Luna reviewer unavailable; retry with allowScripts=false');const reviewed=await reviewer({workspace,action:input.action,taskId:caps.taskId,reason:input.reason,scope:'npm lifecycle scripts only inside isolated shadow, no network or credentials'}).catch(()=>({allow:false,reason:'Automatic reviewer unavailable; retry with allowScripts=false'}));await finish({reviewed:true,...reviewed});if(!reviewed.allow)return deny(reviewed.reason);}
      const lock=JSON.parse(await serialized('source:'+repo,async()=>readFile(safeRepoPath(repo,'package-lock.json'),'utf8')));
      if(lock.lockfileVersion<2||!lock.packages)return deny('npm install broker requires package-lock v2/v3');
      const entries=Object.entries(lock.packages).filter(([name])=>name);
      if(entries.length>1000)return deny('Dependency graph exceeds bounded 1000 package operation');
      const cacheDir=path.join(repo,'.sandbox-downloads');
      let total=0,index=0;const freshSource=async()=>{const c=await resolveCapabilities(source);return {...c,cacheMounts:taskCaches(workspace,c.cacheRepo??repo,c.taskId,['npm'])};};
      for(const [,entry]of entries as Array<[string,any]>){
        if(entry.link)continue;if(typeof entry.resolved!=='string'||typeof entry.integrity!=='string')return deny('Every remote dependency must have exact resolved URL and integrity');
        const data=await download(entry.resolved);total+=data.length;if(total>256*1024*1024)return deny('Dependency transfer exceeds bounded 256 MiB');
        const verified=entry.integrity.split(' ').some((s:string)=>{const [alg,expected]=s.split('-');return ['sha512','sha384','sha256'].includes(alg)&&createHash(alg).update(data).digest('base64')===expected;});if(!verified)return deny('Dependency integrity mismatch');
        const dest=path.join(cacheDir,`${index++}.tgz`);await write(path.relative(repo,dest),data);
        const cached=await protectedExec(repo,'npm',['cache','add',dest,'--offline'],'.',120000,freshSource);if(cached.exitCode!==0)return finish({ok:false,errorClass:'PRODUCT_COMMAND_FAILURE',reason:cached.stderr});
      }
      const installed=await protectedExec(repo,'npm',['ci','--offline',...(input.allowScripts?[]:['--ignore-scripts'])],'.',300000,freshSource);
      return finish({ok:installed.exitCode===0,...(installed.exitCode!==0?{errorClass:'PRODUCT_COMMAND_FAILURE'}:{}),packages:index,bytes:total,exitCode:installed.exitCode,stdout:installed.stdout.slice(0,3000),stderr:installed.stderr.slice(0,2000)});
    }
    return deny('Broker capability unavailable in this runtime; local services run through worker_exec, attached roots through context_read');
  })});
}
