// t18-audit: what an outside audit of the CBCT tool found, each checked on the demo CBCTs (made-up scans only).
// Angles: a point tapped on top of the one before does not finish an angle (and says which point to tap again); a saved angle
// with an arm of no length is not put back. The 3D surface: once the threshold, the detail or "largest piece" changes, the
// one made is out of date — not downloaded, marked so — until it is made again; the file it writes, read back, is closed with
// no triangles without area. The panoramic: its projection, cross-sections, width, spacing and where they were come back with
// a saved case, and the rulers on the panoramic and a cross-section show again where they were; the list of measurements says
// where each is and brings it back into view (also in a case saved before those settings were kept). Another scan: the canals,
// their measurements and the tooth's number go with the old one — nothing of it is shown, copied, downloaded or saved — and a
// canal result that finishes after the scan changed is dropped. Opening another scan or turning it over asks first when there
// is work on it (keeping it, or going on). The tooth selectors show Palmer notation. On small screens (320 × 568, 844 × 390)
// the slice slider and the 3D buttons are under the image, not over it, and "Enlarge" is a labelled button.
const { open, ok, OUT } = require('./lib.cjs');
(async () => {
  let a = await open(), page = a.page; await a.demo();
  const errs = []; const watch = (p) => p.on('pageerror', (e) => errs.push(String(e))); watch(page);
  const step = async (id) => { await page.evaluate((id) => APP.shell.goto(id), id); await a.idle(); await page.waitForTimeout(250); };
  const tap = async (k, x, y) => { const p = await page.evaluate(([k, x, y]) => { const v = APP.views[k], r = v.cv.getBoundingClientRect(), q = APP.toScreen(v, x, y); return [q[0] + r.left, q[1] + r.top]; }, [k, x, y]); await page.mouse.click(p[0], p[1]); await page.waitForTimeout(120); };
  const tool = (t) => page.click(`#cbTool [data-v=${t}]`);
  const status = () => page.evaluate(() => (document.querySelector('#status') || document.querySelector('.status') || {}).textContent || '');

  // ── angles ──
  await step('view'); await tool('angle'); await tap('ax', 8, 12); await tap('ax', 8, 12);
  let r = await page.evaluate(() => ({ n: APP.S.measures.length, draft: APP.S.draft && APP.S.draft.pts.length }));
  const st = await status();
  await tap('ax', 12, 20); await tap('ax', 12, 20.03);
  const r2 = await page.evaluate(() => ({ n: APP.S.measures.length, draft: APP.S.draft && APP.S.draft.pts.length }));
  ok(r.n === 0 && r.draft === 1 && r2.n === 0 && r2.draft === 2 && /on top of the point before/.test(st), `a second tap on the first point is refused (${r.draft} point kept, “${st.slice(0, 70)}…”), as is a third on top of the corner`);
  await tap('ax', 20, 12); r = await page.evaluate(() => APP.S.measures.map((m) => +m.value.toFixed(1)));
  ok(r.length === 1 && Math.abs(r[0] - 71.6) < 0.3, `a proper third point finishes it: ${r[0]}°`);
  ok(await page.evaluate(() => Number.isNaN(APP.measureValue({ kind: 'angle', pts: [[1, 1], [1, 1], [3, 4]] }))), 'an angle with an arm of no length has no value (not 90°)');
  // the list on the Slices step: a ruler on another slice is brought back by Show, also from behind an enlarged view
  await page.evaluate(() => { APP.S.cur[2] += 12; APP.crossChanged(); APP.S.max = 'co'; APP.shell.goto('view'); }); await page.waitForTimeout(300); await page.click('[data-max=co]').catch(() => {});
  await page.evaluate(() => { APP.S.max = 'co'; APP.syncUI(); }); await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ list: document.querySelector('#vMeas').innerText, shown: Object.values(APP.views).filter((v) => v.cv.offsetHeight).map((v) => (APP.geom(v) || {}).key).includes(APP.S.measures[0].key) }));
  await page.click('#vMeas [data-mgo="0"]'); await page.waitForTimeout(400);
  const r3 = await page.evaluate(() => ({ max: APP.S.max, shown: Object.values(APP.views).filter((v) => v.cv.offsetHeight).map((v) => (APP.geom(v) || {}).key).includes(APP.S.measures[0].key) }));
  ok(/Angle 71\.\d°/.test(r.list) && /axial slice \d+/.test(r.list) && !r.shown && r3.shown && !r3.max, `listed on the Slices step (“${r.list.split('\n').slice(2, 4).join(' ')}”); Show brings its slice back into view`);
  await page.click('#vMeas [data-mdel="0"]'); await page.waitForTimeout(150);
  ok((await page.evaluate(() => APP.S.measures.length)) === 0, 'and ✕ removes it');

  // ── the 3D surface ──
  await step('d3'); await page.click('#tDetail [data-v="0.8"]'); await page.click('#tMake'); await a.idle(); await page.waitForFunction(() => APP.S.surf.mesh);
  r = await page.evaluate(() => ({ dis: document.querySelector('#tStl').disabled, out: document.querySelector('#tOut').innerText, ck: APP.S.surf.info.check, closed: APP.S.surf.info.closed }));
  ok(!r.dis && /closed/.test(r.out) && r.closed && r.ck.repeated === 0 && r.ck.zeroArea === 0 && r.ck.open === 0, `surface made (0.8 mm grid): closed once written — ${r.ck.tris} triangles, ${r.ck.repeated} repeated corners, ${r.ck.zeroArea} without area`);
  for (const [what, act] of [['the threshold', () => page.click('#tTeeth')], ['the detail', () => page.click('#tDetail [data-v="0.3"]')], ['“largest piece”', () => page.click('#tLargest')]]) {
    await act(); await page.waitForTimeout(150);
    r = await page.evaluate(() => ({ dis: document.querySelector('#tStl').disabled, out: document.querySelector('#tOut').innerText }));
    ok(r.dis && /out of date/.test(r.out) && /Make the surface again/.test(r.out), `${what} changed: download off, the surface marked out of date`);
    await page.evaluate(() => { APP.RB.iso.set(APP.S.surf.T); APP.S.r3.iso = APP.S.surf.T; APP.SEG.detail(String(APP.S.surf.info.detail)); APP.S.surf.detail = +APP.S.surf.info.detail; APP.S.surf.largest = false; document.querySelector('#tLargest').checked = false; APP.syncUI(); });
  }
  ok(!(await page.evaluate(() => document.querySelector('#tStl').disabled)), 'set back as it was made: download on again');
  await page.click('#tTeeth'); await page.waitForTimeout(100);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 1500 }).catch(() => null), page.evaluate(() => { const b = document.querySelector('#tStl'); b.disabled = false; b.click(); })]);
  ok(!dl && /make it again/.test(await status()), 'its download handler refuses an out-of-date surface too');
  await page.click('#tMake'); await a.idle(); await page.waitForFunction(() => APP.S.surf.mesh && APP.S.surf.T === APP.S.r3.iso);
  r = await page.evaluate(() => ({ dis: document.querySelector('#tStl').disabled, T: APP.S.surf.T, ck: APP.S.surf.info.check }));
  ok(!r.dis && r.ck.closed, `made again at ${r.T}: download on, closed (${r.ck.tris} triangles)`);

  // ── the panoramic and its rulers, saved and opened again ──
  await step('pano'); await tool('arch');
  for (const [x, y] of [[10, 44], [16, 25], [27, 14], [40, 12], [53, 21], [62, 44]]) await tap('ax', x, y);
  await page.click('#pMode [data-v=max]'); await page.click('#pCount [data-v="5"]');
  for (const [id, v] of [['#pWidth', 40], ['#pStep', 3], ['#pSlab', 7]]) await page.evaluate(([q, v]) => { const e = document.querySelector(q); e.value = v; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); }, [id, v]);
  await page.waitForTimeout(500); await page.waitForFunction(() => APP.S.pano && APP.S.xs.length === 5);
  await tool('dist'); for (const [k, x, y] of [['pan', 34, 12], ['xs2', 14, 14]]) { await tap(k, x, y); await tap(k, x + 10, y); }
  const visible = () => page.evaluate(() => { const S = APP.S, keys = Object.values(APP.views).filter((v) => v.cv && v.cv.offsetHeight).map((v) => (APP.geom(v) || {}).key); return { set: [S.arch.mode, S.arch.count, S.arch.width, S.arch.step, S.arch.slab], n: S.measures.length, shown: S.measures.filter((m) => keys.includes(m.key)).length, list: document.querySelector('#pMeas').innerText, go: document.querySelectorAll('#pMeas [data-mgo]').length }; });
  const before = await visible();
  ok(before.n === 2 && before.shown === 2 && before.go === 2 && /panoramic \(7 mm slab, brightest\)/.test(before.list) && /cross-section at/.test(before.list), `two rulers, on the panoramic and a cross-section, listed with where they are (${before.list.replace(/\s+/g, ' ').slice(0, 120)}…)`);
  const saved = await page.evaluate(async () => { const c = new APP.N.DentalCase(); APP.extendCase(c); const b = await c.toBlob('CBCT Card', { compress: false }); return (await APP.N.DentalCase.fromBlob(b)).data.cbct; });
  ok(saved.archView && saved.archView.mode === 'max' && saved.archView.count === 5 && Array.isArray(saved.cur), `the case keeps the panoramic's settings (${JSON.stringify(saved.archView)}) and the cross-hair`);
  await page.screenshot({ path: OUT + 't18-pano-before.png' });
  const reopen = async (data) => { await a.close(); a = await open(); page = a.page; watch(page); await page.evaluate((d) => { const c = new APP.N.DentalCase(); c.data.cbct = d; APP.readCase(c); }, data); await a.demo(); await step('pano'); await page.waitForTimeout(400); };
  await reopen(saved); const after = await visible();
  ok(JSON.stringify(after.set) === JSON.stringify(before.set) && after.n === 2 && after.shown === 2, `opened again: ${JSON.stringify(after.set)} as saved, both rulers shown where they were (${after.shown} of ${after.n})`);
  await page.screenshot({ path: OUT + 't18-pano-after.png' });
  // a case saved before the panoramic's settings were kept: the rulers are listed, and Show brings each back
  const old = { ...saved }; delete old.archView; delete old.cur;
  await reopen(old); let o = await visible();
  ok(o.n === 2 && o.shown < 2 && o.go === 2, `an older case (no settings kept): ${o.shown} of 2 shown at first, both listed with Show`);
  await page.click('#pMeas [data-mgo="0"]'); await page.waitForTimeout(500); o = await visible(); const panOn = o.shown;
  await page.click('#pMeas [data-mgo="1"]'); await page.waitForTimeout(500); o = await visible();
  ok(panOn >= 1 && o.shown === 2 && o.set[0] === 'max', `Show sets the panoramic back as it was for the first (${panOn} shown) and the cross-section for the second: both shown (${JSON.stringify(o.set)})`);
  // an arch moved since: the ruler says why it is not shown
  await page.evaluate(() => { APP.S.arch.points[0] = [APP.S.arch.points[0][0] + 2, APP.S.arch.points[0][1]]; APP.archChanged(); }); await page.waitForTimeout(300);
  o = await visible(); ok(o.go === 0 && /earlier arch line/.test(o.list), 'with the arch line moved, each ruler says it was made on an earlier one');
  // a saved angle with no arm is dropped
  await reopen({ ...saved, measures: [...saved.measures, { kind: 'angle', key: 'ax:50', view: 'ax', pts: [[5, 5], [5, 5], [9, 9]], value: 90 }, { kind: 'dist', key: 'ax:50', view: 'ax', pts: [[5, 5], [5, 5]], value: 0 }] });
  ok((await page.evaluate(() => APP.S.measures.length)) === 2, 'a saved angle with an arm of no length, and a distance of nothing, are not put back');

  // ── the tooth number in Palmer notation, and another scan ──
  await step('tooth'); await page.click('#dBy [data-v=rules]').catch(() => {});
  const xy = await page.evaluate(() => { const t = APP.S.demo.teeth.find((t) => t.name === 46) || APP.S.demo.teeth[0], p = t.base.map((v, i) => v + t.w[i] * 3.5), q = APP.D.voxelOf(APP.S.vol, ...p); APP.S.cur = q; APP.crossChanged(); return APP.fromVox(APP.views.ax, ...q); });
  await page.waitForTimeout(400); await tool('tooth'); await tap('ax', ...xy); await a.idle(); await page.waitForFunction(() => APP.S.tooth.seg && !APP.S.tooth.seg.error, null, { timeout: 120000 });
  await step('canal'); await page.selectOption('#cFdi', '46'); await page.waitForFunction(() => APP.S.canal.meas && APP.S.canal.mesh, null, { timeout: 120000 }); await a.idle();
  r = await page.evaluate(() => ({ lab: document.querySelector('#cFdi option[value="46"]').textContent, rlab: document.querySelector('#rFdi option[value="11"]').textContent, txt: APP.canalText(), hint: document.querySelector('#rFdi').title, copy: document.querySelector('#cCopy').disabled, stl: document.querySelector('#cStl').disabled }));
  ok(r.lab === 'LR6' && r.rlab === 'UR1' && /CBCT, LR6:/.test(r.txt) && /same one as on the Root canals step/.test(r.hint) && !r.copy && !r.stl, `tooth numbers shown in Palmer notation (46 → ${r.lab}, 11 → ${r.rlab}); the replica step's selector says it is the same number as the canals'`);
  // a canal result finishing after the scan changed is dropped
  r = await page.evaluate(async () => { APP.dropCanal(); const p = APP.findCanal(); APP.S.loads++; await p; const own = APP.canalOwned(); APP.S.loads--; return { seg: !!APP.S.canal.seg, own, obj: !!APP.r3objs.canal }; });
  ok(!r.seg && !r.own && !r.obj, 'a canal result that finishes after the scan changed is dropped (nothing set, nothing drawn)');
  await page.evaluate(() => APP.findCanal()); await a.idle(); await page.waitForFunction(() => APP.S.canal.meas && APP.canalOwned());
  // opening another scan asks first
  await step('load'); await page.click('#lDemo'); await page.waitForSelector('#askDlg[open]');
  r = await page.evaluate(() => ({ items: [...document.querySelectorAll('#askDlg li')].map((l) => l.textContent), title: document.querySelector('#askDlg h4').textContent }));
  ok(r.items.some((x) => /picked tooth \(LR6\)/.test(x)) && r.items.some((x) => /root canals/.test(x)) && r.items.some((x) => /panoramic/.test(x)), `“Open the demo” with work on the scan asks first, listing it: ${r.items.join('; ')}`);
  await page.screenshot({ path: OUT + 't18-ask.png' });
  await page.click('#askDlg [data-a=no]'); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ dlg: !!document.querySelector('#askDlg'), canal: APP.canalOwned(), fdi: APP.S.rep.fdi }));
  ok(!r.dlg && r.canal && r.fdi === '46', '“Keep this scan” leaves everything as it was');
  const dims0 = await page.evaluate(() => APP.S.vol.dims.join());
  await page.evaluate(() => APP.loadDemo({ idc: true })); await a.idle(); await page.waitForFunction((d) => APP.S.vol && APP.S.vol.dims.join() !== d, dims0);
  r = await page.evaluate(async () => { const c = new APP.N.DentalCase(); APP.extendCase(c); return { fdi: APP.S.rep.fdi, sel: [document.querySelector('#cFdi').value, document.querySelector('#rFdi').value], seg: !!APP.S.canal.seg, meas: !!APP.S.canal.meas, obj: !!APP.r3objs.canal, txt: APP.canalText(), stl: document.querySelector('#cStl').disabled, copy: document.querySelector('#cCopy').disabled, saved: c.data.cbct.canal, taps: APP.S.canal.refFor.length + APP.S.canal.apex.length, box: document.querySelector('#cCopyWrap').innerHTML }; });
  ok(!r.fdi && r.sel.join() === ',' && !r.seg && !r.meas && !r.obj && !r.txt && r.stl && r.copy && !r.saved && !r.taps && !r.box, `another scan opened: the old canals, their measurements, taps and the tooth number are gone; nothing to copy, download or save (${JSON.stringify(r)})`);
  // with work on it, the dialog's "Open it" goes ahead
  await step('view'); await tool('dist'); await tap('ax', 16, 20); await tap('ax', 26, 20);
  await step('load'); await page.click('#lDemo'); await page.waitForSelector('#askDlg[open]'); await page.click('#askDlg [data-a=yes]'); await a.idle(); await page.waitForTimeout(400);
  r = await page.evaluate((d) => ({ n: APP.S.measures.length, deep: APP.S.vol.dims.join() === d }), dims0);
  ok(r.n === 0 && r.deep, '“Open it, clear this work” opens the other scan');
  // turning a scan over (one whose files do not say which way up it is) asks too, and the warning is plain
  await page.evaluate(() => { APP.S.vol.guessed = true; APP.syncInfo(); });
  r = await page.evaluate(() => ({ flip: !document.querySelector('#lFlip').hidden, warn: (document.querySelector('#lOrder') || {}).textContent || '' }));
  ok(r.flip && /do not say which way up/.test(r.warn), `a scan of guessed order: “Flip top to bottom” shown, with a warning (“${r.warn.slice(0, 60)}…”)`);
  await step('view'); await tap('ax', 16, 20); await tap('ax', 26, 20); await step('load');
  await page.click('#lFlip'); await page.waitForSelector('#askDlg[open]'); await page.keyboard.press('Escape'); await page.waitForTimeout(250);
  ok(!(await page.evaluate(() => APP.S.vol.flipped)) && (await page.evaluate(() => APP.S.measures.length)) === 1, 'Escape on the question: not turned over, the measurement kept');
  await page.click('#lFlip'); await page.waitForSelector('#askDlg[open]'); await page.click('#askDlg [data-a=yes]'); await a.idle(); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ flipped: !!APP.S.vol.flipped, n: APP.S.measures.length, warn: (document.querySelector('#lOrder') || {}).textContent || '' }));
  ok(r.flipped && r.n === 0 && /You turned this scan over/.test(r.warn), 'turned over once agreed: work cleared, and the warning says it was turned');
  await a.close();

  // ── small screens ──
  for (const [w, h] of [[320, 568], [844, 390]]) {
    const b = await open({ width: w, height: h }); watch(b.page); await b.demo(); const p = b.page;
    for (const id of ['view', 'pano']) {
      await p.evaluate((id) => APP.shell.goto(id), id); await b.idle(); await p.waitForTimeout(500);
      const L = await p.evaluate(() => { const R = (e) => e.getBoundingClientRect(), hit = (x, y) => document.elementFromPoint(x, y);
        const out = [];
        for (const v of Object.values(APP.views)) { if (!v.cv.offsetHeight) continue; const c = R(v.cv);
          if (v.slider) { const s = R(v.slider); out.push(['slider', v.id, s.top >= c.bottom - 0.5]); }
          const mx = v.cell.querySelector('[data-max]'); if (mx) { const m = R(mx); out.push(['enlarge', v.id, m.width >= 28 && m.height >= 22]); } }
        const r3 = document.querySelector('.vp[data-v=r3]'); if (r3 && r3.offsetHeight) { const st = R(r3.querySelector('.r3stage')), bt = R(r3.querySelector('.r3b')); out.push(['3d buttons', 'r3', bt.top >= st.bottom - 0.5]); }
        return out; });
      const bad = L.filter((x) => !x[2]);
      ok(L.length > 3 && !bad.length, `${w} × ${h}, ${id}: sliders and 3D buttons under their images, Enlarge buttons big enough (${L.length} checked${bad.length ? '; wrong: ' + JSON.stringify(bad) : ''})`);
      await p.screenshot({ path: OUT + `t18-${w}x${h}-${id}.png` });
    }
    await p.evaluate(() => APP.shell.goto('view')); await b.idle();
    await p.click('[data-max=ax]'); await p.waitForTimeout(400);
    let m = await p.evaluate(() => ({ max: APP.S.max, lab: document.querySelector('[data-max=ax]').textContent, co: !!document.querySelector('.vp[data-v=co]').offsetHeight }));
    await p.click('[data-max=ax]'); await p.waitForTimeout(300);
    const m2 = await p.evaluate(() => ({ max: APP.S.max, co: !!document.querySelector('.vp[data-v=co]').offsetHeight }));
    ok(m.max === 'ax' && /All views/.test(m.lab) && !m.co && !m2.max && m2.co, `${w} × ${h}: “Enlarge” fills the space with the axial view and reads “All views” until pressed again`);
    await b.close();
  }
  { const b = await open(); await b.demo(); const lab = await b.page.evaluate(() => document.querySelector('[data-max=ax]').innerText.trim()); ok(/Enlarge/.test(lab), `on a desktop screen the button reads “${lab}”`); await b.close(); }
  ok(!errs.length, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
