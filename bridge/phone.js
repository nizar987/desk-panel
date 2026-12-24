// The phone app's way in: an HTTPS listener on the local network, apart from the bridge's own on 127.0.0.1.
// Off until the user turns it on (settings.phone). A phone pairs once with a one-time code from the QR code on the
// computer's screen and gets a token of its own; only the token's hash is kept, and the user can revoke it.
'use strict';
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadCert } = require('./cert.js');
const { qr } = require('./qr.js');

const CODE_MS = Number(process.env.DESK_PANEL_CODE_MS) || 2 * 60_000;
const MAX_TRIES = 5; // wrong codes before the QR code on screen stops working
const MAX_PHONES = 10;
const MAX_NAME = 40;
const MAX_HOSTS = 4;
const MAX_CONNECTIONS = 40;
const RETRY_MS = 10_000;
const LOCAL = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/;
const LAN = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const REAL_NIC = /^(en|eth|wl|wi-?fi|ethernet)/i; // before the bridges of virtual machines and containers

const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const random = n => crypto.randomBytes(n).toString('base64url');
const nameOf = v => String(typeof v === 'string' ? v : '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, MAX_NAME) || 'HP';

// This computer's addresses on the local network, the likeliest first
function hosts(nics = os.networkInterfaces()) {
  return Object.entries(nics)
    .flatMap(([nic, list]) => (list || []).filter(a => a.family === 'IPv4' && !a.internal && LAN.test(a.address)).map(a => ({ nic, address: a.address })))
    .sort((a, b) => REAL_NIC.test(b.nic) - REAL_NIC.test(a.nic)).slice(0, MAX_HOSTS).map(a => a.address);
}

// handle(phone, method, path, readBody) -> [status, body] answers a paired phone; onPaired(name) hears of a new one.
function createPhones({ dir, port, readJson, handle, onPaired, addresses = hosts }) {
  const file = path.join(dir, 'phones.json');
  let phones = [];
  let server = null;
  let problem = ''; // why the listener is not up: '' | 'port' | 'failed'
  let refused = ''; // why there is no QR code: '' | 'full' | 'no-network'
  let retryAt = 0;
  let pairing = null; // { code, until, tries, qr }
  let cert = null;
  const seen = new Map(); // phone id -> last request

  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    phones = (Array.isArray(saved) ? saved : []).filter(p => p && typeof p.id === 'string' && /^[0-9a-f]{64}$/.test(p.hash)).map(p => ({ id: p.id, name: nameOf(p.name), hash: p.hash }));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('phones.json unreadable, no phone is paired:', e.message);
  }
  const save = next => {
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
    phones = next;
  };

  // "Authorization: Bearer <id>.<secret>"
  const phoneOf = req => {
    const [, id, secret] = String(req.headers.authorization || '').match(/^Bearer ([\w-]+)\.([\w-]+)$/) || [];
    const p = id && phones.find(x => x.id === id);
    return p && same(p.hash, hash(secret)) ? p : null;
  };

  function pair(body) {
    if (!pairing || Date.now() > pairing.until) { pairing = null; return [403, { error: 'expired' }]; }
    if (typeof body.code !== 'string' || !same(body.code, pairing.code)) {
      if (++pairing.tries >= MAX_TRIES) pairing = null;
      return [403, { error: 'bad code' }];
    }
    pairing = null; // works once
    const phone = { id: random(6), name: nameOf(body.name) };
    const secret = random(32);
    save([...phones, { ...phone, hash: hash(secret) }]);
    onPaired(phone.name);
    return [200, { token: `${phone.id}.${secret}`, computer: os.hostname().replace(/\.local$/, '') }];
  }

  async function answer(req) {
    if ('origin' in req.headers || !LOCAL.test(String(req.socket.remoteAddress).replace('::ffff:', ''))) return [403, { error: 'forbidden' }];
    const { pathname } = new URL(req.url, 'https://desk-panel');
    if (req.method === 'POST' && pathname === '/pair') return pair(await readJson(req));
    const phone = phoneOf(req);
    if (!phone) return [401, { error: 'not paired' }];
    // A phone that only listens for notifications is in a pocket: it must not hold requests as one on screen does.
    if (pathname !== '/listen') seen.set(phone.id, Date.now());
    if (req.method === 'POST' && pathname === '/forget') return [200, { ok: revoke(phone.id) }];
    const out = await handle(phone, req.method, pathname, () => readJson(req));
    return phoneOf(req) ? out : [401, { error: 'not paired' }]; // cut off while it listened
  }

  function start() {
    try { cert = loadCert(dir); } catch (e) { problem = 'failed'; return console.error('phone certificate failed:', e.message); }
    const s = https.createServer({ key: cert.key, cert: cert.cert, minVersion: 'TLSv1.3' }, async (req, res) => {
      let out;
      try { out = await answer(req); } catch (e) { console.error('bad phone request:', e.message); out = [400, { error: 'bad request' }]; }
      if (res.destroyed) return;
      res.writeHead(out[0], { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out[1]));
    });
    s.maxConnections = MAX_CONNECTIONS;
    s.on('error', e => {
      console.error('phone listener failed:', e.message);
      problem = e.code === 'EADDRINUSE' ? 'port' : 'failed';
      if (server === s) server = null;
    });
    s.listen(port, '0.0.0.0', () => { problem = ''; console.error(`phone listener on port ${port}`); });
    server = s;
  }

  function stop() {
    pairing = null;
    problem = '';
    refused = '';
    seen.clear();
    if (!server) return;
    server.close();
    server.closeAllConnections();
    server = null;
  }

  // Makes the listener match the setting; called every second, so a hand-edited settings.json counts too.
  function sync(on) {
    if (!on) { retryAt = 0; return stop(); }
    if (server || Date.now() < retryAt) return undefined;
    retryAt = Date.now() + RETRY_MS;
    return start();
  }

  // Shows a new QR code, which replaces the one before, and gives its link; '' when it cannot, and the state says why.
  function invite() {
    if (!server || !server.listening) return '';
    const list = addresses();
    refused = phones.length >= MAX_PHONES ? 'full' : list.length ? '' : 'no-network';
    if (refused) return '';
    const code = random(16);
    const link = `deskpanel://pair?h=${list.join(',')}&p=${port}&f=${cert.fingerprint}&c=${code}`;
    pairing = { code, until: Date.now() + CODE_MS, tries: 0, qr: qr(link) };
    return link;
  }

  function revoke(id) {
    if (!phones.some(p => p.id === id)) return false;
    save(phones.filter(p => p.id !== id));
    refused = '';
    seen.delete(id);
    return true;
  }

  // For the panel on this computer only: the QR code lets a phone in. `on` comes first: panel.sh looks for it.
  function state(on, now) {
    if (pairing && now > pairing.until) pairing = null;
    return { on, problem: problem || refused, pairing: pairing && { until: pairing.until, ...pairing.qr }, phones: phones.map(({ id, name }) => ({ id, name, seen: seen.get(id) || 0 })) };
  }

  const lastSeen = () => Math.max(0, ...seen.values());
  return { sync, stop, invite, cancel: () => { pairing = null; }, revoke, state, lastSeen };
}

module.exports = { createPhones, hosts, nameOf };
