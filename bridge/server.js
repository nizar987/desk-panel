#!/usr/bin/env node
// Desk panel bridge: tracks AI agent sessions and holds permission requests until the panel answers.
// Phones get a listener of their own, off by default (phone.js).
// Security: listens on 127.0.0.1 only, needs the token in ~/.desk-panel/token, rejects any request that has an
// Origin header, and never approves by itself: every fallback answers empty, so the agent shows its own prompt.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { LANGS, TOKEN: API_TOKEN, gitlabHostOf, inRange, pillList, shown, store, text } = require('./settings.js');
const { NAMES, schedule, nextPrayer, duePrayer } = require('./prayer.js');
const { claudeWindows, usageWindows, accessTokenOf, codexReader, current } = require('./quota.js');
const { createCi } = require('./ci.js');
const { createPhones } = require('./phone.js');

const DIR = process.env.DESK_PANEL_DIR || path.join(os.homedir(), '.desk-panel');
const PORT = Number(process.env.DESK_PANEL_PORT) || 47821;
const PHONE_PORT = Number(process.env.DESK_PANEL_PHONE_PORT) || 47822;
const NOTIFY = process.env.DESK_PANEL_NOTIFY !== '0';
const PANEL_IDLE_MS = Number(process.env.DESK_PANEL_IDLE_MS) || 10_000; // panel counts as gone after this long without polling
const DONE_TTL_MS = 5 * 60_000;
const STALE_MS = 30 * 60_000;
const RENOTIFY_MS = 5 * 60_000;
const DONE_NOTIFY_MS = Number(process.env.DESK_PANEL_DONE_NOTIFY_MS) || 30_000; // only turns this long get a "selesai" notification
const TRANSCRIPT_TAIL = 256 * 1024;
const MAX_BODY = 1 << 20;
const MAX_DETAIL = 8000;
const MAX_DIFF_LINES = 300;
const CONTEXT = 2; // unchanged lines kept around an edit
// Plan approval stays in the terminal. AskUserQuestion is answered in the panel when its questions are well formed.
const TERMINAL_ONLY = new Set(['ExitPlanMode']);
const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 8;
const MAX_ANSWER = 2000; // characters of a typed answer
const CODEX_SESSIONS = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
const CODEX_EVERY_MS = 30_000;
const USAGE_EVERY_MS = 5 * 60_000;
const CI_EVERY_MS = Number(process.env.DESK_PANEL_CI_EVERY_MS) || 60_000; // GitHub / GitLab CI, only while the panel asks
const SECURITY = process.env.DESK_PANEL_SECURITY || '/usr/bin/security'; // tests put a stand-in here
const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const USAGE_URL = process.env.DESK_PANEL_USAGE_URL || 'https://api.anthropic.com/api/oauth/usage';
// The sign-in token only ever goes to Anthropic (or a local test server).
if (!['https://api.anthropic.com', 'http://127.0.0.1'].some(o => USAGE_URL.startsWith(`${o}/`) || USAGE_URL.startsWith(`${o}:`))) {
  throw new Error(`DESK_PANEL_USAGE_URL must be on api.anthropic.com or 127.0.0.1: ${USAGE_URL}`);
}
// desk-hook passes ?agent=<key>; the label is what the panel shows.
const AGENTS = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
// Gemini CLI names its events differently; these mean the same as the Claude Code / Codex events.
const ALIASES = { BeforeAgent: 'UserPromptSubmit', BeforeTool: 'PreToolUse', AfterAgent: 'Stop' };
const TTY = /^ttys\d{1,4}$/;
const PIDS = /^\d{1,10}(,\d{1,10}){0,15}$/; // Windows, Linux: the processes above the hook, nearest first
const APP_ID = /^[A-Za-z0-9.-]{1,80}$/; // macOS bundle id of the terminal app
const ACCOUNT_ID = /^[0-9a-f-]{36}$/i;
const MAC = (process.env.DESK_PANEL_PLATFORM || process.platform) === 'darwin'; // tests try the other platforms
// Plays the adzan file. Off the Mac there is none to count on: the desktop app's window plays it (prayer.sound).
const PLAYER = process.env.DESK_PANEL_PLAYER || (MAC ? 'afplay' : '');
const ADZAN_MAX_MS = 15 * 60_000; // a window-played adzan that never reports its end is stopped after this
const MAX_NOTICES = 10;
const FOCUS_MS = Number(process.env.DESK_PANEL_FOCUS_MS) || 25 * 60_000; // focus timer: work, then a break
const BREAK_MS = Number(process.env.DESK_PANEL_BREAK_MS) || 5 * 60_000;
const CALENDAR_STALE_MS = 5 * 60_000; // the floating window sends the next event every minute
const MAX_TITLE = 60;
const LISTEN_MS = Number(process.env.DESK_PANEL_LISTEN_MS) || 120_000; // a phone in the background asks again after this; its own limit (link.rs) is longer
const MEDIA_ACTS = ['playpause', 'next', 'prev'];
const COMPUTER_STALE_MS = 10_000;
const NO_COMPUTER = { cpu: null, mem: { used: null, total: null }, disk: { total: null, free: null }, net: null, batt: null, music: null, apps: [] };
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

