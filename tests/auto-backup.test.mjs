import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
const {JSDOM}=await import(process.env.JSDOM_PATH||'jsdom');
const {IDBFactory}=await import(process.env.FAKE_INDEXEDDB_PATH||'fake-indexeddb');
const source=await readFile(new URL('../dist/auto-backup.js',import.meta.url),'utf8');
const data={trails:[{id:'synthetic-backup-trail',name:' Synthetic restored trail ',city:'Test city',rating:4,description:'Synthetic compatibility fixture.'}]};
const digest=async value=>Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))).toString('hex');
async function fixture({confirmation=true,directory,storage}={}){
 const dom=new JSDOM('<body></body>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window;let applied=0,validations=0,confirms=0,picks=0,reads=0,restored;
 Object.defineProperty(w,'crypto',{value:webcrypto});Object.assign(w,{TextEncoder,indexedDB:storage||new IDBFactory(),showDirectoryPicker:async()=>{picks++;if(directory)return directory;throw Error('Folder picker must not open for a selected file.');}});
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.confirm=()=>{confirms++;return confirmation;};
 w.eval(source);
 const helper=w.AutoBackup.create({id:'hiking-trails',name:'Hiking Trails',read:async()=>{reads++;return data;},validate:value=>{validations++;return {trails:value.trails.map(t=>({...t,name:t.name.trim(),status:t.status||'visited'}))};},apply:async value=>{applied++;restored=value;return true;}});
 helper.open();
 for(let i=0;i<100&&!w.document.querySelector('input[type=file]');i++)await new Promise(r=>setTimeout(r,2));
 async function restore(item){const input=w.document.querySelector('input[type=file]');Object.defineProperty(input,'files',{value:[{size:JSON.stringify(item).length,text:async()=>JSON.stringify(item)}]});await input.onchange();}
 return {w,helper,restore,choose:async()=>{await [...w.document.querySelectorAll('button')].find(b=>b.textContent==='Choose backup folder').onclick();},state:()=>({applied,validations,confirms,picks,reads,restored}),close:()=>w.close()};
}
async function envelope(){return {format:'local-auto-backup',version:1,app:'hiking-trails',folderToken:'synthetic-folder',savedAt:'2026-01-01T00:00:00.000Z',seq:1,digest:await digest(data),data};}
test('selected current backup verifies its exact payload before normalization without a folder',async()=>{
 const f=await fixture();try{await f.restore(await envelope());const s=f.state();assert.equal(s.applied,1);assert.equal(s.confirms,1);assert.equal(s.picks,0);assert.equal(s.reads,0);assert.equal(s.restored.trails[0].name,'Synthetic restored trail');assert.equal(s.restored.trails[0].status,'visited');assert.match(f.w.document.querySelector('[role=status]').textContent,/restored/);assert.equal(await f.helper.capture(),false);}finally{f.close();}
});
test('incomplete or mismatched checksums leave synthetic journal untouched before confirmation',async t=>{
 for(const checksum of [undefined,null,4,'','xyz','0'.repeat(64),'A'.repeat(64),'a'.repeat(65)])await t.test(String(checksum),async()=>{
  const f=await fixture();try{await f.restore({...await envelope(),digest:checksum});const s=f.state();assert.equal(s.applied,0);assert.equal(s.validations,0);assert.equal(s.confirms,0);assert.equal(s.picks,0);assert.equal(s.reads,0);assert.match(f.w.document.querySelector('[role=status]').textContent,/verification/i);}finally{f.close();}
 });
});
test('declining a verified backup leaves the synthetic journal untouched',async()=>{
 const f=await fixture({confirmation:false});try{await f.restore(await envelope());assert.equal(f.state().confirms,1);assert.equal(f.state().applied,0);}finally{f.close();}
});

test('external folder writer keeps two verified distinct slots and stores permissions only',async()=>{
 const configurations=new Map(),files=new Map();let writes=0,allowed=true;
 const storage={open(){const request={};queueMicrotask(()=>{request.result={close(){},transaction(){const tx={objectStore:()=>({get:key=>({result:configurations.get(key)}),put:(value,key)=>{configurations.set(key,value);return {};},delete:key=>{configurations.delete(key);return {};}})};queueMicrotask(()=>tx.oncomplete());return tx;}};request.onsuccess();});return request;}};
 const directory={name:'Synthetic external folder',queryPermission:async()=>allowed?'granted':'denied',getFileHandle:async(name,{create=false}={})=>{
  if(!files.has(name)&&!create){const e=Error('No file');e.name='NotFoundError';throw e;}
  return {getFile:async()=>({size:files.get(name)?.length||0,text:async()=>files.get(name)}),createWritable:async()=>{let pending;return {write:async value=>{pending=value;},close:async()=>{files.set(name,pending);writes++;},abort:async()=>{}};}};
 }};
 const f=await fixture({directory,storage});try{
  await f.choose();assert.equal(files.size,1);assert.equal(writes,1);assert.equal(await f.helper.capture(),false);assert.equal(writes,1);
  await f.helper.capture({trails:[{...data.trails[0],description:'Synthetic second revision.'}]});
  assert.equal(files.size,2);assert.equal(writes,2);
  const second=[...files.values()].map(JSON.parse).find(x=>x.seq===2);
  await f.helper.capture({trails:[{...data.trails[0],description:'Synthetic third revision.'}]});
  assert.equal(files.size,2);assert.equal(writes,3);assert.deepEqual([...files.values()].map(x=>JSON.parse(x).seq).sort(),[2,3]);
  for(const body of files.values()){const item=JSON.parse(body);assert.equal(item.digest,await digest(item.data));}
  assert.equal([...configurations.values()].length,1);assert.deepEqual(Object.keys([...configurations.values()][0]).sort(),['enabled','handle','token']);
  await f.restore(second);assert.equal(f.state().restored.trails[0].description,'Synthetic second revision.');
  const before=[...files.entries()],reads=f.state().reads;allowed=false;assert.equal(await f.helper.capture(),false);assert.equal(f.state().reads,reads);assert.deepEqual([...files.entries()],before);
 }finally{f.close();}
});

test('manual restore keeps its success visible when selected-folder metadata is unavailable',async()=>{
 const directory={name:'Synthetic disconnected folder',queryPermission:async()=> 'granted',getFileHandle:async()=>{throw Error('Synthetic folder metadata unavailable');}},configuration={handle:directory,token:'synthetic-folder-token',enabled:true};
 const storage={open(){const request={};queueMicrotask(()=>{request.result={close(){},transaction(){const tx={objectStore:()=>({get:()=>({result:configuration})})};queueMicrotask(()=>tx.oncomplete());return tx;}};request.onsuccess();});return request;}};
 const f=await fixture({directory,storage});try{await f.restore(await envelope());assert.equal(f.state().applied,1);const status=f.w.document.querySelector('[role=status]').textContent;assert.match(status,/Backup restored\./);assert.match(status,/Synthetic folder metadata unavailable/);}finally{f.close();}
});
