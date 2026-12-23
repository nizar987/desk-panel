import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../widget/desk-panel.widget/lib/logic.js';

const bridge = (sessions = [], pending = []) => ({ sessions, pending });

test('mood priority: permission, then panic, hunger and the rest', () => {
  assert.equal(L.baseMood({ cpu: 95, bridge: bridge([], [{}]) }), 'izin');
  assert.equal(L.baseMood({ cpu: 95, batt: { pct: 5, charging: false } }), 'panik');
  assert.equal(L.baseMood({ cpu: 10, batt: { pct: 5, charging: false } }), 'lapar');
  assert.equal(L.baseMood({ cpu: 10, batt: { pct: 5, charging: true, ac: true }, bridge: bridge([{ status: 'working' }]) }), 'fokus');
  assert.equal(L.baseMood({ cpu: 10, batt: { pct: 5, charging: false, ac: true } }), 'santai', 'plugged in but held back: not hungry');
  assert.equal(L.baseMood({ music: { playing: true }, hour: 1 }), 'joget');
  assert.equal(L.baseMood({ music: { playing: false }, hour: 1 }), 'ngantuk');
  assert.equal(L.baseMood({ hour: 23 }), 'ngantuk');
  assert.equal(L.baseMood({ cpu: 60 }), 'sibuk');
  assert.equal(L.baseMood({}), 'santai');
});

test('moods wait 3 s before switching, except izin', () => {
  let m = { shown: 'santai', cand: 'santai', since: 0 };
  m = L.nextMood(m, 'sibuk', 1000);
  assert.equal(m.shown, 'santai');
  m = L.nextMood(m, 'sibuk', 3999);
  assert.equal(m.shown, 'santai');
  m = L.nextMood(m, 'sibuk', 4000);
  assert.equal(m.shown, 'sibuk');
  m = L.nextMood(m, 'izin', 4100);
  assert.equal(m.shown, 'izin');
  m = L.nextMood(m, 'santai', 4200);
  assert.equal(m.shown, 'santai', 'leaving izin is instant too');
});

test('summary shows the single most important thing', () => {
  assert.equal(L.summary(null)[0], 'Bridge mati');
  assert.equal(L.summary(bridge([{ status: 'working' }], [{}, {}]))[0], '2 butuh izin');
  assert.equal(L.summary(bridge([{ status: 'working' }, { status: 'you' }]))[0], '1 bekerja');
  assert.equal(L.summary(bridge([{ status: 'you' }]))[0], '1 menunggu kamu');
  assert.equal(L.summary(bridge([{ status: 'done' }]))[0], 'Semua aman');
});

test('sessions sort by status, then newest', () => {
  const list = [{ status: 'done', updated: 1 }, { status: 'working', updated: 1 }, { status: 'working', updated: 5 }, { status: 'permission', updated: 0 }];
  assert.deepEqual(L.sortSessions(list).map(s => `${s.status}${s.updated}`), ['permission0', 'working5', 'working1', 'done1']);
});

test('formatters and network speed', () => {
  assert.equal(L.dur(192000), '3m 12d');
  assert.equal(L.dur(3 * 3600000 + 5 * 60000), '3j 5m');
  assert.equal(L.rate(2048), '2 KB/dtk');
  assert.equal(L.rate(3 * 1048576), '3.0 MB/dtk');
  const a = L.netRates(null, { iface: 'en0', rx: 1000, tx: 0 }, 1000);
  assert.deepEqual(a.rates, [0, 0]);
  const b = L.netRates(a.sample, { iface: 'en0', rx: 3000, tx: 500 }, 3000);
  assert.deepEqual(b.rates, [1000, 250]);
  assert.equal(L.netRates(b.sample, null, 4000).rates, null);
});

test('only safe terminal ids make a row clickable', () => {
  assert.equal(L.focusArgs({ app: 'com.apple.Terminal', tty: 'ttys003' }), 'com.apple.Terminal ttys003');
  assert.equal(L.focusArgs({ app: 'com.mitchellh.ghostty' }), 'com.mitchellh.ghostty');
  assert.equal(L.focusArgs({}), null);
  assert.equal(L.focusArgs({ app: 'x; rm -rf ~' }), null);
  assert.equal(L.focusArgs({ app: 'com.apple.Terminal', tty: '$(id)' }), null);
  assert.equal(L.focusArgs({ pids: '412,88' }), 'pids 412,88');
  assert.equal(L.focusArgs({ pids: '412;id' }), null);
});

