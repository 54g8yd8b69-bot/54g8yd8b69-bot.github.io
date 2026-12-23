// Task Card API (Cloudflare Worker). One user. Holds the Task Card list so the phone, the Mac and
// the Action Button dictation all see the same list, files dictated tasks with Workers AI, and sends
// reminders and a morning digest as web push notifications to the Task Card Home Screen app.
//
//   POST /dictate     {text}            -> files it, returns a one-line confirmation (plain text if ?format=text)
//   POST /sync        {data}            -> merges with the stored list, returns {data}
//   POST /subscribe   {sub, label}      -> stores a push subscription;  DELETE /subscribe {endpoint}
//   POST /test-push                     -> sends a test notification to every subscribed device
//   GET  /vapid                         -> the public key for push subscriptions
//   GET  /counts                        -> numbers only for the Home Screen widget; no token
//   GET  /trains?dir=out|back           -> live trains Haymarket -> Queen Street (out) or back; no token, key in RDM_KEY
// Every other route needs  Authorization: Bearer <token>  (the token lives in D1 config, key 'token').
// Limits: RL_ALL per address per minute on every route, RL_AI on dictation, AI_PER_DAY sorted by the AI (wrangler.toml, core.js).
import { norm, merge, blank, IDRX, AI_PER_DAY, aiRequest, toItem, confirmText, dueReminders, digest, london, counts } from './core.js';
import { sendPush } from './push.js';
import { ROUTES, board, addExpected, learn } from './trains.js';

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const ORIGINS = ['https://notile.co.uk', 'https://www.notile.co.uk', 'https://54g8yd8b69-bot.github.io', 'http://localhost:8765'];

const cors = req => { const o = req.headers.get('Origin'); return ORIGINS.includes(o) ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {}; };
const json = (req, obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(req) } });

