import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../widget/desk-panel.widget/lib/logic.js';

const bridge = (sessions = [], pending = []) => ({ sessions, pending });

test('mood priority follows the PRD order', () => {
  assert.equal(L.baseMood({ cpu: 95, bridge: bridge([], [{}]) }), 'izin');
  assert.equal(L.baseMood({ cpu: 95, batt: { pct: 5, charging: false } }), 'panik');
  assert.equal(L.baseMood({ cpu: 10, batt: { pct: 5, charging: false } }), 'lapar');
  assert.equal(L.baseMood({ cpu: 10, batt: { pct: 5, charging: true }, bridge: bridge([{ status: 'working' }]) }), 'fokus');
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
  assert.equal(L.focusable({ app: 'com.apple.Terminal', tty: 'ttys003' }), true);
  assert.equal(L.focusable({ app: 'com.mitchellh.ghostty' }), true);
  assert.equal(L.focusable({}), false);
  assert.equal(L.focusable({ app: 'x; rm -rf ~' }), false);
  assert.equal(L.focusable({ app: 'com.apple.Terminal', tty: '$(id)' }), false);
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

test('question picks: one choice replaces, many toggle; the spec feeds decide.sh', () => {
  let sel = L.pick([], 1, 2, true);
  assert.deepEqual(sel, [[], [2]]);
  sel = L.pick(sel, 1, 0, true);
  assert.deepEqual(sel, [[], [0, 2]]);
  assert.deepEqual(L.pick(sel, 1, 2, true), [[], [0]]);
  sel = L.pick(L.pick(sel, 0, 1, false), 0, 0, false);
  assert.deepEqual(sel, [[0], [0, 2]]);
  assert.equal(L.pickSpec(sel), '0;0,2');
  assert.equal(L.picksReady(sel, [{}, {}]), true);
  assert.equal(L.picksReady([[0]], [{}, {}]), false);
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
