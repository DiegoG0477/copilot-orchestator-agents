import {createHash} from 'node:crypto';
import type {Candidate,RouteRequest} from './types.js';
/** Non-secret identity and authentication-source scope; never persists credentials. */
export function copilotAccountScope(auth:any):string|undefined {
 if(auth?.isAuthenticated!==true||typeof auth.login!=='string'||!auth.login||typeof auth.host!=='string'||!auth.host||typeof auth.authType!=='string')return undefined;
 return createHash('sha256').update(JSON.stringify([auth.host.toLowerCase(),auth.login.toLowerCase(),auth.authType])).digest('hex');
}
export function candidateAvailabilityAdmitted(c:Candidate,scope?:string){
 if(c.runtimeDeniedAt!==undefined)return false;
 if(c.omissionAdmissionScope&&c.omissionAdmissionScope!==scope)return false;
 if(c.availability==='available')return true;
 return c.availability==='unknown'&&c.catalogObservation==='omitted'&&c.providerId==='github'&&c.role==='auditor'&&c.variant==='auditor_cheap'&&c.certification==='FULL'&&c.admissionKind==='comparative_certified'&&!!c.certificationReceipt&&!!scope&&c.omissionAdmissionScope===scope;
}
export function routeAvailabilityAdmitted(c:Candidate,r:RouteRequest){
 return candidateAvailabilityAdmitted(c,r.copilotAccountScope)&&(c.availability==='available'||r.allowedCandidates?.includes(`${c.providerId}:${c.modelId}`)===true);
}
