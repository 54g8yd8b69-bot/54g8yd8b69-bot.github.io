// ─────────────────────────────────────────────────────────────────────────────
// Notile 3D solids  ·  shared by Model Card and Splint Card
// Turns scans into watertight, printable solids and combines solids (Manifold, WebAssembly).
//
// Needs in the page:   <script src="manifold-wasm.js"></script>     (the engine binary, shipped beside the app)
// and in the importmap: "manifold-3d/manifold.js": "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.5/manifold.js"
//
//   import * as S from './solid.js';
//   const M = await S.ready();                       // { Manifold, CrossSection, Mesh, triangulate, … }
//   const { mesh } = S.scanToSolid(scanMesh, { baseZ: -20 });
//   const man = S.toManifold(mesh);                  // → Manifold; combine with man.add / subtract / intersect
//   const out = S.fromManifold(result);              // → MeshData for display / STL
// Manifold objects live in WebAssembly memory: call .delete() on ones you no longer need (S.free(a, b, …) does it safely).
// ─────────────────────────────────────────────────────────────────────────────
import * as N from './core.js';
import Module from 'manifold-3d/manifold.js';
import { Font } from 'three/addons/loaders/FontLoader.js';
const THREE = N.THREE;

let wasm = null, loading = null;
/** Load the Manifold engine once. → the module ({ Manifold, CrossSection, Mesh, triangulate, … }) */
export function ready() {
  if (wasm) return Promise.resolve(wasm);
  if (!loading) loading = (async () => {
    const b64 = globalThis.MANIFOLD_WASM_B64, opts = {};
    if (b64) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); opts.wasmBinary = u.buffer; }
    const w = await Module(opts); w.setup(); wasm = w; return w;
  })();
  return loading;
}
const need = () => { if (!wasm) throw new Error('Call await S.ready() first'); return wasm; };
export const free = (...objs) => { for (const o of objs) { try { if (o && o.delete) o.delete(); } catch (_) {} } };

/** MeshData (must be a closed, consistently wound shell) → Manifold. Throws a readable error if it is not solid. */
export function toManifold(mesh) {
  const w = need(); let man;
  const m = new w.Mesh({ numProp: 3, vertProperties: mesh.positions instanceof Float32Array ? mesh.positions : new Float32Array(mesh.positions), triVerts: mesh.indices instanceof Uint32Array ? mesh.indices : new Uint32Array(mesh.indices) });
  try { man = new w.Manifold(m); } catch (e) { throw new Error('That mesh is not a closed solid (' + ((e && e.message) || e) + ').'); }
  const st = man.status(); if (st && st !== 'NoError' && st.value !== 0 && st !== 0) { free(man); throw new Error('That mesh is not a closed solid (' + (st.value ?? st) + ').'); }
  return man;
}
/** Manifold → MeshData */
export function fromManifold(man) {
  const m = man.getMesh(), np = m.numProp, nV = m.vertProperties.length / np; let P;
  if (np === 3) P = new Float32Array(m.vertProperties); else { P = new Float32Array(nV * 3); for (let i = 0; i < nV; i++) { P[3 * i] = m.vertProperties[np * i]; P[3 * i + 1] = m.vertProperties[np * i + 1]; P[3 * i + 2] = m.vertProperties[np * i + 2]; } }
  return { positions: P, indices: new Uint32Array(m.triVerts), colors: null };
}
/** THREE.Matrix4 → Manifold's column-major Mat4 array */
export const mat4 = (m) => Array.from(m.elements);

// ───────────────────────────── 2D outlines ─────────────────────────────
const area2 = (p) => { let a = 0; for (let i = 0, n = p.length; i < n; i++) { const q = p[(i + 1) % n]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
/** Points every `step` mm round a closed polygon [[x,y]…]. */
export function resamplePolygon(poly, step = 0.5) {
  const n = poly.length, len = []; let L = 0; for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]); len.push(l); L += l; }
  const m = Math.max(8, Math.round(L / step)), out = []; let seg = 0, acc = 0;
  for (let k = 0; k < m; k++) { const s = (k / m) * L; while (seg < n - 1 && acc + len[seg] < s) { acc += len[seg]; seg++; } const a = poly[seg], b = poly[(seg + 1) % n], t = len[seg] > 0 ? (s - acc) / len[seg] : 0; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  return out;
}
/**
 * Clean a (possibly ragged or self-crossing) closed loop into one simple outline.
 *   close: fill notches narrower than 2×close.  open: remove spikes thinner than 2×open.  margin: grow outward (mm).
 * → [[x,y]…] counter-clockwise, resampled every `step` mm; or null if nothing is left.
 */
export function cleanOutline(loop, o = {}) {
  const w = need(), close = o.close ?? 0.8, open = o.open ?? 0.3, margin = o.margin || 0, seg = 24;
  let cs = new w.CrossSection([loop], 'NonZero'), t;
  const step = (d) => { t = cs.offset(d, 'Round', 2, seg); cs.delete(); cs = t; };
  if (close > 0) { step(close); step(-close); }
  if (open > 0) { step(-open); step(open); }
  if (margin) step(margin);
  t = cs.simplify(0.02); cs.delete(); cs = t;
  const polys = cs.toPolygons(); cs.delete();
  let best = null, ba = 0; for (const p of polys) { const a = area2(p); if (a > ba) { ba = a; best = p; } }
  return best ? resamplePolygon(best, o.step || 0.5) : null;
}

// ───────────────────────────── scan → solid ─────────────────────────────
/**
 * Close an open scan into a watertight solid by dropping a wall from its border down to a flat base.
 *   mesh   scan with its teeth pointing +Z (flip an upper arch first), any orientation of triangles
 *   baseZ  height of the flat underside (must be below the whole scan)
 *   o.margin (0)   mm the wall stands outside the scan border      o.smooth (0.8)  how much the outline is tidied
 *   o.drop (0.25)  mm the wall top sits below the scan's edge      o.step (0.5)    spacing of wall vertices
 * Small holes are closed with flat patches; if the scan is in several pieces only the largest is closed. Other pieces that are
 * closed solids of their own (a wax-up exported with its scan as separate teeth, as Wax Card and most CAD do) come back in
 * `extras`, outside out, for the caller to join on; open bits are left out.
 * The original scan triangles are kept untouched, so undercuts and surface detail survive exactly.
 * → { mesh (watertight MeshData), outline [[x,y]…], extras [MeshData…], report:{ holesFilled, largestHole, piecesDropped, closedPieces, rimVerts, rimZ:[min,max], volume } }
 */
