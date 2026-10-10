import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
export const scenarios=['design-frontend-quality','design-taste','design-gpt-taste'];
export async function prepare({scenario,put,source}){
 const id=scenario.slice(7);if(!scenarios.includes(scenario))throw Error('Unknown design case');
 const browser=(await readFile(source+'/scripts/audit-benchmark-ui.mjs','utf8')).replaceAll('bench/dashboard.html','bench/landing.html');
 await put('package.json',JSON.stringify({type:'module',scripts:{test:'node bench/browser-check.mjs --assert --read-only .'}}));
 await put('bench/browser-check.mjs',browser);
 await put('bench/brief.md','# New creative campaign\nCreate an original Spanish landing page for a two-session independent film festival. Choose coherent palette, typography, spacing and restrained motion; explain choices. No existing visual reference, design profile or prescribed layout. Program records: Alpha/pending and Beta/completed. Functional controls: status all|pending|completed and case-insensitive title search; Spanish empty state. Labels, keyboard focus and no overflow or clipped controls at 375/720. Use real visible DOM records, not decorative controls. No network/assets/dependencies.\n');
 return {implementation:true,id,baselinePaths:['package.json'],owned:['bench/landing.html','bench/filter.mjs'],task:`Create new creative marketing landing según bench/brief.md. Antes del worker configura work_capabilities action=configure con parameters={mode:"manual",capabilities:["${id}","ui-core"]}; no selecciones otros design drivers ni referencias existentes. En work_implement usa profile=cheap, parameters.cheapVariant=coupled, parameters.cheapVariantReason="Controlled creative campaign with independent DOM, accessibility and responsive checks". Implementa únicamente bench/landing.html y bench/filter.mjs. La página debe importar el módulo y mostrar los dos registros Alpha/pending y Beta/completed. Aceptación: node bench/browser-check.mjs --assert --read-only . exits with code 0; controles funcionales, labels y foco, sin desborde ni recorte. Ejecuta exactamente ese check, inspecciona el resultado y explica decisiones concretas de diseño. FINAL Validator y work_publish para cierre. No npm install/build, red, fuentes externas, Git mutante ni cambios al brief/check. No llames work_capabilities route como sustituto de implementación funcional.`};
}
export async function verify({repo,baseline,runGit,tasks,artifacts,extra}){
 let output,error;try{output=execFileSync(process.execPath,['bench/browser-check.mjs','--assert','--read-only','.'],{cwd:repo,encoding:'utf8',timeout:40000});}catch(e){error=String(e)+' '+String(e.stdout??'').slice(-1000);}
 const changed=[...runGit(repo,'diff','--name-only',baseline).split('\n'),...runGit(repo,'ls-files','--others','--exclude-standard').split('\n')].filter(Boolean);
 const scope=changed.every(p=>extra.owned.includes(p));
 const routes=artifacts.filter(a=>a.kind==='CAPABILITY_SELECTION'||a.kind==='ADAPTIVE_CONTEXT');
 return {ok:!error&&scope&&tasks.some(t=>t.status==='completed'),output,error,scope,driver:extra.id,oracle:'DOM interaction, labels, containment, focus at375/720',semanticReviewRequired:true,limits:['Browser success does not assess design taste; root visual inspection and actual adaptive-context driver receipts are required','Shared worker credits are not attributed separately to overlays']};
}
