// u11-measure.mjs — measuring the canals (shared/dicom.js canalMeasure, canalCurve, canalLine) (node):
//   canalCurve on made-up canal middles of known shape — straight, a C-curve after a straight run, a curve all the way, an S,
//   an apical hook — with and without noise: Schneider's angle, where the curve lies, S-shapes found and not imagined;
//   canalMeasure on the demo phantom's teeth (straight canals of known length): from the crown's top to the root's tip within
//   a millimetre, straight, a width read in each third; a reference point given; a root end given beyond the one found and short
//   of it; its middle down the canal's own middle, even from a line drawn to one side; then on the clinical phantom (blurred,
//   noisy, tapering canals): a lower incisor with two canals side by side that join before the apex — both measured to that one
//   root end, their widths split between them — and a molar's three; on the demo's molar, a canal still found from the slices when
//   its line is taken away, and, with four cusp tips raised on its crown, each canal measured from a cusp on its own side.
//                 node dev/tests/cbct-card/u11-measure.mjs
import * as D from '../../../shared/dicom.js';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) { fails++; process.exitCode = 1; } };
// ── canalCurve ──
let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const build = (segs, noise) => { const P = [[0, 0, 0]]; let ang = 0; for (const [len, turn] of segs) { const n = Math.round(len / 0.05); for (let i = 0; i < n; i++) { ang += turn / n * Math.PI / 180; const q = P[P.length - 1]; P.push([q[0] + 0.05 * Math.sin(ang), q[1], q[2] - 0.05 * Math.cos(ang)]); } }
  return P.filter((_, i) => i % 5 === 0).map((p) => [p[0] + noise * rnd(), p[1] + noise * rnd(), p[2] + noise * rnd()]); };
