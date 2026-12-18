// node workers/task-card-api/test/trains.test.mjs
import assert from 'node:assert/strict';
import { shapeBoard, board, ROUTES } from '../src/trains.js';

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

console.log(`${n} passed`);
