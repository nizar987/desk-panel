// The phone listener of the real bridge: pairing, what a phone may see and do, and how it is cut off.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import certs from '../bridge/cert.js';
import codes from '../bridge/qr.js';
import listener from '../bridge/phone.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 48500 + Math.floor(Math.random() * 90);
const PHONE_PORT = PORT + 100;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-phone-'));
const TOKEN = 'd'.repeat(64);
fs.writeFileSync(path.join(DIR, 'token'), TOKEN, { mode: 0o600 });
fs.writeFileSync(path.join(DIR, 'settings.json'), JSON.stringify({ githubToken: 'ghp_secret123' }));
const env = { ...process.env, DESK_PANEL_DIR: DIR, DESK_PANEL_PORT: String(PORT), DESK_PANEL_PHONE_PORT: String(PHONE_PORT), DESK_PANEL_NOTIFY: '0',
  DESK_PANEL_IDLE_MS: '1500', DESK_PANEL_CODE_MS: '1500', HOME: DIR, USERPROFILE: DIR, DESK_PANEL_SECURITY: path.join(DIR, 'none'), GITLAB_TOKEN: '',
  DESK_PANEL_USAGE_URL: 'http://127.0.0.1:9', DESK_PANEL_GITHUB_API: `http://127.0.0.1:${PORT + 300}`, DESK_PANEL_CI_EVERY_MS: '200', DESK_PANEL_LISTEN_MS: '1000' };

