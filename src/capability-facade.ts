import * as z from 'zod/v4';
import {capabilityRegistry} from './capability-registry.js';

// Fixed names, never user-controlled internal dispatch. Each example describes
// parameters only; workContext always remains outside that object.
export const capabilityOperations = {
  route:{tool:'capability_route',example:{intent:'Review React accessibility',role:'reviewer',frameworks:['react'],files:['src/page.tsx']}},
  configure:{tool:'set_capabilities',example:{mode:'manual',capabilities:['ui-core'],disabled:[]}},
  code_profile:{tool:'code_profile',example:{}},
  style_scan:{tool:'scan_code_profile',example:{force:false}},
  design_profile:{tool:'design_profile',example:{}},
  design_catalog:{tool:'design_catalog',example:{query:''}},
  design_select:{tool:'design_select',example:{id:'<id returned by design_catalog>'}},
  theme:{tool:'theme_catalog',example:{}},
  visual_spec:{tool:'visual_spec',example:{imagePath:'bench/reference.png'}},
  visual_compare:{tool:'visual_compare',example:{referencePath:'bench/reference.png',renderedPath:'bench/rendered.png',tolerance:0.01}},
  context:{tool:'context_health',example:{repeatedReads:3,progress:0}},
  debug:{tool:'debug_pack',example:{}}
} as const;
export const skillOperations = {
  candidates:{tool:'skill_candidates',example:{}},
  create:{tool:'skill_candidate',example:{id:'local-pattern',repeatedPattern:'Repeated local convention',sourceTasks:['<task1>','<task2>','<task3>'],proposedKind:'overlay',triggerExamples:['bounded local implementation'],negativeTriggerExamples:['unrelated task'],expectedBenefit:'Avoid repeated discovery',body:'Preserve the documented convention.'}},
  evaluate:{tool:'skill_configure_eval',example:{candidates:['<exact SKILL_CANDIDATE artifact id>']}},
  benchmark:{tool:'skill_benchmark',example:{candidateId:'<exact candidate artifact id>',withRunIds:['<native WITH run id>'],withoutRunIds:['<native WITHOUT run id>'],stochastic:false,triggers:[{intent:'bounded local implementation',shouldTrigger:true,triggered:true,split:'holdout'}]}},
  promote:{tool:'skill_promote',example:{candidateId:'<exact candidate artifact id>',benchmarkId:'<exact SKILL_BENCHMARK artifact id>',decisionId:'<fresh exact human DEC>'}}
} as const;
const reserved=new Set(['workspace','taskId','client','requestId','turnToken','repo','tool','handler']);
export function capabilityParameterContract(tool:string,schema:any,parameters:any,example:any){
  if(!schema?.shape)throw Error('CAPABILITY_CONTROL_SCHEMA_UNAVAILABLE: '+tool);
  const publicSchema=z.object(Object.fromEntries(Object.entries(schema.shape).filter(([key])=>!reserved.has(key)))).strict();
  const parsed=publicSchema.safeParse(parameters);
  if(parsed.success)return {ok:true as const,parameters:parsed.data};
  const js=z.toJSONSchema(publicSchema,{unrepresentable:'any'});
  const issueNames=[...new Set(parsed.error.issues.map(issue=>issue.path.join('.')||'parameters'))];
  return {ok:false as const,reason:'work_arguments_invalid',issues:parsed.error.issues.slice(0,8).map(issue=>({path:issue.path,message:issue.message})),missingOrInvalid:issueNames,
    // Publish the selected operation only; no full multi-operation union dump.
    required:js.required??[],fields:Object.fromEntries(Object.entries(js.properties??{}).map(([key,value]:[string,any])=>[key,{type:value.type??(value.enum?'enum':'structured'),...(value.enum?{values:value.enum}:{})}])),parameterExample:example};
}
export function publicCapabilityCatalog(){
  return {capabilities:capabilityRegistry().map(c=>({id:c.id,kind:c.kind,roles:c.roles,phases:c.phases,bodyAvailable:!!c.body})),
    operations:Object.fromEntries(Object.entries(capabilityOperations).map(([action,s])=>[action,{parameters:s.example}])),
    skillOperations:Object.fromEntries(Object.entries(skillOperations).map(([action,s])=>[action,{parameters:s.example}])),
    guidance:'Configure task preferences before discovery when needed. Overlays run in their permitted roles/phases; selecting one is not proof of functional use. theme returns actual palette metadata/body, not an empty overlay. Skill promotion still requires native comparison and fresh exact human authorization. All examples require the unchanged work_begin.workContext at top level.'};
}
