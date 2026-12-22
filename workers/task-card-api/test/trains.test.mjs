// node workers/task-card-api/test/trains.test.mjs
import assert from 'node:assert/strict';
import { shapeBoard, board, ROUTES, usual, record, addExpected, learn, runDate, dayKind } from '../src/trains.js';

let n = 0; const t = (name, fn) => Promise.resolve().then(fn).then(() => { n++; console.log('  ok ', name); }, e => { console.error('  FAIL', name, '\n', e); process.exitCode = 1; });

// Shape of a Rail Data Marketplace GetDepBoardWithDetails reply (LDBWS 2021-11-01 JSON), trimmed.
const RAW = {
  locationName: 'Haymarket', crs: 'HYM', filterLocationName: 'Glasgow Queen Street', filtercrs: 'GLQ',
  nrccMessages: [{ Value: 'Disruption between <a href="https://x">Falkirk High</a> &amp; Croy until 10:00.' }],
  trainServices: [
    { std: '07:45', etd: 'On time', platform: '1', operator: 'ScotRail', serviceType: 'train', length: 6, isCancelled: false,
      destination: [{ locationName: 'Glasgow Queen Street', crs: 'GLQ' }],
      subsequentCallingPoints: [{ callingPoint: [{ locationName: 'Falkirk High', crs: 'FKK', st: '08:05', et: 'On time' }, { locationName: 'Glasgow Queen Street', crs: 'GLQ', st: '08:34', et: 'On time' }] }] },
    { std: '08:00', etd: '08:07', platform: '2', operator: 'ScotRail', serviceType: 'train', delayReason: 'This train has been delayed by a signalling fault',
      destination: [{ locationName: 'Glasgow Queen Street', crs: 'GLQ' }],
      subsequentCallingPoints: [{ callingPoint: [{ locationName: 'Glasgow Queen Street', crs: 'GLQ', st: '08:49', et: '08:56' }] }] },
    { std: '08:15', etd: 'Cancelled', isCancelled: true, cancelReason: 'This train has been cancelled because of a shortage of train crew',
      destination: [{ locationName: 'Glasgow Queen Street', crs: 'GLQ' }], subsequentCallingPoints: [] },
    { std: '08:20', etd: 'On time', serviceType: 'bus', destination: [{ locationName: 'Glasgow Queen Street', crs: 'GLQ' }] },
  ],
};

await t('shapeBoard keeps trains, times, platforms, arrivals, reasons and the first notice', () => {
  const b = shapeBoard(RAW, 'GLQ');
  assert.equal(b.from, 'Haymarket'); assert.equal(b.to, 'Glasgow Queen Street');
  assert.equal(b.trains.length, 3, 'the replacement bus is left out');
  assert.deepEqual(b.trains[0], { std: '07:45', etd: 'On time', cancelled: false, plat: '1', arr: '08:34', arrEt: 'On time', dest: 'Glasgow Queen Street', coaches: 6, reason: null });
  assert.equal(b.trains[1].etd, '08:07'); assert.equal(b.trains[1].arrEt, '08:56'); assert.match(b.trains[1].reason, /signalling/);
  assert.equal(b.trains[2].cancelled, true); assert.equal(b.trains[2].arr, null);
  assert.equal(b.notice, 'Disruption between Falkirk High & Croy until 10:00.');
});

await t('shapeBoard copes with an empty or odd reply', () => {
  assert.deepEqual(shapeBoard({}, 'GLQ'), { from: null, to: null, trains: [], notice: null });
  assert.deepEqual(shapeBoard(null, 'GLQ').trains, []);
  assert.equal(shapeBoard({ trainServices: [{ std: 'garbage' }] }, 'GLQ').trains.length, 0);
});

await t('board serves only the two fixed routes and sends the key as x-apikey', async () => {
  assert.deepEqual(ROUTES, { out: ['HYM', 'GLQ'], back: ['GLQ', 'HYM'] });
  assert.equal((await board({ RDM_KEY: 'k' }, 'elsewhere')).status, 400);
  assert.equal((await board({}, 'out')).status, 503);
  let seen;
  const ok = await board({ RDM_KEY: 'k' }, 'back', async (u, o) => { seen = { u, o }; return new Response(JSON.stringify(RAW)); });
  assert.equal(ok.status, 200); assert.equal(ok.body.dir, 'back');
  assert.match(seen.u, /GetDepBoardWithDetails\/GLQ\?numRows=10&filterCrs=HYM&filterType=to/);
  assert.equal(seen.o.headers['x-apikey'], 'k');
  assert.ok(!JSON.stringify(ok.body).includes('"k"'), 'the key never comes back');
});

