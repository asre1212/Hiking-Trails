import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH||'playwright');
const root=resolve('dist');
const server=createServer(async(req,res)=>{
  try{const pathname=new URL(req.url,'http://localhost').pathname;const file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
const trail={id:'startup-fixture',name:'Synthetic startup trail',city:'Test city',rating:4,description:'Synthetic regression review.'};
const fragment=payload=>'#import='+Buffer.from(JSON.stringify(payload)).toString('base64url');
async function fresh(){
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.route('https://**/*',route=>route.abort());
 await context.addInitScript(()=>{
   const worker=new EventTarget();worker.state='installing';
   const registration={installing:worker,waiting:null,active:null,addEventListener(){},update:async()=>{}};
   const serviceWorker=new EventTarget();serviceWorker.controller=null;
   serviceWorker.register=async()=>{setTimeout(()=>{worker.state='redundant';worker.dispatchEvent(new Event('statechange'));},20);return registration;};
   serviceWorker.ready=new Promise(()=>{});
   Object.defineProperty(navigator,'serviceWorker',{value:serviceWorker});
 });
 return {context,page:await context.newPage()};
}
try{
 await test('redundant first worker does not stall confirmed imports or receipt deduplication',async()=>{
  const {context,page}=await fresh();let confirmations=0;
  page.on('dialog',async dialog=>{confirmations++;await dialog.accept();});
  try{
   await page.goto(base+'/'+fragment({version:1,trails:[trail]}));
   await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('reviews saved'),{},{timeout:3000});
   assert.equal(confirmations,1);assert.equal(await page.locator('#total').textContent(),'1');
   assert.equal(await page.evaluate(()=>location.hash),'');
   await page.evaluate(()=>Trails.remove('trails','startup-fixture'));
   await page.goto('about:blank');
   await page.goto(base+'/'+fragment({version:1,trails:[trail]}));
   await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('already imported'),{},{timeout:3000});
   assert.equal(confirmations,2);assert.equal(await page.locator('#total').textContent(),'0');
  }finally{await context.close();}
 });
 await test('invalid import reports import error while manual entry still saves',async()=>{
  const {context,page}=await fresh();try{
   await page.goto(base+'/'+fragment({version:1,trails:[{...trail,rating:9}]}));
   await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Import failed'),{},{timeout:3000});
   assert.equal(await page.locator('#addBtn').isEnabled(),true);
   assert.doesNotMatch(await page.locator('#status').textContent(),/storage could not open/i);
   await page.locator('#addBtn').click();await page.locator('#trailName').fill('Synthetic manual trail');await page.locator('#trailCity').fill('Test city');await page.locator('#rating').selectOption('4');await page.locator('#description').fill('Synthetic manual save.');await page.locator('#trailForm button[type=submit]').click();
   await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
  }finally{await context.close();}
 });
 await test('valid import can be declined without local writes',async()=>{
  const {context,page}=await fresh();let confirmations=0;page.on('dialog',async d=>{confirmations++;await d.dismiss();await page.evaluate(()=>window.__confirmationHandled=true);});try{
   await page.goto(base+'/'+fragment({version:1,trails:[trail]}));
   await page.waitForFunction(()=>location.hash==='');
   await page.waitForFunction(()=>window.__confirmationHandled===true,{},{timeout:3000});
   assert.equal(confirmations,1);assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),0);
  }finally{await context.close();}
 });
 await test('redundant first worker does not stall initial delivery checks',async()=>{
  const {context,page}=await fresh();let checks=0;
  await page.route('https://api.github.com/**',route=>{checks++;return route.fulfill({status:404,contentType:'application/json',body:'{}'});});
  try{
   await page.goto(base+'/');
   await page.evaluate(()=>Trails.write('settings',[{id:'github',repo:'synthetic/fixture',branch:'main',token:'synthetic-fixture-only'}]));
   await page.reload();
   await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('No inbox yet'),{},{timeout:3000});
   assert.ok(checks>=1);assert.equal(await page.locator('#syncBtn').isEnabled(),true);
  }finally{await context.close();}
 });
 await test('real service worker preserves a manual trail through offline reload',async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});const page=await context.newPage();
  await context.route('https://**/*',route=>route.abort());
  try{
   await page.goto(base+'/');await page.waitForFunction(()=>navigator.serviceWorker.controller,{},{timeout:10000});
   await page.locator('#addBtn').click();await page.locator('#trailName').fill('Synthetic offline trail');await page.locator('#trailCity').fill('Test city');await page.locator('#rating').selectOption('4');await page.locator('#description').fill('Synthetic offline save.');await page.locator('#trailForm button[type=submit]').click();
   await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await context.setOffline(true);await page.reload();await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
   assert.match(await page.locator('#results').textContent(),/Synthetic offline trail/);assert.equal(await page.locator('#addBtn').isEnabled(),true);
  }finally{await context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
