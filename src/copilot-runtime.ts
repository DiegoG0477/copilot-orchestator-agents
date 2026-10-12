import {checkContextDispatch,ContextBoundaryError} from './balancer/context-guard.js';
import {accessSync,constants,realpathSync} from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {CopilotClient,RuntimeConnection} from '@github/copilot-sdk';
import {readBalancerStore} from './balancer/state.js';
import {routedOpenAdapterProvider} from './balancer/proxy.js';
import {selectSessionLaunch,refreshCopilotCatalog,recordCopilotModelSuccess,runtimeRouteOwner} from './balancer/launch.js';
import {reserveRoute,releaseRoute,cancelUnstartedRoute} from './balancer/state.js';
import {recordProviderFailure,recordOfficialQuota,parseOfficialCreditQuota} from './balancer/telemetry.js';
import {launchContext} from './balancer/launch-context.js';
import {runHealthProbe} from './balancer/probe.js';
import {openAdapterSessionProvider} from './balancer/provider.js';

export function instrumentRoutedSession<T extends {sessionId:string;sendAndWait:(...args:any[])=>Promise<any>}>(session:T,resuming=false):T{
 const send=session.sendAndWait.bind(session);let busy=false,uncertain=false,hasDispatched=resuming;
 let pendingLease:import('./balancer/types.js').LaneLease|undefined;
 (session as any).on?.('session.idle',()=>{
  const stopped=pendingLease;
  if(stopped)void releaseRoute(stopped.laneId,stopped.ownerId,stopped.fencingToken,true).then(()=>{if(pendingLease===stopped){pendingLease=undefined;uncertain=false;}}).catch(()=>{});
 });
 session.sendAndWait=async(...args:any[])=>{
  if(busy||uncertain)throw Error('LANE_ACTIVE: waiting for confirmed session.idle');busy=true;
  let lease:import('./balancer/types.js').LaneLease|undefined;
  try{
   lease=(await readBalancerStore()).state.lanes[session.sessionId];
   if(lease){
    if(lease.active&&lease.ownerId!==runtimeRouteOwner)throw Error('LANE_OWNED_BY_OTHER_EXECUTOR');
    const boundary=await checkContextDispatch(session,String(args[0]?.prompt??''),hasDispatched);
    if(boundary?.blocked){if(lease.active)await releaseRoute(lease.laneId,lease.ownerId,lease.fencingToken,true);throw new ContextBoundaryError(boundary);}
    if(!lease.active){
     const store=await readBalancerStore(),prior=store.decisions.find(d=>d.id===lease!.decisionId);
     if(!prior)throw Error('ROUTING_DECISION_MISSING');
     const reservation=await reserveRoute({...prior.request,attempt:prior.request.attempt+1},runtimeRouteOwner);
     if(!reservation.lease)throw Error('ROUTING_DEFERRED: '+reservation.decision.reason);
     lease=reservation.lease;
    }
   }
   pendingLease=lease;
   hasDispatched=true;
   const response=await send(...args);
   if(lease?.providerId==='github')await recordCopilotModelSuccess(lease.modelId);
   if(lease)await releaseRoute(lease.laneId,lease.ownerId,lease.fencingToken,true);
   pendingLease=undefined;uncertain=false;return response;
  }catch(error){if(error instanceof ContextBoundaryError)throw error;if(pendingLease)uncertain=true;if(lease)await recordProviderFailure(session.sessionId,error);throw error;}
  finally{busy=false;}
 };
 return session;
}