const TOKEN = Buffer.from(fs.readFileSync(path.join(DIR, 'token'), 'utf8').trim());
if (TOKEN.length < 32) throw new Error(`Token in ${DIR}/token is too short`);

let sessions = new Map(); // session id -> session
const pending = new Map(); // request id -> permission request (with the held hook response)
let lastPoll = 0;
let floatMode = false; // the widget draws the panel only in the floating window (FLOAT in index.jsx)
let lastAlive = 0; // last word from the floating window that it shows the panel
let lastDoneAt = 0;
const settings = store(DIR);
const t = (...a) => text(settings.load().lang)(...a);
let adzan = null; // { name, child, file, at } while an adzan plays; child is null when the desktop app plays it
let notices = []; // off the Mac: { id, title, msg } for the desktop app to show as notifications
let noticeId = 0;
let lastAdzanKey = '';
let locationStatus = 'waiting'; // last word from the floating window: 'waiting' | 'ok' | 'denied' | 'unavailable'
let claudeQuota = []; // windows from the last status line call
let codexQuota = [];
let focus = null; // { phase: 'focus' | 'break', endsAt } while the focus timer runs
let calendar = { status: 'waiting', next: null, at: 0 }; // from the floating window; next: { title, start, end }
let codexAt = 0;
let usageAt = 0;
let usageAccount = null; // { uuid, label } of the Claude Code sign-in whose usage was read
let lastAccount = ''; // account of the newest Claude session, from desk-hook (the desktop app may use another one)
const readCodex = codexReader(CODEX_SESSIONS);
const ciReader = createCi();
let ci = null; // { status, runs } from the last read, or null when no open session is in a GitHub or GitLab repo
let ciAt = 0;
let ciBusy = false;
let computer = { data: NO_COMPUTER, at: 0 }; // this computer's numbers and music, from the panel while phones are on
let feed = { at: Date.now(), events: [] }; // for phones in the background; `at` moves with every change, also across restarts
let listeners = []; // phones waiting for the next change
let mediaAct = null; // a music button pressed on a phone, for the panel to carry out

const oneLine = s => String(s).replace(/\s+/g, ' ').trim().slice(0, 80);
const projectOf = cwd => path.basename(String(cwd || '')) || t('noFolder');
const hasPending = sid => [...pending.values()].some(r => r.sessionId === sid);
// Someone can see the panel: the widget polls, and in floating mode the floating window is up too.
const panelSeen = now => (now - lastPoll <= PANEL_IDLE_MS && (!floatMode || now - lastAlive <= PANEL_IDLE_MS))
  || now - phones.lastSeen() <= PANEL_IDLE_MS; // a phone with the app open shows the request too

function activity(tool, input) {
  if (input && typeof input.command === 'string') return `${tool}: ${oneLine(input.command)}`;
  if (input && input.file_path) return `${tool} ${path.basename(String(input.file_path))}`;
  return String(tool || 'Tool');
}

