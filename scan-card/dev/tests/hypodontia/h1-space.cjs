// Hypodontia Card's 3D space analysis page (analysis.html with window.ANALYSIS.profile = 'hypodontia'), on the demo scans.
//  • the step list of the profile, Palmer by default
//  • "missing laterals" demo: UR2 and UL2 missing → two spaces; targets default to the textbook average (6.5) because neither
//    side can be measured; the difference = space − 6.5, checked against the truth contact points
//  • standard demo: UL2 marked small → target = UR2's width; UR5 marked as a retained primary tooth (its points kept) → its
//    span runs UR6–UR4 and holds UR5's width; target UL5; a typed target; Bolton share appears for a missing tooth
//  • the planner's chart in (stashed hand-over), the figures out (hand-over stored, text), the report, a case round trip
const { openApp } = require('/home/claude/suite/dev/pw.cjs');
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) process.exitCode = 1; return c; };
const O = '/home/claude/suite/dev/out/hypo/';
(async () => {
  const t0 = Date.now(), { page, errors, shot, close } = await openApp('hypo-space', { width: 1400, height: 900 });
  await page.waitForFunction(() => window.APP, { timeout: 60000 });
  const steps = await page.evaluate(() => APP.shell.steps.map((s) => s.id).join(','));
  ok(steps === 'load,orient,widths,hypo,resto,bolton,space,arch,measure,report', 'hypodontia step list: ' + steps);
  ok(await page.evaluate(() => APP.HYPO && APP.state.notation === 'palmer'), 'profile on, Palmer by default');
  const demo = async (i) => { await page.evaluate(() => APP.shell.goto('load')); await page.click(`[data-ss=demo][data-i="${i}"]`); await page.waitForFunction(() => APP.scans.upper && APP.scans.lower && APP.scans.demoTruth && !document.querySelector('#busy.show'), null, { timeout: 120000 }); await page.waitForTimeout(150); };
  // ---- missing laterals
  await demo(1);
  await page.evaluate(() => APP.shell.goto('widths')); await page.click('#wFind'); await page.waitForFunction(() => !document.querySelector('#busy.show') && APP.state.teeth[12], null, { timeout: 120000 });
  ok(await page.evaluate(() => APP.state.teeth[12].st === 'm' && APP.state.teeth[22].st === 'm'), 'Find the teeth: UR2 and UL2 missing');
  await page.evaluate(() => APP.shell.goto('hypo')); await page.waitForTimeout(250);
  let H = await page.evaluate(() => APP.calc.hypo.map((r) => ({ kind: r.kind, teeth: r.teeth, now: r.now, target: r.target, diff: r.diff, src: r.T.map((t) => t.src), a: r.g && r.g.a, b: r.g && r.g.b, pa: r.g && [r.g.pa.x, r.g.pa.y], pb: r.g && [r.g.pb.x, r.g.pb.y] })));
  const T = await page.evaluate(() => APP.scans.demoTruth);
  ok(H.length === 2 && H.every((r) => r.kind === 'space' && r.src[0] === 'norm' && Math.abs(r.target - 6.5) < 1e-9), 'two spaces, target 6.5 (average; the other side is missing too): ' + H.map((r) => `${r.teeth} ${r.now.toFixed(2)}/${r.target}`).join(', '));
  for (const r of H) { const by = (f) => T.upper.teeth.find((t) => t.fdi === f), A = by(r.a), B = by(r.b), right = (f) => [1, 4].includes((f / 10) | 0), fa = right(r.a) ? A.mesial : A.distal, fb = right(r.b) ? B.distal : B.mesial, truth = Math.hypot(fa[0] - fb[0], fa[1] - fb[1]);
    ok(Math.abs(r.now - truth) < 0.6 && Math.abs(r.diff - (r.now - 6.5)) < 1e-9, `${r.teeth} space ${r.now.toFixed(2)} mm (truth contact to contact ${truth.toFixed(2)}), difference ${r.diff.toFixed(2)}`); }
  const rows = await page.evaluate(() => [...document.querySelectorAll('#hOut tr[data-hs]')].length); ok(rows === 2, 'the list shows the two upper sites for the arch shown: ' + rows);
  await shot(O + 'h1-laterals.png');
  // a typed target
  await page.selectOption('#hOut select[data-ht="12"]', 'typed'); await page.waitForTimeout(100);
  await page.fill('#hOut input[data-hv="12"]', '5.8'); await page.press('#hOut input[data-hv="12"]', 'Enter'); await page.dispatchEvent('#hOut input[data-hv="12"]', 'change'); await page.waitForTimeout(150);
  H = await page.evaluate(() => APP.calc.hypo.find((r) => r.teeth.includes(12)));
  ok(Math.abs(H.target - 5.8) < 1e-9 && H.T[0].src === 'typed', 'typed target 5.8 used: difference ' + H.diff.toFixed(2));
  const txt = await page.evaluate(() => APP.hypoText());
  ok(/UR2 space \(UR3–UR1\): [\d.]+ mm at contact level; target UR2 5\.8 \(typed\)/.test(txt) && /UL2 space/.test(txt) && /not a certified medical device/.test(txt), 'text:\n' + txt.split('\n').slice(0, 5).join('\n'));
  // Bolton share: the anterior ratio lacks only the two missing upper laterals
  const bol = await page.evaluate(() => { const r = APP.calc.hypo.find((x) => x.teeth.includes(22)); return r.T[0].opts.bolton; });
  ok(bol && bol.v > 4 && bol.v < 9, 'Bolton share offered for UL2: ' + (bol && bol.label));
  // send to the planner: the hand-over is stored with the figures
  await page.click('#hSend'); await page.waitForTimeout(400);
  const ho = await page.evaluate(() => APP.N.stashGet('hypo:space'));
  ok(ho && ho.sites.length === 2 && ho.teeth.UR2 === 'absent' && ho.sites.every((s) => s.now > 0 && s.teeth.length === 1) && /HYPODONTIA SPACE ANALYSIS/.test(ho.text), 'hand-over stored: ' + JSON.stringify(ho && ho.sites.map((s) => [s.teeth.join(), s.now, s.target, s.diff, s.word])));
  const lay = ho && ho.layout && ho.layout.upper, sp = lay && lay.gaps.find((g) => g.absent.includes('UR2'));
  ok(ho.v === 2 && lay && lay.seq.length === 12 && lay.seq.find((t) => t.c === 'UR2').st === 'm' && sp && sp.kind === 'span' && sp.a === 'UR3' && sp.b === 'UR1' && Math.abs(sp.mm - ho.sites.find((x) => x.teeth.includes('UR2')).now) < 0.06 && lay.gaps.every((g) => Number.isFinite(g.mm)), 'hand-over carries the whole arch for the orthodontic plan: ' + (lay && lay.gaps.map((g) => `${g.a}-${g.b} ${g.kind} ${g.mm}`).join(', ')));
  // ---- standard demo: small, retained primary, planner chart
  await demo(0);
  await page.evaluate(() => APP.N.stashPut('hypo:chart', { ts: Date.now(), teeth: { UL2: 'small', UR5: 'primary', LL5: 'absent' } }));
  await page.evaluate(() => APP.loadPlannerChart()); await page.evaluate(() => APP.shell.goto('widths')); await page.click('#wFind'); await page.waitForFunction(() => !document.querySelector('#busy.show') && APP.state.teeth[11], null, { timeout: 120000 });
  ok(await page.evaluate(() => !document.querySelector('#wChart').disabled && /UL2 small/.test(document.querySelector('#wChartNote').textContent)), 'the planner’s chart is offered on the Teeth step');
  await page.click('#wChart'); await page.waitForTimeout(200);
  const st = await page.evaluate(() => ({ 22: APP.state.teeth[22], 15: APP.state.teeth[15], 35: APP.state.teeth[35] }));
  ok(st[22].sm && st[22].st === 'p' && st[22].m && st[15].st === 'e' && st[15].m && st[15].d && st[35].st === 'm', 'chart applied: UL2 small (points kept), UR5 retained primary (points kept), LL5 absent');
  await page.evaluate(() => APP.shell.goto('hypo')); await page.waitForTimeout(250);
  H = await page.evaluate(() => APP.calc.hypo.map((r) => ({ kind: r.kind, jaw: r.jaw, teeth: r.teeth, prim: r.primary, now: r.now, target: r.target, diff: r.diff, src: r.T.map((t) => t.src), held: r.held, a: r.g && r.g.a, b: r.g && r.g.b })));
  const w = await page.evaluate(() => ({ 12: APP.calc.w[12], 22: APP.calc.w[22], 25: APP.calc.w[25], pw15: APP.calc.pw[15], 45: APP.calc.w[45] }));
  const small = H.find((r) => r.kind === 'small'), prim = H.find((r) => r.prim && r.prim.includes(15)), ll5 = H.find((r) => r.teeth.includes(35));
  ok(small && Math.abs(small.target - w[12]) < 1e-9 && Math.abs(small.diff - (w[22] - w[12])) < 1e-9 && small.src[0] === 'contra', `UL2 small: ${small.now.toFixed(2)} against UR2 ${w[12].toFixed(2)} (other side)`);
  ok(prim && prim.a === 16 && prim.b === 14 && Math.abs(prim.held - w.pw15) < 1e-9 && prim.now >= w.pw15 - 0.05 && Math.abs(prim.target - w[25]) < 1e-9, `URE in UR5’s place: span UR6–UR4 ${prim.now.toFixed(2)} holds URE ${w.pw15.toFixed(2)}; target UL5 ${w[25].toFixed(2)}`);
  ok(ll5 && ll5.kind === 'space' && Math.abs(ll5.target - w[45]) < 1e-9, `LL5 absent: space ${ll5.now.toFixed(2)} (the tooth’s points dropped), target LR5 ${w[45].toFixed(2)}`);
  ok(await page.evaluate(() => APP.calc.bolton.overall.ratio == null && APP.calc.space.upper.missing.includes(15)), 'a retained primary tooth adds nothing to Bolton or to “required”');
  const chart = await page.evaluate(() => { const b = document.querySelector('#chart [data-f="15"]'); return b && b.className + ' ' + b.textContent; });
  await page.evaluate(() => APP.shell.goto('widths')); await page.waitForTimeout(150);
  const chart2 = await page.evaluate(() => { const b = document.querySelector('#chart [data-f="15"]'), c = document.querySelector('#chart [data-f="22"]'); return [b.className, b.querySelector('b').textContent, c.className]; });
  ok(/prim/.test(chart2[0]) && chart2[1] === 'E' && /small/.test(chart2[2]), 'chart: UR5 shown as E (amber), UL2 marked small: ' + chart2.join(' | '));
  await shot(O + 'h1-widths-chart.png');
  await page.evaluate(() => APP.shell.goto('hypo')); await page.click('#hOut tr[data-hs]'); await page.waitForTimeout(200); await shot(O + 'h1-hypo-upper.png');
  // toggling back
  await page.evaluate(() => { APP.ui.sel = 15; APP.setStatus('e'); }); ok(await page.evaluate(() => APP.state.teeth[15].st === 'p' && !!APP.state.teeth[15].m), 'Retained primary pressed again: back to present, points kept');
  await page.evaluate(() => { APP.ui.sel = 15; APP.setStatus('e'); });
  // report and csv
  await page.evaluate(() => APP.shell.goto('report')); await page.waitForTimeout(600); await shot(O + 'h1-report.png');
  const rep = await page.evaluate(() => APP.reportText()), csv = await page.evaluate(() => APP.reportCsv());
  ok(/^HYPODONTIA SPACE ANALYSIS/.test(rep) && /UR5 absent, URE retained/.test(rep) && /UL2 [\d.]+ \(small\)/.test(rep) && /Space for missing and small teeth/.test(rep), 'report text carries the statuses and the sites');
  ok(/missing and small teeth,UL2 small target/.test(csv) && csv.split('\r\n').every((l) => !l || l.split(',').length >= 8), 'CSV rows');
  // case round trip keeps statuses and targets
  await page.evaluate(() => { APP.state.hypo[22] = { src: 'norm' }; APP.changed(); });
  const before = await page.evaluate(() => JSON.stringify({ t: APP.state.teeth, h: APP.state.hypo, hy: APP.calc.hypo.map((r) => [r.key, r.now, r.target]) }));
  await page.evaluate(async () => { const blob = await APP.scans.toCase().toBlob('x'); APP.loadState(null); APP.changed(); await APP.scans.openCase(blob); });
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => JSON.stringify({ t: APP.state.teeth, h: APP.state.hypo, hy: APP.calc.hypo.map((r) => [r.key, r.now, r.target]) }));
  ok(before === after, 'case saved and reopened: statuses, small flag and targets identical');
  ok(!errors.length, 'no page errors ' + JSON.stringify(errors));
  console.log(`  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  await close();
})();
