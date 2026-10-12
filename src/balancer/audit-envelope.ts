import * as z from 'zod/v4';
import {createHash} from 'node:crypto';
import type {Candidate,RouteRequest} from './types.js';

// An empirically tested workload, never a declaration of the model's contextMax.
export const auditEnvelopeSchema=z.object({
 version:z.literal(1),routeProvider:z.string().min(1),routeModel:z.string().min(1),
 maxRequestBytes:z.number().int().min(1024).max(262144),
 maxResponseBytes:z.number().int().min(1024).max(1048576),
 maxOutputTokens:z.number().int().min(256).max(8192),
 responseTimeoutMs:z.number().int().min(1000).max(180000),
 probe:z.object({requestBytes:z.number().int().positive(),inputTokens:z.number().int().positive(),outputTokens:z.number().int().nonnegative(),passed:z.literal(true),tailMarkerVerified:z.literal(true),reference:z.string().min(1),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
}).strict().refine(e=>e.probe.requestBytes>=e.maxRequestBytes,'Probe must cover the request envelope');
export type AuditEnvelope=z.infer<typeof auditEnvelopeSchema>;
export const auditInfrastructure=(e:Pick<AuditEnvelope,'routeProvider'|'routeModel'>)=>'observed-route:'+JSON.stringify([e.routeProvider,e.routeModel]);
export const auditCandidateKey=(c:Pick<Candidate,'providerId'|'modelId'|'infrastructure'>)=>JSON.stringify([c.providerId,c.modelId,c.infrastructure]);
export function boundedAuditEligible(c:Candidate,r:RouteRequest){
 const p=auditEnvelopeSchema.safeParse(c.auditEnvelope);
 return p.success&&c.providerId==='openadapter'&&c.role==='auditor'&&['configured','auditor_cheap'].includes(c.variant)&&r.role==='auditor'&&r.riskClass!=='critical'&&!r.requires.tools&&!r.requires.vision&&r.requires.context===undefined&&c.infrastructure===auditInfrastructure(p.data)&&r.predictedNextPromptTokens!==null&&Number.isFinite(r.predictedNextPromptTokens)&&r.predictedNextPromptTokens>=0&&r.predictedNextPromptTokens*3<=p.data.maxRequestBytes;
}
export class AuditEnvelopeError extends Error {constructor(public code:string){super(code);this.name='AuditEnvelopeError';}}
const fail=(code:string):never=>{throw new AuditEnvelopeError(code);};
export function checkAuditRequest(body:Buffer,e:AuditEnvelope,modelId:string){
 if(body.length>e.maxRequestBytes)fail('AUDIT_REQUEST_ENVELOPE_EXCEEDED');
 let p:any;try{p=JSON.parse(body.toString('utf8'));}catch{fail('AUDIT_REQUEST_INVALID');}
 if(p.model!==modelId||!Array.isArray(p.messages)||!p.messages.length||p.tools?.length||p.functions?.length||p.n!==undefined&&p.n!==1)fail('AUDIT_REQUEST_CAPABILITY_DENIED');
 for(const m of p.messages){
  if(!['system','developer','user','assistant'].includes(m.role)||m.tool_calls?.length||m.function_call)fail('AUDIT_REQUEST_CAPABILITY_DENIED');
  if(typeof m.content!=='string'&&!(Array.isArray(m.content)&&m.content.every((x:any)=>x.type==='text'&&typeof x.text==='string')))fail('AUDIT_REQUEST_CAPABILITY_DENIED');
 }
 const limit=p.max_completion_tokens??p.max_tokens;
 if(!Number.isInteger(limit)||limit<=0||limit>e.maxOutputTokens||p.max_tokens!==undefined&&p.max_tokens>e.maxOutputTokens)fail('AUDIT_OUTPUT_LIMIT_REQUIRED');
 return {requestSha256:createHash('sha256').update(body).digest('hex'),requestBytes:body.length,stream:p.stream===true};
}
export function checkAuditHeaders(headers:Headers,e:AuditEnvelope){
 if(headers.get('x-route-provider')!==e.routeProvider||headers.get('x-route-model')!==e.routeModel)fail('AUDIT_ROUTE_IDENTITY_MISMATCH');
}
export function reportedAuditUsage(body:Buffer,sse:boolean){
 let found:Record<string,number>|null=null;
 const texts=sse?body.toString('utf8').split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trim()):[body.toString('utf8')];
 for(const text of texts){try{const u=JSON.parse(text).usage;if(u){const safe:Record<string,number>={};for(const k of ['prompt_tokens','completion_tokens','total_tokens'])if(Number.isInteger(u[k])&&u[k]>=0)safe[k]=u[k];if(Object.keys(safe).length)found=safe;}}catch{}}
 return found;
}
export function inspectAuditResponse(body:Buffer,sse:boolean,e:AuditEnvelope,requestedModel:string){
 if(body.length>e.maxResponseBytes)fail('AUDIT_RESPONSE_ENVELOPE_EXCEEDED');
 const texts=sse?body.toString('utf8').split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trim()).filter(l=>l!=='[DONE]'): [body.toString('utf8')];
 let usage:any,finished=false,content=false;
 try{for(const text of texts){
  const p=JSON.parse(text);if(p.error)fail('AUDIT_RESPONSE_ERROR');
  // Gateway may echo the alias in `model`; backend identity is attested by route headers.
  if(p.model!==undefined&&p.model!==e.routeModel&&p.model!==requestedModel)fail('AUDIT_RESPONSE_MODEL_MISMATCH');
  if(p.usage)usage=p.usage;
  if(p.choices!==undefined&&!Array.isArray(p.choices))fail('AUDIT_RESPONSE_INVALID');
  if(p.choices?.length>1)fail('AUDIT_RESPONSE_MULTIPLE_CHOICES');
  for(const c of p.choices??[]){
   if(c.index!==undefined&&c.index!==0)fail('AUDIT_RESPONSE_MULTIPLE_CHOICES');
   const m=c.message??c.delta??{};
   if(m.tool_calls?.length||m.function_call)fail('AUDIT_RESPONSE_TOOL_CALL');
   if(typeof m.content==='string'&&m.content.length){if(finished)fail('AUDIT_RESPONSE_AFTER_FINISH');content=true;}
   if(c.finish_reason!==undefined&&c.finish_reason!==null){if(c.finish_reason!=='stop')fail('AUDIT_RESPONSE_FINISH_INVALID');finished=true;}
  }
 }}catch(error){if(error instanceof AuditEnvelopeError)throw error;fail('AUDIT_RESPONSE_INVALID');}
 if(!finished||!content)fail('AUDIT_RESPONSE_INCOMPLETE');
 if(!usage||!['prompt_tokens','completion_tokens','total_tokens'].every(k=>Number.isInteger(usage[k])&&usage[k]>=0)||usage.prompt_tokens<=0||usage.completion_tokens>e.maxOutputTokens||usage.total_tokens<usage.prompt_tokens+usage.completion_tokens)fail('AUDIT_RESPONSE_USAGE_REQUIRED');
 return {prompt_tokens:usage.prompt_tokens as number,completion_tokens:usage.completion_tokens as number,total_tokens:usage.total_tokens as number};
}
export async function readAuditBody(response:Response,e:AuditEnvelope){
 if(!response.body)fail('AUDIT_RESPONSE_INCOMPLETE');
 const reader=response.body!.getReader(),chunks:Buffer[]=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>e.maxResponseBytes)fail('AUDIT_RESPONSE_ENVELOPE_EXCEEDED');chunks.push(Buffer.from(part.value));}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return Buffer.concat(chunks);
}
export interface AuditWireReceipt {
 requestId:string;laneId:string;fencingToken:number;decisionId:string;requestSha256:string;requestBytes:number;
 at:number;accepted:boolean;reason?:string;routeProvider:string|null;routeModel:string|null;
 responseSha256?:string;responseBytes?:number;usage:Record<string,number>|null;
}
export function validAuditReceipt(rows:AuditWireReceipt[],laneId:string,fencingToken:number,decisionId:string){
 const own=rows.filter(r=>r.laneId===laneId&&r.fencingToken===fencingToken&&r.decisionId===decisionId);
 return own.length===1&&own[0].accepted?own[0]:null;
}
