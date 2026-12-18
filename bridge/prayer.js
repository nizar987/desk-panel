// Prayer times computed on the Mac, no internet. The sun formulas are the ones published at praytimes.org/calculation;
// parameters follow Kemenag RI: Subuh at sun 20° below the horizon, Isya at 18°, Asar when a shadow is
// its own length plus the noon shadow (Syafi'i), plus 2 minutes of ihtiyat on every time.
'use strict';

const NAMES = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
const FAJR_ANGLE = 20;
const ISHA_ANGLE = 18;
const IHTIYAT_MIN = 2;
const SUNSET_ANGLE = 1.0; // refraction + half the sun + a little horizon dip; matched against the Kemenag tables for Jakarta
const DHUHR_EXTRA_MIN = 1; // Zuhur starts once the whole sun has passed the meridian

const rad = d => (d * Math.PI) / 180;
const deg = r => (r * 180) / Math.PI;
const fix = (a, b) => ((a % b) + b) % b;

function julian(y, m, d) {
  if (m <= 2) { y -= 1; m += 12; }
  const a = Math.floor(y / 100);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + (2 - a + Math.floor(a / 4)) - 1524.5;
}

function sun(jd) {
  const D = jd - 2451545.0;
  const g = fix(357.529 + 0.98560028 * D, 360);
  const q = fix(280.459 + 0.98564736 * D, 360);
  const L = fix(q + 1.915 * Math.sin(rad(g)) + 0.02 * Math.sin(rad(2 * g)), 360);
  const e = 23.439 - 0.00000036 * D;
  const ra = fix(deg(Math.atan2(Math.cos(rad(e)) * Math.sin(rad(L)), Math.cos(rad(L)))) / 15, 24);
  return { decl: deg(Math.asin(Math.sin(rad(e)) * Math.sin(rad(L)))), eqt: q / 15 - ra };
}

// Times for one day as minutes after local midnight, rounded up like the Kemenag tables.
// tz is the UTC offset in hours of the place (7 for WIB).
function prayerTimes({ y, m, d }, lat, lon, tz) {
  const jd = julian(y, m, d) - lon / (15 * 24);
  const noon = t => fix(12 - sun(jd + t).eqt, 24);
  const angleTime = (angle, t, before) => {
    const { decl } = sun(jd + t);
    const cos = (-Math.sin(rad(angle)) - Math.sin(rad(decl)) * Math.sin(rad(lat))) / (Math.cos(rad(decl)) * Math.cos(rad(lat)));
    const h = deg(Math.acos(Math.max(-1, Math.min(1, cos)))) / 15;
    return noon(t) + (before ? -h : h);
  };
  const asrAngle = t => -deg(Math.atan(1 / (1 + Math.tan(rad(Math.abs(lat - sun(jd + t).decl))))));
  const hours = {
    fajr: angleTime(FAJR_ANGLE, 5 / 24, true),
    sunrise: angleTime(SUNSET_ANGLE, 6 / 24, true),
    dhuhr: noon(12 / 24) + DHUHR_EXTRA_MIN / 60,
    asr: angleTime(asrAngle(13 / 24), 13 / 24, false),
    maghrib: angleTime(SUNSET_ANGLE, 18 / 24, false),
    isha: angleTime(ISHA_ANGLE, 18 / 24, false),
  };
  const out = {};
  for (const [name, h] of Object.entries(hours)) {
    const local = (h + tz - lon / 15) * 60;
    out[name] = Math.ceil(local + (name === 'sunrise' ? -IHTIYAT_MIN : IHTIYAT_MIN) - 1e-6);
  }
  return out;
}

// Local midnight of `now` plus `minutes`; Date fixes the overflow, and DST days stay right.
const atMinute = (now, minutes) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, minutes).getTime();

// Today's times for the Mac's own time zone: { times: minutes after midnight, at: epoch ms }.
function schedule(now, lat, lon) {
  const day = { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
  const times = prayerTimes(day, lat, lon, -new Date(day.y, day.m - 1, day.d).getTimezoneOffset() / 60);
  const at = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, atMinute(now, v)]));
  return { times, at };
}

// The next prayer after `now`, rolling over to tomorrow's Subuh after Isya.
function nextPrayer(now, lat, lon) {
  const { at } = schedule(now, lat, lon);
  const name = NAMES.find(n => at[n] > now.getTime());
  if (name) return { name, at: at[name] };
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return { name: 'fajr', at: schedule(tomorrow, lat, lon).at.fajr };
}

// The prayer whose time began less than a minute ago and was not announced yet (key = date + name).
function duePrayer(now, lat, lon, lastKey) {
  const { at } = schedule(now, lat, lon);
  const t = now.getTime();
  const name = NAMES.find(n => t >= at[n] && t - at[n] < 60_000);
  const key = name && `${now.toDateString()} ${name}`;
  return name && key !== lastKey ? { name, key } : null;
}

module.exports = { NAMES, prayerTimes, schedule, nextPrayer, duePrayer };
