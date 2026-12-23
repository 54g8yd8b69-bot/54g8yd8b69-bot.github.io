// node workers/task-card-api/test/core.test.mjs   (push decryption check needs http_ece on NODE_PATH; skipped if missing)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { merge, norm, blank, london, londonToUtc, dueReminders, digest, toItem, aiRequest, confirmText, IDRX, counts } from '../src/core.js';
import { encryptPayload, vapidAuth, unb64u } from '../src/push.js';

let n = 0; const t = (name, fn) => Promise.resolve().then(fn).then(() => { n++; console.log('  ok ', name); }, e => { console.error('  FAIL', name, '\n', e); process.exitCode = 1; });

await t('merge keeps the newest edit of each item and unions the rest', () => {
  const a = { letters: [], misc: [{ id: 'x', text: 'old', updated: 1 }, { id: 'y', text: 'phone only', updated: 5 }] };
  const b = { misc: [{ id: 'x', text: 'new', updated: 2 }, { id: 'z', text: 'server only', updated: 3 }] };
  const m = merge(a, b);
  assert.deepEqual(m.misc.map(x => x.id + ':' + x.text).sort(), ['x:new', 'y:phone only', 'z:server only']);
});
await t('a deletion beats older edits, but not a later one', () => {
  const now = Date.now();
  const m = merge({ misc: [{ id: 'x', text: 'a', updated: now - 10 }, { id: 'y', text: 'b', updated: now + 10 }] }, { del: { x: now, y: now } }, now);
  assert.deepEqual(m.misc.map(x => x.id), ['y']); assert.ok(m.del.x);
});
await t('merge is the same whichever side goes first', () => {
  const a = { misc: [{ id: 'p', text: '1', created: 1, updated: 4 }], setUpdated: 9, cats: ['A'] }, b = { misc: [{ id: 'p', text: '2', created: 1, updated: 7 }], setUpdated: 3, cats: ['B'] };
  assert.deepEqual(merge(a, b, 100), merge(b, a, 100)); assert.deepEqual(merge(a, b).cats, ['A']);
});
await t('a new or cleared device never wipes the clinic rota, whichever side it is on', () => {
  assert.deepEqual(blank().rota, {}); // no clinics or colleagues' names in the code: the rota is typed in Settings
  const mine = { rota: { 1: ['Consultant A Treatment'] }, dueDays: 9 };
  for (const m of [merge(mine, blank()), merge(blank(), mine)]) { assert.deepEqual(m.rota, { 1: ['Consultant A Treatment'] }); assert.equal(m.dueDays, 9); }
  assert.deepEqual(merge(mine, { rota: {}, setUpdated: 5 }).rota, {}); // but emptying it in Settings still counts
});
await t('old tombstones are dropped', () => { const now = Date.now(); assert.deepEqual(merge({ del: { q: now - 100 * 864e5 } }, {}, now).del, {}); });
await t('legacy items (no updated) merge using created', () => { const m = norm({ misc: [{ id: 'a', text: 'x', created: 50 }] }); assert.equal(m.misc[0].updated, 50); });

await t('London time: GMT in December, BST in July', () => {
  assert.equal(london(Date.UTC(2026, 11, 14, 9, 5)).time, '09:05');
  assert.equal(london(Date.UTC(2026, 6, 14, 9, 5)).time, '10:05');
  assert.equal(londonToUtc('2026-12-14T16:00'), Date.UTC(2026, 11, 14, 16, 0));
  assert.equal(londonToUtc('2026-07-14T16:00'), Date.UTC(2026, 6, 14, 15, 0));
  assert.equal(londonToUtc('2027-03-28T09:00'), Date.UTC(2027, 2, 28, 8, 0)); // day the clocks go forward
});

await t('reminders fire once due, not early, not if done, not when stale', () => {
  const D = norm({ misc: [{ id: 'a', text: 'Call lab', remind: '2026-12-14T16:00', cat: 'Clinical admin' }, { id: 'b', text: 'done', remind: '2026-12-14T16:00', done: 1 }, { id: 'c', text: 'later', remind: '2026-12-14T17:00' }, { id: 'd', text: 'stale', remind: '2026-12-13T08:00' }] });
  const r = dueReminders(D, Date.UTC(2026, 11, 14, 16, 2));
  assert.deepEqual(r.map(x => x.key), ['r:a:2026-12-14T16:00']); assert.match(r[0].title, /Call lab/);
  assert.equal(dueReminders(D, Date.UTC(2026, 11, 14, 15, 50)).length, 0);
});

await t('digest lists overdue and due today, and is empty otherwise', () => {
  const D = norm({ letters: [{ id: 'l', date: '2026-12-07', clinic: 'Consultant A Treatment', type: 'Referral', ref: '10:30 UR1', due: '2026-12-13' }, { id: 's', date: '2026-12-07', clinic: 'X', status: 'sent', due: '2026-12-01' }],
    misc: [{ id: 'm', text: 'Mark logbooks', due: '2026-12-14' }, { id: 'f', text: 'Future', due: '2026-12-20' }] });
  const d = digest(D, '2026-12-14');
  assert.match(d.body, /1 letter overdue · 1 to-do due today/); assert.match(d.body, /Mark logbooks/); assert.match(d.body, /Referral \(10:30 UR1\)/);
  assert.equal(digest(norm({ misc: [{ id: 'f', text: 'x', due: '2026-12-20' }] }), '2026-12-14'), null);
});

