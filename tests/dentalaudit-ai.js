// DentalAudit's optional AI assistant: what it sends, and whether the app and the launcher say so (audit F12).
// Every request to the AI endpoint is intercepted here (nothing leaves the machine) and the data is synthetic placeholder text.
//  • off (the default): no AI request at all — not from the report assistant, not from Test connection, not from QI suggestions
//  • on, narrative off: the request carries the section text, approved action-plan items and typed instructions, but none of the
//    narrative; the box at the send buttons names the endpoint and lists exactly the field groups the request carries
//  • on, narrative on: the same plus the audit question, background, aim and objectives (and the QI project's aim)
//  • never: names from the audit's own fields, an unapproved action, an action's owner
//  • the launcher (and, with BUNDLE=/path/to/Notile-Suite.html, the offline copy) states the opt-in exception
// Run: BASE=http://localhost:8765 node tests/dentalaudit-ai.js   (serve this repo as the site root)
const fs = require('fs');
const { page, expect, test, noErrors, run, BASE } = require('./harness');
const ENDPOINT = 'http://localhost:8787/api/dentalaudit-ai';
const S = { section: 'SYNTH-SECTION-TEXT', issue: 'SYNTH-ACTION-ISSUE', interv: 'SYNTH-ACTION-INTERVENTION', measure: 'SYNTH-ACTION-MEASURE', owner: 'SYNTH-ACTION-OWNER',
  unapproved: 'SYNTH-UNAPPROVED-ACTION', lead: 'SYNTH-LEAD-NAME', institution: 'SYNTH-INSTITUTION', question: 'SYNTH-NARR-QUESTION', background: 'SYNTH-NARR-BACKGROUND',
  aim: 'SYNTH-NARR-AIM', objective: 'SYNTH-NARR-OBJECTIVE', qiAim: 'SYNTH-QI-AIM', instr: 'SYNTH-INSTRUCTION' };