function detail(input) {
  const text = input && typeof input.command === 'string' ? input.command
    : input && input.file_path ? String(input.file_path)
      : JSON.stringify(input || {}, null, 2);
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}\n…` : text;
}

const clip = s => (s.length > 300 ? `${s.slice(0, 300)}…` : s);
const linesOf = s => (s === '' ? [] : s.split('\n'));

// Edit / MultiEdit / Write as [sign, text] lines: ' ' unchanged, '-' removed, '+' added, '…' skipped.
// No real diff algorithm: only the unchanged head and tail of each edit are found, which is what small edits need.
function diffOf(input) {
  if (!input || typeof input !== 'object') return null;
  const pairs = Array.isArray(input.edits) ? input.edits.filter(p => p && typeof p === 'object')
    : typeof input.old_string === 'string' ? [input]
      : typeof input.content === 'string' ? [{ old_string: '', new_string: input.content }] : null;
  if (!pairs || !pairs.length) return null;
  const out = [];
  pairs.forEach((p, i) => {
    const a = linesOf(String(p.old_string ?? ''));
    const b = linesOf(String(p.new_string ?? ''));
    let h = 0;
    while (h < a.length && h < b.length && a[h] === b[h]) h++;
    let t = 0;
    while (t < a.length - h && t < b.length - h && a[a.length - 1 - t] === b[b.length - 1 - t]) t++;
    if (i || h > CONTEXT) out.push(['…', '']);
    a.slice(Math.max(0, h - CONTEXT), h).forEach(l => out.push([' ', l]));
    a.slice(h, a.length - t).forEach(l => out.push(['-', l]));
    b.slice(h, b.length - t).forEach(l => out.push(['+', l]));
    a.slice(a.length - t, a.length - t + CONTEXT).forEach(l => out.push([' ', l]));
  });
  const shown = out.slice(0, MAX_DIFF_LINES).map(([sign, l]) => [sign, clip(l)]);
  return out.length > MAX_DIFF_LINES ? [...shown, ['…', t('moreLines', out.length - MAX_DIFF_LINES)]] : shown;
}

// The agent's last reply. Codex (and newer Claude Code) send it in the Stop event, Gemini as prompt_response;
// otherwise it is read from the end of the Claude Code transcript, which must be a .jsonl file in the home folder.
function lastReply(ev) {
  const direct = ev.last_assistant_message || ev.prompt_response;
  if (typeof direct === 'string' && direct.trim()) return direct;
  const file = typeof ev.transcript_path === 'string' ? path.resolve(ev.transcript_path) : '';
  const rel = file && path.relative(os.homedir(), file); // relative() ignores case on Windows, as its paths do
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !file.endsWith('.jsonl')) return '';
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, TRANSCRIPT_TAIL));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    for (const line of buf.toString('utf8').split('\n').reverse()) {
      let e;
      try { e = JSON.parse(line); } catch { continue; } // the first line of the tail is usually cut
      const parts = e && e.type === 'assistant' && e.message && Array.isArray(e.message.content) ? e.message.content : [];
      const text = parts.filter(c => c && c.type === 'text' && typeof c.text === 'string').map(c => c.text).join('\n').trim();
      if (text) return text;
    }
  } catch (err) {
    console.error('transcript read failed:', err.message);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return '';
}

// First real line of a reply, without markdown marks: "**Selesai.** Semua test lulus" -> "Selesai. Semua test lulus".
const gist = text => oneLine(String(text).split('\n')
  .map(l => l.replace(/\*\*|`/g, '').replace(/^\s*(#+|>|[-*•]|\d+\.)\s+/, '').trim()).find(Boolean) || '');

function touch(ev, patch) {
  const id = String(ev.session_id || 'tanpa-id');
  const now = Date.now();
  const prev = sessions.get(id) || { id, agent: ev.agent, since: now, status: 'you', activity: '' };
  const ok = (re, v) => typeof v === 'string' && re.test(v); // re.test(null) would test the text "null"
  const where = { ...(ok(TTY, ev.tty) ? { tty: ev.tty } : {}), ...(ok(APP_ID, ev.app) ? { app: ev.app } : {}),
    ...(ok(PIDS, ev.pids) ? { pids: ev.pids } : {}) };
  const cwd = typeof ev.cwd === 'string' && path.isAbsolute(ev.cwd) ? { cwd: ev.cwd } : {}; // for CI; never sent in /state
  const next = { ...prev, project: projectOf(ev.cwd), updated: now, ...where, ...cwd, ...patch };
  sessions.set(id, next);
  return next;
}

function onStatusEvent(ev) {
  const sid = String(ev.session_id || 'tanpa-id');
  const now = Date.now();
  switch (ALIASES[ev.hook_event_name] || ev.hook_event_name) {
    case 'SessionStart': return touch(ev, { status: 'you', activity: t('started'), since: now });
    case 'UserPromptSubmit': return touch(ev, { status: 'working', activity: t('working'), since: now });
    case 'PreToolUse': return touch(ev, { status: hasPending(sid) ? 'permission' : 'working', activity: activity(ev.tool_name, ev.tool_input) });
    case 'Notification': return hasPending(sid) ? touch(ev, {}) : touch(ev, { status: 'you', activity: oneLine(ev.message || t('waiting')) });
    case 'Stop': {
      lastDoneAt = now;
      const prev = sessions.get(sid);
      const said = gist(lastReply(ev));
      const s = touch(ev, { status: 'done', activity: said || t('finished') });
      if (prev && now - prev.since >= DONE_NOTIFY_MS) alert(t('doneTitle', s.agent, s.project), said || t('finished'), 'Glass');
      return s;
    }
    case 'SessionEnd': sessions.delete(sid); return null;
    default: return touch(ev, {});
  }
}

function log(r, decision, reason, phone) {
  const line = JSON.stringify({ time: new Date().toISOString(), agent: r.agent, project: r.project, tool: r.tool, request: r.detail, decision, reason, ...(phone ? { phone } : {}) });
  fs.appendFile(path.join(DIR, 'decisions.log'), `${line}\n`, { mode: 0o600 }, err => err && console.error('log failed:', err.message));
}

// macOS notification, silent when sound is null. Text goes in as argv, never into the script, so agent output
// cannot inject AppleScript. On Windows and Linux the desktop app shows it, from the notices in /state.
function alert(title, msg, sound) {
  if (!NOTIFY) return;
  if (!MAC) {
    notices = [...notices.slice(1 - MAX_NOTICES), { id: ++noticeId, title, msg }];
    return;
  }
  const show = `display notification (item 2 of argv) with title (item 1 of argv)${sound ? ' sound name (item 3 of argv)' : ''}`;
  execFile('osascript', ['-e', 'on run argv', '-e', show, '-e', 'end run', title, msg, sound || ''],
    err => err && console.error('notify failed:', err.message));
}

const askText = r => (r.questions ? t('questionNotice', r.agent, r.project) : t('askNotice', r.agent, r.tool, r.project));

function notify(r) {
  if (pending.has(r.id)) pending.set(r.id, { ...pending.get(r.id), notifiedAt: Date.now() });
  alert('Desk panel', askText(r), 'Ping');
}

// Wakes the phones that listen: the waiting requests changed, or there is an event (CI, an agent waiting in the terminal).
function tellPhones(event) {
  const at = Math.max(Date.now(), feed.at + 1);
  feed = { at, events: event ? [...feed.events.slice(1 - MAX_NOTICES), { id: at, ...event }] : feed.events };
  const waiting = listeners;
  listeners = [];
  waiting.forEach(wake => wake());
}

// What a phone in the background shows: every request that waits now, and the events after the last ones it got.
// Held until something changes; `after` is the `at` of the last answer, 0 the first time.
async function listen({ after }) {
  if (typeof after !== 'number' || !Number.isFinite(after)) return [400, { error: 'bad after' }];
  if (after === feed.at) {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, LISTEN_MS);
      listeners = [...listeners, () => { clearTimeout(timer); resolve(); }];
    });
  }
  return [200, { at: feed.at, asks: [...pending.values()].map(r => ({ id: r.id, title: 'Desk panel', msg: askText(r) })),
    events: after ? feed.events.filter(e => e.id > after) : [] }];
}