export function scanToSolid(mesh, o = {}) {
  const w = need(), baseZ = o.baseZ, drop = o.drop ?? 0.25, rep = { holesFilled: 0, largestHole: 0, piecesDropped: 0 };
  let m; { const cl = N.cleanMesh(mesh, { islandFraction: 0.999, keepClosed: false }); rep.piecesDropped = cl.report.islandsRemoved; m = cl.mesh; }   // largest piece only
  const extras = []; rep.closedPieces = 0;
  if (rep.piecesDropped) {                                        // the other pieces: keep the ones that are closed solids (a separate wax-up)
    for (const q of N.splitParts(N.cleanMesh(mesh, { keepIslands: true }).mesh).slice(1)) {
      if (!N.isWatertight(q)) continue; let v = N.meshVolume(q);
      if (v < 0) { const I = q.indices; for (let t = 0; t < I.length; t += 3) { const s = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = s; } v = -v; }
      if (v >= 1) extras.push(q);
    }
    rep.closedPieces = extras.length; rep.piecesDropped -= extras.length;
  }
  { const Nn = N.vertexNormals(m); let sz = 0; for (let i = 2; i < Nn.length; i += 3) sz += Nn[i]; if (sz < 0) { const I = m.indices; for (let t = 0; t < I.length; t += 3) { const q = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = q; } } }
  let loops = N.boundaryLoops(m);
  if (!loops.length) { rep.alreadyClosed = true; rep.volume = N.meshVolume(m); return { mesh: m, outline: null, extras, report: rep }; }
  if (loops.length > 1) { rep.holesFilled = loops.length - 1; rep.largestHole = loops[1].length; m = N.fillHoles(m, loops.slice(1)); loops = N.boundaryLoops(m); if (loops.length > 1) m = N.fillHoles(m, loops.slice(1)); loops = N.boundaryLoops(m); }
  const rim = loops[0].verts, n = rim.length, P = m.positions;
  let zmin = Infinity, zmax = -Infinity; const loop2 = [];
  for (let i = 0; i < n; i++) { const v = rim[i] * 3; loop2.push([P[v], P[v + 1]]); if (P[v + 2] < zmin) zmin = P[v + 2]; if (P[v + 2] > zmax) zmax = P[v + 2]; }
  rep.rimVerts = n; rep.rimZ = [zmin, zmax];
  if (!(baseZ < zmin - 0.2)) throw new Error('The base has to sit below the lowest edge of the scan.');
  let S = cleanOutline(loop2, { close: o.smooth ?? 0.8, open: Math.min(0.4, (o.smooth ?? 0.8) / 2), margin: o.margin || 0, step: o.step || 0.5 });
  if (!S || S.length < 8) throw new Error('Could not work out the outline of this scan.');
  if (area2(loop2) < 0) S.reverse();                              // run the outline the same way round as the scan border
  const mS = S.length;
  // wall-top height: just under the lowest nearby part of the scan edge, smoothed
  const zt = new Float32Array(mS), bound = new Float32Array(mS);
  for (let j = 0; j < mS; j++) { let best = Infinity, bz = zmin, lo = Infinity; for (let i = 0; i < n; i++) { const dx = loop2[i][0] - S[j][0], dy = loop2[i][1] - S[j][1], d = dx * dx + dy * dy, z = P[rim[i] * 3 + 2]; if (d < best) { best = d; bz = z; } if (d < 2.25 && z < lo) lo = z; } bound[j] = Math.max(baseZ + 0.3, Math.min(bz, lo) - drop); zt[j] = bound[j]; }
  for (let it = 0; it < 4; it++) { const c = Float32Array.from(zt); for (let j = 0; j < mS; j++) { const a = c[(j + mS - 1) % mS], b = c[(j + 1) % mS]; zt[j] = Math.min(bound[j], (a + 2 * c[j] + b) / 4); } }
  // vertices: [scan…][wall top ring][wall bottom ring]
  const nV = P.length / 3, T0 = nV, B0 = nV + mS, P2 = new Float32Array((nV + 2 * mS) * 3); P2.set(P);
  for (let j = 0; j < mS; j++) { P2[3 * (T0 + j)] = S[j][0]; P2[3 * (T0 + j) + 1] = S[j][1]; P2[3 * (T0 + j) + 2] = zt[j]; P2[3 * (B0 + j)] = S[j][0]; P2[3 * (B0 + j) + 1] = S[j][1]; P2[3 * (B0 + j) + 2] = baseZ; }
  const F = [];
  // zip the scan border to the wall top (always n + mS triangles, whatever the shapes)
  let j0 = 0, bd = Infinity; for (let j = 0; j < mS; j++) { const d = (loop2[0][0] - S[j][0]) ** 2 + (loop2[0][1] - S[j][1]) ** 2; if (d < bd) { bd = d; j0 = j; } }
  const dist = (i, j) => { const a = rim[i % n] * 3, b = (T0 + (j % mS)) * 3; return Math.hypot(P2[a] - P2[b], P2[a + 1] - P2[b + 1]) + 0.3 * Math.abs(P2[a + 2] - P2[b + 2]); };
  let ia = 0, ja = 0;
  while (ia < n || ja < mS) {
    const i = ia, j = j0 + ja, canI = ia < n, canJ = ja < mS;
    const goI = canI && (!canJ || dist(i + 1, j) <= dist(i, j + 1));
    if (goI) { F.push(rim[(i + 1) % n], rim[i % n], T0 + (j % mS)); ia++; } else { F.push(rim[i % n], T0 + (j % mS), T0 + ((j + 1) % mS)); ja++; }
  }
  for (let j = 0; j < mS; j++) { const k = (j + 1) % mS; F.push(T0 + k, T0 + j, B0 + j, T0 + k, B0 + j, B0 + k); }
  const tri = w.triangulate([S]); if (tri.length !== mS - 2) rep.capNote = `cap ${tri.length} of ${mS - 2}`;
  let flipCap = false; for (const t of tri) { for (let e = 0; e < 3; e++) { if ((t[e] + 1) % mS === t[(e + 1) % 3]) { flipCap = true; } } if (flipCap) break; }
  for (const t of tri) { if (flipCap) F.push(B0 + t[0], B0 + t[2], B0 + t[1]); else F.push(B0 + t[0], B0 + t[1], B0 + t[2]); }
  const I2 = new Uint32Array(m.indices.length + F.length); I2.set(m.indices); I2.set(F, m.indices.length);
  const out = { positions: P2, indices: I2, colors: null };
  rep.watertight = N.isWatertight(out); rep.volume = N.meshVolume(out);
  if (!rep.watertight) throw new Error('Could not close this scan into a solid — try trimming its ragged edge first.');
  return { mesh: out, outline: S, extras, report: rep };
}

// ───────────────────────────── height-field solids ─────────────────────────────
/**
 * The solid between two height fields on the same grid (see core rasterHeightfield): everything from `bottom` up to `top`
 * wherever both exist and top − bottom > o.min (default 0.05 mm). `bottom` may be a number (flat underside).
 * `o.mask` (Uint8Array per node) can restrict it further. → MeshData (watertight) or null if empty.
 */
export function fieldSolid(top, bottom, o = {}) {
  const { nx, ny, x0, y0, cell } = top, flat = typeof bottom === 'number', minT = o.min ?? 0.05, zb = (k) => (flat ? bottom : bottom.z[k]);
  const node = new Uint8Array(nx * ny);
  for (let k = 0; k < nx * ny; k++) node[k] = (!o.mask || o.mask[k]) && Number.isFinite(top.z[k]) && Number.isFinite(zb(k)) && top.z[k] - zb(k) > minT ? 1 : 0;
  const cx = nx - 1, cy = ny - 1, cellOn = new Uint8Array(cx * cy);
  for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) { const k = j * nx + i; cellOn[j * cx + i] = node[k] & node[k + 1] & node[k + nx] & node[k + nx + 1]; }
  for (let pass = 0; pass < 12; pass++) {                        // no two cells may touch only at a corner
    let changed = 0;
    for (let j = 1; j < cy; j++) for (let i = 1; i < cx; i++) { const a = cellOn[(j - 1) * cx + i - 1], b = cellOn[(j - 1) * cx + i], c = cellOn[j * cx + i - 1], d = cellOn[j * cx + i]; if (a && d && !b && !c) { cellOn[j * cx + i] = 0; changed++; } else if (b && c && !a && !d) { cellOn[j * cx + i - 1] = 0; changed++; } }
    if (!changed) break;
  }
  const vt = new Int32Array(nx * ny).fill(-1), P = [], F = []; let nv = 0;
  const use = (k) => { if (vt[k] < 0) { vt[k] = nv; nv += 2; const x = x0 + (k % nx) * cell, y = y0 + Math.floor(k / nx) * cell; P.push(x, y, top.z[k], x, y, zb(k)); } return vt[k]; };
  const on = (i, j) => i >= 0 && j >= 0 && i < cx && j < cy && cellOn[j * cx + i];
  let any = false;
  for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    if (!cellOn[j * cx + i]) continue; any = true;
    const ka = j * nx + i, kb = ka + 1, kc = ka + nx + 1, kd = ka + nx, a = use(ka), b = use(kb), c = use(kc), d = use(kd);
    if (Math.abs(top.z[ka] - top.z[kc]) <= Math.abs(top.z[kb] - top.z[kd])) F.push(a, b, c, a, c, d); else F.push(a, b, d, b, c, d);
    if (Math.abs(zb(ka) - zb(kc)) <= Math.abs(zb(kb) - zb(kd))) F.push(a + 1, c + 1, b + 1, a + 1, d + 1, c + 1); else F.push(a + 1, d + 1, b + 1, b + 1, d + 1, c + 1);
    const wall = (p, q) => F.push(q, p, p + 1, q, p + 1, q + 1);
    if (!on(i, j - 1)) wall(a, b); if (!on(i + 1, j)) wall(b, c); if (!on(i, j + 1)) wall(c, d); if (!on(i - 1, j)) wall(d, a);
  }
  return any ? { positions: Float32Array.from(P), indices: Uint32Array.from(F), colors: null } : null;
}

// ───────────────────────────── surgical guides ─────────────────────────────
/** a closed cylinder from a to b (patient mm), radius r, as MeshData */
function rod(a, b, r, sides = 48) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...u), t = u.map((x) => x / L), ref = Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let e1 = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]]; const l1 = Math.hypot(...e1); e1 = e1.map((x) => x / l1); const e2 = [t[1] * e1[2] - t[2] * e1[1], t[2] * e1[0] - t[0] * e1[2], t[0] * e1[1] - t[1] * e1[0]];
  const P = new Float32Array((2 * sides + 2) * 3), I = [];
  for (let e = 0; e < 2; e++) { const c = e ? b : a; for (let k = 0; k < sides; k++) { const th = (2 * Math.PI * k) / sides, q = 3 * (e * sides + k); for (let i = 0; i < 3; i++) P[q + i] = c[i] + r * (Math.cos(th) * e1[i] + Math.sin(th) * e2[i]); } }
  const ca = 2 * sides, cb = ca + 1; P.set(a, 3 * ca); P.set(b, 3 * cb);
  for (let k = 0; k < sides; k++) { const k1 = (k + 1) % sides, A = k, B = k1, C = sides + k1, D = sides + k; I.push(A, B, C, A, C, D, ca, B, A, cb, D, C); }
  return { positions: P, indices: Uint32Array.from(I), colors: null };
}
/** whether a point is inside a closed mesh: a ray from it, in an odd direction (so it never runs exactly along the edges of
 *  cylinders and boxes made square to the axes), crossing the surface an odd number of times */
