import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH||'playwright');
const root=resolve(process.env.TEST_DIST_PATH||'dist');
const server=createServer(async(req,res)=>{try{const path=new URL(req.url,'http://localhost').pathname;if(path==='/fixture.html'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><script src="/core.js"></script>');return;}const file=resolve(root,'.'+(path==='/'?'/index.html':path));if(!file.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
async function poll(page,predicate,timeout=6000){const end=Date.now()+timeout;do{const result=await page.evaluate(predicate);if(result)return result;await new Promise(r=>setTimeout(r,20));}while(Date.now()<end);throw Error('Bounded awaited polling timed out: '+JSON.stringify(await page.evaluate(()=>({phase:window.stalledPairPhase,status:document.querySelector('#settingsStatus')?.textContent,calls:window.pairCalls}))));}


async function fresh(){
 const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('https://**/*',r=>r.abort());
 await context.addInitScript(()=>{
  const timer=setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===90000?750:ms===30000?250:ms,...args);
  window.inboxCalls=[];window.cleanupSeen=[];window.envelopes={};window.hangSecond=true;window.failCleanup=true;window.workerRequests=0;
  const original=fetch.bind(window);window.fetch=async(url,options={})=>{
   if(!String(url).startsWith('https://api.github.com/repos/synthetic/aggregate/contents/'))return original(url,options);
   const method=options.method||'GET',name=new URL(url).pathname.split('/').at(-1);window.inboxCalls.push({method,name});
   if(name==='inbox')return Response.json(['first','second1','second2','second3','second4','third'].map(id=>({name:id+'.json',path:'inbox/'+id+'.json',type:'file',sha:id+'-sha'})));
   const id=name.replace('.json','');
   if(method==='DELETE'){const receipt=!!await Trails.get('receipts',`synthetic/aggregate/inbox/${name}@${id}-sha`),trail=!!await Trails.get('trails','aggregate-'+id);window.cleanupSeen.push({id,receipt,trail});return Response.json({}, {status:id==='first'&&window.failCleanup?503:200});}
   if(id.startsWith('second')&&window.hangSecond)return new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>{window.secondAborted=true;reject(new DOMException('Synthetic stalled aggregate file','AbortError'));},{once:true});});
   if(id==='third')await new Promise(r=>timer(r,80));
   const envelope=window.envelopes[id];return Response.json({sha:id+'-sha',encoding:'base64',size:1000,content:Trails.b64(new TextEncoder().encode(JSON.stringify(envelope)))});
  };
  const sw=new EventTarget(),active={postMessage(message,ports){if(message.type!=='SYNC_INBOX')return;window.workerRequests++;Trails.syncInbox().then(result=>{sw.dispatchEvent(new MessageEvent('message',{data:{type:'SYNC_RESULT',result}}));ports[0]?.postMessage({result});},error=>ports[0]?.postMessage({error:error.message}));}};
  sw.controller=active;sw.ready=Promise.resolve();sw.register=async()=>({active,waiting:null,installing:null,addEventListener(){},update:async()=>{}});Object.defineProperty(navigator,'serviceWorker',{value:sw});
 });
 const page=await context.newPage();await page.goto(base+'/');await poll(page,()=>!document.querySelector('#addBtn').disabled);
 await page.evaluate(async()=>{
  const publicKey=(await Trails.keys()).publicKey,pub=await crypto.subtle.importKey('jwk',publicKey,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
  for(const id of ['first','second1','second2','second3','second4','third']){const aes=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']),iv=crypto.getRandomValues(new Uint8Array(12)),payload={version:1,trails:[{id:'aggregate-'+id,name:'Synthetic '+id+' trail',city:'Test city',rating:4,description:'Synthetic aggregate delivery.'}]};window.envelopes[id]={type:'hiking-trails-delivery',version:1,key:Trails.b64(await crypto.subtle.encrypt({name:'RSA-OAEP'},pub,await crypto.subtle.exportKey('raw',aes))),iv:Trails.b64(iv),data:Trails.b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},aes,new TextEncoder().encode(JSON.stringify(payload))))};}
  await Trails.write('settings',[{id:'github',repo:'synthetic/aggregate',branch:'main',token:'synthetic-aggregate-only'}]);
 });
 return {context,page};
}
try{
 await test('aggregate delivery outlives page wait without cancelling committed work and shows late retry details',async()=>{
 const {context,page}=await fresh();try{
  await page.locator('#syncBtn').click();await poll(page,()=>document.querySelector('#status').textContent.includes('Delivery check is still running'));
  assert.equal(await page.locator('#syncBtn').isEnabled(),true);assert.equal(await page.evaluate(async()=>!!await Trails.get('receipts','synthetic/aggregate/inbox/first.json@first-sha')),true);assert.equal(await page.evaluate(async()=>!!await Trails.get('trails','aggregate-first')),true);assert.equal(await page.evaluate(async()=>!!await Trails.get('receipts','synthetic/aggregate/inbox/second1.json@second1-sha')),false);
  // Editing a committed row during the continuing check must not be undone by its cleanup retry.
  await page.evaluate(()=>Trails.remove('trails','aggregate-first'));
  await poll(page,()=>window.secondAborted&&document.querySelector('#status').textContent.includes('2 trails received'));
  const status=await page.locator('#status').textContent();assert.match(status,/first.json: GitHub 503/);assert.match(status,/second1.json: Delivery request timed out/);
  assert.equal(await page.evaluate(async()=>!!await Trails.get('trails','aggregate-first')),false);assert.equal(await page.evaluate(async()=>!!await Trails.get('trails','aggregate-third')),true);assert.equal(await page.evaluate(async()=>!!await Trails.get('receipts','synthetic/aggregate/inbox/third.json@third-sha')),true);
  assert.deepEqual(await page.evaluate(()=>window.cleanupSeen),[{id:'first',receipt:true,trail:true},{id:'third',receipt:true,trail:true}]);assert.equal(await page.evaluate(()=>window.inboxCalls.some(c=>c.method==='DELETE'&&c.name.startsWith('second'))),false);
  await page.evaluate(()=>{window.hangSecond=false;window.failCleanup=false;});await page.locator('#syncBtn').click();await poll(page,()=>document.querySelector('#status').textContent.includes('4 trails received'));
  assert.equal(await page.evaluate(async()=>!!await Trails.get('trails','aggregate-first')),false);assert.equal(await page.evaluate(async()=>!!await Trails.get('trails','aggregate-second1')),true);assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),6);assert.equal(await page.evaluate(()=>window.inboxCalls.filter(c=>c.method==='GET'&&c.name==='first.json').length),1);assert.equal(await page.evaluate(()=>window.workerRequests),2);
 }finally{await context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
