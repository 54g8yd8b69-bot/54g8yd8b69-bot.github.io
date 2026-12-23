// Task Card API: pure logic shared by the Worker and its tests (no Cloudflare bindings in here).
// The list itself is the same shape Task Card keeps on the phone: {v, rota, dueDays, cats, digestAt, setUpdated, letters, misc, del}.
// Every letter and to-do carries `updated` (ms); deletions are kept for a while in `del` (id -> ms) so devices can merge.

// The rota starts empty and is typed in Settings: this code is public, so no clinics or colleagues' names in it.
export const AI_PER_DAY = 100; // dictations the AI sorts per day; any more go to Inbox as said, so a leaked code or a looping Shortcut can't run up a bill
export const TYPES = ['Clinic letter to GDP', 'Referral', 'Discharge to GDP', 'Patient letter', 'Treatment plan', 'Results letter', 'MDT / case summary'];
export const DEF_CATS = ['Clinical admin', 'Teaching', 'Research & audit', 'Training & CPD', 'Apps & projects', 'Personal'];
export const INBOX = 'Inbox';
const STATUSES = ['todo', 'drafted', 'checking', 'sent'];
// CHI and NHS numbers are ten digits, often written 3-3-4 or 6-4
export const IDRX = /\b\d{3}[\s-]?\d{3}[\s-]?\d{4}\b/;
const TOMB_DAYS = 90;

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n || 300) : '');
const pad = n => String(n).padStart(2, '0');
export const okDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
export const okRemind = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && okDate(s.slice(0, 10)) && +s.slice(11, 13) < 24 && +s.slice(14, 16) < 60;
const okTime = s => typeof s === 'string' && /^\d{2}:\d{2}$/.test(s) && +s.slice(0, 2) < 24 && +s.slice(3) < 60;
export const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const weekday = s => new Date(s + 'T12:00:00Z').getUTCDay();
let idn = 0;
export const uid = () => Date.now().toString(36) + (idn++).toString(36) + Math.random().toString(36).slice(2, 7);

export function blank() { return { v: 1, rota: {}, dueDays: 7, cats: DEF_CATS.slice(), digestAt: '07:45', setUpdated: 0, letters: [], misc: [], del: {} }; }

export function norm(o) {
  const b = blank(); if (!o || typeof o !== 'object') return b;
  if (o.rota && typeof o.rota === 'object') { b.rota = {}; for (let d = 0; d < 7; d++) { const a = Array.isArray(o.rota[d]) ? o.rota[d].map(x => str(x, 80).trim()).filter(Boolean) : []; if (a.length) b.rota[d] = a; } }
  if (Number.isFinite(+o.dueDays) && +o.dueDays >= 0 && +o.dueDays <= 60) b.dueDays = Math.round(+o.dueDays);
  if (Array.isArray(o.cats)) { const c = [...new Set(o.cats.map(x => str(x, 40).trim()).filter(Boolean))].slice(0, 20); if (c.length) b.cats = c; }
  if (o.digestAt === '' || okTime(o.digestAt)) b.digestAt = o.digestAt;
  b.setUpdated = +o.setUpdated || 0;
  if (Array.isArray(o.letters)) b.letters = o.letters.filter(l => l && okDate(l.date) && str(l.clinic).trim()).map(l => ({
    id: str(l.id, 40) || uid(), date: l.date, clinic: str(l.clinic, 80), type: str(l.type, 80) || 'Letter', ref: str(l.ref, 120),
    due: okDate(l.due) ? l.due : '', status: STATUSES.includes(l.status) ? l.status : 'todo', note: str(l.note, 600),
    created: +l.created || Date.now(), done: +l.done || 0, updated: +l.updated || +l.created || 0, src: l.src === 'voice' ? 'voice' : ''
  }));
  if (Array.isArray(o.misc)) b.misc = o.misc.filter(m => m && str(m.text).trim()).map(m => ({
    id: str(m.id, 40) || uid(), text: str(m.text, 300), due: okDate(m.due) ? m.due : '', remind: okRemind(m.remind) ? m.remind : '',
    cat: str(m.cat, 40), star: !!m.star, created: +m.created || Date.now(), done: +m.done || 0, updated: +m.updated || +m.created || 0, src: m.src === 'voice' ? 'voice' : ''
  }));
  if (o.del && typeof o.del === 'object') for (const [k, v] of Object.entries(o.del)) if (typeof k === 'string' && k.length <= 40 && +v > 0) b.del[k] = +v;
  return b;
}