function insideMesh(P, I, p) {
  const d0 = 0.8869, d1 = 0.3832, d2 = 0.2581; let n = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2], e10 = P[b] - P[a], e11 = P[b + 1] - P[a + 1], e12 = P[b + 2] - P[a + 2], e20 = P[c] - P[a], e21 = P[c + 1] - P[a + 1], e22 = P[c + 2] - P[a + 2];
    const h0 = d1 * e22 - d2 * e21, h1 = d2 * e20 - d0 * e22, h2 = d0 * e21 - d1 * e20, det = e10 * h0 + e11 * h1 + e12 * h2; if (Math.abs(det) < 1e-12) continue;
    const f = 1 / det, s0 = p[0] - P[a], s1 = p[1] - P[a + 1], s2 = p[2] - P[a + 2], u = f * (s0 * h0 + s1 * h1 + s2 * h2); if (u < 0 || u > 1) continue;
    const q0 = s1 * e12 - s2 * e11, q1 = s2 * e10 - s0 * e12, q2 = s0 * e11 - s1 * e10, v = f * (d0 * q0 + d1 * q1 + d2 * q2); if (v < 0 || u + v > 1) continue;
    if (f * (e20 * q0 + e21 * q1 + e22 * q2) > 1e-9) n++;
  }
  return n % 2 === 1;
}
/**
 * surgicalGuide(o) → { mesh, info } — a tooth-supported guide for guided implant surgery, made on a lined-up intraoral scan,
 * as coDiagnostiX designs one. It goes on along o.dir (unit, patient mm: the way from the teeth towards where the guide comes
 * from — up for a lower arch); undercuts seen that way are filled. Its fitting surface stands o.gap off the scan and it is
 * o.thick thick wherever o.keep allows (the contact "bubbles"). On each sleeve: a housing (the sleeve's rim + o.wall), the
 * sleeve's seat, a channel for the drill below it and room above it for the drill handle (o.handle across); optionally a groove
 * on the housing's top towards s.mark (to see the sleeve's turn). Connectors join parts that would otherwise be apart; nothing
 * is let into the teeth or the gum. Inspection windows are cut through it; a label stands out on its outside.
 *   o.scan     MeshData in the planning frame (patient mm)
 *   o.dir      [x, y, z] the way it goes on (default: o.up ±1 → straight up or down)
 *   o.keep(x, y, z)  whether the scan's surface point (patient mm) is to be covered (default: all of it)
 *   o.box      { min: [x, y], max: [x, y] }: the part of the scan worked on, in patient x and y (default: all of it)
 *   o.sleeves  [{ bottom, axis (unit, from the sleeve's bottom towards its top), height (5), body (4.5: below the rim), rim (7),
 *                hole (5.8: the seat's width), drill (5: the channel's width), mark: [x, y, z] (optional) }]
 *   o.connectors  [{ a, b, r }]: bars from a to b (patient mm), radius r; or [{ chain: [{ a, b, r }, …], apart: true }]: a run of
 *              bars added only when its ends are on parts of the guide that would otherwise be apart
 *   o.windows  [{ p, d, h }]: cylinders d across and h long along o.dir, centred on p, cut out (the housings are kept); an
 *              [x, y] pair (older callers) is a 3 mm hole over the highest point near it
 *   o.label    { text, height, at (a point on the scan), out (unit: outwards, towards the cheek), raise (0.6) }
 *   o.thick 3   o.gap 0.2   o.cover (how far down the teeth from their tops; default: as far as o.keep allows)   o.wall 1.5
 *   o.handle 9   o.cell 0.25
 * → info { volume, pieces (closed pieces before the largest was kept), loose (mm³ left out), apart (pieces of 3 mm³ or more left
 *    out), lostSleeves (indices of sleeves whose housing is not on the piece kept), windows (made), droppedWindows, label (made),
 *    letters (each placed letter's middle, patient mm, in reading order), connectors (chains added), joined (pieces joined by a bar
 *    afterwards) }
 * o.join (default: when connectors are given) joins whatever is still apart after the connectors to the largest piece.
 */
