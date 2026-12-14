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
      letters:[{id:'v2',date:'2026-12-14',clinic:'B Burns Treatment',type:'Clinic letter to GDP',ref:'JS',due:'2026-12-21',src:'voice',created:now,updated:now}]});
    await ctxPage.click('[data-tab="misc"]');await ctxPage.fill('#miscText','Local only task');await ctxPage.press('#miscText','Enter');
    await ctxPage.goto(BASE+'/task-card/#connect='+code);await ctxPage.waitForFunction(()=>taskCard.data().misc.some(m=>m.id==='v1'),null,{timeout:5000});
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
    await pg.fill('#connCode',code);await pg.click('#connGo');await pg.waitForTimeout(500);expect(/Connected/.test(await pg.innerText('#syncState')),'pasted code did not connect');await noErrors(pg)});

  await test('old lists (before categories) still load, and two devices editing the same to-do keep the later edit',async()=>{
    const pg=await page('/task-card/');
    await pg.evaluate(()=>{localStorage.setItem('notile:taskCard:v1',JSON.stringify({v:1,letters:[],misc:[{id:'old',text:'Old item',created:5}]}))});await pg.reload();await pg.waitForTimeout(300);
    await pg.click('[data-tab="misc"]');expect(/Inbox\s+1/.test(await pg.innerText('#miscList')),'uncategorised item should show under Inbox');
    const r=await pg.evaluate(()=>{const a={misc:[{id:'x',text:'phone edit',updated:10}]},b={misc:[{id:'x',text:'mac edit',updated:20}]};return [taskCard.merge(a,b).misc[0].text,taskCard.merge(b,a).misc[0].text]});
    expect(r.join()==='mac edit,mac edit','merge should keep the later edit: '+r);await noErrors(pg)});
}});
