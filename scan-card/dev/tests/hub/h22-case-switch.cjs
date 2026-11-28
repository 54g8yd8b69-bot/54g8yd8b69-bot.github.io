// Scan Card: one case's CBCT work never reaches another (audit F01, F05, F06, F07), through the real hub and its CBCT tab.
//   F01 · case A (an upper scan, a CBCT, a 5 mm distance, a 13-point arch) is saved; case B (another upper scan, no CBCT) is
//         opened, the CBCT tab visited, B saved: B's file and the CBCT tab hold nothing of A's. Also a rapid A → B switch, a
//         read of the CBCT tab that is still under way when B opens, and every scan replaced by another file (A's CBCT work is
//         put aside, not carried, and comes back only when asked). A reopened, its CBCT opened again: A's marks come back.
//   F05 · a CBCT with no slice positions, turned over, a 7 mm distance, saved; reopened: a wrong CBCT first (the work waits),
//         then the right one: turned over again by itself, the mark on the same voxels with the same value. Another case
//         lets the waiting work go. An older case (fingerprint of the scan as shown) comes back the same way.
//   F06 · that case has no scan at all: it saves, it is kept in the browser for “Resume”, and it reopens.
//   F07 · a two-arch case with its lower mesh taken out of the zip is refused, naming the lower scan; the open case is
//         untouched; complete one- and two-arch cases (also one written the older way) open.
// All scans are made up here (the demo arches) and every CBCT is a synthetic test file: nothing from a patient.
const { openHub, ok, OUT } = require('./lib.cjs');
const fs = require('fs');
const CB = '/home/claude/suite/dev/data/cbct/';
(async () => {
  const N = await import('/home/claude/suite/shared/core.js');
  fs.mkdirSync(OUT, { recursive: true });
  const dA = N.makeDemoPair({ res: 0.5 }), dB = N.makeDemoPair({ res: 0.75 });
  const zipOf = async (items, o = {}) => { const c = new N.DentalCase(); for (const [role, mesh] of items) c.add({ role, name: `synthetic ${role}`, mesh }); if (o.data) c.data = o.data; return Buffer.from(await (await c.toBlob('Test')).arrayBuffer()); };
  const put = (name, buf) => { fs.writeFileSync(OUT + name, buf); return OUT + name; };
  const fA = put('h22-A.zip', await zipOf([['upper-scan', dA.upper]])), fB = put('h22-B.zip', await zipOf([['upper-scan', dB.upper]]));
  const fAB = put('h22-AB.zip', await zipOf([['upper-scan', dA.upper], ['lower-scan', dA.lower]]));
  { // the same two-arch case with the lower mesh taken out (case.json still declares it)
    const ents = await N.unzip(new Blob([fs.readFileSync(fAB)])), man = JSON.parse(new TextDecoder().decode(ents.find((e) => e.name === 'case.json').data)), low = man.items.find((i) => i.role === 'lower-scan').file;
    put('h22-AB-nolower.zip', Buffer.from(await (await N.zipFiles(ents.filter((e) => e.name !== low))).arrayBuffer()));
    // and written the older way: no frame, no item meta, a case.json without the newer fields
    const old = { format: 'notile-case', version: 1, created: '2025-01-01T00:00:00.000Z', modified: '2025-01-01T00:00:00.000Z', app: 'Model Card', items: man.items.map(({ meta, ...it }) => it), data: {} };
    put('h22-AB-old.zip', Buffer.from(await (await N.zipFiles([{ name: 'case.json', data: JSON.stringify(old) }, ...ents.filter((e) => e.name !== 'case.json')])).arrayBuffer()));
  }
  const readZip = async (file) => { const ents = await N.unzip(new Blob([fs.readFileSync(file)])), j = JSON.parse(new TextDecoder().decode(ents.find((e) => e.name === 'case.json').data)), c = await N.DentalCase.fromBlob(new Blob([fs.readFileSync(file)])); return { j, c, nV: (role) => { const it = c.get(role); return it ? it.mesh.positions.length / 3 : 0; } }; };
  const nVA = dA.upper.positions.length / 3, nVB = dB.upper.positions.length / 3;

  const a = await openHub(), { page } = a;
  const busyDone = () => page.waitForFunction(() => !document.querySelector('#busy').classList.contains('show'), null, { timeout: 120000 });
  const openFile = async (file) => { await page.setInputFiles('input[data-ss=file]', file); await page.waitForTimeout(250); await busyDone(); await a.settle(); };
  const save = async (name) => { const [dc] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#topBtns button:nth-child(2)')]); const f = OUT + name; await dc.saveAs(f); return f; };
  const openCT = async (fr, what) => { await fr.setInputFiles(what.endsWith('.dcm') ? '#lFilesIn' : '#lFolderIn', CB + what); await fr.waitForFunction(() => APP.S.vol && !APP.S.busy, null, { timeout: 120000 }); await a.idle(fr); };
  // a distance of `len` mm on an axial slice and a 13-point arch, made the way the tools make them
  const addWork = (fr, len, arch = true) => fr.evaluate(([len, arch]) => { const V = APP.S.vol, [nx, ny, nz] = V.dims, [sx, sy] = V.spacing, K = Math.round(nz * 0.3); APP.S.cur = [nx / 2, ny / 2, K]; APP.crossChanged();
    const a0 = nx * sx * 0.3, b0 = ny * sy * 0.45, m = { kind: 'dist', key: 'ax:' + K, view: 'ax', pts: [[a0, b0], [a0 + len, b0]] }; m.value = APP.measureValue(m); APP.S.measures.push(m);
    if (arch) { const P = []; for (let i = 0; i < 13; i++) { const t = i / 12; P.push([V.origin[0] + nx * sx * (0.15 + 0.7 * t), V.origin[1] + ny * sy * (0.3 + 0.4 * Math.sin(Math.PI * t))]); } APP.S.arch.points = P; APP.archChanged(); }
    APP.invalidate(); return { value: m.value, K, fp: APP.fingerprint() }; }, [len, arch]);
  // where a distance lies: the voxels under its two ends, and what they read (the same anatomy shows the same values)
  const under = (fr, i) => fr.evaluate((i) => { const m = APP.S.measures[i], V = APP.S.vol; if (!m) return null; const K = +m.key.split(':')[1]; APP.S.cur = [APP.S.cur[0], APP.S.cur[1], K];
    return { value: +m.value.toFixed(6), key: m.key, flipped: !!V.flipped, ends: m.pts.map(([p, q]) => { const v = APP.toVox(APP.views.ax, p, q).map(Math.round); return [...v, V.data[v[0] + V.dims[0] * (v[1] + V.dims[1] * v[2])]]; }) }; }, i);
  const ctState = (fr) => fr.evaluate(() => ({ vol: !!APP.S.vol, measures: APP.S.measures.length, arch: APP.S.arch.points.length, pending: !!APP.S.pending, grid: !document.getElementById('cb').hidden, series: APP.S.series.length }));

  // ── F01: case A, then case B ──
  await openFile(fA); ok(await page.evaluate((n) => APP.scans.has('upper') && APP.scans.upper.raw.positions.length / 3 === n, nVA), 'case A opens (a made-up upper scan)');
  let fr = await a.go('cbct'); await openCT(fr, 'a-explicit');
  const wA = await addWork(fr, 5); ok(Math.abs(wA.value - 5) < 1e-9, `on its CBCT tab: a synthetic CBCT, a ${wA.value} mm distance and a 13-point arch`);
  await a.go('scans'); const zA = await save('h22-saved-A.zip'), A = await readZip(zA);
  ok(A.j.data.cbct && A.j.data.cbct.measures.length === 1 && A.j.data.cbct.arch.length === 13 && A.j.data.cbct.volume === wA.fp && A.j.data.cbct.version === 2 && A.nV('upper-scan') === nVA, 'A saved: its upper scan, and in the CBCT part one distance, 13 arch points and the CBCT’s fingerprint (version 2: which scan, and which way up)');
  await openFile(fB);
  ok(await page.evaluate((n) => APP.scans.upper.raw.positions.length / 3 === n, nVB), 'case B opens (a different upper scan, no CBCT)');
  fr = await a.go('cbct'); const sB = await ctState(fr);
  ok(!sB.vol && !sB.measures && !sB.arch && !sB.pending && !sB.grid && !sB.series, `B’s CBCT tab is empty: no volume, no distance, no arch, nothing waiting (${JSON.stringify(sB)})`);
  await a.go('scans'); const zB = await save('h22-saved-B.zip'), B = await readZip(zB);
  ok(B.j.data.cbct === undefined && B.j.items.length === 1 && B.j.items[0].role === 'upper-scan' && B.nV('upper-scan') === nVB && !JSON.stringify(B.j).includes(wA.fp), `B’s saved file holds only B: ${B.j.items.length} item (${B.j.items.map((i) => i.role)}, ${B.nV('upper-scan').toLocaleString('en-GB')} vertices — A’s had ${nVA.toLocaleString('en-GB')}), no CBCT part, no trace of A’s fingerprint; data keys: [${Object.keys(B.j.data)}]`);

  // ── reopen A: its marks come back once its CBCT is opened ──
  await openFile(zA); fr = await a.go('cbct'); const wait = await ctState(fr);
  ok(!wait.vol && wait.pending && /saved CBCT work \(1 measurement, an arch/.test(await fr.evaluate(() => document.getElementById('lInfo').textContent)), 'A reopened: its CBCT work waits for its CBCT, and the Open step says so');
  await openCT(fr, 'a-explicit'); const back = await ctState(fr), mA = await under(fr, 0);
  ok(back.measures === 1 && back.arch === 13 && !back.pending && Math.abs(mA.value - 5) < 1e-9, `A’s CBCT opened again: the 5 mm distance and the 13-point arch are back (${back.measures} distance, ${back.arch} points)`);

  // ── a rapid A → B switch: B opened straight after A, before anything settles ──
  await a.go('scans'); await page.setInputFiles('input[data-ss=file]', zA); await page.setInputFiles('input[data-ss=file]', fB); await page.waitForTimeout(400); await busyDone(); await a.settle();
  fr = await a.go('cbct'); const r1 = await ctState(fr); await a.go('scans'); const zB2 = await save('h22-saved-B2.zip'), B2 = await readZip(zB2);
  ok(!r1.vol && !r1.measures && !r1.arch && !r1.pending && B2.j.data.cbct === undefined && B2.nV('upper-scan') === nVB, 'A then B at once: B’s tab and B’s file are still clear of A’s CBCT work');

  // ── a read of the CBCT tab under way when another case opens: it is dropped ──
  await openFile(zA); fr = await a.go('cbct'); await openCT(fr, 'a-explicit'); await a.go('scans');
  const race = await page.evaluate(async () => {
    const f = APP.F.cbct; f.sig = APP.sigFor(APP.TOOLS.find((t) => t.id === 'cbct'));   // (as if the tab were left now)
    const pulling = APP.pull('cbct'); const B = new APP.N.DentalCase(); B.add({ role: 'upper-scan', name: 'other', mesh: APP.N.makeDemoPair({ res: 0.9 }).upper }); APP.scans.useCase(B);
    await pulling; const c = APP.buildCase(); return { cbct: c.data.cbct === undefined, basis: APP.H.basis.cbct === undefined, master: APP.scans.toCase().data.cbct === undefined };
  });
  ok(race.cbct && race.master, `a read of A’s CBCT tab that finishes after B opened is dropped: neither B’s case nor the hub’s copy of it gets A’s work (${JSON.stringify(race)})`);
  // two of the hub's hand-overs to the CBCT tab in quick succession (A's work, then B's empty one): the later one wins
  await page.evaluate(async () => { const api = APP.F.cbct.api, A = new APP.N.DentalCase(); A.data.cbct = { version: 2, volume: 'x', measures: [{ kind: 'dist', key: 'ax:1', view: 'ax', pts: [[0, 0], [1, 0]], value: 1 }] };
    const ba = await A.toBlob('t', { compress: false }), bb = await new APP.N.DentalCase().toBlob('t', { compress: false }); await Promise.all([api.importCase(ba), api.importCase(bb)]); });
  const late = await ctState(fr); ok(!late.pending && !late.measures && !late.vol, `two hand-overs at once (A’s work, then B’s nothing): the later one wins, nothing of A’s is left waiting (${JSON.stringify(late)})`);

  // ── every scan replaced by another file: A's CBCT work is put aside, not carried ──
  await openFile(zA); fr = await a.go('cbct'); await openCT(fr, 'a-explicit'); await a.go('scans');
  const fBup = put('h22-B-upper.stl', Buffer.from(N.stlBinary(dB.upper, null, 'synthetic upper')));
  await page.setInputFiles('input[data-ss=file]', fBup); await page.waitForFunction(() => !document.querySelector('#busy').classList.contains('show') && APP.scans.upper && APP.scans.upper.raw.positions.length / 3 !== 0, null, { timeout: 60000 }); await page.waitForTimeout(300);
  const toastT = await page.evaluate(() => document.getElementById('hubToast').textContent), rep = await page.evaluate(() => ({ cbct: APP.buildCase().data.cbct === undefined, parked: !!(APP.H.parked && APP.H.parked.tools.cbct) }));
  ok(rep.cbct && rep.parked && /put aside/.test(toastT), `A’s upper scan replaced by another file: the case no longer holds A’s CBCT work; it is put aside, and the hub says so (“${toastT.slice(0, 70)}…”)`);
  fr = await a.go('cbct'); const offerT = await page.evaluate(() => document.getElementById('offer').classList.contains('show') ? document.getElementById('offer').textContent : ''), r2 = await ctState(fr);
  ok(/put aside/.test(offerT) && /Bring it back/.test(offerT) && !r2.vol && !r2.measures, 'the CBCT tab is empty and offers to bring the work back (only if it is the same patient)');
  if (await page.$('#offer.show button[data-a=go]')) { await page.click('#offer button[data-a=go]'); await a.settle(); await page.waitForTimeout(300); }
  const r3 = await ctState(fr), kept = await page.evaluate(() => APP.buildCase().data.cbct);
  ok(r3.pending && kept && kept.measures.length === 1 && kept.arch.length === 13, '“Bring it back”: the work is in the case again, waiting for its CBCT');
  const errs1 = a.errors.filter((e) => !/font-src/.test(e)); ok(errs1.length === 0, 'no page errors ' + errs1.slice(0, 3).join(' | '));
  await a.close();

  // ── F05 + F06: a CBCT with no slice positions, turned over, measured, saved with no scan at all ──
  const b = await openHub(), p2 = b.page;
  const busy2 = () => p2.waitForFunction(() => !document.querySelector('#busy').classList.contains('show'), null, { timeout: 120000 });
  const openFile2 = async (file) => { await p2.setInputFiles('input[data-ss=file]', file); await p2.waitForTimeout(250); await busy2(); await b.settle(); };
  const openCT2 = async (fr, what) => { await fr.setInputFiles(what.endsWith('.dcm') ? '#lFilesIn' : '#lFolderIn', CB + what); await fr.waitForFunction(() => APP.S.vol && !APP.S.busy, null, { timeout: 120000 }); await b.idle(fr); };
  const save2 = async (name) => { const [dc] = await Promise.all([p2.waitForEvent('download', { timeout: 60000 }), p2.click('#topBtns button:nth-child(2)')]); const f = OUT + name; await dc.saveAs(f); return f; };
  let f2 = await b.go('cbct'); await openCT2(f2, 'p-mfnopos.dcm');
  ok(await f2.evaluate(() => APP.S.vol.guessed && !document.getElementById('lFlip').hidden), 'a CBCT whose files give no slice positions: “Flip top to bottom” is offered');
  const fp0 = await f2.evaluate(() => APP.fingerprint()); await f2.evaluate(() => document.getElementById('lFlip').click()); await b.idle(f2);
  const fp1 = await f2.evaluate(() => ({ fp: APP.fingerprint(), shown: APP.fpAs ? APP.fpAs(APP.S.vol, true) : null, flipped: !!APP.S.vol.flipped }));
  ok(fp1.flipped && fp1.fp === fp0 && fp1.shown !== fp0, 'turned over: the scan’s fingerprint (which scan it is) stays the same; only the way up changes');
  const w7 = await addWork(f2, 7, false), m0 = await under(f2, 0);
  await b.go('scans'); const noScan = await p2.evaluate(() => !APP.scans.has('upper') && !APP.scans.has('lower'));
  const z7 = await save2('h22-saved-flip.zip'), F7 = await readZip(z7);
  ok(noScan && F7.j.items.length === 0 && F7.j.data.cbct && F7.j.data.cbct.flipped === true && F7.j.data.cbct.volume === fp0 && F7.j.data.cbct.measures.length === 1 && Math.abs(F7.j.data.cbct.measures[0].value - 7) < 1e-9,
    `with no scan at all, “Save case” saves the CBCT work: 0 meshes, version ${F7.j.data.cbct.version}, flipped ${F7.j.data.cbct.flipped}, one ${w7.value} mm distance`);
  await p2.waitForTimeout(2600); const st = await p2.evaluate(async () => { const s = await APP.N.unstashCase(); return s && s.dcase.data.cbct ? s.dcase.data.cbct.measures.length : -1; });
  ok(st === 1, 'and it is kept in this browser for “Resume last case” (the autosave no longer needs a scan)');
  await p2.reload(); await p2.waitForFunction(() => window.APP && APP.scans, null, { timeout: 60000 });
  const offered = await p2.waitForFunction(() => !document.querySelector('[data-ss=resume]').hidden, null, { timeout: 15000 }).then(() => true, () => false);
  if (offered) { await p2.click('[data-ss=resume]'); await busy2(); await b.settle(); }
  f2 = offered ? await b.go('cbct') : null; const res = f2 ? await ctState(f2) : null;
  ok(offered && res && res.pending && !res.vol, 'Scan Card opened again in the same browser offers “Resume last case”, and the CBCT-only case resumes with its work waiting for its CBCT');
  await b.close();

  const c = await openHub(), p3 = c.page;
  const busy3 = () => p3.waitForFunction(() => !document.querySelector('#busy').classList.contains('show'), null, { timeout: 120000 });
  await p3.setInputFiles('input[data-ss=file]', z7); await p3.waitForTimeout(250); await busy3(); await c.settle();
  let f3 = await c.go('cbct'); ok((await ctState(f3)).pending, 'the CBCT-only case reopens: its work waits for its CBCT');
  await f3.setInputFiles('#lFolderIn', CB + 'a-explicit'); await f3.waitForFunction(() => APP.S.vol && !APP.S.busy, null, { timeout: 120000 }); await c.idle(f3);
  const wrong = await ctState(f3), note = await f3.evaluate(() => document.getElementById('lInfo').textContent);
  ok(wrong.pending && wrong.measures === 0 && /different scan/.test(note), 'a wrong CBCT opened first: nothing is put on it, and the work keeps waiting (the Open step says this one is a different scan)');
  const zW = await (async () => { await c.go('scans'); const [dc] = await Promise.all([p3.waitForEvent('download', { timeout: 60000 }), p3.click('#topBtns button:nth-child(2)')]); const f = OUT + 'h22-saved-wrong.zip'; await dc.saveAs(f); return f; })(), W = await readZip(zW);
  ok(W.j.data.cbct && W.j.data.cbct.volume === fp0 && W.j.data.cbct.measures.length === 1, 'saved meanwhile, the case still holds its own CBCT work, unchanged');
  f3 = await c.go('cbct'); await f3.setInputFiles('#lFilesIn', CB + 'p-mfnopos.dcm'); await f3.waitForFunction(() => APP.S.vol && !APP.S.busy && APP.S.vol.dims[2] > 0, null, { timeout: 120000 }); await c.idle(f3); await p3.waitForTimeout(300);
  const m1 = await under(f3, 0), right = await ctState(f3);
  ok(!right.pending && right.measures === 1 && m1.flipped && m1.key === m0.key && Math.abs(m1.value - m0.value) < 1e-9 && JSON.stringify(m1.ends) === JSON.stringify(m0.ends),
    `then the right CBCT: turned over by itself, and the ${m1.value} mm distance lies on the same voxels reading the same values (${JSON.stringify(m1.ends)})`);
  // an older case: its fingerprint was taken of the scan as shown (turned over) and it has no “flipped”
  const old = await f3.evaluate(async () => { const v = APP.S.vol, d = { version: 1, volume: APP.fpAs ? APP.fpAs(v, true) : APP.fingerprint(), measures: JSON.parse(JSON.stringify(APP.S.measures)) }, cs = new APP.N.DentalCase(); cs.data.cbct = d; return Array.from(new Uint8Array(await (await cs.toBlob('old')).arrayBuffer())); });
  const zOld = put('h22-old-flipped.zip', Buffer.from(old)); await c.go('scans'); await p3.setInputFiles('input[data-ss=file]', zOld); await p3.waitForTimeout(250); await busy3(); await c.settle();
  f3 = await c.go('cbct'); await f3.setInputFiles('#lFilesIn', CB + 'p-mfnopos.dcm'); await f3.waitForFunction(() => APP.S.vol && !APP.S.busy, null, { timeout: 120000 }); await c.idle(f3); await p3.waitForTimeout(300);
  const m2 = await under(f3, 0);
  ok(m2 && m2.flipped && JSON.stringify(m2.ends) === JSON.stringify(m0.ends), 'an older case (version 1, fingerprint of the scan as it was shown, turned over) comes back the same way');
  // waiting work is let go when another case opens
  await c.go('scans'); await p3.setInputFiles('input[data-ss=file]', z7); await p3.waitForTimeout(250); await busy3(); await c.settle(); f3 = await c.go('cbct');
  await c.go('scans'); await p3.setInputFiles('input[data-ss=file]', fB); await p3.waitForTimeout(250); await busy3(); await c.settle(); f3 = await c.go('cbct');
  ok(!(await ctState(f3)).pending && (await p3.evaluate(() => APP.buildCase().data.cbct === undefined)), 'work waiting for its CBCT is let go when a different case is opened');

  // ── F07: an incomplete case is refused, the open case untouched ──
  await c.go('scans'); const before = await p3.evaluate(() => ({ n: APP.scans.upper.raw.positions.length / 3, gen: APP.H.caseGen, lower: APP.scans.has('lower') }));
  await p3.setInputFiles('input[data-ss=file]', OUT + 'h22-AB-nolower.zip'); await p3.waitForTimeout(300); await busy3(); await c.settle();
  const after = await p3.evaluate(() => ({ n: APP.scans.upper.raw.positions.length / 3, gen: APP.H.caseGen, lower: APP.scans.has('lower'), msg: document.getElementById('status').textContent }));
  ok(after.n === before.n && after.gen === before.gen && !after.lower && /incomplete/.test(after.msg) && /lower scan is missing/.test(after.msg), `a two-arch case with its lower mesh missing is refused (“${after.msg}”), and the case that was open is untouched (${after.n.toLocaleString('en-GB')} vertices, the same case)`);
  for (const [f, two] of [[fA, false], [fAB, true], [OUT + 'h22-AB-old.zip', true]]) {
    await p3.setInputFiles('input[data-ss=file]', f); await p3.waitForTimeout(250); await busy3(); await c.settle();
    const s = await p3.evaluate(() => ({ u: APP.scans.has('upper'), l: APP.scans.has('lower') }));
    ok(s.u && s.l === two, `a complete ${two ? 'two' : 'one'}-arch case opens${/old/.test(f) ? ' (written the older way)' : ''}`);
  }
  const e3 = c.errors.filter((e) => !/font-src/.test(e) && !/This case file is incomplete/.test(e)); ok(e3.length === 0, 'no page errors (beyond the refusal itself, which is also written to the console) ' + e3.slice(0, 3).join(' | '));
  await c.close();
})().catch((e) => { console.error(e); process.exitCode = 1; });
