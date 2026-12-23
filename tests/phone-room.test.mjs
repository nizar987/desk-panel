import test from 'node:test';
import assert from 'node:assert/strict';
import { idleAct, labels, scene, shortDur } from '../mobile/src/room.js';
import { tr } from '../widget/desk-panel.widget/lib/i18n.js';

const t = tr('id');
const times = { fajr: 255, dhuhr: 716, asr: 921, maghrib: 1088, isha: 1162 };

test('the room changes smoothly through the day, around the prayer times', () => {
  const at = m => scene(m, times);
  const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  for (let m = 0; m < 1440; m++) {
    const [a, b] = [at(m), at((m + 1) % 1440)];
    for (const c of ['sky', 'low', 'hill', 'wall']) {
      assert.match(a[c], /^#[0-9a-f]{6}$/i);
      rgb(a[c]).forEach((v, i) => assert.ok(Math.abs(v - rgb(b[c])[i]) <= 8, `${c} jumps at ${m}`));
    }
  }
  assert.deepEqual([0, 300, 716, 1200].map(m => at(m).sun), [false, true, true, false]);
  assert.deepEqual([0, 716, 1300].map(m => at(m).dark), [1, 0, 1]);
  assert.ok(at(680).y < at(400).y && at(680).y < at(1050).y, 'the sun is highest around noon');
  assert.equal(scene(720, null).sun, true);
});

test('Tawar relaxes only with nothing to do, one act after another', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(n => idleAct('santai', n * 20_000)), ['tea', 'yarn', 'book', 'nap', 'tea']);
  assert.equal(idleAct('ngantuk', 0), 'nap');
  assert.equal(idleAct('santai', 0, [{ status: 'working' }]), null);
  assert.equal(idleAct('santai', 0, [{ status: 'you' }]), 'tea');
  for (const mood of ['izin', 'fokus', 'panik', 'angguk']) assert.equal(idleAct(mood, 0), null);
});

test('a label time drops the seconds', () => {
  assert.equal(shortDur(44 * 60e3 + 5e3, t), '44m');
  assert.equal(shortDur(130 * 60e3, t), '2j 10m');
});

test('the things in the room are named from the data, and still have a name without it', () => {
  const now = 1e12;
  const run = status => ({ id: status, repo: 'web', status, updatedAt: 1 });
  const bridge = { prayer: { next: { name: 'maghrib', at: now + 60e3 * 9 } }, quota: [{ agent: 'Claude', windows: [{ span: 300, pct: 61.6 }] }], ci: { runs: [run('success'), run('failed')] } };
  assert.deepEqual(labels({ bridge, now, t }), { clock: 'Magrib 9m', jar: 'Kuota 62%', computer: 'CI gagal' });
  assert.equal(labels({ bridge: { ...bridge, ci: { runs: [run('success')] } }, now, t }).computer, 'Komputer');
  assert.deepEqual(labels({ bridge: null, now, t }), { clock: 'Hari ini', jar: 'Kuota', computer: 'Komputer' });
});
