// u7-values-copies.mjs — the CBCT reader (shared/dicom.js) on two things an audit found (F04, F11), with files written here:
//   · each frame's own value transform (Pixel Value Transformation, 0028,9145, in the per-frame functional group) is applied
//     to that frame — kept with its pixels however the frames are sorted, and after flipStack; a shared transform and a
//     classic file's Rescale Slope/Intercept still apply; calibration the reader cannot apply (a lookup table, a slope of 0,
//     a transform on some frames only) is said in a warning
//   · byte-identical files chosen together (the same file under another name) are read once; distinct slices of a series and
//     distinct scans — even of the same size — are all kept; interleaved series and slices numbered backwards sort correctly
// Every file is made up (stored values written here; no patient data).    node dev/tests/cbct-card/u7-values-copies.mjs [frame-control.dcm]
import fs from 'node:fs';
import * as D from '../../../shared/dicom.js';
import { writeDicom, TS } from './dcmwrite.mjs';

let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) { fails++; process.exitCode = 1; } };
let uidN = 0; const uid = () => `1.2.826.0.1.3680043.9.7777.77.${++uidN}`;
const ds = (v) => String(+v.toFixed(6));
const file = (buf, name) => new File([buf], name);
const ENH = '1.2.840.10008.5.1.4.1.1.2.1', CT = '1.2.840.10008.5.1.4.1.1.2', N = 16;
const plane = (v) => new Int16Array(N * N).fill(v);
const planes = (vol) => Array.from({ length: vol.dims[2] }, (_, k) => [...new Set(vol.data.slice(k * N * N, (k + 1) * N * N))].map((x) => x + vol.shift));
const base = (n, extra = []) => [[0x00080016, 'UI', ENH], [0x00080018, 'UI', uid()], [0x00080060, 'CS', 'CT'], [0x0020000D, 'UI', '1.2.3'], [0x0020000E, 'UI', uid()], [0x00200013, 'IS', '1'], [0x00280002, 'US', 1], [0x00280004, 'CS', 'MONOCHROME2'], [0x00280008, 'IS', String(n)],
  [0x00280010, 'US', N], [0x00280011, 'US', N], [0x00280100, 'US', 16], [0x00280101, 'US', 16], [0x00280102, 'US', 15], [0x00280103, 'US', 1], ...extra];