// Merge two copies of the list: each item keeps its newest version, a deletion wins over any older edit,
// settings (rota, due days, categories, digest time) come from whichever copy changed them last.
export function merge(a, b, now) {
  a = norm(a); b = norm(b); now = now || Date.now();
  // neither changed: the one that has a rota, so a new or cleared device can't blank it
  const out = a.setUpdated === b.setUpdated ? (Object.keys(b.rota).length || !Object.keys(a.rota).length ? b : a) : a.setUpdated > b.setUpdated ? a : b;
  const m = { v: 1, rota: out.rota, dueDays: out.dueDays, cats: out.cats, digestAt: out.digestAt, setUpdated: Math.max(a.setUpdated, b.setUpdated), letters: [], misc: [], del: {} };
  const cut = now - TOMB_DAYS * 864e5;
  for (const src of [a.del, b.del]) for (const [k, v] of Object.entries(src)) if (v > cut && (!m.del[k] || m.del[k] < v)) m.del[k] = v;
  for (const key of ['letters', 'misc']) {
    const map = new Map(), order = [];
    for (const it of a[key].concat(b[key])) { const p = map.get(it.id); if (!p) { map.set(it.id, it); order.push(it.id); } else if (it.updated >= p.updated) map.set(it.id, it); }
    m[key] = order.map(id => map.get(id)).filter(it => !(m.del[it.id] >= it.updated));
  }
  return m;
}

/* ---------------------------------------------------------------- London time */
const LF = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function london(ms) {
  const p = Object.fromEntries(LF.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
// 'YYYY-MM-DDTHH:MM' London wall-clock time -> UTC ms
export function londonToUtc(s) {
  const guess = Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16));
  const off = ms => { const l = london(ms); return Date.UTC(+l.date.slice(0, 4), +l.date.slice(5, 7) - 1, +l.date.slice(8, 10), +l.time.slice(0, 2), +l.time.slice(3, 5)) - ms; };
  let t = guess - off(guess); t = guess - off(t); return t;
}

/* ---------------------------------------------------------------- reminders and the morning digest */
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const nice = s => `${DAYS[weekday(s)]} ${+s.slice(8, 10)} ${MONTHS[+s.slice(5, 7) - 1]}`;
export const niceRemind = s => `${nice(s.slice(0, 10))} ${s.slice(11)}`;

// to-dos whose reminder time has come (within the last 6 hours, so a missed run still fires but old ones don't)
export function dueReminders(D, nowMs) {
  return D.misc.filter(m => !m.done && m.remind).map(m => ({ m, at: londonToUtc(m.remind) }))
    .filter(x => x.at <= nowMs + 30e3 && x.at > nowMs - 6 * 36e5)
    .map(x => ({ key: `r:${x.m.id}:${x.m.remind}`, title: '⏰ ' + x.m.text.slice(0, 120), body: [x.m.cat, x.m.due ? 'due ' + nice(x.m.due) : ''].filter(Boolean).join(' · ') || 'Task Card reminder', url: '/task-card/#misc' }));
}

export function digest(D, today) {
  const out = D.letters.filter(l => l.status !== 'sent');
  const lOver = out.filter(l => l.due && l.due < today), lToday = out.filter(l => l.due === today);
  const open = D.misc.filter(m => !m.done);
  const mOver = open.filter(m => m.due && m.due < today), mToday = open.filter(m => m.due === today);
  const n = lOver.length + lToday.length + mOver.length + mToday.length;
  if (!n) return null;
  const parts = [];
  if (lOver.length) parts.push(`${lOver.length} letter${lOver.length > 1 ? 's' : ''} overdue`);
  if (lToday.length) parts.push(`${lToday.length} letter${lToday.length > 1 ? 's' : ''} due today`);
  if (mOver.length) parts.push(`${mOver.length} to-do${mOver.length > 1 ? 's' : ''} overdue`);
  if (mToday.length) parts.push(`${mToday.length} to-do${mToday.length > 1 ? 's' : ''} due today`);
  const items = mOver.concat(mToday).map(m => m.text).concat(lOver.concat(lToday).map(l => `${l.type}${l.ref ? ' (' + l.ref + ')' : ''}`)).slice(0, 4);
  return { title: `Task Card · ${nice(today)}`, body: parts.join(' · ') + (items.length ? '\n' + items.map(t => '• ' + t.slice(0, 70)).join('\n') : ''), url: '/task-card/' };
}

// Numbers only, for the public GET /counts (the iPhone widget). No text, initials, clinics or dates ever leave here.
// Same rules as Task Card's dashboard: letters = not yet sent (with supervisor included), overdue = not sent and past due.
export function counts(D, today) {
  const out = D.letters.filter(l => l.status !== 'sent'), open = D.misc.filter(m => !m.done);
  const n = (a, f) => a.filter(f).length;
  return {
    letters: out.length,
    overdue: n(out, l => l.due && l.due < today),
    supervisor: n(out, l => l.status === 'checking'),
    misc: open.length,
    miscOverdue: n(open, m => m.due && m.due < today),
  };
}