const sleep = ms => new Promise(r => setTimeout(r, ms));
function request(mod, options, body) {
  return new Promise((resolve, reject) => {
    const req = mod.request({ host: '127.0.0.1', agent: false, ...options }, res => {
      const cert = res.socket.getPeerCertificate ? res.socket.getPeerCertificate().raw : null;
      let text = '';
      res.on('data', c => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, text, cert, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const panel = (method, url, body) => request(http, { port: PORT, method, path: url, headers: { 'x-desk-token': TOKEN } }, body);
const phone = (method, url, body, token, headers = {}) => request(https, { port: PHONE_PORT, method, path: url, rejectUnauthorized: false,
  headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }, body);
const state = async () => (await panel('GET', '/state')).json();
const ask = (session, cmd) => panel('POST', '/hook?agent=claude', { session_id: session, cwd: '/x/app', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: cmd } });

// Phones already paired with the bridge below. Pairing itself is tested on createPhones, which gives the link in the QR code.
const secret = crypto.randomBytes(32).toString('base64url');
const saved = (id, name) => ({ id, name, hash: crypto.createHash('sha256').update(secret).digest('hex') });
fs.writeFileSync(path.join(DIR, 'phones.json'), JSON.stringify([saved('phone-_1', 'Pixel 9'), saved('phone-_2', 'Lama')]));
const PIXEL = `phone-_1.${secret}`;
const OLD = `phone-_2.${secret}`;

let server;
test.before(async () => {
  server = spawn(process.execPath, [path.join(ROOT, 'bridge/server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await panel('GET', '/state'); return; } catch { await sleep(50); } }
  throw new Error('bridge did not start');
});
test.after(() => server.kill());

const until = async (what, ok) => { for (let i = 0; i < 60; i++) { if (await ok()) return; await sleep(50); } throw new Error(`never: ${what}`); };
const listening = () => phone('GET', '/panel').then(() => true, () => false);

test('the listener is off until the user turns it on, and off again after', async () => {
  assert.equal(await listening(), false);
  assert.equal((await state()).phone.on, false);
  assert.equal((await panel('POST', '/settings', { phone: 'yes' })).status, 400);
  await panel('POST', '/settings', { phone: true });
  await until('listener up', listening);
  await panel('POST', '/settings', { phone: false });
  await until('listener down', async () => !(await listening()));
  await panel('POST', '/settings', { phone: true });
  await until('listener up again', listening);
});

test('nothing without a token of its own; not the main token, not a browser', async () => {
  for (const t of [undefined, TOKEN, `phone-_1.${TOKEN}`, `nobody-1.${secret}`, 'phone-_1.']) assert.equal((await phone('GET', '/panel', undefined, t)).status, 401);
  assert.equal((await phone('GET', '/panel', undefined, PIXEL, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await phone('GET', '/panel', undefined, undefined, { 'x-desk-token': TOKEN })).status, 401);
  assert.equal((await phone('POST', '/pair', { code: 'x' })).status, 403); // no QR code on screen
  // The rest of the bridge is not there for a phone.
  for (const p of ['/settings', '/hook', '/computer', '/phone', '/location', '/quota', '/state']) assert.equal((await phone('POST', p, {}, PIXEL)).status, 404);
});

test('a phone sees the panel without secrets, and the computer numbers only while fresh', async () => {
  await panel('POST', '/hook?agent=claude&tty=ttys001&pids=1,2', { session_id: 's', cwd: '/x/app', hook_event_name: 'UserPromptSubmit' });
  assert.equal((await phone('GET', '/panel', undefined, PIXEL)).json().cpu, null);
  await panel('POST', '/computer', { cpu: 12, music: { ctl: 'Google Chrome', title: 'Lagu', playing: true }, extra: 'x' });
  const r = await phone('GET', '/panel', undefined, PIXEL);
  const got = r.json();
  assert.equal(got.cpu, 12);
  assert.equal('extra' in got, false);
  assert.deepEqual(got.apps, []);
  const s = got.bridge.sessions.find(x => x.id === 's');
  assert.equal(s.project, 'app');
  for (const k of ['tty', 'app', 'pids', 'cwd']) assert.equal(k in s, false, k);
  for (const k of ['ciSetup', 'phone', 'notices', 'pill']) assert.equal(k in got.bridge, false, k);
  assert.equal(/ghp_|secret123/.test(r.text), false);
  assert.equal((await state()).phone.phones.find(p => p.name === 'Pixel 9').seen > 0, true);
});

test('an open phone holds a request and answers it, under its name in the log', async () => {
  await sleep(1600); // the panel on the computer is gone; only the phone looks
  await phone('GET', '/panel', undefined, PIXEL);
  const held = ask('s2', 'npm test');
  let req;
  await until('request on the phone', async () => { [req] = (await phone('GET', '/panel', undefined, PIXEL)).json().bridge.pending; return req; });
  assert.equal('input' in req, false);
  assert.equal((await phone('POST', '/decide', { id: req.id, decision: 'approve' }, PIXEL)).status, 400);
  assert.equal((await phone('POST', '/decide', { id: req.id, decision: 'allow' }, PIXEL)).status, 200);
  assert.equal(JSON.parse((await held).text).hookSpecificOutput.decision.behavior, 'allow');
  await sleep(100);
  const last = JSON.parse(fs.readFileSync(path.join(DIR, 'decisions.log'), 'utf8').trim().split('\n').pop());
  assert.equal(last.phone, 'Pixel 9');
  assert.equal(last.reason, 'phone');
});

test('a phone that leaves sends the request back to the terminal, never approves it', async () => {
  await phone('GET', '/panel', undefined, PIXEL);
  assert.equal((await ask('s3', 'rm x')).text, ''); // no more polls: empty, so the agent asks in the terminal
});

const listen = after => phone('POST', '/listen', { after }, PIXEL);

test('a phone in a pocket hears of a request and of its answer, but does not hold it', async () => {
  assert.equal((await phone('POST', '/listen', { after: 0 })).status, 401);
  assert.equal((await listen('x')).status, 400);
  const first = (await listen(0)).json();
  assert.deepEqual([first.asks, first.events], [[], []], 'old news is not told to a new listener');
  assert.equal((await listen(first.at)).json().at, first.at, 'nothing new: an empty answer after a while');

  await sleep(1600); // no panel anywhere: only the listener
  const quiet = listen(first.at);
  await sleep(100);
  assert.equal((await ask('s4', 'secret-command')).text, '', 'goes to the terminal at once');
  const told = await quiet;
  assert.deepEqual(told.json().events.map(e => e.kind), ['terminal']);
  assert.equal(told.text.includes('secret-command'), false, 'the lock screen never shows the command');

  await state(); // the panel on the computer is open again
  const next = listen(told.json().at);
  await sleep(100);
  const held = ask('s5', 'npm test');
  const got = (await next).json();
  assert.equal(got.asks.length, 1);
  assert.equal(got.events.length, 0);
  const gone = listen(got.at);
  await sleep(100);
  await panel('POST', '/decide', { id: got.asks[0].id, decision: 'deny' });
  await held;
  assert.deepEqual((await gone).json().asks, []);
});

test('a phone in a pocket hears of CI with the panel closed', async () => {
  let run = { id: 5, name: 'Tests', status: 'in_progress', conclusion: null, head_branch: 'main', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), html_url: 'https://github.com/a/b/actions/runs/5', workflow_id: 1 };
  const github = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(pathname === '/user/repos' ? [] : pathname.endsWith('/runs') ? { workflow_runs: [run] } : { jobs: [] }));
  });
  await new Promise(r => github.listen(PORT + 300, '127.0.0.1', r));
  try {
    const file = path.join(DIR, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ciRepos: ['github.com/a/b'] }));
    let { at } = (await listen(0)).json();
    for (let i = 0; i < 3; i++) ({ at } = (await listen(at)).json()); // long enough to have seen it running
    run = { ...run, status: 'completed', conclusion: 'failure' };
    let events = [];
    for (let i = 0; i < 5 && !events.length; i++) ({ at, events } = (await listen(at)).json());
    assert.deepEqual(events.map(e => [e.kind, e.title, e.msg]), [['ci', 'CI gagal: b', 'Tests · main']]);
  } finally { github.close(); github.closeAllConnections(); }
});

test('prayer times can be turned off, on the phone too', async () => {
  assert.equal((await panel('POST', '/settings', { prayer: 'no' })).status, 400);
  await panel('POST', '/settings', { prayer: false });
  assert.equal((await state()).prayer, null);
  assert.equal((await phone('GET', '/panel', undefined, PIXEL)).json().bridge.prayer, null);
  await panel('POST', '/settings', { prayer: true });
  assert.ok((await state()).prayer.next);
});

test('focus, the adzan, and one music button to the player on screen', async () => {
  assert.equal((await phone('POST', '/focus', { action: 'start' }, PIXEL)).status, 200);
  assert.equal((await phone('GET', '/panel', undefined, PIXEL)).json().bridge.focus.phase, 'focus');
  assert.equal((await phone('POST', '/focus', { action: 'stop' }, PIXEL)).status, 200);
  assert.equal((await phone('POST', '/adzan', { action: 'test' }, PIXEL)).status, 400);
  assert.equal((await phone('POST', '/adzan', { action: 'stop' }, PIXEL)).status, 200);
  await panel('POST', '/computer', { music: { ctl: 'Google Chrome', title: 'Lagu', playing: true } });
  assert.equal((await phone('POST', '/media', { act: 'eject' }, PIXEL)).status, 400);
  assert.equal((await phone('POST', '/media', { act: 'next', ctl: 'Evil' }, PIXEL)).status, 200);
  assert.equal((await panel('POST', '/computer', {})).text, 'next Google Chrome');
  assert.equal((await panel('POST', '/computer', {})).text, ''); // once
  assert.equal((await phone('POST', '/media', { act: 'next' }, PIXEL)).status, 404); // nothing plays now
});

test('a phone is cut off from the panel, or leaves by itself', async () => {
  const { at } = (await listen(0)).json();
  const waiting = listen(at);
  await sleep(100);
  assert.equal((await panel('POST', '/phone', { action: 'revoke', id: 'phone-_1' })).status, 200);
  assert.equal((await waiting).status, 401, 'cut off while it listened');
  assert.equal((await phone('GET', '/panel', undefined, PIXEL)).status, 401);
  assert.equal((await phone('POST', '/forget', {}, OLD)).status, 200);
  assert.equal((await phone('GET', '/panel', undefined, OLD)).status, 401);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(DIR, 'phones.json'), 'utf8')), []);
  assert.equal((await panel('POST', '/phone', { action: 'revoke', id: 'phone-_1' })).status, 404);
});

