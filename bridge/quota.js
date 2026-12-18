// How much of each agent's usage limit is spent. A window is { span (minutes), pct (0-100), resetsAt (ms) }.
// Claude: the Anthropic usage endpoint, asked with the Claude Code sign-in token from the Keychain (works for the
// desktop app too), and the rate_limits Claude Code sends to its status line command, which desk-hook forwards here.
// Codex writes rate_limits into its own session files under ~/.codex/sessions. Gemini CLI keeps no such record.
'use strict';
const fs = require('fs');
const path = require('path');

const TAIL = 256 * 1024;
const CLAUDE_SPANS = { five_hour: 300, seven_day: 10080 };

const pctOk = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
const secOk = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
const win = (span, pct, resetsAtSec) => ({ span, pct: Math.round(pct * 10) / 10, resetsAt: resetsAtSec * 1000 });

// Status line JSON -> windows. Windows that are missing or malformed are left out.
function claudeWindows(body) {
  const rl = body && typeof body.rate_limits === 'object' && body.rate_limits ? body.rate_limits : {};
  return Object.entries(CLAUDE_SPANS).flatMap(([key, span]) => {
    const w = rl[key];
    return w && pctOk(w.used_percentage) && secOk(w.resets_at) ? [win(span, w.used_percentage, w.resets_at)] : [];
  });
}

// Anthropic usage endpoint JSON -> windows: { five_hour: { utilization: 23, resets_at: "2026-12-18T12:00:00Z" }, ... }.
function usageWindows(body) {
  const b = body && typeof body === 'object' ? body : {};
  return Object.entries(CLAUDE_SPANS).flatMap(([key, span]) => {
    const w = b[key];
    const at = w && typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : NaN;
    return w && typeof w.utilization === 'number' && Number.isFinite(w.utilization) && w.utilization >= 0 && at > 0
      ? [win(span, Math.min(100, w.utilization), at / 1000)] : [];
  });
}

// The Keychain item Claude Code keeps -> its access token, or '' when it is missing or expired. An expired token
// is left for Claude Code to refresh: refreshing it here would replace the sign-in Claude Code holds.
function accessTokenOf(secret, now) {
  let o;
  try { o = JSON.parse(secret); } catch { return ''; }
  const a = o && o.claudeAiOauth;
  if (!a || typeof a.accessToken !== 'string' || !a.accessToken) return '';
  return typeof a.expiresAt === 'number' && a.expiresAt <= now ? '' : a.accessToken;
}

// The last rate_limits in a piece of a Codex session file that has a limit window, as windows.
function codexWindows(text) {
  for (const line of String(text).split('\n').reverse()) {
    if (!line.includes('"rate_limits"')) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; } // the first line of a tail is usually cut
    const rl = e && e.payload && e.payload.rate_limits;
    if (!rl || typeof rl !== 'object') continue;
    const wins = [rl.primary, rl.secondary].flatMap(w => (w && pctOk(w.used_percent) && secOk(w.resets_at)
      && Number.isInteger(w.window_minutes) && w.window_minutes > 0 ? [win(w.window_minutes, w.used_percent, w.resets_at)] : []));
    if (wins.length) return wins;
  }
  return [];
}

const subdirs = dir => {
  try { return fs.readdirSync(dir).filter(n => /^\d+$/.test(n)).sort((a, b) => b - a); } catch { return []; }
};

// The newest session file: it may sit in yesterday's folder when a session runs past midnight, so the two newest
// day folders are compared by modification time.
function newestCodexFile(root) {
  const days = subdirs(root).flatMap(y => subdirs(path.join(root, y)).flatMap(m => subdirs(path.join(root, y, m))
    .map(d => path.join(root, y, m, d)))).slice(0, 2);
  let best = null;
  for (const day of days) {
    let names = [];
    try { names = fs.readdirSync(day).filter(n => n.endsWith('.jsonl')); } catch { continue; }
    for (const n of names) {
      const file = path.join(day, n);
      try {
        const mtime = fs.statSync(file).mtimeMs;
        if (!best || mtime > best.mtime) best = { file, mtime };
      } catch { /* removed meanwhile */ }
    }
  }
  return best;
}

function readTail(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, TAIL));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// Reads the newest Codex session file again only when it changed.
function codexReader(root) {
  let seen = '';
  let windows = [];
  return () => {
    const f = newestCodexFile(root);
    if (!f) return windows;
    const key = `${f.file}:${f.mtime}`;
    if (key === seen) return windows;
    seen = key;
    try {
      const found = codexWindows(readTail(f.file));
      if (found.length) windows = found; // a new session has no limits until its first reply: keep the last ones
    } catch (err) {
      console.error('codex quota read failed:', err.message);
    }
    return windows;
  };
}

// Windows whose reset time has passed say nothing about now, so they are dropped.
const current = (windows, now) => windows.filter(w => w.resetsAt > now);

module.exports = { claudeWindows, usageWindows, accessTokenOf, codexWindows, newestCodexFile, codexReader, current };
