// t13-idc: the “ID canal” step — the inferior dental canal outlined on the CBCT. On the demo jaw that has the two canals (a
// deeper phantom whose canals' middle lines are known): each is found by itself on reaching the step and ended at its mental
// foramen; its pink outline is drawn in the three slices on the canal's own wall, in the cross-sections and as a band on the
// panoramic, and as a tube in 3D; the switch in the bar; the distance from the cross-hair; the width; a tap with “Canal
// point” pulls the line through it and one with “Canal end” ends it, by real taps in the slices; Undo; “Straight” draws
// through the taps; Start again; the STL; the case brings the canals back as drawn; another CBCT clears them. On the plain
// demo jaw, which has no canal, none is offered and the jaw with canals is. Nothing here comes from a patient.
const { open, ok, OUT, screenOf } = require('./lib.cjs');
const fs = require('fs');
(async () => {
  const a = await open(), { page, errors } = a;
  const settle = (ms = 400) => page.waitForTimeout(ms), done = async () => { await page.waitForFunction(() => !APP.S.busy && !document.querySelector('#busy').classList.contains('show'), null, { timeout: 300000 }); await a.idle(); await settle(250); };
  /** pixels of a view in the canal's pink */
  const pink = (view) => page.evaluate((view) => { const v = APP.views[view]; if (!v || v.cell.offsetParent === null) return -1; const d = v.ctx.getImageData(0, 0, v.cv.width, v.cv.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2]; if (r > 190 && g < 150 && b > 80 && b < 215 && r - g > 80 && r - b > 30) n++; } return n; }, view);
  const st = () => page.evaluate(() => { const I = APP.S.idc, q = (id) => document.getElementById(id), T = APP.S.demo && APP.S.demo.idc, side = (sd) => { const x = I[sd]; if (!x) return null; if (x.error) return { error: x.error }; let mean = 0, mx = 0; if (T) for (const p of T[sd].line) { const d = APP.D.lineDistance(x.points, p).d; mean += d; mx = Math.max(mx, d); } return { how: x.how, front: x.front, len: x.length, n: x.points.length, mean: T ? mean / T[sd].line.length : null, max: mx, end: x.points[x.points.length - 1], first: x.points[0], fo: T && x.foramen ? Math.hypot(...x.foramen.map((v, k) => v - T[sd].foramen[k])) : null, vis: !!(I.obj[sd] && I.obj[sd].visible), tris: I.mesh[sd] ? I.mesh[sd].indices.length / 3 : 0, width: APP.idcWidth(sd) }; };
    return { right: side('right'), left: side('left'), taps: [I.taps.right.length, I.taps.left.length], ends: [I.ends.right.front, I.ends.right.back, I.ends.left.front, I.ends.left.back].map((x) => !!x), order: I.order.length, tried: I.tried, show: I.show, follow: I.follow, widthSet: I.width, bar: [...q('cbScans').querySelectorAll('button')].map((b) => `${b.dataset.j}:${b.classList.contains('on') ? 'on' : 'off'}`).join(), barHidden: q('cbScans').hidden, status: q('status').textContent, out: q('nOut').innerText, dist: q('nDist').innerText, lead: q('nLead').textContent, read: q('cbRead').textContent, demoBtn: !q('nDemo').hidden, dis: ['nFind', 'nUndo', 'nClear', 'nStl', 'nWidth'].filter((id) => q(id).disabled).join(), tools: [...q('cbTool').querySelectorAll('button')].map((b) => b.textContent).join(), tool: APP.S.tool, stepDone: APP.shell.stepEl('idc').classList.contains('done'), dims: APP.S.vol ? APP.S.vol.dims.join() : '' }; });
  const goTo = (p) => page.evaluate((p) => { APP.S.cur = APP.D.voxelOf(APP.S.vol, ...p).map(Math.round); APP.crossChanged(); }, p);

  // ── before a CBCT, and on a jaw with no canal
  const order = await page.evaluate(() => APP.shell.steps.map((s) => s.id).join());
  ok(order === 'load,view,d3,bone,pano,scans,idc,tooth,replica,canal,implant,guide', `“ID canal” is a step of its own, after the scans; the implants and the guide come last (${order})`);
  await page.evaluate(() => APP.shell.goto('idc')); await settle(); let s = await st();
  ok(/Open the CBCT first/.test(s.lead) && s.dis.includes('nFind') && s.barHidden && !s.demoBtn, 'with no CBCT open the step says to open it first');
  await page.evaluate(() => APP.shell.goto('load')); await a.demo(); let t0 = Date.now(); await page.evaluate(() => APP.shell.goto('idc')); await page.waitForFunction(() => APP.S.idc.tried, null, { timeout: 180000 }); await done(); s = await st();
  ok(s.tried && s.right.error && s.left.error && /No canal could be made out/.test(s.right.error) && /not found/.test(s.out) && s.barHidden && !s.stepDone && /No canal is offered/.test(s.lead), `on the plain demo jaw, which has no canal, it is looked for on reaching the step (${((Date.now() - t0) / 1000).toFixed(1)} s) and none is offered: “${s.status.slice(0, 60)}…”`);
  ok(s.demoBtn && /Canal point/.test(s.tools) && /Canal end/.test(s.tools), 'the demo jaw with canals is offered there, and “Canal point” and “Canal end” are in the bar above the slices');

  // ── the jaw with canals: found by itself
  t0 = Date.now(); await page.click('#nDemo'); await page.waitForFunction(() => APP.S.demo && APP.S.demo.idc && APP.S.idc.tried && APP.S.idc.right && APP.S.idc.left, null, { timeout: 240000 }); await done(); s = await st();
  ok(s.dims === '242,207,154' && s.right.how === 'found' && s.left.how === 'found' && s.right.mean < 0.4 && s.left.mean < 0.4 && s.right.max < 1.6 && s.left.max < 1.6, `“Try the demo jaw with canals” opens it and both canals are found by themselves (${((Date.now() - t0) / 1000).toFixed(1)} s with making the jaw): the true middle lines lie ${s.right.mean.toFixed(2)} and ${s.left.mean.toFixed(2)} mm from them on average`);
  ok(s.right.front === 'foramen' && s.left.front === 'foramen' && s.right.fo < 1.6 && s.left.fo < 1.6 && Math.abs(s.right.len - 33.5) < 3 && Math.abs(s.left.len - 33.5) < 3, `each ends at its mental foramen (${s.right.fo.toFixed(1)} and ${s.left.fo.toFixed(1)} mm from the true openings; ${s.right.len.toFixed(0)} and ${s.left.len.toFixed(0)} mm long: not on into the incisive canal)`);
  ok(/ID canal: right 3\d mm, left 3\d mm/.test(s.status) && /found by itself/.test(s.out) && /the mental foramen \(found\)/.test(s.out) && /as the scan shows/.test(s.out) && /A proposal to check, not a finding/.test(s.out) && s.stepDone && !s.demoBtn, `the step says so: “${s.status}”`);
  ok(s.bar === 'idc:on' && !s.barHidden && s.right.vis && s.left.vis && s.right.tris > 2000 && s.dis === 'nUndo', 'a switch for the ID canal appears in the bar; both tubes show in 3D');
  // the outline in the slices, on the canal's own wall
  const mid = await page.evaluate(() => APP.S.demo.idc.right.line[30]); await goTo(mid); await settle();
  const on = { ax: await pink('ax'), co: await pink('co'), sa: await pink('sa') };
  ok(on.ax > 60 && on.co > 60 && on.sa > 200, `with the cross-hair on the right canal its pink outline is in all three slices (${on.ax}, ${on.co}, ${on.sa} pixels)`);
  const wall = await page.evaluate(() => { const V = APP.S.vol, I = APP.S.idc, y = V.origin[1] + Math.round(APP.S.cur[1]) * V.spacing[1], seg = APP.D.meshCut(I.mesh.right, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [0, y, 0], [0, 1, 0]); let sum = 0, n = 0, cx = 0, cz = 0; for (let q = 0; q < seg.length; q += 3) { sum += APP.D.sampleAt(V, seg[q], seg[q + 1], seg[q + 2]); cx += seg[q]; cz += seg[q + 2]; n++; } return { n, wall: sum / n, middle: APP.D.sampleAt(V, cx / n, y, cz / n) }; });
  ok(wall.n > 30 && wall.wall > 600 && wall.middle < 200, `in the coronal slice the outline runs along the canal’s bright wall (${Math.round(wall.wall)} on average) round its soft middle (${Math.round(wall.middle)})`);
  await page.screenshot({ path: OUT + 't13-idc-found.png' });

  // ── off and on; other steps; the panoramic and the cross-sections
  await page.click('#cbScans [data-j=idc]'); await settle(); s = await st();
  ok(s.bar === 'idc:off' && !s.show && !s.right.vis && (await pink('ax')) === 0 && (await pink('co')) === 0 && (await pink('sa')) === 0 && !/ID canal/.test(s.read) && (await page.evaluate(() => document.querySelector('#nShow .on').dataset.v)) === 'hide', 'the switch takes the canals out of the slices, the 3D view and the read-out; the step shows “Hidden”');
  await page.click('#nShow [data-v=show]'); await settle(); s = await st(); ok(s.bar === 'idc:on' && s.right.vis && (await pink('sa')) > 200, '“Shown” brings them back');
  await page.evaluate(() => APP.shell.goto('view')); await a.idle(); await settle(); ok((await pink('sa')) > 200 && !(await st()).barHidden, 'on the Slices step the outline and the switch are there too');
  await page.evaluate(() => APP.shell.goto('pano')); await a.idle(); await page.click('#pPropose'); await page.waitForFunction(() => APP.S.pano && APP.S.xs.length, null, { timeout: 60000 }); await a.idle(); await settle(600);
  const band = await pink('pan');
  // cross-sections where the right canal runs: 12 mm behind its foramen along the arch
  await page.evaluate(() => { const c = APP.S.arch.curve, p = APP.S.demo.idc.right.line[36]; let bs = 0, bd = 1e9; for (let q = 0; q < c.pts.length; q++) { const d = Math.hypot(c.pts[q][0] - p[0], c.pts[q][1] - p[1]); if (d < bd) { bd = d; bs = c.s[q]; } } APP.S.arch.s = bs; APP.makeXs(); }); await settle(700);
  const xs = await page.evaluate(() => Object.keys(APP.views).filter((k) => APP.views[k].kind === 'xs' && APP.views[k].cell.offsetParent !== null)), xsPx = []; for (const k of xs) xsPx.push(await pink(k));
  ok(band > 500 && xs.length >= 3 && xsPx.every((n) => n > 25), `on the Panoramic step each canal is a pink band along the panoramic (${band} pixels) and a ring in the cross-sections (${xsPx.join(', ')} pixels)`);
  await page.screenshot({ path: OUT + 't13-idc-pano.png' });
  await page.evaluate(() => APP.shell.goto('tooth')); await a.idle(); await settle(); s = await st(); ok(!s.right.vis && s.show, 'on “Pick a tooth” the 3D view is left to the tooth');

  // ── the distance from the cross-hair, and the width
  await page.evaluate(() => APP.shell.goto('idc')); await a.idle();
  await goTo([mid[0], mid[1], mid[2] + 4.2]); await settle(200); s = await st(); const dz = await page.evaluate(([m]) => APP.D.lineDistance(APP.S.idc.right.points, APP.D.worldOf(APP.S.vol, ...APP.S.cur)).d, [mid]);
  const rd = /([\d.]+) mm to the right ID canal/.exec(s.read);
  ok(rd && Math.abs(+rd[1] - (dz - 1.5)) < 0.06 && +rd[1] > 2 && +rd[1] < 3.4 && new RegExp(rd[1].replace('.', '\\.') + ' mm · right').test(s.dist), `the read-out gives the cross-hair’s distance to the canal’s outline: ${rd && rd[1]} mm (${dz.toFixed(2)} mm from its middle less half its 3.0 mm width)`);
  await goTo(mid); await settle(200); s = await st(); ok(/inside the right ID canal/.test(s.read) && /inside the right canal/.test(s.dist), '… and says when the cross-hair is inside it');
  const setRange = (id, v) => page.evaluate(([id, v]) => { const el = document.getElementById(id); el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  const sa3 = await pink('co'); await setRange('nWidth', 4.4); await settle(500); s = await st();
  const rad = await page.evaluate(() => { const I = APP.S.idc, P = I.mesh.right.positions, L = I.right.points; let mx = 0, mn = 9; for (let v = 0; v < P.length / 3 - 2; v += 7) { const d = APP.D.lineDistance(L, [P[3 * v], P[3 * v + 1], P[3 * v + 2]]).d; mx = Math.max(mx, d); mn = Math.min(mn, d); } return [mn, mx]; });
  ok(s.widthSet === 4.4 && s.right.width === 4.4 && s.left.width === 4.4 && rad[0] > 2.05 && rad[1] < 2.25 && (await pink('co')) > sa3 * 1.2 && /4\.4 mm \(set\)/.test(s.out), `the Width slider at 4.4 mm makes both tubes that wide (${rad[0].toFixed(2)} to ${rad[1].toFixed(2)} mm from the line) and the outline with them`);
  await setRange('nWidth', 3); await settle(300);

  // ── guided by taps in the slices
  await page.click('#cbTool [data-v=idc]'); await settle(150);
  const tap = [mid[0], mid[1], mid[2] + 1.5]; await goTo(tap); await settle(250); let xy = await screenOf(page, 'co', tap); await page.mouse.click(xy[0], xy[1]); await page.waitForFunction(() => APP.S.idc.taps.right.length === 1, null, { timeout: 30000 }); await done(); s = await st();
  const dTap = await page.evaluate((p) => APP.D.lineDistance(APP.S.idc.right.points, p).d, tap);
  ok(s.tool === 'idc' && s.taps.join() === '1,0' && s.right.how === 'guided' && dTap < 0.8 && s.left.how === 'found' && /through your points/.test(s.out) && s.order === 1 && s.right.front === 'foramen', `a tap with “Canal point” in the coronal slice, 1.5 mm above the right canal: the tool takes it for the right side and runs the line through it (${dTap.toFixed(2)} mm from the tap); the left is left alone`);
  await page.screenshot({ path: OUT + 't13-idc-tap.png' });
  await page.click('#cbTool [data-v=idcEnd]'); await settle(150);
  const endAt = await page.evaluate(() => APP.S.demo.idc.right.line[44]); await goTo(endAt); await settle(250); xy = await screenOf(page, 'ax', endAt); await page.mouse.click(xy[0], xy[1]); await page.waitForFunction(() => APP.S.idc.ends.right.front, null, { timeout: 30000 }); await done(); s = await st();
  const dEnd = Math.hypot(...s.right.end.map((v, k) => v - endAt[k]));
  ok(s.ends.join() === 'true,false,false,false' && s.right.front === 'tap' && dEnd < 0.4 && s.right.len < 26 && /your point/.test(s.out) && s.order === 2, `a tap with “Canal end” in the axial slice, 11 mm short of the foramen: taken for the front end of the right canal, which now stops there (${dEnd.toFixed(2)} mm from the tap; ${s.right.len.toFixed(0)} mm long)`);
  const backAt = await page.evaluate(() => APP.S.demo.idc.right.line[8]); await goTo(backAt); await settle(250); xy = await screenOf(page, 'ax', backAt); await page.mouse.click(xy[0], xy[1]); await page.waitForFunction(() => APP.S.idc.ends.right.back, null, { timeout: 30000 }); await done(); s = await st();
  ok(s.ends.join() === 'true,true,false,false' && Math.hypot(...s.right.first.map((v, k) => v - backAt[k])) < 0.4 && Math.abs(s.right.len - 18) < 2.5, `another, near the back of the canal: taken for its back end (the line is now ${s.right.len.toFixed(0)} mm long, between the two)`);
  await page.click('#nUndo'); await done(); await page.click('#nUndo'); await done(); await page.click('#nUndo'); await done(); s = await st();
  ok(s.order === 0 && s.taps.join() === '0,0' && s.ends.every((x) => !x) && s.right.how === 'found' && s.right.front === 'foramen' && Math.abs(s.right.len - 33) < 3 && s.dis === 'nUndo', '“Undo point” three times takes them back one by one: the canal is as found again');
  // straight through the taps
  await page.click('#nFollow [data-v=off]'); await settle(200); await page.click('#cbTool [data-v=idc]');
  const pts = await page.evaluate(() => [10, 30, 50].map((j) => { const p = APP.S.demo.idc.left.line[j]; return [p[0], p[1], p[2] + 2]; }));
  for (let i = 0; i < pts.length; i++) { await goTo(pts[i]); await settle(250); xy = await screenOf(page, 'co', pts[i]); await page.mouse.click(xy[0], xy[1]); await page.waitForFunction((n) => APP.S.idc.taps.left.length === n, i + 1, { timeout: 30000 }); await done(); }
  s = await st(); const through = await page.evaluate((pts) => pts.map((p) => APP.D.lineDistance(APP.S.idc.left.points, p).d), pts);
  ok(!s.follow && s.taps.join() === '0,3' && s.left.how === 'drawn' && through.every((d) => d < 0.2) && /drawn through your points/.test(s.out) && s.right.how === 'found', `with “Straight”, three taps 2 mm above the left canal are joined by a smooth line through the taps themselves (within ${Math.max(...through).toFixed(2)} mm); the right canal stays as found`);
  await page.click('#nFollow [data-v=on]'); await done(); s = await st(); const back2 = await page.evaluate((pts) => pts.map((p) => APP.D.lineDistance(APP.S.idc.left.points, p).d), pts);
  ok(s.follow && s.left.how === 'guided' && back2.every((d) => d < 0.8) && s.left.front === 'foramen', '“Follow the scan” again: the line follows the canal, still through those points');

  // ── the STL, the case
  let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#nStl')]); const stl = OUT + 't13-id-canal.stl'; await dl.saveAs(stl);
  const buf = fs.readFileSync(stl), nT = buf.readUInt32LE(80), head = buf.subarray(0, 80).toString('latin1').replace(/\0+$/, ''); let xmin = 1e9, xmax = -1e9, zmin = 1e9, zmax = -1e9; for (let t = 0; t < nT; t++) { const o = 84 + 50 * t + 12, x = buf.readFloatLE(o), z = buf.readFloatLE(o + 8); xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); zmin = Math.min(zmin, z); zmax = Math.max(zmax, z); }
  ok(dl.suggestedFilename() === 'id-canal.stl' && nT === s.right.tris + s.left.tris && /ID canal, LPS mm/.test(head) && xmin < -24 && xmax > 24 && zmin > -27 && zmax < -15, `“Download STL” gives ${dl.suggestedFilename()}: both tubes, ${nT.toLocaleString('en-GB')} triangles in the scan’s coordinates (x ${xmin.toFixed(0)} … ${xmax.toFixed(0)}, z ${zmin.toFixed(0)} … ${zmax.toFixed(0)} mm)`);
  await setRange('nWidth', 3.8); await settle(300);
  const saved = await page.evaluate(async () => { const c = new APP.N.DentalCase(); APP.extendCase(c); const b = await c.toBlob('CBCT Card', { compress: false }); return { idc: c.data.cbct.idc, bytes: Array.from(new Uint8Array(await b.arrayBuffer())) }; }), before = await st();
  ok(saved.idc && saved.idc.width === 3.8 && saved.idc.show === true && saved.idc.right.line.points.length === before.right.n && saved.idc.left.taps.length === 3 && saved.idc.left.line.how === 'guided' && saved.bytes.length < 60000, `the case keeps each canal’s line, how it came about, the points tapped, the width and whether it shows (${(saved.bytes.length / 1024).toFixed(0)} kB)`);
  const b = await open(), p2 = b.page; await p2.evaluate(() => APP.loadDemo({ idc: true })); await p2.waitForFunction(() => APP.S.vol && !APP.S.busy, null, { timeout: 120000 }); await b.idle();
  await p2.evaluate(async (bytes) => { APP.readCase(await APP.N.DentalCase.fromBlob(new Blob([new Uint8Array(bytes)]))); }, saved.bytes); await b.idle(); await p2.waitForTimeout(500);
  const back = await p2.evaluate(() => { const I = APP.S.idc; return { n: [I.right.points.length, I.left.points.length], how: [I.right.how, I.left.how], taps: [I.taps.right.length, I.taps.left.length], width: I.width, tris: [I.mesh.right.indices.length / 3, I.mesh.left.indices.length / 3], bar: document.getElementById('cbScans').innerText.trim(), ran: !!I.ctx, first: I.right.points[0], vis: I.obj.right.visible, slider: +document.getElementById('nWidth').value }; });
  ok(back.n.join() === [before.right.n, before.left.n].join() && back.how.join() === 'found,guided' && back.taps.join() === '0,3' && back.width === 3.8 && back.slider === 3.8 && back.tris[0] > 2000 && /ID canal/.test(back.bar) && !back.ran && back.vis && Math.hypot(...back.first.map((v, k) => v - before.right.first[k])) < 0.02, 'a fresh page with the same CBCT and the saved case: both canals are back as they were drawn, without being looked for again');
  await p2.evaluate(() => APP.shell.goto('idc')); await b.idle(); await p2.waitForTimeout(400);
  ok(await p2.evaluate(() => !APP.S.busy && !APP.S.idc.ctx && /found by itself/.test(document.getElementById('nOut').innerText) && /through your points/.test(document.getElementById('nOut').innerText)), '… and going to the step there does not start the search over them');
  await p2.evaluate(() => APP.shell.goto('load')); await p2.click('#lDemo'); await p2.waitForSelector('#askDlg[open]');   // (asked first: the ID canals would go)
  ok(await p2.evaluate(() => [...document.querySelectorAll('#askDlg li')].length > 0), 'opening another CBCT asks first, listing the work on this one'); await p2.click('#askDlg [data-a=yes]'); await p2.waitForFunction(() => APP.S.loads === 2 && !APP.S.busy, null, { timeout: 120000 }); await b.idle();
  ok(await p2.evaluate(() => !APP.S.idc.right && !APP.S.idc.left && !APP.S.idc.mesh.right && document.getElementById('cbScans').hidden && APP.S.idc.taps.left.length === 0), 'when another CBCT is opened the canals and the points are cleared');
  await b.close();

  // ── start again, and find again
  await page.click('#nClear'); await settle(); s = await st();
  ok(!s.right && !s.left && s.taps.join() === '0,0' && s.barHidden && (await pink('sa')) === 0 && !s.stepDone && s.widthSet === null, '“Start again” removes both canals and every point');
  await page.click('#nFind'); await page.waitForFunction(() => APP.S.idc.right && APP.S.idc.left, null, { timeout: 120000 }); await done(); s = await st();
  ok(s.right.how === 'found' && s.left.how === 'found' && s.right.mean < 0.4 && s.left.mean < 0.4 && s.right.width === 3, '“Find it for me” finds them again');
  ok(errors.concat(b.errors).length === 0, `no errors in either page${errors.concat(b.errors).length ? ': ' + errors.concat(b.errors).slice(0, 3).join(' | ') : ''}`);
  await a.close();
})().catch((e) => { console.error(e); process.exit(1); });