test('pairing: one use, five tries, a time limit, the certificate from the QR code, only a hash kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-pair-'));
  const port = PORT + 200;
  const paired = [];
  const at = (method, url, body, token) => request(https, { port, method, path: url, rejectUnauthorized: false, headers: token ? { authorization: `Bearer ${token}` } : {} }, body);
  const readJson = async req => { let s = ''; for await (const c of req) s += c; return JSON.parse(s); };
  let lan = [];
  const phones = listener.createPhones({ dir, port, readJson, handle: async p => [200, { hello: p.name }], onPaired: n => paired.push(n), addresses: () => lan });
  phones.sync(true);
  try {
    await until('up', () => at('GET', '/').then(() => true, () => false));
    assert.equal(phones.invite(), '');
    assert.equal(phones.state(true, Date.now()).problem, 'no-network');
    lan = ['192.168.1.5'];
    const link = () => new URL(phones.invite()).searchParams;
    let q = link();
    assert.equal(q.get('h'), '192.168.1.5');
    const ok = await at('POST', '/pair', { code: q.get('c'), name: '  Pixel\n9 ' });
    assert.equal(ok.status, 200);
    assert.equal(crypto.createHash('sha256').update(ok.cert).digest('base64url'), q.get('f'));
    assert.deepEqual(paired, ['Pixel 9']);
    const { token } = ok.json();
    assert.equal((await at('GET', '/x', undefined, token)).json().hello, 'Pixel 9');
    const file = fs.readFileSync(path.join(dir, 'phones.json'), 'utf8');
    assert.equal(file.includes(token.split('.')[1]), false);
    if (process.platform !== 'win32') for (const f of ['phones.json', 'phone-cert.pem']) assert.equal(fs.statSync(path.join(dir, f)).mode & 0o777, 0o600);
    assert.equal((await at('POST', '/pair', { code: q.get('c') })).status, 403); // used

    q = link();
    for (let i = 0; i < 5; i++) assert.equal((await at('POST', '/pair', { code: 'wrong' })).status, 403);
    assert.equal((await at('POST', '/pair', { code: q.get('c') })).status, 403); // too many tries
    assert.equal((await at('POST', '/pair', { code: 7 })).status, 403);
    assert.equal(phones.state(true, Date.now()).pairing, null);
    assert.equal(phones.state(true, Date.now()).phones.length, 1);

    phones.invite();
    assert.equal(phones.state(true, Date.now() + 3 * 60_000).pairing, null); // expired
  } finally { phones.stop(); }
});

