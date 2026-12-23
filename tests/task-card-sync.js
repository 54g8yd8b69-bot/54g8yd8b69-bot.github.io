// Task Card categories, reminders and sync with the Task Card API. The API is stood in by a route that uses the
// API's own merge (workers/task-card-api/src/core.js), so the page and the server are tested against the same rules.
// Run: BASE=http://localhost:8765 node tests/task-card-sync.js
const path=require('path');
const {page,expect,test,noErrors,run,BASE}=require('./harness');
const API='https://task-card-api.test.workers.dev',TOKEN='t'.repeat(32);
const code=Buffer.from(JSON.stringify({u:API,t:TOKEN})).toString('base64url');

async function fakeServer(pg,seed){
  const core=await import(path.join(__dirname,'..','workers','task-card-api','src','core.js'));
  const srv={state:core.norm(seed||{}),calls:[]};
  await pg.context().route(API+'/**',async route=>{const req=route.request(),u=new URL(req.url());srv.calls.push(req.method()+' '+u.pathname);
    const h={'Access-Control-Allow-Origin':BASE,'Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS','Content-Type':'application/json'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:h});
    if(req.headers().authorization!=='Bearer '+TOKEN)return route.fulfill({status:401,headers:h,body:'{}'});
    if(u.pathname==='/sync'){srv.state=core.merge(srv.state,JSON.parse(req.postData()).data);return route.fulfill({status:200,headers:h,body:JSON.stringify({data:srv.state})})}
    if(u.pathname==='/test-push')return route.fulfill({status:200,headers:h,body:JSON.stringify({sent:0,devices:0})});
    route.fulfill({status:404,headers:h,body:'{}'})});
  return {srv,core};
}