// AskUserQuestion input -> the questions the panel shows, or null when anything is off (then the terminal asks).
function questionsOf(input) {
  const qs = input && Array.isArray(input.questions) ? input.questions : null;
  if (!qs || !qs.length || qs.length > MAX_QUESTIONS) return null;
  const str = v => typeof v === 'string' && v.trim() !== '';
  const out = qs.map(q => {
    const opts = q && Array.isArray(q.options) ? q.options : [];
    if (!str(q.question) || opts.length < 1 || opts.length > MAX_OPTIONS || !opts.every(o => o && str(o.label))) return null;
    return {
      question: q.question, header: str(q.header) ? q.header : '', multiSelect: q.multiSelect === true,
      options: opts.map(o => ({ label: o.label, description: str(o.description) ? o.description : '' })),
    };
  });
  return out.every(Boolean) && new Set(out.map(q => q.question)).size === out.length ? out : null;
}

// The panel sends typed answers through a shell command, so it packs all answers as base64url JSON.
function unpack(answers) {
  if (typeof answers !== 'string') return answers;
  try { return JSON.parse(Buffer.from(answers, 'base64url').toString('utf8')); } catch { return null; }
}

// picks: per question an array of option indexes and at most one typed answer -> { question text: label(s) }, as
// AskUserQuestion expects ("Multi-select answers join labels with commas"). null when the picks do not fit the questions.
function answersOf(questions, picks) {
  if (!Array.isArray(picks) || picks.length !== questions.length) return null;
  const typed = v => typeof v === 'string' && v.trim() !== '' && v.length <= MAX_ANSWER;
  const out = {};
  for (const [i, q] of questions.entries()) {
    const p = picks[i];
    const ok = Array.isArray(p) && p.length >= 1 && (q.multiSelect || p.length === 1) && new Set(p).size === p.length
      && p.filter(v => typeof v === 'string').length <= 1
      && p.every(v => typed(v) || (Number.isInteger(v) && v >= 0 && v < q.options.length));
    if (!ok) return null;
    out[q.question] = p.map(v => (typeof v === 'string' ? v.trim() : q.options[v].label)).join(', ');
  }
  return out;
}

// decision: 'allow' | 'deny' | 'terminal' | 'answer'. Only 'allow' and 'answer' approve, and only the panel or a paired phone
// (its name goes in the log) sends them.
function finish(id, decision, reason, answers, phone) {
  const r = pending.get(id);
  if (!r) return false;
  pending.delete(id);
  tellPhones();
  log(r, decision, answers ? JSON.stringify(answers) : reason, phone);
  const verdict = {
    allow: { behavior: 'allow' },
    deny: { behavior: 'deny', message: t('deniedMessage') },
    answer: answers && { behavior: 'allow', updatedInput: { ...r.input, answers } },
  }[decision];
  if (!r.res.writableEnded && !r.res.destroyed) {
    r.res.end(verdict ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: verdict } }) : '');
  }
  const s = sessions.get(r.sessionId);
  if (s) {
    const status = hasPending(r.sessionId) ? 'permission' : decision === 'terminal' ? 'you' : 'working';
    const act = { allow: t('allowed', r.tool), deny: t('denied', r.tool), terminal: t('answeredInTerminal'), answer: t('answered') }[decision];
    sessions.set(r.sessionId, { ...s, status, activity: act, updated: Date.now() });
  }
  return true;
}

function onPermission(ev, res) {
  const tool = String(ev.tool_name || 'Tool');
  if (TERMINAL_ONLY.has(tool)) {
    touch(ev, { status: 'you', activity: t('answerInTerminal') });
    return res.end();
  }
  const questions = tool === 'AskUserQuestion' ? questionsOf(ev.tool_input) : null;
  if (tool === 'AskUserQuestion' && !questions) {
    touch(ev, { status: 'you', activity: t('answerInTerminal') });
    return res.end();
  }
  const req = {
    id: crypto.randomBytes(8).toString('hex'), sessionId: String(ev.session_id || 'tanpa-id'), agent: ev.agent,
    project: projectOf(ev.cwd), tool, detail: questions ? questions.map(q => q.question).join('\n') : detail(ev.tool_input),
    diff: questions ? null : diffOf(ev.tool_input), questions, createdAt: Date.now(), notifiedAt: 0,
  };
  if (!panelSeen(Date.now())) {
    log(req, 'terminal', 'panel tidak aktif');
    tellPhones({ kind: 'terminal', title: 'Desk panel', msg: t('terminalNotice', req.agent, req.project) });
    touch(ev, { status: 'you', activity: t('answeredInTerminal') });
    return res.end();
  }
  pending.set(req.id, { ...req, res, input: ev.tool_input });
  touch(ev, { status: 'permission', activity: questions ? oneLine(questions[0].question) : activity(tool, ev.tool_input) });
  notify(req);
  tellPhones();
  // The hook process went away (agent cancelled, or the user answered in the terminal).
  res.on('close', () => { if (!res.writableEnded) finish(req.id, 'terminal', 'dibatalkan di terminal'); });
}