export function surgicalGuide(o) {
  const w = need(), cell = o.cell || 0.25, thick = o.thick ?? 3, gap = o.gap ?? 0.2, cover = o.cover ?? 1e3, wall = o.wall ?? 1.5, handle = o.handle ?? 9;
  const dir0 = o.dir || [0, 0, o.up < 0 ? -1 : 1], dl = Math.hypot(...dir0), dir = dir0.map((x) => x / dl);
  // the frame the guide is made in: o.dir turned to +z (a turn, so nothing is mirrored)
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...dir), new THREE.Vector3(0, 0, 1)), Rm = new THREE.Matrix4().makeRotationFromQuaternion(q), Ri = Rm.clone().invert();
  const turned = Math.abs(dir[2] - 1) > 1e-9, frame = (m) => (turned ? N.transformMesh(m, Rm) : m), back = (m) => (turned ? N.transformMesh(m, Ri) : m);
  const fp = (p) => (turned ? new THREE.Vector3(...p).applyMatrix4(Rm).toArray() : p.slice()), fv = (v) => (turned ? new THREE.Vector3(...v).applyQuaternion(q).toArray() : v.slice()), wp = (p) => (turned ? new THREE.Vector3(...p).applyMatrix4(Ri).toArray() : p);
  const scan = frame(o.scan), sb = N.meshBounds(scan);
  let bx = sb;
  if (o.box) {   // (a box in patient x and y: in the frame, the box round its corners at the scan's heights)
    const sw = N.meshBounds(o.scan), c = []; for (const x of [o.box.min[0], o.box.max[0]]) for (const y of [o.box.min[1], o.box.max[1]]) for (const z of [sw.min[2], sw.max[2]]) c.push(fp([x, y, z]));
    bx = { min: [Math.max(Math.min(...c.map((p) => p[0])), sb.min[0]), Math.max(Math.min(...c.map((p) => p[1])), sb.min[1]), sb.min[2]], max: [Math.min(Math.max(...c.map((p) => p[0])), sb.max[0]), Math.min(Math.max(...c.map((p) => p[1])), sb.max[1]), sb.max[2]] }; }
  const hf0 = N.rasterHeightfield(scan, { cell, mode: 'max', pad: thick + gap + 3, bounds: bx }), hf = N.morphField(hf0, cell, { op: 'dilate', shape: 'flat' });   // (each node the highest the scan comes within a cell of it: the scan between the nodes stays out of the guide)
  const inner = N.morphField(hf, gap, { op: 'dilate', shape: 'sphere' }), outer = N.morphField(hf, gap + thick, { op: 'dilate', shape: 'sphere' }), ref = N.morphField(hf, 3, { op: 'dilate', shape: 'flat' });
  // (whether a node is covered is asked at the scan's height there with the gaps between the teeth closed over — 0.75 mm either
  // side — as the guide bridges them: a narrow gap would otherwise part two neighbouring contact areas)
  const shut = o.keep ? N.morphField(hf0, 0.75, { op: 'dilate', shape: 'flat' }) : null;
  const { nx, ny, x0, y0 } = hf, n = nx * ny, bot = new Float32Array(n), mask = new Uint8Array(n); let zLo = Infinity;
  for (let k = 0; k < n; k++) { const i = k % nx, j = (k - i) / nx, fl = ref.z[k] - cover, b = Math.max(inner.z[k], fl); bot[k] = b; if (Number.isFinite(hf.z[k]) && hf.z[k] < zLo) zLo = hf.z[k];
    const x = x0 + i * cell, y = y0 + j * cell;
    mask[k] = Number.isFinite(hf0.z[k]) && Number.isFinite(outer.z[k]) && Number.isFinite(b) && (!o.keep || o.keep(...wp([x, y, Number.isFinite(shut.z[k]) ? shut.z[k] : hf0.z[k]]))) ? 1 : 0; }   // (only over the scan: nothing hangs past its edge, over what was not scanned)
  // round each sleeve the shell stops at its housing's top (out to the drill handle's room and 0.75 mm more), so that the handle's
  // room is not cut out of it later, leaving thin crescents standing round the handle; then strips of the shell narrower than about
  // 1 mm across (seen from above: where a contact area only grazes a steep side) are let go — both would print as fins that break
  const topZ = Float32Array.from(outer.z);
  for (const s0 of o.sleeves || []) {
    const b0 = fp(s0.bottom), ax = fv(s0.axis), B0 = s0.body ?? 4.5, cap = b0[2] + B0 * ax[2], rh = handle / 2 + 0.75, k0 = Math.ceil(rh / cell), ic = Math.round((b0[0] - x0) / cell), jc = Math.round((b0[1] - y0) / cell);
    for (let j = Math.max(0, jc - k0 - 8); j <= Math.min(ny - 1, jc + k0 + 8); j++) for (let i = Math.max(0, ic - k0 - 8); i <= Math.min(nx - 1, ic + k0 + 8); i++) {
      const k = j * nx + i; if (!Number.isFinite(topZ[k]) || topZ[k] <= cap) continue; const x = x0 + i * cell, y = y0 + j * cell, t = (topZ[k] - b0[2]) / (Math.abs(ax[2]) > 0.2 ? ax[2] : 1), ax0 = b0[0] + t * ax[0] - x, ay0 = b0[1] + t * ax[1] - y;
      if (Math.hypot(ax0, ay0) < rh) topZ[k] = Math.max(cap, bot[k]); }
  }
  { const er = new Uint8Array(n), r2 = 2; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { let all = 1; for (let dj = -r2; dj <= r2 && all; dj++) for (let di = -r2; di <= r2; di++) { if (di * di + dj * dj > r2 * r2) continue; const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny || !mask[jj * nx + ii]) { all = 0; break; } } er[j * nx + i] = all; }
    const op = new Uint8Array(n); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { if (!er[j * nx + i]) continue; for (let dj = -r2; dj <= r2; dj++) for (let di = -r2; di <= r2; di++) { if (di * di + dj * dj > r2 * r2) continue; const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) op[jj * nx + ii] = 1; } }
    for (let k = 0; k < n; k++) mask[k] = mask[k] & op[k]; }
  const shell = fieldSolid({ ...outer, z: topZ }, { ...hf, z: bot }, { mask, min: 0.4 }); if (!shell) throw new Error('There is no part of the scan for the guide to sit on there.');
  const under = fieldSolid(inner, zLo - 30, { min: 0.01 });
  const made = []; const keep = (m) => { made.push(m); return m; };
  try {
    let body = keep(toManifold(shell));
    const sl = (o.sleeves || []).map((s) => ({ ...s, bottom: fp(s.bottom), axis: fv(s.axis), mark: s.mark ? fv(s.mark) : null }));
    const U = sl.length || (o.connectors || []).length || o.label ? keep(toManifold(under)) : null, fit = (m) => { const a = keep(toManifold(m)), b = keep(a.subtract(U)); return b; };
    const cuts = [], housings = [];
    for (const s of sl) {   // (each housing stops where it meets the teeth and the gum, with the gap: the arch under the guide is taken out of it)
      const at = (d) => [0, 1, 2].map((i) => s.bottom[i] + d * s.axis[i]), H = s.height ?? 5, B = s.body ?? 4.5, rim = s.rim ?? 7;
      // (it reaches down to the scan under it — a millimetre past, for the arch under the guide to trim — and no further: where
      // nothing under it was scanned, it would otherwise hang down into the cheek or the tongue)
      let down = 0.5; { const c = at(0), rH = rim / 2 + wall, ic = Math.round((c[0] - x0) / cell), jc = Math.round((c[1] - y0) / cell), k = Math.ceil(rH / cell);
        for (let j = Math.max(0, jc - k); j <= Math.min(ny - 1, jc + k); j++) for (let i = Math.max(0, ic - k); i <= Math.min(nx - 1, ic + k); i++) { if ((i - ic) ** 2 + (j - jc) ** 2 > k * k) continue; const z = hf.z[j * nx + i]; if (Number.isFinite(z)) down = Math.max(down, c[2] - z + 1); } }
      down = Math.min(14, down / Math.max(0.5, s.axis[2]));
      const house = rod(at(-down), at(B), rim / 2 + wall); housings.push(rod(at(-down), at(B + 0.5), rim / 2 + wall + 0.6)); const fitted = fit(house), joined = keep(body.add(fitted)); body = joined;
      cuts.push(rod(at(-0.05), at(H + 1), (s.hole ?? 5.8) / 2), rod(at(-30), at(0.1), (s.drill ?? 5) / 2), rod(at(B), at(B + 30), handle / 2));
      if (s.mark) {   // a groove across the housing's top, from the seat out towards the mark: 0.6 mm wide, 0.5 mm deep
        const m0 = s.mark, md = m0[0] * s.axis[0] + m0[1] * s.axis[1] + m0[2] * s.axis[2], mm = [m0[0] - md * s.axis[0], m0[1] - md * s.axis[1], m0[2] - md * s.axis[2]], ml = Math.hypot(...mm) || 1, u = mm.map((x) => x / ml);
        const top = at(B), A = [0, 1, 2].map((i) => top[i] + ((s.hole ?? 5.8) / 2 - 0.2) * u[i] - 0.5 * s.axis[i]), Bp = [0, 1, 2].map((i) => top[i] + (rim / 2 + wall + 0.5) * u[i] - 0.5 * s.axis[i]);
        cuts.push(rod(A, Bp, 0.3, 12));
      }
    }
    // the windows
    let wins = 0, dropped = 0;
    const H = housings.length ? keep(toManifold(N.mergeMeshes(housings))) : null;
    for (const wd of o.windows || []) {
      if (Array.isArray(wd)) {   // (older callers: a 3 mm hole over the highest point of the scan within 2.5 mm of [x, y])
        const [x, y] = fp([wd[0], wd[1], 0]); let best = -Infinity, bxy = null; const r = Math.ceil(2.5 / cell), ic = Math.round((x - x0) / cell), jc = Math.round((y - y0) / cell);
        for (let j = Math.max(0, jc - r); j <= Math.min(ny - 1, jc + r); j++) for (let i = Math.max(0, ic - r); i <= Math.min(nx - 1, ic + r); i++) { if ((i - ic) ** 2 + (j - jc) ** 2 > r * r) continue; const z = hf.z[j * nx + i]; if (z > best && mask[j * nx + i]) { best = z; bxy = [x0 + i * cell, y0 + j * cell]; } }
        if (!bxy || sl.some((s) => Math.hypot(s.bottom[0] - bxy[0], s.bottom[1] - bxy[1]) < (s.rim ?? 7) / 2 + wall + 2.5)) { dropped++; continue; }
        cuts.push(rod([bxy[0], bxy[1], sb.min[2] - 20], [bxy[0], bxy[1], sb.max[2] + 20], 1.5, 32)); wins++; continue;
      }
      const P = fp(wd.p), h = wd.h || 10, r = (wd.d || 5) / 2; let cyl = keep(toManifold(rod([P[0], P[1], P[2] - h / 2], [P[0], P[1], P[2] + h / 2], r, 48)));
      if (H) { const c2 = keep(cyl.subtract(H)); cyl = c2; }
      if (cyl.isEmpty()) { dropped++; continue; } const cut = keep(body.subtract(cyl)); body = cut; wins++;
    }
    const sleeveCuts = cuts.map((c) => keep(toManifold(c)));
    for (const m of sleeveCuts) { const cut = keep(body.subtract(m)); body = cut; }
    // the connectors: bars between parts that would otherwise be apart, kept off the teeth and the gum. A connector given as a
    // chain [{ a, b, r }, …] with apart: true is added only when its two ends lie on parts of the guide not yet joined (each end
    // goes with the part nearest it, within 3 mm). The sleeves' seats, channels and handle room are cut again after them.
    let nConn = 0;
    if ((o.connectors || []).length) {
      const parts0 = body.decompose(), pv = parts0.map((q) => { const m = fromManifold(q); return { P: m.positions, I: m.indices, bb: q.boundingBox() }; }); free(...parts0);
      const par = pv.map((_, i) => i), find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
      // (which part a point is in: the one whose surface it lies inside — a ray along +x crossing it an odd number of times — or,
      // for a point in the open, the part nearest it within 3 mm)
      const inside = (q, p) => insideMesh(q.P, q.I, p);
      const nearPart = (p) => { for (let i = 0; i < pv.length; i++) { const bb = pv[i].bb; if (p[0] >= bb.min[0] && p[0] <= bb.max[0] && p[1] >= bb.min[1] && p[1] <= bb.max[1] && p[2] >= bb.min[2] && p[2] <= bb.max[2] && inside(pv[i], p)) return i; }
        // (in the open: the part nearest it within 3 mm — unless another comes within 1.5 mm of that, when it is not known)
        const dd = pv.map((q) => { const bb = q.bb, dx = Math.max(bb.min[0] - p[0], 0, p[0] - bb.max[0]), dy = Math.max(bb.min[1] - p[1], 0, p[1] - bb.max[1]), dz = Math.max(bb.min[2] - p[2], 0, p[2] - bb.max[2]); if (dx * dx + dy * dy + dz * dz >= 16) return Infinity; let m = Infinity; const P = q.P; for (let k = 0; k < P.length; k += 3) { const d = (P[k] - p[0]) ** 2 + (P[k + 1] - p[1]) ** 2 + (P[k + 2] - p[2]) ** 2; if (d < m) m = d; } return Math.sqrt(m); });
        const order = dd.map((d, i) => [d, i]).sort((a, b) => a[0] - b[0]); if (!order.length || order[0][0] >= 3) return -1; return order.length > 1 && order[1][0] < order[0][0] + 1.5 ? -1 : order[0][1]; };
      for (const c of o.connectors) {
        const chain = Array.isArray(c.chain) ? c.chain : [c]; if (!chain.length) continue;
        if (c.apart) { const pa = nearPart(fp(chain[0].a)), pb = nearPart(fp(chain[chain.length - 1].b)); if (pa >= 0 && pb >= 0 && find(pa) === find(pb)) continue; if (pa >= 0 && pb >= 0) par[find(pa)] = find(pb); }
        for (const sg of chain) { const A = fp(sg.a), B = fp(sg.b); if (Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]) < 0.5) continue; const bar = fit(rod(A, B, sg.r || 2, 24)); const j = keep(body.add(bar)); body = j; }
        nConn++;
      }
      if (nConn) for (const m of sleeveCuts) { const cut = keep(body.subtract(m)); body = cut; }
    }
    // whatever is still apart (any piece of 3 mm³ or more: a contact area, a sleeve's housing) is joined to the largest by a bar
    // from the nearest points of the two: up from each, over the scan between them, and down to the other; the sleeves' cuts again
    let joined = 0;
    if (o.join ?? (o.connectors || []).length > 0) {
      const rr = Math.max(1.5, ...(o.connectors || []).flatMap((c) => (Array.isArray(c.chain) ? c.chain : [c]).map((g) => g.r || 0)));
      /** the highest the scan comes within r of the segment A–B (the frame's x and y) */
      const hiAlong = (A, B, r) => { let hi = -Infinity; const L = Math.hypot(B[0] - A[0], B[1] - A[1]), m = Math.max(2, Math.ceil(L / cell)), k = Math.ceil(r / cell);
        for (let st = 0; st <= m; st++) { const x = A[0] + ((B[0] - A[0]) * st) / m, y = A[1] + ((B[1] - A[1]) * st) / m, ic = Math.round((x - x0) / cell), jc = Math.round((y - y0) / cell);
          for (let j = Math.max(0, jc - k); j <= Math.min(ny - 1, jc + k); j++) for (let i = Math.max(0, ic - k); i <= Math.min(nx - 1, ic + k); i++) { if ((i - ic) ** 2 + (j - jc) ** 2 > k * k) continue; const z = hf.z[j * nx + i]; if (Number.isFinite(z) && z > hi) hi = z; } }
        return hi; };
      /** the nearest points of two meshes' vertices (a sample of each, then refined) → [A, B] */
      const nearest = (Pa, Pb) => { const step = (P, most) => 3 * Math.max(1, Math.ceil(P.length / 3 / most)); let best = Infinity, ia = 0, ib = 0;
        const sa = step(Pa, 1500), sb = step(Pb, 15000); for (let a = 0; a < Pa.length; a += sa) for (let b = 0; b < Pb.length; b += sb) { const d = (Pa[a] - Pb[b]) ** 2 + (Pa[a + 1] - Pb[b + 1]) ** 2 + (Pa[a + 2] - Pb[b + 2]) ** 2; if (d < best) { best = d; ia = a; ib = b; } }
        for (let r = 0; r < 2; r++) { best = Infinity; for (let b = 0; b < Pb.length; b += 3) { const d = (Pa[ia] - Pb[b]) ** 2 + (Pa[ia + 1] - Pb[b + 1]) ** 2 + (Pa[ia + 2] - Pb[b + 2]) ** 2; if (d < best) { best = d; ib = b; } }
          best = Infinity; for (let a = 0; a < Pa.length; a += 3) { const d = (Pa[a] - Pb[ib]) ** 2 + (Pa[a + 1] - Pb[ib + 1]) ** 2 + (Pa[a + 2] - Pb[ib + 2]) ** 2; if (d < best) { best = d; ia = a; } } }
        return [[Pa[ia], Pa[ia + 1], Pa[ia + 2]], [Pb[ib], Pb[ib + 1], Pb[ib + 2]]]; };
      for (let pass = 0; pass < 3; pass++) {
        const ps = body.decompose(); ps.sort((a, b) => b.volume() - a.volume()); const rest = ps.slice(1).filter((q) => q.volume() >= 3);
        if (!rest.length) { free(...ps); break; }
        const main = fromManifold(ps[0]);
        for (const q of rest) {
          const [A, B] = nearest(fromManifold(q).positions, main.positions), H = Math.max(hiAlong(A, B, rr + 0.5) + gap + rr + 0.3, A[2], B[2]);
          // (each upright bar stands a little into its piece — away from the other end — and starts 1.2 mm below its end point, so it
          // reaches into the piece whatever way its surface faces there; and a hair off the points themselves, so no edge of the bar
          // falls exactly on one of the piece's)
          const hx = B[0] - A[0], hy = B[1] - A[1], hl = Math.hypot(hx, hy), ux = hl > 0.05 ? hx / hl : 0.6, uy = hl > 0.05 ? hy / hl : 0.8;
          const Ai = [A[0] - 0.35 * ux + 0.0123, A[1] - 0.35 * uy - 0.0071], Bi = [B[0] + 0.35 * ux - 0.0089, B[1] + 0.35 * uy + 0.0117];
          const A0 = [Ai[0], Ai[1], A[2] - 1.2], B0 = [Bi[0], Bi[1], B[2] - 1.2], A2 = [Ai[0], Ai[1], H], B2 = [Bi[0], Bi[1], H];
          for (const [a, b] of [[A0, A2], [A2, B2], [B2, B0]]) { if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.5) continue; const j = keep(body.add(fit(rod(a, b, rr, 24)))); body = j; }
          joined++;
        }
        free(...ps);
        for (const m of sleeveCuts) { const cut = keep(body.subtract(m)); body = cut; }
      }
    }
    // the label: raised on the outside, letter by letter along it (so it follows the guide round the arch), each found by coming
    // in towards the arch from the cheek. All the letters stand at one height: from a little under the guide's top at `at` upwards,
    // the first where each is held by the guide (its back in the shell) and still stands out of it; a letter that is held nowhere
    // is left out rather than left loose.
    let labelMade = 0, labelOf = 0; const letters = [];
    const L = o.label;
    if (L && L.text && String(L.text).trim()) {
      const A = fp(L.at), out0 = fv(L.out || [0, -1, 0]), oh = Math.hypot(out0[0], out0[1]) || 1, o0 = [out0[0] / oh, out0[1] / oh], hgt = L.height || 3.5, raise = L.raise ?? 0.6, sink = Math.max(1, thick - 0.8);
      const at = (x, y) => { const i = Math.round((x - x0) / cell), j = Math.round((y - y0) / cell); return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i; };
      const zAt = (x, y) => { const k = at(x, y); return k >= 0 && mask[k] && Number.isFinite(outer.z[k]) ? outer.z[k] : -Infinity; };
      const inShell = (x, y, z) => { const k = at(x, y); return k >= 0 && !!mask[k] && z >= bot[k] && z <= outer.z[k]; };
      const held = (q) => !!q && q.f >= 0.25 && q.f <= 0.85;   // (its back in the shell, its face standing out of it)
      const chars = String(L.text).toUpperCase().split('').filter((ch) => LABEL_CHARS.includes(ch)), gl = chars.map((ch) => (ch === ' ' ? null : textSolid(ch, { height: hgt, depth: sink + raise })));
      for (const g of gl) if (g) keep(g); labelOf = gl.filter(Boolean).length;
      const gv = gl.map((g) => (g ? fromManifold(g).positions : null));   // (each letter's corners, as made: x along it, y up, z out of it)
      const wid = gl.map((g) => { if (!g) return hgt * 0.45; const bb = g.boundingBox(); return bb.max[0] - bb.min[0]; }), gapW = hgt * 0.12, total = wid.reduce((x, y) => x + y, 0) + gapW * (wid.length - 1);
      // (read from outside, upright in the mouth: the letters' up is the patient's up — towards the guide's top on a lower guide,
      // away from it on an upper one — and, looking in along −out, right is −out × up)
      const upS = fv([0, 0, 1])[2] >= 0 ? 1 : -1, right0 = [-upS * o0[1], upS * o0[0]];
      const mids = []; { let s1 = -total / 2; for (let k = 0; k < chars.length; k++) { mids.push(s1 + wid[k] / 2); s1 += wid[k] + gapW; } }
      /** the letters with their middles at height zc, slid `shift` mm along: each one's placing (or null) and how much of it lies in
       *  the guide's shell */
      const lay = (zc0, shift) => chars.map((_, k) => {
        const g = gl[k]; if (!g) return null; let first = null;
        for (const dz of [0, 0.5, 1, -0.5, 1.5]) {   // (a letter that the guide does not hold at the label's height may stand up to 1.5 mm higher)
          const zc = zc0 + dz, hitFrom = (px, py, ox, oy) => { for (let d = 18; d >= -8; d -= cell / 2) { const x = px + d * ox, y = py + d * oy; if (zAt(x, y) >= zc + hgt / 2) return [x, y]; } return null; };
          const mid = mids[k] + shift, cx = A[0] + mid * right0[0], cy = A[1] + mid * right0[1], h0 = hitFrom(cx, cy, o0[0], o0[1]); if (!h0) continue;
          // the outside's run here: from the hits a millimetre either side, square to it outwards
          const hA = hitFrom(cx - right0[0], cy - right0[1], o0[0], o0[1]) || h0, hB = hitFrom(cx + right0[0], cy + right0[1], o0[0], o0[1]) || h0;
          let tx = hB[0] - hA[0], ty = hB[1] - hA[1]; const tl = Math.hypot(tx, ty); if (tl < 1e-6) { tx = right0[0]; ty = right0[1]; } else { tx /= tl; ty /= tl; }
          let ox = ty, oy = -tx; if (ox * o0[0] + oy * o0[1] < 0) { ox = -ox; oy = -oy; }
          const M4 = new THREE.Matrix4().makeBasis(new THREE.Vector3(-upS * oy, upS * ox, 0), new THREE.Vector3(0, 0, upS), new THREE.Vector3(ox, oy, 0)).setPosition(h0[0] - sink * ox, h0[1] - sink * oy, zc), e = M4.elements, P = gv[k];
          let n = 0, inn = 0; for (let i = 0; i < P.length; i += 3) { const x = P[i], y = P[i + 1], z = P[i + 2]; n++; if (inShell(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14])) inn++; }
          const q = { M4, f: n ? inn / n : 0, dz }; if (held(q)) return q; if (!first) first = q;
        }
        return first;
      });
      // where it goes: the height (from where it was asked for, upwards) and the slide along it (up to 15 mm) that hold the most
      // letters — the nearest to where it was asked for of those
      let best = null;
      for (let up = 0; up <= hgt + 1.5 + 1e-9; up += 0.5) for (const sh of [0, ...Array.from({ length: 30 }, (_, i) => (i % 2 ? -1 : 1) * Math.ceil((i + 1) / 2))]) {
        const got = lay(A[2] - hgt * 0.5 - 0.6 + up, sh), n = got.filter(held).length, cost = Math.abs(sh) + 2 * up + got.reduce((c, q) => c + (q ? 3 * Math.abs(q.dz) : 0), 0);
        if (!best || n > best.n || (n === best.n && cost < best.cost)) best = { n, got, cost };
        if (best.n === labelOf && best.cost <= cost) break;
      }
      for (let k = 0; k < chars.length; k++) { const q = best && best.got[k]; if (!held(q)) continue; const placed = keep(gl[k].transform(mat4(q.M4))), clear = keep(placed.subtract(U));
        const bits = clear.decompose(); for (const b of bits) { if (b.volume() >= 0.3) { const j = keep(body.add(b)); body = j; } } free(...bits); labelMade++;
        letters.push(wp(new THREE.Vector3(0, 0, (sink + raise) / 2).applyMatrix4(q.M4).toArray()).map((x) => +x.toFixed(3))); }
    }
    // (a closed hollow left inside it, where two solids met, comes apart as a shell of its own with no volume or less: it is no piece,
    // and keeping the largest piece fills it in)
    const parts = body.decompose(); let big = parts[0]; for (const p2 of parts) if (p2.volume() > big.volume()) big = p2; const solidParts = parts.filter((q) => q.volume() > 1e-3);
    // (each sleeve's housing should be on the piece kept: a point in its wall, half way up its body, inside it)
    const bm = fromManifold(big), inBig = (p) => insideMesh(bm.positions, bm.indices, p);
    // (a housing may be carved by the teeth beside a narrow gap: it is there if any of its wall is — 12 ways round, every millimetre up)
    const lost = sl.map((s, k) => { const ax = s.axis, r0 = Math.abs(ax[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], c1 = [ax[1] * r0[2] - ax[2] * r0[1], ax[2] * r0[0] - ax[0] * r0[2], ax[0] * r0[1] - ax[1] * r0[0]], l1 = Math.hypot(...c1) || 1, e1 = c1.map((x) => x / l1), e2 = [ax[1] * e1[2] - ax[2] * e1[1], ax[2] * e1[0] - ax[0] * e1[2], ax[0] * e1[1] - ax[1] * e1[0]], rw = (s.rim ?? 7) / 2 + wall / 2, B = s.body ?? 4.5;
      for (let z = 0.5; z <= B - 0.25; z += 1) for (let m = 0; m < 12; m++) { const th = (m * Math.PI) / 6; if (inBig([0, 1, 2].map((i) => s.bottom[i] + z * ax[i] + rw * (Math.cos(th) * e1[i] + Math.sin(th) * e2[i])))) return -1; }
      return k; }).filter((k) => k >= 0);
    const sm = keep(big.simplify(1e-3)), mesh = N.stlReady(back(fromManifold(sm))), info = { volume: big.volume(), pieces: solidParts.length, loose: +solidParts.filter((q) => q !== big).reduce((v, q) => v + q.volume(), 0).toFixed(1), apart: solidParts.filter((q) => q !== big && q.volume() >= 3).length, lostSleeves: lost, windows: wins, droppedWindows: dropped, label: labelMade, labelOf, letters, connectors: nConn, joined }; free(...parts);
    return { mesh, info };
  } finally { free(...made); }
}

