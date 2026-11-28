// u6-idc.mjs — the inferior dental (ID) canal finder (shared/dicom.js: mandibleLine, idcPrepare, idcSolve, tubeMesh,
// lineDistance, spline3, phantomCanals), in node. The phantom's jaw is made deeper and given two canals whose middle lines
// are known (makePhantom's idc): each a soft tube in a thin bright wall, out through the cheek-side plate at the mental
// foramen, with a narrow incisive canal going on forwards.
//   · the jaw's own line; each canal found by itself, to its foramen and no further; on a blurred, noisy, trabecular jaw too;
//   · nothing offered where there is no canal — a plain jaw, and spongy bone whose marrow spaces line up like one;
//   · guided: a tap pulls the line through it; tapped ends are where it ends; “no following” draws straight through the taps;
//   · a scan with no jaw line still lets a canal be drawn through taps, and says why it finds none itself;
//   · the tube made from a line (closed, the right size, cut by a slice into its circle), and the distance to a line.
// Nothing here comes from a patient.
//                 node dev/tests/cbct-card/u6-idc.mjs
import * as D from '../../../shared/dicom.js';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) { fails++; process.exitCode = 1; } };
const t00 = Date.now(), secs = (t) => ((Date.now() - t) / 1000).toFixed(1), SIDES = ['right', 'left'];
/** a found line against the true one: how far the true line's points are from it, and how much of it lies off the true line */
const against = (r, T) => { let mean = 0, mx = 0; for (const p of T) { const d = D.lineDistance(r.points, p).d; mean += d; if (d > mx) mx = d; } let off = 0; for (const p of r.points) if (D.lineDistance(T, p).d > 1) off++; return { mean: mean / T.length, max: mx, off: off / r.points.length }; };

// ── the phantom with canals
let t = Date.now(); const { vol, truth } = D.makePhantom({ voxel: 0.3, idc: true }), I = truth.idc;
ok(vol.dims[2] > 150 && I && I.right.line.length > 60 && I.left.line.length > 60 && Math.abs(I.right.foramen[0] + I.left.foramen[0]) < 1e-6 && I.right.foramen[0] < 0, `the phantom’s jaw is made 30 mm deep and holds a canal on each side (${(I.right.line.length * 0.5).toFixed(1)} mm long each, ${2 * I.radius} mm across in a ${I.wall} mm wall); ${vol.dims.join('×')} voxels in ${secs(t)} s`);
{ const L = I.right.line, v = (p) => D.sampleAt(vol, ...p), m = L[30]; ok(v(m) < 150 && v([m[0], m[1], m[2] + 1.5]) > 650 && v([m[0], m[1], m[2] + 3.2]) > 450 && v([m[0], m[1], m[2] + 3.2]) < 650 && v(I.right.foramen) < 200, `in the scan it is soft in the middle (${Math.round(v(m))}), bright at its wall (${Math.round(v([m[0], m[1], m[2] + 1.5]))}), spongy bone beyond (${Math.round(v([m[0], m[1], m[2] + 3.2]))}) and open at the mental foramen (${Math.round(v(I.right.foramen))})`); }
{ const plain = D.makePhantom({ voxel: 0.3 }); ok(plain.vol.dims.join() === '242,207,111' && !plain.truth.idc, 'the plain phantom is as it was (17 mm deep, no canal)'); }

