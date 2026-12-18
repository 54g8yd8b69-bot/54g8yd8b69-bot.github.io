// u14-healing.mjs — healing abutments and healing caps (shared/dicom.js: HEALING, healingFor, healingName, healingModel,
//   healingMesh), on made-up implants (node):
//   the library holds the catalogue's Straumann healing abutments and caps for every platform (each REF once, every implant size
//   has some); a BLX one's height is its GH + AH; names read as the catalogue's; one stands on the implant's shoulder along its
//   axis, as tall as its height and as wide as its diameter, up out of a lower implant and down out of an upper one; its distance
//   to a point is worked out by hand; it is a closed surface whose volume is its outline's turned about the axis, less the socket;
//   one that does not fit the platform is refused.
//                 node dev/tests/cbct-card/u14-healing.mjs
import * as D from '../../../shared/dicom.js';
import * as N from '../../../shared/core.js';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) { fails++; process.exitCode = 1; } };
const near = (a, b, t) => Math.abs(a - b) <= t;

// ── the library ──
{ const by = {}; for (const x of D.HEALING) for (const p of x.plats) by[p] = (by[p] || 0) + 1;
  const want = { SC: 4, NC: 15, RC: 27, RB: 24, WB: 32, NNC: 3, RN: 5, WN: 4, NT: 2, RT: 3, WT: 3 };
  ok(Object.entries(want).every(([p, n]) => by[p] === n), `the catalogue's for each platform: ${Object.entries(by).map(([p, n]) => `${p} ${n}`).join(', ')}`);
  ok(new Set(D.HEALING.map((x) => x.ref)).size === D.HEALING.length && D.HEALING.length === 98, `each REF once (${D.HEALING.length}; the RB/WB ones fit both BLX platforms)`);
  const sizes = D.IMPLANT_LINES.flatMap((l) => l.sizes.map((z) => ({ line: l.id, platform: z.platform })));
  ok(sizes.every((z) => D.healingFor(z).length > 0), 'every implant size has healing abutments or caps that fit it');
  ok(D.HEALING.filter((x) => x.gh != null).every((x) => near(x.gh + x.ah, x.h, 1e-9)) && D.HEALING.filter((x) => x.plats.includes('RB')).every((x) => x.gh != null), 'a BLX one is GH + AH tall');
  ok(D.HEALING.every((x) => x.h > 0 && (x.d > 0 || (x.d == null && x.kind === 'oval'))), 'each has a height and a diameter (the SC oval ones have no diameter in the catalogue)');
  const heights = (p, k) => [...new Set(D.HEALING.filter((x) => x.plats.includes(p) && x.kind === k).map((x) => x.h))].sort((a, b) => a - b).join(' ');
  ok(heights('NC', 'conical') === '2 3.5 5' && heights('RC', 'conical') === '2 4 6' && heights('SC', 'oval') === '2 3.5 5 6.5' && heights('RN', 'cap') === '2 3 4.5' && heights('RB', 'crown') === '3.5 4.5 5.5 6.5 7.5', `all heights: NC ${heights('NC', 'conical')}, RC ${heights('RC', 'conical')}, SC ${heights('SC', 'oval')}, RN ${heights('RN', 'cap')}, BLX crown ${heights('RB', 'crown')} mm`);
  const nm = (r) => D.healingName(D.healingByRef(r));
  ok(nm('024.4224S') === 'RC healing abutment, conical, Ø 5 mm, H 4 mm, Ti' && nm('024.4224Z') === 'RC healing abutment, conical, Ø 5 mm, H 4 mm, ZrO₂/TAN', `names: “${nm('024.4224S')}”, “${nm('024.4224Z')}”`);
  ok(nm('064.4215S') === 'RB/WB healing abutment, crown, Ø 5 mm, GH 2.5 + AH 4 mm, Ti' && nm('064.8201S') === 'WB healing abutment, Ø 6 mm, GH 0.75 + AH 2 mm, Ti', `“${nm('064.4215S')}”, “${nm('064.8201S')}”`);
  ok(nm('048.029S') === 'RN healing cap, labial bevel, Ø 5.5 mm, H 3.5 mm, Ti' && nm('024.0008S') === 'SC healing abutment, conical, oval, H 3.5 mm, Ti', `“${nm('048.029S')}”, “${nm('024.0008S')}”`);
}

