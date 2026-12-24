// The phone app's own client (mobile/src-tauri/src/link.rs) against the real listener. Needs cargo and a local network:
//   PHONE_LINK_TEST=1 node --test tests/phone-link.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import listener from '../bridge/phone.js';

const CRATE = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'mobile/src-tauri');

test('the phone app pairs, refuses another certificate, finds a moved computer, and is cut off', { skip: !process.env.PHONE_LINK_TEST }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-link-'));
  const readJson = async req => { let s = ''; for await (const c of req) s += c; return JSON.parse(s); };
  const phones = listener.createPhones({ dir, port: 48900, readJson, handle: async p => [200, { hello: p.name }], onPaired: () => {} });
  phones.sync(true);
  await new Promise(r => setTimeout(r, 300));
  try {
    const link = phones.invite();
    assert.ok(link, 'this computer is not on a local network');
    const code = await new Promise(done => spawn('cargo', ['test', '--quiet', '--', '--ignored'], { cwd: CRATE, stdio: 'inherit', env: { ...process.env, PHONE_LINK: link } }).on('close', done));
    assert.equal(code, 0);
  } finally { phones.stop(); }
});