const pv = (slope, intercept) => [0x00289145, 'SQ', { items: [[[0x00281052, 'DS', ds(intercept)], [0x00281053, 'DS', ds(slope)], [0x00281054, 'LO', 'HU']]] }];
/** an enhanced multi-frame file: frames [{ z, stored, t: [slope, intercept] | null }], shared transform, positions or not */
function enhanced(frames, o = {}) {
  const shared = [[0x00209116, 'SQ', { items: [[[0x00200037, 'DS', ['1', '0', '0', '0', '1', '0']]]] }], [0x00289110, 'SQ', { items: [[[0x00180050, 'DS', '1'], [0x00180088, 'DS', '1'], [0x00280030, 'DS', ['0.5', '0.5']]]] }]];
  if (o.shared) shared.push(pv(...o.shared)); if (o.sharedLut) shared.push([0x00283000, 'SQ', { items: [[[0x00283002, 'US', [4, 0, 16]]]] }]);
  const per = frames.map((f, i) => { const it = [[0x00209111, 'SQ', { items: [[[0x00209157, 'UL', [1, i + 1]]]] }]]; if (!o.noPos) it.push([0x00209113, 'SQ', { items: [[[0x00200032, 'DS', ['0', '0', ds(f.z)]]]] }]); if (f.t) it.push(pv(...f.t)); return it; });
  const els = base(frames.length, [[0x52009229, 'SQ', { items: [shared] }], [0x52009230, 'SQ', { items: per }]]);
  return writeDicom({ ts: TS.explicit, sopClass: ENH, sopInstance: uid(), rows: N, cols: N, bits: 16, signed: true, elements: els, frames: frames.map((f) => plane(f.stored)) });
}
/** a classic single-frame CT slice */
function slice(z, stored, o = {}) {
  const els = [[0x00080016, 'UI', CT], [0x00080018, 'UI', uid()], [0x00080060, 'CS', 'CT'], [0x0020000D, 'UI', '1.2.3'], [0x0020000E, 'UI', o.series || '9.9'], [0x00200013, 'IS', String(o.instance ?? 1)], [0x00200032, 'DS', ['0', '0', ds(z)]], [0x00200037, 'DS', ['1', '0', '0', '0', '1', '0']],
    [0x00280002, 'US', 1], [0x00280004, 'CS', 'MONOCHROME2'], [0x00280010, 'US', N], [0x00280011, 'US', N], [0x00280030, 'DS', o.ps || ['0.5', '0.5']], [0x00280100, 'US', 16], [0x00280101, 'US', 16], [0x00280102, 'US', 15], [0x00280103, 'US', 1], [0x00281052, 'DS', ds(o.b ?? 0)], [0x00281053, 'DS', ds(o.s ?? 1)]];
  return writeDicom({ ts: TS.explicit, sopClass: CT, sopInstance: uid(), rows: N, cols: N, bits: 16, signed: true, elements: els, frames: [plane(stored)] });
}
const open = async (files) => { const set = await D.scanSeries(files); return { set, vol: set.series.length ? await D.loadVolume(set.series[0]) : null }; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  // ── F04: each frame's own transform ──
  const t3 = [{ z: 0, stored: 100, t: [1, 0] }, { z: 1, stored: 100, t: [2, -50] }, { z: 2, stored: 100, t: [1, -200] }];
  let r = await open([file(enhanced(t3), 'fc.dcm')]);
  ok(eq(planes(r.vol), [[100], [150], [-100]]) && r.vol.calibration === 'per frame' && !r.vol.warnings.length, `three frames storing 100 with transforms (1, 0), (2, −50), (1, −200): ${JSON.stringify(planes(r.vol))} — expected [[100],[150],[-100]], each plane throughout`);
  r = await open([file(enhanced(t3.slice().reverse()), 'fc-rev.dcm')]);
  ok(eq(planes(r.vol), [[100], [150], [-100]]), `the same frames stored top-down (file order reversed): each transform goes with its own frame through the sort (${JSON.stringify(planes(r.vol))})`);
  const shuffled = [t3[1], t3[2], t3[0]]; r = await open([file(enhanced(shuffled), 'fc-mix.dcm')]);
  ok(eq(planes(r.vol), [[100], [150], [-100]]), 'and in a jumbled order');
  r = await open([file(enhanced(t3, { noPos: true }), 'fc-nopos.dcm')]); const before = planes(r.vol), flipped = D.flipStack(r.vol), after = planes(flipped);
  ok(r.vol.guessed && eq(after, before.slice().reverse()) && new Set(before.flat()).size === 3, `no slice positions (first frame taken as the top): every plane has its own frame’s value (${JSON.stringify(before)}), and turned over the values go with their planes (${JSON.stringify(after)})`);
  r = await open([file(enhanced(t3.map((f) => ({ ...f, t: null })), { shared: [2, 10] }), 'shared.dcm')]);
  ok(eq(planes(r.vol), [[210], [210], [210]]), `a transform shared by all frames still applies (2 × 100 + 10 = ${planes(r.vol)[0]})`);
  r = await open([0, 1, 2].map((k) => file(slice(k, 100, { s: 1, b: -1024, instance: k + 1 }), `s${k}.dcm`)));
  ok(eq(planes(r.vol), [[-924], [-924], [-924]]), `a classic series’ Rescale Slope/Intercept still applies (100 − 1024 = ${planes(r.vol)[0]})`);
  r = await open([file(enhanced(t3.map((f) => ({ ...f, t: null })), { sharedLut: true }), 'lut.dcm')]);
  ok(r.vol.warnings.some((w) => /lookup table/.test(w)), 'a lookup table it cannot apply: said in a warning, not passed over (' + (r.vol.warnings.find((w) => /lookup/.test(w)) || '').slice(0, 60) + '…)');
  r = await open([file(enhanced([{ z: 0, stored: 100, t: [0, 5] }, { z: 1, stored: 100, t: [1, 0] }]), 'zero.dcm')]);
  ok(r.vol.warnings.some((w) => /slope of 0/.test(w)), 'a slope of 0: warned about');
  r = await open([file(enhanced([{ z: 0, stored: 100, t: [2, 0] }, { z: 1, stored: 100, t: null }, { z: 2, stored: 100, t: null }], { shared: [1, 0] }), 'part.dcm')]);
  ok(r.vol.warnings.some((w) => /Some frames carry a value transform/.test(w)) && eq(planes(r.vol), [[200], [100], [100]]), 'a transform on some frames only: each frame as its own or the shared one says, and a warning');
  const fc = process.argv[2];
  if (fc && fs.existsSync(fc)) { r = await open([new File([fs.readFileSync(fc)], 'frame-control.dcm')]); ok(eq(planes(r.vol), [[100], [150], [-100]]), `the audit’s own frame-control.dcm: ${JSON.stringify(planes(r.vol))}`); }

  // ── F11: copies read once, distinct files all kept ──
  const one = enhanced(t3);
  r = await open([file(one, 'scan.dcm'), file(Buffer.from(one), 'scan (copy).dcm')]);
  ok(r.set.series.length === 1 && r.set.duplicates === 1 && r.set.series[0].duplicates === 1 && r.set.series[0].count === 3, `two byte-identical multi-frame files with different names: one scan offered (${r.set.series.length} series of ${r.set.series[0].count} frames), the copy counted as such (duplicates ${r.set.duplicates})`);
  const other = enhanced(t3.map((f) => ({ ...f, stored: 101 })));
  r = await open([file(one, 'scan-a.dcm'), file(other, 'scan-b.dcm')]);
  ok(r.set.series.length === 2 && !r.set.duplicates, 'two different scans of the same size and frame count: both offered');
  const ser = [0, 1, 2].map((k) => slice(k, 10 + k, { series: '7.1', instance: 3 - k }));   // numbered backwards
  r = await open([file(ser[0], 'a.dcm'), file(ser[1], 'b.dcm'), file(ser[2], 'c.dcm'), file(Buffer.from(ser[1]), 'b-again.dcm')]);
  ok(r.set.series.length === 1 && r.set.series[0].count === 3 && r.set.duplicates === 1 && eq(planes(r.vol), [[10], [11], [12]]), `a three-slice series numbered backwards, one slice chosen twice: three slices in the right order (${JSON.stringify(planes(r.vol))}), the copy read once`);
  const s1 = [0, 1, 2].map((k) => slice(k * 2, 20 + k, { series: '8.1', instance: 3 - k, ps: ['0.6', '0.4'] })), s2 = [0, 1, 2].map((k) => slice(k * 2 + 1, 30 + k, { series: '8.2', instance: 3 - k, ps: ['0.6', '0.4'] }));
  r = await open([s1[2], s2[0], s1[0], s2[2], s1[1], s2[1]].map((b, i) => file(b, `x${i}.dcm`)));
  const vols = await Promise.all(r.set.series.map((s) => D.loadVolume(s)));
  ok(r.set.series.length === 2 && !r.set.duplicates && vols.every((v) => v.dims[2] === 3) && eq(vols.map((v) => planes(v).flat()).sort(), [[20, 21, 22], [30, 31, 32]]) && vols.every((v) => Math.abs(v.spacing[2] - 2) < 1e-6 && Math.abs(v.spacing[0] - 0.4) < 1e-6),
    `two interleaved three-slice series of the same size, numbered backwards, unequal pixel spacing: two series, each in order (${vols.map((v) => JSON.stringify(planes(v).flat())).join(' and ')}), slices 2 mm apart`);
  console.log(fails ? `${fails} failed` : 'all passed');
})().catch((e) => { console.error(e); process.exitCode = 1; });
