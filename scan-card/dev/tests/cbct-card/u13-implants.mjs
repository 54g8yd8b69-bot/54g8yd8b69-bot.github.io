// u13-implants.mjs — implant planning (shared/dicom.js: IMPLANT_LINES, implantModel, implantMesh, implantToLine, implantGap,
//   implantBone, implantRoots, guidedProtocol, sleeveOf) and the surgical guide (shared/solid.js: surgicalGuide), on made-up shapes
//   and the demo jaw with LR6 missing (node):
//   the library holds the catalogue's Straumann sizes; an implant not in it is refused; each implant is a closed surface whose
//   volume is that of its outline; distances to a point, a canal and another implant are those worked out by hand; the guided
//   protocol is Straumann's sleeve-position / implant-length rule for every length and height; the bone round an implant in the
//   demo ridge and the roots beside it are where the demo jaw has them; a guide on the demo scan is closed, keeps the sleeve's seat
//   and the drill's channel open along the implant's axis, has a housing round the sleeve, does not reach into the teeth or the gum,
//   and comes out the same for an upper arch (the scan and the implant turned upside down).
//                 node dev/tests/cbct-card/u13-implants.mjs
import * as D from '../../../shared/dicom.js';
import * as N from '../../../shared/core.js';
import * as SOL from '../../../shared/solid.js';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) { fails++; process.exitCode = 1; } };
const near = (a, b, t) => Math.abs(a - b) <= t;

// ── the library ──
{ const n = (id) => D.IMPLANT_LINES.find((l) => l.id === id).sizes.reduce((s, z) => s + z.L.length * (z.necks ? z.necks.length : 1), 0);
  ok(n('BLX') === 46 && n('BLT') === 21 && n('BL') === 12 && n('TLX') === 72 && n('TL') === 45, `the catalogue's sizes: BLX ${n('BLX')}, BLT ${n('BLT')}, BL ${n('BL')}, TLX ${n('TLX')} (S and SP), TL ${n('TL')}`);
  ok(!!D.implantModel({ line: 'BLX', d: 4.2, L: 10, platform: 'RB', P: [0, 0, 0], a: [0, 0, -1] }).error && !!D.implantModel({ line: 'TL', d: 4.1, L: 4, platform: 'RN', neck: 'S', P: [0, 0, 0], a: [0, 0, -1] }).error, 'a size that is not in the catalogue is refused (BLX Ø4.2; a 4 mm TL with the S neck)');
  ok(D.implantName({ line: 'BLX', d: 4, L: 10, platform: 'RB' }) === 'BLX Ø4.0 × 10 mm RB' && D.implantName({ line: 'TLX', d: 3.75, L: 12, platform: 'NT', neck: 'SP' }) === 'TLX SP Ø3.75 × 12 mm NT', 'names: “BLX Ø4.0 × 10 mm RB”, “TLX SP Ø3.75 × 12 mm NT”'); }

