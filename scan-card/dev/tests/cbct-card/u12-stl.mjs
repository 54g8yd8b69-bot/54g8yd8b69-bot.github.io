// u12-stl.mjs — the STL files the CBCT tool writes, read back and checked as a printer's software reads them (shared/core.js
//   stlCheck, meshFileCheck, stlReady, isoMesh) (node):
//   stlCheck finds what it should on made-up meshes — a closed box; one with a triangle taken out (open edges), one turned over
//   (winding), one with two corners at one point, one with three corners in a line (no area), and a file cut short; stlReady
//   mends triangles with no area in a closed surface (a corner on an edge: the edge is turned over; a hair-short edge: collapsed);
//   isoMesh on a field that is exactly at the level on whole rows of samples (an integer field and an integer level) gives a
//   closed file with no repeated corners and no triangles without area;
//   the demo CBCT's 3D surface at 440 and at the bone level, on the coarse (0.8 mm) and the standard (0.5 mm) grid, as the
//   page makes it: closed once written; and, as controls, a tooth's replica, its root canals and the jaw's bone model.
//                 node dev/tests/cbct-card/u12-stl.mjs
import * as D from '../../../shared/dicom.js';
import * as N from '../../../shared/core.js';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) { fails++; process.exitCode = 1; } };
const say = (c) => `${c.tris} triangles, ${c.repeated} repeated corners, ${c.zeroArea} without area, ${c.open} open, ${c.nonManifold} over-shared, ${c.flipped} turned${c.unused != null ? `, ${c.unused} unused points` : ''}`;

// ── stlCheck on made-up meshes ──
const box = () => ({ positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]),
  indices: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) });
{ const c = N.meshFileCheck(box()); ok(c.closed && !c.unused && N.meshVolume(box()) > 0.99, `a closed box: closed (${say(c)})`); }
{ const m = box(); m.indices = m.indices.slice(3); const c = N.stlCheck(N.stlBinary(m)); ok(!c.closed && c.open === 3, `a triangle taken out: 3 open edges, not closed (${c.open})`); }
{ const m = box(); const I = m.indices; [I[1], I[2]] = [I[2], I[1]]; const c = N.stlCheck(N.stlBinary(m)); ok(!c.closed && c.flipped === 3, `a triangle turned over: its 3 edges run the wrong way (${c.flipped})`); }
{ const m = box(), P = new Float32Array(m.positions.length + 3); P.set(m.positions); P.set([1, 1, 0], m.positions.length); // a second point on corner 2
  m.positions = P; m.indices = Uint32Array.from([...m.indices, 0, 2, 8]); const c = N.meshFileCheck(m); ok(!c.closed && c.repeated === 1, `a triangle with two corners at one point: found (${c.repeated}), and the file is not called closed`);
  const r = N.stlReady(m); ok(r.indices.length === m.indices.length - 3 && r.positions.length === 24, 'stlReady joins the two points and drops that triangle'); }
{ const m = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]), indices: new Uint32Array([0, 1, 2]) }; const c = N.stlCheck(N.stlBinary(m)); ok(c.zeroArea === 1 && !c.closed, 'three corners in a line: a triangle without area'); }
// a closed tetrahedron with a corner (E) on the edge BC and a triangle E,B,C with no area: stlReady flips BC
{ const A = [0, 0, 0], B = [10, 0, 0], C = [0, 10, 0], Dp = [0, 0, 10], E = [5, 5, 0];
  const m = { positions: new Float32Array([...A, ...B, ...C, ...Dp, ...E]), indices: new Uint32Array([0, 1, 4, 0, 4, 2, 4, 1, 2, 2, 1, 3, 0, 3, 1, 0, 2, 3]) };
  const c0 = N.meshFileCheck(m), r = N.stlReady(m), c = N.meshFileCheck(r);
  ok(c0.zeroArea === 1 && !c0.open && c.closed && Math.abs(N.meshVolume(r) - N.meshVolume(m)) < 1e-6, `a corner on an edge, its flat triangle closing the surface: stlReady turns the edge over, closed (${say(c)})`); }
// … and one with a corner (E) on the edge AD a hair from A (two triangles with no area once written): AE is collapsed
{ const A = [0, 0, 0], B = [10, 0, 0], C = [0, 10, 0], Dp = [0, 0, 10], E = [0, 0, 1e-13];
  const m = { positions: new Float32Array([...A, ...B, ...C, ...Dp, ...E]), indices: new Uint32Array([0, 2, 1, 0, 1, 4, 4, 1, 3, 0, 4, 2, 4, 3, 2, 1, 2, 3]) };
  const c0 = N.meshFileCheck(m), r = N.stlReady(m), c = N.meshFileCheck(r);
  ok(c0.zeroArea === 2 && !c0.open && c.closed && r.indices.length === 12, `two corners a hair apart: the short edge collapsed, a closed tetrahedron left (${say(c)})`); }
{ const b = N.stlBinary(box()), c = N.stlCheck(b.slice(0, b.byteLength - 50)); ok(!c.sizeOk && !c.closed, 'a file shorter than its triangle count: found'); }
{ const m = box(), P = new Float32Array(m.positions.length + 3); P.set(m.positions); m.positions = P; const c = N.meshFileCheck(m); ok(c.unused === 1 && c.closed, 'a point no triangle uses: counted (the file itself is still closed)'); }