/* ---------------------------------------------------------------- dictation */
export function aiRequest(text, D, nowMs) {
  const t = london(nowMs), cal = [];
  for (let i = -7; i <= 21; i++) { const d = addDays(t.date, i); const cl = D.rota[weekday(d)] || []; cal.push(`${d} ${DAYS[weekday(d)]}${i === 0 ? ' (TODAY)' : i === -1 ? ' (yesterday)' : i === 1 ? ' (tomorrow)' : ''}${cl.length ? ' — clinics: ' + cl.join(', ') : ''}`); }
  const cats = D.cats.concat(INBOX);
  const system = `You file dictated tasks for a UK dental core trainee into his Task Card. It is ${t.time} on ${nice(t.date)} (${t.date}), Europe/London.
Calendar (date, weekday, his clinics that day):
${cal.join('\n')}

Decide:
- kind: "letter" if the task is to write, dictate or send a clinical letter, referral, discharge, report or treatment plan for a patient seen in clinic; otherwise "todo".
- title: for a todo, a short imperative to-do in UK English (e.g. "Email lab about UL6 crown"). Keep tooth notation as said (UL6, LR4). Keep any initials or slot times as said. Never invent names.
- category (todo only): one of ${JSON.stringify(cats)}. Use "${INBOX}" only if nothing fits.
- due: "YYYY-MM-DD" if a deadline or day is said ("by Friday", "tomorrow", "next week" = Monday of next week), else "". Pick dates from the calendar above; never a date before today.
- remind: "YYYY-MM-DDTHH:MM" (24 h) only if he asks to be reminded or gives a clock time ("remind me at 4", "at 9 tomorrow"). "Remind me tomorrow" with no time = 09:00. "this afternoon" = 14:00, "this evening" = 18:00. Otherwise "".
- star: true only if he says it is urgent or important.
- For letters: letter_clinic_date = the date of the clinic the patient was seen in (from the calendar; "today's clinic" = today, "Tuesday's clinic" = the most recent Tuesday on or before today, unless he clearly means a future one); letter_clinic = that day's clinic name from the calendar, choosing the one he names; letter_type = one of ${JSON.stringify(TYPES)} or a short type of his own; letter_ref = the short reference he gives (initials, slot time, tooth), else "".`;
  const schema = {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['todo', 'letter'] }, title: { type: 'string' }, category: { type: 'string', enum: cats },
      due: { type: 'string' }, remind: { type: 'string' }, star: { type: 'boolean' },
      letter_clinic_date: { type: 'string' }, letter_clinic: { type: 'string' }, letter_type: { type: 'string' }, letter_ref: { type: 'string' }
    },
    required: ['kind', 'title', 'category', 'due', 'remind', 'star', 'letter_clinic_date', 'letter_clinic', 'letter_type', 'letter_ref']
  };
  return { messages: [{ role: 'system', content: system }, { role: 'user', content: text }], response_format: { type: 'json_schema', json_schema: schema }, temperature: 0.1, max_tokens: 400 };
}

const clean = s => str(s, 300).replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

// Turn the model's answer (or nothing, if the model failed) into a Task Card item. Everything is checked here, not trusted.
export function toItem(text, ai, D, nowMs) {
  const today = london(nowMs).date, now = nowMs;
  const raw = cap(clean(text));
  const r = ai && typeof ai === 'object' ? ai : {};
  const due = okDate(r.due) && r.due >= today ? r.due : '';
  let remind = okRemind(r.remind) ? r.remind : '';
  if (remind && londonToUtc(remind) < now - 5 * 6e4) remind = '';
  if (r.kind === 'letter') {
    let date = okDate(r.letter_clinic_date) ? r.letter_clinic_date : '';
    if (!date || date > addDays(today, 21)) date = today;
    const day = D.rota[weekday(date)] || [];
    let clinic = clean(r.letter_clinic).slice(0, 80);
    if (!clinic || (day.length && !day.some(c => c.toLowerCase() === clinic.toLowerCase()))) clinic = day.length ? (day.find(c => clinic && c.toLowerCase().includes(clinic.toLowerCase())) || day[0]) : (clinic || 'Clinic');
    else clinic = day.find(c => c.toLowerCase() === clinic.toLowerCase()) || clinic;
    const type = clean(r.letter_type).slice(0, 80) || 'Clinic letter to GDP';
    const ref = clean(r.letter_ref).slice(0, 120);
    return { kind: 'letter', item: { id: uid(), date, clinic, type: TYPES.find(t => t.toLowerCase() === type.toLowerCase()) || cap(type), ref, note: 'Dictated: ' + raw.slice(0, 280), due: due || addDays(date, D.dueDays), status: 'todo', created: now, done: 0, updated: now, src: 'voice' } };
  }
  const cats = D.cats.concat(INBOX);
  const cat = cats.find(c => c.toLowerCase() === String(r.category || '').toLowerCase()) || INBOX;
  const title = cap(clean(r.title)) || raw;
  return { kind: 'todo', item: { id: uid(), text: title.slice(0, 300), due, remind, cat, star: !!r.star, created: now, done: 0, updated: now, src: 'voice' } };
}

export function confirmText(res) {
  const it = res.item;
  if (res.kind === 'letter') return `✓ Letter: ${it.type}${it.ref ? ' · ' + it.ref : ''} — ${it.clinic}, ${nice(it.date)} (due ${nice(it.due)})`;
  return `✓ ${it.cat}: ${it.text}${it.due ? ' — due ' + nice(it.due) : ''}${it.remind ? ' — reminder ' + niceRemind(it.remind) : ''}${it.star ? ' ★' : ''}`;
}
