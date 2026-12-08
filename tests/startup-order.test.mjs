import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH||'playwright');
const root=resolve('dist'),app=await readFile(resolve(root,'app.js'),'utf8');
const server=createServer(async(req,res)=>{try{const path=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(path==='/'?'/index.html':path));if(!file.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
const trail=id=>({id,name:'Synthetic '+id,city:'Test city',rating:4,description:'Synthetic ordering fixture.'});
const fragment=payload=>'#import='+Buffer.from(JSON.stringify(payload)).toString('base64url');
async function fresh({holdRead=false,holdWorker=false,prefix=''}={}){
 const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('https://**/*',route=>route.abort());
 await context.addInitScript(hold=>{
  const serviceWorker=new EventTarget();serviceWorker.controller=null;serviceWorker.ready=new Promise(()=>{});
  serviceWorker.register=()=>hold?new Promise((resolve,reject)=>{window.releaseWorker=()=>resolve({active:null,waiting:null,installing:null,addEventListener(){},update:async()=>{}});window.rejectWorker=()=>reject(Error('Synthetic worker registration failure'));}):Promise.resolve({active:null,waiting:null,installing:null,addEventListener(){},update:async()=>{}});
  Object.defineProperty(navigator,'serviceWorker',{value:serviceWorker});
 },holdWorker);
 const delay=holdRead?"{const all=Trails.all;let initial=true;Trails.all=async store=>{const records=await all(store);if(initial&&store==='trails'){initial=false;await new Promise(resolve=>window.releaseInitialRead=resolve);}return records;};}":'';
 await context.route(base+'/app.js',route=>route.fulfill({contentType:'text/javascript',body:delay+prefix+'\n'+app}));
 const page=await context.newPage();return {context,page};
}
try{
 await test('a link arriving during the initial read waits for storage readiness without stale rendering',async()=>{
  const {context,page}=await fresh({holdRead:true});let confirms=0;page.on('dialog',async d=>{confirms++;await d.accept();});try{
   await page.goto(base+'/');await page.waitForFunction(()=>typeof window.releaseInitialRead==='function');await page.goto(base+'/'+fragment({version:1,trails:[trail('during-read')]}));
   assert.equal(confirms,0);assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),0);
   await page.evaluate(()=>window.releaseInitialRead());await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');assert.equal(confirms,1);assert.match(await page.locator('#results').textContent(),/Synthetic during-read/);
  }finally{await context.close();}
 });
 await test('initial and later link batches proceed while worker registration is pending',async()=>{
  const {context,page}=await fresh({holdWorker:true});let confirms=0;page.on('dialog',async d=>{confirms++;await d.accept();});try{
   await page.goto(base+'/'+fragment({version:1,trails:[trail('initial-link')]}));await page.waitForFunction(()=>document.querySelector('#total').textContent==='1',{},{timeout:1500});
   await page.goto(base+'/'+fragment({version:1,trails:[trail('later-link')]}));await page.waitForFunction(()=>document.querySelector('#total').textContent==='2');assert.equal(confirms,2);assert.equal(await page.evaluate(()=>location.hash),'');
   await page.evaluate(()=>window.releaseWorker());assert.equal(await page.locator('#total').textContent(),'2');
  }finally{await context.close();}
 });
 await test('failed import leaves no receipt and a later good batch plus explicit retry succeeds',async()=>{
  const prefix="{const ingest=Trails.ingest;let first=true;Trails.ingest=async(...args)=>{if(first){first=false;throw Error('Synthetic temporary import write failure');}return ingest(...args);};}";
  const {context,page}=await fresh({prefix});let confirms=0;page.on('dialog',async d=>{confirms++;await d.accept();});try{
   const first=base+'/'+fragment({version:1,trails:[trail('retry-link')]});await page.goto(first);await page.locator('#status').filter({hasText:'Synthetic temporary import write failure'}).waitFor();assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),0);assert.equal(await page.locator('#addBtn').isEnabled(),true);
   await page.goto(base+'/'+fragment({version:1,trails:[trail('good-link')]}));await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
   await page.goto(first);await page.waitForFunction(()=>document.querySelector('#total').textContent==='2');assert.equal(confirms,3);assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),2);
  }finally{await context.close();}
 });
 await test('registration failure after a successful import keeps the import outcome visible',async()=>{
  const {context,page}=await fresh({holdWorker:true});page.on('dialog',d=>d.accept());try{
   await page.goto(base+'/');await page.goto(base+'/'+fragment({version:1,trails:[trail('saved-before-worker')]}));await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
   await page.evaluate(()=>window.rejectWorker());await page.waitForFunction(()=>document.querySelector('#updateStatus').textContent.includes('Offline cache unavailable'),{},{timeout:1500});
   assert.match(await page.locator('#status').textContent(),/reviews saved/);
  }finally{await context.close();}
 });
 await test('a failed queued batch does not discard the next valid batch after startup becomes ready',async()=>{
  const prefix="{const ingest=Trails.ingest;let first=true;Trails.ingest=async(...args)=>{if(first){first=false;throw Error('Synthetic queued write failure');}return ingest(...args);};}";
  const {context,page}=await fresh({holdRead:true,prefix});let confirms=0;page.on('dialog',async d=>{confirms++;await d.accept();});try{
   const first=base+'/'+fragment({version:1,trails:[trail('queued-retry')]});await page.goto(first);await page.waitForFunction(()=>typeof window.releaseInitialRead==='function');await page.goto(base+'/'+fragment({version:1,trails:[trail('queued-good')]}));assert.equal(confirms,0);
   await page.evaluate(()=>window.releaseInitialRead());await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');assert.equal(confirms,2);assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),1);assert.match(await page.locator('#status').textContent(),/reviews saved/);
   await page.goto(first);await page.waitForFunction(()=>document.querySelector('#total').textContent==='2');assert.equal(confirms,3);assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),2);
  }finally{await context.close();}
 });
 await test('an unsuccessful initial storage read does not confirm or write a captured link',async()=>{
  const prefix="{const all=Trails.all;let first=true;Trails.all=async store=>{const initial=first;first=false;const records=await all(store);if(initial)throw Error('Synthetic initial read failure');return records;};}";
  const {context,page}=await fresh({holdRead:true,prefix});let confirms=0;page.on('dialog',async d=>{confirms++;await d.accept();});try{
   await page.goto(base+'/');await page.waitForFunction(()=>typeof window.releaseInitialRead==='function');await page.goto(base+'/'+fragment({version:1,trails:[trail('blocked-link')]}));await page.evaluate(()=>window.releaseInitialRead());await page.locator('#status').filter({hasText:'Synthetic initial read failure'}).waitFor();assert.equal(confirms,0);assert.equal(await page.locator('#addBtn').isEnabled(),false);assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),0);assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),0);
  }finally{await context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
