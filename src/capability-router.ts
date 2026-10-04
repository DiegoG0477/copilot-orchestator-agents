import {capabilityRegistry,canonicalCapabilityIds} from './capability-registry.js';
export type CapabilityMode='auto'|'manual'|'off';
export type RouteInput={intent:string;role:string;executionMode?:string;files?:string[];frameworks?:string[];hasCodeProfile?:boolean;hasDesignProfile?:boolean;visualReference?:boolean;explicitDesign?:boolean;designDriver?:string;capabilityMode?:CapabilityMode;capabilities?:string[];testsAllowed?:boolean;hasTestHarness?:boolean;disabled?:string[]};
export function bugIntent(text:string){return /\b(?:debug|depurar|bug|failure|failing|regression|crash|exception|NullPointerException|TypeError|ReferenceError|SyntaxError|broken|unexpected runtime|test fails|error de ejecuci[oó]n|fallo|falla|error inesperado)\b/i.test(text) && !/\b(?:docs-only|documentation-only|mechanical rename)\b/i.test(text);}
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
export function routeCapabilities(input:RouteInput){
  const catalog=capabilityRegistry(),mode=input.capabilityMode??'auto',chosen=new Set<string>(),reasons:Record<string,string>={};
  const add=(id:string,reason:string)=>{const c=catalog.find(c=>c.id===id);if(c?.roles.includes(input.role) && !(input.disabled??[]).includes(id)){chosen.add(id);reasons[id]=reason;}};
  if(input.executionMode && input.executionMode!=='REPO_ENGINEERING')return {builtins:[],overlays:[],workflows:[],resources:[],designDriver:'none',reactCategories:[],confidence:1,reasons,modelCalls:0};
  if(mode!=='off')for(const id of canonicalCapabilityIds(input.capabilities??[]))add(id,'explicit selection');
  const ui=!!input.visualReference||(input.files??[]).some(f=>/\.(tsx|jsx|vue|svelte|css|scss|html)$/.test(f)) || /\b(ui|frontend|landing|dashboard|form|button|overflow|responsive|aria|screen|screenshot|mockup|page|portfolio|interfaz|pantalla)\b/i.test(input.intent);
  const trivial=/\b(overflow|aria-label|click handler|typo|tiny|small css|scrollbar|focus fix)\b/i.test(input.intent);
  const creative=ui&&!trivial&&/\b(create|new|redesign|landing|portfolio|marketing|crear|nueva|redise[nñ]|professional|profesional)\b/i.test(input.intent);
  const react=(input.frameworks??[]).some(x=>/^(react|next|nextjs)$/i.test(x))||(input.files??[]).some(f=>/\.(tsx|jsx)$/.test(f));
  if(mode==='auto'){
    add('code-search','repo-scoped discovery');add('context-budget','budgeted context');
    if(input.hasCodeProfile)add('repo-style','persisted CODE_PROFILE');
    if(!bugIntent(input.intent)&&/greenfield|unspecified behavior|explore architecture|architecture design request|comportamiento no definido/i.test(input.intent))add('brainstorming','explicit unresolved greenfield/design behavior');
    if(bugIntent(input.intent)){add('debug-pack','bug/failure intent');}
    if(ui){add('ui-core','user-facing change');if(['validator','reviewer'].includes(input.role))add('web-design-guidelines','UI audit phase');}
    if(react&&ui)add('react-best-practices','React/Next + affected UI');
    if(/performance|slow|latency|bundle|lento/i.test(input.intent))add('performance','performance intent');
    if(/security|auth|owasp|injection|credential|seguridad/i.test(input.intent))add('security-owasp','security intent');
    if(creative)add('frontend-quality','design/implementation/QA workflow');
    if(ui&&input.visualReference&&!trivial)add('image-to-code','accepted image reference');
  }
  const drivers=['taste','gpt-taste'];
  let designDriver='none';
  if(ui && input.role==='implementation' && mode!=='off'){
    if(input.explicitDesign)designDriver='explicit-user';else if(input.visualReference)designDriver='visual-reference';else if(input.hasDesignProfile)designDriver='repo-design';
    else if(!trivial&&(creative||drivers.some(id=>chosen.has(id))))designDriver=input.designDriver??(chosen.has('gpt-taste')?'gpt-taste':'taste');
    for(const id of drivers)chosen.delete(id);
    if(designDriver==='gpt-taste'&&(!creative||/dashboard|enterprise|conservative|legacy|bug|regression/i.test(input.intent)))throw new Error('CAPABILITY_POLICY_DENIED: gpt-taste requires explicit creative marketing scope');
    if(drivers.includes(designDriver))add(designDriver,'single selected design driver');
    if(input.hasDesignProfile)add('design-profile','current repository design authority');
  }else for(const id of drivers)chosen.delete(id);
  if(chosen.has('tdd') && (!input.testsAllowed||!input.hasTestHarness||/prototype|migration|docs|documentation/i.test(input.intent)))throw new Error('CAPABILITY_POLICY_DENIED: TDD requires allowed tests and an existing harness');
  for(let pass=0;pass<catalog.length;pass++){const before=chosen.size;for(const c of catalog.filter(c=>chosen.has(c.id)))for(const required of c.requires){add(required,'required by '+c.id);if(!chosen.has(required))throw new Error('CAPABILITY_REQUIREMENT_DENIED: '+c.id+' requires '+required);}if(chosen.size===before)break;}
  for(const key of Object.keys(reasons))if(!chosen.has(key))delete reasons[key];
  for(const c of catalog.filter(c=>chosen.has(c.id)))for(const conflict of c.conflicts)if(chosen.has(conflict))throw new Error('CAPABILITY_CONFLICT: '+c.id+' '+conflict);
  const ids=catalog.filter(c=>chosen.has(c.id));
  return {builtins:ids.filter(c=>c.kind==='builtin').map(c=>c.id),overlays:ids.filter(c=>c.kind==='overlay').map(c=>c.id),workflows:ids.filter(c=>c.kind==='workflow').map(c=>c.id),resources:ids.filter(c=>c.kind==='resource').map(c=>c.id),designDriver,reactCategories:chosen.has('react-best-practices')?reactCategories(input):[],confidence:1,reasons,modelCalls:0};
}