/** a page with every request off the site recorded, and the AI endpoint answered locally */
async function openDA(ai) {
  const pg = await page('/dentalaudit/'); const outbound = [], bodies = [];
  pg.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !/^(data|blob):/.test(u)) outbound.push(r.method() + ' ' + u); });
  await pg.route('http://localhost:8787/**', (route) => {
    const r = route.request(), h = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    let body = null; try { body = r.postDataJSON(); } catch (e) { body = r.postData(); } bodies.push(body);
    route.fulfill({ status: 200, headers: h, contentType: 'application/json', body: JSON.stringify(body && body.task === 'ping' ? { ok: true, provider: 'anthropic' } : { text: 'SYNTH-REPLY', provider: 'anthropic', model: 'synthetic' }) });
  });
  await pg.waitForFunction(() => window.DA && DA.store, null, { timeout: 15000 });
  const ids = await pg.evaluate(({ S, ai, ENDPOINT }) => {
    if (ai) DA.store.updateSettings({ ai: Object.assign({}, DA.store.getSettings().ai, { enabled: true, endpoint: ENDPOINT }, ai) });
    DA.store.updateAudit('aud_medhx', { auditQuestion: S.question, background: S.background, aim: S.aim, objectives: [{ id: 'o_syn', text: S.objective }], auditLead: S.lead, institution: S.institution });
    const a = DA.store.getAudit('aud_medhx'), r = DA.reportEngine.newReport(a, {});
    r.meta.auditLead = S.lead; r.meta.institution = S.institution;
    Object.keys(r.sections).forEach((k) => { if (k !== 'title') r.sections[k].html = '<p>' + S.section + ' (' + k + ')</p>'; });
    const c0 = r.analyticsSnapshot.criteria[0].id;
    r.actionPlan.push({ id: 'ap_syn1', criterionId: c0, issue: S.issue, intervention: S.interv, responsible: S.owner, successMeasure: S.measure, status: 'Not Started', approved: true, source: 'manual' });
    r.actionPlan.push({ id: 'ap_syn2', criterionId: c0, issue: S.unapproved, intervention: S.unapproved, responsible: S.owner, successMeasure: S.unapproved, status: 'Not Started', approved: false, source: 'manual' });
    DA.store.createReport(r);
    // a QI project on the app's own synthetic test audit, with its baseline, for the QI suggestions button
    const ta = DA.store.addSyntheticAudit(), ser = DA.qi.series(ta).filter((x) => x.cycle.records.some((y) => y.status === 'completed'));
    const pid = DA.store.createQiProject({ auditId: ta.id, baselineRefKey: ser.length ? ser[ser.length - 1].key : '', title: 'SYNTH QI project', aim: S.qiAim, projectLead: S.lead });
    const p = DA.store.getQiProject(typeof pid === 'string' ? pid : pid.id);
    return { rid: r.id, qi: p && p.baseline ? p.id : null };
  }, { S, ai, ENDPOINT });
  await pg.evaluate((id) => { location.hash = '#/reports/' + id; }, ids.rid); await pg.waitForSelector('.as-card--ai', { timeout: 15000 });
  return { pg, outbound, bodies, ...ids };
}
/** the box at the send buttons, as shown */
const sendBox = (pg) => pg.evaluate(() => { const b = document.getElementById('ai-sendto'); return b ? { text: b.textContent, url: (b.querySelector('.as-sendto__url') || {}).textContent, sent: [...b.querySelectorAll('[data-sent] li')].map((l) => l.textContent), notSent: [...b.querySelectorAll('[data-not-sent] li')].map((l) => l.textContent) } : null; });
/** field groups in a report-assistant request, as sent */
function groups(body) {
  const c = body.context, au = c.audit, out = [];
  out.push('task+rules+report'); out.push('audit identity'); out.push(`criteria×${au.criteria.length}`);
  if (au.references.length) out.push(`references×${au.references.length}`);
  for (const k of ['question', 'background', 'aim', 'objectives']) if (k in au) out.push('narrative.' + k);
  if (c.qualityImprovement && 'aim' in c.qualityImprovement) out.push('qi.aim');
  if (au.methodology) out.push('methodology' + (au.methodology.inclusion.length || au.methodology.exclusion.length ? '+criteria text' : ''));
  out.push('aggregate results' + (c.results.previousCycle ? '+previous cycle' : ''));
  const nv = c.results.numeric.length + c.results.categorical.length; if (nv) out.push(`form summaries×${nv}`);
  if (c.actionPlan.length) out.push(`approved actions×${c.actionPlan.length}`);
  if (c.section) out.push('section text');
  if (c.qualityImprovement) out.push('quality improvement');
  if (/Additional instructions from the user: |Question: /.test(body.prompt.user)) out.push('typed instructions');
  return out;
}
/** does the list shown at the button match the groups sent, one for one? */
function listMatches(sent, body) {
  const c = body.context, au = c.audit, has = (re) => sent.some((x) => re.test(x)), nv = c.results.numeric.length + c.results.categorical.length;
  const pairs = [
    [true, /task, the assistant rules/], [true, /Audit title/], [true, new RegExp('^' + au.criteria.length + ' criteri')],
    [au.references.length > 0, new RegExp('^' + au.references.length + ' reference')], ['question' in au, /Audit narrative/], [!!(c.qualityImprovement && 'aim' in c.qualityImprovement), /QI project’s aim/],
    [!!au.methodology, /^Methodology/], [!!(au.methodology && (au.methodology.inclusion.length || au.methodology.exclusion.length)), /inclusion and exclusion criteria/],
    [true, /^Aggregate results only/], [!!c.results.previousCycle, /previous one/], [nv > 0, new RegExp('Summary statistics for ' + nv + ' form')],
    [c.actionPlan.length > 0, new RegExp('^' + c.actionPlan.length + ' approved action-plan item')], [!!c.section, /current text of/], [!!c.qualityImprovement, /^Quality improvement/], [true, /instructions box/],
  ];
  const bad = pairs.filter(([want, re]) => want !== has(re)).map(([want, re]) => (want ? 'missing ' : 'claimed but not sent ') + re);
  const extra = sent.filter((x) => !pairs.some(([, re]) => re.test(x)));
  return { ok: !bad.length && !extra.length, bad: bad.concat(extra.map((x) => 'unmatched line: ' + x)) };
}
const absent = (body, keys) => { const j = JSON.stringify(body); return keys.filter((k) => j.includes(S[k])); };
const present = (body, keys) => { const j = JSON.stringify(body); return keys.filter((k) => !j.includes(S[k])); };