// ── the jaw's own line
t = Date.now(); const ctx = D.idcPrepare(vol), M = ctx.frame;
ok(!ctx.error && M && M.length > 100 && Math.abs(M.mid - M.length / 2) < 4 && M.teeth[0] < 15 && M.teeth[1] > M.length - 15, `the jaw’s line below the crowns: ${M.length.toFixed(0)} mm round, its front at ${M.mid.toFixed(0)} mm, the row of teeth from ${M.teeth[0].toFixed(0)} to ${M.teeth[1].toFixed(0)} mm (${secs(t)} s)`);
{ let worst = 0; for (let sv = 5; sv < M.length - 5; sv += 5) { const g = M.at(sv); worst = Math.max(worst, Math.abs(truth.boneField(g.p[0], g.p[1], -15) + 5.6 - 0) > 0 ? Math.hypot(...[0, 1].map((a) => g.p[a] - truth.arch.pts.reduce((b, q) => (Math.hypot(q[0] - g.p[0], q[1] - g.p[1]) < Math.hypot(b[0] - g.p[0], b[1] - g.p[1]) ? q : b))[a])) : 0); } ok(worst < 1.5, `it runs down the middle of the bone: within ${worst.toFixed(2)} mm of the phantom’s arch line all the way round`); }
ok(D.idcSideOf(ctx, I.right.line[20]) === 'right' && D.idcSideOf(ctx, I.left.line[20]) === 'left', 'a point’s side is told from that line');

// ── found by itself
const found = {};
for (const side of SIDES) { t = Date.now(); const r = D.idcSolve(ctx, side, {}); found[side] = r; const T = I[side].line, q = r.error ? null : against(r, T), fo = r.foramen ? Math.hypot(...r.foramen.map((v, a) => v - I[side].foramen[a])) : 9;
  ok(!r.error && r.how === 'found' && r.front === 'foramen' && q.mean < 0.4 && q.max < 1.6 && q.off < 0.1, `${side}: found by itself in ${secs(t)} s — the true middle line lies ${q ? q.mean.toFixed(2) : '—'} mm from it on average, ${q ? q.max.toFixed(2) : '—'} at most`);
  ok(!r.error && fo < 1.6 && Math.abs(r.length - T.length * 0.5) < 3, `${side}: it ends at the mental foramen (${fo.toFixed(2)} mm from the true opening) and does not run on into the incisive canal (${r.length.toFixed(1)} mm long; true ${(T.length * 0.5).toFixed(1)})`);
  ok(!r.error && r.radius >= 1.2 && r.radius <= 1.9 && r.seen > 0.9 && r.strength > 40 && r.wiggle < 0.4, `${side}: ring ${r.radius.toFixed(1)} mm out from the middle (true: wall at ${I.radius} to ${(I.radius + I.wall).toFixed(2)}), seen along ${Math.round(100 * r.seen)} % of it, strength ${r.strength.toFixed(0)}`); }
ok(found.right.points.every((p, i, a) => i === 0 || Math.abs(Math.hypot(...p.map((v, k) => v - a[i - 1][k])) - 0.5) < 0.06), 'its points are ½ mm apart');

// ── a blurred, noisy jaw with trabeculae, as a real scan gives it
{ t = Date.now(); const c = D.makePhantom({ clinical: true, idc: true }), cx = D.idcPrepare(c.vol), res = SIDES.map((side) => { const r = D.idcSolve(cx, side, {}); return { side, r, q: r.error ? null : against(r, c.truth.idc[side].line), fo: r.foramen ? Math.hypot(...r.foramen.map((v, a) => v - c.truth.idc[side].foramen[a])) : 9 }; });
  ok(res.every((x) => !x.r.error && x.r.front === 'foramen' && x.q.mean < 0.6 && x.q.off < 0.15 && x.fo < 2), `on the clinical phantom (0.25 mm, blur, noise, marrow and trabeculae) both are found: ${res.map((x) => `${x.side} ${x.q ? x.q.mean.toFixed(2) : '—'} mm`).join(', ')} from the true line on average, foramen within ${Math.max(...res.map((x) => x.fo)).toFixed(1)} mm (${secs(t)} s)`); }

