#!/usr/bin/env node
// desk-hook.js <EventName> [claude|codex|gemini]: desk-hook (the bash script the Mac uses) for Windows and Linux,
// where bash and curl may be missing. Forwards the hook JSON on stdin to the desk panel bridge.
// It never gets in the agent's way: on any failure it exits 0 with no output, so the agent shows its own prompt.
'use strict';
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = process.env.DESK_PANEL_DIR || path.join(os.homedir(), '.desk-panel');
const PORT = Number(process.env.DESK_PANEL_PORT) || 47821;
const CONNECT_MS = 1000;
const SEND_MS = 2000; // for every event but PermissionRequest, which waits for the panel with no time limit
const [event = '', agent = 'claude'] = process.argv.slice(2);
const quit = () => process.exit(0);
const MAX_PIDS = 16;
const LIST_MS = 2500; // the agents give SessionStart 5 seconds

// The processes above pid, nearest first: one of them owns the terminal's window. parentOf(pid) -> { ppid, name }.
// Stops at the Windows shell, which starts apps but is never the terminal.
function chain(pid, parentOf) {
  const out = [];
  for (let p = pid; p > 1 && out.length < MAX_PIDS && !out.includes(p);) {
    const info = parentOf(p);
    if (!info || /^explorer\.exe$/i.test(info.name)) break;
    out.push(p);
    p = info.ppid;
  }
  return out;
}

// "pid ppid name" lines -> parentOf
function table(text) {
  const all = new Map(text.split(/\r?\n/).map(l => l.match(/^(\d+) (\d+) (.*)$/)).filter(Boolean)
    .map(m => [Number(m[1]), { ppid: Number(m[2]), name: m[3].trim() }]));
  return pid => all.get(pid);
}

// Linux: "pid (name) state ppid ..."; the name may hold spaces and brackets.
function procStat(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const end = s.lastIndexOf(')');
    return { ppid: Number(s.slice(end + 2).split(' ')[1]), name: s.slice(s.indexOf('(') + 1, end) };
  } catch { return null; }
}

// Lets a click on the panel row bring the terminal forward. Wayland lets no app do that, so nothing is sent there.
// Listing processes on Windows takes about a second, so it is done once, when the session starts.
function terminalPids() {
  if (process.platform === 'linux' && ['SessionStart', 'UserPromptSubmit', 'BeforeAgent'].includes(event)) {
    return process.env.WAYLAND_DISPLAY ? [] : chain(process.ppid, procStat);
  }
  if (process.platform !== 'win32' || event !== 'SessionStart') return [];
  try {
    const list = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }';
    return chain(process.ppid, table(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', list],
      { encoding: 'utf8', timeout: LIST_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 22 })));
  } catch { return []; }
}

// Claude Code's status line carries the usage limits; everything else is a hook event.
function target() {
  if (event === 'StatusLine') return '/quota';
  const q = new URLSearchParams({ agent });
  // The account the session runs on (the desktop app sets it), so the panel knows whose usage limits matter.
  const acct = process.env.CLAUDE_CODE_ACCOUNT_UUID || '';
  if (/^[0-9a-fA-F-]{36}$/.test(acct)) q.set('acct', acct);
  const pids = terminalPids();
  if (pids.length) q.set('pids', pids.join(','));
  return `/hook?${q}`;
}

function send(token, body) {
  const wait = event === 'PermissionRequest';
  const req = http.request({ host: '127.0.0.1', port: PORT, path: target(), method: 'POST',
    headers: { 'X-Desk-Token': token, 'Content-Type': 'application/json', 'Content-Length': body.length } }, res => {
    const out = [];
    res.on('data', c => out.push(c));
    res.on('end', () => {
      if (wait && res.statusCode === 200) process.stdout.write(Buffer.concat(out), quit); // the decision, if any
      else quit();
    });
    res.on('error', quit);
  });
  const connect = setTimeout(() => { req.destroy(); quit(); }, CONNECT_MS);
  req.on('socket', s => s.on('connect', () => clearTimeout(connect)));
  if (!wait) setTimeout(quit, SEND_MS);
  req.on('error', quit);
  req.end(body);
}

function main() {
  let token;
  try { token = fs.readFileSync(path.join(DIR, 'token'), 'utf8').trim(); } catch { return quit(); }
  const chunks = [];
  process.stdin.on('data', c => chunks.push(c));
  process.stdin.on('end', () => send(token, Buffer.concat(chunks)));
  process.stdin.on('error', quit);
}

if (require.main === module) main();
module.exports = { chain, table };