// ── a field exactly at the level on its samples ──
{ const n = 24, F = new Float32Array(n * n * n); for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) F[i + n * (j + n * k)] = Math.round(Math.hypot(i - 11.5, j - 11.5, k - 11.5)) - 8;
  // (and single samples exactly at the level inside it, wholly surrounded by samples below: the cells round one meet at it)
  for (const [i, j, k] of [[11, 11, 11], [8, 12, 13], [14, 9, 10], [11, 15, 8]]) F[i + n * (j + n * k)] = 0;
  let zeros = 0; for (const x of F) if (x === 0) zeros++;
  const m = N.isoMesh(F, n, n, n, [0, 0, 0], 0.8, { minVolume: 0 }), c = N.meshFileCheck(m);
  ok(zeros > 500 && c.closed && !c.repeated && !c.zeroArea && !c.unused, `an integer field, ${zeros} samples exactly at the level (4 of them alone inside): ${say(c)}`); }
{ const n = 20, F = new Float32Array(n * n * n); for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) F[i + n * (j + n * k)] = (i >= 5 && i <= 14 && j >= 5 && j <= 14 && k >= 5 && k <= 14) ? (i === 5 || i === 14 || j === 5 || j === 14 || k === 5 || k === 14 ? 0 : -1) : 1;
  const c = N.meshFileCheck(N.isoMesh(F, n, n, n, [10, 20, 30], 0.3)); ok(c.closed && !c.repeated && !c.zeroArea, `a cube whose whole outer layer is exactly at the level: ${say(c)}`); }

// ── the demo CBCT's 3D surface, made as the page makes it ──
const { vol, truth } = D.makePhantom({ voxel: 0.3 }), P = D.windowPresets(vol, D.histogram(vol));
const surface = (T, detail) => { const ext = vol.dims.map((n, a) => (n - 1) * vol.spacing[a]); let h = Math.max(detail, Math.min(...vol.spacing)); const cells = (hh) => ext.reduce((p, e) => p * (e / hh + 1), 1); while (cells(h) > 12e6) h *= 1.1;
  const f = D.surfaceField(vol, T, h), raw = N.isoMesh(f.F, f.n[0], f.n[1], f.n[2], f.origin, f.h, { minVolume: 30 }); return { raw, m: N.stlReady(raw) }; };
for (const [T, detail] of [[440, 0.8], [440, 0.5], [1480, 0.8]]) {
  const { raw, m } = surface(T, detail), r0 = N.meshFileCheck(raw), c = N.meshFileCheck(m);
  ok(c.closed && !c.repeated && !c.zeroArea && !c.unused && !r0.repeated && !r0.zeroArea, `surface at ${T}, ${detail} mm grid: ${say(c)} (as made: ${r0.repeated} repeated, ${r0.zeroArea} without area)`);
}
// ── controls: a replica, its canals, the bone model ──
{ const tt = truth.teeth.find((t) => t.name === 46) || truth.teeth[0], seed = [0, 1, 2].map((a) => tt.base[a] + tt.w[a] * tt.crown * 0.35), seg = D.segmentTooth(vol, { seeds: [seed], roi: { shape: 'cyl', c: [seed[0], seed[1]], r: 7, z0: seed[2] - 20, z1: seed[2] + 14 }, T: 1000 });
  ok(!seg.error, `tooth ${tt.name} picked`);
  if (!seg.error) {
    const f = D.replicaField(vol, seg, { smooth: 0.15 }); let m = N.isoMesh(f.F, f.n[0], f.n[1], f.n[2], f.origin, f.h, { minVolume: 5 }); D.taubin(m, 4); D.offsetMesh(m, 0.1); m = N.stlReady(m);
    const c = N.meshFileCheck(m); ok(c.closed && !c.zeroArea, `its replica (0.1 mm larger): ${say(c)}`);
    const cs = D.segmentCanal(vol, seg, { outline: 'seen' }); if (cs.error) ok(false, 'its canals: ' + cs.error);
    else { const g = D.canalField(cs), cm = N.isoMesh(g.any.presumed ? g.part('seen') : g.F, g.n[0], g.n[1], g.n[2], [0, 0, 0], g.h, { minVolume: 0.004 }); D.taubin(cm, 3); const pm = N.stlReady(D.canalToPatient(cm, cs)), cc = N.meshFileCheck(pm);
      ok(cc.closed && !cc.zeroArea, `its root canals: ${say(cc)}`); }
  }
}
{ const T = Math.round(P.bone.l - P.bone.w * 0.1), t46 = truth.teeth.find((t) => t.name === 46) || truth.teeth[0], b = D.segmentBone(vol, { T, keep: [[t46.base[0], t46.base[1], t46.base[2] - t46.root + 2]], h: 0.5 });
  if (b.error) console.log('  · bone model: ' + b.error + ' (not checked on this phantom)');
  else { const f = D.boneField(vol, b); let m = N.isoMesh(f.F, f.n[0], f.n[1], f.n[2], f.origin, f.h, { minVolume: 1 }); D.taubin(m, 6); m = N.stlReady(m); const c = N.meshFileCheck(m); ok(c.closed && !c.zeroArea, `the bone model: ${say(c)}`); }
}
console.log(fails ? `${fails} failed` : 'all passed');
