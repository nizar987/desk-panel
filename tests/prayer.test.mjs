import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { prayerTimes, NAMES, schedule, nextPrayer, duePrayer } = createRequire(import.meta.url)('../bridge/prayer.js');
const min = hhmm => hhmm.split(':').reduce((h, m) => h * 60 + Number(m));

// Kemenag RI (Bimas Islam) tables for Kota Jakarta, as published by liputan6.com/jadwal-sholat.
const KEMENAG = {
  '2026-12-01': '04:06 11:45 15:10 17:58 19:13',
  '2026-12-12': '04:09 11:50 15:16 18:04 19:19',
  '2026-12-18': '04:12 11:53 15:19 18:07 19:22',
  '2026-12-24': '04:15 11:56 15:22 18:10 19:25',
  '2026-06-01': '04:36 11:54 15:15 17:47 19:01',
  '2026-06-15': '04:39 11:57 15:18 17:49 19:04',
  '2026-06-30': '04:42 12:00 15:21 17:53 19:07',
};

test('matches the Kemenag times for Jakarta within a minute', () => {
  let exact = 0;
  for (const [date, row] of Object.entries(KEMENAG)) {
    const [y, m, d] = date.split('-').map(Number);
    const got = prayerTimes({ y, m, d }, -6.2088, 106.8456, 7);
    row.split(' ').forEach((hhmm, i) => {
      const diff = got[NAMES[i]] - min(hhmm);
      assert.ok(Math.abs(diff) <= 1, `${date} ${NAMES[i]}: ${diff} min off`);
      if (!diff) exact++;
    });
  }
  assert.ok(exact >= 30, `${exact} of 35 exact`);
});

test('times come in order, also far from the equator', () => {
  const t = prayerTimes({ y: 2026, m: 3, d: 20 }, 51.5, -0.13, 0); // London
  const order = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'].map(k => t[k]);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(t.dhuhr > 12 * 60 && t.dhuhr < 12 * 60 + 15);
});

test('next prayer and the one-minute window for the adzan', () => {
  const [lat, lon] = [-6.2088, 106.8456];
  const day = new Date(2026, 11, 18, 12, 0);
  const { at } = schedule(day, lat, lon);
  assert.equal(nextPrayer(day, lat, lon).name, 'asr');
  assert.equal(nextPrayer(new Date(at.isha + 1000), lat, lon).name, 'fajr', 'after Isya comes tomorrow Subuh');
  assert.ok(nextPrayer(new Date(at.isha + 1000), lat, lon).at > at.isha);
  assert.equal(duePrayer(new Date(at.asr - 1000), lat, lon, ''), null);
  const due = duePrayer(new Date(at.asr + 5000), lat, lon, '');
  assert.equal(due.name, 'asr');
  assert.equal(duePrayer(new Date(at.asr + 30_000), lat, lon, due.key), null, 'announced once');
  assert.equal(duePrayer(new Date(at.asr + 61_000), lat, lon, ''), null, 'a Mac waking up later stays quiet');
});
