// User settings in ~/.desk-panel/settings.json (language, place for prayer times, whether the floating window may update
// that place from Location Services, prayer times and adzan on or off, what the minimal pill shows), and the bridge's
// own texts in both languages. The file may be edited by hand: every field is checked, and a bad field falls back.
'use strict';
const fs = require('fs');
const path = require('path');

const LANGS = ['id', 'en'];
// What the minimal pill may show, in the order it shows them. Same list as PILL_ITEMS in the widget's logic.js.
const PILL_ITEMS = ['status', 'quota', 'ci', 'prayer', 'meeting', 'focus', 'music', 'cpu', 'ram', 'disk', 'net', 'batt'];
const PILL_MAX = 7;
const PILL_DEFAULT = ['status', 'quota', 'prayer', 'music', 'cpu', 'batt'];
const DEFAULTS = {
  lang: 'id', city: 'Jakarta', lat: -6.2088, lon: 106.8456, autoLocation: true, prayer: true, adzan: true, notch: false, phone: false, pill: PILL_DEFAULT,
  ciRepos: [], gitlabHost: '', gitlabToken: '', githubToken: '',
};
const MAX_CI_REPOS = 20;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const TOKEN = /^[A-Za-z0-9_.+=:\/-]{8,512}$/; // same as bridge/ci.js
// A self-hosted GitLab as "host" or "host:port", from that or a link such as https://gitlab.example.com:8443/
// (scheme, path and case dropped). '' when it is none of these.
const gitlabHostOf = v => {
  const h = String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const [name, port, extra] = h.split(':');
  return HOST.test(name) && name !== 'github.com' && extra === undefined && (port === undefined || /^\d{1,5}$/.test(port)) ? h : '';
};
const SECRETS = ['githubToken', 'gitlabToken'];
// What may leave the bridge: the settings without their tokens.
const shown = s => Object.fromEntries(Object.entries(s).filter(([k]) => !SECRETS.includes(k)));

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
    prayer: typeof r.prayer === 'boolean' ? r.prayer : DEFAULTS.prayer, // prayer times, and the adzan with them
    adzan: typeof r.adzan === 'boolean' ? r.adzan : DEFAULTS.adzan,
    notch: typeof r.notch === 'boolean' ? r.notch : DEFAULTS.notch, // Mac: the panel hangs from the top edge, joined to the notch
    phone: typeof r.phone === 'boolean' ? r.phone : DEFAULTS.phone, // the listener for the phone app (bridge/phone.js)
    pill: pillList(r.pill) || DEFAULTS.pill,
    // CI (bridge/ci.js): extra repos to follow ("<remote>" or "<remote>#<branch>"), a self-hosted GitLab, the tokens.
    ciRepos: Array.isArray(r.ciRepos) ? r.ciRepos.filter(v => typeof v === 'string' && v.length <= 300).slice(0, MAX_CI_REPOS) : [],
    gitlabHost: gitlabHostOf(r.gitlabHost),
    gitlabToken: typeof r.gitlabToken === 'string' && TOKEN.test(r.gitlabToken.trim()) ? r.gitlabToken.trim() : '',
    githubToken: typeof r.githubToken === 'string' && TOKEN.test(r.githubToken.trim()) ? r.githubToken.trim() : '',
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
    terminalNotice: (agent, project) => `${agent} menunggu jawaban di terminal, di ${project}.`,
    doneTitle: (agent, project) => `${agent} selesai di ${project}`,
    prayerTitle: name => `Waktunya salat ${name}`,
    fajr: 'Subuh', dhuhr: 'Zuhur', asr: 'Asar', maghrib: 'Magrib', isha: 'Isya',
    breakTitle: 'Waktunya istirahat',
    breakBody: min => `Fokus selesai. Istirahat ${min} menit dulu.`,
    backTitle: 'Istirahat selesai',
    backBody: 'Mulai fokus lagi dari panel kalau sudah siap.',
    ciFailedTitle: repo => `CI gagal: ${repo}`,
    ciPassedTitle: repo => `CI lulus: ${repo}`,
    phoneTitle: 'HP baru tersambung',
    phoneBody: name => `${name} bisa melihat panel dan menjawab izin. Bukan kamu? Cabut di tab Pengaturan.`,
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
    terminalNotice: (agent, project) => `${agent} is waiting for an answer in the terminal, in ${project}.`,
    doneTitle: (agent, project) => `${agent} finished in ${project}`,
    prayerTitle: name => `Time for ${name} prayer`,
    fajr: 'Fajr', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha',
    breakTitle: 'Time for a break',
    breakBody: min => `Focus is done. Take ${min} minutes off.`,
    backTitle: 'Break is over',
    backBody: 'Start focusing again from the panel when you are ready.',
    ciFailedTitle: repo => `CI failed: ${repo}`,
    ciPassedTitle: repo => `CI passed: ${repo}`,
    phoneTitle: 'A phone is connected',
    phoneBody: name => `${name} can see the panel and answer permissions. Not you? Remove it in the Settings tab.`,
  },
};

// text('en')('allowed', 'Bash') -> 'Allowed: Bash'
const text = lang => (key, ...args) => {
  const v = (TEXT[lang] || TEXT.id)[key];
  return typeof v === 'function' ? v(...args) : v;
};

module.exports = { DEFAULTS, LANGS, TOKEN, clean, gitlabHostOf, inRange, pillList, shown, store, text };