// ── on an implant ──
const volOf = (prof, sock, sd) => { let v = 0; for (let i = 0; i + 1 < prof.length; i++) { const [u0, r0] = prof[i], [u1, r1] = prof[i + 1], du = u1 - u0; if (du > 0) v += (Math.PI * du * (r0 * r0 + r0 * r1 + r1 * r1)) / 3; } return v - Math.PI * sock * sock * sd; };
{ const im = { line: 'BLT', d: 4.1, L: 10, platform: 'RC', P: [10, 20, 30], a: [0, 0, -1] }, M = D.implantModel(im), H = D.healingModel(M, '024.4224S');
  ok(!H.error && near(H.top[2], 34, 1e-9) && near(H.top[0], 10, 1e-9) && near(H.top[1], 20, 1e-9), `it stands on the shoulder of a lower implant, its top ${H.top[2] - 30} mm up the axis`);
  ok(near(H.r0, M.geo.top, 1e-9) && near(Math.max(...H.side.map((p) => p[1])), 2.5, 1e-9), `its foot is the implant's platform (Ø ${(2 * H.r0).toFixed(2)} mm), it is Ø 5 mm at its widest`);
  const sl = (2.5 - H.r0) / 3.65, side = (3.5 - (H.r0 + 3 * sl)) / Math.hypot(1, sl);   // (its cone runs from the platform to Ø 5 mm 0.35 mm under its top)
  ok(H.dist([10, 20, 32]) < 0 && near(H.dist([10, 20, 34.5]), 0.5, 1e-6) && near(H.dist([10 + 3.5, 20, 33]), side, 1e-6) && H.dist([10, 20, 29]) > 0, `distances: inside it ${H.dist([10, 20, 32]).toFixed(2)}, 0.5 mm over its top ${H.dist([10, 20, 34.5]).toFixed(2)}, beside its cone ${H.dist([13.5, 20, 33]).toFixed(3)} (by hand ${side.toFixed(3)})`);
  const m = D.healingMesh(H, M), chk = N.meshFileCheck(m); let z0 = Infinity, z1 = -Infinity, rmax = 0;
  for (let q = 0; q < m.positions.length; q += 3) { z0 = Math.min(z0, m.positions[q + 2]); z1 = Math.max(z1, m.positions[q + 2]); rmax = Math.max(rmax, Math.hypot(m.positions[q] - 10, m.positions[q + 1] - 20)); }
  const rt = H.side[H.side.length - 1][1], sock = Math.min(0.7, 0.5 * rt), sd = Math.min(0.8, 0.4 * H.h), vw = volOf(H.prof.slice(1, -1), sock, sd), vm = N.meshVolume(m);
  ok(chk.closed && !chk.unused && near(z0, 30, 1e-4) && near(z1, 34, 1e-4) && near(rmax, 2.5, 1e-4), `a closed surface from the shoulder (z ${z0.toFixed(2)}) to its top (z ${z1.toFixed(2)}), Ø ${(2 * rmax).toFixed(2)} mm`);
  ok(near(vm, vw, 0.02 * vw), `its volume is its outline's turned about the axis, less the socket (${vm.toFixed(1)} and ${vw.toFixed(1)} mm³)`);
  const bad = D.healingModel(M, '064.4215S'); ok(!!bad.error && /does not fit/.test(bad.error), `one for another platform is refused (“${bad.error}”)`);
  const up = D.implantModel({ ...im, a: [0, 0, 1] }), Hu = D.healingModel(up, '024.4224S'), mu = D.healingMesh(Hu, up); let lo = Infinity, hi = -Infinity; for (let q = 2; q < mu.positions.length; q += 3) { lo = Math.min(lo, mu.positions[q]); hi = Math.max(hi, mu.positions[q]); }
  ok(near(lo, 26, 1e-4) && near(hi, 30, 1e-4) && N.meshVolume(mu) > 0, `on an upper implant it stands down out of it (z ${lo.toFixed(2)}–${hi.toFixed(2)}), still facing outwards`);
  const tilt = D.implantModel({ ...im, a: [0, Math.sin(0.3), -Math.cos(0.3)] }), Ht = D.healingModel(tilt, '024.4224S'), want = [10, 20 - 4 * Math.sin(0.3), 30 + 4 * Math.cos(0.3)];
  ok(Ht.top.every((x, i) => near(x, want[i], 1e-9)), 'on a tilted implant it follows the axis');
}
// ── every one, on an implant it fits ──
{ let bad = []; for (const x of D.HEALING) {
    const z = D.IMPLANT_LINES.flatMap((l) => l.sizes.map((s) => ({ l, s }))).find((q) => q.s.platform === x.plats[0]); const im = { line: z.l.id, d: z.s.d, L: z.s.L.includes(10) ? 10 : z.s.L[0], platform: z.s.platform, neck: z.s.necks ? z.s.necks[0] : '', P: [0, 0, 0], a: [0, 0, -1] };
    const M = D.implantModel(im), H = D.healingModel(M, x); if (H.error) { bad.push(x.ref + ' ' + H.error); continue; }
    const m = D.healingMesh(H, M, { around: 24 }), c = N.meshFileCheck(m); let hi = -Infinity; for (let q = 2; q < m.positions.length; q += 3) hi = Math.max(hi, m.positions[q]);
    if (!c.closed || !(N.meshVolume(m) > 0) || !near(hi, x.h, 1e-4)) bad.push(`${x.ref} closed ${c.closed} top ${hi.toFixed(2)}`); }
  ok(!bad.length, `all ${D.HEALING.length} make a closed surface as tall as their height on an implant they fit${bad.length ? ': ' + bad.slice(0, 4).join('; ') : ''}`);
}
console.log(fails ? `${fails} failed` : 'all passed');
