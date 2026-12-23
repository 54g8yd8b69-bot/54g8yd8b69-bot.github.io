// Live trains between Haymarket and Glasgow Queen Street, for the iPhone Home Screen widget.
// The National Rail key (Rail Data Marketplace, "Live Departure Board") is the Worker secret RDM_KEY;
// it never leaves here. Only these two fixed routes are served, so the route is no open proxy.
export const ROUTES = { out: ['HYM', 'GLQ'], back: ['GLQ', 'HYM'] };
const BASE = 'https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120/GetDepBoardWithDetails/';

const clean = s => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const hhmm = s => (/^\d\d:\d\d$/.test(String(s || '')) ? String(s) : null);

// One message of nrccMessages can be a string or {Value} / {value} / {xhtmlMessage}.
const message = m => clean(typeof m === 'string' ? m : m && (m.Value ?? m.value ?? m.xhtmlMessage ?? m.message));

export function shapeBoard(raw, toCrs) {
  const list = Array.isArray(raw?.trainServices) ? raw.trainServices : [];
  const trains = list.filter(s => !s.serviceType || s.serviceType === 'train').map(s => {
    const stops = (Array.isArray(s.subsequentCallingPoints) ? s.subsequentCallingPoints : []).flatMap(g => (Array.isArray(g?.callingPoint) ? g.callingPoint : []));
    const stop = stops.find(c => c?.crs === toCrs) || null;
    const etd = clean(s.etd);
    const len = Number(s.length);
    return {
      std: hhmm(s.std),
      etd: etd || null, // "On time", "07:52", "Delayed" or "Cancelled"
      cancelled: !!s.isCancelled || /cancel/i.test(etd),
      plat: s.platform ? clean(s.platform) : null,
      arr: hhmm(stop?.st),
      arrEt: stop?.et ? clean(stop.et) : null,
      dest: clean(s.destination?.[0]?.locationName) || null,
      coaches: Number.isInteger(len) && len > 0 ? len : null,
      reason: clean(s.cancelReason || s.delayReason).slice(0, 120) || null,
    };
  }).filter(t => t.std);
  const msgs = Array.isArray(raw?.nrccMessages) ? raw.nrccMessages.map(message).filter(Boolean) : [];
  return { from: clean(raw?.locationName) || null, to: clean(raw?.filterLocationName) || null, trains, notice: msgs[0] ? msgs[0].slice(0, 200) : null };
}

// Returns {status, body}. Upstream trouble is a 5xx, never a 4xx: the iPhone refuses a widget whose GET gets a 4xx.
export async function board(env, dir, fetchImpl = fetch) {
  if (!Object.hasOwn(ROUTES, dir)) return { status: 400, body: { error: 'dir must be out or back' } };
  if (!env.RDM_KEY) return { status: 503, body: { error: 'No National Rail key yet (Worker secret RDM_KEY)' } };
  const [from, to] = ROUTES[dir];
  let r;
  try { r = await fetchImpl(BASE + from + '?numRows=10&filterCrs=' + to + '&filterType=to&timeWindow=120', { headers: { 'x-apikey': env.RDM_KEY } }); }
  catch (e) { return { status: 502, body: { error: 'Could not reach National Rail' } }; }
  if (r.status === 401 || r.status === 403) return { status: 502, body: { error: 'National Rail refused the key' } };
  if (!r.ok) return { status: 502, body: { error: 'National Rail HTTP ' + r.status } };
  let raw;
  try { raw = await r.json(); } catch (e) { return { status: 502, body: { error: 'National Rail sent no JSON' } }; }
  return { status: 200, body: { dir, ...shapeBoard(raw, to), at: Date.now() } };
}

/* ------------------------------------------------------- expected platforms
   National Rail holds many platforms back until shortly before departure. The cron run logs the platform each
   train was confirmed on, and a train with none yet gets the one it usually has: same route, booked time,
   destination and kind of day. It is a guess from past days, sent apart from the confirmed platform (expPlat). */
const DAYS_BACK = 42, MIN_DAYS = 2, MIN_SHARE = 0.6;
const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const dayKind = date => { const d = new Date(date + 'T12:00:00Z').getUTCDay(); return d === 0 ? 'sun' : d === 6 ? 'sat' : 'week'; };
// The day a listed train runs: tomorrow for an after-midnight train on a late evening board, yesterday the other way round.
export const runDate = (std, now) => (now.time >= '18:00' && std < '06:00' ? addDays(now.date, 1) : now.time < '06:00' && std >= '18:00' ? addDays(now.date, -1) : now.date);

let ready = false;
async function table(env) {
  if (ready) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS platforms(dir TEXT, date TEXT, kind TEXT, std TEXT, dest TEXT, plat TEXT NOT NULL, PRIMARY KEY(dir,date,std,dest))').run();
  ready = true;
}

// A later sighting on the same day replaces the earlier one, so a platform change counts as the final platform.
export async function record(env, dir, trains, now) {
  await table(env);
  const rows = trains.filter(t => t.plat && !t.cancelled).map(t => { const date = runDate(t.std, now);
    return env.DB.prepare('INSERT INTO platforms(dir,date,kind,std,dest,plat) VALUES(?,?,?,?,?,?) ON CONFLICT(dir,date,std,dest) DO UPDATE SET plat=excluded.plat').bind(dir, date, dayKind(date), t.std, t.dest || '', t.plat); });
  if (rows.length) await env.DB.batch(rows);
  return rows.length;
}

// rows: [{std, dest, kind, plat, n}], n = days. Returns {plat, days, of} or null when past days don't agree enough.
export function usual(rows, std, dest, kind) {
  const m = rows.filter(r => r.std === std && r.dest === (dest || '') && r.kind === kind);
  const of = m.reduce((a, r) => a + r.n, 0), top = m.reduce((a, r) => (!a || r.n > a.n ? r : a), null);
  return top && top.n >= MIN_DAYS && top.n / of >= MIN_SHARE ? { plat: top.plat, days: top.n, of } : null;
}

export async function addExpected(env, dir, trains, now) {
  const need = t => !t.plat && !t.cancelled;
  if (!trains.some(need)) return trains;
  await table(env);
  const q = await env.DB.prepare('SELECT std,dest,kind,plat,COUNT(*) AS n FROM platforms WHERE dir=? AND date>=? AND date<? GROUP BY std,dest,kind,plat').bind(dir, addDays(now.date, -DAYS_BACK), now.date).all();
  return trains.map(t => { const u = need(t) ? usual(q.results || [], t.std, t.dest, dayKind(runDate(t.std, now))) : null; return u ? { ...t, expPlat: u.plat, expDays: u.days, expOf: u.of } : t; });
}

export async function learn(env, now, fetchImpl = fetch) {
  if (!env.RDM_KEY || (now.time >= '01:30' && now.time < '05:00')) return; // no trains
  for (const dir of Object.keys(ROUTES)) {
    const { status, body } = await board(env, dir, fetchImpl);
    if (status === 200) await record(env, dir, body.trains, now);
  }
  await table(env);
  await env.DB.prepare('DELETE FROM platforms WHERE date<?').bind(addDays(now.date, -60)).run();
}