// ── where there is no canal, none is offered
{ t = Date.now(); const p = D.makePhantom({ voxel: 0.3 }), px = D.idcPrepare(p.vol), a = SIDES.map((side) => D.idcSolve(px, side, {}));
  ok(a.every((r) => r.error && /No canal could be made out/.test(r.error) && !r.points), `the plain phantom (no canal): none is offered on either side (“${a[0].error.slice(0, 58)}…”)`);
  const b = []; for (const seed of [7, 3]) { const c = D.makePhantom({ clinical: true, seed }), cx = D.idcPrepare(c.vol); for (const side of SIDES) b.push(D.idcSolve(cx, side, {})); }
  ok(b.every((r) => r.error && !r.points) && b.filter((r) => r.weak && r.weak.length >= 20 && /row of rings/.test(r.error) && /mental foramen/.test(r.error)).length >= 3, `spongy bone with no canal (two made-up jaws, both sides), whose marrow spaces can be followed for up to ${Math.round(Math.max(...b.map((r) => (r.weak ? r.weak.length : 0))))} mm like one: never offered, because the row leads to no mental foramen (${secs(t)} s)`); }

// ── guided by taps
{ const T = I.right.line, base = found.right;
  // a tap 1.5 mm above the canal half way along: the line is pulled through it and comes back to the canal either side
  const tap = [T[30][0], T[30][1], T[30][2] + 1.5], g = D.idcSolve(ctx, 'right', { taps: [tap] }), dTap = D.lineDistance(g.points, tap).d, dBase = D.lineDistance(base.points, tap).d;
  ok(!g.error && g.how === 'guided' && dTap < 0.75 && dBase > 1.2 && D.lineDistance(g.points, T[8]).d < 0.6 && D.lineDistance(g.points, T[52]).d < 0.6, `a tap 1.5 mm off the canal pulls the line to within ${dTap.toFixed(2)} mm of it (it passed ${dBase.toFixed(2)} mm away); 11 mm either side the line is on the canal again`);
  // tapped ends
  const fr = T[40], bk = T[12], e = D.idcSolve(ctx, 'right', { front: fr, back: bk }), d0 = Math.hypot(...e.points[0].map((v, a) => v - bk[a])), d1 = Math.hypot(...e.points[e.points.length - 1].map((v, a) => v - fr[a]));
  ok(!e.error && e.front === 'tap' && e.how === 'guided' && d0 < 1.3 && d1 < 1.3 && Math.abs(e.length - 14) < 2 && against(e, T.slice(12, 41)).mean < 0.4, `tapped ends: the line runs from the back tap to the front tap (${e.length.toFixed(1)} mm; the taps are 14 mm apart along the canal) and no further`);
  // a tap on the other side of the jaw is passed over
  const o2 = D.idcSolve(ctx, 'right', { taps: [I.left.line[30]] }); ok(!o2.error && o2.skipped === 1 && o2.how === 'found', 'a tap that lies on the other side of the jaw is passed over, and said to be');
  // no following: straight through the taps, in their order along the jaw whatever order they came in
  const taps = [T[50], T[10], T[30]].map((p) => [p[0], p[1], p[2] + 2]), dr = D.idcSolve(ctx, 'right', { taps, follow: false });
  ok(!dr.error && dr.how === 'drawn' && taps.every((p) => D.lineDistance(dr.points, p).d < 0.05) && Math.hypot(...dr.points[0].map((v, a) => v - taps[1][a])) < 1e-6 && Math.hypot(...dr.points[dr.points.length - 1].map((v, a) => v - taps[0][a])) < 1e-6 && dr.radius === 1.6, `with following off the line is drawn smoothly through the taps themselves, back to front (${dr.length.toFixed(1)} mm)`);
  const one = D.idcSolve(ctx, 'right', { taps: [taps[0]], follow: false }); ok(!!one.error && /two or more/.test(one.error), `one tap alone draws nothing (“${one.error}”)`);
}

// ── a scan with no row of teeth: nothing is found by itself, a canal can still be drawn
{ const blank = { ...vol, data: new Int16Array(vol.data.length).fill(60) }, bx = D.idcPrepare(blank), none = D.idcSolve(bx, 'right', {}), two = D.idcSolve(bx, 'right', { taps: [[-20, 10, -20], [-22, -5, -22], [-26, -12, -19]] });
  ok(!bx.frame && !!bx.error && !!none.error && /can still be drawn/.test(none.error), `with no teeth to find the jaw by, it says so (“${none.error.slice(0, 70)}…”)`);
  ok(!two.error && two.how === 'drawn' && two.points.length > 40 && D.idcSideOf(bx, [-20, 0, 0]) === 'right' && D.idcSideOf(bx, [20, 0, 0]) === 'left', `… and three taps are still joined into a line (${two.length.toFixed(1)} mm)`); }