// adzan-subuh.mp3 for Subuh when it exists, otherwise adzan.mp3; null when there is no file.
function adzanFile(name) {
  const files = name === 'fajr' ? ['adzan-subuh.mp3', 'adzan.mp3'] : ['adzan.mp3'];
  return files.map(f => path.join(DIR, f)).find(f => fs.existsSync(f)) || null;
}

function stopAdzan() {
  if (!adzan) return false;
  if (adzan.child) adzan.child.kill();
  adzan = null;
  return true;
}

function playAdzan(name) {
  const file = adzanFile(name);
  if (!file) return false;
  stopAdzan();
  if (!PLAYER) {
    adzan = { name, child: null, file: path.basename(file), at: Date.now() };
    return true;
  }
  const child = execFile(PLAYER, [file], err => {
    if (err && !err.killed) console.error('adzan failed:', err.message);
    if (adzan && adzan.child === child) adzan = null;
  });
  adzan = { name, child };
  return true;
}

// At each prayer time: a notification, and the adzan when it is on and a file exists (else the notification beeps).
function announcePrayers(now) {
  const { lat, lon, city, prayer, adzan: on } = settings.load();
  if (!prayer) return;
  const due = duePrayer(new Date(now), lat, lon, lastAdzanKey);
  if (!due) return;
  lastAdzanKey = due.key;
  const playing = on && playAdzan(due.name);
  const at = new Date(now);
  const clock = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  alert(t('prayerTitle', t(due.name)), `${clock} · ${city}`, playing ? null : 'Glass');
}

// null when the user turned the prayer times off.
function prayerState(now) {
  const s = settings.load();
  if (!s.prayer) return null;
  const { times } = schedule(new Date(now), s.lat, s.lon);
  return {
    city: s.city,
    auto: s.autoLocation,
    location: locationStatus,
    times: Object.fromEntries(NAMES.map(n => [n, times[n]])),
    next: nextPrayer(new Date(now), s.lat, s.lon),
    adzan: s.adzan,
    hasFile: Boolean(adzanFile('dhuhr')),
    hasSubuhFile: fs.existsSync(path.join(DIR, 'adzan-subuh.mp3')),
    playing: adzan ? adzan.name : null,
    sound: adzan && !adzan.child ? { file: adzan.file, at: adzan.at } : null, // for the desktop app to play
  };
}

// Claude usage from Anthropic, with the token Claude Code keeps in the Keychain (macOS asks once to allow it).
// Nothing is kept or logged but the result; any failure leaves the last numbers in place.
// Who the Claude Code sign-in in the Keychain belongs to, from ~/.claude.json, which Claude Code writes on login.
function signedInAccount() {
  try {
    const a = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')).oauthAccount;
    if (!a || !ACCOUNT_ID.test(String(a.accountUuid))) return null;
    const org = String(a.organizationName || '');
    // A personal plan's organization is just "<email>'s Organization": the email alone says it better.
    const label = !org || org.endsWith("'s Organization") ? String(a.emailAddress || org) : org;
    return { uuid: a.accountUuid, label: label.slice(0, 40) };
  } catch {
    return null;
  }
}

// The Claude Code sign-in: the Keychain on the Mac, the credentials file Claude Code writes on Windows and Linux.
function claudeSecret(done) {
  if (!MAC) return fs.readFile(path.join(CLAUDE_HOME, '.credentials.json'), 'utf8', done);
  execFile(SECURITY, ['find-generic-password', '-s', 'Claude Code-credentials', '-a', os.userInfo().username, '-w'], { timeout: 10_000 }, done);
}