// ───────────────────────────── hollowing ─────────────────────────────
function edt1d(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -1e20; z[1] = 1e20;
  for (let q = 1; q < n; q++) { let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); } k++; v[k] = q; z[k] = s; z[k + 1] = 1e20; }
  k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p]; }
}
/**
 * Voxel distance field of a solid: for every voxel centre inside the solid, the distance (mm) to its surface; 0 outside.
 *   o.cell (0.4)   o.openBelow: number — treat everything under this z as solid (so a cavity can run out through the base)
 * → { nx, ny, nz, x0, y0, z0, cell, d: Float32Array }   voxel (i,j,k) centre = (x0+(i+.5)cell, y0+(j+.5)cell, z0+(k+.5)cell)
 */
export function distanceField(man, o = {}) {
  const cell = o.cell || 0.4, bb = man.boundingBox(), pad = 2, open = o.openBelow !== undefined, ext = open ? Math.ceil(((o.extra ?? 4)) / cell) : pad;
  const x0 = bb.min[0] - pad * cell, y0 = bb.min[1] - pad * cell, z0 = bb.min[2] - ext * cell;
  const nx = Math.ceil((bb.max[0] - x0) / cell) + pad, ny = Math.ceil((bb.max[1] - y0) / cell) + pad, nz = Math.ceil((bb.max[2] - z0) / cell) + pad;
  const BIG = 1e12, d = new Float32Array(nx * ny * nz), xs = [];
  let firstSolid = -1;
  for (let k = 0; k < nz; k++) {
    const z = z0 + (k + 0.5) * cell; if (z < bb.min[2] || z > bb.max[2]) continue;
    const cs = man.slice(z), polys = cs.toPolygons(); cs.delete(); if (!polys.length) continue; if (firstSolid < 0) firstSolid = k;
    for (let j = 0; j < ny; j++) {
      const y = y0 + (j + 0.5) * cell; xs.length = 0;
      for (const p of polys) for (let a = 0, n = p.length; a < n; a++) { const A = p[a], B = p[(a + 1) % n]; if ((A[1] <= y) !== (B[1] <= y)) xs.push(A[0] + (y - A[1]) / (B[1] - A[1]) * (B[0] - A[0])); }
      if (xs.length < 2) continue; xs.sort((p, q) => p - q);
      for (let s = 0; s + 1 < xs.length; s += 2) { const i0 = Math.max(0, Math.ceil((xs[s] - x0) / cell - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[s + 1] - x0) / cell - 0.5)); const row = (k * ny + j) * nx; for (let i = i0; i <= i1; i++) d[row + i] = BIG; }
    }
  }
  if (open && firstSolid > 0) for (let k = 0; k < firstSolid; k++) d.copyWithin(k * nx * ny, firstSolid * nx * ny, (firstSolid + 1) * nx * ny);
  const L = Math.max(nx, ny, nz), f = new Float64Array(L), g = new Float64Array(L), v = new Int32Array(L), z = new Float64Array(L + 1);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) { const r = (k * ny + j) * nx; for (let i = 0; i < nx; i++) f[i] = d[r + i]; edt1d(f, nx, g, v, z); for (let i = 0; i < nx; i++) d[r + i] = g[i]; }
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const r = k * ny * nx + i; for (let j = 0; j < ny; j++) f[j] = d[r + j * nx]; edt1d(f, ny, g, v, z); for (let j = 0; j < ny; j++) d[r + j * nx] = g[j]; }
  const sxy = nx * ny;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const r = j * nx + i; for (let k = 0; k < nz; k++) f[k] = d[r + k * sxy]; edt1d(f, nz, g, v, z); for (let k = 0; k < nz; k++) d[r + k * sxy] = g[k]; }
  for (let q = 0; q < d.length; q++) d[q] = Math.sqrt(Math.min(d[q], 1e8)) * cell;
  return { nx, ny, nz, x0, y0, z0, cell, d };
}
/** Trilinear sample of a distanceField at a point (0 outside the grid). */
export function sampleDistance(F, x, y, z) {
  const fx = (x - F.x0) / F.cell - 0.5, fy = (y - F.y0) / F.cell - 0.5, fz = (z - F.z0) / F.cell - 0.5;
  let i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
  if (i < 0 || j < 0 || i >= F.nx - 1 || j >= F.ny - 1 || k >= F.nz - 1) return 0;
  let tz = fz - k; if (k < 0) { k = 0; tz = 0; }
  const tx = fx - i, ty = fy - j, sxy = F.nx * F.ny, b = k * sxy + j * F.nx + i, d = F.d;
  const c00 = d[b] + (d[b + 1] - d[b]) * tx, c10 = d[b + F.nx] + (d[b + F.nx + 1] - d[b + F.nx]) * tx, c01 = d[b + sxy] + (d[b + sxy + 1] - d[b + sxy]) * tx, c11 = d[b + sxy + F.nx] + (d[b + sxy + F.nx + 1] - d[b + sxy + F.nx]) * tx;
  const c0 = c00 + (c10 - c00) * ty, c1 = c01 + (c11 - c01) * ty; return c0 + (c1 - c0) * tz;
}
/**
 * Hollow a solid, leaving walls about `wall` mm thick (±one voxel).
 *   o.wall (2.5)   o.cell (0.4)   o.openBelow: z of the flat base → the cavity opens out through the base (no floor)
 *   without openBelow the cavity is sealed inside (add drain holes yourself).
 * Only one connected cavity is made (with openBelow: every pocket that reaches the base); isolated pockets are left solid.
 * → { solid: Manifold (new; the input is not deleted), cavityVolume, field }
 */
