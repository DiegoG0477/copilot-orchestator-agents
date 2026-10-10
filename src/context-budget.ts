import {saveArtifact} from './artifacts.js';
import {canonicalJson,contentHash} from './prompt-frame.js';
export const DEFAULT_CONTEXT_BUDGET={systemAndPolicyPct:25,taskCapsulePct:15,retrievedEvidencePct:20,toolObservationPct:20,historyPct:10,reservePct:10};
export const sessionContextBudgets=new Map<string,ContextBudgetManager>();
export const sessionPromptFrames=new Map<string,Record<string,any>>();
// Retrieval must terminate in visible evidence, not another masked handle.
// Bound the serialized envelope as well as its content (JSON escaping matters).
function artifactPage(result:any,maxChars:number){
  if(typeof result?.artifactId!=='string'||typeof result.content!=='string'||!Number.isInteger(result.offset)||result.offset<0||!Number.isInteger(result.totalCharacters))return null;
  const page=(length:number)=>({...result,content:result.content.slice(0,length),truncated:result.truncated===true||length<result.content.length,nextOffset:result.truncated===true||length<result.content.length?result.offset+length:null});
  if(canonicalJson(page(0)).length>maxChars)return {blocked:true,errorClass:'CONTEXT_PAGE_METADATA_TOO_LARGE',reason:'Artifact page metadata exceeds the inline limit; no content was returned and no new artifact was created.'};
  let low=0,high=result.content.length;
  while(low<high){const mid=Math.ceil((low+high)/2);if(canonicalJson(page(mid)).length<=maxChars)low=mid;else high=mid-1;}
  if(!low&&result.content.length)return {blocked:true,errorClass:'CONTEXT_PAGE_METADATA_TOO_LARGE',reason:'Artifact page has no room for content within the inline limit; no pagination progress was made.'};
  return page(low);
}
export class ContextBudgetManager {
  readonly used={stablePromptTokens:0,capsuleTokens:0,retrievalTokens:0,toolObservationTokens:0,historyTokens:0,reservedTokens:0};
  maskedObservations=0;maskedCharacters=0;progress=0;readonly reads=new Map<string,number>();
  constructor(readonly tokenLimit=32000,readonly budget=DEFAULT_CONTEXT_BUDGET,readonly maxInlineToolChars=4000){if(Object.values(budget).reduce((a,b)=>a+b,0)!==100)throw new Error('CONTEXT_BUDGET_INVALID');this.used.reservedTokens=Math.floor(tokenLimit*budget.reservePct/100);}
  async observation(workspace:string|undefined,metadata:any,tool:string,result:any){const retrieval=['repo_read','context_read','code_search','artifact_read','capability_resource'].includes(tool),field=retrieval?'retrievalTokens':'toolObservationTokens';const text=canonicalJson(result);if(retrieval){const key=tool+contentHash(result);this.reads.set(key,(this.reads.get(key)??0)+1);}if(result?.exitCode===0&&!result.timedOut)this.progress++;const estimate=Math.ceil(text.length/4),limit=this.tokenLimit*(retrieval?this.budget.retrievedEvidencePct:this.budget.toolObservationPct)/100;
    if(tool==='artifact_read'){
      const page=artifactPage(result,this.maxInlineToolChars);
      if(page){this.used[field]+=Math.ceil(canonicalJson(page).length/4);return page;}
    }
    if(text.length<=this.maxInlineToolChars&&this.used[field]+estimate<=limit){this.used[field]+=estimate;return result;}
    const sourceText=['repo_read','context_read'].includes(tool)&&typeof result?.output==='string'?result.output:undefined;
    const artifact=await saveArtifact(workspace,'TOOL_OBSERVATION',{tool,result},metadata);this.maskedObservations++;this.maskedCharacters+=text.length;
    const ratio=this.used[field]/limit,summaryLimit=ratio>=1.5?0:ratio>=1.25?200:600;
    const essential:any={};for(const key of ['sha256','sourceHash','expectedHash','evidenceArtifactId','executionFamily','claimGuidance','status','exitCode','timedOut','outputIncomplete','ok','errorClass','reason','correctedSuggestion','correctedArguments','executionDiagnostic','path','startLine','endLine','nextStartLine','totalLines','truncatedByLines','truncatedByCharacters'])if(result?.[key]!==undefined)essential[key]=result[key];
    if(sourceText!==undefined&&result.root!==undefined)essential.root=result.root;
    // A wrapper handle has its own sections. The original result can itself
    // advertise a search artifact with e.g. section=matches; copying that list
    // onto this new handle gives workers a contradictory retrieval contract.
    const availableSections=['tool','result',...(sourceText!==undefined?['sourceText']:[])];
    const response={artifactId:artifact.artifactId,tool,...(summaryLimit?{summary:text.slice(0,summaryLimit)}:{}),totalCharacters:text.length,masked:true,maskLevel:summaryLimit===0?'handle-only':summaryLimit===200?'compact':'summary',...essential,availableSections,retrieval:{tool:'artifact_read',artifactId:artifact.artifactId,section:sourceText!==undefined?'sourceText':'result',offset:0,limit:2000},guidance:'Summary is partial evidence. availableSections belongs to this wrapper artifactId; any handle or sections inside summary belong to the original result. Follow retrieval.section and nextOffset for the exact original text; do not re-search or infer absence from this summary. Full result and provenance remain in section=result.'};
    this.used[field]+=Math.ceil(canonicalJson(response).length/4);return response;
  }
  accountPrompt(frame:{stablePromptTokens:number;capsuleTokens:number;historyTokens:number}){Object.assign(this.used,{stablePromptTokens:frame.stablePromptTokens,capsuleTokens:frame.capsuleTokens,historyTokens:frame.historyTokens});}
  categoryOverruns(){const allocation={stablePromptTokens:this.budget.systemAndPolicyPct,capsuleTokens:this.budget.taskCapsulePct,retrievalTokens:this.budget.retrievedEvidencePct,toolObservationTokens:this.budget.toolObservationPct,historyTokens:this.budget.historyPct};return Object.fromEntries(Object.entries(allocation).map(([k,pct])=>[k,Math.max(0,this.used[k as keyof typeof this.used]-Math.floor(this.tokenLimit*pct/100))]));}