async function enabledCase(narrative) {
  const { pg, outbound, bodies, qi } = await openDA({ includeNarrative: narrative });
  const box = await sendBox(pg);
  expect(box && box.url === ENDPOINT && /your backend, which passes it to Anthropic Claude/.test(box.text), 'the box at the send buttons does not name the endpoint: ' + JSON.stringify(box && box.text));
  await pg.fill('#ai-instr', S.instr); await pg.click('[data-ai=improve_writing]');
  await pg.waitForFunction(() => document.querySelector('.as-result'), null, { timeout: 10000 });
  expect(bodies.length === 1, 'expected one AI request, got ' + bodies.length); const b = bodies[0];
  console.log(`      sent (narrative ${narrative ? 'on' : 'off'}): ${groups(b).join(' · ')}`);
  const lm = listMatches(box.sent, b); expect(lm.ok, 'the list at the button does not match the request: ' + lm.bad.join('; '));
  expect(narrative === !box.notSent.some((x) => /audit narrative/.test(x)), 'the never-sent list is wrong about the narrative');
  const must = ['section', 'issue', 'interv', 'measure', 'instr'].concat(narrative ? ['question', 'background', 'aim', 'objective'] : []);
  const mustNot = ['owner', 'unapproved', 'lead', 'institution'].concat(narrative ? [] : ['question', 'background', 'aim', 'objective', 'qiAim']);
  expect(!present(b, must).length, 'missing from the request: ' + present(b, must).join(', '));
  expect(!absent(b, mustNot).length, 'in the request but should not be: ' + absent(b, mustNot).join(', '));
  // QI suggestions: the other send button
  expect(qi, 'no QI project with a baseline to test');
  {
    await pg.evaluate((id) => { location.hash = '#/qi/' + id + '?tab=suggestions'; }, qi); await pg.waitForSelector('[data-act=ai-sug]', { timeout: 10000 });
    const qb = await pg.evaluate(() => { const b = document.getElementById('sug-sendto'); return b && { text: b.textContent, url: (b.querySelector('.as-sendto__url') || {}).textContent }; });
    expect(qb && qb.url === ENDPOINT, 'the QI suggestions button does not name the endpoint');
    expect(narrative === /project’s aim/.test(qb.text), 'the QI suggestions box is wrong about the project aim');
    await pg.click('[data-act=ai-sug]'); await pg.waitForFunction(() => document.querySelector('#sug-ai-out .as-result'), null, { timeout: 10000 });
    const q = bodies[bodies.length - 1], j = JSON.stringify(q);
    console.log(`      QI suggestions sent: task ${q.task}; baseline criteria; project aim ${j.includes(S.qiAim) ? 'yes' : 'no'}`);
    expect(narrative === j.includes(S.qiAim), 'the QI request ' + (narrative ? 'leaves out' : 'carries') + ' the project aim');
    expect(!j.includes(S.issue) && !j.includes(S.section) && !j.includes(S.lead), 'the QI request carries report text or the project lead');
  }
  expect(outbound.every((u) => u.includes('localhost:8787')), 'requests to anywhere but the endpoint: ' + outbound.filter((u) => !u.includes('localhost:8787')).join(', '));
  await noErrors(pg); await pg.context().close();
}

run({ name: 'DentalAudit AI disclosure (F12)', fn: async () => {
  await test('off by default: no AI request from the report assistant, Test connection or QI suggestions', async () => {
    const { pg, outbound, bodies, rid, qi } = await openDA(null);
    const st = await pg.evaluate(() => DA.store.getSettings().ai); expect(st.enabled === false && st.includeNarrative === false, 'defaults are not off: ' + JSON.stringify(st));
    expect(await pg.$('.as-off') && !(await pg.$('#ai-sendto')), 'the assistant does not say it is off');
    expect(await pg.$eval('[data-ai=improve_writing]', (b) => b.disabled), 'the AI buttons are not disabled');
    const r = await pg.evaluate((id) => DA.ai.request('improve_writing', DA.store.getReport(id), 'executive', 'x'), rid); expect(r.code === 'not_configured', 'request() did not refuse: ' + r.code);
    await pg.evaluate(() => { location.hash = '#/settings'; }); await pg.waitForSelector('#ai-test'); await pg.click('#ai-test'); await pg.waitForTimeout(500);
    if (qi) { await pg.evaluate((id) => { location.hash = '#/qi/' + id + '?tab=suggestions'; }, qi); await pg.waitForSelector('.sug-ai'); expect(!(await pg.$('[data-act=ai-sug]')), 'QI offers to send while off'); }
    console.log(`      requests off the site: ${outbound.length}; AI requests: ${bodies.length}`);
    expect(outbound.length === 0 && bodies.length === 0, 'requests were made: ' + outbound.join(', '));
    await noErrors(pg); await pg.context().close();
  });
  await test('on, narrative off: section text, approved actions and instructions go; the narrative does not; the button box matches', () => enabledCase(false));
  await test('on, narrative on: the narrative and the QI aim go too, and the button box says so', () => enabledCase(true));
  await test('the launcher states the opt-in exception', async () => {
    const pg = await page('/'); const lead = await pg.$eval('#leaves', (e) => e.textContent);
    expect(!/Nothing is sent anywhere:/.test(lead) && /DentalAudit’s optional AI assistant/.test(lead) && /switch it on yourself/.test(lead), 'launcher: ' + lead);
    if (process.env.BUNDLE) { const h = fs.readFileSync(process.env.BUNDLE, 'utf8'); expect(!h.includes('Nothing is sent anywhere:') && h.includes('DentalAudit’s optional AI assistant sends report text') && h.includes('apart from DentalAudit’s optional AI assistant'), 'the offline copy still has the old wording'); console.log('      offline copy checked too'); }
    await pg.context().close();
  });
} });
