// The widget sends its actions as Übersicht shell commands (decide.sh, settings.sh, media.sh, ...). The desktop app has
// no shell scripts, so this turns each command into what the script would have done: a POST to the bridge, a media
// control, or nothing (the Mac-only ones). The checks are the scripts' own, so the same input passes or fails.

const REQ_ID = /^[a-f0-9]{16}$/;
const PICKS = /^[0-9](,[0-9])*(;[0-9](,[0-9])*){0,3}$/;
const PILL = /^([a-z]+(,[a-z]+){0,6})?$/;
const MEDIA_ACTS = new Set(['playpause', 'next', 'prev']);

// Splits a command line into words, with '...' and "..." kept as one word, like the shell does.
export function words(cmd) {
  const out = [];
  const re = /'([^']*)'|"([^"]*)"|(\S+)/g;
  for (let m; (m = re.exec(cmd));) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function decide([id, decision, picks]) {
  if (!REQ_ID.test(id || '')) return null;
  if (['allow', 'deny', 'terminal'].includes(decision)) return { path: 'decide', body: { id, decision } };
  if (decision !== 'answer' || !PICKS.test(picks || '')) return null;
  const answers = picks.split(';').map(q => q.split(',').map(Number));
  return { path: 'decide', body: { id, decision: 'answer', answers } };
}

const TOKEN = /^[A-Za-z0-9_.+=:\/-]{8,512}$/; // same as bridge/settings.js
const HOSTNAME = /^[a-z0-9.-]{1,253}(:[0-9]{1,5})?$/;

function settings([what, arg = '', value = '']) {
  const key = `${what} ${arg}`;
  if (what === 'token' && (arg === 'github' || arg === 'gitlab') && (value === 'clear' || TOKEN.test(value))) {
    return { path: 'settings', body: { [`${arg}Token`]: value === 'clear' ? '' : value } };
  }
  if (what === 'gitlabhost' && (arg === 'clear' || HOSTNAME.test(arg))) return { path: 'settings', body: { gitlabHost: arg === 'clear' ? '' : arg } };
  if (what === 'pill') return PILL.test(arg) ? { path: 'settings', body: { pill: arg ? arg.split(',') : [] } } : null;
  if (key === 'lang id' || key === 'lang en') return { path: 'settings', body: { lang: arg } };
  if (key === 'adzan on' || key === 'adzan off') return { path: 'settings', body: { adzan: arg === 'on' } };
  if (key === 'stop ' || key === 'test ') return { path: 'adzan', body: { action: what } };
  if (key === 'test fajr') return { path: 'adzan', body: { action: 'test', prayer: 'fajr' } };
  if (key === 'focus start' || key === 'focus stop') return { path: 'focus', body: { action: arg } };
  return null;
}

// -> { bridge: { path, body } } | { media: { ctl, act } } | { none: true } | null (not a command the widget sends)
export function toAction(cmd) {
  const [script, ...args] = words(String(cmd));
  switch (script) {
    case 'desk-panel.widget/decide.sh': { const b = decide(args); return b && { bridge: b }; }
    case 'desk-panel.widget/settings.sh': { const b = settings(args); return b && { bridge: b }; }
    case 'desk-panel.widget/media.sh':
      return args.length === 2 && args[0] && MEDIA_ACTS.has(args[1]) ? { media: { ctl: args[0], act: args[1] } } : null;
    case 'desk-panel.widget/focus.sh': // brings a Mac terminal tab forward; sessions here carry no app, so never sent
    case 'open': // reopens Dia on the Mac
      return { none: true };
    default:
      return null;
  }
}