  health(){const health=contextHealth({tokens:Object.values(this.used).reduce((a,b)=>a+b,0),tokenLimit:this.tokenLimit,repeatedReads:Math.max(0,...this.reads.values()),progress:this.progress});this.progress=0;return health;}
  resetAfterCompaction(){this.used.toolObservationTokens=0;this.used.retrievalTokens=0;this.used.historyTokens=0;this.reads.clear();this.progress=0;}
  snapshot(){return {...this.used,estimated:true,tokenLimit:this.tokenLimit,budget:this.budget,maskedObservations:this.maskedObservations,maskedCharacters:this.maskedCharacters,categoryOverruns:this.categoryOverruns()};}
}
export function contextHealth(input:{tokens?:number;tokenLimit?:number;constraintRestatements?:number;contradiction?:boolean;staleDecision?:boolean;repeatedReads?:number;progress?:number}){
  const state=input.contradiction||input.staleDecision||Number(input.constraintRestatements??0)>=2?'stale-clash':Number(input.tokens??0)>=30000&&!input.progress?'low-roi':Number(input.tokens??0)/Number(input.tokenLimit??32000)>.7||Number(input.repeatedReads??0)>=3?'bloated':'healthy';
  return {kind:'CONTEXT_HEALTH',state,recommendedAction:state==='stale-clash'?'rebuild-capsule':state==='low-roi'?'fresh-rollover':state==='bloated'?'mask':'continue',signals:input};
}
