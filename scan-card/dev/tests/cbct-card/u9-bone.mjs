// u9-bone: the bone model (dicom.js segmentBone, boneField, biteLevel, chamfer3) on made-up scans — the clinical phantom's
// lower jaw (marrow below the threshold inside a whole cortex), and two jaws biting together (the phantom and its mirror image)
import * as D from '../../../shared/dicom.js';
import * as N from '../../../shared/core.js';
let fails = 0; const t0 = Date.now(), ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
// chamfer3: distances in thirds of a cell, near enough
{ const n = [21, 21, 21], m = new Uint8Array(21 ** 3).fill(1); m[10 + 21 * (10 + 21 * 10)] = 0; const d = D.chamfer3(m, n, 0), at = (i, j, k) => d[i + 21 * (j + 21 * k)];
  ok(at(10, 10, 10) === 0 && at(15, 10, 10) === 15 && at(13, 14, 10) === 4 * 3 + 3 && Math.abs(at(15, 15, 15) / 3 - Math.sqrt(75)) < 1.2, `chamfer3: 0 at the target, 15 five cells along an axis, ${at(15, 15, 15)} (≈ ${(3 * Math.sqrt(75)).toFixed(1)}) to the far diagonal`); }
const C = D.makePhantom({ clinical: true }), v = C.vol, P = D.windowPresets(v), T = Math.round(P.bone.l - P.bone.w * 0.1), teeth = Object.fromEntries(C.truth.teeth.map((t) => [t.name, t]));
const t46 = teeth[46], t36 = teeth[36], below46 = [t46.base[0], t46.base[1], -14], below36 = [t36.base[0], t36.base[1], -14];
let tv = 0; { const bf = C.truth.boneField, hh = 0.25; for (let z = -21; z < 1; z += hh) for (let y = -41; y < 22; y += hh) for (let x = -37; x < 37; x += hh) if (bf(x, y, z) < 0) tv += hh ** 3; }
// the jaw from a tap: solid, closed, one piece, the size of the phantom's
const b0 = D.segmentBone(v, { T, keep: [below46], h: 0.5 }), f0 = D.boneField(v, b0), m0 = N.isoMesh(f0.F, f0.n[0], f0.n[1], f0.n[2], f0.origin, f0.h, { minVolume: 1 }); D.taubin(m0, 6);
const bb0 = N.meshBounds(m0);
ok(!b0.error && N.isWatertight(m0) && N.splitParts(m0).length === 1 && b0.volume > tv && b0.volume < tv * 1.35, `a tap on the jaw: ${(b0.volume / 1000).toFixed(1)} cm³ with the teeth (the bone alone ${(tv / 1000).toFixed(1)} cm³), one closed piece of ${(m0.indices.length / 3).toLocaleString()} triangles`);
ok(Math.abs(bb0.min[2] - C.truth.values.boneBottom) < 0.5 && Math.abs(bb0.max[0] - 31.6) < 1 && Math.abs(N.meshVolume(m0) / b0.volume - 1) < 0.03, `the surface lies where the jaw is: bottom at z ${bb0.min[2].toFixed(2)} (true ${C.truth.values.boneBottom}), out to x ${bb0.max[0].toFixed(1)} mm; its volume ${(N.meshVolume(m0) / 1000).toFixed(2)} cm³ as found`);
const bHollow = D.segmentBone(v, { T, keep: [below46], h: 0.5, fill: false, close: 0 });
ok(bHollow.volume < b0.volume * 0.97, `filled, it is solid: ${(b0.volume / 1000).toFixed(1)} cm³ against ${(bHollow.volume / 1000).toFixed(1)} cm³ with the marrow (below the threshold) left out`);
// a tap off the bone, no bone at the threshold
ok(D.segmentBone(v, { T, keep: [[0, 18, 10]], h: 0.5 }).error && D.segmentBone(v, { T: v.max + 1, h: 0.5 }).error, 'a tap in the air, or a threshold over everything, says so instead of making a model');
// a cut right across the jaw at the midline parts it: only the half tapped is kept
const cut = []; for (let z = -18; z <= 11; z += 1) for (let y = -12; y <= 0; y += 1) cut.push({ p: [0, y, z], r: 1.2 }); const front = C.truth.arch.pts.reduce((a, p) => (p[1] < a[1] ? p : a));
const bc = D.segmentBone(v, { T, keep: [below46], h: 0.5, cut: cut.map((c) => ({ p: [front[0], front[1] + c.p[1] + 6, c.p[2]], r: c.r })) });
ok(!bc.error && bc.hi[0] < 1.5 && bc.volume < 0.6 * b0.volume, `a cut across the front of the jaw keeps only the side tapped: x up to ${bc.hi[0].toFixed(1)} mm, ${(bc.volume / 1000).toFixed(1)} cm³`);
// a limit: the patient's right of x = 0
const bl = D.segmentBone(v, { T, keep: [below46], h: 0.5, hi: [0, Infinity, Infinity] });
ok(!bl.error && bl.hi[0] <= 0.01 && Math.abs(bl.volume / b0.volume - 0.5) < 0.08, `keeping x ≤ 0 keeps the right half: ${(bl.volume / b0.volume * 100).toFixed(0)}%`);
// leave out: a tap on the same jaw's other side parts it half way, where both are as thick
const bd = D.segmentBone(v, { T, keep: [below46], drop: [below36], h: 0.5 });
ok(!bd.error && bd.volume > 0.3 * b0.volume && bd.volume < 0.75 * b0.volume && bd.hi[0] < below36[0] - 2 && bd.lo[0] < below46[0], `a tap with Leave out under 36 parts the jaw from the bone kept under 46, between the two: ${(bd.volume / b0.volume * 100).toFixed(0)}% kept, out to x ${bd.hi[0].toFixed(1)} mm (the taps at x ${below46[0].toFixed(0)} and ${below36[0].toFixed(0)})`);
ok(D.segmentBone(v, { T, keep: [below46], drop: [below46], h: 0.5 }).error, 'leaving out what is tapped to keep says so');
// one arch: the biting plane runs through its crowns, and parting with it changes nothing
const pl = D.biteLevel(v, P), b1 = D.segmentBone(v, { T, keep: [below46], h: 0.5, bite: pl && { p: pl.p, n: pl.n } });
ok(pl && pl.p[2] > 1 && pl.p[2] < 9 && pl.n[2] > 0.99 && Math.abs(b1.volume / b0.volume - 1) < 0.01, `one arch: the biting plane goes through its crowns (z ${pl ? pl.p[2].toFixed(1) : '?'}), and the model with it is the same (${(b1.volume / 1000).toFixed(2)} cm³)`);
// two jaws biting together: the phantom and its mirror image, the crowns overlapping a little
const [nx, ny, nz] = v.dims, kc = 118, NZ = 2 * kc + 1, sl = nx * ny, data = new Int16Array(nx * ny * NZ);
for (let k = 0; k < NZ; k++) { const a = k < nz ? k : -1, b = 2 * kc - k; for (let q = 0; q < sl; q++) data[q + sl * k] = Math.max(a >= 0 ? v.data[q + sl * a] : -1000, b >= 0 && b < nz ? v.data[q + sl * b] : -1000); }
const V2 = { ...v, data, dims: [nx, ny, NZ], max: v.max }, zc = v.origin[2] + kc * v.spacing[2], up46 = [below46[0], below46[1], 2 * zc + 14], bite2 = D.biteLevel(V2, P);
ok(bite2 && Math.abs(bite2.p[2] - zc) < 0.6 && bite2.n[2] > 0.99, `two jaws: the biting plane is found between them (z ${bite2 ? bite2.p[2].toFixed(2) : '?'}; they meet at ${zc.toFixed(2)})`);
const j0 = D.segmentBone(V2, { T, keep: [below46], h: 0.5 }), jl = D.segmentBone(V2, { T, keep: [below46], h: 0.5, bite: bite2 }), ju = D.segmentBone(V2, { T, keep: [up46], h: 0.5, bite: bite2 });
ok(j0.volume > 1.9 * b0.volume, `without parting, a tap on the lower jaw takes both: ${(j0.volume / 1000).toFixed(1)} cm³`);
ok(Math.abs(jl.volume / b0.volume - 1) < 0.03 && jl.hi[2] < zc + 1 && Math.abs(ju.volume / b0.volume - 1) < 0.03 && ju.lo[2] > zc - 1, `parted where the teeth meet: the lower jaw ${(jl.volume / 1000).toFixed(1)} cm³ up to z ${jl.hi[2].toFixed(1)}, the upper ${(ju.volume / 1000).toFixed(1)} cm³ from z ${ju.lo[2].toFixed(1)} (alone, ${(b0.volume / 1000).toFixed(1)} cm³ each)`);
const jd = D.segmentBone(V2, { T, keep: [below46], drop: [up46], h: 0.5 });
ok(Math.abs(jd.volume / b0.volume - 1) < 0.04 && jd.hi[2] < zc + 1.5, `without the plane, a tap on the other jaw with Leave out parts them too: ${(jd.volume / 1000).toFixed(1)} cm³ up to z ${jd.hi[2].toFixed(1)}`);
// a big scan is found on a coarse grid first, then again on the grid asked for, in the box round it
const jr = D.segmentBone(V2, { T, keep: [below46], h: 0.3, bite: bite2, maxCells: 3e6 });
ok(!jr.error && jr.coarse && jr.coarse.h > jr.h && Math.abs(jr.volume / jl.volume - 1) < 0.04, `on a grid too fine for the whole scan: first ${jr.coarse ? jr.coarse.h.toFixed(2) : '?'} mm, then ${jr.h.toFixed(2)} mm round the jaw kept — ${(jr.volume / 1000).toFixed(1)} cm³`);
console.log(fails ? `${fails} FAILED` : 'all passed', '·', ((Date.now() - t0) / 1000).toFixed(0), 's'); process.exitCode = fails ? 1 : 0;