export function hollow(man, o = {}) {
  const w = need(), wall = o.wall ?? 2.5, cell = o.cell || 0.4, open = o.openBelow !== undefined;
  const F = distanceField(man, { cell, openBelow: o.openBelow, extra: 3 });
  let deepest = 0; for (let q = 0; q < F.d.length; q++) if (F.d[q] > deepest) deepest = F.d[q];
  if (deepest < wall + cell) return { solid: man.translate(0, 0, 0), cavityVolume: 0, field: F, note: 'Too thin to hollow at this wall thickness.' };
  const bb = man.boundingBox(), lo = open ? o.openBelow - 2.4 : bb.min[2];
  let cav = w.Manifold.levelSet((p) => sampleDistance(F, p[0], p[1], p[2]) - wall, { min: [bb.min[0], bb.min[1], lo], max: bb.max }, o.edge || Math.max(0.6, cell * 1.5), 0);
  { // one cavity only: pockets that do not join it would be sealed bubbles of trapped resin
    const parts = cav.decompose();
    if (parts.length > 1) {
      let keep = open ? parts.filter((q) => q.boundingBox().min[2] < o.openBelow - 0.05) : [];
      if (!keep.length) { let big = parts[0]; for (const q of parts) if (q.volume() > big.volume()) big = q; keep = [big]; }
      const merged = keep.length === 1 ? keep[0].translate(0, 0, 0) : w.Manifold.compose(keep); free(cav); cav = merged;
    }
    free(...parts);
  }
  const cavityVolume = cav.volume(), solid = man.subtract(cav); free(cav);
  return { solid, cavityVolume, field: F };
}

