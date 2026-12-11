/* Story Card: bookshelf, reader, page turning, read-aloud and the grown-ups sheet. Nothing is stored. */
(function(){
'use strict';
const $=s=>document.querySelector(s),el=(t,c,h)=>{const e=document.createElement(t);if(c)e.className=c;if(h!==undefined)e.textContent=h;return e};
const books=SC.books,byId=Object.fromEntries(books.map(b=>[b.id,b]));
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const st={book:null,pages:[],i:0,t0:0,fixed:null,speak:false,opts:{},raf:0,turning:false};
books.forEach(b=>(b.options||[]).forEach(o=>st.opts[b.id+'.'+o.key]=o.on));

/* ask for 3D quietly first, so a computer without it gets the words and a note instead of console errors */
let stage=null;
const can3D=(()=>{try{const c=document.createElement('canvas');return !!(c.getContext('webgl2')||c.getContext('webgl'))}catch(e){return false}})();
if(can3D){try{stage=new SC.Stage($('#gl'));stage.opt=key=>!!(st.book&&st.opts[st.book.id+'.'+key])}catch(e){stage=null}}
if(!stage){$('#gl').hidden=true;$('#nogl').hidden=false;$('#again').hidden=true}

/* ---------- bookshelf ---------- */
/* two shelves: storybooks for under 9s, and plainer guides to the same procedures for ages 9 to 12 */
const shelf=$('#books'),coverUrl={},bandOf=b=>b.band||'young',footYoung=$('#shelfFoot').textContent;let band='young';
function buildShelf(){shelf.textContent='';const older=band==='older';$('#shelf').classList.toggle('older',older);$('#bandYoung').setAttribute('aria-pressed',!older);$('#bandOlder').setAttribute('aria-pressed',older);
  $('#shelfLead').textContent=older?'What actually happens, step by step. Pick a guide.':'Tooth stories for brave little patients. Pick a book and read it together.';
  $('#shelfFoot').textContent=older?'For parents and carers: each guide explains one procedure in plain language for children of about 9 to 12. It is general information, not a treatment plan, and your dental team will explain what is right for your child. Nothing you do here is saved or sent anywhere.':footYoung;
  books.filter(b=>bandOf(b)===band).forEach(b=>{const btn=el('button','book');btn.type='button';btn.dataset.id=b.id;btn.style.setProperty('--c1',b.c1);btn.style.setProperty('--c2',b.c2);
    const cover=el('span','cover'+(older?' guide':''));cover.appendChild(el('span','sunburst'));let pic;if(coverUrl[b.kind]){pic=new Image();pic.alt='';pic.src=coverUrl[b.kind]}else{pic=el('span','emoji',b.emoji);pic.dataset.kind=b.kind;pic.setAttribute('aria-hidden','true')}cover.appendChild(pic);cover.appendChild(el('b','',b.title));
    btn.appendChild(cover);btn.appendChild(el('span','plank'));if(!older)btn.appendChild(el('small','',b.tag||b.proc));btn.setAttribute('aria-label',b.title+(older?'. A guide to ':'. A story about ')+b.proc.toLowerCase()+'.');btn.addEventListener('click',()=>{location.hash=b.id});shelf.appendChild(btn)})}
function setBand(x){if(x!==band){band=x;buildShelf()}}
buildShelf();
$('#bandYoung').addEventListener('click',()=>{location.hash='shelf'});$('#bandOlder').addEventListener('click',()=>{location.hash='older'});
/* cover pictures are drawn from the 3D characters, one per frame so the shelf appears straight away */
const kinds=[...new Set(books.map(b=>b.kind))];
function drawCovers(i){if(!stage||i>=kinds.length){if(stage&&st.book)fit();return}if(st.book){setTimeout(()=>drawCovers(i),400);return}
  try{const k=kinds[i];coverUrl[k]=stage.cover(k,420);shelf.querySelectorAll('.emoji').forEach(e=>{if(e.dataset.kind===k){const img=new Image();img.alt='';img.src=coverUrl[k];e.replaceWith(img)}})}catch(e){return}
  requestAnimationFrame(()=>drawCovers(i+1))}
requestAnimationFrame(()=>drawCovers(0));
if(/(^|\.)notile\.co\.uk$|^localhost$|^127\./.test(location.hostname))$('#homelink').hidden=false;

/* ---------- reader ---------- */
const reader=$('#reader'),scene=$('#scene'),spread=$('#spread'),desk=$('#desk');
const pagesFor=b=>b.pages.filter(p=>!p.opt||st.opts[b.id+'.'+p.opt]);
const fmt=t=>t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/\*([^*]+)\*/g,'<b class="sfx">$1</b>');
function fit(){if(!st.book)return;const w=desk.clientWidth,h=desk.clientHeight,stacked=w<760||w<h*1.02;reader.classList.toggle('stacked',stacked);let W,side;
  if(stacked){W=Math.max(220,Math.min(w-34,620));side=W*.8;spread.style.width=W+'px';spread.style.height='auto';spread.style.setProperty('--u',(W/46)+'px')}
  else{W=Math.min(w-24-2*82,(h-34)*1.62,1320);const H=W/1.62;side=Math.min(W*.5*.8,H*.74);spread.style.width=W+'px';spread.style.height=H+'px';spread.style.setProperty('--u',(W/100)+'px')}
  spread.style.setProperty('--side',Math.round(side)+'px');if(stage){const u=parseFloat(getComputedStyle(spread).getPropertyValue('--u'))||10,inner=Math.max(60,Math.round(side-2*u*(scene.classList.contains('lens')?1.7:.9)));stage.size(inner,inner,Math.min(window.devicePixelRatio||1,2))}}
function show(){const b=st.book,p=st.pages[st.i],n=st.pages.length;
  scene.dataset.bg=p.bg;scene.classList.toggle('lens',!!p.lens);fit();
  const older=bandOf(b)==='older',s=$('#story'),ph=$('#ph'),note=p.ask||p.tip;ph.hidden=!p.h;ph.textContent=p.h||'';s.innerHTML=fmt(p.text);s.classList.toggle('first',st.i===0&&!older);
  $('#ask').hidden=!note;$('#askLabel').textContent=p.tip?'Good to know: ':'';$('#askText').textContent=note||'';$('#end').hidden=!p.end;$('#sticker').hidden=older;$('#qs').hidden=!older;
  if(p.end){if(older){const u=$('#qsList');u.textContent='';(b.qs||[]).forEach(q=>u.appendChild(el('li','',q)))}else $('#stickerText').textContent='Brave like '+b.name+'!'}
  $('#pno').textContent=(st.i+1)+' of '+n;$('#prev').disabled=st.i===0;$('#next').disabled=st.i===n-1;
  [...$('#dots').children].forEach((d,k)=>d.setAttribute('aria-current',k===st.i?'true':'false'));
  if(!stage)$('#nogl').innerHTML='<b>'+b.emoji+'</b><span>The moving pictures need 3D graphics, which this computer has switched off. The story still works.</span>';
  play();say(speech(p))}
const speech=p=>(p.h?p.h+'. ':'')+p.text+(p.ask?' '+p.ask:'')+(p.tip?' Good to know: '+p.tip:'');
function play(){st.t0=performance.now();st.fixed=reduced?7:null;if(stage)stage.boopAt=-9}
function go(i,quick){if(!st.book||st.turning)return;i=Math.max(0,Math.min(st.pages.length-1,i));if(i===st.i)return;const dir=i>st.i?'next':'prev';
  if(quick||reduced||reader.classList.contains('stacked')){st.i=i;show();return}
  st.turning=true;const leaf=$('#leaf');leaf.className='leaf '+dir;scene.classList.add('fade');
  setTimeout(()=>{st.i=i;show();scene.classList.remove('fade')},240);setTimeout(()=>{leaf.className='leaf';st.turning=false},510)}
function open(id){const b=byId[id];if(!b)return close();st.book=b;st.pages=pagesFor(b);st.i=0;setBand(bandOf(b));const older=band==='older';if(stage){stage.kind=b.kind;stage.plain=older}
  reader.classList.toggle('older',older);$('#grownLbl').textContent=older?'For parents':'For grown-ups';$('#another').textContent=older?'Choose another guide':'Choose another story';
  reader.style.setProperty('--c1',b.c1);reader.style.setProperty('--c2',b.c2);$('#bookTitle').textContent=b.title;
  const dots=$('#dots');dots.textContent='';st.pages.forEach((p,k)=>{const d=el('button');d.type='button';d.setAttribute('aria-label','Page '+(k+1));d.addEventListener('click',()=>go(k));dots.appendChild(d)});
  $('#shelf').hidden=true;reader.hidden=false;show();if(!st.raf)st.raf=requestAnimationFrame(frame)}
function close(){st.book=null;hush();reader.hidden=true;$('#shelf').hidden=false;if(st.raf){cancelAnimationFrame(st.raf);st.raf=0}}
function frame(now){st.raf=requestAnimationFrame(frame);if(!stage||!st.book||document.hidden)return;const p=st.pages[st.i];stage.draw(p,st.fixed!==null?st.fixed:(now-st.t0)/1000)}
function route(){const id=location.hash.slice(1);if(byId[id]){if(!st.book||st.book.id!==id)open(id)}else{if(st.book)close();if(id==='older')setBand('older');else if(id==='shelf')setBand('young')}}
const home=()=>{location.hash=band==='older'?'older':'shelf'};
addEventListener('hashchange',route);

/* ---------- controls ---------- */
$('#next').addEventListener('click',()=>go(st.i+1));$('#prev').addEventListener('click',()=>go(st.i-1));
$('#toShelf').addEventListener('click',home);$('#another').addEventListener('click',home);
$('#readAgain').addEventListener('click',()=>go(0));
$('#again').addEventListener('click',()=>{st.t0=performance.now();st.fixed=null;if(stage)stage.boopAt=-9});
$('#gl').addEventListener('pointerdown',()=>{if(stage&&st.fixed===null)stage.boopAt=(performance.now()-st.t0)/1000});
addEventListener('keydown',e=>{if(!st.book||$('#grown').open)return;if(e.target.closest&&e.target.closest('button,input,a')&&(e.key===' '||e.key==='Enter'))return;
  if(e.key==='ArrowRight'||e.key==='PageDown'||e.key===' '){e.preventDefault();go(st.i+1)}else if(e.key==='ArrowLeft'||e.key==='PageUp'){e.preventDefault();go(st.i-1)}else if(e.key==='Home')go(0);else if(e.key==='End')go(st.pages.length-1)});
let sx=null;spread.addEventListener('pointerdown',e=>{sx=e.clientX});spread.addEventListener('pointerup',e=>{if(sx===null)return;const d=e.clientX-sx;sx=null;if(Math.abs(d)>70)go(st.i+(d<0?1:-1))});
addEventListener('resize',fit);if(window.ResizeObserver)new ResizeObserver(fit).observe(desk);
$('#fsBtn').addEventListener('click',()=>{try{if(document.fullscreenElement)document.exitFullscreen();else{const r=document.documentElement.requestFullscreen();if(r&&r.catch)r.catch(()=>{})}}catch(e){}});
if(!document.documentElement.requestFullscreen)$('#fsBtn').hidden=true;

/* ---------- read aloud ---------- */
const canSpeak='speechSynthesis' in window&&'SpeechSynthesisUtterance' in window;if(!canSpeak)$('#speakBtn').hidden=true;
function hush(){try{if(canSpeak)speechSynthesis.cancel()}catch(e){}}
function say(text){hush();if(!st.speak||!canSpeak)return;try{const u=new SpeechSynthesisUtterance(text.replace(/\*/g,''));u.lang='en-GB';u.rate=.88;u.pitch=1.08;const v=speechSynthesis.getVoices().find(v=>/^en[-_]GB/i.test(v.lang));if(v)u.voice=v;speechSynthesis.speak(u)}catch(e){}}
$('#speakBtn').addEventListener('click',()=>{st.speak=!st.speak;$('#speakBtn').setAttribute('aria-pressed',st.speak);if(st.speak)say(speech(st.pages[st.i]));else hush()});

/* ---------- grown-ups ---------- */
const dlg=$('#grown');
function noteLine(b){return b.proc+' explained to the child and accompanying adult using an animated '+(bandOf(b)==='older'?'step-by-step guide':'picture story')+' (Story Card: '+b.title+').'}
$('#grownBtn').addEventListener('click',()=>{const b=st.book;if(!b)return;$('#gTitle').textContent=(bandOf(b)==='older'?'For parents and carers: ':'For grown-ups: ')+b.proc.toLowerCase();
  const fill=(id,items)=>{const u=$(id);u.textContent='';items.forEach(t=>u.appendChild(el('li','',t)))};fill('#gWhat',b.grown.what);fill('#gAfter',b.grown.after);
  const box=$('#gOpts');box.textContent='';$('#gOptsBox').hidden=!(b.options&&b.options.length);(b.options||[]).forEach(o=>{const l=el('label'),c=el('input');c.type='checkbox';c.id='opt-'+b.id+'-'+o.key;c.checked=!!st.opts[b.id+'.'+o.key];
    c.addEventListener('change',()=>{st.opts[b.id+'.'+o.key]=c.checked;const cur=st.pages[st.i];st.pages=pagesFor(b);let k=st.pages.indexOf(cur);if(k<0)k=Math.min(st.i,st.pages.length-1);st.i=k;
      const dots=$('#dots');dots.textContent='';st.pages.forEach((p,n)=>{const d=el('button');d.type='button';d.setAttribute('aria-label','Page '+(n+1));d.addEventListener('click',()=>go(n));dots.appendChild(d)});show()});
    l.appendChild(c);l.appendChild(el('span','',o.label));box.appendChild(l)});
  $('#gLine').textContent=noteLine(b);$('#gCopied').textContent='';hush();if(dlg.showModal)dlg.showModal();else dlg.setAttribute('open','')});
$('#gCopy').addEventListener('click',()=>{const t=$('#gLine').textContent,ok=()=>{$('#gCopied').textContent='Copied'},no=()=>{const r=document.createRange();r.selectNodeContents($('#gLine'));const s=getSelection();s.removeAllRanges();s.addRange(r);$('#gCopied').textContent='Selected. Press Ctrl+C to copy.'};
  try{navigator.clipboard.writeText(t).then(ok,no)}catch(e){no()}});

/* for tests: open a book, jump to a page and draw one still frame */
window.storyCard={books,state:st,open:id=>{location.hash=id;open(id)},go:i=>go(i,true),still:t=>{if(st.raf){cancelAnimationFrame(st.raf);st.raf=0}st.fixed=t;if(stage)stage.draw(st.pages[st.i],t)},has3D:!!stage};
route();
})();
