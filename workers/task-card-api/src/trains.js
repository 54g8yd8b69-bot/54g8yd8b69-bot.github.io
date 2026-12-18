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
  if (!ROUTES[dir]) return { status: 400, body: { error: 'dir must be out or back' } };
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
