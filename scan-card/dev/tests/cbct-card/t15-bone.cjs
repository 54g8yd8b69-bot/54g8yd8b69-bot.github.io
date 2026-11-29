// t15-bone: the Bone model step on the demo CBCT — the slices show what is over the threshold, a tap on the jaw makes a closed
// model of it (the same as the library makes), shown in orange in the slices and in 3D; a limit keeps one side; "leave out"
// takes off a tooth tapped; the STL downloads with a plain name, in the scan's coordinates; the taps go into a saved case.
const { open, ok, OUT, screenOf } = require('./lib.cjs');
const fs = require('fs');
(async () => {
  const a = await open(), { page } = a; await a.demo();
  const D = await import('/home/claude/suite/shared/dicom.js'), N = await import('/home/claude/suite/shared/core.js');
  const { vol, truth } = D.makePhantom({ voxel: 0.3 }), teeth = Object.fromEntries(truth.teeth.map((t) => [t.name, t]));
  const info = () => page.evaluate(() => { const b = APP.S.bone; return { T: b.T, tool: APP.S.tool, stale: b.stale, err: b.seg && b.seg.error, info: b.info, keep: b.keep.length, drop: b.drop.length, lead: document.querySelector('#bLead').textContent, stl: document.querySelector('#bStl').disabled, shown: !!(APP.r3objs.bone && APP.r3objs.bone.visible) }; });
  // (tinted pixels: half the grey plus 55% of the tint — yellow keeps red and green close, orange has red well above green)
  const count = (kind) => page.evaluate((kind) => { const c = APP.views.ax.off, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let q = 0; q < d.length; q += 4) { const r = d[q], g = d[q + 1], b = d[q + 2]; if (r - b < 60) continue; if (kind === 'yellow' ? r - g < 30 : r - g > 40) n++; } return n; }, kind);
  const tapOn = async (view, p) => { await page.evaluate((p) => { const q = APP.D.voxelOf(APP.S.vol, ...p); APP.S.cur = q.map((x) => Math.round(x)); APP.crossChanged(); }, p); await page.waitForTimeout(300);
    const [x, y] = await screenOf(page, view, p); await page.mouse.click(x, y); await page.waitForTimeout(300); await a.idle(); await page.waitForFunction(() => !document.querySelector('#busy').classList.contains('show') && APP.S.bone.seg, null, { timeout: 300000 }); await page.waitForTimeout(400); };
  // ── the step, before a tap ──
  await page.click('.step[data-id=bone] h3'); await a.idle(); await page.evaluate(() => { APP.S.cur[2] = Math.round(APP.D.voxelOf(APP.S.vol, 0, 0, -10)[2]); APP.crossChanged(); }); await page.waitForTimeout(500);
  let s = await info(), yellow = await count('yellow');
  ok(s.tool === 'bkeep' && Number.isFinite(s.T) && s.stl && !s.info && /tap the bone you want/i.test(s.lead), `on the step: the Keep tool is on, the threshold is ${s.T}, Download is off; “${s.lead.slice(0, 60)}…”`);
  ok(yellow > 500, `the axial slice shows in yellow what is over the threshold (${yellow} pixels)`);
  // ── keep: a tap on the jaw below 46 ──
  const t46 = teeth[46], pJaw = [t46.base[0], t46.base[1], -14];
  await tapOn('ax', pJaw); s = await info();
  const lib = D.segmentBone(vol, { T: s.T, h: 0.5, keep: [pJaw], bite: (() => { const b = D.biteLevel(vol); return b && { p: b.p, n: b.n }; })(), close: 0.5, fill: true, maxCells: 12e6 });
  ok(s.info && !s.err && s.info.closed && Math.abs(s.info.volume / lib.volume - 1) < 0.03 && s.shown && !s.stl, `a tap on the jaw makes a closed model of it: ${s.info ? (s.info.volume / 1000).toFixed(2) : '?'} cm³ (the library: ${(lib.volume / 1000).toFixed(2)} cm³), ${s.info ? s.info.tris.toLocaleString() : '?'} triangles, shown in 3D, Download on`);
  const orange = await count('orange'), yellow2 = await count('yellow'); ok(orange > 500 && yellow2 < yellow / 4, `the slices now show the bone found in orange (${orange} pixels) and no longer the threshold`);
  const sz = s.info.size; ok(sz[0] > 60 && sz[0] < 76 && sz[2] > 14, `its size: ${sz.map((v) => v.toFixed(0)).join(' × ')} mm (the phantom's jaw is about 72 mm across)`);
  await page.screenshot({ path: OUT + 't15-bone.png' });
  // ── a setting changed: the model is out of date until made again ──
  await page.click('#bClose [data-v="1"]'); s = await info();
  ok(s.stale && s.stl && /changed since/.test(await page.evaluate(() => document.querySelector('#bOut').textContent)), 'changing a setting marks the model out of date and turns Download off');
  await page.click('#bMake'); await a.idle(); s = await info(); ok(!s.stale && !s.stl && s.info, 'Make the model makes it again');
  await page.click('#bClose [data-v="0.5"]'); await page.click('#bMake'); await a.idle();
  const full = (await info()).info;
  // ── a limit: the patient's right of the cross-hair at the midline ──
  await page.evaluate(() => { APP.S.cur[0] = Math.round(APP.D.voxelOf(APP.S.vol, 0, 0, 0)[0]); APP.crossChanged(); });
  await page.selectOption('#bLimX', 'right'); await page.click('#bMake'); await a.idle();
  const half = await page.evaluate(() => { const m = APP.S.bone.mesh, b = APP.N.meshBounds(m); return { max: b.max, min: b.min, vol: APP.S.bone.info.volume }; });
  ok(half.max[0] < 0.6 && half.min[0] < -25 && Math.abs(half.vol / full.volume - 0.5) < 0.08, `“Patient’s right” keeps the half on the right of the cross-hair: x ${half.min[0].toFixed(1)}…${half.max[0].toFixed(1)} mm, ${(half.vol / full.volume * 100).toFixed(0)}% of the whole`);
  await page.selectOption('#bLimX', ''); await page.click('#bMake'); await a.idle();
  // ── leave out: a tap on the far side of the same jaw parts it, where it is thinnest between the two taps ──
  await page.click('#cbTool [data-v="bdrop"]'); const t36 = teeth[36], pFar = [t36.base[0], t36.base[1], -14];
  const before = (await info()).info.volume; await tapOn('ax', pFar); s = await info();
  const keptAt = await page.evaluate(([p, q]) => { const m = APP.S.bone.mesh, b = APP.N.meshBounds(m); return { min: b.min, max: b.max }; }, [pJaw, pFar]);
  ok(s.drop === 1 && s.info && s.info.volume > 0.2 * before && s.info.volume < 0.8 * before && keptAt.max[0] < pFar[0] && keptAt.min[0] < pJaw[0], `a tap with Leave out on the jaw below 36 parts it from the bone kept below 46: ${(before / 1000).toFixed(2)} → ${(s.info.volume / 1000).toFixed(2)} cm³, the model now x ${keptAt.min[0].toFixed(0)}…${keptAt.max[0].toFixed(0)} mm (taps at x ${pJaw[0].toFixed(0)} and ${pFar[0].toFixed(0)})`);
  // ── undo, the STL ──
  await page.click('#bUndo'); await a.idle(); await page.waitForTimeout(300); s = await info(); ok(s.drop === 0 && Math.abs(s.info.volume - before) < 1, 'Undo takes the tap back');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bStl')]); const file = OUT + 't15-bone.stl'; await dl.saveAs(file);
  const buf = fs.readFileSync(file), n = buf.readUInt32LE(80), head = buf.subarray(0, 80).toString('latin1');
  const m = N.cleanMesh(N.parseMesh(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), 'stl'), { keepIslands: true }).mesh, bb = N.meshBounds(m);
  ok(dl.suggestedFilename() === 'bone-model.stl' && buf.length === 84 + 50 * n && n === s.info.tris && /bone model, LPS mm/.test(head) && N.isWatertight(m), `STL ${dl.suggestedFilename()}: ${n.toLocaleString()} triangles, closed, header “${head.replace(/\0+$/, '').trim()}”`);
  ok(Math.abs(bb.min[2] - truth.values.boneBottom) < 0.6, `in the scan's coordinates: its bottom at z ${bb.min[2].toFixed(2)} mm (the phantom's jaw: ${truth.values.boneBottom} mm)`);
  // ── the saved case keeps the taps and settings ──
  const cs = await page.evaluate(() => { const c = APP.boneCase(); APP.boneClear(); const empty = !APP.S.bone.keep.length && !APP.S.bone.mesh; APP.boneFromCase(JSON.parse(JSON.stringify(c))); return { c, empty, keep: APP.S.bone.keep.length, stale: APP.S.bone.stale, close: APP.S.bone.close }; });
  ok(cs.c && cs.c.keep.length === 1 && cs.empty && cs.keep === 1 && cs.close === 0.5, `the case keeps the bone model's taps and settings (${JSON.stringify(cs.c).length} characters), and they come back`);
  const errs = a.errors.filter((e) => !/font/.test(e)); ok(errs.length === 0, 'no page errors ' + errs.slice(0, 3).join(' | '));
  await a.close();
})().catch((e) => { console.error(e); process.exitCode = 1; });
