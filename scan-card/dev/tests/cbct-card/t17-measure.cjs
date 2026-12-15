// t17-measure: measuring the canals on the Root canals step, on the demo CBCT (its teeth have straight canals of known length).
// Premolar 45: one canal, measured from the top of its crown to the end of its root — the working length within a millimetre
// of the phantom's own (crown top to root tip), the canal drawn in its colour on the slices and as a line in 3D, the panel's
// working length following "½ mm short"; "Show" turns the slices so the coronal slice holds the whole canal; the Reference tool
// moves where it is measured from (the total follows the tap); the Root end tool carries the canal on to a root end tapped a
// millimetre further, and "Back to the root ends found" undoes it; the measurements copy as text with the tooth number;
// they are kept in a saved case. Molar 36: two canals, named mesial and distal once the tooth number is chosen; a Reference
// tap with one canal chosen sets that canal's point alone.
const { open, ok, OUT, screenOf } = require('./lib.cjs');
let D;
(async () => {
  D = await import('/home/claude/suite/shared/dicom.js');
  const teeth = Object.fromEntries(D.phantomTeeth().map((t) => [t.name, t]));
  const a = await open({ permissions: ['clipboard-read', 'clipboard-write'] }), { page } = a; await a.demo();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
  const pick = async (fdi) => { const t = teeth[fdi], p = [0, 1, 2].map((k) => t.base[k] + t.w[k] * t.crown * 0.5);
    await page.click('.step[data-id=tooth] h3'); await a.idle(); await page.click('#cbTool button[data-v="tooth"]'); await page.evaluate(() => APP.straighten());
    await page.evaluate((z) => { APP.S.cur[2] = Math.round(APP.D.voxelOf(APP.S.vol, 0, 0, z)[2]); APP.crossChanged(); }, p[2]); await page.waitForTimeout(250);
    const [x, y] = await screenOf(page, 'ax', p); await page.mouse.click(x, y); await a.idle(); await page.waitForFunction(() => APP.S.tooth.seg && !document.querySelector('#busy').classList.contains('show'), null, { timeout: 120000 });
    await page.click('.step[data-id=canal] h3'); await a.idle(); await page.waitForFunction(() => APP.S.canal.meas && !document.querySelector('#busy').classList.contains('show'), null, { timeout: 120000 }); await page.waitForTimeout(400); };
  const meas = () => page.evaluate(() => { const M = APP.S.canal.meas; return M && M.canals.map((c) => ({ total: c.total, toEntrance: c.toEntrance, length: c.length, ref: c.ref, entrance: c.entrance, apex: c.apex, reaches: c.reaches, byHand: c.apexByHand, name: c.name, abbr: c.abbr, curve: c.curve && c.curve.angle, widths: c.widths, pts: c.pts })); });
  // ── 45 ──
  await pick(45); const t45 = teeth[45], local = (P) => [t45.u, t45.v, t45.w].map((e) => [0, 1, 2].reduce((s, k) => s + (P[k] - t45.base[k]) * e[k], 0));
  let m = await meas(); const want = t45.crown + 0.1 + t45.root;   // (crown top at its axis to the root's tip: the phantom's canal runs straight down the axis)
  ok(m && m.length === 1 && m[0].reaches && Math.abs(m[0].total - want) < 1.0 && (m[0].curve ?? 0) < 8, `45: one canal, ${m ? m[0].total.toFixed(2) : '?'} mm from the crown's top to the root's end (phantom ${want.toFixed(2)} mm), curve ${m && m[0].curve != null ? m[0].curve.toFixed(1) : '–'}° (straight)`);
  const L = m[0], top = local(L.ref), ap = local(L.apex);
  ok(Math.hypot(top[0], top[1]) < 1.2 && Math.abs(top[2] - (t45.crown + 0.1)) < 0.6 && Math.abs(ap[2] + t45.root) < 1.0 && Math.hypot(ap[0], ap[1]) < 0.8, `its reference is the crown's top (${top.map((x) => x.toFixed(1)).join(', ')}) and its root end the root's tip (${ap.map((x) => x.toFixed(1)).join(', ')}; tooth frame, mm)`);
  const panel = await page.evaluate(() => ({ html: document.querySelector('#cMeas').innerText, tools: [...document.querySelectorAll('#cbTool button')].map((b) => b.textContent), copy: document.querySelector('#cCopy').disabled, three: APP.r3objs.cm ? { items: APP.r3objs.cm.items.length, labels: APP.r3objs.cm.labels.length } : null }));
  const wl = (txt) => { const r = /Working length[^\n]*\n?\s*([\d.]+) mm/.exec(txt); return r ? +r[1] : NaN; };
  ok(Math.abs(wl(panel.html) - (L.total - 1)) < 0.06 && /Curve \(Schneider\)/.test(panel.html) && /Width, coronal/.test(panel.html) && panel.tools.includes('Reference') && panel.tools.includes('Root end') && !panel.copy, `the panel gives the working length 1 mm short (${wl(panel.html)} mm), the curve and widths; the Reference and Root end tools are offered`);
  ok(panel.three && panel.three.items >= 4 && panel.three.labels === 0, `in 3D: the canal's line, the dashed run from the reference, and markers (no name for a single canal) (${JSON.stringify(panel.three)})`);
  await page.click('#cShort button[data-v="0.5"]'); await page.waitForTimeout(150);
  ok(Math.abs(wl(await page.evaluate(() => document.querySelector('#cMeas').innerText)) - (L.total - 0.5)) < 0.06, '“½ mm short” gives the working length half a millimetre short');
  // "Show": the coronal slice holds the canal
  await page.click('#cMeas [data-cshow="0"]'); await page.waitForTimeout(400);
  const sh = await page.evaluate(() => { const c = APP.S.canal.meas.canals[0], v = APP.views.co; return { far: Math.max(...c.pts.map((p) => APP.planeDist(v, p))), pick: APP.S.canal.pick }; });
  ok(sh.far < 0.45 && sh.pick === 0, `“Show” turns the slices so the coronal slice holds the whole canal (furthest point ${sh.far.toFixed(2)} mm from it)`);
  // the canal in its colour on the coronal slice
  await page.screenshot({ path: OUT + 't17-show.png' });
  const px = await page.evaluate(() => { const v = APP.views.co, c = v.cv.getContext('2d').getImageData(0, 0, v.cv.width, v.cv.height).data; let n = 0; for (let i = 0; i < c.length; i += 4) if (Math.abs(c[i] - 196) < 14 && Math.abs(c[i + 1] - 181) < 14 && Math.abs(c[i + 2] - 253) < 14) n++; return n; });
  ok(px > 60, `the canal is drawn on the coronal slice in its colour (${px} pixels)`);
  // the Reference tool: tap 2 mm above the crown's top, on the coronal slice
  await page.click('#cbTool button[data-v="cref"]');
  const refP = [0, 1, 2].map((k) => L.ref[k] + 2 * t45.w[k]); let [x, y] = await screenOf(page, 'co', refP); await page.mouse.click(x, y); await page.waitForTimeout(400);
  m = await meas(); const tapped = await page.evaluate(() => ({ mode: APP.S.canal.refMode, ref: APP.S.canal.meas.canals[0].ref, how: APP.S.canal.meas.canals[0].refHow }));   // (after “Show” the canal is the one chosen: the tap is its own)
  const exp = Math.hypot(...tapped.ref.map((v, k) => v - m[0].entrance[k])) + m[0].length;
  ok(tapped.mode === 'tap' && tapped.how === 'tap' && Math.hypot(...tapped.ref.map((v, k) => v - refP[k])) < 1.2 && Math.abs(m[0].total - exp) < 0.01 && Math.abs(m[0].total - (L.total + 2)) < 0.4, `a tap with the Reference tool 2 mm above the crown: measured from there (${m[0].total.toFixed(2)} mm, was ${L.total.toFixed(2)})`);
  await page.click('#cRef button[data-v="auto"]'); await page.waitForTimeout(250); m = await meas();
  ok(Math.abs(m[0].total - L.total) < 0.01, '“Nearest cusp” goes back to the crown’s top (this phantom’s crowns have no cusps)');
  // the Root end tool: a root end 1 mm on from the one found
  await page.click('#cbTool button[data-v="capex"]');
  const dir = [0, 1, 2].map((k) => L.apex[k] - L.pts[L.pts.length - 9][k]), dl = Math.hypot(...dir), endP = [0, 1, 2].map((k) => L.apex[k] + dir[k] / dl);
  [x, y] = await screenOf(page, 'co', endP); await page.mouse.click(x, y); await page.waitForTimeout(400); m = await meas();
  ok(m[0].byHand && Math.abs(m[0].total - (L.total + 1)) < 0.4, `a root end tapped 1 mm further on: the canal runs to it (${m[0].total.toFixed(2)} mm)`);
  const back = await page.$('#cApexX'); if (back) { await back.click(); await page.waitForTimeout(300); } m = await meas();
  ok(!!back && !m[0].byHand && Math.abs(m[0].total - L.total) < 0.01, '“Back to the root ends found” undoes it');
  // copied as text
  await page.selectOption('#cFdi', '45'); await page.waitForTimeout(250); await page.click('#cCopy'); await page.waitForTimeout(300);
  const clip = await page.evaluate(async () => { try { return await navigator.clipboard.readText(); } catch (e) { const b = document.querySelector('#cCopyBox'); return b ? b.value : ''; } });
  ok(/CBCT, LR5:/.test(clip) && /working length [\d.]+ mm/.test(clip) && /apex locator/.test(clip), `“Copy measurements” gives text for the notes: “${clip.split('\n')[1] || clip}”`);
  // kept in a saved case
  await page.click('#cbTool button[data-v="cref"]'); [x, y] = await screenOf(page, 'co', refP); await page.mouse.click(x, y); await page.waitForTimeout(300);
  const kept = await page.evaluate(() => { const cc = new APP.N.DentalCase(); APP.extendCase(cc); window.__c = cc; return cc.data.cbct.canal; }), total1 = (await meas())[0].total;
  ok(kept && (Array.isArray(kept.ref) || (Array.isArray(kept.refFor) && kept.refFor.length === 1)) && kept.short === 0.5 && kept.fdi === '45', `a saved case keeps the reference tapped, the working length setting and the tooth number (${JSON.stringify({ ref: !!kept.ref, refFor: kept.refFor ? kept.refFor.length : 0, short: kept.short, fdi: kept.fdi })})`);
  await page.click('#cRef button[data-v="auto"]'); await page.click('#cShort button[data-v="1"]'); await page.evaluate(() => APP.readCase(window.__c));
  await page.waitForFunction(() => APP.S.tooth.seg && !APP.S.tooth.seg.error, null, { timeout: 120000 }); await a.idle(); await page.waitForFunction(() => APP.S.canal.meas, null, { timeout: 120000 }); await page.waitForTimeout(400);
  const back2 = await page.evaluate(() => ({ mode: APP.S.canal.refMode, short: APP.S.canal.short, fdi: APP.S.rep.fdi, total: APP.S.canal.meas.canals[0].total, wl: document.querySelector('#cMeas').innerText }));
  ok(back2.mode === 'tap' && back2.short === 0.5 && back2.fdi === '45' && Math.abs(back2.total - total1) < 0.05 && Math.abs(wl(back2.wl) - (total1 - 0.5)) < 0.06, `opened again, the case measures from the same tapped point (${back2.total.toFixed(2)} mm), half a millimetre short, as tooth 45`);
  // ── 36: two canals, named ──
  await page.click('.step[data-id=tooth] h3'); await a.idle(); await page.click('#dClear'); await page.waitForTimeout(300); await pick(36); await page.selectOption('#cFdi', '36'); await page.waitForTimeout(300); m = await meas();
  const t36 = teeth[36], names = m.map((c) => c.name).sort();
  // (each straight canal from the crown's top to where the tooth's outline ends below it, along the tooth's axis: what this outline gives)
  const ends = await page.evaluate((t) => { const cs = APP.S.canal.seg, G = cs.grid, [n0, n1] = G.n, sl = n0 * n1, lo = {}; for (let q = 0; q < cs.inT.length; q++) { if (!cs.inT[q]) continue; const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0, P = [0, 1, 2].map((d) => G.O[d] + G.h * (i * G.u[d] + j * G.v[d] + k * G.w[d])), L = [t.u, t.w].map((e) => [0, 1, 2].reduce((s, kk) => s + (P[kk] - t.base[kk]) * e[kk], 0)); const sd = L[0] < 0 ? 'm' : 'p'; if (!(L[1] >= lo[sd])) lo[sd] = L[1]; } return lo; }, t36);
  const along = (P) => [0, 1, 2].reduce((s, k) => s + (P[k] - t36.base[k]) * t36.w[k], 0), side = (P) => ([0, 1, 2].reduce((s, k) => s + (P[k] - t36.base[k]) * t36.u[k], 0) < 0 ? 'm' : 'p');
  const fit = m.map((c) => ({ total: c.total, want: along(c.ref) - ends[side(c.apex)] }));
  ok(m.length === 2 && names.join(',') === 'distal,mesial' && m.every((c) => c.reaches) && fit.every((f) => Math.abs(f.total - f.want) < 1.0), `36: two canals, named ${names.join(' and ')} with the tooth number, ${fit.map((f) => `${f.total.toFixed(1)} mm (crown top to the outline's end ${f.want.toFixed(1)} mm)`).join(' and ')}`);
  const ref2 = await page.evaluate(() => APP.S.canal.refMode); ok(ref2 === 'auto', 'picking another tooth drops the reference tapped on the first');
  // a reference tapped for one canal: choose the canal's box, then tap with the Reference tool
  const before = await page.evaluate(() => APP.S.canal.meas.canals.map((c) => ({ ref: c.ref, how: c.refHow })));
  await page.click('#cMeas .sum.cm[data-ci="0"] h5'); await page.waitForTimeout(200); await page.click('#cbTool button[data-v="cref"]');
  const m0 = (await meas())[0], top0 = [0, 1, 2].map((k) => m0.ref[k] + 1.5 * t36.w[k]); await page.evaluate(() => APP.alignToCanal(0)); await page.waitForTimeout(300);
  const [x6, y6] = await screenOf(page, 'co', top0); await page.mouse.click(x6, y6); await page.waitForTimeout(400);
  const after = await page.evaluate(() => APP.S.canal.meas.canals.map((c) => ({ ref: c.ref, how: c.refHow, from: document.querySelector('#cMeas').innerText }))), txt = after[0].from;
  ok(after[0].how === 'tap' && after[1].how === before[1].how && Math.hypot(...after[1].ref.map((v, k) => v - before[1].ref[k])) < 1e-6 && /Measured from\s*the point tapped for it/.test(txt), `with the first canal chosen, a Reference tap sets its point alone; the other canal keeps ${before[1].how === 'cusp' ? 'its cusp' : 'the crown’s top over it'}`);
  await page.click('#cRef button[data-v="auto"]'); await page.waitForTimeout(250); ok((await page.evaluate(() => APP.S.canal.meas.canals.every((c) => c.refHow !== 'tap'))), '“Nearest cusp” takes it back');
  await page.screenshot({ path: OUT + 't17-molar.png' });
  ok(!errs.length, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  await a.close();
})().catch((e) => { console.error(e); process.exit(1); });
