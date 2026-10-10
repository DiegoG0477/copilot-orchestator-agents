import {capabilityPhaseForRole,type CapabilityPhase} from './capability-phase.js';
import {matchCapabilityTriggers} from './capability-triggers.js';
import {capabilityRegistry,canonicalCapabilityIds,CAPABILITY_ALIASES,type CapabilityManifest} from './capability-registry.js';
export type CapabilityMode='auto'|'manual'|'off';
export type RouteInput={intent:string;role:string;executionMode?:string;files?:string[];frameworks?:string[];languages?:string[];signals?:string[];phase?:CapabilityPhase;hasCodeProfile?:boolean;hasDesignProfile?:boolean;visualReference?:boolean;explicitDesign?:boolean;designDriver?:string;capabilityMode?:CapabilityMode;capabilities?:string[];testsAllowed?:boolean;hasTestHarness?:boolean;disabled?:string[]};
export function bugIntent(text:string){return /\b(?:debug|debug_record|depurar|bug|failure|failing|regression|crash|exception|NullPointerException|TypeError|ReferenceError|SyntaxError|broken|unexpected runtime|test fails|error de ejecuci[oó]n|fallo|falla|error inesperado)\b/i.test(text) && !/\b(?:docs-only|documentation-only|mechanical rename)\b/i.test(text);}
export function reactCategories(input:RouteInput){const text=input.intent+' '+(input.files??[]).join(' ');const categories=new Set<string>();
  if(/fetch|async|server|api|waterfall/i.test(text)){categories.add('async');categories.add('server');}
  if(/import|bundle|dependency|client component/i.test(text))categories.add('bundle');
  if(/render|memo|state|effect|performance|slow|lento/i.test(text)){categories.add('rerender');categories.add('rendering');}
  if(/client|swr|query|fetch/i.test(text))categories.add('client');
  if(/javascript|loop|array|object|micro.?optim/i.test(text))categories.add('js');
  if(/advanced|callback ref|useevent|custom hook/i.test(text))categories.add('advanced');
  if(!categories.size){categories.add('rendering');}
  if(['validator','reviewer'].includes(input.role)){categories.add('async');categories.add('bundle');}return [...categories].sort();
}
export function routeCapabilities(input:RouteInput,catalog:CapabilityManifest[]=capabilityRegistry()){
  const mode=input.capabilityMode??'auto',chosen=new Set<string>(),enforced=new Set<string>();
  const reasons:Record<string,string>={},scores:Record<string,number>={},triggerEvidence:Record<string,any>={},skipped:Record<string,string>={};
  const disabled=[...new Set((input.disabled??[]).map(id=>CAPABILITY_ALIASES[id]??id))],explicit=mode==='off'?[]:canonicalCapabilityIds(input.capabilities??[]);
  const phase=input.phase??capabilityPhaseForRole(input.role);
  const allowed=(c:CapabilityManifest)=>c.roles.includes(input.role)&&(!c.phases?.length||c.phases.includes(phase));
  for(const c of catalog)if(c.roles.includes(input.role)&&!allowed(c))skipped[c.id]=`phase mismatch: ${phase}`;
  const add=(id:string,reason:string,confidence:number,mandatory=false)=>{const c=catalog.find(c=>c.id===id);if(c&&(mandatory?c.roles.includes(input.role):allowed(c))&&(mandatory||!disabled.includes(id))){chosen.add(id);reasons[id]=reason;scores[id]=Math.max(scores[id]??0,confidence);if(mandatory)enforced.add(id);}};
  const repo=!input.executionMode||input.executionMode==='REPO_ENGINEERING';
  const ui=!!input.visualReference||(input.files??[]).some(f=>/\.(tsx|jsx|vue|svelte|css|scss|html)$/i.test(f))||/\b(ui|frontend|landing|dashboard|form|button|overflow|responsive|aria|screen|screenshot|mockup|page|portfolio|interfaz|pantalla)\b/i.test(input.intent);
  const trivial=/\b(overflow|aria-label|click handler|typo|tiny|small css|scrollbar|focus fix)\b/i.test(input.intent);
  const creative=ui&&!trivial&&/\b(create|new|redesign|crear|crea|nueva?|redise[nñ](?:a|ar|o))\b/i.test(input.intent);
  const highStyle=creative&&/\b(premium|editorial|high[- ]style|impactante|visualmente impactante|bold|artistic)\b/i.test(input.intent);
  const react=(input.frameworks??[]).some(x=>/^(react|next|nextjs)$/i.test(x))||(input.files??[]).some(f=>/\.(tsx|jsx)$/i.test(f));
  // Enforced runtime components remain truthful in manual/off modes.
  add('context-budget','enforced runtime context management',1,true);
  if(repo){add('code-search','available scoped runtime search',1,true);if(bugIntent(input.intent))add('debug-pack','enforced runtime bug evidence gates',1,true);}
  if(repo&&mode!=='off')for(const id of explicit)add(id,'explicit selection',1);
  const signals=[...(input.signals??[])];
  if(ui&&(creative||input.visualReference||(input.files??[]).some(f=>/\.(tsx|jsx|vue|svelte|css|scss|html)$/i.test(f))))signals.push('ui-change');if(creative)signals.push('creative-ui');if(highStyle)signals.push('high-style-ui');
  if(react&&ui)signals.push('react-ui');if(input.visualReference&&ui&&!trivial)signals.push('accepted-visual-reference');
  if(input.hasCodeProfile)signals.push('has-code-profile');if(input.hasDesignProfile)signals.push('repo-design-md');
  if(bugIntent(input.intent))signals.push('bug');if(ui&&['validator','reviewer'].includes(input.role))signals.push('ui-audit');
  if(mode==='auto'&&repo)for(const c of catalog){
    if(!allowed(c)||c.autoApply==='explicit'||disabled.includes(c.id)||enforced.has(c.id)||(c.id==='debug-pack'&&!bugIntent(input.intent)))continue;
    const match=matchCapabilityTriggers(c,{...input,signals});triggerEvidence[c.id]=match;
    const threshold=['medium','large'].includes(c.contextCost) ? 0.8 : 0.55;
    if(c.autoApply==='always'||match.confidence>=threshold)add(c.id,c.autoApply==='always'?'manifest autoApply=always':'manifest trigger match',c.autoApply==='always'?1:match.confidence);
    else if(match.matched)skipped[c.id]=`confidence ${match.confidence} below ${threshold}`;
  }
  if(chosen.has('brainstorming')&&(bugIntent(input.intent)||!/greenfield|unspecified behavior|explore architecture|architecture design request|comportamiento no definido/i.test(input.intent)))chosen.delete('brainstorming');
  if(chosen.has('repo-style')&&!input.hasCodeProfile){chosen.delete('repo-style');skipped['repo-style']='code_profile_missing: work_capabilities(action=style_scan) creates a persisted repository profile; selecting this overlay does not create or apply one';}
  const driverCapabilities=catalog.filter(c=>c.designDriver),requested=driverCapabilities.filter(c=>chosen.has(c.id)&&explicit.includes(c.id));
  let designDriver='none';
  if(repo&&ui&&input.role==='implementation'&&mode!=='off'){
    if(input.explicitDesign)designDriver='explicit-user';else if(input.visualReference)designDriver='visual-reference';else if(input.hasDesignProfile)designDriver='repo-design';
    else if(!trivial){
      if(requested.length>1)throw new Error('CAPABILITY_CONFLICT: multiple explicit design drivers');
      designDriver=input.designDriver??requested[0]?.designDriver??(mode==='auto'&&creative?(highStyle?'taste':'openai-frontend'):'none');
    }
    if(designDriver==='gpt-taste'&&(!(input.designDriver==='gpt-taste'||explicit.includes('gpt-taste'))||!creative||/dashboard|enterprise|conservative|legacy|bug|regression/i.test(input.intent)))throw new Error('CAPABILITY_POLICY_DENIED: gpt-taste requires explicit creative marketing scope');
    const selected=driverCapabilities.find(c=>c.designDriver===designDriver);
    for(const c of driverCapabilities)chosen.delete(c.id);
    if(selected){const confidence=input.designDriver||explicit.includes(selected.id)?1:Math.max(scores[selected.id]??0,creative ? 0.85 : 0);if(confidence>=.8)add(selected.id,'single selected design driver',confidence);if(!chosen.has(selected.id))designDriver='none';}
  }else for(const c of driverCapabilities)chosen.delete(c.id);
  if(chosen.has('tdd')&&(!input.testsAllowed||!input.hasTestHarness||/prototype|migration|docs|documentation/i.test(input.intent)))throw new Error('CAPABILITY_POLICY_DENIED: TDD requires allowed tests and an existing harness');
  for(let pass=0;pass<catalog.length;pass++){const before=chosen.size;for(const c of catalog.filter(c=>chosen.has(c.id)))for(const required of c.requires){add(required,'required by '+c.id,scores[c.id]??1);if(!chosen.has(required))throw new Error('CAPABILITY_REQUIREMENT_DENIED: '+c.id+' requires '+required);}if(before===chosen.size)break;}
  for(const key of Object.keys(reasons))if(!chosen.has(key)){delete reasons[key];delete scores[key];}
  for(const c of catalog.filter(c=>chosen.has(c.id)))for(const conflict of c.conflicts)if(chosen.has(conflict))throw new Error('CAPABILITY_CONFLICT: '+c.id+' '+conflict);
  const ids=catalog.filter(c=>chosen.has(c.id));
  return {phase,builtins:ids.filter(c=>c.kind==='builtin').map(c=>c.id),enforcedBuiltins:[...enforced].sort(),overlays:ids.filter(c=>c.kind==='overlay').map(c=>c.id),workflows:ids.filter(c=>c.kind==='workflow').map(c=>c.id),resources:ids.filter(c=>c.kind==='resource').map(c=>c.id),designDriver,reactCategories:chosen.has('react-best-practices')?reactCategories(input):[],confidence:Math.min(...ids.filter(c=>!enforced.has(c.id)).map(c=>scores[c.id]),1),scores,reasons,triggerEvidence,skipped,modelCalls:0};
}
