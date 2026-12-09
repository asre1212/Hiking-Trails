import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH||'playwright');
const root=resolve('dist'),prior=process.env.PRIOR_DIST_PATH?resolve(process.env.PRIOR_DIST_PATH):null;
const version=async dir=>(await readFile(resolve(dir,'index.html'),'utf8')).match(/App version (\d+)/)[1];
const currentVersion=await version(root),priorVersion=prior?await version(prior):null;
let usePrior=!!prior;
const server=createServer(async(req,res)=>{try{const base=usePrior?prior:root,path=new URL(req.url,'http://localhost').pathname,file=resolve(base,'.'+(path==='/'?'/index.html':path));if(!file.startsWith(base+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
async function poll(page,fn,timeout=6000){const end=Date.now()+timeout;do{if(await page.evaluate(fn))return;await new Promise(r=>setTimeout(r,25));}while(Date.now()<end);throw Error('Release readiness condition timed out');}
const trail={id:'release-visited',name:'Synthetic upgrade trail',city:'Test city',rating:4.25,description:'Synthetic upgrade record.',updatedAt:'2026-01-01T00:00:00.000Z'};
async function fingerprint(page){return page.evaluate(async()=>{const rows={trails:await Trails.all('trails'),settings:await Trails.all('settings'),receipts:await Trails.all('receipts')};return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)))),b=>b.toString(16).padStart(2,'0')).join('');});}
try{
 await test('prior PR shell upgrades with populated journal identity receipts and settings intact',{skip:!prior?'Set PRIOR_DIST_PATH to the prior reviewed dist archive':false},async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();await context.route('https://**/*',r=>r.abort());try{
   assert.notEqual(priorVersion,currentVersion,'Provide a prior shell with a different version');await page.goto(base+'/');await poll(page,()=>!!navigator.serviceWorker.controller);assert.ok((await page.locator('#appVersion').textContent()).includes('version '+priorVersion));
   await page.evaluate(async t=>{await Trails.write('trails',[Trails.validate(t),Trails.validate({...t,id:'release-wanted',name:'Synthetic future upgrade trail',status:'want-to-go',rating:null})]);await Trails.keys();await Trails.write('receipts',[{id:'release-receipt',at:'2026-01-01'}]);await Trails.write('settings',[{id:'release-marker',value:'keep'},{id:'lastBackup',at:'2026-01-01'},{id:'github',repo:'synthetic/fixture',branch:'main',token:''}]);},trail);
   await page.reload();await poll(page,()=>document.querySelector('#total').textContent==='2');const before=await fingerprint(page);
   await context.setOffline(true);await page.reload();await poll(page,()=>document.querySelector('#total').textContent==='2');assert.equal(await fingerprint(page),before);
   await context.setOffline(false);await page.locator('#settingsBtn').click();usePrior=false;await page.locator('#updateBtn').click();await poll(page,()=>document.querySelector('#updateStatus').textContent.includes('Update ready'));assert.equal(await page.locator('#settings').evaluate(d=>d.open),true);
   await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),page.locator('#settings [data-close="settings"]').click()]);await poll(page,()=>document.querySelector('#total').textContent==='2');assert.ok((await page.locator('#appVersion').textContent()).includes('version '+currentVersion));assert.equal(await fingerprint(page),before);
   await context.setOffline(true);await page.reload();await poll(page,()=>document.querySelector('#total').textContent==='2');assert.equal(await fingerprint(page),before);assert.equal(await page.evaluate(async()=>{try{await fetch('./synthetic-uncached-script.js');return false;}catch{return true;}}),true);
  }finally{usePrior=false;await context.close();}
 });
 for(const width of [320,390])await test('current shell keyboard and offline startup at '+width+' pixels',async()=>{
  usePrior=false;const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();await context.route('https://**/*',r=>r.abort());try{
   await page.goto(base+'/');await poll(page,()=>!!navigator.serviceWorker.controller);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.locator('#addBtn').focus();await page.keyboard.press('Enter');assert.equal(await page.getByRole('dialog',{name:'Add a trail',exact:true}).count(),1);await page.locator('#trailName').fill('Synthetic keyboard trail');await page.locator('#trailCity').fill('Test city');await page.locator('#trailStatus').selectOption('want-to-go');await page.locator('#description').fill('Synthetic narrow viewport draft.');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.locator('#trailForm button[type=submit]').focus();await page.keyboard.press('Enter');await poll(page,()=>document.querySelector('#total').textContent==='1');
   assert.equal(await page.evaluate(async()=>(await Trails.all('trails'))[0].rating),null);await page.locator('#settingsBtn').focus();await page.keyboard.press('Enter');assert.equal(await page.getByRole('dialog',{name:'Settings & backup',exact:true}).count(),1);await page.keyboard.press('Escape');assert.equal(await page.locator('#settingsBtn').evaluate(b=>document.activeElement===b),true);
   await context.setOffline(true);await page.reload();await poll(page,()=>document.querySelector('#total').textContent==='1');assert.equal(await page.locator('#addBtn').isEnabled(),true);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }finally{await context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
