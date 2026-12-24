// What Tawar's room shows, worked out from the panel's data. No DOM here, so `node --test tests/` can check it.
import * as L from '../../widget/desk-panel.widget/lib/logic.js';

const USUAL = { fajr: 270, dhuhr: 715, asr: 920, maghrib: 1080, isha: 1150 }; // until the computer sends its prayer times
const SUNRISE = 75; // minutes after Fajr
const COLORS = ['sky', 'low', 'hill', 'wall']; // top of the sky, sky above the hill, the hill, the wall of the room
const LOOKS = {
  night: ['#101F45', '#2A3F78', '#0E1D3B', '#233F59'],
  dawn: ['#4A4C94', '#F3A183', '#3F5570', '#6A6F8C'],
  morning: ['#8AD2F0', '#FFEBC4', '#74BE78', '#5FA89B'],
  noon: ['#5FBFEC', '#C9EDFA', '#5FAE6B', '#3E8C8A'],
  afternoon: ['#86C5E4', '#FFDF9B', '#7FA95C', '#6B8F78'],
  sunset: ['#7D6BB5', '#FF9560', '#5A4F78', '#96685F'],
  dusk: ['#37346F', '#C9606F', '#2B2C55', '#574E6B'],
};

const mix = (a, b, k) => `#${[1, 3, 5].map(i => {
  const [x, y] = [a, b].map(c => parseInt(c.slice(i, i + 2), 16));
  return Math.round(x + (y - x) * k).toString(16).padStart(2, '0');
}).join('')}`;
const share = (v, from, to) => Math.min(1, Math.max(0, (v - from) / (to - from)));

// The room at this minute of the day, moving smoothly from one look to the next around the prayer times: its colours,
// where the sun or moon stands in the window (% of it), and how dark it is (0 to 1).
export function scene(minute, times) {
  const { fajr, dhuhr, asr, maghrib, isha } = times || USUAL;
  const stops = [[fajr - 30, 'night'], [fajr + 40, 'dawn'], [fajr + 150, 'morning'], [dhuhr, 'noon'], [asr, 'afternoon'], [maghrib - 15, 'sunset'], [maghrib + 25, 'dusk'], [isha + 20, 'night']];
  const next = stops.findIndex(([at]) => minute < at);
  const [from, to] = next < 1 ? [stops[0], stops[0]] : [stops[next - 1], stops[next]];
  const k = next < 1 ? 0 : share(minute, from[0], to[0]);
  const sun = minute >= fajr && minute < isha;
  const p = sun ? share(minute, fajr + SUNRISE, maghrib) : share((minute - isha + 1440) % 1440, 0, 1440 - isha + fajr);
  const dark = name => (name === 'night' ? 1 : name === 'dusk' ? 0.4 : 0);
  return {
    ...Object.fromEntries(COLORS.map((c, i) => [c, mix(LOOKS[from[1]][i], LOOKS[to[1]][i], k)])),
    sun, x: Math.round(8 + 70 * p), y: Math.round(76 - 66 * Math.sin(Math.PI * p)),
    dark: Number((dark(from[1]) + (dark(to[1]) - dark(from[1])) * k).toFixed(2)),
  };
}

// What Tawar does with nothing to do, one thing after another. null while it has something else on its mind.
export const ACTS = ['tea', 'yarn', 'book', 'nap'];
const ACT_MS = 20_000;
export function idleAct(mood, now, sessions) {
  if ((sessions || []).some(s => s.status === 'working' || s.status === 'permission')) return null; // the mood follows a few seconds late
  if (mood === 'ngantuk') return 'nap';
  return mood === 'santai' ? ACTS[Math.floor(now / ACT_MS) % ACTS.length] : null;
}

// Short enough for a label: "44m", or "2j 10m" from an hour up.
export const shortDur = (ms, t) => (ms < 3600e3 ? L.dur(ms, t).split(' ')[0] : L.dur(ms, t));

// The words on the clock, the jar and the computer.
export function labels({ bridge, now, t }) {
  const next = bridge && bridge.prayer && bridge.prayer.next;
  const quota = L.topQuota(bridge);
  const ci = L.ciPill(bridge && bridge.ci);
  return {
    clock: next ? `${t(next.name)} ${shortDur(next.at - now, t)}` : t('today'),
    jar: quota ? `${t('pi_quota')} ${Math.round(quota.pct)}%` : t('pi_quota'),
    computer: ci && ci.kind !== 'success' ? `${t('ci')} ${t(`ci_${ci.kind}`).toLowerCase()}` : t('computer'),
  };
}
