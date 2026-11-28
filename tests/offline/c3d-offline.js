// Chrome Card's 3D view in the single-file suite, opened from an empty folder holding only that file, with the network cut off
// (audit F02, F09, F13). Synthetic designs and casts only: the cast is the model the 3D view builds from the 2D design, and the
// "wrong" casts are made from it here (the same number of points, another shape; the same shape, its points renumbered).
//   NODE_PATH=… node tests/offline/c3d-offline.js /path/to/Notile-Suite.html
const { chromium, webkit } = require('playwright');   // BROWSER=webkit: the same run in WebKit (Safari's engine)
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const seen = [];   // the browser actions this run observed, for the report
const did = (s) => seen.push(s);
function unzip(buf) {   // stored and deflated entries (all the 3D view writes)
  const out = {}; let p = 0;
  while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const how = buf.readUInt16LE(p + 8), csz = buf.readUInt32LE(p + 18), nl = buf.readUInt16LE(p + 26), xl = buf.readUInt16LE(p + 28), name = buf.slice(p + 30, p + 30 + nl).toString('utf8'), d0 = p + 30 + nl + xl, raw = buf.slice(d0, d0 + csz);
    out[name] = how === 8 ? zlib.inflateRawSync(raw) : raw; p = d0 + csz;
  }
  return out;
}
function glb(buf) {   // → { json, bin }
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB'); let p = 12, json = null, bin = null;
  while (p < buf.length) { const len = buf.readUInt32LE(p), type = buf.readUInt32LE(p + 4), d = buf.slice(p + 8, p + 8 + len); if (type === 0x4e4f534a) json = JSON.parse(d.toString('utf8')); else if (type === 0x004e4942) bin = d; p += 8 + len; }
  return { json, bin };
}
function readPly(buf) {   // binary little-endian PLY with float x y z (+ anything else per vertex) and uchar/int faces
  const head = buf.slice(0, Math.min(buf.length, 4096)).toString('latin1'), end = head.indexOf('end_header\n') + 11, H = head.slice(0, end);
  const nv = +/element vertex (\d+)/.exec(H)[1], nf = +/element face (\d+)/.exec(H)[1], vprops = [...H.split('element vertex')[1].split('element face')[0].matchAll(/property (\w+) (\w+)/g)].map((m) => [m[1], m[2]]);
  const SZ = { float: 4, float32: 4, uchar: 1, uint8: 1, int: 4, uint: 4, int32: 4, uint32: 4, double: 8, short: 2, ushort: 2 }, stride = vprops.reduce((s, [t]) => s + SZ[t], 0);
  const P = new Float32Array(nv * 3); for (let i = 0; i < nv; i++) { const o = end + i * stride; P[3 * i] = buf.readFloatLE(o); P[3 * i + 1] = buf.readFloatLE(o + 4); P[3 * i + 2] = buf.readFloatLE(o + 8); }
  const flist = /property list (\w+) (\w+) vertex_ind/.exec(H), cs = SZ[flist[1]], is = SZ[flist[2]], F = new Uint32Array(nf * 3); let o = end + nv * stride;
  for (let i = 0; i < nf; i++) { const n = cs === 1 ? buf[o] : buf.readUInt32LE(o); o += cs; for (let k = 0; k < 3; k++) { F[3 * i + k] = is === 4 ? buf.readUInt32LE(o) : buf.readUInt16LE(o); o += is; } o += (n - 3) * is; }
  return { P, F };
}
function stl(P, F) { const b = Buffer.alloc(84 + 50 * (F.length / 3)); b.writeUInt32LE(F.length / 3, 80); for (let t = 0; t < F.length / 3; t++) { const o = 84 + 50 * t; for (let k = 0; k < 3; k++) { const v = F[3 * t + k]; for (let a = 0; a < 3; a++) b.writeFloatLE(P[3 * v + a], o + 12 + 12 * k + 4 * a); } } return b; }
function ply(P, F) { const h = Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${P.length / 3}\nproperty float x\nproperty float y\nproperty float z\nelement face ${F.length / 3}\nproperty list uchar int vertex_indices\nend_header\n`, 'latin1'), v = Buffer.from(P.buffer, P.byteOffset, P.byteLength), f = Buffer.alloc(13 * F.length / 3);
  for (let t = 0; t < F.length / 3; t++) { f[13 * t] = 3; for (let k = 0; k < 3; k++) f.writeInt32LE(F[3 * t + k], 13 * t + 1 + 4 * k); } return Buffer.concat([h, v, f]); }

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notile-offline-')), file = path.join(dir, 'Notile-Suite.html'), work = fs.mkdtempSync(path.join(os.tmpdir(), 'c3d-work-'));
  fs.copyFileSync(process.argv[2], file);
  ok(fs.readdirSync(dir).join() === 'Notile-Suite.html', `run from a folder holding only the single file (${dir})`);
  const b = process.env.BROWSER === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true }); const net = [];
  await ctx.route(/^(https?|wss?):/, (r) => { net.push(r.request().url()); r.abort(); });
  // (Playwright's WebKit cannot open file:// pages while set offline; there every network request is still caught and refused above)
  if (process.env.BROWSER !== 'webkit') await ctx.setOffline(true);
  const p = await ctx.newPage(); const errs = [], missing = []; p.on('requestfailed', (r) => { if (/^file:/.test(r.url())) missing.push(r.url().replace(/^file:\/\/.*?\/notile-offline-[^/]+\//, '…/')); }); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + file); did('opened the single file from file:// with the network off');
  const appFrame = async () => (await p.$('#frames iframe:not([hidden])')).contentFrame();
  await p.evaluate(() => { location.hash = 'chrome-card'; }); await p.waitForTimeout(2500); let cc = await appFrame();
  await cc.waitForSelector('#blankBtn', { timeout: 30000 }); did('opened Chrome Card from the launcher');
  // a 2D design: two replaced teeth, two cast clasps with rests, a reciprocal plate (mesial, 70 % wide, 4 mm high), cobalt-chromium
  await cc.click('#blankBtn'); await p.waitForTimeout(200);
  const s0 = JSON.parse(await cc.evaluate(() => localStorage.getItem('chromecard-v1')));
  const u = s0.arches.upper; u.teeth.R6.st = 'r'; u.teeth.L6.st = 'r'; for (const K of ['R5', 'L5']) { u.teeth[K].rest.d = true; u.teeth[K].clasp = { type: 'circ', o: 'd', mat: 'cast' }; } u.teeth.L4.rplate = { o: 'm', md: 0.7, h: 4 };
  await cc.evaluate((s) => { localStorage.setItem('chromecard-v1', JSON.stringify(s)); location.reload(); }, s0); await p.waitForTimeout(2500); cc = await appFrame(); await cc.waitForSelector('#view3d', { timeout: 30000 });
  await cc.click('#view3d'); did('pressed “3D view” on the 2D card');
  let f3 = null; for (let i = 0; i < 160 && !f3; i++) { const el = await cc.$('#v3dFrame-upper'); const fr = el && (await el.contentFrame()); if (fr) { try { if (await fr.evaluate(() => window.__c3dUp === true || !!document.getElementById('c3dFail'))) f3 = fr; } catch (_) {} } if (!f3) await p.waitForTimeout(250); }
  const up = f3 && (await f3.evaluate(() => ({ up: window.__c3dUp === true, fail: (document.getElementById('c3dFail') || {}).textContent || '' })));
  ok(up && up.up && !up.fail, `the 3D view starts offline: Three.js, its add-ons and three-mesh-bvh come from the file itself${up && up.fail ? ' — failed: ' + up.fail : ''}`);
  if (!up || !up.up) { console.log(`\n${fails} failed`); await b.close(); process.exit(1); }
  did('the 3D viewer initialised (no failure message)');
  const press = (sel) => f3.evaluate((q) => document.querySelector(q).click(), sel);   // (some controls sit in a folded step: pressed as the page's own click)
  await press('#ccModel'); await f3.waitForFunction(() => window.__cast && window.__cast().n > 1000, null, { timeout: 60000 }); await p.waitForTimeout(800); did('built a model from the 2D design (“Build a model from the design”)');
  let D = await f3.evaluate(() => window.__design()); const rp = (D.prescription.design.rplates || [])[0], rpObj = (D.components.objs || []).find((o) => o.kind === 'rplate');
  ok(rp && rp.K === 'L4' && rp.o === 'm' && Math.abs(rp.md - 0.7) < 1e-9 && rp.h === 4 && D.prescription.design.framework === 'cocr', `the reciprocal plate comes from the 2D card with its side, width and height (${JSON.stringify(rp && { K: rp.K, o: rp.o, md: rp.md, h: rp.h })}) and the framework as cobalt-chromium`);
  console.log('     3D reciprocal plate as placed: ' + JSON.stringify(rpObj && Object.fromEntries(Object.entries(rpObj).filter(([k]) => /^(K|o|md|h|kind|t)$/.test(k)))));
  await press('#survOn'); await f3.evaluate(() => { const r = document.getElementById('tiltAP'); r.value = '6'; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); }); await p.waitForTimeout(600);
  D = await f3.evaluate(() => window.__design()); ok(Math.abs(D.scan.tiltAP - 6) < 0.6, `survey line on, path of insertion tilted 6° front to back (saved tilt ${D.scan.tiltAP})`); did('showed the survey line and tilted the path of insertion');
  await press('#secBtn'); await f3.evaluate(() => { const r = document.getElementById('secPos'); r.value = String((+r.min + +r.max) / 2 + 2); r.dispatchEvent(new Event('input', { bubbles: true })); }); await p.waitForTimeout(500); did('turned on a section through the model and moved it');
  await f3.evaluate(() => { const s = document.getElementById('lookSel'); s.value = 'types'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await p.waitForTimeout(500); D = await f3.evaluate(() => window.__design()); ok(D.view && D.view.look === 'types', 'component colours shown (look: types)'); did('switched to component colours');
  await f3.evaluate(() => { const s = document.getElementById('lookSel'); s.value = 'design'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await press('#secBtn'); await p.waitForTimeout(300);
  await press('#makeSheet'); await f3.waitForFunction(() => { const s = document.getElementById('sheet'); return s && !s.hidden && /^data:image\/png/.test(s.src); }, null, { timeout: 60000 }); did('made the lab sheet image');
  ok(true, 'the lab sheet image is made');
  const dl = async (sel, name) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), press(sel)]); const f = path.join(work, name); await d.saveAs(f); return fs.readFileSync(f); };
  const G = glb(await dl('#saveGlb', 'design.glb')); did('saved the .glb');
  const root = G.json.nodes[G.json.scenes[0].nodes[0]], mats = (G.json.materials || []).map((m) => m.name || ''), x = (G.json.asset && G.json.asset.extras) || G.json.extras || {};
  ok(G.json.meshes.length >= 2 && Math.abs(((root.scale || [1])[0]) - 0.001) < 1e-12 && G.bin && G.bin.length > 1000, `GLB: ${G.json.meshes.length} meshes (scan and framework), the scene scaled 0.001 to metres, ${G.bin.length.toLocaleString('en-GB')} bytes of geometry; materials ${mats.join(', ')}`);
  console.log('     GLB extras: ' + JSON.stringify(Object.fromEntries(Object.entries(x).filter(([k]) => /framework|note|label|aid|scan$/i.test(k)))));
  const Z = unzip(await dl('#saveZip', 'design.zip')); did('saved the 3D design .zip'); const names = Object.keys(Z);
  const dj = JSON.parse(Z['design.json'].toString('utf8')), sum = (Z['summary.txt'] || Buffer.alloc(0)).toString('utf8');
  ok(names.includes('design.json') && names.some((n) => /\.glb$/.test(n)) && names.some((n) => /\.stl$/i.test(n)) && names.some((n) => /\.ply$/i.test(n)) && /Communication aid only/.test(sum) && typeof dj.scan.castId === 'string', `the design .zip holds ${names.join(', ')}; its summary is labelled as a communication aid; the design records its cast (${dj.scan.castId})`);
  fs.writeFileSync(path.join(work, 'design.json'), Z['design.json']);
  // the same cast, the design opened on it again
  await press('#ccModel'); await p.waitForTimeout(1500); await f3.setInputFiles('#jsonFile', path.join(work, 'design.json')); await p.waitForTimeout(1500);
  const re1 = await f3.evaluate(() => ({ cast: window.__cast(), objs: window.__design().components.objs.length }));
  ok(re1.cast.id === dj.scan.castId && re1.objs === dj.components.objs.length && !re1.cast.held, `opened again on its own cast (the model built again): accepted, ${re1.objs} components back`); did('opened the saved design on its original cast');
  // casts from files: the scan from the zip (renamed), and two “wrong” ones with as many points
  const plyName = names.find((n) => /\.ply$/i.test(n)), S = readPly(Z[plyName]), nV = S.P.length / 3;
  const other = Float32Array.from(S.P); for (let i = 0; i < nV; i++) other[3 * i + 2] += 0.6 * Math.sin(S.P[3 * i] / 3) + 0.4;   // another shape, the same points numbered the same
  // the same shape with its points numbered differently as the 3D view numbers them (it numbers points as the triangles first use them):
  // the triangles in the opposite order, and the points renumbered to match — painted areas, kept by point number, would move
  const nT = S.F.length / 3, rf = new Uint32Array(S.F.length); for (let t = 0; t < nT; t++) rf.set(S.F.subarray(3 * (nT - 1 - t), 3 * (nT - t)), 3 * t);
  const order = [], at = new Int32Array(nV).fill(-1); for (const v of rf) if (at[v] < 0) { at[v] = order.length; order.push(v); } for (let v = 0; v < nV; v++) if (at[v] < 0) { at[v] = order.length; order.push(v); }
  const reP = new Float32Array(S.P.length); order.forEach((v, i) => reP.set(S.P.subarray(3 * v, 3 * v + 3), 3 * i)); const reF = rf.map((v) => at[v]);
  fs.writeFileSync(path.join(work, 'cast-A.ply'), ply(S.P, S.F)); fs.writeFileSync(path.join(work, 'cast-A renamed copy.ply'), ply(S.P, S.F)); fs.writeFileSync(path.join(work, 'cast-other-shape.ply'), ply(other, S.F)); fs.writeFileSync(path.join(work, 'cast-renumbered.ply'), ply(reP, reF));
  // (waits for this file to be the cast — every test cast has the same number of points, so the count alone says nothing)
  const loadCast = async (n) => { await f3.setInputFiles('#file', path.join(work, n)); await f3.waitForFunction((k) => { try { const d = window.__design(); return !!(window.__cast && window.__cast().n === k[1] && d && d.scan && d.scan.file === k[0]); } catch (e) { return false; } }, [n, nV], { timeout: 60000 }); await p.waitForTimeout(800); return f3.evaluate(() => window.__cast()); };
  const ca = await loadCast('cast-A.ply'); await f3.evaluate(() => { const t = document.getElementById('fClin'); if (t) { t.value = 'Synthetic clinician'; t.dispatchEvent(new Event('input', { bubbles: true })); } });
  // the reference framework: the framework the 3D view wrote, put on the cast it was written for, then fitted onto it
  fs.writeFileSync(path.join(work, 'framework.stl'), Z['framework.stl']); await f3.setInputFiles('#refFile', path.join(work, 'framework.stl')); await f3.waitForFunction(() => !!window.__design().ref, null, { timeout: 60000 }); await p.waitForTimeout(600);
  const r0 = await f3.evaluate(() => window.__design().ref); await press('#refRefine'); await p.waitForTimeout(2500); const r1 = await f3.evaluate(() => window.__design().ref);
  const moved = r1 && r1.M ? Math.hypot(r1.M[12] - r0.M[12], r1.M[13] - r0.M[13], r1.M[14] - r0.M[14]) : NaN;
  ok(r0 && r0.M && r1 && r1.M && Number.isFinite(moved), `the reference framework (the 3D view's own framework.stl) loads onto its cast as supplied, and “Refine fit” runs (it moved it ${moved.toFixed(2)} mm: a framework is drawn onto the cast's surface, which its thickness keeps it off — not judged here)`); did('loaded a reference framework and refined its fit');
  await press('#refRemove'); await p.waitForTimeout(300);
  const savedA = JSON.parse((await dl('#saveJson', 'design-A.json')).toString('utf8')); fs.writeFileSync(path.join(work, 'design-A.json'), JSON.stringify(savedA)); did('opened a cast from a file and saved the design on it');
  const cr = await loadCast('cast-A renamed copy.ply'); await f3.setInputFiles('#jsonFile', path.join(work, 'design-A.json'));
  // (waits for the design to be applied rather than a fixed time: on a busy machine it can take more than a second)
  const okRen = await f3.waitForFunction(() => window.__design().prescription.fields.clin === 'Synthetic clinician', null, { timeout: 30000 }).then(() => true, () => false);
  ok(cr.id === ca.id && savedA.scan.castId === ca.id && okRen, `a renamed copy of the same cast file: the same cast, and its design opens (cast ${cr.id === ca.id ? 'matched' : 'NOT matched: ' + cr.id + ' vs ' + ca.id}; design ${okRen ? 'applied' : 'not applied'})`);
  const toastOf = () => f3.evaluate(() => { const t = document.getElementById('toast') || document.querySelector('.toast'); return t ? t.textContent : ''; });
  for (const [n, what] of [['cast-other-shape.ply', 'another shape with as many points'], ['cast-renumbered.ply', 'the same shape with its points renumbered (painted areas would move)']]) {
    const c = await loadCast(n); const before = await f3.evaluate(() => JSON.stringify(window.__design().components) + JSON.stringify(window.__design().prescription.fields));
    await f3.evaluate(() => { const t = document.getElementById('toast') || document.querySelector('.toast'); if (t) t.textContent = ''; });
    await f3.setInputFiles('#jsonFile', path.join(work, 'design-A.json'));
    await f3.waitForFunction(() => { const t = document.getElementById('toast') || document.querySelector('.toast'); return !!(t && t.textContent.trim()); }, null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(600);
    const after = await f3.evaluate(() => JSON.stringify(window.__design().components) + JSON.stringify(window.__design().prescription.fields)), t = await toastOf();
    ok(c.id !== ca.id && after === before && /different cast/.test(t), `${what}: refused before anything is applied (“${t.slice(0, 80)}…”), the open design unchanged`);
  }
  did('tried the design on a wrong cast (two kinds): refused');
  // an older design (no cast recorded) with as many points: asked, and opened with its painted areas held back
  const old = JSON.parse(JSON.stringify(savedA)); delete old.scan.castId; old.version = Math.min(old.version, 5); old.components.region = [[0, nV]]; fs.writeFileSync(path.join(work, 'design-old.json'), JSON.stringify(old));
  await loadCast('cast-other-shape.ply'); await f3.setInputFiles('#jsonFile', path.join(work, 'design-old.json')); await f3.waitForSelector('#castAsk', { timeout: 30000 }).catch(() => {});
  const asked = await f3.evaluate(() => !!document.getElementById('castAsk')); if (asked) await press('#castAsk [data-ca=held]'); await p.waitForTimeout(1200);
  const held = await f3.evaluate(() => ({ held: window.__cast().held, bar: !!document.getElementById('heldBar'), kept: !!window.__design().components.held }));
  ok(asked && held.held && held.bar && held.kept, 'an older design with no cast recorded: asked which; opened with its painted areas held back, kept apart and saved with the design');
  did('opened an older design: asked, painted areas held back');
  ok(net.length === 0, `no network request was made (${net.length}${net.length ? ': ' + net.slice(0, 3).join(', ') : ''})`);
  if (missing.length) console.log('     files asked for that are not in the folder: ' + [...new Set(missing)].slice(0, 6).join(', '));
  const e = errs.filter((x) => !/favicon|Failed to load resource: net::ERR_INTERNET_DISCONNECTED/.test(x)); ok(e.length === 0, 'no page errors ' + e.slice(0, 3).join(' | '));
  console.log('\nBrowser actions observed: ' + seen.join('; ') + '.');
  console.log(fails ? `\n${fails} failed` : '\nALL PASSED'); await b.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