test('the certificate is kept, and names, addresses and QR sizes are sane', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-cert-'));
  const a = certs.loadCert(dir);
  assert.equal(certs.loadCert(dir).fingerprint, a.fingerprint);
  const x = new crypto.X509Certificate(a.cert);
  assert.equal(x.verify(x.publicKey), true);
  assert.equal(listener.nameOf('\u0000\u202e  '), 'HP');
  assert.equal(listener.nameOf('x'.repeat(99)).length, 40);
  const ip = address => [{ family: 'IPv4', internal: false, address }];
  assert.deepEqual(listener.hosts({ bridge100: ip('192.168.64.1'), en0: ip('10.0.0.7'), utun3: ip('100.64.0.1'), lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }] }), ['10.0.0.7', '192.168.64.1']);
  // Read back with Apple's detector for versions 1 to 13; this pins the output it read.
  const q = codes.qr('deskpanel://pair');
  assert.equal(q.size, 25);
  assert.equal(crypto.createHash('sha256').update(q.path).digest('hex').slice(0, 16), 'f9a033ecbb3245ae');
  assert.throws(() => codes.qr('x'.repeat(400)), /too long/);
});

test('settings.sh: the phone commands and nothing near them', { skip: process.platform === 'win32' }, async () => {
  fs.mkdirSync(path.join(DIR, '.desk-panel'), { recursive: true });
  fs.writeFileSync(path.join(DIR, '.desk-panel', 'token'), TOKEN);
  const sh = (...args) => spawnSync('bash', [path.join(ROOT, 'widget/desk-panel.widget/settings.sh'), ...args], { env }).status;
  assert.equal(sh('phone', 'off'), 0);
  assert.equal((await state()).phone.on, false);
  assert.equal(sh('phone', 'on'), 0);
  assert.equal(sh('phone', 'pair'), 0);
  assert.equal(sh('phone', 'cancel'), 0);
  assert.equal(sh('phone', 'revoke', 'a"b-c_d1'), 1);
  assert.equal(sh('phone', 'revoke', 'short'), 1);
  assert.equal(sh('phone', 'reboot'), 1);
});