/** Rehydrate a reserved lane on every create/resume, including after process restart. */
export async function providerSessionConfiguration<T extends {model?:string;provider?:unknown}>(sessionId:string|undefined,config:T,resuming=false){
 if(!sessionId)return config;
 const state=(await readBalancerStore()).state;
 const binding=state.lanes[sessionId];
 if(binding?.successorLaneId||binding?.active&&binding.ownerId!==runtimeRouteOwner)throw Error('LANE_OWNED_OR_RETIRED');
 if(!binding){
  if(resuming)return config;
  if(!launchContext.getStore())return config;
  // Existing installations have no certified alternative yet. In particular,
  // selecting PRIMARY must never silently keep spending through legacy paths.
  if(state.mode==='PRIMARY')throw Error(state.strict?'STRICT_PROVIDER: no reserved Go route':'CROSS_PROVIDER_APPROVAL_REQUIRED: no reserved route');
  if(state.guard.level==='CRITICAL'&&config.model!=='claude-sonnet-5.5')throw Error('COPILOT_CRITICAL: certified Go route required');
  return config;
 }
 if(config.model&&config.model!==binding.modelId)throw Error('LANE_MODEL_AFFINITY_MISMATCH');
 if(binding.providerId==='github'&&config.provider)throw Error('LANE_PROVIDER_AFFINITY_MISMATCH');
 return {...config,model:binding.modelId,...(binding.providerId==='openadapter'?{provider:await routedOpenAdapterProvider({...binding,ownerId:runtimeRouteOwner})}:{})};
}

