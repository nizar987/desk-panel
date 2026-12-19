// User settings in ~/.desk-panel/settings.json (language, place for prayer times, whether the floating window may update
// that place from Location Services, adzan on or off, what the minimal pill shows), and the bridge's
// own texts in both languages. The file may be edited by hand: every field is checked, and a bad field falls back.
'use strict';
const fs = require('fs');
const path = require('path');

const LANGS = ['id', 'en'];
// What the minimal pill may show, in the order it shows them. Same list as PILL_ITEMS in the widget's logic.js.
const PILL_ITEMS = ['status', 'quota', 'prayer', 'meeting', 'focus', 'music', 'cpu', 'ram', 'disk', 'net', 'batt'];
const PILL_MAX = 7;
const PILL_DEFAULT = ['status', 'quota', 'prayer', 'music', 'cpu', 'batt'];
const DEFAULTS = { lang: 'id', city: 'Jakarta', lat: -6.2088, lon: 106.8456, autoLocation: true, adzan: true, pill: PILL_DEFAULT };

// A valid pill list: known items only, each once, at most PILL_MAX. Otherwise null.
const pillList = v => (Array.isArray(v) && v.length <= PILL_MAX && new Set(v).size === v.length && v.every(k => PILL_ITEMS.includes(k))
  ? PILL_ITEMS.filter(k => v.includes(k)) : null);

const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

function clean(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    lang: LANGS.includes(r.lang) ? r.lang : DEFAULTS.lang,
    city: typeof r.city === 'string' && r.city.trim() ? r.city.trim().slice(0, 40) : DEFAULTS.city,
    lat: inRange(r.lat, -90, 90) ? r.lat : DEFAULTS.lat,
    lon: inRange(r.lon, -180, 180) ? r.lon : DEFAULTS.lon,
    autoLocation: typeof r.autoLocation === 'boolean' ? r.autoLocation : DEFAULTS.autoLocation,
    adzan: typeof r.adzan === 'boolean' ? r.adzan : DEFAULTS.adzan,
    pill: pillList(r.pill) || DEFAULTS.pill,
  };
}

// Re-reads the file only when it changed; a file that does not parse keeps the last good settings.
function store(dir) {
  const file = path.join(dir, 'settings.json');
  let current = { ...DEFAULTS };
  let mtime = null;
  const load = () => {
    let st;
    try { st = fs.statSync(file); } catch { current = { ...DEFAULTS }; mtime = null; return current; }
    if (st.mtimeMs === mtime) return current;
    mtime = st.mtimeMs;
    try { current = clean(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (e) { console.error('settings.json unreadable, keeping the last settings:', e.message); }
    return current;
  };
  const save = patch => {
    const next = clean({ ...load(), ...patch });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
    current = next;
    mtime = fs.statSync(file).mtimeMs;
    return next;
  };
  return { load, save };
}

const TEXT = {
  id: {
    noFolder: 'tanpa folder',
    started: 'Sesi dimulai',
    working: 'Memproses prompt',
    waiting: 'Menunggu kamu',
    finished: 'Selesai menjawab',
    answerInTerminal: 'Jawab di terminal',
    answeredInTerminal: 'Dijawab di terminal',
    allowed: tool => `Diizinkan: ${tool}`,
    denied: tool => `Ditolak: ${tool}`,
    deniedMessage: 'Ditolak lewat desk panel.',
    answered: 'Dijawab dari panel',
    questionNotice: (agent, project) => `${agent} bertanya di ${project}. Buka panel untuk menjawab.`,
    moreLines: n => `${n} baris lagi`,
    askNotice: (agent, tool, project) => `${agent} minta izin (${tool}) di ${project}. Buka panel untuk menjawab.`,
    doneTitle: (agent, project) => `${agent} selesai di ${project}`,
    prayerTitle: name => `Waktunya salat ${name}`,
    fajr: 'Subuh', dhuhr: 'Zuhur', asr: 'Asar', maghrib: 'Magrib', isha: 'Isya',
    breakTitle: 'Waktunya istirahat',
    breakBody: min => `Fokus selesai. Istirahat ${min} menit dulu.`,
    backTitle: 'Istirahat selesai',
    backBody: 'Mulai fokus lagi dari panel kalau sudah siap.',
  },
  en: {
    noFolder: 'no folder',
    started: 'Session started',
    working: 'Working on the prompt',
    waiting: 'Waiting for you',
    finished: 'Finished',
    answerInTerminal: 'Answer in the terminal',
    answeredInTerminal: 'Answered in the terminal',
    allowed: tool => `Allowed: ${tool}`,
    denied: tool => `Denied: ${tool}`,
    deniedMessage: 'Denied from the desk panel.',
    answered: 'Answered from the panel',
    questionNotice: (agent, project) => `${agent} has a question in ${project}. Open the panel to answer.`,
    moreLines: n => `${n} more lines`,
    askNotice: (agent, tool, project) => `${agent} asks permission (${tool}) in ${project}. Open the panel to answer.`,
    doneTitle: (agent, project) => `${agent} finished in ${project}`,
    prayerTitle: name => `Time for ${name} prayer`,
    fajr: 'Fajr', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha',
    breakTitle: 'Time for a break',
    breakBody: min => `Focus is done. Take ${min} minutes off.`,
    backTitle: 'Break is over',
    backBody: 'Start focusing again from the panel when you are ready.',
  },
};

// text('en')('allowed', 'Bash') -> 'Allowed: Bash'
const text = lang => (key, ...args) => {
  const v = (TEXT[lang] || TEXT.id)[key];
  return typeof v === 'function' ? v(...args) : v;
};

module.exports = { DEFAULTS, LANGS, clean, inRange, pillList, store, text };
