import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH||'playwright');
const root=resolve('dist');
const server=createServer(async(req,res)=>{try{const path=new URL(req.url,'http://localhost').pathname;if(path==='/fixture.html'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><script src="/core.js"></script>');return;}const file=resolve(root,'.'+(path==='/'?'/index.html':path));if(!file.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
async function poll(page,predicate,timeout=6000){const end=Date.now()+timeout;do{const result=await page.evaluate(predicate);if(result)return result;await new Promise(r=>setTimeout(r,20));}while(Date.now()<end);throw Error('Bounded awaited polling timed out');}
async function fresh({failSave=false,holdEnvelope=false,workerFailure=false,waitingUpdate=false,hangPhase=false}={}){
 const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('https://**/*',r=>r.abort());
 await context.addInitScript(({failSave,workerFailure,waitingUpdate,hangPhase})=>{
  window.hangInbox=hangPhase;window.stalledRequests=[];const timer=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===30000&&window.hangInbox?500:ms,...args);const fetch=window.fetch.bind(window);
  window.fetch=async(url,options)=>{const inbox=String(url).includes('api.github.com/repos/synthetic/fixture/contents/');const phase=window.hangInbox;const stalled=()=>{window.stalledRequests.push(phase);return new Promise((resolve,reject)=>{const fail=()=>reject(new DOMException('Synthetic stalled request','AbortError'));if(options?.signal?.aborted)fail();else options?.signal?.addEventListener('abort',fail,{once:true});});};if(inbox&&(phase==='list'||phase==='file'&&String(url).includes('/inbox/')&&options?.method!=='DELETE'||phase==='delete'&&options?.method==='DELETE'))return stalled();const response=await fetch(url,options);if(inbox&&phase==='body'&&String(url).includes('/inbox?'))response.json=stalled;return response;};
  const transaction=IDBDatabase.prototype.transaction;let fail=failSave;IDBDatabase.prototype.transaction=function(stores,...args){if(fail&&Array.isArray(stores)){const mode=fail;fail=false;if(mode==='abort'){const tx=transaction.call(this,stores,...args);queueMicrotask(()=>{tx.abort();window.deliveryAbortWasNull=tx.error===null;});return tx;}throw Error('Synthetic atomic save failure');}return transaction.call(this,stores,...args);};
  window.updateMessages=[];const sw=new EventTarget();sw.controller=null;sw.ready=new Promise(()=>{});sw.register=()=>workerFailure?Promise.reject(Error('Synthetic unavailable worker')):new Promise(resolve=>window.releaseWorker=()=>resolve({active:null,waiting:waitingUpdate?{postMessage:message=>window.updateMessages.push(message.type)}:null,installing:null,addEventListener(){},update:async()=>{}}));Object.defineProperty(navigator,'serviceWorker',{value:sw});
 },{failSave,workerFailure,waitingUpdate,hangPhase});
 const page=await context.newPage();await page.goto(base+'/fixture.html');
 const envelope=await page.evaluate(async()=>{
  await Trails.write('settings',[{id:'github',repo:'synthetic/fixture',branch:'main',token:'synthetic-inbox-only'}]);const pub=await crypto.subtle.importKey('jwk',(await Trails.keys()).publicKey,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']),aes=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']),iv=crypto.getRandomValues(new Uint8Array(12));
  const payload={version:1,trails:[{id:'inbox-fixture',name:'Synthetic delivered trail',city:'Test city',rating:4,description:'Synthetic local inbox fixture.'}]};return {type:'hiking-trails-delivery',version:1,key:Trails.b64(await crypto.subtle.encrypt({name:'RSA-OAEP'},pub,await crypto.subtle.exportKey('raw',aes))),iv:Trails.b64(iv),data:Trails.b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},aes,new TextEncoder().encode(JSON.stringify(payload))))};
 });
 let lists=0,reads=0,deletes=0,deleteFails=true,cleanupChecks=[];let releaseEnvelope;const held=holdEnvelope?new Promise(r=>releaseEnvelope=r):Promise.resolve();
 await context.route('https://api.github.com/repos/synthetic/fixture/contents/**',async route=>{
  const request=route.request();assert.equal(request.headers().authorization,'Bearer synthetic-inbox-only');
  if(request.method()==='DELETE'){deletes++;cleanupChecks.push(await page.evaluate(async()=>({receipt:!!await Trails.get('receipts','synthetic/fixture/inbox/batch.json@synthetic-sha'),trail:!!await Trails.get('trails','inbox-fixture')})));assert.equal(request.postDataJSON().sha,'synthetic-sha');return route.fulfill({status:deleteFails?503:200,contentType:'application/json',body:'{}'});}
  if(new URL(request.url()).pathname.endsWith('/inbox')){lists++;return route.fulfill({contentType:'application/json',body:JSON.stringify([{name:'batch.json',path:'inbox/batch.json',type:'file',sha:'synthetic-sha'}])});}
  reads++;await held;return route.fulfill({contentType:'application/json',body:JSON.stringify({sha:'synthetic-sha',encoding:'base64',size:1000,content:Buffer.from(JSON.stringify(envelope)).toString('base64')})});
 });
 return {context,page,state:()=>({lists,reads,deletes,cleanupChecks}),permitDelete:()=>deleteFails=false,releaseEnvelope:()=>releaseEnvelope?.()};
}
try{
 await test('explicit awaited polling rejects a Promise resolving false',async()=>{
  const context=await browser.newContext(),page=await context.newPage();try{await page.goto(base+'/fixture.html');const start=Date.now();await assert.rejects(poll(page,async()=>false,80),/Bounded awaited polling timed out/);assert.ok(Date.now()-start>=80);}finally{await context.close();}
 });
 await test('initial connected inbox imports while registration is pending and deduplicates cleanup retry',async()=>{
  const f=await fresh();try{
   await f.page.goto(base+'/');await poll(f.page,async()=>!!await Trails.get('receipts','synthetic/fixture/inbox/batch.json@synthetic-sha')&&document.querySelector('#status').textContent.includes('1 trail received'));
   assert.equal(await f.page.evaluate(async()=>(await Trails.get('trails','inbox-fixture')).name),'Synthetic delivered trail');assert.equal(f.state().deletes,1);assert.deepEqual(f.state().cleanupChecks,[{receipt:true,trail:true}]);
   await f.page.evaluate(()=>Trails.remove('trails','inbox-fixture'));f.permitDelete();await f.page.locator('#syncBtn').click();await poll(f.page,()=>document.querySelector('#status').textContent.includes('0 trails received'));
   assert.equal(f.state().reads,1);assert.equal(f.state().deletes,2);assert.equal(await f.page.evaluate(()=>Trails.get('trails','inbox-fixture')),undefined);assert.deepEqual(f.state().cleanupChecks[1],{receipt:true,trail:false});
  }finally{await f.context.close();}
 });
 await test('registration failure still performs the initial connected inbox check',async()=>{
  const f=await fresh({workerFailure:true});try{await f.page.goto(base+'/');await poll(f.page,async()=>!!await Trails.get('trails','inbox-fixture')&&document.querySelector('#status').textContent.includes('1 trail received'));assert.equal(f.state().deletes,1);assert.equal(await f.page.locator('#total').textContent(),'1');assert.match(await f.page.locator('#updateStatus').textContent(),/Offline cache unavailable/);}finally{await f.context.close();}
 });
 for(const failure of [true,'abort'])await test('a failed local delivery save ('+failure+') never deletes the envelope and manual retry works',async()=>{
  const f=await fresh({failSave:failure});try{
   await f.page.goto(base+'/');await poll(f.page,()=>document.querySelector('#status').textContent.includes('Synthetic atomic save failure')||document.querySelector('#status').textContent.includes('Import did not complete.'));if(failure==='abort')assert.equal(await f.page.evaluate(()=>window.deliveryAbortWasNull),true);assert.equal(f.state().deletes,0);assert.equal(await f.page.evaluate(async()=>(await Trails.all('receipts')).length),0);assert.equal(await f.page.evaluate(async()=>(await Trails.all('trails')).length),0);
   f.permitDelete();await f.page.locator('#syncBtn').click();await poll(f.page,async()=>!!await Trails.get('receipts','synthetic/fixture/inbox/batch.json@synthetic-sha')&&document.querySelector('#status').textContent.includes('1 trail received'));assert.equal(f.state().deletes,1);assert.deepEqual(f.state().cleanupChecks,[{receipt:true,trail:true}]);
  }finally{await f.context.close();}
 });
 await test('initial delivery completion leaves a currently open manual draft unchanged',async()=>{
  const f=await fresh({holdEnvelope:true});try{
   await f.page.goto(base+'/');await poll(f.page,()=>document.querySelector('#status').textContent.includes('Checking encrypted deliveries'));
   await f.page.locator('#addBtn').click();await f.page.locator('#trailName').fill('Synthetic open delivery draft');await f.page.locator('#trailCity').fill('Test city');await f.page.locator('#rating').selectOption('4');await f.page.locator('#description').fill('Keep this synthetic manual draft.');
   f.releaseEnvelope();await poll(f.page,()=>document.querySelector('#total').textContent==='1');assert.equal(await f.page.locator('#editor').evaluate(d=>d.open),true);assert.equal(await f.page.locator('#description').inputValue(),'Keep this synthetic manual draft.');assert.equal(await f.page.locator('#trailName').inputValue(),'Synthetic open delivery draft');
  }finally{await f.context.close();}
 });
 await test('a waiting update activates only after the initial local delivery check finishes',async()=>{
  const f=await fresh({holdEnvelope:true,waitingUpdate:true});try{
   await f.page.goto(base+'/');await poll(f.page,()=>document.querySelector('#status').textContent.includes('Checking encrypted deliveries'));await f.page.evaluate(()=>window.releaseWorker());await poll(f.page,()=>document.querySelector('#updateStatus').textContent.includes('Update ready'));assert.deepEqual(await f.page.evaluate(()=>window.updateMessages),[]);
   f.releaseEnvelope();await poll(f.page,()=>window.updateMessages.length===1);assert.deepEqual(await f.page.evaluate(()=>window.updateMessages),['ACTIVATE_UPDATE']);assert.ok(await f.page.evaluate(()=>Trails.get('trails','inbox-fixture')));assert.deepEqual(f.state().cleanupChecks,[{receipt:true,trail:true}]);
  }finally{await f.context.close();}
 });
 for(const phase of ['list','file','body','delete'])await test('bounded inbox '+phase+' timeout permits retry and preserves receipt rules',async()=>{
  const f=await fresh({hangPhase:phase});try{
   await f.page.goto(base+'/');await poll(f.page,()=>document.querySelector('#status').textContent.includes('timed out'));assert.equal(await f.page.locator('#syncBtn').isEnabled(),true);assert.equal(await f.page.evaluate(()=>window.stalledRequests.includes(window.hangInbox)),true);
   const receipt=await f.page.evaluate(()=>Trails.get('receipts','synthetic/fixture/inbox/batch.json@synthetic-sha'));assert.equal(!!receipt,phase==='delete');assert.equal(f.state().deletes,0);
   if(phase==='delete')await f.page.evaluate(()=>Trails.remove('trails','inbox-fixture'));
   await f.page.evaluate(()=>window.hangInbox=false);f.permitDelete();await f.page.locator('#syncBtn').click();await poll(f.page,()=>document.querySelector('#status').textContent.includes('1 deliveries cleared'));
   assert.equal(f.state().deletes,1);assert.equal(f.state().reads,1);assert.ok(await f.page.evaluate(()=>Trails.get('receipts','synthetic/fixture/inbox/batch.json@synthetic-sha')));assert.equal(!!await f.page.evaluate(()=>Trails.get('trails','inbox-fixture')),phase!=='delete');
  }finally{await f.context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
