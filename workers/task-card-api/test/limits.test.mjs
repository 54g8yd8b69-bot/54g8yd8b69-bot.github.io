// node workers/task-card-api/test/limits.test.mjs   request limits, the daily AI cap and the locked routes
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';
import { AI_PER_DAY } from '../src/core.js';

let n = 0; const t = async (name, fn) => { try { await fn(); n++; console.log('  ok ', name); } catch (e) { console.error('  FAIL', name, '\n', e); process.exitCode = 1; } };
const TOKEN = 't'.repeat(32), AUTH = { Authorization: 'Bearer ' + TOKEN };

function d1() { // the few D1 calls the Worker uses, on a real SQLite database
  const sql = new DatabaseSync(':memory:');
  sql.exec('CREATE TABLE config(k TEXT PRIMARY KEY, v TEXT);CREATE TABLE state(id INTEGER PRIMARY KEY, data TEXT, updated INTEGER);CREATE TABLE subs(endpoint TEXT PRIMARY KEY, keys TEXT, label TEXT, created INTEGER);CREATE TABLE sent(key TEXT PRIMARY KEY, at INTEGER)');
  sql.prepare('INSERT INTO config VALUES(?,?)').run('token', TOKEN);
  let reads = 0; const st = (q, a = []) => ({ bind: (...b) => st(q, b), first: async () => { reads++; return sql.prepare(q).get(...a) ?? null; }, all: async () => { reads++; return { results: sql.prepare(q).all(...a) }; }, run: async () => { const r = sql.prepare(q).run(...a); return { meta: { changes: Number(r.changes) } }; } });
  return { prepare: q => st(q), sql, get reads() { return reads; } };
}
// stands in for Cloudflare's rate limiter: `limit` calls per key, no clock
const limiter = limit => { const m = new Map(); return { keys: m, limit: async ({ key }) => { const c = (m.get(key) || 0) + 1; m.set(key, c); return { success: c <= limit }; } }; };
function setup(o = {}) {
  let ai = 0; const env = { DB: d1(), AI: { run: async () => { ai++; return { response: { kind: 'todo', title: 'Sorted', category: 'Teaching', due: '', remind: '', star: false } }; } }, RL_ALL: limiter(o.all ?? 1e9), RL_AI: limiter(o.ai ?? 1e9), RDM_KEY: 'k' };
  const go = (method, path, headers = {}, body) => worker.fetch(new Request('https://x.workers.dev' + path, { method, headers: { 'CF-Connecting-IP': '1.1.1.1', ...headers }, body }), env, { waitUntil() {} });
  const say = text => go('POST', '/dictate', { ...AUTH, 'Content-Type': 'application/json' }, JSON.stringify({ text }));
  return { env, go, say, aiCalls: () => ai };
}

await t('every route that reads or changes the list refuses a caller without the token', async () => {
  const { go } = setup();
  for (const [m, p] of [['GET', '/state'], ['POST', '/sync'], ['POST', '/dictate'], ['POST', '/subscribe'], ['DELETE', '/subscribe'], ['POST', '/test-push'], ['POST', '/digest-now'], ['GET', '/vapid']]) assert.equal((await go(m, p, {}, m === 'GET' ? undefined : '{}')).status, 401, m + ' ' + p);
});
await t('the AI sorts up to the daily cap; after that a dictation is still kept, in Inbox', async () => {
  const { env, say, aiCalls } = setup();
  for (let i = 0; i < AI_PER_DAY; i++) assert.equal((await say('task ' + i)).status, 200);
  assert.equal(aiCalls(), AI_PER_DAY);
  const r = await (await say('one too many')).json();
  assert.equal(aiCalls(), AI_PER_DAY, 'no AI call after the cap'); assert.equal(r.ok, true); assert.equal(r.item.cat, 'Inbox'); assert.equal(r.item.text, 'One too many');
  env.DB.sql.prepare("UPDATE config SET v=? WHERE k='ai_day'").run('2000-01-01:' + AI_PER_DAY);
  await say('next day'); assert.equal(aiCalls(), AI_PER_DAY + 1, 'the count starts again the next day');
});
await t('too many dictations in a minute are turned away with a message the Shortcut can read out', async () => {
  const { go, say, aiCalls } = setup({ ai: 3 });
  for (let i = 0; i < 3; i++) await say('x');
  const r = await go('POST', '/dictate?format=text', { ...AUTH, 'Content-Type': 'text/plain' }, 'x');
  assert.equal(r.status, 429); assert.match(await r.text(), /Not added.*minute/); assert.equal(aiCalls(), 3);
});
await t('a flood from one address is stopped before it reaches the database, and others still get through', async () => {
  const { env, go } = setup({ all: 5 });
  for (let i = 0; i < 5; i++) assert.equal((await go('GET', '/counts')).status, 200);
  const before = env.DB.reads, blocked = await go('GET', '/counts');
  assert.equal(blocked.status, 503, 'widgets need a 5xx, not a 4xx'); assert.equal(blocked.headers.get('Retry-After'), '60'); assert.equal(env.DB.reads, before);
  assert.equal((await go('GET', '/state', AUTH)).status, 429);
  assert.equal((await go('GET', '/counts', { 'CF-Connecting-IP': '2.2.2.2' })).status, 200);
});
await t('it still works if the limiter is missing or fails', async () => {
  const { env, go } = setup(); delete env.RL_ALL; assert.equal((await go('GET', '/counts')).status, 200);
  env.RL_ALL = { limit: async () => { throw new Error('down'); } }; assert.equal((await go('GET', '/counts')).status, 200);
});
await t('an oversized list is refused', async () => {
  const { go } = setup(); assert.equal((await go('POST', '/sync', { ...AUTH, 'Content-Type': 'application/json' }, JSON.stringify({ data: { x: 'y'.repeat(1_100_000) } }))).status, 413);
});
await t('trains: a malformed direction is a plain 400, and a National Rail failure is asked for once, not on every request', async () => {
  const { go } = setup(); for (const d of ['constructor', 'toString', '__proto__', 'nope', '']) assert.equal((await go('GET', '/trains?dir=' + d)).status, 400, d);
  const store = new Map(), real = globalThis.fetch; let asked = 0;
  globalThis.caches = { default: { match: async r => store.get(r.url)?.clone(), put: async (r, v) => { store.set(r.url, v); } } }; globalThis.fetch = async () => { asked++; return new Response('x', { status: 500 }); };
  try { for (let i = 0; i < 4; i++) { const r = await go('GET', '/trains?dir=out'); assert.equal(r.status, 502); assert.match((await r.json()).error, /National Rail/); assert.match(r.headers.get('Cache-Control'), /no-store/); await new Promise(r => setTimeout(r)); } assert.equal(asked, 1); }
  finally { globalThis.fetch = real; delete globalThis.caches; }
});
console.log(`${n} passed`);
