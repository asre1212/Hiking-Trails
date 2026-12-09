import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH||'playwright');
const root=resolve('dist');
let candidateShell=false;
const server=createServer(async(req,res)=>{
  try{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/sibling/'||pathname==='/sibling/index.html'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Synthetic sibling</title><p id="sibling">Synthetic sibling offline shell</p><script>navigator.serviceWorker.register("./sw.js")</script>');return;}if(pathname==='/sibling/sw.js'){res.setHeader('Content-Type','text/javascript');res.end("const C='synthetic-sibling-v1';self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(['./','./index.html'])).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>e.respondWith(caches.open(C).then(c=>c.match(e.request)).then(r=>r||fetch(e.request))));");return;}const file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'})[extname(file)]||'application/octet-stream');if(candidateShell==='broken'&&pathname==='/app.js'){res.writeHead(503);res.end('Synthetic unavailable asset');return;}let body=await readFile(file);if(candidateShell&&pathname==='/sw.js')body=Buffer.from(body.toString().replace(/const CACHE='([^']+)'/,"const CACHE='$1-candidate'"));res.end(body);}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
const trail={id:'startup-fixture',name:'Synthetic startup trail',city:'Test city',rating:4,description:'Synthetic regression review.'};
const fragment=payload=>'#import='+Buffer.from(JSON.stringify(payload)).toString('base64url');
async function journalFingerprint(page){return page.evaluate(async()=>{const state={trails:await Trails.all('trails'),settings:await Trails.all('settings'),receipts:await Trails.all('receipts')};return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(state)))),b=>b.toString(16).padStart(2,'0')).join('');});}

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
 await test('manual Auto Backup file verifies checksum before replacing trails without a folder',async()=>{
  const {context,page}=await fresh();let confirms=0;page.on('dialog',async d=>{confirms++;await d.accept();});
  try{
   await page.goto(base+'/');
   await page.evaluate(async t=>{await Trails.write('trails',[Trails.validate(t)]);await Trails.write('settings',[{id:'compatibility-marker',value:'keep'},{id:'github',repo:'synthetic/fixture',branch:'main',token:'synthetic-compatibility-only'}]);window.syntheticIdentity=(await Trails.keys()).publicKey.n;await Trails.write('receipts',[{id:'compatibility-receipt',at:'2026-01-01'}]);},trail);
   await page.locator('#settingsBtn').click();await page.locator('#autoBackupBtn').click();
   const panel=page.locator('dialog[aria-label="Auto Backup"]');await panel.locator('input[type=file]').waitFor({state:'attached'});
   const data={trails:[{...trail,id:'restored-fixture',name:' Synthetic restored trail '}]};
   const envelope={format:'local-auto-backup',version:1,app:'hiking-trails',savedAt:'2026-01-01T00:00:00.000Z',seq:1,digest:createHash('sha256').update(JSON.stringify(data)).digest('hex'),data};
   const select=async item=>panel.locator('input[type=file]').setInputFiles({name:'synthetic-auto-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(item))});
   const invalidBefore=await journalFingerprint(page);await select({...envelope,digest:'0'.repeat(64)});
   await panel.getByRole('status').filter({hasText:'verification failed'}).waitFor();assert.equal(confirms,0);
   assert.equal(await page.evaluate(async()=>(await Trails.all('trails'))[0].id),trail.id);
   await select({...envelope,digest:'incomplete'});await panel.getByRole('status').filter({hasText:'verification failed'}).waitFor();assert.equal(confirms,0);assert.equal(await journalFingerprint(page),invalidBefore);
   await select(envelope);await panel.getByRole('status').filter({hasText:'Backup restored.'}).waitFor();assert.equal(confirms,1);
   assert.deepEqual(await page.evaluate(async()=>{const rows=await Trails.all('trails');return rows.map(t=>[t.id,t.name,t.status]);}),[['restored-fixture','Synthetic restored trail','visited']]);
   assert.equal(await page.evaluate(async()=>(await Trails.get('settings','compatibility-marker')).value),'keep');assert.ok(await page.evaluate(()=>Trails.get('receipts','compatibility-receipt')));assert.equal(await page.evaluate(async()=>(await Trails.get('settings','github')).token),'synthetic-compatibility-only');assert.equal(await page.evaluate(async()=>(await Trails.keys()).publicKey.n===window.syntheticIdentity),true);
   assert.equal(await page.evaluate(async()=>{const db=await new Promise((res,rej)=>{const r=indexedDB.open('journal-external-folder-v1');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});if(!db.objectStoreNames.contains('folders')){db.close();return 0;}return new Promise((res,rej)=>{const r=db.transaction('folders').objectStore('folders').count();r.onsuccess=()=>{db.close();res(r.result);};r.onerror=()=>rej(r.error);});}),0);
  }finally{await context.close();}
 });
 await test('native encrypted export and supported legacy restore remain compatible',async()=>{
  const {context,page}=await fresh();page.on('dialog',d=>d.accept());
  try{
   await page.goto(base+'/');await page.evaluate(async t=>{await Trails.write('trails',[Trails.validate(t)]);await Trails.write('settings',[{id:'github',repo:'synthetic/fixture',branch:'main',token:'synthetic-export-only'},{id:'native-marker',value:'keep'}]);await Trails.write('receipts',[{id:'native-receipt',at:'2026-01-01'}]);},trail);
   await page.locator('#settingsBtn').click();await page.locator('#backupPassword').fill('synthetic-password');await page.locator('#backupBtn').click();await page.locator('#saveBackupBtn').waitFor({state:'visible'});
   const downloading=page.waitForEvent('download');await page.locator('#saveBackupBtn').click();const download=await downloading;const file=await readFile(await download.path());
   const exported=JSON.parse(file);assert.equal(exported.type,'hiking-trails-encrypted-backup');assert.equal(exported.version,1);
   const contract=await page.evaluate(async envelope=>{const material=await crypto.subtle.importKey('raw',new TextEncoder().encode('synthetic-password'),'PBKDF2',false,['deriveKey']);const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:Trails.un64(envelope.salt),iterations:310000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt']);const p=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:Trails.un64(envelope.iv)},key,Trails.un64(envelope.data))));return {version:p.version,identity:!!p.keys?.privateKey,receipt:p.receipts.some(r=>r.id==='native-receipt'),token:JSON.stringify(p).includes('synthetic-export-only')};},exported);assert.deepEqual(contract,{version:2,identity:true,receipt:true,token:false});await page.evaluate(async()=>{window.exportedIdentity=(await Trails.keys()).publicKey.n;await Trails.remove('settings','keys');window.receivingIdentity=(await Trails.keys()).publicKey.n;await Trails.write('receipts',[{id:'receiving-device-receipt',at:'2026-02-01'}]);});assert.equal(await page.evaluate(()=>window.exportedIdentity!==window.receivingIdentity),true);
   await page.evaluate(async()=>{await Trails.write('trails',[Trails.validate({id:'native-unrelated',name:'Synthetic unrelated trail',city:'Test city',rating:4,description:'Retain this unrelated review.'}),Trails.validate({id:'startup-fixture',name:'Synthetic edited trail',city:'Test city',rating:3,description:'Replace this matching ID from the backup.'})]);});const nativeBefore=await journalFingerprint(page);await page.locator('#backupPassword').fill('synthetic-wrong-password');await page.locator('#backupFile').setInputFiles({name:'synthetic-native-wrong.json',mimeType:'application/json',buffer:file});await page.locator('#settingsStatus').filter({hasText:'Incorrect password or damaged backup'}).waitFor();assert.equal(await journalFingerprint(page),nativeBefore);await page.locator('#backupPassword').fill('synthetic-password');await page.locator('#backupFile').setInputFiles({name:'synthetic-native.json',mimeType:'application/json',buffer:file});
   await page.waitForFunction(()=>document.querySelector('#settingsStatus').textContent.includes('1 trails restored'));
   assert.equal(await page.evaluate(async()=>(await Trails.get('trails','startup-fixture')).rating),4);assert.ok(await page.evaluate(()=>Trails.get('trails','native-unrelated')));assert.equal(await page.evaluate(()=>Trails.get('settings','github')),undefined);assert.equal(await page.evaluate(async()=>(await Trails.get('settings','native-marker')).value),'keep');assert.ok(await page.evaluate(()=>Trails.get('receipts','native-receipt')));assert.ok(await page.evaluate(()=>Trails.get('receipts','receiving-device-receipt')));assert.equal(await page.evaluate(async()=>(await Trails.keys()).publicKey.n===window.exportedIdentity),true);
   const legacy=await page.evaluate(async t=>{
    const payload={type:'hiking-trails-backup',version:1,createdAt:'2026-01-01T00:00:00.000Z',trails:[{...t,id:'legacy-fixture'}],keys:await Trails.keys(),receipts:[]};
    const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),material=await crypto.subtle.importKey('raw',new TextEncoder().encode('synthetic-password'),'PBKDF2',false,['deriveKey']);
    const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:310000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt']);
    return {type:'hiking-trails-encrypted-backup',version:1,salt:Trails.b64(salt),iv:Trails.b64(iv),data:Trails.b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(payload))))};
   },trail);
   await page.evaluate(async()=>{await Trails.write('settings',[{id:'github',repo:'synthetic/fixture',branch:'main',token:'synthetic-legacy-only'}]);await Trails.remove('settings','keys');await Trails.keys();});
   const legacyBefore=await journalFingerprint(page),damaged=Buffer.from(legacy.data,'base64');damaged[0]^=1;await page.locator('#backupPassword').fill('synthetic-password');await page.locator('#backupFile').setInputFiles({name:'synthetic-legacy-damaged.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...legacy,data:damaged.toString('base64')}))});await page.locator('#settingsStatus').filter({hasText:'Incorrect password or damaged backup'}).waitFor();assert.equal(await journalFingerprint(page),legacyBefore);
   await page.locator('#backupPassword').fill('synthetic-password');await page.locator('#backupFile').setInputFiles({name:'synthetic-legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))});
   await page.waitForFunction(()=>document.querySelector('#total').textContent==='3');
   assert.equal(await page.evaluate(async()=>(await Trails.get('trails','legacy-fixture')).status),'visited');assert.equal(await page.evaluate(()=>Trails.get('settings','github')),undefined);assert.equal(await page.evaluate(async()=>(await Trails.keys()).publicKey.n===window.exportedIdentity),true);assert.ok(await page.evaluate(()=>Trails.get('receipts','receiving-device-receipt')));
  }finally{await context.close();}
 });
 await test('failed candidate shell install retains the healthy offline app',async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();await context.route('https://**/*',route=>route.abort());
  try{
   await page.goto(base+'/');await page.waitForFunction(()=>navigator.serviceWorker.controller,{},{timeout:10000});await page.evaluate(t=>Trails.write('trails',[Trails.validate(t)]),trail);
   await page.evaluate(async()=>{const reg=await navigator.serviceWorker.getRegistration();reg.addEventListener('updatefound',()=>{const worker=reg.installing;worker.addEventListener('statechange',()=>window.__candidateState=worker.state);});});
   candidateShell='broken';await page.locator('#settingsBtn').click();await page.locator('#updateBtn').click();
   await page.waitForFunction(()=>window.__candidateState==='redundant',{},{timeout:10000});
   await context.setOffline(true);await page.reload();await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
   assert.match(await page.locator('#results').textContent(),/Synthetic startup trail/);assert.equal(await page.locator('#addBtn').isEnabled(),true);
  }finally{candidateShell=false;await context.close();}
 });
 await test('successful app update keeps open forms and a same-origin sibling offline shell intact',async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),sibling=await context.newPage();await context.route('https://**/*',route=>route.abort());
  try{
   await page.goto(base+'/');await page.waitForFunction(()=>navigator.serviceWorker.controller,{},{timeout:10000});await page.evaluate(t=>Trails.write('trails',[Trails.validate(t)]),trail);
   await sibling.goto(base+'/sibling/');await sibling.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/sibling/sw.js'),{},{timeout:10000});
   await context.setOffline(true);await page.reload();await sibling.reload();await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');assert.match(await sibling.locator('#sibling').textContent(),/offline shell/);
   await context.setOffline(false);await page.locator('#settingsBtn').click();candidateShell='healthy';await page.locator('#updateBtn').click();
   await page.waitForFunction(()=>document.querySelector('#updateStatus').textContent.includes('Update ready'),{},{timeout:10000});assert.equal(await page.locator('#settings').evaluate(d=>d.open),true);
   await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),page.locator('#settings [data-close="settings"]').click()]);await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
   const keys=await page.evaluate(()=>caches.keys());assert.ok(keys.includes('synthetic-sibling-v1'));assert.ok(keys.some(k=>k.startsWith('hiking-trails-')&&k.endsWith('-candidate')));
   assert.equal(await sibling.evaluate(async()=>new URL((await navigator.serviceWorker.getRegistration()).scope).pathname),'/sibling/');
   await context.setOffline(true);await page.reload();await sibling.reload();await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');assert.match(await sibling.locator('#sibling').textContent(),/offline shell/);
  }finally{candidateShell=false;await context.close();}
 });
 await test('automatic restore keeps committed data and truthfully reports a view refresh failure',async()=>{
  const {context,page}=await fresh();page.on('dialog',d=>d.accept());try{
   await page.goto(base+'/');await page.evaluate(()=>{const restore=Trails.restoreLocalTrails;Trails.restoreLocalTrails=async rows=>{const result=await restore(rows),all=Trails.all;let fail=true;Trails.all=async store=>{if(fail&&store==='trails'){fail=false;throw Error('Synthetic view refresh unavailable');}return all(store);};return result;};});
   await page.locator('#settingsBtn').click();await page.locator('#autoBackupBtn').click();const panel=page.locator('dialog[aria-label="Auto Backup"]');const data={trails:[{...trail,id:'post-apply-auto'}]},item={format:'local-auto-backup',version:1,app:'hiking-trails',savedAt:'2026-01-01',seq:1,digest:createHash('sha256').update(JSON.stringify(data)).digest('hex'),data};
   await panel.locator('input[type=file]').setInputFiles({name:'synthetic-post-apply.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(item))});await panel.getByRole('status').filter({hasText:'Backup restored.'}).waitFor({timeout:2000});assert.match(await page.locator('#status').textContent(),/Trails restored.*Synthetic view refresh unavailable/);assert.ok(await page.evaluate(()=>Trails.get('trails','post-apply-auto')));
   await page.reload();await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
  }finally{await context.close();}
 });
 await test('native restore keeps committed data and truthfully reports a view refresh failure',async()=>{
  const {context,page}=await fresh();page.on('dialog',d=>d.accept());try{
   await page.goto(base+'/');const backup=await page.evaluate(async t=>{await Trails.write('trails',[Trails.validate({...t,id:'post-apply-native'})]);const file=await Trails.backup('synthetic-password');await Trails.remove('trails','post-apply-native');const restore=Trails.restore;Trails.restore=async(...args)=>{const count=await restore(...args),all=Trails.all;let fail=true;Trails.all=async store=>{if(fail&&store==='trails'){fail=false;throw Error('Synthetic view refresh unavailable');}return all(store);};return count;};return file;},trail);
   await page.locator('#settingsBtn').click();await page.locator('#backupPassword').fill('synthetic-password');await page.locator('#backupFile').setInputFiles({name:'synthetic-post-apply-native.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});await page.waitForFunction(()=>document.querySelector('#settingsStatus').textContent.includes('1 trails restored'),{},{timeout:2000});assert.match(await page.locator('#settingsStatus').textContent(),/Synthetic view refresh unavailable/);assert.ok(await page.evaluate(()=>Trails.get('trails','post-apply-native')));
   await page.reload();await page.waitForFunction(()=>document.querySelector('#total').textContent==='1');
  }finally{await context.close();}
 });
 await test('automatic restore abort keeps the prior journal and permits retry',async()=>{
  const {context,page}=await fresh();page.on('dialog',d=>d.accept());try{
   await page.goto(base+'/');await page.evaluate(async t=>{await Trails.write('trails',[Trails.validate({...t,id:'auto-abort-old'})]);await Trails.keys();const transaction=IDBDatabase.prototype.transaction;window.abortAuto=true;IDBDatabase.prototype.transaction=function(stores,mode,...args){const tx=transaction.call(this,stores,mode,...args);if(window.abortAuto&&stores==='trails'&&mode==='readwrite'){window.abortAuto=false;queueMicrotask(()=>tx.abort());}return tx;};},trail);const before=await journalFingerprint(page);
   await page.locator('#settingsBtn').click();await page.locator('#autoBackupBtn').click();const panel=page.locator('dialog[aria-label="Auto Backup"]'),data={trails:[{...trail,id:'auto-abort-new'}]},item={format:'local-auto-backup',version:1,app:'hiking-trails',savedAt:'2026-01-01',seq:1,digest:createHash('sha256').update(JSON.stringify(data)).digest('hex'),data},file={name:'synthetic-auto-abort.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(item))};
   await panel.locator('input[type=file]').setInputFiles(file);await panel.getByRole('status').filter({hasText:'Recovery did not complete'}).waitFor({timeout:2000});assert.equal(await journalFingerprint(page),before);
   await panel.locator('input[type=file]').setInputFiles(file);await panel.getByRole('status').filter({hasText:'Backup restored.'}).waitFor();assert.equal(await page.evaluate(()=>Trails.get('trails','auto-abort-old')),undefined);assert.ok(await page.evaluate(()=>Trails.get('trails','auto-abort-new')));
  }finally{await context.close();}
 });
 await test('native restore abort keeps all stores and reports a retryable error',async()=>{
  const {context,page}=await fresh();page.on('dialog',d=>d.accept());const errors=[];page.on('pageerror',e=>errors.push(e.message));try{
   await page.goto(base+'/');const backup=await page.evaluate(async t=>{await Trails.write('trails',[Trails.validate({...t,id:'native-abort-original'})]);const file=await Trails.backup('synthetic-password');await Trails.write('trails',[Trails.validate({...t,id:'native-abort-local'})]);await Trails.write('receipts',[{id:'native-abort-local-receipt',at:'2026-01-01'}]);const transaction=IDBDatabase.prototype.transaction;window.abortNative=true;IDBDatabase.prototype.transaction=function(stores,mode,...args){const tx=transaction.call(this,stores,mode,...args);if(window.abortNative&&Array.isArray(stores)&&stores.includes('settings')&&mode==='readwrite'){window.abortNative=false;tx.addEventListener('abort',()=>window.nativeAbortErrorWasNull=tx.error===null);queueMicrotask(()=>tx.abort());}return tx;};return file;},trail),before=await journalFingerprint(page);
   await page.locator('#settingsBtn').click();await page.locator('#backupPassword').fill('synthetic-password');const file={name:'synthetic-native-abort.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))};await page.locator('#backupFile').setInputFiles(file);await page.locator('#settingsStatus').filter({hasText:'Backup restore did not complete'}).waitFor({timeout:2000});assert.equal(await journalFingerprint(page),before);assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>window.nativeAbortErrorWasNull),true);
   await page.locator('#backupFile').setInputFiles(file);await page.waitForFunction(()=>document.querySelector('#settingsStatus').textContent.includes('1 trails restored'));assert.ok(await page.evaluate(()=>Trails.get('trails','native-abort-local')));assert.ok(await page.evaluate(()=>Trails.get('receipts','native-abort-local-receipt')));
  }finally{await context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