function readUsage() {
  usageAccount = signedInAccount();
  claudeSecret(async (err, stdout) => {
    if (err) return console.error('usage: no Claude Code sign-in found');
    const token = accessTokenOf(String(stdout).trim(), Date.now());
    if (!token) return console.error('usage: the Claude Code token is missing or expired; Claude Code renews it on its next request');
    try {
      const r = await fetch(USAGE_URL, {
        headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'desk-panel' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) return console.error(`usage: HTTP ${r.status}`);
      const windows = usageWindows(await r.json());
      if (windows.length) claudeQuota = windows;
    } catch (e) {
      console.error('usage failed:', e.message);
    }
  });
}

// CI of the repos open in AI sessions (bridge/ci.js), once at a time. A run that was going and has now finished
// gets a notification; the first read only learns what is there.
function readCi(now) {
  if (ciBusy || now - ciAt < CI_EVERY_MS) return;
  ciAt = now;
  ciBusy = true;
  const cwds = [...new Set([...sessions.values()].map(s => s.cwd).filter(Boolean))];
  ciReader.refresh(cwds, settings.load(), now)
    .then(next => {
      ciReader.done().forEach(r => {
        const title = t(r.status === 'failed' ? 'ciFailedTitle' : 'ciPassedTitle', r.repo);
        const msg = `${r.name} · ${r.branch}`;
        alert(title, msg, r.status === 'failed' ? 'Basso' : 'Glass');
        tellPhones({ kind: 'ci', title, msg });
      });
      ci = next;
    })
    .catch(e => console.error('ci failed:', e.message))
    .finally(() => { ciBusy = false; });
}

// Focus ends in a break with a notification; the break ends the timer, and the next focus starts from the panel.
function tickFocus(now) {
  if (!focus || now < focus.endsAt) return;
  if (focus.phase === 'focus') {
    focus = { phase: 'break', endsAt: now + BREAK_MS };
    alert(t('breakTitle'), t('breakBody', Math.round(BREAK_MS / 60_000)), 'Glass');
  } else {
    focus = null;
    alert(t('backTitle'), t('backBody'), 'Glass');
  }
}

// The next event as the panel shows it: gone once it starts, or when the floating window has gone quiet.
function calendarState(now) {
  const { status, next, at } = calendar;
  const fresh = status !== 'ok' || now - at < CALENDAR_STALE_MS;
  return { status: fresh ? status : 'waiting', next: fresh && next && next.start > now ? next : null };
}

// { title, start, end } with times in ms, title on one line and clipped; null when anything is off.
function eventOf(v) {
  if (!v || typeof v !== 'object' || typeof v.title !== 'string') return null;
  if (![v.start, v.end].every(n => typeof n === 'number' && Number.isFinite(n))) return null;
  return { title: v.title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE), start: v.start, end: v.end };
}

function sweep() {
  const now = Date.now();
  announcePrayers(now);
  if (adzan && !adzan.child && now - adzan.at > ADZAN_MAX_MS) stopAdzan();
  tickFocus(now);
  phones.sync(settings.load().phone);
  if (listeners.length) readCi(now); // the panel may be closed
  if (!panelSeen(now)) [...pending.keys()].forEach(id => finish(id, 'terminal', 'panel tidak aktif'));
  [...pending.values()].filter(r => now - r.notifiedAt >= RENOTIFY_MS).forEach(notify);
  sessions = new Map([...sessions].filter(([id, s]) => hasPending(id)
    || (now - s.updated < STALE_MS && !(s.status === 'done' && now - s.updated >= DONE_TTL_MS))));
}

// Where each CI token comes from ('settings', 'env', 'gh' or ''), never the token. A token saved in Settings shows at
// once; the others as the last CI read found them.
function ciSetup(githubToken, gitlabToken, gitlabHost) {
  const via = ciReader.auth();
  const from = (saved, found) => (saved ? 'settings' : found === 'settings' ? '' : found);
  return { github: from(githubToken, via.github), gitlab: from(gitlabToken, via.gitlab), gitlabHost };
}

// The /state a phone gets: no tokens' whereabouts, terminals, notices or pairing code, and nothing new by accident.
function phoneState() {
  const { now, lastDoneAt: doneAt, lang, sessions: list, pending: asks, prayer, quota, focus: timer, focusPlan, calendar: events, ci: runs } = state();
  return { now, lastDoneAt: doneAt, lang, sessions: list.map(({ tty, app, pids, ...s }) => s), pending: asks, prayer: prayer && { ...prayer, sound: null }, quota, focus: timer, focusPlan, calendar: events, ci: runs };
}

function state() {
  const list = [...pending.values()].sort((a, b) => a.createdAt - b.createdAt).map(({ res, notifiedAt, input, ...r }) => r);
  const now = Date.now();
  const { lang, pill, notch, phone, githubToken, gitlabToken, gitlabHost } = settings.load();
  if (now - codexAt >= CODEX_EVERY_MS) { codexAt = now; codexQuota = readCodex(); } // only while the panel asks
  if (now - usageAt >= USAGE_EVERY_MS) { usageAt = now; readUsage(); }
  readCi(now);
  // Claude limits belong to the Keychain sign-in; they are marked inactive when the newest session runs on another account.
  const mine = !lastAccount || !usageAccount || usageAccount.uuid.toLowerCase() === lastAccount.toLowerCase();
  const claude = { agent: 'Claude', windows: current(claudeQuota, now), account: usageAccount ? usageAccount.label : '', active: mine };
  const quota = [claude, { agent: 'Codex', windows: current(codexQuota, now), account: '', active: true }].filter(q => q.windows.length);
  const timer = focus && { ...focus, length: focus.phase === 'focus' ? FOCUS_MS : BREAK_MS };
  return { now, lastDoneAt, lang, pill, notch: MAC ? notch : null, sessions: [...sessions.values()].map(({ cwd, ...s }) => s), pending: list, prayer: prayerState(now), quota,
    focus: timer, focusPlan: [FOCUS_MS, BREAK_MS], calendar: calendarState(now), notices, ci,
    ciSetup: ciSetup(githubToken, gitlabToken, gitlabHost), phone: phones.state(phone, now) };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('body is not a JSON object');
        resolve(v);
      } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function authorized(req) {
  const given = Buffer.from(String(req.headers['x-desk-token'] || ''));
  return given.length === TOKEN.length && crypto.timingSafeEqual(given, TOKEN);
}

