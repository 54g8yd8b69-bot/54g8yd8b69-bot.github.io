// u8-canal-shape.mjs — each canal drawn the shape of the darker patch round it (shared/dicom.js segmentCanal, outline: 'seen'),
// on the clinical phantom (blurred by ⅓ mm, noisy, canals as faint dips): a lower incisor whose canal is a ribbon — a band about
// 1.6 by 0.4 mm across the root from cheek to tongue — and a premolar whose canal is round.
//   · drawn as tubes (the old way, still what segmentCanal does without the option) the ribbon comes out round: the fault;
//   · as seen: across the ribbon its cross-section is long from cheek to tongue — as long as the blurred band looks, at least
//     twice as long as wide, its long axis within 20° of the true one — covers most of the true band, and is drawn no smaller
//     than the true band; a round canal stays round, and is drawn as wide as it looks (wider than it is: the scan blurs it);
//   · the lines followed are the same whichever way it is drawn; the volume is that of what is drawn; the surface is closed.
// Cross-sections are read through cs.has() after canalField, in planes square to the tooth's true axis, and compared with the
// phantom's own pulp in the same planes.            node dev/tests/cbct-card/u8-canal-shape.mjs
import * as D from '../../../shared/dicom.js';
import * as N from '../../../shared/core.js';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) { fails++; process.exitCode = 1; } };
const t0 = Date.now(), C = D.makePhantom({ clinical: true, ribbon: [41] }), cv = C.vol, teeth = Object.fromEntries(C.truth.teeth.map((t) => [t.name, t])), cT = Math.round(40 + 0.55 * (1700 - 40));
console.log(`clinical phantom (a ribbon canal in 41) ${cv.dims.join('×')} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const centreOf = (t, c = 0) => [0, 1, 2].map((a) => t.base[a] + t.w[a] * c);
function toothOf(fdi) {
  const tt = teeth[fdi], seed = centreOf(tt, tt.crown * 0.35), roi = { shape: 'cyl', c: [seed[0], seed[1]], r: 7, z0: seed[2] - 22, z1: seed[2] + 22 }; let seg = D.segmentTooth(cv, { seeds: [seed], roi, T: cT });
  if (!seg.error && seg.top && Math.hypot(seg.top[0] - roi.c[0], seg.top[1] - roi.c[1]) > 1) seg = D.segmentTooth(cv, { seeds: [seed], roi: { ...roi, c: [seg.top[0], seg.top[1]] }, T: cT });
  return { tt, seg };
}
/** a cross-section square to the tooth's true axis at height c (mm from the bone crest along it): area (mm²), how many times
 *  longer than wide (from its second moments), and the angle of its long axis to the cheek–tongue direction (degrees) */
function section(tt, c, inside, half = 2.5, st = 0.04) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0; const pts = [];
  for (let b = -half; b <= half; b += st) for (let a = -half; a <= half; a += st) { const p = [0, 1, 2].map((d) => tt.base[d] + a * tt.u[d] + b * tt.v[d] + c * tt.w[d]); if (!inside(p)) continue; n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; pts.push([a, b]); }
  if (n < 3) return { area: n * st * st, aspect: 1, angle: 0, n, pts };
  const ma = sa / n, mb = sb / n, caa = saa / n - ma * ma, cbb = sbb / n - mb * mb, cab = sab / n - ma * mb, tr = caa + cbb, det = caa * cbb - cab * cab, l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = Math.max(1e-9, tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det)));
  const ang = Math.atan2(l1 - caa, cab || 1e-12), along = Math.abs(Math.sin(ang));   // (the long axis (cab, l1 − caa): its part along b)
  return { area: n * st * st, aspect: Math.sqrt(l1 / l2), angle: Math.acos(Math.min(1, along)) * 180 / Math.PI, n, pts };
}
const modes = { tube: {}, seen: { outline: 'seen' } };
function run(fdi) {
  const { tt, seg } = toothOf(fdi); if (seg.error) return { error: seg.error };
  const out = {}; for (const [k, o] of Object.entries(modes)) { const t1 = Date.now(), cs = D.segmentCanal(cv, seg, o); if (cs.error) return { error: cs.error }; const f = D.canalField(cs); out[k] = { cs, f, ms: Date.now() - t1 }; }
  return { tt, seg, ...out };
}
const fmt = (s) => `${s.area.toFixed(2)} mm², ${s.aspect.toFixed(1)}:1 at ${s.angle.toFixed(0)}°`;

// ── the ribbon (41) ──
{
  const R = run(41);
  if (R.error) ok(false, `ribbon canal (41): ${R.error}`);
  else {
    const { tt } = R, pf = D.phantomPulpField(tt), Rl = tt.root, levels = [0.26, 0.32, 0.38, 0.44].map((x) => -x * Rl);
    const rows = levels.map((c) => { const tru = section(tt, c, (p) => pf(...p) < 0), got = {}; for (const k of Object.keys(modes)) { const cs = R[k].cs; got[k] = section(tt, c, (p) => cs.has(...p) === 1); }
      const seenCover = tru.pts.length ? tru.pts.filter(([a, b]) => R.seen.cs.has(...[0, 1, 2].map((d) => tt.base[d] + a * tt.u[d] + b * tt.v[d] + c * tt.w[d])) === 1).length / tru.pts.length : 0;
      return { c, tru, got, seenCover }; });
    for (const r of rows) console.log(`    at ${r.c.toFixed(1)} mm: true ${fmt(r.tru)} · tubes ${fmt(r.got.tube)} · seen ${fmt(r.got.seen)} (covers ${(100 * r.seenCover).toFixed(0)} % of the true band)`);
    const all = (fn) => rows.every(fn), mean = (fn) => rows.reduce((s, r) => s + fn(r), 0) / rows.length;
    ok(all((r) => r.tru.aspect > 3 && r.tru.angle < 10), `the phantom's ribbon: ${mean((r) => r.tru.aspect).toFixed(1)}:1 from cheek to tongue, ${mean((r) => r.tru.area).toFixed(2)} mm² across (the truth the drawing is held to)`);
    ok(mean((r) => r.got.tube.aspect) < 1.8, `drawn as tubes (the old way) it comes out round: ${mean((r) => r.got.tube.aspect).toFixed(1)}:1 — the fault`);
    ok(all((r) => r.got.seen.aspect > 1.6 && r.got.seen.angle < 20 && r.seenCover > 0.6) && mean((r) => r.got.seen.aspect) > 1.8 && mean((r) => r.got.seen.area / r.tru.area) > 1 && mean((r) => r.seenCover) > 0.7,
      `as seen: long from cheek to tongue at every level (${rows.map((r) => r.got.seen.aspect.toFixed(1) + ':1 at ' + r.got.seen.angle.toFixed(0) + '°').join(', ')} — the band as the blur shows it), ${(100 * mean((r) => r.got.seen.area / r.tru.area)).toFixed(0)} % of the true area, covering ${(100 * mean((r) => r.seenCover)).toFixed(0)} % of the true band`);
    const same = ['seen'].every((k) => R[k].cs.paths.length === R.tube.cs.paths.length && R[k].cs.paths.every((L, i) => L.q.length === R.tube.cs.paths[i].q.length && L.q.every((q, a) => q === R.tube.cs.paths[i].q[a])));
    ok(same && R.seen.cs.volume > R.tube.cs.volume && R.seen.cs.outline === 'seen' && R.tube.cs.outline === 'tube' && R.tube.cs.outl === null,
      `the same ${R.tube.cs.paths.length} line(s) whichever way it is drawn; volume as drawn: tubes ${R.tube.cs.volume.toFixed(1)}, as seen ${R.seen.cs.volume.toFixed(1)} mm³`);
    const m = N.isoMesh(R.seen.f.part('seen'), R.seen.f.n[0], R.seen.f.n[1], R.seen.f.n[2], [0, 0, 0], R.seen.f.h, { minVolume: 0.05 }); D.taubin(m, 2);
    ok(m.indices.length > 300 && N.isWatertight(m), `as seen, the canals make a closed surface (${m.indices.length / 3} triangles); found in ${R.tube.ms} ms as tubes, ${R.seen.ms} ms as seen`);
  }
}
// ── a round canal (45) ──
{
  const R = run(45);
  if (R.error) ok(false, `round canal (45): ${R.error}`);
  else {
    const { tt } = R, pf = D.phantomPulpField(tt), Rl = tt.root, levels = [0.3, 0.4, 0.5].map((x) => -x * Rl);
    const rows = levels.map((c) => { const tru = section(tt, c, (p) => pf(...p) < 0), got = {}; for (const k of ['tube', 'seen']) { const cs = R[k].cs; got[k] = section(tt, c, (p) => cs.has(...p) === 1); } return { c, tru, got }; });
    for (const r of rows) console.log(`    at ${r.c.toFixed(1)} mm: true ${fmt(r.tru)} · tubes ${fmt(r.got.tube)} · seen ${fmt(r.got.seen)}`);
    const mean = (fn) => rows.reduce((s, r) => s + fn(r), 0) / rows.length;
    const cover = rows.map((r) => { const P2 = r.tru.pts; return P2.length ? P2.filter(([a, b]) => R.seen.cs.has(...[0, 1, 2].map((d) => tt.base[d] + a * tt.u[d] + b * tt.v[d] + r.c * tt.w[d])) === 1).length / P2.length : 0; });
    ok(rows.every((r) => r.got.seen.aspect < 1.6) && cover.every((x) => x > 0.9) && mean((r) => r.got.seen.area / r.tru.area) < 5,
      `a round canal stays round as seen (${rows.map((r) => r.got.seen.aspect.toFixed(1) + ':1').join(', ')}), covers ${(100 * Math.min(...cover)).toFixed(0)} % of the true canal (least of three levels) and is drawn as wide as it looks: ${(100 * mean((r) => r.got.seen.area / r.tru.area)).toFixed(0)} % of its true area (tubes ${(100 * mean((r) => r.got.tube.area / r.tru.area)).toFixed(0)} %)`);
  }
}
console.log(fails ? `${fails} failed` : 'all passed');