test('activity history keeps the last HIST samples and apps sort by CPU then memory', () => {
  let h = [];
  for (let i = 0; i < L.HIST + 5; i++) h = L.pushHist(h, i);
  assert.equal(h.length, L.HIST);
  assert.deepEqual([h[0], h.at(-1)], [5, L.HIST + 4]);
  const apps = [{ name: 'a', cpu: 1, mem: 5 }, { name: 'b', cpu: 9, mem: 1 }, { name: 'c', cpu: 1, mem: 9 }];
  assert.deepEqual(L.sortApps(apps).map(a => a.name), ['b', 'c', 'a']);
  assert.deepEqual(L.sortApps(undefined), []);
  assert.equal(L.bytes(1.5 * 2 ** 30), '1.5 GB');
  assert.equal(L.bytes(300 * 2 ** 20), '300 MB');
  assert.deepEqual([L.pct(0.42), L.pct(42.4)], ['0.4%', '42%']);
});

test('usage limits: the fullest window wins, and from 90% Tawar is dizzy', () => {
  const b = { sessions: [], pending: [], quota: [{ agent: 'Claude', windows: [{ span: 300, pct: 20 }, { span: 10080, pct: 95 }] }, { agent: 'Codex', windows: [{ span: 300, pct: 85 }] }] };
  assert.deepEqual(L.topQuota(b), { agent: 'Claude', pct: 95, span: 10080 });
  assert.equal(L.topQuota({ sessions: [], pending: [] }), null);
  assert.deepEqual(L.topQuota({ quota: [{ agent: 'Claude', active: false, windows: [{ span: 300, pct: 99 }] }, b.quota[1]] }), { agent: 'Codex', pct: 85, span: 300 },
    'another account never warns');
  assert.equal(L.baseMood({ bridge: b }), 'pusing');
  assert.equal(L.caption('pusing', { bridge: b }), 'Kuota Claude tinggal 5%');
  assert.equal(L.caption('pusing', { bridge: { sessions: [], pending: [] } }), 'Pusiiing…');
  assert.deepEqual([95, 85, 50].map(L.quotaClass), ['hot', 'warn', '']);
  assert.deepEqual([300, 10080, 120].map(s => L.spanLabel(s)), ['5 jam', '7 hari', '2 jam']);
});

