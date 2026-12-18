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
{ const m = D.implantMesh(BL, 64), c = N.meshFileCheck(m), pl = D.implantMesh(BL, { plain: true }), vm = N.meshVolume(m), vp = N.meshVolume(pl), G = BL.geo, core = Math.PI * 1.75 ** 2 * 9;
  ok(c.closed && !c.zeroArea && vm > 0.45 * vp && vm < vp && vm > 0.6 * core && vm < 1.05 * core + 0.5 * (vp - core), `a Bone Level Ø4.1 × 10 mm is a closed, threaded surface of ${vm.toFixed(1)} mm³: inside its crests' outline (${vp.toFixed(1)} mm³), about its core and thread less the connection`);
  // the thread: crests along one side 0.8 mm apart (a single thread), 0.3 mm deep, wound right-handed
  const crests = (Mx, th = 0, a = 1, b = 8) => { const out = []; let p2 = 0, p1 = 0; for (let t = a; t <= b; t += 0.005) { const r = Mx.geo.radius(t, th); if (p1 >= p2 && p1 > r && p1 > Mx.geo.core(t) + 0.5 * (Mx.geo.major(t) - Mx.geo.core(t))) out.push(t - 0.005); p2 = p1; p1 = r; } return out.filter((t, i, A) => !i || t - A[i - 1] > 0.1); };
  const c0 = crests(BL), gaps = c0.slice(1).map((t, i) => t - c0[i]), mean = gaps.reduce((x, y) => x + y, 0) / gaps.length;
  const c90 = crests(BL, Math.PI / 2), shift = ((c90[0] - c0[0]) % 0.8 + 0.8) % 0.8;
  ok(near(mean, 0.8, 0.02) && near(G.thread.depth, 0.3, 0.03) && near(shift, 0.2, 0.02), `its thread: crests ${mean.toFixed(2)} mm apart (Straumann: 0.8), ${G.thread.depth.toFixed(2)} mm deep (0.3); a quarter turn on, ${shift.toFixed(2)} mm further down (right-handed: 0.2)`);
  ok(near(BL.dist([5 + 3, -3, -3]), 3 - 2.05, 1e-9) && near(BL.dist([5, -3, -3]), -2.05, 0.01) && near(BL.dist([5, -3, -10]), 2, 0.05) && near(BL.dist([5, -3, 4]), 2, 1e-9), 'the distance from its surface (the thread’s crests): beside it, at its axis (inside), past its apex and above its shoulder');
  const TL = D.implantModel({ line: 'TL', d: 4.1, L: 10, platform: 'RN', neck: 'SP', P: [0, 0, 0], a: [0, 0, -1] });
  ok(TL.total === 11.8 && near(TL.ref[2], -1.8, 1e-9) && near(TL.rAt(0.25), 2.4, 1e-9) && near(TL.rAt(1.8), 2.05, 0.02) && near(TL.geo.thread.lead, 1.25, 1e-9) && N.meshFileCheck(D.implantMesh(TL)).closed, 'a Tissue Level SP: its 1.8 mm neck from the Ø4.8 shoulder down to the body, its bone where the neck ends; its thread 1.25 mm');
  const X = D.implantModel({ line: 'BLX', d: 4.5, L: 12, platform: 'RB', P: [0, 0, 0], a: [0, 0, -1] }), BT = D.implantModel({ line: 'BLT', d: 4.1, L: 12, platform: 'RC', P: [0, 0, 0], a: [0, 0, -1] });
  const cx = crests(X, 0, 3, 9), gx = cx.slice(1).map((t, i) => t - cx[i]), mx = gx.reduce((x, y) => x + y, 0) / gx.length;
  ok(near(X.rAt(1), 1.75, 0.06) && near(X.rAt(5), 2.25, 0.02) && near(X.rAt(11.4), 1.8, 0.05) && X.geo.thread.starts === 2 && near(mx, 2.5 / 2, 0.04) && X.geo.core(11.6) < X.geo.core(3) - 0.4, `BLX Ø4.5: its reduced neck (Ø3.5), the thread at Ø4.5 below it, narrowing to Ø3.5 at the apex; a double thread (crests ${mx.toFixed(2)} mm apart, 2.5 mm a turn); its core tapered all along`);
  ok(near(BT.rAt(6), 2.05, 1e-9) && near(BT.rAt(11.4), 1.42, 0.05) && near(BT.geo.core(11.6), 0.95, 0.1), 'BLT Ø4.1: parallel, then over its last 5.8 mm narrowing to its apical thread (Ø2.7) and core (Ø1.8)');
  let all = true; for (const ln of D.IMPLANT_LINES) for (const z of ln.sizes) for (const neck of z.necks || ['']) for (const L of z.L) { const Mx = D.implantModel({ line: ln.id, d: z.d, L, platform: z.platform, neck, P: [0, 0, 0], a: [0, 0, -1] }), cc = N.meshFileCheck(D.implantMesh(Mx, 48)); if (!cc.closed || cc.zeroArea) { all = false; console.log('    ', D.implantName({ line: ln.id, d: z.d, L, platform: z.platform, neck })); } }
  ok(all, 'every size in the library makes a closed threaded surface');
  const C = D.crownField('46'), h = 0.3, bb = C.box, nx = Math.ceil((bb.max[0] - bb.min[0]) / h) + 1, ny = Math.ceil((bb.max[1] - bb.min[1]) / h) + 1, nz = Math.ceil((bb.max[2] - bb.min[2]) / h) + 1, F = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) F[i + nx * (j + ny * k)] = C.f(bb.min[0] + i * h, bb.min[1] + j * h, bb.min[2] + k * h);
  const cm = N.isoMesh(F, nx, ny, nz, bb.min, h), cb = N.meshBounds(cm);
  ok(N.meshFileCheck(cm).closed && near(cb.size[0], 11, 0.6) && near(cb.size[1], 10.5, 0.6) && near(cb.size[2], 7.5, 0.5) && C.f(0, 0, C.h - 2.5) < 0 && C.f(0, 0, C.h - 1.5) > 0 && C.f(0.25 * C.md, 0.25 * C.bl, C.h - 0.6) < 0, `a virtual LR6 crown: closed, ${cb.size.map((x) => x.toFixed(1)).join(' × ')} mm, its fossa 2 mm below its cusp tips`); }
{ const t = [0, 0, -1], P = [10, 20, 0], A = D.implantModel({ line: 'BL', d: 4.1, L: 10, platform: 'RC', P, a: t }), B = D.implantModel({ line: 'BL', d: 4.1, L: 10, platform: 'RC', P: [17, 20, 0], a: t });
  const g = D.implantGap(A, B); ok(near(g.d, 7 - 4.1, 0.02), `two parallel implants 7 mm apart: ${g.d.toFixed(2)} mm between their surfaces (2.9)`);
  const canal = []; for (let y = 0; y <= 40; y += 0.5) canal.push([10 + 4, y, -6]);
  const r = D.implantToLine(A, canal, 1.2); ok(near(r.d, 4 - 2.05 - 1.2, 0.02) && near(r.at[1], 20, 0.3), `a canal (radius 1.2) running past 4 mm from its axis: ${r.d.toFixed(2)} mm to its wall (0.75), at the implant`);
  const deep = []; for (let x = -10; x <= 30; x += 0.5) deep.push([x, 20, -12.5]); const r2 = D.implantToLine(A, deep, 1); ok(near(r2.d, 1.5, 0.05), `a canal 2.5 mm below the apex (radius 1): ${r2.d.toFixed(2)} mm (1.5)`); }

