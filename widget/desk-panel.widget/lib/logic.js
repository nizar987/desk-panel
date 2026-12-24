// Pure helpers for the desk panel widget. No DOM here, so `node --test tests/` can check them.
// Functions that make text take t from tr(lang) in i18n.js; they default to Indonesian.
import { tr } from './i18n.js';

const ID = tr('id');

// What the minimal pill may show, by category, in the order it shows them. Agents and daily go on the pill's
// top line, the Mac's numbers on the line below. Same items as PILL_ITEMS in bridge/settings.js.
export const PILL_GROUPS = [
  ['agent', ['status', 'quota', 'ci']],
  ['daily', ['prayer', 'meeting', 'focus', 'music']],
  ['mac', ['cpu', 'ram', 'disk', 'net', 'batt']],
];
export const PILL_ITEMS = PILL_GROUPS.flatMap(([, items]) => items);
export const PILL_MAX = 7;
export const PILL_DEFAULT = ['status', 'quota', 'prayer', 'music', 'cpu', 'batt'];

// Turns one item on or off; a new item past PILL_MAX is refused. Keeps the PILL_ITEMS order.
export function togglePill(sel, key) {
  if (!PILL_ITEMS.includes(key)) return sel;
  if (!sel.includes(key) && sel.length >= PILL_MAX) return sel;
  const next = sel.includes(key) ? sel.filter(k => k !== key) : [...sel, key];
  return PILL_ITEMS.filter(k => next.includes(k));
}

export const ORDER = { permission: 0, working: 1, you: 2, done: 3 };
export const STATUS = { // [text key, colour]
  permission: ['st_permission', 'var(--wait)'],
  working: ['st_working', 'var(--work)'],
  you: ['st_you', 'var(--you)'],
  done: ['st_done', 'var(--done)'],
};
export const HOLD_MS = 3000; // a new mood must hold this long before Tawar switches (izin is instant)

// Usage limits: the pill warns from QUOTA_WARN, and from QUOTA_HOT the pill turns red and Tawar gets dizzy.
export const QUOTA_WARN = 80;
export const QUOTA_HOT = 90;

// The fullest usage window across agents, leaving out an account other than the one in use: { agent, pct, span }, or null when the bridge reports none.
export function topQuota(bridge) {
  const all = (bridge && Array.isArray(bridge.quota) ? bridge.quota : []).filter(q => q.active !== false)
    .flatMap(q => (Array.isArray(q.windows) ? q.windows : []).map(w => ({ agent: q.agent, pct: w.pct, span: w.span })));
  return all.reduce((top, w) => (!top || w.pct > top.pct ? w : top), null);
}

// CI runs and jobs: [text key, colour, glyph]. The glyph's shape tells the status apart without its colour.
export const CI_STATUS = {
  failed: ['ci_failed', 'var(--hot)', '✕'],
  running: ['ci_running', 'var(--work)', '●'],
  queued: ['ci_queued', 'var(--you)', '○'],
  cancelled: ['ci_cancelled', 'var(--mute)', '–'],
  success: ['ci_success', 'var(--done)', '✓'],
};
const CI_ORDER = { failed: 0, running: 1, queued: 2, cancelled: 3, success: 4 };

// Failed first, then running, queued, cancelled, passed; newest first within each. Unknown statuses are left out.
export const sortRuns = runs => (Array.isArray(runs) ? runs : [])
  .filter(r => r && r.status in CI_ORDER)
  .sort((a, b) => CI_ORDER[a.status] - CI_ORDER[b.status] || b.updatedAt - a.updatedAt);

// The pill's CI item: { kind: 'failed', repo } | { kind: 'running', n } | { kind: 'success' }, or null without runs.
export function ciPill(ci) {
  const runs = sortRuns(ci && ci.runs);
  if (!runs.length) return null;
  if (runs[0].status === 'failed') return { kind: 'failed', repo: runs[0].repo };
  const n = runs.filter(r => r.status === 'running' || r.status === 'queued').length;
  return n ? { kind: 'running', n } : { kind: 'success' };
}

export const quotaClass = pct => (pct >= QUOTA_HOT ? 'hot' : pct >= QUOTA_WARN ? 'warn' : '');

export function baseMood({ cpu = 0, batt = null, music = null, bridge = null, hour = 12 }) {
  if (bridge && bridge.pending.length) return 'izin';
  if (cpu >= 85) return 'panik';
  if (batt && batt.pct < 20 && !batt.ac) return 'lapar';
  const top = topQuota(bridge);
  if (top && top.pct >= QUOTA_HOT) return 'pusing';
  if (bridge && bridge.sessions.some(s => s.status === 'working')) return 'fokus';
  if (bridge && bridge.focus && bridge.focus.phase === 'focus') return 'fokus';
  if (music && music.playing) return 'joget';
  if (hour >= 23 || hour < 5) return 'ngantuk';
  if (cpu >= 50) return 'sibuk';
  return 'santai';
}

