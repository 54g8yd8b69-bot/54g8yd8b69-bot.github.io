/* Notile service worker: network first, so updates show straight away; the last good copy is used when offline. */
const CACHE='notile-v155'; // only old notile-vN caches are cleared on update; other caches (Dictate's speech model) are left alone
const PRECACHE=['/','/notile/','/notile/chart/','/dictate/','/snip-card/','/task-card/','/backup/','/photo-card/','/photo-card/vendor/jsQR-1.4.0.js','/photo-card/vendor/qrcode-generator-1.4.4.js','/set-app/','/set-app/list.html','/chrome-card/','/ortho-card/','/dentalaudit/','/smile-card/','/visual-consent/','/story-card/','/wax-card/','/tray-card/','/scan-card/','/scan-card/model/','/scan-card/analysis/','/scan-card/splint/','/scan-card/compare/','/scan-card/prep/','/scan-card/survey/','/scan-card/shell/','/scan-card/articulator/','/scan-card/obturator/','/scan-card/cbct/','/trauma-card/','/hypodontia-card/','/hypodontia-card/space/','/hypodontia-card/ortho/','/letter-card/','/implantref/','/guide-card/','/implantref/data/catalogue-data.js','/implantref/data/evidence-data.js','/implantref/data/gtin-data.js','/implantref/data/supplement-data.js','/implantref/data/pictures-data.js','/implantref/src/scan.js','/implantref/src/vendor/zxing-0.21.3.min.js',
  '/fonts/fonts.css','/set-app/vendor/qrcode-generator-1.4.4.js','/manifest.webmanifest','/icons/icon-192.png'];
const ok=r=>r&&r.ok&&r.type==='basic'&&!r.redirected;
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>Promise.allSettled(PRECACHE.map(u=>fetch(u,{cache:'no-cache',credentials:'same-origin'}).then(r=>ok(r)?c.put(u,r):null)))))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>/^notile-v\d+$/.test(k)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const req=e.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/cdn-cgi/'))return;
  // Dictate's speech engine and model (~100 MB) are cached by the engine itself; don't keep a second copy here
  if(url.pathname.startsWith('/notile/models/')||url.pathname.startsWith('/notile/vendor/'))return;
  // the CBCT tab's tooth model (~76 MB: the engine's .wasm and the weights in .bin parts) is kept by its own worker in the 'toothseg-v1' cache; its small files (worker.js, manifest.json) are cached here as usual
  if(url.pathname.startsWith('/scan-card/cbct/toothseg/')&&/\.(bin|wasm)$/.test(url.pathname))return;
  const key=url.origin+url.pathname;
  // Visual Consent's files under assets/ carry a hash of their contents in their names, so a stored copy is never out of date: use it without asking the network (the page itself is still revalidated, and names the files it needs)
  if(url.pathname.startsWith('/visual-consent/assets/')){e.respondWith(caches.match(key).then(m=>m||fetch(req).then(r=>{if(ok(r)){const copy=r.clone();caches.open(CACHE).then(c=>c.put(key,copy))}return r})));return}
  // pages: always revalidate; if the login has expired (redirect or 401/403) hand the original request to the browser so it reaches the sign-in page
  const net=req.mode==='navigate'?fetch(key,{cache:'no-cache',credentials:'same-origin',redirect:'manual',headers:{Accept:'text/html'}}).then(r=>r.type==='opaqueredirect'||r.status===401||r.status===403?fetch(req):r):fetch(new Request(req,{cache:'no-cache'}));
  e.respondWith(net.then(r=>{if(ok(r)){const copy=r.clone();caches.open(CACHE).then(c=>c.put(key,copy))}return r})
    .catch(()=>caches.match(key).then(m=>m||(req.mode==='navigate'?caches.match(url.origin+'/'):undefined)).then(m=>m||Response.error())))});
// Task Card reminders and morning summary (web push from the Task Card API): show them, and open Task Card when tapped
self.addEventListener('push',e=>{let m={};try{m=e.data?e.data.json():{}}catch(x){m={title:'Task Card',body:e.data?e.data.text():''}}
  e.waitUntil(self.registration.showNotification(m.title||'Task Card',{body:m.body||'',tag:m.tag||undefined,icon:'/icons/icon-192.png',badge:'/icons/icon-192.png',data:{url:m.url||'/task-card/'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const url=new URL((e.notification.data&&e.notification.data.url)||'/task-card/',self.location.origin).href;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{for(const c of cs){if(c.url.startsWith(self.location.origin+'/task-card/')&&'focus' in c)return c.navigate(url).then(w=>(w||c).focus()).catch(()=>c.focus())}return self.clients.openWindow(url)}))});
