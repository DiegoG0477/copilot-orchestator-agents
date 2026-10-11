import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {observeAgySupervisor,parseAgyLabel} from './benchmark-agy-identity.mjs';

const localName=(d)=>'cli-'+[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('')+'_'+[d.getHours(),d.getMinutes(),d.getSeconds()].map(n=>String(n).padStart(2,'0')).join('')+'.log';
const LABEL='Propagating selected model override to backend: label="Gemini 3.8 Flash (High)"';

async function fixture(files){
 const dir=await mkdtemp(path.join(os.tmpdir(),'agy-identity-'));
 for(const [name,body] of Object.entries(files))await writeFile(path.join(dir,name),body);
 return dir;
}

test('parses the Antigravity label into model and reasoning effort', () => {
 assert.deepEqual(parseAgyLabel('Gemini 3.8 Flash (High)'),{model:'gemini-3.8-flash',reasoningEffort:'high'});
 assert.deepEqual(parseAgyLabel('Claude Opus 5.5'),{model:'claude-opus-5.5',reasoningEffort:null});
});

test('attributes a run to the single log that starts inside its window', async () => {
 const start=new Date(2026,9,11,13,8,4);
 const dir=await fixture({[localName(start)]:`x\n${LABEL}\n`,[localName(new Date(2026,9,10,9,0,0))]:`${LABEL}\n`});
 const report={startedAt:new Date(start.getTime()+1000).toISOString(),finishedAt:new Date(start.getTime()+60000).toISOString()};
 const identity=await observeAgySupervisor(report,{logDir:dir});
 assert.equal(identity.observed,true);
 assert.equal(identity.model,'gemini-3.8-flash');
 assert.equal(identity.reasoningEffort,'high');
});

test('reports no identity when no log falls inside the window', async () => {
 const dir=await fixture({[localName(new Date(2026,9,10,9,0,0))]:`${LABEL}\n`});
 const report={startedAt:new Date(2026,9,11,13,0,0).toISOString(),finishedAt:new Date(2026,9,11,13,5,0).toISOString()};
 assert.deepEqual(await observeAgySupervisor(report,{logDir:dir}),{observed:false,reason:'no_log_in_window',candidates:[]});
});

test('refuses to attribute when two logs overlap the window', async () => {
 const start=new Date(2026,9,11,13,8,4);
 const dir=await fixture({[localName(start)]:`${LABEL}\n`,[localName(new Date(start.getTime()+2000))]:`${LABEL}\n`});
 const report={startedAt:start.toISOString(),finishedAt:new Date(start.getTime()+60000).toISOString()};
 const identity=await observeAgySupervisor(report,{logDir:dir});
 assert.equal(identity.observed,false);
 assert.equal(identity.reason,'ambiguous_log_window');
});

test('refuses to attribute when the log names no model label', async () => {
 const start=new Date(2026,9,11,13,8,4);
 const dir=await fixture({[localName(start)]:'Print mode: starting (model="")\n'});
 const report={startedAt:start.toISOString(),finishedAt:new Date(start.getTime()+60000).toISOString()};
 const identity=await observeAgySupervisor(report,{logDir:dir});
 assert.deepEqual(identity,{observed:false,reason:'no_model_label',labels:[],log:localName(start)});
});

test('refuses to attribute when the window holds two different labels', async () => {
 const start=new Date(2026,9,11,13,8,4);
 const dir=await fixture({[localName(start)]:`${LABEL}\nPropagating selected model override to backend: label="Claude Opus 5.5"\n`});
 const report={startedAt:start.toISOString(),finishedAt:new Date(start.getTime()+60000).toISOString()};
 const identity=await observeAgySupervisor(report,{logDir:dir});
 assert.equal(identity.observed,false);
 assert.equal(identity.reason,'multiple_model_labels');
});
