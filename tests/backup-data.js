// Test data for the Backup page, shared by tests/smoke.js and tests/backup-webkit.js.
// BACKUP_SEED and BACKUP_DIGEST run inside the page, so each is self-contained.
// Fills this browser with data the way the apps would: settings for several apps, items that must never be copied,
// and three databases holding a file, a scan (ArrayBuffer), a photo, a date, typed arrays, a Map and a Set.
const BACKUP_SEED=async()=>{
  const ls={notileUserTemplates_v1:'[{"id":"u1","name":"My template"}]',notileCustom_v1:'{"exam":{"x":1}}',notileLists_v1:'{"nurses":["Jo"]}',chairsideClinician_v1:'{"clinic":"Restorative"}',
    chairsideDrafts_v2:'{"p1":{"note":"a draft that clears itself"}}','notile:inbox':'[{"t":"BSP"}]','notile:letterHandoff':'{"text":"x"}',
    'notile:taskCard:v1':JSON.stringify({letters:[{id:'a',clinic:'Consultant A Treatment',date:'2026-12-01',ref:'AB12',status:'todo',due:'2026-12-08'}],misc:[{id:'m',text:'Order burs',done:false}]}),
    'notile:taskCard:seen':'1',letterCard_settings_v1:'{"name":"A Clinician","grade":"Dental Core Trainee"}','guidecard:pins':'["bsp","iotn"]',
    'dictate.vocab':'[["gic","GIC"]]','dictate.draft':'"half a sentence"','ticks:12345':'{"0-1":true}','dentalaudit.v1':'{"audits":[{"id":"x","title":"Rubber dam"}]}',
    'zz.future':'kept under Other','notile:theme':'dark'};
  for(const k in ls)localStorage.setItem(k,ls[k]);
  const open=(name,up)=>new Promise((res,rej)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>up(r.result);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  const put=(db,store,v,k)=>new Promise((res,rej)=>{const t=db.transaction(store,'readwrite');if(k===undefined)t.objectStore(store).put(v);else t.objectStore(store).put(v,k);t.oncomplete=res;t.onerror=()=>rej(t.error)});
  const bytes=(n,seed)=>{const u=new Uint8Array(n);for(let i=0;i<n;i++)u[i]=(i*31+seed)&255;return u};
  let db=await open('notile-suite',d=>d.createObjectStore('kv'));await put(db,'kv',{blob:new Blob([bytes(120000,7)],{type:'application/zip'}),app:'Splint',time:1765000000000},'case');db.close();
  db=await open('traycard',d=>d.createObjectStore('kv'));await put(db,'kv',{name:'upper.stl',buf:bytes(50000,3).buffer},'lastScan');await put(db,'kv',{json:'{"tray":1}'},'last');db.close();
  db=await open('smilecard',d=>d.createObjectStore('cases',{keyPath:'id'}));
  await put(db,'cases',{id:'c1',name:'Smile case',made:new Date(1764500000000),photo:new Blob([bytes(30000,9)],{type:'image/jpeg'}),pts:new Float32Array([1.5,-2.25,3]),
    lookup:new Map([['a',1],['b',{deep:true}]]),tags:new Set(['x','y']),$odd:5,gap:undefined,nan:NaN,list:[1,'two',null,{z:new Uint16Array([7,8,9])}]});db.close()};
// Everything saved in this browser, with files and scans reduced to a fingerprint, so two browsers can be compared
const BACKUP_DIGEST=async()=>{
  const sha=async buf=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',buf))].slice(0,8).map(b=>b.toString(16).padStart(2,'0')).join('');
  const norm=async v=>{if(v===undefined)return '<undefined>';if(v===null||typeof v==='string'||typeof v==='boolean')return v;if(typeof v==='number')return Number.isNaN(v)?'<NaN>':v;
    if(v instanceof Date)return 'date:'+v.getTime();if(v instanceof File)return 'file:'+v.name+':'+v.type+':'+v.lastModified+':'+v.size+':'+await sha(await v.arrayBuffer());
    if(v instanceof Blob)return 'blob:'+v.type+':'+v.size+':'+await sha(await v.arrayBuffer());if(v instanceof ArrayBuffer)return 'ab:'+v.byteLength+':'+await sha(v);
    if(ArrayBuffer.isView(v))return v.constructor.name+':'+v.length+':'+await sha(v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength));
    if(v instanceof Map){const o=[];for(const [k,x] of v)o.push([await norm(k),await norm(x)]);return {map:o}}if(v instanceof Set){const o=[];for(const x of v)o.push(await norm(x));return {set:o}}
    if(Array.isArray(v)){const o=[];for(const x of v)o.push(await norm(x));return o}const o={};for(const k of Object.keys(v).sort())o[k]=await norm(v[k]);return o};
  const out={ls:{},idb:{}};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);out.ls[k]=localStorage.getItem(k)}
  for(const d of await indexedDB.databases()){const db=await new Promise((res,rej)=>{const r=indexedDB.open(d.name);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
    const o={version:db.version,stores:{}};for(const s of [...db.objectStoreNames]){const os=db.transaction(s).objectStore(s),qk=os.getAllKeys(),qv=os.getAll();
      const keys=await new Promise(r=>{qk.onsuccess=()=>r(qk.result)}),vals=await new Promise(r=>{qv.onsuccess=()=>r(qv.result)});
      o.stores[s]={keyPath:os.keyPath,recs:[]};for(let i=0;i<keys.length;i++)o.stores[s].recs.push([await norm(keys[i]),await norm(vals[i])])}
    db.close();out.idb[d.name]=o}
  return out};
const NOT_COPIED=['chairsideDrafts_v2','notile:inbox','notile:letterHandoff','dictate.draft','ticks:12345','notile:backup:last','photoCard.keepOrig'];
module.exports={BACKUP_SEED,BACKUP_DIGEST,NOT_COPIED};
