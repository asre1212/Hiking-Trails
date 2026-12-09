import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
const {JSDOM}=await import(process.env.JSDOM_PATH||'jsdom');
const {IDBFactory}=await import(process.env.FAKE_INDEXEDDB_PATH||'fake-indexeddb');
const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
const scripts=await Promise.all(['core.js','map.js','auto-backup.js','app.js'].map(p=>readFile(new URL('../dist/'+p,import.meta.url),'utf8')));
const trail={id:'startup-fixture',name:'Synthetic startup trail',city:'Test city',rating:4,description:'Synthetic regression review.'};
const fragment=payload=>'#import='+Buffer.from(JSON.stringify(payload)).toString('base64url');
async function waitFor(check){const end=Date.now()+500;while(!check()){if(Date.now()>end)throw Error('Startup did not complete');await new Promise(r=>setTimeout(r,5));}}
async function fresh(payload,{confirm=true,settings,ready=false,registrationFails=false,storageFails=false}={}){
 let confirmations=0,checks=0;
 const dom=new JSDOM(html,{url:'http://localhost/'+(payload?fragment(payload):''),runScripts:'outside-only'}),w=dom.window;
 Object.defineProperty(w,'crypto',{value:webcrypto});Object.assign(w,{TextEncoder,TextDecoder,MessageChannel,indexedDB:new IDBFactory(),ResizeObserver:class{observe(){}}});
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 w.confirm=()=>{confirmations++;return confirm;};
 w.fetch=async()=>{checks++;return new Response('{}',{status:404});};
 const worker=new w.EventTarget();worker.state='installing';
 const registration={installing:ready?null:worker,waiting:null,active:null,addEventListener(){},update:async()=>{}};
 const sw=new w.EventTarget();sw.controller=null;sw.ready=ready?Promise.resolve(registration):new Promise(()=>{});sw.register=async()=>{if(registrationFails)throw Error('Synthetic registration failure');setTimeout(()=>{worker.state='redundant';worker.dispatchEvent(new w.Event('statechange'));},5);return registration;};
 Object.defineProperty(w.navigator,'serviceWorker',{value:sw});
 for(const js of scripts.slice(0,-1))w.eval(js);
 if(settings)await w.Trails.write('settings',[settings]);
 if(storageFails)w.Trails.all=async()=>{throw Error('Synthetic storage failure');};
 w.eval(scripts.at(-1));
 return {w,close:()=>w.close(),confirmations:()=>confirmations,checks:()=>checks};
}
test('DOM entrypoint: redundant first worker allows confirmed local import and dedup',async()=>{
 const app=await fresh({version:1,trails:[trail]});try{
  await waitFor(()=>app.w.document.querySelector('#status').textContent.includes('reviews saved'));
  assert.equal(app.confirmations(),1);assert.equal(app.w.location.hash,'');assert.equal((await app.w.Trails.all('trails')).length,1);
  await app.w.Trails.remove('trails',trail.id);const receipt='link:'+app.w.Trails.b64(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({version:1,trails:[trail]}))));
  assert.equal(await app.w.Trails.ingest({version:1,trails:[trail]},receipt),0);assert.equal((await app.w.Trails.all('trails')).length,0);
 }finally{app.close();}
});
test('DOM entrypoint: invalid link leaves manual add enabled and saving',async()=>{
 const app=await fresh({version:1,trails:[{...trail,rating:9}]},{ready:true});const w=app.w,$=id=>w.document.getElementById(id);try{
  await waitFor(()=>$('status').textContent.length>0);
  assert.match($('status').textContent,/Import failed/);
  assert.equal($('addBtn').disabled,false);assert.doesNotMatch($('status').textContent,/storage could not open/i);
  $('addBtn').click();assert.equal($('editor').open,true);$('trailName').value='Synthetic manual';$('trailCity').value='Test city';$('rating').value='4';$('description').value='Synthetic manual review';
  const button=w.document.querySelector('#trailForm button[type=submit]');await $('trailForm').onsubmit({preventDefault(){},submitter:button});
  assert.equal($('total').textContent,'1');assert.equal($('editor').open,false);assert.equal(button.disabled,false);
 }finally{app.close();}
});
test('DOM entrypoint: declined valid import never writes',async()=>{
 const app=await fresh({version:1,trails:[trail]},{confirm:false});try{await waitFor(()=>app.confirmations()===1);assert.equal((await app.w.Trails.all('trails')).length,0);assert.equal((await app.w.Trails.all('receipts')).length,0);}finally{app.close();}
});
test('DOM entrypoint: initial delivery check proceeds without an active worker',async()=>{
 const app=await fresh(null,{settings:{id:'github',repo:'synthetic/fixture',branch:'main',token:'synthetic-only-token'}});try{await waitFor(()=>app.w.document.querySelector('#status').textContent.includes('No inbox yet'));assert.equal(app.checks(),1);assert.equal(app.w.document.querySelector('#syncBtn').disabled,false);}finally{app.close();}
});

test('DOM entrypoint: failed registration still imports with explicit confirmation',async()=>{
 const app=await fresh({version:1,trails:[trail]},{registrationFails:true});try{await waitFor(()=>app.w.document.querySelector('#status').textContent.includes('reviews saved'));assert.equal(app.confirmations(),1);assert.equal((await app.w.Trails.all('trails')).length,1);}finally{app.close();}
});
test('DOM entrypoint: actual local read failure retains storage error and disables add',async()=>{
 const app=await fresh(null,{storageFails:true});try{await waitFor(()=>app.w.document.querySelector('#status').textContent.includes('Local storage could not open'));assert.equal(app.w.document.querySelector('#addBtn').disabled,true);assert.equal(app.confirmations(),0);}finally{app.close();}
});
