// nrrdwrite: NRRD files made from a volume (for the tests): attached or detached, raw, gzip or text, either byte order, any of
// NRRD's number types, in LPS or RAS, with the axes in any order or running backwards, extra fields and key/value pairs
import zlib from 'node:zlib';
const TY = { int8: [1, 'setInt8'], uchar: [1, 'setUint8'], short: [2, 'setInt16'], ushort: [2, 'setUint16'], int: [4, 'setInt32'], uint: [4, 'setUint32'], float: [4, 'setFloat32'], double: [8, 'setFloat64'] };
/** nrrdOf(vol, o) → { header: string, data: Uint8Array } (a detached pair) or { file: Uint8Array } (attached).
 *  o: type ('short'), encoding ('raw' | 'gzip' | 'text'), endian ('little'), space ('left-posterior-superior' | 'right-anterior-superior'),
 *  order: the volume's axes in the file's order, fastest first ([0, 1, 2]), flip: [bool ×3] an axis runs backwards in the file,
 *  add (0): added to every value, mul (1): every value × this, extra: more header lines, detached: data file name, lead (none):
 *  axes of size 1 put before the three, noSpace: "spacings" only, byteSkip, preamble (bytes before the data), lineSkip */
export function nrrdOf(vol, o = {}) {
  const type = o.type || 'short', [sz, set] = TY[type], enc = o.encoding || 'raw', little = (o.endian || 'little') === 'little', order = o.order || [0, 1, 2], flip = o.flip || [false, false, false];
  const n = vol.dims, sp = vol.spacing, N = n[0] * n[1] * n[2], ras = /right/.test(o.space || ''), sg = ras ? [-1, -1, 1] : [1, 1, 1];
  const fn = order.map((a) => n[a]), vals = new Float64Array(N); let q = 0;
  for (let c = 0; c < fn[2]; c++) for (let b = 0; b < fn[1]; b++) for (let a = 0; a < fn[0]; a++) { const ijk = [0, 0, 0]; ijk[order[0]] = flip[0] ? fn[0] - 1 - a : a; ijk[order[1]] = flip[1] ? fn[1] - 1 - b : b; ijk[order[2]] = flip[2] ? fn[2] - 1 - c : c; vals[q++] = (vol.data[ijk[0] + n[0] * (ijk[1] + n[1] * ijk[2])] + (vol.shift || 0)) * (o.mul ?? 1) + (o.add || 0); }
  // the origin is the first sample's voxel; each file axis's direction, in the space named
  const first = [0, 1, 2].map((a) => { const f = order.indexOf(a); return flip[f] ? n[a] - 1 : 0; }), org = [0, 1, 2].map((c) => (vol.origin[c] + first[c] * sp[c]) * sg[c]);
  const dirs = order.map((a, f) => { const d = [0, 0, 0]; d[a] = (flip[f] ? -1 : 1) * sp[a] * sg[a]; return d; });
  const lead = o.lead || 0, f3 = (x) => +x.toFixed(6);
  const lines = ['NRRD0004', '# made by nrrdwrite', `type: ${type}`, `dimension: ${3 + lead}`, `sizes: ${[...Array(lead).fill(1), ...fn].join(' ')}`, `endian: ${little ? 'little' : 'big'}`, `encoding: ${enc}`];
  if (o.noSpace) lines.push(`spacings: ${[...Array(lead).fill('nan'), ...order.map((a) => sp[a])].join(' ')}`);
  else lines.push(`space: ${o.space || 'left-posterior-superior'}`, `space directions: ${[...Array(lead).fill('none'), ...dirs.map((d) => `(${d.map(f3).join(',')})`)].join(' ')}`, `space origin: (${org.map(f3).join(',')})`, `kinds: ${[...Array(lead).fill('list'), 'domain', 'domain', 'domain'].join(' ')}`, 'space units: "mm" "mm" "mm"');
  if (o.byteSkip != null) lines.push(`byte skip: ${o.byteSkip}`); if (o.lineSkip) lines.push(`line skip: ${o.lineSkip}`);
  lines.push(...(o.extra || []));
  if (o.detached) lines.push(`data file: ${o.detached}`);
  let bytes;
  if (enc === 'text') bytes = Buffer.from(Array.from(vals, (v) => String(v)).join(' ') + '\n');
  else { const buf = new ArrayBuffer(N * sz), dv = new DataView(buf); for (let i = 0; i < N; i++) dv[set](i * sz, vals[i], little); bytes = new Uint8Array(buf); if (enc === 'gzip') bytes = zlib.gzipSync(bytes); }
  if (o.preamble) bytes = Buffer.concat([Buffer.from(o.preamble), bytes]);
  const header = lines.join('\n') + '\n';
  return o.detached ? { header, data: new Uint8Array(bytes) } : { file: new Uint8Array(Buffer.concat([Buffer.from(header + '\n'), bytes])) };
}
