// Tiny browser test harness: plain Node + Playwright, no test framework needed.
// Run: BASE=http://localhost:8765 node tests/smoke.js   (add ONLY=<part of a test name> to run just those)
const pw=require('playwright');
// BROWSER=webkit runs the same tests in WebKit (Safari's engine) instead of Chromium
const WEBKIT=process.env.BROWSER==='webkit';
const BASE=process.env.BASE||'http://localhost:8765';
const results=[];let browser;
const IGNORE=/Failed to load resource|favicon|net::ERR_|service ?worker|bad HTTP response code \(404\)/i;
async function page(path,opts={}){const ctx=await browser.newContext({viewport:{width:1300,height:900},acceptDownloads:true,...opts});const pg=await ctx.newPage();pg._errors=[];
  pg.on('pageerror',e=>pg._errors.push(e.message));pg.on('console',m=>{if(m.type()==='error'&&!IGNORE.test(m.text()))pg._errors.push(m.text())});
  await pg.goto(BASE+path);await pg.waitForTimeout(600);return pg}
function expect(cond,msg){if(!cond)throw new Error(msg)}
// ONLY=backup runs just the tests whose name matches (a regular expression, any case), e.g. while working on one app
const ONLY=process.env.ONLY?new RegExp(process.env.ONLY,'i'):null;
async function test(name,fn){if(ONLY&&!ONLY.test(name))return;const t=Date.now();try{await fn();results.push([true,name]);console.log(`  ✓ ${name} (${Date.now()-t} ms)`)}catch(e){results.push([false,name]);console.log(`  ✗ ${name}\n      ${String(e.message).split('\n')[0]}`)}}
async function noErrors(pg){expect(!pg._errors.length,'page errors: '+pg._errors.join(' | '))}
async function run(suite){browser=WEBKIT?await pw.webkit.launch():await pw.chromium.launch({executablePath:process.env.CHROME_PATH||undefined,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});console.log(suite.name+(WEBKIT?' (WebKit)':''));try{await suite.fn()}finally{await browser.close()}
  const bad=results.filter(r=>!r[0]);console.log(`\n${results.length-bad.length} passed, ${bad.length} failed`);process.exit(bad.length?1:0)}
module.exports={page,expect,test,noErrors,run,BASE};
