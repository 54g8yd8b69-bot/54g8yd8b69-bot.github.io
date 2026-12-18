// t19-implants: implant planning, as coDiagnostiX plans (the made-up jaw only). The implant demo: the deeper demo jaw with LR6 and
// LL6 missing, its ID canals found, its intraoral scan lined up and the arch drawn, with BLX Ø4.0 × 10 at LR6 — the slices turned
// along it, its checks clear, the T-sleeve at H2 (the lowest off the gum) with the medium drill and the +3 mm handle. Dragging it
// moves it; dragging its apex tilts it about its shoulder; Upright stands it up again. Made 18 mm long it comes about 8 mm nearer
// the ID canal (flagged once the canal limit is above that) and cannot be placed guided. A second implant tapped on the panoramic at LL6 is named LL6. A Tissue Level implant is
// planned but not guided. The guide is made on the scan: closed, with windows, drawn in the slices and in 3D, downloaded as an STL
// that reads back closed; the other jaw's scan leaves the 3D view while that jaw is not planned; moving an implant puts it out of date. The plan copies as text. A saved case brings the implants back on
// the same scan; another scan clears them (after asking).
const { open, ok, OUT } = require('./lib.cjs');
(async () => {
  let a = await open({ width: 1400, height: 900 }), page = a.page; const errs = []; const watch = (p) => { p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); }); }; watch(page);
  const ready = () => page.waitForFunction(() => !APP.S.busy, null, { timeout: 240000 });
  await page.evaluate(() => APP.shell.goto('implant'));
  await page.click('#iDemo'); await page.waitForFunction(() => APP.S.imp.list.length > 0 && !APP.S.busy, null, { timeout: 240000 }); await a.idle(); await page.waitForTimeout(600);
  let r = await page.evaluate(() => { const im = APP.S.imp.list[0], k = APP.impCheck(im), sl = APP.impSleeve(im); return { fdi: im.fdi, name: APP.D.implantName(im), warn: k.warn.length, canal: k.d.canal && k.d.canal.d, scan: !!(APP.S.io.lower && APP.S.io.lower.matrix), labels: ['ax', 'co', 'sa'].map((v) => APP.views[v].lab.textContent), H: sl.H, auto: sl.auto, proto: sl.proto, clear: sl.clear }; });
  ok(r.fdi === '46' && r.name === 'BLX Ø4.0 × 10 mm RB' && r.scan && r.canal > 8, `the demo: ${r.name} at LR6, the lower scan lined up, ${r.canal.toFixed(1)} mm from the ID canal`);
  ok(/Across LR6/.test(r.labels[0]) && /LR6 · mesial–distal/.test(r.labels[1]) && /LR6 · buccal–lingual/.test(r.labels[2]), `the slices along it: ${r.labels.join(' | ')}`);
  ok(r.warn === 0 && r.H === 2 && r.auto === 2 && r.proto.ok && r.proto.drill === 'medium' && r.proto.handle === 3 && r.clear >= 0, `clear of the limits; T-sleeve at H2 (${r.clear.toFixed(2)} mm off the gum), medium drill with the +3 mm handle`);
  await page.screenshot({ path: OUT + 't19-demo.png' });

  // drag the body in the mesial–distal slice: it moves with the pointer, in that slice's plane
  const scr = (v, p) => page.evaluate(([v, p]) => { const q = APP.viewXY(APP.views[v], p), r = APP.views[v].cv.getBoundingClientRect(); return [q[0] + r.left, q[1] + r.top]; }, [v, p]);
  const M0 = await page.evaluate(() => { const M = APP.impModel(APP.S.imp.list[0]).M; return { P: M.P, apex: M.apex, mid: M.at(4), total: M.total, z: APP.views.co.z, u: APP.S.fr.co.u }; });
  let from = await scr('co', M0.mid); await page.mouse.move(from[0], from[1]); await page.mouse.down(); await page.mouse.move(from[0] + 20, from[1], { steps: 4 }); await page.mouse.move(from[0] + 40, from[1], { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(400);
  r = await page.evaluate(() => { const im = APP.S.imp.list[0]; return { P: im.P, a: im.a }; });
  const moved = r.P.map((x, i) => x - M0.P[i]), along = moved[0] * M0.u[0] + moved[1] * M0.u[1] + moved[2] * M0.u[2];
  ok(Math.abs(along - 40 / M0.z) < 0.25 && Math.hypot(...moved) - Math.abs(along) < 0.25 && Math.abs(r.a[2] + 1) < 1e-6, `dragged 40 px in the mesial–distal slice: moved ${along.toFixed(2)} mm along it (${(40 / M0.z).toFixed(2)}), still upright`);
  // drag its apex in the buccal–lingual slice: it tilts about its shoulder, its length kept
  const M1 = await page.evaluate(() => { const M = APP.impModel(APP.S.imp.list[0]).M; return { P: M.P, apex: M.apex, total: M.total, z: APP.views.sa.z }; });
  from = await scr('sa', M1.apex); await page.mouse.move(from[0], from[1]); await page.mouse.down(); await page.mouse.move(from[0] + 15, from[1], { steps: 3 }); await page.mouse.move(from[0] + 30, from[1], { steps: 3 }); await page.mouse.up(); await page.waitForTimeout(400);
  r = await page.evaluate(() => { const im = APP.S.imp.list[0], M = APP.impModel(im).M; return { P: im.P, tilt: Math.acos(Math.abs(im.a[2])) * 180 / Math.PI, total: M.total, rows: document.querySelector('#iList').innerText }; });
  const want = Math.atan2(30 / M1.z, M1.total) * 180 / Math.PI;
  ok(Math.hypot(...r.P.map((x, i) => x - M1.P[i])) < 1e-6 && Math.abs(r.tilt - want) < 1.5 && /Tilt from upright\s+\d+°/.test(r.rows), `its apex dragged 30 px: tilted ${r.tilt.toFixed(1)}° about the shoulder (${want.toFixed(1)}°), the shoulder where it was`);
  await page.click('#iList [data-ia=upright]'); await page.waitForTimeout(300);
  r = await page.evaluate(() => APP.S.imp.list[0].a); ok(Math.abs(r[2] + 1) < 1e-9, '“Upright” stands it up again');

  // 18 mm: about 8 mm nearer the canal, and not guided; with the canal limit at 5 mm it is flagged
  const c10 = await page.evaluate(() => APP.impCheck(APP.S.imp.list[0]).d.canal.d);
  await page.selectOption('#iL', '18'); await page.waitForTimeout(400);
  r = await page.evaluate(() => { const im = APP.S.imp.list[0], k = APP.impCheck(im); return { L: im.L, warn: k.warn.length, canal: k.d.canal.d, blocked: APP.guideBlocked() }; });
  ok(r.L === 18 && Math.abs(c10 - r.canal - 8) < 0.6 && r.warn === 0 && /cannot be placed guided/.test(r.blocked || ''), `made 18 mm long: ${r.canal.toFixed(1)} mm from the canal (${c10.toFixed(1)} at 10 mm), and “${(r.blocked || '').slice(0, 60)}…”`);
  const setRange = (id, v) => page.evaluate(([id, v]) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  await setRange('iLimCanal', 5); await page.waitForTimeout(400);
  r = await page.evaluate(() => { const k = APP.impCheck(APP.S.imp.list[0]); return { lim: APP.S.imp.lim.canal, warn: k.warn.map((w) => w.t), rows: document.querySelector('#iList').innerText }; });
  ok(r.lim === 5 && r.warn.some((t) => /mm from the right ID canal \(keep 5\.0 mm\)/.test(t)) && /keep 5\.0 mm/.test(r.rows), `with the canal limit at 5 mm it is flagged: “${r.warn[0]}”`);
  await setRange('iLimCanal', 2); await page.waitForTimeout(300);
  await page.selectOption('#iL', '10'); await page.waitForTimeout(300);

  // a second implant, tapped on the panoramic at LL6
  await page.click('#iViews [data-v=pano]'); await page.waitForTimeout(800);
  const site = await page.evaluate(() => APP.D.phantomTeeth({}).find((t) => t.name === 36).base);
  await page.click('#iPlace'); await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ head: document.querySelector('#iHead').textContent, sel: APP.S.imp.sel })); ok(r.head === 'Next implant' && r.sel == null, '“Place implant”: the controls are for the next implant');
  const at = await scr('pan', site); await page.mouse.click(at[0], at[1]); await page.waitForTimeout(600);
  r = await page.evaluate(() => APP.S.imp.list.map((im) => ({ fdi: im.fdi, P: im.P })));
  ok(r.length === 2 && r[1].fdi === '36' && Math.hypot(r[1].P[0] - site[0], r[1].P[1] - site[1]) < 2 && Math.abs(r[1].P[2]) < 0.6, `tapped on the panoramic at LL6: placed and named LL6, on the arch at the crest (${r[1].P.map((x) => x.toFixed(1)).join(', ')})`);
  await page.screenshot({ path: OUT + 't19-pano.png' });
  // a Tissue Level implant: planned, not guided
  await page.selectOption('#iLine', 'TLX'); await page.waitForTimeout(300);
  r = await page.evaluate(() => { const im = APP.impModel(APP.S.imp.list[1]).M; return { line: APP.S.imp.list[1].line, neck: APP.S.imp.list[1].neck, ref: im.ref[2], sleeve: APP.impSleeve(APP.S.imp.list[1]), blocked: APP.guideBlocked() }; });
  ok(r.line === 'TLX' && r.neck === 'SP' && Math.abs(r.ref) < 0.6 && r.sleeve.none && /Tissue Level/.test(r.blocked), 'LL6 as TLX SP: its bone where it was, no sleeve, the guide asks for Bone Level implants');
  await page.selectOption('#iLine', 'BLX'); await page.waitForTimeout(300);
  await page.click('#iViews [data-v=implant]'); await page.waitForTimeout(400);

  // the guide
  await page.evaluate(() => APP.shell.goto('guide')); await page.waitForTimeout(400);
  r = await page.evaluate(() => ({ lead: document.querySelector('#gLead').textContent, sleeves: document.querySelectorAll('#gSleeves .sum').length, blocked: APP.guideBlocked() }));
  ok(!r.blocked && r.sleeves === 2, `two sleeves listed, nothing in the way (“${r.lead.slice(0, 50)}…”)`);
  await page.click('#gMake'); await page.waitForFunction(() => APP.S.guide.mesh || APP.S.guide.err, null, { timeout: 240000 }); await ready(); await page.waitForTimeout(800);
  r = await page.evaluate(() => { const G = APP.S.guide; return { err: G.err, closed: G.info && G.info.closed, win: G.info && G.info.windows, imps: G.info && G.info.implants, out: document.querySelector('#gOut').innerText, obj: !!APP.r3objs.guide, cuts: ['ax', 'co', 'sa'].some((v) => APP.views[v].cut && APP.views[v].cut.guide && APP.views[v].cut.guide.seg.length) }; });
  ok(!r.err && r.closed && r.win >= 2 && r.imps.join() === 'LR6,LL6' && /closed/.test(r.out) && r.obj && r.cuts, `the guide for ${r.imps && r.imps.join(' and ')}: closed, ${r.win} windows, in 3D and outlined in the slices` + (r.err || !r.closed || !r.obj || !r.cuts || !/closed/.test(r.out) ? ` — ${JSON.stringify({ err: r.err, closed: r.closed, imps: r.imps, obj: r.obj, cuts: r.cuts, out: r.out.slice(0, 200) })}` : ''));
  await page.screenshot({ path: OUT + 't19-guide.png' });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#gStl')]);
  const fs = require('fs'), path = require('path'), file = path.join(OUT, 't19-guide.stl'); await dl.saveAs(file);
  const ck = await page.evaluate((b64) => { const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); return APP.N.stlCheck(u.buffer); }, fs.readFileSync(file).toString('base64'));
  ok(dl.suggestedFilename() === 'surgical-guide-LR6-LL6.stl' && ck.closed && ck.tris > 1000, `downloaded as ${dl.suggestedFilename()}: read back closed (${ck.tris.toLocaleString('en-GB')} triangles)` + (ck.closed ? '' : ` — ${JSON.stringify(ck).slice(0, 300)}`));
  const txt = await page.evaluate(() => APP.impText(true));
  const repOk = /LR6: Straumann BLX Ø4\.0 × 10 mm RB — T-sleeve Ø5 at H[246], (short|medium|long) drill \((16|20|24) mm\) with the \+[13] mm handle/.test(txt) && /LL6: Straumann BLX Ø[\d.]+ × 10 mm RB — T-sleeve Ø5 at H[246]/.test(txt) && /Surgical guide: tooth-supported on the lower scan, 2\.5 mm thick/.test(txt);
  ok(repOk, 'the report: each implant with its sleeve, drill and handle, and the guide' + (repOk ? '' : ' — ' + txt.slice(0, 900)));
  // the scan of the jaw being planned is in the 3D view; switched to the upper jaw, the lower scan leaves it (it would hide the site)
  const vis = () => page.evaluate(() => !!(APP.S.io.lower && APP.S.io.lower.obj && APP.S.io.lower.obj.visible));
  const v1 = await vis(); await page.evaluate(() => APP.shell.goto('implant')); await page.waitForTimeout(300); const v2 = await vis();
  await page.click('#iJaw [data-v=upper]'); await page.waitForTimeout(300); const v3 = await vis(); await page.click('#iJaw [data-v=lower]'); await page.waitForTimeout(300); const v4 = await vis();
  ok(v1 && v2 && !v3 && v4, `the lower scan is in the 3D view on the guide and implant steps, and out of it while the upper jaw is planned (${[v1, v2, v3, v4]})`);
  await page.evaluate(() => { APP.S.imp.sel = APP.S.imp.list[0].id; APP.shell.goto('implant'); }); await page.waitForTimeout(300); await page.click('#iList [data-ia=down]'); await page.waitForTimeout(300);
  await page.evaluate(() => APP.shell.goto('guide')); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ stale: APP.guideStale(), dis: document.querySelector('#gStl').disabled, out: document.querySelector('#gOut').innerText }));
  ok(r.stale && r.dis && /out of date/.test(r.out), 'LR6 moved ½ mm deeper: the guide is out of date, its download off');

  // the case: saved, opened again on the same scan
  const saved = await page.evaluate(async () => { const c = new APP.N.DentalCase(); APP.extendCase(c); const b = await c.toBlob('CBCT Card', { compress: false }); return (await APP.N.DentalCase.fromBlob(b)).data.cbct; });
  ok(saved.implants && saved.implants.list.length === 2 && saved.implants.guide.thick === 2.5, 'the case keeps the two implants and the guide’s settings');
  await a.close(); a = await open({ width: 1400, height: 900 }); page = a.page; watch(page);
  await page.evaluate((d) => { const c = new APP.N.DentalCase(); c.data.cbct = d; APP.readCase(c); }, saved);
  await page.evaluate(() => APP.loadDemo({ idc: true, missing: [36, 46] })); await a.idle(); await page.waitForFunction(() => APP.S.vol && !APP.S.busy); await page.waitForTimeout(500);
  r = await page.evaluate(() => APP.S.imp.list.map((im) => [im.fdi, im.line, im.L, im.P.map((x) => +x.toFixed(2))]));
  ok(r.length === 2 && r[0][0] === '46' && r[1][0] === '36' && JSON.stringify(r.map((x) => x[3])) === JSON.stringify(saved.implants.list.map((x) => x.P.map((y) => +y.toFixed(2)))), `opened again on the same scan: ${r.map((x) => x[0]).join(', ')} where they were`);
  // another scan: asked first, then cleared
  await page.evaluate(() => APP.shell.goto('load')); await page.click('#lDemo'); await page.waitForSelector('#askDlg[open]');
  r = await page.evaluate(() => [...document.querySelectorAll('#askDlg li')].map((l) => l.textContent)); ok(r.some((x) => /2 planned implants/.test(x)), `opening another scan asks first: “${r.find((x) => /implant/.test(x))}”`);
  await page.click('#askDlg [data-a=yes]'); await a.idle(); await page.waitForFunction(() => APP.S.vol && !APP.S.busy); await page.waitForTimeout(300);
  ok((await page.evaluate(() => APP.S.imp.list.length)) === 0, 'and the implants go with the old scan');
  // the upper jaw: an implant points up
  await page.evaluate(() => { APP.shell.goto('implant'); }); await page.waitForTimeout(300); await page.click('#iJaw [data-v=upper]');
  await page.evaluate(() => { const v = APP.views.ax, g = APP.geom(v); APP.placeImplant(v, g.cols * g.su / 2, g.rows * g.sv / 3); });
  r = await page.evaluate(() => APP.S.imp.list[0] && APP.S.imp.list[0].a); ok(r && r[2] === 1, 'in the upper jaw an implant is placed pointing up');
  ok(!errs.length, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  await a.close();
})().catch((e) => { console.error(e); process.exitCode = 1; });
