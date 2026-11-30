// u10-nrrd: NRRD files (dicom.js loadNrrd) made from the phantom in every way the format allows them to be written, opened
// back to the same volume — same values, voxel size and patient coordinates — and the ones that cannot be opened said so
import * as D from '../../../shared/dicom.js';
import { nrrdOf } from './nrrdwrite.mjs';
let fails = 0; const t0 = Date.now(), ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const { vol } = D.makePhantom({ voxel: 0.6 }), N = vol.data.length, fileOf = (bytes, name) => new File([bytes], name);
// the same volume? values (less any added constant), dims, spacing, origin
const same = (v, add = 0) => { if (!v || v.dims.join() !== vol.dims.join()) return `dims ${v && v.dims.join('×')}`; let bad = 0; for (let i = 0; i < N; i++) if (v.data[i] + v.shift !== vol.data[i] + vol.shift + add) bad++;
  const ds = Math.max(...v.spacing.map((s, a) => Math.abs(s - vol.spacing[a]))), dor = Math.max(...v.origin.map((x, a) => Math.abs(x - vol.origin[a]))); return bad || ds > 1e-5 || dor > 1e-4 ? `${bad} values differ, spacing off ${ds.toExponential(1)}, origin off ${dor.toExponential(1)}` : ''; };
const open = async (o, name = 'scan.nrrd') => { const r = nrrdOf(vol, o); if (r.file) return D.loadNrrd(fileOf(r.file, name), []); const h = fileOf(r.header, 'scan.nhdr'), d = fileOf(r.data, o.detached.split('/').pop()); return D.loadNrrd(h, [h, d]); };
const cases = [
  ['raw, little-endian 16-bit, LPS', {}],
  ['gzip', { encoding: 'gzip' }],
  ['big-endian', { endian: 'big' }],
  ['RAS (as 3D Slicer writes it)', { space: 'right-anterior-superior', encoding: 'gzip' }],
  ['RAS with its first two axes running towards the patient’s right and front', { space: 'right-anterior-superior', flip: [true, true, false] }],
  ['the slices from the top down', { flip: [false, false, true] }],
  ['the axes in another order (up–down fastest)', { order: [2, 0, 1], encoding: 'gzip' }],
  ['32-bit floats', { type: 'float' }],
  ['64-bit floats, big-endian, gzip', { type: 'double', endian: 'big', encoding: 'gzip' }],
  ['32-bit integers', { type: 'int' }],
  ['a size-1 axis before the three (kinds “list”)', { lead: 1 }],
  ['a detached header with its data file in a folder named in it', { detached: 'data/scan.raw' }],
  ['a detached gzip data file', { detached: 'scan.raw.gz', encoding: 'gzip' }],
  ['a detached file with 37 bytes before the data and byte skip 37', { detached: 'scan.raw', preamble: 'x'.repeat(37), byteSkip: 37 }],
  ['byte skip −1: the data at the end of the file', { detached: 'scan.raw', preamble: 'some leading bytes', byteSkip: -1 }],
  ['line skip 2', { detached: 'scan.raw', preamble: 'line one\nline two\n', lineSkip: 2 }],
];
for (const [what, o] of cases) { try { const v = await open(o), err = same(v); ok(!err, `${what}: the same volume${err ? ' — ' + err : ''}${v.warnings.length ? ' (warned: ' + v.warnings[0].slice(0, 50) + '…)' : ''}`); } catch (e) { ok(false, `${what}: ${e.message}`); } }
// unsigned values over 16 signed bits: kept with one shift; values with an offset kept as they are
{ const v = await open({ type: 'ushort', add: 2048 }), err = same(v, 2048); ok(!err && v.shift === 0, `16-bit unsigned with 2048 added (as some software stores a CT): the values as stored${err ? ' — ' + err : ''}`); }
{ const v = await open({ type: 'uint', add: 40000 }), err = same(v, 40000); ok(!err && v.shift !== 0, `32-bit unsigned beyond 16 bits: one shift for the whole volume (${v.shift})${err ? ' — ' + err : ''}`); }
{ const v = await open({ type: 'float', mul: 0.0002, add: 0.3 }); let r = 0; const n = 2000; for (let i = 0; i < N; i += Math.floor(N / n)) r += v.data[i]; ok(v.warnings.some((w) => /stretched/.test(w)) && v.max - v.min > 2000, `floats within a narrow range of fractions are stretched to be shown, with a warning (range ${v.max - v.min})`); }
// text encoding: a small volume
{ const small = { ...vol, dims: [12, 10, 8], data: vol.data.slice(0, 960) }, r = nrrdOf(small, { encoding: 'text' }), v = await D.loadNrrd(fileOf(r.file, 'small.nrrd'), []); let bad = 0; for (let i = 0; i < 960; i++) if (v.data[i] !== small.data[i]) bad++; ok(v.dims.join() === '12,10,8' && !bad, 'text encoding: the numbers read back'); }
// no space: spacings only — sizes kept, a warning
{ const v = await open({ noSpace: true }); ok(v.spacing.every((s, a) => Math.abs(s - vol.spacing[a]) < 1e-6) && v.warnings.some((w) => /which way the scan faces/.test(w)), `“spacings” and no space: voxel size ${v.spacing.map((s) => s.toFixed(2)).join(' × ')} mm, and a warning that left/right and front/back are assumed`); }
// nothing from the header goes into the volume: comments and key/value pairs may hold a name
{ const v = await open({ extra: ['# Patient: Jane Q Public', 'PatientName:=Jane Q Public', 'DICOM_0010_0010:=Jane^Q^Public', 'content: Jane Q Public 1970'] }), txt = JSON.stringify({ ...v, data: null }); ok(!/Jane|Public/.test(txt) && !same(v), 'comments, key/value pairs and “content:” are not read: no name gets into the volume'); }
// the ones that cannot be opened
const refuse = async (what, o, re) => { try { await open(o); ok(false, `${what}: opened`); } catch (e) { ok(re.test(e.message) && !/Jane|scan\.raw/.test(e.message), `${what}: “${e.message}”`); } };
await refuse('bzip2', { encoding: 'bzip2' }, /bzip2/);
{ const r = nrrdOf(vol, { detached: 'Jane_Public.raw' }), h = fileOf(r.header, 'scan.nhdr'); try { await D.loadNrrd(h, [h]); ok(false, 'a missing data file: opened'); } catch (e) { ok(/separate file/.test(e.message) && !/Jane/.test(e.message), `a detached header without its data file says so, without its name: “${e.message}”`); } }
{ const r = nrrdOf({ ...vol, dims: [vol.dims[0], vol.dims[1], 3], data: vol.data.slice(0, vol.dims[0] * vol.dims[1] * 3) }, {}); const t = new TextDecoder('latin1').decode(r.file).replace(/^dimension: 3$/m, 'dimension: 4').replace(/^sizes: (.*)$/m, 'sizes: 3 $1').replace(/^space directions: (.*)$/m, 'space directions: none $1');
  try { await D.loadNrrd(fileOf(new TextEncoder().encode(t), 'rgb.nrrd'), []); ok(false, 'three values a voxel: opened'); } catch (e) { ok(/more than one value/.test(e.message), `three values at each voxel (colour): “${e.message}”`); } }
{ const r = nrrdOf(vol, {}), cut = r.file.slice(0, r.file.length - 1000); try { await D.loadNrrd(fileOf(cut, 'short.nrrd'), []); ok(false, 'a short file: opened'); } catch (e) { ok(/short of/.test(e.message), `a file cut short: “${e.message}”`); } }
ok(await D.looksLikeNrrd(fileOf(nrrdOf(vol, {}).file, 'noext')) && !(await D.looksLikeNrrd(fileOf(new Uint8Array(200), 'x.dcm'))), 'an NRRD is known by its first bytes as well as by its name');
console.log(fails ? `${fails} FAILED` : 'all passed', '·', ((Date.now() - t0) / 1000).toFixed(0), 's'); process.exitCode = fails ? 1 : 0;
