// dicom.js — reading CT / CBCT DICOM files in the browser, for the Notile suite (CBCT tab of Scan Card).
//
// Everything happens on the device. PRIVACY: the reader keeps only the handful of technical tags listed in KEEP below
// (image size, spacing, position, rescale, modality, study date). Every other element — the patient's name, ID, date of
// birth, address, the institution, the referring clinician, accession numbers, descriptions — is stepped over by its
// length and never decoded into a string, so it cannot reach the page, a saved case or an export. The series UID is only
// used, hashed, to tell one series from another.
//
// What it reads
//   transfer syntaxes  implicit VR little endian, explicit VR little endian, deflated explicit VR little endian,
//                      explicit VR big endian, RLE Lossless, JPEG Lossless (process 14, any predictor, .57 and .70),
//                      JPEG baseline 8-bit (through the browser's own decoder); JPEG Extended 12-bit (lossy, as i-CAT and
//                      others write it) by the DCT decoder here.
//   not yet            JPEG 2000, JPEG-LS, progressive JPEG — these are named clearly so the user can export again.
//   layouts            one file per slice (classic CT), multi-frame files (Enhanced CT with functional groups, or a
//                      plain multi-frame file with a frame spacing), several series mixed in one folder, a .zip of any of these.
//
//   const set = await scanSeries(fileLikes, onProgress)      → { series:[…], skipped }
//   const vol = await loadVolume(set.series[0], onProgress)  → { data:Int16Array, dims, spacing, origin, … }
//   zipEntries(blob) → file-likes read (and inflated) only when asked for
//   makePhantom(opts) → a synthetic jaw with teeth and its exact geometry (the demo, and the tests' ground truth)
//
// Working with the volume (pure functions, no page; at the end of the file): histogram, windowPresets, downsample (the 3D
// texture), surfaceField (a threshold surface for core's isoMesh), archCurve / proposeArch / panorama / crossSection (the
// panoramic), segmentTooth / replicaField / taubin / offsetMesh (a donor tooth cut out, and its replica), cropVolume.

// ───────────────────────────── transfer syntaxes ─────────────────────────────
const TS = {
  '1.2.840.10008.1.2': { name: 'uncompressed', implicit: true },
  '1.2.840.10008.1.2.1': { name: 'uncompressed' },
  '1.2.840.10008.1.2.1.99': { name: 'deflated', deflated: true },
  '1.2.840.10008.1.2.2': { name: 'uncompressed (big endian)', big: true },
  '1.2.840.10008.1.2.5': { name: 'RLE Lossless', codec: 'rle' },
  '1.2.840.10008.1.2.4.50': { name: 'JPEG baseline', codec: 'jpeg' },
  '1.2.840.10008.1.2.4.51': { name: 'JPEG extended', codec: 'jpeg' },
  '1.2.840.10008.1.2.4.57': { name: 'JPEG Lossless', codec: 'jpegll' },
  '1.2.840.10008.1.2.4.70': { name: 'JPEG Lossless', codec: 'jpegll' },
  '1.2.840.10008.1.2.4.80': { name: 'JPEG-LS', codec: null },
  '1.2.840.10008.1.2.4.81': { name: 'JPEG-LS', codec: null },
  '1.2.840.10008.1.2.4.90': { name: 'JPEG 2000', codec: null },
  '1.2.840.10008.1.2.4.91': { name: 'JPEG 2000', codec: null },
  '1.2.840.10008.1.2.4.92': { name: 'JPEG 2000', codec: null },
  '1.2.840.10008.1.2.4.93': { name: 'JPEG 2000', codec: null },
  '1.2.840.10008.1.2.4.201': { name: 'High-throughput JPEG 2000', codec: null },
  '1.2.840.10008.1.2.4.202': { name: 'High-throughput JPEG 2000', codec: null },
  '1.2.840.10008.1.2.4.203': { name: 'High-throughput JPEG 2000', codec: null },
};
export const tsInfo = (uid) => TS[uid] || { name: 'an unknown compression', codec: null, unknown: true };

// ───────────────────────────── the only tags that are ever read ─────────────────────────────
// tag → [name, type]   US: 16-bit number · N: number(s) written as text (DS/IS) · S: short code text (CS/UI/DA)
const KEEP = {
  0x00020010: ['ts', 'S'],
  0x00080060: ['modality', 'S'], 0x00080020: ['studyDate', 'S'], 0x00080016: ['sopClass', 'S'],
  0x0020000E: ['seriesUid', 'S'], 0x00200013: ['instance', 'N'], 0x00200032: ['ipp', 'N'], 0x00200037: ['iop', 'N'], 0x00201041: ['sliceLocation', 'N'],
  0x00180050: ['sliceThickness', 'N'], 0x00180088: ['spacingBetween', 'N'],
  0x00280002: ['samples', 'US'], 0x00280004: ['photometric', 'S'], 0x00280006: ['planar', 'US'], 0x00280008: ['frames', 'N'],
  0x00280010: ['rows', 'US'], 0x00280011: ['cols', 'US'], 0x00280030: ['pixelSpacing', 'N'],
  0x00280100: ['bitsAllocated', 'US'], 0x00280101: ['bitsStored', 'US'], 0x00280102: ['highBit', 'US'], 0x00280103: ['signed', 'US'],
  0x00281052: ['intercept', 'N'], 0x00281053: ['slope', 'N'], 0x3004000C: ['frameOffsets', 'N'],
};
// sequences that are opened (the functional groups of multi-frame files); every other sequence is stepped over
const SEQ = { 0x52009229: 'shared', 0x52009230: 'perFrame', 0x00209113: 'planePosition', 0x00209116: 'planeOrientation', 0x00289110: 'pixelMeasures', 0x00289145: 'pixelValue', 0x00283000: 'modalityLut' };   // (modalityLut: only that there is one — it is not applied, and the reader says so)
/** the most voxels a volume may have (an Int16Array of this many is 1.2 GB) */
export const MAX_VOXELS = 600e6;
const LONG_VR = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN', 'OD', 'OL', 'UC', 'UR', 'OV', 'SV', 'UV']);
class Truncated extends Error { constructor() { super('truncated'); } }

function textOf(u8, p, len) { let s = ''; for (let i = 0; i < len; i++) { const c = u8[p + i]; if (c === 0) break; s += String.fromCharCode(c); } return s.trim(); }
function valueOf(R, p, len, type) {
  if (type === 'US') return len >= 2 ? R.dv.getUint16(p, R.le) : undefined;
  const s = textOf(R.u8, p, len);
  if (type === 'N') { const a = s.split('\\').map((x) => parseFloat(x)).filter((x) => Number.isFinite(x)); return a.length === 1 ? a[0] : a.length ? a : undefined; }
  return s;
}
/** One data set (the file's own, or an item of a sequence): keeps what KEEP and SEQ name, steps over the rest. */
function readDataset(R, end, out, explicit, stopAfterMeta, top) {
  const { dv, u8 } = R;
  while (R.p + 8 <= end) {
    if (R.p + 8 > R.n) throw new Truncated();
    const g = dv.getUint16(R.p, R.le), e = dv.getUint16(R.p + 2, R.le);
    if (stopAfterMeta && g !== 0x0002) return 'meta';
    if (g === 0xFFFE) { R.p += 8; if (e === 0xE00D || e === 0xE0DD) return 'delim'; continue; }
    const tag = ((g << 16) | e) >>> 0; let vr = '', len;
    if (explicit) {
      vr = String.fromCharCode(u8[R.p + 4], u8[R.p + 5]);
      if (LONG_VR.has(vr)) { if (R.p + 12 > R.n) throw new Truncated(); len = dv.getUint32(R.p + 8, R.le); R.p += 12; } else { len = dv.getUint16(R.p + 6, R.le); R.p += 8; }
    } else { len = dv.getUint32(R.p + 4, R.le); R.p += 8; }
    if (tag === 0x7FE00010 && top) { out.pixel = { offset: R.p, length: len, encapsulated: len === 0xFFFFFFFF }; return 'pixel'; }   // (pixel data inside a sequence item is a thumbnail: stepped over like the rest)
    if (len === 0xFFFFFFFF || vr === 'SQ' || (!explicit && SEQ[tag])) {         // a sequence (or an element of unknown kind written like one)
      const name = SEQ[tag], arr = name ? [] : null, stop = len === 0xFFFFFFFF ? R.n : R.p + len;
      if (len !== 0xFFFFFFFF && stop > R.n) throw new Truncated();
      readItems(R, stop, arr, explicit && vr !== 'UN', len === 0xFFFFFFFF);
      if (len !== 0xFFFFFFFF) R.p = stop;
      if (arr) out[name] = arr; continue;
    }
    if (R.p + len > R.n) throw new Truncated();
    const k = KEEP[tag]; if (k && len > 0 && len < 4096) { const v = valueOf(R, R.p, len, k[1]); if (v !== undefined) out[k[0]] = v; }
    R.p += len;
  }
  return 'end';
}
function readItems(R, end, arr, explicit, undefinedLength) {
  const { dv } = R;
  while (R.p + 8 <= end) {
    if (R.p + 8 > R.n) throw new Truncated();
    const g = dv.getUint16(R.p, R.le), e = dv.getUint16(R.p + 2, R.le), len = dv.getUint32(R.p + 4, R.le);
    if (g !== 0xFFFE) { if (undefinedLength) throw new Error('bad sequence'); return; }
    R.p += 8;
    if (e === 0xE0DD) return;
    if (e !== 0xE000) continue;
    const item = arr ? {} : null, sink = item || {};
    if (len === 0xFFFFFFFF) readDataset(R, R.n, sink, explicit, false);
    else { const stop = R.p + len; if (stop > R.n) throw new Truncated(); if (item) readDataset(R, stop, sink, explicit, false); R.p = stop; }
    if (arr) arr.push(item);
  }
}
async function inflateRaw(u8) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); }

/**
 * parseDicom(buffer, { partial }) → header | null (not DICOM) | { truncated:true } (partial buffer ended before the pixel data).
 * header: { ts, rows, cols, frames, bitsAllocated, bitsStored, signed, slope, intercept, pixelSpacing, ipp, iop, …,
 *           pixel:{ offset, length, encapsulated, fragments? }, bytes: Uint8Array the offsets refer to }
 */
export async function parseDicom(buf, o = {}) {
  let u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const R = { u8, dv: new DataView(u8.buffer, u8.byteOffset, u8.byteLength), p: 0, n: u8.length, le: true }, out = {};
  let explicit = true;
  try {
    if (u8.length >= 132 && u8[128] === 0x44 && u8[129] === 0x49 && u8[130] === 0x43 && u8[131] === 0x4D) {
      R.p = 132; readDataset(R, R.n, out, true, true, true);
    } else {                                                       // no preamble: an old-style file that starts straight with its data set
      if (u8.length < 16) return null;
      const g = R.dv.getUint16(0, true); if (g !== 0x0008 && g !== 0x0002) return null;
      const a = u8[4], b = u8[5]; explicit = a >= 65 && a <= 90 && b >= 65 && b <= 90; if (!explicit) out.ts = '1.2.840.10008.1.2';
      if (g === 0x0002) readDataset(R, R.n, out, true, true, true);
    }
    const ts = out.ts || '1.2.840.10008.1.2.1', info = tsInfo(ts); out.ts = ts;
    if (info.implicit) explicit = false;
    if (info.big) R.le = false;
    if (info.deflated) {
      if (o.partial) return { truncated: true };
      u8 = await inflateRaw(u8.subarray(R.p)); R.u8 = u8; R.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); R.p = 0; R.n = u8.length;
    }
    readDataset(R, R.n, out, explicit, false, true);
  } catch (e) { if (e instanceof Truncated) return o.partial ? { truncated: true } : null; return null; }
  if (!out.rows || !out.cols || !out.pixel) return out.rows && o.partial ? { truncated: true } : null;
  out.bytes = u8; out.big = !R.le; out.frames = Math.max(1, Math.round(out.frames || 1));
  const px = out.pixel;
  if (px.encapsulated) {
    if (o.partial) { px.fragments = null; }
    else {                                                         // the compressed pieces: a table of offsets (often empty), then one or more fragments per frame
      const dv = R.dv; let p = px.offset; const frags = []; let first = true; px.table = [];
      while (p + 8 <= R.n) {
        const g = dv.getUint16(p, true), e = dv.getUint16(p + 2, true), len = dv.getUint32(p + 4, true); p += 8;
        if (g !== 0xFFFE || e !== 0xE000) break;
        if (first) { first = false; for (let i = 0; i + 4 <= len; i += 4) px.table.push(dv.getUint32(p + i, true)); px.first = p + len; }
        else frags.push([p, Math.min(len, R.n - p)]);
        p += len;
      }
      px.fragments = frags;
    }
  } else if (!o.partial && px.offset + px.length > R.n) px.length = R.n - px.offset;
  return out;
}

// ───────────────────────────── pixel decoding ─────────────────────────────
/** RLE Lossless (PackBits per byte plane, most significant plane first) → Uint8Array | Uint16Array of stored values */
export function decodeRLE(u8, n, bytesPer) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), segs = dv.getUint32(0, true), out = bytesPer === 2 ? new Uint16Array(n) : new Uint8Array(n);
  if (segs < bytesPer) throw new Error('RLE: too few segments');
  for (let s = 0; s < bytesPer; s++) {
    let p = dv.getUint32(4 + 4 * s, true); const end = s + 1 < segs ? dv.getUint32(8 + 4 * s, true) : u8.length, shift = 8 * (bytesPer - 1 - s); let i = 0;
    while (p < end && i < n) {
      const c = u8[p++];
      if (c < 128) { for (let k = 0; k <= c && i < n; k++) out[i++] |= u8[p++] << shift; }
      else if (c > 128) { const v = u8[p++] << shift; for (let k = 257 - c; k > 0 && i < n; k--) out[i++] |= v; }
    }
  }
  return out;
}
/** JPEG Lossless (ITU T.81 process 14: Huffman, any predictor 1–7, point transform, restart intervals), one component.
 *  → { data: Uint16Array (values modulo 65536), width, height, precision } */
export function decodeJpegLossless(u8) {
  let p = 0; const n = u8.length, u16 = () => { const v = (u8[p] << 8) | u8[p + 1]; p += 2; return v; };
  if (u8[0] !== 0xFF || u8[1] !== 0xD8) throw new Error('not a JPEG stream'); p = 2;
  const tables = []; let P = 0, X = 0, Y = 0, Nf = 0, ri = 0, sel = 1, pt = 0, td = 0, found = false;
  while (p < n && !found) {
    if (u8[p] !== 0xFF) { p++; continue; }
    const m = u8[p + 1]; p += 2;
    if (m === 0xFF || m === 0x00 || m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { if (m === 0xFF) p--; continue; }
    const len = u16(), end = p + len - 2;
    if (m === 0xC3) { P = u8[p]; Y = (u8[p + 1] << 8) | u8[p + 2]; X = (u8[p + 3] << 8) | u8[p + 4]; Nf = u8[p + 5]; }
    else if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) throw new Error('This JPEG is not the lossless kind');
    else if (m === 0xC4) {
      let q = p;
      while (q < end) {
        const id = u8[q] & 15, counts = u8.subarray(q + 1, q + 17); q += 17; let total = 0; for (let i = 0; i < 16; i++) total += counts[i];
        // a table indexed by the next 16 bits of the stream: (code length << 8) | symbol
        const look = new Uint16Array(65536); let code = 0, k = q;
        for (let l = 1; l <= 16; l++) { for (let i = 0; i < counts[l - 1]; i++) { const sym = u8[k++], lo = code << (16 - l), hi = lo + (1 << (16 - l)); look.fill((l << 8) | sym, lo, hi); code++; } code <<= 1; }
        tables[id] = look; q += total;
      }
    } else if (m === 0xDD) ri = (u8[p] << 8) | u8[p + 1];
    else if (m === 0xDA) { const ns = u8[p]; if (ns !== 1) throw new Error('Colour JPEG Lossless is not supported'); td = u8[p + 2] >> 4; sel = u8[p + 1 + 2 * ns]; pt = u8[p + 3 + 2 * ns] & 15; found = true; }
    p = end;
  }
  if (!found || !X || !Y) throw new Error('JPEG Lossless: no image found');
  if (Nf !== 1) throw new Error('Colour JPEG Lossless is not supported');
  const look = tables[td]; if (!look) throw new Error('JPEG Lossless: missing Huffman table');
  const out = new Uint16Array(X * Y), start = 1 << (P - pt - 1);
  let buf = 0, cnt = 0;                                            // bit buffer: `cnt` valid bits at the top of a 32-bit word
  const fill = () => { while (cnt <= 24) { let b = 0; if (p < n) { b = u8[p]; if (b === 0xFF) { if (u8[p + 1] === 0) p += 2; else b = 0; } else p++; } buf |= b << (24 - cnt); cnt += 8; } };
  const total = X * Y; let i = 0, sinceRestart = 0, rowOfInterval = 0;
  for (let y = 0; y < Y; y++) {
    for (let x = 0; x < X; x++, i++) {
      if (ri && sinceRestart === ri) {                             // a restart marker: bytes realign and prediction starts again
        buf = 0; cnt = 0; while (p < n - 1 && !(u8[p] === 0xFF && u8[p + 1] >= 0xD0 && u8[p + 1] <= 0xD7)) p++; p += 2; sinceRestart = 0; rowOfInterval = 0;
      }
      fill();
      const e = look[buf >>> 16], l = e >> 8, t = e & 255; if (!l) throw new Error('JPEG Lossless: bad code');
      buf <<= l; cnt -= l;
      let diff = 0;
      if (t === 16) diff = 32768;
      else if (t) { fill(); const v = buf >>> (32 - t); buf <<= t; cnt -= t; diff = v < (1 << (t - 1)) ? v - (1 << t) + 1 : v; }
      let pred;
      if (rowOfInterval === 0) pred = x === 0 || sinceRestart === 0 ? start : out[i - 1];
      else if (x === 0) pred = out[i - X];
      else {
        const a = out[i - 1], b = out[i - X], c = out[i - X - 1];
        pred = sel === 1 ? a : sel === 2 ? b : sel === 3 ? c : sel === 4 ? a + b - c : sel === 5 ? a + ((b - c) >> 1) : sel === 6 ? b + ((a - c) >> 1) : (a + b) >> 1;
      }
      out[i] = (pred + diff) & 0xFFFF; sinceRestart++;
    }
    rowOfInterval++;
  }
  if (pt) for (let k = 0; k < total; k++) out[k] <<= pt;
  return { data: out, width: X, height: Y, precision: P };
}
// ───────────── JPEG baseline / extended (DCT, Huffman, 8- or 12-bit) ─────────────
// Browsers decode only 8-bit JPEG, and 12-bit lossy JPEG ("JPEG Extended", 1.2.840.10008.1.2.4.51) is what several CBCT
// machines write (i-CAT among them), so the sequential DCT decoder is done here: frame and Huffman tables, restart markers,
// dequantisation, a separable 8×8 inverse DCT, level shift and clamping. Greyscale (one component) only; progressive and
// hierarchical JPEG are named, not read.
const ZIGZAG = Int32Array.from([0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]);
const IDCT_C = (() => { const c = new Float64Array(64); for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) c[x * 8 + u] = (u ? 1 : Math.SQRT1_2) * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2; return c; })();
/** decodeJpegDCT(bytes) → { data: Uint8Array | Uint16Array (width × height), width, height, precision } */
export function decodeJpegDCT(u8) {
  let p = 0; const n = u8.length, u16 = () => { const v = (u8[p] << 8) | u8[p + 1]; p += 2; return v; };
  if (u8[0] !== 0xFF || u8[1] !== 0xD8) throw new Error('not a JPEG stream'); p = 2;
  const qt = [], dc = [], ac = []; let P = 0, X = 0, Y = 0, comp = null, ri = 0, scan = null;
  while (p < n && !scan) {
    if (u8[p] !== 0xFF) { p++; continue; }
    const m = u8[p + 1]; p += 2;
    if (m === 0xFF || m === 0x00 || m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { if (m === 0xFF) p--; continue; }
    const len = u16(), end = p + len - 2;
    if (m === 0xC0 || m === 0xC1) {
      P = u8[p]; Y = (u8[p + 1] << 8) | u8[p + 2]; X = (u8[p + 3] << 8) | u8[p + 4]; const nf = u8[p + 5];
      if (nf !== 1) throw new Error('Colour JPEG is not supported'); comp = { id: u8[p + 6], tq: u8[p + 8] };
    } else if (m === 0xC2 || m === 0xC6 || m === 0xCA || m === 0xCE) throw new Error('Progressive JPEG is not supported yet');
    else if (m === 0xC3) throw new Error('This JPEG is the lossless kind');
    else if ((m >= 0xC5 && m <= 0xCF) && m !== 0xC8 && m !== 0xCC) throw new Error('This kind of JPEG (hierarchical or arithmetic-coded) is not supported');
    else if (m === 0xDB) {
      let q = p;
      while (q < end) { const pq = u8[q] >> 4, tq = u8[q] & 15, t = new Float64Array(64); q++; for (let k = 0; k < 64; k++) { t[ZIGZAG[k]] = pq ? (u8[q] << 8) | u8[q + 1] : u8[q]; q += pq ? 2 : 1; } qt[tq] = t; }
    } else if (m === 0xC4) {
      let q = p;
      while (q < end) {
        const cls = u8[q] >> 4, id = u8[q] & 15, counts = u8.subarray(q + 1, q + 17); q += 17; let total = 0; for (let i = 0; i < 16; i++) total += counts[i];
        const look = new Uint16Array(65536); let code = 0, k = q;       // indexed by the next 16 bits: (code length << 8) | symbol
        for (let l = 1; l <= 16; l++) { for (let i = 0; i < counts[l - 1]; i++) { const sym = u8[k++], lo = code << (16 - l); look.fill((l << 8) | sym, lo, lo + (1 << (16 - l))); code++; } code <<= 1; }
        (cls ? ac : dc)[id] = look; q += total;
      }
    } else if (m === 0xDD) ri = (u8[p] << 8) | u8[p + 1];
    else if (m === 0xDA) { const ns = u8[p]; if (ns !== 1) throw new Error('Colour JPEG is not supported'); scan = { td: u8[p + 2] >> 4, ta: u8[p + 2] & 15 }; }
    p = end;
  }
  if (!scan || !comp || !X || !Y) throw new Error('JPEG: no image found');
  const q = qt[comp.tq], dcl = dc[scan.td], acl = ac[scan.ta]; if (!q || !dcl || !acl) throw new Error('JPEG: missing tables');
  const out = P > 8 ? new Uint16Array(X * Y) : new Uint8Array(X * Y), top = (1 << P) - 1, shift = 1 << (P - 1);
  const bw = Math.ceil(X / 8), bh = Math.ceil(Y / 8), coef = new Float64Array(64), tmp = new Float64Array(64);
  let buf = 0, cnt = 0;                                            // bit buffer: `cnt` valid bits at the top of a 32-bit word
  const fill = () => { while (cnt <= 24) { let b = 0; if (p < n) { b = u8[p]; if (b === 0xFF) { if (u8[p + 1] === 0) p += 2; else b = 0; } else p++; } buf |= b << (24 - cnt); cnt += 8; } };
  const decode = (look) => { fill(); const e = look[buf >>> 16], l = e >> 8; if (!l) throw new Error('JPEG: bad Huffman code'); buf <<= l; cnt -= l; return e & 255; };
  const receive = (s) => { fill(); const v = buf >>> (32 - s); buf <<= s; cnt -= s; return v < (1 << (s - 1)) ? v - (1 << s) + 1 : v; };
  let pred = 0, mcu = 0;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++, mcu++) {
    if (ri && mcu && mcu % ri === 0) {                             // a restart marker: bytes realign and the DC prediction starts again
      buf = 0; cnt = 0; while (p < n - 1 && !(u8[p] === 0xFF && u8[p + 1] >= 0xD0 && u8[p + 1] <= 0xD7)) p++; p += 2; pred = 0;
    }
    coef.fill(0);
    const t = decode(dcl); if (t) pred += receive(t); coef[0] = pred * q[0];
    for (let k = 1; k < 64;) {
      const rs = decode(acl), r = rs >> 4, s = rs & 15;
      if (!s) { if (r === 15) { k += 16; continue; } break; }
      k += r; if (k > 63) break; const z = ZIGZAG[k]; coef[z] = receive(s) * q[z]; k++;
    }
    for (let v = 0; v < 8; v++) {                                  // rows (horizontal frequencies), skipping empty ones
      const o = v * 8; let any = false; for (let u = 0; u < 8; u++) if (coef[o + u]) { any = true; break; }
      if (!any) { for (let x = 0; x < 8; x++) tmp[o + x] = 0; continue; }
      for (let x = 0; x < 8; x++) { const c = x * 8; let a = 0; for (let u = 0; u < 8; u++) a += IDCT_C[c + u] * coef[o + u]; tmp[o + x] = a; }
    }
    const x0 = bx * 8, y0 = by * 8;
    for (let x = 0; x < 8; x++) {                                  // columns
      const xx = x0 + x; if (xx >= X) break;
      for (let y = 0; y < 8; y++) {
        const yy = y0 + y; if (yy >= Y) break; const c = y * 8; let a = 0; for (let v = 0; v < 8; v++) a += IDCT_C[c + v] * tmp[v * 8 + x];
        const val = Math.round(a + shift); out[yy * X + xx] = val < 0 ? 0 : val > top ? top : val;
      }
    }
  }
  return { data: out, width: X, height: Y, precision: P };
}
async function decodeJpegBrowser(u8, n) {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new Error('This browser cannot open JPEG-compressed slices');
  const bmp = await createImageBitmap(new Blob([u8], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, bmp.width, bmp.height).data, out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = d[4 * i]; if (bmp.close) bmp.close();
  return out;
}
const concat = (parts) => { if (parts.length === 1) return parts[0]; let n = 0; for (const a of parts) n += a.length; const o = new Uint8Array(n); let p = 0; for (const a of parts) { o.set(a, p); p += a.length; } return o; };
/** the compressed bytes of each frame of an encapsulated file */
function frameBytes(h) {
  const px = h.pixel, F = px.fragments, u8 = h.bytes, sub = ([p, l]) => u8.subarray(p, p + l);
  if (h.frames === 1) return [concat(F.map(sub))];
  if (F.length === h.frames) return F.map(sub);
  const starts = [];                                               // several fragments per frame: the offset table says where each frame starts, else a JPEG start-of-image does
  if (px.table.length === h.frames) for (let i = 0; i < F.length; i++) if (px.table.includes(F[i][0] - 8 - px.first)) starts.push(i);
  if (starts.length !== h.frames) { starts.length = 0; for (let i = 0; i < F.length; i++) if (u8[F[i][0]] === 0xFF && u8[F[i][0] + 1] === 0xD8) starts.push(i); }
  if (starts.length !== h.frames) throw new Error('The compressed frames could not be told apart');
  return starts.map((s, i) => concat(F.slice(s, i + 1 < starts.length ? starts[i + 1] : F.length).map(sub)));
}
/** Why a header cannot be decoded here, in words for the user — or '' when it can. */
export function unsupported(h) {
  const info = tsInfo(h.ts);
  if (info.unknown) return 'it uses a compression this viewer does not know';
  if (info.codec === null) return `it is compressed with ${info.name}, which this viewer cannot read yet`;
  if ((h.samples || 1) !== 1) return 'it is a colour image, not a scan';
  if (h.bitsAllocated !== 8 && h.bitsAllocated !== 16) return `it stores ${h.bitsAllocated}-bit values`;
  return '';
}
/** → a function frame(i) → typed array of the stored values (rows × cols), masked to the bits stored and sign-extended */
export function frameReader(h) {
  const n = h.rows * h.cols, info = tsInfo(h.ts), bytesPer = h.bitsAllocated / 8, why = unsupported(h); if (why) throw new Error('This series cannot be opened: ' + why + '.');
  const stored = h.bitsStored || h.bitsAllocated, signed = !!h.signed, mask = stored >= 16 ? 0xFFFF : (1 << stored) - 1, signBit = 1 << (stored - 1), mono1 = h.photometric === 'MONOCHROME1';
  const finish = (raw) => {                                        // raw: unsigned stored words
    let out = raw;
    if (signed) { out = new Int16Array(n); for (let i = 0; i < n; i++) { const v = raw[i] & mask; out[i] = v & signBit ? v - (mask + 1) : v; } }
    else if (mask !== (bytesPer === 2 ? 0xFFFF : 0xFF) || mono1) { out = bytesPer === 2 ? new Uint16Array(n) : new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = raw[i] & mask; }
    if (mono1) { const top = signed ? -1 : mask; for (let i = 0; i < n; i++) out[i] = top - out[i]; }
    return out;
  };
  if (!h.pixel.encapsulated) {
    const u8 = h.bytes, base = h.pixel.offset, dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), le = !h.big;
    return async (f) => {
      const p = base + f * n * bytesPer; if (p + n * bytesPer > u8.length) throw new Error('The file is shorter than its header says');
      if (bytesPer === 1) return finish(u8.subarray(p, p + n));
      const raw = new Uint16Array(n);
      if (le && (u8.byteOffset + p) % 2 === 0) raw.set(new Uint16Array(u8.buffer, u8.byteOffset + p, n)); else for (let i = 0; i < n; i++) raw[i] = dv.getUint16(p + 2 * i, le);
      return finish(raw);
    };
  }
  const frames = frameBytes(h);
  return async (f) => {
    const b = frames[f];
    if (info.codec === 'rle') return finish(decodeRLE(b, n, bytesPer));
    if (info.codec === 'jpegll') { const r = decodeJpegLossless(b); if (r.width * r.height !== n) throw new Error('JPEG Lossless: the image size does not match the header'); return finish(r.data); }
    if (h.bitsAllocated === 16 || typeof createImageBitmap === 'undefined') {   // 12-bit lossy JPEG (and any JPEG where the browser can't decode it): done here
      const r = decodeJpegDCT(b); if (r.width * r.height !== n) throw new Error('JPEG: the image size does not match the header'); return finish(r.data);
    }
    return finish(await decodeJpegBrowser(b, n));
  };
}

// ───────────────────────────── zip, read entry by entry ─────────────────────────────
/** zipEntries(blob) → [{ name, size, arrayBuffer() }]: each entry is inflated only when it is asked for, so a zip of a
 *  whole scan never sits in memory twice. Stored and deflated entries; no zip64, no encryption. */
export async function zipEntries(blob) {
  const size = blob.size, tailN = Math.min(size, 65557), tail = new Uint8Array(await blob.slice(size - tailN).arrayBuffer()), tv = new DataView(tail.buffer);
  let p = tail.length - 22; while (p >= 0 && tv.getUint32(p, true) !== 0x06054b50) p--;
  if (p < 0) throw new Error('That is not a zip file');
  const n = tv.getUint16(p + 10, true), cdSize = tv.getUint32(p + 12, true), cdOff = tv.getUint32(p + 16, true);
  if (cdOff === 0xFFFFFFFF || n === 0xFFFF) throw new Error('That zip is too large to open here (zip64): unzip it and choose the folder instead');
  const cd = new Uint8Array(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer()), dv = new DataView(cd.buffer), out = []; let c = 0;
  for (let i = 0; i < n && c + 46 <= cd.length; i++) {
    if (dv.getUint32(c, true) !== 0x02014b50) break;
    const flags = dv.getUint16(c + 8, true), method = dv.getUint16(c + 10, true), csz = dv.getUint32(c + 20, true), usz = dv.getUint32(c + 24, true), nl = dv.getUint16(c + 28, true), xl = dv.getUint16(c + 30, true), cl = dv.getUint16(c + 32, true), lo = dv.getUint32(c + 42, true);
    const name = new TextDecoder().decode(cd.subarray(c + 46, c + 46 + nl)); c += 46 + nl + xl + cl;
    if (name.endsWith('/') || /(^|\/)(__MACOSX\/|\.DS_Store$)/.test(name)) continue;
    out.push({ name, size: usz, async arrayBuffer() {
      if (flags & 1) throw new Error('That zip is password-protected');
      const lh = new DataView(await blob.slice(lo, lo + 30).arrayBuffer()), ds = lo + 30 + lh.getUint16(26, true) + lh.getUint16(28, true), raw = blob.slice(ds, ds + csz);
      if (method === 0) return raw.arrayBuffer();
      if (method !== 8) throw new Error('Unsupported zip compression');
      return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    } });
  }
  return out;
}
export async function looksLikeZip(file) { if (!file.slice) return false; const b = new Uint8Array(await file.slice(0, 4).arrayBuffer()); return b[0] === 0x50 && b[1] === 0x4B && b[2] === 3 && b[3] === 4; }

// ───────────────────────────── series ─────────────────────────────
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const tick = () => new Promise((r) => setTimeout(r, 0));
/** a checksum of bytes (FNV-1a; seed: a second, independent one) */
function sumBytes(u8, seed = 2166136261) { let h = seed >>> 0; for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 16777619); } return h >>> 0; }
/** a file's whole content as a digest: SHA-256 where the browser offers it, otherwise two independent 32-bit checksums and the size */
async function fileDigest(file) {
  const buf = await file.arrayBuffer();
  try { if (globalThis.crypto && crypto.subtle && crypto.subtle.digest) return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (b) => b.toString(16).padStart(2, '0')).join(''); } catch (_) {}
  const u8 = new Uint8Array(buf); return `${u8.length}:${sumBytes(u8)}:${sumBytes(u8, 0x811c9dc5 ^ 0x5bd1e995)}`;
}
/** The technical header of a file, reading no more of it than needed. → header (without its bytes) | null */
async function readHeader(file) {
  let n = 1 << 16;
  for (;;) {
    const whole = !file.slice || n >= file.size, buf = whole ? await file.arrayBuffer() : await file.slice(0, n).arrayBuffer();
    const h = await parseDicom(buf, { partial: !whole });
    if (h && h.truncated) { if (whole) return null; n *= 8; continue; }
    if (h) { h.bytes = null; h.whole = whole; h.fileSize = file.size != null ? file.size : buf.byteLength; h.headSum = sumBytes(new Uint8Array(buf, 0, Math.min(65536, buf.byteLength))); }
    return h;
  }
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const okVec = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
/**
 * scanSeries(files, onProgress(done, total)) → { series:[{ id, modality, rows, cols, count, compression, reason, date, items, duplicates }], skipped, duplicates }
 * Files that are not DICOM images are passed over. A file that is a byte-for-byte copy of another one chosen (the same file
 * under another name, or chosen twice) is read once: it is counted in duplicates (and in its series' duplicates), not offered
 * as a scan of its own. Distinct files are all kept — distinct slices of a series, and distinct scans even of the same size.
 * The largest readable series comes first. Nothing identifying is kept.
 */
export async function scanSeries(files, onProgress) {
  const got = []; let skipped = 0, last = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; let h = null;
    try { h = await readHeader(f); } catch (_) { h = null; }
    if (!h) skipped++; else got.push({ f, h, i });
    if (onProgress && (i - last >= 16 || i === files.length - 1)) { last = i; onProgress(i + 1, files.length); await tick(); }
  }
  // copies: files of the same size whose first 64 kB match are compared whole (a digest of each); the first of a set is kept
  const cand = new Map(); for (const g of got) { const k = `${g.h.fileSize}|${g.h.headSum}`; if (!cand.has(k)) cand.set(k, []); cand.get(k).push(g); }
  let duplicates = 0;
  for (const list of cand.values()) { if (list.length < 2) continue; const seen = new Map(); for (const g of list) { let d; try { d = await fileDigest(g.f); } catch (_) { continue; } const first = seen.get(d); if (first) { g.copyOf = first; duplicates++; } else seen.set(d, g); } }
  const map = new Map(), sOf = new Map();
  for (const g of got) {
    const { f, h, i } = g; if (g.copyOf) continue;
    const iop = okVec(h.iop, 6) ? h.iop.map((v) => Math.round(v * 100)).join(',') : '', key = hash(`${h.seriesUid || ''}|${h.rows}x${h.cols}|${iop}|${h.ts}|${h.frames > 1 ? i : ''}`);
    delete h.seriesUid;                                            // only its hash was needed
    let s = map.get(key); if (!s) map.set(key, s = { id: key, modality: /^[A-Z]{2,4}$/.test(h.modality || '') ? h.modality : '', rows: h.rows, cols: h.cols, count: 0, ts: h.ts, compression: tsInfo(h.ts).name, reason: unsupported(h), date: /^\d{8}$/.test(h.studyDate || '') ? h.studyDate : '', items: [], duplicates: 0 });
    s.items.push({ file: f, h }); s.count += h.frames; sOf.set(g, s);
  }
  for (const g of got) if (g.copyOf) { let o = g.copyOf; while (o.copyOf) o = o.copyOf; const s = sOf.get(o); if (s) s.duplicates++; }
  for (const g of got) { delete g.h.headSum; }
  const series = [...map.values()].sort((a, b) => (!!a.reason - !!b.reason) || (b.count * b.rows * b.cols - a.count * a.rows * a.cols));
  return { series, skipped, duplicates };
}

/**
 * loadVolume(series, onProgress(done, total)) → the volume:
 *   data     Int16Array, value at (i, j, k) = data[i + nx·(j + ny·k)] + shift   (shift is 0 unless the values need more than 16 signed bits)
 *   dims     [nx, ny, nz]      spacing [sx, sy, sz] mm
 *   origin   patient position (LPS, mm) of voxel (0, 0, 0); voxel (i, j, k) is at origin + (i·sx, j·sy, k·sz):
 *            the volume is turned on loading so that +i is the patient's left, +j posterior and +k up
 *   min, max (of data), modality, date, compression, warnings[]
 *   guessed  true when the files gave no slice positions and the first slice was taken as the top (see flipStack)
 */
export async function loadVolume(series, onProgress) {
  if (series.reason) throw new Error('This series cannot be opened: ' + series.reason + '. Export it from the CBCT software as uncompressed DICOM and try again.');
  const h0 = series.items[0].h, nx = series.cols, ny = series.rows, warnings = [];
  const iop = okVec(h0.iop, 6) ? h0.iop : (h0.shared && h0.shared[0] && h0.shared[0].planeOrientation && okVec(h0.shared[0].planeOrientation[0].iop, 6) ? h0.shared[0].planeOrientation[0].iop : null);
  const R = iop ? iop.slice(0, 3) : [1, 0, 0], C = iop ? iop.slice(3, 6) : [0, 1, 0], Nn = cross(R, C);
  if (!iop) warnings.push('The files do not say which way the scan faces: left/right and front/back are assumed.');
  // every slice: which file and frame, and where it lies along the stack
  const slices = []; let havePos = true, guessed = false;
  for (const it of series.items) {
    const h = it.h, sh = (h.shared && h.shared[0]) || {}, pm = (sh.pixelMeasures && sh.pixelMeasures[0]) || {};
    const step = pm.spacingBetween || h.spacingBetween || pm.sliceThickness || h.sliceThickness || 0;
    for (let f = 0; f < h.frames; f++) {
      let ipp = null;
      if (h.frames > 1) {
        const pf = h.perFrame && h.perFrame[f], pp = pf && pf.planePosition && pf.planePosition[0];
        if (pp && okVec(pp.ipp, 3)) ipp = pp.ipp;
        else if (okVec(h.ipp, 3)) { const off = Array.isArray(h.frameOffsets) && h.frameOffsets.length === h.frames ? h.frameOffsets[f] - h.frameOffsets[0] : f * step; ipp = [h.ipp[0] + Nn[0] * off, h.ipp[1] + Nn[1] * off, h.ipp[2] + Nn[2] * off]; if (!step && !Array.isArray(h.frameOffsets)) havePos = false; }
      } else if (okVec(h.ipp, 3)) ipp = h.ipp;
      if (!ipp) havePos = false;
      slices.push({ it, f, ipp, d: ipp ? dot(ipp, Nn) : 0, order: (h.instance || 0) * 4096 + f });
    }
  }
  const pm0 = (h0.shared && h0.shared[0] && h0.shared[0].pixelMeasures && h0.shared[0].pixelMeasures[0]) || {};
  const ps = okVec(h0.pixelSpacing, 2) ? h0.pixelSpacing : okVec(pm0.pixelSpacing, 2) ? pm0.pixelSpacing : null;
  if (!ps) warnings.push('The files do not give a pixel size: 1 mm is assumed, so measurements are not in real millimetres.');
  const sx = ps ? ps[1] : 1, sy = ps ? ps[0] : 1; let sz;
  if (havePos) {
    slices.sort((a, b) => a.d - b.d);
    for (let i = slices.length - 1; i > 0; i--) if (Math.abs(slices[i].d - slices[i - 1].d) < 1e-4) slices.splice(i, 1);   // the same slice twice
    const gaps = []; for (let i = 1; i < slices.length; i++) gaps.push(slices[i].d - slices[i - 1].d);
    const sorted = gaps.slice().sort((a, b) => a - b); sz = sorted.length ? Math.round(sorted[sorted.length >> 1] * 1e5) / 1e5 : (h0.sliceThickness || sx);
    if (gaps.some((g) => Math.abs(g - sz) > 0.05 * sz + 1e-3)) warnings.push('The slices are not evenly spaced (some may be missing): distances up and down may be wrong.');
  } else {
    // No positions in the files: the numbered order is all there is to go by. The CBCT units that write such files (one file,
    // every slice a frame, no positions) number the slices from the top of the head down, so the first is taken as the top:
    // where the slices' own normal points up, the stack runs against the numbers. That is a guess (guessed: true below), and
    // flipStack turns the scan over if it is wrong.
    slices.sort((a, b) => a.order - b.order); if (Math.abs(Nn[2]) > 0.7 && Nn[2] > 0) slices.reverse(); guessed = true;
    sz = pm0.spacingBetween || h0.spacingBetween || pm0.sliceThickness || h0.sliceThickness || sx;
    warnings.push('The files do not say where each slice lies: the first slice is taken as the top. If the scan is upside-down, turn it over with “Flip top to bottom”.');
  }
  const nz = slices.length; if (nz < 2) throw new Error('Only one slice was found: a CBCT volume needs the whole series.');
  if (nx * ny * nz > MAX_VOXELS) throw new Error(`This scan is too large to open here (${Math.round(nx * ny * nz / 1e6)} million voxels; the limit is ${MAX_VOXELS / 1e6} million).`);
  let data; try { data = new Int16Array(nx * ny * nz); } catch (_) { throw new Error('Not enough memory to open this scan on this device: close other tabs and try again, or use a computer with more memory.'); }
  // values: stored × slope + intercept (DICOM PS3.3 C.8.15.3.10), kept as 16-bit signed numbers (with one shift for the whole
  // volume if they would not fit). The transform is each frame's own: in an enhanced (functional-group) file its Pixel Value
  // Transformation (0028,9145) in the per-frame group if it has one there, else the one in the group shared by all frames; in
  // a classic file the Rescale Slope and Intercept of the file. It is looked up for the frame a slice came from, so it stays
  // with that frame's pixels however the slices are sorted (and a later flipStack moves values that are already right).
  const okN = Number.isFinite, pvOf = (o) => (o && o.pixelValue && o.pixelValue[0]) || null, calib = { slope0: false, partial: false, lut: false, from: new Set() };
  const rescale = (h, f = 0) => {
    const own = pvOf(h.perFrame && h.perFrame[f]), sh = pvOf(h.shared && h.shared[0]); let src = null, from = 'none';
    if (own && (okN(own.slope) || okN(own.intercept))) { src = own; from = 'frame'; } else if (sh && (okN(sh.slope) || okN(sh.intercept))) { src = sh; from = 'shared'; } else if (okN(h.slope) || okN(h.intercept)) { src = h; from = 'file'; }
    if (from !== 'frame' && h.perFrame && h.perFrame.some((p) => { const q = pvOf(p); return q && (okN(q.slope) || okN(q.intercept)); })) calib.partial = true;   // some frames have their own, this one has not
    calib.from.add(from); let sl = src && okN(src.slope) ? src.slope : 1; const b = src && okN(src.intercept) ? src.intercept : 0;
    if (sl === 0) { calib.slope0 = true; sl = 1; }
    return [sl, b];
  };
  for (const it of series.items) { const h = it.h; if (h.modalityLut || (h.shared && h.shared[0] && h.shared[0].modalityLut) || (h.perFrame && h.perFrame.some((p) => p && p.modalityLut))) calib.lut = true; }
  // Most scans fit 16 signed bits as they are. Whether this one does is judged from the values of its middle slice (not from
  // what its bits could hold: a 16-bit unsigned CT with an intercept of −1024 could reach 64511 but never does). If they do not
  // fit, one shift is taken off the whole volume (value = data + shift) and anything still outside is clipped, with a warning.
  const mid = slices[slices.length >> 1], [sm, bm] = rescale(mid.it.h, mid.f); let shift = 0;
  try {
    const hm = mid.it.h.pixel.encapsulated || mid.it.h.frames === 1 || !mid.it.file.slice ? await parseDicom(await mid.it.file.arrayBuffer()) : null;
    let raw; if (hm) raw = await frameReader(hm)(mid.f); else { const fl = mid.it.h.rows * mid.it.h.cols * (mid.it.h.bitsAllocated / 8), off = mid.it.h.pixel.offset + mid.f * fl; raw = await frameReader({ ...mid.it.h, frames: 1, bytes: new Uint8Array(await mid.it.file.slice(off, off + fl).arrayBuffer()), pixel: { offset: 0, length: fl, encapsulated: false } })(0); }
    let a = Infinity, b = -Infinity; for (let i = 0; i < raw.length; i++) { const v = raw[i] * sm + bm; if (v < a) a = v; if (v > b) b = v; }
    if (a < -32000 || b > 32000) shift = Math.round((a + b) / 2);
  } catch (_) { shift = 0; }
  let min = 32767, max = -32768, clipped = false, done = 0;
  const put = (k, raw, h, f) => {
    const [s, b] = rescale(h, f), o = k * nx * ny, n = nx * ny, add = b - shift;
    if (s === 1 && Number.isInteger(add)) for (let i = 0; i < n; i++) { let v = raw[i] + add; if (v > 32767) { v = 32767; clipped = true; } else if (v < -32768) { v = -32768; clipped = true; } data[o + i] = v; if (v < min) min = v; if (v > max) max = v; }
    else for (let i = 0; i < n; i++) { let v = Math.round(raw[i] * s + add); if (v > 32767) { v = 32767; clipped = true; } else if (v < -32768) { v = -32768; clipped = true; } data[o + i] = v; if (v < min) min = v; if (v > max) max = v; }
  };
  const byItem = new Map(); slices.forEach((s, k) => { if (!byItem.has(s.it)) byItem.set(s.it, []); byItem.get(s.it).push([s.f, k]); });
  for (const [it, list] of byItem) {
    const h = it.h, file = it.file, frameLen = h.rows * h.cols * (h.bitsAllocated / 8);
    if (h.rows !== ny || h.cols !== nx) throw new Error('The slices of this series are not all the same size.');
    if (h.frames > 1 && !h.pixel.encapsulated && !tsInfo(h.ts).deflated && file.slice && file.size > 96e6) {
      // a large uncompressed multi-frame file: read a few frames at a time rather than the whole file at once
      const hh = { ...h, frames: 1 }; list.sort((a, b) => a[0] - b[0]);
      for (let a = 0; a < list.length;) {
        let b = a; while (b + 1 < list.length && list[b + 1][0] === list[b][0] + 1 && b - a < 15) b++;
        const off = h.pixel.offset + list[a][0] * frameLen, buf = new Uint8Array(await file.slice(off, off + (b - a + 1) * frameLen).arrayBuffer());
        for (let q = a; q <= b; q++) { const rd = frameReader({ ...hh, bytes: buf, pixel: { offset: (q - a) * frameLen, length: frameLen, encapsulated: false } }); put(list[q][1], await rd(0), h, list[q][0]); }
        done += b - a + 1; a = b + 1; if (onProgress) { onProgress(done, nz); await tick(); }
      }
      continue;
    }
    const full = await parseDicom(await file.arrayBuffer()); if (!full) throw new Error('A file of the series could not be read.');
    const rd = frameReader(full);
    for (const [f, k] of list) { put(k, await rd(f), h, f); done++; if (onProgress && (done % 8 === 0 || done === nz)) { onProgress(done, nz); await tick(); } }
  }
  if (clipped) warnings.push('Some values were outside the range that can be shown and were clipped.');
  // calibration this reader cannot apply is said plainly: the values shown may then not be CT numbers
  if (calib.lut) warnings.push('The files turn stored values into CT numbers with a lookup table, which is not read here: the values shown are the stored ones, so grey levels, thresholds and any value read off the scan may be wrong.');
  if (calib.slope0) warnings.push('A rescale slope of 0 was found and ignored (taken as 1): the values shown may not be CT numbers.');
  if (calib.partial) warnings.push('Some frames carry a value transform of their own and others do not: those without were taken with the shared or file-wide one, so their values may not match.');
  let vol = { data, dims: [nx, ny, nz], spacing: [sx, sy, sz], origin: slices[0].ipp ? slices[0].ipp.slice() : [0, 0, 0], min, max, shift, modality: series.modality, date: series.date, compression: series.compression, warnings };
  if (guessed) vol.guessed = true;
  vol.calibration = calib.from.has('frame') ? 'per frame' : calib.from.has('shared') ? 'shared' : calib.from.has('file') ? 'file' : 'none';
  vol = reorient(vol, [R, C, Nn]);
  return vol;
}
/** Turn the volume so its axes are the patient's: +i left, +j posterior, +k up (a copy is made only when a turn is needed). */
export function reorient(vol, dirs) {
  const m = [0, 1, 2], sgn = [1, 1, 1], used = new Set(); let tilt = 0;
  for (let a = 0; a < 3; a++) { let best = -1, bv = -1; for (let j = 0; j < 3; j++) { const v = Math.abs(dirs[j][a]); if (!used.has(j) && v > bv) { bv = v; best = j; } } used.add(best); m[a] = best; sgn[a] = dirs[best][a] < 0 ? -1 : 1; tilt = Math.max(tilt, Math.acos(Math.min(1, bv)) * 180 / Math.PI); }
  if (tilt > 2) vol.warnings.push(`The scan is tilted ${tilt.toFixed(0)}° in its own coordinates: it is shown along its own axes.`);
  const n = vol.dims, S = vol.spacing, o = [0, 0, 0]; for (let a = 0; a < 3; a++) o[m[a]] = sgn[a] > 0 ? 0 : n[m[a]] - 1;
  const origin = [0, 1, 2].map((c) => vol.origin[c] + o[0] * S[0] * dirs[0][c] + o[1] * S[1] * dirs[1][c] + o[2] * S[2] * dirs[2][c]);
  if (m[0] === 0 && m[1] === 1 && m[2] === 2) {                 // the axes are in order: at most some of them run backwards — turned in place, no copy
    const [nx, ny, nz] = n, d = vol.data, sl = nx * ny;
    if (sgn[2] < 0) { const tmp = new Int16Array(sl); for (let k = 0; k < nz >> 1; k++) { const a = k * sl, b = (nz - 1 - k) * sl; tmp.set(d.subarray(a, a + sl)); d.copyWithin(a, b, b + sl); d.set(tmp, b); } }
    if (sgn[1] < 0) { const tmp = new Int16Array(nx); for (let k = 0; k < nz; k++) for (let j = 0; j < ny >> 1; j++) { const a = k * sl + j * nx, b = k * sl + (ny - 1 - j) * nx; tmp.set(d.subarray(a, a + nx)); d.copyWithin(a, b, b + nx); d.set(tmp, b); } }
    if (sgn[0] < 0) for (let r = 0; r < ny * nz; r++) d.subarray(r * nx, (r + 1) * nx).reverse();
    return { ...vol, origin };
  }
  const nn = [n[m[0]], n[m[1]], n[m[2]]], st = [1, n[0], n[0] * n[1]], out = new Int16Array(vol.data.length), src = vol.data;
  const s0 = st[m[0]] * sgn[0], s1 = st[m[1]] * sgn[1], s2 = st[m[2]] * sgn[2], base = o[0] * st[0] + o[1] * st[1] + o[2] * st[2]; let q = 0;
  for (let k = 0; k < nn[2]; k++) for (let j = 0; j < nn[1]; j++) { let p = base + k * s2 + j * s1; for (let i = 0; i < nn[0]; i++, p += s0) out[q++] = src[p]; }
  return { ...vol, data: out, dims: nn, spacing: [S[m[0]], S[m[1]], S[m[2]]], origin };
}

// ───────────────────────────── NRRD ─────────────────────────────
// teem's "nearly raw raster data" (https://teem.sourceforge.net/nrrd/format.html), as 3D Slicer, ITK and others write a volume:
// a short text header, then the samples, in the same file (".nrrd") or another one (".nhdr" naming it in "data file:").
/** looksLikeNrrd(file) → whether it is an NRRD header: named .nrrd or .nhdr, or starting "NRRD000" */
export async function looksLikeNrrd(f) {
  if (/\.(nrrd|nhdr)$/i.test((f && f.name) || '')) return true; if (!f || !f.slice) return false;
  const b = new Uint8Array(await f.slice(0, 7).arrayBuffer()); return b.length === 7 && String.fromCharCode(...b) === 'NRRD000';
}
const NRRD_TYPES = { i1: ['int8', 'signed char', 'int8_t'], u1: ['uchar', 'unsigned char', 'uint8', 'uint8_t'], i2: ['short', 'short int', 'signed short', 'signed short int', 'int16', 'int16_t'],
  u2: ['ushort', 'unsigned short', 'unsigned short int', 'uint16', 'uint16_t'], i4: ['int', 'signed int', 'int32', 'int32_t'], u4: ['uint', 'unsigned int', 'uint32', 'uint32_t'], f4: ['float'], f8: ['double'] };
/**
 * parseNrrdHeader(bytes) → { fields, end } | null: the header's fields by name (lower case; key/value pairs "key:=value" and
 * comments are passed over — they may carry anything, a name included) and where the samples start (just after the blank line
 * that ends the header; the length of what was given when it has none, as a detached header need not).
 */
export function parseNrrdHeader(bytes) {
  if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 7)) !== 'NRRD000') return null;
  const fields = {}; let p = 0, end = bytes.length;
  while (p < bytes.length) {
    let q = p; while (q < bytes.length && bytes[q] !== 10) q++;
    const line = new TextDecoder('latin1').decode(bytes.subarray(p, q)).replace(/\r$/, ''); p = q + 1;
    if (q >= bytes.length && p > bytes.length) { if (line.trim()) { const m = /^([^:#][^:]*?):\s(.*)$/.exec(line); if (m && !line.includes(':=')) fields[m[1].trim().toLowerCase()] = m[2].trim(); } break; }
    if (!line.trim()) { end = p; break; }
    if (line.startsWith('#') || line.startsWith('NRRD000') || /^[^:]*:=/.test(line)) continue;
    const m = /^([^:]+?):\s+(.*)$/.exec(line); if (m) fields[m[1].trim().toLowerCase()] = m[2].trim();
  }
  return { fields, end };
}
/**
 * loadNrrd(file, others, onProgress(done, total)) → the volume, as loadVolume gives it, from an NRRD file: attached or detached
 * samples ("data file:" is looked for among others by its name), raw, gzip or text encoding, either byte order, 8, 16 or 32-bit
 * integers or 32 or 64-bit floats, a byte skip and a line skip. Where "space directions" and "space origin" are given in a named
 * space (left-posterior-superior, right-anterior-superior, …) they are turned into the patient's (LPS) and the volume is turned
 * as a DICOM one is (reorient); values are kept as they are (an NRRD has no rescale), in 16 bits with one shift if they need
 * more, floats rounded — or stretched, with a warning, if all of them lie within a hundred.
 */
export async function loadNrrd(file, others = [], onProgress) {
  let head = new Uint8Array(await file.slice(0, 65536).arrayBuffer()), hd = parseNrrdHeader(head);
  for (let n = 262144; hd && hd.end === head.length && head.length < file.size && n <= 4194304; n *= 4) { head = new Uint8Array(await file.slice(0, n).arrayBuffer()); hd = parseNrrdHeader(head); }
  if (!hd) throw new Error('This is not an NRRD file (it does not start “NRRD000”).');
  const F = hd.fields, fail = (m) => { throw new Error('This NRRD cannot be opened: ' + m + '.'); }, warnings = [];
  const tname = (F.type || '').toLowerCase().replace(/\s+/g, ' '), type = Object.keys(NRRD_TYPES).find((k) => NRRD_TYPES[k].includes(tname));
  // (nothing from the header is shown back — not its type, space, units or file names: a header can hold anything)
  if (!type) fail(/long|64/.test(tname) ? '64-bit integers are not read here' : tname === 'block' ? 'its samples are blocks, not numbers' : 'its sample type is missing or not one read here');
  const dim = +F.dimension, sizes = (F.sizes || '').split(/\s+/).map(Number); if (!(dim >= 3) || sizes.length !== dim || sizes.some((n) => !(n >= 1) || !Number.isInteger(n))) fail('its sizes are missing or do not match its dimension');
  // the axes in space: those with a direction ("none" for any other axis); without "space directions", three axes and no more
  const dirTxt = F['space directions'], dirs0 = dirTxt ? (dirTxt.match(/\([^)]*\)|none/gi) || []) : null;
  if (dirs0 && dirs0.length !== dim) fail('its space directions do not match its dimension');
  const spatial = []; for (let a = 0; a < dim; a++) if (dirs0 ? !/^none$/i.test(dirs0[a]) : true) spatial.push(a);
  if (spatial.length !== 3) fail(dirs0 ? 'it does not have three axes in space' : `it has ${dim} axes and no space directions to say which three are in space`);
  if (sizes.some((n, a) => !spatial.includes(a) && n > 1)) fail('it has more than one value at each point (colour, several channels or a time series): only a single grey-scale volume can be opened');
  const nx = sizes[spatial[0]], ny = sizes[spatial[1]], nz = sizes[spatial[2]], total = nx * ny * nz;
  if (nz < 2) fail('it has only one slice');
  if (total > MAX_VOXELS) throw new Error(`This scan is too large to open here (${Math.round(total / 1e6)} million voxels; the limit is ${MAX_VOXELS / 1e6} million).`);
  // the space: its three words give each axis's sign towards the patient's left, back and top (DICOM's LPS)
  const space = (F.space || '').toLowerCase().trim(), named = { lps: 'left-posterior-superior', ras: 'right-anterior-superior', las: 'left-anterior-superior', rps: 'right-posterior-superior', lpi: 'left-posterior-inferior', rai: 'right-anterior-inferior', lai: 'left-anterior-inferior', rpi: 'right-posterior-inferior' };
  const words = (named[space] || space).split('-'); let sign = [1, 1, 1];
  if (words.length === 3 && /^(left|right)$/.test(words[0]) && /^(posterior|anterior)$/.test(words[1]) && /^(superior|inferior)$/.test(words[2])) sign = [words[0] === 'left' ? 1 : -1, words[1] === 'posterior' ? 1 : -1, words[2] === 'superior' ? 1 : -1];
  else if (dirs0) warnings.push(space ? 'The file’s space is not one tied to the patient (left or right, front or back): it is taken as left-posterior-superior (DICOM’s), so left and right or front and back may be the wrong way round.' : 'The file does not name its space: it is taken as left-posterior-superior (DICOM’s), so left and right or front and back may be the wrong way round.');
  const unit = ((F['space units'] || '').match(/"([^"]*)"/) || [])[1] || 'mm', toMm = { mm: 1, millimeter: 1, millimeters: 1, cm: 10, m: 1000, um: 0.001, 'µm': 0.001, micron: 0.001 }[unit.toLowerCase()];
  if (!toMm) warnings.push('The file gives its sizes in a unit other than millimetres, centimetres or metres: they are taken as millimetres.');
  const k = toMm || 1, vec = (t) => (t.match(/-?[\d.]+(?:e[-+]?\d+)?/gi) || []).map(Number);
  let dirs, spacing, origin = [0, 0, 0];
  if (dirs0) {
    const V = spatial.map((a) => vec(dirs0[a]).map((x, c) => x * sign[c] * k)); if (V.some((v) => v.length !== 3 || v.some((x) => !Number.isFinite(x)))) fail('its space directions cannot be read');
    spacing = V.map((v) => Math.hypot(...v)); if (spacing.some((s) => !(s > 0))) fail('one of its axes has no length'); dirs = V.map((v, a) => v.map((x) => x / spacing[a]));
    if (F['space origin']) { const o = vec(F['space origin']); if (o.length === 3 && o.every(Number.isFinite)) origin = o.map((x, c) => x * sign[c] * k); }
  } else {
    const sp = F.spacings ? F.spacings.split(/\s+/).map(Number) : [], mins = F['axis mins'] ? F['axis mins'].split(/\s+/).map(Number) : [];
    spacing = spatial.map((a) => (sp[a] > 0 ? sp[a] * k : NaN)); if (spacing.some((s) => !Number.isFinite(s))) { spacing = spacing.map((s) => (Number.isFinite(s) ? s : 1)); warnings.push('The file does not give a voxel size: 1 mm is assumed, so measurements are not in real millimetres.'); }
    origin = spatial.map((a) => (Number.isFinite(mins[a]) ? mins[a] * k : 0)); dirs = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    warnings.push('The file does not say which way the scan faces: left/right and front/back are assumed.');
  }
  // where the samples are
  const enc = (F.encoding || 'raw').toLowerCase(), size = { i1: 1, u1: 1, i2: 2, u2: 2, i4: 4, u4: 4, f4: 4, f8: 8 }[type], nBytes = total * size;
  if (/^(bz2|bzip2)$/.test(enc)) fail('its samples are compressed with bzip2, which a browser cannot undo: save it with gzip or raw encoding');
  if (!/^(raw|gz|gzip|txt|text|ascii)$/.test(enc)) fail('its encoding is not one read here (raw, gzip and text are)');
  let src = file, off = hd.end; const df = F['data file'] || F.datafile;
  if (df) {
    if (/^LIST/i.test(df) || /%/.test(df) || /\s\d+\s+\d+/.test(df)) fail('its samples are spread over several files');
    const want = df.replace(/\\/g, '/').split('/').pop().toLowerCase(), hit = others.find((f) => f !== file && (f.name || '').split('/').pop().toLowerCase() === want);
    if (!hit) throw new Error('This NRRD header keeps its samples in a separate file: open that file together with the header (choose both, or the folder they are in).');
    src = hit; off = 0;
  }
  const lineSkip = +(F['line skip'] || F.lineskip || 0), byteSkip = +(F['byte skip'] || F.byteskip || 0);
  if (lineSkip > 0) { const b = new Uint8Array(await src.slice(off, off + 1048576).arrayBuffer()); let n = 0, q = 0; while (q < b.length && n < lineSkip) if (b[q++] === 10) n++; off += q; }
  const gz = /^(gz|gzip)$/.test(enc), text = /^(txt|text|ascii)$/.test(enc);
  if (!gz && !text) { if (byteSkip === -1) off = src.size - nBytes; else if (byteSkip > 0) off += byteSkip; if (src.size - off < nBytes) fail(`its data are ${src.size - off} bytes, short of the ${nBytes} its sizes need`); }
  // every sample in turn, as a number, to fn(value, index): streamed, so a large file is never held whole
  const little = !/^big/i.test(F.endian || 'little');
  const each = async (fn) => {
    if (text) { const t = await src.slice(off).text(), toks = t.split(/\s+/).filter(Boolean); if (toks.length < total) fail(`it has ${toks.length} numbers, short of the ${total} its sizes need`); for (let i = 0; i < total; i++) fn(+toks[i], i); return; }
    let stream = src.slice(off).stream(); if (gz) stream = stream.pipeThrough(new DecompressionStream('gzip'));
    const rd = stream.getReader(), carry = new Uint8Array(8); let nc = 0, i = 0, skip = gz ? Math.max(0, byteSkip) : 0, last = 0;
    const get = { i1: (v, o) => v.getInt8(o), u1: (v, o) => v.getUint8(o), i2: (v, o) => v.getInt16(o, little), u2: (v, o) => v.getUint16(o, little), i4: (v, o) => v.getInt32(o, little), u4: (v, o) => v.getUint32(o, little), f4: (v, o) => v.getFloat32(o, little), f8: (v, o) => v.getFloat64(o, little) }[type];
    while (i < total) {
      const { value, done } = await rd.read(); if (done) break; let c = value, p = 0;
      if (skip) { const s2 = Math.min(skip, c.length); skip -= s2; p = s2; }
      if (nc) { while (nc < size && p < c.length) carry[nc++] = c[p++]; if (nc === size) { fn(get(new DataView(carry.buffer), 0), i++); nc = 0; } }
      const dv = new DataView(c.buffer, c.byteOffset, c.byteLength), endAt = c.length - ((c.length - p) % size);
      for (; p < endAt && i < total; p += size) fn(get(dv, p), i++);
      while (p < c.length && i < total) carry[nc++] = c[p++];
      if (onProgress && i - last > 4e6) { last = i; onProgress(i, total); await tick(); }
    }
    try { rd.cancel(); } catch (_) {}
    if (i < total) fail(`its data end after ${i} of the ${total} samples its sizes need`);
  };
  // the values: kept as they are where they fit 16 signed bits; otherwise one shift for all (and clipping beyond), floats rounded
  let data; try { data = new Int16Array(total); } catch (_) { throw new Error('Not enough memory to open this scan on this device: close other tabs and try again, or use a computer with more memory.'); }
  let shift = 0, scale = 1, clipped = false, min = 32767, max = -32768;
  if (!['i1', 'u1', 'i2'].includes(type)) {
    let a = Infinity, b = -Infinity, frac = false; await each((v) => { if (v < a) a = v; if (v > b) b = v; if (!frac && v !== Math.round(v)) frac = true; });
    if (type[0] === 'f' && frac && b - a < 100 && b > a) { scale = 3800 / (b - a); warnings.push('The values all lie within a narrow range of fractions (not CT numbers): they were stretched to be shown, so a value read off the scan is not the file’s own.'); }
    if (a * scale < -32000 || b * scale > 32000) shift = Math.round((a + b) * scale / 2);
  }
  await each((v, i) => { let x = Math.round(v * scale) - shift; if (x > 32767) { x = 32767; clipped = true; } else if (x < -32768) { x = -32768; clipped = true; } else if (Number.isNaN(x)) x = 0; data[i] = x; if (x < min) min = x; if (x > max) max = x; });
  if (onProgress) onProgress(total, total);
  if (clipped) warnings.push('Some values were outside the range that can be shown and were clipped.');
  let vol = { data, dims: [nx, ny, nz], spacing, origin, min, max, shift, modality: '', date: '', compression: `NRRD, ${gz ? 'gzip' : text ? 'text' : 'raw'}${df ? ' (separate data file)' : ''}`, warnings, calibration: 'none', source: 'nrrd' };
  return reorient(vol, dirs);
}

// ───────────────────────────── the phantom: a made-up lower jaw ─────────────────────────────
// A horseshoe of bone (cortex over spongy bone) with fourteen teeth: enamel caps, dentine, a pulp chamber and canal, roots
// in sockets with a thin dark periodontal ligament space and a bright socket lining. All of it is plain geometry, so the
// tests know exactly where everything is. Coordinates are the patient's (LPS, mm): +X left, +Y posterior, +Z up.
export const PHANTOM = { air: -1000, soft: 60, spongy: 550, cortex: 1300, pdl: 150, pulp: 80, dentine: 1700, enamel: 2800, pdlWidth: 0.3, crest: 0, boneBottom: -17, boneHalf: 5.6 };
// A second set of values and shapes, "clinical": measured from a real 0.25 mm CBCT (i-CAT) — what each tissue reads once the
// scanner's blur is allowed for, the blur itself (a Gaussian of sigma 0.32 mm in the slice, 0.28 mm along the axis) and the
// noise (sd 27, smooth over about a voxel). Narrow canals, a thin ligament space, bone as bright as dentine: what a real
// scan gives the tooth and canal finders to work with.
export const CLINICAL = { air: -1000, soft: 60, spongy: 550, marrow: 220, trabecula: 980, cortex: 1300, pdl: 60, pulp: 60, dentine: 1350, enamel: 2900, pdlWidth: 0.2, lining: 0.3, cortexWidth: 1.5, crest: 0, boneBottom: -17, boneHalf: 5.6, blur: 0.32, blurZ: 0.28, noise: 27, noiseBlur: 0.26, noiseBlurZ: 0.19 };
const TEETH = [ // one side, from the midline back: name digit, mesiodistal width, buccolingual width, root length, crown height, two roots?
  [1, 5.4, 6.0, 12.0, 9.0, 0], [2, 6.0, 6.3, 13.0, 9.2, 0], [3, 7.0, 7.6, 15.0, 10.0, 0], [4, 7.0, 7.8, 13.5, 8.4, 0], [5, 7.2, 8.2, 14.0, 8.0, 0], [6, 10.8, 10.0, 12.5, 7.4, 1], [7, 10.2, 9.8, 12.0, 7.0, 1],
];
function archLine() {                                             // the centre line of the arch, right to left, as a dense polyline with its arc length
  const a = 24, b = 27, leg = 17, pts = [];
  for (let i = 40; i >= 1; i--) pts.push([-(a + 2 * i / 40), leg * i / 40]);
  for (let i = 0; i <= 160; i++) { const t = -Math.PI / 2 + Math.PI * i / 160; pts.push([a * Math.sin(t), -b * Math.cos(t)]); }
  for (let i = 1; i <= 40; i++) pts.push([a + 2 * i / 40, leg * i / 40]);
  const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, s, length: s[s.length - 1] };
}
function archAt(L, s) {                                           // point and unit tangent at arc length s
  const S = L.s; let lo = 0, hi = S.length - 1; s = Math.max(0, Math.min(L.length, s));
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
  const t = (s - S[lo]) / ((S[hi] - S[lo]) || 1), a = L.pts[lo], b = L.pts[hi], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return { p: [a[0] + dx * t, a[1] + dy * t], t: [dx / l, dy / l] };
}
const sminK = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
function roundCone(px, py, pz, a, b, r1, r2) {                    // exact distance to a cone with rounded ends between a (radius r1) and b (radius r2)
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2], l2 = bax * bax + bay * bay + baz * baz, rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
  const pax = px - a[0], pay = py - a[1], paz = pz - a[2], y = pax * bax + pay * bay + paz * baz, z = y - l2;
  const qx = pax * l2 - bax * y, qy = pay * l2 - bay * y, qz = paz * l2 - baz * y, x2 = qx * qx + qy * qy + qz * qz, y2 = y * y * l2, z2 = z * z * l2, k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
const ellipsoid = (x, y, z, rx, ry, rz) => { const a = x / rx, b = y / ry, c = z / rz, k0 = Math.sqrt(a * a + b * b + c * c), d = a / rx, e = b / ry, f = c / rz, k1 = Math.sqrt(d * d + e * e + f * f); return k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(rx, ry, rz); };
/** distance to a chain of round cones through pts = [[a, b, c, radius], …] */
function chain(a, b, c, pts) { let d = Infinity; for (let i = 0; i + 1 < pts.length; i++) { const v = roundCone(a, b, c, pts[i], pts[i + 1], pts[i][3], pts[i + 1][3]); if (v < d) d = v; } return d; }
const cappedCyl = (a, b, c, c0, hh, r) => { const dr = Math.hypot(a, b) - r, dz = Math.abs(c - c0) - hh; return Math.min(Math.max(dr, dz), 0) + Math.hypot(Math.max(dr, 0), Math.max(dz, 0)); };
/**
 * The clinical shapes of a tooth, in its own coordinates (a towards +u, b towards the tongue, c up the axis from the bone crest):
 * { lobes: [chain, …] (each root, or each half of a figure-of-eight root, as a chain of round cones, curving at the apex),
 *   trunk: { c0, hh, r } | null, canals: [chain, …] (one per lobe, from inside the chamber to about a millimetre short of the
 *   apex, tapering from about 0.9 mm across to 0.25 mm), horns: [chain, …], chamber: { c, ra, rb, rc }, roots (how many) }
 * dist: +1 or −1, which way along a is distal. Lower molars have a figure-of-eight mesial root with two canals and a distal
 * root; with three (46) the distal root is two separate roots.
 */
function clinicalShape(t, d, dist) {
  const R = t.root, md = t.md, bl = t.bl, m = -dist;
  if (!t.two) {
    const R0 = 0.40 * Math.min(md, bl), bend = 0.5 + 0.1 * d;
    // (t.twin: two canals side by side, one towards the cheek and one towards the tongue, about a millimetre apart, that join two
    //  thirds of the way down and go on to the apex as one — as a lower incisor often has them)
    // (t.ribbon: one canal that is a flat band across the root, from cheek to tongue — about 1.6 mm by 0.4 mm for its first two
    //  thirds — narrowing to a round canal towards the apex: five round canals 0.3 mm apart that merge into one)
    const canals = t.ribbon ? [-0.6, -0.3, 0, 0.3, 0.6].map((sb) => [[0, sb * 0.9, 2.2, 0.32], [0.08 * bend * dist, sb, -0.2 * R, 0.2], [0.2 * bend * dist, sb, -0.5 * R, 0.2], [0.3 * bend * dist, sb * 0.25, -0.68 * R, 0.17], [0.85 * bend * dist, 0.17, -R + 1.25, 0.125]])
      : t.twin ? [-1, 1].map((sb) => [[0, sb * 0.45, 2.0, 0.4], [0.08 * bend * dist, sb * 0.55, -0.2 * R, 0.22], [0.2 * bend * dist, sb * 0.4, -0.45 * R, 0.18], [0.3 * bend * dist, 0, -0.65 * R, 0.16], [0.85 * bend * dist, 0.17, -R + 1.25, 0.125]])
      : [[[0, 0, 2.4, 0.5], [0.08 * bend * dist, 0, -0.2 * R, 0.3], [0.25 * bend * dist, 0, -0.45 * R, 0.2], [0.85 * bend * dist, 0.17, -R + 1.25, 0.125]]];
    return { roots: 1, trunk: null, chamber: { c: 2.6, ra: md / 5.5, rb: bl / 5.5, rc: 1.7 }, horns: [],
      lobes: [[[0, 0, 1.5, R0], [0.25 * bend * dist, 0, -0.45 * R, 0.72 * R0], [bend * dist, 0.2, -R + 0.7, 0.55]]], canals };
  }
  const off = 0.27 * md, s = 0.16 * bl, three = t.name === 46, lobes = [], canals = [];
  for (const sb of [-1, 1]) {                                       // the mesial root: two lobes that run into one another, a canal in each
    lobes.push([[m * off * 0.85, sb * s, 1.0, 2.0], [m * off * 1.05, sb * s * 0.95, -0.5 * R, 1.45], [m * off * 0.93, sb * s * 0.8, -R + 0.7, 0.6]]);
    canals.push([[m * 1.2, sb * 0.9, 1.1, 0.45], [m * off * 0.8, sb * s, -1.6, 0.34], [m * off * 1.05, sb * s * 0.95, -0.5 * R, 0.2], [m * off * 0.95, sb * s * 0.82, -R + 1.3, 0.12]]);
  }
  if (three) for (const sb of [-1, 1]) {                            // two separate distal roots
    const len = sb > 0 ? 0.88 * R : R;
    lobes.push([[dist * off * 0.85, sb * 1.7, 1.0, 1.65], [dist * off * 1.1, sb * 2.2, -0.5 * len, 1.25], [dist * off * 1.2, sb * 2.5, -len + 0.9, 0.55]]);
    canals.push([[dist * 1.2, sb * 0.9, 1.1, 0.45], [dist * off * 0.85, sb * 1.8, -1.6, 0.36], [dist * off * 1.1, sb * 2.2, -0.5 * len, 0.22], [dist * off * 1.19, sb * 2.45, -len + 1.5, 0.13]]);
  } else {
    lobes.push([[dist * off * 0.85, 0, 1.0, 2.15], [dist * off * 1.1, 0, -0.5 * R, 1.6], [dist * off * 1.25, 0, -R + 0.9, 0.65]]);
    canals.push([[dist * 1.2, 0, 1.1, 0.55], [dist * off * 0.85, 0, -1.6, 0.42], [dist * off * 1.1, 0, -0.5 * R, 0.26], [dist * off * 1.23, 0, -R + 1.5, 0.14]]);
  }
  const horns = []; for (const sa of [-1, 1]) for (const sb of [-1, 1]) horns.push([[sa * 1.2, sb * 1.0, 3.0, 0.35], [sa * md * 0.25, sb * bl * 0.22, 4.5, 0.1]]);
  return { roots: three ? 3 : 2, trunk: { c0: -0.8, hh: 2.0, r: 0.38 * md }, chamber: { c: 2.2, ra: md / 5.5, rb: bl / 5.5, rc: 1.5 }, horns, lobes, canals };
}
/**
 * The phantom's teeth with their frames: [{ name (FDI), s, base:[x,y,0], u (mesiodistal), v (buccolingual), w (axis, up), md, bl, root, crown, two }]
 * { clinical: true }: each also has clin, its clinical shapes (clinicalShape): the fields below then follow those.
 * { clinical: true, twin: [FDI, …] }: those single-rooted teeth have two canals side by side (twin: true), joining before the apex.
 */
export function phantomTeeth(o = {}) {
  const L = archLine(), mid = L.length / 2, out = [];
  for (const side of [-1, 1]) {
    let s = 0.1;                                                    // from the midline outwards
    TEETH.forEach(([d, md, bl, root, crown, two], i) => {
      const name = (side > 0 ? 30 : 40) + d, gap = (side > 0 && d === 6) ? -0.15 : (i % 2 ? 0.3 : 0.2);   // 35 and 36 are in tight contact
      if (i > 0) s += gap; const sc = s + md / 2; s += md;
      const at = archAt(L, mid + side * sc), u = [at.t[0], at.t[1], 0], v0 = [-at.t[1], at.t[0], 0];        // v0 points towards the tongue side on one half, the cheek on the other: fix below
      const inward = (0 - at.p[0]) * v0[0] + (4 - at.p[1]) * v0[1] > 0 ? 1 : -1, v = [v0[0] * inward, v0[1] * inward, 0];   // v: towards the tongue
      const tu = 0.05 * Math.sin(1.7 * d + side), tv = 0.09 + 0.03 * Math.cos(2.3 * d), wl = Math.hypot(1, tu, tv), w = [(tu * u[0] + tv * v[0]) / wl, (tu * u[1] + tv * v[1]) / wl, 1 / wl];
      // an orthonormal frame about the tilted axis
      const ud = u[0] * w[0] + u[1] * w[1] + u[2] * w[2], u2 = [u[0] - ud * w[0], u[1] - ud * w[1], u[2] - ud * w[2]], ul = Math.hypot(...u2), uu = u2.map((c) => c / ul), vv = cross(w, uu);
      const t = { name, side, s: mid + side * sc, base: [at.p[0], at.p[1], PHANTOM.crest], u: uu, v: vv, w, md, bl, root, crown, two: !!two };
      if (o.missing && o.missing.includes(name)) return;            // (a tooth that is missing: its space is left, healed over)
      if (o.twin && o.twin.includes(name) && !two) t.twin = true;
      if (o.ribbon && o.ribbon.includes(name) && !two) t.ribbon = true;
      if (o.clinical) t.clin = clinicalShape(t, d, uu[0] * at.t[0] + uu[1] * at.t[1] > 0 ? side : -side);   // (the arch line runs right to left: distal is along it on the left side, against it on the right)
      out.push(t);
    });
  }
  return out.sort((a, b) => a.s - b.s);
}
/** A tooth's outer surface as a field: negative inside, positive outside, close to millimetres near the surface. Local coordinates. */
function toothLocal(t, a, b, c) {
  const hc = t.crown / 2 + 0.5, crown = ellipsoid(a, b, c - (hc - 0.9), t.md / 2, t.bl / 2, hc);
  if (t.clin) { let d = crown; if (t.clin.trunk) d = sminK(d, cappedCyl(a, b, c, t.clin.trunk.c0, t.clin.trunk.hh, t.clin.trunk.r), 1.0); for (const L of t.clin.lobes) d = sminK(d, chain(a, b, c, L), 0.9); return d; }
  let root;
  if (t.two) { const r = 0.36 * Math.min(t.md / 2, t.bl) , off = t.md * 0.27; root = Math.min(roundCone(a, b, c, [-off, 0, 1.5], [-off * 1.15, 0, -t.root + 0.8], r, 0.8), roundCone(a, b, c, [off, 0, 1.5], [off * 1.15, 0, -t.root + 0.8], r, 0.8)); }
  else root = roundCone(a, b, c, [0, 0, 1.5], [0, 0, -t.root + 0.8], 0.40 * Math.min(t.md, t.bl), 0.8);
  return sminK(crown, root, 1.2);
}
const toLocal = (t, x, y, z) => { const dx = x - t.base[0], dy = y - t.base[1], dz = z - t.base[2]; return [dx * t.u[0] + dy * t.u[1] + dz * t.u[2], dx * t.v[0] + dy * t.v[1] + dz * t.v[2], dx * t.w[0] + dy * t.w[1] + dz * t.w[2]]; };
/** phantomToothField(tooth) → f(x, y, z): the tooth's surface field in patient coordinates (negative inside) */
export function phantomToothField(t) { return (x, y, z) => { const [a, b, c] = toLocal(t, x, y, z); return toothLocal(t, a, b, c); }; }
/** the pulp (chamber and canals) as a field, negative inside. Local coordinates. */
function pulpLocal(t, a, b, c) {
  if (t.clin) { const ch = t.clin.chamber; let p = ellipsoid(a, b, c - ch.c, ch.ra, ch.rb, ch.rc); for (const L of t.clin.canals) p = Math.min(p, chain(a, b, c, L)); for (const L of t.clin.horns) p = Math.min(p, chain(a, b, c, L)); return p; }
  let p = ellipsoid(a, b, c - 3.2, t.md / 5.5, t.bl / 5.5, 1.7);
  if (t.two) { const off = t.md * 0.27; p = Math.min(p, roundCone(a, b, c, [-off, 0, 3], [-off * 1.15, 0, -t.root + 2.2], 0.45, 0.3), roundCone(a, b, c, [off, 0, 3], [off * 1.15, 0, -t.root + 2.2], 0.45, 0.3)); }
  else p = Math.min(p, roundCone(a, b, c, [0, 0, 3], [0, 0, -t.root + 2.2], 0.5, 0.3));
  return p;
}
/** phantomPulpField(tooth) → f(x, y, z): the pulp chamber and canals in patient coordinates (negative inside) */
export function phantomPulpField(t) { return (x, y, z) => { const [a, b, c] = toLocal(t, x, y, z); return pulpLocal(t, a, b, c); }; }
/** what a point inside a tooth is made of → [value, margin]: margin is about how far (mm) the point is from where that changes */
function toothMaterial(t, a, b, c, T) {
  const p = pulpLocal(t, a, b, c);
  if (t.clin) {                                                     // (dentine a few per cent brighter or darker from place to place, as on a real scan)
    if (p < 0) return [CLINICAL.pulp, -p]; const hc = t.crown / 2 + 0.5, ce = ellipsoid(a, b, c - (hc - 0.9), t.md / 2, t.bl / 2, hc), en = c > 1.6 && T > -1.3 && ce > -1.3;
    return [en ? CLINICAL.enamel : CLINICAL.dentine * (1 + 0.05 * Math.sin(0.8 * a + 0.45 * c + t.name)), Math.min(p, Math.abs(c - 1.6), Math.abs(T + 1.3), Math.abs(ce + 1.3))];
  }
  if (p < 0) return [PHANTOM.pulp, -p];
  const hc = t.crown / 2 + 0.5, ce = ellipsoid(a, b, c - (hc - 0.9), t.md / 2, t.bl / 2, hc);
  return [c > 1.6 && T > -1.3 && ce > -1.3 ? PHANTOM.enamel : PHANTOM.dentine, Math.min(p, Math.abs(c - 1.6), Math.abs(T + 1.3), Math.abs(ce + 1.3))];
}
/** smooth random values in [0, 1) at any point (the same for the same point): for the texture of spongy bone */
function vnoise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), sm = (t) => t * t * (3 - 2 * t), tx = sm(x - i), ty = sm(y - j), tz = sm(z - k);
  const hsh = (a, b, c) => { let q = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1274126177)) | 0; q = Math.imul(q ^ (q >>> 13), 1274126177); return ((q ^ (q >>> 16)) >>> 0) / 4294967296; };
  const l = (p, q, t) => p + (q - p) * t;
  return l(l(l(hsh(i, j, k), hsh(i + 1, j, k), tx), l(hsh(i, j + 1, k), hsh(i + 1, j + 1, k), tx), ty), l(l(hsh(i, j, k + 1), hsh(i + 1, j, k + 1), tx), l(hsh(i, j + 1, k + 1), hsh(i + 1, j + 1, k + 1), tx), ty), tz);
}
/**
 * makePhantom({ voxel = 0.3, noise = 25, seed = 7, sub = 3 }) → { vol, truth }
 *   vol    as loadVolume gives it (modality 'CT')
 *   truth  { teeth (phantomTeeth()), arch:{ pts, s, length }, values: PHANTOM, bounds, boneField(x, y, z) (negative inside the bone) }
 * Each voxel near a boundary is the average of sub³ samples, as a real scanner averages what lies inside a voxel.
 * { clinical: true, voxel = 0.25 }: the same jaw as a real scanner shows it (CLINICAL): teeth with curved roots, a trunk and
 * narrow tapering canals that join the chamber (46 has three roots), a 0.2 mm ligament space with a thin socket lining,
 * spongy bone with a texture of trabeculae and marrow, the scanner's blur and its smooth noise, air clipped at −1000.
 * blur, blurZ, noise override the measured values.
 * { idc: true }: the jaw is 30 mm deep instead of 17 and holds the two inferior dental canals (phantomCanals): truth.idc.
 * { missing: [FDI, …] }: those teeth are left out, their space healed over: the bone and the gum run on across it (an implant site).
 * { clinical: true, ribbon: [FDI, …] }: those single-rooted teeth have a ribbon-shaped canal: a band about 1.6 by 0.4 mm across the
 *   root from cheek to tongue for its first two thirds, round towards the apex.
 * { clinical: true, twin: [FDI, …] }: those single-rooted teeth have two canals side by side, towards the cheek and the tongue,
 *   about a millimetre apart, that join two thirds of the way down (as a lower incisor often has them).
 */
export function makePhantom(o = {}) {
  const clin = !!o.clinical, h = o.voxel || (clin ? 0.25 : 0.3), sub = o.sub || 3, L = archLine(), teeth = phantomTeeth({ clinical: clin, twin: clin ? o.twin : null, ribbon: clin ? o.ribbon : null, missing: o.missing }), V = o.idc ? { ...(clin ? CLINICAL : PHANTOM), boneBottom: IDC_PHANTOM.boneBottom } : (clin ? CLINICAL : PHANTOM);
  const lo = [-36.2, -40.4, o.idc ? IDC_PHANTOM.boneBottom - 3.6 : -20.6], hi = [36.2, 21.4, 12.4], nx = Math.round((hi[0] - lo[0]) / h) + 1, ny = Math.round((hi[1] - lo[1]) / h) + 1, nz = Math.round((hi[2] - lo[2]) / h) + 1;
  const data = clin ? new Float32Array(nx * ny * nz) : new Int16Array(nx * ny * nz);
  // distance to the arch line in the axial plane, on a fine map (the bone and the soft tissue depend only on it and on z)
  const mh = h / 2, mx = Math.round((hi[0] - lo[0]) / mh) + 3, my = Math.round((hi[1] - lo[1]) / mh) + 3, dmap = new Float32Array(mx * my), P = L.pts;
  for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
    const x = lo[0] + (i - 1) * mh, y = lo[1] + (j - 1) * mh; let best = Infinity;
    for (let q = 0; q < P.length; q += 4) { const d = (P[q][0] - x) ** 2 + (P[q][1] - y) ** 2; if (d < best) best = d; }
    if (best < 400) { best = Infinity; for (let q = 0; q < P.length - 1; q++) { const ax = P[q][0], ay = P[q][1], bx = P[q + 1][0] - ax, by = P[q + 1][1] - ay, t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by))), d = (ax + bx * t - x) ** 2 + (ay + by * t - y) ** 2; if (d < best) best = d; } }
    dmap[i + mx * j] = Math.sqrt(best);
  }
  const dArch = (x, y) => { const fx = Math.max(0, Math.min(mx - 1.001, (x - lo[0]) / mh + 1)), fy = Math.max(0, Math.min(my - 1.001, (y - lo[1]) / mh + 1)), i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, q = i + mx * j; return (dmap[q] * (1 - tx) + dmap[q + 1] * tx) * (1 - ty) + (dmap[q + mx] * (1 - tx) + dmap[q + mx + 1] * tx) * ty; };
  const zc = (V.crest + V.boneBottom) / 2, zh = (V.crest - V.boneBottom) / 2, rr = 2.5;
  const boneD = (d, z) => { const qx = d - (V.boneHalf - rr), qy = Math.abs(z - zc) - (zh - rr), px = qx > 0 ? qx : 0, py = qy > 0 ? qy : 0; return Math.sqrt(px * px + py * py) + Math.min(Math.max(qx, qy), 0) - rr; };   // < 0 inside the bone
  const softD = (d, z) => { const qx = d - (V.boneHalf + 1.2), qy = Math.abs(z - (zc - 0.2)) - (zh - 1.2), px = qx > 0 ? qx : 0, py = qy > 0 ? qy : 0; return Math.sqrt(px * px + py * py) + Math.min(Math.max(qx, qy), 0) - 3.2; };
  const cw = clin ? V.cortexWidth : 1.4, lining = clin ? V.lining : 0.45;
  const inBone = clin ? (bd, x, y, z) => (bd > -cw ? V.cortex : Math.abs(vnoise(x / 0.9, y / 0.9, z / 0.9) - 0.5) < 0.13 ? V.trabecula : V.marrow) : (bd) => (bd > -1.4 ? V.cortex : V.spongy);   // (clinical: plates of trabeculae where the random field crosses its middle value)
  const ground = (x, y, z) => { const d = dArch(x, y), bd = boneD(d, z); if (bd < 0) return inBone(bd, x, y, z); return softD(d, z) < 0 ? V.soft : V.air; };
  // 1) bone, soft tissue and air (boundaries smoothed over a voxel by sampling)
  const offs = []; for (let a = 0; a < sub; a++) offs.push(((a + 0.5) / sub - 0.5) * h);
  for (let k = 0; k < nz; k++) { const z = lo[2] + k * h; for (let j = 0; j < ny; j++) { const y = lo[1] + j * h; for (let i = 0; i < nx; i++) {
    const x = lo[0] + i * h, d = dArch(x, y), bd = boneD(d, z), sd = softD(d, z); let v;
    if (Math.abs(bd) > h && Math.abs(bd + cw) > h && Math.abs(sd) > h) v = bd < 0 ? inBone(bd, x, y, z) : (sd < 0 ? V.soft : V.air);
    else { let sum = 0; for (const oz of offs) for (const oy of offs) for (const ox of offs) sum += ground(x + ox, y + oy, z + oz); v = sum / (sub * sub * sub); }
    data[i + nx * (j + ny * k)] = v;
  } } }
  // 2) the teeth, their ligament spaces and socket linings, each in its own box
  const fields = teeth.map((t) => ({ t, f: phantomToothField(t) }));
  // the material at a point close to the given teeth → [value, margin]; margin: about how far (mm) to the nearest change of material
  const mat = (x, y, z, near) => {
    let best = Infinity, second = Infinity, bt = null;
    for (const q of near) { const T = q.f(x, y, z); if (T < best) { second = best; best = T; bt = q.t; } else if (T < second) second = T; }
    if (best < 0) { const [a, b, c] = toLocal(bt, x, y, z), r = toothMaterial(bt, a, b, c, best); return [r[0], Math.min((second - best) / 2, -best, r[1])]; }
    const d = dArch(x, y), bd = boneD(d, z);
    if (bd < 0) return [best < V.pdlWidth ? V.pdl : best < V.pdlWidth + lining ? V.cortex : inBone(bd, x, y, z), Math.min(-bd, Math.abs(bd + cw), best, Math.abs(best - V.pdlWidth), Math.abs(best - V.pdlWidth - lining))];
    const sd = softD(d, z); return [sd < 0 ? V.soft : V.air, Math.min(best, bd, Math.abs(sd))];
  };
  const tv = new Float64Array(fields.length), cand = [];
  const safe = h * 0.87 * 1.6;                                     // a voxel whose centre is further than this from every change of material is all one material
  for (const q of fields) {
    const t = q.t, R = Math.max(t.md, t.bl) / 2 + 2.2, near = fields.filter((g) => Math.hypot(g.t.base[0] - t.base[0], g.t.base[1] - t.base[1]) < 12);
    const zt = [t.base[2] - t.root - 2.5, t.base[2] + t.crown + 2], tilt = 3.2;
    const i0 = Math.max(0, Math.floor((t.base[0] - R - tilt - lo[0]) / h)), i1 = Math.min(nx - 1, Math.ceil((t.base[0] + R + tilt - lo[0]) / h)), j0 = Math.max(0, Math.floor((t.base[1] - R - tilt - lo[1]) / h)), j1 = Math.min(ny - 1, Math.ceil((t.base[1] + R + tilt - lo[1]) / h)), k0 = Math.max(0, Math.floor((zt[0] - lo[2]) / h)), k1 = Math.min(nz - 1, Math.ceil((zt[1] - lo[2]) / h));
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = lo[0] + i * h, y = lo[1] + j * h, z = lo[2] + k * h;
      const Tq = q.f(x, y, z); if (Tq > V.pdlWidth + lining + h) continue;   // not this tooth's business
      // only the teeth that can be the nearest somewhere inside this voxel take part
      let best = Infinity; for (let g = 0; g < near.length; g++) { tv[g] = near[g] === q ? Tq : near[g].f(x, y, z); if (tv[g] < best) best = tv[g]; }
      cand.length = 0; for (let g = 0; g < near.length; g++) if (tv[g] <= best + 2 * h) cand.push(near[g]);
      const [v0, m] = mat(x, y, z, cand); let v = v0;
      if (m < safe) { let sum = 0; for (const oz of offs) for (const oy of offs) for (const ox of offs) sum += mat(x + ox, y + oy, z + oz, cand)[0]; v = sum / (sub * sub * sub); }
      data[i + nx * (j + ny * k)] = v;
    }
  }
  // 2b) with o.idc: the inferior dental canals — on each side a soft tube in a thin bright wall through the spongy bone, out
  // through the cheek-side plate at the mental foramen, and a narrow incisive canal going on towards the front
  const idc = o.idc ? phantomCanals({ clinical: clin, incisive: o.incisive }) : null;
  if (idc) { const done = new Uint8Array(data.length);
    for (const tube of idc.tubes) { const pts = tube.chain, reach = tube.radius + tube.wall + h;
      for (let c0 = 0; c0 < pts.length - 1; c0 += 6) { const seg = pts.slice(Math.max(0, c0 - 4), Math.min(pts.length, c0 + 11)), own = pts.slice(c0, Math.min(pts.length, c0 + 7)), b0 = [Infinity, Infinity, Infinity], b1 = [-Infinity, -Infinity, -Infinity]; for (const q of own) for (let a = 0; a < 3; a++) { if (q[a] < b0[a]) b0[a] = q[a]; if (q[a] > b1[a]) b1[a] = q[a]; }
        const i0 = Math.max(0, Math.floor((b0[0] - reach - lo[0]) / h)), i1 = Math.min(nx - 1, Math.ceil((b1[0] + reach - lo[0]) / h)), j0 = Math.max(0, Math.floor((b0[1] - reach - lo[1]) / h)), j1 = Math.min(ny - 1, Math.ceil((b1[1] + reach - lo[1]) / h)), k0 = Math.max(0, Math.floor((b0[2] - reach - lo[2]) / h)), k1 = Math.min(nz - 1, Math.ceil((b1[2] + reach - lo[2]) / h));
        const what = (x, y, z) => { const dd = chain(x, y, z, seg); return dd < 0 ? tube.inside : dd < tube.wall && boneD(dArch(x, y), z) < 0 ? tube.wallValue : null; };   // (null: as it was)
        for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const q = i + nx * (j + ny * k); if (done[q]) continue; const x = lo[0] + i * h, y = lo[1] + j * h, z = lo[2] + k * h, d = chain(x, y, z, own); if (d > tube.wall + h) continue; done[q] = 1;
          if (Math.abs(d) > h && Math.abs(d - tube.wall) > h) { const m = what(x, y, z); if (m != null) data[q] = m; }
          else { let sum = 0; const was = data[q]; for (const oz of offs) for (const oy of offs) for (const ox of offs) { const m = what(x + ox, y + oy, z + oz); sum += m == null ? was : m; } data[q] = sum / (sub * sub * sub); } } } } }
  const truthOf = () => ({ teeth, arch: L, values: V, bounds: { lo, hi }, boneField: (x, y, z) => boneD(dArch(x, y), z), ...(idc ? { idc: { right: idc.right, left: idc.left, radius: idc.radius, wall: idc.wall } } : {}) });
  // 3) clinical: the scanner's blur (the voxel's own averaging is part of it), then noise that is smooth over about a voxel
  if (clin) {
    const dims = [nx, ny, nz], bs = [o.blur ?? V.blur, o.blur ?? V.blur, o.blurZ ?? V.blurZ].map((b) => Math.sqrt(Math.max(0, b * b - h * h / 12)) / h); gauss3(data, dims, bs);
    const sg = o.noise ?? V.noise, out = new Int16Array(data.length);
    if (sg > 0) {
      let sd = (o.seed || 7) >>> 0; const rnd = () => { sd = (sd + 0x6D2B79F5) >>> 0; let t = Math.imul(sd ^ (sd >>> 15), 1 | sd); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const nse = new Float32Array(data.length); for (let i = 0; i < nse.length; i += 2) { const u = Math.sqrt(-2 * Math.log(rnd() + 1e-12)), a = 6.283185307 * rnd(); nse[i] = u * Math.cos(a); if (i + 1 < nse.length) nse[i + 1] = u * Math.sin(a); }
      gauss3(nse, dims, [V.noiseBlur / h, V.noiseBlur / h, V.noiseBlurZ / h]); let s2 = 0; for (let i = 0; i < nse.length; i += 7) s2 += nse[i] * nse[i]; const k = sg / Math.sqrt(s2 / Math.ceil(nse.length / 7));
      for (let i = 0; i < data.length; i++) data[i] += k * nse[i];
    }
    let mn = 32767, mx2 = -32768; for (let i = 0; i < data.length; i++) { const v = Math.round(Math.max(V.air, Math.min(3095, data[i]))); out[i] = v; if (v < mn) mn = v; if (v > mx2) mx2 = v; }
    const vol = { data: out, dims: [nx, ny, nz], spacing: [h, h, h], origin: lo.slice(), min: mn, max: mx2, shift: 0, modality: 'CT', date: '', compression: 'made up', warnings: [] };
    return { vol, truth: truthOf() };
  }
  // 3) noise
  const sigma = o.noise ?? 25;
  if (sigma > 0) { let s = (o.seed || 7) >>> 0; const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let i = 0; i < data.length; i += 2) { const u = Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * sigma, a = 6.283185307 * rnd(); data[i] += u * Math.cos(a); if (i + 1 < data.length) data[i + 1] += u * Math.sin(a); } }
  let min = 32767, max = -32768; for (let i = 0; i < data.length; i++) { const v = data[i]; if (v < min) min = v; if (v > max) max = v; }
  const vol = { data, dims: [nx, ny, nz], spacing: [h, h, h], origin: lo.slice(), min, max, shift: 0, modality: 'CT', date: '', compression: 'made up', warnings: [] };
  return { vol, truth: truthOf() };
}
/** a smooth line through 3D points (centripetal Catmull-Rom), as points `step` mm apart (the first and last are kept) */
export function spline3(points, step = 0.5) {
  const P = points.map((p) => [p[0], p[1], p[2]]).filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1], p[2] - a[i - 1][2]) > 1e-6); if (P.length < 2) return P;
  const n = P.length, ex = [P[0].map((v, a) => 2 * v - P[1][a]), ...P, P[n - 1].map((v, a) => 2 * v - P[n - 2][a])], dense = [], dd = (a, b) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])));
  for (let s = 1; s < ex.length - 2; s++) { const p0 = ex[s - 1], p1 = ex[s], p2 = ex[s + 1], p3 = ex[s + 2], t0 = 0, t1 = t0 + dd(p0, p1), t2 = t1 + dd(p1, p2), t3 = t2 + dd(p2, p3), m = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]) / (step / 4)));
    for (let q = 0; q < m; q++) { const t = t1 + (t2 - t1) * q / m, Lp = (a, b, ta, tb) => a.map((v, k) => ((tb - t) * v + (t - ta) * b[k]) / (tb - ta)), A1 = Lp(p0, p1, t0, t1), A2 = Lp(p1, p2, t1, t2), A3 = Lp(p2, p3, t2, t3), B1 = Lp(A1, A2, t0, t2), B2 = Lp(A2, A3, t1, t3); dense.push(Lp(B1, B2, t1, t2)); } }
  dense.push(P[n - 1].slice()); return resample3(dense, step);
}
/** a polyline as points `step` mm apart along it (the first and last are kept) */
function resample3(L, step) {
  if (L.length < 2) return L.map((p) => p.slice()); const S = [0]; for (let i = 1; i < L.length; i++) S.push(S[i - 1] + Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1], L[i][2] - L[i - 1][2]));
  const len = S[S.length - 1], m = Math.max(1, Math.round(len / step)), out = []; let j = 0;
  for (let q = 0; q <= m; q++) { const sv = len * q / m; while (j < S.length - 2 && S[j + 1] < sv) j++; const u = (sv - S[j]) / ((S[j + 1] - S[j]) || 1); out.push([0, 1, 2].map((a) => L[j][a] + (L[j + 1][a] - L[j][a]) * u)); }
  return out;
}
/** the phantom's inferior dental canals (makePhantom's o.idc): how deep its jaw then is, and where the canals run */
export const IDC_PHANTOM = { boneBottom: -30, radius: 1.3, wall: 0.45, foramenFromMidline: 29 };
/**
 * phantomCanals(o) → { right, left: { line [[x, y, z], …] (the middle of the canal, from the back of the jaw to the mental
 * foramen, ½ mm apart), foramen [x, y, z] (its opening in the cheek-side plate) }, radius, wall, tubes (for makePhantom) }.
 * On each side the canal runs 1½ mm to the tongue side of the arch line, 21 to 24 mm below the bone crest, turns up and
 * out under the second premolar and opens 29 mm from the midline; a narrow incisive canal goes on forwards from the turn.
 */
export function phantomCanals(o = {}) {
  const L = archLine(), mid = L.length / 2, V = o.clinical ? CLINICAL : PHANTOM, r = IDC_PHANTOM.radius, wall = IDC_PHANTOM.wall, f = IDC_PHANTOM.foramenFromMidline, out = { radius: r, wall, tubes: [] };
  for (const [side, sg] of [['right', -1], ['left', 1]]) {
    const at = ([m, off, z]) => { const g = archAt(L, mid + sg * m), n = [g.t[1], -g.t[0]]; return [g.p[0] + off * n[0], g.p[1] + off * n[1], z]; };   // m: mm from the midline along the arch; off: mm to the cheek side
    const line = spline3([[mid - 1, -1.5, -21], [f + 16, -1.5, -22.6], [f + 9, -1.5, -23.6], [f + 5, -1.2, -23.8], [f + 2.5, 0.2, -23], [f + 1, 2.2, -21.4], [f + 0.2, 4.2, -20.2], [f, V.boneHalf + 0.8, -19.6]].map(at), 0.5);
    out[side] = { line, foramen: line[line.length - 1].slice() };
    out.tubes.push({ chain: line.map((p) => [p[0], p[1], p[2], r]), radius: r, wall, inside: o.clinical ? 90 : V.soft, wallValue: o.clinical ? 900 : 1000 });
    if (o.incisive !== false) out.tubes.push({ chain: spline3([[f + 5, -1.2, -23.8], [f + 1, -1.7, -24.1], [f - 5, -1.6, -23.6], [f - 13, -1.5, -23]].map(at), 0.5).map((p) => [p[0], p[1], p[2], 0.55]), radius: 0.55, wall: 0.3, inside: o.clinical ? 90 : V.soft, wallValue: o.clinical ? 800 : 900 });
  }
  return out;
}

// ───────────────────────────── working with the volume ─────────────────────────────
// Pure functions on a volume as loadVolume returns it (no page, no WebGL), for the CBCT tab and its tests.
// Positions are the patient's (LPS, mm): voxel (i, j, k) lies at origin + (i·sx, j·sy, k·sz). Values are the volume's own
// data (the scan's value minus vol.shift, which is nearly always 0).
export const worldOf = (vol, i, j, k) => [vol.origin[0] + i * vol.spacing[0], vol.origin[1] + j * vol.spacing[1], vol.origin[2] + k * vol.spacing[2]];
export const voxelOf = (vol, x, y, z) => [(x - vol.origin[0]) / vol.spacing[0], (y - vol.origin[1]) / vol.spacing[1], (z - vol.origin[2]) / vol.spacing[2]];
/** trilinear value at a patient position (outside the volume: its lowest value) */
export function sampleAt(vol, x, y, z) {
  const [nx, ny, nz] = vol.dims, fx = (x - vol.origin[0]) / vol.spacing[0], fy = (y - vol.origin[1]) / vol.spacing[1], fz = (z - vol.origin[2]) / vol.spacing[2];
  if (!(fx >= 0 && fy >= 0 && fz >= 0 && fx <= nx - 1 && fy <= ny - 1 && fz <= nz - 1)) return vol.min;
  const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy)), k = Math.min(nz - 2, Math.floor(fz)), tx = fx - i, ty = fy - j, tz = fz - k, d = vol.data, X = 1, Y = nx, Z = nx * ny, b = i + nx * (j + ny * k);
  return ((d[b] * (1 - tx) + d[b + X] * tx) * (1 - ty) + (d[b + Y] * (1 - tx) + d[b + Y + X] * tx) * ty) * (1 - tz) + ((d[b + Z] * (1 - tx) + d[b + Z + X] * tx) * (1 - ty) + (d[b + Z + Y] * (1 - tx) + d[b + Z + Y + X] * tx) * ty) * tz;
}
/** histogram(vol) of up to ~4 million voxels spread through the volume → { lo, hi, bins (one per value), total, step, pct(q) } */
export function histogram(vol, maxSamples = 4e6) {
  const d = vol.data, step = Math.max(1, Math.floor(d.length / maxSamples)) | 1, lo = vol.min, hi = vol.max, bins = new Uint32Array(hi - lo + 1); let total = 0;
  for (let i = step >> 1; i < d.length; i += step) { bins[d[i] - lo]++; total++; }
  const pct = (q) => { const target = q * total; let acc = 0; for (let b = 0; b < bins.length; b++) { acc += bins[b]; if (acc >= target) return lo + b; } return hi; };
  return { lo, hi, bins, total, step, pct };
}
/**
 * windowPresets(vol) → { hu, bone, teeth, soft, full } each { w, l } in data units. Display presets only.
 * A scan whose darkest values sit at air's −1000 is taken to be in Hounsfield-like units and gets fixed windows; any other
 * scan gets the same windows stretched between its own air (2nd percentile) and its brightest (99.9th percentile) values.
 */
export function windowPresets(vol, H = histogram(vol)) {
  const sh = vol.shift || 0; let inAir = 0; for (let v = Math.max(H.lo, -1150 - sh); v <= Math.min(H.hi, -850 - sh); v++) inAir += H.bins[v - H.lo];
  const p2 = H.pct(0.02) + sh, hu = inAir / H.total > 0.03 || (p2 > -1150 && p2 < -850);
  const a = hu ? -1000 : p2, b = hu ? 2800 : H.pct(0.999) + sh, k = (b - a) / 3800;   // scan units per "Hounsfield-like" unit
  const win = (l, w) => ({ l: Math.round(a + (l + 1000) * k - sh), w: Math.max(1, Math.round(w * k)) });
  return { hu, bone: win(700, 2600), teeth: win(1600, 2400), soft: win(40, 400), full: { l: Math.round((vol.min + vol.max) / 2), w: Math.max(1, vol.max - vol.min) } };
}
/** downsample(vol, { maxVoxels, maxDim, lo, hi }) → a smaller copy for the 3D view: box averages as bytes (0 … 255 = lo … hi)
 *  → { data: Uint8Array, dims, spacing, origin (centre of voxel 0), lo, hi, f } */
export function downsample(vol, o = {}) {
  const maxV = o.maxVoxels || 16e6, maxD = o.maxDim || 512, [nx, ny, nz] = vol.dims, [sx, sy, sz] = vol.spacing, d = vol.data;
  let f = 1; while (Math.ceil(nx / f) * Math.ceil(ny / f) * Math.ceil(nz / f) > maxV || Math.max(nx, ny, nz) / f > maxD) f++;
  const mx = Math.ceil(nx / f), my = Math.ceil(ny / f), mz = Math.ceil(nz / f), out = new Uint8Array(mx * my * mz), lo = o.lo ?? vol.min, hi = o.hi ?? vol.max, sc = 255 / Math.max(1, hi - lo);
  const acc = new Float32Array(mx * my), cnt = new Float32Array(mx * my);
  for (let kk = 0; kk < mz; kk++) {
    acc.fill(0); cnt.fill(0);
    for (let k = kk * f; k < Math.min(nz, kk * f + f); k++) for (let j = 0; j < ny; j++) { const row = (j / f | 0) * mx, b = nx * (j + ny * k); for (let i = 0; i < nx; i++) { const q = row + (i / f | 0); acc[q] += d[b + i]; cnt[q]++; } }
    for (let q = 0; q < mx * my; q++) { const v = (acc[q] / cnt[q] - lo) * sc; out[kk * mx * my + q] = v < 0 ? 0 : v > 255 ? 255 : v + 0.5; }
  }
  return { data: out, dims: [mx, my, mz], spacing: [sx * f, sy * f, sz * f], origin: [vol.origin[0] + (f - 1) / 2 * sx, vol.origin[1] + (f - 1) / 2 * sy, vol.origin[2] + (f - 1) / 2 * sz], lo, hi, f };
}
/** surfaceField(vol, T, h, lo?, hi?) → { F, n, origin, h }: T − value on an even grid of h mm (negative where the scan is at or
 *  above T), for core's isoMesh. lo/hi: the part of the volume wanted (patient mm), else all of it. */
export function surfaceField(vol, T, h, lo = null, hi = null) {
  const [nx, ny, nz] = vol.dims, [sx, sy, sz] = vol.spacing, o = vol.origin, d = vol.data;
  const L = lo || o, Hh = hi || [o[0] + (nx - 1) * sx, o[1] + (ny - 1) * sy, o[2] + (nz - 1) * sz];
  const n = [0, 1, 2].map((a) => Math.max(2, Math.floor((Hh[a] - L[a]) / h) + 1)), F = new Float32Array(n[0] * n[1] * n[2]);
  const ix = new Int32Array(n[0]), tx = new Float32Array(n[0]), outX = new Uint8Array(n[0]);
  for (let a = 0; a < n[0]; a++) { const f = (L[0] + a * h - o[0]) / sx; outX[a] = f < 0 || f > nx - 1 ? 1 : 0; const i = Math.max(0, Math.min(nx - 2, Math.floor(f))); ix[a] = i; tx[a] = Math.max(0, Math.min(1, f - i)); }
  for (let c = 0; c < n[2]; c++) {
    const fz = (L[2] + c * h - o[2]) / sz, k = Math.max(0, Math.min(nz - 2, Math.floor(fz))), wz = Math.max(0, Math.min(1, fz - k)), oz = fz < 0 || fz > nz - 1;
    for (let b = 0; b < n[1]; b++) {
      const fy = (L[1] + b * h - o[1]) / sy, j = Math.max(0, Math.min(ny - 2, Math.floor(fy))), wy = Math.max(0, Math.min(1, fy - j)), oy = fy < 0 || fy > ny - 1, row = (c * n[1] + b) * n[0];
      for (let a = 0; a < n[0]; a++) {
        if (oz || oy || outX[a]) { F[row + a] = T - vol.min; continue; }
        const q = ix[a] + nx * (j + ny * k), t = tx[a], Y = nx, Z = nx * ny;
        const v = ((d[q] * (1 - t) + d[q + 1] * t) * (1 - wy) + (d[q + Y] * (1 - t) + d[q + Y + 1] * t) * wy) * (1 - wz) + ((d[q + Z] * (1 - t) + d[q + Z + 1] * t) * (1 - wy) + (d[q + Z + Y] * (1 - t) + d[q + Z + Y + 1] * t) * wy) * wz;
        F[row + a] = T - v;
      }
    }
  }
  return { F, n, origin: L.slice(), h };
}

// ── bone, for printing ──
/**
 * chamfer3(m, n, target) → Uint16Array: how far each voxel of an n[0]×n[1]×n[2] grid is from the nearest voxel where
 * m === target (0 there), in thirds of a cell, near enough: 3 to a face neighbour, 4 to an edge one, 5 to a corner one, in two
 * passes over the grid. Beyond the grid's sides there is nothing (they neither are nor are not the target).
 */
export function chamfer3(m, n, target = 0) {
  const [nx, ny, nz] = n, sl = nx * ny, N = m.length, d = new Uint16Array(N), BIG = 65535;
  for (let q = 0; q < N; q++) d[q] = m[q] === target ? 0 : BIG;
  const back = []; for (let dk = -1; dk <= 0; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { if (dk === 0 && (dj > 0 || (dj === 0 && di >= 0))) continue; back.push([di, dj, dk, [3, 4, 5][Math.abs(di) + Math.abs(dj) + Math.abs(dk) - 1]]); }
  const pass = (sg) => {
    const O = back.map(([di, dj, dk, w]) => [sg * di, sg * dj, sg * dk, w, sg * (di + nx * dj + sl * dk)]);
    for (let c = 0; c < nz; c++) { const k = sg > 0 ? c : nz - 1 - c; for (let b = 0; b < ny; b++) { const j = sg > 0 ? b : ny - 1 - b; for (let a = 0; a < nx; a++) { const i = sg > 0 ? a : nx - 1 - a, q = i + nx * j + sl * k; let best = d[q]; if (!best) continue;
      const inner = i > 0 && i < nx - 1 && j > 0 && j < ny - 1 && k > 0 && k < nz - 1;
      for (let o = 0; o < O.length; o++) { const e = O[o]; if (!inner) { const ii = i + e[0], jj = j + e[1], kk = k + e[2]; if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue; } const v = d[q + e[4]] + e[3]; if (v < best) best = v; }
      d[q] = best; } } }
  };
  pass(1); pass(-1); return d;
}
/**
 * biteLevel(vol, P) → { p, n, count } | null: the plane the teeth meet in — through the middle of the enamel (the brightest of the
 * teeth: above the Teeth window's level and a fifth of its width), square to the way it is thinnest (n, pointing up) — or null
 * where there is too little enamel for it (no teeth, or one arch only and that not clear), or it is tipped more than 35°.
 */
export function biteLevel(vol, P = windowPresets(vol)) {
  const E = P.teeth.l + 0.2 * P.teeth.w, [nx, ny, nz] = vol.dims, d = vol.data, sp = vol.spacing, o = vol.origin, st = Math.max(1, Math.round(0.5 / Math.min(...sp)));
  const X = []; for (let k = 0; k < nz; k += st) for (let j = 0; j < ny; j += st) { const b = nx * (j + ny * k); for (let i = 0; i < nx; i += st) if (d[b + i] >= E) X.push(o[0] + i * sp[0], o[1] + j * sp[1], o[2] + k * sp[2]); }
  if (X.length < 900) return null;
  // the 16 mm deep slab with the most of it (the crowns of both arches; dense bone elsewhere, metal and the like are left out)
  const z0 = o[2], nb = Math.ceil((nz - 1) * sp[2]) + 2, hist = new Float64Array(nb); for (let q = 2; q < X.length; q += 3) hist[Math.max(0, Math.min(nb - 1, Math.floor(X[q] - z0)))]++;
  let best = 0, bz = 0, run = 0; for (let b = 0; b < nb; b++) { run += hist[b] - (b >= 16 ? hist[b - 16] : 0); if (run > best) { best = run; bz = b - 15; } }
  let p = [0, 0, z0 + bz + 8], n = [0, 0, 1], count = 0;
  const fit = (half) => {   // a plane through what lies within half of the last, square to the way it is thinnest
    let c = 0; const M = [0, 0, 0], S = new Float64Array(9);
    for (let q = 0; q < X.length; q += 3) { const x = X[q], y = X[q + 1], z = X[q + 2]; if (Math.abs((x - p[0]) * n[0] + (y - p[1]) * n[1] + (z - p[2]) * n[2]) > half) continue; c++; M[0] += x; M[1] += y; M[2] += z; S[0] += x * x; S[1] += x * y; S[2] += x * z; S[4] += y * y; S[5] += y * z; S[8] += z * z; }
    if (c < 300) return false; const m = M.map((v) => v / c), C = [[S[0] / c - m[0] * m[0], S[1] / c - m[0] * m[1], S[2] / c - m[0] * m[2]], [0, S[4] / c - m[1] * m[1], S[5] / c - m[1] * m[2]], [0, 0, S[8] / c - m[2] * m[2]]]; C[1][0] = C[0][1]; C[2][0] = C[0][2]; C[2][1] = C[1][2];
    const tr = C[0][0] + C[1][1] + C[2][2]; let w = n.slice();   // (power iteration on tr·I − C: its largest eigenvector is C's smallest)
    for (let it = 0; it < 60; it++) { const u = [0, 1, 2].map((r) => tr * w[r] - (C[r][0] * w[0] + C[r][1] * w[1] + C[r][2] * w[2])), l = Math.hypot(...u) || 1; w = u.map((v) => v / l); }
    if (w[2] < 0) w = w.map((v) => -v); p = m; count = c; n = w[2] >= Math.cos(30 * Math.PI / 180) ? w : [0, 0, 1]; return true; };
  if (!fit(8)) return null; fit(7); fit(6);
  return { p, n, count };
}
/**
 * segmentBone(vol, o) → { vol: { origin, spacing, dims } (the grid it was found on), box: { i0, j0, k0, nx, ny, nz }, lab
 *   (Uint8Array over the box, 1 = bone), lo, hi (patient mm), volume (mm³), pieces (how many there were to choose from),
 *   kept, h, T, cells } | { error }: the bone (with the teeth in it) as a solid, for printing.
 * o.T: the threshold (scan units). o.h: the grid, mm (made coarser while it would have more than o.maxCells cells, 16 million;
 *   the bone is then found again, in the box round what was kept, on a grid as fine as that box allows — up to three times
 *   over, while the box gets smaller — unless o.refine is false).
 * o.lo, o.hi: the part of the scan (patient mm) to look in. o.cut: [{ p, r }] balls (patient mm) taken out first, to cut a bridge.
 * o.keep: taps (patient mm): only the bone joined to them is kept (a tap off the bone takes the bone within 1.5 mm). With none,
 *   every piece of at least o.minPiece mm³ (50) is kept. o.drop: taps: the bone there is left out — and where it is joined to
 *   bone that is kept, the two are parted where they meet at their narrowest (see below). o.bite: the biting plane (biteLevel);
 *   with it, the bone kept is parted in the same way from the other jaw: the upper and lower teeth where they bite together.
 * o.close (mm, 0.5): the bone kept is grown by this much and shrunk back, which shuts pores and gaps up to about twice as wide
 *   (where a thin plate reads below the threshold). o.fill (true): what is then shut inside it — the marrow, and canals with no
 *   way out — is filled, so the model is solid and its surface is only the outside.
 */
export function segmentBone(vol, o = {}) {
  const t0 = Date.now(), [nx0, ny0, nz0] = vol.dims, sp = vol.spacing, org = vol.origin, T = o.T;
  if (!Number.isFinite(T)) return { error: 'No threshold' };
  const top = [org[0] + (nx0 - 1) * sp[0], org[1] + (ny0 - 1) * sp[1], org[2] + (nz0 - 1) * sp[2]];
  const L = [0, 1, 2].map((a) => Math.max(org[a], Math.min(top[a], o.lo ? o.lo[a] : org[a]))), H = [0, 1, 2].map((a) => Math.max(L[a], Math.min(top[a], o.hi ? o.hi[a] : top[a])));
  if ([0, 1, 2].some((a) => H[a] - L[a] < 1)) return { error: 'The part of the scan to look in is empty: move the cross-hair or choose Everything' };
  let h = Math.max(o.h || Math.min(...sp), Math.min(...sp) * 0.999); const maxC = o.maxCells || 16e6, count = (hh) => [0, 1, 2].reduce((p, a) => p * (Math.floor((H[a] - L[a]) / hh) + 1), 1); while (count(h) > maxC) h *= 1.1;
  let f = surfaceField(vol, T, h, L, H); const n = f.n, [nx, ny, nz] = n, sl = nx * ny, N = nx * ny * nz, cell = h * h * h;
  // (and how bright each point is above the threshold, from nothing at it to full at the cortex's level — o.dense, else the Bone
  //  window's level plus half its width: where two bones only touch, the blur between them reads just over the threshold)
  const dense = o.dense ?? T + 600, gl = new Uint8Array(N);
  let m = new Uint8Array(N); for (let q = 0; q < N; q++) { const v = T - f.F[q]; m[q] = v > T ? 1 : 0; gl[q] = v <= T ? 0 : v >= dense ? 255 : Math.round(255 * (v - T) / (dense - T)); } f = null;
  const gridOf = (p) => [0, 1, 2].map((a) => Math.round((p[a] - L[a]) / h));
  // cuts
  for (const c of o.cut || []) { const g = gridOf(c.p), R = c.r / h, Rc = Math.ceil(R);
    for (let k = Math.max(0, g[2] - Rc); k <= Math.min(nz - 1, g[2] + Rc); k++) for (let j = Math.max(0, g[1] - Rc); j <= Math.min(ny - 1, g[1] + Rc); j++) for (let i = Math.max(0, g[0] - Rc); i <= Math.min(nx - 1, g[0] + Rc); i++) if ((i - g[0]) ** 2 + (j - g[1]) ** 2 + (k - g[2]) ** 2 <= R * R) m[i + nx * j + sl * k] = 0; }
  const lab = new Int32Array(N), Q = new Int32Array(N), nb6 = (q, fn) => { const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / sl) | 0; if (i > 0) fn(q - 1); if (i < nx - 1) fn(q + 1); if (j > 0) fn(q - nx); if (j < ny - 1) fn(q + nx); if (k > 0) fn(q - sl); if (k < nz - 1) fn(q + sl); };
  // what is shut inside the bone, filled (the marrow, where the cortex round it is whole): uses lab as scratch
  const fillIn = () => { const out = lab; out.fill(0); let qh = 0, qt = 0;
    for (let q = 0; q < N; q++) { if (m[q]) continue; const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / sl) | 0; if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) { out[q] = 1; Q[qt++] = q; } }
    while (qh < qt) { const q = Q[qh++]; nb6(q, (r) => { if (!m[r] && !out[r]) { out[r] = 1; Q[qt++] = r; } }); }
    for (let q = 0; q < N; q++) if (!m[q] && !out[q]) m[q] = 1; out.fill(0); };
  // the pieces of bone (joined through a face), numbered in lab → how many
  const pieces = (ok) => { lab.fill(0); let nl = 0; for (let s = 0; s < N; s++) { if (lab[s] || !ok(s)) continue; nl++; let qh = 0, qt = 0; Q[qt++] = s; lab[s] = nl; while (qh < qt) { const q = Q[qh++]; nb6(q, (r) => { if (!lab[r] && ok(r)) { lab[r] = nl; Q[qt++] = r; } }); } } return nl; };
  const nearest = (p) => { const g = gridOf(p); let best = -1, bd = Infinity; const R = Math.max(1, Math.round(1.5 / h));
    for (let k = Math.max(0, g[2] - R); k <= Math.min(nz - 1, g[2] + R); k++) for (let j = Math.max(0, g[1] - R); j <= Math.min(ny - 1, g[1] + R); j++) for (let i = Math.max(0, g[0] - R); i <= Math.min(nx - 1, g[0] + R); i++) { const q = i + nx * j + sl * k; if (!m[q]) continue; const d = (i - g[0]) ** 2 + (j - g[1]) ** 2 + (k - g[2]) ** 2; if (d < bd) { bd = d; best = q; } }
    return best; };
  const keepQ = (o.keep || []).map(nearest).filter((q) => q >= 0), dropQ = (o.drop || []).map(nearest).filter((q) => q >= 0);
  if (o.keep && o.keep.length && !keepQ.length) return { error: 'There is no bone where you tapped at this threshold: tap on the bone, or lower the threshold' };
  const gq = (q) => [q % nx, ((q / nx) | 0) % ny, (q / sl) | 0];
  for (const a of dropQ) for (const b of keepQ) { const A = gq(a), B = gq(b); if (Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]) * h < 4) return { error: 'A tap to leave out is right by a tap to keep: tap the bone to leave out further from it' }; }
  // (o.bite: { p, n, half, part } — the biting plane, through p square to n (patient mm), as biteLevel finds it)
  const bt = o.bite, bn = bt ? bt.n : null, bc = bt ? bn[0] * (L[0] - bt.p[0]) + bn[1] * (L[1] - bt.p[1]) + bn[2] * (L[2] - bt.p[2]) : 0, sideOf = (q) => { const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / sl) | 0; return bc + h * (bn[0] * i + bn[1] * j + bn[2] * k); };
  let nl = 0, kept = 0;
  if (keepQ.length && (bt || dropQ.length)) {
    // The bone kept and the bone left out are told apart where they meet at their narrowest: each voxel goes to the side that
    // reaches it along the thickest path (as thick as its thinnest point) — a watershed on the bone's thickness. Two bones
    // that touch (teeth biting together, a coronoid process grazing the upper jaw) meet at a contact thinner than either.
    // It starts from the taps — those to keep, those to leave out — and, with the bite, from the crowns of the teeth: the bone
    // within bite.half (5 mm) of the biting plane and more than bite.part (2.5 mm) from its outside, each piece of it going
    // with the jaw on its side of the plane (1.5 mm or more on average; the tapped piece with the bone kept) — and from the bone
    // far beyond the plane on the other side (below).
    fillIn(); const d = chamfer3(m, n, 0), cls = new Uint8Array(N); let maxD = 0;
    if (bt) { const eb = Math.round(3 * (bt.part ?? 2.5) / h), bh = bt.half ?? 5, nb = pieces((q) => m[q] && d[q] > eb && Math.abs(sideOf(q)) <= bh), sum = new Float64Array(nb + 1), cnt = new Float64Array(nb + 1), up = new Float64Array(nb + 1);
      for (let q = 0; q < N; q++) if (lab[q]) { const l = lab[q], sd = sideOf(q); sum[l] += sd; cnt[l]++; if (sd > 0) up[l]++; }
      const tapped = new Set(keepQ.map((q) => lab[q]).filter(Boolean)), mine = tapped.size ? Math.sign([...tapped].reduce((a, l) => a + sum[l], 0)) : Math.sign(keepQ.reduce((a, q) => a + sideOf(q), 0));
      // (a crown counts only if nearly all of it — 85% — is on one side: in a scan of one arch only, the plane runs through the
      //  middle of its crowns)
      const as = new Uint8Array(nb + 1), vol2 = [0, 0, 0]; for (let l = 1; l <= nb; l++) { const mean = sum[l] / cnt[l], one = Math.max(up[l], cnt[l] - up[l]) >= 0.85 * cnt[l]; as[l] = tapped.has(l) ? 1 : one && Math.abs(mean) >= 1.5 ? (Math.sign(mean) === (mine || -1) ? 1 : 2) : 0; vol2[as[l]] += cnt[l]; }
      // (and only if there are crowns on both sides — on the fewer side at least a twentieth as much as on the other, and 10 mm³:
      //  two arches biting together, not one, whose crowns all lean a little to one side of a plane through them)
      if (Math.min(vol2[1], vol2[2]) * cell < Math.max(10, 0.05 * Math.max(vol2[1], vol2[2]) * cell)) for (let l = 1; l <= nb; l++) if (!tapped.has(l)) as[l] = 0;
      for (let q = 0; q < N; q++) if (lab[q] && as[lab[q]]) cls[q] = as[lab[q]];
      // (and from the bone more than bite.far (40 mm) beyond the plane on the other side: the skull above a lower jaw, which it
      //  meets at the jaw joints; the neck below an upper one. No jaw reaches that far from its own teeth)
      const far = bt.far ?? 40, sg = mine || -1; for (let q = 0; q < N; q++) if (m[q] && !cls[q] && -sg * sideOf(q) > far) cls[q] = 2; }
    // (a tap starts as the bone within 2 mm of it — one voxel on a thin bit of bone would start too weak to grow)
    const ball = (q0, c) => { const i0 = q0 % nx, j0 = ((q0 / nx) | 0) % ny, k0 = (q0 / sl) | 0, R = Math.max(1, Math.round(2 / h));
      for (let k = Math.max(0, k0 - R); k <= Math.min(nz - 1, k0 + R); k++) for (let j = Math.max(0, j0 - R); j <= Math.min(ny - 1, j0 + R); j++) for (let i = Math.max(0, i0 - R); i <= Math.min(nx - 1, i0 + R); i++) { const q = i + nx * j + sl * k; if (m[q] && (i - i0) ** 2 + (j - j0) ** 2 + (k - k0) ** 2 <= R * R) cls[q] = c; } };
    for (const q of dropQ) ball(q, 2); for (const q of keepQ) ball(q, 1);
    // (a point's strength: its depth in the bone, less where it is only just over the threshold — a quarter at the least, so the
    //  marrow filled in, which reads below it, still carries as much as the thinnest cortex)
    for (let q = 0; q < N; q++) if (m[q]) { const w = Math.round(d[q] * Math.max(0.25, gl[q] / 255) * 4); d[q] = Math.min(65535, w); if (w > maxD) maxD = w; }
    // (each level is a queue, first in first out: where the two sides are as strong as each other — bone of an even thickness —
    //  they grow at the same pace and meet half way)
    const head = new Int32Array(maxD + 2).fill(-1), tail = new Int32Array(maxD + 2).fill(-1), next = lab; const push = (q, k) => { next[q] = -1; if (tail[k] < 0) head[k] = q; else next[tail[k]] = q; tail[k] = q; };
    for (let q = 0; q < N; q++) if (cls[q]) push(q, maxD);   // (the taps and crowns start at full strength: a tap on a thin bit of bone is still a start)
    for (let k = maxD; k >= 0; k--) while (head[k] >= 0) { const q = head[k]; head[k] = next[q]; if (head[k] < 0) tail[k] = -1; nb6(q, (r) => { if (m[r] && !cls[r]) { cls[r] = cls[q]; push(r, Math.min(k, d[r])); } }); }
    for (let q = 0; q < N; q++) { m[q] = cls[q] === 1 ? 1 : 0; if (m[q]) kept = 1; }
    nl = 2;
  } else {
    nl = pieces((q) => m[q] === 1); const size = new Float64Array(nl + 1); for (let q = 0; q < N; q++) if (lab[q]) size[lab[q]] += cell;
    const keepL = new Set(keepQ.map((q) => lab[q])), dropL = new Set(dropQ.map((q) => lab[q])), want = new Uint8Array(nl + 1);
    for (let l = 1; l <= nl; l++) if ((keepL.size ? keepL.has(l) : size[l] >= (o.minPiece ?? 50)) && !dropL.has(l)) { want[l] = 1; kept++; }
    m = new Uint8Array(N); for (let q = 0; q < N; q++) if (want[lab[q]]) m[q] = 1;
  }
  if (!kept) return { error: o.drop && o.drop.length ? 'Nothing is left: every piece was left out' : 'No bone at this threshold: lower it' };
  // (found again on a finer grid: only where the coarser one found it, give or take 1.5 mm — the finer grid's box may take in
  //  bone the coarser one had parted off, with none of what parted it in view)
  if (o.allow) { const A = o.allow, [ax, ay, az] = A.dims;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = i + nx * j + sl * k; if (!m[q]) continue;
      const a = Math.round((L[0] + i * h - A.origin[0]) / A.h), b = Math.round((L[1] + j * h - A.origin[1]) / A.h), c = Math.round((L[2] + k * h - A.origin[2]) / A.h);
      if (a < 0 || b < 0 || c < 0 || a >= ax || b >= ay || c >= az || !A.data[a + ax * (b + ay * c)]) m[q] = 0; }
    if (keepQ.length) { pieces((q) => m[q] === 1); const ok = new Set(keepQ.map((q) => lab[q]).filter(Boolean)); for (let q = 0; q < N; q++) if (m[q] && !ok.has(lab[q])) m[q] = 0; lab.fill(0); } }
  // shut the pores: grow, then shrink back
  const rc = Math.round(3 * (o.close ?? 0.5) / h);
  if (rc > 0) { const m0 = m.slice(), dIn = chamfer3(m, n, 1); for (let q = 0; q < N; q++) m[q] = dIn[q] <= rc ? 1 : 0; const dOut = chamfer3(m, n, 0);
    for (let q = 0; q < N; q++) { const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / sl) | 0; if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) m[q] = m0[q]; else if (m[q] && dOut[q] <= rc) m[q] = 0; } }   // (the grid's own sides as they were: the scan ends there, not the bone)
  // fill what is shut inside: the outside is what the grid's sides reach without crossing the bone
  if (o.fill !== false) fillIn();
  // the box round it (a cell clear all round, inside the grid)
  let i0 = nx, j0 = ny, k0 = nz, i1 = -1, j1 = -1, k1 = -1, vox = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) { const b = nx * j + sl * k; for (let i = 0; i < nx; i++) if (m[b + i]) { vox++; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; if (k < k0) k0 = k; if (k > k1) k1 = k; } }
  i0 = Math.max(0, i0 - 1); j0 = Math.max(0, j0 - 1); k0 = Math.max(0, k0 - 1); i1 = Math.min(nx - 1, i1 + 1); j1 = Math.min(ny - 1, j1 + 1); k1 = Math.min(nz - 1, k1 + 1);
  const bx = i1 - i0 + 1, by = j1 - j0 + 1, bz = k1 - k0 + 1, out = new Uint8Array(bx * by * bz);
  for (let k = 0; k < bz; k++) for (let j = 0; j < by; j++) { const s = i0 + nx * (j0 + j) + sl * (k0 + k), d = bx * (j + by * k); out.set(m.subarray(s, s + bx), d); }
  // found on a coarser grid than asked for (the part of the scan was too big for it): again, on the grid asked for, in the box
  // round what was kept (2 mm clear) — what lies outside it can only have been other bone
  const want0 = Math.max(o.h || Math.min(...sp), Math.min(...sp) * 0.999);
  const shrunk = (bx * by * bz) < 0.7 * N;   // (no use going again in a box no smaller than this one)
  if (o.refine !== false && (o.refines ?? 3) > 0 && shrunk && h > want0 * 1.2) { m = null; lab.fill(0);
    const lo2 = [L[0] + i0 * h - 2, L[1] + j0 * h - 2, L[2] + k0 * h - 2], hi2 = [L[0] + i1 * h + 2, L[1] + j1 * h + 2, L[2] + k1 * h + 2];
    // (what was kept, grown by 1.5 mm, on this grid: the finer one keeps to it)
    const P = Math.ceil(1.5 / h) + 1, ax = bx + 2 * P, ay = by + 2 * P, az = bz + 2 * P, A = new Uint8Array(ax * ay * az);
    for (let k = 0; k < bz; k++) for (let j = 0; j < by; j++) for (let i = 0; i < bx; i++) if (out[i + bx * (j + by * k)]) A[i + P + ax * (j + P + ay * (k + P))] = 1;
    const dA = chamfer3(A, [ax, ay, az], 1), lim = Math.round(3 * 1.5 / h); for (let q = 0; q < A.length; q++) A[q] = dA[q] <= lim ? 1 : 0;
    const allow = { origin: [L[0] + (i0 - P) * h, L[1] + (j0 - P) * h, L[2] + (k0 - P) * h], h, dims: [ax, ay, az], data: A };
    const fine = segmentBone(vol, { ...o, lo: lo2.map((v, a) => Math.max(v, L[a])), hi: hi2.map((v, a) => Math.min(v, H[a])), refines: (o.refines ?? 3) - 1, allow });
    if (!fine.error) { fine.coarse = fine.coarse || { h, pieces: nl }; fine.seconds = (Date.now() - t0) / 1000; return fine; } }
  return { vol: { origin: L.slice(), spacing: [h, h, h], dims: n.slice() }, box: { i0, j0, k0, nx: bx, ny: by, nz: bz }, lab: out,
    lo: [L[0] + i0 * h, L[1] + j0 * h, L[2] + k0 * h], hi: [L[0] + i1 * h, L[1] + j1 * h, L[2] + k1 * h], volume: vox * cell, pieces: nl, kept, h, T, cells: N, seconds: (Date.now() - t0) / 1000 };
}
/**
 * boneField(vol, bone) → { F, n, origin, h } for core's isoMesh: the bone segmentBone kept, as a field on its grid (in its box,
 * two cells clear). Where its outline is the threshold's, the surface goes through the grey between the grid's points as the
 * scan has it; where it is a cut, a piece left out, or a pore shut or marrow filled, it goes half way between them.
 */
export function boneField(vol, bone) {
  const { box, lab, h, T } = bone, g = bone.vol, i0 = box.i0 - 2, j0 = box.j0 - 2, k0 = box.k0 - 2, lo = [g.origin[0] + i0 * h, g.origin[1] + j0 * h, g.origin[2] + k0 * h];
  const hi = [lo[0] + (box.nx + 3) * h, lo[1] + (box.ny + 3) * h, lo[2] + (box.nz + 3) * h], f = surfaceField(vol, T, h, lo, hi), [nx, ny, nz] = f.n, F = f.F, K = 0.5 * Math.max(50, Math.abs(T - vol.min) * 0.1);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = i - 2, b = j - 2, c = k - 2, inside = a >= 0 && b >= 0 && c >= 0 && a < box.nx && b < box.ny && c < box.nz && lab[a + box.nx * (b + box.ny * c)], q = i + nx * (j + ny * k), v = F[q];
    F[q] = inside ? (v < 0 ? v : -K) : (v > 0 ? v : K);
  }
  return { F, n: f.n, origin: f.origin, h };
}

// ── the arch, and images along it ──
/**
 * archCurve(points) → the smooth curve through the tapped points (centripetal Catmull-Rom), in the axial plane, running from the
 * patient's right to their left: { pts:[[x,y]…], s:[…] (arc length), length, at(s) → { p:[x,y], t:[tx,ty], n:[nx,ny] } }.
 * n points to the cheek / lip side (buccal) wherever the arch is a U opening backwards.
 */
export function archCurve(points, step = 0.2) {
  const P = points.map((p) => [p[0], p[1]]).filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6);
  if (P.length < 2) return null;
  if (P[0][0] > P[P.length - 1][0]) P.reverse();
  const n = P.length, ext = [[2 * P[0][0] - P[1][0], 2 * P[0][1] - P[1][1]], ...P, [2 * P[n - 1][0] - P[n - 2][0], 2 * P[n - 1][1] - P[n - 2][1]]], pts = [];
  const dd = (a, b) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  for (let s = 1; s < ext.length - 2; s++) {
    const p0 = ext[s - 1], p1 = ext[s], p2 = ext[s + 1], p3 = ext[s + 2], t0 = 0, t1 = t0 + dd(p0, p1), t2 = t1 + dd(p1, p2), t3 = t2 + dd(p2, p3), m = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let q = 0; q < m; q++) {
      const t = t1 + (t2 - t1) * q / m, L = (a, b, ta, tb) => [((tb - t) * a[0] + (t - ta) * b[0]) / (tb - ta), ((tb - t) * a[1] + (t - ta) * b[1]) / (tb - ta)];
      const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3), B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3); pts.push(L(B1, B2, t1, t2));
    }
  }
  pts.push(P[n - 1].slice());
  const S = [0]; for (let i = 1; i < pts.length; i++) S.push(S[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const length = S[S.length - 1];
  const at = (sv) => {
    sv = Math.max(0, Math.min(length, sv)); let lo = 0, hi = S.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= sv) lo = m; else hi = m; }
    const a = pts[lo], b = pts[hi], l = (S[hi] - S[lo]) || 1, u = (sv - S[lo]) / l, tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l, tl = Math.hypot(tx, ty) || 1;
    return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], t: [tx / tl, ty / tl], n: [ty / tl, -tx / tl] };
  };
  return { pts, s: S, length, at, points: P };
}
/** the four voxels round (fx, fy) of a slice, and the weights: [offset, wx, wy] (offset −1: outside) */
function bilinearTap(vol, x, y) {
  const [nx, ny] = vol.dims, fx = (x - vol.origin[0]) / vol.spacing[0], fy = (y - vol.origin[1]) / vol.spacing[1];
  if (!(fx >= 0 && fy >= 0 && fx <= nx - 1 && fy <= ny - 1)) return [-1, 0, 0];
  const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy)); return [i + nx * j, fx - i, fy - j];
}
/** an image made of columns, each a vertical line through the volume at (x, y), averaged or maximised over its own taps */
function columnImage(vol, taps, cols, M, mode) {
  const [nx, ny, nz] = vol.dims, d = vol.data, rows = nz, out = new Int16Array(cols * rows), S = nx * ny, max = mode === 'max';
  for (let k = 0; k < nz; k++) {
    const base = k * S, r = nz - 1 - k;
    for (let c = 0; c < cols; c++) {
      let acc = max ? -32768 : 0;
      for (let m = 0; m < M; m++) {
        const q = 3 * (c * M + m), o = taps[q]; let v;
        if (o < 0) v = vol.min; else { const wx = taps[q + 1], wy = taps[q + 2], b = base + o; v = (d[b] * (1 - wx) + d[b + 1] * wx) * (1 - wy) + (d[b + nx] * (1 - wx) + d[b + nx + 1] * wx) * wy; }
        if (max) { if (v > acc) acc = v; } else acc += v;
      }
      out[r * cols + c] = Math.round(max ? acc : acc / M);
    }
  }
  return out;
}
/**
 * panorama(vol, curve, { slab, px, mode }) → the curved planar reformation along the arch: column c is the arch at
 * s = (c + ½)·px from the patient's right, row r the slice nz−1−r (top row = highest). Each pixel averages (mode 'mean') or takes
 * the highest of (mode 'max') the values across a slab `slab` mm thick, centred on the curve and square to it.
 * → { data: Int16Array, cols, rows, px, pz, slab }
 */
export function panorama(vol, curve, o = {}) {
  const px = o.px || Math.min(vol.spacing[0], vol.spacing[1]), slab = Math.max(0, o.slab || 0), cols = Math.max(1, Math.round(curve.length / px));
  const M = slab > 0 ? Math.max(2, Math.round(slab / Math.min(px, 0.5))) : 1, taps = new Float64Array(cols * M * 3);
  for (let c = 0; c < cols; c++) { const g = curve.at((c + 0.5) * px); for (let m = 0; m < M; m++) { const t = M === 1 ? 0 : -slab / 2 + slab * (m + 0.5) / M, tp = bilinearTap(vol, g.p[0] + t * g.n[0], g.p[1] + t * g.n[1]), q = 3 * (c * M + m); taps[q] = tp[0]; taps[q + 1] = tp[1]; taps[q + 2] = tp[2]; } }
  return { data: columnImage(vol, taps, cols, M, o.mode), cols, rows: vol.dims[2], px, pz: vol.spacing[2], slab };
}
/** crossSection(vol, curve, s, { width, px }) → the plane square to the arch at s: column c at t = width/2 − (c + ½)·px along the
 *  buccal normal (so the cheek / lip side is on the left), rows as in panorama. → { data, cols, rows, px, pz, s, p, n, width } */
export function crossSection(vol, curve, s, o = {}) {
  const px = o.px || Math.min(vol.spacing[0], vol.spacing[1]), width = o.width || 30, cols = Math.max(2, Math.round(width / px)), g = curve.at(s), taps = new Float64Array(cols * 3);
  for (let c = 0; c < cols; c++) { const t = width / 2 - (c + 0.5) * px, tp = bilinearTap(vol, g.p[0] + t * g.n[0], g.p[1] + t * g.n[1]); taps[3 * c] = tp[0]; taps[3 * c + 1] = tp[1]; taps[3 * c + 2] = tp[2]; }
  return { data: columnImage(vol, taps, cols, 1, 'mean'), cols, rows: vol.dims[2], px, pz: vol.spacing[2], s, p: g.p, n: g.n, width: cols * px };
}
/** box blur of a 2D map in place, radius r cells, along both axes */
function blur2(D, nx, ny, r) {
  if (r < 1) return; const tmp = new Float32Array(Math.max(nx, ny));
  for (let j = 0; j < ny; j++) { let acc = 0; for (let i = -r; i < nx + r; i++) { if (i + r < nx && i + r >= 0) acc += D[j * nx + i + r]; if (i - r - 1 >= 0 && i - r - 1 < nx) acc -= D[j * nx + i - r - 1]; if (i >= 0 && i < nx) tmp[i] = acc; } for (let i = 0; i < nx; i++) D[j * nx + i] = tmp[i]; }
  for (let i = 0; i < nx; i++) { let acc = 0; for (let j = -r; j < ny + r; j++) { if (j + r < ny && j + r >= 0) acc += D[(j + r) * nx + i]; if (j - r - 1 >= 0 && j - r - 1 < ny) acc -= D[(j - r - 1) * nx + i]; if (j >= 0 && j < ny) tmp[j] = acc; } for (let j = 0; j < ny; j++) D[j * nx + i] = tmp[j]; }
}
/**
 * proposeArch(vol) → { points:[[x,y]…], T, z } — a first guess at the dental arch, to be checked and moved by the user.
 * The brightest few cm³ of the scan (enamel, dentine, metal) are found; seen from above, within the 20 mm band of slices that
 * holds most of them, they make a U. Rays from a point near the back of the U find the middle of the band in each direction.
 * points: control points about every 10 mm, from the patient's right to their left. null if no arch-like band is found.
 */
export function proposeArch(vol, H = histogram(vol)) {
  const [nx, ny, nz] = vol.dims, [sx, sy, sz] = vol.spacing, d = vol.data, want = 4000 / (sx * sy * sz) / H.step;
  let acc = 0, T = H.hi; for (let b = H.bins.length - 1; b >= 0; b--) { acc += H.bins[b]; if (acc >= want) { T = H.lo + b; break; } }
  T = Math.max(T, H.pct(0.5) + 1);
  const prof = new Float64Array(nz); for (let k = 0; k < nz; k++) { let c = 0; const b = k * nx * ny; for (let q = 0; q < nx * ny; q += 2) if (d[b + q] >= T) c++; prof[k] = c; }
  const w = Math.max(1, Math.round(2.5 / sz)); let kc = 0, best = -1; for (let k = 0; k < nz; k++) { let s = 0; for (let q = Math.max(0, k - w); q <= Math.min(nz - 1, k + w); q++) s += prof[q]; if (s > best) { best = s; kc = k; } }
  if (best <= 0) return null;
  const band = Math.round(10 / sz), D = new Float32Array(nx * ny);
  for (let k = Math.max(0, kc - band); k <= Math.min(nz - 1, kc + band); k++) { const b = k * nx * ny; for (let q = 0; q < nx * ny; q++) if (d[b + q] >= T) D[q]++; }
  blur2(D, nx, ny, Math.max(1, Math.round(1.5 / sx))); blur2(D, nx, ny, Math.max(1, Math.round(1.5 / sx)));
  let W = 0, X = 0; const rowW = new Float64Array(ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const v = D[i + nx * j]; W += v; X += v * i; rowW[j] += v; }
  if (W <= 0) return null;
  const ci = X / W; let cj = 0, cum = 0; for (let j = 0; j < ny; j++) { cum += rowW[j]; if (cum >= 0.85 * W) { cj = j; break; } }
  const cx = vol.origin[0] + ci * sx, cy = vol.origin[1] + cj * sy, Rmax = Math.hypot(nx * sx, ny * sy), dr = 0.5 * Math.min(sx, sy), rays = [];
  const Dat = (x, y) => { const fx = (x - vol.origin[0]) / sx, fy = (y - vol.origin[1]) / sy; if (!(fx >= 0 && fy >= 0 && fx <= nx - 1 && fy <= ny - 1)) return 0; const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy)), tx = fx - i, ty = fy - j, q = i + nx * j; return (D[q] * (1 - tx) + D[q + 1] * tx) * (1 - ty) + (D[q + nx] * (1 - tx) + D[q + nx + 1] * tx) * ty; };
  for (let th = -115; th <= 115; th += 2.5) {
    const a = th * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a); let sw = 0, sr = 0;
    for (let r = 0; r < Rmax; r += dr) { const v = Dat(cx + r * dx, cy + r * dy); sw += v; sr += v * r; }
    rays.push({ th, dx, dy, w: sw, r: sw > 0 ? sr / sw : 0 });
  }
  const ws = rays.filter((r) => r.w > 0).map((r) => r.w).sort((a, b) => a - b); if (!ws.length) return null;
  const med = ws[ws.length >> 1], keep = rays.filter((r) => r.w >= 0.2 * med);
  if (keep.length < 5) return null;
  const sm = keep.map((r, i) => { let s = 0, n = 0; for (let q = Math.max(0, i - 1); q <= Math.min(keep.length - 1, i + 1); q++) { s += keep[q].r; n++; } return s / n; });
  const line = keep.map((r, i) => [cx + sm[i] * r.dx, cy + sm[i] * r.dy]);
  const c = archCurve(line, 0.5); if (!c || c.length < 20) return null;
  const nP = Math.max(5, Math.round(c.length / 10)), points = []; for (let q = 0; q <= nP; q++) points.push(c.at(c.length * q / nP).p.map((v) => Math.round(v * 100) / 100));
  return { points, T, z: vol.origin[2] + kc * sz };
}

// ── one tooth out of the scan ──
const N6 = (nx, ny) => [1, -1, nx, -nx, nx * ny, -nx * ny];
// ── one tooth out of the scan, followed from slice to slice ──
// The grey values that mark a tooth off from what is round it are local: dentine reads up to a quarter brighter in one part of
// a tooth than in another, cortical bone reads as bright as dentine, and the ligament space between a root and its socket is
// only a faint dark line (a dip of about a third, less than a voxel wide). So the tooth is not cut out by one threshold. Its
// outline is found in the slice through the widest part of the crown, where it stands in air and soft tissue, and followed
// from there slice by slice towards the cusps and towards the root ends:
//   · each piece of the outline (the crown, then each root) is a closed curve round its own middle. Along rays from the
//     middle, the edge is where the grey falls from the tooth's own level into something darker — soft tissue, marrow, or
//     the dip of the ligament space — close to where the edge was in the slice before. Where no fall shows (a root against
//     bone as bright as itself, a crown against its neighbour) the outline carries on as it was going: shifting and
//     narrowing at the rate it had.
//   · inside the outline a voxel is tooth if it is not much darker than the tooth's own tissue next to it in the slice
//     before (so the pulp, the gap between two roots and the fissures drop out, and each root goes its own way);
//   · the tooth may only grow sideways where a fall in grey shows just beyond the new voxels, so it cannot spread into bone.
const NRAY = 72, RCOS = new Float64Array(NRAY), RSIN = new Float64Array(NRAY); for (let t = 0; t < NRAY; t++) { RCOS[t] = Math.cos(2 * Math.PI * t / NRAY); RSIN[t] = Math.sin(2 * Math.PI * t / NRAY); }
/** out[p] = 1 for a slice's mask and for what it shuts in (not reachable from the slice's edge) */
function solid2(M, n0, n1, out) {
  out.fill(1); const st = [], push = (p) => { if (!M[p] && out[p]) { out[p] = 0; st.push(p); } };
  for (let i = 0; i < n0; i++) { push(i); push(i + n0 * (n1 - 1)); } for (let j = 0; j < n1; j++) { push(n0 * j); push(n0 - 1 + n0 * j); }
  while (st.length) { const p = st.pop(), i = p % n0, j = (p / n0) | 0; if (i > 0) push(p - 1); if (i < n0 - 1) push(p + 1); if (j > 0) push(p - n0); if (j < n1 - 1) push(p + n0); }
  return out;
}
/**
 * The cheapest closed chain: one of S states for each of n rays (cost U[t·S + s]), changing by at most maxStep states from
 * one ray to the next at lam a state → Int16Array of states. Closed by starting at ray t0 — one whose cost is telling — in
 * each of its three best states in turn.
 */
function closedChain(U, n, S, maxStep, lam, t0 = 0) {
  const cost = new Float32Array(S), nxt = new Float32Array(S), back = new Int16Array(n * S), tries = [], u0 = t0 * S, order = Array.from({ length: S }, (_, s) => s).sort((a, b) => U[u0 + a] - U[u0 + b]);
  for (const s of order) { if (tries.every((c) => Math.abs(c - s) > maxStep)) tries.push(s); if (tries.length >= 3) break; }
  let best = null;
  for (const s0 of tries) {
    cost.fill(Infinity); cost[s0] = U[u0 + s0];
    for (let m = 1; m < n; m++) { const t = (t0 + m) % n; for (let s = 0; s < S; s++) { let b = Infinity, bi = 0; for (let d = -maxStep; d <= maxStep; d++) { const p = s + d; if (p < 0 || p >= S) continue; const c = cost[p] + lam * Math.abs(d); if (c < b) { b = c; bi = p; } } nxt[s] = b + U[t * S + s]; back[m * S + s] = bi; } cost.set(nxt); }
    let e = -1, eb = Infinity; for (let d = -maxStep; d <= maxStep; d++) { const s = s0 + d; if (s < 0 || s >= S) continue; const c = cost[s] + lam * Math.abs(d); if (c < eb) { eb = c; e = s; } }
    if (e >= 0 && (!best || eb < best.c)) { const path = new Int16Array(n); let s = e; for (let m = n - 1; m >= 1; m--) { path[(t0 + m) % n] = s; s = back[m * S + s]; } path[t0] = s0; best = { c: eb, path }; }
  }
  return best ? best.path : new Int16Array(n);
}
/** a closed outline given as a radius (voxels) for each ray about (ci, cj) → its area and centroid; and whether a voxel lies inside it */
function outlineStats(r, ci, cj) { let A = 0, sx = 0, sy = 0; for (let t = 0; t < NRAY; t++) { const u = (t + 1) % NRAY, x0 = r[t] * RCOS[t], y0 = r[t] * RSIN[t], x1 = r[u] * RCOS[u], y1 = r[u] * RSIN[u], c = x0 * y1 - x1 * y0; A += c; sx += (x0 + x1) * c; sy += (y0 + y1) * c; } A /= 2; return { area: A, cx: A ? ci + sx / (6 * A) : ci, cy: A ? cj + sy / (6 * A) : cj }; }
function radiusAt(r, dx, dy) { let a = Math.atan2(dy, dx) * NRAY / (2 * Math.PI); if (a < 0) a += NRAY; const t = Math.floor(a) % NRAY, f = a - Math.floor(a); return r[t] * (1 - f) + r[(t + 1) % NRAY] * f; }
/** the middle value of the darker and of the brighter of two groups a list of values falls into best (Otsu) → { lo, hi, cut, share } (share: how much of the list is in the brighter group) */
function twoLevels(v) {
  const a = Float64Array.from(v).sort(), n = a.length; if (n < 8) return null; let tot = 0; for (let i = 0; i < n; i++) tot += a[i];
  let best = -1, bi = 0, s = 0; for (let i = 0; i < n - 1; i++) { s += a[i]; const w0 = (i + 1) / n, m0 = s / (i + 1), m1 = (tot - s) / (n - i - 1), bv = w0 * (1 - w0) * (m1 - m0) * (m1 - m0); if (bv > best) { best = bv; bi = i; } }
  return { lo: a[bi >> 1], hi: a[(bi + n) >> 1], cut: (a[bi] + a[bi + 1]) / 2, share: (n - bi - 1) / n };
}
/**
 * trackTooth(G, seed, P) — the tooth a point lies on, followed through the slices of a grid.
 *   G     { I (Int16Array), n0, n1, n2, h (mm in a slice), hz (mm between slices), allow (Uint8Array: 1 where the tooth may be, 0 where it was
 *         cut away, 2 outside the region it must lie in) }: slices run across the tooth
 *   seed  [i, j, k] on the crown        P  { T (the level between soft tissue and tooth), more:[[i, j, k]…] (points that are tooth too),
 *         smoothRoots (false: the roots are left as followed, not redrawn as smooth curves) }
 * → { mask (Uint8Array, 1 = tooth; the pulp is left out), kEq (the slice the outline started in), cEq [i, j], D0 (the dentine's
 *     level), E0 (the enamel's, or null), Dcap, C (dentine against soft tissue), dark }  or { error }
 */
const polyArea = (r) => { let a = 0; for (let t = 0; t < NRAY; t++) a += r[t] * r[(t + 1) % NRAY]; return 0.5 * a * Math.sin(2 * Math.PI / NRAY); };
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function trackTooth(G, seed, P) {
  const { I, n0, n1, n2, h, allow } = G, hz = G.hz || h, sl = n0 * n1, n = sl * n2, T = P.T, mm = (x) => x / h;
  const B = new Uint8Array(sl), S2 = new Uint8Array(sl), rraw = new Float32Array(NRAY), rmax = Math.min(mm(12), Math.max(n0, n1));
  // ── the outline of the crown in one slice: the bright blob the point is in (holes filled), its edge along rays, smoothed
  //    round so that where it runs on into the next tooth it is carried across from either side ──
  const outline = (k, ci, cj) => {
    const base = k * sl; for (let p = 0; p < sl; p++) B[p] = allow[base + p] && I[base + p] >= T ? 1 : 0; solid2(B, n0, n1, S2);   // (bright outside the region too: the region's edge is not an edge of the tooth)
    let i0 = Math.round(ci), j0 = Math.round(cj); if (i0 < 0 || j0 < 0 || i0 >= n0 || j0 >= n1) return null;
    if (!S2[i0 + n0 * j0]) { let bd = mm(1.5) ** 2 + 1e-6, f = -1; const R = Math.ceil(mm(1.5)); for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = i0 + a, jj = j0 + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1 || !S2[ii + n0 * jj]) continue; const d = a * a + b * b; if (d < bd) { bd = d; f = ii + n0 * jj; } } if (f < 0) return null; i0 = f % n0; j0 = (f / n0) | 0; ci = i0; cj = j0; }
    let r = null, q = 0;
    for (let pass = 0; pass < 3; pass++) {
      const Sn = Math.ceil(rmax * 2) + 1, U = new Float32Array(NRAY * Sn), cap = mm(1.5);
      for (let t = 0; t < NRAY; t++) { let tt = 0.5, out = -1; for (; tt <= rmax; tt += 0.5) { const ii = Math.round(ci + tt * RCOS[t]), jj = Math.round(cj + tt * RSIN[t]); if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) break; const p = ii + n0 * jj; if (!S2[p]) { out = tt - 0.25; break; } if (allow[base + p] === 2) break; } rraw[t] = out; }
      // a ray that runs on far beyond most (through a contact into the next tooth) tells nothing about this tooth's edge
      const vr = Array.from(rraw).filter((x) => x >= 0).sort((a, b) => a - b), med = vr.length ? vr[vr.length >> 1] : 0, far = 1.35 * med + mm(0.5);
      for (let t = 0; t < NRAY; t++) { const out = rraw[t] > far ? -1 : rraw[t]; rraw[t] = out; for (let s = 0; s < Sn; s++) U[t * Sn + s] = out < 0 ? 0.15 * Math.max(0, s * 0.5 - med) : Math.min(Math.abs(s * 0.5 - out), cap); }
      let t0 = 0; { const v = Array.from(rraw).filter((x) => x >= 0).sort((a, b) => a - b), want = v.length ? v[Math.floor(v.length * 0.3)] : 0; let bd = Infinity; for (let t = 0; t < NRAY; t++) if (rraw[t] >= 0 && Math.abs(rraw[t] - want) < bd) { bd = Math.abs(rraw[t] - want); t0 = t; } }   // start the chain at a ray that surely ends on the tooth's own edge
      const path = closedChain(U, NRAY, Sn, 3, 0.6, t0); r = new Float32Array(NRAY); let good = 0; for (let t = 0; t < NRAY; t++) { r[t] = Math.max(0.5, path[t] * 0.5); if (rraw[t] >= 0 && Math.abs(r[t] - rraw[t]) <= 1.5) good++; } q = good / NRAY;
      const st = outlineStats(r, ci, cj); if (P.debug) P.debug({ what: 'outline', k, pass, ci, cj, rraw: Array.from(rraw), r: Array.from(r), q, area: st.area * h * h, cx: st.cx, cy: st.cy });
      if (Math.hypot(st.cx - ci, st.cy - cj) < 1 || pass === 2) return { r, q, area: st.area * h * h, ci, cj, cx: st.cx, cy: st.cy };
      if (!S2[Math.round(st.cx) + n0 * Math.round(st.cy)]) return { r, q, area: st.area * h * h, ci, cj, cx: st.cx, cy: st.cy }; ci = st.cx; cj = st.cy;
    }
    return null;
  };
  // the slice to start in: within 4 mm of the point, the one where the crown is widest and its outline clear
  let eq = null; const span = Math.round(4 / hz), ok = (o) => o && o.q >= 0.6 && o.area < 200 && o.area > 3;
  const o0 = outline(seed[2], seed[0], seed[1]); if (!ok(o0)) return { error: 'No tooth crown was found where you tapped: tap the middle of the crown, in a slice where it stands clear of the bone.' };
  const found = new Map([[seed[2], o0]]), softL = P.soft != null ? Math.min(P.soft, T - 50) : null;
  for (const dir of [1, -1]) { let last = o0; for (let s = 1; s <= span; s++) { const k = seed[2] + dir * s; if (k < 0 || k >= n2) break; const o = outline(k, last.cx, last.cy); if (!ok(o) || Math.hypot(o.cx - seed[0], o.cy - seed[1]) > mm(4)) break; found.set(k, o); last = o; } }
  // enamel: over those slices together the tooth's own values fall into two levels, the upper half as bright again as the lower
  // (above soft tissue). Dentine brightens towards the enamel and from crown to root by a quarter, which is not a second level
  const valsIn = (o, k, out) => { const base = k * sl, R = Math.ceil(Math.max(...o.r)) + 1; for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = Math.round(o.ci) + a, jj = Math.round(o.cj) + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const dx = ii - o.ci, dy = jj - o.cj, p = ii + n0 * jj; if (allow[base + p] === 1 && I[base + p] >= T && Math.hypot(dx, dy) <= radiusAt(o.r, dx, dy)) out.push(I[base + p]); } return out; };
  const isTwo = (two) => !!two && two.share > 0.05 && two.share < 0.95 && (softL != null ? two.hi - softL >= 1.45 * (two.lo - softL) : two.hi - two.lo > 0.5 * (two.lo - T));
  let pool = []; for (const [k, o] of found) { o.vals = valsIn(o, k, []); pool = pool.concat(o.vals); } if (pool.length > 40000) { const f = Math.ceil(pool.length / 40000); pool = pool.filter((_, i) => i % f === 0); }
  const twoP = twoLevels(pool), Eth = isTwo(twoP) ? twoP.cut : Infinity; for (const o of found.values()) { let e = 0; for (const v of o.vals) if (v > Eth) e++; o.en = o.vals.length ? e / o.vals.length : 0; }
  // the slice to start in: within 4 mm of the point, the one where the crown is widest and its outline clear. Cusps join into the
  // whole crown within a slice or two, so its size may jump — where there is enamel; without it a jump is the bone joining in.
  // And once it has narrowed (to the neck, or to the tips of the cusps), what widens again is the bone or the tooth it bites on
  eq = { ...o0, k: seed[2] };
  for (const dir of [1, -1]) { let lastA = o0.area, top = o0.area, low = o0.area; for (let s = 1; s <= span; s++) { const k = seed[2] + dir * s, o = found.get(k); if (!o) break;
      if (o.area > 1.3 * lastA + 1 && !(o.en >= 0.15)) break; if (o.area > top) { top = o.area; low = o.area; } else if (o.area < low) low = o.area; if (low < 0.7 * top && o.area > 1.15 * low + 1) break; lastA = o.area; if (o.area * o.q > eq.area * eq.q) eq = { ...o, k }; } }
  const mask = new Uint8Array(n), kEq = eq.k, start = new Uint8Array(sl);
  { const base = kEq * sl, R = Math.ceil(Math.max(...eq.r)) + 1; for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = Math.round(eq.ci) + a, jj = Math.round(eq.cj) + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const dx = ii - eq.ci, dy = jj - eq.cj, p = ii + n0 * jj; if (Math.hypot(dx, dy) <= radiusAt(eq.r, dx, dy) && allow[base + p] === 1 && I[base + p] >= T) start[p] = 1; } }
  { // only the piece the middle of the outline is on (the outline may take in a corner of the next tooth across the gap between them)
    const keep = new Uint8Array(sl), st0 = []; let p0 = Math.round(eq.cx) + n0 * Math.round(eq.cy); if (!start[p0]) { let bd = Infinity; for (let p = 0; p < sl; p++) if (start[p]) { const d = (p % n0 - eq.cx) ** 2 + (((p / n0) | 0) - eq.cy) ** 2; if (d < bd) { bd = d; p0 = p; } } }
    if (start[p0]) { keep[p0] = 1; st0.push(p0); while (st0.length) { const p = st0.pop(), i = p % n0, j = (p / n0) | 0; if (i > 0 && start[p - 1] && !keep[p - 1]) { keep[p - 1] = 1; st0.push(p - 1); } if (i < n0 - 1 && start[p + 1] && !keep[p + 1]) { keep[p + 1] = 1; st0.push(p + 1); } if (j > 0 && start[p - n0] && !keep[p - n0]) { keep[p - n0] = 1; st0.push(p - n0); } if (j < n1 - 1 && start[p + n0] && !keep[p + n0]) { keep[p + n0] = 1; st0.push(p + n0); } } start.set(keep); } }
  // the levels: dentine and enamel from the crown's own values; soft tissue from just outside it
  const vals = [], ring = []; { const base = kEq * sl, R = Math.ceil(Math.max(...eq.r)) + 8; for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = Math.round(eq.ci) + a, jj = Math.round(eq.cj) + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const p = ii + n0 * jj; if (start[p]) vals.push(I[base + p]); else { const dx = ii - eq.ci, dy = jj - eq.cj, d = Math.hypot(dx, dy) - radiusAt(eq.r, dx, dy); if (d > 3 && d <= 7 && allow[base + p] === 1) ring.push(I[base + p]); } } }
  if (vals.length < 6) return { error: 'No tooth crown was found where you tapped: tap the middle of the crown.' };
  const two = twoLevels(vals), srt = Float64Array.from(vals).sort(); let D0 = srt[srt.length >> 1], E0 = null;
  ring.sort((a, b) => a - b); const S0 = ring.length ? ring[Math.floor(ring.length * 0.3)] : -Infinity, soft = softL;
  if (isTwo(two) && two.share > 0.08 && two.share < 0.8) { D0 = two.lo; E0 = two.hi; }
  else if (Eth < Infinity) { const low = vals.filter((v) => v <= Eth).sort((a, b) => a - b); if (low.length >= 6) D0 = low[low.length >> 1]; E0 = twoP.hi; }   // (no enamel to speak of in this slice: its level from the slices beside it)
  const C = soft != null ? Math.max(D0 - soft, 1.2 * (D0 - T), 50) : Math.max(D0 - Math.max(S0, D0 - 2.5 * (D0 - T)), 1.2 * (D0 - T), 50), Dcap = E0 != null ? (D0 + E0) / 2 : D0 + 0.35 * C, dark = Math.round(T - C);
  // ── following it: from a slice's mask to the next slice's ──
  const W = Math.max(2, Math.round(mm(1.25))), Ro = Math.max(1, Math.round(mm(0.75))), lab = new Int32Array(sl), hull = new Int16Array(sl), cand = new Int8Array(sl), cur = new Uint8Array(sl), sol = new Uint8Array(sl), motOf = new Int16Array(sl), motPrev = new Int16Array(sl);
  const isum = new Float64Array((n0 + 1) * (n1 + 1)), icnt = new Int32Array((n0 + 1) * (n1 + 1)), isum2 = new Float64Array((n0 + 1) * (n1 + 1)), icnt2 = new Int32Array((n0 + 1) * (n1 + 1)), prof = new Float32Array(512), OI = 4, NS = OI + 4, U = new Float32Array(NRAY * NS), st = [];   // (the edge is looked for from 2 voxels inside where it was to 1½ outside: further in, a fall in grey is the gap opening between two roots — or a canal — and what lies beyond it is still tooth)
  const polys = [], force = new Uint8Array(sl), Tlow = soft != null ? (soft + T) / 2 : T - 0.4 * C, age = new Uint8Array(sl), freshMot = () => ({ unsup: 0, cx: 0, cy: 0, area: 0, fresh: true, hist: [], trail: [], uh: [], over: 0 });
  const run = (startMask, kStart, dirs) => {
    for (let p = 0; p < sl; p++) if (startMask[p]) mask[kStart * sl + p] = 1;
    for (const dir of dirs) {
      let prev = startMask.slice(), mots = [freshMot()], Aeq = 0; motPrev.fill(0); for (let p = 0; p < sl; p++) age[p] = startMask[p] ? 0 : 255;
      for (let k = kStart + dir; k >= 0 && k < n2; k += dir) {
        const base = k * sl, pbase = (k - dir) * sl, val = (i, j) => { if (i < 0 || j < 0 || i >= n0 || j >= n1) return NaN; const a = allow[base + i + n0 * j]; return a === 1 ? I[base + i + n0 * j] : a === 0 ? dark : NaN; };   // (cut away: dark; outside the region: not known)
        const bil = (x, y) => { const i = Math.floor(x), j = Math.floor(y), tx = x - i, ty = y - j; return (val(i, j) * (1 - tx) + val(i + 1, j) * tx) * (1 - ty) + (val(i, j + 1) * (1 - tx) + val(i + 1, j + 1) * tx) * ty; };
        // the tooth's own level round each place, from the slice before (its tissue below the enamel's level)
        for (let j = 0; j < n1; j++) { let rs = 0, rc = 0, rs2 = 0, rc2 = 0; for (let i = 0; i < n0; i++) { const p = i + n0 * j; if (prev[p] && I[pbase + p] >= T) { const v = I[pbase + p]; if (v <= Dcap) { rs += v; rc++; } rs2 += Math.min(v, Dcap); rc2++; } const q = (i + 1) + (n0 + 1) * (j + 1); isum[q] = isum[q - (n0 + 1)] + rs; icnt[q] = icnt[q - (n0 + 1)] + rc; isum2[q] = isum2[q - (n0 + 1)] + rs2; icnt2[q] = icnt2[q - (n0 + 1)] + rc2; } }
        const Dloc = (i, j) => { const a0 = Math.max(0, i - W), a1 = Math.min(n0, i + W + 1), b0 = Math.max(0, j - W), b1 = Math.min(n1, j + W + 1), w = n0 + 1, c = icnt[a1 + w * b1] - icnt[a0 + w * b1] - icnt[a1 + w * b0] + icnt[a0 + w * b0]; if (c >= 3) return (isum[a1 + w * b1] - isum[a0 + w * b1] - isum[a1 + w * b0] + isum[a0 + w * b0]) / c;
          const c2 = icnt2[a1 + w * b1] - icnt2[a0 + w * b1] - icnt2[a1 + w * b0] + icnt2[a0 + w * b0]; return c2 > 0 ? (isum2[a1 + w * b1] - isum2[a0 + w * b1] - isum2[a1 + w * b0] + isum2[a0 + w * b0]) / c2 : NaN; };   // (all enamel there: its level, capped)
        // may a voxel be tooth? not much darker than the tooth's own tissue beside it (a fifth of the way to soft tissue), or
        // above the level half way to the darkest thing within ¾ mm (the blurred edge of the tooth against something dark)
        cand.fill(-1);
        const isCand = (i, j) => { if (i < 0 || j < 0 || i >= n0 || j >= n1) return 0; const p = i + n0 * j; if (cand[p] >= 0) return cand[p]; let c = 0; const v = I[base + p];
          if (allow[base + p] === 1 && v >= T) { const D = Dloc(i, j); if (D === D) { let lim = D - 0.2 * C; if (v < lim) { let mn = v; for (let b = -Ro; b <= Ro; b++) for (let a = -Ro; a <= Ro; a++) { const u = val(i + a, j + b); if (u < mn) mn = u; } lim = Math.min(lim, (D + mn) / 2); } c = v >= Math.max(T, lim) ? 1 : 0; } }
          cand[p] = c; return c; };
        // the pieces of the mask in the slice before, and an outline round each in this slice
        lab.fill(0); hull.fill(0); force.fill(0); const comps = [], outl = [null];
        const inward = (p, i, j) => { const o = outl[hull[p]]; if (!o) return false; const dx = i - o.cx, dy = j - o.cy; return Math.hypot(dx, dy) < radiusAt(o.rp, dx, dy) - 1; };   // (within the piece's own reach from its middle: in a hollow of it, not on its outside)
        for (let p0 = 0; p0 < sl; p0++) { if (!prev[p0] || lab[p0]) continue; const id = comps.length + 1, vox = []; lab[p0] = id; st.push(p0); while (st.length) { const p = st.pop(), i = p % n0, j = (p / n0) | 0; vox.push(p); if (i > 0 && prev[p - 1] && !lab[p - 1]) { lab[p - 1] = id; st.push(p - 1); } if (i < n0 - 1 && prev[p + 1] && !lab[p + 1]) { lab[p + 1] = id; st.push(p + 1); } if (j > 0 && prev[p - n0] && !lab[p - n0]) { lab[p - n0] = id; st.push(p - n0); } if (j < n1 - 1 && prev[p + n0] && !lab[p + n0]) { lab[p + n0] = id; st.push(p + n0); } } comps.push(vox); }
        // a piece that cannot be seen whole from its own middle (two roots still joined by a neck of tooth between them: a
        // dumb-bell) is followed as its parts: it is worn down evenly until it falls apart, and each voxel goes to the part nearest it
        for (let c0 = 0, nC = comps.length; c0 < nC; c0++) { const vox = comps[c0], id = c0 + 1; if (vox.length < 40) continue; let sx = 0, sy = 0; for (const p of vox) { sx += p % n0; sy += (p / n0) | 0; } const cx = sx / vox.length, cy = sy / vox.length, Rr = new Float32Array(NRAY);
          for (let t = 0; t < NRAY; t++) { let last = 0; for (let tt = 0; tt < 200; tt += 0.5) { const ii = Math.round(cx + tt * RCOS[t]), jj = Math.round(cy + tt * RSIN[t]); if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) break; if (lab[ii + n0 * jj] === id) last = tt; else if (tt > last + 12) break; } Rr[t] = last; }
          let hidden = 0; for (const p of vox) { const dx = (p % n0) - cx, dy = ((p / n0) | 0) - cy; let a = Math.atan2(dy, dx) / (2 * Math.PI) * NRAY; if (a < 0) a += NRAY; const ta = Math.floor(a) % NRAY; if (Math.hypot(dx, dy) > Math.max(Rr[ta], Rr[(ta + 1) % NRAY]) + 1) hidden++; }
          if (hidden <= Math.max(8, 0.06 * vox.length)) continue;
          let E = new Set(vox), cores = null;
          for (let r = 1; r <= 8 && E.size > 8 && !cores; r++) { const E2 = new Set(); for (const p of E) { const i = p % n0, j = (p / n0) | 0; if (i > 0 && j > 0 && i < n0 - 1 && j < n1 - 1 && E.has(p - 1) && E.has(p + 1) && E.has(p - n0) && E.has(p + n0)) E2.add(p); } E = E2;
            const seenE = new Set(), parts = []; for (const p0 of E) { if (seenE.has(p0)) continue; const part = []; seenE.add(p0); st.push(p0); while (st.length) { const p = st.pop(); part.push(p); for (const q of [p - 1, p + 1, p - n0, p + n0]) if (E.has(q) && !seenE.has(q)) { seenE.add(q); st.push(q); } } parts.push(part); }
            const big = parts.filter((x) => x.length >= 4); if (big.length >= 2) cores = big; }
          if (!cores) continue;
          const own = new Map(); let front = []; cores.forEach((part, m) => { for (const p of part) { own.set(p, m); front.push(p); } });
          while (front.length) { const nxt = []; for (const p of front) { const m = own.get(p); for (const q of [p - 1, p + 1, p - n0, p + n0]) if (lab[q] === id && !own.has(q)) { own.set(q, m); nxt.push(q); } } front = nxt; }
          const subs = cores.map(() => []); for (const p of vox) { const m = own.get(p); if (m != null) subs[m].push(p); else subs[0].push(p); }
          comps[c0] = subs[0]; for (let m = 1; m < subs.length; m++) { const nid = comps.length + 1; for (const p of subs[m]) lab[p] = nid; comps.push(subs[m]); } }
        const newMots = [null];
        comps.forEach((vox, ci0) => {
          const id = ci0 + 1; let sx = 0, sy = 0, i0 = n0, i1 = 0, j0 = n1, j1 = 0; const tally = new Map();
          for (const p of vox) { const i = p % n0, j = (p / n0) | 0; sx += i; sy += j; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; tally.set(motPrev[p], (tally.get(motPrev[p]) || 0) + 1); }
          const cx = sx / vox.length, cy = sy / vox.length; let mi = 0, mc = -1; for (const [key, c] of tally) if (c > mc) { mc = c; mi = key; }
          const m0 = mots[mi] || mots[0], split = !m0.fresh && m0.area > 0 && vox.length < 0.7 * m0.area, m = { unsup: m0.unsup, cx, cy, area: vox.length, fresh: false };
          newMots.push(m); const mid = newMots.length - 1;
          if (split && vox.length < Math.max(mm(1) * mm(1), 0.04 * m0.area)) return;   // a crumb breaking off a large piece (a bit of bone or of the next tooth that hung on it) is not a root
          if (vox.length < 6) { for (const p of vox) if (!hull[p]) hull[p] = mid; return; }   // the last of a root's tip: it may only shrink
          // rays from its middle: how far the piece reaches (rp: the outer face of its outermost voxel), how far it reached in the
          // last three slices (rm: what it may win back), and the fall in grey near there
          const rp = new Float32Array(NRAY), rm = new Float32Array(NRAY), qp = new Int16Array(NRAY), rh = new Float32Array(NRAY), rf = new Float32Array(NRAY), seen = new Uint8Array(NRAY), faceR = new Uint8Array(NRAY), ext = Math.hypot(i1 - i0 + 1, j1 - j0 + 1) + 2; let sup = 0, strong = 0, blind = 0, brt = 0;
          for (let t = 0; t < NRAY; t++) { let last = 0; for (let tt = 0; tt <= ext; tt += 0.5) { const ii = Math.round(cx + tt * RCOS[t]), jj = Math.round(cy + tt * RSIN[t]); if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) break; if (lab[ii + n0 * jj] === id) last = tt; }
            rp[t] = Math.max(0.5, last); qp[t] = Math.max(2, Math.round(2 * rp[t])); let far = rp[t]; for (let tt = rp[t] + 0.5; tt <= rp[t] + 3; tt += 0.5) { const ii = Math.round(cx + tt * RCOS[t]), jj = Math.round(cy + tt * RSIN[t]); if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) break; const q = ii + n0 * jj; if (lab[q] === id) continue; if (lab[q] || age[q] > 2) break; far = tt; } rm[t] = far; }
          // the piece's history: its size when smallest, and whether it may still widen. A piece that has split off (a root, a cusp),
          // has narrowed by a tenth, or no longer stands free only ever narrows: what would widen it is bone it lies against, or the
          // tooth it bites on
          const Aprev = polyArea(rp), n4 = Math.max(1, Math.round(1 / hz)), n10 = Math.max(2, Math.round(2.5 / hz)); let par = 0, parArmed = false; for (const [key, c] of tally) if (key && mots[key] && c >= Math.max(6, 0.2 * vox.length)) { par++; if (mots[key].armed) parArmed = true; }
          if (m0.fresh && !Aeq) Aeq = Aprev;
          if (m0.fresh || split || par > 1) { m.a0 = m.amin = Aprev; m.armed = !m0.fresh && (split || parArmed); m.hist = []; m.over = 0; m.trail = [{ base: pbase, vox, A: Aprev }]; m.uh = []; }
          else { m.a0 = Math.max(m0.a0, Aprev); m.amin = Math.min(m0.amin, Aprev); m.armed = m0.armed || m.amin < 0.9 * m.a0; m.hist = Aprev <= m0.amin ? [] : m0.hist.concat([{ base: pbase, vox }]); m.over = m0.over; m.trail = m0.trail.concat([{ base: pbase, vox, A: Aprev }]).slice(-(n10 + 1)); m.uh = m0.uh; }
          outl[mid] = { cx, cy, rp };
          const ev = (t, q, out) => {               // the fall in grey at half-voxel q along ray t → 0…1 (1: a fifth of the way to soft tissue, or more); out: [inside level, darkest beyond, where]
            if (q < 2) return 0; let inn = -Infinity, mn = Infinity, mq = q + 1; for (let a = Math.max(0, q - 6); a < q; a++) if (prof[a] > inn) inn = prof[a]; for (let a = q + 1; a <= q + 6; a++) { const u = prof[a]; if (u !== u) return 0; if (u < mn) { mn = u; mq = a; } }
            if (inn > capIn[t]) inn = capIn[t]; if (!(inn >= T) || !(prof[q - 1] >= prof[q + 1])) return 0; if (out) { out[0] = inn; out[1] = mn; out[2] = mq; } return N_clamp((inn - mn) / (0.2 * C), 0, 1); };
          // (a fall in grey is measured from no higher than the tooth's own level there: from enamel down to dentine — its own or the next tooth's — is not an edge of the tooth)
          // (the side a leaning root is moving towards — by what its two sides agreed on in the slice before — is looked for further out)
          const lead = new Uint8Array(NRAY); if (!m0.fresh && !split) for (let t = 0; t < NRAY; t++) if ((m0.Dx || 0) * RCOS[t] + (m0.Dy || 0) * RSIN[t] > 0.15) lead[t] = 1;
          const profs = new Float32Array(NRAY * 64), tmp = [0, 0, 0], capIn = new Float32Array(NRAY); for (let t = 0; t < NRAY; t++) { const rr = Math.max(0, rp[t] - 1.5), d = Dloc(Math.round(cx + rr * RCOS[t]), Math.round(cy + rr * RSIN[t])); capIn[t] = (d === d ? d : D0) + 0.1 * C; }
          for (let t = 0; t < NRAY; t++) { const Q = Math.min(63, qp[t] + 14); for (let q = 0; q <= Q; q++) prof[q] = bil(cx + 0.5 * q * RCOS[t], cy + 0.5 * q * RSIN[t]); for (let q = Q + 1; q < 64; q++) prof[q] = NaN; profs.set(prof.subarray(0, 64), t * 64);
            for (let s = 0; s < NS; s++) { const o = s - OI, q = qp[t] + o; U[t * NS + s] = q < 2 || q > 56 || (m.armed && o > (lead[t] ? 3 : 1)) ? 2 : -ev(t, q) + 0.06 * Math.abs(o); } }
          let t0 = 0, bu = Infinity; for (let t = 0; t < NRAY; t++) for (let s2 = 0; s2 < NS; s2++) if (U[t * NS + s2] < bu) { bu = U[t * NS + s2]; t0 = t; }
          const path = closedChain(U, NRAY, NS, 3, 0.05, t0);
          for (let t = 0; t < NRAY; t++) { prof.set(profs.subarray(t * 64, t * 64 + 64)); const q = qp[t] + path[t] - OI, e = ev(t, q, tmp);
            if (e >= 0.5) { sup++; seen[t] = 1; const inn = tmp[0], mn = tmp[1], mq = tmp[2]; if (inn - mn >= 0.6 * C) { strong++; faceR[t] = 1; } let aft = mn; for (let a = mq; a <= Math.min(63, mq + 6); a++) if (prof[a] > aft) aft = prof[a]; const rho = N_clamp((aft - mn) / Math.max(1, inn - mn), 0, 1), L = inn - (0.5 + 0.43 * rho) * (inn - mn); let qe = q; for (let a = Math.max(1, q - 4); a <= mq; a++) if (prof[a] <= L) { qe = a - (L - prof[a]) / Math.max(1e-6, prof[a - 1] - prof[a]); break; } rf[t] = Math.max(0.5, qe / 2); }
            else { rf[t] = rp[t]; let kn = true; for (let a = qp[t] + 1; a <= Math.min(63, qp[t] + 6); a++) if (prof[a] !== prof[a]) { kn = false; break; } if (kn) blind++; }
            { let sm = 0, c = 0; for (let a = qp[t] + 4; a <= Math.min(63, qp[t] + 8); a++) { if (prof[a] !== prof[a]) { c = 0; break; } sm += prof[a]; c++; } if (c && sm / c >= capIn[t] - 0.2 * C) brt++; } }   // (2 to 4 voxels beyond: as bright as the tooth itself)
          m.mg = brt >= 0.1 * NRAY ? (m0.mg || 0) + 1 : Math.max(0, (m0.mg || 0) - 2);   // (slices running in which it lies against something as bright as itself along a tenth of its outline or more)
          if (sup < 0.2 * NRAY && blind >= 0.5 * NRAY) { m.unsup += hz; m.uh = m.uh.concat([{ base: pbase, vox }]); } else { m.unsup = 0; m.uh = []; }
          if (m.unsup > 3) { for (const g of m.uh) for (const p of g.vox) mask[g.base + p] = 0; return; }   // no edge to be seen for 3 mm: this piece ended where the edges did
          // how far the piece has moved sideways since the slice before, as far as its two sides agree (one edge out, the opposite edge
          // in by as much; or one edge in and nothing to be seen opposite: half of it). A root that leans is followed; an edge that
          // moves out on one side alone (bone widening beside a root) is not
          let Dx = 0, Dy = 0; { let sxx = 2, sxy = 0, syy = 2, bx = 0, by = 0; const H = NRAY >> 1, fl = (x) => Math.sign(x) * Math.max(0, Math.abs(x) - 0.15);
            for (let t = 0; t < H; t++) { const u = t + H; if (!seen[t] && !seen[u]) continue; const a = rf[t] - rp[t], b = rf[u] - rp[u]; let tau = 0;
              if (seen[t] && seen[u]) { if (a * b < 0) tau = Math.sign(a) * Math.max(0, Math.min(Math.abs(a), Math.abs(b)) - 0.15); } else if (seen[t]) { if (a < 0) tau = 0.5 * fl(a); } else if (b < 0) tau = -0.5 * fl(b);
              sxx += RCOS[t] * RCOS[t]; sxy += RCOS[t] * RSIN[t]; syy += RSIN[t] * RSIN[t]; bx += RCOS[t] * tau; by += RSIN[t] * tau; }
            const det = sxx * syy - sxy * sxy; Dx = (syy * bx - sxy * by) / det; Dy = (sxx * by - sxy * bx) / det; const dn = Math.hypot(Dx, Dy); if (dn > 0.8) { Dx *= 0.8 / dn; Dy *= 0.8 / dn; } } m.Dx = Dx; m.Dy = Dy;
          if (!m.armed && strong < 0.5 * NRAY && sup + blind >= 0.7 * NRAY) m.armed = true;   // (soft tissue or air round less than half of it: it is in the bone)
          // the outline: where an edge was seen, up to ¾ voxel beyond it (the voxels on the edge itself are judged by their grey). A
          // piece that only narrows wins back at most ¾ voxel a slice towards an edge it sees, and where it sees none stays where
          // it was, but for the shift its sides agree on
          for (let t = 0; t < NRAY; t++) { rh[t] = rf[t] + (seen[t] && seen[(t + 1) % NRAY] && seen[(t + NRAY - 1) % NRAY] ? 0.75 : 0); if (m.armed) { const rr = Math.max(rp[t], rm[t]), sh = Math.max(0, Dx * RCOS[t] + Dy * RSIN[t]), lm = (seen[t] && rf[t] - rr <= (lead[t] ? 3 : 1.5) ? rr + (lead[t] ? 1.5 : 0.75) : seen[t] ? rr : rp[t]) + sh; if (!seen[t]) rh[t] = rp[t] + sh; if (rh[t] > lm) rh[t] = lm; } }   // (an edge far outside it is not its own: the outer face of bone it lies against. Where none is seen, it moves on by the shift its sides agree on)
          if (P.debug) P.debug({ what: 'piece', k, dir, cx, cy, n: vox.length, Aprev, amin: m.amin, a0: m.a0, armed: m.armed, sup, strong, brt, mg: m.mg, Dx, Dy, unsup: m.unsup, split, par, Afree: polyArea(rf), Ah: polyArea(rh), rp, rf, rh, rm, seen, profs, path, qp });
          if (m.armed) {
            // a small piece (the tip of a cusp, of a root) that finds itself inside something wider, twice running, has run into the tooth it bites on (or into bone): it ended where it was smallest
            if (m.amin < mm(2) * mm(2) && polyArea(rf) > 1.6 * m.amin + 8) { if (++m.over >= 2) { for (const g of m.hist) for (const p of g.vox) mask[g.base + p] = 0; return; } } else m.over = 0;
            // and a piece that lies against something as bright as itself (a plate of bone) and has stopped
            // narrowing — for a millimetre if it is small, for 2½ mm if it is a third of the crown's size or less — is no longer
            // a root: a root narrows to its tip, the bone it lies against does not
            if (m.mg) { const L = m.trail.length, back = Aprev < mm(2.25) * mm(2.25) && L > n4 && m.mg > n4 ? n4 : Aprev < 0.35 * Aeq && L > n10 && m.mg > n10 ? n10 : 0;
              if (back && Aprev > 0.9 * m.trail[L - 1 - back].A) { for (const g of m.trail.slice(L - (back >> 1))) for (const p of g.vox) mask[g.base + p] = 0; return; } } }   // (the root itself narrowed inside what was followed, so its end is put midway)
          const R = Math.ceil(Math.max(...rh)) + 2, ic = Math.round(cx), jc = Math.round(cy);
          for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = ic + a, jj = jc + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const dx = ii - cx, dy = jj - cy, p = ii + n0 * jj; if (!hull[p] && Math.hypot(dx, dy) <= radiusAt(rh, dx, dy)) hull[p] = mid; }

          // an outline seen nearly all round, of a small piece: inside it, anything brighter than midway between soft tissue and the
          // threshold is the tooth (the wall of a root near its tip, too thin to read as bright as dentine); and see below
          if (m.armed && sup >= 0.8 * NRAY) { polys.push({ k, dir, cx, cy, r: rf.slice() });
            if (Aprev < mm(2.5) * mm(2.5)) for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = ic + a, jj = jc + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const dx = ii - cx, dy = jj - cy, p = ii + n0 * jj; if (allow[base + p] === 1 && I[base + p] >= Tlow && Math.hypot(dx, dy) <= radiusAt(rf, dx, dy) - 0.25) force[p] = 1; } }
          // and what the piece already had stays unless an edge was seen inside it, on the rays to either side of it (a root that stands
          // off to one side, beyond the gap between the roots, is not cut down to what the rays between happen to reach)
          for (const p of vox) { if (hull[p]) continue; const dx = (p % n0) - cx, dy = ((p / n0) | 0) - cy, d = Math.hypot(dx, dy); let a = Math.atan2(dy, dx) / (2 * Math.PI) * NRAY; if (a < 0) a += NRAY; const ta = Math.floor(a) % NRAY, tb = (ta + 1) % NRAY;
            if (!(seen[ta] && seen[tb] && d > Math.max(rh[ta], rh[tb]))) hull[p] = mid; }
        });
        // inside the outlines: what stays, what may be added (a ring at a time, twice, each new voxel with a fall in grey beyond it), holes of tooth tissue
        let count = 0; cur.fill(0); for (let p = 0; p < sl; p++) if (prev[p] && hull[p] && isCand(p % n0, (p / n0) | 0)) { cur[p] = 1; count++; }
        if (count) for (let ring2 = 0; ring2 < 2; ring2++) { const add = []; for (let p = 0; p < sl; p++) { if (cur[p] || !hull[p]) continue; const i = p % n0, j = (p / n0) | 0; let di = 0, dj = 0;
            if (i > 0 && cur[p - 1]) di = 1; else if (i < n0 - 1 && cur[p + 1]) di = -1; else if (j > 0 && cur[p - n0]) dj = 1; else if (j < n1 - 1 && cur[p + n0]) dj = -1; else continue;
            if (!isCand(i, j) || (I[base + p] > Dcap && inward(p, i, j))) continue; let supd = false; const dl = Dloc(i, j), lev = Math.min(I[base + p], (dl === dl ? dl : D0) + 0.1 * C) - 0.2 * C; for (let t = 1; t <= 3 && !supd; t++) { const u = val(i + t * di, j + t * dj); if (u <= lev) supd = true; }   // (a fall from the new voxel's own level: not a step from enamel to dentine, nor the region's edge)
            if (!supd && ((i > 0 && cur[p - 1]) + (i < n0 - 1 && cur[p + 1]) + (j > 0 && cur[p - n0]) + (j < n1 - 1 && cur[p + n0])) >= 3) supd = true;   // (a notch in the outline may fill)
            if (supd) add.push(p); } for (const p of add) { cur[p] = 1; count++; } }
        // holes of tooth tissue (the roof and the floor of the pulp chamber, which may stand as an island in the pulp): bright and
        // enclosed. Not an island as bright as enamel: that is a cusp of the opposing tooth biting into the hollow of this one
        if (count) { solid2(cur, n0, n1, sol); lab.fill(0);
          const fits = (p) => sol[p] && !cur[p] && hull[p] && isCand(p % n0, (p / n0) | 0);
          for (let p0 = 0; p0 < sl; p0++) { if (lab[p0] || !fits(p0)) continue; const reg = []; let ne = 0; lab[p0] = 1; st.push(p0);
            while (st.length) { const p = st.pop(), i = p % n0, j = (p / n0) | 0; reg.push(p); if (I[base + p] > Dcap) ne++; for (const [a, b] of N4) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const q = ii + n0 * jj; if (!cur[q] && !lab[q] && fits(q)) { lab[q] = 1; st.push(q); } } }
            if (ne < 0.4 * reg.length) for (const p of reg) { cur[p] = 1; count++; } } }
        for (let p = 0; p < sl; p++) if (force[p] && !cur[p]) { cur[p] = 1; count++; }
        if (P.debug) P.debug({ what: 'slice', k, dir, cur: cur.slice(), hull: hull.slice(), prev: prev.slice(), cand: Int8Array.from({ length: sl }, (_, p) => isCand(p % n0, (p / n0) | 0)), I: I.subarray(base, base + sl), n0, n1, comps: comps.length });
        if (!count) break;
        for (let p = 0; p < sl; p++) { if (cur[p]) { mask[base + p] = 1; motPrev[p] = hull[p]; } else motPrev[p] = 0; }
        for (let p = 0; p < sl; p++) age[p] = cur[p] ? 0 : age[p] < 255 ? age[p] + 1 : 255;
        prev = cur.slice(); mots = newMots; mots[0] = freshMot();
      }
    }
  };
  run(start, kEq, [1, -1]);
  // ── the biting surface: on the side that still has enamel some millimetres from the start, the crown narrows to the tips of
  //    its cusps; where it stops narrowing it has run on into the tooth it bites against, and is cut there ──
  let occ = 0; {
    const Eth = soft != null ? soft + 1.5 * (D0 - soft) : D0 + 0.45 * C, areaOf = (k) => { if (k < 0 || k >= n2) return [0, 0]; let a = 0, e = 0; const base = k * sl; for (let p = 0; p < sl; p++) if (mask[base + p]) { a++; if (I[base + p] > Eth) e++; } return [a, e]; };
    const sc = [1, -1].map((dir) => { let c = 0; for (let s = Math.round(0.5 / hz); s <= Math.round(5 / hz); s++) { const [a, e] = areaOf(kEq + dir * s); if (a && e >= 0.1 * a) c++; } return c; });
    if (sc[0] >= 1 / hz && sc[0] >= 2 * sc[1]) occ = 1; else if (sc[1] >= 1 / hz && sc[1] >= 2 * sc[0]) occ = -1;
    if (occ) { const A0 = areaOf(kEq)[0], n3 = Math.max(1, Math.round(0.75 / hz)); let cut = -1;
      for (let k = kEq + occ; k >= 0 && k < n2; k += occ) { const a = areaOf(k)[0]; if (!a) break; if (a >= 0.7 * A0) continue;
        if (a < Math.max(8, 0.04 * A0)) { cut = k; break; }   // (the last sliver of the highest cusp's tip — or of the tooth above, where they touch)
        if (areaOf(k + occ * n3)[0] > 0.85 * a) { let best = a; cut = k; for (let q = 1; q <= n3; q++) { const b = areaOf(k + occ * q)[0]; if (b && b < best) { best = b; cut = k + occ * q; } } break; } }
      if (P.debug) P.debug({ what: 'trim', occ, cut, kEq, A0, sc, areas: Array.from({ length: n2 }, (_, k) => areaOf(k)[0]) });
      if (cut >= 0) for (let k = cut + occ; k >= 0 && k < n2; k += occ) mask.fill(0, k * sl, (k + 1) * sl); } }
  // ── a root whose edge was seen nearly all round is solid inside that edge: its wall may be too thin near the tip to read as
  //    bright as dentine, and its canal is part of it. (On the biting side the same would fill the hollow between the cusps.) ──
  if (occ) for (const g of polys) { if (g.dir !== -occ || g.k === kEq) continue; const base = g.k * sl, R = Math.ceil(Math.max(...g.r)) + 1, ic = Math.round(g.cx), jc = Math.round(g.cy); let any = false;
    for (let b = -R; b <= R && !any; b++) for (let a = -R; a <= R && !any; a++) { const ii = ic + a, jj = jc + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const dx = ii - g.cx, dy = jj - g.cy; if (mask[base + ii + n0 * jj] && Math.hypot(dx, dy) <= radiusAt(g.r, dx, dy)) any = true; }
    if (!any) continue;   // (the piece was given up after all: bone it ran on into)
    for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = ic + a, jj = jc + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const dx = ii - g.cx, dy = jj - g.cy, p = ii + n0 * jj; if (allow[base + p] === 1 && Math.hypot(dx, dy) <= radiusAt(g.r, dx, dy) - 0.25) mask[base + p] = 1; } }
  // ── roots in the bone, redrawn. Where bone as bright as the root lies against it, a voxel's grey cannot say which of the two
  //    it is, and an outline kept voxel by voxel takes in wedges of bone and comes out with bumps and spikes on it. A root is
  //    a smooth thing that changes little from slice to slice: so from the level at which the tooth first stands in bone, each
  //    piece is drawn again as a smooth closed curve — a few harmonics round its middle — and followed down the root slice by
  //    slice. In each slice the root's edge is looked for afresh in the picture, near the curve of the slice before; the curve
  //    is fitted to the edges of that slice and of those just above and below. Where no edge shows, the curve keeps the root's
  //    shape. Below that level the tooth is what the curves hold. ──
  if (P.smoothRoots !== false) {
    const inPoly = (g, ii, jj, pad) => { const dx = ii - g.cx, dy = jj - g.cy; return Math.hypot(dx, dy) <= radiusAt(g.r, dx, dy) + pad; };
    // what the tooth holds in each slice, as it stands: its separate pieces (hollows in them filled — a root's canal, the ring
    // of a wide one), each with its middle, its outline along rays from there, and how much of that outline falls away to
    // soft tissue or air. (The pieces as they were followed will not do: a ring is followed as several lengths of wall.)
    const chains = [], S1 = new Uint8Array(sl), S3 = new Uint8Array(sl); let lbPrev = null, prev = [];
    const blobs = (k, dir) => { const base = k * sl, lb = new Int32Array(sl), list = [], st2 = []; for (let p = 0; p < sl; p++) S1[p] = mask[base + p]; solid2(S1, n0, n1, S3);
      for (let p0 = 0; p0 < sl; p0++) { if (!S3[p0] || lb[p0]) continue; const id = list.length + 1, vox = []; let sx = 0, sy = 0; lb[p0] = id; st2.push(p0);
        while (st2.length) { const p = st2.pop(), i = p % n0, j = (p / n0) | 0; vox.push(p); sx += i; sy += j; if (i > 0 && S3[p - 1] && !lb[p - 1]) { lb[p - 1] = id; st2.push(p - 1); } if (i < n0 - 1 && S3[p + 1] && !lb[p + 1]) { lb[p + 1] = id; st2.push(p + 1); } if (j > 0 && S3[p - n0] && !lb[p - n0]) { lb[p - n0] = id; st2.push(p - n0); } if (j < n1 - 1 && S3[p + n0] && !lb[p + n0]) { lb[p + n0] = id; st2.push(p + n0); } }
        list.push({ k, dir, id, cx: sx / vox.length, cy: sy / vox.length, n: vox.length, vox }); }
      for (const g of list) { if (g.n < 6) continue; const r = new Float32Array(NRAY), reach = 2 * Math.sqrt(g.n) + 4; let strong = 0;
        for (let t = 0; t < NRAY; t++) { let out = 0.5; for (let q = 0.5; q <= reach; q += 0.5) { const ii = Math.round(g.cx + q * RCOS[t]), jj = Math.round(g.cy + q * RSIN[t]); if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) break; if (lb[ii + n0 * jj] === g.id) out = q + 0.5; } r[t] = out;
          const at = (q) => { const ii = Math.round(g.cx + q * RCOS[t]), jj = Math.round(g.cy + q * RSIN[t]); return ii < 0 || jj < 0 || ii >= n0 || jj >= n1 ? NaN : I[base + ii + n0 * jj]; }, a1 = at(Math.max(0, out - 1.5)), a2 = at(Math.max(0, out - 2.5)), b1 = at(out + 1), b2 = at(out + 2), b3 = at(out + 3);
          if (Math.max(a1, a2) - Math.min(b1, b2, b3) >= 0.6 * C) strong++; }
        g.r = r; g.strong = strong; g.inBone = strong < 0.5 * NRAY; }
      return { lb, list: list.filter((g) => g.r) }; };
    // each piece joined to the one it came from in the slice before (the one it lies over most): a root from the furcation to
    // its tip. A piece that alone goes on from another is the same line; two or more that go on from one are parts it has
    // parted into, each a line of its own
    for (const dir of occ ? [-occ] : [1, -1]) { lbPrev = null; prev = []; let gap = 0; for (let k = kEq + dir; k >= 0 && k < n2; k += dir) { const { lb, list } = blobs(k, dir); if (!list.length) { if (++gap > 2) break; continue; } gap = 0;
        for (const g of list) { g.par = null; if (lbPrev) { const cnt = new Map(); for (const p of g.vox) { const id = lbPrev[p]; if (id) cnt.set(id, (cnt.get(id) || 0) + 1); } let bo = 0; for (const [id, c] of cnt) if (c > bo) { const q = prev.find((x) => x.id === id); if (q) { bo = c; g.par = q; } } } }
        for (const q of prev) { const kids = list.filter((g) => g.par === q); if (kids.length === 1) { kids[0].chain = q.chain; q.chain.push(kids[0]); } }
        for (const g of list) if (!g.chain) { g.chain = [g]; g.chain.parent = g.par; chains.push(g.chain); }
        lbPrev = lb; prev = list; } }
    // from the level at which a piece of some size first stands in bone for 1½ mm running (not for a slice or two: where two
    // roots part, each faces the other for a moment; and not a scrap), every piece on the root side is redrawn
    let Aeq = 0; for (let p = 0; p < sl; p++) if (mask[kEq * sl + p]) Aeq++;
    const nmm = Math.max(2, Math.round(1 / hz)), nrun = Math.max(3, Math.round(1.5 / hz)), rootSide = (ch) => !occ || ch[0].dir === -occ, level = { 1: Infinity, [-1]: Infinity };
    for (const ch of chains) { ch.a0 = -1; ch.kids = []; if (!rootSide(ch)) continue; const d = ch[0].dir; let run = ch.parent && ch.parent.run ? ch.parent.run : 0;   // (a run goes on from a piece into those it parts into)
      for (let a = 0; a < ch.length; a++) { const g = ch[a]; run = g.inBone && g.n >= 0.12 * Aeq ? run + 1 : 0; g.run = run; if (run >= nrun) level[d] = Math.min(level[d], Math.max(1, Math.abs(g.k - kEq) - (run - 1))); } }
    for (const ch of chains) { if (!rootSide(ch)) continue; ch.a0 = ch.findIndex((g) => Math.abs(g.k - kEq) >= level[ch[0].dir]); if (ch.parent) ch.parent.chain.kids.push(ch); }
    const solveN = (N, b, n) => { const A = Float64Array.from(N), x = Float64Array.from(b); for (let c = 0; c < n; c++) { let pv = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[pv * n + c])) pv = r; if (Math.abs(A[pv * n + c]) < 1e-12) return null; if (pv !== c) { for (let q = 0; q < n; q++) { const t = A[c * n + q]; A[c * n + q] = A[pv * n + q]; A[pv * n + q] = t; } const t = x[c]; x[c] = x[pv]; x[pv] = t; }
        for (let r = c + 1; r < n; r++) { const f = A[r * n + c] / A[c * n + c]; if (!f) continue; for (let q = c; q < n; q++) A[r * n + q] -= f * A[c * n + q]; x[r] -= f * x[c]; } }
      for (let c = n - 1; c >= 0; c--) { let v = x[c]; for (let q = c + 1; q < n; q++) v -= A[c * n + q] * x[q]; x[c] = v / A[c * n + c]; } return x; };
    // the grey at a point of a slice (between voxels; evened out with the slices next to it, where they lie close)
    const zsm = hz <= 0.35, samp = (k, x, y) => { if (!(x >= 0 && y >= 0 && x <= n0 - 1 && y <= n1 - 1)) return NaN; const i = Math.min(n0 - 2, x | 0), j = Math.min(n1 - 2, y | 0), fx = x - i, fy = y - j; let v = 0, w = 0;
      for (let d = zsm ? -1 : 0; d <= (zsm ? 1 : 0); d++) { const kk = k + d; if (kk < 0 || kk >= n2) continue; const q = kk * sl + i + n0 * j, wt = d ? 1 : 2; v += wt * ((I[q] * (1 - fx) + I[q + 1] * fx) * (1 - fy) + (I[q + n0] * (1 - fx) + I[q + n0 + 1] * fx) * fy); w += wt; } return v / w; };
    // the root's edge looked for afresh in the picture, along rays from a middle, near where a curve says it should be (no
    // further in or out of it than given): a fall from tooth to something darker, where it is steepest — the nearest such to
    // the curve, a stronger one a little further off counting for more. Where there is none: is it dark on either side of the
    // curve (then the root is not there, and its edge is as far in as it is bright), or bright on and on beyond it (open)?
    const gmin = 0.1 * C, gfull = 0.3 * C, stepZ = hz / h, inB = Math.max(1, 1.5 * stepZ), outB = Math.max(0.15, 0.2 * stepZ), G = new Float32Array(64);
    const measure = (k, cx, cy, Rp, inw, outw, Tb) => { const r = new Float32Array(NRAY).fill(-1), w = new Float32Array(NRAY), kind = new Uint8Array(NRAY), lev = [], base = k * sl;
      for (let t = 0; t < NRAY; t++) { const c = RCOS[t], s = RSIN[t], v = (q) => samp(k, cx + q * c, cy + q * s), wall = v(Math.max(0.4 * Rp[t], Rp[t] - mm(0.6))); if (wall === wall) lev.push(wall);
        let n = 0, blind = false; const q0 = Math.max(1, Rp[t] - inw) - 0.25; for (let q = q0; q <= Rp[t] + outw + 0.25 + 1e-6 && n < 64; q += 0.25, n++) { const ii = Math.round(cx + q * c), jj = Math.round(cy + q * s); if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1 || allow[base + ii + n0 * jj] === 0) { blind = true; break; } const a = v(q - 1), b = v(q + 1); if (!(a === a && b === b)) { blind = true; break; } G[n] = a - b; }
        let best = -1, bs = 0, bg = 0; for (let i = 1; i < n - 1; i++) { const g = G[i]; if (g < gmin || g < G[i - 1] || g < G[i + 1]) continue; const den = G[i - 1] - 2 * g + G[i + 1], q = q0 + 0.25 * (i + (den < 0 ? 0.5 * (G[i - 1] - G[i + 1]) / den : 0)); if (Math.max(v(Math.max(0, q - 2)), v(Math.max(0, q - 1.25))) < Tb) continue; const sc = Math.min(g, gfull) * (1 - 0.35 * Math.min(2, Math.abs(q - Rp[t]))); if (sc > bs) { bs = sc; bg = g; best = q; } }
        // (the fall found, the edge itself is put where the grey passes the threshold on it — as everywhere else on the tooth.
        //  Blurred together with the dark ligament the fall is steepest a little inside the root's face. Where it does not come
        //  down to the threshold — bone as bright beyond: at the darkest point of the thin line between, if one shows)
        if (best >= 0) { const v0 = v(best); let q = best, hit = false; if (v0 >= T) { while (q < best + 1.5 && v(q + 0.125) >= T) q += 0.125; if (q < best + 1.5) { const a = v(q), b = v(q + 0.125); q += 0.125 * (a - T) / Math.max(1e-6, a - b); hit = true; } } else { while (q > best - 1 && v(q - 0.125) < T) q -= 0.125; if (q > best - 1) { const a = v(q - 0.125), b = v(q); q -= 0.125 * (T - b) / Math.max(1e-6, a - b); hit = true; } }
          if (hit) best = q; else if (v0 >= T) { let qm = best, vm = v0; for (let x = best + 0.25; x <= best + 2.5; x += 0.25) { const y = v(x); if (!(y === y)) break; if (y < vm) { vm = y; qm = x; } } let back = vm; for (let x = qm + 0.25; x <= qm + 2; x += 0.25) { const y = v(x); if (y > back) back = y; } if (qm > best && back - vm >= 0.4 * (v(best - 1) - vm)) best = qm - 0.25; }
          r[t] = best; w[t] = Math.max(0.3, Math.min(1, bg / gfull)); kind[t] = 1; continue; } if (blind) continue;
        const qi = Rp[t] - 1, vin = v(Math.max(0.5, qi));
        if (qi >= 0.5 && vin < Tb && v(Rp[t] + 1) < Tb && v(Rp[t] + 2) < Tb) { let q = qi; const lim = Math.max(0.5, Rp[t] - 2 * inw - 1); while (q > lim && !(v(q) >= Tb)) q -= 0.25; r[t] = Math.max(0.5, q + 0.5); w[t] = 0.5; kind[t] = 2; }
        else if (vin >= Tb && v(Rp[t] + mm(0.75)) >= Tb && v(Rp[t] + mm(1.5)) >= Tb) kind[t] = 3; }
      let open = 0, opp = 0; const sp = Math.round(NRAY / 12); for (let t = 0; t < NRAY; t++) { if (kind[t] !== 3) continue; open++; for (let d = -sp; d <= sp; d++) if (kind[(t + NRAY / 2 + d + NRAY) % NRAY] === 3) { opp++; break; } }
      lev.sort((a, b) => a - b); return { r, w, kind, open, opp, inside: lev.length ? lev[lev.length >> 1] : -Infinity }; };
    const inCurve = (c, x, y, pad) => { const dx = x - c.cx, dy = y - c.cy; return Math.hypot(dx, dy) <= radiusAt(c.R, dx, dy) + pad; };
    const middle = (c) => { let A = 0, sx = 0, sy = 0; for (let t = 0; t < NRAY; t++) { const u = (t + 1) % NRAY, x1 = c.R[t] * RCOS[t], y1 = c.R[t] * RSIN[t], x2 = c.R[u] * RCOS[u], y2 = c.R[u] * RSIN[u], a = x1 * y2 - x2 * y1; A += a; sx += a * (x1 + x2); sy += a * (y1 + y2); } return A > 1e-9 ? [c.cx + sx / (3 * A), c.cy + sy / (3 * A)] : [c.cx, c.cy]; };
    const about = (c, nx, ny) => { if (!inCurve(c, nx, ny, 0)) return null; const R = new Float32Array(NRAY); for (let t = 0; t < NRAY; t++) { let lo = 0, hi = 0.5; while (hi < 400 && inCurve(c, nx + hi * RCOS[t], ny + hi * RSIN[t], 0)) { lo = hi; hi += 0.5; } for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; if (inCurve(c, nx + m * RCOS[t], ny + m * RSIN[t], 0)) lo = m; else hi = m; } R[t] = Math.max(0.5, lo); } return { cx: nx, cy: ny, R }; };
    // (how much of the smallest outline without hollows that goes round an outline the outline itself fills: 1 for an oval, less for one with a waist)
    const solidity = (R) => { const P = Array.from(R, (r, t) => [r * RCOS[t], r * RSIN[t]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), H = []; for (const p of P) { while (H.length >= 2 && cr(H[H.length - 2], H[H.length - 1], p) <= 0) H.pop(); H.push(p); } const lo = H.length + 1; for (let i = P.length - 2; i >= 0; i--) { const p = P[i]; while (H.length >= lo && cr(H[H.length - 2], H[H.length - 1], p) <= 0) H.pop(); H.push(p); }
      let A = 0; for (let i = 0; i < H.length - 1; i++) A += H[i][0] * H[i + 1][1] - H[i + 1][0] * H[i][1]; return polyArea(R) / Math.max(1e-9, Math.abs(A) / 2); };
    const clipped = (g, pc, pad) => inCurve(pc, g.cx, g.cy, 0) ? Float32Array.from(g.r, (r, t) => { let q = r; while (q > 0.5 && !inCurve(pc, g.cx + q * RCOS[t], g.cy + q * RSIN[t], pad)) q -= 0.25; return q; }) : null;
    const fits = [], PHI = Float64Array.from({ length: NRAY }, (_, t) => 2 * Math.PI * t / NRAY);
    // follow(ch) — one line of pieces, redrawn from the level on; follow([], { k, dir, cur }) — a line that starts from a curve
    // alone (one of two roots a curve has come to hold: see below)
    const follow = (ch, start) => { const L = ch.length, a0 = start ? 0 : ch.a0, dir = start ? start.dir : ch[0].dir; if (a0 < 0) return;
      // (a piece that begins below the level is a root that parted from the piece before it — not one that came from nothing or
      //  from a piece given up; nor one that lies, for the most part, outside the curve of a root that itself goes on: that is
      //  bone the root ran on into)
      const par = start ? null : ch.parent, kill = (from) => { for (let a = from; a < L; a++) ch[a].dead = true; }; if (!start && (ch.dropped || (par && par.dead) || (!par && a0 === 0 && Math.abs(ch[0].k - kEq) > 1))) { kill(0); return; }
      if (!start && a0 === 0 && par && par.fit && !par.raw && par.chain[par.chain.length - 1] !== par) { const R = clipped(ch[0], { cx: par.sx, cy: par.sy, R: par.fit }, 0.5); if (!R || polyArea(R) < 0.6 * polyArea(ch[0].r)) { kill(0); return; } }
      const med = (start ? polyArea(start.cur.R) : ch.map((g) => g.n).sort((a, b) => a - b)[L >> 1]) * h * h, r0s = Array.from(start ? start.cur.R : ch[a0].r).sort((a, b) => a - b), long = r0s[Math.floor(0.9 * NRAY)] / Math.max(0.5, r0s[Math.floor(0.1 * NRAY)]);   // (a long outline — a ribbon of a root — takes more waves to draw)
      const M = (med >= 40 ? 6 : med >= 15 ? 5 : med >= 8 ? 4 : med >= 3 ? 3 : 2) + (med >= 8 && long > 2 ? 2 : med >= 8 && long > 1.5 ? 1 : 0), Pn = 2 * M + 1, B = new Float64Array(Pn), basis = (phi) => { B[0] = 1; for (let m = 1; m <= M; m++) { B[2 * m - 1] = Math.cos(m * phi); B[2 * m] = Math.sin(m * phi); } };
      const curveOf = (coef) => { const R = new Float32Array(NRAY); for (let t = 0; t < NRAY; t++) { basis(PHI[t]); let rr = 0; for (let i = 0; i < Pn; i++) rr += coef[i] * B[i]; R[t] = Math.max(0.5, rr); } return R; };
      const add = (s, phi, rho, w) => { basis(phi); for (let i = 0; i < Pn; i++) { s.b[i] += w * B[i] * rho; for (let j = 0; j < Pn; j++) s.N[i * Pn + j] += w * B[i] * B[j]; } }, blank = (k, cx, cy) => ({ k, cx, cy, N: new Float64Array(Pn * Pn), b: new Float64Array(Pn), sup: 0 });
      // (where no edge shows, the curve as it was, lightly; and a ray counts by the length of outline it stands for — the longer the further out)
      const edges = (s, ms, Rk, rho) => { let mr = 0; for (let t = 0; t < NRAY; t++) mr += Rk[t] / NRAY; for (let t = 0; t < NRAY; t++) { const real = ms.kind[t] === 1 || ms.kind[t] === 2; if (ms.kind[t] === 1) s.sup++; add(s, PHI[t], real ? ms.r[t] : Rk[t] * rho, (real ? ms.w[t] : 0.2) * Math.max(0.5, Math.min(3, Rk[t] / mr))); } return s; };
      // one slice's edges, with those of the slices next to it (the nearer the more): the smooth curve that fits them, with no
      // more wave in it than they call for
      const solve = (N, b) => { for (let m = 1; m <= M; m++) { N[(2 * m - 1) * Pn + 2 * m - 1] += 0.5 * m * m; N[2 * m * Pn + 2 * m] += 0.5 * m * m; } N[0] += 1e-6; const c = solveN(N, b, Pn); return c ? curveOf(c) : null; };
      const st = [], sg = Math.max(1, 0.6 / hz), win = Math.ceil(2.5 * sg), pooled = (a, lo, hi) => { const N = new Float64Array(Pn * Pn), b = new Float64Array(Pn); let any = false; for (let c = Math.max(0, lo); c <= hi; c++) { const q = st[c]; if (!q) continue; any = true; const gw = Math.exp(-0.5 * ((c - a) / sg) ** 2); for (let i = 0; i < Pn * Pn; i++) N[i] += gw * q.N[i]; for (let i = 0; i < Pn; i++) b[i] += gw * q.b[i]; } return any ? solve(N, b) : null; };
      // above the level the pieces stand as they were drawn: their edges, round a middle evened out along the tooth
      for (let a = Math.max(0, a0 - win - 1); a < a0; a++) { const g = ch[a]; let sx = 0, sy = 0, c = 0; for (let q = Math.max(0, a - 2); q <= Math.min(a0 - 1, a + 2); q++) { sx += ch[q].cx; sy += ch[q].cy; c++; } const s = blank(g.k, sx / c, sy / c);
        for (let t = 0; t < NRAY; t++) { const x = g.cx + g.r[t] * RCOS[t] - s.cx, y = g.cy + g.r[t] * RSIN[t] - s.cy; add(s, Math.atan2(y, x), Math.hypot(x, y), 1); } st[a] = s; }
      const wallOf = (k, c) => { const lv = []; for (let t = 0; t < NRAY; t++) { const q = Math.max(0.4 * c.R[t], c.R[t] - mm(0.6)), v = samp(k, c.cx + q * RCOS[t], c.cy + q * RSIN[t]); if (v === v) lv.push(v); } lv.sort((x, y) => x - y); return lv.length ? lv[lv.length >> 1] : D0; };
      // the curve to start from: that of the slices just above — or, for a piece that begins below the level, its own first
      // outline, smoothed. Either is then settled onto the edges of the first slice (in or out: it was drawn voxel by voxel;
      // and one half of a curve that held two roots may have a way to go)
      const kAt = (a) => start ? start.k + dir * a : a < L ? ch[a].k : ch[L - 1].k + dir * (a - L + 1); let cur = start ? start.cur : null; if (a0 > 0) { const R = pooled(a0 - 1, a0 - 1 - win, a0 - 1); if (R) cur = { cx: st[a0 - 1].cx, cy: st[a0 - 1].cy, R }; }
      if (!cur) { const g = ch[a0], s = blank(g.k, g.cx, g.cy); for (let t = 0; t < NRAY; t++) add(s, PHI[t], g.r[t], 1); const R = solve(s.N, s.b); cur = { cx: g.cx, cy: g.cy, R: R ? R.map((r, t) => Math.min(r, g.r[t] + 0.5)) : Float32Array.from(g.r) }; }
      let Dref = wallOf(kAt(a0), cur), Tb = T + 0.5 * Math.max(0, Dref - T);   // (as bright as tooth: half-way from the threshold to the root's own dentine, as it has been over the last millimetre)
      // (a piece such a curve cannot be made to fit is left as it was drawn, with only single-voxel spikes and nicks smoothed away)
      const asDrawn = () => { for (let a = a0; a < L; a++) { const g = ch[a]; fits.push({ k: g.k, sx: g.cx, sy: g.cy, fit: g.r, vox: g.vox, raw: true }); Object.assign(g, { sx: g.cx, sy: g.cy, fit: g.r, raw: true }); } ch.raw = true; };
      let was = new Uint8Array(NRAY);
      { const R0 = cur.R, more = start ? 4 : 1.5; for (let it = 0; it < (start ? 4 : 2); it++) { const ms = measure(kAt(a0), cur.cx, cur.cy, cur.R, 1.5, 1.5, Tb), s = edges(blank(kAt(a0), cur.cx, cur.cy), ms, cur.R, 1), R = solve(s.N, s.b); if (!R) break; was = Uint8Array.from(ms.kind, (x, t) => x === 1 && Math.abs(ms.r[t] - R[t]) <= 0.75 ? 1 : 0); cur = { cx: cur.cx, cy: cur.cy, R: R.map((r, t) => Math.max(0.5, Math.min(R0[t] + more, Math.max(R0[t] - 2.5, r)))) }; }
        const m = middle(cur); cur = about(cur, m[0], m[1]) || cur; Dref = wallOf(kAt(a0), cur); Tb = T + 0.5 * Math.max(0, Dref - T); }
      // (a curve drawn round one middle cannot hold a piece with a deep waist — two roots not yet parted: such a piece is left
      //  as it was drawn)
      if (!start) { const g = ch[a0]; let inn = 0; for (let t = 0; t < NRAY; t++) for (const f of [0.5, 0.9]) if (inCurve(cur, g.cx + f * g.r[t] * RCOS[t], g.cy + f * g.r[t] * RSIN[t], 0.5)) inn++; const q = Array.from(g.r).sort((x, y) => x - y), waist = q[Math.floor(0.9 * NRAY)] / Math.max(0.5, q[Math.floor(0.1 * NRAY)]); if (P.debug) P.debug({ what: 'cover', k: g.k, n: g.n, inn: inn / (2 * NRAY), M, A0: polyArea(g.r), A1: polyArea(cur.R), waist, sol0: solidity(g.r), sol1: solidity(cur.R) }); if (waist > 4 || solidity(cur.R) < 0.915) { asDrawn(); return; } }
      // down the root, slice by slice: the curve of the slice before, moved on as the root has been moving, says where this
      // slice's edge is to be looked for; where none shows, the root is taken to keep its shape (narrowing as it does where
      // its edge does show); and it may widen only little by little. The root ends where its own edge has shown round less
      // than a fifth of it for ¾ mm, or where what the curve holds is no longer as bright as tooth, or is next to nothing — or
      // where the curve lies open, on two opposite sides, onto more of the same brightness (a plate of bone the root has run
      // into) — or where, long since narrowed to a third, it has stopped narrowing (bone it has run on into)
      // (a tip with its edge, or darkness, nearly all round it need only be as bright as the threshold)
      const endKids = start ? [] : ch.kids.filter((q) => q.parent === ch[L - 1]), A0c = polyArea(cur.R), hist = [], areas = [], env = Float32Array.from(cur.R), fromLevel = !start && !(a0 === 0 && par && par.fit && !par.raw); let thin = false, vx = 0, vy = 0, lastOk = a0 - 1, split = false, cutAt = -1, waisted = 0, lobes = null;
      if (a0 >= 3) { vx = (st[a0 - 1].cx - st[a0 - 3].cx) / 2; vy = (st[a0 - 1].cy - st[a0 - 3].cy) / 2; }
      for (let a = a0; ; a++) { const k = kAt(a); if (k < 0 || k >= n2) break; const vn = Math.hypot(vx, vy), vm = 1.25 * stepZ; if (vn > vm) { vx *= vm / vn; vy *= vm / vn; }
        // (where the piece was drawn as parting into others: a root does part so, into two
        //  or more parts of some size that between them hold half and more of what it held (or a third, where the middle of
        //  the curve is by now not tooth at all) — they take over; a few scraps of bone it ran on into do not, and the root is
        //  followed on as it is)
        if (a === L && endKids.length) { let ak = 0, big = 0; const Ac = polyArea(cur.R); for (const q of endKids) { const R = clipped(q[0], cur, 1), A = R ? polyArea(R) : 0; q.share = A / Ac; ak += A; if (A >= 0.12 * Ac) big++; }
          if (P.debug) P.debug({ what: 'split', k, Ac: Ac * h * h, kids: endKids.map((q) => ({ n: q[0].n * h * h, share: q.share, cx: q[0].cx, cy: q[0].cy })), cur: { cx: cur.cx, cy: cur.cy } });
          const mid = []; for (let t = 0; t < NRAY; t++) { const v = samp(k, cur.cx + 0.2 * cur.R[t] * RCOS[t], cur.cy + 0.2 * cur.R[t] * RSIN[t]); if (v === v) mid.push(v); } mid.sort((x, y) => x - y); const hollow = mid.length > 0 && mid[mid.length >> 1] < Tb;
          if ((big >= 2 && ak >= 0.5 * Ac) || (hollow && ak >= 0.3 * Ac)) { for (const q of endKids) if (q.share < (hollow ? 0.05 : 0.12)) q.dropped = true; split = true; cutAt = L - 1; break; } for (const q of endKids) q.dropped = true; }
        const px = cur.cx + vx, py = cur.cy + vy, Rp = cur.R, ms = measure(k, px, py, Rp, inB, 1, Tb), rat = []; for (let t = 0; t < NRAY; t++) if (ms.kind[t] === 1) rat.push(ms.r[t] / Rp[t]); rat.sort((x, y) => x - y);
        const s = edges(blank(k, px, py), ms, Rp, rat.length ? Math.max(0.85, Math.min(1.02, rat[rat.length >> 1])) : 1); st[a] = s; let dk = 0; for (let t = 0; t < NRAY; t++) if (ms.kind[t] === 2) dk++;
        // (the curve may move in or out only so far in a slice — but, where the edge showed in the slice before as well, out as far
        //  as the edge, and never more than half a voxel inside it: left to its smoothness alone the curve would wear the ends off
        //  a long root, slice by slice. An edge that shows where none did before — none that the curve lay on — may be bone come
        //  up against the root; and no edge takes the curve out past where the root has lately been: a root does not widen so)
        const R = pooled(a, a - win, a) || Float32Array.from(Rp); for (let t = 0; t < NRAY; t++) { const e = ms.kind[t] === 1 && (was[t] || was[(t + 1) % NRAY] || was[(t + NRAY - 1) % NRAY]) ? ms.r[t] : -1, hi = Math.max(Rp[t] + outB, Math.min(e + 0.25, env[t] + outB)), lo = Math.min(hi, Math.max(0.5, Rp[t] - inB - 0.5, e - 0.5)); R[t] = Math.max(lo, Math.min(hi, R[t])); env[t] = Math.max(R[t], env[t] - 0.15); }
        s.held = Uint8Array.from(ms.kind, (x, t) => x === 1 && (was[t] || was[(t + 1) % NRAY] || was[(t + NRAY - 1) % NRAY]) ? 1 : 0); was = Uint8Array.from(ms.kind, (x, t) => x === 1 && Math.abs(ms.r[t] - R[t]) <= 0.75 ? 1 : 0); const A = polyArea(R); areas[a] = A; Object.assign(s, { R, inside: ms.inside, Tb, open: ms.open, opp: ms.opp });
        // (the curve itself come to hold two roots — pinched to a deep waist, with no tooth across the waist, two slices running:
        //  from here on two lines, one round each. So too where the pieces were not followed as parting, or not followed at all)
        { let t1 = 0; for (let t = 1; t < NRAY; t++) if (R[t] < R[t1]) t1 = t; let t2 = -1; for (let t = 0; t < NRAY; t++) { const d = Math.min((t - t1 + NRAY) % NRAY, (t1 - t + NRAY) % NRAY); if (d >= NRAY / 4 && (t2 < 0 || R[t] < R[t2])) t2 = t; }
          const ta = Math.min(t1, t2), tb = Math.max(t1, t2); let mA = 0, mB = 0; for (let t = 0; t < NRAY; t++) { if (t > ta && t < tb) mA = Math.max(mA, R[t]); else if (t !== ta && t !== tb) mB = Math.max(mB, R[t]); } let two = null;
          if (Math.max(R[t1], R[t2]) < 0.45 * Math.min(mA, mB) && Math.min(mA, mB) >= mm(1)) { const x1 = px + R[ta] * RCOS[ta], y1 = py + R[ta] * RSIN[ta], x2 = px + R[tb] * RCOS[tb], y2 = py + R[tb] * RSIN[tb]; let dark = 0, nn = 0; for (let f = 0.15; f <= 0.851; f += 0.1) { const v = samp(k, x1 + f * (x2 - x1), y1 + f * (y2 - y1)); if (v === v) { nn++; if (v < Tb) dark++; } } if (nn && dark >= 0.6 * nn) two = { ta, tb, x1, y1, x2, y2 }; }
          waisted = two ? waisted + 1 : 0;
          if (two && waisted >= 2 && a > a0) { const c = { cx: px, cy: py, R }, side = (x, y) => (two.x2 - two.x1) * (y - two.y1) - (two.y2 - two.y1) * (x - two.x1), made = [];
            for (const sec of [(t) => t > two.ta && t < two.tb, (t) => t < two.ta || t > two.tb]) { let sx = 0, sy = 0, cn = 0; for (let t = 0; t < NRAY; t++) if (sec(t)) { sx += px + 0.6 * R[t] * RCOS[t]; sy += py + 0.6 * R[t] * RSIN[t]; cn++; } if (!cn) continue; const mx = sx / cn, my = sy / cn, sg0 = Math.sign(side(mx, my)), inLobe = (x, y) => inCurve(c, x, y, 0) && sg0 * side(x, y) >= 0; if (!sg0 || !inLobe(mx, my)) continue;
              const Rl = new Float32Array(NRAY); for (let t = 0; t < NRAY; t++) { let lo = 0, hi = 0.5; while (hi < 400 && inLobe(mx + hi * RCOS[t], my + hi * RSIN[t])) { lo = hi; hi += 0.5; } for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; if (inLobe(mx + m * RCOS[t], my + m * RSIN[t])) lo = m; else hi = m; } Rl[t] = Math.max(0.5, lo); } if (polyArea(Rl) >= mm(1.2) * mm(1.2)) made.push({ cx: mx, cy: my, R: Rl }); }
            if (made.length === 2) { lobes = made; split = true; cutAt = a - 1; st.length = a; if (P.debug) P.debug({ what: 'two', k, a }); break; } } }
        const stall = a - nmm >= a0 && A < 0.3 * A0c && A > 0.95 * areas[a - nmm]; if (stall) lastOk = Math.min(lastOk, a - nmm);
        const plate = ms.opp >= NRAY / 9 && (A < 0.7 * A0c || !fromLevel), dim = !(ms.inside >= Tb || (ms.inside >= T && s.sup + dk >= 0.8 * NRAY)); if (a === lastOk + 1) thin = dim && !plate && !stall;   // (how it first gave out)
        if (!stall && s.sup >= 0.2 * NRAY && !dim && !plate && A >= mm(0.6) * mm(0.6)) { lastOk = a; hist.push(ms.inside); if (hist.length > nmm) hist.shift(); Dref = hist.slice().sort((x, y) => x - y)[hist.length >> 1]; Tb = T + 0.5 * Math.max(0, Dref - T); } else if ((a - lastOk) * hz > 0.75) break;
        if (P.debug) { let res = 0, nr = 0, big = 0; for (let t = 0; t < NRAY; t++) if (ms.kind[t] === 1) { const d = Math.abs(ms.r[t] - R[t]); res += d * d; nr++; if (d > 1.5) big++; } P.debug({ what: 'step', k, a, A: A * h * h, sup: s.sup, rms: Math.sqrt(res / Math.max(1, nr)), big, open: ms.open, shr: ms.kind.filter((x) => x === 2).length, inside: ms.inside, Tb }); }
        const c = { cx: px, cy: py, R }, [mx, my] = middle(c), nc = about(c, mx, my) || c; vx = 0.5 * vx + 0.5 * (nc.cx - cur.cx); vy = 0.5 * vy + 0.5 * (nc.cy - cur.cy); cur = nc; }
      // (a piece of some length on which no curve would hold at all is left as it was drawn)
      if (lastOk < a0 && !split) { if (L - a0 >= 1.5 * nmm && fromLevel) asDrawn(); else kill(a0); return; }   // (… unless it parted from a root already redrawn: then it is no root)
      const end = split ? cutAt : Math.min(st.length - 1, lastOk + Math.round(0.25 / hz));
      // (and one that was drawn going on for 2 mm and more past where the curve gave out — still half the size it began at, the
      //  curve by then holding less than half of it — the curve has not followed: it too is left as drawn)
      if (!split && fromLevel && end < L - 1 - 2 * nmm && areas[end] < 0.5 * ch[end].n && ch[end].n >= 0.5 * ch[a0].n) { asDrawn(); return; }
      // (a tip the curve gave out on — too thin by then to show as bright as tooth — but along which something small was drawn
      //  on for a little: the tip is carried on along that, tapering)
      let tail = end; if (!split && thin && end < L - 1 && (L - 1 - end) * hz <= 2.2 && areas[end] <= mm(2) * mm(2)) { let fine = true; for (let a = end + 1; fine && a < L; a++) if (ch[a].n > Math.max(2 * areas[end], 1.5 * mm(2) * mm(2))) fine = false; if (fine) tail = L - 1; }
      // the curves themselves: each slice's edge looked for once more, now near the curve that the slices above and below it
      // agree on, and the curve fitted again
      const again = []; for (let a = a0; a <= end; a++) { const s = st[a], Rc = pooled(a, a - win, Math.min(end, a + win)) || s.R, ms = measure(s.k, s.cx, s.cy, Rc, 1, 0.5, s.Tb); again[a] = Object.assign(edges(blank(s.k, s.cx, s.cy), ms, Rc, 1), { R: s.R, sup: s.sup, inside: s.inside, open: s.open, opp: s.opp, ms, held: s.held }); }
      for (let a = a0; a <= end; a++) st[a] = again[a];
      for (let a = a0; a <= end; a++) { const s = st[a], R = pooled(a, a - win, Math.min(end, a + win)) || s.R; for (let t = 0; t < NRAY; t++) R[t] = Math.max(Math.min(R[t], s.R[t] + 0.75), s.ms.kind[t] === 1 && s.held[t] ? Math.min(s.ms.r[t] - 0.5, s.R[t] + 0.75) : 0.5); const f = { k: s.k, sx: s.cx, sy: s.cy, fit: R, sup: s.sup, inside: s.inside, open: s.open, opp: s.opp }; fits.push(f); if (a < L) Object.assign(ch[a], f); }
      for (let a = end + 1; a <= tail; a++) { const g = ch[a], sc = Math.min(1, Math.sqrt(areas[end] * (1 - 0.7 * (a - end) / (tail - end + 1)) / Math.max(1e-6, polyArea(g.r)))), f = { k: g.k, sx: g.cx, sy: g.cy, fit: Float32Array.from(g.r, (r, t) => Math.max(0.5, sc * (g.r[(t + NRAY - 1) % NRAY] + 2 * r + g.r[(t + 1) % NRAY]) / 4)), raw: true }; fits.push(f); Object.assign(g, f); }
      kill(tail + 1); ch.end = end; if (lobes) for (const c of lobes) follow([], { k: kAt(end + 1), dir, cur: c });
    };
    for (const ch of chains) follow(ch);
    if (P.debug) P.debug({ what: 'chains', level, chains: chains.map((ch) => ({ dir: ch[0].dir, k0: ch[0].k, a0: ch.a0, end: ch.end, raw: !!ch.raw, recs: ch.map((g) => ({ k: g.k, cx: g.cx, cy: g.cy, n: g.n, strong: g.strong, inBone: g.inBone, sup: g.sup, inside: g.inside, fit: !!g.fit, dead: !!g.dead, r: Array.from(g.r) })) })), fits: fits.map((f) => ({ k: f.k, sx: f.sx, sy: f.sy, sup: f.sup, inside: f.inside, open: f.open, opp: f.opp, area: polyArea(f.fit) * h * h, R: Array.from(f.fit) })) });
    // below the level the tooth is what those curves hold, and nothing else
    for (const dir of [1, -1]) if (level[dir] < Infinity) for (let k = kEq + dir * level[dir]; k >= 0 && k < n2; k += dir) mask.fill(0, k * sl, (k + 1) * sl);
    for (const g of fits) { const base = g.k * sl, R = Math.ceil(Math.max(...g.fit)) + 1, ic = Math.round(g.sx), jc = Math.round(g.sy);
      if (g.vox) { S1.fill(0); for (const p of g.vox) S1[p] = 1; for (const p of g.vox) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const i = p % n0 + a, j = ((p / n0) | 0) + b; if (i < 1 || j < 1 || i >= n0 - 1 || j >= n1 - 1) continue; const q = i + n0 * j; if (mask[base + q] || allow[base + q] !== 1) continue; let c = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) c += S1[q + u + n0 * v]; if (c >= 5) mask[base + q] = 1; } continue; }
      for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = ic + a, jj = jc + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const dx = ii - g.sx, dy = jj - g.sy, p = ii + n0 * jj; if (allow[base + p] === 1 && Math.hypot(dx, dy) <= radiusAt(g.fit, dx, dy)) mask[base + p] = 1; } }
  }
  // further points that are tooth (a root the outline lost): a small start round each, followed both ways and added
  for (const q of P.more || []) {
    if (q[2] < 0 || q[2] >= n2 || mask[q[0] + n0 * q[1] + sl * q[2]]) continue; const base = q[2] * sl, R = Math.ceil(mm(1.25)), s2 = new Uint8Array(sl), ref = I[base + q[0] + n0 * q[1]];
    for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const ii = q[0] + a, jj = q[1] + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1 || a * a + b * b > R * R) continue; const p = ii + n0 * jj; if (allow[base + p] === 1 && I[base + p] >= Math.max(T, Math.min(ref, D0) - 0.2 * C)) s2[p] = 1; }
    if (s2[q[0] + n0 * q[1]]) run(s2, q[2], [1, -1]);
  }
  return { mask, kEq, cEq: [eq.cx, eq.cy], D0, E0, Dcap, C, dark, soft, occ };
}
const N_clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/**
 * cavities(mask, inRegion, nx, ny, nz) → Uint8Array: the dark spaces shut inside the mask — not reachable from the edge of the box
 * (or from outside the region) without crossing it. Also those reached only through a passage one voxel narrow, such as a root
 * canal opening at the apex: the dark space is first thinned by a voxel, so such passages close; what is shut in is then grown
 * back by the voxel it lost.
 */
function cavities(mask, inR, nx, ny, nz) {
  const n = nx * ny * nz, nb = N6(nx, ny), atEdge = (q) => { const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0; return i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1; };
  const dark = (q) => !mask[q], open = new Uint8Array(n), core = new Uint8Array(n);
  for (let q = 0; q < n; q++) { if (!dark(q)) continue; if (atEdge(q) || (inR && !inR[q])) { core[q] = 1; continue; } let all = 1; for (const s of nb) if (!dark(q + s)) { all = 0; break; } core[q] = all; }
  const flood = (start, ok) => { const st = []; for (let q = 0; q < n; q++) if (start(q)) { open[q] = 1; st.push(q); } while (st.length) { const q = st.pop(); const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0; for (let t = 0; t < 6; t++) { if ((t === 0 && i === nx - 1) || (t === 1 && i === 0) || (t === 2 && j === ny - 1) || (t === 3 && j === 0) || (t === 4 && k === nz - 1) || (t === 5 && k === 0)) continue; const u = q + nb[t]; if (!open[u] && ok(u)) { open[u] = 1; st.push(u); } } } };
  flood((q) => core[q] && (atEdge(q) || (inR && !inR[q])), (u) => core[u]);   // the thinned dark space that reaches the outside
  const cav = new Uint8Array(n);
  for (let q = 0; q < n; q++) if (core[q] && !open[q]) { cav[q] = 1; const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0; for (let t = 0; t < 6; t++) { if ((t === 0 && i === nx - 1) || (t === 1 && i === 0) || (t === 2 && j === ny - 1) || (t === 3 && j === 0) || (t === 4 && k === nz - 1) || (t === 5 && k === 0)) continue; const u = q + nb[t]; if (dark(u)) cav[u] = 1; } }
  // and the plain holes (dark voxels that cannot reach the edge at all, however narrow)
  open.fill(0); flood((q) => dark(q) && (atEdge(q) || (inR && !inR[q])), (u) => dark(u));
  for (let q = 0; q < n; q++) if (dark(q) && !open[q]) cav[q] = 1;
  return cav;
}
/**
 * segmentTooth(vol, o) — one tooth, crown and roots, cut out from the bone and its neighbours.
 *   o.seeds  [[x,y,z]…] points on the tooth: the first on its crown; any more are parts the outline lost (a root)
 *   o.not    [[x,y,z]…] points that are not the tooth: what hangs on the tooth there is cut off at its narrowest, darkest neck
 *   o.erase  [{ p:[x,y,z], r }…] balls cut away      o.roi   { shape:'cyl'|'box', c:[x,y], r, z0, z1 } (mm): the tooth lies inside
 *   o.T      the level between soft tissue and tooth (data units)        o.fill  fill the pulp (default true)
 *   o.method 'flood': the earlier way (floodTooth), which shares the bright material out between the tooth and the region's edge
 *   o.smoothRoots  false: leave the roots as they were followed, voxel by voxel (default: roots standing in bone are redrawn)
 * The outline is found in the widest slice of the crown and followed slice by slice (trackTooth); from the level where the
 * tooth first stands in bone each root is then redrawn, slice by slice, as a smooth closed curve fitted to its own edge. Holes
 * left inside (the pulp) are filled. Slices are the scan's own: a tooth lying more than about 45° from the scan's long axis
 * is not followed well.
 * → { lab: Uint8Array over box (1 = tooth), box:{ i0, j0, k0, nx, ny, nz }, count, volume (mm³), lo, hi (mm), touch (voxels
 *     of it against the edge of the region), T, dI, ref, seedOk, axis, centre, crown:+1|−1 (which way along axis the crown
 *     is), length, ends, top (the middle of the crown's widest slice), levels:{ dentine, enamel, contrast } }  or { error }
 */
export function segmentTooth(vol, o) {
  if (o.method === 'flood') return floodTooth(vol, o);
  const [NX, NY, NZ] = vol.dims, [sx, sy, sz] = vol.spacing, org = vol.origin, d = vol.data, roi = o.roi, T = o.T;
  const rr = roi.r, bi = (x, a) => Math.floor((x - org[a]) / vol.spacing[a]), pad = 1;
  const i0 = Math.max(0, bi(roi.c[0] - rr - pad, 0)), i1 = Math.min(NX - 1, bi(roi.c[0] + rr + pad, 0) + 1), j0 = Math.max(0, bi(roi.c[1] - rr - pad, 1)), j1 = Math.min(NY - 1, bi(roi.c[1] + rr + pad, 1) + 1);
  const k0 = Math.max(0, bi(Math.min(roi.z0, roi.z1) - pad, 2)), k1 = Math.min(NZ - 1, bi(Math.max(roi.z0, roi.z1) + pad, 2) + 1);
  const nx = i1 - i0 + 1, ny = j1 - j0 + 1, nz = k1 - k0 + 1, n = nx * ny * nz;
  if (nx < 3 || ny < 3 || nz < 3) return { error: 'The region is outside the scan.' };
  // a scan with very fine voxels: the tooth is found on a copy of that part of the scan with voxels f times larger (averaged, up
  // to about 0.25 mm), so it stays quick; the result (and the replica made from it) then refers to that copy, seg.vol
  const maxV = o.maxVoxels ?? 5e6, fb = Math.min(Math.ceil(Math.cbrt(n / maxV)), Math.max(1, Math.floor(0.26 / Math.min(sx, sy, sz))));
  if (n > maxV && fb > 1) { const sub = cropVolume(vol, [i0, j0, k0], [i1, j1, k1], fb); return segmentTooth(sub, { ...o, maxVoxels: Infinity }); }
  const box = { i0, j0, k0, nx, ny, nz }, I = new Int16Array(n), allow = new Uint8Array(n), zl = Math.min(roi.z0, roi.z1), zh = Math.max(roi.z0, roi.z1);
  for (let k = 0; k < nz; k++) { const z = org[2] + (k0 + k) * sz; for (let j = 0; j < ny; j++) { const y = org[1] + (j0 + j) * sy; for (let i = 0; i < nx; i++) {
    const x = org[0] + (i0 + i) * sx, q = i + nx * (j + ny * k); I[q] = d[(i0 + i) + NX * ((j0 + j) + NY * (k0 + k))];
    allow[q] = z >= zl && z <= zh && (roi.shape === 'box' ? Math.abs(x - roi.c[0]) <= rr && Math.abs(y - roi.c[1]) <= rr : (x - roi.c[0]) ** 2 + (y - roi.c[1]) ** 2 <= rr * rr) ? 1 : 2;
  } } }
  for (const e of o.erase || []) {                                // balls cut away
    const r = e.r, a0 = Math.max(0, bi(e.p[0] - r, 0) - i0), a1 = Math.min(nx - 1, bi(e.p[0] + r, 0) + 1 - i0), b0 = Math.max(0, bi(e.p[1] - r, 1) - j0), b1 = Math.min(ny - 1, bi(e.p[1] + r, 1) + 1 - j0), c0 = Math.max(0, bi(e.p[2] - r, 2) - k0), c1 = Math.min(nz - 1, bi(e.p[2] + r, 2) + 1 - k0);
    for (let k = c0; k <= c1; k++) for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) { const x = org[0] + (i0 + i) * sx - e.p[0], y = org[1] + (j0 + j) * sy - e.p[1], z = org[2] + (k0 + k) * sz - e.p[2]; if (x * x + y * y + z * z <= r * r) allow[i + nx * (j + ny * k)] = 0; }
  }
  const vq = (p) => [Math.max(0, Math.min(nx - 1, Math.round((p[0] - org[0]) / sx) - i0)), Math.max(0, Math.min(ny - 1, Math.round((p[1] - org[1]) / sy) - j0)), Math.max(0, Math.min(nz - 1, Math.round((p[2] - org[2]) / sz) - k0))];
  const seeds = (o.seeds || []).map(vq); if (!seeds.length) return { error: 'Tap the tooth.', box };
  const tr = trackTooth({ I, n0: nx, n1: ny, n2: nz, h: (sx + sy) / 2, hz: sz, allow }, seeds[0], { T, more: seeds.slice(1), debug: o.debug, soft: o.soft ?? windowPresets(vol).soft.l, smoothRoots: o.smoothRoots }); if (tr.error) return { error: tr.error, box };
  let lab = tr.mask;
  if (o.not && o.not.length) { const f = floodTooth(vol, { ...o, pad, within: lab, noBorder: true, fill: false, maxVoxels: Infinity }); if (!f.error) lab = f.lab; }
  // the piece the first point is on (or the largest, if the point fell in the pulp), then the pulp filled
  { const id = new Int32Array(n), st = [], sizes = [0]; let want = 0;
    for (let q0 = 0; q0 < n; q0++) { if (!lab[q0] || id[q0]) continue; const L = sizes.length; let c = 0; id[q0] = L; st.push(q0);
      while (st.length) { const q = st.pop(), i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0; c++; for (let cc = -1; cc <= 1; cc++) { const kk = k + cc; if (kk < 0 || kk >= nz) continue; for (let b = -1; b <= 1; b++) { const jj = j + b; if (jj < 0 || jj >= ny) continue; for (let a = -1; a <= 1; a++) { const ii = i + a; if (ii < 0 || ii >= nx) continue; const u = ii + nx * (jj + ny * kk); if (lab[u] && !id[u]) { id[u] = L; st.push(u); } } } } }
      sizes.push(c); }
    const sq = seeds[0][0] + nx * (seeds[0][1] + ny * seeds[0][2]); want = id[sq]; if (!want) for (let L = 1; L < sizes.length; L++) if (!want || sizes[L] > sizes[want]) want = L;
    for (let q = 0; q < n; q++) if (lab[q] && id[q] !== want) lab[q] = 0; }
  if (o.fill !== false) { const cav = cavities(lab, null, nx, ny, nz); for (let q = 0; q < n; q++) if (cav[q]) lab[q] = 1;
    // … and what the tooth rings in a slice with tooth above it, towards the biting surface: a canal that is open at the root's
    // end, where the outline stopped short of the tip, is pulp all the same (the dip between the cusps, open above, is not)
    if (tr.occ) { const sl2 = nx * ny, A = new Uint8Array(sl2), B = new Uint8Array(sl2), topK = new Int32Array(sl2).fill(-1);
      for (let k = 0; k < nz; k++) for (let r = 0; r < sl2; r++) if (lab[k * sl2 + r] && (topK[r] < 0 || tr.occ > 0)) topK[r] = k;   // (each column's own voxel of the tooth nearest the biting surface)
      for (let k = 0; k < nz; k++) { let any = false; for (let r = 0; r < sl2; r++) { A[r] = lab[k * sl2 + r]; if (A[r]) any = true; } if (!any) continue; solid2(A, nx, ny, B);
        for (let r = 0; r < sl2; r++) if (B[r] && !A[r] && allow[k * sl2 + r] === 1 && topK[r] >= 0 && (tr.occ > 0 ? topK[r] > k : topK[r] < k)) lab[k * sl2 + r] = 1; } } }
  // size, extent, how much of it presses on the edge of the region, and its long axis
  let count = 0, touch = 0, near = 0; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], m1 = [0, 0, 0], m2 = [0, 0, 0, 0, 0, 0], nearD = Math.max(1, Math.round(1.5 / sx));
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const q = i + nx * (j + ny * k); if (!lab[q]) continue; count++;
    const x = org[0] + (i0 + i) * sx, y = org[1] + (j0 + j) * sy, z = org[2] + (k0 + k) * sz; lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); lo[2] = Math.min(lo[2], z); hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y); hi[2] = Math.max(hi[2], z);
    m1[0] += x; m1[1] += y; m1[2] += z; m2[0] += x * x; m2[1] += y * y; m2[2] += z * z; m2[3] += x * y; m2[4] += x * z; m2[5] += y * z;
    for (let t = 0; t < 6; t++) { const ii = i + (t === 0) - (t === 1), jj = j + (t === 2) - (t === 3), kk = k + (t === 4) - (t === 5); if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz || (allow[ii + nx * (jj + ny * kk)] === 2 && I[ii + nx * (jj + ny * kk)] >= T)) { touch++; break; } }
    // (and how much of it comes within 1½ mm of the region's side: the outline cannot be followed where what lies beside it is out of the region)
    for (let t = 0; t < 4; t++) { const ii = i + (t === 0 ? nearD : t === 1 ? -nearD : 0), jj = j + (t === 2 ? nearD : t === 3 ? -nearD : 0); if (ii < 0 || jj < 0 || ii >= nx || jj >= ny || allow[ii + nx * (jj + ny * k)] === 2) { near++; break; } }
  }
  if (!count) return { error: 'Nothing was found.', box };
  const c = m1.map((v) => v / count), Cv = [[m2[0] / count - c[0] * c[0], m2[3] / count - c[0] * c[1], m2[4] / count - c[0] * c[2]], [0, m2[1] / count - c[1] * c[1], m2[5] / count - c[1] * c[2]], [0, 0, m2[2] / count - c[2] * c[2]]]; Cv[1][0] = Cv[0][1]; Cv[2][0] = Cv[0][2]; Cv[2][1] = Cv[1][2];
  let ax = [0, 0, 1]; for (let it = 0; it < 60; it++) { const v = [0, 1, 2].map((r) => Cv[r][0] * ax[0] + Cv[r][1] * ax[1] + Cv[r][2] * ax[2]), l = Math.hypot(...v) || 1; ax = v.map((x) => x / l); }
  if (ax[2] < 0) ax = ax.map((x) => -x);
  // the crown is the end with the brighter material (enamel)
  let tmin = Infinity, tmax = -Infinity; const tq = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = i + nx * (j + ny * k); if (!lab[q]) continue; const t = (org[0] + (i0 + i) * sx - c[0]) * ax[0] + (org[1] + (j0 + j) * sy - c[1]) * ax[1] + (org[2] + (k0 + k) * sz - c[2]) * ax[2]; tq.push(t, I[q]); if (t < tmin) tmin = t; if (t > tmax) tmax = t; }
  // a tooth that lies across the slices (an impacted tooth on its side: what was followed has its long axis more than 35° from
  // the slices' own) cannot be followed from slice to slice: it is outlined by flooding from the taps instead, as bright
  // tissue ringed by something darker — if that finds plainly more of it, and no more of it pressing on the region's edge
  if (o.method !== 'track' && Math.abs(ax[2]) < 0.82 && tmax - tmin > 9 && tmax - tmin > 1.15 * (hi[2] - lo[2])) { const fl = floodTooth(vol, o); if (!fl.error && fl.volume > 1.2 * count * sx * sy * sz && fl.touch <= touch + 20) {
      // (… unless what the flood finds stands upright: then the tooth is not lying — the outline went wrong from where it was
      //  started, as from a tap by the biting surface where the tooth it bites on is met. It is followed once more from the
      //  bright point nearest the middle of the crown the flood found, and that is kept if it holds a tooth standing up)
      if (!o.again && fl.axis && Math.abs(fl.axis[2]) >= 0.9 && fl.top) { const q = voxelOf(vol, fl.top[0], fl.top[1], fl.top[2]).map(Math.round), [nx, ny, nz] = vol.dims, R = Math.ceil(3 / sx); let bd = Infinity, sd = null;
        if (q[2] >= 0 && q[2] < nz) for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const i = q[0] + a, j = q[1] + b, d = a * a + b * b; if (i < 0 || j < 0 || i >= nx || j >= ny || d >= bd || vol.data[i + nx * (j + ny * q[2])] < o.T + 0.25 * Math.abs(o.T)) continue; bd = d; sd = [vol.origin[0] + i * sx, vol.origin[1] + j * sy, vol.origin[2] + q[2] * sz]; }
        if (sd) { const sg2 = segmentTooth(vol, { ...o, seeds: [sd, ...seeds.slice(1)], again: true }); if (!sg2.error && !sg2.lying && Math.abs(sg2.axis[2]) >= 0.82 && sg2.volume >= 0.5 * fl.volume && sg2.touch <= fl.touch + 20) { sg2.restarted = true; return sg2; } } }
      fl.lying = true; return fl; } }
  let up = 0, nu = 0, dn = 0, nd = 0; const qt = (tmax - tmin) / 4; for (let a = 0; a < tq.length; a += 2) { if (tq[a] > tmax - qt) { up += tq[a + 1]; nu++; } else if (tq[a] < tmin + qt) { dn += tq[a + 1]; nd++; } }
  const crown = (nu ? up / nu : 0) >= (nd ? dn / nd : 0) ? 1 : -1, ref = tr.E0 != null ? (tr.D0 + tr.E0) / 2 : tr.D0, dI = Math.max(50, ref - T);
  const top = [org[0] + (i0 + tr.cEq[0]) * sx, org[1] + (j0 + tr.cEq[1]) * sy, org[2] + (k0 + tr.kEq) * sz];
  return { lab, box, count, volume: count * sx * sy * sz, lo, hi, touch, near, T, dI, ref, seedOk: true, axis: ax, centre: c, crown, length: tmax - tmin, ends: [tmin, tmax], top, vol, levels: { dentine: tr.D0, enamel: tr.E0, contrast: tr.C, soft: tr.soft } };
}
/**
 * floodTooth(vol, o) — the earlier tooth finder (o as for segmentTooth), kept for cutting off what hangs on a tooth at a "not
 * tooth" point (o.within: only these voxels of the box may be tooth; o.noBorder: the region's edge is not a marker; o.pad).
 * Every voxel inside the region, at or above the threshold and not cut away, may be tooth. They are shared out by flooding from
 * markers — the tooth seeds on one side; the edge of the region and the "not tooth" points on the other — taking first the
 * voxels that lie deepest inside the bright material (distance to the nearest dark voxel) and are brightest. The two floods
 * therefore meet where the bright material is thinnest and darkest. Holes left inside (the pulp) are filled.
 */
function floodTooth(vol, o) {
  const [NX, NY, NZ] = vol.dims, [sx, sy, sz] = vol.spacing, org = vol.origin, d = vol.data, roi = o.roi, T = o.T;
  const rr = roi.r, bi = (x, a) => Math.floor((x - org[a]) / vol.spacing[a]), pad = o.pad ?? 6;   // the box reaches well past the region (more than half a molar), so a neighbour cut by the region still has its own thick middle
  const i0 = Math.max(0, bi(roi.c[0] - rr - pad, 0)), i1 = Math.min(NX - 1, bi(roi.c[0] + rr + pad, 0) + 1), j0 = Math.max(0, bi(roi.c[1] - rr - pad, 1)), j1 = Math.min(NY - 1, bi(roi.c[1] + rr + pad, 1) + 1);
  const k0 = Math.max(0, bi(Math.min(roi.z0, roi.z1) - pad, 2)), k1 = Math.min(NZ - 1, bi(Math.max(roi.z0, roi.z1) + pad, 2) + 1);
  const nx = i1 - i0 + 1, ny = j1 - j0 + 1, nz = k1 - k0 + 1, n = nx * ny * nz;
  if (nx < 3 || ny < 3 || nz < 3) return { error: 'The region is outside the scan.' };
  // a scan with very fine voxels: the region is worked out on a copy of that part of the scan with voxels f times larger
  // (averaged, up to about 0.25 mm), so it stays quick; the result (and the replica made from it) then refers to that copy, seg.vol
  const maxV = o.maxVoxels ?? 5e6;
  const fb = Math.min(Math.ceil(Math.cbrt(n / maxV)), Math.max(1, Math.floor(0.26 / Math.min(sx, sy, sz))));   // (never coarser than about 0.25 mm: the ligament space must still show)
  if (n > maxV && fb > 1) { const sub = cropVolume(vol, [i0, j0, k0], [i1, j1, k1], fb); return floodTooth(sub, { ...o, maxVoxels: Infinity }); }
  const box = { i0, j0, k0, nx, ny, nz }, I = new Int16Array(n), inR = new Uint8Array(n), M = new Uint8Array(n), B = new Uint8Array(n), zl = Math.min(roi.z0, roi.z1), zh = Math.max(roi.z0, roi.z1);   // B: bright (all the box) · M: bright and in the region (may be tooth)
  for (let k = 0; k < nz; k++) { const z = org[2] + (k0 + k) * sz; for (let j = 0; j < ny; j++) { const y = org[1] + (j0 + j) * sy; for (let i = 0; i < nx; i++) {
    const x = org[0] + (i0 + i) * sx, q = i + nx * (j + ny * k), v = d[(i0 + i) + NX * ((j0 + j) + NY * (k0 + k))]; I[q] = v;
    const inside = z >= zl && z <= zh && (roi.shape === 'box' ? Math.abs(x - roi.c[0]) <= rr && Math.abs(y - roi.c[1]) <= rr : (x - roi.c[0]) ** 2 + (y - roi.c[1]) ** 2 <= rr * rr);
    inR[q] = inside ? 1 : 0; B[q] = v >= T ? 1 : 0; M[q] = inside && B[q] && (!o.within || o.within[q]) ? 1 : 0;
  } } }
  for (const e of o.erase || []) {                                // balls cut away
    const r = e.r, a0 = Math.max(0, bi(e.p[0] - r, 0) - i0), a1 = Math.min(nx - 1, bi(e.p[0] + r, 0) + 1 - i0), b0 = Math.max(0, bi(e.p[1] - r, 1) - j0), b1 = Math.min(ny - 1, bi(e.p[1] + r, 1) + 1 - j0), c0 = Math.max(0, bi(e.p[2] - r, 2) - k0), c1 = Math.min(nz - 1, bi(e.p[2] + r, 2) + 1 - k0);
    for (let k = c0; k <= c1; k++) for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) { const x = org[0] + (i0 + i) * sx - e.p[0], y = org[1] + (j0 + j) * sy - e.p[1], z = org[2] + (k0 + k) * sz - e.p[2]; if (x * x + y * y + z * z <= r * r) { M[i + nx * (j + ny * k)] = 0; B[i + nx * (j + ny * k)] = 0; } }
  }
  // depth inside the bright material: distance (mm) to the nearest dark voxel (two passes over the 26 neighbours). Dark cavities
  // shut inside the bright material — the pulp chamber and canals — count as solid here (see cavities), so the depth peaks in the
  // middle of each tooth and dips at a contact with the next tooth, where the two crowns meet in a narrower waist.
  const solid = cavities(B, null, nx, ny, nz); for (let q = 0; q < n; q++) if (B[q]) solid[q] = 1;
  const D = new Float32Array(n), off = [], wt = [];
  for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { if (c < 0 || (c === 0 && b < 0) || (c === 0 && b === 0 && a < 0)) { off.push([a, b, c]); wt.push(Math.hypot(a * sx, b * sy, c * sz)); } }
  for (let q = 0; q < n; q++) D[q] = solid[q] ? 1e9 : 0;
  for (const dir of [1, -1]) {
    const ks = dir > 0 ? 0 : nz - 1, ke = dir > 0 ? nz : -1;
    for (let k = ks; k !== ke; k += dir) for (let j = dir > 0 ? 0 : ny - 1; j !== (dir > 0 ? ny : -1); j += dir) for (let i = dir > 0 ? 0 : nx - 1; i !== (dir > 0 ? nx : -1); i += dir) {
      const q = i + nx * (j + ny * k); if (!solid[q]) continue; let best = D[q];
      for (let t = 0; t < off.length; t++) { const a = i + dir * off[t][0], b = j + dir * off[t][1], c = k + dir * off[t][2]; const v = a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz ? wt[t] : D[a + nx * (b + ny * c)] + wt[t]; if (v < best) best = v; }
      D[q] = best;
    }
  }
  const hbar = (sx + sy + sz) / 3, vq = (x, y, z) => { const i = Math.round((x - org[0]) / sx) - i0, j = Math.round((y - org[1]) / sy) - j0, k = Math.round((z - org[2]) / sz) - k0; return i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz ? [i, j, k] : null; };
  /** the voxel of M near a point (within 1.5 mm) that lies deepest inside the bright material */
  const snap = (p) => {
    const c = vq(p[0], p[1], p[2]); if (!c) return -1; const R = 1.5, ra = Math.ceil(R / sx), rb = Math.ceil(R / sy), rc = Math.ceil(R / sz); let best = -1, bd = 0;
    for (let k = c[2] - rc; k <= c[2] + rc; k++) for (let j = c[1] - rb; j <= c[1] + rb; j++) for (let i = c[0] - ra; i <= c[0] + ra; i++) { if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue; if (((i - c[0]) * sx) ** 2 + ((j - c[1]) * sy) ** 2 + ((k - c[2]) * sz) ** 2 > R * R) continue; const q = i + nx * (j + ny * k); if (M[q] && D[q] > bd) { bd = D[q]; best = q; } }
    return best;
  };
  const seeds = (o.seeds || []).map(snap).filter((q) => q >= 0); if (!seeds.length) return { error: 'No bright tooth material was found where you tapped: tap the middle of the tooth, or lower the threshold.', box };
  // how bright the tooth is: the median of M near the first seed — this scales the brightness part of the flood order
  const sv = []; { const c = [seeds[0] % nx, ((seeds[0] / nx) | 0) % ny, (seeds[0] / (nx * ny)) | 0], R = 2; for (let k = c[2] - Math.ceil(R / sz); k <= c[2] + Math.ceil(R / sz); k++) for (let j = c[1] - Math.ceil(R / sy); j <= c[1] + Math.ceil(R / sy); j++) for (let i = c[0] - Math.ceil(R / sx); i <= c[0] + Math.ceil(R / sx); i++) { if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue; const q = i + nx * (j + ny * k); if (M[q]) sv.push(I[q]); } }
  sv.sort((a, b) => a - b); const ref = sv.length ? sv[sv.length >> 1] : T + 500, dI = Math.max(50, ref - T);
  // the order of the flood: depth (in voxels) + brightness above the threshold (in units of the tooth's own brightness above it)
  const Q = 2048, pf = new Float32Array(n), pr = new Uint16Array(n); for (let q = 0; q < n; q++) if (M[q]) { pf[q] = D[q] / hbar + (I[q] - T) / dI; pr[q] = Math.max(0, Math.min(Q - 1, Math.round(pf[q] * 8))); }
  const lab = new Uint8Array(n), buckets = new Array(Q), push = (q, l) => { (buckets[l] || (buckets[l] = [])).push(q); }, nb = N6(nx, ny);
  const edge = (q) => { const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0; if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) return true; for (const s of nb) if (!inR[q + s]) return true; return false; };
  // A marker floods only what lies below it in this order, so each one first climbs to the top of its own hill (the thickest,
  // brightest part of the tooth it is in) and claims the way up. Otherwise a tap beside the pulp would wait while the edge's flood
  // came in through a contact with the next tooth and took the crown.
  const nb26 = []; for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (a || b || c) nb26.push([a, b, c]);
  const climb = (q, L) => {
    for (let step = 0; step < 400; step++) {
      if (lab[q] && lab[q] !== L) return q; if (!lab[q]) { lab[q] = L; push(q, pr[q]); }
      const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0; let best = q, bv = pf[q];
      for (const [a, b, c] of nb26) { const ii = i + a, jj = j + b, kk = k + c; if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue; const u = ii + nx * (jj + ny * kk); if (M[u] && pf[u] > bv) { bv = pf[u]; best = u; } }
      if (best === q) return q; q = best;
    }
    return q;
  };
  const border = new Uint8Array(n); for (let q = 0; q < n; q++) if (M[q] && edge(q)) border[q] = 1;
  let topQ = -1; for (const q of seeds) { const e = climb(q, 1); if (topQ < 0) topQ = e; }   // where the first tap's climb ended: the thickest part of the tooth it is on
  for (const p of o.not || []) { const q = snap(p); if (q >= 0) climb(q, 2); }
  if (!o.noBorder) for (let q = 0; q < n; q++) if (border[q] && !lab[q]) climb(q, 2);
  for (let lv = Q - 1; lv >= 0; lv--) {
    const b = buckets[lv]; if (!b) continue;
    for (let h = 0; h < b.length; h++) {
      const q = b[h], L = lab[q], i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0;
      for (let t = 0; t < 6; t++) {
        if ((t === 0 && i === nx - 1) || (t === 1 && i === 0) || (t === 2 && j === ny - 1) || (t === 3 && j === 0) || (t === 4 && k === nz - 1) || (t === 5 && k === 0)) continue;
        const u = q + nb[t]; if (!M[u] || lab[u]) continue; lab[u] = L; push(u, Math.min(pr[u], lv));
      }
    }
    buckets[lv] = null;
  }
  const dbg = o.debug ? { D, labels: lab.slice(), M, B, solid, border, seeds } : undefined;
  for (let q = 0; q < n; q++) if (lab[q] !== 1) lab[q] = 0;
  if (o.fill !== false) { const cav = cavities(lab, null, nx, ny, nz); for (let q = 0; q < n; q++) if (cav[q]) lab[q] = 1; }   // the pulp, even where its canal opens at the apex
  // size, extent, how much of it presses on the edge of the region, and its long axis
  let count = 0, touch = 0; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], m1 = [0, 0, 0], m2 = [0, 0, 0, 0, 0, 0];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const q = i + nx * (j + ny * k); if (!lab[q]) continue; count++;
    const x = org[0] + (i0 + i) * sx, y = org[1] + (j0 + j) * sy, z = org[2] + (k0 + k) * sz; lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); lo[2] = Math.min(lo[2], z); hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y); hi[2] = Math.max(hi[2], z);
    m1[0] += x; m1[1] += y; m1[2] += z; m2[0] += x * x; m2[1] += y * y; m2[2] += z * z; m2[3] += x * y; m2[4] += x * z; m2[5] += y * z;
    for (let t = 0; t < 6; t++) { const ii = i + (t === 0) - (t === 1), jj = j + (t === 2) - (t === 3), kk = k + (t === 4) - (t === 5); if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) { touch++; break; } if (border[ii + nx * (jj + ny * kk)]) { touch++; break; } }
  }
  if (!count) return { error: 'Nothing was found.', box };
  const c = m1.map((v) => v / count), C = [[m2[0] / count - c[0] * c[0], m2[3] / count - c[0] * c[1], m2[4] / count - c[0] * c[2]], [0, m2[1] / count - c[1] * c[1], m2[5] / count - c[1] * c[2]], [0, 0, m2[2] / count - c[2] * c[2]]]; C[1][0] = C[0][1]; C[2][0] = C[0][2]; C[2][1] = C[1][2];
  let ax = [0, 0, 1]; for (let it = 0; it < 60; it++) { const v = [0, 1, 2].map((r) => C[r][0] * ax[0] + C[r][1] * ax[1] + C[r][2] * ax[2]), l = Math.hypot(...v) || 1; ax = v.map((x) => x / l); }   // largest eigenvector (power iteration)
  if (ax[2] < 0) ax = ax.map((x) => -x);
  // the crown is the end with the brighter material (enamel)
  let tmin = Infinity, tmax = -Infinity; const tq = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = i + nx * (j + ny * k); if (!lab[q]) continue; const t = (org[0] + (i0 + i) * sx - c[0]) * ax[0] + (org[1] + (j0 + j) * sy - c[1]) * ax[1] + (org[2] + (k0 + k) * sz - c[2]) * ax[2]; tq.push(t, I[q]); if (t < tmin) tmin = t; if (t > tmax) tmax = t; }
  let up = 0, nu = 0, dn = 0, nd = 0; const qt = (tmax - tmin) / 4; for (let a = 0; a < tq.length; a += 2) { if (tq[a] > tmax - qt) { up += tq[a + 1]; nu++; } else if (tq[a] < tmin + qt) { dn += tq[a + 1]; nd++; } }
  const crown = (nu ? up / nu : 0) >= (nd ? dn / nd : 0) ? 1 : -1;
  // the middle of the thickest part of the tooth the first tap is on: from where its climb ended, the bright material at least
  // ¾ as deep, then the same again from the deepest voxel of that (so a tap on a cusp still finds the body of the crown, and the
  // flat top of a broad crown gives its middle and not a chance corner of it)
  let top = null;
  if (topQ >= 0) {
    const plateau = (q0) => { const lim = 0.75 * D[q0], seen = new Set([q0]), st = [q0], out = { n: 0, s: [0, 0, 0], best: q0 };
      while (st.length && out.n < 200000) { const q = st.pop(), i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0; out.n++; out.s[0] += i; out.s[1] += j; out.s[2] += k; if (D[q] > D[out.best]) out.best = q;
        for (const [a, b, c] of nb26) { const ii = i + a, jj = j + b, kk = k + c; if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue; const u = ii + nx * (jj + ny * kk); if (M[u] && D[u] >= lim && !seen.has(u)) { seen.add(u); st.push(u); } } }
      return out; };
    const p1 = plateau(topQ), p2 = p1.best === topQ ? p1 : plateau(p1.best);
    top = [org[0] + (i0 + p2.s[0] / p2.n) * sx, org[1] + (j0 + p2.s[1] / p2.n) * sy, org[2] + (k0 + p2.s[2] / p2.n) * sz];
  }
  return { lab, box, count, volume: count * sx * sy * sz, lo, hi, touch, T, dI, ref, seedOk: true, axis: ax, centre: c, crown, length: tmax - tmin, ends: [tmin, tmax], top, vol, dbg };
}
/** cropVolume(vol, [i0, j0, k0], [i1, j1, k1], f) → a new volume of that part of vol, each voxel the average of f³ (f ≥ 1) */
export function cropVolume(vol, a, b, f = 1) {
  const [NX, NY] = vol.dims, d = vol.data, n = [0, 1, 2].map((q) => Math.max(1, Math.floor((b[q] - a[q] + 1) / f))), out = new Int16Array(n[0] * n[1] * n[2]); let min = 32767, max = -32768;
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    let s = 0; for (let c = 0; c < f; c++) for (let bb = 0; bb < f; bb++) { const base = (a[0] + i * f) + NX * ((a[1] + j * f + bb) + NY * (a[2] + k * f + c)); for (let aa = 0; aa < f; aa++) s += d[base + aa]; }
    const v = Math.round(s / (f * f * f)); out[i + n[0] * (j + n[1] * k)] = v; if (v < min) min = v; if (v > max) max = v;
  }
  const sp = vol.spacing.map((x) => x * f), origin = [0, 1, 2].map((q) => vol.origin[q] + (a[q] + (f - 1) / 2) * vol.spacing[q]);
  return { ...vol, data: out, dims: n, spacing: sp, origin, min, max, warnings: [] };
}
/**
 * replicaField(vol, seg, { smooth, handle:{ r, length } }) → { F, n, origin, h } for core's isoMesh: the tooth's surface on an even
 * grid of h mm (half the voxel size), negative inside. Where the tooth meets darker surroundings the surface sits where the
 * scan crosses the threshold, between voxels; where it was cut from something bright (a neighbour, a bridge across the
 * ligament space), it runs between the last tooth voxel and the first one that is not. smooth: Gaussian σ (mm).
 * handle: a round peg along the tooth's long axis, out of the crown's end, joined into the surface.
 */
export function replicaField(vol, seg, o = {}) {
  vol = seg.vol || vol;                                           // (the copy the tooth was found on, for a scan with very fine voxels)
  const { lab, box, T, dI } = seg, [sx, sy, sz] = vol.spacing, org = vol.origin, d = vol.data, { nx, ny, nz, i0, j0, k0 } = box, NX = vol.dims[0], NY = vol.dims[1];
  const Fc = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const q = i + nx * (j + ny * k), v = d[(i0 + i) + NX * ((j0 + j) + NY * (k0 + k))], f = (T - v) / dI;
    Fc[q] = Math.max(-2, Math.min(2, lab[q] ? Math.min(f, -0.02) : v >= T ? 0.5 : f));
  }
  const h = o.h || Math.max(0.08, Math.min(sx, sy, sz) / 2), sig = Math.max(0, o.smooth ?? 0.15), H = o.handle || null;
  let hA = null, hB = null, hr = 0;
  if (H) { const a = seg.axis.map((v) => v * seg.crown), tEnd = seg.crown > 0 ? seg.ends[1] : -seg.ends[0]; hA = [0, 1, 2].map((q) => seg.centre[q] + a[q] * (tEnd - 1.5)); hB = [0, 1, 2].map((q) => seg.centre[q] + a[q] * (tEnd + H.length)); hr = H.r; }
  const pad = 3 * sig + 2 * h + 0.6, lo = seg.lo.map((v) => v - pad), hi = seg.hi.map((v) => v + pad);
  if (H) for (let q = 0; q < 3; q++) { lo[q] = Math.min(lo[q], hB[q] - hr - 1); hi[q] = Math.max(hi[q], hB[q] + hr + 1); }
  const n = [0, 1, 2].map((q) => Math.max(3, Math.ceil((hi[q] - lo[q]) / h) + 1)), F = new Float32Array(n[0] * n[1] * n[2]);
  for (let c = 0; c < n[2]; c++) { const fz = (lo[2] + c * h - org[2]) / sz - k0; for (let b = 0; b < n[1]; b++) { const fy = (lo[1] + b * h - org[1]) / sy - j0; for (let a = 0; a < n[0]; a++) {
    const fx = (lo[0] + a * h - org[0]) / sx - i0, idx = a + n[0] * (b + n[1] * c);
    if (!(fx >= 0 && fy >= 0 && fz >= 0 && fx <= nx - 1 && fy <= ny - 1 && fz <= nz - 1)) { F[idx] = 2; continue; }
    const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy)), k = Math.min(nz - 2, Math.floor(fz)), tx = fx - i, ty = fy - j, tz = fz - k, X = 1, Y = nx, Z = nx * ny, q = i + nx * (j + ny * k);
    F[idx] = ((Fc[q] * (1 - tx) + Fc[q + X] * tx) * (1 - ty) + (Fc[q + Y] * (1 - tx) + Fc[q + Y + X] * tx) * ty) * (1 - tz) + ((Fc[q + Z] * (1 - tx) + Fc[q + Z + X] * tx) * (1 - ty) + (Fc[q + Z + Y] * (1 - tx) + Fc[q + Z + Y + X] * tx) * ty) * tz;
  } } }
  if (sig > 0) gauss3(F, n, sig / h);
  if (H) {                                                        // the peg: a capped cylinder, as a field of about the same steepness (3 per mm)
    const ax = [hB[0] - hA[0], hB[1] - hA[1], hB[2] - hA[2]], L = Math.hypot(...ax), u = ax.map((v) => v / L);
    for (let c = 0; c < n[2]; c++) for (let b = 0; b < n[1]; b++) for (let a = 0; a < n[0]; a++) {
      const px = lo[0] + a * h - hA[0], py = lo[1] + b * h - hA[1], pz = lo[2] + c * h - hA[2], t = px * u[0] + py * u[1] + pz * u[2], rx = px - t * u[0], ry = py - t * u[1], rz = pz - t * u[2];
      const dr = Math.sqrt(rx * rx + ry * ry + rz * rz) - hr, dz = Math.abs(t - L / 2) - L / 2, sd = Math.min(Math.max(dr, dz), 0) + Math.hypot(Math.max(dr, 0), Math.max(dz, 0)), idx = a + n[0] * (b + n[1] * c);
      if (sd * 3 < F[idx]) F[idx] = sd * 3;
    }
  }
  return { F, n, origin: lo, h, handle: H ? { a: hA, b: hB, r: hr } : null };
}
/** separable Gaussian blur of a 3D grid in place (σ in cells: one number, or one per axis) */
function gauss3(F, n, s) {
  const [nx, ny, nz] = n, line = new Float32Array(Math.max(nx, ny, nz)), res = new Float32Array(line.length), S = typeof s === 'number' ? [s, s, s] : s;
  const pass = (sg, len, count, base, stride) => {
    if (!(sg > 0.01)) return; const r = Math.max(1, Math.ceil(3 * sg)), w = new Float32Array(2 * r + 1); let ws = 0; for (let q = -r; q <= r; q++) { w[q + r] = Math.exp(-q * q / (2 * sg * sg)); ws += w[q + r]; } for (let q = 0; q < w.length; q++) w[q] /= ws;
    for (let c = 0; c < count; c++) { const b0 = base(c); for (let t = 0; t < len; t++) line[t] = F[b0 + t * stride]; for (let t = 0; t < len; t++) { let acc = 0; for (let q = -r; q <= r; q++) { const u = t + q < 0 ? 0 : t + q >= len ? len - 1 : t + q; acc += w[q + r] * line[u]; } res[t] = acc; } for (let t = 0; t < len; t++) F[b0 + t * stride] = res[t]; }
  };
  pass(S[0], nx, ny * nz, (c) => c * nx, 1);
  pass(S[1], ny, nx * nz, (c) => (c % nx) + nx * ny * ((c / nx) | 0), nx);
  pass(S[2], nz, nx * ny, (c) => c, nx * ny);
}
// ── the root canals of a tooth that has been cut out ──
/**
 * segmentCanal(vol, seg, o) — the pulp chamber and the root canals inside a picked tooth (seg from segmentTooth).
 *
 * A canal narrower than the scan's own blur does not read as dark as pulp: it is a faint dip in the dentine's grey — a tenth of
 * the way down to soft tissue for a canal a third of a millimetre across — and the noise of a single voxel is a fifth of that.
 * So:
 *   · the grey is resampled on a grid that stands along the tooth's own axis, as fine as the scan's voxels, and evened out
 *     along the tooth (canals run along it; noise does not);
 *   · at every voxel inside the tooth, how far the grey dips below the dentine round it: across the slice in four directions,
 *     the brightest tissue of the tooth within 1 mm on either side; a voxel lies in a dip only if it is walled on both sides in
 *     at least three of the four (so the darker rim of the tooth itself is no dip, and a ribbon-shaped canal still is). The
 *     dip is expressed from the wall towards soft tissue, 0 … 1;
 *   · a wide hollow — the pulp chamber, a wide canal — is as dark as pulp in its middle, and its edge lies where the grey is
 *     midway between pulp and dentine (the threshold T);
 *   · narrower canals are followed from slice to slice instead: the line through the tooth, moving at most one voxel sideways
 *     per slice, along which the dip adds up to the most — above what noise alone adds up to — is a canal. It ends where the
 *     dip ahead no longer outweighs the noise. Lines are taken one after another, each from the chamber or from a canal
 *     already found, until none is left that stands out;
 *   · a line leaves the chamber rootwards: it has no part at or above the chamber's roof (the furthest slice towards the
 *     crown in which the chamber is a quarter of its largest size: horns do not count), a short line that leaves a hollow
 *     only to come back to the same hollow is that hollow's flank, and so is a line that keeps within 1.4 mm of a hollow
 *     or canal already found for half its way or more with a dip less than half as deep as that one's (0.6 mm round either
 *     counts as found already). A second canal close beside the first — two side by side in one narrow root, as in a lower
 *     incisor — dips about as deep as its neighbour and runs 2 mm or more, and is a canal of its own;
 *   · the noise floor is read from plain dentine — not from within 1 mm of a wide hollow, whose flank dips too;
 *   · each is drawn as a tube whose width follows from the depth of its dip and the scan's blur: a canal d across dips
 *     by 1 − exp(−d² / 8σ²);
 *   · a canal runs on to the end of its root whether the scan shows it or not. The roots are read from the tooth's own
 *     outline (its pieces slice by slice; a piece with nothing below it, after 1½ mm of root of its own, is a tip). A line
 *     that gives out short of its root's tip is carried on to ¾ mm from the tip along the likeliest course — through what
 *     dip there is, otherwise down the middle of the root — or into the first canal or hollow it meets; a root no canal
 *     reached gets one from the chamber the same way. Such a stretch is "seen" only where its own dip stands out as a
 *     found line's must; the rest is "presumed": kept apart in every result, so that it can be drawn and counted apart.
 * → { mask (seen: wide hollows and the voxels the canals pass through), maskP (presumed stretches), wide,
 *     paths: [{ q, pts, r, f, pres (per point: 1 presumed), forcedFrom (index from which it was carried on), score }],
 *     grid: { n, h, O, u, v, w }, I, inT, f, T, auto, pulp, dentine, and of what is seen: count, volume, pieces, lo, hi, length,
 *     apexGap, crownGap, canals, levels, faint (mm of canal drawn from its dip alone); presumed (mm), apexGapAll, loAll, hiAll
 *     (with the presumed stretches), roots (tips found), tips: [{ apex (where the root ends: its own axis over its last 2 mm,
 *     fitted to the middle of each slice of it, carried half a slice past its last), stop (where a canal is carried to) }],
 *     ap (±1: the way rootwards along w, in slices), crownTip, rootEnd (slices), psf (the blur taken, mm), noise: { level,
 *     spread, floor },
 *     has(x, y, z) → 0 | 1 seen | 2 presumed (read between the voxels once canalField has been worked out) } or { error }
 * o: T (the grey below which a wide hollow counts — default midway between pulp and dentine; set higher, fainter canals are
 *    followed too), faint (1 … 5, default 3: how faint a line of dip may be and still count as a canal — its dip, added up
 *    along it above the noise floor, must reach 2.2, 1.6, 1.2, 0.9 or 0.65 voxel-dips per ¼ mm of voxel; minScore sets
 *    that figure itself), psf (the scan's blur σ in mm: default 1¼ voxels), maxVoxels, sidePad, endPad, minRun (mm),
 *    maxPaths, reach (false: no canal is carried on beyond what its dip shows), trace (a function given every line the
 *    search tries, kept or not — for looking into a result: { run, gain, ok, flank, afloat, … })
 */
export function segmentCanal(vol, seg, o = {}) {
  if (!seg || seg.error || !seg.lab) return { error: 'Pick the tooth first.' };
  const W = seg.vol || vol, { lab, box } = seg, c = seg.centre, w = seg.axis.slice(), sW = W.spacing, oW = W.origin;
  const r0 = Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], ud = dot(r0, w), u0 = [r0[0] - ud * w[0], r0[1] - ud * w[1], r0[2] - ud * w[2]], ul = Math.hypot(...u0), u = u0.map((x) => x / ul), v = cross(w, u);
  // how far the tooth reaches in that frame
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < box.nz; k++) for (let j = 0; j < box.ny; j++) for (let i = 0; i < box.nx; i++) {
    if (!lab[i + box.nx * (j + box.ny * k)]) continue; const d = [oW[0] + (box.i0 + i) * sW[0] - c[0], oW[1] + (box.j0 + j) * sW[1] - c[1], oW[2] + (box.k0 + k) * sW[2] - c[2]], e = [dot(d, u), dot(d, v), dot(d, w)];
    for (let a = 0; a < 3; a++) { if (e[a] < lo[a]) lo[a] = e[a]; if (e[a] > hi[a]) hi[a] = e[a]; }
  }
  if (!(lo[0] < Infinity)) return { error: 'Pick the tooth first.' };
  const fromTop = seg.crown > 0, vox = Math.min(...vol.spacing); let h = Math.max(0.04, vox);
  // the grid: 1½ mm wider than the tooth all round and 3 mm past its root end
  const side = o.sidePad ?? 1.5, endPad = o.endPad ?? 3, pl = [side, side, fromTop ? endPad : 1], ph = [side, side, fromTop ? 1 : endPad], size = (hh) => [0, 1, 2].map((a) => Math.max(3, Math.ceil((hi[a] - lo[a] + pl[a] + ph[a]) / hh) + 1));
  while (size(h).reduce((p, x) => p * x, 1) > (o.maxVoxels ?? 6e6)) h *= 1.12;
  const [n0, n1, n2] = size(h), sl = n0 * n1, n = sl * n2, O = [0, 1, 2].map((a) => c[a] + (lo[0] - pl[0]) * u[a] + (lo[1] - pl[1]) * v[a] + (lo[2] - pl[2]) * w[a]);
  const I = new Int16Array(n), inT = new Uint8Array(n);
  for (let k = 0; k < n2; k++) for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) {
    const x = O[0] + h * (i * u[0] + j * v[0] + k * w[0]), y = O[1] + h * (i * u[1] + j * v[1] + k * w[1]), z = O[2] + h * (i * u[2] + j * v[2] + k * w[2]), q = i + n0 * j + sl * k;
    I[q] = Math.round(sampleAt(vol, x, y, z));
    const a = Math.round((x - oW[0]) / sW[0]) - box.i0, b = Math.round((y - oW[1]) / sW[1]) - box.j0, cc = Math.round((z - oW[2]) / sW[2]) - box.k0;
    inT[q] = a >= 0 && b >= 0 && cc >= 0 && a < box.nx && b < box.ny && cc < box.nz && lab[a + box.nx * (b + box.ny * cc)] ? 1 : 0;
  }
  let t0 = n2, t1 = -1; for (let k = 0; k < n2; k++) { let any = 0; for (let r = 0; r < sl && !any; r++) any = inT[k * sl + r]; if (any) { if (k < t0) t0 = k; t1 = k; } }   // the tooth's ends along its axis
  if (t1 < 0) return { error: 'Pick the tooth first.' };
  const rootEnd = fromTop ? t0 : t1, crownTip = fromTop ? t1 : t0, ap = fromTop ? -1 : 1, cej = Math.round(crownTip + 0.42 * (rootEnd - crownTip)), inCrown = (k) => (fromTop ? k >= cej : k <= cej), grid = { n: [n0, n1, n2], h, O, u, v, w };
  const disc = (r) => { const d = []; for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (a * a + b * b <= r * r + 0.5) d.push(a, b); return Int8Array.from(d); }, st = [];
  // ── inside the tooth: its outline in each slice with gaps of up to ½ mm closed (no wider: the gap between two roots is not a
  //    canal), and everything that outline rings (the pulp).
  //    Under the tip of a root — a small piece with nothing of the tooth below it — 2 mm further (2): the tooth's outline may
  //    stop short of a root's end, where the root lies in bone as bright as itself.
  //    A hollow with none of the tooth above it (towards the crown's tip) is not pulp: the dip between the cusps is ringed by
  //    them slice by slice, but it is open above ──
  const ins = new Uint8Array(n), rC = Math.max(1, Math.round(0.25 / h)), dC = disc(rC), A = new Uint8Array(sl), B = new Uint8Array(sl);
  for (let k = t0; k <= t1; k++) { const base = k * sl; A.fill(0);
    for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) if (inT[base + i + n0 * j]) for (let m = 0; m < dC.length; m += 2) { const ii = i + dC[m], jj = j + dC[m + 1]; if (ii >= 0 && jj >= 0 && ii < n0 && jj < n1) A[ii + n0 * jj] = 1; }
    solid2(A, n0, n1, B);
    for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const r = i + n0 * j; if (inT[base + r]) { ins[base + r] = 1; continue; } if (!B[r]) continue; let ok = true; for (let m = 0; m < dC.length && ok; m += 2) { const ii = i + dC[m], jj = j + dC[m + 1]; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1 || !B[ii + n0 * jj]) ok = false; } if (ok) ins[base + r] = 1; } }
  { const top = new Int32Array(sl).fill(-1); for (let k = t0; k <= t1; k++) for (let r = 0; r < sl; r++) if (inT[k * sl + r] && (top[r] < 0 || fromTop)) top[r] = k;   // (each column's own highest voxel of the tooth, crownwards)
    for (let k = t0; k <= t1; k++) for (let r = 0; r < sl; r++) { const q = k * sl + r; if (ins[q] && !inT[q] && (top[r] < 0 || (fromTop ? k > top[r] : k < top[r]))) ins[q] = 0; } }
  { const tipA = Math.round(4 / (h * h)), ext = Math.round(2 / h), seenS = new Uint8Array(sl);
    for (let k = t0; k <= t1; k++) { const base = k * sl, kb = k + ap; seenS.fill(0);
      for (let r0 = 0; r0 < sl; r0++) { if (ins[base + r0] !== 1 || seenS[r0]) continue; const comp = []; seenS[r0] = 1; st.push(r0);
        while (st.length) { const r = st.pop(), i = r % n0, j = (r / n0) | 0; comp.push(r); if (i > 0 && ins[base + r - 1] === 1 && !seenS[r - 1]) { seenS[r - 1] = 1; st.push(r - 1); } if (i < n0 - 1 && ins[base + r + 1] === 1 && !seenS[r + 1]) { seenS[r + 1] = 1; st.push(r + 1); } if (j > 0 && ins[base + r - n0] === 1 && !seenS[r - n0]) { seenS[r - n0] = 1; st.push(r - n0); } if (j < n1 - 1 && ins[base + r + n0] === 1 && !seenS[r + n0]) { seenS[r + n0] = 1; st.push(r + n0); } }
        if (comp.length > tipA) continue; let below = 0; if (kb >= 0 && kb < n2) for (const r of comp) if (ins[kb * sl + r] === 1) below++; if (below > 0.25 * comp.length) continue;
        for (const r of comp) for (let s = 1; s <= ext; s++) { const kk = k + ap * s; if (kk < 0 || kk >= n2 || ins[kk * sl + r]) break; ins[kk * sl + r] = 2; } } } }
  // ── levels ──
  const lv = seg.levels || {}, dentine = lv.dentine != null ? lv.dentine : seg.ref ?? seg.T + 500, softL = lv.soft != null ? lv.soft : windowPresets(vol).soft.l, pulp = Math.round(Math.min(softL, dentine - 300)), span = Math.max(1, dentine - pulp);
  const Dcap = lv.enamel != null ? (dentine + lv.enamel) / 2 : dentine + 0.35 * span, auto = Math.round(pulp + 0.5 * span), T = Math.round(o.T ?? auto), frac = Math.max(0.05, Math.min(0.97, (T - pulp) / span)), base0 = { T, auto, pulp, dentine };
  // the grey, evened out along the tooth and capped at what dentine may be (enamel is not a wall round anything)
  const Is = new Float32Array(n); for (let q = 0; q < n; q++) { if (!ins[q]) continue; const a = q >= sl ? I[q - sl] : I[q], b = q + sl < n ? I[q + sl] : I[q]; Is[q] = Math.min(Dcap, (a + 2 * I[q] + b) / 4); }
  // each slice's own dentine level (the wall of a hollow too wide to see across)
  const slLev = new Float32Array(n2).fill(NaN);
  for (let k = 0; k < n2; k++) { const vals = []; for (let r = 0; r < sl; r++) if (ins[k * sl + r] === 1) vals.push(Is[k * sl + r]); if (vals.length >= 12) { vals.sort((a, b) => a - b); slLev[k] = Math.min(vals[Math.floor(vals.length * 0.7)], dentine + 0.15 * span); } }   // (no brighter than dentine: a crown's slice is mostly enamel)
  { let last = dentine; for (let s = 0; s < n2; s++) { const k = fromTop ? n2 - 1 - s : s; if (slLev[k] === slLev[k]) last = slLev[k]; else slLev[k] = last; } }
  // ── the dip at every voxel ──
  const DIR = [[1, 0], [0, 1], [1, 1], [1, -1]], f = new Float32Array(n), wide = new Uint8Array(n), tW = 1 - frac, R1 = [0, 1].map((d) => Math.max(2, Math.round(1 / (h * (d ? Math.SQRT2 : 1))))), R2 = [0, 1].map((d) => Math.max(3, Math.round(6 / (h * (d ? Math.SQRT2 : 1))))), wd = [0, 0, 0, 0];
  const sideMax = (q, i, j, a, b, R) => { let m = -Infinity; for (let s = 1; s <= R; s++) { const ii = i + s * a, jj = j + s * b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) break; const r = q + s * (a + n0 * b); if (!ins[r]) break; if (Is[r] > m) m = Is[r]; } return m; };
  for (let k = 0; k < n2; k++) for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const q = i + n0 * j + sl * k; if (!ins[q]) continue;
    for (let d = 0; d < 4; d++) { const a = DIR[d][0], b = DIR[d][1], R = R1[d < 2 ? 0 : 1]; wd[d] = Math.min(sideMax(q, i, j, a, b, R), sideMax(q, i, j, -a, -b, R)); }
    let m1 = Infinity, m2 = Infinity; for (let d = 0; d < 4; d++) { if (wd[d] < m1) { m2 = m1; m1 = wd[d]; } else if (wd[d] < m2) m2 = wd[d]; }   // the second least: walled in three directions of the four
    let fv = m2 > Is[q] && m2 > pulp + 1 ? (m2 - Is[q]) / (m2 - pulp) : 0;
    // a wide hollow: dark against the slice's own dentine, and walled further off
    const L = slLev[k], f2 = (L - Is[q]) / Math.max(1, L - pulp);
    if (ins[q] === 1 && f2 >= Math.min(tW, 0.35) && f2 > fv) { const need = L - 0.3 * span; let ok = 0; for (let d = 0; d < 4; d++) { const a = DIR[d][0], b = DIR[d][1], R = R2[d < 2 ? 0 : 1]; if (sideMax(q, i, j, a, b, R) >= need && sideMax(q, i, j, -a, -b, R) >= need) ok++; } if (ok >= 3) fv = f2; }
    f[q] = Math.min(1.2, fv); if (ins[q] === 1 && fv >= tW) wide[q] = 1; }
  // (a single voxel of a wide hollow that noise left out — hollow on all four sides in its slice and above or below — belongs to it)
  for (let pass = 0; pass < 2; pass++) for (let k = 1; k < n2 - 1; k++) for (let j = 1; j < n1 - 1; j++) for (let i = 1; i < n0 - 1; i++) { const q = i + n0 * j + sl * k; if (!wide[q] && ins[q] === 1 && wide[q - 1] && wide[q + 1] && wide[q - n0] && wide[q + n0] && (wide[q - sl] || wide[q + sl])) wide[q] = 1; }
  // ── wide hollows: the pulp (chamber and wide canal) is the largest; others count when a canal leads to them ──
  const id = new Int32Array(n), list = [null];
  for (let q0 = 0; q0 < n; q0++) { if (!wide[q0] || id[q0]) continue; const L = list.length, P = { size: 0, crown: 0, vox: [] }; id[q0] = L; st.push(q0);
    while (st.length) { const q = st.pop(), i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; P.size++; P.vox.push(q); if (inCrown(k)) P.crown++;
      for (let dc = -1; dc <= 1; dc++) { const kk = k + dc; if (kk < 0 || kk >= n2) continue; for (let db = -1; db <= 1; db++) { const jj = j + db; if (jj < 0 || jj >= n1) continue; for (let da = -1; da <= 1; da++) { const ii = i + da; if (ii < 0 || ii >= n0) continue; const r = ii + n0 * jj + sl * kk; if (wide[r] && !id[r]) { id[r] = L; st.push(r); } } } } }
    list.push(P); }
  const minVox = Math.max(3, Math.ceil((o.minPiece ?? 0.1) / (h * h * h))); let ch = 0;
  for (let L = 1; L < list.length; L++) if (list[L].size >= minVox && (!ch || list[L].size > list[ch].size)) ch = L;
  const keep = new Uint8Array(n), anch = new Uint8Array(n), near = new Uint8Array(n), nid = new Int16Array(n), joined = new Uint8Array(list.length);
  const markN = (q, r, idn) => { const i = q % n0, j = ((q / n0) | 0) % n1, base = q - i - n0 * j; for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < n0 && jj < n1 && a * a + b * b <= r * r + 0.5) { const t = base + ii + n0 * jj; near[t] = 1; if (idn && !nid[t]) nid[t] = idn; } } };
  const mark = (arr, q, r, rz = 0) => { const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; for (let cz = -rz; cz <= rz; cz++) { const kk = k + cz; if (kk < 0 || kk >= n2) continue; for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < n0 && jj < n1 && a * a + b * b <= r * r + 0.5) arr[ii + n0 * jj + sl * kk] = 1; } } };
  // (round a wide hollow, as round a line, 0.6 mm counts as found already: the hollow's own shoulder dips too, and a line along it is not a second canal)
  const shell = o.shell === false ? 1 : Math.max(1, Math.round(0.6 / h));
  const by = new Uint8Array(n), rBy = Math.max(shell + 1, Math.round(1.4 / h));   // within 1.4 mm of what is found
  // (and how deep what is found there dips: the deepest within 1.4 mm in the same slice)
  const fby = new Float32Array(n), markBy = (q) => { const i = q % n0, j = ((q / n0) | 0) % n1, base = q - i - n0 * j, d = f[q]; for (let b = -rBy; b <= rBy; b++) { const jj = j + b; if (jj < 0 || jj >= n1) continue; for (let a = -rBy; a <= rBy; a++) { const ii = i + a; if (ii < 0 || ii >= n0 || a * a + b * b > rBy * rBy + 0.5) continue; const t = base + ii + n0 * jj; by[t] = 1; if (d > fby[t]) fby[t] = d; } } };
  const join = (L) => { if (!L || joined[L]) return; joined[L] = 1; for (const q of list[L].vox) { keep[q] = 1; mark(anch, q, Math.max(2, shell), 1); markN(q, shell, -1); markBy(q); } };
  join(ch);
  // (the chamber's roof: the slice furthest towards the crown in which the chamber is at least a quarter as large as in its
  //  largest slice — a horn above that is not the roof. A canal leaves the chamber's floor, so no line has any part within
  //  ½ mm of the roof's level, or beyond it: that is a horn of the chamber, or the crown's own grain)
  let kRoof = null; if (ch) { const area = new Int32Array(n2); let top = 0; for (const q of list[ch].vox) { const k = (q / sl) | 0; if (++area[k] > top) top = area[k]; } for (let k = 0; k < n2; k++) if (area[k] >= 0.25 * top && (kRoof == null || (k - kRoof) * ap < 0)) kRoof = k; }
  const kTopLine = kRoof == null ? null : kRoof + ap * Math.round(0.5 / h);
  // ── what noise alone looks like: the dips of plain dentine (most of the tooth). A line that picks the darkest of nine voxels
  //    at every step gathers, from noise alone, about what the darkest twentieth of them shows: that is the floor a canal's
  //    dip must stand above (with the threshold set higher, a little less) ──
  //    (not the dentine within 1 mm of a wide hollow: its flank dips too, and a tooth with wide canals has a great deal of it —
  //    counted as noise it raised the floor by a third, and a faint second canal was lost under it)
  const dv = []; { const flank = new Uint8Array(n), rF = Math.max(2, Math.round(1 / h)); if (o.flank !== false) for (let q = 0; q < n; q++) if (wide[q]) mark(flank, q, rF); const stp = 1 + ((n / 120000) | 0); for (let q = 0; q < n; q += stp) if (ins[q] === 1 && !wide[q] && !flank[q] && f[q] < 0.4) dv.push(f[q]); if (dv.length < 200) { dv.length = 0; for (let q = 0; q < n; q += stp) if (ins[q] === 1 && !wide[q] && f[q] < 0.4) dv.push(f[q]); } } dv.sort((a, b) => a - b);
  const pos = dv.filter((x) => x > 0), mf = pos.length ? pos[pos.length >> 1] : 0.02, qd = Math.max(0.8, Math.min(0.995, o.quantile ?? 0.95 - 0.25 * (frac - 0.5))), sf = dv.length ? dv[Math.floor((dv.length - 1) * 0.9)] : 0.04, delta = Math.max(0.02, dv.length ? dv[Math.floor((dv.length - 1) * qd)] : 0.06);
  // (only the middle of a dip counts — where it is deepest across the slice: the blurred flank of a canal is not a second canal beside it)
  const crest = new Uint8Array(n); for (let k = 0; k < n2; k++) for (let j = 1; j < n1 - 1; j++) for (let i = 1; i < n0 - 1; i++) { const q = i + n0 * j + sl * k, x = f[q]; if (x > 0 && x >= f[q - 1] && x >= f[q + 1] && x >= f[q - n0] && x >= f[q + n0] && x >= f[q - n0 - 1] && x >= f[q - n0 + 1] && x >= f[q + n0 - 1] && x >= f[q + n0 + 1]) crest[q] = 1; }
  // (a canal has dentine all round it: a dip within ⅓ mm of the tooth's own outline is its darker rim, or the ligament just
  //  outside it where the outline runs a little wide — not a canal, and it scores nothing)
  { const dR = disc(Math.max(1, Math.round(0.35 / h))); for (let k = 0; k < n2; k++) { const base = k * sl; for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const q = base + i + n0 * j; if (!crest[q] || wide[q]) continue;
        for (let m = 0; m < dR.length; m += 2) { const ii = i + dR[m], jj = j + dR[m + 1]; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1 || ins[base + ii + n0 * jj] !== 1) { crest[q] = 0; break; } } } } }
  // (how far each voxel lies inside the tooth's outline in its slice, in voxels — chamfer 3-4, so ¼ voxel or so out — and, below,
  //  how far the deepest voxel within 2 mm lies: a canal runs down the middle of its root, a dip that keeps to the outer part of it
  //  is the root's darker rim — the ligament's blur just inside the outline — however far it runs)
  const din = new Float32Array(n); { const BIG = 1e6; for (let k = 0; k < n2; k++) { const base = k * sl;
      for (let r = 0; r < sl; r++) din[base + r] = inT[base + r] ? BIG : 0;
      for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const q = base + i + n0 * j; if (!din[q]) continue; let m = din[q]; if (i > 0) m = Math.min(m, din[q - 1] + 3); else m = Math.min(m, 3); if (j > 0) m = Math.min(m, din[q - n0] + 3); else m = Math.min(m, 3); if (i > 0 && j > 0) m = Math.min(m, din[q - n0 - 1] + 4); if (i < n0 - 1 && j > 0) m = Math.min(m, din[q - n0 + 1] + 4); din[q] = m; }
      for (let j = n1 - 1; j >= 0; j--) for (let i = n0 - 1; i >= 0; i--) { const q = base + i + n0 * j; if (!din[q]) continue; let m = din[q]; if (i < n0 - 1) m = Math.min(m, din[q + 1] + 3); else m = Math.min(m, 3); if (j < n1 - 1) m = Math.min(m, din[q + n0] + 3); else m = Math.min(m, 3); if (i < n0 - 1 && j < n1 - 1) m = Math.min(m, din[q + n0 + 1] + 4); if (i > 0 && j < n1 - 1) m = Math.min(m, din[q + n0 - 1] + 4); din[q] = m; } } }
  const rDeep = Math.max(2, Math.round(2 / h)), deepAt = (p) => { const i = p % n0, j = ((p / n0) | 0) % n1, base = p - i - n0 * j; let m = 0; for (let b = -rDeep; b <= rDeep; b += 1) { const jj = j + b; if (jj < 0 || jj >= n1) continue; for (let a = -rDeep; a <= rDeep; a += 1) { const ii = i + a; if (ii < 0 || ii >= n0 || a * a + b * b > rDeep * rDeep) continue; const v = din[base + ii + n0 * jj]; if (v > m) m = v; } } return m; };
  // ── the canals: lines of dip from slice to slice (the best continuation worked out from the root end up), one after another ──
  const s = new Float32Array(n), V = new Float32Array(n), ptr = new Int8Array(n), paths = [], kA = fromTop ? 0 : n2 - 1, sup = Math.max(1, Math.round(0.6 / h)), minScore = (o.minScore ?? [2.2, 1.6, 1.2, 0.9, 0.65][Math.max(1, Math.min(5, Math.round(o.faint ?? 3))) - 1]) * (0.25 / h), maxPaths = o.maxPaths ?? 10, minRun = Math.max(2, Math.round((o.minRun ?? 1) / h)), twinRun = Math.max(minRun, Math.round(2 / h));
  for (let it = 0; it < maxPaths + 8 && paths.length < maxPaths; it++) {
    for (let q = 0; q < n; q++) s[q] = !ins[q] ? -Infinity : near[q] ? (keep[q] ? 0 : -0.01) : wide[q] || (crest[q] && !(o.flankGain === false && by[q] && f[q] < 0.5 * fby[q])) ? f[q] - delta : -0.5 * delta;   // (what is found already neither adds nor costs; a wide hollow not yet reached counts in full)
    for (let t = 0; t < n2; t++) { const k = kA - ap * t, kb = k + ap, base = k * sl;
      for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const q = base + i + n0 * j; if (!ins[q]) { V[q] = -Infinity; ptr[q] = -1; continue; } let best = 0, bp = -1;
        if (kb >= 0 && kb < n2) for (let db = -1; db <= 1; db++) { const jj = j + db; if (jj < 0 || jj >= n1) continue; for (let da = -1; da <= 1; da++) { const ii = i + da; if (ii < 0 || ii >= n0) continue; const val = V[kb * sl + ii + n0 * jj] - (da || db ? 0.004 : 0); if (val > best) { best = val; bp = (da + 1) + 3 * (db + 1); } } }
        V[q] = s[q] + best; ptr[q] = bp; } }
    // the best line that starts at the chamber or at a canal already found (anywhere, while there is nothing to start from)
    let q0 = -1, bv = minScore; const anchored = !!ch || paths.length > 0; for (let q = 0; q < n; q++) if (V[q] > bv && (!anchored || anch[q])) { bv = V[q]; q0 = q; }
    if (q0 < 0) break;
    const pts = []; let q = q0; for (;;) { pts.push(q); const bp = ptr[q]; if (bp < 0) break; const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; q = (i + (bp % 3) - 1) + n0 * (j + ((bp / 3) | 0) - 1) + sl * (k + ap); }
    let first = 0; while (first < pts.length - 1 && near[pts[first + 1]]) first++;   // (its run through what is already found is not part of it, but for the voxel it leaves from)
    if (ch) for (let a = pts.length - 1; a > first; a--) if (id[pts[a]] === ch) { first = a; break; }   // (nor is a line that comes up to the chamber from the crown's side: a canal leaves the chamber rootwards)
    let afloat = false; if (kTopLine != null && o.roof !== false && (((pts[first] / sl) | 0) - kTopLine) * ap < 0) { while (first < pts.length - 1 && (((pts[first] / sl) | 0) - kTopLine) * ap < 0) first++;
      afloat = !by[pts[first]]; }   // (what is left of it must still begin beside the chamber or a canal: within 1.4 mm)
    const run = pts.slice(first); let gain = 0, beside = 0, out = 0, own = 0, theirs = 0;
    for (const p of run) if (!near[p]) { gain += crest[p] || wide[p] ? f[p] - delta : -0.5 * delta; out++; if (!by[p]) continue; beside++;
      // (beside what is found already — within 1.4 mm of it: its own dip there, and the deepest dip of what it runs beside, in the same slice)
      const i = p % n0, j = ((p / n0) | 0) % n1, base = p - i - n0 * j; let fn = 0; for (let b = -rBy; b <= rBy; b++) { const jj = j + b; if (jj < 0 || jj >= n1) continue; for (let a = -rBy; a <= rBy; a++) { const ii = i + a; if (ii < 0 || ii >= n0 || a * a + b * b > rBy * rBy + 0.5) continue; const t = base + ii + n0 * jj; if (nid[t] && f[t] > fn) fn = f[t]; } }
      own += f[p]; theirs += fn; }
    // (a line that keeps within 1.4 mm of a hollow or canal already found for half its way or more, with a dip less than half as
    //  deep as that one's, is its flank — the blur of a wide canal dips beside it too, and so does the grain of the dentine a
    //  ribbon-shaped canal points into — not a canal of its own. A second canal close beside the first is another matter: two
    //  canals side by side in one narrow root, as in a lower incisor, lie hardly a millimetre apart all the way, and each dips
    //  about as deep as the other. Such a line is kept — if it runs 2 mm or more: a shorter dip close beside a canal is that
    //  canal's own width, a ribbon's other edge — where once it counted as a flank, and only a stray line was left to draw)
    let flank = o.flankLines !== false && out > 0 && ((beside > 0.45 * out && own < 0.5 * theirs) || (beside > 0.7 * out && out < twinRun));
    // (but a canal that carries on past the end of a hollow is not its flank: the search may bring it to the hollow along its side
    //  rather than to its tip, and that stretch is beside it. What lies beyond — from where the line is first more than 1.4 mm
    //  from all that is found — is judged on its own: as long as a line must be, as deep, and not itself beside anything)
    let tailFrom = -1;
    if (flank && o.flankTail !== false) { let lead = 0; while (lead < run.length && (near[run[lead]] || by[run[lead]])) lead++;
      let tg = 0, tb = 0, to = 0; for (let a = lead; a < run.length; a++) { const p = run[a]; if (near[p]) continue; to++; if (by[p]) tb++; tg += crest[p] || wide[p] ? f[p] - delta : -0.5 * delta; }
      if (lead > 0 && run.length - lead >= Math.max(minRun, twinRun) && tg >= minScore && tb <= 0.25 * to) { flank = false; tailFrom = lead; } }
    // (a faint line that keeps to the outer part of its root — over half its new course less than 60% of the way in from the
    //  outline to the root's middle, and its dip there under a fifth of the walls' contrast on average — is a shade in the
    //  root's rim, not a canal. A plain canal is never set aside for where it lies: in a molar's root, beside the trunk it
    //  leaves, the deepest point within 2 mm may be in the trunk)
    let rim = false; if (o.rimLines !== false && out > 0) { let lo = 0, cnt = 0, sf = 0; for (const p of run) { if (near[p]) continue; cnt++; sf += f[p]; const dp = deepAt(p); if (dp > 0 && din[p] < 0.6 * dp) lo++; } rim = lo > 0.5 * cnt && sf < 0.2 * cnt; }
    const okRun = run.length >= minRun && gain >= minScore && !flank && !afloat && !rim;
    // (a line put down as a flank is set aside only where it is beside what is found. The search may have brought a canal to the
    //  hollow it carries on from along that hollow's blurred side, not out of its end; set aside whole, it took the canal's true
    //  course beyond with it, and that canal was then left to the presumed course — or found, or not, as the tooth's outline
    //  shifted by a voxel with where it was tapped. What lies beyond stays free, to be found again, out of the hollow's end)
    for (const p of run) if (okRun || !flank || o.flankKeepTail === false || by[p]) markN(p, sup, okRun ? paths.length + 1 : 0);
    if (o.trace) o.trace({ run, gain, ok: okRun, flank, afloat, rim, first, pts, kTopLine, kRoof, ap, minScore, minRun, n0, n1, sl, beside, out, own, theirs, delta, tailFrom });
    if (!okRun) continue;
    for (const p of run) { mark(anch, p, 2, 1); markBy(p); if (id[p]) join(id[p]); else { const i = p % n0, j = ((p / n0) | 0) % n1; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < n0 && jj < n1) join(id[p + a + n0 * b]); } } }
    paths.push({ q: run, score: gain });
  }
  if (!ch && !paths.length) return { ...base0, grid, I, inT, f, error: 'No canal space shows inside this tooth: raise the canal threshold, or check the tooth was picked whole.' };
  // ── the roots, and the canals carried on to their ends ──
  //    A canal runs on to the end of its root whether the scan shows it or not. So: the pieces of the tooth in each slice are
  //    linked from slice to slice towards the root end, and a piece with nothing below it, at the end of 1½ mm of root of its
  //    own, is a root's tip. Where a line of dip gives out short of its root's tip, and for a root in which no canal was
  //    found, the most likely course is taken as far as ¾ mm from the tip: through what dip there is, otherwise down the
  //    middle of the root (o.reach === false: not done). Such a stretch counts as seen only where its dip stands above the
  //    noise; the rest is "presumed".
  const tips = [];
  if (o.reach !== false) {
    const comp = new Int32Array(n), CP = [null], dt = new Uint8Array(n);
    for (let k = t0; k <= t1; k++) { const base = k * sl; for (let r0 = 0; r0 < sl; r0++) { if (ins[base + r0] !== 1 || comp[base + r0]) continue; const c = { k, vox: [], up: [], down: [] }, L = CP.length; comp[base + r0] = L; st.push(r0);
        while (st.length) { const r = st.pop(), i = r % n0, j = (r / n0) | 0; c.vox.push(r);
          if (i > 0 && ins[base + r - 1] === 1 && !comp[base + r - 1]) { comp[base + r - 1] = L; st.push(r - 1); } if (i < n0 - 1 && ins[base + r + 1] === 1 && !comp[base + r + 1]) { comp[base + r + 1] = L; st.push(r + 1); }
          if (j > 0 && ins[base + r - n0] === 1 && !comp[base + r - n0]) { comp[base + r - n0] = L; st.push(r - n0); } if (j < n1 - 1 && ins[base + r + n0] === 1 && !comp[base + r + n0]) { comp[base + r + n0] = L; st.push(r + n0); } }
        CP.push(c); } }
    for (let L = 1; L < CP.length; L++) { const c = CP[L], kb = c.k + ap; if (kb < t0 || kb > t1) continue; const got = new Set(), base = kb * sl; for (const r of c.vox) { const d = comp[base + r]; if (d && !got.has(d)) { got.add(d); c.down.push(d); CP[d].up.push(L); } } }
    const depth = new Int32Array(CP.length); for (let a = 1; a < CP.length; a++) { const L = fromTop ? a : CP.length - a; let m = 0; for (const d of CP[L].down) if (depth[d] > m) m = depth[d]; depth[L] = m + 1; }
    // (how far each voxel lies inside its slice's outline, in tenths of a voxel)
    { const A = new Float32Array(sl); for (let k = t0; k <= t1; k++) { const base = k * sl; for (let r = 0; r < sl; r++) A[r] = ins[base + r] === 1 ? 1e3 : 0;
        for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const r = i + n0 * j; if (!A[r]) continue; let m = A[r]; m = Math.min(m, (i > 0 ? A[r - 1] : 0) + 1, (j > 0 ? A[r - n0] : 0) + 1, (i > 0 && j > 0 ? A[r - n0 - 1] : 0) + 1.414, (i < n0 - 1 && j > 0 ? A[r - n0 + 1] : 0) + 1.414); A[r] = m; }
        for (let j = n1 - 1; j >= 0; j--) for (let i = n0 - 1; i >= 0; i--) { const r = i + n0 * j; if (!A[r]) continue; let m = A[r]; m = Math.min(m, (i < n0 - 1 ? A[r + 1] : 0) + 1, (j < n1 - 1 ? A[r + n0] : 0) + 1, (i < n0 - 1 && j < n1 - 1 ? A[r + n0 + 1] : 0) + 1.414, (i > 0 && j < n1 - 1 ? A[r + n0 - 1] : 0) + 1.414); A[r] = m; }
        for (let r = 0; r < sl; r++) dt[base + r] = Math.min(250, Math.round(A[r] * 10)); } }
    const largestUp = (L) => { let up = CP[L].up[0]; for (const x of CP[L].up) if (CP[x].vox.length > CP[up].vox.length) up = x; return up; };
    const backN = Math.max(1, Math.round(0.75 / h)), minRoot = Math.max(3, Math.round(1.5 / h)), tipOf = new Map();
    for (let L = 1; L < CP.length; L++) { if (CP[L].down.length || inCrown(CP[L].k)) continue; let m = L, len = 1;
      while (CP[m].up.length && len < minRoot) { const up = largestUp(m); let deepest = true; for (const d of CP[up].down) if (d !== m && (depth[d] > depth[m] || (depth[d] === depth[m] && d < m))) deepest = false; if (!deepest) break; m = up; len++; }
      if (len < minRoot) continue;
      let S = L; for (let s2 = 0; s2 < backN && CP[S].up.length; s2++) S = largestUp(S);
      let md = 0; const bS = CP[S].k * sl; for (const r of CP[S].vox) if (dt[bS + r] > md) md = dt[bS + r];
      const tp = { L, S, k: CP[L].k, kS: CP[S].k, stop: CP[S].vox.filter((r) => dt[bS + r] >= 0.5 * md) }; tips.push(tp); tipOf.set(L, tp);
      // (where the root ends, for measuring: the middle of its last slice, half a slice on; and the middle of where a canal is carried to)
      const mid = (vx, k) => { let si = 0, sj = 0; for (const r of vx) { si += r % n0; sj += (r / n0) | 0; } si /= vx.length; sj /= vx.length; return [0, 1, 2].map((d) => O[d] + h * (si * u[d] + sj * v[d] + k * w[d])); };
      tp.stopP = mid(tp.stop.length ? tp.stop : CP[S].vox, CP[S].k);
      { // (the root's own axis over its last 2 mm — the middle of each slice of it, fitted with a straight line — carried to half a slice past its last: a last slice alone may hold only a sliver of the root, off to one side)
        const cs2 = []; let mm = L; for (let t2 = 0; t2 < Math.max(3, Math.round(2 / h)) && mm; t2++) { let si = 0, sj = 0; for (const r of CP[mm].vox) { si += r % n0; sj += (r / n0) | 0; } cs2.push([si / CP[mm].vox.length, sj / CP[mm].vox.length, CP[mm].k, CP[mm].vox.length]); if (!CP[mm].up.length) break; mm = largestUp(mm); }
        let sw = 0, sk = 0, skk = 0, si = 0, sj = 0, sik = 0, sjk = 0; for (const [ci, cj, ck, cn] of cs2) { const wt = Math.sqrt(cn); sw += wt; sk += wt * ck; skk += wt * ck * ck; si += wt * ci; sj += wt * cj; sik += wt * ci * ck; sjk += wt * cj * ck; }
        const kE = CP[L].k + 0.5 * ap, den = sw * skk - sk * sk, at = (s0, s1) => (Math.abs(den) > 1e-9 ? (s0 * skk - sk * s1) / den + (sw * s1 - sk * s0) / den * kE : s0 / sw);
        const ai = at(si, sik), aj = at(sj, sjk); tp.apexP = [0, 1, 2].map((d) => O[d] + h * (ai * u[d] + aj * v[d] + kE * w[d])); } }
    // the best course from a voxel down to a tip's end: what dip there is counts as in the search above; plain dentine costs
    // half the noise floor a voxel, up to three times that next to the root's surface; a step sideways costs a little
    const dC = 10 * Math.max(1, 0.75 / h), side = 0.1 * delta;
    const sF = (q) => (near[q] ? 0 : (crest[q] || wide[q]) && f[q] > delta ? f[q] - delta : -0.5 * delta * (1 + 2 * Math.max(0, 1 - dt[q] / dC)));
    const forcedFrom = (tp, kTop) => { const bS = tp.kS * sl; for (let r = 0; r < sl; r++) { V[bS + r] = -Infinity; ptr[bS + r] = -1; } for (const r of tp.stop) V[bS + r] = sF(bS + r);
      const steps = Math.abs(kTop - tp.kS); for (let t = 1; t <= steps; t++) { const k = tp.kS - ap * t, kb = k + ap, base = k * sl;
        for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const q = base + i + n0 * j; if (ins[q] !== 1) { V[q] = -Infinity; ptr[q] = -1; continue; } let best = -Infinity, bp = -1;
          for (let db = -1; db <= 1; db++) { const jj = j + db; if (jj < 0 || jj >= n1) continue; for (let da = -1; da <= 1; da++) { const ii = i + da; if (ii < 0 || ii >= n0) continue; const val = V[kb * sl + ii + n0 * jj] - (da || db ? side : 0); if (val > best) { best = val; bp = (da + 1) + 3 * (db + 1); } } }
          if (best > -Infinity) { V[q] = sF(q) + best; ptr[q] = bp; } else { V[q] = -Infinity; ptr[q] = -1; } } } };
    const follow = (q0) => { const pts = []; let q = q0; for (;;) { pts.push(q); const bp = ptr[q]; if (bp < 0) break; const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; q = (i + (bp % 3) - 1) + n0 * (j + ((bp / 3) | 0) - 1) + sl * (k + ap); } return pts; };
    const hollowAt = (q, r) => { const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; for (let c = -1; c <= 1; c++) { const kk = k + c; if (kk < 0 || kk >= n2) continue; for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const t = ii + n0 * jj + sl * kk; if (keep[t] && id[t]) return id[t]; } } return 0; };
    const lay = (run, idn) => { for (const p of run) { markN(p, sup, idn); mark(anch, p, 2, 1); markBy(p); if (id[p]) join(id[p]); } };
    // 1. each line found, on to the tip of the root it is in (or into another canal, where that is the likelier course)
    for (let a = 0; a < paths.length; a++) { const P = paths[a], e = P.q[P.q.length - 1], ke = (e / sl) | 0, L0 = comp[e]; if (!L0) continue;
      const cands = [], seenC = new Set([L0]), stack = [L0]; while (stack.length) { const L = stack.pop(), tp = tipOf.get(L); if (tp && (tp.kS - ke) * ap > backN) cands.push(tp); for (const d of CP[L].down) if (!seenC.has(d)) { seenC.add(d); stack.push(d); } }
      let best = null, bv = -Infinity; for (const tp of cands) { forcedFrom(tp, ke); if (V[e] > bv) { bv = V[e]; best = tp; } } if (!best) continue;
      if (cands.length > 1) forcedFrom(best, ke);
      const ext = follow(e).slice(1); let cut = 0; while (cut < ext.length && (!nid[ext[cut]] || nid[ext[cut]] === a + 1)) cut++;
      if (cut < ext.length && nid[ext[cut]] < 0) { ext.length = cut + 1; P.merged = true;   // it runs into a wide hollow: it ends there
        // (a short line that leaves a hollow only to come back to it is that hollow's own flank, not a canal)
        const h0 = hollowAt(P.q[0], shell + 2); if (h0 && h0 === hollowAt(ext[cut], shell + 1) && P.q.length + ext.length < Math.round(4 / h)) { P.drop = true; for (let q = 0; q < n; q++) if (nid[q] === a + 1) nid[q] = 0; continue; } }
      else if (cut < ext.length) { P.merged = true;   // it runs into another canal: drawn into that canal's own line, at no more than 45°
        const B = paths[nid[ext[cut]] - 1], qc = cut > 0 ? ext[cut - 1] : e, ic = qc % n0, jc = ((qc / n0) | 0) % n1, kc = (qc / sl) | 0, at = (k) => { let bq = -1, bd = Infinity; for (const q of B.q) { const d = Math.abs(((q / sl) | 0) - k); if (d < bd) { bd = d; bq = q; } } return bq; };
        const q1 = at(kc + ap), g = Math.max(1, Math.ceil(Math.max(Math.abs((q1 % n0) - ic), Math.abs((((q1 / n0) | 0) % n1) - jc)))), qt = at(kc + ap * g), kt = (qt / sl) | 0, it = qt % n0, jt = ((qt / n0) | 0) % n1, steps = (kt - kc) * ap; ext.length = cut;
        if (steps >= 1 && Math.max(Math.abs(it - ic), Math.abs(jt - jc)) <= steps) for (let t = 1; t <= steps; t++) ext.push(Math.round(ic + (it - ic) * t / steps) + n0 * Math.round(jc + (jt - jc) * t / steps) + sl * (kc + ap * t));
        if (!ext.length) continue; }
      else if (ext.length < minRun) continue;
      P.forcedFrom = P.q.length; for (const p of ext) P.q.push(p); lay(ext, a + 1); }
    // 2. a root no canal has reached (none ends within 1½ mm of its tip's end): from the chamber, or from the canal nearest at hand
    const served = new Set(); for (const P of paths) { if (P.drop) continue; let c = P.q.length - 1; while (c > 0 && !comp[P.q[c]]) c--; const e = P.q[c], ke = (e / sl) | 0, L0 = comp[e]; if (!L0) continue; const seenC = new Set([L0]), stack = [L0]; while (stack.length) { const L = stack.pop(), tp = tipOf.get(L); if (tp && (tp.kS - ke) * ap <= backN + 2) served.add(tp); for (const d of CP[L].down) if (!seenC.has(d)) { seenC.add(d); stack.push(d); } } }
    // (nor does a root need one whose wide canal — a hollow that was kept — itself reaches that far)
    for (const tp of tips) { if (served.has(tp)) continue; let m = tp.S; for (let t2 = 0; t2 <= backN; t2++) { const b = CP[m].k * sl; if (CP[m].vox.some((r) => keep[b + r])) { served.add(tp); break; } if (!CP[m].up.length) break; m = largestUp(m); } }
    for (const tp of tips) { if (served.has(tp)) continue;
      forcedFrom(tp, crownTip); let q0 = -1, bv = -Infinity; const steps = Math.abs(crownTip - tp.kS); for (let t = 1; t <= steps; t++) { const base = (tp.kS - ap * t) * sl; for (let r = 0; r < sl; r++) if (anch[base + r] && V[base + r] > bv) { bv = V[base + r]; q0 = base + r; } }
      if (q0 < 0) continue; const pts = follow(q0); let first = 0; for (let a = pts.length - 1; a > 0; a--) if (nid[pts[a]]) { first = a; break; }   // (from where it last leaves a hollow or a canal: what lies before is theirs)
      const run = pts.slice(first); if (run.length < minRun) continue;
      paths.push({ q: run, score: bv, forcedFrom: 0 }); lay(run, paths.length); }
  }
  for (let a = paths.length - 1; a >= 0; a--) if (paths[a].drop) paths.splice(a, 1);
  // ── each canal's width from the depth of its dip: a canal d across, blurred by the scan (σ), dips by 1 − exp(−d²/8σ²) ──
  const sig = o.psf ?? 1.25 * vox, mask = Uint8Array.from(keep), maskP = new Uint8Array(n), minR = o.minRadius ?? 0.1; let faint = 0, tubeVol = 0, presumed = 0;
  // ── each canal's own cross-section, slice by slice, from the dip round its line (o.outline: 'seen') ──
  // A canal is not round: oval, a ribbon, two canals and the web between them. Its shape in a slice is that of the darker patch
  // round its line: the voxels joined to the darkest point next to the line (within 2½ mm of it, inside the tooth) whose dip is
  // at least half as deep as there — the edge as the eye finds it. A canal narrower than the scan's blur looks wider than it is,
  // and is drawn as wide as it looks. A wide canal's edge too lies at half its own depth there. A point of a line whose dip does
  // not stand clear of the dentine's grain keeps its tube. (Without o.outline every narrow canal is a tube, its width from the
  // depth of its dip — round, but nearer the width of a canal narrower than the blur.)
  const seenO = o.outline === 'seen', outl = new Uint8Array(n), olv = new Float32Array(n), reachO = Math.max(3, Math.round((o.outlineReach ?? 2.5) / h)), floorO = Math.max(delta, mf + 2 * sf);
  const stampO = new Int32Array(sl), drawO = new Int32Array(sl); let stO = 0;
  const outlineAt = (k, ic, jc) => {
    const base = k * sl, i0 = Math.round(ic), j0 = Math.round(jc), blocked = (r) => !ins[base + r];
    let fc = -1, s0 = -1; for (let b = -2; b <= 2; b++) for (let c = -2; c <= 2; c++) { const ii = i0 + c, jj = j0 + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const r = ii + n0 * jj; if (!blocked(r) && f[base + r] > fc) { fc = f[base + r]; s0 = r; } }
    if (s0 < 0 || fc < floorO) return 0;
    const lev = Math.max(0.5 * Math.min(1, fc), floorO), R2 = reachO * reachO, near = (ii, jj) => (ii - i0) * (ii - i0) + (jj - j0) * (jj - j0) <= R2;
    let nd = 0; drawO[nd++] = s0; const st2 = ++stO; stampO[s0] = st2;   // (4-connected)
    for (let t = 0; t < nd; t++) { const r = drawO[t], i = r % n0, j = (r / n0) | 0;
      for (let d = 0; d < 4; d++) { const ii = i + (d === 0 ? 1 : d === 1 ? -1 : 0), jj = j + (d === 2 ? 1 : d === 3 ? -1 : 0); if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const r2 = ii + n0 * jj; if (stampO[r2] === st2) continue; stampO[r2] = st2;
        if (!near(ii, jj) || blocked(r2) || !(f[base + r2] >= lev)) continue; drawO[nd++] = r2; } }
    for (let t = 0; t < nd; t++) { const q = base + drawO[t]; if (!outl[q] || lev < olv[q]) olv[q] = lev; outl[q] = 1; }
    return nd; };
  for (const P of paths) { const m = P.q.length, fr = new Float32Array(m), r = new Float32Array(m), ij = new Float32Array(2 * m), kk = new Int32Array(m), pres = new Uint8Array(m), oa = new Float32Array(m); P.f = fr; P.r = r; P.ij = ij; P.k = kk; P.pres = pres; P.area = oa;
    // the line itself, evened out: from voxel to voxel it steps a whole voxel sideways or none; the canal does not
    for (let a = 0; a < m; a++) { const q = P.q[a]; ij[2 * a] = q % n0; ij[2 * a + 1] = ((q / n0) | 0) % n1; kk[a] = (q / sl) | 0; }
    for (let pass = 0; pass < 4; pass++) { const c = ij.slice(); for (let a = 1; a < m - 1; a++) { ij[2 * a] = (c[2 * a - 2] + 2 * c[2 * a] + c[2 * a + 2]) / 4; ij[2 * a + 1] = (c[2 * a - 1] + 2 * c[2 * a + 1] + c[2 * a + 3]) / 4; } }
    P.pts = Array.from({ length: m }, (_, a) => [0, 1, 2].map((d) => O[d] + h * (ij[2 * a] * u[d] + ij[2 * a + 1] * v[d] + kk[a] * w[d])));
    // a stretch that was carried on: seen where its own dip, over 1½ mm of it, stands above the noise — for at least 1 mm, and
    // by as much in all as a line found by its dip must. A presumed stretch shorter than 1 mm between two that are seen is seen
    if (P.forcedFrom != null) { const f0 = P.forcedFrom, Wn = Math.max(2, Math.round(0.75 / h)), ev = new Float32Array(m); for (let a = f0; a < m; a++) { const q = P.q[a]; ev[a] = keep[q] ? delta : crest[q] || wide[q] ? f[q] - delta : -0.5 * delta; }
      for (let a = f0; a < m; a++) { let sm = 0, cnt = 0; for (let b = Math.max(f0, a - Wn); b <= Math.min(m - 1, a + Wn); b++) { sm += ev[b]; cnt++; } pres[a] = sm / cnt > 0 ? 0 : 1; }
      const minS = Math.max(2, Math.round(1 / h));
      for (let a = f0; a < m;) { let b = a, gain = 0; while (b < m && pres[b] === 0) { gain += ev[b]; b++; } if (b > a && (b - a < minS || gain < minScore)) for (let c = a; c < b; c++) pres[c] = 1; a = Math.max(b, a) + (b === a ? 1 : 0); }   // (and it must stand out as a line found by its dip does)
      for (let a = f0; a < m;) { let b = a; while (b < m && pres[b] === 1) b++; if (b > a && b - a < minS && (b < m || P.merged) && (a > f0 || f0 > 0)) for (let c = a; c < b; c++) pres[c] = 0; a = Math.max(b, a) + (b === a ? 1 : 0); } }   // (or between one and the canal it runs into)
    // (the dip over 5 voxels of the line — not counting a wide hollow next to a narrow stretch: its depth is not that stretch's)
    for (let a = 0; a < m; a++) { let sm = 0, cnt = 0; for (let b = Math.max(0, a - 2); b <= Math.min(m - 1, a + 2); b++) { if (b !== a && keep[P.q[b]] && !keep[P.q[a]]) continue; sm += f[P.q[b]]; cnt++; } fr[a] = sm / cnt; const fe = Math.max(0, Math.min(0.6, fr[a] - mf)); r[a] = keep[P.q[a]] || pres[a] ? minR : Math.max(minR, Math.min(0.45, 0.5 * sig * Math.sqrt(-8 * Math.log(1 - fe)))); }   // (inside a wide hollow the hollow's own surface is drawn, not a tube)
    { const c = r.slice(); for (let a = 1; a < m - 1; a++) r[a] = (c[a - 1] + 2 * c[a] + c[a + 1]) / 4; }
    if (seenO) for (let a = 0; a < m; a++) if (!pres[a]) { const c = outlineAt(kk[a], ij[2 * a], ij[2 * a + 1]); if (c) { oa[a] = c * h * h; r[a] = minR; } }   // (its outline is drawn: its tube only keeps the line whole)
    for (let a = 0; a < m; a++) { const q = P.q[a]; if (pres[a]) { presumed += h; if (!mask[q]) maskP[q] = 1; continue; } if (!keep[q]) { faint += h; if (!oa[a]) tubeVol += Math.PI * r[a] * r[a] * h; } mask[q] = 1; maskP[q] = 0; if (!oa[a] && r[a] > 0.75 * h) mark(mask, q, 1); } }
  const lineMask = mask.slice();   // (the hollows and the lines: how many canals lie side by side is counted on these, before the outlines join them)
  let outN = 0; for (let q = 0; q < n; q++) if (outl[q] && ins[q]) { if (!keep[q]) outN++; mask[q] = 1; } else outl[q] = 0;
  for (let q = 0; q < n; q++) if (!ins[q]) mask[q] = maskP[q] = 0; else if (mask[q]) maskP[q] = 0;
  // ── what was found ──
  let count = 0, wideN = 0, c0 = n2, c1 = -1; const plo = [Infinity, Infinity, Infinity], phi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < n2; k++) for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const q = i + n0 * j + sl * k; if (!mask[q]) continue; count++; if (keep[q]) wideN++; if (k < c0) c0 = k; if (k > c1) c1 = k;
    for (let a = 0; a < 3; a++) { const x = O[a] + h * (i * u[a] + j * v[a] + k * w[a]); if (x < plo[a]) plo[a] = x; if (x > phi[a]) phi[a] = x; } }
  // its pieces (touching by a face, an edge or a corner)
  let pieces = 0; { const seenP = new Uint8Array(n); for (let q0 = 0; q0 < n; q0++) { if (!mask[q0] || seenP[q0]) continue; pieces++; seenP[q0] = 1; st.push(q0);
      while (st.length) { const q = st.pop(), i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; for (let dc = -1; dc <= 1; dc++) { const kk = k + dc; if (kk < 0 || kk >= n2) continue; for (let db = -1; db <= 1; db++) { const jj = j + db; if (jj < 0 || jj >= n1) continue; for (let da = -1; da <= 1; da++) { const ii = i + da; if (ii < 0 || ii >= n0) continue; const r = ii + n0 * jj + sl * kk; if (mask[r] && !seenP[r]) { seenP[r] = 1; st.push(r); } } } } } } }
  // along the axis: how many canals lie side by side at each level, and the most that last for ¾ mm of the root
  const fromRoot = (k) => (fromTop ? k - rootEnd : rootEnd - k) * h, levels = [], seenS = new Uint8Array(sl), fat = new Uint8Array(sl);
  for (let k = c0; k <= c1; k++) { fat.fill(0); seenS.fill(0); let cnt = 0;
    for (let r = 0; r < sl; r++) if (lineMask[k * sl + r]) { const i = r % n0, j = (r / n0) | 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < n0 && jj < n1) fat[ii + n0 * jj] = 1; } }
    for (let r0 = 0; r0 < sl; r0++) { if (!fat[r0] || seenS[r0]) continue; cnt++; seenS[r0] = 1; st.push(r0); while (st.length) { const r = st.pop(), i = r % n0, j = (r / n0) | 0; if (i > 0 && fat[r - 1] && !seenS[r - 1]) { seenS[r - 1] = 1; st.push(r - 1); } if (i < n0 - 1 && fat[r + 1] && !seenS[r + 1]) { seenS[r + 1] = 1; st.push(r + 1); } if (j > 0 && fat[r - n0] && !seenS[r - n0]) { seenS[r - n0] = 1; st.push(r - n0); } if (j < n1 - 1 && fat[r + n0] && !seenS[r + n0]) { seenS[r + n0] = 1; st.push(r + n0); } } }
    levels.push({ t: fromRoot(k), count: cnt, root: !inCrown(k) }); }
  const runL = Math.max(2, Math.round(0.75 / h)); let canals = 1;
  for (let m = 2; m <= 6; m++) { let len = 0, ok = false; for (const L of levels) { len = L.root && L.count >= m ? len + 1 : 0; if (len >= runL) { ok = true; break; } } if (ok) canals = m; else break; }
  const apexEnd = fromTop ? c0 : c1, crownEnd = fromTop ? c1 : c0;
  // all of it, presumed stretches too: how far it reaches and its bounds
  let a0 = c0, a1 = c1; const alo = plo.slice(), ahi = phi.slice();
  for (let k = 0; k < n2; k++) for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { if (!maskP[i + n0 * j + sl * k]) continue; if (k < a0) a0 = k; if (k > a1) a1 = k; for (let a = 0; a < 3; a++) { const x = O[a] + h * (i * u[a] + j * v[a] + k * w[a]); if (x < alo[a]) alo[a] = x; if (x > ahi[a]) ahi[a] = x; } }
  const out = { ...base0, by: 'tooth', mask, maskP, wide: keep, paths, f, I, inT, grid, tW, count, volume: (wideN + outN) * h * h * h + tubeVol, pieces, outline: seenO ? 'seen' : 'tube', outl: seenO ? outl : null, olv: seenO ? olv : null, lo: plo, hi: phi, loAll: alo, hiAll: ahi, length: (c1 - c0 + 1) * h, apexGap: Math.max(0, fromRoot(apexEnd)), apexGapAll: Math.max(0, fromRoot(fromTop ? a0 : a1)), crownGap: Math.abs(crownTip - crownEnd) * h, canals, levels, faint, presumed, roots: tips.length, tips: tips.map((tp) => ({ apex: tp.apexP, stop: tp.stopP })), ap, crownTip, rootEnd, psf: sig, voxel: vox, noise: { level: mf, spread: sf, floor: delta }, fine: null };
  // has(x, y, z) → 0 (not canal), 1 (canal seen in the scan) or 2 (a presumed stretch). Once canalField has been worked out
  // for it (out.fine), the answer is read between the voxels — the hollow's own smooth edge, and a narrow canal wherever the
  // slice, one voxel thick, touches its tube; before that, by voxel.
  out.has = (x, y, z) => { const d = [x - O[0], y - O[1], z - O[2]], a = dot(d, u), b = dot(d, v), c = dot(d, w), F = out.fine;
    if (F) { const fx = (a - F.off[0]) / F.h, fy = (b - F.off[1]) / F.h, fz = (c - F.off[2]) / F.h, [m0, m1, m2] = F.n; if (fx < 0 || fy < 0 || fz < 0 || fx > m0 - 1 || fy > m1 - 1 || fz > m2 - 1) return 0;
      const i = Math.min(m0 - 2, fx | 0), j = Math.min(m1 - 2, fy | 0), k = Math.min(m2 - 2, fz | 0), tx = fx - i, ty = fy - j, tz = fz - k, q = i + m0 * (j + m1 * k), ms = m0 * m1;
      const tri = (G) => ((G[q] * (1 - tx) + G[q + 1] * tx) * (1 - ty) + (G[q + m0] * (1 - tx) + G[q + m0 + 1] * tx) * ty) * (1 - tz) + ((G[q + ms] * (1 - tx) + G[q + ms + 1] * tx) * (1 - ty) + (G[q + ms + m0] * (1 - tx) + G[q + ms + m0 + 1] * tx) * ty) * tz;
      if (tri(F.Fw) < 0 || (F.Fo && tri(F.Fo) < 0)) return 1; if (tri(F.Ft) >= F.margin) return 0; return F.cls[Math.round(fx) + m0 * (Math.round(fy) + m1 * Math.round(fz))] === 2 ? 2 : 1; }
    const i = Math.round(a / h), j = Math.round(b / h), k = Math.round(c / h); if (i < 0 || j < 0 || k < 0 || i >= n0 || j >= n1 || k >= n2) return 0; const q = i + n0 * j + sl * k; return mask[q] ? 1 : maskP[q] ? 2 : 0; };
  return out;
}
/**
 * canalField(cs, o) → { F, n, h, Fw, Ft, cls, part(which), any }: the canals as a field for N.isoMesh, on a grid three times
 * as fine as the canal grid (twice for a large tooth) and only as large as the canals: below 0 inside. A wide hollow's
 * surface lies where its dip is at the threshold (Fw); a narrow canal is a tube of its own width round its line (Ft: the
 * distance to the nearest tube's surface; cls: that tube's kind, 1 seen, 2 presumed). F is all of it; part('seen') and
 * part('presumed') are the two apart, for drawing them apart (any.presumed: whether there is a presumed stretch at all).
 * It also gives cs.has its fine answer (cs.fine; o.keep === false: not) — a narrow canal counts wherever a slice one voxel
 * thick touches its tube (o.margin, default half a voxel). (Coordinates: canalToPatient.)
 */
export function canalField(cs, o = {}) {
  const { grid, f, wide, mask, paths, tW } = cs, [n0, n1, n2] = grid.n, h = grid.h, sl = n0 * n1, n = mask.length, maskP = cs.maskP;
  let b0 = [n0, n1, n2], b1 = [-1, -1, -1]; for (let q = 0; q < n; q++) if (mask[q] || (maskP && maskP[q])) { const p = [q % n0, ((q / n0) | 0) % n1, (q / sl) | 0]; for (let a = 0; a < 3; a++) { if (p[a] < b0[a]) b0[a] = p[a]; if (p[a] > b1[a]) b1[a] = p[a]; } }
  for (let a = 0; a < 3; a++) { b0[a] = Math.max(0, b0[a] - 2); b1[a] = Math.min(grid.n[a] - 1, b1[a] + 2); }
  const cells = (b1[0] - b0[0]) * (b1[1] - b0[1]) * (b1[2] - b0[2]), sub = o.sub ?? (cells * 27 <= 12e6 ? 3 : cells * 8 <= 16e6 ? 2 : 1), hf = h / sub, m = [0, 1, 2].map((a) => (b1[a] - b0[a]) * sub + 1), N3 = m[0] * m[1] * m[2], Fw = new Float32Array(N3), Ft = new Float32Array(N3).fill(1e3), cls = new Uint8Array(N3);
  // the wide hollows: the dip, where it belongs to one of them or lies next to one (elsewhere none). The surface is drawn a
  // little outside where the dip is at the threshold: a voxel only counts as hollow once the hollow covers most of it
  const lev = tW - 0.06, fk = new Float32Array(n); for (let q = 0; q < n; q++) { if (!wide[q]) continue; const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; for (let dc = -1; dc <= 1; dc++) { const kk = k + dc; if (kk < 0 || kk >= n2) continue; for (let db = -1; db <= 1; db++) { const jj = j + db; if (jj < 0 || jj >= n1) continue; for (let da = -1; da <= 1; da++) { const ii = i + da; if (ii < 0 || ii >= n0) continue; const r = ii + n0 * jj + sl * kk; fk[r] = wide[r] ? Math.max(f[r], tW + 0.02) : Math.min(f[r], lev - 0.02); } } } }
  // each canal's outline (segmentCanal: outl, and olv, the depth its slice was drawn at): its edge lies where the dip is at that
  // depth, read between the voxels — so a voxel only counts once the outline covers most of it. (go: above 0 inside)
  const OL = cs.outl, OV = cs.olv; let go = null;
  if (OL && OL.includes(1)) { go = new Float32Array(n).fill(-0.3);
    for (let q = 0; q < n; q++) { if (!OL[q]) continue; const lv = OV[q]; go[q] = Math.max(go[q], f[q] - lv, 0.02); const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0;
      for (let dc = -1; dc <= 1; dc++) { const kk = k + dc; if (kk < 0 || kk >= n2) continue; for (let db = -1; db <= 1; db++) { const jj = j + db; if (jj < 0 || jj >= n1) continue; for (let da = -1; da <= 1; da++) { const ii = i + da; if (ii < 0 || ii >= n0) continue; const r = ii + n0 * jj + sl * kk; if (!OL[r]) go[r] = Math.max(go[r], Math.min(f[r] - lv, -0.02)); } } } } }
  const Fo = go ? new Float32Array(N3) : null;
  for (let c = 0; c < m[2]; c++) { const zc = b0[2] + c / sub, k = Math.min(n2 - 2, Math.floor(zc)), tz = zc - k; for (let b = 0; b < m[1]; b++) { const yc = b0[1] + b / sub, j = Math.min(n1 - 2, Math.floor(yc)), ty = yc - j; for (let a = 0; a < m[0]; a++) {
    const xc = b0[0] + a / sub, i = Math.min(n0 - 2, Math.floor(xc)), tx = xc - i, q = i + n0 * j + sl * k;
    const tri = (G) => ((G[q] * (1 - tx) + G[q + 1] * tx) * (1 - ty) + (G[q + n0] * (1 - tx) + G[q + n0 + 1] * tx) * ty) * (1 - tz) + ((G[q + sl] * (1 - tx) + G[q + sl + 1] * tx) * (1 - ty) + (G[q + sl + n0] * (1 - tx) + G[q + sl + n0 + 1] * tx) * ty) * tz;
    const g = a + m[0] * (b + m[1] * c); Fw[g] = 0.75 * (lev - tri(fk)); if (Fo) Fo[g] = -0.75 * tri(go); } } }   // (¾ mm: about the width over which a blurred edge falls)
  // the narrow canals: tubes round their lines (each grid point keeps its nearest tube's kind: seen 1, presumed 2)
  const reach = Math.max(2 * hf, o.reach ?? 0.75 * (cs.voxel || h));
  for (const P of paths) for (let s = 0; s < P.q.length; s++) { const e = Math.min(P.q.length - 1, s + 1), ra = P.r[s], rb = P.r[e], kind = P.pres && P.pres[s] && P.pres[e] ? 2 : 1;
    const pa = [(P.ij[2 * s] - b0[0]) * h, (P.ij[2 * s + 1] - b0[1]) * h, (P.k[s] - b0[2]) * h], pb = [(P.ij[2 * e] - b0[0]) * h, (P.ij[2 * e + 1] - b0[1]) * h, (P.k[e] - b0[2]) * h], ab = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], L2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2], rr = Math.max(ra, rb) + reach;
    const lo3 = [0, 1, 2].map((a) => Math.max(0, Math.floor((Math.min(pa[a], pb[a]) - rr) / hf))), hi3 = [0, 1, 2].map((a) => Math.min(m[a] - 1, Math.ceil((Math.max(pa[a], pb[a]) + rr) / hf)));
    for (let c = lo3[2]; c <= hi3[2]; c++) for (let b = lo3[1]; b <= hi3[1]; b++) for (let a = lo3[0]; a <= hi3[0]; a++) { const x = a * hf - pa[0], y = b * hf - pa[1], z = c * hf - pa[2], t = L2 > 0 ? Math.max(0, Math.min(1, (x * ab[0] + y * ab[1] + z * ab[2]) / L2)) : 0, d = Math.hypot(x - t * ab[0], y - t * ab[1], z - t * ab[2]) - (ra + t * (rb - ra)), g = a + m[0] * (b + m[1] * c); if (d < Ft[g] - (kind === 2 && cls[g] === 1 ? 0.05 : 0)) { Ft[g] = d; cls[g] = kind; } } }
  grid.off = [b0[0] * h, b0[1] * h, b0[2] * h];
  // all of it (F), and its two parts for drawing apart: what the scan shows, and the presumed stretches
  const F = new Float32Array(N3); for (let g = 0; g < N3; g++) F[g] = Math.min(Fw[g], Ft[g], Fo ? Fo[g] : 1e3);
  const part = (which) => { const G = new Float32Array(N3); if (which === 'presumed') for (let g = 0; g < N3; g++) G[g] = cls[g] === 2 ? Ft[g] : 1e3; else for (let g = 0; g < N3; g++) G[g] = Math.min(Fw[g], cls[g] === 2 ? 1e3 : Ft[g], Fo ? Fo[g] : 1e3); return G; };
  if (o.keep !== false) cs.fine = { Fw, Ft, Fo, cls, n: m, h: hf, off: grid.off, margin: o.margin ?? 0.5 * (cs.voxel || h) };
  return { F, n: m, h: hf, Fw, Ft, Fo, cls, part, any: { presumed: cls.includes(2) } };
}
/** a canal mesh from N.isoMesh(canalField(cs)…) (millimetres in the canal grid's own frame) → the patient's coordinates */
export function canalToPatient(mesh, cs) {
  const { O, u, v, w } = cs.grid, off = cs.grid.off || [0, 0, 0], P = mesh.positions;
  for (let q = 0; q < P.length; q += 3) { const a = P[q] + off[0], b = P[q + 1] + off[1], c = P[q + 2] + off[2]; P[q] = O[0] + a * u[0] + b * v[0] + c * w[0]; P[q + 1] = O[1] + a * u[1] + b * v[1] + c * w[1]; P[q + 2] = O[2] + a * u[2] + b * v[2] + c * w[2]; }
  return mesh;
}
// ── measuring the canals ──
/** eigen-decomposition of a symmetric 3×3 [xx, xy, xz, yy, yz, zz] → { values, vectors } largest first (Jacobi) */
function eigSym3(m) {
  const a = [[m[0], m[1], m[2]], [m[1], m[3], m[4]], [m[2], m[4], m[5]]], V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    if (Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]) < 1e-14) break;
    for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = V[k][p], y = V[k][q]; V[k][p] = c * x - s * y; V[k][q] = s * x + c * y; }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  return { values: order.map((i) => a[i][i]), vectors: order.map((i) => [V[0][i], V[1][i], V[2][i]]) };
}
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len3 = (a) => Math.hypot(a[0], a[1], a[2]), unit3 = (a) => { const l = len3(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** the spread of points about their mean → { c, M ([xx, xy, xz, yy, yz, zz]) } */
function spread3(P, i0 = 0, i1 = P.length - 1) {
  const n = i1 - i0 + 1, c = [0, 0, 0]; for (let i = i0; i <= i1; i++) for (let d = 0; d < 3; d++) c[d] += P[i][d] / n;
  const M = [0, 0, 0, 0, 0, 0]; for (let i = i0; i <= i1; i++) { const x = P[i][0] - c[0], y = P[i][1] - c[1], z = P[i][2] - c[2]; M[0] += x * x; M[1] += x * y; M[2] += x * z; M[3] += y * y; M[4] += y * z; M[5] += z * z; }
  return { c, M };
}
/** a polyline (with a flag per point) as points ds mm apart along it → { P, F } (a stretch takes the lower flag of its two ends) */
function resampleLine(pts, flags, ds) {
  const m = pts.length, S = [0]; for (let i = 1; i < m; i++) S.push(S[i - 1] + len3(sub3(pts[i], pts[i - 1])));
  const L = S[m - 1], cnt = Math.max(2, Math.round(L / ds) + 1), P = [], F = []; let s0 = 0;
  for (let t = 0; t < cnt; t++) { const s = L * t / (cnt - 1); while (s0 < m - 2 && S[s0 + 1] < s) s0++; const seg = Math.max(1e-12, S[s0 + 1] - S[s0]), f = Math.max(0, Math.min(1, (s - S[s0]) / seg));
    P.push([0, 1, 2].map((d) => pts[s0][d] + f * (pts[s0 + 1][d] - pts[s0][d]))); F.push(f <= 0 ? flags[s0] : f >= 1 ? flags[s0 + 1] : Math.min(flags[s0], flags[s0 + 1])); }
  return { P, F, step: L / (cnt - 1) };
}
/** a line evened out over σ mm (points ds apart; its two ends stay put: the line is mirrored through them) */
function smoothLine(P, ds, sigma) {
  const m = P.length, r = Math.max(1, Math.round(sigma / ds)), R = 3 * r, wts = []; for (let t = -R; t <= R; t++) wts.push(Math.exp(-0.5 * (t / r) ** 2));
  const at = (i) => (i < 0 ? P[0].map((x, d) => 2 * x - P[Math.min(m - 1, -i)][d]) : i > m - 1 ? P[m - 1].map((x, d) => 2 * x - P[Math.max(0, 2 * (m - 1) - i)][d]) : P[i]);
  return P.map((_, i) => { if (i === 0 || i === m - 1) return P[i].slice(); const s = [0, 0, 0]; let ws = 0; for (let t = -R; t <= R; t++) { const q = at(i + t), wt = wts[t + R]; s[0] += wt * q[0]; s[1] += wt * q[1]; s[2] += wt * q[2]; ws += wt; } return [s[0] / ws, s[1] / ws, s[2] / ws]; });
}
const lineLength = (P, i0 = 0, i1 = P.length - 1) => { let s = 0; for (let i = i0 + 1; i <= i1; i++) s += len3(sub3(P[i], P[i - 1])); return s; };
/** canalLine(pts, flags) — a canal's middle as canalMeasure measures it: evened out over ½ mm (on points 0.1 mm apart), then
 *  points about ¼ mm apart → { P, F (a flag per point: the lower of those either side), step, length (mm, of the evened-out line) } */
export function canalLine(pts, flags = pts.map(() => 1)) {
  const fine = resampleLine(pts, flags, 0.1), sm = smoothLine(fine.P, fine.step, 0.5), cur = resampleLine(sm, fine.F, 0.25);
  return { P: cur.P, F: cur.F, step: cur.step, length: lineLength(sm) };
}
/**
 * canalCurve(P, ds) — how a canal bends, from points along its middle (P: [[x, y, z], …] from its entrance to its end, ds mm
 * apart, already evened out) → { angle (°), from (mm from the entrance to where it leaves its first course for good), radius
 * (mm: its tightest bend, through points 2 mm either side on the line evened out over 1 mm; null for a canal under 10°), radiusAt (mm from the end), third
 * ('coronal' | 'middle' | 'apical': where the tightest bend lies, or where it leaves its course), sShape } or null under 4 mm.
 * The angle is Schneider's, taken in three dimensions: between the line along the canal's coronal third and the line from where
 * the canal leaves that line for good (0.3 mm from it) to its end. A radiograph flattens a curve onto its film, so it shows the
 * same angle or less. S-shaped: seen square to the plane the canal best lies in, evened out over 1 mm and leaving out ½ mm at
 * either end, it bends 12° or more one way and then the other (and its angle is 10° or more).
 */
export function canalCurve(P, ds = 0.25) {
  const m = P.length, L = (m - 1) * ds; if (m < 3 || L < 4) return null;
  const nc = Math.min(m, Math.max(3, Math.round(Math.max(3, L / 3) / ds) + 1)), { c, M } = spread3(P, 0, nc - 1);
  let A = eigSym3(M).vectors[0]; if (dot(A, sub3(P[nc - 1], P[0])) < 0) A = A.map((x) => -x);
  const off = (p) => { const d = sub3(p, c), t = dot(d, A); return Math.hypot(d[0] - t * A[0], d[1] - t * A[1], d[2] - t * A[2]); };
  let iD = 0; for (let i = m - 1; i >= 0; i--) if (off(P[i]) <= 0.3) { iD = i; break; }
  let angle = 0; if (iD < m - 1) { iD = Math.min(iD, m - 1 - Math.round(1.5 / ds)); iD = Math.max(0, iD); const B = unit3(sub3(P[m - 1], P[iD])); angle = Math.acos(Math.max(-1, Math.min(1, dot(A, B)))) * 180 / Math.PI; }
  // the tightest bend
  const Q = smoothLine(P, ds, 1), k = Math.max(2, Math.round(2 / ds)); let rMin = Infinity, iR = -1;
  for (let i = k; i < m - k; i++) { const a = Q[i - k], b = Q[i], e = Q[i + k], ab = len3(sub3(a, b)), be = len3(sub3(b, e)), ea = len3(sub3(e, a)), ar = len3(cross(sub3(b, a), sub3(e, a))) / 2, R = ar > 1e-9 ? ab * be * ea / (4 * ar) : Infinity; if (R < rMin) { rMin = R; iR = i; } }
  const bent = angle >= 10 && iR >= 0 && rMin < 60, at = (bent ? iR : iD) * ds;
  // two bends, one way and then the other, seen square to the plane it best lies in
  const S = spread3(Q), E = eigSym3(S.M).vectors, step = Math.max(1, Math.round(1 / ds)), ang = [], skip = Math.round(0.5 / ds);
  for (let i = skip; i + step < m - skip; i += step) { const d = sub3(Q[i + step], Q[i]); ang.push(Math.atan2(dot(d, E[1]), dot(d, E[0]))); }
  const lobes = []; let cur = 0; for (let i = 1; i < ang.length; i++) { let d = ang[i] - ang[i - 1]; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); d *= 180 / Math.PI; if (cur !== 0 && Math.sign(d) !== Math.sign(cur) && Math.abs(d) >= 0.5) { lobes.push(cur); cur = d; } else cur += d; }
  lobes.push(cur); const big = []; for (const x of lobes) { if (Math.abs(x) < 4) { if (big.length) big[big.length - 1] += x; continue; } if (big.length && Math.sign(big[big.length - 1]) === Math.sign(x)) big[big.length - 1] += x; else big.push(x); }
  if (canalCurve.debug) canalCurve.debug(big, lobes);
  return { angle, from: iD * ds, radius: bent ? rMin : null, radiusAt: bent ? L - iR * ds : null, third: at < L / 3 ? 'coronal' : at < 2 * L / 3 ? 'middle' : 'apical', sShape: angle >= 10 && big.some((x) => x >= 12) && big.some((x) => x <= -12) };
}
/**
 * canalMeasure(cs, o) — the canals of a tooth measured as for a root canal treatment, from segmentCanal's result (cs):
 *   · each canal is the course a file would take: from a reference point on the crown straight to where the canal leaves the
 *     pulp chamber (its entrance: the chamber's floor — rootwards from the pulp hollow's largest slice, the first slice in which
 *     it is under a quarter of that size), then along the middle of the canal to the end of its root (the tip of the root's
 *     outline). The canals are the lines segmentCanal found: each from the chamber, or from the canal it branches from, on
 *     into the canal it joins or to its root's end; a line from one canal to another (a web) or into a wide hollow is not one;
 *     a root that only a wide canal reaches has the middle of that hollow as its canal (and a line that leaves a hollow deep
 *     in the root begins with the hollow's middle above it); and a canal seen in the slices that none of those follows (a
 *     wide canal no line was drawn down, as it fades before the root's end another canal reached) is one too: below the
 *     chamber's floor, patches no course passes within 0.6 mm of, joined slice to slice, 2 mm long or more, and not run
 *     alongside by a course — on from the canal it leaves where it begins below the floor, and on to its root's end where
 *     it fades, presumed, joining the canal that reaches that end at no more than 45° to the axis (or straight, if that
 *     stays in the tooth);
 *   · every course is moved to the middle of its own patch of each slice below the floor (split from a neighbouring
 *     course's half way between them; within 2½ mm), its moves evened out along it over a millimetre either way;
 *   · the reference point for each canal: one given for it (o.refs: [{ p, at }], the one whose at lies within 2 mm of the
 *     canal's entrance), or one given for every canal (o.ref); otherwise its cusp tip, as an MB canal is measured from the MB
 *     cusp: of the crown's cusp tips (its highest points, each the highest within 1½ mm of the crown's height over the tooth's
 *     axis, no more than 3 mm below its top, standing 0.35 mm above the crown round it), those lying the same way round the crown as the canal lies among the canals (within
 *     30° of the nearest in direction, from the cusps' middle), and of those the nearest its entrance seen down the axis
 *     (within 6 mm); for a lone canal, the cusp tip nearest its entrance (within 4½ mm); failing one, the crown's highest
 *     point within 2½ mm of the axis through the entrance;
 *   · lengths run along the middle of the canal evened out over ½ mm; the width across it is the canal's own patch of the slice
 *     as the scan shows it (split from a neighbour's half way between them), seen square to the canal, at the middle of each
 *     of its thirds: the widest and narrowest it measures across. A canal narrower than the scan's blur (limit, its width at
 *     half height: about 3 voxels) shows as about that wide; its curve: canalCurve, to the end of the canal as drawn (not the
 *     last short stretch, of 1½ mm or less, on to the root's end).
 *   · a root's end set by hand (o.apex: points) that lies within 4 mm of where a canal ends is that canal's end instead.
 * → { canals: [{ pts (its middle from the entrance to the root's end, about ¼ mm apart), seen (per point: 1 seen, 0 presumed),
 *     lead (its middle from the chamber's floor or its first line, crown first, to the entrance), entrance, end (where the
 *     canal drawn ends), apex (the root's end; null when none was found for it), ref, refAuto, toEntrance (mm, straight), length
 *     (mm, entrance to root end), total (reference to root end), presumed (mm), seenTo (mm from the last of it seen to the end),
 *     refHow ('cusp' | 'top' | 'tap' | 'tap-all'), cusp (index into cusps, or -1),
 *     reaches (whether a root's end was found for it), apexByHand, how: { from, into, led, seenOnly (found from the slices,
 *     not from a line) }, curve, widths: [{ third, at (mm from the entrance), major, minor, seen,
 *     joined }], off (where it lies across the tooth from the middle of all the canals, square to the tooth's axis; null for a
 *     single canal: for naming them), lines (indices of cs.paths it follows) }], up (the tooth's axis, towards the crown),
 *     cusps (the crown's cusp tips found), limit (mm), floor (the chamber floor's level: a point on the axis there, or null) }
 */
export function canalMeasure(cs, o = {}) {
  if (!cs || cs.error || !cs.paths || !cs.grid) return { canals: [], error: (cs && cs.error) || 'Find the canals first.' };
  const G = cs.grid, [n0, n1, n2] = G.n, h = G.h, sl = n0 * n1, n = sl * n2, { O, u, v, w } = G, ap = cs.ap || 1, wide = cs.wide, mask = cs.mask, inT = cs.inT, tips = cs.tips || [];
  const up = w.map((x) => -ap * x), wp = (i, j, k) => [0, 1, 2].map((d) => O[d] + h * (i * u[d] + j * v[d] + k * w[d]));
  const toG = (P) => { const d = sub3(P, O); return [dot(d, u) / h, dot(d, v) / h, dot(d, w) / h]; };
  const vox = cs.voxel || h, limit = 2.355 * (cs.psf || 1.25 * vox), ds = 0.25;
  // the pulp hollow (its largest piece) and its floor
  let floorK = null;
  if (wide) {
    const lab = new Int32Array(n), st = []; let L = 0, best = 0, bestN = 0;
    for (let q0 = 0; q0 < n; q0++) { if (!wide[q0] || lab[q0]) continue; L++; lab[q0] = L; st.push(q0); let cnt = 0;
      while (st.length) { const q = st.pop(), i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; cnt++;
        if (i > 0 && wide[q - 1] && !lab[q - 1]) { lab[q - 1] = L; st.push(q - 1); } if (i < n0 - 1 && wide[q + 1] && !lab[q + 1]) { lab[q + 1] = L; st.push(q + 1); }
        if (j > 0 && wide[q - n0] && !lab[q - n0]) { lab[q - n0] = L; st.push(q - n0); } if (j < n1 - 1 && wide[q + n0] && !lab[q + n0]) { lab[q + n0] = L; st.push(q + n0); }
        if (k > 0 && wide[q - sl] && !lab[q - sl]) { lab[q - sl] = L; st.push(q - sl); } if (k < n2 - 1 && wide[q + sl] && !lab[q + sl]) { lab[q + sl] = L; st.push(q + sl); } }
      if (cnt > bestN) { bestN = cnt; best = L; } }
    if (best) { const A = new Int32Array(n2); for (let q = 0; q < n; q++) if (lab[q] === best) A[(q / sl) | 0]++; let kM = 0; for (let k = 1; k < n2; k++) if (A[k] > A[kM]) kM = k;
      let k = kM; while (k >= 0 && k < n2 && A[k] >= 0.25 * A[kM]) k += ap; floorK = Math.max(0, Math.min(n2 - 1, k)); }
  }
  // (where a canal is taken to begin: the chamber's floor — but in a front tooth the wide canal narrows slowly, all the way down
  //  the root, and its floor so found can lie near the apex: so no deeper than 2 mm below the neck, 42% of the way from the
  //  crown's tip to the root's end)
  if (cs.crownTip != null && cs.rootEnd != null) { const cap = cs.crownTip + 0.42 * (cs.rootEnd - cs.crownTip) + ap * 2 / h; if (floorK == null || (floorK - cap) * ap > 0) floorK = Math.max(0, Math.min(n2 - 1, Math.round(cap))); }
  // the lines: where each starts (the chamber, or a line found before it) and where it ends (a line, a hollow, or free)
  const paths = cs.paths, NP = paths.length, pg = paths.map((P) => P.q.map((q, t) => [P.ij[2 * t], P.ij[2 * t + 1], P.k[t]]));
  const near = (g, b) => { let bt = -1, bd = Infinity; const A = pg[b]; for (let t = 0; t < A.length; t++) { const d = (A[t][0] - g[0]) ** 2 + (A[t][1] - g[1]) ** 2 + (A[t][2] - g[2]) ** 2; if (d < bd) { bd = d; bt = t; } } return { t: bt, d: Math.sqrt(bd) }; };
  const wideNear = (q, r) => { if (!wide) return false; const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; for (let c = -1; c <= 1; c++) { const kk = k + c; if (kk < 0 || kk >= n2) continue; for (let b = -r; b <= r; b++) { const jj = j + b; if (jj < 0 || jj >= n1) continue; for (let a = -r; a <= r; a++) { const ii = i + a; if (ii >= 0 && ii < n0 && wide[ii + n0 * jj + sl * kk]) return true; } } } return false; };
  const nearest = (g, skip, below = NP) => { let bb = -1, bt = -1, bd = Infinity; for (let b = 0; b < below; b++) { if (b === skip) continue; const r = near(g, b); if (r.d < bd) { bd = r.d; bb = b; bt = r.t; } } return { b: bb, t: bt, d: bd }; };
  const par = [], fin = [];
  for (let a = 0; a < NP; a++) { const P = paths[a], g0 = pg[a][0], ge = pg[a][pg[a].length - 1];
    if (wideNear(P.q[0], 2)) par.push({ kind: 'chamber' }); else { const r = nearest(g0, a, a); par.push(r.d <= 2.5 ? { kind: 'line', b: r.b, t: r.t } : { kind: 'none' }); }
    if (!P.merged) { fin.push({ kind: 'free' }); continue; }
    const r = nearest(ge, a); fin.push(r.d <= 1.5 ? { kind: 'line', b: r.b, t: r.t } : wideNear(P.q[P.q.length - 1], 1) ? { kind: 'hollow' } : r.d <= 2.5 ? { kind: 'line', b: r.b, t: r.t } : { kind: 'free' }); }
  const ptsOf = (a, t0, t1) => { const P = paths[a], out = []; for (let t = t0; t <= t1; t++) out.push({ p: P.pts[t], s: P.pres[t] ? 0 : 1, a }); return out; };
  const upChain = (a, d = 0) => { const pr = par[a]; return pr.kind !== 'line' || d > NP ? [] : upChain(pr.b, d + 1).concat(ptsOf(pr.b, 0, pr.t)); };
  const downChain = (a, d = 0) => { const e = fin[a]; if (e.kind !== 'line' || d > NP) return []; const m = paths[e.b].q.length; return ptsOf(e.b, Math.min(e.t + 1, m - 1), m - 1).concat(downChain(e.b, d + 1)); };
  // (a hollow's middle, climbing from a point beside it slice by slice to the level kTo: crown first)
  const stamp = new Int32Array(sl), stk = []; let sv = 0;
  const hollowLine = (g, kTo) => { const out = []; if (!wide || kTo == null) return out; let ci = g[0], cj = g[1]; const R = Math.ceil(2.5 / h), RL = Math.max(2, 1.2 / h);
    for (let k = Math.round(g[2]) - ap; (k - kTo) * ap >= 0 && k >= 0 && k < n2; k -= ap) { const base = k * sl, i0 = Math.round(ci), j0 = Math.round(cj); let s0 = -1, sd = Infinity;
      for (let b = -R; b <= R; b++) { const jj = j0 + b; if (jj < 0 || jj >= n1) continue; for (let a = -R; a <= R; a++) { const ii = i0 + a; if (ii < 0 || ii >= n0) continue; const r = ii + n0 * jj; if (wide[base + r] && a * a + b * b < sd) { sd = a * a + b * b; s0 = r; } } }
      if (s0 < 0) break; sv++; stamp[s0] = sv; stk.push(s0); let si = 0, sj = 0, cnt = 0;
      while (stk.length) { const r = stk.pop(), i = r % n0, j = (r / n0) | 0; si += i; sj += j; cnt++; const nb = [i > 0 ? r - 1 : -1, i < n0 - 1 ? r + 1 : -1, j > 0 ? r - n0 : -1, j < n1 - 1 ? r + n0 : -1];
        for (const r2 of nb) { if (r2 < 0 || stamp[r2] === sv || !wide[base + r2] || ((r2 % n0) - ci) ** 2 + (((r2 / n0) | 0) - cj) ** 2 > RL * RL) continue; stamp[r2] = sv; stk.push(r2); } }
      ci = si / cnt; cj = sj / cnt; out.push({ p: wp(ci, cj, k), s: 1 }); }
    return out.reverse(); };
  // the courses: each line's own, with the lines before and after it
  const routes = [];
  for (let a = 0; a < NP; a++) { const pr = par[a], e = fin[a];
    if ((pr.kind === 'line' && e.kind === 'line') || e.kind === 'hollow') continue;
    const pts = upChain(a).concat(ptsOf(a, 0, paths[a].q.length - 1), downChain(a)), lines = [...new Set(pts.map((x) => x.a))];
    routes.push({ pts, lines, own: (paths[a].q.length - 1) * h, from: pr.kind === 'line' ? 'canal' : pr.kind, into: e.kind === 'line' ? 'canal' : 'end' }); }
  const tipFor = (E) => { let bi = -1, bd = Infinity; tips.forEach((tp, i) => { const d1 = len3(sub3(E, tp.stop)), d2 = len3(sub3(E, tp.apex)); if ((d1 <= 2 || d2 <= 3) && d2 < bd) { bd = d2; bi = i; } }); return bi; };
  for (let r = routes.length - 1; r >= 0; r--) { const R = routes[r], E = R.pts[R.pts.length - 1].p, ti = tipFor(E); R.tip = ti >= 0 ? ti : null; if (ti < 0 && R.own < 3) routes.splice(r, 1); }
  // a root no line reaches, but a wide canal does
  const reached = new Set(routes.map((R) => R.tip).filter((x) => x != null));
  if (wide) tips.forEach((tp, ti) => { if (reached.has(ti)) return; const g = toG(tp.stop), r = Math.ceil(3 / h); let bq = null, bd = (3 / h) ** 2;
    for (let k = Math.max(0, Math.round(g[2]) - r); k <= Math.min(n2 - 1, Math.round(g[2]) + r); k++) for (let j = Math.max(0, Math.round(g[1]) - r); j <= Math.min(n1 - 1, Math.round(g[1]) + r); j++) for (let i = Math.max(0, Math.round(g[0]) - r); i <= Math.min(n0 - 1, Math.round(g[0]) + r); i++) {
      if (!wide[i + n0 * j + sl * k]) continue; const d = (i - g[0]) ** 2 + (j - g[1]) ** 2 + (k - g[2]) ** 2; if (d < bd) { bd = d; bq = [i, j, k]; } }
    if (!bq) return; const pts = hollowLine(bq, floorK).concat([{ p: wp(...bq), s: 1 }]); if (pts.length < 2) return;
    routes.push({ pts, lines: [], own: 0, tip: ti, hollow: true, from: 'chamber', into: 'end' }); reached.add(ti); });
  // (a root's end: where its tip was found — the inner part of its slices — carried on along its axis for as long as the tooth's
  //  outline goes on round that line, up to 2 mm: a thin root's inner part can give out a little before its outline does; no
  //  further, as an outline that has run on into the bone round the apex would take it)
  const toOutlineEnd = (tp) => { if (!inT) return tp.apex; let d = sub3(tp.apex, tp.stop); if (len3(d) < 0.2) return tp.apex; d = unit3(d); let last = tp.apex;
    for (let t = h / 2; t <= 2; t += h / 2) { const P = tp.apex.map((x, a) => x + t * d[a]), g = toG(P), i = Math.round(g[0]), j = Math.round(g[1]), k = Math.round(g[2]); let any = false;
      for (const [a2, b2, c2] of [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) { const ii = i + a2, jj = j + b2, kk = k + c2; if (ii >= 0 && jj >= 0 && kk >= 0 && ii < n0 && jj < n1 && kk < n2 && inT[ii + n0 * jj + sl * kk]) { any = true; break; } }
      if (!any) break; last = P; }
    return last; };
  // (a course's end: its root's end found, or a root's end set by hand within 4 mm of where it ends — the canal then runs to
  //  that point: cut short at the point of it nearest, or carried on)
  const finish = (R, pts, apex) => { let byHand = false;
    if (o.apex && o.apex.length) { const e = apex || pts[pts.length - 1].p; let bi = -1, bd = 4; o.apex.forEach((p, i) => { const dd = len3(sub3(p, e)); if (dd < bd) { bd = dd; bi = i; } });
      if (bi >= 0) { const A = o.apex[bi]; let ib = pts.length - 1, bd2 = Infinity; pts.forEach((x, i) => { const dd = len3(sub3(x.p, A)); if (dd < bd2) { bd2 = dd; ib = i; } }); pts = pts.slice(0, Math.max(1, ib + 1)); apex = A; byHand = true; } }
    const end = pts[pts.length - 1].p; if (apex && len3(sub3(apex, end)) > 0.2) pts.push({ p: apex, s: 0, fixed: true });
    R.full = pts; R.apex = apex; R.byHand = byHand; R.endP = end; };
  for (const R of routes) {
    let pts = R.pts.slice(); const apex = R.tip != null ? toOutlineEnd(tips[R.tip]) : null;
    // (from the chamber's floor: a course that begins below it begins with the hollow's middle above it)
    R.led = 0; const g0 = toG(pts[0].p); if (floorK != null && !R.hollow && (g0[2] - floorK) * ap * h > 2) { const hl = hollowLine(g0, floorK); if (hl.length) { pts = hl.concat(pts); R.led = hl.length; } }
    finish(R, pts, apex); }
  // the canal's own patch of each slice: the patches (4-connected, of what is drawn as seen) of a slice, labelled as needed
  const patchOf = new Map();
  const patches = (k) => { if (patchOf.has(k)) return patchOf.get(k); const lab = new Int32Array(sl), vox = [null], base = k * sl, st = [];
    if (mask) for (let r0 = 0; r0 < sl; r0++) { if (!mask[base + r0] || lab[r0]) continue; const id = vox.length, list = []; lab[r0] = id; st.push(r0);
      while (st.length) { const r = st.pop(), i = r % n0, j = (r / n0) | 0; list.push(r); for (const r2 of [i > 0 ? r - 1 : -1, i < n0 - 1 ? r + 1 : -1, j > 0 ? r - n0 : -1, j < n1 - 1 ? r + n0 : -1]) { if (r2 < 0 || lab[r2] || !mask[base + r2]) continue; lab[r2] = id; st.push(r2); } }
      vox.push(list); }
    const P = { lab, vox }; patchOf.set(k, P); return P; };
  // (the patch a course passes through: of those within 0.6 mm of it, the largest — a line drawn just beside a canal, its own thin
  //  tube apart from the canal's dark patch, belongs to that canal)
  const PR = Math.max(1.5, 0.6 / h), PRi = Math.ceil(PR);
  const patchAt = (k, gi, gj) => { const P = patches(k), i0 = Math.round(gi), j0 = Math.round(gj); let id = 0, bs = -1, bd = Infinity;
    for (let b = -PRi; b <= PRi; b++) for (let a = -PRi; a <= PRi; a++) { const ii = i0 + a, jj = j0 + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const l = P.lab[ii + n0 * jj]; if (!l) continue; const d = (ii - gi) ** 2 + (jj - gj) ** 2; if (d > PR * PR) continue; const sz = P.vox[l].length;
      if (sz > bs || (sz === bs && d < bd)) { bs = sz; bd = d; id = l; } }
    return id; };
  const deep = (k) => floorK == null || (k - floorK) * ap >= 0;
  // canals seen in the slices that no course follows: below the chamber's floor, patches no course passes through, joined
  // slice to slice where they touch, 2 mm or more long — a wide canal whose line was never drawn (it fades before its root's
  // end, which another canal of that root reached), or a canal that leaves one canal and joins it again
  const owned = (R2) => { const seen = new Set(); for (const R of R2) for (const x of R.full) { if (!x.s) continue; const g = toG(x.p), k = Math.round(g[2]); if (k < 0 || k >= n2 || !deep(k)) continue; const id = patchAt(k, g[0], g[1]); if (id) seen.add(k * 65536 + id); } return seen; };
  if (mask && floorK != null) {
    const own = owned(routes), par2 = new Map(), find = (x) => { while (par2.get(x) !== x) { par2.set(x, par2.get(par2.get(x))); x = par2.get(x); } return x; };
    const ks = []; for (let k = floorK; k >= 0 && k < n2 && (cs.rootEnd == null || (cs.rootEnd - k) * ap >= 0); k += ap) ks.push(k);
    for (const k of ks) { const P = patches(k); for (let id = 1; id < P.vox.length; id++) { const key = k * 65536 + id; if (own.has(key) || P.vox[id].length < 2) continue; par2.set(key, key);
      const kp = k - ap; if (!deep(kp) || kp < 0 || kp >= n2) continue; const Q = patches(kp); for (const r of P.vox[id]) { const l = Q.lab[r]; if (l && par2.has(kp * 65536 + l)) { const a = find(key), b = find(kp * 65536 + l); if (a !== b) par2.set(a, b); } } } }
    const groups = new Map(); for (const key of par2.keys()) { const g = find(key); (groups.get(g) || groups.set(g, []).get(g)).push(key); }
    for (const keys of groups.values()) { const byK = new Map(); let nv = 0; for (const key of keys) { const k = Math.floor(key / 65536), id = key % 65536; (byK.get(k) || byK.set(k, []).get(k)).push(id); nv += patches(k).vox[id].length; }
      if (byK.size * h < 2 || nv < 6) continue;
      const order = [...byK.keys()].sort((a, b) => (a - b) * ap); let pts = [], ci = null, cj = null;
      for (const k of order) { const P = patches(k); let best = null, bd = Infinity; for (const id of byK.get(k)) { let si = 0, sj = 0; for (const r of P.vox[id]) { si += r % n0; sj += (r / n0) | 0; } const c = [si / P.vox[id].length, sj / P.vox[id].length], d = ci == null ? -P.vox[id].length : (c[0] - ci) ** 2 + (c[1] - cj) ** 2; if (d < bd) { bd = d; best = c; } }
        ci = best[0]; cj = best[1]; pts.push({ p: wp(ci, cj, k), s: 1 }); }
      // (one that a course runs alongside, within a millimetre, for most of its length is that course's own canal, not another)
      { let near = 0; for (const x of pts) { const g = toG(x.p); if (routes.some((R2) => !R2.seenOnly && R2.full.some((y) => { const g2 = toG(y.p); return Math.abs(g2[2] - g[2]) < 0.5 && Math.hypot(g2[0] - g[0], g2[1] - g[1]) * h <= 1; }))) near++; } if (near >= 0.6 * pts.length) continue; }
      // (where it begins below the floor: on from the canal it leaves — the course passing nearest above its top)
      const k0 = order[0], R = { pts: null, lines: [], own: byK.size * h, from: 'chamber', into: 'end', seenOnly: true };
      if ((k0 - floorK) * ap * h > 1) { let bR = null, bt = -1, bd = (1.5 / h) ** 2; const g0 = toG(pts[0].p); for (const R2 of routes) R2.full.forEach((x, t) => { const g = toG(x.p); if (Math.abs(g[2] - (k0 - ap)) > 0.5) return; const d = (g[0] - g0[0]) ** 2 + (g[1] - g0[1]) ** 2; if (d < bd) { bd = d; bR = R2; bt = t; } });
        if (bR) { pts = bR.full.slice(0, bt + 1).filter((x) => x.s || !x.fixed).map((x) => ({ p: x.p, s: x.s })).concat(pts); R.from = 'canal'; R.lines = bR.lines.slice(); } }
      // (and on to a root's end: the nearest rootwards of where it is lost, within 12 mm — presumed: joining the canal that reaches
      //  that root's end, at no more than 45° to the tooth's axis, as two canals of one root so often do; else straight to it)
      const e = pts[pts.length - 1].p, ge = toG(e); let ti = -1, td = 12; tips.forEach((tp, i) => { const d = len3(sub3(tp.apex, e)); if ((toG(tp.apex)[2] - ge[2]) * ap > 0 && d < td) { td = d; ti = i; } });
      R.pts = pts; R.tip = ti >= 0 ? ti : null; let apex = ti >= 0 ? toOutlineEnd(tips[ti]) : null, tail = [];
      if (ti >= 0) { let bR = null, bt = -1, bl = Infinity;
        for (const R2 of routes) { if (R2.tip !== ti || R2.seenOnly) continue; R2.full.forEach((x, t) => { if (x.fixed) return; const g = toG(x.p), down = (g[2] - ge[2]) * ap * h, side = Math.hypot(g[0] - ge[0], g[1] - ge[1]) * h; if (down < 1.5 || side > down) return; const l = Math.hypot(down, side); if (l < bl) { bl = l; bR = R2; bt = t; } }); }
        if (bR) { tail = bR.full.slice(bt).filter((x) => !x.fixed).map((x) => ({ p: x.p, s: 0 })); apex = bR.apex; R.into = 'canal'; }
        else if (inT) { let inside = 0, cnt = 0; const A = apex; for (let t = 0; t <= 1; t += 0.05) { const g = toG(e.map((x, a) => x + t * (A[a] - x))), i = Math.round(g[0]), j = Math.round(g[1]), k = Math.round(g[2]); cnt++; if (i >= 0 && j >= 0 && k >= 0 && i < n0 && j < n1 && k < n2 && inT[i + n0 * j + sl * k]) inside++; }
          if (inside < 0.9 * cnt) { apex = null; R.tip = null; } } }   // (a straight run to that root's end that leaves the tooth — across a furcation — is no course: lost where it fades)
      finish(R, pts.concat(tail), apex); R.led = 0; routes.push(R); }
  }
  // each course moved to the middle of its own patch of each slice below the floor: the patch it passes through, split from a
  // neighbouring course's half way between them, within 2½ mm (three times over, as the middle moves)
  { const reach2 = (2.5 / h) ** 2, share2 = (0.4 / h) ** 2;
    for (let it = 0; it < 3; it++) { const byK = new Map();
      routes.forEach((R) => R.full.forEach((x) => { if (!x.s || x.fixed) return; const g = toG(x.p), k = Math.round(g[2]); if (k < 0 || k >= n2 || !deep(k)) return; (byK.get(k) || byK.set(k, []).get(k)).push({ x, g }); }));
      for (const [k, list] of byK) { const P = patches(k), groups = new Map();
        for (const it2 of list) { const id = patchAt(k, it2.g[0], it2.g[1]); if (id) (groups.get(id) || groups.set(id, []).get(id)).push(it2); }
        for (const [id, items] of groups) { const sites = []; for (const it2 of items) { const s2 = sites.find((s3) => (s3.g[0] - it2.g[0]) ** 2 + (s3.g[1] - it2.g[1]) ** 2 < share2); if (s2) s2.items.push(it2); else sites.push({ g: it2.g, items: [it2], si: 0, sj: 0, n: 0 }); }
          for (const r of P.vox[id]) { const i = r % n0, j = (r / n0) | 0; let bs = null, bd = reach2; for (const s3 of sites) { const d = (i - s3.g[0]) ** 2 + (j - s3.g[1]) ** 2; if (d < bd) { bd = d; bs = s3; } } if (bs) { bs.si += i; bs.sj += j; bs.n++; } }
          for (const s3 of sites) if (s3.n) { const c = wp(s3.si / s3.n, s3.sj / s3.n, k); for (const it2 of s3.items) { if (!it2.x.p0) it2.x.p0 = it2.x.p; it2.x.p = c; } } } } }
    // (each course's moves evened out along it over a millimetre either way: a patch split between two canals changes shape slice
    //  by slice, and its middle with it — a course zigzagging after those middles would measure longer than it is)
    const rr = Math.max(1, Math.round(1 / h));
    for (const R of routes) { const F = R.full, d = F.map((x) => (x.p0 ? sub3(x.p, x.p0) : null));
      F.forEach((x, t) => { if (!d[t]) return; const m = [0, 0, 0]; let n = 0; for (let u2 = Math.max(0, t - rr); u2 <= Math.min(F.length - 1, t + rr); u2++) { if (!d[u2]) continue; m[0] += d[u2][0]; m[1] += d[u2][1]; m[2] += d[u2][2]; n++; } x.p = x.p0.map((q, a) => q + m[a] / n); }); } }
  // each course measured
  const canals = [];
  for (const R of routes) {
    const pts = R.full, apex = R.apex, byHand = R.byHand, led = R.led || 0;
    const kk = pts.map((x) => toG(x.p)[2]); let iE = 0, E = pts[0].p;
    if (floorK != null) { const ix = kk.findIndex((k) => (k - floorK) * ap >= 0); if (ix > 0) { const f = (floorK - kk[ix - 1]) / ((kk[ix] - kk[ix - 1]) || 1); E = [0, 1, 2].map((d) => pts[ix - 1].p[d] + Math.max(0, Math.min(1, f)) * (pts[ix].p[d] - pts[ix - 1].p[d])); iE = ix; } else if (ix < 0) { iE = pts.length - 1; E = pts[iE].p; } }
    const lead = pts.slice(0, iE).map((x) => x.p).concat([E]), part = [E].concat(pts.slice(iE).map((x) => x.p)), fl = [pts[Math.min(iE, pts.length - 1)].s].concat(pts.slice(iE).map((x) => x.s));
    // (doubled points out)
    const P0 = [], F0 = []; part.forEach((p, i) => { if (P0.length && len3(sub3(p, P0[P0.length - 1])) < 0.01) { F0[F0.length - 1] = Math.min(F0[F0.length - 1], fl[i]); return; } P0.push(p); F0.push(fl[i]); });
    if (P0.length < 2) continue;
    const cur = canalLine(P0, F0), C = cur.P, Fc = cur.F, step = cur.step, length = cur.length;
    let presumed = 0, lastSeen = -1; for (let i = 1; i < C.length; i++) { if (!Fc[i]) presumed += step; } for (let i = C.length - 1; i >= 0; i--) if (Fc[i]) { lastSeen = i; break; }
    const seenTo = lastSeen < 0 ? length : (C.length - 1 - lastSeen) * step;
    // (the curve: to the end of the canal as drawn — the last short stretch on to the root's end, aimed at the middle of the
    //  root's last slices, can stand a few tenths of a millimetre to one side of the canal's own line and so seem a bend)
    const endP = R.endP; let iC = C.length - 1;
    if (apex && len3(sub3(apex, endP)) <= 1.5) { let bd = Infinity; C.forEach((p, i) => { const d = len3(sub3(p, endP)); if (d < bd) { bd = d; iC = i; } }); }
    canals.push({ pts: C, seen: Uint8Array.from(Fc), lead, entrance: E, end: R.endP, apex, reaches: !!apex, apexByHand: byHand, length, presumed, seenTo, step, curve: canalCurve(C.slice(0, iC + 1), step), lines: R.lines, hollow: !!R.hollow, how: { from: R.from, into: R.into, led, seenOnly: !!R.seenOnly }, ...(o.debug ? { moves: pts.filter((x) => x.p0).map((x) => [Math.round(toG(x.p)[2]), len3(sub3(x.p, x.p0))]) } : {}) });
  }
  // the reference point: given, or the crown's highest point over each canal
  const tooth = []; if (inT) for (let q = 0; q < n; q++) if (inT[q]) tooth.push(q);
  const crownOver = (E, d) => { let best = null, bt = 0; const R2 = 2.5 * 2.5, e0 = E[0] - O[0], e1 = E[1] - O[1], e2 = E[2] - O[2];
    for (const q of tooth) { const i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0, x = h * (i * u[0] + j * v[0] + k * w[0]) - e0, y = h * (i * u[1] + j * v[1] + k * w[1]) - e1, z = h * (i * u[2] + j * v[2] + k * w[2]) - e2, t = x * d[0] + y * d[1] + z * d[2];
      if (t <= bt) continue; if (x * x + y * y + z * z - t * t > R2) continue; bt = t; best = [i, j, k]; }
    return best ? wp(...best).map((x, a) => x + 0.5 * h * d[a]) : null; };
  // the width across each canal at the middle of its thirds
  const atLevel = (c, k) => { let bi = -1, bd = Infinity; c.pts.forEach((p, i) => { const d = Math.abs(toG(p)[2] - k); if (d < bd) { bd = d; bi = i; } }); return bd <= 0.6 ? c.pts[bi] : null; };
  const reachW = Math.ceil(2.5 / h), wst = new Int32Array(sl), wq = []; let wsv = 0;
  const widthAt = (c, s, third) => {
    const i = Math.max(0, Math.min(c.pts.length - 1, Math.round(s / c.step))), P = c.pts[i], res = { third, at: i * c.step, seen: false, joined: false, major: null, minor: null };
    if (!c.seen[i] || !mask) return res;
    const d = unit3(sub3(c.pts[Math.min(c.pts.length - 1, i + 2)], c.pts[Math.max(0, i - 2)])), g = toG(P), k = Math.round(g[2]); if (k < 0 || k >= n2) return res;
    const base = k * sl, i0 = Math.round(g[0]), j0 = Math.round(g[1]); let s0 = -1, sd = Infinity;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const ii = i0 + a, jj = j0 + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const r = ii + n0 * jj; if (mask[base + r] && a * a + b * b < sd) { sd = a * a + b * b; s0 = r; } }
    if (s0 < 0 || sd > 2.5) return res;
    const others = []; for (const c2 of canals) { if (c2 === c) continue; const p2 = atLevel(c2, k); if (!p2) continue; const g2 = toG(p2); if (Math.hypot(g2[0] - g[0], g2[1] - g[1]) * h < 0.4) continue; others.push(g2); }   // (a stretch two canals share is one canal there)
    wsv++; wst[s0] = wsv; wq.length = 0; wq.push(s0); const keep = [];
    for (let t = 0; t < wq.length; t++) { const r = wq[t], ii = r % n0, jj = (r / n0) | 0, own = (ii - g[0]) ** 2 + (jj - g[1]) ** 2;
      if (others.some((g2) => (ii - g2[0]) ** 2 + (jj - g2[1]) ** 2 < own)) { res.joined = true; continue; }
      keep.push([ii, jj]);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const i2 = ii + di, j2 = jj + dj; if (i2 < 0 || j2 < 0 || i2 >= n0 || j2 >= n1 || (i2 - i0) ** 2 + (j2 - j0) ** 2 > reachW * reachW) continue; const r2 = i2 + n0 * j2; if (wst[r2] === wsv || !mask[base + r2]) continue; wst[r2] = wsv; wq.push(r2); } }
    if (!keep.length) return res;
    if (keep.length <= 3) { res.seen = true; res.narrow = true; return res; }   // (only its line: no patch of its own in this slice)
    const e1 = unit3(cross(d, Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(d, e1); let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (const [ii, jj] of keep) { const x = sub3(wp(ii, jj, k), P), a = dot(x, e1), b = dot(x, e2); sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; }
    const m = keep.length, va = saa / m - (sa / m) ** 2 + h * h / 12, vb = sbb / m - (sb / m) ** 2 + h * h / 12, cab = sab / m - (sa / m) * (sb / m), tr = (va + vb) / 2, dd = Math.sqrt(((va - vb) / 2) ** 2 + cab * cab);
    res.seen = true; res.major = 4 * Math.sqrt(Math.max(0, tr + dd)); res.minor = 4 * Math.sqrt(Math.max(0, tr - dd)); return res; };
  for (const c of canals) c.widths = [['coronal', 1 / 6], ['middle', 1 / 2], ['apical', 5 / 6]].map(([t, f]) => widthAt(c, f * c.length, t));
  // where each lies across the tooth: at the level, below the floor, where the canals are furthest apart
  if (canals.length > 1) {
    const ks = canals.map((c) => c.pts.map((p) => toG(p)[2])), k0 = Math.max(...ks.map((k) => k[0] * ap)) * ap, k1 = Math.min(...ks.map((k) => k[k.length - 1] * ap)) * ap;
    const flat = (x) => { const t = dot(x, w); return [x[0] - t * w[0], x[1] - t * w[1], x[2] - t * w[2]]; };
    const pointAt = (c, ki, k) => { let bi = 0, bd = Infinity; ki.forEach((kv, i) => { const d = Math.abs(kv - k); if (d < bd) { bd = d; bi = i; } }); return c.pts[bi]; };
    let bestS = -1, bestP = null, bestK = null; for (let k = k0; (k1 - k) * ap >= 0; k += ap * Math.max(1, Math.round(0.5 / h))) { const P = canals.map((c, i) => pointAt(c, ks[i], k)), m = [0, 1, 2].map((d) => P.reduce((s, p) => s + p[d], 0) / P.length), sp = P.reduce((s, p) => s + len3(flat(sub3(p, m))), 0) / P.length; if (sp > bestS) { bestS = sp; bestP = P; bestK = k; } }
    if (!bestP) bestP = canals.map((c) => c.pts[Math.round(c.pts.length / 2)]);
    // (from the middle of the tooth's own cross-section at that level — the roots round their furcation — else of the canals: an
    //  upper molar's palatal canal lies far from the two buccal ones, and their own middle would drag towards it)
    let m = [0, 1, 2].map((d) => bestP.reduce((s, p) => s + p[d], 0) / bestP.length);
    if (inT && bestK != null) { const kq = Math.max(0, Math.min(n2 - 1, Math.round(bestK))); let si = 0, sj = 0, cnt = 0; for (let r = 0; r < sl; r++) if (inT[kq * sl + r]) { si += r % n0; sj += (r / n0) | 0; cnt++; } if (cnt) m = wp(si / cnt, sj / cnt, kq); }
    const mc = [0, 1, 2].map((d) => bestP.reduce((s2, p) => s2 + p[d], 0) / bestP.length); canals.forEach((c, i) => { c.off = flat(sub3(bestP[i], m)); c.offRel = flat(sub3(bestP[i], mc)); });   // (offRel: from the canals' own middle — two canals that share an entrance and part lower down lie either side of it)
    canals.sort((a, b) => Math.atan2(dot(a.off, v), dot(a.off, u)) - Math.atan2(dot(b.off, v), dot(b.off, u)));
  } else canals.forEach((c) => { c.off = null; });
  // the crown's cusp tips: the height of the crown over each column of the grid (along the tooth's axis, evened out over 0.4 mm),
  // its highest points — each the highest within 1½ mm, no more than 3 mm below the crown's top, standing 0.35 mm or more above
  // the crown 1½ mm round it — those within 1.2 mm of one another taken as one
  const cusps = [];
  if (tooth.length) { const top = new Float64Array(sl).fill(-Infinity); for (const q of tooth) { const r = q % sl, hh = -ap * ((q / sl) | 0); if (hh > top[r]) top[r] = hh; }
    let hmax = -Infinity; for (const x of top) if (x > hmax) hmax = x;
    const sm = new Float64Array(sl).fill(-Infinity), rs = Math.max(1, Math.round(0.4 / h)), rS = 2 * rs;
    for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const r = i + n0 * j; if (!(top[r] > hmax - 4 / h)) continue; let sw = 0, sv = 0;
      for (let b = -rS; b <= rS; b++) for (let a = -rS; a <= rS; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; const t2 = top[ii + n0 * jj]; if (!(t2 > hmax - 4 / h)) continue; const wt = Math.exp(-0.5 * (a * a + b * b) / (rs * rs)); sw += wt; sv += wt * t2; }
      sm[r] = sv / sw; }
    const R = Math.ceil(1.5 / h), found = [];
    for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const r = i + n0 * j, t = sm[r]; if (!(t > hmax - 3 / h) || !(top[r] > -Infinity)) continue; let isMax = true;
      for (let b = -R; b <= R && isMax; b++) for (let a = -R; a <= R; a++) { if (a * a + b * b > R * R) continue; const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= n0 || jj >= n1) continue; if (sm[ii + n0 * jj] > t) { isMax = false; break; } }
      if (!isMax) continue;
      // (and standing up as a cusp does: the crown 1½ mm round it at least 0.35 mm lower on the whole — not the top of a dome)
      let ring = 0, nr = 0; for (let a2 = 0; a2 < 12; a2++) { const ii = Math.round(i + (1.5 / h) * Math.cos(a2 * Math.PI / 6)), jj = Math.round(j + (1.5 / h) * Math.sin(a2 * Math.PI / 6)); const t2 = ii >= 0 && jj >= 0 && ii < n0 && jj < n1 && sm[ii + n0 * jj] > -Infinity ? sm[ii + n0 * jj] : hmax - 4 / h; ring += t2; nr++; }
      if (t - ring / nr >= 0.35 / h) found.push({ i, j, t: top[r] }); }
    const merged = []; for (const c of found) { const m = merged.find((x) => Math.hypot(x.i - c.i, x.j - c.j) * h < 1.2); if (m) { if (c.t > m.t) Object.assign(m, c); } else merged.push({ ...c }); }
    for (const m of merged) cusps.push(wp(m.i, m.j, -m.t / ap).map((x, a) => x + 0.5 * h * up[a])); }
  // the reference point for each canal: one given for it (o.refs: [{ p, at }] — the canal whose entrance lies within 2 mm of at),
  // or for every canal (o.ref); else the cusp tip nearest its entrance, seen down the tooth's axis (within 4½ mm); else the
  // crown's highest point over it
  const flatD = (a, b) => { const d = sub3(a, b), t = dot(d, w); return Math.hypot(d[0] - t * w[0], d[1] - t * w[1], d[2] - t * w[2]); };
  for (const c of canals) {
    let ref = null, how = 'cusp', cusp = -1;
    const mine = (o.refs || []).filter((x) => len3(sub3(x.at, c.entrance)) <= 2).sort((a, b) => len3(sub3(a.at, c.entrance)) - len3(sub3(b.at, c.entrance)))[0];
    if (mine) { ref = mine.p; how = 'tap'; } else if (o.ref) { ref = o.ref; how = 'tap-all'; }
    else if ((c.offRel || c.off) && len3(c.offRel || c.off) > 0.2 && cusps.length >= 2) {   // (the cusps lying the same way round the crown as the canal lies in the root — within 30° of the nearest in direction — and of those the nearest its entrance)
      const cc = [0, 1, 2].map((a) => cusps.reduce((s2, p) => s2 + p[a], 0) / cusps.length), flatV = (x) => { const t = dot(x, w); return [x[0] - t * w[0], x[1] - t * w[1], x[2] - t * w[2]]; };
      const dir = c.offRel || c.off, ang = cusps.map((p) => { const a = flatV(sub3(p, cc)), la = len3(a), lb = len3(dir); return la < 1e-6 ? 180 : Math.acos(Math.max(-1, Math.min(1, dot(a, dir) / (la * lb)))) * 180 / Math.PI; }), amin = Math.min(...ang);
      let bd = 6; cusps.forEach((p, i) => { if (ang[i] > amin + 30) return; const d = flatD(p, c.entrance); if (d < bd) { bd = d; cusp = i; } }); if (cusp >= 0) ref = cusps[cusp]; }
    else { let bd = 4.5; cusps.forEach((p, i) => { const d = flatD(p, c.entrance); if (d < bd && dot(sub3(p, c.entrance), up) > 0) { bd = d; cusp = i; } }); if (cusp >= 0) ref = cusps[cusp]; }
    if (!ref) { how = 'top'; ref = crownOver(c.entrance, up) || c.entrance; }
    c.ref = ref; c.refAuto = how === 'cusp' || how === 'top'; c.refHow = how; c.cusp = cusp; c.toEntrance = len3(sub3(ref, c.entrance)); c.total = c.toEntrance + c.length;
  }
  return { canals, cusps, up, limit, floor: floorK == null ? null : wp(n0 / 2, n1 / 2, floorK) };
}
/** vertex normals of a closed mesh (area-weighted, outwards for an outward-facing mesh) */
export function vertexNormalsOf(mesh) {
  const P = mesh.positions, I = mesh.indices, N = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) { const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2], ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; for (const v of [a, b, c]) { N[v] += nx; N[v + 1] += ny; N[v + 2] += nz; } }
  for (let v = 0; v < N.length; v += 3) { const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1; N[v] /= l; N[v + 1] /= l; N[v + 2] /= l; }
  return N;
}
/** Taubin smoothing in place (λ|μ): smooths the steps a voxel grid leaves without shrinking the shape */
export function taubin(mesh, iters = 6, lambda = 0.5, mu = -0.53) {
  const P = mesh.positions, I = mesh.indices, nV = P.length / 3, deg = new Uint32Array(nV + 1);
  for (let t = 0; t < I.length; t++) deg[I[t] + 1] += 2; for (let v = 0; v < nV; v++) deg[v + 1] += deg[v];
  const fill = deg.slice(0, nV), adj = new Uint32Array(deg[nV]); for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) { const a = I[t + e], b = I[t + (e + 1) % 3]; adj[fill[a]++] = b; adj[fill[b]++] = a; }
  const tmp = new Float32Array(P.length);
  for (let it = 0; it < 2 * iters; it++) {
    const f = it % 2 ? mu : lambda;
    for (let v = 0; v < nV; v++) { let x = 0, y = 0, z = 0; const s = deg[v], e = deg[v + 1]; for (let q = s; q < e; q++) { const u = 3 * adj[q]; x += P[u]; y += P[u + 1]; z += P[u + 2]; } const c = e - s || 1; tmp[3 * v] = P[3 * v] + f * (x / c - P[3 * v]); tmp[3 * v + 1] = P[3 * v + 1] + f * (y / c - P[3 * v + 1]); tmp[3 * v + 2] = P[3 * v + 2] + f * (z / c - P[3 * v + 2]); }
    P.set(tmp);
  }
  return mesh;
}
/** move every vertex out along its normal by dist mm (a uniform enlargement for small dist on a smooth closed mesh) */
export function offsetMesh(mesh, dist) { if (!dist) return mesh; const N = vertexNormalsOf(mesh), P = mesh.positions; for (let v = 0; v < P.length; v++) P[v] += N[v] * dist; return mesh; }

// ───────────────────────────── a surface scan lined up with the CBCT ─────────────────────────────
// An intraoral scan (or a scan of a model) shows the crowns and the gum; the CBCT shows the crowns too, as the edge between
// enamel and what is round it. So the scan is moved until its crowns lie on that edge. These functions hold no mesh code of
// their own: the suite's core.js (isoMesh, autoOrient, rigidFit, MeshBVH, THREE) is handed in as N, so that this file still
// loads with nothing beside it.
/**
 * scanReference(vol, N, o) → { mesh, bvh, T, h, lo, hi, arch, dist } | { error }: the CBCT's own surface round the teeth — where its
 * grey is half way between soft tissue and the brightest 4 cm³ of the scan (enamel) — as a mesh of h mm (0.4, or the scan's
 * voxel if larger; coarser for a very large field), with a tree for closest-point queries. It reaches 10 mm past the arch
 * (proposeArch) sideways and 24 mm above and below the level where the teeth are brightest. arch: { apex [x, y] (the front
 * of the arch line), x (the middle between its two ends), z (that level), points } or null where no arch shows.
 * dist: { D, n, h, o } — how far each point of a grid twice as coarse lies from the scan's enamel, for alignScan's search.
 */
export function scanReference(vol, N, o = {}) {
  const H = histogram(vol), P = windowPresets(vol, H), A = proposeArch(vol, H), [nx, ny, nz] = vol.dims, sp = vol.spacing, og = vol.origin, top = [og[0] + (nx - 1) * sp[0], og[1] + (ny - 1) * sp[1], og[2] + (nz - 1) * sp[2]];
  const T = Math.round(o.T ?? (A ? (P.soft.l + A.T) / 2 : (P.soft.l + P.teeth.l) / 2)); let lo = og.slice(), hi = top.slice(), arch = null;
  if (A) { const xs = A.points.map((p) => p[0]), ys = A.points.map((p) => p[1]), pad = o.pad ?? 10, zr = o.reach ?? 24; lo = [Math.max(og[0], Math.min(...xs) - pad), Math.max(og[1], Math.min(...ys) - pad), Math.max(og[2], A.z - zr)]; hi = [Math.min(top[0], Math.max(...xs) + pad), Math.min(top[1], Math.max(...ys) + pad), Math.min(top[2], A.z + zr)];
    const apex = A.points.reduce((a, b) => (b[1] < a[1] ? b : a)); arch = { apex, x: (A.points[0][0] + A.points[A.points.length - 1][0]) / 2, z: A.z, points: A.points }; }
  let h = o.h ?? Math.max(0.4, Math.min(...sp)); while ((hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]) / (h * h * h) > (o.maxCells ?? 7e6)) h *= 1.15;
  const f = surfaceField(vol, T, h, lo, hi), mesh = N.isoMesh(f.F, f.n[0], f.n[1], f.n[2], f.origin, f.h, { minVolume: o.minVolume ?? 20 });
  if (!mesh.indices.length) return { error: 'No tooth surface shows in this scan at its tooth level.' };
  const g = new N.THREE.BufferGeometry(); g.setAttribute('position', new N.THREE.BufferAttribute(mesh.positions, 3)); g.setIndex(new N.THREE.BufferAttribute(Uint32Array.from(mesh.indices), 1));
  // how far every point of a coarse grid (2h) lies from enamel — the brightest of the scan, as proposeArch found it — to
  // within a cell: for trying thousands of places quickly. (Enamel, not the surface above: that one has the jaw bone in it,
  // and a scan's gum set on the bone beneath it would look as good a fit as its crowns set on the crowns.)
  const hd = 2 * h, dn = [0, 1, 2].map((a) => Math.ceil((hi[a] - lo[a]) / hd) + 3), ds = dn[0] * dn[1], Dm = new Float32Array(ds * dn[2]).fill(1e3), V = mesh.positions;
  if (A) { const d = vol.data, i0 = lo.map((v, a) => Math.max(0, Math.floor((v - og[a]) / sp[a]))), i1 = hi.map((v, a) => Math.min(vol.dims[a] - 1, Math.ceil((v - og[a]) / sp[a])));
    for (let k = i0[2]; k <= i1[2]; k++) { const ck = Math.round((og[2] + k * sp[2] - lo[2]) / hd) + 1; for (let j = i0[1]; j <= i1[1]; j++) { const cj = Math.round((og[1] + j * sp[1] - lo[1]) / hd) + 1, row = nx * (j + ny * k); for (let i = i0[0]; i <= i1[0]; i++) if (d[row + i] >= A.T) Dm[Math.round((og[0] + i * sp[0] - lo[0]) / hd) + 1 + dn[0] * cj + ds * ck] = 0; } } }
  else for (let v = 0; v < V.length; v += 3) Dm[Math.round((V[v] - lo[0]) / hd) + 1 + dn[0] * (Math.round((V[v + 1] - lo[1]) / hd) + 1) + ds * (Math.round((V[v + 2] - lo[2]) / hd) + 1)] = 0;
  const nb = []; for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const off = a + dn[0] * b + ds * c; if (off < 0) nb.push([a, b, c, off, hd * Math.hypot(a, b, c)]); }
  for (const dir of [1, -1]) for (let kk = 0; kk < dn[2]; kk++) { const k = dir > 0 ? kk : dn[2] - 1 - kk; for (let jj = 0; jj < dn[1]; jj++) { const j = dir > 0 ? jj : dn[1] - 1 - jj; for (let ii = 0; ii < dn[0]; ii++) { const i = dir > 0 ? ii : dn[0] - 1 - ii, q = i + dn[0] * j + ds * k; let m = Dm[q]; if (m === 0) continue;
        for (const [a, b, c, off, w] of nb) { const i2 = i + dir * a, j2 = j + dir * b, k2 = k + dir * c; if (i2 < 0 || j2 < 0 || k2 < 0 || i2 >= dn[0] || j2 >= dn[1] || k2 >= dn[2]) continue; const v = Dm[q + dir * off] + w; if (v < m) m = v; } Dm[q] = m; } } }
  return { mesh, bvh: new N.MeshBVH(g), T, h, lo, hi, arch, dist: { D: Dm, n: dn, h: hd, o: [lo[0] - hd, lo[1] - hd, lo[2] - hd] } };
}
/**
 * The line along a row of teeth seen from the biting side, from points scattered over their crowns (xy: flat [x, y, …], the
 * front of the arch towards −y): the points are counted on a ½ mm map, and along rays from a point well back in the arch
 * the middle of what each ray meets is taken — as proposeArch does with the CBCT's bright band, so that the two lines can
 * be laid on each other. → a dense line [[x, y], …] (½ mm steps), or null
 */
function archOfPoints(xy) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < xy.length; i += 2) { if (xy[i] < x0) x0 = xy[i]; if (xy[i] > x1) x1 = xy[i]; if (xy[i + 1] < y0) y0 = xy[i + 1]; if (xy[i + 1] > y1) y1 = xy[i + 1]; }
  if (!(x1 > x0) || !(y1 > y0)) return null; const c = 0.5, nx = Math.ceil((x1 - x0) / c) + 5, ny = Math.ceil((y1 - y0) / c) + 5, ox = x0 - 2 * c, oy = y0 - 2 * c, D = new Float32Array(nx * ny);
  for (let i = 0; i < xy.length; i += 2) D[Math.round((xy[i] - ox) / c) + nx * Math.round((xy[i + 1] - oy) / c)]++;
  blur2(D, nx, ny, 3); blur2(D, nx, ny, 3);
  let W = 0, X = 0; const rowW = new Float64Array(ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const v = D[i + nx * j]; W += v; X += v * i; rowW[j] += v; } if (W <= 0) return null;
  const ci = X / W; let cj = 0, cum = 0; for (let j = 0; j < ny; j++) { cum += rowW[j]; if (cum >= 0.85 * W) { cj = j; break; } }
  const cx = ox + ci * c, cy = oy + cj * c, Rmax = Math.hypot(nx * c, ny * c), rays = [];
  const Dat = (x, y) => { const fx = (x - ox) / c, fy = (y - oy) / c; if (!(fx >= 0 && fy >= 0 && fx <= nx - 1 && fy <= ny - 1)) return 0; const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy)), tx = fx - i, ty = fy - j, q = i + nx * j; return (D[q] * (1 - tx) + D[q + 1] * tx) * (1 - ty) + (D[q + nx] * (1 - tx) + D[q + nx + 1] * tx) * ty; };
  for (let th = -115; th <= 115; th += 2.5) { const a = th * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a); let sw = 0, sr = 0; for (let r = 0; r < Rmax; r += 0.25) { const v = Dat(cx + r * dx, cy + r * dy); sw += v; sr += v * r; } rays.push({ dx, dy, w: sw, r: sw > 0 ? sr / sw : 0 }); }
  const ws = rays.filter((r) => r.w > 0).map((r) => r.w).sort((a, b) => a - b); if (!ws.length) return null; const med = ws[ws.length >> 1], keep = rays.filter((r) => r.w >= 0.2 * med); if (keep.length < 5) return null;
  const line = keep.map((r, i) => { let sm = 0, n = 0; for (let q = Math.max(0, i - 1); q <= Math.min(keep.length - 1, i + 1); q++) { sm += keep[q].r; n++; } return [cx + (sm / n) * r.dx, cy + (sm / n) * r.dy]; });
  const cv = archCurve(line, 0.5); return cv && cv.pts.length > 20 ? cv.pts : null;
}
/** the turn about the vertical and the shift that lay line A on line B (both [[x, y], …]): closest points, the nearest 80 % each round → { yaw (rad), tx, ty } */
function layLine(A, B) {
  const mean = (L) => { let x = 0, y = 0; for (const p of L) { x += p[0]; y += p[1]; } return [x / L.length, y / L.length]; }, ma = mean(A), mb = mean(B); let yaw = 0, tx = mb[0] - ma[0], ty = mb[1] - ma[1];
  for (let it = 0; it < 30; it++) { const c = Math.cos(yaw), s = Math.sin(yaw), pr = [];
    for (const p of A) { const x = c * p[0] - s * p[1] + tx, y = s * p[0] + c * p[1] + ty; let bd = Infinity, bj = 0; for (let j = 0; j < B.length; j++) { const d = (B[j][0] - x) ** 2 + (B[j][1] - y) ** 2; if (d < bd) { bd = d; bj = j; } } pr.push([p, B[bj], bd]); }
    pr.sort((u, v) => u[2] - v[2]); const use = pr.slice(0, Math.max(5, Math.floor(pr.length * 0.8))); let ax = 0, ay = 0, bx = 0, by = 0; for (const [a, b] of use) { ax += a[0]; ay += a[1]; bx += b[0]; by += b[1]; } ax /= use.length; ay /= use.length; bx /= use.length; by /= use.length;
    let sxx = 0, sxy = 0; for (const [a, b] of use) { const ux = a[0] - ax, uy = a[1] - ay, vx = b[0] - bx, vy = b[1] - by; sxx += ux * vx + uy * vy; sxy += ux * vy - uy * vx; }
    const ny2 = Math.atan2(sxy, sxx), nc = Math.cos(ny2), ns = Math.sin(ny2), ntx = bx - (nc * ax - ns * ay), nty = by - (ns * ax + nc * ay), moved = Math.abs(ny2 - yaw) * 30 + Math.abs(ntx - tx) + Math.abs(nty - ty); yaw = ny2; tx = ntx; ty = nty; if (moved < 1e-3) break; }
  return { yaw, tx, ty };
}
/**
 * alignScan(ref, mesh, N, o) — the rigid motion that puts a surface scan (mesh, in the coordinates of its own file) on the
 * CBCT (ref: scanReference).   o.jaw 'upper' | 'lower'.
 *   by itself (no o.start, no o.pairs): the scan is stood as the suite stands an arch (core's autoOrient: biting plane level,
 *     front forwards), its own arch line is laid on the CBCT's (so it sits right seen from above, and is turned right), and
 *     every place within reach of there is tried on a coarse map of distances to the CBCT's enamel — some 30,000 places:
 *     18 mm up and down of the level where the teeth are brightest (the two arches may be apart, with the mouth open),
 *     6 to 8 mm sideways, turned and nodded up to 12°. The best few are settled on that map in all six ways, and from
 *     the best three the scan's crowns (what lies within 7 mm of the biting plane) are drawn to the CBCT's surface by
 *     trimmed closest points: each round only the nearest 60 % of the points count (fewer if much of that band is gum),
 *     so the gum, which the CBCT's surface does not show, and a restoration that glares do not pull. The one whose
 *     crowns end closest is the answer.
 *   o.pairs [{ a: [x, y, z] on the scan, b: [x, y, z] in the CBCT }, …] (3 or more): the motion that puts each a on its b,
 *     and from there the same fine fit (o.refine === false: the points alone).
 *   o.start (Matrix4): the fine fit from there (after a nudge by hand).
 * → { matrix (THREE.Matrix4: scan → CBCT), how ('auto' | 'points' | 'fine'), ok (the fit is close: half the crown points
 *     within 0.35 mm and 55 % within ½ mm), fit: { median, p90, within03, within05 (shares), rms (of the points kept), n },
 *     oriented (the scan could be stood up by itself), starts (how many were tried) } | { error }
 */
export function alignScan(ref, mesh, N, o = {}) {
  const T3 = N.THREE, jaw = o.jaw === 'upper' ? 'upper' : 'lower', P = mesh.positions, nV = P.length / 3; if (nV < 50) return { error: 'This scan has too few points to line up.' };
  let O = null; try { O = o.orient === false ? null : N.autoOrient(mesh, jaw); } catch (_) { O = null; } const oriented = !!(O && O.ok);
  // the crowns: what lies within 7 mm of the biting plane, in the scan's own coordinates (all of the scan if it could not be stood up)
  const sel = [], top = [], tips = []; let ymin = Infinity;
  if (oriented) { const e = O.matrix.elements, band = o.band ?? 7; for (let v = 0; v < P.length; v += 3) { const x = P[v], y = P[v + 1], z = P[v + 2], zc = e[2] * x + e[6] * y + e[10] * z + e[14]; if (jaw === 'upper' ? zc < band : zc > -band) { sel.push(x, y, z); const yc = e[1] * x + e[5] * y + e[9] * z + e[13]; if (yc < ymin) ymin = yc; if (Math.abs(zc) < 5) top.push(e[0] * x + e[4] * y + e[8] * z + e[12], yc); if (Math.abs(zc) < (o.tipBand ?? 4.5)) tips.push(x, y, z); } } }
  if (sel.length < 600) { sel.length = 0; for (let v = 0; v < P.length; v++) sel.push(P[v]); }
  const nS = sel.length / 3, take = (n) => { const st = Math.max(1, Math.floor(nS / n)), out = []; for (let v = 0; v < nS; v += st) out.push(sel[3 * v], sel[3 * v + 1], sel[3 * v + 2]); return out; };
  const q = new T3.Vector3(), hit = {}, keepShare = o.keep ?? (oriented ? 0.6 : 0.45);
  const run = (M0, pts, iters, kp) => { let M = M0.clone(), rms = Infinity, it = 0; const n = pts.length / 3, dst = new Float64Array(n * 3), d = new Float64Array(n);
    for (; it < iters; it++) { const E = M.elements;
      for (let i = 0; i < n; i++) { const x = pts[3 * i], y = pts[3 * i + 1], z = pts[3 * i + 2]; q.set(E[0] * x + E[4] * y + E[8] * z + E[12], E[1] * x + E[5] * y + E[9] * z + E[13], E[2] * x + E[6] * y + E[10] * z + E[14]); ref.bvh.closestPointToPoint(q, hit); dst[3 * i] = hit.point.x; dst[3 * i + 1] = hit.point.y; dst[3 * i + 2] = hit.point.z; d[i] = hit.distance; }
      const lim = Float64Array.from(d).sort()[Math.min(n - 1, Math.floor(n * kp))], s2 = [], d2 = []; let ss = 0, m = 0;
      for (let i = 0; i < n; i++) if (d[i] <= lim) { s2.push(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]); d2.push(dst[3 * i], dst[3 * i + 1], dst[3 * i + 2]); ss += d[i] * d[i]; m++; }
      if (m < 6) break; const nr = Math.sqrt(ss / m), Mn = N.rigidFit(s2, d2), mv = Math.abs(Mn.elements[12] - M.elements[12]) + Math.abs(Mn.elements[13] - M.elements[13]) + Math.abs(Mn.elements[14] - M.elements[14]);
      M = Mn; if (Math.abs(rms - nr) < 2e-4 && mv < 2e-3) { rms = nr; break; } rms = nr; }
    return { M, rms, it }; };
  const measure = (M, from) => { const pts = from || take(4000), n = pts.length / 3, d = new Float64Array(n), E = M.elements; for (let i = 0; i < n; i++) { q.set(E[0] * pts[3 * i] + E[4] * pts[3 * i + 1] + E[8] * pts[3 * i + 2] + E[12], E[1] * pts[3 * i] + E[5] * pts[3 * i + 1] + E[9] * pts[3 * i + 2] + E[13], E[2] * pts[3 * i] + E[6] * pts[3 * i + 1] + E[10] * pts[3 * i + 2] + E[14]); ref.bvh.closestPointToPoint(q, hit); d[i] = hit.distance; }
    const s = Float64Array.from(d).sort(); let a = 0, b = 0; for (let i = 0; i < n; i++) { if (d[i] <= 0.3) a++; if (d[i] <= 0.5) b++; } return { median: s[n >> 1], p90: s[Math.floor(n * 0.9)], within03: a / n, within05: b / n, n }; };
  let best = null, how = 'auto', starts = 0;
  if (o.start || (o.pairs && o.pairs.length >= 3)) {
    let M0 = o.start ? o.start.clone() : null; how = o.start ? 'fine' : 'points';
    if (!M0) { const a = [], b = []; for (const pr of o.pairs) { a.push(...pr.a); b.push(...pr.b); } M0 = N.rigidFit(a, b); }
    best = o.refine === false ? { M: M0, rms: NaN } : run(run(M0, take(1500), 40, Math.max(0.3, keepShare - 0.15)).M, take(8000), 40, keepShare); starts = 1;
  } else {
    if (!oriented) return { error: 'This scan could not be stood up by itself (a part arch, or a scan with little of the teeth): line it up with matching points.', oriented };
    if (!ref.arch) return { error: 'No arch shows in the CBCT to set the scan on: line it up with matching points.', oriented };
    // the scan's own arch line laid on the CBCT's: about where the scan sits seen from above, and how it is turned
    const lineS = top.length > 400 ? archOfPoints(top) : null, cvB = archCurve(ref.arch.points, 0.5), lay = lineS && cvB ? layLine(lineS, cvB.pts) : { yaw: 0, tx: ref.arch.x, ty: ref.arch.apex[1] - (ymin + 3) };
    const base = new T3.Matrix4().makeTranslation(lay.tx, lay.ty, ref.arch.z).multiply(new T3.Matrix4().makeRotationZ(lay.yaw)).multiply(O.matrix), eb = base.elements;
    // From there every place within reach is tried on the coarse distance map: 6 mm either way sideways, 8 mm forwards and
    // back, 18 mm up and down (the arches may be apart), turned up to 12° and nodded up to 12° (the head is seldom held with
    // the biting plane level) — some 30,000 places, each scored by how many of 500 points on the tops of the crowns (within
    // 4½ mm of the biting plane) lie at the CBCT's enamel (a point a couple of mm off counts as lost, however far off).
    // The best few places are each settled in all six ways on the same map (a step either way in each, halving the steps
    // when none helps), and from there the crowns are drawn to the CBCT's surface by closest points.
    const cp = (() => { const n = tips.length / 3, st = Math.max(1, Math.floor(n / 500)), out = []; for (let v = 0; v < n; v += st) out.push(tips[3 * v], tips[3 * v + 1], tips[3 * v + 2]); return out.length >= 300 ? out : take(400); })(), nC = cp.length / 3, ux = new Float32Array(nC), uy = new Float32Array(nC), uz = new Float32Array(nC);
    const cx = lay.tx, cy = lay.ty, cz = ref.arch.z; for (let i = 0; i < nC; i++) { const x = cp[3 * i], y = cp[3 * i + 1], z = cp[3 * i + 2]; ux[i] = eb[0] * x + eb[4] * y + eb[8] * z + eb[12] - cx; uy[i] = eb[1] * x + eb[5] * y + eb[9] * z + eb[13] - cy; uz[i] = eb[2] * x + eb[6] * y + eb[10] * z + eb[14] - cz; }
    const { D: Dm, n: dn, h: hd, o: d0 } = ref.dist, ds = dn[0] * dn[1], sig2 = (o.sigma ?? 1) ** 2, rad = Math.PI / 180;
    // turned about the vertical (yaw), then nodded (pitch, about the side-to-side axis), then rolled (about front-to-back): Rz·Rx·Ry
    const rot = (yw, pt, rl) => { const a = Math.cos(yw * rad), b = Math.sin(yw * rad), c = Math.cos(pt * rad), d = Math.sin(pt * rad), e = Math.cos(rl * rad), f = Math.sin(rl * rad); return [a * e - b * d * f, -b * c, a * f + b * d * e, b * e + a * d * f, a * c, b * f - a * d * e, -c * f, d, c * e]; };
    const pose = (v) => { const R = rot(v[3], v[4], v[5]); return new T3.Matrix4().set(R[0], R[1], R[2], cx + v[0], R[3], R[4], R[5], cy + v[1], R[6], R[7], R[8], cz + v[2], 0, 0, 0, 1).multiply(new T3.Matrix4().makeTranslation(-cx, -cy, -cz)).multiply(base); };
    const score = (v, smooth) => { const R = rot(v[3], v[4], v[5]), X0 = cx + v[0] - d0[0], Y0 = cy + v[1] - d0[1], Z0 = cz + v[2] - d0[2]; let sum = 0;
      for (let i = 0; i < nC; i++) { const fx = (X0 + R[0] * ux[i] + R[1] * uy[i] + R[2] * uz[i]) / hd, fy = (Y0 + R[3] * ux[i] + R[4] * uy[i] + R[5] * uz[i]) / hd, fz = (Z0 + R[6] * ux[i] + R[7] * uy[i] + R[8] * uz[i]) / hd; let d = 6;
        if (smooth) { if (fx >= 0 && fy >= 0 && fz >= 0 && fx < dn[0] - 1 && fy < dn[1] - 1 && fz < dn[2] - 1) { const a = Math.floor(fx), b = Math.floor(fy), k = Math.floor(fz), tx = fx - a, ty = fy - b, tz = fz - k, q0 = a + dn[0] * b + ds * k, q1 = q0 + ds, r0 = q0 + dn[0], r1 = q1 + dn[0];
            d = ((Dm[q0] * (1 - tx) + Dm[q0 + 1] * tx) * (1 - ty) + (Dm[r0] * (1 - tx) + Dm[r0 + 1] * tx) * ty) * (1 - tz) + ((Dm[q1] * (1 - tx) + Dm[q1 + 1] * tx) * (1 - ty) + (Dm[r1] * (1 - tx) + Dm[r1 + 1] * tx) * ty) * tz; if (d > 6) d = 6; } }
        else { const a = Math.round(fx), b = Math.round(fy), k = Math.round(fz); if (a >= 0 && b >= 0 && k >= 0 && a < dn[0] && b < dn[1] && k < dn[2]) { d = Dm[a + dn[0] * b + ds * k]; if (d > 6) d = 6; } }
        sum += d * d / (d * d + sig2); } return sum / nC; };
    const poses = []; for (let pt = -12; pt <= 12; pt += 6) for (let yw = -12; yw <= 12; yw += 6) for (let tz = -18; tz <= 18; tz += 2) for (let ty = -8; ty <= 8; ty += 2) for (let tx = -6; tx <= 6; tx += 2) { const v = [tx, ty, tz, yw, pt, 0]; poses.push([score(v, false), v]); starts++; }
    poses.sort((u, v) => u[0] - v[0]); const cand = []; for (const ps of poses) { if (cand.length >= (o.candidates ?? 6)) break; const v = ps[1]; if (cand.every((c) => Math.abs(c[1][0] - v[0]) + Math.abs(c[1][1] - v[1]) + Math.abs(c[1][2] - v[2]) > 3 || Math.abs(c[1][3] - v[3]) + Math.abs(c[1][4] - v[4]) > 6)) cand.push(ps); }
    const settled = cand.map((c0) => { const v = c0[1].slice(); let sc = score(v, true), st = [1, 1, 1, 3, 3, 3];
      for (let round = 0; round < 60 && st[0] >= 0.1; round++) { let better = false; for (let k = 0; k < 6; k++) for (const sg of [1, -1]) { const w = v.slice(); w[k] += sg * st[k]; const s2 = score(w, true); if (s2 < sc - 1e-6) { sc = s2; v[k] = w[k]; better = true; break; } } if (!better) st = st.map((x) => x / 2); }
      return { v, sc }; }).sort((a, b) => a.sc - b.sc);
    // the gum has no surface in the CBCT: if much of what was taken for crowns is gum (short crowns), fewer of the points count
    const mid = take(1500), share = (M) => { const E = M.elements; let n = 0; for (let i = 0; i < mid.length; i += 3) { q.set(E[0] * mid[i] + E[4] * mid[i + 1] + E[8] * mid[i + 2] + E[12], E[1] * mid[i] + E[5] * mid[i + 1] + E[9] * mid[i + 2] + E[13], E[2] * mid[i] + E[6] * mid[i + 1] + E[10] * mid[i + 2] + E[14]); if (ref.bvh.closestPointToPoint(q, hit).distance <= 1) n++; } return n / (mid.length / 3); };
    const apart = settled.filter((c, i) => settled.slice(0, i).every((b) => Math.abs(b.v[0] - c.v[0]) + Math.abs(b.v[1] - c.v[1]) + Math.abs(b.v[2] - c.v[2]) > 1 || Math.abs(b.v[3] - c.v[3]) + Math.abs(b.v[4] - c.v[4]) + Math.abs(b.v[5] - c.v[5]) > 3));
    for (const c of apart.slice(0, o.finalists ?? 3)) { const M0 = pose(c.v), kp = Math.max(0.3, Math.min(keepShare, 0.9 * share(M0))), r = run(M0, mid, 30, kp); r.kp = kp; r.med = measure(r.M, mid).median; if (o.trace) o.trace({ place: c.v, score: c.sc, keep: kp, rms: r.rms, median: r.med }); if (!best || r.med < best.med) best = r; }
    if (!best) return { error: 'The scan could not be lined up by itself: use matching points.', oriented };
    best = run(best.M, take(8000), 40, best.kp);
  }
  const fit = { ...measure(best.M), rms: best.rms }, ok = fit.median <= 0.35 && fit.within05 >= 0.55;
  return { matrix: best.M, how, ok, fit, oriented, starts };
}
/**
 * meshCut(mesh, e, p0, nn) → Float32Array [x0, y0, z0, x1, y1, z1, …]: the line segments where the plane through p0 with unit
 * normal nn cuts the mesh after it has been moved by the matrix with elements e (column-major, as THREE's) — a scan's
 * outline in a slice. Points are in the plane's (the CBCT's) coordinates.
 */
/** a mesh's bounding sphere, kept on it while a few of its points stay where they were: [cx, cy, cz, r] */
function meshSphere(mesh) {
  const P = mesh.positions, nV = P.length / 3, pick = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => 3 * Math.floor(((nV - 1) * i) / 7)), sig = new Float32Array(24);
  pick.forEach((q, i) => { sig[3 * i] = P[q]; sig[3 * i + 1] = P[q + 1]; sig[3 * i + 2] = P[q + 2]; });
  const c = mesh._bs; if (c && c.n === P.length && c.sig.every((x, i) => x === sig[i])) return c.s;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let q = 0; q < P.length; q += 3) for (let a = 0; a < 3; a++) { const x = P[q + a]; if (x < lo[a]) lo[a] = x; if (x > hi[a]) hi[a] = x; }
  const m = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2); let r = 0; for (let q = 0; q < P.length; q += 3) { const d = (P[q] - m[0]) ** 2 + (P[q + 1] - m[1]) ** 2 + (P[q + 2] - m[2]) ** 2; if (d > r) r = d; }
  const sph = [m[0], m[1], m[2], Math.sqrt(r)]; mesh._bs = { n: P.length, sig, s: sph }; return sph;
}
export function meshCut(mesh, e, p0, nn) {
  if (mesh.positions.length >= 3000) {   // a mesh the plane misses altogether: nothing to cut (most implants away from the slice)
    const [cx, cy, cz, r] = meshSphere(mesh), X = e[0] * cx + e[4] * cy + e[8] * cz + e[12], Y = e[1] * cx + e[5] * cy + e[9] * cz + e[13], Z = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
    const sc = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
    if (Math.abs((X - p0[0]) * nn[0] + (Y - p0[1]) * nn[1] + (Z - p0[2]) * nn[2]) / (Math.hypot(nn[0], nn[1], nn[2]) || 1) > r * sc * 1.001 + 1e-6) return new Float32Array(0);
  }
  const P = mesh.positions, I = mesh.indices, nV = P.length / 3, W = mesh._w && mesh._w.length === P.length ? mesh._w : (mesh._w = new Float32Array(P.length)), d = mesh._d && mesh._d.length === nV ? mesh._d : (mesh._d = new Float32Array(nV)), out = [];
  for (let v = 0, q = 0; v < nV; v++, q += 3) { const x = P[q], y = P[q + 1], z = P[q + 2], X = e[0] * x + e[4] * y + e[8] * z + e[12], Y = e[1] * x + e[5] * y + e[9] * z + e[13], Z = e[2] * x + e[6] * y + e[10] * z + e[14]; W[q] = X; W[q + 1] = Y; W[q + 2] = Z; d[v] = (X - p0[0]) * nn[0] + (Y - p0[1]) * nn[1] + (Z - p0[2]) * nn[2]; }
  const edge = (u, v) => { const s = d[u] / (d[u] - d[v]), a = 3 * u, b = 3 * v; out.push(W[a] + s * (W[b] - W[a]), W[a + 1] + s * (W[b + 1] - W[a + 1]), W[a + 2] + s * (W[b + 2] - W[a + 2])); };
  for (let t = 0; t < I.length; t += 3) { const a = I[t], b = I[t + 1], c = I[t + 2], sa = d[a] > 0, sb = d[b] > 0, sc = d[c] > 0; if (sa === sb && sb === sc) continue;
    if (sa !== sb) edge(a, b); if (sb !== sc) edge(b, c); if (sc !== sa) edge(c, a); }
  return Float32Array.from(out);
}
/**
 * phantomScanField(o) → { F, n, origin, h }: the phantom's lower arch as an intraoral scan would show it — the crowns and the
 * gum, down to 5 mm below the bone crest — as a field for core's isoMesh (negative inside), in the phantom's own coordinates.
 * The demo's surface scan, and the tests' (which move it into "scanner" coordinates first). o.clinical: the clinical shapes;
 * o.h: the grid (0.3 mm).
 */
export function phantomScanField(o = {}) {
  const clin = !!o.clinical, V = clin ? CLINICAL : PHANTOM, h = o.h || 0.3, L = archLine(), teeth = phantomTeeth({ clinical: clin, missing: o.missing }), lo = [-36, -40, o.bottom ?? -5], hi = [36, 21, 12.6];
  const n = [0, 1, 2].map((a) => Math.round((hi[a] - lo[a]) / h) + 1), F = new Float32Array(n[0] * n[1] * n[2]), sl = n[0] * n[1], P = L.pts, zc = (V.crest + V.boneBottom) / 2, zh = (V.crest - V.boneBottom) / 2;
  const softD = (d, z) => { const qx = d - (V.boneHalf + 1.2), qy = Math.abs(z - (zc - 0.2)) - (zh - 1.2), px = qx > 0 ? qx : 0, py = qy > 0 ? qy : 0; return Math.sqrt(px * px + py * py) + Math.min(Math.max(qx, qy), 0) - 3.2; };   // (as makePhantom's soft tissue)
  for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) { const x = lo[0] + i * h, y = lo[1] + j * h; let best = Infinity; for (let q = 0; q < P.length; q += 2) { const dd = (P[q][0] - x) ** 2 + (P[q][1] - y) ** 2; if (dd < best) best = dd; } const d = Math.sqrt(best); for (let k = 0; k < n[2]; k++) F[i + n[0] * j + sl * k] = softD(d, lo[2] + k * h); }
  for (const t of teeth) { const f = phantomToothField(t), R = Math.max(t.md, t.bl) / 2 + 2.5, a0 = [t.base[0] - R, t.base[1] - R, lo[2]], a1 = [t.base[0] + R, t.base[1] + R, t.base[2] + t.crown + 2], i0 = a0.map((v, a) => Math.max(0, Math.floor((v - lo[a]) / h))), i1 = a1.map((v, a) => Math.min(n[a] - 1, Math.ceil((v - lo[a]) / h)));
    for (let k = i0[2]; k <= i1[2]; k++) for (let j = i0[1]; j <= i1[1]; j++) for (let i = i0[0]; i <= i1[0]; i++) { const q = i + n[0] * j + sl * k, v = f(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h); if (v < F[q]) F[q] = v; } }
  return { F, n, origin: lo, h };
}

// ───────────────────────────── the inferior dental (ID) canal ─────────────────────────────
// The canal of the inferior alveolar nerve: from the ramus through the body of the mandible to the mental foramen. In a CBCT
// it is a soft tube 2 to 4 mm across, usually with a thin bright wall of its own, running through marrow that may be as
// dark as the tube. What marks it is the ring of that wall in each cut across the jaw, and that the ring goes on, cut after
// cut, along a smooth line that ends where the bone opens to the cheek side.
//   mandibleLine   the jaw's own line below the crowns (rami included, as far as the scan has them)
//   idcPrepare     that line and what is worked out once per scan; each side's straightened block and its score on demand
//   idcSolve       one side's canal: by itself, through tapped points, to tapped ends, or drawn straight through the taps
//   tubeMesh, lineDistance   the canal as a surface (for outlines, 3D and a file), and how far a point is from it
// Everything is a proposal to be checked against the slices: a canal with no wall of its own in sparse bone may not be found,
// and a line of marrow spaces can be taken for one.
/**
 * mandibleLine(vol) → { A (proposeArch), P (windowPresets), curve (archCurve, right to left), length, mid (s at the front of
 * the jaw), teeth [s, s] (where the row of teeth ends on each side, along this line), at(s) (as curve.at, running on
 * straight past both ends) } | { error }. The line is the middle of the bone in the 22 mm below the crowns (12 to 34 mm
 * under the level where the teeth are brightest), found along rays from the middle of the mouth.
 */
export function mandibleLine(vol, H = histogram(vol)) {
  const P = windowPresets(vol, H), A = proposeArch(vol, H); if (!A) return { error: 'No row of teeth shows in this scan to find the lower jaw by.' };
  const [nx, ny, nz] = vol.dims, [sx, sy, sz] = vol.spacing, d = vol.data, Tb = P.bone.l, k0 = Math.max(0, Math.round((A.z - 34 - vol.origin[2]) / sz)), k1 = Math.min(nz - 1, Math.round((A.z - 12 - vol.origin[2]) / sz));
  if ((k1 - k0) * sz < 3) return { error: 'The scan ends just below the teeth: the part of the lower jaw that holds the canal is not in it.' };
  const Dm = new Float32Array(nx * ny); for (let k = k0; k <= k1; k++) { const b = k * nx * ny; for (let q = 0; q < nx * ny; q++) if (d[b + q] >= Tb) Dm[q]++; }
  const rb = Math.max(1, Math.round(1 / sx)); blur2(Dm, nx, ny, rb); blur2(Dm, nx, ny, rb);
  const dc = archCurve(A.points), e0 = dc.pts[0], e1 = dc.pts[dc.pts.length - 1], cx = (e0[0] + e1[0]) / 2, cy = Math.max(e0[1], e1[1]) - 4, Rmax = Math.hypot(nx * sx, ny * sy), dr = 0.5 * Math.min(sx, sy), rays = [];
  const at0 = (x, y) => { const i = Math.round((x - vol.origin[0]) / sx), j = Math.round((y - vol.origin[1]) / sy); return i >= 0 && j >= 0 && i < nx && j < ny ? Dm[i + nx * j] : 0; };
  for (let th = -165; th <= 165; th += 2.5) { const a = th * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a); let sw = 0, sr = 0; for (let r = 4; r < Rmax; r += dr) { const v = at0(cx + r * dx, cy + r * dy); sw += v; sr += v * r; } rays.push({ th, dx, dy, w: sw, r: sw > 0 ? sr / sw : 0 }); }
  const ws = rays.filter((r) => r.w > 0).map((r) => r.w).sort((a, b) => a - b); if (ws.length < 8) return { error: 'No lower jaw shows below the teeth in this scan.' };
  let keep = rays.filter((r) => r.w >= 0.1 * ws[ws.length >> 1]);
  { const i0 = keep.findIndex((r) => r.th >= 0); if (i0 < 0) return { error: 'No lower jaw shows below the teeth in this scan.' }; let lo = i0, hi = i0; while (lo > 0 && keep[lo].th - keep[lo - 1].th <= 5.1) lo--; while (hi < keep.length - 1 && keep[hi + 1].th - keep[hi].th <= 5.1) hi++; keep = keep.slice(lo, hi + 1); }   // one run of rays round the front, without a gap
  if (keep.length < 8) return { error: 'No lower jaw shows below the teeth in this scan.' };
  const sm = keep.map((r, i) => { let t = 0, n = 0; for (let q = Math.max(0, i - 2); q <= Math.min(keep.length - 1, i + 2); q++) { t += keep[q].r; n++; } return t / n; });
  const curve = archCurve(keep.map((r, i) => [cx + sm[i] * r.dx, cy + sm[i] * r.dy]), 0.5); if (!curve || curve.length < 30) return { error: 'Too little of the lower jaw shows below the teeth in this scan.' };
  const L = curve.length, a0 = curve.at(0), a1 = curve.at(L), near = (p) => { let bs = 0, bd = Infinity; for (let q = 0; q < curve.pts.length; q++) { const dd = (curve.pts[q][0] - p[0]) ** 2 + (curve.pts[q][1] - p[1]) ** 2; if (dd < bd) { bd = dd; bs = curve.s[q]; } } return bs; };
  let mid = L / 2, my = Infinity; for (let q = 0; q < curve.pts.length; q++) if (curve.pts[q][1] < my) { my = curve.pts[q][1]; mid = curve.s[q]; }
  const t0 = near(e0), t1 = near(e1);
  return { A, P, curve, length: L, mid, teeth: [Math.min(t0, t1), Math.max(t0, t1)], near,
    at: (sv) => (sv < 0 ? { p: [a0.p[0] + sv * a0.t[0], a0.p[1] + sv * a0.t[1]], t: a0.t, n: a0.n } : sv > L ? { p: [a1.p[0] + (sv - L) * a1.t[0], a1.p[1] + (sv - L) * a1.t[1]], t: a1.t, n: a1.n } : curve.at(sv)) };
}
/** idcPrepare(vol) → what the canal finder works out once for a scan: { vol, frame (mandibleLine) | null, error (why there is no frame), span, sides: {} } */
export function idcPrepare(vol) {
  const H = histogram(vol), M = mandibleLine(vol, H), P = M.P || windowPresets(vol, H), span = Math.max(50, P.bone.l - P.soft.l);
  return { vol, frame: M.error ? null : M, error: M.error || null, P, span, bias: 0.23 * span, sides: {} };
}
/** which side a point lies on: 'right' | 'left' (the patient's) */
export function idcSideOf(ctx, p) { const M = ctx.frame; if (M) return M.near(p) < M.mid ? 'right' : 'left'; const v = ctx.vol; return p[0] < v.origin[0] + (v.dims[0] - 1) * v.spacing[0] / 2 ? 'right' : 'left'; }
/**
 * One side of the jaw straightened: cuts across it every ½ mm from behind the jaw's line (slice 0) to its front, each 24 mm
 * wide (t: to the cheek side) on a 0.3 mm grid, from 60 mm below the teeth's level to 12 mm above it. With each cell's
 * score: how well it is the middle of a ring — eight sectors of a thin ring at 1.2 to 2.4 mm, each brighter than the middle
 * (counted up to a ceiling, so thick cortex counts no more than a canal's own wall) and brighter than what lies outside it
 * (a wall, not the edge of a hollow); the two weakest sectors are left out. Only cells inside the jaw are scored: soft in
 * the middle, bone to both sides within 14 mm, and the jaw's lower border — bone with 2 mm of something else under it,
 * inside the scan — below. A ring as bright as dentine half way round is a root's pulp, not a canal, and is passed over;
 * under the teeth nothing less than 12 mm below their level counts (a tooth's crypt, the spaces between crowns); behind
 * the last tooth that limit rises, as the canal does in the ramus.
 */
export function idcBlock(ctx, side) {
  if (ctx.sides[side]) return ctx.sides[side];
  const vol = ctx.vol, M = ctx.frame, ds = 0.5, h = 0.3, tHalf = 12, ext = 8, top = vol.origin[2] + (vol.dims[2] - 1) * vol.spacing[2], zLo = Math.max(vol.origin[2], M.A.z - 60), zHi = Math.min(top, M.A.z + 12);
  const sBack = side === 'right' ? -ext : M.length + ext, ns = Math.max(2, Math.round(Math.abs(M.mid - sBack) / ds) + 1), nt = Math.round(2 * tHalf / h) + 1, nz = Math.max(2, Math.round((zHi - zLo) / h) + 1), sl = nt * nz, V = new Float32Array(ns * sl), sOf = (i) => (side === 'right' ? sBack + i * ds : sBack - i * ds), G = [];
  const [nx, ny, nzv] = vol.dims, sp = vol.spacing, og = vol.origin, d = vol.data, sxy = nx * ny;
  for (let i = 0; i < ns; i++) { const g = M.at(sOf(i)); G.push(g); for (let a = 0; a < nt; a++) { const t = -tHalf + a * h, fx = (g.p[0] + t * g.n[0] - og[0]) / sp[0], fy = (g.p[1] + t * g.n[1] - og[1]) / sp[1], q0 = i * sl + a * nz;
      if (!(fx >= 0 && fy >= 0 && fx < nx - 1 && fy < ny - 1)) { for (let b = 0; b < nz; b++) V[q0 + b] = NaN; continue; }
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty, col = x0 + nx * y0;
      for (let b = 0; b < nz; b++) { const fz = (zLo + b * h - og[2]) / sp[2], k = Math.min(nzv - 2, Math.max(0, Math.floor(fz))), tz = Math.min(1, Math.max(0, fz - k)), u = col + sxy * k; V[q0 + b] = (d[u] * w00 + d[u + 1] * w10 + d[u + nx] * w01 + d[u + nx + 1] * w11) * (1 - tz) + (d[u + sxy] * w00 + d[u + sxy + 1] * w10 + d[u + sxy + nx] * w01 + d[u + sxy + nx + 1] * w11) * tz; } } }
  const B = { V, ns, nt, nz, ds, h, tHalf, zLo, sOf, G, side }, S = new Float32Array(V.length), R = new Float32Array(V.length), span = ctx.span, Tb = ctx.P.bone.l, softLo = ctx.P.soft.l - 0.53 * span, softHi = Tb + 0.3 * span, cap = 0.45 * span, capO = 0.18 * span, K = 8, tooth = 0.4 * Tb + 0.6 * M.A.T;   // (tooth: a ring this bright half way round is dentine round a pulp, not a canal's wall)
  const sets = [1.2, 1.5, 1.8, 2.1, 2.4].map((r) => { const ring = Array.from({ length: K }, () => []), out = Array.from({ length: K }, () => []), disc = [], m = Math.ceil((r + 1.1) / h); for (let b = -m; b <= m; b++) for (let a = -m; a <= m; a++) { const dd = Math.hypot(a, b) * h, k = Math.floor(((Math.atan2(b, a) + Math.PI) / (2 * Math.PI)) * K) % K, off = a * nz + b; if (dd <= Math.max(h, r - 0.6)) disc.push(off); else if (Math.abs(dd - r) <= 0.3) ring[k].push(off); else if (dd >= r + 0.6 && dd <= r + 1.1) out[k].push(off); } return { r, ring, out, disc, m }; });
  const mMax = Math.max(...sets.map((x) => x.m)), ck = new Float64Array(K), rk = new Float64Array(K), reachT = Math.round(14 / h), below = new Uint8Array(sl);
  const zCap = (i) => { const sv = sOf(i), u = side === 'right' ? sv - M.teeth[0] : M.teeth[1] - sv; return M.A.z - 12 + 22 * Math.max(0, Math.min(1, (5 - u) / 15)); };
  for (let i = 0; i < ns; i++) { const base = i * sl, zc = zCap(i); below.fill(0);
    for (let a = 0; a < nt; a++) { let soft = 0, bone = 0, state = 0; for (let b = 0; b < nz; b++) { const v = V[base + a * nz + b]; if (v !== v) { soft = 0; bone = 0; state = 0; continue; } if (state === 0) { if (v < Tb - 0.23 * span) soft++; else if (v > Tb) { if (soft * h >= 2) state = 1; soft = 0; } } if (state >= 1) { if (v > Tb) bone++; if (bone * h >= 0.9) state = 2; } if (state === 2) below[a * nz + b] = 1; } }
    for (let a = mMax; a < nt - mMax; a++) for (let b = mMax; b < nz - mMax; b++) { const q = base + a * nz + b, v0 = V[q]; if (!(v0 >= softLo && v0 <= softHi) || !below[a * nz + b] || zLo + b * h > zc) continue;
      let ok = false; for (let e = 1; e <= reachT && a - e >= 0; e++) if (V[q - e * nz] > Tb) { ok = true; break; } if (!ok) continue; ok = false; for (let e = 1; e <= reachT && a + e < nt; e++) if (V[q + e * nz] > Tb) { ok = true; break; } if (!ok) continue;
      let best = 0, br = 0;
      for (const st of sets) { let sum = 0, bad = false; for (const off of st.disc) sum += V[q + off]; const inn = sum / st.disc.length; if (!(inn >= softLo && inn <= softHi)) continue;
        let rmid = 0; for (let k = 0; k < K; k++) { let rs = 0, os = 0; for (const off of st.ring[k]) rs += V[q + off]; for (const off of st.out[k]) os += V[q + off]; const rm = rs / st.ring[k].length, om = os / st.out[k].length; if (rm !== rm || om !== om) { bad = true; break; } rk[k] = rm; ck[k] = Math.min(cap, rm - inn) + Math.max(-capO, Math.min(capO, rm - om)); }
        if (!bad) rmid = Array.from(rk).sort((x, y) => x - y)[K >> 1];
        if (bad || rmid >= tooth) continue; const srt = Array.from(ck).sort((x, y) => x - y); let sc = 0; for (let k = 0; k < K - 2; k++) sc += srt[k]; sc /= K - 2;
        if (sc > best) { best = sc; br = st.r; } }
      S[q] = best; R[q] = br; } }
  return (ctx.sides[side] = { B, S, R, pit: null });
}
/** a point of the scan in a side's block → { i (slice), a, b (cells, fractions), off (mm from that slice's plane) } | null (not beside this side of the jaw) */
export function idcToBlock(B, p) {
  let bi = -1, bo = Infinity, ba = 0; for (let i = 0; i < B.ns; i++) { const g = B.G[i], dx = p[0] - g.p[0], dy = p[1] - g.p[1], al = Math.abs(dx * g.t[0] + dy * g.t[1]), ac = dx * g.n[0] + dy * g.n[1]; if (Math.abs(ac) <= B.tHalf && al < bo) { bo = al; bi = i; ba = ac; } }
  if (bi < 0 || bo > 2) return null; const b = (p[2] - B.zLo) / B.h; if (b < 0 || b > B.nz - 1) return null; return { i: bi, a: (ba + B.tHalf) / B.h, b, off: bo };
}
const idcToWorld = (B, i, a, b) => { const g = B.G[Math.max(0, Math.min(B.ns - 1, Math.round(i)))], t = -B.tHalf + a * B.h; return [g.p[0] + t * g.n[0], g.p[1] + t * g.n[1], B.zLo + b * B.h]; };
/**
 * The best line through a side's block: from slice to slice it may move 2 cells across and 3 up or down, is paid each
 * cell's score less a fee (o.bias) and charged for moving. It may begin and end anywhere — so it is as long as the score
 * carries it — unless told otherwise: o.must (slice → [a, b]): it passes within o.tol cells (2) of each; o.startFixed /
 * o.endFixed: it begins at slice o.from / ends at slice o.to. → { path: [[i, a, b], …], total } (empty: no such line)
 */
function idcTrack(B, S, o) {
  const { ns, nt, nz } = B, sl = nt * nz, NEG = -1e30, bias = o.bias, capS = o.cap, lamT = o.lamT, lamZ = o.lamZ, must = o.must || new Map(), tol = o.tol ?? 2, from = o.from ?? 0, to = o.to ?? ns - 1;
  let first = Infinity, last = -Infinity; for (const k of must.keys()) { if (k < first) first = k; if (k > last) last = k; }
  const best = new Float32Array(ns * sl).fill(NEG), back = new Int32Array(ns * sl).fill(-1); let top = NEG, topQ = -1;
  for (let i = from; i <= to; i++) { const m = must.get(i), canStart = o.startFixed ? i === from : i <= first, free = !o.startFixed && i < first, a0 = m ? Math.max(0, m[0] - tol) : 0, a1 = m ? Math.min(nt - 1, m[0] + tol) : nt - 1, b0 = m ? Math.max(0, m[1] - tol) : 0, b1 = m ? Math.min(nz - 1, m[1] + tol) : nz - 1;
    for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) { const q = i * sl + a * nz + b; let bv = canStart ? 0 : NEG, bf = -1;
      if (i > from) for (let da = -2; da <= 2; da++) { const a2 = a + da; if (a2 < 0 || a2 >= nt) continue; const ca = lamT * Math.abs(da); for (let db = -3; db <= 3; db++) { const b2 = b + db; if (b2 < 0 || b2 >= nz) continue; const pq = q - sl + da * nz + db, pv = best[pq]; if (pv <= NEG) continue; const v = pv - ca - lamZ * Math.abs(db); if (v > bv) { bv = v; bf = pq; } } }
      if (bv <= NEG) continue; const tot = bv + Math.min(capS, S[q]) - bias; if (free && !m && tot <= 0) continue;
      best[q] = tot; back[q] = bf; if ((o.endFixed ? i === to : i >= last) && tot > top) { top = tot; topQ = q; } } }
  const path = []; for (let q = topQ; q >= 0; q = back[q]) { const i = Math.floor(q / sl), r = q - i * sl; path.push([i, Math.floor(r / nz), r % nz]); }
  path.reverse(); if (path.length && first < Infinity && path[0][0] > first) return { path: [], total: 0 };
  return { path, total: top };
}
/**
 * The mental foramen as a pit in the jaw's cheek-side surface near a found line: the surface is taken as the first bone met
 * coming in from the cheek side; a pit is a place 2 mm or more deeper than the ring 3 to 4½ mm round it (where that ring is
 * itself even). Looked for 12 to 42 mm from the front of the jaw, from 4 mm below the line to 14 mm above it, and not
 * less than 10 mm below the teeth's level.
 * → { i, b (slice and height cell), a (the cell at the surface there), depth (mm) } | null
 */
function idcForamen(ctx, K, path) {
  const { B } = K, { ns, nt, nz, h, ds, V } = B, sl = nt * nz, Tb = ctx.P.bone.l, M = ctx.frame;
  if (!K.pit) { const dep = new Float32Array(ns * nz).fill(NaN), pit = new Float32Array(ns * nz), rim = new Float32Array(ns * nz), ring = [];
    for (let i = 0; i < ns; i++) for (let b = 0; b < nz; b++) for (let a = nt - 1; a >= 0; a--) { const v = V[i * sl + a * nz + b]; if (v !== v) continue; if (v > Tb) { dep[i * nz + b] = (nt - 1 - a) * h; break; } }
    const ri = Math.ceil(4.5 / ds), rb = Math.ceil(4.5 / h); for (let di = -ri; di <= ri; di++) for (let db = -rb; db <= rb; db++) { const r = Math.hypot(di * ds, db * h); if (r >= 3 && r <= 4.5) ring.push([di, db]); }
    const vs = new Float64Array(ring.length);
    for (let i = ri; i < ns - ri; i++) for (let b = rb; b < nz - rb; b++) { const d0 = dep[i * nz + b]; if (d0 !== d0) continue; let n = 0; for (const [di, db] of ring) { const v = dep[(i + di) * nz + b + db]; if (v === v) vs[n++] = v; } if (n < ring.length * 0.8) continue; const srt = Array.from(vs.subarray(0, n)).sort((x, y) => x - y), md = srt[n >> 1]; if (srt[Math.floor(n * 0.9)] - srt[Math.floor(n * 0.1)] >= 2.5) continue; pit[i * nz + b] = d0 - md; rim[i * nz + b] = md; }
    K.pit = pit; K.rim = rim; }
  let bestV = 0, bi = -1, bb = -1;
  const bTop = Math.floor((M.A.z - 10 - B.zLo) / h);              // (not among the teeth: the gaps between crowns are pits too)
  for (const [i, , pb] of path) { const dm = Math.abs(B.sOf(i) - M.mid); if (dm < 12 || dm > 42) continue; for (let b = Math.max(0, pb - Math.round(4 / h)); b <= Math.min(nz - 1, bTop, pb + Math.round(14 / h)); b++) { const pv = K.pit[i * nz + b]; if (pv < 2) continue; let n = 0; for (let di = -1; di <= 1; di++) for (let db = -2; db <= 2; db++) if (i + di >= 0 && i + di < ns && b + db >= 0 && b + db < nz && K.pit[(i + di) * nz + b + db] >= 2) n++; if (n >= 4 && pv > bestV) { bestV = pv; bi = i; bb = b; } } }
  if (bi < 0) return null;
  // the middle of the pit, and the surface at its rim
  let si = 0, sb = 0, sw = 0; for (let di = -4; di <= 4; di++) for (let db = -6; db <= 6; db++) { const i = bi + di, b = bb + db; if (i < 0 || b < 0 || i >= ns || b >= nz) continue; const pv = K.pit[i * nz + b]; if (pv >= 2) { si += pv * i; sb += pv * b; sw += pv; } }
  const fi = Math.round(si / sw), fb = Math.round(sb / sw); return { i: fi, b: fb, a: nt - 1 - K.rim[bi * nz + bb] / h, depth: bestV };
}
/**
 * idcSolve(ctx, side, o) → one side's canal.
 *   o.taps [[x, y, z], …]   points tapped on the canal: the line passes through each (within 0.6 mm: it settles on the
 *                           best ring that near the tap)
 *   o.front, o.back [x, y, z]   where it ends at the front (the mental foramen) and at the back, if tapped
 *   o.follow === false   no following of the scan: a smooth line straight through back, taps (in their order along the jaw) and front
 * With nothing tapped the line is found by itself (idcTrack), ended at the mental foramen where that shows as a pit in the
 * cheek-side plate (idcForamen), cut back to its smooth run (a sharp turn ends it: the scan's canal does not kink, a line
 * hopping between marrow spaces does) and refused when too little carries it (under 20 mm, or a total under 15 fees), when
 * it leads to no such pit, or when it wanders more than 0.6 mm about its own smooth course: a row of marrow spaces in
 * spongy bone can be followed like a canal, but it does not end at the mental foramen. By itself it is begun no more than
 * 10 mm behind the row of teeth (the ramus is left to taps: there the canal runs nearly along the cuts and shows no ring).
 * → { points [[x, y, z], …] (the middle of the canal, back to front, ½ mm apart), radius (mm: to the middle of its wall, the
 *     median along the line), length, how ('found' | 'guided' | 'drawn'), front ('foramen' | 'tap' | 'open'), foramen
 *     [x, y, z] | null, seen (share of the line whose ring stands above the fee), strength (total over the fee, per fee),
 *     wiggle (mm it strays from its own smooth course, on average), skipped (taps that lie outside this side's block),
 *     note } | { error, weak (what was followed, when something was) }
 */
export function idcSolve(ctx, side, o = {}) {
  const fin = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite), taps = (o.taps || []).filter(fin), front = fin(o.front) ? o.front : null, back = fin(o.back) ? o.back : null, M = ctx.frame;
  const lenOf = (L) => { let s = 0; for (let i = 1; i < L.length; i++) s += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1], L[i][2] - L[i - 1][2]); return s; };
  const drawn = (note) => { let mid = taps.slice(); if (M) { const key = (p) => (side === 'right' ? M.near(p) : -M.near(p)); mid.sort((p, q) => key(p) - key(q)); } else mid.sort((p, q) => q[1] - p[1]);   // back to front
    const pts = [back, ...mid, front].filter(Boolean); if (pts.length < 2) return { error: note || 'Tap two or more points along the canal: the line is drawn through them.' };
    const line = spline3(pts, 0.5); return { points: line, radius: 1.6, length: lenOf(line), how: 'drawn', front: front ? 'tap' : 'open', foramen: front, seen: 0, strength: 0, skipped: 0, note: note || null }; };
  if (!M) return drawn(taps.length + (front ? 1 : 0) + (back ? 1 : 0) >= 2 ? null : (ctx.error || 'The lower jaw was not found in this scan.') + ' The canal can still be drawn: tap two or more points along it.');
  if (o.follow === false) return drawn(null);
  const K = idcBlock(ctx, side), { B, S, R } = K, { ns, nz, nt, h, ds } = B, sl = nt * nz, bias = ctx.bias, cell = (p) => { const q = idcToBlock(B, p); return q && { i: q.i, a: Math.round(q.a), b: Math.round(q.b) }; };
  const must = new Map(); let skipped = 0, from = 0, to = ns - 1, startFixed = false, endFixed = false;
  const qb = back && cell(back), qf = front && cell(front); if (back && !qb) skipped++; if (front && !qf) skipped++;
  if (qb) { from = qb.i; startFixed = true; must.set(qb.i, [qb.a, qb.b]); } if (qf && qf.i > from + 4) { to = qf.i; endFixed = true; must.set(qf.i, [qf.a, qf.b]); }
  const tq = []; for (const p of taps) { const q = cell(p); if (!q || q.i < from || q.i > to) { skipped++; continue; } tq.push(q); }
  // by itself the line is not begun more than 10 mm behind the row of teeth: further back the canal climbs the ramus nearly
  // along these cuts and shows no ring in them (a tap or a tapped end further back takes the line there)
  if (!startFixed) { const lim = Math.round((side === 'right' ? M.teeth[0] - 10 - B.sOf(0) : B.sOf(0) - (M.teeth[1] + 10)) / ds); from = Math.max(0, Math.min(lim, ...tq.map((q) => q.i))); }
  for (const q of tq) if (!must.has(q.i)) must.set(q.i, [q.a, q.b]);
  const guided = must.size > 0, T = idcTrack(B, S, { must, from, to, startFixed, endFixed, bias, cap: 0.76 * ctx.span, lamT: 0.012 * ctx.span, lamZ: 0.006 * ctx.span });
  if (!T.path.length) return taps.length + (front ? 1 : 0) + (back ? 1 : 0) >= 2 ? drawn('The scan could not be followed between these points, so the line is drawn straight through them.') : { error: guided ? 'The scan could not be followed from this point: tap another point on the canal.' : 'No canal could be made out on this side. Tap a few points along it, and the line is drawn through them.' };
  let path = T.path; const gain = (c) => Math.min(0.76 * ctx.span, S[c[0] * sl + c[1] * nz + c[2]]) - bias;
  let first = Infinity, last = -Infinity; for (const k of must.keys()) { if (k < first) first = k; if (k > last) last = k; }
  // the mental foramen: the line is ended 2 mm behind the pit and led out to it
  let foramen = null; if (!endFixed) { const f = idcForamen(ctx, K, path); if (f && f.i > Math.max(path[0][0] + 8, last)) { const cut = Math.max(f.i - Math.round(2 / ds), last, path[0][0] + 8); path = path.filter((c) => c[0] <= cut); foramen = f; } }   // (never cut back past a tap)
  // its smooth run: a turn of more than 55° within 5 mm ends it (outside the stretch held by taps)
  { const n = path.length, w = 10, P3 = path.map((c) => [c[0] * ds, c[1] * h, c[2] * h]), sm = P3.map((_, j) => { const u = [0, 0, 0]; let m = 0; for (let q = Math.max(0, j - 4); q <= Math.min(n - 1, j + 4); q++) { for (let a = 0; a < 3; a++) u[a] += P3[q][a]; m++; } return u.map((v) => v / m); }), kinks = [];
    for (let j = w; j < n - w; j++) { const u = [0, 1, 2].map((a) => sm[j][a] - sm[j - w][a]), v = [0, 1, 2].map((a) => sm[j + w][a] - sm[j][a]), c = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / ((Math.hypot(...u) * Math.hypot(...v)) || 1); if (c < Math.cos(55 * Math.PI / 180)) kinks.push(j); }
    if (kinks.length) { const cuts = [0]; for (let q = 0; q < kinks.length; q++) if (q === 0 || kinks[q] - kinks[q - 1] > 1) cuts.push(kinks[q]); cuts.push(n); let keep = [0, n];
      if (guided) { let lo = 0, hi = n; for (const c of cuts) { if (c < n && path[c][0] <= first) lo = Math.max(lo, c); if (c > 0 && path[c - 1][0] >= last) hi = Math.min(hi, c); } keep = [lo, hi]; }   // from the last turn before the first tap to the first after the last
      else { let bestSum = -Infinity; for (let q = 0; q + 1 < cuts.length; q++) { let sum = 0; for (let j = cuts[q]; j < cuts[q + 1]; j++) sum += gain(path[j]); if (sum > bestSum) { bestSum = sum; keep = [cuts[q], cuts[q + 1]]; } } }   // the stretch that carries most
      if (foramen && keep[1] < n) foramen = null; path = path.slice(keep[0], keep[1]); } }
  // ends that nothing carries are let go (not past a tap)
  { const win = 8, mean = (j0) => { let s2 = 0; for (let j = j0; j < j0 + win; j++) s2 += gain(path[j]); return s2 / win; }; while (path.length > 2 * win && !startFixed && path[0][0] < first && mean(0) < 0) path.shift(); while (path.length > 2 * win && !endFixed && !foramen && path[path.length - 1][0] > last && mean(path.length - win) < 0) path.pop(); }
  let total = 0, seen = 0; const rs = []; for (const c of path) { const g = gain(c); total += g; if (g > 0) { seen++; rs.push(R[c[0] * sl + c[1] * nz + c[2]]); } }
  const strength = total / bias, rough = path.length * ds;
  // how much the line wanders about its own smooth course (mm), and how much its ring changes size: a canal does neither much
  let wiggle = 0, rsd = 0; { const n = path.length, w = 8; let sum = 0, m = 0; for (let j = 0; j < n; j++) { let ua = 0, ub = 0, k = 0; for (let q = Math.max(0, j - w); q <= Math.min(n - 1, j + w); q++) { ua += path[q][1]; ub += path[q][2]; k++; } sum += Math.hypot(path[j][1] - ua / k, path[j][2] - ub / k) * h; m++; } wiggle = m ? sum / m : 0; if (rs.length > 2) { const mu = rs.reduce((x, y) => x + y, 0) / rs.length; rsd = Math.sqrt(rs.reduce((x, y) => x + (y - mu) ** 2, 0) / rs.length); } }
  if (o.trace) o.trace({ length: rough, strength, wiggle, rsd, seen: path.length ? seen / path.length : 0 });
  if (!guided && !startFixed && !endFixed) {
    if (rough < 20 || strength < 15) return { error: 'No canal could be made out on this side: too little of a ring in a row shows. If you can see it, tap a few points along it and the line is drawn through them.', weak: { length: rough, strength, wiggle } };
    // a row of rings that leads to no opening in the cheek-side plate, or that wanders, is as likely a row of marrow spaces: it is not offered
    if (!foramen || wiggle > 0.6) return { error: `A row of rings was followed for ${Math.round(rough)} mm on this side, but ${!foramen ? 'it leads to no opening in the cheek-side bone (the mental foramen)' : 'it wanders as a canal does not'}, so it is not offered as the canal: it may be a row of marrow spaces. If you can see the canal, tap a point on it — and its end with “Canal end” — and the line is drawn through them.`, weak: { length: rough, strength, wiggle, foramen: !!foramen } };
  }
  // into the scan's own coordinates, smoothed (a running mean over 3 mm, the ends and the way out to the foramen kept)
  const raw = path.map((c) => idcToWorld(B, c[0], c[1], c[2])), n = raw.length, smo = raw.map((p, j) => { const w = Math.min(6, j, n - 1 - j); if (w < 1) return p.slice(); const u = [0, 0, 0]; let ws = 0; for (let q = -w; q <= w; q++) { const g = Math.exp(-(q * q) / 8); ws += g; for (let a = 0; a < 3; a++) u[a] += g * raw[j + q][a]; } return u.map((v) => v / ws); });
  // the line itself: a smooth curve through that course every 2 mm — through the very cells held by taps, to a tapped end's
  // own place, and out to the mental foramen where one was found
  const fp = foramen ? idcToWorld(B, foramen.i, foramen.a, foramen.b) : null, held = []; path.forEach((c, j) => { if (must.has(c[0])) held.push(j); });
  const keepN = fp && !held.some((m) => m >= n - 2) ? Math.max(2, n - 2) : n, ctrl = []; for (let j = 0; j < keepN; j += 4) if (!held.some((m) => Math.abs(m - j) < 4)) ctrl.push([j, smo[j]]);
  if (!held.some((m) => Math.abs(m - (keepN - 1)) < 4) && (!ctrl.length || ctrl[ctrl.length - 1][0] !== keepN - 1)) ctrl.push([keepN - 1, smo[keepN - 1]]);
  for (const m of held) if (m < keepN) ctrl.push([m, startFixed && path[m][0] === from && qb ? back : endFixed && path[m][0] === to && qf ? front : raw[m]]);
  ctrl.sort((x, y) => x[0] - y[0]); const cp = ctrl.map((c) => c[1]); if (fp) cp.push(fp);
  const points = cp.length >= 2 ? spline3(cp, 0.5) : resample3(smo, 0.5); rs.sort((x, y) => x - y);
  return { points, radius: rs.length ? rs[rs.length >> 1] : 1.6, length: lenOf(points), how: guided || startFixed || endFixed ? 'guided' : 'found', front: endFixed ? 'tap' : foramen ? 'foramen' : 'open', foramen: fp, seen: path.length ? seen / path.length : 0, strength, wiggle, skipped, note: null };
}
/**
 * tubeMesh(points, radius, { sides }) → { positions, indices }: a closed tube of that radius along the line (flat ends), for
 * outlines in the slices (meshCut), the 3D view and an STL file.
 */
export function tubeMesh(points, radius, o = {}) {
  const P = points.filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1], p[2] - a[i - 1][2]) > 1e-4), n = P.length, m = o.sides || 20; if (n < 2 || !(radius > 0)) return { positions: new Float32Array(0), indices: new Uint32Array(0) };
  const pos = new Float32Array((n * m + 2) * 3), idx = new Uint32Array((n - 1) * m * 6 + 2 * m * 3), nrm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }, crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const tan = (i) => nrm(i === 0 ? [0, 1, 2].map((a) => P[1][a] - P[0][a]) : i === n - 1 ? [0, 1, 2].map((a) => P[n - 1][a] - P[n - 2][a]) : [0, 1, 2].map((a) => P[i + 1][a] - P[i - 1][a]));
  let T = tan(0), U = nrm(crs(T, Math.abs(T[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), W = crs(T, U);
  for (let i = 0; i < n; i++) { if (i) { const T2 = tan(i), d = U[0] * T2[0] + U[1] * T2[1] + U[2] * T2[2]; U = nrm([U[0] - d * T2[0], U[1] - d * T2[1], U[2] - d * T2[2]]); T = T2; W = crs(T, U); }   // the frame carried along without twisting
    for (let k = 0; k < m; k++) { const a = 2 * Math.PI * k / m, c = Math.cos(a) * radius, s = Math.sin(a) * radius, q = 3 * (i * m + k); pos[q] = P[i][0] + c * U[0] + s * W[0]; pos[q + 1] = P[i][1] + c * U[1] + s * W[1]; pos[q + 2] = P[i][2] + c * U[2] + s * W[2]; } }
  const c0 = n * m, c1 = n * m + 1; pos.set(P[0], 3 * c0); pos.set(P[n - 1], 3 * c1); let t = 0;
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < m; k++) { const a = i * m + k, b = i * m + (k + 1) % m, c = a + m, d = b + m; idx[t++] = a; idx[t++] = b; idx[t++] = d; idx[t++] = a; idx[t++] = d; idx[t++] = c; }
  for (let k = 0; k < m; k++) { idx[t++] = c0; idx[t++] = (k + 1) % m; idx[t++] = k; idx[t++] = c1; idx[t++] = (n - 1) * m + k; idx[t++] = (n - 1) * m + (k + 1) % m; }
  return { positions: pos, indices: idx };
}
/** how far a point is from a line of points → { d (mm), i (the segment), at [x, y, z] (the nearest point of the line) } */
export function lineDistance(points, p) {
  let best = { d: Infinity, i: -1, at: null }; for (let i = 0; i + 1 < points.length; i++) { const a = points[i], b = points[i + 1], u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = u[0] * u[0] + u[1] * u[1] + u[2] * u[2], t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1] + (p[2] - a[2]) * u[2]) / l2)) : 0, q = [a[0] + t * u[0], a[1] + t * u[1], a[2] + t * u[2]], d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (d < best.d) best = { d, i, at: q }; }
  return best;
}

// ───────────────────────────── the trained tooth model ─────────────────────────────
// The CBCT tab can outline the tapped tooth with a neural network in place of the rules of trackTooth: the "instance" network
// of ToothSeg (Isensee, van Nistelrooij, Krämer, Vinayahalingam and others, 2025; weights CC BY 4.0), trained on the ToothFairy2
// scans to mark every voxel of a 0.2 mm grid as background, the middle of a tooth ("centre") or its 0.6 mm rim ("border").
// The network itself runs elsewhere (a worker with ONNX Runtime: see toothseg/ beside the CBCT page). What is here is
// everything round it, as plain code the tests can check: the cube of scan handed to it (modelFrame, modelCube), the teeth made
// from its answer (modelTeeth), the tapped one of them parted from a tooth it is joined to (modelTooth), and the tooth result,
// as from segmentTooth, made from that (toothFromMask) — so the replica and the canal finder work from it unchanged.
export const TOOTH_MODEL = { h: 0.2, lo: -58.305023384094184, hi: 4021, mean: 1907.0513121865397, std: 670.6687916924831, soft: 40, dentine: 1750,
  credit: 'ToothSeg (Isensee, van Nistelrooij, Krämer, Vinayahalingam and others; weights CC BY 4.0), trained on the ToothFairy2 scans (CC BY-SA)' };

/**
 * flipStack(vol) → the same scan with its slices in the opposite order, turned over in place (no copy of the voxels). For a
 * scan whose files did not say which way up it is (vol.guessed) and was stacked the wrong way.
 */
export function flipStack(vol) {
  const [nx, ny, nz] = vol.dims, sl = nx * ny, d = vol.data, tmp = new Int16Array(sl);
  for (let k = 0; k < nz >> 1; k++) { const a = k * sl, b = (nz - 1 - k) * sl; tmp.set(d.subarray(a, a + sl)); d.copyWithin(a, b, b + sl); d.set(tmp, b); }
  return { ...vol, flipped: !vol.flipped };
}

/**
 * modelMap(vol, levels, P) → [gain, offset] | null: how the scan's values (data + shift) are put on the CT-like scale the
 * network was trained on, v·gain + offset. null (as they are) when the tooth's own levels — levels: { dentine, soft } in
 * data units, from segmentTooth — are where a CT has them; otherwise soft tissue is sent to 40 and dentine to 1750. With no
 * levels, a scan that is not CT-like at all (P = windowPresets(vol)) is stretched as its window presets are.
 */
export function modelMap(vol, levels = null, P = null) {
  const M = TOOTH_MODEL, sh = vol.shift || 0;
  if (levels && levels.dentine > levels.soft + 100) {
    const dn = levels.dentine + sh, so = levels.soft + sh; if (dn >= 900 && dn <= 2600 && so >= -300 && so <= 400) return null;
    const g = (M.dentine - M.soft) / (dn - so); return [g, M.soft - g * so];
  }
  P = P || windowPresets(vol); if (P.hu) return null;
  // (windowPresets: value = a + (HU-like + 1000)·k, soft at 40 and the bone window's level at 700)
  const k = (P.bone.l - P.soft.l) / 660; if (!(k > 0)) return null; return [1 / k, 40 - (P.soft.l + sh) / k];
}

/**
 * modelFrame(vol, seed, rules) → { centre, n }: the cube of scan handed to the network for the tooth tapped at seed (patient
 * mm). With the tooth the rules found (rules: segmentTooth's result) it is centred on that and reaches 4½ mm past it all
 * round, so that a root the rules cut short is still inside; without, it is 25.6 × 25.6 × 32 mm round the tap. n = [n0, n1, n2]
 * voxels of 0.2 mm, in sizes the network takes (multiples of 32 across the slices, of 16 along them), about 2.9 million voxels
 * at most; the tap is kept at least 3 mm inside.
 * A tooth the rules found less than 18 mm long every way is not a whole tooth — a cusp, or a crown without its root, when
 * the tap was near the biting edge — and is no guide to the cube: the cube is then the one round the tap, as without rules
 * (sized to such a piece it was too small for the tooth, and the tooth reached its sides even after the second try).
 */
export function modelFrame(vol, seed, rules = null, o = {}) {
  const h = TOOTH_MODEL.h, ok = !!(rules && !rules.error && rules.lo && rules.hi && Math.max(...[0, 1, 2].map((a) => rules.hi[a] - rules.lo[a])) >= (o.minLength ?? 18)), pad = o.pad ?? 4.5;
  const ext = ok ? [0, 1, 2].map((a) => rules.hi[a] - rules.lo[a]) : [25.6 - 2 * pad, 25.6 - 2 * pad, 32 - 2 * pad];
  const centre = ok ? [0, 1, 2].map((a) => (rules.lo[a] + rules.hi[a]) / 2) : seed.slice(0, 3);
  const n = [0, 1, 2].map((a) => { const m = a === 2 ? 16 : 32; return Math.max(96, Math.min(a === 2 ? 176 : 160, Math.ceil((ext[a] + 2 * pad) / h / m - 1e-6) * m)); });
  while (n[0] * n[1] * n[2] > 2.9e6) { const a = n[2] > 128 ? 2 : n[0] >= n[1] ? 0 : 1; n[a] -= a === 2 ? 16 : 32; }
  for (let a = 0; a < 3; a++) { const half = Math.max(0, (n[a] - 1) / 2 * h - 3); centre[a] = Math.max(seed[a] - half, Math.min(seed[a] + half, centre[a])); }
  return { centre, n };
}

/**
 * modelFrameAgain(fr, one, seed) → { centre, n } | null: the cube for the network's second try, when the tooth it found
 * (one: modelTooth's result) reached the sides of the first one, fr (one.touches). Along each axis the tooth reached, the
 * cube is made up to 6.4 mm longer — on the side it reached, or on both when it reached both — as far as the sizes
 * modelFrame allows, and where it reached one side only and could not grow that far, it is also moved towards that side, so
 * that that side goes out at least 6 mm — and further, when there is room, so that the opposite side is left 8 mm past the
 * far end of the tooth (one.lo, one.hi): a tooth tapped near its biting edge has most of its length beyond the first cube,
 * which was centred on the tap. (Only for a tooth found at least 10 mm long that way: a shorter piece at the tap may be the
 * tip of the tooth it bites on, and the tapped tooth on the other side. 8 mm, not less: the tooth it bites on is just past
 * that end, and a sliver of it at the cube's edge is taken by the network as part of this tooth, too small to part off.) A
 * tooth that had to be parted from another (one.parted) is asked for again as it was before: the cube is not made bigger —
 * more of the other tooth, or of a third, may join on at a narrower bridge than theirs and be parted off instead — nor
 * taken further away than 6 mm (what was left of the other tooth may then be too small to part off, and be taken as part of
 * this one). The tap is kept 2 mm inside.
 * null when there is nothing to change (the tooth was all inside, or the cube can neither grow nor move).
 */
export function modelFrameAgain(fr, one, seed) {
  const h = TOOTH_MODEL.h, c = fr.centre.slice(), n = fr.n.slice(), touches = one.touches; let moved = false;
  touches.forEach((p, a) => {
    if (!p[0] && !p[1]) return; const one1 = p[0] !== p[1], s = p[1] ? 1 : -1, m = a === 2 ? 16 : 32;
    let g = one.parted ? 0 : Math.max(0, Math.min(32, (a === 2 ? 176 : 160) - n[a])); while (g > 0 && n[0] * n[1] * n[2] / n[a] * (n[a] + g) > 2.9e6) g -= m;
    if (g > 0) { n[a] += g; moved = true; }
    if (one1) { c[a] += s * (g / 2 * h + Math.max(0, 6 - g * h)); moved = true;
      if (one.lo && one.hi && !one.parted && one.hi[a] - one.lo[a] >= 10) { const far = s > 0 ? one.lo[a] - 8 + (n[a] - 1) / 2 * h : one.hi[a] + 8 - (n[a] - 1) / 2 * h; if (s * (far - c[a]) > 0) c[a] = far; } }
  });
  if (!moved) return null;
  for (let a = 0; a < 3; a++) { const half = Math.max(0, (n[a] - 1) / 2 * h - 2); c[a] = Math.max(seed[a] - half, Math.min(seed[a] + half, c[a])); }
  return { centre: c, n };
}

/**
 * modelCube(vol, centre, n, map) → { x: Float32Array (n0·n1·n2, x fastest), n, o, h }: the scan round centre on the network's
 * own 0.2 mm grid, o the patient position of its first voxel. The cube is first moved onto a voxel of the scan, so a 0.2 mm
 * scan is copied as it is rather than blurred; any other is read between its voxels (trilinear; past the scan's edge the edge
 * is repeated). The values (data + shift, then map = [gain, offset] if given) are put on the network's scale: clipped to its
 * range, less its mean, over its spread.
 */
export function modelCube(vol, centre, n, map = null) {
  const M = TOOTH_MODEL, h = M.h, dims = vol.dims, sp = vol.spacing, org = vol.origin, d = vol.data, sh = vol.shift || 0, NX = dims[0], NY = dims[1];
  const o = [0, 1, 2].map((a) => org[a] + Math.round((centre[a] - (n[a] - 1) / 2 * h - org[a]) / sp[a]) * sp[a]);
  const axis = (a) => { const N = dims[a], i0 = new Int32Array(n[a]), i1 = new Int32Array(n[a]), w = new Float32Array(n[a]);
    for (let q = 0; q < n[a]; q++) { const f = Math.max(0, Math.min(N - 1, (o[a] + q * h - org[a]) / sp[a])), i = Math.min(N - 1, Math.floor(f + 1e-9)); i0[q] = i; i1[q] = Math.min(N - 1, i + 1); const t = f - i; w[q] = t < 1e-6 ? 0 : t; } return [i0, i1, w]; };
  const [xa, xb, xw] = axis(0), [ya, yb, yw] = axis(1), [za, zb, zw] = axis(2), x = new Float32Array(n[0] * n[1] * n[2]), g = map ? map[0] : 1, b = (map ? map[1] : 0) + g * sh; let q = 0;
  for (let k = 0; k < n[2]; k++) { const k0 = za[k] * NX * NY, k1 = zb[k] * NX * NY, tz = zw[k];
    for (let j = 0; j < n[1]; j++) { const r00 = k0 + ya[j] * NX, r01 = k0 + yb[j] * NX, r10 = k1 + ya[j] * NX, r11 = k1 + yb[j] * NX, ty = yw[j];
      for (let i = 0; i < n[0]; i++, q++) { const a0 = xa[i], a1 = xb[i], tx = xw[i];
        let v = tx || ty || tz ? ((d[r00 + a0] * (1 - tx) + d[r00 + a1] * tx) * (1 - ty) + (d[r01 + a0] * (1 - tx) + d[r01 + a1] * tx) * ty) * (1 - tz) + ((d[r10 + a0] * (1 - tx) + d[r10 + a1] * tx) * (1 - ty) + (d[r11 + a0] * (1 - tx) + d[r11 + a1] * tx) * ty) * tz : d[r00 + a0];
        v = v * g + b; x[q] = ((v < M.lo ? M.lo : v > M.hi ? M.hi : v) - M.mean) / M.std; } } }
  return { x, n: n.slice(), o, h };
}

/** the six neighbours of voxel q of an n0 × n1 × n2 grid (x fastest) that lie inside it, written into out → how many */
function six(q, n0, n1, n2, out) {
  const sl = n0 * n1, i = q % n0, j = ((q / n0) | 0) % n1, k = (q / sl) | 0; let c = 0;
  if (i > 0) out[c++] = q - 1; if (i < n0 - 1) out[c++] = q + 1; if (j > 0) out[c++] = q - n0; if (j < n1 - 1) out[c++] = q + n0; if (k > 0) out[c++] = q - sl; if (k < n2 - 1) out[c++] = q + sl;
  return c;
}
/** joined-up blocks (faces touching) of the voxels where is(q), numbered from 1 in the order they are met → { ids, sizes } */
function blocks6(n, is) {
  const [n0, n1, n2] = n, N = n0 * n1 * n2, ids = new Uint16Array(N), st = new Int32Array(N), nb = new Int32Array(6), sizes = [0];
  for (let q0 = 0; q0 < N; q0++) { if (ids[q0] || !is(q0) || sizes.length > 65000) continue; const L = sizes.length; let c = 0, top = 0; st[top++] = q0; ids[q0] = L;
    while (top) { const q = st[--top]; c++; const m = six(q, n0, n1, n2, nb); for (let t = 0; t < m; t++) { const u = nb[t]; if (!ids[u] && is(u)) { ids[u] = L; st[top++] = u; } } }
    sizes.push(c); }
  return { ids, sizes };
}
/** numbered voxels spread, a layer of one voxel at a time (at most `layers`), into the voxels where may(q) that have no number
 *  yet; a voxel reached by two numbers in the same layer takes the higher */
function spread6(ids, n, may, layers = Infinity) {
  const [n0, n1, n2] = n, N = n0 * n1 * n2, nb = new Int32Array(6), mark = new Uint8Array(N); let cur = []; for (let q = 0; q < N; q++) if (ids[q]) cur.push(q);
  for (let layer = 0; layer < layers && cur.length; layer++) {
    const cand = []; for (const q of cur) { const m = six(q, n0, n1, n2, nb); for (let t = 0; t < m; t++) { const u = nb[t]; if (!ids[u] && !mark[u] && may(u)) { mark[u] = 1; cand.push(u); } } }
    const val = new Uint16Array(cand.length); for (let c = 0; c < cand.length; c++) { const m = six(cand[c], n0, n1, n2, nb); let best = 0; for (let t = 0; t < m; t++) if (ids[nb[t]] > best) best = ids[nb[t]]; val[c] = best; }
    for (let c = 0; c < cand.length; c++) ids[cand[c]] = val[c];
    cur = cand;
  }
  return ids;
}

/**
 * modelTeeth(lab, n) → { ids: Uint16Array (0 none, 1… a tooth), count }: the network's answer (per voxel 0 background,
 * 1 centre, 2 border) as teeth. Every joined-up block of centre voxels of 4 mm³ or more is a tooth; each is grown outwards a
 * voxel at a time (ten at most) into the border voxels, which go to the tooth that reaches them first.
 */
export function modelTeeth(lab, n, o = {}) {
  const h = TOOTH_MODEL.h, { ids, sizes } = blocks6(n, (q) => lab[q] === 1), min = (o.minCore ?? 4) / (h * h * h), re = new Uint16Array(sizes.length); let count = 0;
  for (let L = 1; L < sizes.length; L++) if (sizes[L] >= min) re[L] = ++count;
  for (let q = 0; q < ids.length; q++) if (ids[q]) ids[q] = re[ids[q]];
  spread6(ids, n, (q) => lab[q] === 2, o.layers ?? 10);
  return { ids, count };
}

/**
 * modelTooth(ids, n, o, seed) → { mask: Uint8Array, id, parted, touches, lo, hi } | { error }: the tooth of modelTeeth at the tap (seed,
 * patient mm; o the cube's first voxel) — the one the tap is in, else the nearest within 1½ mm.
 * Where two teeth touch (an upper and a lower tooth biting together) the network may give them one number. Such a tooth is
 * parted at the narrow bridge: it is shrunk by 0.6, 1.0, 1.4 and then 1.8 mm (city-block) until it falls into two or more
 * sizeable pieces (each 15% of what is left and 30 mm³), every voxel then goes to the piece that reaches it first, and the
 * piece at the tap is kept. parted: the sizes of the shrunken pieces (mm³), or null. touches: per axis, whether the tooth
 * reaches the cube's [low, high] side; lo, hi: the patient mm of its first and last voxels along each axis.
 */
export function modelTooth(ids, n, o, seed) {
  const [n0, n1, n2] = n, sl = n0 * n1, N = sl * n2, h = TOOTH_MODEL.h, q = [0, 1, 2].map((a) => Math.round((seed[a] - o[a]) / h));
  if (q.some((v, a) => !(v >= 0 && v < n[a]))) return { error: 'The tap lies outside the part of the scan the model was given.' };
  const sq = q[0] + n0 * (q[1] + n1 * q[2]); let id = ids[sq];
  if (!id) { const R = Math.round(1.5 / h); let bd = R * R + 1;
    for (let k = Math.max(0, q[2] - R); k <= Math.min(n2 - 1, q[2] + R); k++) for (let j = Math.max(0, q[1] - R); j <= Math.min(n1 - 1, q[1] + R); j++) for (let i = Math.max(0, q[0] - R); i <= Math.min(n0 - 1, q[0] + R); i++) {
      const u = i + n0 * (j + n1 * k); if (!ids[u]) continue; const dd = (i - q[0]) ** 2 + (j - q[1]) ** 2 + (k - q[2]) ** 2; if (dd < bd) { bd = dd; id = ids[u]; } } }
  if (!id) return { error: 'The model found no tooth where you tapped: tap the middle of the crown.' };
  let mask = new Uint8Array(N); for (let u = 0; u < N; u++) if (ids[u] === id) mask[u] = 1;
  // how deep each voxel lies inside the tooth (city-block, in voxels, counted to 10; 255 = deeper still)
  const depth = new Uint8Array(N), nb = new Int32Array(6); let cur = [];
  for (let u = 0; u < N; u++) { if (!mask[u]) continue; const m = six(u, n0, n1, n2, nb); let edge = m < 6; for (let t = 0; t < m && !edge; t++) if (!mask[nb[t]]) edge = true; if (edge) { depth[u] = 1; cur.push(u); } }
  for (let dp = 2; dp <= 10 && cur.length; dp++) { const next = []; for (const u of cur) { const m = six(u, n0, n1, n2, nb); for (let t = 0; t < m; t++) { const w = nb[t]; if (mask[w] && !depth[w]) { depth[w] = dp; next.push(w); } } } cur = next; }
  for (let u = 0; u < N; u++) if (mask[u] && !depth[u]) depth[u] = 255;
  let parted = null; const vv = h * h * h;
  for (const K of [3, 5, 7, 9]) {
    const { ids: cl, sizes } = blocks6(n, (u) => depth[u] > K); if (sizes.length < 3) continue;
    let tot = 0; for (let L = 1; L < sizes.length; L++) tot += sizes[L];
    const big = []; for (let L = 1; L < sizes.length; L++) if (sizes[L] >= 0.15 * tot && sizes[L] * vv >= 30) big.push(L);
    if (big.length < 2) continue;
    const keep = new Uint8Array(sizes.length); for (const L of big) keep[L] = 1; for (let u = 0; u < N; u++) if (cl[u] && !keep[cl[u]]) cl[u] = 0;
    spread6(cl, n, (u) => mask[u] === 1);
    let piece = mask[sq] ? cl[sq] : 0;
    if (!piece) { let bd = Infinity; for (let u = 0; u < N; u++) { if (!cl[u]) continue; const i = u % n0, j = ((u / n0) | 0) % n1, k = (u / sl) | 0, dd = (i - q[0]) ** 2 + (j - q[1]) ** 2 + (k - q[2]) ** 2; if (dd < bd) { bd = dd; piece = cl[u]; } } }
    const m2 = new Uint8Array(N); for (let u = 0; u < N; u++) if (cl[u] === piece) m2[u] = 1; mask = m2;
    parted = { at: K * h, sizes: big.map((L) => Math.round(sizes[L] * vv)) }; break;
  }
  const touches = [[false, false], [false, false], [false, false]], lo = [n0, n1, n2], hi = [-1, -1, -1];
  for (let u = 0; u < N; u++) { if (!mask[u]) continue; const i = u % n0, j = ((u / n0) | 0) % n1, k = (u / sl) | 0;
    if (i < lo[0]) lo[0] = i; if (i > hi[0]) hi[0] = i; if (j < lo[1]) lo[1] = j; if (j > hi[1]) hi[1] = j; if (k < lo[2]) lo[2] = k; if (k > hi[2]) hi[2] = k;
    if (i === 0) touches[0][0] = true; if (i === n0 - 1) touches[0][1] = true; if (j === 0) touches[1][0] = true; if (j === n1 - 1) touches[1][1] = true; if (k === 0) touches[2][0] = true; if (k === n2 - 1) touches[2][1] = true; }
  return { mask, id, parted, touches, lo: lo.map((v, a) => o[a] + v * h), hi: hi.map((v, a) => o[a] + v * h) };
}

/**
 * toothFromMask(vol, cube, mask, o) → the tooth result, as segmentTooth gives it (with model: true), for a tooth outlined on
 * another grid: cube { n, o, h } and mask (Uint8Array on it, x fastest), as from modelTooth.
 * Each voxel of the scan takes the cube voxel nearest to it. o.seeds: the taps (the piece the first is on is kept, or the
 * largest); o.erase: balls { p, r } cut away, as for segmentTooth; o.not: "not tooth" points, cut away as balls of o.notR
 * (1 mm); o.rules: segmentTooth's own result for the same tap, whose grey levels are kept (otherwise dentine is the tooth's
 * median grey and soft tissue o.soft or the scan's soft-tissue window). Pulp spaces are filled.
 * The threshold T — which sets where the replica's surface sits between a tooth voxel and a darker one beside it — is the grey
 * half way across the outline that was given (the median over its faces), kept between 30% and 80% of the way from soft tissue
 * to dentine: the network chooses which edge is the tooth's, the scan's own grey places it.
 */
export function toothFromMask(vol, cube, mask, o = {}) {
  const [n0, n1, n2] = cube.n, h = cube.h || TOOTH_MODEL.h, co = cube.o, [NX, NY, NZ] = vol.dims, [sx, sy, sz] = vol.spacing, org = vol.origin, d = vol.data;
  let a0 = n0, a1 = -1, b0 = n1, b1 = -1, c0 = n2, c1 = -1;
  for (let k = 0, u = 0; k < n2; k++) for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++, u++) if (mask[u]) { if (i < a0) a0 = i; if (i > a1) a1 = i; if (j < b0) b0 = j; if (j > b1) b1 = j; if (k < c0) c0 = k; if (k > c1) c1 = k; }
  if (a1 < 0) return { error: 'The model found no tooth where you tapped: tap the middle of the crown.' };
  const lim = (v, N) => Math.max(0, Math.min(N - 1, v));
  const i0 = lim(Math.floor((co[0] + a0 * h - org[0]) / sx) - 2, NX), i1 = lim(Math.ceil((co[0] + a1 * h - org[0]) / sx) + 2, NX), j0 = lim(Math.floor((co[1] + b0 * h - org[1]) / sy) - 2, NY), j1 = lim(Math.ceil((co[1] + b1 * h - org[1]) / sy) + 2, NY);
  const k0 = lim(Math.floor((co[2] + c0 * h - org[2]) / sz) - 2, NZ), k1 = lim(Math.ceil((co[2] + c1 * h - org[2]) / sz) + 2, NZ), nx = i1 - i0 + 1, ny = j1 - j0 + 1, nz = k1 - k0 + 1, n = nx * ny * nz;
  if (nx < 3 || ny < 3 || nz < 3) return { error: 'The model found no tooth where you tapped: tap the middle of the crown.' };
  const box = { i0, j0, k0, nx, ny, nz }, I = new Int16Array(n), lab = new Uint8Array(n);
  const near = (m, a, from, sp, lenC) => { const out = new Int32Array(m); for (let t = 0; t < m; t++) { const c = Math.floor((org[a] + (from + t) * sp - co[a]) / h + 0.5); out[t] = c >= 0 && c < lenC ? c : -1; } return out; };
  const cx = near(nx, 0, i0, sx, n0), cy = near(ny, 1, j0, sy, n1), cz = near(nz, 2, k0, sz, n2);
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++) { I[q] = d[(i0 + i) + NX * ((j0 + j) + NY * (k0 + k))]; if (cx[i] >= 0 && cy[j] >= 0 && cz[k] >= 0 && mask[cx[i] + n0 * (cy[j] + n1 * cz[k])]) lab[q] = 1; }
  // what was cut away by hand
  const balls = (o.erase || []).concat((o.not || []).map((p) => ({ p, r: o.notR ?? 1 }))), bi = (x, a) => Math.floor((x - org[a]) / vol.spacing[a]);
  for (const e of balls) { const r = e.r, p0 = Math.max(0, bi(e.p[0] - r, 0) - i0), p1 = Math.min(nx - 1, bi(e.p[0] + r, 0) + 1 - i0), q0 = Math.max(0, bi(e.p[1] - r, 1) - j0), q1 = Math.min(ny - 1, bi(e.p[1] + r, 1) + 1 - j0), r0 = Math.max(0, bi(e.p[2] - r, 2) - k0), r1 = Math.min(nz - 1, bi(e.p[2] + r, 2) + 1 - k0);
    for (let k = r0; k <= r1; k++) for (let j = q0; j <= q1; j++) for (let i = p0; i <= p1; i++) { const x = org[0] + (i0 + i) * sx - e.p[0], y = org[1] + (j0 + j) * sy - e.p[1], z = org[2] + (k0 + k) * sz - e.p[2]; if (x * x + y * y + z * z <= r * r) lab[i + nx * (j + ny * k)] = 0; } }
  // the piece the first tap is on (or the largest), then the pulp filled
  { const id = new Int32Array(n), st = new Int32Array(n), sizes = [0]; let want = 0;
    for (let q0 = 0; q0 < n; q0++) { if (!lab[q0] || id[q0]) continue; const L = sizes.length; let c = 0, top = 0; id[q0] = L; st[top++] = q0;
      while (top) { const q = st[--top], i = q % nx, j = ((q / nx) | 0) % ny, k = (q / (nx * ny)) | 0; c++;
        for (let cc = -1; cc <= 1; cc++) { const kk = k + cc; if (kk < 0 || kk >= nz) continue; for (let b = -1; b <= 1; b++) { const jj = j + b; if (jj < 0 || jj >= ny) continue; for (let a = -1; a <= 1; a++) { const ii = i + a; if (ii < 0 || ii >= nx) continue; const u = ii + nx * (jj + ny * kk); if (lab[u] && !id[u]) { id[u] = L; st[top++] = u; } } } } }
      sizes.push(c); }
    const s = o.seeds && o.seeds[0]; if (s) { const si = Math.round((s[0] - org[0]) / sx) - i0, sj = Math.round((s[1] - org[1]) / sy) - j0, sk = Math.round((s[2] - org[2]) / sz) - k0; if (si >= 0 && sj >= 0 && sk >= 0 && si < nx && sj < ny && sk < nz) want = id[si + nx * (sj + ny * sk)]; }
    if (!want) for (let L = 1; L < sizes.length; L++) if (!want || sizes[L] > sizes[want]) want = L;
    for (let q = 0; q < n; q++) if (lab[q] && id[q] !== want) lab[q] = 0; }
  { const cav = cavities(lab, null, nx, ny, nz); for (let q = 0; q < n; q++) if (cav[q]) lab[q] = 1; }
  // size, extent and long axis, as in segmentTooth
  let count = 0; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], m1 = [0, 0, 0], m2 = [0, 0, 0, 0, 0, 0];
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++) { if (!lab[q]) continue; count++;
    const x = org[0] + (i0 + i) * sx, y = org[1] + (j0 + j) * sy, z = org[2] + (k0 + k) * sz; if (x < lo[0]) lo[0] = x; if (y < lo[1]) lo[1] = y; if (z < lo[2]) lo[2] = z; if (x > hi[0]) hi[0] = x; if (y > hi[1]) hi[1] = y; if (z > hi[2]) hi[2] = z;
    m1[0] += x; m1[1] += y; m1[2] += z; m2[0] += x * x; m2[1] += y * y; m2[2] += z * z; m2[3] += x * y; m2[4] += x * z; m2[5] += y * z; }
  if (!count) return { error: 'Nothing is left of the tooth: undo the last cut.' };
  const c = m1.map((v) => v / count), Cv = [[m2[0] / count - c[0] * c[0], m2[3] / count - c[0] * c[1], m2[4] / count - c[0] * c[2]], [0, m2[1] / count - c[1] * c[1], m2[5] / count - c[1] * c[2]], [0, 0, m2[2] / count - c[2] * c[2]]]; Cv[1][0] = Cv[0][1]; Cv[2][0] = Cv[0][2]; Cv[2][1] = Cv[1][2];
  let ax = [0, 0, 1]; for (let it = 0; it < 60; it++) { const v = [0, 1, 2].map((r) => Cv[r][0] * ax[0] + Cv[r][1] * ax[1] + Cv[r][2] * ax[2]), l = Math.hypot(...v) || 1; ax = v.map((x) => x / l); }
  if (ax[2] < 0) ax = ax.map((x) => -x);
  let tmin = Infinity, tmax = -Infinity; const tq = new Float32Array(2 * count), vals = new Int16Array(count); let w = 0;
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++) { if (!lab[q]) continue; const t = (org[0] + (i0 + i) * sx - c[0]) * ax[0] + (org[1] + (j0 + j) * sy - c[1]) * ax[1] + (org[2] + (k0 + k) * sz - c[2]) * ax[2]; tq[2 * w] = t; tq[2 * w + 1] = I[q]; vals[w++] = I[q]; if (t < tmin) tmin = t; if (t > tmax) tmax = t; }
  // the crown is the end with the brighter material (enamel)
  let up = 0, nu = 0, dn = 0, nd = 0; const qt = (tmax - tmin) / 4; for (let a = 0; a < tq.length; a += 2) { if (tq[a] > tmax - qt) { up += tq[a + 1]; nu++; } else if (tq[a] < tmin + qt) { dn += tq[a + 1]; nd++; } }
  const crown = (nu ? up / nu : 0) >= (nd ? dn / nd : 0) ? 1 : -1;
  // grey levels: the tooth's own. Its voxels fall into two classes where there is enamel — dentine (the middle of the darker
  // class) and enamel (of the brighter); with no second class to speak of, dentine is the tooth's median grey. (Not the
  // rules' levels for the same tap: they are read in the one slice the rules start from, and differ from tap to tap — and with
  // them what the canal finder made of the same tooth. Only soft tissue, read just outside the tooth, is taken from them.)
  const R = o.rules && !o.rules.error && o.rules.levels ? o.rules : null; vals.sort();
  const soft = R ? R.levels.soft : (o.soft ?? windowPresets(vol).soft.l), stp = 1 + ((count / 60000) | 0), smp = []; for (let a = 0; a < count; a += stp) smp.push(vals[a]);
  const two = o.ownLevels === false ? null : twoLevels(smp), split = !!two && two.share > 0.03 && two.share < 0.6 && two.hi - two.lo > 0.3 * Math.max(1, two.lo - soft);
  const dentine = o.ownLevels === false && R ? R.levels.dentine : split ? two.lo : vals[count >> 1];
  const levels = o.ownLevels === false && R ? { ...R.levels } : { dentine, enamel: split ? two.hi : null, contrast: dentine - soft, soft }, ref = o.ownLevels === false && R && R.ref != null ? R.ref : dentine;
  // the grey half way across the outline: over the faces between a tooth voxel and a darker voxel beside it that is not
  const mids = [], steps = [1, -1, nx, -nx, nx * ny, -nx * ny];
  for (let k = 1, sl = nx * ny; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const q = i + nx * (j + ny * k); if (!lab[q]) continue; for (let t = 0; t < 6; t++) { const u = q + steps[t]; if (!lab[u] && I[u] < I[q]) mids.push((I[q] + I[u]) / 2); } }
  mids.sort((a, b) => a - b); const C = Math.max(1, dentine - soft);
  const T = Math.round(mids.length ? Math.max(soft + 0.3 * C, Math.min(soft + 0.8 * C, mids[mids.length >> 1])) : (R ? R.T : soft + 0.55 * C)), dI = Math.max(50, ref - T);
  // the middle of the crown: of the fifth of the tooth nearest its crown end
  const top = [0, 0, 0]; { let nT = 0; const cut = crown > 0 ? tmax - (tmax - tmin) / 5 : tmin + (tmax - tmin) / 5;
    for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++) { if (!lab[q]) continue; const x = org[0] + (i0 + i) * sx, y = org[1] + (j0 + j) * sy, z = org[2] + (k0 + k) * sz, t = (x - c[0]) * ax[0] + (y - c[1]) * ax[1] + (z - c[2]) * ax[2]; if (crown > 0 ? t >= cut : t <= cut) { top[0] += x; top[1] += y; top[2] += z; nT++; } }
    for (let a = 0; a < 3; a++) top[a] = nT ? top[a] / nT : c[a]; }
  return { lab, box, count, volume: count * sx * sy * sz, lo, hi, touch: 0, near: 0, T, dI, ref, seedOk: true, axis: ax, centre: c, crown, length: tmax - tmin, ends: [tmin, tmax], top, vol, levels, model: true };
}

// ───────────────────────────── implant planning ─────────────────────────────
// Straumann implants placed in the CBCT, planned as coDiagnostiX plans them. Each is a solid of revolution about its axis, from
// its shoulder (the top of the implant: the platform of a Bone Level implant, the top of the polished neck of a Tissue Level one)
// to its apex. The sizes are the catalogue's (ImplantRef's Straumann catalogue). The outline is drawn from the published
// diameter and length in the shape of each line — parallel, tapered towards the apex, or tapered all along — close to the real
// implant, not the manufacturer's CAD. Positions are patient millimetres (LPS), as everywhere in this file.
// An implant as kept: { id, fdi, line, d, L, platform, neck ('S' | 'SP' | ''), P: shoulder centre, a: unit axis shoulder → apex, H }.
const L6_18 = [6, 8, 10, 12, 14, 16, 18], L6_16 = [6, 8, 10, 12, 14, 16], L6_14 = [6, 8, 10, 12, 14], L6_12 = [6, 8, 10, 12], L8_14 = [8, 10, 12, 14], L8_18 = [8, 10, 12, 14, 16, 18], L4_14 = [4, 6, 8, 10, 12, 14];
export const IMPLANT_LINES = [
  { id: 'BLX', name: 'BLX', level: 'bone', body: 'tapered', sizes: [
    { d: 3.5, platform: 'RB', L: L8_18 }, { d: 3.75, platform: 'RB', L: L6_18 }, { d: 4.0, platform: 'RB', L: L6_18 }, { d: 4.5, platform: 'RB', L: L6_18 },
    { d: 5.0, platform: 'WB', L: L6_18 }, { d: 5.5, platform: 'WB', L: L6_16 }, { d: 6.5, platform: 'WB', L: L6_16 }] },
  { id: 'BLT', name: 'Bone Level Tapered', level: 'bone', body: 'apical', sizes: [
    { d: 2.9, platform: 'SC', L: [10, 12, 14] }, { d: 3.3, platform: 'NC', L: L8_18 }, { d: 4.1, platform: 'RC', L: L8_18 }, { d: 4.8, platform: 'RC', L: L8_18 }] },
  { id: 'BL', name: 'Bone Level', level: 'bone', body: 'parallel', sizes: [
    { d: 3.3, platform: 'NC', L: L8_14 }, { d: 4.1, platform: 'RC', L: L8_14 }, { d: 4.8, platform: 'RC', L: L8_14 }] },
  { id: 'TLX', name: 'TLX', level: 'tissue', body: 'tapered', sizes: [
    { d: 3.75, platform: 'NT', shoulder: 3.5, necks: ['S', 'SP'], L: L6_18 }, { d: 4.5, platform: 'NT', shoulder: 3.5, necks: ['S', 'SP'], L: L6_18 },
    { d: 3.75, platform: 'RT', shoulder: 4.8, necks: ['S', 'SP'], L: L6_18 }, { d: 4.5, platform: 'RT', shoulder: 4.8, necks: ['S', 'SP'], L: L6_18 },
    { d: 5.5, platform: 'WT', shoulder: 6.5, necks: ['S', 'SP'], L: L6_12 }, { d: 6.5, platform: 'WT', shoulder: 6.5, necks: ['S', 'SP'], L: L6_12 }] },
  { id: 'TL', name: 'Tissue Level', level: 'tissue', body: 'parallel', sizes: [
    { d: 3.3, platform: 'RN', shoulder: 4.8, necks: ['S'], L: [8, 10, 12, 14, 16] }, { d: 4.1, platform: 'RN', shoulder: 4.8, necks: ['S'], L: L6_16 }, { d: 4.8, platform: 'RN', shoulder: 4.8, necks: ['S'], L: L6_14 }, { d: 4.8, platform: 'WN', shoulder: 6.5, necks: ['S'], L: L6_12 },
    { d: 3.3, platform: 'NNC', shoulder: 3.5, necks: ['SP'], L: L8_14 }, { d: 3.3, platform: 'RN', shoulder: 4.8, necks: ['SP'], L: L8_14 }, { d: 4.1, platform: 'RN', shoulder: 4.8, necks: ['SP'], L: L4_14 }, { d: 4.8, platform: 'RN', shoulder: 4.8, necks: ['SP'], L: L4_14 }, { d: 4.8, platform: 'WN', shoulder: 6.5, necks: ['SP'], L: [4, 6, 8, 10, 12] }] },
];
/** the height of a Tissue Level implant's polished neck: Standard and Standard Plus */
export const NECKS = { S: 2.8, SP: 1.8 };
/** a line's sizes that come with a neck ('' for Bone Level) */
export const implantSizes = (lineId, neck = '') => { const ln = IMPLANT_LINES.find((l) => l.id === lineId); return ln ? ln.sizes.filter((z) => (ln.level === 'bone' ? !neck : (z.necks || []).includes(neck))) : []; };
/** an implant's size from the library: { line, size } — or null when there is no such implant */
export function implantSize(imp) {
  const ln = IMPLANT_LINES.find((l) => l.id === imp.line); if (!ln) return null;
  const z = implantSizes(ln.id, ln.level === 'bone' ? '' : imp.neck).find((s) => Math.abs(s.d - imp.d) < 1e-6 && s.platform === imp.platform && s.L.includes(imp.L));
  return z ? { line: ln, size: z } : null;
}
/** an implant's name as written in notes: "BLX Ø4.0 × 10 mm RB", "TLX SP Ø4.5 × 10 mm RT" */
export function implantName(imp) {
  const k = implantSize(imp), d = Math.abs(imp.d * 10 - Math.round(imp.d * 10)) < 1e-6 ? imp.d.toFixed(1) : String(+imp.d.toFixed(2)); return `${imp.line}${k && k.line.level === 'tissue' ? ' ' + imp.neck : ''} Ø${d} × ${imp.L} mm ${imp.platform}`;
}
const nrm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const crs3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// ── each line's shape, from Straumann's published dimensions (Basic Information leaflets for BL/BLT, BLX/TLX and TL) ──
// The outside is the real implant's: its core and thread (pitch, number of starts, depth, the flanks' slope), the neck and the
// apex, and the flutes. Where a leaflet's table could not be tied to a diameter the value is the nearest sensible one, and the
// inside (the connection and the screw hole) is drawn to look right, not to measure: it is never used in a check.
const BLX_DS = [3.5, 3.75, 4.0, 4.5, 5.0, 5.5, 6.5];
const BLX_TAB = {
  lead: { s: [1.7, 1.7, 1.8, 2.0, 1.9, 2.1, 2.3], m: [2.1, 2.2, 2.25, 2.5, 2.3, 2.5, 2.7], l: [2.5, 2.6, 2.7, 2.8, 2.7, 2.8, 3.1] },   // a double thread: lead per turn (6–8, 10–14, 16–18 mm)
  apexThread: [2.75, 2.9, 2.9, 3.5, 3.6, 4.0, 5.2], apexCore: [1.9, 1.9, 1.9, 1.9, 2.0, 2.2, 3.0], depth: [0.35, 0.35, 0.4, 0.45, 0.5, 0.5, 0.6],
};
/** Bone Level Tapered by diameter: platform, apical core (F) and thread (G) diameters, the tapered part's length (T) */
const BLT_TAB = { 2.9: { plat: 2.8, F: 0.6, G: 1.5, T: 3.9 }, 3.3: { plat: 3.1, F: 1.1, G: 2.0, T: 5.3 }, 4.1: { plat: 3.7, F: 1.8, G: 2.7, T: 5.8 }, 4.8: { plat: 4.4, F: 2.3, G: 3.2, T: 6.3 } };
/** the inside, by platform: [opening radius, its depth, the screw hole's radius, the hole's depth] (drawn, not measured) */
const CONN = { SC: [1.05, 3.0, 0.7, 5.0], NC: [1.25, 3.6, 0.8, 5.6], RC: [1.55, 4.6, 0.9, 6.9], RB: [1.35, 2.6, 0.8, 5.2], WB: [1.8, 2.8, 0.9, 5.6],
  NNC: [1.2, 3.0, 0.8, 5.5], RN: [1.75, 3.5, 1.0, 6.5], WN: [2.25, 3.5, 1.0, 6.5], NT: [1.15, 2.6, 0.8, 5.2], RT: [1.5, 2.6, 0.8, 5.2], WT: [2.0, 2.8, 0.9, 5.6] };
const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u)), lerp = (a, b, u) => a + (b - a) * u;
/**
 * implantGeometry(sp) — an implant's shape along its axis, t mm down from the middle of its shoulder (t = 0: the platform of a
 * Bone Level implant, the top of a Tissue Level one's shoulder) to its apex (t = total).
 * sp: { line, d, L, platform, neckH, shoulder }  (line: 'BLX' | 'BLT' | 'BL' | 'TLX' | 'TL'; older callers may give body instead)
 * → { total, core(t), major(t) (the thread's crests), radius(t, θ) (the surface, with the thread and the flutes), thread: { lead,
 *     starts, spacing, depth (at its top), from, to }, conn: [rc, depth, rs, holeDepth], prof: the crests' outline [[t, r]…] from
 *     (0, 0) to (total, 0) }
 * At its top the thread's grooves cut in from the crests' outline (as a thread runs out under a shoulder or a neck); towards the
 * apex its crests run down to the core.
 */
export function implantGeometry(sp) {
  const id = sp.line || (sp.body === 'parallel' ? (sp.neckH ? 'TL' : 'BL') : sp.body === 'apical' ? 'BLT' : sp.neckH ? 'TLX' : 'BLX');
  const R = sp.d / 2, n = sp.neckH || 0, total = n + sp.L, L = sp.L;
  let top, core, major, th, flutes = null;   // top(t): the radius above the thread (smooth); core/major: inside the threaded part
  if (id === 'BL' || id === 'BLT') {
    const tab = BLT_TAB[sp.d] || { plat: sp.d - 0.4, F: 0.45 * sp.d, G: 0.66 * sp.d, T: 0.45 * L }, pr = tab.plat / 2, bev = Math.max(0.1, R - pr), from = bev + 0.1;
    top = (t) => lerp(pr, R, Math.min(1, t / bev));
    if (id === 'BL') { const ap = Math.min(1.8, 0.2 * L); major = (t) => (t < total - ap ? R : lerp(R, 0.62 * R, ease((t - total + ap) / ap))); core = (t) => (t < total - ap ? R - 0.3 : lerp(R - 0.3, 0.42 * R, ease((t - total + ap) / ap))); }
    else { const T = Math.min(tab.T, L - 1), t0 = total - T; major = (t) => (t < t0 ? R : lerp(R, tab.G / 2, (t - t0) / T)); core = (t) => (t < t0 ? R - 0.3 : lerp(R - 0.3, tab.F / 2, (t - t0) / T)); flutes = { n: 3, from: t0 + 0.5, w: 0.5 }; }
    th = { lead: 0.8, starts: 1, from, to: total - 0.35, crest: 0.22, flank: 0.2 };
  } else if (id === 'BLX' || id === 'TLX') {
    const i = BLX_DS.findIndex((x) => Math.abs(x - sp.d) < 1e-6), k = i < 0 ? 2 : i, grp = L <= 8 ? 's' : L <= 14 ? 'm' : 'l', lead = BLX_TAB.lead[grp][k];
    const G = BLX_TAB.apexThread[k] / 2, F = BLX_TAB.apexCore[k] / 2, dep = BLX_TAB.depth[k], Tt = L <= 8 ? 2.6 : 5.0;
    let from, neckR;
    if (id === 'BLX') {   // the reduced neck (Ø 3.5 RB, Ø 4.5 WB; Ø 3.4 on the 3.5 mm implant), micro-threads at its foot, then the thread
      const H = L <= 8 ? 1.0 : L <= 14 ? 1.7 : 2.0, M = L <= 8 ? 0.5 : L <= 14 ? 0.85 : 1.0, wb = sp.platform === 'WB'; neckR = (sp.d === 3.5 ? 3.4 : wb ? 4.5 : 3.5) / 2; const pr = wb ? 1.95 : 1.45;
      top = (t) => (t < 0.25 ? lerp(pr, neckR, t / 0.25) : neckR - (t > H - M ? 0.05 * (0.5 - 0.5 * Math.cos(2 * Math.PI * (t - (H - M)) / 0.28)) : 0)); from = H;
    } else {              // TLX: the polished neck flares from the body up to the shoulder
      const rs = (sp.shoulder || sp.d) / 2; neckR = R - 0.15; top = (t) => (t < 0.25 ? rs - 0.25 + t : lerp(rs, neckR, ease((t - 0.25) / Math.max(0.3, n - 0.25)))); from = n;
    }
    const cTop = R - dep, t0 = total - Tt;
    major = (t) => Math.min(t < from + 0.9 ? lerp(neckR, R, ease((t - from) / 0.9)) : R, t < t0 ? R : lerp(R, G, (t - t0) / Tt));
    core = (t) => Math.min(neckR - 0.05, lerp(cTop, F, Math.max(0, (t - from) / (total - from))));
    th = { lead, starts: 2, from, to: total - 0.3, crest: 0.06, flank: 0.14 }; flutes = { n: sp.d <= 3.75 || L <= 6 ? 2 : 4, from: from + 0.6, w: 0.34 };
  } else {                // TL: Standard (2.8 mm neck) and Standard Plus (1.8 mm): the neck flares from the body up to the shoulder
    const rs = (sp.shoulder || sp.d) / 2, cap = Math.min(1.6, 0.9 * R), pitch = sp.platform === 'NNC' ? 0.8 : sp.d === 3.3 && n < 2 ? 1.0 : 1.25, dep = sp.d <= 3.3 ? 0.3 : 0.35;
    top = (t) => (t < 0.25 ? rs - 0.25 + t : lerp(rs, R, ease((t - 0.25) / Math.max(0.3, n - 0.25))));
    major = (t) => (t < total - cap ? R : R * Math.sqrt(Math.max(0, 1 - ((t - total + cap) / cap) ** 2)));
    core = (t) => Math.max(0, major(t) - dep);
    th = { lead: pitch, starts: 1, from: n + 0.25, to: total - 0.5 * cap, crest: 0.2, flank: 0.25 };
  }
  th.spacing = th.lead / th.starts; th.depth = Math.max(0.05, major(th.from + 1) - core(th.from + 1));
  const fadeIn = 0.6, fadeOut = 0.5;
  /** the thread's height at (t, θ), 0…1: a tooth `crest` wide at its top, its flanks `flank` wide each (fractions of the spacing) */
  const tooth = (u) => { const c = th.crest / 2, f = th.flank, x = Math.abs(u - 0.5); return x <= c ? 1 : x >= c + f ? 0 : 1 - (x - c) / f; };
  const fluteAt = (t, ang) => { if (!flutes || t < flutes.from) return 0; const per = (2 * Math.PI) / flutes.n, a = ((ang % per) + per) % per, x = Math.abs(a - per / 2) / (flutes.w / 2); return x >= 1 ? 0 : ease(Math.min(1, (t - flutes.from) / 1.2)) * (1 - x * x); };
  const threaded = (t) => t >= th.from && t <= total - 0.02;
  const radius = (t, ang) => {
    if (t < th.from) return top(t);
    const c = core(t), m = major(t), fl = fluteAt(t, ang); if (!threaded(t)) return Math.max(0, c);
    const fin = ease((t - th.from) / fadeIn), fout = ease((th.to - t) / fadeOut), u0 = (t - th.from - (th.lead * ang) / (2 * Math.PI)) / th.spacing, u = u0 - Math.floor(u0);
    return Math.max(0.02, c - 0.15 * fl + Math.max(0, m - c) * fout * (1 - fin * (1 - tooth(u))) * (1 - fl));
  };
  // the tip: the core rounds off over its last 0.3 mm
  const tipR = (t) => { const e = 0.3, r = core(total - e); return t <= total - e ? null : r * Math.sqrt(Math.max(0, 1 - ((t - total + e) / e) ** 2)); };
  const surf = (t, ang) => { const tr = tipR(t); return tr == null ? radius(t, ang) : Math.min(radius(total - 0.3, ang), tr); };
  // the outline of the crests (for the checks: distances are to the outside of the thread)
  const prof = [[0, 0]]; for (let t = 0; t <= total - 0.3 + 1e-9; t += 0.25) prof.push([t, t < th.from ? top(t) : Math.max(core(t), t > th.to ? core(t) : major(t))]);
  for (let j = 1; j <= 6; j++) { const t = total - 0.3 + 0.3 * (j / 6); prof.push([t, j === 6 ? 0 : tipR(t)]); }
  // the inside: kept well within the core
  const cn = (CONN[sp.platform] || [0.6 * R, 3, 0.8, 5.5]).slice(), rmin = (a, b) => { let m = Infinity; for (let t = a; t <= b; t += 0.1) m = Math.min(m, t < th.from ? top(t) : core(t)); return m; };
  cn[1] = Math.min(cn[1], total - 2); cn[3] = Math.min(cn[3], total - 1.5); cn[0] = Math.min(cn[0], 0.85 * rmin(0, cn[1]) - 0.2); cn[2] = Math.max(0.3, Math.min(cn[2], 0.85 * rmin(cn[1], cn[3]) - 0.2, 0.8 * cn[0]));
  return { id, total, core, major, radius: surf, thread: { ...th }, flutes, conn: cn, prof, top: top(0) };
}
/** the outline of an implant along its axis (the crests of its thread), as [t, r] from (0, 0) at the middle of its shoulder to (total, 0) at its apex */
export function implantProfile(sp) { return implantGeometry(sp).prof; }
/** the distance from (t, ρ) to an outline (mm): negative inside */
function profileDistance(prof, t, rho) {
  let best = Infinity;
  for (let i = 0; i + 1 < prof.length; i++) { const [t0, r0] = prof[i], [t1, r1] = prof[i + 1], ut = t1 - t0, ur = r1 - r0, l2 = ut * ut + ur * ur; const u = l2 > 0 ? Math.max(0, Math.min(1, ((t - t0) * ut + (rho - r0) * ur) / l2)) : 0, dd = Math.hypot(t - t0 - u * ut, rho - r0 - u * ur); if (dd < best) best = dd; }
  const total = prof[prof.length - 1][0]; return t >= 0 && t <= total && rho < profileRadius(prof, t) ? -best : best;
}
/** the outline's radius at t (the widest where it steps out at the top) */
function profileRadius(prof, t) {
  let r = 0; for (let i = 0; i + 1 < prof.length; i++) { const [t0, r0] = prof[i], [t1, r1] = prof[i + 1]; if (t < t0 - 1e-9 || t > t1 + 1e-9) continue; r = Math.max(r, t1 - t0 > 1e-9 ? r0 + (r1 - r0) * (t - t0) / (t1 - t0) : Math.max(r0, r1)); }
  return r;
}
/**
 * implantModel(imp) → everything worked out from a kept implant, or { error }: { imp, line, size, level ('bone'|'tissue'),
 * neckH, total (shoulder to apex), prof, geo (implantGeometry), P, a, e1, e2 (square to a and each other), apex, ref (where the
 * bone should start: the shoulder of a Bone Level implant, the foot of a Tissue Level one's neck), rAt(t), dist(q) (signed:
 * negative inside), at(t, r, θ) }
 */
export function implantModel(imp) {
  const k = implantSize(imp); if (!k) return { error: `There is no ${imp.line} implant Ø${imp.d} × ${imp.L} mm ${imp.platform}${imp.neck ? ' ' + imp.neck : ''} in the library.` };
  const P = imp.P.slice(), a = nrm3(imp.a), r0 = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], e1 = nrm3(crs3(a, r0)), e2 = crs3(a, e1);
  const neckH = k.line.level === 'tissue' ? NECKS[imp.neck] || 0 : 0, sp = { line: k.line.id, d: imp.d, L: imp.L, platform: imp.platform, neckH, shoulder: k.size.shoulder, body: k.line.body };
  const geo = implantGeometry(sp), prof = geo.prof, total = geo.total;
  const at = (t, r = 0, th = 0) => [0, 1, 2].map((i) => P[i] + t * a[i] + r * (Math.cos(th) * e1[i] + Math.sin(th) * e2[i]));
  const dist = (q) => { const d = [q[0] - P[0], q[1] - P[1], q[2] - P[2]], t = dt3(d, a), rho = Math.hypot(d[0] - t * a[0], d[1] - t * a[1], d[2] - t * a[2]); return profileDistance(prof, t, rho); };
  return { imp, line: k.line, size: k.size, level: k.line.level, neckH, total, prof, geo, P, a, e1, e2, apex: at(total), ref: at(neckH), rAt: (t) => profileRadius(prof, t), dist, at };
}
/**
 * an implant as a closed surface (patient mm), to draw and to cut the slices with: the real outside — its thread wound round it
 * (right-handed), the flutes, the neck and the apex — and the opening of its connection with the screw hole below it.
 * o: { around (64): points round it, plain: true → the crests' outline turned about the axis (no thread, no opening) }
 * Over the thread the rings are a 1/around of a turn's lead apart, so the points of each ring sit on the same few helices as the
 * ring before (one step round, one ring on) and the thread's crests and roots run along the mesh's edges, crisp all round.
 * The shape is made once per size (in the implant's own frame: x, y across it, z down its axis) and placed for each implant.
 */
const implantLocal = new Map();
function implantLocalMesh(G, prof, N, plain) {
  const rows = [];   // [t, radii (N) or a number] from the apex up the outside, over the top and down the inside
  if (plain) { for (let i = prof.length - 2; i >= 1; i--) rows.push([prof[i][0], prof[i][1]]); }
  else {
    const th = G.thread, ts = [], dt = th.lead / N, end = G.total - 0.3;
    for (let t = 0; t < th.from - 0.02; t += 0.05) ts.push(t);
    for (let j = 0; th.from + j * dt < end - dt / 2; j++) ts.push(th.from + j * dt);
    for (let j = 0; j < 10; j++) ts.push(end + 0.03 * j);
    for (let i = ts.length - 1; i >= 0; i--) { const t = ts[i], r = new Float32Array(N); for (let k = 0; k < N; k++) r[k] = G.radius(t, (2 * Math.PI * k) / N); rows.push([t, r]); }
    const [rc, dc, rs, ds] = G.conn; rows.push([0, rc], [dc, 0.85 * rc], [dc, rs], [ds, rs]);
  }
  const nR = rows.length, pos = new Float32Array((nR * N + 2) * 3), cs = new Float64Array(N), sn = new Float64Array(N); let q = 0;
  for (let k = 0; k < N; k++) { cs[k] = Math.cos((2 * Math.PI * k) / N); sn[k] = Math.sin((2 * Math.PI * k) / N); }
  for (const [t, r] of rows) for (let k = 0; k < N; k++) { const rr = typeof r === 'number' ? r : r[k]; pos[q++] = rr * cs[k]; pos[q++] = rr * sn[k]; pos[q++] = t; }
  const first = nR * N, last = first + 1; pos.set([0, 0, G.total], 3 * first); pos.set([0, 0, plain ? 0 : G.conn[3]], 3 * last);
  const I = new Uint32Array(3 * N * (2 * nR)); let w = 0;
  for (let k = 0; k < N; k++) { const k1 = (k + 1) % N; I[w++] = first; I[w++] = k1; I[w++] = k; }
  // each quad split along (i, k + 1)–(i + 1, k): the helix the thread runs along
  for (let i = 0; i + 1 < nR; i++) for (let k = 0; k < N; k++) { const k1 = (k + 1) % N, A = i * N + k, B = i * N + k1, C = (i + 1) * N + k1, D = (i + 1) * N + k; I[w++] = A; I[w++] = B; I[w++] = D; I[w++] = B; I[w++] = C; I[w++] = D; }
  for (let k = 0; k < N; k++) { const k1 = (k + 1) % N; I[w++] = (nR - 1) * N + k; I[w++] = (nR - 1) * N + k1; I[w++] = last; }
  const idx = I.subarray(0, w);
  // facing outwards
  let v = 0; for (let t = 0; t < idx.length; t += 3) { const a = 3 * idx[t], b = 3 * idx[t + 1], c = 3 * idx[t + 2]; v += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]); }
  if (v < 0) for (let t = 0; t < idx.length; t += 3) { const s2 = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = s2; }
  return { positions: pos, indices: idx };
}
export function implantMesh(M, o = {}) {
  if (typeof o === 'number') o = { around: o };
  const N = o.around || 64, plain = !!o.plain, im = M.imp || {};
  const key = M.imp ? [im.line, im.d, im.L, im.platform, im.neck || '', N, plain ? 1 : 0].join('|') : null;
  let loc = key && implantLocal.get(key);
  if (!loc) { loc = implantLocalMesh(M.geo, M.prof, N, plain); if (key) { implantLocal.set(key, loc); if (implantLocal.size > 12) implantLocal.delete(implantLocal.keys().next().value); } }
  else { implantLocal.delete(key); implantLocal.set(key, loc); }
  // placed: P + z a + x e1 + y e2 (e1 × e2 = a: turned, not mirrored, so it still faces outwards)
  const L = loc.positions, pos = new Float32Array(L.length), { P, a, e1, e2 } = M;
  for (let q = 0; q < L.length; q += 3) { const x = L[q], y = L[q + 1], z = L[q + 2]; pos[q] = P[0] + z * a[0] + x * e1[0] + y * e2[0]; pos[q + 1] = P[1] + z * a[1] + x * e1[1] + y * e2[1]; pos[q + 2] = P[2] + z * a[2] + x * e1[2] + y * e2[2]; }
  return { positions: pos, indices: loc.indices.slice() };
}
/** points over an implant's surface, about `step` mm apart down it and `around` round it */
export function implantSurfacePoints(M, step = 0.3, around = 24) {
  const out = [], P = M.prof;
  for (let i = 0; i + 1 < P.length; i++) { const [t0, r0] = P[i], [t1, r1] = P[i + 1], m = Math.max(1, Math.ceil(Math.hypot(t1 - t0, r1 - r0) / step)); for (let j = i ? 1 : 0; j <= m; j++) { const t = t0 + (t1 - t0) * j / m, r = r0 + (r1 - r0) * j / m; if (r < 1e-6) { out.push(M.at(t)); continue; } for (let k = 0; k < around; k++) out.push(M.at(t, r, (2 * Math.PI * k) / around)); } }
  return out;
}
/** how near an implant comes to a tube along a line of points (the ID canal): { d (mm, surface to the tube's wall; < 0: they
 *  overlap), at (the line's point), from (the implant's nearest surface point, roughly) } */
export function implantToLine(M, points, radius) {
  let best = { d: Infinity, at: null, from: null }; const reach = M.total + 25;
  for (let i = 0; i + 1 < points.length; i++) { const A = points[i], B = points[i + 1], l = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), m = Math.max(1, Math.ceil(l / 0.25));
    if (Math.hypot(A[0] - M.P[0], A[1] - M.P[1], A[2] - M.P[2]) > reach + l) continue;
    for (let j = 0; j <= m; j++) { const q = [0, 1, 2].map((c) => A[c] + (B[c] - A[c]) * j / m), d = M.dist(q) - radius; if (d < best.d) best = { d, at: q }; } }
  if (best.at) { const d = [0, 1, 2].map((c) => best.at[c] - M.P[c]), t = N3.clamp(dt3(d, M.a), 0, M.total), rad = [0, 1, 2].map((c) => d[c] - t * M.a[c]), rl = Math.hypot(...rad); best.from = rl > 1e-6 ? M.at(t, M.rAt(t), Math.atan2(dt3(rad, M.e2), dt3(rad, M.e1))) : M.at(t); }
  return best;
}
const N3 = { clamp: (v, a, b) => (v < a ? a : v > b ? b : v) };
/** the gap between two implants' surfaces (mm; < 0: they overlap) → { d, p (on A), q (on B) } */
export function implantGap(A, B) {
  let best = { d: Infinity, p: null, q: null };
  for (const q of implantSurfacePoints(B, 0.3, 24)) { const d = A.dist(q); if (d < best.d) best = { d, p: null, q }; }
  for (const p of implantSurfacePoints(A, 0.3, 24)) { const d = B.dist(p); if (d < best.d) best = { d, p, q: null }; }
  return best;
}
/** walk out from `from` along unit `dir`, `step` mm at a time, up to `reach`: how far until `test` holds for at least `run` mm
 *  (null if it never does). The first sample is at `step`/2. */
function walkUntil(vol, from, dir, test, reach, run = 0.3, step = 0.1) {
  let start = -1;
  for (let s = step / 2; s <= reach; s += step) { const v = sampleAt(vol, from[0] + s * dir[0], from[1] + s * dir[1], from[2] + s * dir[2]); if (test(v)) { if (start < 0) start = s; if (s - start >= run - 1e-9) return Math.max(0, start - step / 2); } else start = -1; }
  return null;
}
/**
 * the bone round an implant, from the scan's grey values (bone: at or over T): at each level (mm below where its bone should
 * start, M.ref), how thick the bone is outside its surface towards the cheek (buccal, along `buccal` made square to its axis)
 * and the tongue or palate (lingual) — 0 where the implant would lie outside the bone there.
 * o: { T, buccal: [x, y, z], levels (default ½, 1, 1½, 2 mm, then every mm to 1 mm short of the apex), reach (10 mm) }
 * → { levels: [{ lv, buccal, lingual }], top: { buccal, lingual } (the least over the top 2 mm), exposed: [{ side, lv }],
 *     crest (mm the bone runs above M.ref along the axis; negative: the bone starts that far below it), beyond (bone past the apex,
 *     mm, and what comes after it: 'air' | 'soft' | null when it runs on past `reach`) }
 */
export function implantBone(vol, M, o = {}) {
  const T = o.T, reach = o.reach || 10, b = o.buccal || [0, -1, 0], bd = dt3(b, M.a), bb = nrm3([b[0] - bd * M.a[0], b[1] - bd * M.a[1], b[2] - bd * M.a[2]]), lb = bb.map((x) => -x);
  const L = M.total - M.neckH, levels = o.levels || [0.5, 1, 1.5, 2, ...Array.from({ length: Math.max(0, Math.floor(L - 1) - 2) }, (_, i) => i + 3)].filter((x) => x <= L - 1 + 1e-9);
  const out = { levels: [], top: { buccal: Infinity, lingual: Infinity }, exposed: [] }, below = (v) => v < T;
  for (const lv of levels) {
    const t = M.neckH + lv, r = M.rAt(t), c = M.at(t), row = { lv };
    for (const [side, dir] of [['buccal', bb], ['lingual', lb]]) { const from = [0, 1, 2].map((i) => c[i] + (r + 0.02) * dir[i]), d = walkUntil(vol, from, dir, below, reach); row[side] = d == null ? reach : d;
      if (row[side] < 0.05) out.exposed.push({ side, lv }); if (lv <= 2 + 1e-9) out.top[side] = Math.min(out.top[side], row[side]); }
    out.levels.push(row);
  }
  // where the crest is along the axis, from where the bone should start
  const R = M.ref, up = M.a.map((x) => -x);
  if (sampleAt(vol, ...R) >= T) { const d = walkUntil(vol, R, up, below, 12); out.crest = d == null ? 12 : d; }
  else { const d = walkUntil(vol, R, M.a, (v) => v >= T, 12); out.crest = d == null ? -12 : -d; }
  // past the apex
  const beyond = walkUntil(vol, M.apex, M.a, below, reach, 0.5);
  if (beyond == null) out.beyond = { d: reach, then: null };
  else { const p = [0, 1, 2].map((i) => M.apex[i] + (beyond + 0.8) * M.a[i]), v = sampleAt(vol, ...p); out.beyond = { d: beyond, then: v < (o.air ?? -500) ? 'air' : 'soft' }; }
  return out;
}
/**
 * bright structures beside an implant, along the arch (mesiodistal; `md` made square to its axis) and up to 30° either side of it:
 * the roots of the neighbouring teeth as the grey values show them (at or over T), from `from` mm below M.ref to 1 mm short of the
 * apex, out to `reach` mm from its surface → { plus: { d, at } | null, minus: … } along +md and −md.
 * Cortical bone can read as bright as dentine on a CBCT: a guide, to be checked in the slices.
 */
export function implantRoots(vol, M, o = {}) {
  const T = o.T, reach = o.reach || 6, md = o.md || [1, 0, 0], d0 = dt3(md, M.a), m = nrm3([md[0] - d0 * M.a[0], md[1] - d0 * M.a[1], md[2] - d0 * M.a[2]]), w = crs3(M.a, m), out = { plus: null, minus: null };
  const L = M.total - M.neckH;
  for (let lv = o.from ?? 1.5; lv <= L - 1 + 1e-9; lv += 1) {
    const t = M.neckH + lv, r = M.rAt(t), c = M.at(t);
    for (const sg of [1, -1]) for (const deg of [-30, -15, 0, 15, 30]) { const th = (deg * Math.PI) / 180, dir = [0, 1, 2].map((i) => sg * (Math.cos(th) * m[i]) + Math.sin(th) * w[i]), from = [0, 1, 2].map((i) => c[i] + (r + 0.02) * dir[i]), d = walkUntil(vol, from, dir, (v) => v >= T, reach, 0.4);
      if (d == null) continue; const key = sg > 0 ? 'plus' : 'minus'; if (!out[key] || d < out[key].d) out[key] = { d, at: [0, 1, 2].map((i) => from[i] + d * dir[i]), lv }; }
  }
  return out;
}
// ── virtual teeth: a crown to plan the implant under (coDiagnostiX's "tooth"), shaped by its kind ──
/** the usual crown sizes (mm), central incisor to third molar: mesial–distal, buccal–lingual, height */
export const CROWN_SIZES = {
  upper: { md: [8.6, 6.6, 7.6, 7.0, 6.7, 10.3, 9.5, 9.0], bl: [7.0, 6.2, 8.0, 9.0, 9.0, 11.0, 11.0, 10.5], h: [10.5, 9.0, 10.0, 8.2, 7.8, 7.5, 7.0, 6.5] },
  lower: { md: [5.4, 5.9, 6.9, 7.0, 7.1, 11.0, 10.5, 10.0], bl: [5.7, 6.2, 7.5, 7.7, 8.0, 10.5, 10.0, 9.5], h: [9.0, 9.5, 11.0, 8.5, 8.0, 7.5, 7.0, 6.5] },
};
/**
 * crownField(fdi, o) → { f(a, b, c), box } — a crown's outside as a field (negative inside, about mm near the surface), in its
 * own frame: a along the arch (mesial–distal), b towards the cheek or lip, c up from its neck (0) to its biting surface. Its
 * kind comes from the tooth's number: incisors with an edge, canines with a point, premolars with two cusps, molars with four
 * (upper) or five (lower), round a central fossa. o: { md, bl, h } override the usual sizes (CROWN_SIZES).
 */
export function crownField(fdi, o = {}) {
  const q = +String(fdi)[0], k = Math.max(1, Math.min(8, +String(fdi)[1] || 6)) - 1, jaw = q === 1 || q === 2 ? 'upper' : 'lower', S = CROWN_SIZES[jaw];
  const md = o.md || S.md[k], bl = o.bl || S.bl[k], h = o.h || S.h[k], A = md / 2, B = bl / 2, kind = k <= 1 ? 'incisor' : k === 2 ? 'canine' : k <= 4 ? 'premolar' : 'molar', p = kind === 'molar' ? 3.0 : 2.5;
  // the cusps: [a, b, height above the fossa, radius] (a, b as fractions of the half-widths)
  const cusps = kind === 'molar' ? (jaw === 'lower' ? [[0.5, 0.5, 1.9, 0.33], [-0.05, 0.55, 1.8, 0.3], [-0.6, 0.45, 1.5, 0.28], [0.5, -0.5, 2.1, 0.33], [-0.4, -0.5, 2.0, 0.32]] : [[0.45, 0.5, 1.9, 0.36], [-0.45, 0.5, 1.8, 0.34], [0.45, -0.5, 2.2, 0.38], [-0.5, -0.45, 1.6, 0.32]])
    : kind === 'premolar' ? [[0, 0.5, 2.2, 0.45], [0, -0.5, jaw === 'lower' ? 1.2 : 1.9, 0.4]] : kind === 'canine' ? [[0, 0.15, 2.6, 0.6]] : [];
  const fossa = kind === 'molar' || kind === 'premolar' ? h - 2.2 : h;
  const topAt = (a, b) => {
    if (kind === 'incisor') return h - 0.6 * (a / A) ** 2;        // the incisal edge, a little lower at its corners
    let z = fossa; for (const [ca, cb, ch, cr] of cusps) { const d2 = ((a / A - ca) ** 2 + (b / B - cb) ** 2) / (cr * cr); z = Math.max(z, fossa + ch * Math.exp(-d2)); } return z;
  };
  const f = (a, b, c) => {
    const u = Math.max(0, Math.min(1, c / h)), neck = kind === 'incisor' || kind === 'canine' ? 0.62 : 0.74;
    // the outline round it: narrow at the neck, widest a third of the way up (half way on the lingual side), in a little at the top
    const bulge = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, u / (b > 0 ? 0.35 : 0.5))), sA = (neck + (1 - neck) * bulge) * (1 - 0.1 * Math.max(0, u - 0.6) / 0.4);
    let sB = (neck + 0.05 + (0.95 - neck) * bulge) * (1 - 0.12 * Math.max(0, u - 0.6) / 0.4);
    if (kind === 'incisor') sB *= 1 - 0.75 * Math.max(0, u - 0.35) / 0.65; else if (kind === 'canine') sB *= 1 - 0.45 * Math.max(0, u - 0.45) / 0.55;
    const ra = A * sA, rb = B * sB, qn = Math.pow(Math.abs(a / ra) ** p + Math.abs(b / rb) ** p, 1 / p), side = (qn - 1) * Math.min(ra, rb);
    return Math.max(side, c - topAt(a, b), -c);
  };
  return { f, box: { min: [-A - 1, -B - 1, -1], max: [A + 1, B + 1, h + 3] }, md, bl, h, kind, jaw };
}
// ── guided surgery: Straumann's Ø 5 mm T-sleeve, its three heights and the drills ──
/** Straumann's Ø 5 mm T-sleeve (034.053V4): inside 5 mm; body 5.7 mm (6.3 mm at its widest); rim 7.0 mm; 5 mm tall (4.5 mm below the rim) */
export const T_SLEEVE = { d: 5, dMin: 5.7, dMax: 6.3, rim: 7.0, height: 5, body: 4.5 };
/** Straumann's guided drills: their guided lengths (short, medium, long) */
export const GUIDED_DRILLS = [16, 20, 24];
/**
 * the guided protocol for a Bone Level implant L mm long with the sleeve at H (2, 4 or 6 mm above its shoulder): the drill whose
 * guided length is the depth from the drill handle's cylinder (+1 or +3 mm on the sleeve) to the implant's apex —
 * L + H + the sleeve's 5 mm + the cylinder — as Straumann's sleeve-position / implant-length matrix gives it.
 * → { ok, drill ('short'|'medium'|'long'), length, handle (1 | 3), notes: [strings] }
 */
export function guidedProtocol(L, H, d) {
  const base = L + H + T_SLEEVE.height, notes = []; let hit = null;
  // Straumann's Ø 5 mm T-sleeve takes implants Ø 3.3–4.8 mm (Guided Surgery System Instruments, 702526); its widest guided drill is Ø 4.2 mm
  if (d > 4.8) notes.push(`A Ø ${d} mm implant is wider than the Ø 5 mm T-sleeve takes (Straumann: Ø 3.3–4.8 mm): it cannot be placed through the sleeve, and drills over Ø 4.2 mm are not guided.`);
  else if (d > 0 && d < 3.3) notes.push(`Straumann lists Ø 3.3–4.8 mm implants for the Ø 5 mm T-sleeve: check the guided instruments for a Ø ${d} mm one.`);
  for (const c of [1, 3]) { const i = GUIDED_DRILLS.indexOf(base + c); if (i >= 0) hit = { drill: ['short', 'medium', 'long'][i], length: base + c, handle: c }; }
  if (L >= 18) notes.push('An 18 mm implant cannot be placed guided (Straumann).');
  if (H === 2 && L <= 8) notes.push('Straumann advises against 6 and 8 mm implants at H2.');
  if (!hit && L < 18) notes.push(`No drill reaches ${L} mm with the sleeve at H${H}: ${base + 1} or ${base + 3} mm would be needed (drills are 16, 20 and 24 mm).`);
  return hit && L < 18 ? { ok: true, ...hit, notes } : { ok: false, notes };
}
/** where the T-sleeve of an implant sits: its bottom H mm above the shoulder along the axis, its top 5 mm above that → { bottom, top, up } */
export function sleeveOf(M, H) { const up = M.a.map((x) => -x); return { bottom: M.at(-H), top: M.at(-H - T_SLEEVE.height), up }; }

// ── healing abutments and healing caps: Straumann's, for each platform ──
// As ImplantRef's catalogue lists them (from Straumann's catalogues: 452.201 for Bone Level and Tissue Level, 450.012 for BLX,
// 450.020 for TLX). Each screws into the implant and stands on its shoulder along its axis: h is its height above the shoulder, d
// its widest diameter, and gh (where Straumann gives it) its gingiva height: the emerging part, from the shoulder up to where it
// is widest. For BLX that is the catalogue's GH, with AH above it (h = GH + AH). For Bone Level conical ones it is 1, 2 and 3 mm
// for the three heights (Straumann's Bone Level prosthetic procedures, USLIT232, and its eShop's specifications), and the SC ones
// are oval, 3.3 × 4.3 mm, placed with the longer side bucco-palatal (FDA 510(k) K162890; Straumann's BLT Ø 2.9 mm SC basic
// information). The outline is drawn from those numbers in the shape of its kind; the curve of each part is not Straumann's CAD.
/** every healing abutment and cap: { ref, plats (the platforms it fits), kind, d (mm; null: not in the catalogue), h, gh, ah (BLX:
 *  the gingiva height and the height above it), mat, page (the catalogue and its page) } */
export const HEALING = (() => {
  const R = [], add = (ref, plats, kind, d, h, mat, page, more) => R.push({ ref, plats, kind, d, h, mat, page, gh: null, ah: null, ...more });
  const BL = '452.201', BX = '450.012', TX = '450.020';
  // Bone Level and Bone Level Tapered: SC (Ø 2.9 BLT), NC, RC — conical in titanium and in zirconia on titanium (ZrO₂/TAN)
  for (const [h, ref, gh] of [[2, '024.0007S', 1], [3.5, '024.0008S', 2], [5, '024.0009S', 3], [6.5, '024.0010S', 3]]) add(ref, ['SC'], 'oval', 4.3, h, 'Ti', `${BL} p. 27`, { gh, w: 3.3 });
  for (const [d, refs] of [[3.6, ['024.2222', '024.2224', '024.2226']], [4.8, ['024.2242', '024.2244', '024.2246']]]) for (const [i, h] of [2, 3.5, 5].entries()) { add(refs[i] + 'S', ['NC'], 'conical', d, h, 'Ti', `${BL} p. 29`, { gh: i + 1 }); add(refs[i] + 'Z', ['NC'], 'conical', d, h, 'ZrO₂/TAN', `${BL} p. 29`, { gh: i + 1 }); }
  add('024.2234S', ['NC'], 'bottle', 3.3, 3.5, 'Ti', `${BL} p. 29`); add('024.2236S', ['NC'], 'bottle', 3.3, 5, 'Ti', `${BL} p. 29`);
  add('024.2270S', ['NC'], 'custom', 5, 7, 'PEEK', `${BL} p. 29`);
  for (const [d, refs, zp] of [[4.5, ['024.0000', '024.0001', '024.0002'], 'p. 31, 34'], [5, ['024.4222', '024.4224', '024.4226'], 'p. 32, 35'], [6, ['024.0003', '024.0004', '024.0005'], 'p. 32, 35'], [6.5, ['024.4242', '024.4244', '024.4246'], 'p. 32, 35']])
    for (const [i, h] of [2, 4, 6].entries()) { const more = { gh: i + 1, ghTaken: d === 4.5 || d === 6 }; add(refs[i] + 'S', ['RC'], 'conical', d, h, 'Ti', `${BL} p. 31, 34`, more); add(refs[i] + 'Z', ['RC'], 'conical', d, h, 'ZrO₂/TAN', `${BL} ${zp}`, more); }   // (Ø 4.5 and Ø 6: their GH is not published; taken as the Ø 5 and Ø 6.5 ones')
  add('024.4234S', ['RC'], 'bottle', 4.4, 4, 'Ti', `${BL} p. 31, 34`); add('024.4236S', ['RC'], 'bottle', 4.7, 6, 'Ti', `${BL} p. 31, 34`);
  add('024.4270S', ['RC'], 'custom', 7, 7, 'PEEK', `${BL} p. 31, 34`);
  // BLX: RB/WB (both platforms) for a crown or a bridge or bar, and WB alone; GH (through the gum) + AH (above it)
  const bx = (ref, plats, kind, d, gh, ah, page) => add(ref, plats, kind, d, gh + ah, 'Ti', `${BX} ${page}`, { gh, ah });
  for (const [d, c, page] of [[4, '0', 'p. 13'], [5, '1', 'p. 13'], [6.5, '2', 'p. 14']]) for (const [j, gh] of [1.5, 2.5, 3.5].entries()) for (const [k, ah] of [2, 4].entries()) bx(`064.42${c}${2 + 2 * j + k}S`, ['RB', 'WB'], 'crown', d, gh, ah, page);
  for (const [j, gh] of [2.5, 3.5].entries()) for (const [k, ah] of [2, 4].entries()) bx(`064.423${4 + 2 * j + k}S`, ['RB', 'WB'], 'crown', 7.5, gh, ah, 'p. 14');
  bx('064.4232S', ['RB', 'WB'], 'bridge', 5, 1.5, 2, 'p. 14'); bx('064.4233S', ['RB', 'WB'], 'bridge', 5, 1.5, 4, 'p. 14');
  for (const [d, refs] of [[6, ['064.8201S', '064.8202S', '064.8212S', '064.8213S']], [7.5, ['064.8203S', '064.8204S', '064.8214S', '064.8215S']]]) for (const [j, gh] of [0.75, 1.5].entries()) for (const [k, ah] of [2, 4].entries()) bx(refs[2 * j + k], ['WB'], 'wb', d, gh, ah, 'p. 30');
  // Tissue Level (healing caps on the shoulder) and TLX
  add('048.071S', ['NNC'], 'cap', 4, 3, 'Ti', `${BL} p. 15`); add('048.074S', ['NNC'], 'cap', 4, 4.5, 'Ti', `${BL} p. 15`); add('048.082S', ['NNC'], 'bevel', 4, 2, 'Ti', `${BL} p. 15`);
  for (const [h, ref] of [[2, '048.033S'], [3, '048.034S'], [4.5, '048.037S']]) add(ref, ['RN'], 'cap', 5.5, h, 'Ti', `${BL} p. 15, 17, 20`);
  add('048.028S', ['RN'], 'bevel', 5.5, 2, 'Ti', `${BL} p. 15, 17, 20`); add('048.029S', ['RN'], 'bevel', 5.5, 3.5, 'Ti', `${BL} p. 15, 17, 20`);
  for (const [h, ref] of [[2, '048.038S'], [3, '048.039S'], [4.5, '048.053S']]) add(ref, ['WN'], 'cap', 7.2, h, 'Ti', `${BL} p. 20`);
  add('048.030S', ['WN'], 'bevel', 7.2, 2, 'Ti', `${BL} p. 20`);
  add('036.0203S', ['NT'], 'cap', 4, 3, 'Ti', `${TX} p. 8`); add('036.0204S', ['NT'], 'cap', 4, 4.5, 'Ti', `${TX} p. 8`);
  for (const [h, n] of [[2, 2], [3, 3], [4.5, 4]]) { add(`036.120${n}S`, ['RT'], 'cap', 5.5, h, 'Ti', `${TX} p. 11`); add(`036.220${n}S`, ['WT'], 'cap', 7.2, h, 'Ti', `${TX} p. 14`); }
  return R;
})();
/** each kind as the catalogue words it, and whether it is a healing cap (Tissue Level) */
export const HEALING_KINDS = { oval: 'conical, oval', conical: 'conical', bottle: 'bottle shape', custom: 'customizable', crown: 'crown', bridge: 'bridge/bar', wb: '', cap: '', bevel: 'labial bevel' };
export const healingByRef = (ref) => HEALING.find((x) => x.ref === ref) || null;
/** the healing abutments (or caps) that fit an implant's platform */
export const healingFor = (imp) => HEALING.filter((x) => x.plats.includes(imp.platform));
/** a healing abutment's name as written in notes: "RC healing abutment, conical, Ø 5 mm, H 4 mm, Ti" */
export function healingName(x) {
  if (!x) return ''; const f = (v) => String(+v.toFixed(2)), cap = x.kind === 'cap' || x.kind === 'bevel', plat = x.plats.length > 1 ? x.plats.join('/') : x.plats[0];
  const size = x.ah != null ? `Ø ${f(x.d)} mm, GH ${f(x.gh)} + AH ${f(x.ah)} mm` : x.w ? `${f(x.w)} × ${f(x.d)} mm, H ${f(x.h)} mm` : `Ø ${f(x.d)} mm, H ${f(x.h)} mm`;
  return `${plat} healing ${cap ? 'cap' : 'abutment'}${HEALING_KINDS[x.kind] ? ', ' + HEALING_KINDS[x.kind] : ''}, ${size}, ${x.mat}`;
}
/** its outline, [u, r] from its foot on the shoulder (u = 0, r = r0: the implant's outline there) up to its top (u = h), by kind; R:
 *  its widest radius (an oval one's in one direction). The heights of the points do not depend on R. */
function healingOutline(x, r0, R) {
  const h = x.h, out = [[0, r0]], ez = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u)), flare = (u1, n = 6) => { for (let j = 1; j <= n; j++) out.push([(u1 * j) / n, r0 + (R - r0) * ez(j / n)]); };
  if (x.kind === 'conical' || x.kind === 'oval') {   // a straight cone from the platform to its widest at the gingiva height, then straight up
    const g = Math.min(x.gh || h - 0.35, h - 0.35); out.push([g, R]); if (h - 0.3 > g + 0.05) out.push([h - 0.3, R]); out.push([h - 0.1, R - 0.08], [h, R - 0.35]);
  } else if (x.kind === 'bottle') { const w = 0.35 * h, rw = 0.92 * r0; out.push([w, rw]); for (let j = 1; j <= 6; j++) out.push([w + (h - 0.5 - w) * (j / 6), rw + (R - rw) * ez(j / 6)]); out.push([h - 0.15, R - 0.1], [h, R - 0.4]); }
  else if (x.kind === 'custom') { flare(Math.min(1.6, 0.35 * h)); out.push([h - 0.3, R], [h, R - 0.3]); }
  else if (x.kind === 'crown' || x.kind === 'bridge' || x.kind === 'wb') { flare(x.gh); out.push([h - 0.4, R - 0.25], [h - 0.1, R - 0.4], [h, R - 0.7]); }
  else { flare(Math.min(0.4, 0.3 * h), 3); out.push([h - 0.6, R], [h - 0.3, R - 0.15], [h - 0.1, R - 0.45], [h, Math.max(0.9, R - 0.9)]); }   // a healing cap: a domed top
  return out;
}
/** an oval one's widest radius at angle θ round the axis (θ0: where its long side points) */
const ovalR = (x, th, th0) => { const a = x.d / 2, b = (x.w || x.d) / 2, c = Math.cos(th - th0), s = Math.sin(th - th0); return 1 / Math.sqrt((c / a) ** 2 + (s / b) ** 2); };
/**
 * healingModel(M, ref, o) — a healing abutment (its REF or its row) on an implant (implantModel) → { row, h, r0, prof ([u, r] from
 * (0, 0) up its side and over its top to (h, 0)), side, up (unit, out of the implant), at(u, r, θ) (u mm up from the shoulder),
 * top (the middle of its top), rAt(u), dist(q) (signed: negative inside), oval: { th0 } (an oval one) } — or { error } when it
 * does not fit that implant. o.long: for an oval one, the direction its long side should point (bucco-palatal); else along e1.
 */
export function healingModel(M, ref, o = {}) {
  const x = typeof ref === 'string' ? healingByRef(ref) : ref; if (!x) return { error: `There is no healing abutment ${ref} in the library.` };
  if (M.error) return { error: M.error }; if (!x.plats.includes(M.imp.platform)) return { error: `${x.ref} does not fit the ${M.imp.platform} platform.` };
  const r0 = Math.max(0.5, M.geo.top), R = x.d / 2, side = healingOutline(x, r0, R), prof = [[0, 0], ...side, [x.h, 0]];
  const at = (u, r = 0, th = 0) => M.at(-u, r, th), up = M.a.map((v) => -v);
  let oval = null; if (x.w && x.w < x.d) { const L = o.long || M.e1, th0 = Math.atan2(dt3(L, M.e2), dt3(L, M.e1)); oval = { th0 }; }
  const profAt = (th) => (oval ? [[0, 0], ...healingOutline(x, r0, ovalR(x, th, oval.th0)), [x.h, 0]] : prof);
  const dist = (q) => { const d = [q[0] - M.P[0], q[1] - M.P[1], q[2] - M.P[2]], t = dt3(d, M.a), v = [d[0] - t * M.a[0], d[1] - t * M.a[1], d[2] - t * M.a[2]], rho = Math.hypot(...v); return profileDistance(profAt(Math.atan2(dt3(v, M.e2), dt3(v, M.e1))), -t, rho); };
  return { row: x, h: x.h, r0, prof, side, up, at, top: at(x.h), rAt: (u, th = 0) => profileRadius(profAt(th), u), dist, oval, sideAt: (th) => (oval ? healingOutline(x, r0, ovalR(x, th, oval.th0)) : side) };
}
/** a closed surface about an axis: z[i] the height of ring i, r(i, θ) its radius at θ (0 at the first and last: points on the axis) */
function latheClosed(z, r, N, off = 0) {
  const pos = [], idx = [], rings = [];
  for (let i = 0; i < z.length; i++) { if (r(i, 0) <= 1e-9) { rings.push(pos.length / 3); pos.push(0, 0, z[i]); continue; } const s0 = pos.length / 3; for (let k = 0; k < N; k++) { const th = off + (2 * Math.PI * k) / N, rr = r(i, th); pos.push(rr * Math.cos(th), rr * Math.sin(th), z[i]); } rings.push([s0]); }
  for (let i = 0; i + 1 < rings.length; i++) {
    const A = rings[i], B = rings[i + 1];
    if (typeof A === 'number' && Array.isArray(B)) { for (let k = 0; k < N; k++) idx.push(A, B[0] + ((k + 1) % N), B[0] + k); }
    else if (Array.isArray(A) && typeof B === 'number') { for (let k = 0; k < N; k++) idx.push(A[0] + k, A[0] + ((k + 1) % N), B); }
    else if (Array.isArray(A) && Array.isArray(B)) { for (let k = 0; k < N; k++) { const a0 = A[0] + k, a1 = A[0] + ((k + 1) % N), b0 = B[0] + k, b1 = B[0] + ((k + 1) % N); idx.push(a0, a1, b1, a0, b1, b0); } }
  }
  // wound so that it faces outwards (its signed volume positive)
  let v = 0; for (let t = 0; t < idx.length; t += 3) { const a = 3 * idx[t], b = 3 * idx[t + 1], c = 3 * idx[t + 2]; v += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]); }
  if (v < 0) for (let t = 0; t < idx.length; t += 3) { const s = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = s; }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}
/** a healing abutment as a closed surface (patient mm), to draw and to cut the slices with: its outline turned about the implant's
 *  axis (an oval one's widening to its two widths), with the screwdriver's socket in its top (o: { around (48) }) */
export function healingMesh(HM, M, o = {}) {
  const N = o.around || 48, side = HM.side, rt = Math.min(...Array.from({ length: 8 }, (_, k) => HM.sideAt((2 * Math.PI * k) / 8)[side.length - 1][1])), sock = Math.min(0.7, 0.5 * rt), sd = Math.min(0.8, 0.4 * HM.h);
  const z = [0, ...side.map(([u]) => -u), -HM.h, -HM.h + sd, -HM.h + sd], cache = new Map();
  const sideAt = (th) => { let v = cache.get(th); if (!v) cache.set(th, (v = HM.sideAt(th))); return v; };
  const r = (i, th) => (i === 0 || i === z.length - 1 ? 0 : i <= side.length ? sideAt(th)[i - 1][1] : sock), loc = latheClosed(z, r, N, HM.oval ? HM.oval.th0 : 0);   // (an oval one's long side on a row of points)
  const L = loc.positions, pos = new Float32Array(L.length), { P, a, e1, e2 } = M;
  for (let q = 0; q < L.length; q += 3) { const x = L[q], y = L[q + 1], zz = L[q + 2]; for (let i = 0; i < 3; i++) pos[q + i] = P[i] + zz * a[i] + x * e1[i] + y * e2[i]; }
  return { positions: pos, indices: loc.indices };
}
