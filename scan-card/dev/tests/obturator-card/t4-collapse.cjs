// Obturator Card: whether the bulb is hollow is measured, not assumed (audit F10). Three SYNTHETIC controls made by mkobt.mjs
// (no patient scans):
//  A. a narrow round defect, about 6.9 mm across at its rim (NARROW=1 node mkobt.mjs), closed hollow with 2.0 mm walls and 0.5 mm
//     relief: there is no room for a hollow, so it closes up. It must then be called a solid bulb everywhere — the result line, the badge,
//     a note giving the margin's narrowest width against what the walls need, the Download step, the file name, the STL header and the
//     case file — with no wall figures and nothing claimed saved. Then the design is changed (1.0 mm walls) as the note suggests.
//  B. the wider defect (14 × 20 mm), closed hollow, 2.0 mm walls: a measurable cavity, walls at least the thickness set, weight saved.
//  C. the wider defect with a solid bulb chosen: one shell, nothing saved, called solid (chosen), no warning.
// Each prints its cavity volume, wall measurements where they mean something, weight saving and whether the mesh is closed.
// OLD=1 with SUITE_ROOT pointing at a copy of the code as it was runs control A only and prints what that build said (no checks).
const { start, build, ok, DATA, OUT } = require('./lib.cjs');
const fs = require('fs'), { execFileSync } = require('child_process');
const T = JSON.parse(fs.readFileSync(DATA + 'obt-truth.json')), TN = JSON.parse(fs.readFileSync(DATA + 'obt-narrow-truth.json'));
const OLD = !!process.env.OLD;
/** narrowest width of a loop of taps in plan (x, y), over directions 0–177° */
const across = (rim) => { let n = Infinity; for (let a = 0; a < 180; a += 3) { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180); let lo = Infinity, hi = -Infinity; for (const p of rim) { const v = p[0] * c + p[1] * s; lo = Math.min(lo, v); hi = Math.max(hi, v); } n = Math.min(n, hi - lo); } return n; };
const f1 = (x, d = 1) => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(d));
const report = (label, i) => console.log(`    [${label}] result ${i.result ?? '(none)'} · status “${i.status ?? '(none)'}” · cavity ${f1(i.cavity, 0)} mm³ · thinnest wall ${f1(i.thinnest, 2)} mm, median ${f1(i.wallMedian, 2)} mm · saving ${f1(i.saving, 2)} g (${f1(i.savingPct)}%) · ${i.closed ? 'closed' : 'NOT closed'} mesh, ${i.shells ?? '–'} shell(s), manifold ${i.manifold} · notes: ${(i.notes || []).length ? (i.notes || []).map((n) => n.slice(0, 90) + '…').join(' | ') : '(none)'}`);
const ui = (page) => page.evaluate(() => { const g = (id) => { const e = document.getElementById(id); return e ? e.textContent : null; }; const out = document.getElementById('dOut'); return { status: g('dStatus'), badge: out && out.querySelector('.okb') ? out.querySelector('.okb').textContent : null, out: out ? out.textContent : '', notes: out ? [...out.querySelectorAll('.note')].map((n) => n.textContent) : [] }; });
const exportUi = (page) => page.evaluate(() => ({ btn: document.getElementById('xStl').textContent, title: document.getElementById('xStl').title, tip: document.getElementById('xTip').textContent }));
async function download(page, sel, prefix) { const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); const f = OUT + prefix + d.suggestedFilename(); await d.saveAs(f); return { name: d.suggestedFilename(), f, buf: fs.readFileSync(f) }; }
/** the obturator item's meta from a saved case file (read with Python's zipfile: the manifest is JSON inside) */
const caseMeta = (zip) => JSON.parse(execFileSync('python3', ['-I', '-c', `import zipfile,json,sys
z=zipfile.ZipFile(sys.argv[1]); names=[n for n in z.namelist() if n.endswith('.json')]
for n in names:
  try: d=json.loads(z.read(n))
  except Exception: continue
  items=d.get('items') if isinstance(d,dict) else None
  if items:
    for it in items:
      if it.get('role')=='obturator': print(json.dumps(it.get('meta',{}))); sys.exit(0)
print('null')`, zip]).toString());