const withRota = () => norm({ rota: { 1: ['Consultant A Treatment'], 2: ['Restorative A+E'], 3: ['Consultant B NP clinic', 'Consultant B Tx clinic'] } });
const NOW = Date.UTC(2026, 11, 14, 13, 0); // Mon 14 Dec 2026, 13:00 London
await t('prompt carries the calendar with clinics and today', () => {
  const r = aiRequest('x', withRota(), NOW); const s = r.messages[0].content;
  assert.match(s, /2026-12-14 Mon \(TODAY\) — clinics: Consultant A Treatment/); assert.match(s, /2026-12-16 Wed — clinics: Consultant B NP clinic, Consultant B Tx clinic/);
  assert.ok(r.response_format.json_schema.properties.category.enum.includes('Inbox'));
});
await t('todo from model answer is checked and filed', () => {
  const r = toItem('remind me to email the lab at 4', { kind: 'todo', title: 'email the lab', category: 'clinical ADMIN', due: '2026-12-01', remind: '2026-12-14T16:00', star: false }, blank(), NOW);
  assert.equal(r.item.cat, 'Clinical admin'); assert.equal(r.item.text, 'Email the lab'); assert.equal(r.item.due, ''); assert.equal(r.item.remind, '2026-12-14T16:00'); assert.equal(r.item.src, 'voice');
  assert.equal(confirmText(r), '✓ Clinical admin: Email the lab — reminder Mon 14 Dec 16:00');
});
await t('unknown category goes to Inbox; past reminder dropped', () => {
  const r = toItem('x', { kind: 'todo', title: 'Buy milk', category: 'Shopping', due: '', remind: '2026-12-14T09:00', star: true }, blank(), NOW);
  assert.equal(r.item.cat, 'Inbox'); assert.equal(r.item.remind, ''); assert.equal(r.item.star, true);
});
await t('letter: clinic snapped to the rota for that date, due from due days', () => {
  const r = toItem('letter for JS from Consultant B new patient clinic Wednesday', { kind: 'letter', title: '', category: 'Inbox', due: '', remind: '', star: false, letter_clinic_date: '2026-12-09', letter_clinic: 'Consultant B NP', letter_type: 'clinic letter to gdp', letter_ref: 'JS' }, withRota(), NOW);
  assert.equal(r.kind, 'letter'); assert.equal(r.item.clinic, 'Consultant B NP clinic'); assert.equal(r.item.type, 'Clinic letter to GDP'); assert.equal(r.item.due, '2026-12-16'); assert.equal(r.item.ref, 'JS');
});
await t('model failure falls back to Inbox with the words as said', () => {
  const r = toItem('  order more alginate.  ', null, blank(), NOW); assert.equal(r.item.cat, 'Inbox'); assert.equal(r.item.text, 'Order more alginate');
});
await t('CHI/NHS number pattern', () => { assert.ok(IDRX.test('letter for 010203 1234')); assert.ok(IDRX.test('943 476 5919')); assert.ok(!IDRX.test('UL6 at 10:30 on 14/12')); });

await t('VAPID header is a valid ES256 JWT', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey), pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const h = await vapidAuth('https://web.push.apple.com/abc', 'PUB', jwk, 'https://notile.co.uk');
  const [, jwt] = h.match(/^vapid t=([^,]+), k=PUB$/); const [a, b, s] = jwt.split('.');
  const claims = JSON.parse(Buffer.from(b, 'base64url')); assert.equal(claims.aud, 'https://web.push.apple.com'); assert.equal(claims.sub, 'https://notile.co.uk');
  const vk = await crypto.subtle.importKey('raw', pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vk, unb64u(s), new TextEncoder().encode(a + '.' + b)));
});
await t('push payload decrypts with an independent aes128gcm implementation', async () => {
  let ece; try { ece = createRequire(import.meta.url)('http_ece'); } catch (e) { console.log('     (http_ece not installed: skipped)'); return; }
  const ecdh = (await import('node:crypto')).createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const msg = JSON.stringify({ title: 'Task Card', body: 'Notifications are working.' });
  const body = await encryptPayload(msg, ecdh.getPublicKey().toString('base64url'), Buffer.from(auth).toString('base64url'));
  const out = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ecdh, authSecret: Buffer.from(auth) });
  assert.equal(out.toString(), msg);
});
await t('counts match the dashboard and hold numbers only', () => {
  const D = norm({
    letters: [
      { id: 'a', date: '2026-12-01', clinic: 'X', ref: 'AB 10:30', due: '2026-12-08', status: 'todo' },
      { id: 'b', date: '2026-12-14', clinic: 'X', due: '2026-12-21', status: 'drafted' },
      { id: 'c', date: '2026-12-02', clinic: 'X', due: '2026-12-09', status: 'checking' },
      { id: 'd', date: '2026-12-02', clinic: 'X', due: '2026-12-09', status: 'sent' }],
    misc: [{ id: 'm', text: 'Email lab', due: '2026-12-15' }, { id: 'n', text: 'Audit' }, { id: 'o', text: 'done', done: 5 }] });
  const c = counts(D, '2026-12-16');
  assert.deepEqual(c, { letters: 3, overdue: 2, supervisor: 1, misc: 2, miscOverdue: 1 });
  assert.ok(Object.values(c).every(v => Number.isInteger(v)));
  assert.deepEqual(counts(blank(), '2026-12-16'), { letters: 0, overdue: 0, supervisor: 0, misc: 0, miscOverdue: 0 });
});
console.log(`${n} passed`);
