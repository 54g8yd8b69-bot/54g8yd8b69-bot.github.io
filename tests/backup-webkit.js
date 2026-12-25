// The Backup page and Photo Card in WebKit (Safari's engine), and backups passed between Chromium and WebKit.
//   BASE=http://localhost:8765 node tests/backup-webkit.js        (needs: npx playwright install webkit)
//   ENGINE=chromium ... runs the same steps with Chromium standing in, to try the script where WebKit is not installed
// Why this exists: WebKit stores a Blob that is a slice of a file the user chose (a photo inside a ZIP, an entry inside a backup)
// as the WHOLE file, and it only shows once the browser has been closed and reopened. So every "device" here is a persistent
// profile (an ordinary Safari window; Playwright's usual WebKit windows behave like PRIVATE ones and refuse Blobs altogether),
// and everything is read back after the profile has been closed and opened again.
const pw=require('playwright'),fs=require('fs'),os=require('os'),path=require('path');const BASE=process.env.BASE||'http://localhost:8765';
const {BACKUP_SEED,BACKUP_DIGEST,NOT_COPIED}=require('./backup-data');
let fails=0;const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m);if(!c)fails++};
const STANDIN=process.env.ENGINE==='chromium',WK=STANDIN?pw.chromium:pw.webkit;
const within=(p,ms,what)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej(new Error('TIMED OUT: '+what)),ms))]);
const all=[];
function wire(pg){pg.errs=[];pg.on('pageerror',e=>pg.errs.push(e.message));pg.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource|favicon/.test(m.text()))pg.errs.push(m.text())});all.push(pg);return pg}
async function device(type,pathname,dir){dir=dir||fs.mkdtempSync(path.join(os.tmpdir(),'dev-'));const ctx=await type.launchPersistentContext(dir,{acceptDownloads:true,viewport:{width:1300,height:900}});
  const pg=wire(ctx.pages()[0]||await ctx.newPage());pg.ctx=ctx;pg.dir=dir;pg.type=type;await pg.goto(BASE+(pathname||'/backup/'));await pg.waitForTimeout(800);return pg}
// close the browser and open the same profile again, so what is read next comes from what was really stored on disk
async function reopen(pg,pathname){await pg.ctx.close();return device(pg.type,pathname,pg.dir)}
async function save(pg,pass){if(pass){if(!(await pg.isVisible('#p1')))await pg.click('#passBox summary');await pg.fill('#p1',pass);await pg.fill('#p2',pass)}
  const dl=pg.waitForEvent('download');await pg.click('#saveBtn');const d=await dl;await pg.waitForSelector('#saveMsg.ok');const p=path.join(os.tmpdir(),'bk-'+Math.random().toString(36).slice(2)+'.notilebackup');await d.saveAs(p);return {path:p,name:d.suggestedFilename(),size:fs.statSync(p).size}}
async function restore(pg,file,pass){await pg.setInputFiles('#fileIn',file);await pg.waitForSelector('#restBox:not([hidden])');if(pass)await pg.fill('#rp',pass);await pg.click('#restBtn');await pg.click('#restBtn');
  await pg.waitForFunction(()=>{const m=document.getElementById('restMsg');return !m.hidden&&/\b(ok|bad)\b/.test(m.className)},null,{timeout:60000});return {cls:await pg.getAttribute('#restMsg','class'),text:await pg.innerText('#restMsg')}}