test('question picks: one choice replaces, many toggle; typed answers go last; packed for the shell', () => {
  let sel = L.pick([], 1, 2, true);
  assert.deepEqual(sel, [[], [2]]);
  sel = L.pick(sel, 1, 0, true);
  assert.deepEqual(sel, [[], [0, 2]]);
  assert.deepEqual(L.pick(sel, 1, 2, true), [[], [0]]);
  sel = L.pick(L.pick(sel, 0, 1, false), 0, 0, false);
  assert.deepEqual(sel, [[0], [0, 2]]);
  const answers = L.answersFrom(sel, { 1: " it's `$(id)` é ✓ " }, [{}, {}]);
  assert.deepEqual(answers, [[0], [0, 2, "it's `$(id)` é ✓"]]);
  assert.equal(L.answered(answers), true);
  assert.equal(L.answered(L.answersFrom([[0]], { 1: '  ' }, [{}, {}])), false);
  const packed = L.packAnswers(answers);
  assert.match(packed, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(JSON.parse(Buffer.from(packed, 'base64url').toString('utf8')), answers);
});

test('pill picks: on and off in a fixed order, and no more than PILL_MAX', () => {
  assert.deepEqual(L.togglePill(['cpu', 'quota'], 'status'), ['status', 'quota', 'cpu']);
  assert.deepEqual(L.PILL_GROUPS.map(([g]) => g), ['agent', 'daily', 'mac']);
  assert.deepEqual(L.togglePill(['status', 'cpu'], 'cpu'), ['status']);
  const seven = L.PILL_ITEMS.slice(0, L.PILL_MAX);
  assert.equal(L.togglePill(seven, L.PILL_ITEMS[8]), seven, 'an eighth item is refused');
  assert.deepEqual(L.togglePill(seven, seven[0]), seven.slice(1), 'removing still works when full');
  const one = ['cpu'];
  assert.equal(L.togglePill(one, 'nope'), one, 'unknown items are ignored');
  assert.ok(L.PILL_DEFAULT.length <= L.PILL_MAX && L.PILL_DEFAULT.every(k => L.PILL_ITEMS.includes(k)));
});

test('a panel shrunk by hand opens again for a new permission request or a starting adzan', () => {
  const b = (pending = [], playing = null) => ({ pending, prayer: { playing } });
  assert.equal(L.stayMin(true, b([{ id: 'a' }]), b([{ id: 'a' }])), true, 'same request: stays small');
  assert.equal(L.stayMin(true, b(), b([{ id: 'a' }])), false, 'new request');
  assert.equal(L.stayMin(true, b([{ id: 'a' }]), b([{ id: 'b' }])), false, 'next request');
  assert.equal(L.stayMin(true, b(), b()), true);
  assert.equal(L.stayMin(true, b(), b([], 'asr')), false, 'adzan starts');
  assert.equal(L.stayMin(true, b([], 'asr'), b([], 'asr')), true, 'shrunk during the adzan: stays small');
  assert.equal(L.stayMin(true, null, null), true, 'bridge down');
  assert.equal(L.stayMin(false, b(), b([{ id: 'a' }])), false);
});

test('hijri date from the Umm al-Qura calendar, with the month number for Ramadan', () => {
  const h = L.hijri(new Date('2027-02-20T12:00:00'), 'id');
  assert.equal(h.month, 9);
  assert.match(h.text, /Ramadan 1448/);
  assert.equal(L.hijri(new Date('2026-12-23T12:00:00'), 'id').text, '14 Rajab 1448 H');
  assert.equal(L.hijri(new Date('2026-12-23T12:00:00'), 'en').text, 'Rajab 14, 1448 AH');
});

test('ramadan countdown: imsak before dawn, iftar until Maghrib, tomorrow\'s imsak after it', () => {
  const times = { fajr: 270, maghrib: 1085 }; // 04.30 and 18.05
  assert.deepEqual(L.fastCountdown(times, 200, true, true), { kind: 'imsak', at: 260, left: 60 });
  assert.deepEqual(L.fastCountdown(times, 600, true, true), { kind: 'iftar', at: 1085, left: 485 });
  assert.deepEqual(L.fastCountdown(times, 1200, true, true), { kind: 'imsakTomorrow', at: 260, left: 500 });
  assert.equal(L.fastCountdown(times, 1200, true, false), null, 'last fast: nothing after Maghrib');
  assert.deepEqual(L.fastCountdown(times, 1200, false, true), { kind: 'imsakTomorrow', at: 260, left: 500 }, 'eve of the first fast');
  assert.equal(L.fastCountdown(times, 600, false, true), null);
  assert.equal(L.fastCountdown(times, 600, false, false), null);
});

test('the focus timer puts Tawar in focus; a break does not', () => {
  const b = focus => ({ sessions: [], pending: [], focus });
  assert.equal(L.baseMood({ bridge: b({ phase: 'focus', endsAt: 1, length: 1 }) }), 'fokus');
  assert.equal(L.baseMood({ bridge: b({ phase: 'break', endsAt: 1, length: 1 }) }), 'santai');
  assert.equal(L.caption('fokus', { bridge: b({ phase: 'focus' }) }), 'Fokus dulu, Tawar jaga');
});

test('the next event counts as soon from 10 minutes before it', () => {
  const now = Date.UTC(2026, 11, 19, 6, 0);
  assert.equal(L.eventSoon({ start: now + 10 * 60_000 }, now), true);
  assert.equal(L.eventSoon({ start: now + 11 * 60_000 }, now), false);
  assert.equal(L.eventSoon(null, now), false);
});

test('CI runs: failed first, then running, queued, cancelled, passed; newest first; unknown left out', () => {
  const run = (id, status, updatedAt) => ({ id, status, updatedAt, repo: `r${id}` });
  const runs = [run(1, 'success', 9), run(2, 'running', 1), run(3, 'failed', 2), run(4, 'weird', 5), run(5, 'running', 3), run(6, 'queued', 4)];
  assert.deepEqual(L.sortRuns(runs).map(r => r.id), [3, 5, 2, 6, 1]);
  assert.deepEqual(L.sortRuns(null), []);
});

test('CI pill: a failed run wins, then running and queued are counted, else passed; nothing without runs', () => {
  assert.equal(L.ciPill(null), null);
  assert.equal(L.ciPill({ runs: [] }), null);
  assert.deepEqual(L.ciPill({ runs: [{ status: 'running', updatedAt: 1 }, { status: 'failed', updatedAt: 0, repo: 'desk-panel' }] }), { kind: 'failed', repo: 'desk-panel' });
  assert.deepEqual(L.ciPill({ runs: [{ status: 'running', updatedAt: 1 }, { status: 'queued', updatedAt: 2 }, { status: 'success', updatedAt: 3 }] }), { kind: 'running', n: 2 });
  assert.deepEqual(L.ciPill({ runs: [{ status: 'success', updatedAt: 1 }, { status: 'cancelled', updatedAt: 2 }] }), { kind: 'success' });
});
