// A self-signed certificate for the phone listener, made without openssl (Windows has none) or npm packages: Node can
// make keys and signatures but not certificates, so the few DER structures are written out here.
// Nobody checks its name or dates: the phone trusts exactly one certificate, by the fingerprint in the QR code.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  const n = body.length;
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), body]);
}
const seq = (...parts) => der(0x30, ...parts);
const ECDSA_SHA256 = seq(Buffer.from('06082a8648ce3d040302', 'hex')); // 1.2.840.10045.4.3.2
const COMMON_NAME = Buffer.from('0603550403', 'hex'); // 2.5.4.3
const NAME = seq(der(0x31, seq(COMMON_NAME, der(0x0c, Buffer.from('desk-panel')))));
const VALID = seq(der(0x17, Buffer.from('250101000000Z')), der(0x17, Buffer.from('491231235959Z')));

function makeCert() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40; // positive, no leading zero
  const tbs = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), ECDSA_SHA256, NAME, VALID, NAME,
    publicKey.export({ type: 'spki', format: 'der' }));
  const signature = crypto.sign('sha256', tbs, privateKey);
  const cert = seq(tbs, ECDSA_SHA256, der(0x03, Buffer.from([0]), signature));
  const lines = cert.toString('base64').match(/.{1,64}/g).join('\n');
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n` };
}

// The certificate in dir, made on first use and kept: a new one would cut off every paired phone.
function loadCert(dir) {
  const file = path.join(dir, 'phone-cert.pem'); // key and certificate in one file, so they always match
  let pem;
  try {
    pem = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const made = makeCert();
    pem = made.key + made.cert;
    fs.writeFileSync(file, pem, { mode: 0o600 });
  }
  const at = pem.indexOf('-----BEGIN CERTIFICATE-----');
  const cert = pem.slice(at);
  const fingerprint = crypto.createHash('sha256').update(new crypto.X509Certificate(cert).raw).digest('base64url');
  return { key: pem.slice(0, at), cert, fingerprint };
}

module.exports = { loadCert, makeCert };
