/** Broad families for independence, never for guessing a served model identity. */
export function modelFamily(modelId:string,observedFamily?:string):string {
  const value=(observedFamily||modelId).toLowerCase();
  for(const family of ['claude','gpt','gemini','deepseek','qwen','grok','mai'])if(value.includes(family))return family;
  return value;
}
