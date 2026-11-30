// t16-nrrd: NRRD files through the page's own inputs — an attached gzip one in RAS (as 3D Slicer saves a volume), and a
// detached .nhdr with its raw data file in a folder: the phantom's size, voxel size, position and every value; "Stored" says
// NRRD; neither the file's name nor anything in its header (a name in a key/value pair) reaches the page; a bzip2 one and a
// header without its data file are refused with a plain reason.
const { open, ok, OUT } = require('./lib.cjs');
const fs = require('fs'), path = require('path');
(async () => {
  const D = await import('/home/claude/suite/shared/dicom.js'), { nrrdOf } = await import('/home/claude/suite/dev/tests/cbct-card/nrrdwrite.mjs');
  const { vol } = D.makePhantom({ voxel: 0.6 }); let sum = 0; for (let i = 0; i < vol.data.length; i++) sum += vol.data[i] + vol.shift;
  const dir = path.join(OUT, 't16'), sub = path.join(dir, 'folder'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(sub, { recursive: true });
  const secret = ['PatientName:=Jane Q Public', 'DICOM_0010_0020:=HOSP123456', '# Jane Q Public, born 1970'];
  const fA = path.join(dir, 'Jane_Q_Public_CBCT.nrrd'); fs.writeFileSync(fA, nrrdOf(vol, { space: 'right-anterior-superior', encoding: 'gzip', extra: secret }).file);
  const d = nrrdOf(vol, { detached: 'Jane_Q_Public.raw', extra: secret }); fs.writeFileSync(path.join(sub, 'Jane_Q_Public.nhdr'), d.header); fs.writeFileSync(path.join(sub, 'Jane_Q_Public.raw'), d.data);
  const fB = path.join(dir, 'b.nrrd'); fs.writeFileSync(fB, nrrdOf(vol, { encoding: 'bzip2' }).file);
  const a = await open(), { page } = a;
  const check = async (what) => {
    const r = await page.evaluate(() => { const v = APP.S.vol; let s = 0; for (let i = 0; i < v.data.length; i++) s += v.data[i] + v.shift; return { dims: v.dims, spacing: v.spacing, origin: v.origin, sum: s, stored: v.compression }; });
    const near = (x, y, e) => x.every((v, i) => Math.abs(v - y[i]) < e);
    ok(near(r.dims, vol.dims, 0.5) && near(r.spacing, vol.spacing, 1e-6) && near(r.origin, vol.origin, 1e-4) && r.sum === sum, `${what}: ${r.dims.join('×')}, ${r.spacing.map((x) => x.toFixed(2)).join(' × ')} mm, origin ${r.origin.map((x) => x.toFixed(1)).join(', ')}, every value as the phantom's (“${r.stored}”)`);
    return r;
  };
  const load = async (sel, files) => { const L = await page.evaluate(() => APP.S.loads); await page.setInputFiles(sel, files); await page.waitForFunction((L) => APP.S.loads > L, L, { timeout: 120000 }); await a.idle(); };
  await load('#lFilesIn', fA); const r1 = await check('an attached gzip NRRD in RAS');
  const info = await page.evaluate(() => document.querySelector('#lInfo').innerText); ok(/NRRD, gzip/.test(info), `the scan's details say how it was stored: ${info.split('\n').find((l) => /NRRD/.test(l)) || '?'}`);
  await page.screenshot({ path: OUT + 't16-nrrd.png' });
  await load('#lFolderIn', sub); await check('a .nhdr with its raw data file, as a folder');
  ok(/separate data file/.test(await page.evaluate(() => document.querySelector('#lInfo').innerText)), '“Stored” says the data were in a separate file');
  // privacy: no file name, nothing from the headers
  const html = await page.evaluate(() => document.documentElement.outerHTML + document.body.innerText), state = await page.evaluate(() => JSON.stringify({ ...APP.S.vol, data: null, series: APP.S.series }));
  const leaks = ['Jane', 'Public', 'HOSP123456', '1970'].filter((s) => html.includes(s) || state.includes(s));
  ok(leaks.length === 0, `no file name or header text in the page or the volume: ${leaks.join(', ') || 'none'}`);
  // refused, with a plain reason (and the scan already open stays)
  const before = await page.evaluate(() => APP.S.loads);
  await page.setInputFiles('#lFilesIn', fB); await page.waitForTimeout(800); await a.idle();
  let st = await page.evaluate(() => document.querySelector('#status') ? document.querySelector('#status').innerText : document.body.innerText);
  ok(/bzip2/.test(st) && (await page.evaluate(() => APP.S.loads)) === before && !!(await page.evaluate(() => APP.S.vol)), `a bzip2 NRRD is refused, saying why, and the scan open stays open: “${(st.match(/[^\n]*bzip2[^\n]*/) || ['?'])[0].slice(0, 120)}”`);
  await page.setInputFiles('#lFilesIn', path.join(sub, 'Jane_Q_Public.nhdr')); await page.waitForTimeout(800); await a.idle();
  st = await page.evaluate(() => document.body.innerText);
  ok(/separate file/.test(st) && !/Jane/.test(st), 'a .nhdr without its data file is refused, asking for both, without naming the file');
  const errs = a.errors.filter((e) => !/font/.test(e) && !/This NRRD (cannot be opened|header keeps its samples)/.test(e)); ok(errs.length === 0, 'no page errors other than the two refusals (which the busy note logs) ' + errs.slice(0, 3).join(' | '));
  await a.close(); fs.rmSync(dir, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exitCode = 1; });
