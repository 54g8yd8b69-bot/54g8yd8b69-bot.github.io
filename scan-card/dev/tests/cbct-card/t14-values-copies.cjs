// t14-values-copies.cjs — in the CBCT page (browser): a frame's own value transform reaches what the page shows and reads off
// (the read-out under the cross-hair, the window presets), and a file chosen twice under two names opens once, with a note.
// The file is made up here (stored value 100 on three planes, transforms (1, 0), (2, −50), (1, −200)).
const { openApp } = require('/home/claude/suite/dev/pw.cjs');
const fs = require('fs');
const OUT = '/home/claude/suite/dev/out/cbct/';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) { fails++; process.exitCode = 1; } };
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { writeDicom, TS } = await import('./dcmwrite.mjs'); const N = 16, ds = (v) => String(+v.toFixed(6)); let u = 0; const uid = () => `1.2.826.0.1.3680043.9.7777.78.${++u}`;
  const pv = (s, b) => [0x00289145, 'SQ', { items: [[[0x00281052, 'DS', ds(b)], [0x00281053, 'DS', ds(s)]]] }];
  const T = [[0, [1, 0]], [1, [2, -50]], [2, [1, -200]]];
  const els = [[0x00080016, 'UI', '1.2.840.10008.5.1.4.1.1.2.1'], [0x00080018, 'UI', uid()], [0x00080060, 'CS', 'CT'], [0x0020000E, 'UI', uid()], [0x00280002, 'US', 1], [0x00280004, 'CS', 'MONOCHROME2'], [0x00280008, 'IS', '3'], [0x00280010, 'US', N], [0x00280011, 'US', N], [0x00280100, 'US', 16], [0x00280101, 'US', 16], [0x00280102, 'US', 15], [0x00280103, 'US', 1],
    [0x52009229, 'SQ', { items: [[[0x00209116, 'SQ', { items: [[[0x00200037, 'DS', ['1', '0', '0', '0', '1', '0']]]] }], [0x00289110, 'SQ', { items: [[[0x00180050, 'DS', '1'], [0x00280030, 'DS', ['0.5', '0.5']]]] }]]] }],
    [0x52009230, 'SQ', { items: T.map(([z, t], i) => [[0x00209111, 'SQ', { items: [[[0x00209157, 'UL', [1, i + 1]]]] }], [0x00209113, 'SQ', { items: [[[0x00200032, 'DS', ['0', '0', ds(z)]]]] }], pv(...t)]) }]];
  const buf = writeDicom({ ts: TS.explicit, sopClass: '1.2.840.10008.5.1.4.1.1.2.1', sopInstance: uid(), rows: N, cols: N, bits: 16, signed: true, elements: els, frames: T.map(() => new Int16Array(N * N).fill(100)) });
  fs.writeFileSync(OUT + 't14-a.dcm', buf); fs.writeFileSync(OUT + 't14-a copy.dcm', buf);
  const a = await openApp('cbct-card', { width: 1300, height: 860 }), { page } = a;
  await page.waitForFunction(() => window.APP && APP.S, null, { timeout: 60000 });
  await page.setInputFiles('#lFilesIn', [OUT + 't14-a.dcm', OUT + 't14-a copy.dcm']); await page.waitForFunction(() => APP.S.vol && !APP.S.busy, null, { timeout: 60000 }); await page.waitForTimeout(300);
  const st = await page.evaluate(() => ({ series: document.querySelectorAll('#lSeries .series').length, note: (document.getElementById('lDupes') || {}).textContent || '',
    planes: [0, 1, 2].map((k) => [...new Set(APP.S.vol.data.slice(k * 256, (k + 1) * 256))]), range: [APP.S.vol.min, APP.S.vol.max] }));
  ok(st.series === 1 && /exact copy/.test(st.note) && JSON.stringify(st.planes) === '[[100],[150],[-100]]', `the file and its copy open as one scan (${st.series} series offered), with the note “${st.note.slice(0, 60)}…”; planes ${JSON.stringify(st.planes)}`);
  const read = [];
  for (const k of [0, 1, 2]) { await page.evaluate((k) => { APP.S.cur = [8, 8, k]; APP.crossChanged(); }, k); read.push(await page.evaluate(() => document.getElementById('cbRead').textContent.match(/value (-?\d+)/)[1])); }
  ok(JSON.stringify(read) === '["100","150","-100"]' && st.range[0] === -100 && st.range[1] === 150, `the read-out under the cross-hair gives the transformed values on each plane (${read.join(', ')}); the range the windows are set from is ${st.range.join(' to ')}`);
  const errs = a.errors.filter((e) => !/font-src/.test(e)); ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join(' | '));
  await a.close(); console.log(fails ? `${fails} failed` : 'all passed');
})().catch((e) => { console.error(e); process.exitCode = 1; });