export function nextMood(prev, cand, now) {
  const instant = cand === 'izin' || prev.shown === 'izin';
  if (cand !== prev.cand) return instant ? { shown: cand, cand, since: now } : { ...prev, cand, since: now };
  return instant || now - prev.since >= HOLD_MS ? { ...prev, shown: cand } : prev;
}

// A panel shrunk by hand stays small, except for a new permission request or an adzan that starts: their buttons
// must be in reach. prev and next are the bridge states of two polls (null while the bridge is down).
export function stayMin(min, prev, next) {
  const firstId = b => (b && b.pending[0] ? b.pending[0].id : null);
  const playing = b => Boolean(b && b.prayer && b.prayer.playing);
  return min && (firstId(next) === null || firstId(next) === firstId(prev)) && !(playing(next) && !playing(prev));
}

export const sortSessions = list =>
  [...list].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.updated - a.updated);

export function summary(bridge, t = ID) {
  if (!bridge) return [t('bridgeDown'), 'var(--hot)'];
  const count = st => bridge.sessions.filter(s => s.status === st).length;
  if (bridge.pending.length) return [t('needPermission', bridge.pending.length), 'var(--wait)'];
  if (count('working')) return [t('nWorking', count('working')), 'var(--work)'];
  if (count('you')) return [t('nWaiting', count('you')), 'var(--you)'];
  return [t('allGood'), 'var(--done)'];
}

export function caption(mood, { bridge, batt }, t = ID) {
  const req = bridge && bridge.pending[0];
  const working = bridge ? bridge.sessions.filter(s => s.status === 'working').length : 0;
  if (mood === 'izin') return req ? t('m_izinFrom', req.agent) : t('m_izin');
  if (mood === 'lapar') return t('m_lapar', batt ? batt.pct : '?');
  if (mood === 'fokus') return working ? t('m_fokus', working) : t('m_timer');
  const top = topQuota(bridge);
  if (mood === 'pusing' && top && top.pct >= QUOTA_HOT) return t('m_quota', top.agent, Math.max(0, Math.round(100 - top.pct)));
  const key = `m_${mood}`;
  const text = t(key);
  return text === key ? '' : text;
}

export const captionColor = mood =>
  ({ izin: 'var(--wait)', panik: 'var(--hot)', lapar: 'var(--hot)', fokus: 'var(--work)', senang: 'var(--done)', angguk: 'var(--done)', geleng: 'var(--hot)' }[mood] || 'var(--you)');

