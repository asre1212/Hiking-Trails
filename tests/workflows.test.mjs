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
async function fresh({seed=true}={}){
 const context=await browser.newContext({viewport:{width:390,height:844}});let tiles=0,geocodes=0;
 await context.route('https://**/*',route=>route.abort());
 await context.route('https://tile.openstreetmap.org/**',route=>{tiles++;return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZYsAAAAASUVORK5CYII=','base64')});});
 await context.route('https://nominatim.openstreetmap.org/**',route=>{geocodes++;return route.fulfill({contentType:'application/json',body:JSON.stringify([{display_name:'Synthetic trailhead, Fixture City',lat:'41.02',lon:'-81.02'}])});});
 const page=await context.newPage();await page.goto(base+'/');await page.waitForFunction(()=>navigator.serviceWorker.controller,{},{timeout:10000});
 if(seed){await page.evaluate(values=>Trails.write('trails',values.map(Trails.validate)),rows);await page.reload();await page.waitForFunction(()=>document.querySelector('#total').textContent==='3');}
 return {context,page,counts:()=>({tiles,geocodes})};
}
try{
 await test('wishlist map pin communicates an unrated future visit and works by keyboard',async()=>{
  const {context,page,counts}=await fresh();try{
   assert.equal(counts().tiles,0);await page.locator('#statusFilter').selectOption('want-to-go');assert.equal(await page.locator('#results .card').count(),1);assert.match(await page.locator('#results .rating').textContent(),/Want to go/);
   await page.locator('#mapBtn').focus();await page.keyboard.press('Enter');await page.locator('#pins button').waitFor();
   const pin=page.locator('#pins button');assert.equal(await pin.textContent(),'☆');assert.equal(await pin.getAttribute('aria-label'),'Future Falls, Want to go. Show review');
   await pin.focus();await page.keyboard.press('Enter');assert.match(await page.locator('#mapDetail').textContent(),/Future Falls/);assert.match(await page.locator('#mapDetail .rating').textContent(),/Want to go/);assert.ok(counts().tiles>0);
   const url=new URL(await page.locator('#mapDetail a').getAttribute('href'));assert.equal(url.origin,'https://maps.apple.com');assert.equal(url.searchParams.get('daddr'),'41.01,-81.01');assert.equal(url.searchParams.get('dirflg'),'d');
  }finally{await context.close();}
 });
 await test('filters, list/map state, missing coordinates, and directions preserve normal intent',async()=>{
  const {context,page}=await fresh();try{
   await page.locator('#search').fill('meadow');assert.equal(await page.locator('#results .card').count(),1);const addressURL=new URL(await page.locator('#results a').getAttribute('href'));assert.equal(addressURL.searchParams.get('daddr'),'Synthetic trailhead 1, Other Town');
   await page.locator('#mapBtn').click();assert.equal(await page.locator('#pins button').count(),0);assert.match(await page.locator('#mapNote').textContent(),/1 need coordinates/);
   await page.locator('#listBtn').click();assert.equal(await page.locator('#search').inputValue(),'meadow');await page.locator('#search').fill('');await page.locator('#cityFilter').selectOption('Fixture City');await page.locator('#statusFilter').selectOption('visited');assert.equal(await page.locator('#results .card').count(),1);assert.match(await page.locator('#results .card h3').textContent(),/Alpha Ridge/);
   await page.locator('#search').fill('no synthetic match');await page.getByRole('button',{name:'Clear filters'}).click();assert.equal(await page.locator('#results .card').count(),3);assert.equal(await page.locator('#cityFilter').inputValue(),'');assert.equal(await page.locator('#statusFilter').inputValue(),'');
  }finally{await context.close();}
 });
 await test('normal geocoding selection and keyboard form controls save a confirmed pin',async()=>{
  const {context,page,counts}=await fresh({seed:false});try{
   await page.locator('#addBtn').focus();await page.keyboard.press('Enter');assert.equal(await page.getByRole('dialog',{name:'Add a trail',exact:true}).count(),1);assert.equal(await page.locator('#editor').evaluate(d=>d.contains(document.activeElement)),true);await page.locator('#trailName').focus();await page.keyboard.press('Tab');assert.equal(await page.locator('#trailCity').evaluate(b=>document.activeElement===b),true);await page.keyboard.press('Shift+Tab');assert.equal(await page.locator('#trailName').evaluate(b=>document.activeElement===b),true);await page.locator('#trailName').fill('Synthetic selected pin');await page.locator('#trailCity').fill('Fixture City');await page.locator('#rating').selectOption('4');await page.locator('#description').fill('Synthetic manual review.');
   await page.locator('#editor summary').click();await page.locator('#locateBtn').click();await page.locator('#geocodeResults button').waitFor();assert.equal(counts().geocodes,1);await page.locator('#geocodeResults button').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#lat').inputValue(),'41.02');assert.equal(await page.locator('#lon').inputValue(),'-81.02');assert.equal(await page.locator('#total').textContent(),'0');
   await page.locator('#trailForm button[type=submit]').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');const record=await page.evaluate(async()=>(await Trails.all('trails'))[0]);assert.equal(record.lat,41.02);assert.equal(record.lon,-81.02);
   await page.locator('#settingsBtn').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#settings').evaluate(d=>d.open),true);assert.equal(await page.getByRole('dialog',{name:'Settings & backup',exact:true}).count(),1);await page.keyboard.press('Escape');assert.equal(await page.locator('#settings').evaluate(d=>d.open),false);assert.equal(await page.locator('#settingsBtn').evaluate(b=>document.activeElement===b),true);
  }finally{await context.close();}
 });
 await test('failed local save keeps the draft and permits a successful retry',async()=>{
  const {context,page}=await fresh({seed:false});try{
   await page.locator('#addBtn').click();await page.locator('#trailName').fill('Synthetic retained draft');await page.locator('#trailCity').fill('Fixture City');await page.locator('#rating').selectOption('4');await page.locator('#description').fill('Synthetic draft content.');await page.evaluate(()=>{window.originalWrite=Trails.write;Trails.write=async()=>{throw Error('Synthetic temporary write failure');};});
   await page.locator('#trailForm button[type=submit]').click();await page.locator('#formError').filter({hasText:'Synthetic temporary write failure'}).waitFor();assert.equal(await page.locator('#editor').evaluate(d=>d.open),true);assert.equal(await page.locator('#description').inputValue(),'Synthetic draft content.');assert.equal(await page.locator('#trailForm button[type=submit]').isEnabled(),true);assert.equal(await page.locator('#total').textContent(),'0');
   await page.evaluate(()=>Trails.write=window.originalWrite);await page.locator('#trailForm button[type=submit]').click();await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
  }finally{await context.close();}
 });
 await test('same-document import link asks for confirmation, strips the fragment, and keeps receipt deduplication',async()=>{
  const {context,page}=await fresh({seed:false});let confirms=0;page.on('dialog',async d=>{confirms++;await d.accept();});try{
   const payload={version:1,trails:[rows[0]]},url=base+'/'+fragment(payload);await page.goto(url);await page.waitForFunction(()=>document.querySelector('#total').textContent==='1',{},{timeout:1500});assert.equal(confirms,1);assert.equal(await page.evaluate(()=>location.hash),'');
   await page.evaluate(()=>Trails.remove('trails','alpha-fixture'));await page.goto(url);await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('already imported'),{},{timeout:1500});assert.equal(confirms,2);assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),0);
  }finally{await context.close();}
 });
 await test('declined and invalid same-document links retain an open manual draft',async()=>{
  const {context,page}=await fresh({seed:false});let confirms=0,accept=false;page.on('dialog',async d=>{confirms++;await(accept?d.accept():d.dismiss());});try{
   await page.locator('#addBtn').click();await page.locator('#trailName').fill('Synthetic open draft');await page.locator('#trailCity').fill('Fixture City');await page.locator('#rating').selectOption('4');await page.locator('#description').fill('Keep this synthetic draft.');
   await page.goto(base+'/'+fragment({version:1,trails:[rows[0]]}));await page.waitForFunction(()=>location.hash==='');assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),0);assert.equal(confirms,1);assert.equal(await page.locator('#editor').evaluate(d=>d.open),true);assert.equal(await page.locator('#description').inputValue(),'Keep this synthetic draft.');
   await page.goto(base+'/'+fragment(null));await page.locator('#status').filter({hasText:'Import failed'}).waitFor();assert.equal(confirms,1);assert.equal(await page.locator('#addBtn').isEnabled(),true);
   accept=true;await page.goto(base+'/'+fragment({version:2,trails:[rows[1]]}));await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');assert.equal(confirms,2);assert.equal(await page.locator('#editor').evaluate(d=>d.open),true);assert.equal(await page.locator('#trailName').inputValue(),'Synthetic open draft');
   await page.locator('#trailForm button[type=submit]').click();await page.waitForFunction(()=>document.querySelector('#total').textContent==='2');assert.equal(await page.evaluate(async()=>(await Trails.get('trails','future-fixture')).status),'want-to-go');
  }finally{await context.close();}
 });
 await test('successive normal links wait for the in-progress import without losing a batch',async()=>{
  const {context,page}=await fresh({seed:false});let confirms=0;page.on('dialog',async d=>{confirms++;await d.accept();});try{
   await page.evaluate(()=>{const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(...args)=>{if(!window.releaseImport)await new Promise(resolve=>window.releaseImport=resolve);return digest(...args);};});
   await page.goto(base+'/'+fragment({version:1,trails:[rows[0]]}));await page.waitForFunction(()=>typeof window.releaseImport==='function');
   const second=fragment({version:1,trails:[{...rows[0],id:'queued-second',name:'Synthetic second link'}]}),third=fragment({version:1,trails:[{...rows[0],id:'queued-third',name:'Synthetic third link'}]});
   await page.evaluate(([a,b])=>{location.hash=a;location.hash=b;},[second,third]);await page.waitForFunction(()=>location.hash==='');assert.equal(await page.evaluate(async()=>(await Trails.all('trails')).length),0);
   await page.evaluate(()=>window.releaseImport());await page.waitForFunction(()=>document.querySelector('#total').textContent==='3');assert.equal(confirms,3);assert.deepEqual(await page.evaluate(async()=>(await Trails.all('trails')).map(t=>t.id).sort()),['alpha-fixture','queued-second','queued-third']);
  }finally{await context.close();}
 });
 await test('provider unavailability keeps local pins and manual coordinate entry usable',async()=>{
  const {context,page}=await fresh();try{
   await context.route('https://tile.openstreetmap.org/**',route=>route.abort());await page.locator('#mapBtn').click();await page.locator('#mapNote').filter({hasText:'Map tiles unavailable'}).waitFor();assert.equal(await page.locator('#pins button').count(),2);await page.getByRole('button',{name:'Alpha Ridge, 4.75 out of 5. Show review'}).click();assert.match(await page.locator('#mapDetail').textContent(),/Alpha Ridge/);
   await context.route('https://nominatim.openstreetmap.org/**',route=>route.fulfill({status:503,body:'Synthetic provider unavailable'}));await page.locator('#addBtn').click();await page.locator('#trailName').fill('Synthetic manual coordinates');await page.locator('#trailCity').fill('Fixture City');await page.locator('#rating').selectOption('4');await page.locator('#description').fill('Synthetic offline-provider fallback.');await page.locator('#editor summary').click();await page.locator('#locateBtn').click();await page.locator('#geocodeResults').filter({hasText:'Add coordinates manually'}).waitFor();assert.equal(await page.locator('#locateBtn').isEnabled(),true);await page.locator('#lat').fill('41.03');await page.locator('#lon').fill('-81.03');await page.locator('#trailForm button[type=submit]').click();await page.waitForFunction(()=>document.querySelector('#total').textContent==='4');
  }finally{await context.close();}
 });
 await test('a foreground visibility notification refreshes cross-tab edits without replacing an open draft',async()=>{
  const {context,page}=await fresh();const other=await context.newPage();try{
   await other.goto(base+'/');await other.waitForFunction(()=>document.querySelector('#total').textContent==='3');await Promise.all([page,other].map(p=>p.evaluate(()=>{window.focusEvents=0;window.visibilityEvents=0;addEventListener('focus',()=>window.focusEvents++);document.addEventListener('visibilitychange',()=>window.visibilityEvents++);})));await other.bringToFront();await other.locator('#results .card').filter({hasText:'Future Falls'}).getByRole('button',{name:'Edit notes'}).click();await other.locator('#description').fill('Synthetic draft in the second tab.');
   await page.bringToFront();await page.locator('#results .card').filter({hasText:'Alpha Ridge'}).getByRole('button',{name:'Edit notes'}).click();await page.locator('#description').fill('Synthetic committed edit in first tab.');await page.locator('#trailForm button[type=submit]').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Trail saved'));
   await other.bringToFront();console.log('Synthetic two-window notifications',JSON.stringify(await Promise.all([page,other].map(p=>p.evaluate(()=>({visible:document.visibilityState,focused:document.hasFocus(),focusEvents:window.focusEvents,visibilityEvents:window.visibilityEvents}))))));await other.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await other.waitForFunction(()=>document.querySelector('#results').textContent.includes('Synthetic committed edit in first tab.'),{},{timeout:2500});assert.equal(await other.locator('#description').inputValue(),'Synthetic draft in the second tab.');assert.equal(await other.locator('#editor').evaluate(d=>d.open),true);
   await other.locator('#trailForm button[type=submit]').click();await other.waitForFunction(()=>document.querySelector('#status').textContent.includes('Trail saved'));assert.equal(await other.evaluate(async()=>(await Trails.get('trails','alpha-fixture')).description),'Synthetic committed edit in first tab.');assert.equal(await other.evaluate(async()=>(await Trails.get('trails','future-fixture')).description),'Synthetic draft in the second tab.');
  }finally{await context.close();}
 });
 await test('native modal boundary probe distinguishes document focus from outside app controls',async()=>{
  const {context,page}=await fresh({seed:false});try{
   await page.locator('#addBtn').click();await page.locator('#editor [data-close]').focus();
   const state=()=>page.evaluate(()=>({active:document.activeElement.tagName+'#'+document.activeElement.id,focused:document.hasFocus(),inside:document.querySelector('#editor').contains(document.activeElement)}));
   const before=await state();await page.keyboard.press('Shift+Tab');const boundary=await state();await page.keyboard.press('Tab');const returned=await state();
   await page.evaluate(()=>document.querySelector('#addBtn').focus());const outsideAttempt=await state();assert.equal(outsideAttempt.active==='BUTTON#addBtn',false);assert.equal(outsideAttempt.inside,true);
   console.log('Synthetic native-dialog focus probe',JSON.stringify({before,boundary,returned,outsideAttempt}));await page.keyboard.press('Escape');assert.equal(await page.locator('#editor').evaluate(d=>d.open),false);
  }finally{await context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
