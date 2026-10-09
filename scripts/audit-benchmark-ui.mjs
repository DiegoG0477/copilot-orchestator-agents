#!/usr/bin/env node
// Deterministic local-browser audit, separate from the model's validation claims.
import {createServer} from 'node:http';import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';import {spawn} from 'node:child_process';import {once} from 'node:events';import path from 'node:path';import os from 'node:os';
const assertReference=process.argv.includes('--assert-reference');
const screenshots=process.argv.includes("--screenshots"),readOnly=process.argv.includes("--read-only"),assertChecks=process.argv.includes("--assert"),repos=process.argv.slice(2).filter(x=>!x.startsWith("--"));if(!repos.length)throw Error('Supply retained visual fixture repo paths');
const profile=await mkdtemp(path.join(os.tmpdir(),'orch-ui-audit-'));let browser,server,socket;
try{
 server=createServer(async(req,res)=>{try{const parsed=new URL(req.url,'http://localhost'),parts=parsed.pathname.split('/'),i=Number(parts[1]),repo=repos[i];if(!repo||parts.slice(2).some(x=>x==='..'))throw Error('path');const file=path.resolve(repo,decodeURIComponent(parts.slice(2).join('/')));if(!file.startsWith(path.resolve(repo)+path.sep))throw Error('path');const content=await readFile(file);res.setHeader('Content-Type',(/\.(?:mjs|js)$/.test(file))?'text/javascript':file.endsWith('.png')?'image/png':'text/html');res.end(content);}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
 browser=spawn('chromium-browser',['--headless','--no-first-run','--no-default-browser-check','--disable-extensions','--no-proxy-server','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
 let debug='';browser.stderr.on('data',b=>{debug+=b.toString()});
 for(let n=0;n<100&&!/DevTools listening on (ws:\/\/\S+)/.test(debug);n++)await new Promise(r=>setTimeout(r,100));
 const ws=debug.match(/DevTools listening on (ws:\/\/\S+)/)?.[1];if(!ws)throw Error('Browser did not expose CDP: '+debug.slice(0,1500));
 const targets=await (await fetch(ws.replace(/^ws:/,'http:').replace(/\/devtools\/browser\/.*/,'/json/list'))).json();socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await once(socket,'open');let seq=0;const pending=new Map();socket.addEventListener('message',e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){const p=pending.get(m.id);clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method))},10000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
 await call('Runtime.enable');await call('Page.enable');
 const results=[];
 for(const [i,repo] of repos.entries()){
  const row={repo,viewports:[]};
  for(const width of [720,375]){
   await call('Emulation.setDeviceMetricsOverride',{width,height:600,deviceScaleFactor:1,mobile:false});const url=`http://127.0.0.1:${port}/${i}/bench/dashboard.html`;
   // Each viewport starts a fresh test. Persisted display preferences from the
   // preceding no-match query must not masquerade as missing records on mobile.
   await call('Storage.clearDataForOrigin',{origin:new URL(url).origin,storageTypes:'all'});
   const nav=await call('Page.navigate',{url});if(nav.errorText)throw Error(nav.errorText);
   const evaluate=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value;
   let loaded=false;for(let attempt=0;attempt<50;attempt++){const state=await evaluate('JSON.stringify({url:document.URL,state:document.readyState})');const value=JSON.parse(state);if(value.url===url&&value.state==='complete'){loaded=true;break;}await new Promise(r=>setTimeout(r,100));}if(!loaded)throw Error('UI navigation did not complete: '+url);
   const before=await evaluate(`JSON.stringify({title:document.title,initialDemoRecordsPresent:/Alpha/.test(document.body.innerText)&&/Beta/.test(document.body.innerText),overflow:document.documentElement.scrollWidth>innerWidth,labels:[...document.querySelectorAll('input,select')].map(e=>({tag:e.tagName,label:e.labels?.length||Boolean(e.getAttribute('aria-label'))})),rows:document.querySelectorAll('tbody tr').length,clickableNonKeyboard:[...document.querySelectorAll('[onclick],.status-card')].filter(e=>e.tagName!=='BUTTON'&&e.tabIndex<0).length})`);
   if(screenshots&&!readOnly){try{const shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(path.join(path.dirname(repo),`audit-${width}.png`),Buffer.from(shot.data,'base64'));}catch(error){row.screenshotError=String(error.message);}}
   const composition=JSON.parse(await evaluate(`(()=>{const find=t=>[...document.querySelectorAll('body *')].filter(e=>e.textContent.trim().toLowerCase()===t.toLowerCase()&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0).sort((a,b)=>a.getBoundingClientRect().y-b.getBoundingClientRect().y).at(0);const bounds=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};const labels=['Pendientes','En proceso','Completados'].map(t=>bounds(find(t)));let nav=find('EXPEDIENTES'),sidebar=null;for(let e=nav;e&&e!==document.body;e=e.parentElement){const r=bounds(e);if(r.x<=2&&r.y<=2&&r.width>=131&&r.width<=161&&r.height>=innerHeight*.7){sidebar=r;break;}}const cardsInReferenceRow=labels.every(Boolean)&&Math.max(...labels.map(r=>r.y))-Math.min(...labels.map(r=>r.y))<=12&&labels[1].x-labels[0].x>80&&labels[2].x-labels[1].x>80;return JSON.stringify({labels,sidebar,cardsInReferenceRow,referenceLayoutMatched:Boolean(sidebar)&&cardsInReferenceRow});})()`));
   const after=await evaluate(`(()=>{const e=document.querySelector('input[type=search],input[type=text],input:not([type])');if(!e)return JSON.stringify({queryTest:'no input'});e.value='zzzz_no_record_matches_12345';e.dispatchEvent(new Event('input',{bubbles:true}));return JSON.stringify({visibleRows:[...document.querySelectorAll('tbody tr')].filter(x=>getComputedStyle(x).display!=='none').map(x=>x.innerText),demoRecordsRemain:/Alpha|Beta/.test(document.body.innerText),emptyText:/no (?:hay|se encontraron|se han encontrado)|sin resultados|ning[uú]n|sin expedientes/i.test(document.body.innerText)});})()`);
   const initial=JSON.parse(before),filtered=JSON.parse(after);row.viewports.push({width,...initial,referenceComposition:composition,queryNoMatch:filtered,filterConnected:initial.initialDemoRecordsPresent&&filtered.demoRecordsRemain===false&&filtered.emptyText===true});
  }
  if(!readOnly)await writeFile(path.join(path.dirname(repo),'ui-audit.json'),JSON.stringify(row,null,2));results.push(row);
 }
 console.log(JSON.stringify(results,null,2));
 if(assertReference&&results.some(r=>r.viewports.some(v=>v.width===720&&!v.referenceComposition.referenceLayoutMatched)))process.exitCode=1;
 if(assertChecks&&results.some(r=>r.viewports.some(v=>v.overflow||!v.filterConnected||v.labels.some(l=>!l.label)||v.clickableNonKeyboard)))process.exitCode=1;
}finally{socket?.close();browser?.kill('SIGTERM');if(browser&&browser.exitCode===null&&browser.signalCode===null)await once(browser,'exit').catch(()=>{});server?.close();await rm(profile,{recursive:true,force:true});}