const curve = (segs, noise) => { const L = D.canalLine(build(segs, noise)); return { L, c: D.canalCurve(L.P, L.step) }; };
for (const noise of [0, 0.1]) {
  const s = curve([[16, 0]], noise), c1 = curve([[9, 0], [5, 30], [2, 0]], noise), c2 = curve([[6, 0], [8, 20]], noise), sh = curve([[5, 0], [4, 25], [2, 0], [4, -25], [1, 0]], noise), hk = curve([[13, 0], [2, 40], [0.5, 0]], noise);
  ok(Math.abs(s.L.length - 16) < 0.25 && s.c.angle < 3 && !s.c.sShape, `noise ${noise} mm: a straight canal is ${s.L.length.toFixed(2)} mm long (16) and bends ${s.c.angle.toFixed(1)}°`);
  ok(c1.c.angle > 20 && c1.c.angle < 30 && c1.c.third === 'apical' && !c1.c.sShape && Math.abs(c1.c.from - 9.3) < 2.5, `9 mm straight then 30° over 5 mm: ${c1.c.angle.toFixed(1)}° from ${c1.c.from.toFixed(1)} mm, in the ${c1.c.third} third, not S-shaped`);
  ok(c2.c.angle > 10 && c2.c.angle < 20 && !c2.c.sShape, `a gentle 20° over its last 8 mm: ${c2.c.angle.toFixed(1)}°`);
  ok(sh.c.sShape && !hk.c.sShape && !c2.c.sShape, `+25° then −25° is S-shaped; a hook and a C are not`);
  ok(hk.c.angle > 25 && hk.c.third === 'apical', `a 40° hook in the last 2 mm: ${hk.c.angle.toFixed(1)}°, apical`);
}
ok(D.canalCurve(D.canalLine(build([[3, 0]], 0)).P, 0.25) === null, 'a canal under 4 mm has no curve reading');
// ── the demo phantom ──
const tooth = (vol, tt, T = 1000) => { const seed = [0, 1, 2].map((a) => tt.base[a] + tt.w[a] * tt.crown * 0.5); return D.segmentTooth(vol, { seeds: [seed], roi: { shape: 'cyl', c: [seed[0], seed[1]], r: 7, z0: seed[2] - 20, z1: seed[2] + 14 }, T }); };
const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const local = (tt, P) => [tt.u, tt.v, tt.w].map((e) => [0, 1, 2].reduce((s, k) => s + (P[k] - tt.base[k]) * e[k], 0));
{ const { vol, truth } = D.makePhantom({ voxel: 0.3 }), by = Object.fromEntries(truth.teeth.map((t) => [t.name, t]));
  for (const fdi of [45, 43, 31]) { const tt = by[fdi], cs = D.segmentCanal(vol, tooth(vol, tt), { outline: 'seen' }), M = D.canalMeasure(cs), c = M.canals[0], want = tt.crown + 0.1 + tt.root;
    ok(M.canals.length === 1 && c.reaches && Math.abs(c.total - want) < 1.0 && c.curve && c.curve.angle < 8, `${fdi}: one canal, ${c.total.toFixed(2)} mm from the crown's top to the root's end (true ${want.toFixed(2)}), ${c.curve.angle.toFixed(1)}°`);
    const r = local(tt, c.ref), e = local(tt, c.entrance), a = local(tt, c.apex);
    ok(Math.abs(r[2] - (tt.crown + 0.1)) < 0.6 && e[2] < r[2] - 3 && e[2] > 0 && Math.abs(a[2] + tt.root) < 1 && Math.abs(c.total - (c.toEntrance + c.length)) < 1e-9, `${fdi}: reference at the crown's top (${r[2].toFixed(1)}), entrance below it in the chamber (${e[2].toFixed(1)}), root end at its tip (${a[2].toFixed(1)}); total = straight run + canal`);
    ok(c.widths.length === 3 && c.widths.some((w) => w.seen), `${fdi}: a width read in ${c.widths.filter((w) => w.seen).length} of its thirds (${c.widths.map((w) => (w.seen ? (w.narrow ? 'narrow' : `${w.major.toFixed(2)}×${w.minor.toFixed(2)}`) : '–')).join(', ')} mm; the scan's limit ${M.limit.toFixed(2)})`);
    if (fdi === 45) {
      const ref = [0, 1, 2].map((k) => c.ref[k] + 1.5 * tt.w[k] + 1 * tt.u[k]), Mr = D.canalMeasure(cs, { ref }), cr = Mr.canals[0];
      ok(!cr.refAuto && Math.abs(cr.total - (Math.hypot(...ref.map((x, k) => x - cr.entrance[k])) + cr.length)) < 1e-9 && cr.total > c.total + 1.2, `a reference point given: every length runs from it (${cr.total.toFixed(2)} mm)`);
      const d = [0, 1, 2].map((k) => c.apex[k] - c.pts[c.pts.length - 9][k]), dl = Math.hypot(...d), on = [0, 1, 2].map((k) => c.apex[k] + d[k] / dl), Mo = D.canalMeasure(cs, { apex: [on] });
      ok(Mo.canals[0].apexByHand && Math.abs(Mo.canals[0].total - (c.total + 1)) < 0.3, `a root end given 1 mm beyond the one found: ${Mo.canals[0].total.toFixed(2)} mm`);
      const shortP = c.pts[c.pts.length - 1 - Math.round(2 / c.step)], Ms = D.canalMeasure(cs, { apex: [shortP] });
      ok(Ms.canals[0].apexByHand && Math.abs(Ms.canals[0].total - (c.total - 2)) < 0.35, `a root end given 2 mm short of it, on the canal: ${Ms.canals[0].total.toFixed(2)} mm`);
      const far = [0, 1, 2].map((k) => c.apex[k] + 6 * tt.u[k]); ok(!D.canalMeasure(cs, { apex: [far] }).canals[0].apexByHand, 'a root end given 6 mm away from any canal end is not used');
      // centred: the phantom's canal runs down the tooth's axis; and a line drawn 0.5 mm to one side of it is moved back to its middle
      const mid = (C) => { const off = C.pts.filter((p) => { const z = local(tt, p)[2]; return z < local(tt, C.entrance)[2] - 2 && z > -tt.root + 3; }).map((p) => { const l = local(tt, p); return Math.hypot(l[0], l[1]); }); return { n: off.length, max: Math.max(...off) }; };
      const m0 = mid(c), G = cs.grid, dw = tt.u.map((x) => 0.5 * x), di = (dw[0] * G.u[0] + dw[1] * G.u[1] + dw[2] * G.u[2]) / G.h, dj = (dw[0] * G.v[0] + dw[1] * G.v[1] + dw[2] * G.v[2]) / G.h;
      const side = { ...cs, paths: cs.paths.map((P) => ({ ...P, pts: P.pts.map((q) => q.map((x, k) => x + dw[k])), ij: P.ij.map((x, t) => x + (t % 2 ? dj : di)) })) }, m1 = mid(D.canalMeasure(side).canals[0]);
      ok(m0.n > 20 && m0.max < 0.25 && m1.max < 0.3, `its middle runs down the canal's own middle (at most ${m0.max.toFixed(2)} mm off); a line drawn 0.5 mm to one side is brought back to it (${m1.max.toFixed(2)} mm)`);
    }
  }
  const t36 = by[36], M36 = D.canalMeasure(D.segmentCanal(vol, tooth(vol, t36), { outline: 'seen' })), w36 = t36.crown + 0.1 + t36.root;
  // a canal seen in the slices but with no line drawn down it (as when the finder takes it for part of the pulp): still measured
  const cs36 = D.segmentCanal(vol, tooth(vol, t36), { outline: 'seen' });
  for (let drop = 0; drop < cs36.paths.length; drop++) { const P = cs36.paths[drop], e = P.pts[P.pts.length - 1], ti = cs36.tips.reduce((b, tp, i) => (Math.hypot(...tp.apex.map((x, k) => x - e[k])) < Math.hypot(...cs36.tips[b].apex.map((x, k) => x - e[k])) ? i : b), 0);
    const M1 = D.canalMeasure({ ...cs36, paths: cs36.paths.filter((_, i) => i !== drop) });
    ok(M1.canals.length === 2 && M1.canals.every((c) => c.reaches && Math.abs(c.total - w36) < 1.5) && Math.hypot(...M1.canals[0].apex.map((x, k) => x - M1.canals[1].apex[k])) > 5, `36 with line ${drop + 1} of ${cs36.paths.length} taken away: that canal is measured down its hollow to its own root's end (${M1.canals.map((c) => c.total.toFixed(1)).join(' and ')} mm)`);
    // (and with its root's end gone too, so that no hollow is followed to it: found from the slices alone, and lost where they end)
    const M2 = D.canalMeasure({ ...cs36, paths: cs36.paths.filter((_, i) => i !== drop), tips: cs36.tips.filter((_, i) => i !== ti) }), so = M2.canals.find((c) => c.how.seenOnly);
    ok(M2.canals.length === 2 && so && so.length > 8, `… and with its root's end taken away as well: still found from the slices (${so ? `${so.length.toFixed(1)} mm of canal, ${so.reaches ? 'presumed on to a root’s end' : 'lost where they end'}` : 'not found'})`); }
  // each canal from its own cusp: four cusp tips raised on the crown (it has none of its own), mesio-buccal, mesio-lingual, disto-buccal
  // and disto-lingual — each canal measured from a cusp on its own side of the tooth, the nearest
  { const cs = D.segmentCanal(vol, tooth(vol, t36), { outline: 'seen' }), G = cs.grid, [n0, n1, n2] = G.n, inT = Uint8Array.from(cs.inT), tips4 = [[2.3, 2], [2.3, -2], [-2.3, 2], [-2.3, -2]], top = t36.crown + 0.1;
    for (let k = 0; k < n2; k++) for (let j = 0; j < n1; j++) for (let i = 0; i < n0; i++) { const P = [0, 1, 2].map((d) => G.O[d] + G.h * (i * G.u[d] + j * G.v[d] + k * G.w[d])), L = local(t36, P);
      if (L[2] > top - 2.5 && L[2] < top + 1 && tips4.some(([a, b]) => Math.hypot(L[0] - a, L[1] - b) < 0.8)) inT[i + n0 * (j + n1 * k)] = 1; }
    const Mc = D.canalMeasure({ ...cs, inT }), found = Mc.cusps.map((p) => local(t36, p)), side = (P) => Math.sign(local(t36, P)[0]);
    const hit = tips4.every(([a, b]) => found.some((f) => Math.hypot(f[0] - a, f[1] - b) < 0.6 && Math.abs(f[2] - (top + 1)) < 0.4));
    ok(Mc.cusps.length === 4 && hit, `the four cusp tips raised on 36's crown are found (${found.map((f) => f.map((x) => x.toFixed(1)).join(',')).join(' | ')})`);
    ok(Mc.canals.length === 2 && Mc.canals.every((c) => c.refHow === 'cusp' && side(c.ref) === side(c.apex)) && Mc.canals[0].cusp !== Mc.canals[1].cusp, `each canal is measured from a cusp on its own side — mesial from a mesial cusp, distal from a distal one (${Mc.canals.map((c) => local(t36, c.ref).map((x) => x.toFixed(1)).join(',')).join(' and ')})`);
    const one = Mc.canals[0], Mt = D.canalMeasure({ ...cs, inT }, { refs: [{ p: Mc.canals[1].ref, at: one.entrance }] });
    ok(Mt.canals.find((c) => len(c.entrance, one.entrance) < 0.01).refHow === 'tap' && Mt.canals.find((c) => len(c.entrance, one.entrance) >= 0.01).refHow === 'cusp', 'a point given for one canal is used for that canal alone'); }
  ok(M36.canals.length === 2 && M36.canals.every((c) => c.reaches && Math.abs(c.total - w36) < 1.3) && M36.canals.every((c) => c.off) && M36.canals[0].off[0] * M36.canals[1].off[0] + M36.canals[0].off[1] * M36.canals[1].off[1] < 0, `36: two canals, ${M36.canals.map((c) => c.total.toFixed(1)).join(' and ')} mm (true about ${w36.toFixed(1)}), lying either side of the tooth's middle`);
}
// ── the clinical phantom ──
{ const { vol, truth } = D.makePhantom({ clinical: true, twin: [31] }), by = Object.fromEntries(truth.teeth.map((t) => [t.name, t]));
  const t31 = by[31], M = D.canalMeasure(D.segmentCanal(vol, tooth(vol, t31), { outline: 'seen' })), want = t31.crown + 0.1 + t31.root;
  ok(M.canals.length === 2 && M.canals.every((c) => c.reaches && Math.abs(c.total - want) < 1.3) && Math.hypot(...M.canals[0].apex.map((x, k) => x - M.canals[1].apex[k])) < 0.01, `31 with two canals that join: both measured to the one root end, ${M.canals.map((c) => c.total.toFixed(1)).join(' and ')} mm (true about ${want.toFixed(1)})`);
  const bl = M.canals.map((c) => local(t31, c.pts[Math.round(c.pts.length * 0.25)])[1]); ok(bl[0] * bl[1] < 0, `one towards the cheek and one towards the tongue (${bl.map((x) => x.toFixed(2)).join(', ')} mm)`);
  ok(M.canals.some((c) => c.widths[0].joined), 'their widths near the top are split between them where their patches join');
  const t36 = by[36], M36 = D.canalMeasure(D.segmentCanal(vol, tooth(vol, t36), { outline: 'seen' }));
  ok(M36.canals.length === 3 && M36.canals.every((c) => c.reaches && c.total > 18.5 && c.total < 22.5 && c.curve), `36: three canals, ${M36.canals.map((c) => `${c.total.toFixed(1)} mm, ${c.curve.angle.toFixed(0)}°`).join('; ')}`);
}
console.log(fails ? `${fails} failed` : 'all passed');
