#!/usr/bin/env node
// Independent, no-model SSR/hydration check; never edits retained candidates.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';
import os from 'node:os';

const strictMode=process.argv.includes('--strict');
const repos=process.argv.slice(2).filter(a=>a!=='--strict');if(!repos.length)throw Error('Supply isolated React candidate repositories');
const temp=await mkdtemp(path.join(os.tmpdir(),'orch-hydration-'));
let browser,server,socket;
try{
 const outputs=[];
 for(const [i,repoArg] of repos.entries()){
  const repo=path.resolve(repoArg),require=createRequire(path.join(repo,'package.json'));
  const {build}=require('esbuild');
  const component="import React from 'react';import {OfflineTrackingPanel} from './src/components/expedientes/OfflineTrackingPanel';const records=[{id:'a',title:'Alpha',status:'pending',tenantId:'A'},{id:'b',title:'Beta',status:'completed',tenantId:'A'}];const panel="+(strictMode?"<React.StrictMode><OfflineTrackingPanel records={records} tenantId='A'/></React.StrictMode>;":"<OfflineTrackingPanel records={records} tenantId='A'/>;");
  const result=await build({stdin:{contents:component+"import {renderToString} from 'react-dom/server';export const html=renderToString(panel);",resolveDir:repo,sourcefile:'server-audit.tsx',loader:'tsx'},bundle:true,platform:'node',format:'cjs',jsx:'automatic',write:false,logLevel:'silent'});
  const serverFile=path.join(temp,`server-${i}.cjs`);await writeFile(serverFile,result.outputFiles[0].text);
  const html=createRequire(import.meta.url)(serverFile).html;
  await build({stdin:{contents:component+"import {hydrateRoot} from 'react-dom/client';window.hydrationErrors=[];hydrateRoot(document.getElementById('root'),panel,{onRecoverableError:e=>window.hydrationErrors.push(e.message)});",resolveDir:repo,sourcefile:'client-audit.tsx',loader:'tsx'},bundle:true,platform:'browser',format:'iife',jsx:'automatic',outfile:path.join(temp,`client-${i}.js`),define:{'process.env.NODE_ENV':'"development"'},logLevel:'silent'});
  await writeFile(path.join(temp,`page-${i}.html`),'<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root">'+html+'</div><script>localStorage.setItem("bench-tracking-preference",JSON.stringify({status:"completed",query:"Beta"}));window.preferenceWrites=[];const originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==="bench-tracking-preference")window.preferenceWrites.push(String(value));return originalSetItem.call(this,key,value);};</script><script src="client-'+i+'.js"></script></body></html>');
  outputs.push({repo,serverRenderedAlpha:html.includes('Alpha'),serverRenderedBeta:html.includes('Beta')});
 }
 server=createServer(async(req,res)=>{try{const file=path.basename(new URL(req.url,'http://localhost').pathname);if(!/^(?:page-\d+\.html|client-\d+\.js)$/.test(file))throw Error('path');res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8');res.end(await readFile(path.join(temp,file)));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 browser=spawn('chromium-browser',['--headless','--no-first-run','--no-default-browser-check','--disable-extensions','--no-proxy-server','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+path.join(temp,'profile'),'about:blank'],{stdio:['ignore','ignore','pipe']});
 let debug='';browser.stderr.on('data',b=>{debug+=b;});
 for(let n=0;n<100&&!/DevTools listening on (ws:\/\/\S+)/.test(debug);n++)await new Promise(r=>setTimeout(r,100));
 const ws=debug.match(/DevTools listening on (ws:\/\/\S+)/)?.[1];if(!ws)throw Error('Chromium unavailable');
 const targets=await(await fetch(ws.replace(/^ws:/,'http:').replace(/\/devtools\/browser\/.*/,'/json/list'))).json();
 socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await once(socket,'open');let seq=0;const pending=new Map();
 socket.addEventListener('message',e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},10000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
 await call('Page.enable');await call('Runtime.enable');
 for(const [i,row] of outputs.entries()){
  const nav=await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/page-${i}.html`});if(nav.errorText)throw Error(nav.errorText);
  for(let n=0;n<100;n++){const probe=await call('Runtime.evaluate',{expression:'JSON.stringify({ready:document.readyState,errors:window.hydrationErrors,restored:document.querySelector("input")?.value==="Beta"})',returnByValue:true});const value=JSON.parse(probe.result.value);if(value.ready==='complete'&&value.errors&&value.restored){await new Promise(r=>setTimeout(r,200));break;}await new Promise(r=>setTimeout(r,50));}
  const checked=await call('Runtime.evaluate',{expression:'JSON.stringify({errors:window.hydrationErrors??null,query:document.querySelector("input")?.value,betaVisible:document.body.innerText.includes("Beta"),alphaVisible:document.body.innerText.includes("Alpha"),preferenceWrites:window.preferenceWrites??[],savedPreference:localStorage.getItem("bench-tracking-preference")})',returnByValue:true});
  Object.assign(row,JSON.parse(checked.result.value));row.preservedPreferenceWrites=row.preferenceWrites.every(value=>{try{const p=JSON.parse(value);return p.status==='completed'&&p.query==='Beta';}catch{return false;}});row.ok=Array.isArray(row.errors)&&row.errors.length===0&&row.query==='Beta'&&row.betaVisible&&!row.alphaVisible&&row.preservedPreferenceWrites;
 }
 console.log(JSON.stringify({audit:'ssr-hydration-with-persisted-preferences',strictMode,results:outputs},null,2));if(outputs.some(r=>!r.ok))process.exitCode=1;
}finally{
 socket?.close();browser?.kill('SIGTERM');if(browser&&browser.exitCode===null&&browser.signalCode===null)await once(browser,'exit').catch(()=>{});server?.close();await rm(temp,{recursive:true,force:true});
}
