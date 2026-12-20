#!/usr/bin/env node
// desk-hook.js <EventName> [claude|codex|gemini]: desk-hook (the bash script the Mac uses) for Windows and Linux,
// where bash and curl may be missing. Forwards the hook JSON on stdin to the desk panel bridge.
// It never gets in the agent's way: on any failure it exits 0 with no output, so the agent shows its own prompt.
'use strict';
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const DIR = process.env.DESK_PANEL_DIR || path.join(os.homedir(), '.desk-panel');
const PORT = Number(process.env.DESK_PANEL_PORT) || 47821;
const CONNECT_MS = 1000;
const SEND_MS = 2000; // for every event but PermissionRequest, which waits for the panel with no time limit
const [event = '', agent = 'claude'] = process.argv.slice(2);
const quit = () => process.exit(0);

let token;
try { token = fs.readFileSync(path.join(DIR, 'token'), 'utf8').trim(); } catch { quit(); }

// Claude Code's status line carries the usage limits; everything else is a hook event.
function target() {
  if (event === 'StatusLine') return '/quota';
  const q = new URLSearchParams({ agent });
  // The account the session runs on (the desktop app sets it), so the panel knows whose usage limits matter.
  const acct = process.env.CLAUDE_CODE_ACCOUNT_UUID || '';
  if (/^[0-9a-fA-F-]{36}$/.test(acct)) q.set('acct', acct);
  return `/hook?${q}`;
}

function send(body) {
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

const chunks = [];
process.stdin.on('data', c => chunks.push(c));
process.stdin.on('end', () => send(Buffer.concat(chunks)));
process.stdin.on('error', quit);