export function dur(ms, t = ID) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}${t('u_hour')} ${m % 60}${t('u_min')}` : `${m}${t('u_min')} ${String(s % 60).padStart(2, '0')}${t('u_sec')}`;
}

export const rate = (bps, t = ID) =>
  (bps >= 1048576 ? `${(bps / 1048576).toFixed(1)} MB/${t('u_rate')}` : `${Math.round(bps / 1024)} KB/${t('u_rate')}`);
export const level = pct => (pct >= 90 ? 'hi' : pct >= 70 ? 'mid' : '');

// Turns two cumulative byte samples into bytes per second.
export function netRates(prev, net, now) {
  if (!net) return { sample: null, rates: null };
  const sample = { ...net, at: now };
  if (!prev || prev.iface !== net.iface || now <= prev.at) return { sample, rates: [0, 0] };
  const dt = (now - prev.at) / 1000;
  return { sample, rates: [Math.max(0, (net.rx - prev.rx) / dt), Math.max(0, (net.tx - prev.tx) / dt)] };
}

export const askTitle = (tool, t = ID) => {
  const key = `a_${tool}`;
  const text = t(key);
  return text === key ? t('useTool', tool) : text;
};

// Diff line sign (from the bridge) -> CSS class. The sign itself stays visible, so colour is never the only cue.
export const DIFF_CLASS = { '+': 'add', '-': 'del', ' ': 'ctx', '…': 'gap' };

// What focus.sh needs to bring a session's terminal forward, or null when the row is not clickable. Everything is
// checked, because it goes into a shell command. Mac: app id and tty; Windows and Linux: the processes above the agent.
export function focusArgs(s) {
  if (/^\d{1,10}(,\d{1,10}){0,15}$/.test(String(s.pids || ''))) return `pids ${s.pids}`;
  const ok = /^[A-Za-z0-9.-]{1,80}$/.test(String(s.app || '')) && (!s.tty || /^ttys\d{1,4}$/.test(String(s.tty)));
  return ok ? `${s.app} ${s.tty || ''}`.trim() : null;
}

// Clock text: 15.19 in Indonesian, 15:19 in English.
export const clock = (minutes, lang = 'id') =>
  [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(lang === 'en' ? ':' : '.');

// Minutes after midnight of `now`, for marking the prayer times that have passed.
export const minuteOfDay = now => { const d = new Date(now); return d.getHours() * 60 + d.getMinutes(); };

// Activity tab: the charts keep the last HIST samples, one per second.
export const HIST = 60;
export const pushHist = (list, v) => [...list.slice(1 - HIST), v];
export const sortApps = apps => [...(apps || [])].sort((a, b) => b.cpu - a.cpu || b.mem - a.mem);
export const bytes = b => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : `${Math.round(b / 2 ** 20)} MB`);
export const pct = v => `${v < 10 ? v.toFixed(1) : Math.round(v)}%`;

// Usage window length in minutes -> "5 jam", "7 hari", or hours for any other length.
export const spanLabel = (span, t = ID) => (span === 10080 ? t('q_7d') : span === 300 ? t('q_5h') : t('q_hours', Math.round(span / 60)));

// When a window resets: the clock on the same day, otherwise the short weekday too.
export function resetText(resetsAt, now, lang = 'id', t = ID) {
  const at = new Date(resetsAt);
  const hm = clock(minuteOfDay(resetsAt), lang);
  return at.toDateString() === new Date(now).toDateString() ? hm : `${at.toLocaleDateString(t('locale'), { weekday: 'short' })} ${hm}`;
}

// Question picks: sel holds one list of option indexes per question. A single-choice question keeps the last pick,
// a multiple-choice one toggles it.
export function pick(sel, q, i, multi) {
  const cur = sel[q] || [];
  const next = multi ? (cur.includes(i) ? cur.filter(n => n !== i) : [...cur, i].sort((a, b) => a - b)) : [i];
  return Array.from({ length: Math.max(sel.length, q + 1) }, (_, k) => (k === q ? next : sel[k] || []));
}

// Per question its picked options and, last, the typed answer: [[0], [1, 'my own words']].
export const answersFrom = (sel, texts, questions) => questions.map((_, k) => {
  const text = (texts[k] || '').trim();
  return [...(sel[k] || []), ...(text ? [text] : [])];
});

export const answered = answers => answers.every(a => a.length > 0);

// Answers -> the argument decide.sh takes: base64url JSON, whose letters need no quoting in a shell.
export const packAnswers = answers => btoa(Array.from(new TextEncoder().encode(JSON.stringify(answers)), b => String.fromCharCode(b)).join(''))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Hijri date from the Umm al-Qura calendar, offline: { text, month } (month 9 is Ramadan). Kemenag fixes its months
// by sighting, so its date can differ by a day. null where the engine lacks that calendar (Intl would quietly fall
// back to the Gregorian one).
// Only the numbers come from Intl: Android's WebView has the calendar but not its month names ("July 14, 1448 BC").
const HIJRI_MONTHS = {
  id: ['Muharam', 'Safar', 'Rabiulawal', 'Rabiulakhir', 'Jumadilawal', 'Jumadilakhir', 'Rajab', 'Syakban', 'Ramadan', 'Syawal', 'Zulkaidah', 'Zulhijah'],
  en: ['Muharram', 'Safar', 'Rabiʻ I', 'Rabiʻ II', 'Jumada I', 'Jumada II', 'Rajab', 'Shaʻban', 'Ramadan', 'Shawwal', 'Dhuʻl-Qiʻdah', 'Dhuʻl-Hijjah'],
};
export function hijri(now, lang = 'id') {
  const fmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', year: 'numeric' });
  if (fmt.resolvedOptions().calendar !== 'islamic-umalqura') return null;
  const { day, month, year } = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]));
  const name = HIJRI_MONTHS[lang === 'en' ? 'en' : 'id'][month - 1];
  return { text: lang === 'en' ? `${name} ${day}, ${year} AH` : `${day} ${name} ${year} H`, month: Number(month) };
}

export const IMSAK_MIN = 10; // Kemenag: imsak is 10 minutes before Subuh

// During Ramadan: imsak before dawn, then iftar at Maghrib, then tomorrow's imsak. times and nowMin are minutes of
// the day; today / tomorrow say whether that day is a fasting day. left is in minutes; null when nothing is due.
// shortcut: tomorrow's imsak uses today's Subuh, at most a minute off; pass tomorrow's times if that ever matters.
export function fastCountdown(times, nowMin, today, tomorrow) {
  const imsak = times.fajr - IMSAK_MIN;
  if (today && nowMin < imsak) return { kind: 'imsak', at: imsak, left: imsak - nowMin };
  if (today && nowMin < times.maghrib) return { kind: 'iftar', at: times.maghrib, left: times.maghrib - nowMin };
  if (tomorrow && nowMin >= times.maghrib) return { kind: 'imsakTomorrow', at: imsak, left: imsak + 1440 - nowMin };
  return null;
}

// The next calendar event turns the pill yellow this long before it starts.
export const EVENT_SOON_MS = 10 * 60_000;
export const eventSoon = (ev, now) => Boolean(ev && ev.start - now <= EVENT_SOON_MS);