// ── shape and distances ──
const BL = D.implantModel({ line: 'BL', d: 4.1, L: 10, platform: 'RC', P: [5, -3, 2], a: [0, 0, -1] });
{ const m = D.implantMesh(BL, 64), c = N.meshFileCheck(m), cap = 1, rv = 2.05, V = Math.PI * rv * rv * (10 - cap) + Math.PI * rv * rv * cap * 2 / 3;   // (a half-ellipsoid apex 1 mm high)
  ok(c.closed && near(N.meshVolume(m), V, V * 0.01), `a Bone Level Ø4.1 × 10 mm is a closed surface of ${N.meshVolume(m).toFixed(1)} mm³ (its outline: ${V.toFixed(1)} mm³)`);
  ok(near(BL.dist([5 + 3, -3, -3]), 3 - 2.05, 1e-9) && near(BL.dist([5, -3, -3]), -2.05, 1e-9) && near(BL.dist([5, -3, -10]), 2, 1e-9) && near(BL.dist([5, -3, 4]), 2, 1e-9), 'the distance from its surface: beside it, at its axis (inside), past its apex and above its shoulder');
  const TL = D.implantModel({ line: 'TL', d: 4.1, L: 10, platform: 'RN', neck: 'SP', P: [0, 0, 0], a: [0, 0, -1] });
  ok(TL.total === 11.8 && near(TL.ref[2], -1.8, 1e-9) && near(TL.rAt(0), 2.4, 1e-9) && near(TL.rAt(1.8), 2.05, 1e-9) && N.meshFileCheck(D.implantMesh(TL)).closed, 'a Tissue Level SP: its 1.8 mm neck from the Ø4.8 shoulder down to the body, its bone where the neck ends');
  const X = D.implantModel({ line: 'BLX', d: 4.5, L: 12, platform: 'RB', P: [0, 0, 0], a: [0, 0, -1] }), BT = D.implantModel({ line: 'BLT', d: 4.1, L: 12, platform: 'RC', P: [0, 0, 0], a: [0, 0, -1] });
  ok(X.rAt(1) === 2.25 && X.rAt(11) < 1.4 && BT.rAt(6) === 2.05 && near(BT.rAt(11), 0.75 * 2.05, 1e-9), 'BLX narrows from 2½ mm down; BLT is parallel to just over half way, then narrows to ¾'); }
{ const t = [0, 0, -1], P = [10, 20, 0], A = D.implantModel({ line: 'BL', d: 4.1, L: 10, platform: 'RC', P, a: t }), B = D.implantModel({ line: 'BL', d: 4.1, L: 10, platform: 'RC', P: [17, 20, 0], a: t });
  const g = D.implantGap(A, B); ok(near(g.d, 7 - 4.1, 0.02), `two parallel implants 7 mm apart: ${g.d.toFixed(2)} mm between their surfaces (2.9)`);
  const canal = []; for (let y = 0; y <= 40; y += 0.5) canal.push([10 + 4, y, -6]);
  const r = D.implantToLine(A, canal, 1.2); ok(near(r.d, 4 - 2.05 - 1.2, 0.02) && near(r.at[1], 20, 0.3), `a canal (radius 1.2) running past 4 mm from its axis: ${r.d.toFixed(2)} mm to its wall (0.75), at the implant`);
  const deep = []; for (let x = -10; x <= 30; x += 0.5) deep.push([x, 20, -12.5]); const r2 = D.implantToLine(A, deep, 1); ok(near(r2.d, 1.5, 0.05), `a canal 2.5 mm below the apex (radius 1): ${r2.d.toFixed(2)} mm (1.5)`); }

// ── the guided protocol: implant length + H + the sleeve's 5 mm + the handle's 1 or 3 mm = the drill's 16, 20 or 24 mm ──
{ let all = true; const want = { 6: ['short+3', 'short+1', 'medium+3'], 8: ['short+1', 'medium+3', 'medium+1'], 10: ['medium+3', 'medium+1', 'long+3'], 12: ['medium+1', 'long+3', 'long+1'], 14: ['long+3', 'long+1', '—'], 16: ['long+1', '—', '—'], 18: ['—', '—', '—'] };
  for (const L of Object.keys(want)) [2, 4, 6].forEach((H, i) => { const p = D.guidedProtocol(+L, H), got = p.ok ? `${p.drill}+${p.handle}` : '—'; if (got !== want[L][i] || (p.ok && +L + H + 5 + p.handle !== p.length)) { all = false; console.log('    ', L, H, got); } });
  ok(all, 'every length at H2, H4 and H6: the drill and handle whose sum is the depth (none for 14 mm at H6, 16 mm at H4 and H6, or 18 mm)');
  ok(D.guidedProtocol(8, 2).notes.some((t) => /H2/.test(t)) && D.guidedProtocol(18, 2).notes.some((t) => /18 mm/.test(t)), 'the notes: 6 and 8 mm not advised at H2; 18 mm cannot be placed guided');
  const s = D.sleeveOf(BL, 4); ok(near(s.bottom[2], 2 + 4, 1e-9) && near(s.top[2], 2 + 9, 1e-9), 'the sleeve at H4: its bottom 4 mm above the shoulder, its top 5 mm above that'); }

