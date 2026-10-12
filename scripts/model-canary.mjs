import {randomUUID} from 'node:crypto';
import {defineTool} from '@github/copilot-sdk';
import {z} from 'zod';
// Deliberately opt-in: proves a tool-capable session, not catalog membership or future availability.
export function canaryVerified(p){return p?.status==='verified'&&p.toolCalls===1&&p.nonceMatched===true&&Array.isArray(p.observedModels)&&p.observedModels.length>0&&p.observedModels.every(m=>m===p.id);}
export async function probeModel(client,id,{timeoutMs=45000}={}){
 const nonce=randomUUID(),started=Date.now();let session,toolCalls=0,nonceMatched=false;const observedModels=[],credits=[];
 const result={id,status:'failed',capturedAt:new Date().toISOString()};
 try{
  session=await client.createSession({model:id,allowedModels:[id],availableTools:['model_canary_echo'],tools:[defineTool('model_canary_echo',{description:'Return an inert verification nonce; no IO or side effects.',parameters:z.object({nonce:z.string()}),skipPermission:true,handler:async(input)=>{toolCalls++;nonceMatched=input.nonce===nonce;return {nonce:input.nonce}}})],onPermissionRequest:()=>({kind:'denied-by-rules'}),systemMessage:{mode:'replace',content:'Call model_canary_echo exactly once with the nonce supplied by the user. Then reply with only its returned nonce. No other action.'}});
  session.on('assistant.usage',e=>{observedModels.push(e.data.model??null);if(typeof e.data.copilotUsage?.totalNanoAiu==='number')credits.push(e.data.copilotUsage.totalNanoAiu/1e9);});
  const reply=await session.sendAndWait({prompt:'Verification nonce: '+nonce},timeoutMs);
  const context=await Promise.resolve().then(()=>session.rpc.metadata.contextInfo({})).catch(()=>null);
  result.contextLimit=context?.contextInfo?.limit??null;
  Object.assign(result,{toolCalls,nonceMatched:nonceMatched&&String(reply?.data?.content??'').trim()===nonce,observedModels,status:'verified'});
  if(!canaryVerified(result)){result.status='failed';result.reason='tool_nonce_or_model_identity_mismatch';}
 }catch(error){result.status='failed';result.reason=String(error?.message??error).slice(0,500);try{await session?.abort();}catch{}}
 finally{try{await session?.disconnect();}catch{}result.durationMs=Date.now()-started;result.aiCredits=credits.length?credits.reduce((a,b)=>a+b,0):null;}
 return result;
}

// Include retained variants even when the primary cheap model is already listed.
export function missingProbeTargets({models,previous={},candidates=[],excluded=new Set()}) {
 const retained=[...Object.values(previous.profiles??{}),...Object.values(previous.cheapVariants??{})].map(p=>p?.model);
 const preferred=[];
 for(const id of candidates){
  const listed=models.find(m=>m.id===id);
  if(listed&&listed.available!==false&&listed.isAvailable!==false&&listed.policy?.state!=='disabled'&&!excluded.has(id))break;
  preferred.push(id);
 }
 return [...new Set([...retained,...preferred])].filter(id=>/^gemini-3\.[78]-flash$/.test(id)&&!excluded.has(id)&&!models.some(m=>m.id===id));
}