// ───────────────────────────── text ─────────────────────────────
const FONT = new Font({"glyphs":{"A":{"ha":1069,"x_min":0,"x_max":966.671875,"o":"m 966 0 l 747 0 l 679 208 l 286 208 l 218 0 l 0 0 l 361 1013 l 600 1013 l 966 0 m 623 376 l 480 810 l 340 376 l 623 376 "},"B":{"ha":938,"x_min":0,"x_max":835,"o":"m 674 547 q 791 450 747 518 q 835 304 835 383 q 718 75 835 158 q 461 0 612 0 l 0 0 l 0 1013 l 477 1013 q 697 951 609 1013 q 797 754 797 880 q 765 630 797 686 q 674 547 734 575 m 438 621 q 538 646 495 621 q 590 730 590 676 q 537 814 590 785 q 436 838 494 838 l 199 838 l 199 621 l 438 621 m 445 182 q 561 211 513 182 q 618 311 618 247 q 565 410 618 375 q 444 446 512 446 l 199 446 l 199 182 l 445 182 "},"C":{"ha":1043,"x_min":0,"x_max":970.828125,"o":"m 970 345 q 802 70 933 169 q 490 -29 672 -29 q 130 130 268 -29 q 0 506 0 281 q 134 885 0 737 q 502 1040 275 1040 q 802 939 668 1040 q 965 679 936 838 l 745 679 q 649 809 716 761 q 495 857 582 857 q 283 747 361 857 q 214 508 214 648 q 282 267 214 367 q 493 154 359 154 q 651 204 584 154 q 752 345 718 255 l 970 345 "},"D":{"ha":968,"x_min":0,"x_max":864,"o":"m 400 1013 q 736 874 608 1013 q 864 523 864 735 q 717 146 864 293 q 340 0 570 0 l 0 0 l 0 1013 l 400 1013 m 398 837 l 206 837 l 206 182 l 372 182 q 584 276 507 182 q 657 504 657 365 q 594 727 657 632 q 398 837 522 837 "},"E":{"ha":824,"x_min":0,"x_max":761.109375,"o":"m 761 0 l 0 0 l 0 1013 l 734 1013 l 734 837 l 206 837 l 206 621 l 690 621 l 690 446 l 206 446 l 206 186 l 761 186 l 761 0 "},"F":{"ha":778,"x_min":0,"x_max":706.953125,"o":"m 706 837 l 206 837 l 206 606 l 645 606 l 645 431 l 206 431 l 206 0 l 0 0 l 0 1013 l 706 1013 l 706 837 "},"G":{"ha":1057,"x_min":0,"x_max":971,"o":"m 971 -1 l 829 -1 l 805 118 q 479 -29 670 -29 q 126 133 261 -29 q 0 509 0 286 q 130 884 0 737 q 493 1040 268 1040 q 790 948 659 1040 q 961 698 920 857 l 736 698 q 643 813 709 769 q 500 857 578 857 q 285 746 364 857 q 213 504 213 644 q 285 263 213 361 q 505 154 365 154 q 667 217 598 154 q 761 374 736 280 l 548 374 l 548 548 l 971 548 l 971 -1 "},"H":{"ha":953,"x_min":0,"x_max":838,"o":"m 838 0 l 628 0 l 628 450 l 210 450 l 210 0 l 0 0 l 0 1013 l 210 1013 l 210 635 l 628 635 l 628 1013 l 838 1013 l 838 0 "},"I":{"ha":365,"x_min":41,"x_max":249,"o":"m 249 0 l 41 0 l 41 1013 l 249 1013 l 249 0 "},"J":{"ha":760,"x_min":0,"x_max":649,"o":"m 649 294 q 573 48 649 125 q 327 -29 497 -29 q 61 82 136 -29 q 0 375 0 173 l 200 375 l 199 309 q 219 194 199 230 q 321 145 249 145 q 418 193 390 145 q 441 307 441 232 l 441 1013 l 649 1013 l 649 294 "},"K":{"ha":996,"x_min":0,"x_max":900,"o":"m 900 0 l 647 0 l 316 462 l 208 355 l 208 0 l 0 0 l 0 1013 l 208 1013 l 208 595 l 604 1013 l 863 1013 l 461 603 l 900 0 "},"L":{"ha":763,"x_min":0,"x_max":704.171875,"o":"m 704 0 l 0 0 l 0 1013 l 208 1013 l 208 186 l 704 186 l 704 0 "},"M":{"ha":1135,"x_min":0,"x_max":1019,"o":"m 1019 0 l 823 0 l 823 819 l 618 0 l 402 0 l 194 818 l 194 0 l 0 0 l 0 1013 l 309 1012 l 510 241 l 707 1013 l 1019 1013 l 1019 0 "},"N":{"ha":949,"x_min":0,"x_max":833,"o":"m 833 0 l 617 0 l 206 695 l 206 0 l 0 0 l 0 1013 l 216 1013 l 629 315 l 629 1013 l 833 1013 l 833 0 "},"O":{"ha":1094,"x_min":0,"x_max":994,"o":"m 497 -29 q 133 127 272 -29 q 0 505 0 277 q 131 883 0 733 q 497 1040 270 1040 q 860 883 721 1040 q 994 505 994 733 q 862 127 994 277 q 497 -29 723 -29 m 497 154 q 710 266 631 154 q 780 506 780 365 q 710 745 780 647 q 497 857 631 857 q 283 747 361 857 q 213 506 213 647 q 282 266 213 365 q 497 154 361 154 "},"P":{"ha":838,"x_min":0,"x_max":771,"o":"m 208 361 l 208 0 l 0 0 l 0 1013 l 450 1013 q 682 919 593 1013 q 771 682 771 826 q 687 452 771 544 q 466 361 604 361 l 208 361 m 421 837 l 208 837 l 208 544 l 410 544 q 525 579 480 544 q 571 683 571 615 q 527 792 571 747 q 421 837 484 837 "},"Q":{"ha":1096,"x_min":0,"x_max":995.59375,"o":"m 995 49 l 885 -70 l 762 42 q 641 -12 709 4 q 497 -29 572 -29 q 135 123 271 -29 q 0 504 0 276 q 131 881 0 731 q 497 1040 270 1040 q 859 883 719 1040 q 994 506 994 731 q 966 321 994 413 q 884 152 938 229 l 995 49 m 730 299 q 767 395 755 344 q 779 504 779 446 q 713 743 779 644 q 505 857 638 857 q 284 745 366 857 q 210 501 210 644 q 279 265 210 361 q 492 157 357 157 q 615 181 557 157 l 508 287 l 620 405 l 730 299 "},"R":{"ha":947,"x_min":0,"x_max":836.109375,"o":"m 836 0 l 608 0 q 588 53 596 20 q 581 144 581 86 q 581 179 581 162 q 581 215 581 197 q 553 345 581 306 q 428 393 518 393 l 208 393 l 208 0 l 0 0 l 0 1013 l 491 1013 q 720 944 630 1013 q 819 734 819 869 q 778 584 819 654 q 664 485 738 513 q 757 415 727 463 q 794 231 794 358 l 794 170 q 800 84 794 116 q 836 31 806 51 l 836 0 m 462 838 l 208 838 l 208 572 l 452 572 q 562 604 517 572 q 612 704 612 640 q 568 801 612 765 q 462 838 525 838 "},"S":{"ha":915,"x_min":0,"x_max":826,"o":"m 826 306 q 701 55 826 148 q 423 -29 587 -29 q 138 60 255 -29 q 0 318 13 154 l 208 318 q 288 192 216 238 q 437 152 352 152 q 559 181 506 152 q 623 282 623 217 q 466 411 623 372 q 176 487 197 478 q 18 719 18 557 q 136 958 18 869 q 399 1040 244 1040 q 670 956 561 1040 q 791 713 791 864 l 591 713 q 526 826 583 786 q 393 866 469 866 q 277 838 326 866 q 218 742 218 804 q 374 617 218 655 q 667 542 646 552 q 826 306 826 471 "},"T":{"ha":894,"x_min":0,"x_max":809,"o":"m 809 831 l 509 831 l 509 0 l 299 0 l 299 831 l 0 831 l 0 1013 l 809 1013 l 809 831 "},"U":{"ha":926,"x_min":0,"x_max":813,"o":"m 813 362 q 697 79 813 187 q 405 -29 582 -29 q 114 78 229 -29 q 0 362 0 186 l 0 1013 l 210 1013 l 210 387 q 260 226 210 291 q 408 154 315 154 q 554 226 500 154 q 603 387 603 291 l 603 1013 l 813 1013 l 813 362 "},"V":{"ha":997,"x_min":0,"x_max":895.828125,"o":"m 895 1013 l 550 0 l 347 0 l 0 1013 l 231 1013 l 447 256 l 666 1013 l 895 1013 "},"W":{"ha":1399,"x_min":0,"x_max":1291.671875,"o":"m 1291 1013 l 1002 0 l 802 0 l 645 777 l 490 0 l 288 0 l 0 1013 l 215 1013 l 388 298 l 534 1012 l 757 1013 l 904 299 l 1076 1013 l 1291 1013 "},"X":{"ha":999,"x_min":0,"x_max":894.453125,"o":"m 894 0 l 654 0 l 445 351 l 238 0 l 0 0 l 316 516 l 0 1013 l 238 1013 l 445 659 l 652 1013 l 894 1013 l 577 519 l 894 0 "},"Y":{"ha":931,"x_min":0,"x_max":836,"o":"m 836 1013 l 532 376 l 532 0 l 322 0 l 322 376 l 0 1013 l 208 1013 l 427 576 l 626 1013 l 836 1013 "},"Z":{"ha":906,"x_min":0,"x_max":804.171875,"o":"m 804 836 l 251 182 l 793 182 l 793 0 l 0 0 l 0 176 l 551 830 l 11 830 l 11 1013 l 804 1013 l 804 836 "},"0":{"ha":828,"x_min":51,"x_max":779,"o":"m 415 -26 q 142 129 242 -26 q 51 476 51 271 q 141 825 51 683 q 415 984 242 984 q 687 825 585 984 q 779 476 779 682 q 688 131 779 271 q 415 -26 587 -26 m 415 137 q 529 242 485 137 q 568 477 568 338 q 530 713 568 619 q 415 821 488 821 q 303 718 344 821 q 262 477 262 616 q 301 237 262 337 q 415 137 341 137 "},"1":{"ha":828,"x_min":197.609375,"x_max":628,"o":"m 628 0 l 434 0 l 434 674 l 197 674 l 197 810 q 373 837 318 810 q 468 984 450 876 l 628 984 l 628 0 "},"2":{"ha":828,"x_min":64,"x_max":764,"o":"m 764 685 q 675 452 764 541 q 484 325 637 415 q 307 168 357 250 l 754 168 l 754 0 l 64 0 q 193 301 64 175 q 433 480 202 311 q 564 673 564 576 q 519 780 564 737 q 416 824 475 824 q 318 780 358 824 q 262 633 270 730 l 80 633 q 184 903 80 807 q 415 988 276 988 q 654 907 552 988 q 764 685 764 819 "},"3":{"ha":828,"x_min":61,"x_max":767,"o":"m 767 290 q 653 51 767 143 q 402 -32 548 -32 q 168 48 262 -32 q 61 300 61 140 l 250 300 q 298 173 250 219 q 405 132 343 132 q 514 169 471 132 q 563 282 563 211 q 491 405 563 369 q 343 432 439 432 l 343 568 q 472 592 425 568 q 534 701 534 626 q 493 793 534 758 q 398 829 453 829 q 306 789 344 829 q 268 669 268 749 l 80 669 q 182 909 80 823 q 410 986 274 986 q 633 916 540 986 q 735 719 735 840 q 703 608 735 656 q 615 522 672 561 q 727 427 687 486 q 767 290 767 369 "},"4":{"ha":828,"x_min":53,"x_max":775.21875,"o":"m 775 213 l 660 213 l 660 0 l 470 0 l 470 213 l 53 213 l 53 384 l 416 958 l 660 958 l 660 370 l 775 370 l 775 213 m 474 364 l 474 786 l 204 363 l 474 364 "},"5":{"ha":828,"x_min":59,"x_max":767,"o":"m 767 319 q 644 59 767 158 q 382 -29 533 -29 q 158 43 247 -29 q 59 264 59 123 l 252 264 q 295 165 252 201 q 400 129 339 129 q 512 172 466 129 q 564 308 564 220 q 514 437 564 387 q 398 488 464 488 q 329 472 361 488 q 271 420 297 456 l 93 428 l 157 958 l 722 958 l 722 790 l 295 790 l 271 593 q 348 635 306 621 q 431 649 389 649 q 663 551 560 649 q 767 319 767 453 "},"6":{"ha":828,"x_min":57,"x_max":771,"o":"m 744 734 l 544 734 q 500 802 533 776 q 425 828 466 828 q 315 769 359 828 q 264 571 264 701 q 451 638 343 638 q 691 537 602 638 q 771 315 771 449 q 683 79 771 176 q 420 -29 586 -29 q 134 123 227 -29 q 57 455 57 250 q 184 865 57 721 q 452 988 293 988 q 657 916 570 988 q 744 734 744 845 m 426 128 q 538 178 498 128 q 578 300 578 229 q 538 422 578 372 q 415 479 493 479 q 303 430 342 479 q 264 313 264 381 q 308 184 264 240 q 426 128 352 128 "},"7":{"ha":828,"x_min":65.28125,"x_max":762.5,"o":"m 762 808 q 521 435 604 626 q 409 0 438 244 l 205 0 q 313 422 227 234 q 548 789 387 583 l 65 789 l 65 958 l 762 958 l 762 808 "},"8":{"ha":828,"x_min":57,"x_max":770,"o":"m 625 516 q 733 416 697 477 q 770 284 770 355 q 675 69 770 161 q 415 -29 574 -29 q 145 65 244 -29 q 57 273 57 150 q 93 413 57 350 q 204 516 130 477 q 112 609 142 556 q 83 718 83 662 q 177 905 83 824 q 414 986 272 986 q 650 904 555 986 q 745 715 745 822 q 716 608 745 658 q 625 516 688 558 m 414 590 q 516 624 479 590 q 553 706 553 659 q 516 791 553 755 q 414 828 480 828 q 311 792 348 828 q 275 706 275 757 q 310 624 275 658 q 414 590 345 590 m 413 135 q 527 179 487 135 q 564 279 564 218 q 525 386 564 341 q 411 436 482 436 q 298 387 341 436 q 261 282 261 344 q 300 178 261 222 q 413 135 340 135 "},"9":{"ha":828,"x_min":58,"x_max":769,"o":"m 769 492 q 646 90 769 232 q 384 -33 539 -33 q 187 35 271 -33 q 83 224 98 107 l 282 224 q 323 154 286 182 q 404 127 359 127 q 513 182 471 127 q 563 384 563 248 q 475 335 532 355 q 372 315 418 315 q 137 416 224 315 q 58 642 58 507 q 144 877 58 781 q 407 984 239 984 q 694 827 602 984 q 769 492 769 699 m 416 476 q 525 521 488 476 q 563 632 563 566 q 521 764 563 709 q 403 826 474 826 q 297 773 337 826 q 258 649 258 720 q 295 530 258 577 q 416 476 339 476 "},"-":{"ha":525,"x_min":27.78125,"x_max":413.890625,"o":"m 413 279 l 27 279 l 27 468 l 413 468 l 413 279 "},".":{"ha":303,"x_min":0,"x_max":206,"o":"m 206 0 l 0 0 l 0 207 l 206 207 l 206 0 "},"/":{"ha":828,"x_min":196.109375,"x_max":632.5625,"o":"m 632 1040 l 289 -128 l 196 -128 l 538 1040 l 632 1040 "},"#":{"ha":1117,"x_min":0,"x_max":1019.453125,"o":"m 1019 722 l 969 582 l 776 581 l 717 417 l 919 417 l 868 279 l 668 278 l 566 -6 l 413 -5 l 516 279 l 348 279 l 247 -6 l 94 -6 l 196 278 l 0 279 l 49 417 l 245 417 l 304 581 l 98 582 l 150 722 l 354 721 l 455 1006 l 606 1006 l 507 721 l 673 722 l 776 1006 l 927 1006 l 826 721 l 1019 722 m 627 581 l 454 581 l 394 417 l 567 417 l 627 581 "},"+":{"ha":828,"x_min":43,"x_max":784,"o":"m 784 353 l 483 353 l 483 0 l 343 0 l 343 353 l 43 353 l 43 489 l 343 489 l 343 840 l 483 840 l 483 489 l 784 489 l 784 353 "}," ":{"ha":375,"x_min":0,"x_max":0,"o":""}},"familyName":"Helvetiker","ascender":1216,"descender":-334,"underlinePosition":-100,"underlineThickness":50,"boundingBox":{"yMin":-333,"xMin":-162,"yMax":1216,"xMax":1681},"resolution":1000,"original_font_information":{"format":0},"cssFontWeight":"bold","cssFontStyle":"normal","lineHeight":1549});
/** Characters the label font has. */
export const LABEL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-./#+ ';
/**
 * Raised lettering as a solid: capitals `height` mm tall, `depth` mm thick, lying in the XY plane (reads correctly when
 * viewed from +Z), centred on the origin, from z = 0 to z = depth. → Manifold (or null for empty text)
 */
export function textSolid(text, o = {}) {
  const w = need(), height = o.height || 4, depth = o.depth || 0.6, clean = String(text).toUpperCase().split('').filter((c) => LABEL_CHARS.includes(c)).join('');
  if (!clean.trim()) return null;
  const size = height / 1.013, contours = [];
  for (const sh of FONT.generateShapes(clean, size)) { const pts = sh.extractPoints(6); contours.push(pts.shape.map((p) => [p.x, p.y])); for (const h of pts.holes) contours.push(h.map((p) => [p.x, p.y])); }
  for (const c of contours) { const a = c[0], b = c[c.length - 1]; if (c.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) c.pop(); }
  let cs = new w.CrossSection(contours, 'EvenOdd'); const r = cs.bounds(), t = cs.translate([-(r.min[0] + r.max[0]) / 2, -(r.min[1] + r.max[1]) / 2]); cs.delete(); cs = t;
  const man = cs.extrude(depth); cs.delete();
  return man;
}