run({name:'Task Card sync, categories and reminders',fn:async()=>{
  await test('to-dos are grouped by category, filtered, and keep a reminder; unconnected it says this device only',async()=>{
    const pg=await page('/task-card/');
    expect(await pg.innerText('#privText')==='Only on this device','badge should say this device only when not connected');
    await pg.click('[data-tab="misc"]');
    await pg.selectOption('#miscCat','Teaching');await pg.fill('#miscText','Mark 4th-year logbooks');await pg.press('#miscText','Enter');
    await pg.selectOption('#miscCat','Personal');await pg.fill('#miscText','Book dentist');await pg.press('#miscText','Enter');
    let d=await pg.evaluate(()=>taskCard.data());expect(d.misc.map(m=>m.cat).join()==='Teaching,Personal','categories not saved: '+JSON.stringify(d.misc));
    const heads=await pg.$$eval("#miscList .cgroup h3",a=>a.map(x=>x.textContent.replace(/\s+/g," ")));expect(heads.join('|')==='Teaching 1|Personal 1','group headers: '+heads.join('|'));
    await pg.click('[data-cf="Teaching"]');expect(/Mark 4th-year/.test(await pg.innerText('#miscList'))&&!/Book dentist/.test(await pg.innerText('#miscList')),'category filter wrong');
    expect(await pg.inputValue('#miscCat')==='Teaching','add box should follow the filter');
    await pg.click('[data-medit]');await pg.selectOption('#mCat','Clinical admin');await pg.fill('#mRem','2026-12-18T16:00');await pg.click('#mSave');
    d=await pg.evaluate(()=>taskCard.data());const m=d.misc.find(x=>x.text.startsWith('Mark'));expect(m.cat==='Clinical admin'&&m.remind==='2026-12-18T16:00','edit not saved: '+JSON.stringify(m));
    await pg.click('[data-cf=""]');expect(/⏰ Fri,? 18 Dec 16:00/.test(await pg.innerText('#miscList')),'reminder badge missing');
    await pg.click('[data-tab="dash"]');expect(/Clinical admin/.test(await pg.innerText('#dashMisc')),'dashboard should show the category');
    expect(d.misc.every(x=>x.updated>0),'items should be stamped when saved');
    await pg.click('#setBtn');expect(/Not connected/.test(await pg.innerText('#syncState'))&&await pg.isVisible('#connCode'),'settings should offer the connect code');await noErrors(pg)});

  await test('connecting merges both ways, shows dictated tasks, and deletions reach the server',async()=>{
    const ctxPage=await page('/task-card/');
    const now=Date.now();
    const {srv}=await fakeServer(ctxPage,{misc:[{id:'v1',text:'Email lab about UL6 crown',cat:'Clinical admin',src:'voice',created:now,updated:now}],
      letters:[{id:'v2',date:'2026-12-14',clinic:'Consultant A Treatment',type:'Clinic letter to GDP',ref:'JS',due:'2026-12-21',src:'voice',created:now,updated:now}]});
    await ctxPage.click('[data-tab="misc"]');await ctxPage.fill('#miscText','Local only task');await ctxPage.press('#miscText','Enter');
    await ctxPage.goto(BASE+'/task-card/#connect='+code);await ctxPage.click('#cdYes');await ctxPage.waitForFunction(()=>taskCard.data().misc.some(m=>m.id==='v1'),null,{timeout:5000});
    expect(!/connect=/.test(ctxPage.url()),'connect code should be removed from the address bar');
    expect(await ctxPage.innerText('#privText')==='Synced','badge should say Synced');
    const d=await ctxPage.evaluate(()=>taskCard.data());expect(d.letters.some(l=>l.id==='v2'),'dictated letter not pulled in');
    expect(srv.state.misc.some(m=>m.text==='Local only task'),'local to-do not sent to the server');
    // delete the dictated to-do here; the server must drop it too
    await ctxPage.click('[data-tab="misc"]');await ctxPage.click('[data-medit="v1"]');await ctxPage.click('#mDel');
    await ctxPage.waitForTimeout(1200);expect(!srv.state.misc.some(m=>m.id==='v1')&&srv.state.del.v1,'deletion did not reach the server: '+JSON.stringify(srv.state.misc.map(m=>m.id)));
    // a new dictation arriving on the server shows up on the next sync (e.g. when the app comes back to the front)
    srv.state.misc.push({id:'v3',text:'Sign off DOPS',cat:'Teaching',due:'',remind:'',star:false,created:Date.now(),done:0,updated:Date.now(),src:'voice'});
    await ctxPage.evaluate(()=>taskCard.sync());await ctxPage.waitForTimeout(200);
    expect((await ctxPage.evaluate(()=>taskCard.data())).misc.some(m=>m.id==='v3'),'new dictation not shown');
    expect(/Dictated: Sign off DOPS/.test(await ctxPage.innerText('#toastMsg')),'toast for new dictation missing: '+await ctxPage.innerText('#toastMsg'));
    // ticking off syncs
    await ctxPage.check('[data-mtog="v3"]');await ctxPage.waitForTimeout(1200);expect(srv.state.misc.find(m=>m.id==='v3').done>0,'tick did not sync');
    // categories edited in settings travel as settings
    await ctxPage.click('#setBtn');expect(/Connected/.test(await ctxPage.innerText('#syncState')),'settings should say connected');
    await ctxPage.fill('#cats','Teaching\nClinical admin\nResearch & audit\nHome');await ctxPage.click('#setSave2');await ctxPage.waitForTimeout(1200);
    expect(srv.state.cats.join('|')==='Teaching|Clinical admin|Research & audit|Home','categories not synced: '+srv.state.cats.join('|'));
    await ctxPage.click('#digestOff');await ctxPage.waitForTimeout(1200);expect(srv.state.digestAt==='','digest off not synced');
    await ctxPage.click('#disconnect');expect(await ctxPage.innerText('#privText')==='Only on this device','disconnect failed');
    await noErrors(ctxPage)});

  await test('a pasted connect code works too (the iPhone Home Screen app has its own storage), and a bad one is refused',async()=>{
    const pg=await page('/task-card/');await fakeServer(pg,{});
    await pg.click('#setBtn');await pg.fill('#connCode','nonsense');await pg.click('#connGo');expect(/isn’t a Task Card connect code/.test(await pg.innerText('#syncMsg')),'bad code accepted');
    await pg.fill('#connCode',code);await pg.click('#connGo');await pg.click('#cdYes');await pg.waitForTimeout(500);expect(/Connected/.test(await pg.innerText('#syncState')),'pasted code did not connect');await noErrors(pg)});

  await test('a connect link asks first, names the server, and sends nothing unless it is accepted',async()=>{
    const pg=await page('/task-card/');const {srv}=await fakeServer(pg,{});const other='https://someone-else.test.workers.dev',bad=Buffer.from(JSON.stringify({u:other,t:'z'.repeat(32)})).toString('base64url');let leaked=0;
    await pg.context().route(other+'/**',r=>{leaked++;r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':BASE,'Access-Control-Allow-Headers':'*','Content-Type':'application/json'},body:'{"data":{}}'})});
    await pg.click('[data-tab="misc"]');await pg.fill('#miscText','Private task');await pg.press('#miscText','Enter');
    const open=async c=>{await pg.goto(BASE+'/task-card/');await pg.goto(BASE+'/task-card/#connect='+c);await pg.waitForTimeout(500)};
    await open(bad);const txt=await pg.innerText('#cdlg');expect(/someone-else\.test\.workers\.dev/.test(txt)&&/1 to-do/.test(txt),'server or what would be sent not shown: '+txt);
    expect(await pg.evaluate(()=>document.activeElement.id)==='cdNo','Cancel should be the default button');expect(!/connect=/.test(pg.url()),'code left in the address bar');
    expect(leaked===0,'list sent before anyone agreed');await pg.keyboard.press('Escape');await pg.waitForTimeout(400);expect(leaked===0&&await pg.innerText('#privText')==='Only on this device','dismissing the question still connected');
    await open(code);await pg.click('#cdYes');await pg.waitForTimeout(500);expect(await pg.innerText('#privText')==='Synced'&&srv.state.misc.length===1,'accepting did not connect');
    await open(bad);expect(/replace.*task-card-api\.test\.workers\.dev/is.test(await pg.innerText('#cdlg')),'should say which server it would replace');await pg.click('#cdNo');await pg.evaluate(()=>taskCard.sync());await pg.waitForTimeout(300);
    expect(leaked===0&&await pg.innerText('#privText')==='Synced','cancelling should keep the old server');
    const n=srv.calls.length;await open(code);expect(!(await pg.isVisible('#cdlg')),'opening your own link again should not ask');expect(srv.calls.length>=n,'');await noErrors(pg)});

  await test('a device with no clinics yet picks up the rota from the server and never clears it',async()=>{
    const pg=await page('/task-card/');const {srv}=await fakeServer(pg,{rota:{1:['Consultant A Treatment']}});
    expect(await pg.evaluate(()=>Object.keys(taskCard.data().rota).length)===0,'a new device should start with no clinics');expect(/Settings/.test(await pg.innerText('#week')),'an empty rota should say where to add clinics');
    await pg.goto(BASE+'/task-card/#connect='+code);await pg.click('#cdYes');await pg.waitForTimeout(600);
    expect(await pg.evaluate(()=>(taskCard.data().rota[1]||[]).join())==='Consultant A Treatment'&&(srv.state.rota[1]||[]).join()==='Consultant A Treatment','rota lost on connecting: '+JSON.stringify(srv.state.rota));await noErrors(pg)});

  await test('old lists (before categories) still load, and two devices editing the same to-do keep the later edit',async()=>{
    const pg=await page('/task-card/');
    await pg.evaluate(()=>{localStorage.setItem('notile:taskCard:v1',JSON.stringify({v:1,letters:[],misc:[{id:'old',text:'Old item',created:5}]}))});await pg.reload();await pg.waitForTimeout(300);
    await pg.click('[data-tab="misc"]');expect(/Inbox\s+1/.test(await pg.innerText('#miscList')),'uncategorised item should show under Inbox');
    const r=await pg.evaluate(()=>{const a={misc:[{id:'x',text:'phone edit',updated:10}]},b={misc:[{id:'x',text:'mac edit',updated:20}]};return [taskCard.merge(a,b).misc[0].text,taskCard.merge(b,a).misc[0].text]});
    expect(r.join()==='mac edit,mac edit','merge should keep the later edit: '+r);await noErrors(pg)});
}});
