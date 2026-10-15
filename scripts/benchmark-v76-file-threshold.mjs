// Scenario module for the v7.6 measurement of the Antigravity file:// threshold.
// A large plan source is imported once; the supervisor then reads it with four explicit page sizes and the
// harness checks, per read, whether the client returned the content inline or as a file:// reference.
import {readFile} from 'node:fs/promises';

const SPEC_LINES=Array.from({length:420},(_,i)=>`R${i+1}: The case workspace stores revision ${i+1} of the intake form, keeps the reviewer note separate from the applicant answer, and rejects any update whose version does not match the stored version.`);
export const SPEC=`# Intake form requirements (fixture)\n\n${SPEC_LINES.join('\n')}\n`;
// Entries are numbers, or 'default' for a read that omits limit (the product default).
export const LIMITS=(process.env.FILE_THRESHOLD_LIMITS??'3000,4000,5000,6000').split(',').map(v=>v==='default'?null:Number(v));

export async function prepare({put}){
  await put('bench/spec.md',SPEC);
  return {
    task:`Activa el modo de app orch-plan explícitamente con work_begin(appMode:"plan"). Importa bench/spec.md con work_plan import. Luego lee esa fuente con work_plan read, UNA llamada por cada límite, en este orden y siempre desde offset 0: ${LIMITS.map(l=>l===null?'sin limit (omítelo)':'limit '+l).join(', después ')}. No repitas ni amplíes ninguna lectura. Al final responde solo con la lista de los límites y, para cada uno, si la respuesta llegó como contenido o como referencia file://.`,
    baselinePaths:['bench/spec.md'],
  };
}

// Evidence is read from the client transcript after the run: the harness does not judge the answer.
export async function verify({dir}){
  const transcript=await readFile(`${dir}/stdout.jsonl`,'utf8').catch(()=>'');
  return {ok:transcript.length>0,specCharacters:SPEC.length};
}