export function resolveCopilotRuntime(env:NodeJS.ProcessEnv=process.env){
 const requested=env.COPILOT_CLI_PATH;
 const candidates=requested?[path.resolve(requested)]:(env.PATH??'').split(path.delimiter).filter(p=>path.isAbsolute(p)).map(p=>path.join(p,'copilot'));
 for(const candidate of candidates){
  try{accessSync(candidate,constants.X_OK);}catch{continue;}
  const executable=realpathSync(candidate);
  const versionOutput=execFileSync(candidate,['--version'],{encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']});
  const version=versionOutput.match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  if(!version||Number(version[1])<1||(Number(version[1])===1&&Number(version[2])===0&&Number(version[3])<95))throw Error('COPILOT_RUNTIME_UNSUPPORTED: require CLI >=1.0.95 for exact model constraints');
  return {path:candidate,executable,version:version[0],source:requested?'COPILOT_CLI_PATH':'PATH'};
 }
 throw Error('COPILOT_RUNTIME_NOT_FOUND: install Copilot CLI >=1.0.95 or set COPILOT_CLI_PATH; bundled fallback is disabled');
}
export function exactModelConfiguration<T extends {model?:string;allowedModels?:string[]}>(config:T):T{
 if(!config.model)return config;
 if(config.allowedModels&&!config.allowedModels.includes(config.model))throw Error('MODEL_POLICY_CONFLICT: requested model is outside allowedModels');
 return {...config,allowedModels:[config.model]};
}
export function workerSessionConfiguration<T extends {model?:string;allowedModels?:string[];disabledMcpServers?:string[]}>(config:T){
 return {...exactModelConfiguration(config),disabledMcpServers:[...new Set([...(config.disabledMcpServers??[]),'copilot-workers','github-mcp-server','githubiq'])]};
}
export function isolateCatalogDiscovery(client:CopilotClient,catalogClient:CopilotClient){
 // CLI 1.0.95: listing a catalog that omits a routable model poisons subsequent
 // session.create in that same runtime. Discovery is observational: keep it in
 // a separate process, never synthesize catalog entries or loosen allowedModels.
 let catalogStarted:Promise<void>|undefined,catalogAttempted=false;
 const start=client.start.bind(client);
 client.start=async()=>{
  await start();
  client.rpc.models.list=async params=>{
   catalogAttempted=true;catalogStarted??=catalogClient.start().catch(error=>{catalogStarted=undefined;throw error;});await catalogStarted;
   return catalogClient.rpc.models.list(params);
  };
 };
 const stop=client.stop.bind(client);
 client.stop=async()=>{try{return await stop();}finally{if(catalogAttempted){await catalogStarted?.catch(()=>{});await catalogClient.stop();catalogStarted=undefined;catalogAttempted=false;}}};
 const forceStop=client.forceStop.bind(client);
 client.forceStop=async()=>{try{await forceStop();}finally{if(catalogAttempted){await catalogClient.forceStop();catalogStarted=undefined;catalogAttempted=false;}}};
}

export function createOrchestratorCopilotClient(){
 const runtime=resolveCopilotRuntime();
 // SDK workers receive their scoped tools explicitly. Loading this same MCP
 // from the user's CLI config starts recursive idle servers in every shadow.
 const client=new CopilotClient({connection:RuntimeConnection.forStdio({path:runtime.path})});
 isolateCatalogDiscovery(client,new CopilotClient({connection:RuntimeConnection.forStdio({path:runtime.path})}));
 const create=client.createSession.bind(client),resume=client.resumeSession.bind(client);
 let probing=false,routingActivated=false;
 const probeTimer=setInterval(()=>launchContext.exit(()=>{void (async()=>{
  if(probing||!routingActivated)return;probing=true;
  try{
   const {state}=await readBalancerStore(),now=Date.now();
   for(const providerId of ['github','openadapter'] as const){
    const provider=state.providers[providerId];
    if(provider.credentialDisabled||provider.activeConcurrency||provider.blockedUntil!==null&&provider.blockedUntil>now)continue;
    if(providerId==='github'&&(state.mode==='PRIMARY'||state.guard.level!=='NORMAL'||state.guard.remainingCredits===null||state.guard.remainingCredits<60))continue;
    const candidate=state.candidates.find(c=>c.providerId===providerId&&c.certification==='FULL'&&c.availability==='available'&&[provider.circuit,state.models[`${providerId}:${c.modelId}`]].some(b=>b?.state==='open'&&b.probeAt!==undefined&&b.probeAt<=now));
    if(!candidate)continue;
    await runHealthProbe(providerId,candidate.modelId,async()=>{
     const session=await create(workerSessionConfiguration({model:candidate.modelId,...(providerId==='openadapter'?{provider:openAdapterSessionProvider()}:{}),tools:[],availableTools:[],sessionLimits:{maxAiCredits:30},onPermissionRequest:async()=>({kind:'reject' as const})}));
     try{return (await session.sendAndWait({prompt:'Return exactly OK.'},15000))?.data.content.trim()==='OK';}finally{await session.disconnect();}
    });
   }
  }catch{/* Probe outcomes are persisted; production remains closed on uncertainty. */}finally{probing=false;}
 })();}),30000);probeTimer.unref();
 const stop=client.stop.bind(client);client.stop=async()=>{clearInterval(probeTimer);return stop();};
 let catalog:any[]|null=null,catalogAt=0;
 const metadataDeadline=<T>(promise:Promise<T>)=>new Promise<T>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('METADATA_TIMEOUT')),10000);promise.then(resolve,reject).finally(()=>clearTimeout(timer));});
 client.createSession=async config=>{
  if(launchContext.getStore())routingActivated=true;
  if(launchContext.getStore())await recordOfficialQuota(await metadataDeadline(client.rpc.account.getQuota({})).then(parseOfficialCreditQuota).catch(()=>null));
  if(launchContext.getStore()&&(!catalog||Date.now()-catalogAt>300000)){catalog=await metadataDeadline(client.rpc.models.list({})).then(r=>r.models);await refreshCopilotCatalog(catalog??[]);catalogAt=Date.now();}
  const route=await selectSessionLaunch(config.sessionId,config.model,Boolean(config.tools?.length),catalog??[],config.sessionLimits?.maxAiCredits);
  try{return instrumentRoutedSession(await create(workerSessionConfiguration(await providerSessionConfiguration(config.sessionId,route?{...config,model:route.modelId}:config))));}
  catch(error){if(route){await recordProviderFailure(route.laneId,error);await cancelUnstartedRoute(route.laneId,route.ownerId,route.fencingToken);}throw error;}
 };
 client.resumeSession=async(id,config)=>instrumentRoutedSession(await resume(id,workerSessionConfiguration(await providerSessionConfiguration(id,config??{},true))),true);
 return {client,runtime};
}