// ── on the demo jaw, LR6 missing ──
const { vol } = D.makePhantom({ voxel: 0.3, missing: [46] }), P = D.windowPresets(vol, D.histogram(vol)), T = Math.round(P.bone.l - P.bone.w * 0.1), Tt = Math.round(P.teeth.l - P.teeth.w * 0.05);
const teeth = D.phantomTeeth({}), t46 = teeth.find((t) => t.name === 46), t45 = teeth.find((t) => t.name === 45), t47 = teeth.find((t) => t.name === 47);
const imp = { line: 'BLX', d: 4.0, L: 10, platform: 'RB', P: [t46.base[0], t46.base[1], 0], a: [0, 0, -1] }, M = D.implantModel(imp);
{ const buccal = (() => { const c = [0, 4]; const o = [t46.base[0] - c[0], t46.base[1] - c[1]], l = Math.hypot(...o); return [o[0] / l, o[1] / l, 0]; })();
  const b = D.implantBone(vol, M, { T, buccal }); const want = D.PHANTOM.boneHalf - M.rAt(6);   // (the ridge is 11.2 mm wide below its rounded top; the implant as wide as its outline 6 mm down)
  const mid = b.levels.find((x) => x.lv === 6);
  ok(near(mid.buccal, want, 0.6) && near(mid.lingual, want, 0.6) && !b.exposed.length && Math.abs(b.crest) < 0.4, `in the middle of the ridge: ${mid.buccal.toFixed(1)} mm of bone buccally and ${mid.lingual.toFixed(1)} lingually 6 mm down (${want.toFixed(1)}), none exposed, the shoulder at the crest (${b.crest.toFixed(2)})`);
  const off = D.implantModel({ ...imp, P: [imp.P[0] + 4.6 * buccal[0], imp.P[1] + 4.6 * buccal[1], 0] }), bo = D.implantBone(vol, off, { T, buccal });
  ok(bo.exposed.some((e) => e.side === 'buccal') && bo.top.buccal < 0.05, 'moved 4.6 mm to the cheek: outside the bone buccally');
  const md = [t45.base[0] - t46.base[0], t45.base[1] - t46.base[1], 0], r = D.implantRoots(vol, M, { T: Tt, md });
  const g45 = Math.hypot(t45.base[0] - t46.base[0], t45.base[1] - t46.base[1]) - 2 - t45.md / 2, g47 = Math.hypot(t47.base[0] - t46.base[0], t47.base[1] - t46.base[1]) - 2 - t47.md / 2;
  ok(r.plus && r.minus && r.plus.d < g45 + 1.5 && r.plus.d > 0.5 && r.minus.d < g47 + 1.5 && r.minus.d > 0.5, `the roots beside it: ${r.plus.d.toFixed(1)} mm to LR5's and ${r.minus.d.toFixed(1)} to LR7's (their crowns' halves leave about ${g45.toFixed(1)} and ${g47.toFixed(1)}; roots narrow towards the apex)`);
  const long = D.implantModel({ ...imp, line: 'BLX', L: 18 }), bl = D.implantBone(vol, long, { T, buccal });
  ok(bl.beyond.d < 0.6 && !!bl.beyond.then, `an 18 mm implant reaches the bottom of the 17 mm deep demo jaw: ${bl.beyond.d.toFixed(1)} mm of bone past its apex, then ${bl.beyond.then}`); }

