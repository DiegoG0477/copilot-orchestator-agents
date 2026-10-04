import {saveArtifact} from './artifacts.js';
import {canonicalJson,contentHash} from './prompt-frame.js';
export const DEFAULT_CONTEXT_BUDGET={systemAndPolicyPct:25,taskCapsulePct:15,retrievedEvidencePct:20,toolObservationPct:20,historyPct:10,reservePct:10};
export const sessionContextBudgets=new Map<string,ContextBudgetManager>();
export const sessionPromptFrames=new Map<string,Record<string,any>>();
export class ContextBudgetManager {
  readonly used={stablePromptTokens:0,capsuleTokens:0,retrievalTokens:0,toolObservationTokens:0,historyTokens:0,reservedTokens:0};
  maskedObservations=0;maskedCharacters=0;progress=0;readonly reads=new Map<string,number>();
  constructor(readonly tokenLimit=32000,readonly budget=DEFAULT_CONTEXT_BUDGET,readonly maxInlineToolChars=4000){if(Object.values(budget).reduce((a,b)=>a+b,0)!==100)throw new Error('CONTEXT_BUDGET_INVALID');this.used.reservedTokens=Math.floor(tokenLimit*budget.reservePct/100);}
  async observation(workspace:string|undefined,metadata:any,tool:string,result:any){const retrieval=['repo_read','context_read','code_search','artifact_read','capability_resource'].includes(tool),field=retrieval?'retrievalTokens':'toolObservationTokens';const text=canonicalJson(result);if(retrieval){const key=tool+contentHash(result);this.reads.set(key,(this.reads.get(key)??0)+1);}if(typeof result?.exitCode==='number'&&!result.timedOut)this.progress++;const estimate=Math.ceil(text.length/4),limit=this.tokenLimit*(retrieval?this.budget.retrievedEvidencePct:this.budget.toolObservationPct)/100;
    if(text.length<=this.maxInlineToolChars&&this.used[field]+estimate<=limit){this.used[field]+=estimate;return result;}
    const artifact=await saveArtifact(workspace,'TOOL_OBSERVATION',{tool,result},metadata);this.maskedObservations++;this.maskedCharacters+=text.length;
    const response={artifactId:artifact.artifactId,tool,summary:text.slice(0,600),totalCharacters:text.length,masked:true,...(typeof result?.sha256==='string'?{sha256:result.sha256}:{}),...(typeof result?.exitCode==='number'?{exitCode:result.exitCode,timedOut:result.timedOut,stdout:String(result.stdout??'').slice(0,600),stderr:String(result.stderr??'').slice(0,600)}:{})};this.used[field]+=Math.ceil(canonicalJson(response).length/4);return response;
  }
  health(){return contextHealth({tokens:Object.values(this.used).reduce((a,b)=>a+b,0),tokenLimit:this.tokenLimit,repeatedReads:Math.max(0,...this.reads.values()),progress:this.progress});}
  resetAfterCompaction(){this.used.toolObservationTokens=0;this.used.retrievalTokens=0;this.used.historyTokens=0;this.reads.clear();}
  snapshot(){return {...this.used,estimated:true,tokenLimit:this.tokenLimit,budget:this.budget,maskedObservations:this.maskedObservations,maskedCharacters:this.maskedCharacters};}
}
export function contextHealth(input:{tokens?:number;tokenLimit?:number;constraintRestatements?:number;contradiction?:boolean;staleDecision?:boolean;repeatedReads?:number;progress?:number}){
  const state=input.contradiction||input.staleDecision||Number(input.constraintRestatements??0)>=2?'stale-clash':Number(input.tokens??0)>=30000&&!input.progress?'low-roi':Number(input.tokens??0)/Number(input.tokenLimit??32000)>.7||Number(input.repeatedReads??0)>=3?'bloated':'healthy';
  return {kind:'CONTEXT_HEALTH',state,recommendedAction:state==='stale-clash'?'rebuild-capsule':state==='low-roi'?'fresh-rollover':state==='bloated'?'mask':'continue',signals:input};
}