const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

// An answer from the panel, or from a paired phone (its name) -> [status, body]
function decide({ id, decision, answers }, phone) {
  if (!['allow', 'deny', 'terminal', 'answer'].includes(decision)) return [400, { error: 'bad decision' }];
  const r = pending.get(String(id));
  if (!r) return [404, { error: 'unknown request' }];
  // A question is answered or sent to the terminal; a plain "allow" would leave the agent without an answer.
  if (r.questions ? !['answer', 'terminal'].includes(decision) : decision === 'answer') return [400, { error: 'bad decision' }];
  const picked = decision === 'answer' ? answersOf(r.questions, unpack(answers)) : null;
  if (decision === 'answer' && !picked) return [400, { error: 'bad answers' }];
  finish(r.id, decision, phone ? 'phone' : 'panel', picked, phone);
  return [200, { ok: true }];
}

function setFocus({ action }) {
  if (action === 'start') focus = { phase: 'focus', endsAt: Date.now() + FOCUS_MS };
  else if (action === 'stop') focus = null;
  else return [400, { error: 'bad action' }];
  return [200, { ok: true }];
}

// Everything a paired phone may do; anything else on the bridge (settings, tokens, hooks) is out of its reach.
async function fromPhone(phone, method, pathname, body) {
  const now = Date.now();
  const data = now - computer.at <= COMPUTER_STALE_MS ? computer.data : NO_COMPUTER;
  if (method === 'GET' && pathname === '/panel') return [200, { ...data, mediaHint: null, bridge: phoneState() }];
  if (method !== 'POST') return [404, { error: 'not found' }];
  if (pathname === '/listen') return listen(await body());
  if (pathname === '/decide') return decide(await body(), phone.name);
  if (pathname === '/focus') return setFocus(await body());
  if (pathname === '/adzan') return (await body()).action === 'stop' ? [200, { ok: stopAdzan() }] : [400, { error: 'bad action' }];
  if (pathname === '/media') {
    const { act } = await body();
    if (!MEDIA_ACTS.includes(act)) return [400, { error: 'bad action' }];
    if (!data.music || typeof data.music.ctl !== 'string') return [404, { error: 'nothing is playing' }];
    mediaAct = { act, ctl: data.music.ctl, at: now }; // the player the phone was shown; the phone cannot name one
    return [200, { ok: true }];
  }
  return [404, { error: 'not found' }];
}

const phones = createPhones({ dir: DIR, port: PHONE_PORT, readJson, handle: fromPhone, onPaired: name => alert(t('phoneTitle'), t('phoneBody', name), 'Glass') });