// ── the surgical guide ──
await SOL.ready();
const f = D.phantomScanField({ missing: [46] }), scan = N.isoMesh(f.F, f.n[0], f.n[1], f.n[2], f.origin, f.h, {});
const keep = (x, y) => Math.hypot(x - t46.base[0], y - t46.base[1]) < 22, sl = D.sleeveOf(M, 2), sleeve = { bottom: sl.bottom, axis: sl.up };
/** is a point inside a closed mesh? (a ray along +x, counting crossings) */
function inside(mesh, p) { const Pp = mesh.positions, I = mesh.indices; let n = 0;
  for (let t = 0; t < I.length; t += 3) { const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2], ya = Pp[a + 1], yb = Pp[b + 1], yc = Pp[c + 1], za = Pp[a + 2], zb = Pp[b + 2], zc = Pp[c + 2]; if ((ya > p[1] && yb > p[1] && yc > p[1]) || (ya < p[1] && yb < p[1] && yc < p[1]) || (za > p[2] && zb > p[2] && zc > p[2]) || (za < p[2] && zb < p[2] && zc < p[2])) continue;
    const d = (yb - ya) * (zc - za) - (yc - ya) * (zb - za); if (Math.abs(d) < 1e-12) continue; const u = ((p[1] - ya) * (zc - za) - (yc - ya) * (p[2] - za)) / d, v = ((yb - ya) * (p[2] - za) - (p[1] - ya) * (zb - za)) / d; if (u < 0 || v < 0 || u + v > 1) continue; const x = Pp[a] + u * (Pp[b] - Pp[a]) + v * (Pp[c] - Pp[a]); if (x > p[0]) n++; }
  return n % 2 === 1; }
const t0 = Date.now(), G = SOL.surgicalGuide({ scan, up: 1, sleeves: [sleeve], keep, windows: [t45.base.slice(0, 2), t47.base.slice(0, 2)], cell: 0.25 }), secs = (Date.now() - t0) / 1000;
{ const c = N.meshFileCheck(G.mesh); ok(c.closed && G.info.pieces === 1, `a guide on the demo scan, Ø5 sleeve at H2 over LR6: closed, one piece, ${c.tris.toLocaleString('en-GB')} triangles, ${(G.info.volume / 1000).toFixed(1)} cm³, in ${secs.toFixed(1)} s`);
  const at = (d, r = 0, th = 0) => [0, 1, 2].map((i) => sl.bottom[i] + d * sl.up[i] + r * (Math.cos(th) * M.e1[i] + Math.sin(th) * M.e2[i]));
  ok(!inside(G.mesh, at(2.5)) && !inside(G.mesh, at(2.5, 2.8)) && !inside(G.mesh, at(-1, 2.3)), 'its seat (Ø5.8) and the drill’s channel below it (Ø5) are open along the implant’s axis');
  ok(inside(G.mesh, at(2.5, 4)) && inside(G.mesh, at(2.5, 4, Math.PI)), 'with a housing round the sleeve (between Ø5.8 and Ø10)');
  ok(!inside(G.mesh, at(6.5, 3)) && !inside(G.mesh, at(8, 4.3)), 'and room for the drill handle above it (Ø9)');
  let into = 0; const Pp = scan.positions; for (let i = 0; i < Pp.length; i += 3 * 97) { const q = [Pp[i], Pp[i + 1], Pp[i + 2]]; if (keep(q[0], q[1]) && inside(G.mesh, q)) into++; }
  ok(into === 0, `none of the scan's surface lies inside the guide (${Math.floor(Pp.length / 3 / 97)} points checked)`);
  ok(G.info.windows === 2, `two windows over LR5 and LR7 (${G.info.windows})`); }
{ // the same, upside down: an upper arch
  const flip = new N.THREE.Matrix4().makeScale(1, 1, -1), up = N.transformMesh(scan, flip), Mu = D.implantModel({ ...imp, a: [0, 0, 1] }), su = D.sleeveOf(Mu, 2);
  const Gu = SOL.surgicalGuide({ scan: up, up: -1, sleeves: [{ bottom: su.bottom, axis: su.up }], keep, windows: [t45.base.slice(0, 2), t47.base.slice(0, 2)], cell: 0.25 });
  ok(N.meshFileCheck(Gu.mesh).closed && near(Gu.info.volume, G.info.volume, G.info.volume * 0.01), `an upper arch (all turned upside down): closed, ${(Gu.info.volume / 1000).toFixed(2)} cm³ as the lower (${(G.info.volume / 1000).toFixed(2)})`);
  const b0 = N.meshBounds(G.mesh), b1 = N.meshBounds(Gu.mesh); ok(near(b0.max[2], -b1.min[2], 0.05) && near(b0.min[2], -b1.max[2], 0.05), 'and the mirror image of it'); }
console.log(fails ? `${fails} failed` : 'all passed');