// ── the tube, and distances
{ const line = found.right.points, r = 1.6, m = D.tubeMesh(line, r), nV = m.positions.length / 3, nT = m.indices.length / 3, edges = new Map(); let open = 0;
  for (let q = 0; q < m.indices.length; q += 3) for (let e = 0; e < 3; e++) { const a = m.indices[q + e], b = m.indices[q + (e + 1) % 3], k = a < b ? a * 1e6 + b : b * 1e6 + a; edges.set(k, (edges.get(k) || 0) + 1); } for (const c of edges.values()) if (c !== 2) open++;
  let vol6 = 0; const P = m.positions; for (let q = 0; q < m.indices.length; q += 3) { const a = 3 * m.indices[q], b = 3 * m.indices[q + 1], c = 3 * m.indices[q + 2]; vol6 += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]); }
  const len = found.right.length, want = Math.PI * r * r * len; let far = 0; for (let v = 0; v < nV - 2; v++) far = Math.max(far, Math.abs(D.lineDistance(line, [P[3 * v], P[3 * v + 1], P[3 * v + 2]]).d - r));
  ok(open === 0 && nT > 2000 && vol6 / 6 > 0.9 * want && vol6 / 6 < 1.02 * want && far < 0.12, `the canal as a tube: closed (${nT} triangles, every edge shared by two), its skin ${r} mm from the line to within ${far.toFixed(2)} mm, volume ${(vol6 / 6).toFixed(0)} mm³ (π r² × length = ${want.toFixed(0)})`);
  const j = 30, a = line[j - 1], b = line[j + 1], tl = Math.hypot(...b.map((v, k) => v - a[k])), nn = b.map((v, k) => (v - a[k]) / tl), seg = D.meshCut(m, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], line[j], nn); let lo = 9, hi = 0; for (let q = 0; q < seg.length; q += 3) { const d = Math.hypot(seg[q] - line[j][0], seg[q + 1] - line[j][1], seg[q + 2] - line[j][2]); lo = Math.min(lo, d); hi = Math.max(hi, d); }
  ok(seg.length / 6 >= 16 && lo > r - 0.12 && hi < r + 0.05, `a slice across it cuts a circle of that radius (${seg.length / 6} short lines, ${lo.toFixed(2)} to ${hi.toFixed(2)} mm from the middle)`);
  ok(D.tubeMesh([line[0]], r).indices.length === 0 && D.tubeMesh(line, 0).indices.length === 0, 'a single point, or no width, makes no tube');
  const pt = [line[20][0], line[20][1], line[20][2] + 4.2], ld = D.lineDistance(line, pt); ok(Math.abs(ld.d - 4.2) < 0.15 && Math.abs(ld.i - 20) <= 2 && Math.hypot(...ld.at.map((v, k) => v - line[20][k])) < 0.8, `a point 4.2 mm above the line is ${ld.d.toFixed(2)} mm from it, nearest its 20th point`);
  const sp = D.spline3([[0, 0, 0], [10, 0, 0], [10, 10, 0], [10, 10, 10]], 0.5); ok(sp.length > 55 && [[0, 0, 0], [10, 0, 0], [10, 10, 0], [10, 10, 10]].every((p) => D.lineDistance(sp, p).d < 0.02) && Math.hypot(...sp[0]) === 0 && Math.hypot(...sp[sp.length - 1].map((v) => v - 10)) < 1e-9, `a smooth line through four points passes through each of them (${sp.length} points, ½ mm apart)`); }
console.log(fails ? `\n${fails} FAILED` : `\nall passed in ${secs(t00)} s`);