async function handle(req, res) {
  if ('origin' in req.headers || !HOSTS.has(req.headers.host) || !authorized(req)) return send(res, 403, { error: 'forbidden' });
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/state') {
    lastPoll = Date.now();
    floatMode = url.searchParams.get('float') === '1';
    return send(res, 200, state());
  }
  // From the floating window, every second while the panel is on its page.
  if (req.method === 'POST' && url.pathname === '/alive') {
    lastAlive = Date.now();
    return send(res, 200, { ok: true });
  }
  // From the panel, every second while phones are on: this computer's numbers. The answer is "<act> <player>" when a
  // phone pressed a music button, given out once: the panel may run in two places, and it is the one that may control players.
  if (req.method === 'POST' && url.pathname === '/computer') {
    const body = await readJson(req);
    const now = Date.now();
    computer = { data: Object.fromEntries(Object.keys(NO_COMPUTER).map(k => [k, body[k] ?? NO_COMPUTER[k]])), at: now };
    const todo = mediaAct && now - mediaAct.at <= COMPUTER_STALE_MS ? `${mediaAct.act} ${mediaAct.ctl}` : '';
    mediaAct = null;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(todo);
  }
  // From the Settings tab: show a QR code, take it away, or cut a phone off.
  if (req.method === 'POST' && url.pathname === '/phone') {
    const { action, id } = await readJson(req);
    if (action === 'pair') return send(res, 200, { ok: Boolean(phones.invite()) });
    if (action === 'cancel') { phones.cancel(); return send(res, 200, { ok: true }); }
    if (action === 'revoke') return phones.revoke(String(id)) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'unknown phone' });
    return send(res, 400, { error: 'bad action' });
  }
  if (req.method === 'POST' && url.pathname === '/hook') {
    const q = url.searchParams;
    const ev = { ...(await readJson(req)), agent: AGENTS[q.get('agent')] || 'Claude', tty: q.get('tty'), app: q.get('app'), pids: q.get('pids') };
    if (ev.agent === 'Claude' && ACCOUNT_ID.test(String(q.get('acct')))) lastAccount = q.get('acct');
    if (ev.hook_event_name === 'PermissionRequest') return onPermission(ev, res);
    onStatusEvent(ev);
    return res.end();
  }
  if (req.method === 'POST' && url.pathname === '/decide') {
    return send(res, ...decide(await readJson(req)));
  }
  // From desk-hook run as Claude Code's status line: the JSON Claude Code gives that command.
  if (req.method === 'POST' && url.pathname === '/quota') {
    const windows = claudeWindows(await readJson(req));
    if (windows.length) claudeQuota = windows; // early in a session there are none yet: keep the last ones
    return send(res, 200, { ok: true });
  }
  if (req.method === 'POST' && url.pathname === '/settings') {
    const body = await readJson(req);
    if ('lang' in body && !LANGS.includes(body.lang)) return send(res, 400, { error: 'bad lang' });
    if ('adzan' in body && typeof body.adzan !== 'boolean') return send(res, 400, { error: 'bad adzan' });
    if ('prayer' in body && typeof body.prayer !== 'boolean') return send(res, 400, { error: 'bad prayer' });
    if ('notch' in body && typeof body.notch !== 'boolean') return send(res, 400, { error: 'bad notch' });
    if ('phone' in body && typeof body.phone !== 'boolean') return send(res, 400, { error: 'bad phone' });
    if ('pill' in body && !pillList(body.pill)) return send(res, 400, { error: 'bad pill' });
    // '' clears a token or the host: GitHub then goes back to `gh auth token`, GitLab to gitlab.com.
    for (const k of ['githubToken', 'gitlabToken']) if (k in body && !(body[k] === '' || API_TOKEN.test(body[k]))) return send(res, 400, { error: `bad ${k}` });
    if ('gitlabHost' in body && !(body.gitlabHost === '' || gitlabHostOf(body.gitlabHost))) return send(res, 400, { error: 'bad gitlabHost' });
    if (body.gitlabHost) body.gitlabHost = gitlabHostOf(body.gitlabHost);
    const keys = ['lang', 'prayer', 'adzan', 'notch', 'phone', 'pill', 'githubToken', 'gitlabToken', 'gitlabHost'];
    const patch = Object.fromEntries(keys.filter(k => k in body).map(k => [k, body[k]]));
    if (['githubToken', 'gitlabToken', 'gitlabHost'].some(k => k in patch)) ciAt = 0; // read CI with it at the next poll
    const saved = settings.save(patch);
    if (!saved.prayer) stopAdzan();
    if ('phone' in patch) phones.sync(saved.phone);
    return send(res, 200, shown(saved));
  }
  // From the floating window: where the Mac is now (rounded to about 1 km), or why it cannot tell.
  if (req.method === 'POST' && url.pathname === '/location') {
    const { status, lat, lon, city } = await readJson(req);
    if (!['ok', 'denied', 'unavailable'].includes(status)) return send(res, 400, { error: 'bad status' });
    if (status === 'ok' && !(inRange(lat, -90, 90) && inRange(lon, -180, 180))) return send(res, 400, { error: 'bad place' });
    locationStatus = status;
    if (status !== 'ok' || !settings.load().autoLocation) return send(res, 200, { saved: false });
    const round = v => Math.round(v * 100) / 100;
    const name = typeof city === 'string' && city.trim() ? city : `${round(lat)}, ${round(lon)}`;
    settings.save({ lat: round(lat), lon: round(lon), city: name });
    return send(res, 200, { saved: true });
  }
  if (req.method === 'POST' && url.pathname === '/focus') {
    return send(res, ...setFocus(await readJson(req)));
  }
  // From the floating window: the next calendar event in the coming 12 hours, or why it cannot read the calendar.
  if (req.method === 'POST' && url.pathname === '/calendar') {
    const body = await readJson(req);
    if (!['ok', 'denied', 'waiting'].includes(body.status)) return send(res, 400, { error: 'bad status' });
    const next = body.status === 'ok' && body.next != null ? eventOf(body.next) : null;
    if (body.status === 'ok' && body.next != null && !next) return send(res, 400, { error: 'bad event' });
    calendar = { status: body.status, next, at: Date.now() };
    return send(res, 200, { ok: true });
  }
  if (req.method === 'POST' && url.pathname === '/adzan') {
    const { action, prayer } = await readJson(req);
    if (action === 'stop') return send(res, 200, { ok: stopAdzan() });
    if (action === 'test') return playAdzan(prayer === 'fajr' ? 'fajr' : 'dhuhr') ? send(res, 200, { ok: true }) : send(res, 404, { error: 'no adzan file' });
    return send(res, 400, { error: 'bad action' });
  }
  return send(res, 404, { error: 'not found' });
}

http.createServer((req, res) => handle(req, res).catch(err => {
  console.error('bad request:', err.message);
  if (!res.headersSent) send(res, 400, { error: 'bad request' });
})).listen(PORT, '127.0.0.1', () => console.error(`desk panel bridge on 127.0.0.1:${PORT}`));
setInterval(sweep, 1000);
phones.sync(settings.load().phone);
// launchd stops the bridge with SIGTERM; take the adzan player down with it.
process.on('SIGTERM', () => { stopAdzan(); process.exit(0); });
// The Windows/Linux app holds our stdin open: when it ends, even killed by an update, so do we. Else the next app would
// find the old bridge still answering and keep using it.
if (process.env.DESK_PANEL_PARENT) process.stdin.on('close', () => process.exit(0)).on('error', () => {}).resume();
