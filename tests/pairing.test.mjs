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
async function poll(page,predicate,timeout=6000){const end=Date.now()+timeout;do{const result=await page.evaluate(predicate);if(result)return result;await new Promise(r=>setTimeout(r,20));}while(Date.now()<end);throw Error('Bounded awaited polling timed out: '+JSON.stringify(await page.evaluate(()=>({phase:window.stalledPairPhase,status:document.querySelector('#settingsStatus')?.textContent,calls:window.pairCalls}))));}

async function fresh({phase='',foreign=false}={}){
 const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('https://**/*',r=>r.abort());
 await context.addInitScript(({phase,foreign})=>{
  window.pairHang=phase;window.pairCalls=[];window.remotePair=foreign?{publicKey:{n:'synthetic-other-device',e:'AQAB'}}:null;window.remoteSHA='synthetic-old-sha';
  const timer=setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===30000&&window.pairHang?500:ms,...args);
  const original=fetch.bind(window);window.fetch=async(url,options={})=>{
   if(!String(url).startsWith('https://api.github.com/repos/synthetic/'))return original(url,options);
   if(String(url).includes('/inbox?'))return Response.json([]);
   if(!String(url).includes('/contents/delivery-key.json'))throw Error('Unexpected synthetic fixture path');
   const method=options.method||'GET';window.pairCalls.push({method,signal:!!options.signal});
   const stalled=()=>new Promise((resolve,reject)=>{window.stalledPairPhase=window.pairHang;const fail=()=>reject(new DOMException('Synthetic stalled pairing','AbortError'));if(options.signal?.aborted)fail();else options.signal?.addEventListener('abort',fail,{once:true});});
   if(method==='GET'){
    if(window.pairHang==='get')return stalled();
    const response=window.remotePair?Response.json({sha:window.remoteSHA,content:Trails.b64(new TextEncoder().encode(JSON.stringify(window.remotePair)))}):new Response('{}',{status:404});
    if(window.pairHang==='body')response.json=stalled;
    return response;
   }
   if(method!=='PUT')throw Error('Unexpected synthetic pairing method');
   const body=JSON.parse(options.body);window.publishedPair=body;window.remotePair=JSON.parse(new TextDecoder().decode(Trails.un64(body.content)));window.remoteSHA='synthetic-committed-sha';
   if(window.pairHang==='put')return stalled();
   return Response.json({commit:{sha:'synthetic-commit'}});
  };
  const sw=new EventTarget();sw.controller=null;sw.ready=new Promise(()=>{});sw.register=()=>new Promise(()=>{});Object.defineProperty(navigator,'serviceWorker',{value:sw});
 },{phase,foreign});
 const page=await context.newPage();await page.goto(base+'/fixture.html');
 await page.evaluate(async({phase})=>{
  const identity=await Trails.keys();await Trails.write('trails',[Trails.validate({id:'pair-preserved',name:'Synthetic preserved trail',city:'Test city',description:'Synthetic local pairing check',rating:4})]);await Trails.write('receipts',[{id:'pair-preserved-receipt',at:'2026-01-01T00:00:00.000Z'}]);await Trails.write('settings',[{id:'github',repo:'synthetic/previous',branch:'main',token:''},{id:'pair-marker',value:'preserved'}]);
  window.pairSnapshot=JSON.stringify({trails:await Trails.all('trails'),settings:await Trails.all('settings'),receipts:await Trails.all('receipts')});window.pairIdentity=JSON.stringify(identity);if(phase==='body')window.remotePair={type:'hiking-trails-public-key',version:1,publicKey:identity.publicKey};
 },{phase});
 // The snapshot is a comparison inside this synthetic context; no keys are read from files or emitted.
 await page.evaluate(()=>sessionStorage.setItem('pairFixture',JSON.stringify({remote:window.remotePair,snapshot:window.pairSnapshot,identity:window.pairIdentity})));
 await context.addInitScript(()=>{const f=JSON.parse(sessionStorage.getItem('pairFixture')||'null');if(f){window.remotePair=f.remote;window.pairSnapshot=f.snapshot;window.pairIdentity=f.identity;}});
 await page.goto(base+'/');await poll(page,()=>!document.querySelector('#addBtn').disabled);await page.locator('#settingsBtn').click();await page.locator('#repo').fill('synthetic/pair-fixture');await page.locator('#branch').fill('fixture-branch');await page.locator('#token').fill('synthetic-pair-token');
 return {context,page};
}
try{
 for(const phase of ['get','body','put'])await test('pairing '+phase+' timeout preserves local state and retries with the same identity',async()=>{
  const {context,page}=await fresh({phase});try{
   await page.locator('#githubForm button[type=submit]').click();await poll(page,()=>document.querySelector('#settingsStatus').textContent.includes('Pairing request timed out'),6000);
   assert.equal(await page.evaluate(()=>window.stalledPairPhase),phase);assert.equal(await page.evaluate(async()=>JSON.stringify({trails:await Trails.all('trails'),settings:await Trails.all('settings'),receipts:await Trails.all('receipts')})===window.pairSnapshot),true);assert.equal(await page.locator('#token').inputValue(),'synthetic-pair-token');assert.equal(await page.locator('#githubForm button[type=submit]').isEnabled(),true);
   assert.equal(await page.evaluate(()=>window.pairCalls.every(c=>c.signal)),true);await page.evaluate(()=>window.pairHang='');await page.locator('#githubForm button[type=submit]').click();await poll(page,()=>document.querySelector('#settingsStatus').textContent.includes('0 trails received'));
   assert.equal(await page.locator('#token').inputValue(),'');assert.equal(await page.evaluate(async()=>JSON.stringify(await Trails.keys())===window.pairIdentity),true);assert.equal(await page.evaluate(async()=>!!await Trails.get('trails','pair-preserved')&&!!await Trails.get('receipts','pair-preserved-receipt')),true);
   const saved=await page.evaluate(async()=>{const c=await Trails.get('settings','github');return {repo:c.repo,branch:c.branch,tokenMatches:c.token==='synthetic-pair-token'};});assert.deepEqual(saved,{repo:'synthetic/pair-fixture',branch:'fixture-branch',tokenMatches:true});
   assert.equal(await page.evaluate(()=>window.publishedPair.branch==='fixture-branch'&&!JSON.stringify(window.remotePair).includes('synthetic-pair-token')&&!window.remotePair.publicKey.d),true);
   if(phase==='put')assert.equal(await page.evaluate(()=>window.publishedPair.sha),'synthetic-committed-sha');
  }finally{await context.close();}
 });
 await test('pairing replacement still requires confirmation and keeps the receiving identity',async()=>{
  const {context,page}=await fresh({foreign:true});let accept=false,confirms=0;page.on('dialog',async d=>{confirms++;await(accept?d.accept():d.dismiss());});try{
   await page.locator('#githubForm button[type=submit]').click();await poll(page,()=>window.pairCalls.length===1);await page.evaluate(()=>Promise.resolve());assert.equal(confirms,1);assert.equal(await page.evaluate(()=>window.pairCalls.filter(c=>c.method==='PUT').length),0);assert.equal(await page.evaluate(async()=>(await Trails.get('settings','github')).repo),'synthetic/previous');
   accept=true;await page.locator('#githubForm button[type=submit]').click();await poll(page,()=>document.querySelector('#settingsStatus').textContent.includes('0 trails received'));assert.equal(confirms,2);assert.equal(await page.evaluate(()=>window.publishedPair.sha),'synthetic-old-sha');assert.equal(await page.evaluate(async()=>JSON.stringify(await Trails.keys())===window.pairIdentity),true);
  }finally{await context.close();}
 });
}finally{await browser.close();await new Promise(r=>server.close(r));}