await t('upstream trouble is a 5xx, never a 4xx', async () => {
  assert.equal((await board({ RDM_KEY: 'k' }, 'out', async () => new Response('no', { status: 401 }))).status, 502);
  assert.equal((await board({ RDM_KEY: 'k' }, 'out', async () => new Response('x', { status: 500 }))).status, 502);
  assert.equal((await board({ RDM_KEY: 'k' }, 'out', async () => { throw new Error('down'); })).status, 502);
  assert.equal((await board({ RDM_KEY: 'k' }, 'out', async () => new Response('<html>'))).status, 502);
});

// The real SQL, on node's own SQLite behind D1's interface.
const { DatabaseSync } = await import('node:sqlite');
const sql = new DatabaseSync(':memory:');
const DB = { prepare: q => { const mk = a => ({ bind: (...b) => mk(b), run: async () => sql.prepare(q).run(...a), all: async () => ({ results: sql.prepare(q).all(...a) }) }); return mk([]); }, batch: async l => { for (const x of l) await x.run(); } };
const env = { DB, RDM_KEY: 'k' }, T = (std, plat, o = {}) => ({ std, dest: 'Edinburgh', plat, cancelled: false, ...o });

await t('expected platform: the usual one of past days of the same kind, never over a confirmed one', async () => {
  for (const d of ['2026-12-16', '2026-12-17', '2026-12-18']) await record(env, 'back', [T('17:00', '4'), T('17:15', d.endsWith('16') ? '2' : d.endsWith('17') ? '3' : '5')], { date: d, time: '16:50' });
  await record(env, 'back', [T('17:30', '6')], { date: '2026-12-18', time: '17:20' });
  await record(env, 'back', [T('17:00', '7')], { date: '2026-12-19', time: '16:50' });
  const out = await addExpected(env, 'back', [T('17:00', null), T('17:15', null), T('17:30', null), T('17:00', '3'), T('17:00', null, { cancelled: true })], { date: '2026-12-21', time: '16:30' });
  assert.equal(out[0].plat, null); assert.deepEqual([out[0].expPlat, out[0].expDays, out[0].expOf], ['4', 3, 3], 'Saturday is left out');
  assert.equal(out[1].expPlat, undefined, 'days disagree'); assert.equal(out[2].expPlat, undefined, 'one day is too few');
  assert.equal(out[3].expPlat, undefined, 'already confirmed'); assert.equal(out[4].expPlat, undefined, 'cancelled');
  assert.equal((await addExpected(env, 'out', [T('17:00', null)], { date: '2026-12-21', time: '16:30' }))[0].expPlat, undefined, 'other direction');
});

await t('a platform change on the day replaces the first platform', async () => {
  await record(env, 'out', [T('08:00', '1')], { date: '2026-12-17', time: '07:30' });
  await record(env, 'out', [T('08:00', '2')], { date: '2026-12-17', time: '07:55' });
  assert.deepEqual(sql.prepare("SELECT plat FROM platforms WHERE dir='out'").all().map(r => r.plat), ['2']);
});

await t('dates round midnight, and a share under 60% gives nothing', () => {
  assert.equal(runDate('00:15', { date: '2026-12-31', time: '23:30' }), '2027-01-01');
  assert.equal(runDate('23:45', { date: '2027-01-01', time: '00:05' }), '2026-12-31');
  assert.equal(dayKind('2026-12-20'), 'sun'); assert.equal(dayKind('2026-12-21'), 'week');
  const r = (plat, n) => ({ std: '09:00', dest: '', kind: 'week', plat, n });
  assert.equal(usual([r('1', 5), r('2', 4)], '09:00', '', 'week'), null);
  assert.equal(usual([r('1', 3), r('2', 1)], '09:00', '', 'week').plat, '1');
});

await t('learn logs both boards and rests at night', async () => {
  let calls = 0; const f = async () => { calls++; return new Response(JSON.stringify(RAW)); };
  await learn(env, { date: '2026-12-22', time: '03:00' }, f); assert.equal(calls, 0);
  await learn(env, { date: '2026-12-22', time: '07:30' }, f); assert.equal(calls, 2);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM platforms WHERE date='2026-12-22'").get().n, 4, 'two confirmed platforms each way; the cancelled train is not logged');
});

console.log(`${n} passed`);
