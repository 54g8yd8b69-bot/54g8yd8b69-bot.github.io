// t19-implants: implant planning, as coDiagnostiX plans (the made-up jaw only). The implant demo: the deeper demo jaw with LR6 and
// LL6 missing, its ID canals found, its intraoral scan lined up and the arch drawn, with a virtual LR6 and BLX Ø4.0 × 10 under it —
// the slices turned along it, its checks clear, its screw channel through the middle of the virtual tooth, the T-sleeve at H2 (the
// lowest off the gum) with the medium drill and the +3 mm handle; the implant drawn threaded (its outline in the slices zigzags);
// the slices turn about it (coDiagnostiX's tangential view). Dragging it
// moves it; dragging its apex tilts it about its shoulder; Upright stands it up again. Made 18 mm long it comes about 8 mm nearer
// the ID canal (flagged once the canal limit is above that) and cannot be placed guided. A second implant tapped on the panoramic at LL6 is named LL6. A Tissue Level implant is
// planned but not guided. A virtual LL6 is added, sized, and an implant put under it along its long axis (replacing the one tapped
// there), its shoulder half a millimetre below the crest. The guide: along the sleeves, resting on the usual teeth (every tooth from
// two before the first implant to two past the last), with the usual windows (one is resized, one taken away) and a label; it is
// closed, drawn in the slices and in 3D, downloaded as an STL that reads back closed; the surgical report downloads as a page; the
// other jaw's scan leaves the 3D view while that jaw is not planned; moving an implant puts it out of date. The plan copies as
// text. A saved case brings the implants and virtual teeth back on
// the same scan; another scan clears them (after asking).
const { open, ok, OUT } = require('./lib.cjs');
(async () => {
  let a = await open({ width: 1400, height: 900 }), page = a.page; const errs = []; const watch = (p) => { p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); }); }; watch(page);
  const ready = () => page.waitForFunction(() => !APP.S.busy, null, { timeout: 240000 });
  // implant planning is beta: the first time Implants (or Surgical guide) opens, a notice has to be ticked; “Go back” leaves it
  await page.evaluate(() => APP.shell.goto('pano')); await page.waitForTimeout(200); await page.evaluate(() => APP.shell.goto('implant')); await page.waitForTimeout(300);
  let r = await page.evaluate(() => ({ ...APP.betaState(), go: document.querySelector('#betaGo').disabled, banners: [...document.querySelectorAll('.beta')].filter((b) => /not for clinical use/i.test(b.textContent)).length, badge: document.querySelector('#betaBadge').textContent }));
  ok(r.open && !r.ok && r.go && r.badge && r.banners === 2, `opening Implants shows the beta notice (Continue off until it is ticked), a “${r.badge}” badge over the views and a banner on both steps`);
  await page.click('#betaBack'); await page.waitForTimeout(300); r = await page.evaluate(() => APP.betaState());
  ok(!r.open && !r.ok && !r.badge, '“Go back” closes it and leaves the step (no badge there)');
  await page.evaluate(() => APP.shell.goto('implant')); await page.waitForTimeout(300); await page.check('#betaOk'); r = await page.evaluate(() => !document.querySelector('#betaGo').disabled); await page.click('#betaGo'); await page.waitForTimeout(200);
  const r0 = await page.evaluate(() => APP.betaState()); await page.evaluate(() => APP.shell.goto('guide')); await page.waitForTimeout(200); const r1 = await page.evaluate(() => APP.betaState()); await page.evaluate(() => APP.shell.goto('implant')); await page.waitForTimeout(200);
  ok(r && r0.ok && !r0.open && r0.badge && !r1.open && r1.badge, 'ticked, Continue goes on; it does not come back on the guide step, where the badge shows too');
  await page.click('#iDemo'); await page.waitForFunction(() => APP.S.imp.list.length > 0 && !APP.S.busy, null, { timeout: 240000 }); await a.idle(); await page.waitForTimeout(600);
  r = await page.evaluate(() => { const im = APP.S.imp.list[0], k = APP.impCheck(im), sl = APP.impSleeve(im); return { fdi: im.fdi, name: APP.D.implantName(im), warn: k.warn.length, canal: k.d.canal && k.d.canal.d, scan: !!(APP.S.io.lower && APP.S.io.lower.matrix), labels: ['ax', 'co', 'sa'].map((v) => APP.views[v].lab.textContent), H: sl.H, auto: sl.auto, proto: sl.proto, clear: sl.clear }; });
  ok(r.fdi === '46' && r.name === 'BLX Ø4.0 × 10 mm RB' && r.scan && r.canal > 8, `the demo: ${r.name} at LR6, the lower scan lined up, ${r.canal.toFixed(1)} mm from the ID canal`);
  ok(/Across LR6/.test(r.labels[0]) && /LR6 · mesial–distal/.test(r.labels[1]) && /LR6 · buccal–lingual/.test(r.labels[2]), `the slices along it: ${r.labels.join(' | ')}`);
  ok(r.warn === 0 && r.H === 2 && r.auto === 2 && r.proto.ok && r.proto.drill === 'medium' && r.proto.handle === 3 && r.clear >= 0, `clear of the limits; T-sleeve at H2 (${r.clear.toFixed(2)} mm off the gum), medium drill with the +3 mm handle`);
  await page.screenshot({ path: OUT + 't19-demo.png' });
  r = await page.evaluate(() => { const im = APP.S.imp.list[0], c = APP.impModel(im), cut = APP.views.co.cut && APP.views.co.cut['imp' + im.id]; return { crowns: APP.S.crown.list.map((x) => x.fdi), sa: APP.screwAccess(im), tris: c.mesh.indices.length / 3, segs: cut ? cut.seg.length / 6 : 0, rows: document.querySelector('#iList').innerText, clist: document.querySelector('#cList').innerText }; });
  ok(r.crowns.join() === '46' && /middle of its biting surface/.test(r.sa.text) && r.sa.angle < 1 && /Screw access \(virtual tooth\)/.test(r.rows) && /Virtual LR6[\s\S]*BLX Ø4\.0 × 10 mm RB/.test(r.clist), `a virtual LR6 over it: the screw channel “${r.sa.text}”, ${r.sa.angle.toFixed(0)}° to the tooth’s long axis`);
  ok(r.tris > 15000 && r.segs > 150, `the implant is threaded: ${r.tris.toLocaleString('en-GB')} triangles, its outline in the mesial–distal slice ${r.segs} segments`);
  const setRange0 = (id, v) => page.evaluate(([id, v]) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  await setRange0('iTurn', 45); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ turn: APP.S.imp.turn, labels: ['co', 'sa'].map((v) => APP.views[v].lab.textContent), u: APP.S.fr.co.u.slice() }));
  await setRange0('iTurn', 0); await page.waitForTimeout(300); const u0 = await page.evaluate(() => APP.S.fr.co.u.slice());
  ok(r.turn === 45 && r.labels.every((t) => /turned \+45°/.test(t)) && Math.abs(Math.acos(Math.max(-1, Math.min(1, r.u[0] * u0[0] + r.u[1] * u0[1] + r.u[2] * u0[2]))) * 180 / Math.PI - 45) < 0.5, `the slices turned 45° about it: ${r.labels.join(' | ')}`);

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
  await page.click('#iList [data-ia=imp]'); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ open: APP.IMENU.isOpen, head: document.querySelector('#iHead').textContent, lines: [...document.querySelectorAll('#imLines button')].map((b) => b.dataset.line), on: (document.querySelector('#imSizes button.on') || {}).title, cells: document.querySelectorAll('#imSizes button').length }));
  ok(r.open && /^LR6: BLX Ø4\.0 × 10 mm RB/.test(r.head) && r.lines.join() === 'BLX,BLT,BL,TLX,TL' && r.on === 'BLX Ø 4.0 × 10 mm RB' && r.cells === 46, `“Implant…” opens the implant library on LR6: the five systems, its ${r.cells} BLX sizes, BLX Ø 4.0 × 10 mm RB chosen`);
  await page.click('#imSizes button[data-d="4|RB"][data-l="18"]'); await page.waitForTimeout(400);
  r = await page.evaluate(() => { const im = APP.S.imp.list[0], k = APP.impCheck(im); return { L: im.L, warn: k.warn.length, canal: k.d.canal.d, blocked: APP.guideBlocked() }; });
  ok(r.L === 18 && Math.abs(c10 - r.canal - 8) < 0.6 && r.warn === 0 && /cannot be placed guided/.test(r.blocked || ''), `made 18 mm long: ${r.canal.toFixed(1)} mm from the canal (${c10.toFixed(1)} at 10 mm), and “${(r.blocked || '').slice(0, 60)}…”`);
  const setRange = (id, v) => page.evaluate(([id, v]) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  await setRange('iLimCanal', 5); await page.waitForTimeout(400);
  r = await page.evaluate(() => { const k = APP.impCheck(APP.S.imp.list[0]); return { lim: APP.S.imp.lim.canal, warn: k.warn.map((w) => w.t), rows: document.querySelector('#iList').innerText }; });
  ok(r.lim === 5 && r.warn.some((t) => /mm from the right ID canal \(keep 5\.0 mm\)/.test(t)) && /keep 5\.0 mm/.test(r.rows), `with the canal limit at 5 mm it is flagged: “${r.warn[0]}”`);
  await setRange('iLimCanal', 2); await page.waitForTimeout(300);
  await page.click('#imSizes button[data-d="4|RB"][data-l="10"]'); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ name: APP.D.implantName(APP.S.imp.list[0]), btns: document.querySelector('#imBtns').innerText }));
  ok(r.name === 'BLX Ø4.0 × 10 mm RB' && !/Undo/.test(r.btns), `back to 10 mm in the library: nothing to undo (${r.name})`);
  await page.click('#imBtns [data-im=done]'); await page.waitForTimeout(200); ok(!(await page.evaluate(() => APP.IMENU.isOpen)), '“Done” closes the library');

  // a second implant, tapped on the panoramic at LL6
  await page.click('#iViews [data-v=pano]'); await page.waitForTimeout(800);
  const site = await page.evaluate(() => APP.D.phantomTeeth({}).find((t) => t.name === 36).base);
  await page.click('#iPlace'); await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ head: document.querySelector('#iHead').textContent, sel: APP.S.imp.sel, open: APP.IMENU.isOpen, tool: APP.S.tool })); ok(r.head === 'Next implant' && r.sel == null && r.open && r.tool === 'iplace', '“Add implant…”: the library opens for the next implant, “Place implant” on');
  const at = await scr('pan', site); await page.mouse.click(at[0], at[1]); await page.waitForTimeout(600);
  r = await page.evaluate(() => APP.S.imp.list.map((im) => ({ fdi: im.fdi, P: im.P })));
  ok(r.length === 2 && r[1].fdi === '36' && Math.hypot(r[1].P[0] - site[0], r[1].P[1] - site[1]) < 2 && Math.abs(r[1].P[2]) < 0.6, `tapped on the panoramic at LL6: placed and named LL6, on the arch at the crest (${r[1].P.map((x) => x.toFixed(1)).join(', ')})`);
  await page.screenshot({ path: OUT + 't19-pano.png' });
  // a Tissue Level implant: planned, not guided
  await page.click('#imLines [data-line=TLX]'); await page.waitForTimeout(300);
  r = await page.evaluate(() => { const im = APP.impModel(APP.S.imp.list[1]).M; return { line: APP.S.imp.list[1].line, neck: APP.S.imp.list[1].neck, ref: im.ref[2], sleeve: APP.impSleeve(APP.S.imp.list[1]), blocked: APP.guideBlocked() }; });
  ok(r.line === 'TLX' && r.neck === 'SP' && Math.abs(r.ref) < 0.6 && r.sleeve.none && /Tissue Level/.test(r.blocked), 'LL6 as TLX SP: its bone where it was, no sleeve, the guide asks for Bone Level implants');
  await page.click('#imLines [data-line=BLX]'); await page.waitForTimeout(300); await page.click('#imBtns [data-im=done]'); await page.waitForTimeout(200);
  await page.click('#iViews [data-v=implant]'); await page.waitForTimeout(400);
  // a virtual LR5 where the tooth is still there: put over the tooth (its biting surface at the tooth's), not on top of it; then taken away
  r = await page.evaluate(() => { APP.crownAdd('45'); const c = APP.crownSel(), sc = APP.S.io.lower, e = sc.matrix.elements, P = sc.mesh.positions; let top = -Infinity;
    for (let i = 0; i < P.length; i += 3) { const x = e[0] * P[i] + e[4] * P[i + 1] + e[8] * P[i + 2] + e[12], y = e[1] * P[i] + e[5] * P[i + 1] + e[9] * P[i + 2] + e[13], z = e[2] * P[i] + e[6] * P[i + 1] + e[10] * P[i + 2] + e[14]; if ((x - c.o[0]) ** 2 + (y - c.o[1]) ** 2 < 9) top = Math.max(top, z); }
    const out = { over: c.over, crownTop: c.o[2] + c.h, top, status: (document.getElementById('status') || { textContent: '' }).textContent }; APP.S.crown.list = APP.S.crown.list.filter((x) => x.id !== c.id); APP.S.crown.sel = APP.S.crown.list.length ? APP.S.crown.list[0].id : null; APP.syncUI(); return out; });
  ok(r.over && Math.abs(r.crownTop - r.top) < 1 && /still there/.test(r.status), `a virtual LR5 where LR5 is still there: put over it, its biting surface at the tooth’s (${r.crownTop.toFixed(1)} and ${r.top.toFixed(1)} mm), “${r.status.slice(0, 40)}…”`);
  // a virtual LL6: added, sized, and an implant put under it (it replaces the one tapped there)
  await page.selectOption('#cPos', '36'); await page.click('#cAdd'); await page.waitForTimeout(400);
  await setRange0('cMd', 10.4); await page.waitForTimeout(300);
  r = await page.evaluate(() => { const c = APP.crownSel(); return { fdi: c.fdi, md: c.md, n: APP.S.crown.list.length, head: document.querySelector('#cHead').textContent }; });
  ok(r.fdi === '36' && r.md === 10.4 && r.n === 2 && r.head === 'Virtual LL6', `a virtual LL6 added and made ${r.md} mm wide`);
  await page.click('#cImp'); await page.waitForTimeout(600);
  r = await page.evaluate(() => { const L = APP.S.imp.list, im = L.find((x) => x.fdi === '36'), c = APP.crownSel(), M = APP.impModel(im).M, d = c.o.map((x, i) => x - M.P[i]), t = d[0] * M.a[0] + d[1] * M.a[1] + d[2] * M.a[2], off = Math.hypot(...d.map((x, i) => x - t * M.a[i])); return { n: L.length, n36: L.filter((x) => x.fdi === '36').length, off, z: im.P[2], a: im.a, sa: APP.screwAccess(im) }; });
  ok(r.n === 2 && r.n36 === 1 && r.off < 1e-6 && Math.abs(r.z + 0.5) < 0.6 && Math.abs(r.a[2] + 1) < 1e-6 && /middle of its biting surface/.test(r.sa.text), `an implant under it, on its long axis (it replaces the LL6 tapped before), its shoulder ${(-r.z).toFixed(1)} mm below the crest; the screw channel “${r.sa.text}”`);

  // the guide
  // a healing abutment on LR6: every one that fits its platform, in each height; drawn on it; the gum over its shoulder from the scan
  await page.evaluate(() => APP.impSelect(APP.S.imp.list[0].id)); await page.waitForTimeout(200);
  await page.click('#iList [data-ia=ha]'); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ open: APP.HMENU.isOpen, for: document.querySelector('#haFor').textContent, kinds: [...document.querySelectorAll('#haKinds button')].map((b) => b.textContent), cells: [...document.querySelectorAll('#haSizes button')].map((b) => b.textContent), none: document.querySelector('#haNone').disabled }));
  ok(r.open && /^LR6 · BLX Ø4\.0 × 10 mm RB: 24 for the RB platform/.test(r.for) && r.kinds.join() === 'Crown,Bridge/bar' && r.cells.length === 22 && r.none, `“Healing abutment…” lists the 24 for RB: ${r.kinds.join(' and ')}, the crown ones in ${[...new Set(r.cells)].sort().join(', ')} mm`);
  await page.click('#haSizes button[data-ref="064.4214S"]'); await page.waitForTimeout(500);
  r = await page.evaluate(() => { const im = APP.S.imp.list[0], h = APP.haModel(im), s = APP.haSite(im), M = APP.impModel(im).M, T = APP.THREE, up = M.a.map((x) => -x), o = M.P.map((x, i) => x + 20 * up[i]);
    const rc = new T.Raycaster(new T.Vector3(...o), new T.Vector3(...M.a)); APP.S.io.lower.obj.updateMatrixWorld(true); const hit = rc.intersectObject(APP.S.io.lower.obj, false)[0];
    return { ha: im.ha, obj: !!(APP.r3objs.ha && APP.r3objs.ha.get(im.id)), cut: ['co', 'sa'].map((k) => { const c = APP.views[k].cut && APP.views[k].cut['ha' + im.id]; return c ? c.seg.length / 6 : 0; }), mid: s.gum.mid, ray: hit ? 20 - hit.distance : null, top: s.top, h: h.H.h, opp: s.opp, rows: APP.haRows(im), card: document.querySelector('#iList').innerText, warn: APP.impCheck(im).warn.length }; });
  ok(r.ha === '064.4214S' && r.obj && r.cut.every((n) => n > 20) && r.h === 4.5, `chosen (${r.ha}): in 3D and outlined in the slices along LR6 (${r.cut.join(' and ')} segments)`);
  ok(r.ray != null && Math.abs(r.mid - r.ray) < 0.15 && Math.abs(r.top - (4.5 - r.mid)) < 1e-9 && r.opp == null && r.warn === 0, `the gum over its shoulder ${r.mid.toFixed(2)} mm (a ray down the axis meets the scan at ${r.ray.toFixed(2)}), its top ${r.top.toFixed(2)} mm above it; no upper scan, so nothing about the bite`);
  ok(/Healing abutment\s+RB\/WB healing abutment, crown, Ø 5 mm, GH 2\.5 \+ AH 2 mm, Ti \(064\.4214S\)/.test(r.card) && /Abutment top\s+\d\.\d mm above the gum/.test(r.card), 'its summary names it and gives the gum and its top');
  // the opposing teeth: a made-up upper scan, a flat plane 6 mm over the shoulder, then 4 mm (into the abutment)
  r = await page.evaluate(() => { const im = APP.S.imp.list[0], M = APP.impModel(im).M, T = APP.THREE, keep = APP.S.io.upper, plane = (z) => { const P = []; for (let x = -10; x <= 10; x += 0.5) for (let y = -10; y <= 10; y += 0.5) P.push(M.P[0] + x, M.P[1] + y, M.P[2] + z); return { mesh: { positions: new Float32Array(P), indices: new Uint32Array(0) }, matrix: new T.Matrix4(), ver: 7000 + z }; };
    APP.S.io.upper = plane(6); const a = APP.haSite(im), wa = APP.impCheck(im).warn.map((w) => w.t), ra = APP.haRows(im); APP.S.io.upper = plane(4); const b = APP.haSite(im), wb = APP.impCheck(im).warn.map((w) => w.t); APP.S.io.upper = keep; APP.impCheck(im);
    return { a: a.opp, b: b.opp, wa, wb, ra: ra.find((x) => x[0] === 'Opposing teeth') }; });
  ok(Math.abs(r.a - 1.5) < 1e-6 && Math.abs(r.b + 0.5) < 1e-6 && !r.wa.length && r.wb.some((t) => /reaches 0\.5 mm into the opposing teeth/.test(t)) && r.ra && /1\.5 mm over its top/.test(r.ra[1]), `the opposing jaw 6 mm over the shoulder: ${r.a.toFixed(1)} mm over its top; at 4 mm: “${r.wb[0]}”`);
  // an SC healing abutment (oval, 3.3 × 4.3 mm) on a BLT Ø 2.9 implant at LR6: its long side bucco-palatal, from the arch
  r = await page.evaluate(() => { const L = APP.S.imp.list, b = L[0], im = { id: 9901, fdi: '46', line: 'BLT', d: 2.9, L: 12, platform: 'SC', neck: '', P: b.P.slice(), a: b.a.slice(), H: 'auto', ha: '024.0009S' }; L.push(im);
    const h = APP.haModel(im), M = APP.impModel(im).M, bu = APP.siteDirs(M.ref).buccal, t = bu[0] * M.a[0] + bu[1] * M.a[1] + bu[2] * M.a[2], v = bu.map((x, i) => x - t * M.a[i]), n = Math.hypot(...v), w = v.map((x) => x / n), q = [M.a[1] * w[2] - M.a[2] * w[1], M.a[2] * w[0] - M.a[0] * w[2], M.a[0] * w[1] - M.a[1] * w[0]];
    let lo = 0, wi = 0; const p = h.mesh.positions; for (let i = 0; i < p.length; i += 3) { const d = [p[i] - M.P[0], p[i + 1] - M.P[1], p[i + 2] - M.P[2]]; lo = Math.max(lo, Math.abs(d[0] * w[0] + d[1] * w[1] + d[2] * w[2])); wi = Math.max(wi, Math.abs(d[0] * q[0] + d[1] * q[1] + d[2] * q[2])); }
    L.pop(); return { lo: 2 * lo, wi: 2 * wi, name: APP.D.healingName(h.H.row), gh: h.H.row.gh }; });
  ok(Math.abs(r.lo - 4.3) < 0.02 && Math.abs(r.wi - 3.3) < 0.02 && r.gh === 3, `${r.name}: ${r.lo.toFixed(2)} mm bucco-palatally, ${r.wi.toFixed(2)} mm mesio-distally, widest from its ${r.gh} mm gingiva height`);
  // two abutments side by side: apart, then into each other
  r = await page.evaluate(() => { const D = APP.D, H = (x) => D.healingModel(D.implantModel({ line: 'BLX', d: 4.0, L: 10, platform: 'RB', P: [x, 0, 0], a: [0, 0, -1] }), '064.4214S'); return [APP.haGap(H(0), H(6)), APP.haGap(H(0), H(4))]; });
  ok(Math.abs(r[0] - 1) < 0.02 && r[1] < -0.9, `two Ø 5 mm abutments 6 mm apart are ${r[0].toFixed(2)} mm apart; 4 mm apart they overlap (${r[1].toFixed(2)} mm)`);
  // another system: it does not fit RC, so it is taken off; “Undo changes” puts the implant and its abutment back
  await page.click('#iList [data-ia=imp]'); await page.waitForTimeout(250); await page.click('#imLines [data-line=BLT]'); await page.waitForTimeout(400);
  r = await page.evaluate(() => ({ im: APP.D.implantName(APP.S.imp.list[0]), ha: APP.S.imp.list[0].ha, st: document.querySelector('#status') ? document.querySelector('#status').textContent : '', ha3d: !!(APP.r3objs.ha && APP.r3objs.ha.get(APP.S.imp.list[0].id)) }));
  ok(/^BLT Ø4\.1 × 10 mm RC$/.test(r.im) && r.ha === null && !r.ha3d, `made BLT RC: the RB/WB abutment does not fit, so it is taken off (${r.im})`);
  await page.click('#imBtns [data-im=undo]'); await page.waitForTimeout(400);
  r = await page.evaluate(() => ({ im: APP.D.implantName(APP.S.imp.list[0]), ha: APP.S.imp.list[0].ha, P: APP.S.imp.list[0].P }));
  ok(r.im === 'BLX Ø4.0 × 10 mm RB' && r.ha === '064.4214S', `“Undo changes” puts it back: ${r.im} with ${r.ha}`);
  await page.click('#imBtns [data-im=done]'); await page.click('#haDone'); await page.waitForTimeout(200);
  await page.evaluate(() => APP.shell.goto('guide')); await page.waitForTimeout(400);
  r = await page.evaluate(() => ({ lead: document.querySelector('#gLead').textContent, sleeves: document.querySelectorAll('#gSleeves .sum').length, blocked: APP.guideBlocked(), teeth: APP.guideTeeth(), on: [...document.querySelectorAll('#gTeeth1 button.on, #gTeeth2 button.on')].map((b) => b.dataset.t), wins: APP.guideWins().map((w) => w.fdi), bub: APP.guideBubbles().length, tilt: APP.guideTilt(), dir: APP.S.guide.dir, art: document.querySelector('#gSleeves').innerText }));
  ok(!r.blocked && r.sleeves === 2 && /034\.053V4/.test(r.art), `two sleeves listed (T-sleeve 034.053V4), nothing in the way (“${r.lead.slice(0, 50)}…”)`);
  ok(r.teeth.join() === '48,47,45,44,43,42,41,31,32,33,34,35,37,38' && r.on.length === 16 && r.wins.join() === '47,45,35,37' && r.bub >= 13 && r.dir === 'sleeves' && r.tilt < 0.5, `resting on the usual teeth (${r.teeth.length}: LR8 to LL8 but the implants’ places), ${r.bub} bubbles, the usual windows over ${r.wins.join(', ')}, along the sleeves (${r.tilt.toFixed(1)}° over)`);
  // the windows: one made 6 mm across, one taken away; the label
  await page.evaluate(() => { const i = document.querySelector('#gWins [data-w="0"] input[data-k=d]'); i.value = '6'; i.dispatchEvent(new Event('change', { bubbles: true })); }); await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ nav: [...document.querySelectorAll('#gNav button')].map((b) => b.textContent.replace(/^\d/, '')), shown: [...document.querySelectorAll('.gpg')].filter((e) => !e.hidden).map((e) => e.dataset.pg), page: APP.S.guide.page }));
  ok(r.nav.join() === 'Sleeves,Insertion,Teeth,Guide,Windows,Label,Make' && r.shown.join() === String(r.page), `the guide designer’s pages, one at a time: ${r.nav.join(' · ')}`);
  await page.click('#gNav [data-pg="1"]'); await page.click('#gNext'); await page.click('#gNext'); await page.waitForTimeout(150); r = await page.evaluate(() => ({ p: APP.S.guide.page, next: document.querySelector('#gNext').textContent, teeth: !document.querySelector('#gTeeth1').closest('.gpg').hidden })); ok(r.p === 3 && r.teeth && r.next === 'Next: Guide →', `Next twice from the sleeves: the teeth it rests on (“${r.next}”)`);
  await page.click('#gNav [data-pg="5"]'); await page.waitForTimeout(150);
  await page.click('#gWins [data-x="3"]'); await page.waitForTimeout(200);
  r = await page.evaluate(() => APP.guideWins().map((w) => [w.fdi, w.d, w.h]));
  ok(JSON.stringify(r) === JSON.stringify([['47', 6, 10], ['45', 5, 10], ['35', 5, 10]]), `the windows set by hand: ${r.map((w) => `${w[0]} Ø${w[1]}`).join(', ')}`);
  await page.click('#gNext'); await page.waitForTimeout(150); await page.fill('#gLabel', 'case 7!'); await page.dispatchEvent('#gLabel', 'change'); await page.waitForTimeout(200);
  r = await page.evaluate(() => [document.querySelector('#gLabel').value, APP.S.guide.label.text]); ok(r[0] === 'CASE 7' && r[1] === 'CASE 7', `the label in capitals, letters it has only (“${r[0]}”)`);
  await page.click('#gNav [data-pg="7"]'); await page.click('#gMake'); await page.waitForFunction(() => APP.S.guide.mesh || APP.S.guide.err, null, { timeout: 240000 }); await ready(); await page.waitForTimeout(800);
  r = await page.evaluate(() => { const G = APP.S.guide; return { err: G.err, closed: G.info && G.info.closed, win: G.info && G.info.windows, pieces: G.info && G.info.pieces, label: G.info && [G.info.label, G.info.labelOf], imps: G.info && G.info.implants, out: document.querySelector('#gOut').innerText, obj: !!APP.r3objs.guide, cuts: ['ax', 'co', 'sa'].some((v) => APP.views[v].cut && APP.views[v].cut.guide && APP.views[v].cut.guide.seg.length) }; });
  ok(!r.err && r.closed && r.win === 3 && r.pieces === 1 && r.label[0] === r.label[1] && r.label[1] === 5 && r.imps.join() === 'LR6,LL6' && /closed/.test(r.out) && r.obj && r.cuts, `the guide for ${r.imps && r.imps.join(' and ')}: closed, one piece, ${r.win} windows, the label’s ${r.label && r.label[0]} letters, in 3D and outlined in the slices` + (r.err || !r.closed || !r.obj || !r.cuts || !/closed/.test(r.out) ? ` — ${JSON.stringify({ err: r.err, closed: r.closed, imps: r.imps, obj: r.obj, cuts: r.cuts, out: r.out.slice(0, 200) })}` : ''));
  await page.screenshot({ path: OUT + 't19-guide.png' });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#gStl')]);
  const fs = require('fs'), path = require('path'), file = path.join(OUT, 't19-guide.stl'); await dl.saveAs(file);
  const ck = await page.evaluate((b64) => { const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); return APP.N.stlCheck(u.buffer); }, fs.readFileSync(file).toString('base64'));
  const head = fs.readFileSync(file).subarray(0, 80).toString('latin1');
  ok(dl.suggestedFilename() === 'surgical-guide-LR6-LL6-BETA-not-for-clinical-use.stl' && /^BETA NOT FOR CLINICAL USE/.test(head) && ck.closed && ck.tris > 1000, `downloaded as ${dl.suggestedFilename()}: read back closed (${ck.tris.toLocaleString('en-GB')} triangles)` + (ck.closed ? '' : ` — ${JSON.stringify(ck).slice(0, 300)}`));
  const txt = await page.evaluate(() => APP.impText(true));
  ok(/^BETA SOFTWARE — NOT FOR CLINICAL USE/.test(txt), 'the plan as text starts by saying it is beta, not for clinical use');
  const repOk = /LR6: Straumann BLX Ø4\.0 × 10 mm RB — T-sleeve Ø5 \(034\.053V4\) at H[246], (short|medium|long) drill \((16|20|24) mm\) with the \+[13] mm handle/.test(txt) && /LL6: Straumann BLX Ø[\d.]+ × 10 mm RB — T-sleeve Ø5 \(034\.053V4\) at H[246]/.test(txt) && /Surgical guide: tooth-supported on the lower scan, resting on LR7 LR5 LR4 LR3 LR2 LR1 LL1 LL2 LL3 LL4 LL5 LL7; path of insertion square to the jaw; wall 3\.0 mm, offset 0\.20 mm/.test(txt) && /labelled CASE 7/.test(txt);
  ok(repOk, 'the report: each implant with its sleeve, drill and handle, and the guide (resting on every tooth there is from LR7 to LL7)' + (repOk ? '' : ' — ' + txt.slice(-900)));
  ok(/Healing abutment: RB\/WB healing abutment, crown, Ø 5 mm, GH 2\.5 \+ AH 2 mm, Ti \(064\.4214S\)/.test(txt), 'the plan as text gives LR6’s healing abutment');
  const [rd] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#gReport')]); const rfile = path.join(OUT, 't19-report.html'); await rd.saveAs(rfile); const rh = fs.readFileSync(rfile, 'utf8');
  ok(rd.suggestedFilename() === 'surgical-report.html' && /⚠ BETA SOFTWARE — NOT FOR CLINICAL USE/.test(rh) && /Surgical report/.test(rh) && (rh.match(/034\.053V4/g) || []).length === 2 && /Screw access \(virtual tooth\)/.test(rh) && /064\.4214S/.test(rh) && /data:image\/png;base64/.test(rh), `the surgical report downloads as a page (${Math.round(rh.length / 1024)} kB, with the views)`);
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
  ok(saved.implants && saved.implants.list.length === 2 && saved.implants.crowns.length === 2 && saved.implants.guide.thick === 3 && saved.implants.guide.wins.length === 3 && saved.implants.guide.label === undefined && saved.implants.list[0].ha === '064.4214S' && saved.implants.list[1].ha === undefined, 'the case keeps the two implants (LR6’s healing abutment with it), the two virtual teeth and the guide’s settings (not the label’s text)');
  await a.close(); a = await open({ width: 1400, height: 900 }); page = a.page; watch(page); await page.evaluate(() => APP.betaAck());
  await page.evaluate((d) => { const c = new APP.N.DentalCase(); c.data.cbct = d; APP.readCase(c); }, saved);
  await page.evaluate(() => APP.loadDemo({ idc: true, missing: [36, 46] })); await a.idle(); await page.waitForFunction(() => APP.S.vol && !APP.S.busy); await page.waitForTimeout(500);
  r = await page.evaluate(() => ({ HA: APP.S.imp.list.map((im) => im.ha), L: APP.S.imp.list.map((im) => [im.fdi, im.line, im.L, im.P.map((x) => +x.toFixed(2))]), C: APP.S.crown.list.map((c) => [c.fdi, c.md]), W: APP.guideWins().length }));
  ok(r.L.length === 2 && r.L[0][0] === '46' && r.L[1][0] === '36' && JSON.stringify(r.L.map((x) => x[3])) === JSON.stringify(saved.implants.list.map((x) => x.P.map((y) => +y.toFixed(2)))) && JSON.stringify(r.C) === JSON.stringify([['46', 11], ['36', 10.4]]) && r.W === 3 && r.HA[0] === '064.4214S' && r.HA[1] === null, `opened again on the same scan: ${r.L.map((x) => x[0]).join(', ')} where they were, the virtual teeth and the windows with them`);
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
