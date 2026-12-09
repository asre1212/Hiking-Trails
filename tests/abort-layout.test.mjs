import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH||'playwright');
const root=resolve('dist');
const server=createServer(async(req,res)=>{try{const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
const rows=[
 {id:'alpha-fixture',name:'Alpha Ridge',city:'Fixture City',rating:4.75,description:'Synthetic woodland loop.',lat:41,lon:-81,address:'North Lot',difficulty:'Moderate',distance:3,updatedAt:'2026-01-01T00:00:00.000Z'},
 {id:'future-fixture',name:'Future Falls',city:'Fixture City',status:'want-to-go',rating:null,description:'Synthetic future visit.',lat:41.01,lon:-81.01,updatedAt:'2026-01-02T00:00:00.000Z'},
 {id:'unpinned-fixture',name:'Unpinned Trail',city:'Other Town',rating:3.25,description:'Synthetic meadow.',address:'Synthetic trailhead 1',updatedAt:'2026-01-03T00:00:00.000Z'}
];
const fragment=payload=>'#import='+Buffer.from(JSON.stringify(payload)).toString('base64url');
async function fresh({seed=true,pageFallback=false}={}){
 const context=await browser.newContext({viewport:{width:390,height:844}});let tiles=0,geocodes=0;
 await context.route('https://**/*',route=>route.abort());
 await context.route('https://tile.openstreetmap.org/**',route=>{tiles++;return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZYsAAAAASUVORK5CYII=','base64')});});
 await context.route('https://nominatim.openstreetmap.org/**',route=>{geocodes++;return route.fulfill({contentType:'application/json',body:JSON.stringify([{display_name:'Synthetic trailhead, Fixture City',lat:'41.02',lon:'-81.02'}])});});
 if(pageFallback)await context.addInitScript(()=>{const sw=new EventTarget();sw.controller=null;sw.ready=new Promise(()=>{});sw.register=()=>new Promise(()=>{});Object.defineProperty(navigator,'serviceWorker',{value:sw});});
 const page=await context.newPage();await page.goto(base+'/');if(!pageFallback)await page.waitForFunction(()=>navigator.serviceWorker.controller,{},{timeout:10000});else await page.waitForFunction(()=>!document.querySelector('#addBtn').disabled);
 if(seed){await page.evaluate(values=>Trails.write('trails',values.map(Trails.validate)),rows);await page.reload();await page.waitForFunction(()=>document.querySelector('#total').textContent==='3');}
 return {context,page,counts:()=>({tiles,geocodes})};
}
async function poll(page,fn){const end=Date.now()+2500;do{if(await page.evaluate(fn))return;await new Promise(r=>setTimeout(r,20));}while(Date.now()<end);throw Error('Expected recovery state was not reached: '+JSON.stringify(await page.evaluate(()=>({nullAbort:window.abortWasNull,form:document.querySelector('#formError').textContent,status:document.querySelector('#status').textContent}))));}
async function abortNext(page,kind){await page.evaluate(kind=>{const original=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(stores,mode,...rest){const tx=original.call(this,stores,mode,...rest);if(mode==='readwrite'&&(kind==='ingest'?Array.isArray(stores):stores==='trails')){IDBDatabase.prototype.transaction=original;queueMicrotask(()=>{tx.abort();window.abortWasNull=tx.error===null;});}return tx;};},kind);}
try{
 await test('aborted manual save retains draft and can retry without a page error',async()=>{
 const {context,page}=await fresh({seed:false});const errors=[];page.on('pageerror',e=>errors.push(e.message));try{
 await page.locator('#addBtn').click();await page.locator('#trailName').fill('Abort recovery');await page.locator('#trailCity').fill('Synthetic city');await page.locator('#description').fill('Retained synthetic draft');await page.locator('#rating').selectOption('4');await abortNext(page,'write');await page.locator('#trailForm button[type=submit]').click();await poll(page,()=>document.querySelector('#formError').textContent.includes('Save did not complete.'));
 assert.equal(await page.evaluate(()=>window.abortWasNull),true);assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),0);assert.equal(await page.locator('#description').inputValue(),'Retained synthetic draft');assert.equal(await page.locator('#editor').evaluate(d=>d.open),true);assert.equal(await page.locator('#trailForm button[type=submit]').isEnabled(),true);assert.deepEqual(errors,[]);
 await page.locator('#trailForm button[type=submit]').click();await poll(page,()=>document.querySelector('#total').textContent==='1');
 }finally{await context.close();}});
 await test('aborted delete keeps existing trail and editor usable for retry',async()=>{
 const {context,page}=await fresh();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());try{
 await page.locator('#results .card').filter({hasText:'Alpha Ridge'}).getByRole('button',{name:'Edit'}).click();await abortNext(page,'remove');await page.locator('#deleteBtn').click();await poll(page,()=>document.querySelector('#formError').textContent.includes('Delete did not complete.'));assert.equal(await page.evaluate(()=>window.abortWasNull),true);assert.equal(await page.evaluate(async()=>!!await Trails.get('trails','alpha-fixture')),true);assert.equal(await page.locator('#editor').evaluate(d=>d.open),true);assert.deepEqual(errors,[]);await page.locator('#deleteBtn').click();await poll(page,()=>document.querySelector('#total').textContent==='2');assert.equal(await page.evaluate(async()=>!!await Trails.get('trails','alpha-fixture')),false);
 }finally{await context.close();}});
 await test('aborted link import rolls back receipt and trail then retries with deduplication',async()=>{
 const {context,page}=await fresh({seed:false,pageFallback:true});try{
 // The page-side import path is selected deliberately, independently of worker delivery.
 page.on('dialog',d=>d.accept());await abortNext(page,'ingest');const url=base+'/'+fragment({version:1,trails:[rows[0]]});await page.goto(url);await poll(page,()=>document.querySelector('#status').textContent.includes('Import did not complete.'));assert.equal(await page.evaluate(()=>window.abortWasNull),true);assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),0);assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),0);assert.equal(await page.locator('#addBtn').isEnabled(),true);
 await page.goto(url);await poll(page,()=>document.querySelector('#total').textContent==='1');assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),1);await page.goto(url);await poll(page,()=>document.querySelector('#status').textContent.includes('already imported'));assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),1);
 }finally{await context.close();}});
 for(const width of [280,320,390])for(const scale of [1,2])await test(`primary controls and editor at ${width}px and ${scale*100}% fixture text`,async()=>{
 const {context,page}=await fresh();try{await page.setViewportSize({width,height:844});
 const enlarge=()=>page.evaluate(()=>{const entries=[...document.querySelectorAll('body *')].filter(e=>!e.dataset.textScaled&&([...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())||e.matches('input,select,textarea,button'))).map(e=>[e,parseFloat(getComputedStyle(e).fontSize)]);for(const [e,size]of entries){e.style.fontSize=size*2+'px';e.dataset.textScaled='true';}});
 if(scale===2)await enlarge();await page.locator('#addBtn').focus();await page.keyboard.press('Enter');if(scale===2)await enlarge();assert.equal(await page.locator('#editor').evaluate(d=>d.open),true);await page.locator('#trailName').fill('Unsubmitted synthetic draft');await page.locator('#trailName').focus();await page.keyboard.press('Tab');assert.equal(await page.locator('#trailCity').evaluate(e=>document.activeElement===e),true);
 const geometry=await page.evaluate(()=>({document:document.documentElement.scrollWidth,viewport:innerWidth,dialog:document.querySelector('#editor').scrollWidth,client:document.querySelector('#editor').clientWidth}));console.log('Synthetic text layout',width,scale,JSON.stringify(geometry));assert.ok(geometry.document<=width,JSON.stringify(geometry));assert.ok(geometry.dialog<=geometry.client+1,JSON.stringify(geometry));await page.locator('#trailForm button[type=submit]').scrollIntoViewIfNeeded();assert.equal(await page.locator('#trailForm button[type=submit]').isVisible(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#editor').evaluate(d=>d.open),false);assert.equal(await page.locator('#addBtn').evaluate(e=>document.activeElement===e),true);assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),3);await page.locator('#settingsBtn').focus();await page.keyboard.press('Enter');if(scale===2)await enlarge();const settings=await page.locator('#settings').evaluate(d=>({width:d.scrollWidth,client:d.clientWidth}));assert.ok(settings.width<=settings.client+1,JSON.stringify(settings));await page.locator('#restoreBtn').scrollIntoViewIfNeeded();assert.equal(await page.locator('#restoreBtn').isVisible(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#settingsBtn').evaluate(e=>document.activeElement===e),true);
 }finally{await context.close();}});
}finally{await browser.close();await new Promise(r=>server.close(r));}
