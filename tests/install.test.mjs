// desktop/install.mjs as the Windows and Linux app runs it: app-plan writes no agent config, app-add and app-remove do.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-install-'));
  const env = { ...process.env, HOME: dir, USERPROFILE: dir };
  delete env.DESK_PANEL_DIR;
  const run = mode => execFileSync(process.execPath, [path.join(ROOT, 'desktop/install.mjs'), mode], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { dir, env, run, panel: path.join(dir, '.desk-panel'), claude: path.join(dir, '.claude', 'settings.json') };
}

test('app-plan sets up the bridge and lists the hooks without writing them', () => {
  const h = home();
  const plan = JSON.parse(h.run('app-plan'));
  assert.deepEqual(plan.add.map(c => c.agent), ['claude']); // no Codex or Gemini folder in this home
  assert.ok(plan.add[0].add.some(c => / PermissionRequest claude$/.test(c)));
  assert.deepEqual(plan.remove, []);
  assert.equal(fs.existsSync(h.claude), false);
  assert.match(fs.readFileSync(path.join(h.panel, 'token'), 'utf8'), /^[0-9a-f]{64}\n$/);
  fs.readdirSync(path.join(ROOT, 'bridge')).filter(f => f.endsWith('.js'))
    .forEach(f => assert.ok(fs.existsSync(path.join(h.panel, f)), `${f} is copied`));
});

test('app-add keeps the other settings and backs up, app-remove puts them back', () => {
  const h = home();
  const mine = { model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] } };
  fs.mkdirSync(path.dirname(h.claude));
  fs.writeFileSync(h.claude, JSON.stringify(mine));
  const token = (h.run('app-plan'), fs.readFileSync(path.join(h.panel, 'token'), 'utf8'));
  h.run('app-add');
  assert.equal(JSON.parse(fs.readFileSync(h.claude, 'utf8')).hooks.Stop.length, 2);
  assert.equal(fs.readdirSync(path.join(h.panel, 'backup')).length, 1);
  const plan = JSON.parse(h.run('app-plan'));
  assert.deepEqual(plan.add, []); // already there: the app does not ask again
  assert.equal(plan.remove.length, 1);
  assert.equal(fs.readFileSync(path.join(h.panel, 'token'), 'utf8'), token); // running hooks keep working
  h.run('app-remove');
  assert.deepEqual(JSON.parse(fs.readFileSync(h.claude, 'utf8')), mine);
});

test('a broken agent config fails and is left alone', () => {
  const h = home();
  fs.mkdirSync(path.dirname(h.claude));
  fs.writeFileSync(h.claude, '{ broken');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'desktop/install.mjs'), 'app-add'], { env: h.env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Gagal/);
  assert.equal(fs.readFileSync(h.claude, 'utf8'), '{ broken');
});

test('the bridge stops when the app that started it is gone', async () => {
  const h = home();
  h.run('app-plan');
  const env = { ...h.env, DESK_PANEL_PORT: String(48600 + Math.floor(Math.random() * 90)), DESK_PANEL_PARENT: '1', DESK_PANEL_PLATFORM: 'linux' };
  const child = spawn(process.execPath, [path.join(h.panel, 'server.js')], { env, stdio: ['pipe', 'ignore', 'pipe'] });
  const exit = new Promise(r => child.on('exit', r));
  await new Promise(r => child.stderr.once('data', r)); // listening
  assert.equal(child.exitCode, null);
  child.stdin.end();
  assert.equal(await exit, 0);
});
