import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ContextBudgetManager} from '../dist/context-budget.js';
import {artifactRead,saveArtifact,listArtifacts} from '../dist/artifacts.js';
import {canonicalJson} from '../dist/prompt-frame.js';
import {assertClaims} from '../dist/intelligence.js';

async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'orch-pages-'));try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('masked source recovery terminates in visible contiguous pages after budget exhaustion',()=>fixture(async workspace=>{
 const budget=new ContextBudgetManager();budget.used.retrievalTokens=20000;
 const body='tracking_company_id: Optional[UUID] = ForeignKey("tracking_companies.id")\n'.repeat(160);
 const result={path:'service/models.py',output:body,sha256:'abc',startLine:1329,endLine:1488,nextStartLine:null,totalLines:2378};
 const masked=await budget.observation(workspace,{taskId:'T'},'repo_read',result);
 assert.equal(masked.maskLevel,'handle-only');assert.equal(masked.path,result.path);assert.equal(masked.startLine,1329);assert.equal(masked.retrieval.section,'result');
 const original=await artifactRead(workspace,masked.artifactId,{taskId:'T',section:'result',limit:12000});
 const count=(await listArtifacts(workspace)).length;let offset=0,combined='';
 do{
  const raw=await artifactRead(workspace,masked.artifactId,{taskId:'T',section:'result',offset,limit:12000});
  const page=await budget.observation(workspace,{taskId:'T'},'artifact_read',raw);
  assert.equal(page.masked,undefined);assert.equal(page.artifactId,masked.artifactId);assert(canonicalJson(page).length<=4000);
  assert.equal(page.content,raw.content.slice(0,page.content.length));assert(page.content.length>0);combined+=page.content;
  if(page.nextOffset===null)break;
  assert.equal(page.nextOffset,offset+page.content.length);offset=page.nextOffset;
 }while(true);
 assert.equal(combined,JSON.stringify(result,null,2));assert(combined.includes('Optional[UUID]'));
 assert.equal(original.totalCharacters,combined.length);assert.equal((await listArtifacts(workspace)).length,count);
 assert(budget.categoryOverruns().retrievalTokens>0);
}));

test('escaped pages retain nonzero offsets, bounds and terminal state',()=>fixture(async workspace=>{
 const value='"\\\n🙂'.repeat(3000);const a=await saveArtifact(workspace,'FIXTURE',value,{taskId:'T'});
 const budget=new ContextBudgetManager();budget.used.retrievalTokens=50000;
 const raw=await artifactRead(workspace,a.artifactId,{taskId:'T',offset:17,limit:12000});
 const page=await budget.observation(workspace,{taskId:'T'},'artifact_read',raw);
 assert(canonicalJson(page).length<=4000);assert.equal(page.offset,17);assert.equal(page.content,value.slice(17,page.nextOffset));
 const tail=await budget.observation(workspace,{taskId:'T'},'artifact_read',await artifactRead(workspace,a.artifactId,{taskId:'T',offset:value.length-9,limit:12000}));
 assert.equal(tail.content,value.slice(-9));assert.equal(tail.nextOffset,null);assert.equal(tail.truncated,false);
 assert.equal((await listArtifacts(workspace)).length,1);
}));

test('artifact authorization precedes paging and oversized metadata makes no false progress',()=>fixture(async workspace=>{
 const a=await saveArtifact(workspace,'FIXTURE','private',{taskId:'OTHER'});
 await assert.rejects(artifactRead(workspace,a.artifactId,{taskId:'T'}),/different task/);
 const budget=new ContextBudgetManager();const page=await budget.observation(workspace,{},'artifact_read',{artifactId:a.artifactId,offset:0,content:'private',totalCharacters:7,metadata:{huge:'x'.repeat(6000)},truncated:false,nextOffset:null});
 assert.equal(page.blocked,true);assert.equal(page.errorClass,'CONTEXT_PAGE_METADATA_TOO_LARGE');assert.equal(page.nextOffset,undefined);assert(canonicalJson(page).length<=4000);
 assert.equal((await listArtifacts(workspace)).length,1);
}));

test('local Spanish cause denials do not promote hypotheses or hide another assertion',()=>{
 for(const denial of ['No hay causa raíz confirmada','No existe una causa exacta','No tenemos la causa raíz confirmada'])assert.doesNotThrow(()=>assertClaims([],denial+': faltan datos del rol.'));
 assert.throws(()=>assertClaims([],'No hay causa raíz confirmada en OTP. La causa exacta es el tenant.'),/language promotes/);
 assert.throws(()=>assertClaims([],'Hay causa raíz confirmada: es el tenant.'),/language promotes/);
});