async function cfg(env, k) { const r = await env.DB.prepare('SELECT v FROM config WHERE k=?').bind(k).first(); return r ? r.v : null; }
async function setCfg(env, k, v) { await env.DB.prepare('INSERT INTO config(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(k, v).run(); }
async function getState(env) { const r = await env.DB.prepare('SELECT data FROM state WHERE id=1').first(); try { return r ? norm(JSON.parse(r.data)) : blank(); } catch (e) { return blank(); } }
async function putState(env, D) { await env.DB.prepare('INSERT INTO state(id,data,updated) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated=excluded.updated').bind(JSON.stringify(D), Date.now()).run(); }

function sameToken(a, b) { if (!a || !b || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }

// Cloudflare's rate limiter. If it is missing or fails, let the request through: the daily AI cap still holds.
async function within(limiter, key) { try { return !limiter || (await limiter.limit({ key })).success; } catch (e) { return true; } }
// counts today's AI calls in config, so the cap holds across every Cloudflare location
async function aiAllowed(env, date) {
  const [d, n] = String(await cfg(env, 'ai_day') || '').split(':'), used = d === date ? +n || 0 : 0;
  if (used >= AI_PER_DAY) return false;
  await setCfg(env, 'ai_day', `${date}:${used + 1}`); return true;
}

async function readText(req) {
  const ct = req.headers.get('Content-Type') || '';
  if (ct.includes('application/json')) { const b = await req.json().catch(() => ({})); return typeof b.text === 'string' ? b.text : (typeof b === 'string' ? b : ''); }
  const raw = await req.text();
  if (ct.includes('x-www-form-urlencoded')) { const p = new URLSearchParams(raw); if (p.has('text')) return p.get('text'); try { return decodeURIComponent(raw.replace(/\+/g, ' ')); } catch (e) { return raw; } }
  if (ct.includes('multipart/form-data')) { const m = raw.match(/name="text"\r?\n\r?\n([\s\S]*?)\r?\n--/); return m ? m[1] : ''; }
  return raw;
}

async function dictate(env, text, now) {
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!text) return { ok: false, message: 'Nothing heard. Try again.' };
  if (IDRX.test(text)) return { ok: false, message: 'Not added: that sounds like a CHI or NHS number. Use initials or a slot time instead.' };
  const D = await getState(env);
  let ai = null;
  try { if (await aiAllowed(env, london(now).date)) { const out = await env.AI.run(MODEL, aiRequest(text, D, now)); ai = typeof out.response === 'string' ? JSON.parse(out.response) : out.response; } } catch (e) { ai = null; }
  const res = toItem(text, ai, D, now);
  if (res.kind === 'letter') D.letters.push(res.item); else D.misc.push(res.item);
  await putState(env, D);
  return { ok: true, kind: res.kind, item: res.item, filedBy: ai ? 'ai' : 'fallback', message: ai ? confirmText(res) : `✓ Inbox: ${res.item.text} (couldn't sort it automatically)` };
}

async function vapid(env) { return { pub: await cfg(env, 'vapid_pub'), priv: JSON.parse(await cfg(env, 'vapid_priv')) }; }
async function pushAll(env, msg) {
  const subs = (await env.DB.prepare('SELECT endpoint, keys FROM subs').all()).results || [];
  if (!subs.length) return { sent: 0, devices: 0 };
  const v = await vapid(env); let sent = 0;
  for (const s of subs) {
    try {
      const st = await sendPush({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, msg, v);
      if (st === 404 || st === 410) await env.DB.prepare('DELETE FROM subs WHERE endpoint=?').bind(s.endpoint).run();
      else if (st >= 200 && st < 300) sent++;
    } catch (e) { /* try the next device */ }
  }
  return { sent, devices: subs.length };
}

async function tick(env, now) {
  const D = await getState(env);
  for (const r of dueReminders(D, now)) {
    const done = await env.DB.prepare('INSERT OR IGNORE INTO sent(key,at) VALUES(?,?)').bind(r.key, now).run();
    if (done.meta && done.meta.changes) await pushAll(env, { title: r.title, body: r.body, url: r.url, tag: r.key });
  }
  const l = london(now);
  if (D.digestAt && l.time >= D.digestAt && (await cfg(env, 'digest_last')) !== l.date) {
    await setCfg(env, 'digest_last', l.date);
    const d = digest(D, l.date);
    if (d) await pushAll(env, { title: d.title, body: d.body, url: d.url, tag: 'digest' });
  }
  await env.DB.prepare('DELETE FROM sent WHERE at < ?').bind(now - 30 * 864e5).run();
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), path = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    if (path === '/') return new Response('Task Card API', { headers: { 'Content-Type': 'text/plain' } });
    // The iPhone won't show a widget whose request gets a 4xx, so the two widget routes say "busy" as a 503.
    if (!await within(env.RL_ALL, req.headers.get('CF-Connecting-IP') || 'unknown')) return new Response(JSON.stringify({ error: 'Too many requests. Try again in a minute.' }), { status: path === '/counts' || path === '/trains' ? 503 : 429, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '60', ...cors(req) } });
    // Public on purpose: numbers only, for the iPhone Home Screen widget (it can't hold the token).
    if (path === '/counts' && req.method === 'GET') {
      try { return json(req, { ...counts(await getState(env), london(Date.now()).date), at: Date.now() }); }
      catch (e) { return json(req, { error: 'Server error' }, 500); }
    }
    // Public on purpose: live trains Haymarket <-> Glasgow Queen Street for the trains widget. The key stays here.
    if (path === '/trains' && req.method === 'GET') {
      const dir = url.searchParams.get('dir') || '';
      const cache = typeof caches !== 'undefined' ? caches.default : null, ckey = new Request('https://cache.task-card-api/trains/' + dir);
      const known = Object.hasOwn(ROUTES, dir), hit = known && cache ? await cache.match(ckey) : null;
      // a failure is kept for 30 seconds too (as a 200 with its real status in X-Status), so National Rail isn't asked again on every request
      if (hit) { const st = +hit.headers.get('X-Status') || 200; return st === 200 ? hit : new Response(hit.body, { status: st, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }); }
      const { status, body } = await board(env, dir);
      if (status === 200) try { body.trains = await addExpected(env, dir, body.trains, london(Date.now())); } catch (e) { /* the live board still goes out */ }
      const res = new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': status === 200 ? 'public, max-age=60' : 'no-store' } });
      if (known && cache && ctx) ctx.waitUntil(cache.put(ckey, status === 200 ? res.clone() : new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30', 'X-Status': String(status) } })));
      return res;
    }
    const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '') || url.searchParams.get('key') || '';
    if (!sameToken(tok, await cfg(env, 'token'))) return json(req, { error: 'Not signed in' }, 401);
    try {
      if (path === '/dictate' && req.method === 'POST') {
        if (!await within(env.RL_AI, 'dictate')) { const message = 'Not added: too many at once. Wait a minute and try again.'; return url.searchParams.get('format') === 'text' ? new Response(message, { status: 429, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...cors(req) } }) : json(req, { ok: false, message }, 429); }
        const r = await dictate(env, await readText(req), Date.now());
        if (url.searchParams.get('format') === 'text') return new Response(r.message, { status: r.ok ? 200 : 422, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...cors(req) } });
        return json(req, r, r.ok ? 200 : 422);
      }
      if (path === '/sync' && req.method === 'POST') {
        const raw = await req.text(); if (raw.length > 1e6) return json(req, { error: 'List too big' }, 413);
        const body = JSON.parse(raw);
        const merged = merge(await getState(env), body && body.data);
        await putState(env, merged);
        return json(req, { data: merged });
      }
      if (path === '/state' && req.method === 'GET') return json(req, { data: await getState(env) });
      if (path === '/vapid' && req.method === 'GET') return json(req, { key: await cfg(env, 'vapid_pub') });
      if (path === '/subscribe' && req.method === 'POST') {
        const { sub, label } = await req.json();
        if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return json(req, { error: 'Bad subscription' }, 400);
        await env.DB.prepare('INSERT INTO subs(endpoint,keys,label,created) VALUES(?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET keys=excluded.keys, label=excluded.label').bind(sub.endpoint, JSON.stringify({ p256dh: sub.keys.p256dh, auth: sub.keys.auth }), String(label || '').slice(0, 60), Date.now()).run();
        return json(req, { ok: true });
      }
      if (path === '/subscribe' && req.method === 'DELETE') { const { endpoint } = await req.json(); await env.DB.prepare('DELETE FROM subs WHERE endpoint=?').bind(String(endpoint || '')).run(); return json(req, { ok: true }); }
      if (path === '/test-push' && req.method === 'POST') return json(req, await pushAll(env, { title: 'Task Card', body: 'Notifications are working.', url: '/task-card/', tag: 'test' }));
      if (path === '/digest-now' && req.method === 'POST') { const D = await getState(env), d = digest(D, london(Date.now()).date); return json(req, d ? await pushAll(env, { ...d, tag: 'digest' }) : { sent: 0, note: 'Nothing due or overdue today' }); }
      return json(req, { error: 'Not found' }, 404);
    } catch (e) { return json(req, { error: 'Server error' }, 500); }
  },
  async scheduled(event, env, ctx) { const now = Date.now(); ctx.waitUntil(tick(env, now)); ctx.waitUntil(learn(env, london(now)).catch(e => console.error('platforms', e && e.message))); }
};