// (the page looks through what is stored before it says so, which on a slow machine takes longer than any fixed wait)
const scanned=pg=>pg.waitForFunction(()=>{const m=document.getElementById('scanMsg');return m&&!/Looking at what is saved/.test(m.textContent)},null,{timeout:60000});
const digest=(pg,what)=>within(pg.evaluate(BACKUP_DIGEST),45000,'reading back what is stored ('+what+')');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const lsSame=(before,after)=>Object.keys(before.ls).every(k=>NOT_COPIED.includes(k)?!(k in after.ls):after.ls[k]===before.ls[k]);
const dbSame=(a,b,names)=>names.every(n=>b.idb[n]&&same(b.idb[n],a.idb[n]));
const DBS=['notile-suite','traycard','smilecard'];
async function step(name,fn){try{await fn()}catch(e){ok(false,name+': '+String(e.message).split('\n')[0])}}
(async()=>{
  // 0. can an ordinary (persistent) WebKit window keep a Blob in IndexedDB?
  const probe=await device(WK);
  const canBlob=await within(probe.evaluate(()=>new Promise(res=>{const q=indexedDB.open('probe',1);q.onupgradeneeded=()=>q.result.createObjectStore('s');q.onerror=()=>res('open failed');
    q.onsuccess=()=>{const t=q.result.transaction('s','readwrite');t.objectStore('s').put(new Blob([new Uint8Array(2000)],{type:'image/jpeg'}),'b');t.oncomplete=()=>res('yes');t.onabort=()=>res('no: '+(t.error&&t.error.message))}})),20000,'blob probe');
  console.log('WebKit persistent profile can keep a Blob in IndexedDB:',canBlob,'| UA',await probe.evaluate(()=>navigator.userAgent));await probe.ctx.close();
  const blobs=canBlob==='yes';
  // A. made in Chromium, with photos and files
  const c1=await device(pw.chromium);await c1.evaluate(BACKUP_SEED);await c1.reload();await c1.waitForSelector('#saveBox:not([hidden])');const dC=await digest(c1,'chromium');
  const F1=await save(c1),F2=await save(c1,'correct horse battery');console.log('chromium backups',F1.size,F2.size);
  // B. restored in WebKit
  await step('B1',async()=>{let w1=await device(WK);await scanned(w1);ok(/Nothing is saved on this device yet/.test(await w1.innerText('#scanMsg')),'webkit: empty device message');
    ok(same(await w1.evaluate(()=>indexedDB.databases()),[]),'webkit: looking at an empty device creates no databases');
    let r=await restore(w1,F1.path);console.log('   webkit restore of a chromium backup says:',r.text.slice(0,300));w1=await reopen(w1);const dW=await digest(w1,'webkit after restoring a chromium backup');
    ok(lsSame(dC,dW),'webkit: every setting from the chromium backup is restored, and nothing that should not be');
    ok(dW.idb.traycard&&same(dW.idb.traycard.stores,dC.idb.traycard.stores),'webkit: a database of scans (ArrayBuffers) from chromium is restored exactly');
    if(blobs)ok(/\bok\b/.test(r.cls)&&dbSame(dC,dW,DBS),'webkit: photos and files (Blobs) from a chromium backup are restored exactly, read back after the browser was closed and reopened');
    await w1.ctx.close()});
  await step('B2',async()=>{let w2=await device(WK);let r=await restore(w2,F2.path,'not the passphrase');ok(/does not open this backup/.test(r.text)&&Object.keys((await digest(w2,'wrong pass')).ls).length===0,'webkit: wrong passphrase refused, nothing restored');
    await w2.fill('#rp','correct horse battery');await w2.click('#restBtn');await w2.click('#restBtn');await w2.waitForFunction(()=>/Restored/.test(document.getElementById('restMsg').textContent),null,{timeout:60000});
    w2=await reopen(w2);const dW=await digest(w2,'webkit after a locked chromium backup');ok(lsSame(dC,dW)&&same(dW.idb.traycard.stores,dC.idb.traycard.stores)&&(!blobs||dbSame(dC,dW,DBS)),'webkit: a locked chromium backup opens with its passphrase and restores the same data');await w2.ctx.close()});
  // C. made in WebKit, restored in WebKit;  D. restored in Chromium
  await step('C',async()=>{const w3=await device(WK);
    if(blobs)await w3.evaluate(BACKUP_SEED);else await w3.evaluate(new Function('return '+BACKUP_SEED.toString().replace("blob:new Blob([bytes(120000,7)],{type:'application/zip'})","blob:bytes(120000,7).buffer").replace("photo:new Blob([bytes(30000,9)],{type:'image/jpeg'})","photo:bytes(30000,9).buffer"))());
    await w3.reload();await w3.waitForSelector('#saveBox:not([hidden])');const d3=await digest(w3,'webkit seeded');
    console.log('   webkit rows:',await w3.$$eval('#appList .item',a=>a.map(x=>x.querySelector('b').textContent+' '+x.querySelector('.sz').textContent).join(', ')));
    const F3=await save(w3),F4=await save(w3,'another long passphrase');console.log('webkit backups',F3.name,F3.size,F4.size);
    ok(/^Notile-backup-\d{4}-\d\d-\d\d\.notilebackup$/.test(F3.name),'webkit: the backup downloads under its own name ('+F3.name+')');
    const raw=fs.readFileSync(F4.path).toString('latin1');ok(!raw.includes('Rubber dam')&&!raw.includes('upper.stl'),'webkit: a locked backup cannot be read without the passphrase');await w3.ctx.close();
    let w4=await device(WK);let r=await restore(w4,F3.path);w4=await reopen(w4);const d4=await digest(w4,'webkit to webkit');console.log('   webkit to webkit:',r.text.slice(0,200));
    ok(/\bok\b/.test(r.cls)&&lsSame(d3,d4)&&dbSame(d3,d4,DBS),'webkit: a webkit backup restores in webkit exactly'+(blobs?' (photos and files included)':' (dates, typed arrays, Map, Set, scans)'));await w4.ctx.close();
    let w5=await device(WK);r=await restore(w5,F4.path,'another long passphrase');w5=await reopen(w5);const d5=await digest(w5,'webkit locked');
    ok(/\bok\b/.test(r.cls)&&lsSame(d3,d5)&&dbSame(d3,d5,DBS),'webkit: a locked webkit backup restores in webkit exactly');await w5.ctx.close();
    let c2=await device(pw.chromium);r=await restore(c2,F3.path);c2=await reopen(c2);const dc2=await digest(c2,'chromium from webkit');
    ok(/\bok\b/.test(r.cls)&&lsSame(d3,dc2)&&dbSame(d3,dc2,DBS),'chromium: a webkit backup restores in chromium exactly');await c2.ctx.close()});
  // E. Photo Card itself in an ordinary WebKit window: photos chosen as files and photos inside a ZIP; then through a backup into another
  await step('E',async()=>{if(!blobs){console.log('   (Photo Card through a backup skipped: this WebKit cannot keep Blobs)');return}
    const sha=b=>require('crypto').createHash('sha256').update(b).digest('hex').slice(0,16);
    const origs=pg=>pg.evaluate(async()=>{const hex=async buf=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',buf))].slice(0,8).map(b=>b.toString(16).padStart(2,'0')).join('');
      const db=await new Promise((res,rej)=>{const q=indexedDB.open('notile-photo-card');q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)});const out={};
      for(const st of ['orig','disp','thumb']){const os=db.transaction(st).objectStore(st),qk=os.getAllKeys(),qv=os.getAll();const keys=await new Promise(r=>{qk.onsuccess=()=>r(qk.result)}),vals=await new Promise(r=>{qv.onsuccess=()=>r(qv.result)});
        out[st]=[];for(let i=0;i<keys.length;i++){const buf=await vals[i].arrayBuffer();out[st].push({says:vals[i].size,bytes:buf.byteLength,sha:await hex(buf),jpeg:new Uint8Array(buf)[0]===0xFF&&new Uint8Array(buf)[1]===0xD8})}}
      db.close();return out});
    let p1=await device(WK,'/photo-card/');
    const jpgs=await p1.evaluate(async()=>{const out=[];for(const col of ['#c88','#8c8','#88c','#cc8']){const c=document.createElement('canvas');c.width=900;c.height=600;const x=c.getContext('2d');x.fillStyle=col;x.fillRect(0,0,900,600);x.fillStyle='#fff';x.fillRect(100,100,300+out.length*40,200);
      const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.9)),u=new Uint8Array(await b.arrayBuffer());let s='';for(let i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);out.push(btoa(s))}return out});
    const bufs=jpgs.map(j=>Buffer.from(j,'base64'));
    // two as plain files, two inside a ZIP with no compression (as photo downloads usually are)
    const zipB64=await p1.evaluate(async list=>{const files=list.map((b,i)=>{const bin=atob(b),u=new Uint8Array(bin.length);for(let k=0;k<bin.length;k++)u[k]=bin.charCodeAt(k);return {path:'Photos/ZIP_'+i+'.JPG',blob:new Blob([u],{type:'image/jpeg'})}});
      const z=await photoCard.makeZip(files),u=new Uint8Array(await z.arrayBuffer());let s='';for(let i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);return btoa(s)},jpgs.slice(2));
    await p1.setInputFiles('#fileIn',[{name:'IMG_0.JPG',mimeType:'image/jpeg',buffer:bufs[0]},{name:'IMG_1.JPG',mimeType:'image/jpeg',buffer:bufs[1]},{name:'photos.zip',mimeType:'application/zip',buffer:Buffer.from(zipB64,'base64')}]);
    await p1.waitForSelector('#impReview:not([hidden])',{timeout:20000});await p1.click('#impSave');await p1.waitForFunction(()=>!document.getElementById('dImp').open,null,{timeout:20000});
    ok((await p1.evaluate(()=>photoCard.photos().length))===4,'webkit (ordinary window): Photo Card saves photos chosen as files and from a ZIP');
    p1=await reopen(p1,'/photo-card/');const o1=await origs(p1),want=bufs.map(sha).sort();
    ok(o1.orig.length===4&&same(o1.orig.map(x=>x.sha).sort(),want)&&o1.orig.every(x=>x.says===x.bytes),'webkit: each stored original is exactly the photo that was imported, files and ZIP alike, after reopening: '+JSON.stringify(o1.orig.map(x=>[x.says,x.bytes,x.jpeg])));
    ok(o1.thumb.every(x=>x.jpeg&&x.says===x.bytes)&&o1.disp.every(x=>x.jpeg&&x.says===x.bytes),'webkit: stored thumbnails and screen copies read back as pictures');
    await p1.goto(BASE+'/backup/');await p1.waitForSelector('#saveBox:not([hidden])');const dP=await digest(p1,'photo card device');const F5=await save(p1);await p1.ctx.close();
    let p2=await device(WK);const r=await restore(p2,F5.path);p2=await reopen(p2,'/photo-card/');const dQ=await digest(p2,'photo card restored');const o2=await origs(p2);
    ok(/\bok\b/.test(r.cls)&&['cases','photos','orig','disp','thumb'].every(st=>same(dQ.idb['notile-photo-card'].stores[st],dP.idb['notile-photo-card'].stores[st])),'webkit: a Photo Card library comes back from a backup exactly, read after reopening');
    ok(same(o2.orig.map(x=>x.sha).sort(),want)&&o2.thumb.every(x=>x.jpeg&&x.says===x.bytes),'webkit: restored originals are the imported photos and restored thumbnails are pictures: '+JSON.stringify(o2.thumb.map(x=>[x.says,x.bytes,x.jpeg])));
    await p2.click('[data-case]');await p2.waitForFunction(()=>{const im=[...document.querySelectorAll('#photoGroups .ph img')];return im.length===4&&im.every(i=>i.naturalWidth>0)},null,{timeout:10000});ok(true,'webkit: Photo Card shows all the restored photos');await p2.ctx.close()});
  // F. a private-style window (no Blobs): what the user is told, and whether anything is left stuck
  await step('F',async()=>{const br=await WK.launch(),ctx=await br.newContext({acceptDownloads:true});const pv=wire(await ctx.newPage());await pv.goto(BASE+'/backup/');await pv.waitForTimeout(700);
    const r=await restore(pv,F1.path);console.log('   private-style window says:',r.text.slice(0,400));
    if(!STANDIN)ok(/cannot keep photos and files/.test(r.text)&&/Restored: .*Notile.*Tray Card/.test(r.text),'webkit private-style window: apps holding photos are reported in plain words; the rest are restored');
    const st=await within(pv.evaluate(async()=>{const out=[];const t=(p,ms)=>Promise.race([p,new Promise(r=>setTimeout(()=>r('TIMED OUT'),ms))]);
      const names=(await indexedDB.databases()).map(d=>d.name+' v'+d.version);out.push('databases: '+names.join(', '));
      for(const n of ['traycard','smilecard','notile-suite']){out.push(n+' open: '+await t(new Promise(res=>{const q=indexedDB.open(n);q.onsuccess=()=>{const s=[...q.result.objectStoreNames].join('/');q.result.close();res('ok ['+s+']')};q.onerror=()=>res('error '+(q.error&&q.error.message));q.onblocked=()=>res('blocked');q.onupgradeneeded=()=>{}}),8000))}
      return out}),60000,'private-window state').catch(e=>[e.message]);console.log('   private-style window afterwards: '+st.join(' | '));await br.close()});
  const errs=all.flatMap(p=>p.errs);ok(errs.length===0,'no page errors '+errs.slice(0,4).join(' | '));
  console.log(fails?fails+' FAILED':'ALL PASSED');process.exit(fails?1:0)})().catch(e=>{console.log('SCRIPT FAILED',e.stack||e.message);process.exit(1)});
