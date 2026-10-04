import {saveArtifact} from './artifacts.js';
// Upstream and workspace expertise share the same bounded prompt materialization.
export async function materializeCapabilityBody(workspace:string|undefined,metadata:any,id:string,body:string,availableChars=6000,extra:any={}){
  if(body.length<=Math.min(6000,availableChars))return {text:body,artifactId:null};
  const handle=await saveArtifact(workspace,'CAPABILITY_RESOURCE',{id,body,...extra},metadata);
  const pointer=`\nFull selected expertise: ${handle.artifactId}. Use artifact_read for the exact missing section.`;
  const preview=body.slice(0,Math.max(0,Math.min(1800,availableChars-pointer.length)));
  return {text:preview+pointer,artifactId:handle.artifactId};
}