// ── the guided protocol: implant length + H + the sleeve's 5 mm + the handle's 1 or 3 mm = the drill's 16, 20 or 24 mm ──
{ let all = true; const want = { 6: ['short+3', 'short+1', 'medium+3'], 8: ['short+1', 'medium+3', 'medium+1'], 10: ['medium+3', 'medium+1', 'long+3'], 12: ['medium+1', 'long+3', 'long+1'], 14: ['long+3', 'long+1', '—'], 16: ['long+1', '—', '—'], 18: ['—', '—', '—'] };
  for (const L of Object.keys(want)) [2, 4, 6].forEach((H, i) => { const p = D.guidedProtocol(+L, H), got = p.ok ? `${p.drill}+${p.handle}` : '—'; if (got !== want[L][i] || (p.ok && +L + H + 5 + p.handle !== p.length)) { all = false; console.log('    ', L, H, got); } });
  ok(all, 'every length at H2, H4 and H6: the drill and handle whose sum is the depth (none for 14 mm at H6, 16 mm at H4 and H6, or 18 mm)');
  ok(D.guidedProtocol(10, 4, 5.5).notes.some((t) => /wider than the Ø 5 mm T-sleeve takes/.test(t)) && D.guidedProtocol(10, 4, 2.9).notes.some((t) => /Ø 3\.3–4\.8 mm/.test(t)) && !D.guidedProtocol(10, 4, 4.1).notes.length, 'Straumann’s Ø 5 mm T-sleeve takes Ø 3.3–4.8 mm implants: a wider or narrower one says so');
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
  const b0 = N.meshBounds(G.mesh), b1 = N.meshBounds(Gu.mesh); ok(near(b0.max[2], -b1.min[2], 0.3) && near(b0.min[2], -b1.max[2], 0.3), `and the mirror image of it, to a grid cell (${b0.min[2].toFixed(2)}…${b0.max[2].toFixed(2)} and ${(-b1.max[2]).toFixed(2)}…${(-b1.min[2]).toFixed(2)})`);
  const Pu = up.positions, botAt = (x, y) => { let z = Infinity; for (let i = 0; i < Pu.length; i += 3) if ((Pu[i] - x) ** 2 + (Pu[i + 1] - y) ** 2 < 1) z = Math.min(z, Pu[i + 2]); return z; };
  const o7 = (() => { const o = [t47.base[0], t47.base[1] - 4], l = Math.hypot(...o); return [o[0] / l, o[1] / l, 0]; })(), Gl = SOL.surgicalGuide({ scan: up, up: -1, sleeves: [{ bottom: su.bottom, axis: su.up }], keep, cell: 0.25, label: { text: 'UR7', height: 3.5, at: [t47.base[0], t47.base[1], botAt(t47.base[0], t47.base[1]) + 1], out: o7 } });
  const Lu = Gl.info.letters, rt = [-o7[1], o7[0]], run = Lu.length >= 2 ? (Lu[Lu.length - 1][0] - Lu[0][0]) * rt[0] + (Lu[Lu.length - 1][1] - Lu[0][1]) * rt[1] : 0;
  ok(Gl.info.pieces === 1 && Gl.info.label === 3 && run > 3, `on an upper guide the label reads the same way (upright in the mouth, not upside down): ${Gl.info.label} letters, the last ${run.toFixed(1)} mm right of the first`); }
{ // coDiagnostiX's way: a path of insertion 12° off upright; contact bubbles on LR5 and LR7, round the sleeve, and on LR3 (apart:
  // joined by a connector); a window over LR7; a label on the buccal side by LR7; a groove on the housing towards the cheek
  const a12 = 12 * Math.PI / 180, dir = [0, Math.sin(a12), Math.cos(a12)], P = scan.positions;
  const topAt = (x, y) => { let z = -Infinity; for (let i = 0; i < P.length; i += 3) if ((P[i] - x) ** 2 + (P[i + 1] - y) ** 2 < 1) z = Math.max(z, P[i + 2]); return z; };
  const t43 = teeth.find((t) => t.name === 43), bub = [t45, t47, t43].map((t) => ({ c: [t.base[0], t.base[1], topAt(t.base[0], t.base[1]) - 2], r: 5.5 })).concat([{ c: [t46.base[0], t46.base[1], topAt(t46.base[0], t46.base[1]) - 1], r: 5.5 }]);
  const keep3 = (x, y, z) => bub.some((b) => Math.hypot(x - b.c[0], y - b.c[1], z - b.c[2]) < b.r), up3 = (b) => b.c.map((x, i) => x + (2 + 0.2 + 1.5) * dir[i]);
  const buccal = (t) => { const o = [t.base[0], t.base[1] - 4], l = Math.hypot(...o); return [o[0] / l, o[1] / l, 0]; }, bm = buccal(t46);
  const w45 = [t47.base[0], t47.base[1], topAt(t47.base[0], t47.base[1])];   // (the window: over LR7)
  const opts = { scan, dir, sleeves: [{ ...sleeve, mark: bm }], keep: keep3, connectors: [{ a: up3(bub[2]), b: up3(bub[0]), r: 2 }], windows: [{ p: w45, d: 5, h: 10 }], label: { text: 'LR6', height: 3.5, at: [t47.base[0], t47.base[1], topAt(t47.base[0], t47.base[1]) - 1], out: buccal(t47) }, cell: 0.25 };
  const t1 = Date.now(), Gd = SOL.surgicalGuide(opts), c = N.meshFileCheck(Gd.mesh), sec = (Date.now() - t1) / 1000;
  ok(c.closed && Gd.info.pieces === 1 && Gd.info.connectors === 1 && Gd.info.windows === 1 && Gd.info.label === 3 && Gd.info.labelOf === 3, `bubbles, a 12° path of insertion, a connector to LR3, a window and a label (${Gd.info.label} of ${Gd.info.labelOf} letters): closed, one piece (${Gd.info.pieces}), ${c.tris.toLocaleString('en-GB')} triangles, in ${sec.toFixed(1)} s`);
  { const o7 = buccal(t47), Lt = Gd.info.letters, rt = [-o7[1], o7[0]], run = Lt.length === 3 ? (Lt[2][0] - Lt[0][0]) * rt[0] + (Lt[2][1] - Lt[0][1]) * rt[1] : 0;
    ok(run > 3, `the label reads left to right from the cheek, upright: its last letter ${run.toFixed(1)} mm to the right of its first (not mirrored)`);
    const longer = SOL.surgicalGuide({ ...opts, label: { ...opts.label, text: 'LR6 AB' } });
    ok(longer.info.pieces === 1 && longer.info.label <= longer.info.labelOf && N.meshFileCheck(longer.mesh).closed, `a label longer than the guide can hold: the ${longer.info.label} of its ${longer.info.labelOf} letters it holds, none left loose (one piece)`); }
  let into = 0, n = 0; for (let i = 0; i < P.length; i += 3 * 37) { const q = [P[i], P[i + 1], P[i + 2]]; if (!keep3(...q)) continue; n++; if (inside(Gd.mesh, q)) into++; }
  ok(into === 0 && n > 200, `none of the scan's surface under the bubbles lies inside it (${n} points checked)`);
  const over = w45.map((x, i) => x + (0.2 + 1.5) * dir[i]), lr5 = [t45.base[0], t45.base[1], topAt(t45.base[0], t45.base[1])].map((x, i) => x + (0.2 + 1.5) * dir[i]);
  ok(!inside(Gd.mesh, over) && inside(Gd.mesh, lr5), 'the window opens the guide over LR7 (it still covers LR5)');
  const sa = (d, r, sg) => [0, 1, 2].map((i) => sl.bottom[i] + d * sl.up[i] + sg * r * bm[i]);
  ok(!inside(Gd.mesh, sa(4.25, 4.3, 1)) && inside(Gd.mesh, sa(4.25, 4.3, -1)), 'a groove across the housing’s top on the buccal side, none on the lingual');
  const plain = SOL.surgicalGuide({ ...opts, label: null }); ok(Gd.info.volume > plain.info.volume + 8, `the label stands out of it (${(Gd.info.volume - plain.info.volume).toFixed(0)} mm³ of letters)`);
  const twice = SOL.surgicalGuide({ ...opts, label: null, connectors: [{ chain: [{ a: up3(bub[0]), b: up3(bub[1]), r: 2 }], apart: true }, { chain: [{ a: up3(bub[2]), b: up3(bub[0]), r: 2 }], apart: true }] });
  ok(twice.info.connectors === 1 && twice.info.pieces === 1, `a connector only where it is needed: LR5–LR7 (joined by the sleeve’s mount) left out, LR3–LR5 added (${twice.info.connectors} added, ${twice.info.pieces} piece)`);
  const straight = SOL.surgicalGuide({ ...opts, dir: [0, 0, 1], label: null, windows: [], connectors: [], sleeves: [sleeve] }); ok(N.meshFileCheck(straight.mesh).closed && straight.info.pieces > 1, `without the connector, LR3’s bubble is a piece of its own (${straight.info.pieces} pieces: the largest kept)`); }
console.log(fails ? `${fails} failed` : 'all passed');
