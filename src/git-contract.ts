import * as z from 'zod/v4';

// Contract failures must fit inline in clients that externalize large results.
// Never return the full discriminated-union schema or echo supplied patches.
export function gitContractRepair(action:string,schema:any,parameters:unknown,issues:any[]=[]){
 const full:any=schema?z.toJSONSchema(schema,{unrepresentable:'any'}):{};
 const properties=Object.fromEntries(Object.entries(full.properties??{}).map(([name,v]:[string,any])=>[name,{...(v.type?{type:v.type}:{}),...(v.enum?{enum:v.enum}:{}),...(v.description?{description:String(v.description).slice(0,160)}:{})}]));
 const detail:any[]=[];
 const walk=(items:any[],prefix:any[]=[])=>{for(const item of items){if(detail.length>=8)break;if(item.code==='invalid_union'&&item.errors?.length){for(const group of item.errors)walk(group,prefix);continue;}detail.push({path:['parameters',...prefix,...(item.path??[])],code:item.code,message:String(item.message??'Invalid value').slice(0,220)});}};
 walk(issues);
 const inputTemplate=action==='bundle'?{operations:[{key:'commit-1',kind:'commit',bounds:{repo:'<repo from status>',expectedHead:'<head from status>',message:'<requested commit message>',paths:['<exact file path>'],strategy:'isolated',source:'worktree'}},{key:'push-1',kind:'push',bounds:{repo:'<repo from status>',remote:'origin',branch:'<branch from status>',expectedCommit:'$commit:commit-1'}}]}:undefined;
 return {blocked:true,reason:parameters&&typeof parameters==='object'&&Object.keys(parameters).length?'work_arguments_invalid':'work_arguments_required',tool:'work_git',action,issues:detail,parameterSchema:{type:'object',required:full.required??[],properties},...(inputTemplate?{inputTemplate,templateOnly:true}:{}),next:{tool:'work_git',action},guidance:action==='bundle'?'Use parameters.operations=[{key,kind,bounds}]. key identifies each operation INSIDE the bundle; operationKey is used only when EXECUTING it. kind is commit|push|history|tag|pull_request. Replace template placeholders with reviewed values; include only requested operations. There is no top-level bundle kind/type/bounds. No Git action was executed. Correct the listed fields once; if still blocked, report this exact error instead of probing other actions.':'Correct the listed parameter paths; no Git action was executed. Do not guess other actions. Required fields are listed in parameterSchema.'};
}
