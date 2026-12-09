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

async function failAfterCommit(page,operation,mode){await page.evaluate(({operation,mode})=>{
 const original=Trails[operation];window.commitCalls=0;Trails[operation]=async(...args)=>{const result=await original(...args);window.commitCalls++;
  if(mode==='read'){const all=Trails.all;Trails.all=async store=>{if(store==='trails'){Trails.all=all;throw Error('Synthetic postcommit read unavailable');}return all(store);};}
  else{const results=document.querySelector('#results'),replace=results.replaceChildren;results.replaceChildren=function(...nodes){results.replaceChildren=replace;throw Error('Synthetic postcommit render unavailable');};}
  return result;
 };
 },{operation,mode});}
try{
 for(const mode of ['read','render'])for(const operation of ['write','remove'])await test(`ordinary ${operation} preserves committed outcome after ${mode} failure`,async()=>{
  const {context,page}=await fresh({seed:operation==='remove'});const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));page.on('dialog',d=>d.accept());try{
   await page.evaluate(()=>Trails.write('receipts',[{id:'synthetic-postcommit-receipt',at:'2026-01-01'}]));
   if(operation==='write'){await page.locator('#addBtn').click();await page.locator('#trailName').fill('Synthetic committed save');await page.locator('#trailCity').fill('Test city');await page.locator('#rating').selectOption('4');await page.locator('#description').fill('Durable synthetic manual draft.');}
   else await page.locator('#results .card').filter({hasText:'Alpha Ridge'}).getByRole('button',{name:'Edit notes'}).click();
   await failAfterCommit(page,operation,mode);await page.locator(operation==='write'?'#trailForm button[type=submit]':'#deleteBtn').click();await poll(page,()=>!document.querySelector('#editor').open);
   const stored=await page.evaluate(()=>Trails.all('trails'));if(operation==='write'){assert.equal(stored.length,1);assert.equal(stored[0].name,'Synthetic committed save');assert.equal(stored[0].description,'Durable synthetic manual draft.');}else{assert.equal(stored.length,2);assert.equal(stored.some(t=>t.id==='alpha-fixture'),false);}
   const status=await page.locator('#status').textContent();assert.match(status,operation==='write'?/Trail saved on this device\./:/Trail deleted\./);assert.match(status,/Could not refresh the view/);assert.match(status,/Reload the app\./);assert.equal(await page.locator('#formError').textContent(),'');assert.equal(await page.evaluate(()=>window.commitCalls),1);assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),1);assert.deepEqual(pageErrors,[]);assert.equal(await page.locator('#trailForm button[type=submit]').isEnabled(),true);
   await page.reload();await poll(page,operation==='write'?()=>document.querySelector('#total').textContent==='1':()=>document.querySelector('#total').textContent==='2');assert.equal(await page.locator('#total').textContent(),operation==='write'?'1':'2');assert.equal(await page.evaluate(async()=>(await Trails.all('receipts')).length),1);
  }finally{await context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