(async () => {
  // ── A. the narrow defect (synthetic control)
  const wN = across(TN.rim);
  console.log(`A. synthetic narrow defect: rim ${wN.toFixed(1)} mm across at its narrowest (${TN.rim.length} taps), closed hollow, 2.0 mm walls, 0.5 mm relief`);
  const a = await start([DATA + 'obt-narrow-upper.stl']), { page, errors } = a;
  const iA = await build(a, { margin: TN.rim, outline: TN.outline, hollow: 'closed', wall: 2.0, brelief: 0.5 });
  report('A narrow, 2.0 mm walls', iA);
  const uA = await ui(page); console.log(`    on screen: badge “${uA.badge}”, result “${uA.status}”`);
  await page.evaluate(() => APP.shell.goto('export')); await a.idle();
  const eA = await exportUi(page); console.log(`    Download step: button “${eA.btn}”; tip “${eA.tip.slice(0, 120)}…”`);
  const sA = await download(page, '#xStl', OLD ? 't4old-' : 't4-'), headA = sA.buf.subarray(0, 80).toString('latin1').replace(/\0+$/, '').trim(), nA = sA.buf.readUInt32LE(80);
  console.log(`    STL: ${sA.name}, header “${headA}”, ${nA} triangles`);
  if (OLD) { console.log('    (pre-fix build: printed only)'); await a.close(); return; }
  ok(Math.abs(wN - 6.9) < 0.3, `the control is the audit's: a defect ${wN.toFixed(1)} mm across`);
  ok(iA.collapsed === true && iA.result === 'solid' && /solid/.test(iA.status) && /closed up/.test(iA.status), `the hollow closed up and the result says so: “${iA.status}”`);
  ok(iA.cavity === 0 && iA.saving === 0 && iA.savingPct === 0 && Math.abs(iA.solidVolume - iA.volume) < 1e-6, `no hollow and nothing claimed saved (cavity ${iA.cavity} mm³, saving ${iA.saving} g)`);
  ok(iA.thinnest == null && iA.wallMedian == null && iA.thinAt == null, 'no wall-thickness figures for a hollow that is not there');
  const shA = await page.evaluate(() => TH.shells(APP.B.mesh).map((p) => +p.vol.toFixed(1)));
  ok(iA.closed && iA.manifold && iA.shells === 1 && shA.length === 1 && shA[0] > 0, `the solid bulb is a closed manifold solid in one shell, counted again on the mesh: ${shA.length} shell, ${shA[0]} mm³ (${iA.tris} triangles)`);
  ok(iA.notes.length > 0 && /^No hollow/.test(iA.notes[0]) && Math.abs(iA.narrowest - wN) < 0.6 && iA.narrowest < iA.needs && iA.notes[0].includes(iA.narrowest.toFixed(1)), `the note explains the limit: margin ${iA.narrowest.toFixed(1)} mm across at its narrowest, needs about ${iA.needs.toFixed(0)} mm`);
  ok(uA.badge === 'solid: no hollow' && /closed up/.test(uA.status) && /none \(0 mm³\)/.test(uA.out) && /Saved by hollowing\s*nothing/.test(uA.out) && uA.notes.some((n) => /^No hollow/.test(n)), `the Design step shows it before export: badge “${uA.badge}”, hollow none, nothing saved, the note`);
  ok(eA.btn === 'Download as a solid bulb' && /solid/.test(eA.title) && /^No hollow/.test(eA.tip), `the Download step says it too: “${eA.btn}”`);
  ok(sA.name === 'obturator-solid-bulb-upper.stl' && /solid bulb/.test(headA) && !/hollow bulb/.test(headA) && sA.buf.length === 84 + 50 * nA && nA === iA.tris, `the STL is named and labelled as solid: ${sA.name}, “${headA}”, well-formed`);
  const cA = await download(page, '#xCase', 't4-'), mA = caseMeta(cA.f);
  ok(mA && mA.result === 'solid' && /closed up/.test(mA.status || ''), `the case file records it: result ${mA && mA.result}, status “${mA && mA.status}”`);
  // the way out the note gives: thinner walls
  const iA2 = await build(a, { wall: 1.0 });
  report('A narrow, 1.0 mm walls', iA2);
  ok(iA2.needs < iA.needs && (iA2.collapsed ? /^No hollow/.test(iA2.notes[0]) : iA2.cavity > 0 && iA2.thinnest != null && iA2.result === 'closed'), iA2.collapsed ? 'with 1.0 mm walls it still closes up, and still says so' : `with 1.0 mm walls there is a hollow (${iA2.cavity.toFixed(0)} mm³, thinnest wall ${iA2.thinnest.toFixed(2)} mm)${iA2.smallCavity ? ', flagged as too small to help' : ''}`);
  const uA2 = await ui(page); ok(uA2.badge !== 'solid: no hollow' || iA2.collapsed, `…and the screen follows it: badge “${uA2.badge}”`);
  ok(errors.length === 0, 'no page errors (A) ' + errors.slice(0, 3).join(' | ')); await a.close();

  // ── B. the wider defect (synthetic control)
  console.log(`B. synthetic wider defect: rim ${across(T.rim).toFixed(1)} mm across at its narrowest, closed hollow, 2.0 mm walls, 0.5 mm relief`);
  const b = await start([DATA + 'obt-defect-upper.stl']);
  const iB = await build(b, { margin: T.rim, outline: T.outline, hollow: 'closed', wall: 2.0, brelief: 0.5 });
  report('B wider, closed hollow', iB);
  ok(!iB.collapsed && !iB.smallCavity && iB.result === 'closed' && iB.status === 'hollow, closed', `a hollow: “${iB.status}”`);
  ok(iB.cavity > 500 && iB.shells === 2 && iB.closed && iB.manifold, `a measurable cavity (${iB.cavity.toFixed(0)} mm³), two shells, closed and manifold`);
  ok(iB.thinnest >= 1.94 && iB.wallMedian >= 2.0, `walls: thinnest ${iB.thinnest.toFixed(2)} mm, median ${iB.wallMedian.toFixed(2)} mm (2.0 mm set)`);
  ok(iB.saving > 0.5 && Math.abs(iB.saving - iB.cavity * 1.19 / 1000) < 0.005, `weight saved ${iB.saving.toFixed(2)} g (${iB.savingPct.toFixed(1)}%) = cavity × 1.19 g/cm³`);
  const uB = await ui(b.page); ok(uB.badge === 'closed solid' && !uB.notes.some((n) => /^No hollow|very small|separate pieces/.test(n)), `no collapse warning on screen (badge “${uB.badge}”)`);
  await b.page.evaluate(() => APP.shell.goto('export')); await b.idle();
  const eB = await exportUi(b.page), sB = await download(b.page, '#xStl', 't4-'); ok(eB.btn === 'Download STL' && sB.name === 'obturator-upper.stl' && /hollow bulb/.test(sB.buf.subarray(0, 80).toString('latin1')), `downloads as before: “${eB.btn}”, ${sB.name}`);

  // ── C. the wider defect, solid bulb chosen (synthetic control)
  console.log('C. synthetic wider defect, solid bulb chosen');
  const iC = await build(b, { hollow: 'solid' });
  report('C wider, solid chosen', iC);
  ok(iC.result === 'solid' && iC.status === 'solid bulb (chosen)' && !iC.collapsed, `called solid by choice: “${iC.status}”`);
  ok(iC.saving === 0 && Math.abs(iC.solidVolume - iC.volume) < 1e-6 && iC.closed && iC.manifold, `nothing saved (${iC.volume.toFixed(0)} mm³ solid), closed and manifold`);
  ok(Math.abs(iC.volume - iB.solidVolume) / iB.solidVolume < 0.01, `its volume is B's solid version (${iC.volume.toFixed(0)} vs ${iB.solidVolume.toFixed(0)} mm³)`);
  const uC = await ui(b.page); ok(!uC.notes.some((n) => /^No hollow/.test(n)) && uC.badge === 'closed solid', `no collapse warning for a solid bulb chosen (badge “${uC.badge}”)`);
  await b.page.evaluate(() => APP.shell.goto('export')); await b.idle();
  const sC = await download(b.page, '#xStl', 't4c-'); ok(/solid bulb/.test(sC.buf.subarray(0, 80).toString('latin1')), `its STL header says solid bulb (${sC.name})`);
  ok(b.errors.length === 0, 'no page errors (B, C) ' + b.errors.slice(0, 3).join(' | ')); await b.close();
})();
